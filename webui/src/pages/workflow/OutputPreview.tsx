// Copyright (c) ModelScope Contributors. All rights reserved.

import { useCallback, useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Maximize2, RefreshCw } from 'lucide-react';
import { cn } from 'cn';
import { CopyButton } from '@/components/CopyText';
import { useT } from '@/i18n';
import type { MessageKey } from '@/i18n';
import { previewWorkflowOutput, type PreviewReply } from '../../api/workflow';
import { nodeDefOf, nodeDisplayName } from './nodeTypes';
import { portRoleOf } from './registryDocs';
import type { GraphNode } from './nodeTypes';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';

/** Bounded preview of node outputs: the preview command is the only place that materializes heavy payload references (run_end carries zero outputs), so this is the source of truth for "view output".
 * Drill-down: node -> lane list (total + header sample) -> single lane page (offset/limit); paged values and scalars carry copy buttons. Lanes with a history array (train_step metrics, score rewards) render a line chart before the raw JSON.
 * Lane buttons show i18n short labels keyed by output port key: server keys like 'artifact' never reach the panel; the registry's long role text stays in the hover title, and new ports without a mapping fall back to role/key. The first lane auto-expands -- each preview page is bounded (limit 20), so opening a node must show content, not a row of buttons. Single-channel nodes skip the button entirely: nothing to switch, it would be a dead label; multi-channel nodes keep it for switching. */

const PAGE_LIMIT = 20;

/** Lane button short labels: i18n (bilingual) keyed by output port key; the registry's Chinese role stays as hover reference only. Ports added by future components without a mapping fall back to role/key -- no need to add mappings first. */
const LANE_LABELS: Record<string, MessageKey> = {
  answers: 'wf.laneAnswers',
  artifact: 'wf.laneArtifact',
  batch: 'wf.laneBatch',
  data: 'wf.laneData',
  endpoint: 'wf.laneEndpoint',
  env: 'wf.laneEnv',
  features: 'wf.laneFeatures',
  kl_features: 'wf.laneKlFeatures',
  label: 'wf.laneLabel',
  loss: 'wf.laneLoss',
  metric: 'wf.laneMetric',
  metrics: 'wf.laneMetrics',
  model: 'wf.laneModel',
  out: 'wf.laneOut',
  predictions: 'wf.lanePredictions',
  questions: 'wf.laneQuestions',
  rollout: 'wf.laneRollout',
  rule: 'wf.laneRule',
  sampler: 'wf.laneSampler',
  score: 'wf.laneScore',
  scorer: 'wf.laneScorer',
  signals: 'wf.laneSignals',
  source: 'wf.laneSource',
  step: 'wf.laneStep',
  sync: 'wf.laneSync',
  then: 'wf.laneThen',
  tools: 'wf.laneTools',
  trajectory: 'wf.laneTrajectory',
  z_kl: 'wf.laneZKl',
};

/** Line chart series colors: same brightness band as the node palette, cycles after four */
const SERIES_COLORS = ['#38BDF8', '#F472B6', '#34D399', '#FBBF24'];

type HistoryPoint = Record<string, unknown>;

/** Whether a lane value carries a plottable history sequence (object items, at least one numeric column) */
function curveSeries(value: unknown): { history: HistoryPoint[]; xKey: string; keys: string[] } | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const history = (value as { history?: unknown }).history;
  if (!Array.isArray(history) || history.length === 0) return null;
  const points = history.filter((p): p is HistoryPoint => !!p && typeof p === 'object' && !Array.isArray(p));
  if (points.length === 0) return null;
  const xKey = points.some((p) => typeof p.optimizer_steps === 'number') ? 'optimizer_steps' : 'round';
  const keys = Array.from(new Set(points.flatMap((p) => Object.keys(p))))
    .filter((k) => k !== xKey && points.some((p) => typeof p[k] === 'number'));
  if (keys.length === 0) return null;
  return { history: points, xKey, keys };
}

/** Numeric sequence line chart: each history item is {x-axis key, ...numeric columns}, one line per column */
function MetricChart({ series }: { series: NonNullable<ReturnType<typeof curveSeries>> }) {
  const { history, xKey, keys } = series;
  const W = 560;
  const H = 168;
  const PAD = 26;
  const xs = history.map((p, i) => (typeof p[xKey] === 'number' ? (p[xKey] as number) : i));
  const xMin = Math.min(...xs);
  const xMax = Math.max(...xs);
  const yValues = history.flatMap((p) => keys.flatMap((k) => (typeof p[k] === 'number' ? [p[k] as number] : [])));
  if (yValues.length === 0) return null;
  let yMin = Math.min(...yValues);
  let yMax = Math.max(...yValues);
  if (yMin === yMax) { yMin -= 0.5; yMax += 0.5; }
  const sx = (x: number) => PAD + (xMax === xMin ? 0 : ((x - xMin) / (xMax - xMin)) * (W - 2 * PAD));
  const sy = (y: number) => H - PAD - ((y - yMin) / (yMax - yMin)) * (H - 2 * PAD);
  const single = history.length === 1;
  return (
    <div className="bg-muted/60 rounded-[10px] p-2">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img">
        <line x1={PAD} y1={H - PAD} x2={W - PAD} y2={H - PAD} className="stroke-border" strokeWidth="1" />
        <line x1={PAD} y1={PAD} x2={PAD} y2={H - PAD} className="stroke-border" strokeWidth="1" />
        {keys.map((k, ki) => {
          const pts = history
            .map((p, i) => (typeof p[k] === 'number' ? `${sx(xs[i]).toFixed(1)},${sy(p[k] as number).toFixed(1)}` : ''))
            .filter(Boolean)
            .join(' ');
          return (
            <g key={k}>
              <polyline
                points={pts}
                fill="none"
                stroke={SERIES_COLORS[ki % SERIES_COLORS.length]}
                strokeWidth="1.6"
                strokeLinejoin="round"
              />
              {single && typeof history[0][k] === 'number' && (
                <circle cx={sx(xs[0])} cy={sy(history[0][k] as number)} r="3"
                        fill={SERIES_COLORS[ki % SERIES_COLORS.length]} />
              )}
            </g>
          );
        })}
        <text x={PAD} y={PAD - 8} className="fill-muted-foreground" fontSize="10">{yMax.toFixed(3)}</text>
        <text x={PAD} y={H - PAD + 14} className="fill-muted-foreground" fontSize="10">{yMin.toFixed(3)}</text>
        <text x={W - PAD} y={H - PAD + 14} textAnchor="end" className="fill-muted-foreground" fontSize="10">
          {xKey === 'round' ? `round ${xMax}` : `step ${xMax}`}
        </text>
      </svg>
      <div className="flex flex-wrap gap-x-4 gap-y-1 px-1 pt-1 text-[11px]">
        {keys.map((k, ki) => {
          const last = [...history].reverse().find((p) => typeof p[k] === 'number');
          return (
            <span key={k} className="flex items-center gap-1.5">
              <span className="inline-block size-2 rounded-full"
                    style={{ background: SERIES_COLORS[ki % SERIES_COLORS.length] }} />
              <span className="font-mono">{k}</span>
              {last && <span className="text-muted-foreground tabular">{String(last[k])}</span>}
            </span>
          );
        })}
      </div>
    </div>
  );
}

/** Readable form of a row / scalar: indented JSON for objects, scalars as-is */
function renderValue(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'object') {
    try {
      return JSON.stringify(value, null, 2);
    } catch {
      return String(value);
    }
  }
  return String(value);
}

function LaneBody({
  reply,
  onOffset,
}: {
  reply: PreviewReply;
  onOffset: (offset: number) => void;
}) {
  const { t } = useT();
  /* Paged lane: rows rendered line by line; scalar lane: single value block. Both have copy. */
  if (Array.isArray(reply.rows)) {
    const offset = reply.offset ?? 0;
    const total = reply.total ?? reply.rows.length;
    const page = Math.floor(offset / PAGE_LIMIT) + 1;
    const pages = Math.max(1, Math.ceil(total / PAGE_LIMIT));
    const payload = JSON.stringify(reply.rows, null, 2);
    return (
      <div className="flex min-h-0 flex-1 flex-col gap-2">
        <div className="text-muted-foreground flex items-center justify-between text-[11px]">
          <span>
            {t('wf.previewRange', { from: total ? offset + 1 : 0, to: Math.min(offset + PAGE_LIMIT, total), total })}
          </span>
          <div className="flex items-center gap-1">
            <CopyButton text={payload} label={t('wf.previewCopyPage')} />
            <Button
              variant="outline"
              size="sm"
              className="h-6 px-1.5"
              disabled={offset <= 0}
              onClick={() => onOffset(offset - PAGE_LIMIT)}
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </Button>
            <span className="tabular px-1">{page} / {pages}</span>
            <Button
              variant="outline"
              size="sm"
              className="h-6 px-1.5"
              disabled={offset + PAGE_LIMIT >= total}
              onClick={() => onOffset(offset + PAGE_LIMIT)}
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
        <pre className="bg-muted text-foreground min-h-0 flex-1 overflow-auto rounded-[10px] px-3 py-2.5 font-mono text-[11.5px] leading-[18px]">
          {reply.rows.map((row, i) => (
            <span key={i}>
              <span className="text-muted-foreground mr-2 select-none">{(reply.offset ?? 0) + i}</span>
              {renderValue(row)}
              {'\n'}
            </span>
          ))}
        </pre>
      </div>
    );
  }
  const series = curveSeries(reply.value);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex justify-end">
        <CopyButton text={renderValue(reply.value)} label={t('wf.previewCopyValue')} />
      </div>
      {series && <MetricChart series={series} />}
      <pre className="bg-muted text-foreground min-h-0 flex-1 overflow-auto rounded-[10px] px-3 py-2.5 font-mono text-[11.5px] leading-[18px]">
        {renderValue(reply.value)}
      </pre>
    </div>
  );
}

export function OutputPreview({
  sessionId,
  nodeId,
  node,
  onPopup,
}: {
  sessionId: string;
  nodeId: string;
  /** Node body: lane buttons use it for the output port role as hover reference and fallback label */
  node: GraphNode;
  /** When set, render an 'open large window' button instead of the inline preview body */
  onPopup?: () => void;
}) {
  const { t } = useT();
  const [overview, setOverview] = useState<PreviewReply | null>(null);
  const [overviewError, setOverviewError] = useState('');
  /* Structured cause of server errors (no_output = node has not run yet) — the render layer switches guidance text instead of exposing internal node ids like 'm_eval: no recorded output' to the user. */
  const [overviewReason, setOverviewReason] = useState('');
  const [lane, setLane] = useState('');
  const [page, setPage] = useState<PreviewReply | null>(null);
  const [pageError, setPageError] = useState('');
  const [loading, setLoading] = useState(false);

  const fetchPage = useCallback(async (target: string, offset: number) => {
    setLoading(true);
    setPageError('');
    try {
      const reply = await previewWorkflowOutput(sessionId, {
        nodeId, lane: target, offset, limit: PAGE_LIMIT,
      });
      if (reply.ok) {
        setPage(reply);
      } else {
        setPage(null);
        setPageError(reply.error ?? t('wf.previewUnavailable'));
      }
    } catch (error) {
      setPage(null);
      setPageError(String(error));
    } finally {
      setLoading(false);
    }
  }, [sessionId, nodeId, t]);

  /* Re-fetch the lane list on node change; reset the page cursor when switching lanes within a node. Auto-expand the first lane once the list arrives: preview pages are bounded, so show content rather than a row of cryptic 'artifact x3' buttons. */
  useEffect(() => {
    setOverview(null);
    setOverviewError('');
    setOverviewReason('');
    setLane('');
    setPage(null);
    setPageError('');
    let alive = true;
    previewWorkflowOutput(sessionId, { nodeId })
      .then((reply) => {
        if (!alive) return;
        if (reply.ok) {
          setOverview(reply);
          const keys = Object.keys(reply.lanes ?? {});
          if (keys.length) {
            setLane(keys[0]);
            void fetchPage(keys[0], 0);
          }
        } else {
          setOverviewError(reply.error ?? t('wf.previewUnavailable'));
          setOverviewReason(reply.reason ?? '');
        }
      })
      .catch((error) => {
        if (alive) {
          setOverviewError(String(error));
          setOverviewReason('');
        }
      });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, nodeId]);

  const selectLane = (key: string) => {
    setLane(key);
    setPage(null);
    setPageError('');
    void fetchPage(key, 0);
  };

  /* Re-fetch: curves advance with rounds, one click shows the new round's points */
  const refresh = useCallback(() => {
    previewWorkflowOutput(sessionId, { nodeId })
      .then((reply) => {
        if (reply.ok) setOverview(reply);
        else {
          setOverviewError(reply.error ?? t('wf.previewUnavailable'));
          setOverviewReason(reply.reason ?? '');
        }
      })
      .catch((error) => {
        setOverviewError(String(error));
        setOverviewReason('');
      });
    if (lane) void fetchPage(lane, 0);
  }, [sessionId, nodeId, lane, fetchPage, t]);

  if (overviewError) {
    /* 'Not run yet' is guidance, not a failure: m_eval in the server error is an internal node id — replace it with the node display name (eval / batch inference, ...) plus next steps; other errors (undeclared lane, network, ...) are shown as-is. */
    const label = nodeDisplayName(node, nodeDefOf(node), t);
    return (
      <div className="text-muted-foreground rounded-[10px] border border-border bg-secondary px-3 py-2.5 text-[12px] leading-[18px]">
        {overviewReason === 'no_output'
          ? t('wf.previewNoOutput', { label })
          : overviewError}
      </div>
    );
  }
  if (!overview?.lanes) return null;
  const laneKeys = Object.keys(overview.lanes);
  /* Single-lane nodes have nothing to switch: the lane button row and 'output channels' label are removed and the content is shown directly (the only lane is auto-expanded in an effect). Multi-lane nodes need buttons for switching. */
  const singleLane = laneKeys.length <= 1;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2.5">
      <div className={cn('flex items-center gap-2', singleLane ? 'justify-end' : 'justify-between')}>
        {!singleLane && (
          <span className="text-muted-foreground text-[11px]">{t('wf.previewLanes')}</span>
        )}
        <div className="flex items-center gap-1.5">
          <Button variant="outline" size="sm" className="h-6 gap-1 px-2" onClick={refresh}>
            <RefreshCw className="h-3 w-3" /> {t('wf.previewRefresh')}
          </Button>
          {onPopup && (
            <Button variant="outline" size="sm" className="h-6 gap-1 px-2" onClick={onPopup}>
              <Maximize2 className="h-3 w-3" /> {t('wf.previewPopup')}
            </Button>
          )}
        </div>
      </div>
      {!singleLane && (
        <div className="flex flex-wrap gap-1.5">
          {laneKeys.map((key) => {
                        /* A lane whose value is None (an optional channel the round did not produce, e.g. advantage.returns outside GAE)
               summarizes as null -- show the bare name instead of crashing on .total. */
            const summary = overview.lanes![key];
            const total = typeof summary?.total === 'number' ? summary.total : null;
            /* Lane buttons show i18n short labels keyed by port key (bilingual, no longer the registry's Chinese role); the long role text stays in the hover title. Ports without a mapping fall back to role or key. */
            const role = nodeDefOf(node)?.outputs.find((p) => p.key === key)?.role;
            const laneLabel = LANE_LABELS[key] ? t(LANE_LABELS[key]) : (role || key);
            return (
              <button
                key={key}
                type="button"
                title={role ? t('wf.portRole', { port: key, role }) : undefined}
                onClick={() => selectLane(key)}
                className={cn(
                  'rounded-md border px-2 py-1 text-left transition-colors',
                  lane === key
                    ? 'border-primary bg-primary/10 text-foreground'
                    : 'border-border text-muted-foreground hover:border-foreground/20',
                )}
              >
                <span className="flex items-baseline gap-1 text-[11.5px]">
                  {laneLabel}
                  {total !== null && <span className="tabular opacity-70">×{total}</span>}
                </span>
              </button>
            );
          })}
        </div>
      )}
      {lane && (loading && !page ? (
        <div className="text-muted-foreground px-1 text-[12px]">{t('wf.previewLoading')}</div>
      ) : pageError ? (
        <div className="text-state-failed px-1 text-[12px]">{pageError}</div>
      ) : page ? (
        <LaneBody reply={page} onOffset={(offset) => void fetchPage(lane, offset)} />
      ) : null)}
    </div>
  );
}

/** Large-window form of the output preview: same component, bigger stage (paging + copy included) */
export function OutputPreviewDialog({
  sessionId,
  nodeId,
  node,
  nodeLabel,
  open,
  onOpenChange,
}: {
  sessionId: string;
  nodeId: string;
  node: GraphNode;
  nodeLabel: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useT();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[80vh] max-w-3xl flex-col gap-3">
        <DialogHeader>
          <DialogTitle className="text-[14px]">
            {nodeLabel}
            <span className="text-muted-foreground ml-2 font-mono text-[11px]">{nodeId}</span>
          </DialogTitle>
        </DialogHeader>
        {open && (
          <OutputPreview sessionId={sessionId} nodeId={nodeId} node={node} />
        )}
        <p className="text-muted-foreground text-[11px]">{t('wf.previewBoundedNote')}</p>
      </DialogContent>
    </Dialog>
  );
}
