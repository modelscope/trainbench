// Copyright (c) ModelScope Contributors. All rights reserved.

/** TrainBench backend client for orchestration experiments. The backend is the flows persistence layer in the vite middleware (~/.trainbench/flows.json): scaffolds are only the initial state at creation; the experiment body (canvas nodes/edges/frames + name) is persisted and survives browser refreshes and dev server restarts. */

import { apiBase } from './base';
import { tStatic } from '../i18n/static';
import { getWorkflowSessionByKey } from './workflow';
import type { WorkflowResourceDecl } from './workflow';

/** List item: no canvas declaration (small list-page payload) */
export interface FlowSummary {
  id: string;
  name: string;
  /** Scaffold key of the creation source; '' when created blank */
  preset: string;
  /** Name origin: 'auto' = creation naming (preset/blank, untitled fallback — the display falls back to the live-translated scaffold name), 'user' = explicit name (rename / script / YAML import; exempt from translation). Legacy rows without the marker are exempt like 'user'. */
  nameBy?: 'auto' | 'user';
  updatedAt: string;
  /** Resident session of this experiment (only while the process is alive): releasing it returns GPU memory and background resources */
  session?: { id: string; state: string };
}

/** Canvas state (persisted form of the editor graph state; declarative data whose shape is defined by the editor) */
export interface FlowGraph {
  /** Declaration version at save time; history records (pre-v5) lack it, and the editor routes them through the upgrade service on load */
  version?: number;
  nodes: unknown[];
  edges: unknown[];
  frames?: unknown[];
  /** Resource declaration (local GPU selection / cluster address + card count): persisted with the experiment and backfilled when the editor is reopened */
  resource?: WorkflowResourceDecl;
}

/** Complete record of one experiment */
export interface FlowRecord extends FlowSummary {
  graph: FlowGraph;
  createdAt: string;
}

/** Expo mode (shared machine): the server refuses to write ~/.trainbench/flows.json (a machine-side file shared by every visitor), so experiments live in this browser's localStorage — they survive refreshes, tab closes and browser restarts, nothing reaches the host, and visitors on different browsers never see each other's experiments. Visitors sharing one browser profile do share the list (accepted trade-off for keeping experiments across sessions). The flag is set once at boot by SettingsProvider after GET /api/mode resolves (the app shell isn't rendered before that). */
const EXPO_FLOWS_KEY = 'trainbench-expo-flows';
let expoMode = false;
/** Copy of the last write localStorage rejected (quota / blocked): this page lifetime keeps working, it just does not survive a reload */
let memoryRows: FlowRecord[] | null = null;

export function setFlowsExpoMode(on: boolean): void {
  expoMode = on;
}

/** Expo storage keeps no credential: the remote token is re-attached per run from the in-memory settings, so nothing readable outlives the session in this browser profile (a shared machine hands the profile to the next visitor). */
function withoutCredential(graph: FlowGraph): FlowGraph {
  const res = graph.resource;
  return res?.mode === 'remote' && res.server_api_key
    ? { ...graph, resource: { ...res, server_api_key: '' } }
    : graph;
}

function readExpoFlows(): FlowRecord[] {
  if (memoryRows) return memoryRows;
  try {
    const rows: unknown = JSON.parse(localStorage.getItem(EXPO_FLOWS_KEY) ?? '[]');
    return Array.isArray(rows) ? (rows as FlowRecord[]) : [];
  } catch {
    /* No stored copy (or an unparsable one): start empty */
    return [];
  }
}

function writeExpoFlows(rows: FlowRecord[]): void {
  try {
    localStorage.setItem(EXPO_FLOWS_KEY, JSON.stringify(rows));
    memoryRows = null;
  } catch {
    /* Storage full or blocked: keep the rows in memory for this page lifetime */
    memoryRows = rows;
  }
}

export async function listFlows(): Promise<FlowSummary[]> {
  if (expoMode) {
    /* Runs are still server-side, so resident sessions are attached by experiment id and the list page keeps its release entry; a session that already ended (released / lost — the server sets one of the two when the process exits) is not resident and gets no badge. A failed lookup only drops the badge, never the row. */
    const rows = readExpoFlows().sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''));
    return Promise.all(rows.map(async (r) => {
      const base: FlowSummary = { id: r.id, name: r.name, preset: r.preset, nameBy: r.nameBy, updatedAt: r.updatedAt };
      try {
        const snap = await getWorkflowSessionByKey(r.id);
        if (!snap || ['released', 'lost'].includes(snap.session.state)) return base;
        return { ...base, session: { id: snap.session.id, state: snap.session.state } };
      } catch {
        return base;
      }
    }));
  }
  const res = await fetch(apiBase() + '/api/flows');
  if (!res.ok) throw new Error(tStatic('api.loadFlowsFailed', { status: res.status }));
  return (await res.json()).flows;
}

/** Create a new experiment from a scaffold (or a blank canvas); the caller serializes graph from the scaffold */
export async function createFlow(graph: FlowGraph, opts?: { name?: string; preset?: string }): Promise<string> {
  if (expoMode) {
    const now = new Date().toISOString();
    const id = `flow-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    writeExpoFlows([
      {
        id,
        name: String(opts?.name ?? '').trim() || tStatic('wf.untitledFlow'),
        nameBy: opts?.name ? 'user' : 'auto',
        preset: String(opts?.preset ?? ''),
        updatedAt: now,
        createdAt: now,
        graph: withoutCredential(graph),
      },
      ...readExpoFlows(),
    ]);
    return id;
  }
  const res = await fetch(apiBase() + '/api/flows', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ graph, ...opts }),
  });
  if (!res.ok) throw new Error((await res.json()).error ?? tStatic('api.createFlowFailed'));
  return (await res.json()).id;
}

export async function getFlow(id: string): Promise<FlowRecord> {
  if (expoMode) {
    const hit = readExpoFlows().find((r) => r.id === id);
    if (!hit) throw new Error(tStatic('api.loadFlowFailed', { status: 404 }));
    return hit;
  }
  const res = await fetch(`${apiBase()}/api/flows/${encodeURIComponent(id)}`);
  if (!res.ok) throw new Error(tStatic('api.loadFlowFailed', { status: res.status }));
  return (await res.json()).flow;
}

export async function saveFlow(id: string, patch: { name?: string; graph?: FlowGraph }): Promise<void> {
  if (expoMode) {
    const rows = readExpoFlows();
    const row = rows.find((r) => r.id === id);
    if (!row) throw new Error(tStatic('api.saveFlowFailed', { status: 404 }));
    /* Same write rules as the server: an empty name keeps the stored one, a graph without a nodes array is ignored; only an actual rename flips the nameBy marker (an echoed same-value write must not demote an auto-named record) */
    if (typeof patch.name === 'string' && patch.name.trim() && patch.name.trim() !== row.name) {
      row.name = patch.name.trim();
      row.nameBy = 'user';
    }
    if (patch.graph && Array.isArray(patch.graph.nodes)) row.graph = withoutCredential(patch.graph);
    row.updatedAt = new Date().toISOString();
    writeExpoFlows(rows);
    return;
  }
  const res = await fetch(`${apiBase()}/api/flows/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error(tStatic('api.saveFlowFailed', { status: res.status }));
}

export async function deleteFlow(id: string): Promise<void> {
  if (expoMode) {
    writeExpoFlows(readExpoFlows().filter((r) => r.id !== id));
    return;
  }
  const res = await fetch(`${apiBase()}/api/flows/${encodeURIComponent(id)}`, { method: 'DELETE' });
  if (!res.ok) throw new Error(tStatic('api.deleteFlowFailed', { status: res.status }));
}
