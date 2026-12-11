// Copyright (c) ModelScope Contributors. All rights reserved.

import { useCallback, useEffect, useRef, useState } from 'react';
import { cn } from 'cn';
import { NumberInput, SegmentedControl } from '@/components/FormField';
import { Input } from '@/components/ui/input';
import { useT } from '@/i18n';
import { listGpus, type GpuInfo } from '@/api/deploy';

/** Three GPU allocation modes: local GPU selection, declared GPU count, or remote (twinkle-server endpoint) */
export interface GpuSelection {
  mode: 'local' | 'cluster' | 'remote';
  /** local: selected local GPU ids */
  cards: number[];
  /** cluster: only a count, no specific GPUs (assigned by the driver for local runs, by the scheduler on a ray cluster) */
  count: number | undefined;
  /** remote: twinkle-server address (the model lives on the server; training goes through twinkle_client) */
  serverUrl: string;
  /** remote: server api key; may be left empty for a server without auth */
  serverApiKey: string;
  /** cluster: Ray cluster address (training connects via the RAY_ADDRESS env var, deploy via --ray_address); empty = unspecified, the task starts its own cluster (auto / local head) */
  rayAddress: string;
}

export const EMPTY_GPU_SELECTION: GpuSelection = {
  mode: 'local', cards: [], count: undefined, serverUrl: '', serverApiKey: '', rayAddress: '',
};

/** Selection card for one GPU: model + memory usage bar, click to toggle */
function GpuCard({
  gpu,
  active,
  onToggle,
}: {
  gpu: GpuInfo;
  active: boolean;
  onToggle: () => void;
}) {
  const { t } = useT();
  const busy = gpu.total > 0 && gpu.used / gpu.total > 0.5;
  return (
    <button
      type="button"
      onClick={onToggle}
      className={cn(
        'border-border bg-card flex flex-col gap-1.5 rounded-lg border p-2.5 text-left transition-colors',
        active ? 'border-primary bg-primary/8' : 'hover:border-foreground/20',
      )}
    >
      <div className="flex w-full items-center justify-between gap-2">
        <span className="text-foreground text-[13px] font-medium">GPU {gpu.index}</span>
        {busy && <span className="text-state-failed text-[11px]">{t('gpu.busy')}</span>}
      </div>
      <span className="text-muted-foreground w-full truncate text-[11px]">{gpu.name}</span>
      {/* VRAM usage bar: the filled part changes color with utilization so usable cards are obvious at a glance */}
      <div className="bg-muted h-1.5 w-full overflow-hidden rounded-full">
        <div
          className={cn('h-full rounded-full', busy ? 'bg-state-failed/70' : 'bg-primary/60')}
          style={{ width: `${gpu.total > 0 ? Math.min(100, (gpu.used / gpu.total) * 100) : 0}%` }}
        />
      </div>
      <span className="text-muted-foreground tabular text-[11px]">
        {Math.round(gpu.used / 1024)} / {Math.round(gpu.total / 1024)} GiB
      </span>
    </button>
  );
}

/** GPU allocation picker shared by the deploy and train create pages. The three modes are mutually exclusive: local selection gives which GPUs (ids go into CUDA_VISIBLE_DEVICES), a declared count gives how many (assigned by the driver for local runs or by the scheduler on a ray cluster), remote gives a twinkle-server endpoint (the model lives on the server and no local GPU is used; training goes over HTTP via twinkle_client). The component probes local GPUs and preselects the first idle one; without nvidia-smi or GPUs the local mode degrades to no GPU restriction. */
export function GpuPicker({
  value,
  onChange,
  allowLocal = true,
  allowCluster = true,
  allowRemote = false,
  allowRayAddress = false,
  apiKeyInherited = false,
}: {
  value: GpuSelection;
  onChange: (v: GpuSelection) => void;
  /** false = hide the local selection mode (when training is locked to cluster scheduling local GPU ids are meaningless) */
  allowLocal?: boolean;
  /** false = local selection only (e.g. code training: a declared count has no injection point and would silently be a no-op) */
  allowCluster?: boolean;
  /** false = hide the remote mode (default: only the orchestrator page's graph session consumes remote endpoints) */
  allowRemote?: boolean;
  /** false = the cluster mode hides the Ray cluster address input (pages without ray, such as export) */
  allowRayAddress?: boolean;
  /** true = the settings page has a Twinkle Server API key configured: an empty declaration inherits it at run time (injected server-side at spawn; the browser never holds the real value). Shown with the settings-page mask convention — dots while empty and unfocused, blank for a fresh entry while focused. */
  apiKeyInherited?: boolean;
}) {
  const [gpus, setGpus] = useState<GpuInfo[]>([]);
  const { t } = useT();
  /* The effect runs once, but auto-selection must read the latest mode (the user may have switched to cluster), hence the ref */
  const valueRef = useRef(value);
  valueRef.current = value;
  /* Callback identity changes every parent render; keep the latest one out of the effect deps so polling is not torn down each keystroke */
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  /* Auto-selection happens once, on the first probe only: later polls must not fight a manual choice */
  const preselectedRef = useRef(false);

  /* One probe = one nvidia-smi call. Extracted so mount, window focus and the slow timer share it: probing only on mount left a card red long after the occupying process had exited (the false 'occupied' report). The busy threshold is deliberately untouched - a wrong threshold hides the real question of who holds the memory. */
  const probe = useCallback(() => {
    listGpus()
      .then((list) => {
        setGpus(list);
        if (preselectedRef.current) return;
        preselectedRef.current = true;
        /* Preselect the first apparently idle GPU; if all are busy, the first one - the user can change it */
        const free = list.find((g) => g.total > 0 && g.used / g.total <= 0.5) ?? list[0];
        if (free && valueRef.current.mode === 'local' && !valueRef.current.cards.length) {
          onChangeRef.current({ ...valueRef.current, cards: [free.index] });
        }
      })
      .catch(() => setGpus([]));
  }, []);

  useEffect(() => {
    probe();
    /* Focus/visibility covers "switch away while a run ends and come back"; the 10s timer covers a page left open during a run. nvidia-smi is a ~50ms spawn, so this is cheap next to the 2s task polls elsewhere */
    const timer = setInterval(probe, 10_000);
    const refresh = () => probe();
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [probe]);

  const toggle = (index: number) =>
    onChange({
      ...value,
      cards: value.cards.includes(index)
        ? value.cards.filter((i) => i !== index)
        : [...value.cards, index].sort((a, b) => a - b),
    });

  /* Masked display of the inherited API key (settings-page convention): the dots live in the display layer only — the declaration state stays '' (= inherit, the run injects the settings key) so no '***' can leak into the persisted graph. Focusing reveals the actual field state for a fresh entry; blurring without edits restores the mask. */
  const [keyFocused, setKeyFocused] = useState(false);

  /* Modes are assembled from the switches: with a single mode no switch bar is rendered, only that mode's content */
  const modeOptions = [
    ...(allowLocal ? [{ value: 'local', label: t('gpu.local') }] : []),
    ...(allowCluster ? [{ value: 'cluster', label: t('gpu.cluster') }] : []),
    ...(allowRemote ? [{ value: 'remote', label: t('gpu.remote') }] : []),
  ];

  return (
    <div className="flex flex-col gap-3">
      {modeOptions.length > 1 && (
        <SegmentedControl
          value={value.mode}
          onChange={(mode) => onChange({ ...value, mode: mode as GpuSelection['mode'] })}
          options={modeOptions}
        />
      )}
      {value.mode === 'remote' && allowRemote ? (
        <div className="flex flex-col gap-2">
          <label className="block">
            <span className="text-muted-foreground mb-1 block text-xs">{t('gpu.serverUrl')}</span>
            <Input
              className="h-8"
              placeholder="http://127.0.0.1:8000"
              value={value.serverUrl}
              onChange={(e) => onChange({ ...value, serverUrl: e.target.value })}
            />
          </label>
          <label className="block">
            <span className="text-muted-foreground mb-1 block text-xs">{t('gpu.serverApiKey')}</span>
            <Input
              className="h-8"
              type="password"
              placeholder={t('gpu.serverApiKeyOptional')}
              value={keyFocused ? value.serverApiKey : value.serverApiKey || (apiKeyInherited ? '***' : '')}
              onFocus={() => setKeyFocused(true)}
              onBlur={() => setKeyFocused(false)}
              onChange={(e) => onChange({ ...value, serverApiKey: e.target.value })}
            />
            {apiKeyInherited && !value.serverApiKey && (
              <span className="text-muted-foreground mt-1 block text-[11px] leading-4">
                {t('gpu.serverApiKeyInherited')}
              </span>
            )}
          </label>
          <p className="text-muted-foreground text-[11px] leading-4">{t('gpu.remoteHint')}</p>
        </div>
      ) : (value.mode === 'local' && allowLocal) || !allowCluster ? (
        gpus.length ? (
          <div className="grid grid-cols-2 gap-2.5 md:grid-cols-4">
            {gpus.map((g) => (
              <GpuCard
                key={g.index}
                gpu={g}
                active={value.cards.includes(g.index)}
                onToggle={() => toggle(g.index)}
              />
            ))}
          </div>
        ) : (
          <div className="text-muted-foreground text-[13px] leading-5">
            {t('gpu.noLocal')}
            {allowCluster && t('gpu.clusterHint')}.
          </div>
        )
      ) : (
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-2.5">
            <NumberInput
              className="w-30"
              value={value.count}
              onChange={(count) => onChange({ ...value, count })}
              min={1}
            />
            <span className="text-muted-foreground text-xs">{t('gpu.cardsUnit')}</span>
          </div>
          {allowRayAddress && (
            <label className="block">
              <span className="text-muted-foreground mb-1 block text-xs">{t('gpu.rayAddress')}</span>
              <Input
                className="h-8"
                placeholder={t('gpu.rayAddressPh')}
                value={value.rayAddress}
                onChange={(e) => onChange({ ...value, rayAddress: e.target.value })}
              />
            </label>
          )}
        </div>
      )}
    </div>
  );
}
