// Copyright (c) ModelScope Contributors. All rights reserved.

/** Candidate list for the create pages, from the swift registries plus the local modelscope cache; a shortcut, not a whitelist - free input (local paths, other hub ids) is accepted. */

import { useRef, useState } from 'react';

import { apiBase, sessionKeyHeader } from './base';
import { tStatic } from '../i18n/static';
import type { SearchOption } from '../components/SearchSelect';

/** One candidate: id is the value written to the command line; modelType/tags are display-only */
export interface CatalogEntry {
  id: string;
  /** Models: model_type from the registry */
  modelType?: string;
  tags: string[];
  /** Models absent from the registry, present only in the local cache */
  cached?: boolean;
  /** Datasets listed under a registry key: the hub repo the loaders over it share (several loaders over one hub id differ only by preprocessor, and the bare hub id would resolve to whichever was registered last) */
  hub?: string;
}

export async function listCatalog(): Promise<{ models: CatalogEntry[]; datasets: CatalogEntry[] }> {
  const res = await fetch(apiBase() + '/api/catalog');
  if (!res.ok) throw new Error(tStatic('api.readCatalogFailed', { status: res.status }));
  const body = (await res.json()) as { models: CatalogEntry[]; datasets: CatalogEntry[] };
  return { models: body.models.filter(isTrainable).sort(compareModels), datasets: body.datasets };
}

/* Registry entries with no training path here: text-to-image and speech synthesis. */
const UNSUPPORTED_TAGS = new Set(['t2i', 'tts']);

function isTrainable(m: CatalogEntry): boolean {
  return !m.tags.some((t) => UNSUPPORTED_TAGS.has(t));
}

/* The probe returns swift's registration order, which is oldest first (Qwen-1_8B before Qwen3), so the pickers sort on their own: the families TrainBench supports come first, newest generation first inside a family. */
const FAMILIES: RegExp[] = [
  /qwen/i,
  /deepseek/i,
  /llama/i,
  /glm|chatglm|codegeex/i,
  /internlm|internvl/i,
  /(^|[^a-z])(yi|01-?ai)([^a-z]|$)/i,
  /mistral|mixtral|codestral|pixtral/i,
  /gemma/i,
  /minimax/i,
  /kimi|moonshot/i,
  /hunyuan/i,
  /ernie|paddle|baidu/i,
];

/** Family index by org first, then by model name (LLM-Research/Meta-Llama-3-8B has no org hint); unknown families sort last. */
function familyRank(id: string): number {
  const [org, name = ''] = id.split('/');
  const byOrg = FAMILIES.findIndex((re) => re.test(org));
  if (byOrg !== -1) return byOrg;
  const byName = FAMILIES.findIndex((re) => re.test(name));
  return byName === -1 ? FAMILIES.length : byName;
}

/** Version numbers of a model name (Qwen2.5-72B -> [2, 5]). Scanning stops at the first parameter size, so a name whose size leads (Qwen-72B-Chat-Int8, deepseek-moe-16b-chat) has no version and sorts after the versioned ones. */
function versionOf(id: string): number[] {
  const name = id.split('/').pop() ?? id;
  for (const m of name.matchAll(/(\d+(?:[._]\d+)*)([A-Za-z]?)/g)) {
    if (m[2] && /[bt]/i.test(m[2])) return [0];
    return m[1].split(/[._]/).map(Number);
  }
  return [0];
}

/** Parameter count in billions (Qwen3-235B-A22B -> 235, Qwen3.8-2.4T-A95B -> 2400); 0 when the name carries none. */
function sizeOf(id: string): number {
  let max = 0;
  for (const m of id.matchAll(/(\d+(?:\.\d+)?)\s*([BT])\b/gi)) {
    max = Math.max(max, Number(m[1]) * (m[2].toUpperCase() === 'T' ? 1000 : 1));
  }
  return max;
}

function compareModels(a: CatalogEntry, b: CatalogEntry): number {
  const family = familyRank(a.id) - familyRank(b.id);
  if (family) return family;
  const va = versionOf(a.id);
  const vb = versionOf(b.id);
  for (let i = 0; i < Math.max(va.length, vb.length); i++) {
    const d = (vb[i] ?? 0) - (va[i] ?? 0);
    if (d) return d;
  }
  const size = sizeOf(b.id) - sizeOf(a.id);
  if (size) return size;
  return a.id.localeCompare(b.id);
}

/* Local training checkpoints (/api/ckpt-catalog): the server scans ~/.trainbench/train live on each request, deleted ones vanish; kept separate from the /api/catalog probe cache. */
export interface CkptEntry {
  /** Absolute checkpoint directory path (value fed into --model / --adapters) */
  path: string;
  taskId: string;
  name: string;
  mtimeMs: number;
  kind: 'lora' | 'full';
  /** Base model used in training (lineage.json); a LoRA checkpoint needs its base to be usable */
  baseModel?: string;
  tuner?: string;
}

/** Live list: returns [] on failure (an unreachable ckpt panel does not block model candidates; the dropdown still accepts free input) */
export async function listCkptCatalog(): Promise<CkptEntry[]> {
  try {
    const res = await fetch(apiBase() + '/api/ckpt-catalog');
    if (!res.ok) return [];
    return ((await res.json()) as { checkpoints?: CkptEntry[] }).checkpoints ?? [];
  } catch {
    return [];
  }
}

/** ckpt entry -> search dropdown candidate (value = directory path, label = short name, hint = task and type) */
export function ckptOption(c: CkptEntry): SearchOption {
  const short = (c.baseModel ?? c.taskId).split('/').pop() || c.taskId;
  return {
    value: c.path,
    label: `${short}:${c.name}`,
    group: 'local',
    badge: c.kind === 'lora' ? 'LoRA' : 'Full',
    hint: `${c.taskId} · ${tStatic(c.kind === 'lora' ? 'api.ckptLora' : 'api.ckptFull')}`,
  };
}

/* Form landing when the selected value hits a local ckpt (shared by deploy/eval/export pages): full -> model gets the path; lora -> model gets the base, adapters gets the path. Returns null on miss and the page keeps its original logic. (The train page moved to useCkptModelField; older pages still consume the same CkptEntry table here.) */
export function ckptPick(map: Record<string, CkptEntry>, value: string): { model: string; adapters?: string } | null {
  const c = map[value];
  if (!c) return null;
  if (c.kind === 'full') return { model: c.path };
  return { model: c.baseModel ?? '', adapters: c.path };
}

/* checkpoint 选择联动基座与 adapter；换基座时解除自动绑定，避免携带旧模型的 LoRA。 */
export function useCkptModelField(
  setModel: (v: string) => void,
  setAdapterPath: (path: string) => void,
): { setCheckpoints: (ckpts: CkptEntry[]) => void; display?: string; selectedPath?: string; onChange: (v: string) => void } {
  const mapRef = useRef<Record<string, CkptEntry>>({});
  const [picked, setPicked] = useState<CkptEntry | null>(null);

  const onChange = (v: string) => {
    const c = mapRef.current[v];
    setPicked(c ?? null);
    if (!c) {
      setModel(v);
      if (picked?.kind === 'lora' && v !== picked.baseModel) setAdapterPath('');
    } else if (c.kind === 'full') {
      setModel(c.path);
      setAdapterPath('');
    } else {
      setModel(c.baseModel ?? '');
      setAdapterPath(c.path);
    }
  };
  const setCheckpoints = (ckpts: CkptEntry[]) => {
    mapRef.current = Object.fromEntries(ckpts.map((c) => [c.path, c]));
  };
  return { setCheckpoints, display: picked ? ckptOption(picked).label : undefined, selectedPath: picked?.path, onChange };
}

/** Model entry -> search dropdown candidate (hint shows model_type and capability tags) */
export function modelOption(m: CatalogEntry): SearchOption {
  const hint = [m.cached ? tStatic('api.cached') : m.modelType, ...m.tags.slice(0, 2)].filter(Boolean).join(' · ');
  return { value: m.id, group: m.cached ? 'local' : 'hub', badge: 'Base', ...(hint ? { hint } : {}) };
}

/* Remote twinkle-server listings: the session token travels in x-swift-api-key (empty token sends no header; the server uses its stored credential); base is the visitor's server_base_url, empty = hub default.
   The server caches 1h and drops the LoRA listing when a remote run ends. */
interface RemoteListingOpts {
  token?: string;
  base?: string;
}

async function remoteListing<T extends object>(path: string, opts: RemoteListingOpts): Promise<T & { baseUrl: string }> {
  const query = new URLSearchParams();
  if (opts.base?.trim()) query.set('base', opts.base.trim());
  const qs = query.toString();
  const token = (opts.token ?? '').trim();
  const res = await fetch(apiBase() + path + (qs ? `?${qs}` : ''), {
    ...(token ? { headers: sessionKeyHeader(token) } : {}),
  });
  const body = (await res.json().catch(() => ({}))) as T & { baseUrl: string; error?: string };
  if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
  return body;
}

/** Trainable models of the remote server; in expo mode they sit on top of the train page's model dropdown */
export async function listRemoteModels(opts: RemoteListingOpts = {}): Promise<string[]> {
  const body = await remoteListing<{ models?: unknown }>('/api/remote-models', opts);
  return Array.isArray(body.models) ? body.models.map(String) : [];
}

/** One LoRA training run of this user on the remote server */
export interface RemoteLora {
  runId: string;
  baseModel: string;
  /** Set once a checkpoint was pushed to ModelScope */
  hubModelId?: string;
  hubRevision?: string;
  checkpoints: Array<{ id: string; uri: string }>;
}

/** Whether an OpenAI base URL is a twinkle-server gateway: a hub default base or the configured remote server, with or without the /api/v1 prefix (same rule as the server's isTwinkleEndpoint). */
export function isTwinkleBaseUrl(url: string | undefined, serverBaseUrl?: string | null): boolean {
  const base = (url ?? '').replace(/\/+$/, '').replace(/\/api\/v1$/, '');
  if (!base) return false;
  const session = (serverBaseUrl ?? '').replace(/\/+$/, '').replace(/\/api\/v1$/, '');
  const roots = ['https://www.modelscope.cn/twinkle', 'https://modelscope.ai/twinkle', ...(session ? [session] : [])];
  return roots.some((root) => base === root);
}

/** Remote LoRA checkpoint -> dropdown candidate (the same caption on every page; the hint names the run and the hub id once pushed). Fits both SearchSelect and the plain select. */
export function remoteLoraOption(l: RemoteLora, c: { id: string; uri: string }): { value: string; label: string; hint?: string } {
  return {
    value: c.uri,
    label: `${l.baseModel.split('/').pop() || l.baseModel}:${c.id}`,
    hint: [l.runId, l.hubModelId].filter(Boolean).join(' · '),
  };
}

/** LoRA checkpoints of the user's remote runs: twinkle:// uris for inference and resume-from, hub ids for anything outside twinkle-server */
export async function listRemoteLoras(opts: RemoteListingOpts = {}): Promise<{ baseUrl: string; loras: RemoteLora[] }> {
  const body = await remoteListing<{ loras?: RemoteLora[] }>('/api/remote-loras', opts);
  return { baseUrl: body.baseUrl, loras: Array.isArray(body.loras) ? body.loras : [] };
}

/** Dataset entry -> search dropdown candidate (hint shows the hub repo a registry key stands for, then tags; the fire icon marks datasets flagged important by legacy docs; the hint is searched too, so typing the hub repo finds the loaders over it) */
export function datasetOption(d: CatalogEntry): { value: string; hint?: string } {
  const hint = [d.hub, ...d.tags.slice(0, 3)].filter(Boolean).join(' · ');
  return { value: d.id, ...(hint ? { hint } : {}) };
}
