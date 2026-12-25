// Copyright (c) ModelScope Contributors. All rights reserved.

import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import type { EvalLocalTarget, EvalReportRow } from '../src/api/eval';
import type { ResearchIteration } from '../src/api/research';

interface Identity {
  name: string;
  aggregation: string;
  dimensions?: Record<string, unknown>;
}

interface Metric {
  name?: string;
  identity?: Identity;
  legacy_name?: string;
  semantics?: { direction?: string; kind?: string };
  num?: number;
  score?: number;
}

interface Row extends EvalReportRow {
  dataset_name: string;
  schema_version?: number;
  primary_metric_identity?: Identity;
  execution_summary?: { incomplete?: boolean; errored?: number };
  metrics?: Metric[];
}

type Report = { dataset: string; rows: Row[] }[];

function metricKey(id: Identity): string {
  const dims = Object.keys(id.dimensions ?? {}).sort().map((k) => `${k}=${JSON.stringify(id.dimensions![k])}`);
  return `${id.name}:${id.aggregation}` + (dims.length ? `[${dims.join(',')}]` : '');
}

function primary(row: Row): Metric | undefined {
  if (!row.primary_metric_identity) {
    if (row.schema_version === 2) return;
    return { name: 'score', score: row.score, num: row.num };
  }
  const matches = row.metrics?.filter((m) => isDeepStrictEqual(m.identity, row.primary_metric_identity));
  return matches?.length === 1 && matches[0].semantics?.kind !== 'diagnostic' ? matches[0] : undefined;
}

/** Normalize once for the evaluation page, list_tasks and the research watcher. */
export function readEvalReport(file: string, local?: EvalLocalTarget): Report {
  const groups = new Map<string, Row[]>();
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    const record = JSON.parse(line);
    if (local && (record.model !== local.model || !isDeepStrictEqual(record.adapters ?? [], local.adapters ?? []))) {
      throw new Error('The reported model or adapters differ from the local evaluation request.');
    }
    for (const row of (record.Native ?? []) as Row[]) {
      if (!row.dataset_name) continue;
      for (const m of row.metrics ?? []) {
        if (m.identity) m.name = metricKey(m.identity);
      }
      const selected = primary(row);
      row.score = selected && Number.isFinite(selected.score) ? selected.score : undefined;
      const rows = groups.get(row.dataset_name) ?? [];
      rows.push(row);
      groups.set(row.dataset_name, rows);
    }
  }
  return Array.from(groups, ([dataset, rows]) => ({ dataset, rows }));
}

/** Only one complete observation can decide whether a research goal was met. */
export function researchMetric(report: Report | undefined, dataset: string, name: string, direction: 'higher' | 'lower') {
  const rows = report?.find((r) => r.dataset === dataset)?.rows;
  if (rows?.length !== 1) return;
  const row = rows[0];
  if (row.execution_summary?.incomplete || row.execution_summary?.errored) return;
  const matches = name === 'score' ? [primary(row)] : row.metrics?.filter((m) =>
    m.name === name || m.identity?.name === name || m.legacy_name === name ||
    (m.name === 'accuracy:mean' && (name === 'mean_acc' || name === 'acc')),
  );
  const metric = matches?.length === 1 ? matches[0] : undefined;
  if (!metric || typeof metric.score !== 'number' || !Number.isFinite(metric.score)) return;
  const num = metric.num ?? row.num;
  if (row.schema_version === 2 && num === undefined) return;
  if (num !== undefined && (!Number.isInteger(num) || num <= 0)) return;
  const declared = metric.semantics?.direction;
  if (declared && declared !== `${direction}_is_better`) return;
  return { metric: metric.name ?? name, score: metric.score, num };
}

/** An agent may update notes. Only the watcher can bind an automatic score to a checkpoint. */
export function preserveResearchResult(next: ResearchIteration, previous?: ResearchIteration): void {
  if (!previous || previous.trainTaskId !== next.trainTaskId ||
      (next.evalTaskId && next.evalTaskId !== previous.evalTaskId)) {
    delete next.score;
    return;
  }
  next.evalTaskId = previous.evalTaskId;
  next.score = previous.score;
  next.evidence = previous.evidence;
}
