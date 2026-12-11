// Copyright (c) ModelScope Contributors. All rights reserved.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { Columns2, FlaskConical, Package, Rocket } from 'lucide-react';
import { TaskDetailShell, MetaCell, Panel, ActionButton } from '@/components/TaskDetailShell';
import { LogViewer } from '@/components/LogViewer';
import { LineChart, formatChartValue } from '@/components/charts/LineChart';
import { contentHeight } from '@/layout/metrics';
import { MODULES } from '@/theme/modules';
import { PageAssistant } from '@/components/PageAssistant';
import { useSettings } from '@/settings/SettingsContext';
import { logo } from '@/theme/theme';
import { mapTaskStatus, type TaskItem } from '@/mock/types';
import {
  getTrainLog, listTrainCheckpoints, listTrains, renameTrain, startTrain, stopTrain,
  trainCreateCommand, trainTaskLabel,
  type TrainCheckpointsInfo, type TrainTaskInfo,
} from '@/api/train';
import { useT } from '@/i18n';
import { cn } from 'cn';

/** Backend train status -> detail page task status */
function toTaskItem(t: TrainTaskInfo): TaskItem {
  const status = mapTaskStatus(t.status);
  /* Runner follows the launch mode verbatim (local/ray/remote): remote tasks drive a twinkle server, and the old hardcoded 'local' mislabeled them. Remote shape also shows the server address: where this training run actually executes */
  const mode = t.params.mode === 'remote' || t.params.mode === 'ray' ? t.params.mode : 'local';
  const serverUrl = mode === 'remote' && t.params.server_base_url ? String(t.params.server_base_url) : undefined;
  return {
    id: t.id,
    type: 'train',
    label: trainTaskLabel(t),
    status,
    createdAt: t.startedAt,
    runner: mode,
    model: t.model,
    ...(serverUrl ? { serverUrl } : {}),
    /* Creation command: args are the complete spawn arguments assembled by the backend at creation (spawn and display share the source); CLI shape replaces the leading -m swift.dev.cli.<taskType> with a user-readable command; code shape is `python <file>`. See trainCreateCommand for assembly. */
    createCommand: trainCreateCommand(t),
    ...(t.step !== undefined && t.totalSteps ? { step: t.step, totalSteps: t.totalSteps } : {}),
  };
}

/** The series point closest to a step: different metrics can skip steps, so one shared hover step is matched per series */
function nearestPoint(points: Array<{ x: number; y: number }>, x: number) {
  let best: { x: number; y: number } | null = null;
  let bestDistance = Infinity;
  for (const p of points) {
    const d = Math.abs(p.x - x);
    if (d < bestDistance) {
      bestDistance = d;
      best = p;
    }
  }
  return best;
}

/** Wall-clock span between two 'YYYY-MM-DD HH:mm:ss' stamps (machine-local, the format the task runner writes) */
function durationOf(startedAt?: string, updatedAt?: string): string | null {
  if (!startedAt || !updatedAt) return null;
  /* No 'Z' suffix: stamps are local naive strings since the UTC->local unification; suffixing would shift them 8h */
  const from = Date.parse(startedAt.replace(' ', 'T'));
  const to = Date.parse(updatedAt.replace(' ', 'T'));
  if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) return null;
  const minutes = Math.round((to - from) / 60000);
  return minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes}m`;
}

/** Train detail. Two tabs: metrics / logs. Curves and progress come from the task runner's live parsing of the training log (tqdm frames -> step/totalSteps, logging lines -> loss/lr/gradNorm); the Logs tab polls the task runner's log buffer. A finished run leads with its outcome and the checkpoints every next step consumes, and its curves share one hovered step. */
export function TrainDetailPage({ tab }: { tab: 'metrics' | 'log' }) {
  const { t } = useT();
  const { id } = useParams();
  const navigate = useNavigate();
  /* Page AI assistant: task management tools (list/stop/delete/rename), opened from the Bot button in the page header */
  const [assistantOpen, setAssistantOpen] = useState(false);
  const { settings } = useSettings();
  const [infos, setInfos] = useState<TrainTaskInfo[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [log, setLog] = useState<string[]>([]);
  const [ckpts, setCkpts] = useState<TrainCheckpointsInfo | null>(null);
  const [picked, setPicked] = useState('');
  /* Hovered step shared by every curve on the page (null = none) */
  const [hoverStep, setHoverStep] = useState<number | null>(null);

  const refresh = useCallback(async () => {
    try {
      setInfos(await listTrains());
    } catch {
      /* keep last frame */
    }
    setLoaded(true);
  }, []);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 2000);
    return () => clearInterval(timer);
  }, [refresh]);

  useEffect(() => {
    if (tab !== 'log' || !id) return;
    let alive = true;
    const pull = async () => {
      try {
        const lines = await getTrainLog(id);
        if (alive) setLog(lines);
      } catch {
        /* keep last frame */
      }
    };
    void pull();
    const timer = setInterval(() => void pull(), 3000);
    return () => clearInterval(timer);
  }, [tab, id]);

  /* Checkpoints land during training, so they poll slower than the task list; a manual pick survives as long as that checkpoint exists */
  useEffect(() => {
    if (!id) return;
    let alive = true;
    const pull = async () => {
      try {
        const r = await listTrainCheckpoints(id);
        if (!alive) return;
        setCkpts(r);
        setPicked((prev) =>
          r.checkpoints.some((c) => c.path === prev) ? prev : (r.resumeFrom ?? r.checkpoints[0]?.path ?? ''),
        );
      } catch {
        /* Task not created yet / no checkpoint endpoint */
      }
    };
    void pull();
    const timer = setInterval(() => void pull(), 5000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [id]);

  const info = infos.find((x) => x.id === id);
  const task = info ? toTaskItem(info) : undefined;
  const metrics = info?.metrics ?? [];
  const last = metrics.at(-1);
  const done = info?.status === 'done';
  const duration = durationOf(info?.startedAt, info?.updatedAt);

  /* One-click resume: takes the latest checkpoint and starts a new task with the original args + resume_from_checkpoint (parentTaskId links lineage back to the original). Not offered for code-mode tasks, which have no structured args to reuse. */
  const resumeFromCheckpoint = useCallback(
    async (taskId: string) => {
      const { resumeFrom } = await listTrainCheckpoints(taskId);
      if (!resumeFrom) {
        toast.error(t('tdl.resumeNoCheckpoint'));
        return;
      }
      const source = infos.find((x) => x.id === taskId);
      if (!source || source.taskType === 'code') {
        toast.error(t('tdl.resumeCodeUnsupported'));
        return;
      }
      const newId = await startTrain({
        model: source.model,
        datasets: source.datasets,
        taskType: source.taskType,
        ...(source.valDatasets?.length ? { valDatasets: source.valDatasets } : {}),
        tuner: source.tuner,
        ...(source.plugins.length ? { plugins: source.plugins } : {}),
        ...(source.gpus?.length ? { gpus: source.gpus } : {}),
        ...(source.gpuCount ? { gpuCount: source.gpuCount } : {}),
        params: { ...source.params, resume_from_checkpoint: resumeFrom },
        ...(source.watchMetrics?.length ? { watchMetrics: source.watchMetrics } : {}),
        ...(source.extraArgs ? { extraArgs: source.extraArgs } : {}),
        parentTaskId: taskId,
      });
      toast.success(t('tdl.resumeStarted'));
      navigate(`/train/${newId}/metrics`);
    },
    [infos, navigate, t],
  );

  const pct = info?.totalSteps ? Math.round(((info.step ?? 0) / info.totalSteps) * 100) : 0;

  /* Metric series extraction: fixed keys (loss/gradNorm/lr) and extra KVs are collected into a 'metric name -> point list' Map - any key=value in a log line is a candidate curve; no algorithm list is maintained. */
  const seriesOf = useMemo(() => {
    const out = new Map<string, Array<{ x: number; y: number }>>();
    for (const m of metrics) {
      for (const [key, v] of [
        ...(m.loss !== undefined ? [['loss', m.loss] as const] : []),
        ...(m.gradNorm !== undefined ? [['grad_norm', m.gradNorm] as const] : []),
        ...(m.lr !== undefined ? [['lr', m.lr] as const] : []),
        ...Object.entries(m.extra ?? {}).map(([k, v]) => [k, v] as const),
      ]) {
        if (typeof v !== 'number' || !Number.isFinite(v)) continue;
        const pts = out.get(key) ?? [];
        pts.push({ x: m.step, y: v });
        out.set(key, pts);
      }
    }
    return out;
  }, [metrics]);
  /* watchMetrics intersected with keys actually seen; without watchMetrics = all seen keys. Order: loss first, the rest in order of appearance */
  const chartKeys = useMemo(() => {
    const keys = [...seriesOf.keys()];
    const watch = info?.watchMetrics;
    const filtered = watch?.length ? keys.filter((k) => watch.includes(k)) : keys;
    return filtered.sort((a, b) => (a === 'loss' ? -1 : b === 'loss' ? 1 : 0));
  }, [seriesOf, info?.watchMetrics]);

  /* What a finished run is for: its checkpoints feed the next step. Evaluation needs a deployed endpoint, so it lands on the eval page with the reason in the tooltip. */
  const nextActions =
    done && picked ? (
      <>
        <ActionButton
          tone="primary"
          icon={<Rocket />}
          onClick={() => navigate(`/deploy?model=${encodeURIComponent(picked)}`)}
        >
          {t('tdl.nextDeploy')}
        </ActionButton>
        <ActionButton
          icon={<Columns2 />}
          tooltip={t('tdl.nextCompareHint')}
          onClick={() => navigate(`/deploy?model=${encodeURIComponent(picked)}&compare=1`)}
        >
          {t('tdl.nextCompare')}
        </ActionButton>
        <ActionButton icon={<Package />} onClick={() => navigate(`/export?model=${encodeURIComponent(picked)}`)}>
          {t('tdl.nextExport')}
        </ActionButton>
        <ActionButton icon={<FlaskConical />} tooltip={t('tdl.nextEvalHint')} onClick={() => navigate('/eval')}>
          {t('tdl.nextEval')}
        </ActionButton>
      </>
    ) : undefined;

  const metricsTab = (
    <>
      {/* Outcome strip: one compact row rather than equal-weight big numbers - the loss curve below is the subject, this is its caption. The landing for the list's 'metric curves' entry #metrics anchor is at the TaskDetailShell panel container level (id={tab.key}, shared by all modules), so no id is set here. */}
      <div className="mb-5 flex flex-wrap items-baseline gap-x-9 gap-y-3">
        <div>
          <div className="text-muted-foreground text-xs">{t('tdl.step')}</div>
          <div className="text-foreground tabular text-[15px] font-medium">
            {info?.step ?? 0}
            <span className="text-muted-foreground ms-1 text-[13px] font-normal">/ {info?.totalSteps ?? '—'}</span>
          </div>
        </div>
        <div>
          <div className="text-muted-foreground text-xs">{done ? t('tdl.finalLoss') : t('tdl.lastLoss')}</div>
          <div className="text-foreground tabular text-[15px] font-medium">
            {last?.loss !== undefined ? last.loss.toFixed(4) : '—'}
          </div>
        </div>
        <div>
          <div className="text-muted-foreground text-xs">{t('tf.lr')}</div>
          <div className="text-foreground tabular text-[15px] font-medium">
            {last?.lr !== undefined ? last.lr.toExponential(2) : '—'}
          </div>
        </div>
        <div>
          <div className="text-muted-foreground text-xs">grad norm</div>
          <div className="text-foreground tabular text-[15px] font-medium">
            {last?.gradNorm !== undefined ? last.gradNorm.toFixed(3) : '—'}
          </div>
        </div>
        {duration && (
          <div>
            <div className="text-muted-foreground text-xs">{t('tdl.duration')}</div>
            <div className="text-foreground tabular text-[15px] font-medium">{duration}</div>
          </div>
        )}
      </div>

      {/* Progress line only while running: a finished run's 100% bar says nothing the step count does not */}
      {!done && info?.totalSteps ? (
        <div className="mb-5">
          <div className="text-muted-foreground mb-1.5 flex justify-between text-[12.5px]">
            <span>{t('tdl.progress')}</span>
            <span>{pct}%</span>
          </div>
          <div className="bg-border/60 h-1 overflow-hidden rounded-full">
            {/* Uses the logo's indigo rather than --primary: it is the same thing as the loss curve below */}
            <div
              className="h-full rounded-full transition-[width] duration-300"
              style={{ width: `${pct}%`, background: logo.indigo }}
            />
          </div>
        </div>
      ) : null}

      {/* Checkpoints: what the run produced, and the input every next step takes */}
      {done && (
        <div className="mb-5">
          <Panel title={t('tdl.checkpoints')} hint={t('tdl.checkpointsHint')}>
            {ckpts?.checkpoints.length ? (
              <div className="divide-border/60 divide-y">
                {ckpts.checkpoints.map((c) => (
                  <button
                    key={c.path}
                    type="button"
                    aria-pressed={picked === c.path}
                    onClick={() => setPicked(c.path)}
                    className={cn(
                      'flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-left transition-colors',
                      picked === c.path ? 'bg-secondary' : 'hover:bg-secondary/50',
                    )}
                  >
                    <span
                      className={cn('size-2 flex-none rounded-full', picked === c.path ? 'bg-primary' : 'bg-border')}
                    />
                    <span className="text-foreground font-mono text-[13px]">{c.name}</span>
                    <span className="text-muted-foreground tabular text-xs">{new Date(c.mtimeMs).toLocaleString()}</span>
                    {c.path === ckpts.resumeFrom && (
                      <span className="text-muted-foreground text-xs">{t('tdl.latest')}</span>
                    )}
                  </button>
                ))}
              </div>
            ) : (
              <div className="text-muted-foreground py-4 text-[13px]">{t('tdl.noCheckpoints')}</div>
            )}
          </Panel>
        </div>
      )}

      {/* Shared hover readout: hovering any curve marks the same step on all of them and lists every metric there. The hint occupies the same row so nothing shifts. */}
      <div className="mb-3 flex min-h-[34px] flex-wrap items-center gap-x-5 gap-y-1">
        {hoverStep === null ? (
          <span className="text-muted-foreground text-[12.5px]">{t('tdl.hoverHint')}</span>
        ) : (
          <>
            <span className="text-muted-foreground tabular text-[12.5px]">step {hoverStep}</span>
            {chartKeys.map((key) => {
              const p = nearestPoint(seriesOf.get(key) ?? [], hoverStep);
              return p ? (
                <span key={key} className="text-[12.5px]">
                  <span className="text-muted-foreground">{key}</span>
                  <span className="text-foreground ms-1.5 font-medium tabular">{formatChartValue(p.y)}</span>
                </span>
              ) : null;
            })}
          </>
        )}
      </div>

      {metrics.length > 1 ? (
        <div className="grid grid-cols-[repeat(auto-fit,minmax(360px,1fr))] gap-3.5">
          {chartKeys.map((key) => (
            <Panel key={key} title={key}>
              <LineChart
                points={seriesOf.get(key) ?? []}
                color={key === 'loss' ? logo.indigo : logo.blue}
                yLabel={key}
                hoverX={hoverStep}
                onHoverX={setHoverStep}
              />
            </Panel>
          ))}
        </div>
      ) : (
        <Panel title={t('task.metrics')}>
          <div className="text-muted-foreground py-6 text-center text-[13px]">
            {info?.status === 'running'
              ? t('tdl.waitFirst')
              : t('tdl.noMetrics')}
          </div>
        </Panel>
      )}

      <div className="text-muted-foreground mt-3.5 text-[12.5px]">
        {t('tdl.chartNote')}
        {info?.watchMetrics?.length ? t('tdl.watchNote', { n: info.watchMetrics.length }) : t('tdl.showAll')}
      </div>
    </>
  );

  const tabs = [
    { key: 'metrics', label: t('tdl.metricsTab'), content: metricsTab },
    /* height is relaxed to the full screen (the default contentHeight(192) makes 'header + log' exactly fill one screen with no room to scroll, so the #log anchor cannot scroll into view); with the limit lifted the page header can scroll out of the viewport and scroll-mt keeps the tab bar in view. */
    { key: 'log', label: t('task.logs'), content: <LogViewer lines={log} height={contentHeight(0)} /> },
  ];

  return (
    <>
      <TaskDetailShell
        module={MODULES.train}
        /* The train module's list lives under the history tab; the module path itself is the create form */
        backTo="/train/history"
        tasks={task ? [task] : []}
        loading={!loaded}
        onAssistant={() => setAssistantOpen(true)}
        actions={nextActions}
        commandCollapsed={done}
        tabs={tabs}
        activeTab={tab}
        extraMeta={
          <>
            <MetaCell label={t('tdl.outputDir')} value={info?.outputDir ?? ''} />
            {info?.totalSteps ? (
              <MetaCell
                label={t('tdl.progressMeta')}
                value={`${info.step ?? 0} / ${info.totalSteps} step · ${pct}%${!done && info.eta ? ` · ${t('tdl.eta', { eta: info.eta })}` : ''}`}
              />
            ) : null}
          </>
        }
        onRefresh={refresh}
        onRename={
          id
            ? async (_id, name) => {
                await renameTrain(_id, name);
                await refresh();
              }
            : undefined
        }
        onStop={
          id
            ? async () => {
                await stopTrain(id);
                await refresh();
              }
            : undefined
        }
        /* Resume: only passed for CLI-mode tasks that failed or were stopped (the shell shows the button when not RUNNING) */
        onResume={
          id && info && (info.status === 'failed' || info.status === 'stopped') && info.taskType !== 'code'
            ? resumeFromCheckpoint
            : undefined
        }
      />
      <PageAssistant
        open={assistantOpen}
        onClose={() => setAssistantOpen(false)}
        module={MODULES.train.key}
        toolNames={['task:train']}
        confirmBeforeApply={settings.aiConfirmBeforeApply}
      />
    </>
  );
}
