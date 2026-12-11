// Copyright (c) ModelScope Contributors. All rights reserved.

import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Zap } from 'lucide-react';
import { toast } from 'sonner';
import { ConfigFormShell, type ConfigSection } from '@/components/ConfigFormShell';
import { AdvancedSection } from '@/components/AdvancedSection';
import { ModelPicker, sourceModelGroups } from '@/components/ModelPicker';
import { EMPTY_GPU_SELECTION, GpuPicker, type GpuSelection } from '@/components/GpuPicker';
import { SearchSelect, TagInput, type SearchOption } from '@/components/SearchSelect';
import type { ConfigField } from '@/components/PageAssistant';
import { DefaultInput, Field, FieldStack, NumberInput, SegmentedControl, SelectInput } from '@/components/FormField';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Button } from '@/components/ui/button';
import { MODULES } from '@/theme/modules';
import { listCatalog, modelOption, datasetOption, listCkptCatalog, ckptOption, remoteLoraOption, useCkptModelField, type CatalogEntry, type CkptEntry } from '@/api/catalog';
import { useRemoteLoras, useRemoteModels } from '@/hooks/useRemoteListing';
import { listPlugins } from '@/api/plugins';
import { listTrains, startTrain, shellWord, type TrainTaskInfo, fetchDatasetPreview, fetchModelStructure, listOrmRules, type DatasetPreviewRow, type ModelStructure } from '@/api/train';
import { listGpus, type GpuInfo } from '@/api/deploy';
import { DatasetPreviewDialog, StructurePanel } from './TrainPreflight';
import { parseRlPlacement, RlGpuPlanner, type RlPlacement, type RlPlacementInfo, type RlTeacherOpts } from './RlGpuPlanner';
import { ParallelPlanner } from './ParallelPlanner';
import { defaultPlan, deriveGroups, planFlags, type ParallelPlan } from './parallelSpec';
import { estimateMemorySharded } from './memoryEstimate';
import { prefillIntro, usePrefill } from '@/store/prefill';
import {
  ALL_PARAMS, COMMON_TARGET_MODULES, EXPO_SERVER_URL, LORA_PARAMS, ONLINE_RL_PARAMS, ONLINE_RL_TYPES,
  RL_PARAM_UNION, RL_PARAMS, RL_TYPE_OPTIONS, SCOPED_PARAM_KEYS, TASK_TYPE_DESC, TRAIN_PARAMS, datasetFits, hasGrpoLearningSignal,
  paramDefault, paramFieldsFor, withRlDefaults,
  type ParamField, type TaskType, type Tuner,
} from '@/config/trainForm';
import { useT } from '@/i18n';
import { useSettings } from '@/settings/SettingsContext';

/* Watched-metric candidates: keys mirror the swift training-side metrics.jsonl record (twinkle.metric calculate() output merged in by the recipe). Presets cover generic loss/lr keys, preference rewards/logps, online-RL train/reward and GRPO/PPO diagnostics, plus accuracy for sft/pt; add new numeric keys here or type them in. */
const CORE_PARAM_KEYS = ['learning_rate', 'num_train_epochs', 'per_device_train_batch_size', 'gradient_accumulation_steps', 'max_length'];
/** Shared empty object as the parallel-spec default, so each render doesn't break the structure panel's memo. */
const NO_PARALLEL = {};

const WATCH_METRICS: Record<string, string[]> = {
  sft: ['loss', 'grad_norm', 'lr', 'mtp_loss', 'accuracy'],
  pt: ['loss', 'grad_norm', 'lr', 'mtp_loss', 'accuracy'],
  dpo: ['loss', 'grad_norm', 'lr', 'rewards/margins', 'rewards/accuracies', 'rewards/chosen', 'rewards/rejected', 'logps/chosen', 'logps/rejected', 'logps/ref_chosen', 'logps/ref_rejected'],
  cpo: ['loss', 'grad_norm', 'lr', 'logps/chosen', 'logps/rejected'],
  orpo: ['loss', 'grad_norm', 'lr', 'logps/chosen', 'logps/rejected'],
  simpo: ['loss', 'grad_norm', 'lr', 'logps/chosen', 'logps/rejected'],
  kto: ['loss', 'grad_norm', 'lr'],
  rm: ['loss', 'grad_norm', 'lr'],
  grpo: ['loss', 'grad_norm', 'lr', 'train/total_reward', 'advantage/absmean', 'advantage/zero_rows', 'train/entropy', 'train/clip_ratio', 'train/clip_ratio_low', 'train/clip_ratio_high', 'train/approx_kl'],
  ppo: ['loss', 'grad_norm', 'lr', 'value_loss', 'value_grad_norm', 'train/total_reward', 'train/explained_variance', 'train/entropy', 'train/clip_ratio', 'train/clip_ratio_low', 'train/clip_ratio_high', 'train/approx_kl'],
  rft: ['loss', 'grad_norm', 'lr', 'train/total_reward'],
  gkd: ['loss', 'grad_norm', 'lr'],
};

/* Whitelist of group-planning-related keys in the extra-args ('will execute') box. Form exposure varies by algorithm (beta/ref_model only for preference, calculate_KL is pure long-tail), but values written via --flag really change the *_group_requests criteria, so group display and the segment string must share this source; otherwise the modal misses a segment and card allocation mismatches the actual run. Nothing else is merged: group planning consumes only these keys, the rest of the extra args are unrelated to grouping. */
const PLANNER_EXTRA_KEYS = ['ref_model', 'beta', 'calculate_KL', 'teacher_model', 'orm', 'prm'];

/** Parse whitelisted KV pairs from extra args (--key value; omitted value = boolean flag). */
function parseExtraKv(extraArgs: string): Record<string, string> {
  const tokens = extraArgs.trim().split(/\s+/).filter(Boolean);
  const out: Record<string, string> = {};
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (!tok.startsWith('--')) continue;
    const key = tok.slice(2);
    if (!PLANNER_EXTRA_KEYS.includes(key)) continue;
    const next = tokens[i + 1];
    if (next !== undefined && !next.startsWith('--')) {
      out[key] = next;
      i++;
    } else {
      out[key] = 'true';
    }
  }
  return out;
}

/** Create a training run. CLI form (POST /api/train: core fields structured, other knobs carried as params KV). Parameters the form doesn't expose go into the extra-args ('will execute') box. Output lands in ~/.trainbench/train/<task id>/output/. */
export function TrainNewPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { t } = useT();
  const prefill = usePrefill('train');
  /* Launch mode: training is locked to remote in demo mode; the demo machine is shared by many, starting training processes on it is not allowed. */
  const { mode: launch, settings, loaded: settingsLoaded } = useSettings();
  const token = settings.msToken;
  const [model, setModel] = useState('');
  const [modelEditing, setModelEditing] = useState(false);
  const [taskType, setTaskType] = useState<TaskType>('sft');
  const [rlType, setRlType] = useState('dpo');
  const [datasets, setDatasets] = useState<string[]>([]);
  const [valDatasets, setValDatasets] = useState<string[]>([]);
  const [tuner, setTuner] = useState<Tuner>('lora');
  const [plugins, setPlugins] = useState<string[]>([]);
  const [params, setParams] = useState<Record<string, string | number | boolean>>(() => ({ max_length: paramDefault('max_length', 'lora')! }));
  const [extraArgs, setExtraArgs] = useState('');
  /* Watched metrics: candidates preset per task type/algorithm (the convergence signals each algorithm's console header emits), all selected by default; switching type/algorithm resets to the new set, since the old algorithm's metrics (e.g. DPO rewards/margins) are noise for the new one. Free input allowed: any key=value appearing in a log line can be charted (the backend parser is generic). */
  const [watchMetrics, setWatchMetrics] = useState<string[]>(WATCH_METRICS.sft);
  const restoredWatchMetrics = useRef<{ key: string; values: string[] } | null>(null);
  useEffect(() => {
    const key = taskType === 'rl' ? rlType : taskType;
    const restored = restoredWatchMetrics.current;
    restoredWatchMetrics.current = null;
    // 模板恢复优先于算法的默认指标；用户切换算法后仍恢复该算法默认值。
    setWatchMetrics(restored?.key === key ? restored.values : WATCH_METRICS[key] ?? WATCH_METRICS.sft);
  }, [taskType, rlType]);
  const [gpuSel, setGpuSel] = useState<GpuSelection>(EMPTY_GPU_SELECTION);
  /* Online RL dual-group GPU assignment (actor/sampler); groups is the raw comma-separated string, parsed in the derived function */
  const [rlPlacement, setRlPlacement] = useState<RlPlacement>({ placement: 'standalone', groups: '' });
  /* Parallel plan (adjusted in the GPU & sharding modal, written back live to the command preview and submission); default = pure DP on transformers */
  const [plan, setPlan] = useState<ParallelPlan>(defaultPlan());
  /* Reward rule-name registry (decides whether an orm/prm entry is a rule name or a model id, i.e. whether it occupies a group) */
  const [ormRules, setOrmRules] = useState<{ orm: string[]; prm: string[] }>({ orm: [], prm: [] });
  const [submitting, setSubmitting] = useState(false);
  /** Catalog part of the model candidates (registry + local ckpts); the remote list is merged on top */
  const [baseModelOptions, setBaseModelOptions] = useState<SearchOption[]>([]);
  /* Expo: the models the remote twinkle-server can train sit on top of the dropdown, so a visitor
     picks one without typing. Needs the visitor's token (sent in a header, never stored server-side). */
  const sessionToken = token && token !== '***' ? token : '';
  const remoteListingEnabled = (launch === 'expo' || params.mode === 'remote') && (launch !== 'expo' || !!sessionToken);
  const remoteListingToken = typeof params.server_api_key === 'string' ? params.server_api_key : sessionToken;
  const remoteListingBase = typeof params.server_base_url === 'string' ? params.server_base_url : settings.serverBaseUrl;
  const remoteModels = useRemoteModels(remoteListingEnabled, {
    token: remoteListingToken,
    base: remoteListingBase,
  });
  const modelOptions = useMemo<SearchOption[]>(() => {
    if (!remoteModels.length) return baseModelOptions;
    /* Twinkle Server (and expo, which trains remotely): the server's get_server_capabilities is the
       authority - models outside its supported_models fail remotely anyway (e.g. FP8 bases), so the
       Hub group shrinks to the supported list. Local-cache candidates stay visible under the
       grayed-out Local tab (display only); a failed or empty listing keeps the full catalog. */
    return [
      ...remoteModels.map((id) => ({ value: id, group: 'hub' as const, badge: 'Base', hint: t('tn.remoteModel') })),
      ...baseModelOptions.filter((o) => o.group === 'local'),
    ];
  }, [baseModelOptions, remoteModels, t]);
  /* Local training checkpoints: a picked one lands on model/adapters through this hook. */
  const ckptField = useCkptModelField(setModel, (path) => setParam('adapters', path));
  /* Local LoRA checkpoints, offered as --adapters candidates: "pick an adapter" is how a user says "continue training this LoRA" without knowing the flag */
  const [loraCkpts, setLoraCkpts] = useState<CkptEntry[]>([]);

    /* The user's remote LoRA checkpoints for the continue-from field in remote mode (one twinkle:// uri per ckpt, the hub id once pushed).
     Needs a credential - the machine-side key in normal mode, the session token in expo. */
  const { loras: remoteLoras } = useRemoteLoras(remoteListingEnabled, {
    token: remoteListingToken,
    base: remoteListingBase,
  });
  const remoteLoraOptions = useMemo<SearchOption[]>(
    () => remoteLoras.flatMap((l) => l.checkpoints.map((c) => remoteLoraOption(l, c))),
    [remoteLoras],
  );
  const [datasetCatalog, setDatasetCatalog] = useState<CatalogEntry[]>([]);
  /* Candidates follow the current shape: a preference family cannot train a plain SFT dataset, so switching algorithm narrows the dropdown (free input still accepts anything) */
  const datasetOptions = useMemo<SearchOption[]>(
    () => datasetCatalog.filter((d) => datasetFits(d.tags, taskType, rlType)).map(datasetOption),
    [datasetCatalog, taskType, rlType],
  );
  const [pluginOptions, setPluginOptions] = useState<SearchOption[]>([]);
  /* Visual preflight state: model structure and dataset samples are both manually triggered (first use needs hub network/download); gpuList gives the memory estimate its baseline (local GPU memory). Old results are discarded on model/dataset switch. */
  const [structure, setStructure] = useState<ModelStructure | null>(null);
  const [structureLoading, setStructureLoading] = useState(false);
  const [structureError, setStructureError] = useState<string | null>(null);
  const [previewRows, setPreviewRows] = useState<DatasetPreviewRow[] | null>(null);
  const [previewTruncated, setPreviewTruncated] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewN, setPreviewN] = useState(5);
  const [gpuList, setGpuList] = useState<GpuInfo[]>([]);

  useEffect(() => {
    listGpus().then(setGpuList).catch(() => {
      /* No driver / no GPUs: the VRAM estimate falls back to no baseline for comparison */
    });
  }, []);

  const loadStructure = () => {
    if (!model.trim()) return;
    setStructureLoading(true);
    setStructureError(null);
    fetchModelStructure(model.trim())
      .then(setStructure)
      .catch((e) => setStructureError(String(e instanceof Error ? e.message : e)))
      .finally(() => setStructureLoading(false));
  };

  const loadPreview = () => {
    const ds = datasets[0];
    if (!ds) return;
    setPreviewLoading(true);
    setPreviewError(null);
    fetchDatasetPreview(ds, previewN)
      .then((r) => {
        setPreviewRows(r.rows);
        setPreviewTruncated(r.truncated);
      })
      .catch((e) => {
        setPreviewError(String(e instanceof Error ? e.message : e));
        setPreviewRows(null);
      })
      .finally(() => setPreviewLoading(false));
  };

  useEffect(() => {
    setStructure(null);
    setStructureError(null);
  }, [model]);

  useEffect(() => {
    setPreviewRows(null);
    setPreviewError(null);
  }, [datasets[0]]);

  /* Required-identity gate for self-cognition datasets: {{NAME}}/{{AUTHOR}} placeholders in the QA are replaced via --model_name/--model_author; without them the model trains on literal placeholders and learns no concrete name (falling back to base cognition at inference). Both keys go through the params dict (key = CLI flag), shared by command preview and backend assembly, zero assembly changes. */
  const selfCognition = datasets.some((d) => d.includes('self-cognition'));
  /* Form inputs for the memory estimate (CLI defaults when empty): LoRA r / batch / seq / checkpoint */
  const loraRank = Number(params.lora_rank) > 0 ? Number(params.lora_rank) : 8;
  const mBatch = Number(params.per_device_train_batch_size) > 0 ? Number(params.per_device_train_batch_size) : 1;
  const mSeqLen = Number(params.max_length) > 0 ? Number(params.max_length) : 2048;
  const mGradCkpt = params.gradient_checkpointing === true;
  /* Baseline: local mode takes the smallest memory among selected GPUs (the narrowest card wins when card types differ); cluster mode estimates from local card type. GpuInfo.total/used is in MiB (nvidia-smi convention) while the estimate is in bytes; multiply by 1024^2 to align */
  const selectedTotals = gpuSel.mode === 'local'
    ? gpuSel.cards.map((c) => gpuList.find((g) => g.index === c)?.total ?? 0).filter(Boolean)
    : [];
  const estCardBytes =
    gpuSel.mode === 'local'
      ? selectedTotals.length
        ? Math.min(...selectedTotals) * 1024 * 1024
        : 0
      : gpuSel.mode === 'cluster'
        ? (gpuList[0]?.total ?? 0) * 1024 * 1024
        : 0;
  const estCardLabel =
    gpuSel.mode === 'local' && gpuSel.cards.length
      ? t('tn.cardsList', { ids: gpuSel.cards.join(',') })
      : gpuSel.mode === 'cluster'
        ? t('tn.byLocalType', { name: gpuList[0]?.name ?? '' })
        : '';

  useEffect(() => {
    /* Model candidates assembled in one shot: the registry list (python probe, seconds) and local ckpts (live scan, milliseconds) each setting state on arrival would overwrite one another (the earlier wholesale set is wiped by the later); wait for both and concatenate once, ckpts first. The registry has 1000+ entries and an empty keyword truncates the dropdown to the first 50, so anything later never shows. Either path failing yields an empty array without blocking the other. */
    void Promise.all([
      listCatalog()
        .then((c) => {
          setDatasetCatalog(c.datasets);
          return c.models;
        })
        .catch(() => [] as CatalogEntry[]),
      listCkptCatalog(),
    ]).then(([models, ckpts]) => {
      setBaseModelOptions([...ckpts.map(ckptOption), ...models.map(modelOption)]);
      ckptField.setCheckpoints(ckpts);
      setLoraCkpts(ckpts.filter((c) => c.kind === 'lora'));
    });
    listPlugins()
      .then((ps) =>
        setPluginOptions(
          ps.map((p) => ({
            value: p.source,
            label: p.id,
            /* Type label and remark go into the hint so the dropdown shows what the plugin does */
            hint: [p.tags.join(' · '), p.note].filter(Boolean).join(' — ') || undefined,
          })),
        ),
      )
      .catch(() => {
        /* Same as above */
      });
  }, []);

  /* 'New from this template' entry: ?from=<task id> prefills all form fields of that run (params only refills keys the form knows; values written via extra args are restored as-is). */
  useEffect(() => {
    const from = searchParams.get('from');
    /* AI prefill and template clone are mutually exclusive: with prefill present, the template task isn't restored */
    if (!from || prefill) return;
    listTrains()
      .then((tasks) => {
        const src = tasks.find((x) => x.id === from) as TrainTaskInfo | undefined;
        if (!src) return;
                /* Code tasks have no CLI form fields to restore: keep the form empty */
        if (src.taskType === 'code') return;
        setModel(src.model);
        setTaskType(src.taskType);
        if (src.params.rl_type) setRlType(String(src.params.rl_type));
        setDatasets([...src.datasets]);
        setValDatasets(src.valDatasets ?? []);
        setTuner(src.tuner);
        setPlugins([...src.plugins]);
        if (src.watchMetrics !== undefined) {
          const values = [...src.watchMetrics];
          restoredWatchMetrics.current = { key: src.taskType === 'rl' ? String(src.params.rl_type ?? rlType) : src.taskType, values };
          setWatchMetrics(values);
        }
        const known: Record<string, string | number | boolean> = {};
        for (const f of ALL_PARAMS) {
          if (src.params[f.key] !== undefined && src.params[f.key] !== '') known[f.key] = src.params[f.key];
        }
        /* rl_type is managed by a dedicated selector, not part of the params form surface */
        delete known.rl_type;
        /* adapters/model_name/model_author and the remote continue-from / push fields are managed outside ALL_PARAMS and must be merged into known for restore: setParams(known) is a wholesale replace, an earlier setParam would be wiped by batch order. */
        for (const k of ['adapters', 'model_name', 'model_author', 'resume_from_checkpoint', 'resume_only_model', 'push_to_hub'] as const) {
          const v = src.params[k];
          if (typeof v === 'string' && v) known[k] = v;
          else if (v === true) known[k] = true;
        }
        setParams({ max_length: paramDefault('max_length', src.tuner)!, ...known });
        setExtraArgs(src.extraArgs ?? '');
        setGpuSel(
          src.gpus?.length
            ? { ...EMPTY_GPU_SELECTION, mode: 'local', cards: src.gpus }
            : src.gpuCount || src.rayAddress
              ? { ...EMPTY_GPU_SELECTION, mode: 'cluster', count: src.gpuCount, rayAddress: src.rayAddress ?? '' }
              : EMPTY_GPU_SELECTION,
        );
      })
      .catch(() => {
        /* Backend unreachable: keep the form empty */
      });
  }, [searchParams]);

  /* Prefill from the home-page AI creation tool: read on mount (reading clears it); missing fields are silently ignored. Lands in the CLI form. */
  useEffect(() => {
    if (!prefill) return;
    const f = prefill.fields;
    if (typeof f.model === 'string' && f.model.trim()) setModel(f.model.trim());
    if (f.taskType === 'pt' || f.taskType === 'rl') setTaskType(f.taskType);
    if (typeof f.rlType === 'string' && f.rlType) setRlType(f.rlType);
    if (Array.isArray(f.datasets)) setDatasets(f.datasets.map(String).filter(Boolean));
    if (Array.isArray(f.valDatasets)) setValDatasets(f.valDatasets.map(String).filter(Boolean));
    if (f.tuner === 'full' || f.tuner === 'trainable_tokens') setTuner(f.tuner);
    if (Array.isArray(f.plugins)) setPlugins(f.plugins.map(String).filter(Boolean));
    if (f.params && typeof f.params === 'object' && !Array.isArray(f.params)) {
      const kv: Record<string, string | number | boolean> = {};
      for (const [k, v] of Object.entries(f.params)) {
        if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') kv[k] = v;
      }
      /* remote=true (the AI asked the user first on a GPU-less machine): the run location switches to the ModelScope training service; the server address/token effects below fill the rest like a manual switch */
      if (f.remote === true) kv.mode = 'remote';
      setParams({ max_length: paramDefault('max_length', tuner)!, ...kv });
    } else if (f.remote === true) {
      setParams((prev) => ({ ...prev, mode: 'remote' }));
    }
    if (Array.isArray(f.gpus) && f.gpus.length) {
      setGpuSel({ ...EMPTY_GPU_SELECTION, mode: 'local', cards: f.gpus.map(Number).filter(Number.isInteger) });
    }
    /* Ray cluster address for AI prefill: a separate branch (may arrive together with card count); functional update doesn't overwrite the tier assembled above */
    if (typeof f.ray_address === 'string' && f.ray_address.trim()) {
      setGpuSel((prev) => ({ ...prev, rayAddress: f.ray_address as string }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setParam = (key: string, v: string | number | boolean | undefined) =>
    setParams((prev) => {
      const next = { ...prev };
      if (v === undefined || v === '' || v === false) delete next[key];
      else next[key] = v;
      return next;
    });

  /* Switching algorithm = switching parameter panel: the old algorithm's proprietary flags must not follow into the new command. dpo has no num_generations; leftover flags are either rejected by the CLI or semantically wrong. Shared keys exist in both panels and are naturally kept when switching. */
  const changeRlType = (next: string) => {
    setRlType(next);
    const nextKeys = new Set((RL_PARAMS[next] ?? []).map((f) => f.key));
    setParams((prev) => {
      const cleaned = { ...prev };
      let changed = false;
      for (const f of Object.values(RL_PARAMS).flat()) {
        if (!nextKeys.has(f.key) && cleaned[f.key] !== undefined) {
          delete cleaned[f.key];
          changed = true;
        }
      }
      return changed ? cleaned : prev;
    });
  };

  /* Run-mode switch: local is the CLI default, so selecting 'local' drops --mode (back to the unselected default display); leaving remote also clears both server fields (they have a fallback chain — settings/hub default — that refills on switch-back, so wiping the task-level copy costs nothing). Ray-side values (ray_exp_name, cluster address) are deliberately KEPT: they are pure user input with no fallback source, the preview (L570) / server-side build (L2167) / submit (L682) layers all already filter them by mode, so keeping them matches the GPU-selection behavior — hidden ≠ revoked. */
  const changeMode = (next: string) => {
    setParam('mode', next === 'local' ? undefined : next);
    if (next !== 'remote') {
      /* The remote server address, its key and the twinkle:// LoRA picked for continue-from only
         exist on that server: a local run could not open any of them */
      setParams((prev) => {
        const cleaned = { ...prev };
        delete cleaned.server_base_url;
        delete cleaned.server_api_key;
        if (typeof cleaned.resume_from_checkpoint === 'string' && cleaned.resume_from_checkpoint.startsWith('twinkle://')) {
          delete cleaned.resume_from_checkpoint;
          delete cleaned.resume_only_model;
        }
        return cleaned;
      });
    }
  };

  /* Remote server address prefill: demo mode locks training to remote (mode pinned to remote + default address prefilled); logged-in normal mode also prefills (editable, mode not pinned). Source: settings.serverBaseUrl, which at boot already carries the deployment default (TRAINBENCH_SERVER_BASE_URL) when the user set none; the public hub gateway is the last resort (ms). Waits for the settings to load: this page's effects run before the provider's load effect, so the setting is still empty on the first pass. The token never enters form state; it is injected from the login session on submit so it can't appear in the command preview or anywhere echoable. Depends on launch/token (refills if login state changes mid-way). */
  useEffect(() => {
    if (!settingsLoaded) return;
    const fallback = settings.serverBaseUrl || EXPO_SERVER_URL;
    if (launch === 'expo') {
      setParams((prev) => ({
        ...prev,
        mode: 'remote',
        server_base_url: prev.server_base_url || fallback,
      }));
      return;
    }
    if (token && params.mode === 'remote') {
      setParams((prev) => (prev.server_base_url ? prev : { ...prev, server_base_url: fallback }));
    }
    /* params.mode in deps: changeMode drops server_base_url when leaving remote (dead-flag cleanup), so
       switching back to remote must re-offer the prefilled address - without this dependency the effect
       never re-runs on mode switches and the field comes back empty (user-reported: settings address
       visible on first entry, gone after local→remote round trip). Empty-only refill: a user-cleared or
       hand-typed value is never overwritten. */
  }, [launch, token, params.mode, settings.serverBaseUrl, settingsLoaded]);

  /* Run location drives GPU allocation: local (default) = pick local GPUs / declare card count; ray = declare count only (actual placement by the ray scheduler; local CUDA_VISIBLE_DEVICES doesn't apply); remote (Twinkle Server) = training runs on the remote server, no local GPUs to assign, whole group hidden. */
  const isRemoteMode = params.mode === 'remote';
  /* remote trains LoRA only (the server rejects the rest on /api/train): the tuner dropdown offers LoRA
     alone and a tuner carried over from a local/ray form or a template is reset to lora */
  useEffect(() => {
    if (isRemoteMode && tuner !== 'lora') setTuner('lora');
  }, [isRemoteMode, tuner]);
    /* remote pushes the finished LoRA to ModelScope by default ({user}/{model}-{time} via the server token), so a shared-host visitor keeps a durable copy.
     Entering remote sets it when unset; leaving remote drops it (local push needs an explicit hub_model_id). */
  useEffect(() => {
    setParams((prev) => {
      if (isRemoteMode) return prev.push_to_hub === undefined ? { ...prev, push_to_hub: true } : prev;
      if (prev.push_to_hub === undefined) return prev;
      const { push_to_hub: _drop, ...rest } = prev;
      return rest;
    });
  }, [isRemoteMode]);
  /* Continue from a remote LoRA: resume_from_checkpoint takes the twinkle:// uri or a hub id typed
     freely; resume_only_model starts a new run from its weights. A listed pick also fills the base model. */
  const onPickRemoteLora = (v: string) => {
    if (v) {
      setParams((prev) => ({ ...prev, resume_from_checkpoint: v, resume_only_model: true }));
    } else {
      setParam('resume_from_checkpoint', undefined);
      setParam('resume_only_model', undefined);
    }
    const hit = remoteLoras.find((l) => l.checkpoints.some((c) => c.uri === v));
    if (hit) setModel(hit.baseModel);
  };
  const isRayMode = params.mode === 'ray';
  /* Converge the GPU tier when run mode changes: ray forces cluster, local forces local. The other tier's selection
     (card ids / declared count / ray address) is deliberately KEPT, not cleared: it stays hidden while inactive, the
     command preview and the submit payload already filter by run mode, and keeping it matches the remote behavior
     (remote returns early) — hidden ≠ revoked, the user's explicit picks survive a mode round-trip instead of being
     silently wiped. Depends only on run mode: under local both tiers are freely switchable, and watching gpuSel.mode
     would immediately snap the user's manual switch to 'declare count' back (making it unclickable). */
  useEffect(() => {
    if (isRemoteMode) return;
    const wanted = isRayMode ? 'cluster' : 'local';
    if (gpuSel.mode !== wanted) setGpuSel((s) => ({ ...s, mode: wanted }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isRemoteMode, isRayMode]);
  /* Total GPU pool: always 0 for remote (remote execution uses no local cards); local tier takes the checked count, declare tier takes the declared number */
  const totalGpus = isRemoteMode
    ? 0
    : gpuSel.mode === 'local'
      ? gpuSel.cards.length
      : (gpuSel.count ?? 0);
  /* Online RL (the 4 algorithms whose rollout uses a separate sampler) needs actor/sampler dual-group placement; the offline family and sft/pt stay single-group: process count = whole pool */
  const isOnlineRl = taskType === 'rl' && ONLINE_RL_TYPES.includes(rlType);
  /* GKD model teachers use a training mesh; sampler teachers use an independent tp/dp inference mesh. */
  const plannerExtra = useMemo(() => parseExtraKv(extraArgs), [extraArgs]);
  const teacherList = (() => {
    const v = params.teacher_model ?? plannerExtra.teacher_model;
    return typeof v === 'string' && v.trim() ? v.trim().split(/\s+/).filter(Boolean) : [];
  })();
  const teacherAdapters = params.teacher_adapters ?? plannerExtra.teacher_adapters;
  const hasTeacherAdapters = typeof teacherAdapters === 'string' && Boolean(teacherAdapters.trim());
  const selfDistill = teacherList.length === 1 && teacherList[0] === model.trim() && !hasTeacherAdapters;
  const teacherCount = isOnlineRl && teacherList.length > 0 && !selfDistill ? teacherList.length : 0;
  /* The teacher-segment constraint only applies to GKD: each distinct teacher owns one auxiliary segment. grpo's auxiliary segments mix ref+teacher (RLSD/SDAR teacher is always 1 group, count from deriveGroups); passing the same constraint would mistake ref segments for teacher segments. */
  const teacherOpts: RlTeacherOpts = isOnlineRl && teacherCount > 0 && rlType === 'gkd'
    ? { teacherCount, teacherRequired: true }
    : {};
  const rlInfo = parseRlPlacement(rlPlacement, totalGpus, teacherOpts, t);
  /* Fallback shape when the segment string mismatches or is empty (training group takes the remainder, 1 card per other segment): the group list always takes the full structure, otherwise the modal and segment-count validation drift with the degraded list; the mismatch is repaired by the reset effect below */
  const fallbackInfo: RlPlacementInfo = {
    valid: false,
    actorCards: Math.max(1, totalGpus - (rlPlacement.placement === 'standalone' ? 1 : 0)),
    samplerCards: rlPlacement.placement === 'standalone' ? 1 : 0,
    auxSegments: [],
    auxCards: 0,
    totalCards: totalGpus,
  };
  /* Group list (derived from algorithm/fields, aligned with each recipe's group_requests) + parallel plan -> CLI flags: the GPU & sharding modal (persisted on confirm), command preview and submission all share this source; non-online RL degrades to a single training group. params merges the extra-args whitelist KV: beta/ref_model/teacher_model/calculate_KL written via --flag really change the *_group_requests criteria, so display and command share this source. */
  const groups = deriveGroups({
    taskType,
    rlType: isOnlineRl ? rlType : undefined,
    tuner,
    params: { ...params, ...plannerExtra },
    model: model.trim(),
    nproc: totalGpus,
    rlInfo: isOnlineRl ? (rlInfo.valid ? rlInfo : fallbackInfo) : undefined,
    ormRules: ormRules.orm,
    prmRules: ormRules.prm,
  });
  /* Under remote the parallel layout is owned entirely by the server-side deployment config (the CLI's build_dp_mesh only serves local/ray; auxiliary specs are rejected fail-loud under remote). Parallel-plan flags never enter a remote command, and plan state restores as-is when switching back to local. */
  const planFlagMap = isRemoteMode ? {} : planFlags(plan, groups);
  /* Physical segment count the user must fill (RlGpuPlanner alignment check): colocate = 1 training segment, standalone = train + sampler; auxiliary groups expand by count (K teachers / N orm models, one segment each) */
  const expectedSegments = (rlPlacement.placement === 'colocate' ? 1 : 2)
    + groups.filter((g) => g.key !== 'model' && g.key !== 'sampler').reduce((a, g) => a + g.count, 0);
  /* Backfill the default allocation when segments and group structure mismatch on first entry or after an algorithm/placement switch: training group takes the remainder, 1 card per other segment (the usual source of per-group card counts is the segment string derived from spec on modal confirm) */
  useEffect(() => {
    if (!isOnlineRl) return;
    const segmentCount = rlInfo.valid ? (rlPlacement.placement === 'colocate' ? 1 : 2) + rlInfo.auxSegments.length : 0;
    if (rlInfo.valid && segmentCount === expectedSegments) return;
    const others = expectedSegments - 1;
    const defaultGroups = [Math.max(1, totalGpus - others), ...Array.from({ length: others }, () => 1)].join(',');
    if (rlPlacement.groups !== defaultGroups) setRlPlacement((prev) => ({ ...prev, groups: defaultGroups }));
  }, [isOnlineRl, rlInfo, expectedSegments, rlPlacement.placement, rlPlacement.groups, totalGpus]);
  /* orm/prm rule-name registry: fetched once and cached (falls back to an empty list on failure; entries are then all treated as model ids) */
  useEffect(() => {
    let alive = true;
    listOrmRules().then((r) => { if (alive) setOrmRules(r); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  /* Process count (--nproc_per_node): online RL takes the training group's card count, everything else the whole pool; flag only when >1 */
  const nproc = isOnlineRl && rlInfo.valid ? rlInfo.actorCards : totalGpus;

  /* Parameter keys active in the current mode (paramFieldsFor shares its source with the page render conditions): params KV persists across modes (values aren't cleared when the page hides fields), so command preview and submission both drop condition keys outside the active surface. Otherwise leftover flags reach the command line and get rejected or silently lose meaning (the AI's always-full writable set makes such leftovers likelier; this final filter is its opposite-side gate). */
  const activeFields = paramFieldsFor(taskType, rlType, tuner, { ...params, ...plannerExtra });
  const effectiveKeys = new Set(activeFields.map((f) => f.key));
  const activeRlParams = (RL_PARAMS[rlType] ?? []).filter((f) => effectiveKeys.has(f.key));
  const dropScoped = (k: string) => SCOPED_PARAM_KEYS.has(k) && !effectiveKeys.has(k);

  const preview = useMemo(() => {
    /* rl algorithms are carried via --rl_type (params key = flag name); sft/pt have none */
    const effectiveParams: Record<string, string | number | boolean> =
      taskType === 'rl' ? { ...withRlDefaults(params, rlType, plannerExtra), rl_type: rlType } : { ...params };
    /* Session token as server credential: shown as a placeholder (real value injected on submit). Demo mode pins remote */
    if (launch === 'expo') {
      effectiveParams.mode = 'remote';
      effectiveParams.server_api_key = t('tn.cmdToken');
    } else if (token && token !== '***' && params.mode === 'remote') {
      effectiveParams.server_api_key = t('tn.cmdToken');
    }
    const flagLines = [
      `--model ${shellWord(model || t('tn.cmdModel'))}`,
      datasets.length ? `--dataset ${datasets.map(shellWord).join(' ')}` : `--dataset ${shellWord(t('tn.cmdDatasetPh'))}`,
      ...(valDatasets.length ? [`--val_dataset ${valDatasets.map(shellWord).join(' ')}`] : []),
      `--tuner ${tuner}`,
      ...(plugins.length ? [`--external_plugins ${plugins.map(shellWord).join(' ')}`] : []),
      ...(nproc > 1 ? [`--nproc_per_node ${nproc}`] : []),
      /* Online RL dual-group placement: the CLI default is colocate, standalone must be declared explicitly */
      ...(isOnlineRl && rlInfo.valid ? [`--sampler_mode ${rlPlacement.placement}`] : []),
      /* Parallel-plan flags (written back live from the modal): backend choice and per-group spec / vllm engine shape */
      ...Object.entries(planFlagMap).map(([k, v]) => `--${k} ${shellWord(String(v))}`),
      /* Run-location fields filtered by the same source as assembly (see backend buildTrainArgs): stale values from other modes don't enter the preview */
      ...Object.entries(effectiveParams).flatMap(([k, v]) => {
        /* Final filter (same as submission): stale keys from other modes don't enter the preview; the preview is the command */
        if (dropScoped(k)) return [];
        if ((k === 'server_base_url' || k === 'server_api_key') && effectiveParams.mode !== 'remote') return [];
        if (k === 'ray_exp_name' && effectiveParams.mode !== 'ray') return [];
        if (k === 'server_api_key') return [`--${k} ${shellWord(t('tn.cmdToken'))}`];
        const list = ALL_PARAMS.find((f) => f.key === k)?.kind === 'list' || k === 'target_modules';
        const words = list ? String(v).split(/\s+/).filter(Boolean).map(shellWord).join(' ') : shellWord(String(v));
        return [`--${k} ${words}`];
      }),
      ...(extraArgs.trim() ? [extraArgs.trim()] : []),
      t('tn.cmdOutputDir'),
    ];
    const command = [
      /* Local GPU ids only matter for local runs: ray is placed by the cluster scheduler and remote runs elsewhere, so leftover local picks don't enter the command in either mode */
      ...(gpuSel.mode === 'local' && gpuSel.cards.length && !isRemoteMode && !isRayMode
        ? [`CUDA_VISIBLE_DEVICES=${gpuSel.cards.join(',')}`]
        : []),
      /* ray mode with a cluster address: spawn injects it via RAY_ADDRESS (preview shows it as-is). Empty -> not shown; the backend also injects only when set, and the CLI default connects to the local cluster (auto) */
      ...(isRayMode && gpuSel.rayAddress.trim() ? [`RAY_ADDRESS=${shellWord(gpuSel.rayAddress.trim())}`] : []),
      `USE_SWIFT_V5=1 swift ${taskType}`,
      ...flagLines.map((l) => `    ${l}`),
    ].join(' \\\n');
    return `${t('tn.cmdComment')}\n${command}`;
  }, [model, taskType, rlType, datasets, valDatasets, tuner, plugins, nproc, params, plannerExtra, extraArgs, gpuSel, launch, token,
    isOnlineRl, rlPlacement, planFlagMap, isRemoteMode, isRayMode, t]);

  /* Submit: returns a failure reason on failure (fed back to the model by the AI assistant's submit_form so it can self-correct and retry); null = success. Page-side gates mirror CLI validation (GRPO requiring a reward or teacher signal is a hard CLI validate rule, moved to the submit gate to save a spawn). */
  const submit = async (): Promise<string | null> => {
    if (!model.trim()) {
      toast.error(t('tn.errModel'));
      return t('tn.errModel');
    }
    /* Remote + a local checkpoint path: the server cannot resolve machine-local paths (real-world failure: 404 on /api/v1/model/<local-path>/healthz). The picker already grays local candidates out; this gate covers values that bypass it (template prefill, AI-filled, custom input). */
    if (isRemoteMode && model.trim().startsWith('/')) {
      toast.error(t('tn.errRemoteLocalModel'));
      return t('tn.errRemoteLocalModel');
    }
    if (!datasets.length) {
      toast.error(t('tn.errDataset'));
      return t('tn.errDataset');
    }
    /* self-cognition identity required: without it the model trains on literal {{NAME}} placeholders; see the hint beside the field */
    if (selfCognition && (!String(params.model_name ?? '').trim() || !String(params.model_author ?? '').trim())) {
      toast.error(t('tn.errCognition'));
      return t('tn.errCognition');
    }
    /* Online RL: reject submission and name the reason when dual-group placement is invalid (empty / exceeds card count / not evenly divisible) */
    if (isOnlineRl && !rlInfo.valid) {
      toast.error(rlInfo.error ?? t('tn.errRlFirst'));
      return rlInfo.error ?? t('tn.errRlFirst');
    }
    /* GRPO learns from reward channels or a teacher signal; CLI validate accepts either. Extra args participate in the same merged view as group planning. */
    if (taskType === 'rl' && rlType === 'grpo' && !hasGrpoLearningSignal(params, plannerExtra)) {
      toast.error(t('tn.errNoReward'));
      return t('tn.errNoReward');
    }
    /* RFT doesn't consume a prm channel: CLI fail-loud (ValueError: RFT does not consume a --prm channel), moved to the submit gate, aligned with group display (no prm group) */
    if (taskType === 'rl' && rlType === 'rft' && String(params.prm ?? plannerExtra.prm ?? '').trim()) {
      toast.error(t('tn.errRftPrm'));
      return t('tn.errRftPrm');
    }
    /* Demo-mode-only check: remote credentials come from the login session; no login means no usable server token */
    if (launch === 'expo' && !token) {
      toast.error(t('tn.errLoginExpo'));
      return t('tn.errLoginExpo');
    }
    setSubmitting(true);
    try {
      /* Session token as server credential (never stored in the form): demo mode pins remote; a real in-session token injects under remote too; a masked ('***') or absent token leaves the credential to the server-side chain (server key > MS token > env). A manually typed value passes through as-is. */
      const submitParams =
        launch === 'expo'
          ? { ...params, mode: 'remote', server_api_key: token }
          : token && token !== '***' && params.mode === 'remote'
            ? { ...params, server_api_key: token }
            : params;
      const defaultedParams = taskType === 'rl' ? withRlDefaults(submitParams, rlType, plannerExtra) : submitParams;
      /* Final filter (same as command preview): stale keys from other modes aren't persisted with the task */
      const filteredParams = Object.fromEntries(
        Object.entries(defaultedParams).filter(([k]) => !dropScoped(k)),
      );
      const id = await startTrain({
        model: model.trim(),
        taskType,
        datasets,
        ...(valDatasets.length ? { valDatasets } : {}),
        tuner,
        plugins,
        /* For rl the algorithm is merged into params (key=rl_type -> --rl_type); sft/pt as-is */
        ...(taskType === 'rl'
          ? {
              params: {
                ...filteredParams,
                rl_type: rlType,
                /* Online RL dual-group placement flags (same source as command preview) */
                ...(isOnlineRl && rlInfo.valid ? { sampler_mode: rlPlacement.placement } : {}),
                /* Parallel-plan flags (written back live from the modal, same source as command preview) */
                ...planFlagMap,
              },
            }
          : { params: filteredParams }),
        ...(extraArgs.trim() ? { extraArgs: extraArgs.trim() } : {}),
        ...(watchMetrics.length ? { watchMetrics } : {}),
        /* Demo mode uses no local GPUs (training runs on the remote server); same for Twinkle Server mode. Local card ids/count are meaningless for remote training and aren't submitted. */
        ...(launch !== 'expo' && !isRemoteMode && gpuSel.mode === 'local'
          ? gpuSel.cards.length
            ? { gpus: gpuSel.cards }
            : {}
          : launch !== 'expo' && !isRemoteMode && gpuSel.count
            ? { gpuCount: gpuSel.count }
            : {}),
        /* ray mode cluster address: task-level snapshot field (injected via the env channel, not in params/args) */
        ...(launch !== 'expo' && !isRemoteMode && isRayMode && gpuSel.rayAddress.trim()
          ? { rayAddress: gpuSel.rayAddress.trim() }
          : {}),
      });
      toast.success(t('tn.started'));
      /* The list moved under the history tab; /train is the form itself now */
      navigate('/train/history');
      return null;
    } catch (e) {
      toast.error(String(e));
      return String(e);
    } finally {
      setSubmitting(false);
    }
  };

  /* Fields handed to the AI assistant (always the full set): structured core items + every parameter-registry key. The page only renders fields active in the current mode, but the AI's writable surface isn't trimmed by mode: the pageTools schema is a per-turn snapshot, and trimming would make the model judge a field 'not in the list' and not even try (has happened: the user had to manually click two tier switches first, splitting one config into two round-trips). Activity is expressed by the active predicate: proposal validation evaluates against the virtual mode 'after this batch applies' and the receipt names the missing condition fields otherwise. task_type/rl_type must be listed (otherwise the model writes the algorithm name into unrelated enum fields like tuner; has happened: grpo written into training method). Password-like fields (server credentials) aren't exposed to the AI; bool fields are expressed as true/false enums and converted back on apply. The final command-assembly filter (dropScoped) and this full set are opposite gates: everything is writable, but only values active in the current mode reach the command. */
  const paramCfg = (
    f: ParamField,
    active?: ConfigField['active'],
    scopeNote?: string,
  ): ConfigField => ({
    key: f.key,
    label: `${f.key}（${t(f.label)}）`,
    value: String(params[f.key] ?? ''),
    ...(f.kind === 'bool'
      ? { options: ['true', 'false'] as const }
      : f.kind === 'select' && f.options
        ? { options: f.options.map((o) => o.value) }
        : {}),
    ...(active ? { active } : {}),
    ...(scopeNote ? { scopeNote } : {}),
    apply: (v: string) => setParam(f.key, f.kind === 'bool' ? v === 'true' : v),
  });
  /* Online-family predicate and condition text: shared by sampler_mode / reward channels / vLLM memory ratio */
  const onlineRlActive = (v: Record<string, string>) => v.task_type === 'rl' && ONLINE_RL_TYPES.includes(v.rl_type ?? '');
  const ONLINE_RL_SCOPE = 'task_type=rl and rl_type in the online family (grpo/ppo/rft/gkd)';
  const fields: ConfigField[] = [
    { key: 'task_type', label: 'task_type (task type)', value: taskType, options: ['sft', 'pt', 'rl'], apply: (v) => setTaskType(v as TaskType) },
    /* Same path as the page's algorithm selector (changeRlType also clears leftover algorithm values) */
    { key: 'rl_type', label: 'rl_type (RL algorithm, effective when task_type=rl)', value: rlType, options: RL_TYPE_OPTIONS.flatMap((g) => g.items.map((i) => i.value)), apply: changeRlType },
    { key: 'model', label: t('tn.modelLabel'), value: model, apply: ckptField.onChange },
    { key: 'adapters', label: t('tn.adaptersLabel'), value: String(params.adapters ?? ''), apply: (v) => setParam('adapters', v.trim()) },
    { key: 'dataset', label: t('tn.fDataset'), value: datasets.join(' '), apply: (v) => setDatasets(v.split(/[\s,]+/).filter(Boolean)) },
    { key: 'tuner', label: t('tn.tunerLabel'), value: tuner, options: isRemoteMode ? ['lora'] : ['lora', 'full', 'trainable_tokens'], apply: (v) => setTuner(v as Tuner) },
    { key: 'external_plugins', label: 'external_plugins (plugin files/dirs/hub ids, several separated by spaces)', value: plugins.join(' '), apply: (v) => setPlugins(v.split(/[\s,]+/).filter(Boolean)) },
    /* GPUs and RL placement: the AI only writes two coarse knobs (card ids/count, colocate/standalone); parallel_spec/segment string aren't written by it. The existing self-heal chain resets a mismatched segment string to the default allocation when card count or placement changes; fine mesh dimensions stay in the GPU & sharding modal. Without these two, if the AI switches task_type=rl while the pool stays unchanged, validation reports 'N cards exceed M available' and the AI can't fix that (GpuPicker/rlPlacement aren't in its writable surface). */
    {
      key: 'gpus',
      label: `gpus (${gpuSel.mode === 'local' ? 'local card ids, comma separated, e.g. 0,2,3; avoid cards in use' : 'declared card count, e.g. 4'})`,
      value: gpuSel.mode === 'local' ? gpuSel.cards.join(',') : String(gpuSel.count ?? ''),
      apply: (v) => {
        const nums = v.split(/[\s,]+/).map(Number).filter(Number.isInteger);
        setGpuSel(
          gpuSel.mode === 'cluster'
            ? { ...EMPTY_GPU_SELECTION, mode: 'cluster', count: nums[0], rayAddress: gpuSel.rayAddress }
            : { ...EMPTY_GPU_SELECTION, mode: 'local', cards: nums },
        );
      },
    },
    {
      key: 'ray_address',
      label: 'ray_address (Ray cluster address; effective when mode=ray, empty = local cluster auto)',
      value: gpuSel.rayAddress,
      active: (v) => v.mode === 'ray',
      scopeNote: 'mode=ray',
      apply: (v: string) => setGpuSel((prev) => ({ ...prev, rayAddress: v.trim() })),
    },
    {
      key: 'sampler_mode',
      label: 'sampler_mode (RL placement: colocate = sampler and training share the cards; standalone = sampler on its own cards, at least 2 cards)',
      value: rlPlacement.placement,
      options: ['colocate', 'standalone'] as const,
      active: onlineRlActive,
      scopeNote: ONLINE_RL_SCOPE,
      apply: (v: string) => setRlPlacement((prev) => ({ ...prev, placement: v as RlPlacement['placement'] })),
    },
    /* Reward channels and vLLM memory ratio (same source as the page's reward-channel section): GRPO needs a reward channel or teacher signal (CLI fail-loud, also gated at submit). Group planning (deriveGroups) reads params.orm/prm to expand reward groups; the rule-name list comes from the ormRules registry probe, and model ids are also accepted (one group per id); candidates go into orm's label for the model. The three fields needing extra guidance explicitly override label; generation_batch_size uses paramCfg defaults (i18n label/hint already present). */
    ...ONLINE_RL_PARAMS.map((f) => {
      const cfg = paramCfg(f, onlineRlActive, ONLINE_RL_SCOPE);
      if (f.key === 'orm') {
        cfg.label = `orm (${t('tf.orm')}; grpo needs a reward or teacher signal. Rule registry: ${ormRules.orm.join(' ') || '(probing, built-in rules such as accuracy are usable)'})`;
      } else if (f.key === 'prm') {
        cfg.label = `prm (${t('tf.prm')}; optional, can coexist with orm)`;
      } else if (f.key === 'vllm_gpu_memory_utilization') {
        cfg.label = 'vllm_gpu_memory_utilization (fraction of card memory vLLM takes under colocate; the default 0.9 starves co-located training, 0.5 is recommended)';
      }
      return cfg;
    }),
    /* Common and LoRA/RL-specific params: run-location fields (server_base_url, ray_exp_name) carry their condition via active (mode predicate) instead of being removed from the writable surface. Removal would make the model unable to find server_base_url when switching mode=remote and filling it in the same batch, another two-round-trip from snapshot lag. */
    ...TRAIN_PARAMS.flatMap((g) => g.fields)
      .filter((f) => f.kind !== 'password')
      .map((f) =>
        f.key === 'server_base_url'
          ? paramCfg(f, (v) => v.mode === 'remote', 'mode=remote')
          : f.key === 'ray_exp_name'
            ? paramCfg(f, (v) => v.mode === 'ray', 'mode=ray')
            : paramCfg(f),
      ),
    ...LORA_PARAMS.map((f) => paramCfg(f, (v) => v.tuner === 'lora', 'tuner=lora')),
    /* Union of RL-specific params across algorithms: active when any owning algorithm is selected */
    ...RL_PARAM_UNION.map(({ field, algos }) =>
      paramCfg(
        field,
        (v) => v.task_type === 'rl' && algos.includes(v.rl_type ?? '')
          && (!field.visibleWhen || field.visibleWhen(v)),
        `task_type=rl and rl_type in {${algos.join('/')}}`,
      ),
    ),
  ];

  const paramInput = (f: ParamField) => {
    const value = params[f.key];
    const suggested = paramDefault(f.key, tuner);
    if (f.key === 'target_modules') {
      /* Target-module picker: candidates = common module-name presets + this model's real module names from the model-structure probe (loraModules; old results discarded on model switch). Values are still space-joined into --target_modules and arbitrary names are accepted: candidates are a shortcut, not a whitelist. */
      const values = typeof value === 'string' ? value.split(/\s+/).filter(Boolean) : [];
      const probed = Object.keys(structure?.loraModules ?? {});
      const options = [...new Set([...COMMON_TARGET_MODULES, ...probed])].map((m) => ({ value: m, label: m }));
      return (
        <Field label={t(f.label)} hint={f.hint && t(f.hint)}>
          <TagInput
            values={values}
            onChange={(vs) => setParam(f.key, vs.join(' '))}
            options={options}
            placeholder={f.placeholderKey ? t(f.placeholderKey) : f.placeholder}
          />
        </Field>
      );
    }
    if (f.kind === 'bool') {
      return (
        <Field label={t(f.label)} hint={f.hint && t(f.hint)}>
          {/* Switch with a status label: a lone Switch in a grid cell looks empty */}
          <div className="flex h-8 items-center gap-2.5">
            <Switch checked={value === true} onCheckedChange={(c) => setParam(f.key, c)} />
            <span className="text-muted-foreground text-[12px]">{value === true ? t('tn.switchOn') : t('tn.switchOff')}</span>
          </div>
        </Field>
      );
    }
    if (f.kind === 'list') {
      /* List[str] flags: value stored space-joined in params, chip input. Candidates per field: orm/prm use the reward-rule registry (model ids via free input), teacher_model uses the model list. */
      const vals = typeof value === 'string' ? value.split(/\s+/).filter(Boolean) : [];
      const ruleCandidates = f.key === 'orm' || f.key === 'prm' ? (ormRules[f.key] ?? []) : [];
      return (
        <Field label={t(f.label)} hint={f.hint && t(f.hint)}>
          <TagInput
            values={vals}
            onChange={(vs) => setParam(f.key, vs.join(' '))}
            options={ruleCandidates.length ? ruleCandidates.map((r) => ({ value: r, label: r })) : modelOptions}
            placeholder={f.placeholderKey ? t(f.placeholderKey) : t('tn.teacherPh')}
          />
        </Field>
      );
    }
    if (f.kind === 'number') {
      return (
        <Field label={t(f.label)} hint={f.hint && t(f.hint)}>
          {/* Defaults are shown as gray text in the input: empty = CLI default, no guessing */}
          <NumberInput
            value={value !== undefined && value !== '' && Number.isFinite(Number(value)) ? Number(value) : undefined}
            suggestedValue={typeof suggested === 'number' ? suggested : undefined}
            placeholder={f.placeholderKey ? t(f.placeholderKey) : f.placeholder}
            onChange={(n) => setParam(f.key, n)}
          />
        </Field>
      );
    }
    if (f.kind === 'select') {
      /* mode is an exclusive entry: switching must go through changeMode (which also hides/clears server fields) */
      const onChange = f.key === 'mode' ? changeMode : (v: string) => setParam(f.key, f.key === 'max_length' ? Number(v) : v);
      const selected = value === undefined ? (f.key === 'mode' ? 'local' : undefined) : String(value);
      const options = (f.options ?? []).map((o) => ({ value: o.value, label: o.labelKey ? t(o.labelKey) : o.label }));
      if (selected && !options.some((o) => o.value === selected)) options.push({ value: selected, label: selected });
      return (
        <Field label={t(f.label)} hint={f.hint && t(f.hint)}>
          <SelectInput value={selected} onChange={onChange} options={options}
            placeholder={f.placeholderKey ? t(f.placeholderKey) : f.placeholder} />
        </Field>
      );
    }
    if (f.kind === 'password') {
      /* When logged in, the server token bypasses the input: the credential comes from the login session and is injected on submit. This renders a status row (logged in / not logged in) to keep the token out of echoable form values. */
      if (token && f.key === 'server_api_key') {
        return (
          <Field
            label={t(f.label)}
            hint={token ? t('tn.tokenAuto') : t('tn.tokenLogin')}
          >
            <div className="text-muted-foreground flex h-8 items-center text-[12px]">
              {token ? t('tn.tokenReady') : t('tn.notLoggedIn')}
            </div>
          </Field>
        );
      }
      return (
        <Field label={t(f.label)} hint={f.hint && t(f.hint)}>
          <Input
            type="password"
            value={typeof value === 'string' ? value : ''}
            placeholder={f.placeholderKey ? t(f.placeholderKey) : f.placeholder}
            onChange={(e) => setParam(f.key, e.target.value)}
            className="h-8 text-[13px]"
          />
        </Field>
      );
    }
    /* Expo visitors never choose the twinkle-server address: the server runs the task against the
     * machine's configured gateway whatever the field holds, so the field is shown read-only. */
    const endpointLocked = f.key === 'server_base_url' && launch === 'expo';
    return (
      <Field label={t(f.label)} hint={f.hint && t(f.hint)}>
        <DefaultInput
          value={value === undefined ? '' : String(value)}
          suggestedValue={suggested}
          onAcceptDefault={() => { if (suggested !== undefined) setParam(f.key, suggested); }}
          placeholder={f.placeholderKey ? t(f.placeholderKey) : f.placeholder}
          onChange={(e) => setParam(f.key, e.target.value)}
          readOnly={endpointLocked}
          className="h-10 text-sm"
        />
      </Field>
    );
  };

  /* Parameter-group layout: wide (long input) takes a full row, the rest go into an auto-fit grid (~3 columns, 2 on narrow screens). One numeric param per cell, far more compact than stacking a full row per field. */
  const paramGrid = (list: ParamField[]) => {
    const rows: ParamField[][] = [];
    let cur: ParamField[] = [];
    for (const f of list) {
      if (f.wide) {
        if (cur.length) rows.push(cur);
        cur = [];
        rows.push([f]);
      } else {
        cur.push(f);
      }
    }
    if (cur.length) rows.push(cur);
    return rows.map((row, i) =>
      row.length === 1 ? (
        <div key={i}>{paramInput(row[0])}</div>
      ) : (
        <div key={i} className="grid gap-x-4 gap-y-3.5 [grid-template-columns:repeat(auto-fill,minmax(168px,1fr))]">
          {row.map((f) => (
            <Fragment key={f.key}>{paramInput(f)}</Fragment>
          ))}
        </div>
      ),
    );
  };

  /* Run location: the two server fields serve remote only and ray_exp_name serves ray only; all hidden under local (default). Demo mode locks remote: neither the mode selector nor ray_exp_name renders (no local/cluster choice), server fields always shown. It leads the page (top section): where to run is picked before anything else; type → model → dataset → core params follow, then collapsed advanced groups. */
  const runLocationSection = {
    title: t('tf.groupRun'),
    content: (
      <FieldStack>
        {launch === 'expo' && (
          <p className="text-muted-foreground/90 text-[12px] leading-5">
            {t('tn.expoRemoteNote')}
          </p>
        )}
        {paramGrid(
          (TRAIN_PARAMS.find((g) => g.group === 'tf.groupRun')?.fields ?? []).filter((f) =>
            launch === 'expo'
              ? f.key !== 'mode' && f.key !== 'ray_exp_name'
              : f.key === 'mode'
                || (f.key === 'ray_exp_name' ? params.mode === 'ray' : params.mode === 'remote'),
          ),
        )}
      </FieldStack>
    ),
  };

  /* Sections of the CLI form (the original form surface) */
  /* Watched-metrics section: candidates follow task type/algorithm (synced and reset by a state effect); TagInput supports removal and free input. The backend parser is generic over any key=value in a log line. */
  const defaultWatchMetrics = WATCH_METRICS[taskType === 'rl' ? rlType : taskType] ?? WATCH_METRICS.sft;
  const changedWatchMetrics = new Set([
    ...watchMetrics.filter((m) => !defaultWatchMetrics.includes(m)),
    ...defaultWatchMetrics.filter((m) => !watchMetrics.includes(m)),
  ]).size;
  const watchMetricsSection = {
    title: t('tn.secMetrics'),
    advanced: true,
    configured: changedWatchMetrics,
    hint: t('tn.watchHint'),
    content: (
      <FieldStack>
        <TagInput
          values={watchMetrics}
          onChange={setWatchMetrics}
          options={(WATCH_METRICS[taskType === 'rl' ? rlType : taskType] ?? WATCH_METRICS.sft).map((k) => ({
            value: k,
            label: k,
          }))}
          placeholder={t('tn.watchPh')}
          emptyHint={t('tn.watchEmpty')}
        />
      </FieldStack>
    ),
  };

  const configuredCount = (list: ParamField[]) => list.filter((f) => {
    const v = params[f.key];
    return v !== undefined && v !== '' && String(v) !== String(paramDefault(f.key, tuner)) && v !== false;
  }).length;

  const cliSections: ConfigSection[] = [
    runLocationSection,
    {
      title: t('tn.secType'),
      content: (
        <FieldStack>
          <Field label={t('tn.trainCmd')} hint={t('tn.trainCmdHint')}>
            <SegmentedControl
              value={taskType}
              onChange={(v) => setTaskType(v as TaskType)}
              options={[
                { value: 'sft', label: t('tn.optSft') },
                { value: 'pt', label: t('tn.optPt') },
                { value: 'rl', label: t('tn.optRl') },
              ]}
            />
          </Field>
          {/* One-line description of the current type: tell the user what dataset to feed before they fill it in */}
          <p className="text-muted-foreground text-[12px] leading-relaxed">{t(TASK_TYPE_DESC[taskType])}</p>
          {taskType === 'rl' && (
            <div className="bg-muted/40 border-border/60 rounded-lg border p-3.5">
              <div className="text-muted-foreground/80 mb-2.5 text-[11px] font-medium tracking-[0.08em] uppercase">
                {t('tn.rlAlgo')}
              </div>
              <Field label="rl_type" hint={t('tn.rlTypeHint')}>
                <SelectInput
                  value={rlType}
                  onChange={changeRlType}
                  options={RL_TYPE_OPTIONS.flatMap((g) =>
                    g.items.map((i) => ({ value: i.value, label: `${i.labelKey ? t(i.labelKey) : i.label} · ${t(g.group)}` })),
                  )}
                />
              </Field>
              {/* Algorithm-specific params (the matching RLConfig section): switching algorithm swaps the panel */}
              {activeRlParams.length > 0 && (
                <>
                  <div className="text-muted-foreground/80 mt-3.5 mb-2.5 text-[11px] font-medium tracking-[0.08em] uppercase">
                    {t('tn.rlSpecific', { algo: rlType })}
                  </div>
                  {paramGrid(activeRlParams)}
                </>
              )}
              {/* Reward channels (online family): GRPO requires a reward or teacher signal; the submit gate also blocks when missing */}
              {isOnlineRl && (
                <>
                  <div className="text-muted-foreground/80 mt-3.5 mb-2.5 text-[11px] font-medium tracking-[0.08em] uppercase">
                    {t('tn.rewardChannel')}
                  </div>
                  {paramGrid(ONLINE_RL_PARAMS)}
                </>
              )}
            </div>
          )}
        </FieldStack>
      ),
    },
    {
      title: t('tn.modelLabel'),
      content: (
        <FieldStack>
          <Field label={t('tn.modelLabel')} hint={t('tn.modelHint')}>
            <ModelPicker value={ckptField.selectedPath ?? model} onChange={ckptField.onChange}
              groups={sourceModelGroups(modelOptions).map((g) => (isRemoteMode && g.id === 'local'
                ? /* Remote training runs on the server: local checkpoint paths cannot resolve there (a submitted task fails with a 404 on the model healthz), so the whole local tab grays out with a hover explanation */
                  { ...g, disabled: true, disabledHint: t('tn.remoteLocalHint') }
                : g))}
              display={ckptField.display}
              onEditingChange={setModelEditing} allowCustom clearable />
          </Field>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label={t('tn.tunerLabel')} hint={isRemoteMode ? t('tn.tunerRemoteHint') : t('tn.tunerHint')}>
              <SelectInput value={tuner} onChange={(v) => setTuner(v as Tuner)}
                options={isRemoteMode ? [{ value: 'lora', label: 'LoRA' }] : [
                  { value: 'lora', label: 'LoRA' }, { value: 'full', label: t('tn.optFull') },
                  { value: 'trainable_tokens', label: t('tn.optTokens') },
                ]} />
            </Field>
            {tuner === 'lora' && paramInput(LORA_PARAMS[0])}
          </div>
          <AdvancedSection title={t('tn.advanced')} configured={configuredCount(LORA_PARAMS.slice(1)) + (params.adapters ? 1 : 0) + (params.resume_from_checkpoint ? 1 : 0) + (params.push_to_hub === true ? 1 : 0)}>
            {tuner === 'lora' && paramGrid(LORA_PARAMS.slice(1))}
          {isRemoteMode ? (
            /* Continue from this user's remote LoRA (twinkle:// uri, or a hub id typed freely) */
            <Field label={t('tn.resumeFromLabel')} hint={t('tn.resumeFromHint')}>
              <SearchSelect
                value={String(params.resume_from_checkpoint ?? '')}
                onChange={onPickRemoteLora}
                options={remoteLoraOptions}
                placeholder="twinkle://<run>/<checkpoint>"
              />
            </Field>
          ) : (
            /* LoRA resume: --adapters points at the checkpoint dir produced by training to continue on top of the original adapter. Params keys are CLI flags (command preview and backend assembly share the source). A picker over the local LoRA checkpoints (the hint names the run and flags it as an adapter); a typed path still works, so the flag remains usable for hub ids and adapters produced elsewhere. */
            <Field label={t('tn.adaptersLabel')} hint={t('tn.adaptersHint')}>
              <SearchSelect
                value={String(params.adapters ?? '')}
                onChange={(v) => {
                  const ckpt = loraCkpts.find((c) => c.path === v);
                  if (ckpt?.baseModel) ckptField.onChange(v);
                  else {
                    ckptField.onChange(model);
                    setParam('adapters', v);
                  }
                }}
                options={loraCkpts.map(ckptOption)}
                placeholder={t('tn.adaptersPick')}
              />
            </Field>
          )}
          {isRemoteMode && (
            <Field label={t('tn.pushToHubLabel')} hint={t('tn.pushToHubHint')}>
              <div className="flex h-8 items-center gap-2.5">
                <Switch checked={params.push_to_hub === true} onCheckedChange={(c) => setParam('push_to_hub', c)} />
                <span className="text-muted-foreground text-[12px]">{params.push_to_hub === true ? t('tn.switchOn') : t('tn.switchOff')}</span>
              </div>
            </Field>
          )}
          </AdvancedSection>
        </FieldStack>
      ),
    },
    {
      title: t('tn.datasetLabel'),
      content: (
        <FieldStack>
          <Field label={t('tn.datasetLabel')} hint={t('tn.datasetHint')}>
            <TagInput
              values={datasets}
              onChange={setDatasets}
              options={datasetOptions}
              placeholder="AI-ModelScope/alpaca-gpt4-data-zh"
            />
          </Field>
          {selfCognition && (
            <>
              {/* Linked identity field: only appears when a self-cognition dataset is selected; empty blocks submit (see the submit gate) */}
              <Field label={t('tn.cognitionNameLabel')} hint={t('tn.cognitionNameHint')}>
                <Input
                  value={String(params.model_name ?? '')}
                  onChange={(e) => setParam('model_name', e.target.value)}
                  placeholder="swift-assistant"
                />
              </Field>
              <Field label={t('tn.cognitionAuthorLabel')} hint={t('tn.cognitionAuthorHint')}>
                <Input
                  value={String(params.model_author ?? '')}
                  onChange={(e) => setParam('model_author', e.target.value)}
                  placeholder="ModelScope"
                />
              </Field>
            </>
          )}
          {datasets.length > 0 && (
            <DatasetPreviewDialog
              dataset={datasets[0]}
              rows={previewRows}
              truncated={previewTruncated}
              loading={previewLoading}
              error={previewError}
              n={previewN}
              onN={setPreviewN}
              onFetch={loadPreview}
            />
          )}
          <AdvancedSection title={t('tn.valLabel')} configured={valDatasets.length}>
            <TagInput values={valDatasets} onChange={setValDatasets} options={datasetOptions} placeholder={t('tn.optionalPh')} />
          </AdvancedSection>
        </FieldStack>
      ),
    },
    {
      title: t('tf.groupHparam'),
      content: <FieldStack>{paramGrid(ALL_PARAMS.filter((f) => CORE_PARAM_KEYS.includes(f.key)))}</FieldStack>,
    },
    ...TRAIN_PARAMS.filter((g) => g.group !== 'tf.groupRun').map((g) => ({
      title: g.group === 'tf.groupHparam' ? `${t('tf.groupHparam')} · ${t('tn.advanced')}` : t(g.group),
      advanced: true,
      configured: configuredCount(g.fields.filter((f) => !CORE_PARAM_KEYS.includes(f.key))),
      content: <FieldStack>{paramGrid(g.fields.filter((f) => !CORE_PARAM_KEYS.includes(f.key)))}</FieldStack>,
    })),

    {
      title: t('tn.secPlugins'),
      advanced: true,
      configured: plugins.length,
      content: (
        <FieldStack>
          <Field
            label={t('tn.pluginsLabel')}
            hint={t('tn.pluginsHint')}
          >
            <TagInput
              values={plugins}
              onChange={setPlugins}
              options={pluginOptions}
              placeholder="/path/to/plugin.py"
              emptyHint={t('tn.pluginsEmpty')}
            />
          </Field>
        </FieldStack>
      ),
    },
    /* Watched-metric candidates: keys identical to metric names in training log lines, each algorithm's header convergence signal. The rl family is tiered by algorithm (preference has margins/accuracies, online has reward, ppo also a critic panel); metrics the training side adds later can be typed in, the frontend parser is generic. */
    watchMetricsSection,
    /* GPU allocation: hidden entirely in demo mode (training locked to remote, no local GPUs to assign); also hidden when run mode is Twinkle Server (training runs on the remote server, local card ids/count are void). Local tier = pick local GPUs + declare card count; ray keeps declare count only (placement by the cluster scheduler). */
    ...(launch !== 'expo' && !isRemoteMode
      ? [
          {
            title: t('tn.secGpu'),
            hint: isRayMode ? t('tn.gpuPickHintRay') : t('tn.gpuPickHint'),
            content: (
              <FieldStack>
                <GpuPicker value={gpuSel} onChange={setGpuSel} allowLocal={!isRayMode} allowRayAddress={isRayMode} />
                {isOnlineRl && (
                  <RlGpuPlanner totalGpus={totalGpus} value={rlPlacement} onChange={setRlPlacement} teacherOpts={teacherOpts} expectedSegments={expectedSegments} />
                )}
                <ParallelPlanner
                  model={model}
                  structure={structure}
                  structureLoading={structureLoading}
                  structureError={structureError}
                  onFetchStructure={loadStructure}
                  groups={groups}
                  plan={plan}
                  onPlanChange={setPlan}
                  cards={gpuSel.mode === 'local' ? gpuSel.cards : []}
                  totalCards={Math.max(1, isOnlineRl && rlInfo.valid ? rlInfo.totalCards : totalGpus)}
                  cardsPool={isOnlineRl ? totalGpus : undefined}
                  placement={isOnlineRl ? rlPlacement : undefined}
                  onPlacementCommit={isOnlineRl ? (seg) => setRlPlacement((prev) => ({ ...prev, groups: seg })) : undefined}
                  memory={{
                    tuner,
                    loraRank,
                    batch: mBatch,
                    seqLen: mSeqLen,
                    gradCheckpoint: mGradCkpt,
                    cardBytes: estCardBytes,
                    cardLabel: estCardLabel,
                    /* spec -> memory: fsdp>1 ~= ZeRO3; cp folds into activation reduction */
                    estimate: (spec, zero) => structure
                      ? estimateMemorySharded(
                          { structure, tuner, loraRank, batch: mBatch, seqLen: mSeqLen, gradCheckpoint: mGradCkpt, dtypeBytes: 2, optimizerBytes: 8 },
                          { dp: spec.dp, tp: spec.tp, pp: spec.pp, zero: (spec.fsdp > 1 ? 3 : zero) as 0 | 1 | 2 | 3 },
                        )
                      : null,
                  }}
                />
              </FieldStack>
            ),
          },
        ]
      : []),
  ];

  return (
    <ConfigFormShell
      module={MODULES.train}
      /* Train's form is the module home (/train); history is a sibling tab, so the shared 'back to list' link would point at this page */
      hideBack
      title={t('tn.newTrain')}
      desc={t('tn.descCli', { taskType })}
      preview={preview}
      side={
        <StructurePanel
          model={model}
          editing={modelEditing}
          tuner={tuner}
          params={params}
          extraArgs={extraArgs}
          backend={plan.backend}
          parallel={plan.specs.model ?? NO_PARALLEL}
        />
      }
      fields={fields}
      extraArgs={extraArgs}
      onExtraArgsChange={setExtraArgs}
      actions={
        <Button onClick={() => void submit()} disabled={submitting}>
          <Zap /> {submitting ? t('tn.launching') : t('tn.launchBtn')}
        </Button>
      }
      sections={[...cliSections.filter((s) => !s.advanced), ...cliSections.filter((s) => s.advanced)]}
      onSubmit={() => submit()}
      assistantAutoOpen={Boolean(prefill?.context)}
      assistantIntro={prefill?.context ? prefillIntro('train', prefill) : undefined}
      assistantConv={prefill?.context?.conv}
      assistantModel={prefill?.context?.model}
    />
  );
}
