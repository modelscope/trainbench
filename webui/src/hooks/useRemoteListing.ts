// Copyright (c) ModelScope Contributors. All rights reserved.

import { useEffect, useState } from 'react';
import { listRemoteLoras, listRemoteModels, type RemoteLora } from '@/api/catalog';

type Opts = { token?: string; base?: string };
const loadModels = (o: Opts) => listRemoteModels(o);
const loadLoras = (o: Opts) => listRemoteLoras(o);

/** Remote twinkle-server listing via the server-side 1h cache: loads when enabled, on credential/endpoint change, then hourly; a failed refresh keeps the previous list.
 * token: sent in x-swift-api-key; '' or '***' sends no header ('***' = a machine-side credential is stored and the server uses it). */
function useRemoteListing<T>(
  enabled: boolean,
  opts: { token?: string | null; base?: string | null },
  load: (o: Opts) => Promise<T>,
): T | undefined {
  const token = opts.token && opts.token !== '***' ? opts.token : '';
  const base = (opts.base ?? '').trim();
  const [items, setItems] = useState<T>();
  useEffect(() => {
    if (!enabled) {
      setItems(undefined);
      return;
    }
    let alive = true;
    // 换端点或凭据后不能继续显示上一服务的候选；同端点定时刷新仍保留旧结果。
    setItems(undefined);
    /* A failed first load (gateway/FC cold-start hiccup, upstream timeout) used to leave the
       dropdown empty until the hourly refresh: retry with backoff until a load succeeds. */
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    const run = () => {
      load({ token, base })
        .then((got) => {
          if (!alive) return;
          failures = 0;
          setItems(got);
        })
        .catch(() => {
          if (!alive) return;
          failures += 1;
          retryTimer = setTimeout(run, Math.min(60_000, 5_000 * failures));
        });
    };
    void run();
    const timer = setInterval(run, 60 * 60 * 1000);
    return () => {
      alive = false;
      clearInterval(timer);
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [enabled, token, base, load]);
  return items;
}

/** Models the remote twinkle-server can train (the train page's model dropdown in expo mode, the canvas model node on a remote resource) */
export function useRemoteModels(enabled: boolean, opts: { token?: string | null; base?: string | null }): string[] {
  return useRemoteListing<string[]>(enabled, opts, loadModels) ?? [];
}

/** LoRA checkpoints of this user's remote training runs, with the server they live on: the train page's continue-from field, the chat page's LoRA picker, the model page's add-from-LoRA */
export function useRemoteLoras(enabled: boolean, opts: { token?: string | null; base?: string | null }): { baseUrl: string; loras: RemoteLora[] } {
  return useRemoteListing(enabled, opts, loadLoras) ?? { baseUrl: '', loras: [] };
}
