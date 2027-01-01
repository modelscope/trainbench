// Copyright (c) ModelScope Contributors. All rights reserved.

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { migrateSystemPrompts, PRESET_SYSTEM_PROMPTS, type SystemPromptsState } from '@/store/systemPrompts';
import { defaultColorSchemes, normalizeColorSchemes, type ColorSchemes } from '@/theme/palettes';
import { setFlowsExpoMode } from '@/api/flows';
import { setSessionToken } from '@/api/base';

/** Global preferences persisted machine-side (~/.trainbench/trainbench-settings.json) via /api/settings; writes are optimistic (local change, debounced POST, no rollback).
 * Expo mode exception: state lives in the tab's sessionStorage and no POST is ever sent (the server also 403s POST); credentials and the visitor's endpoint override never enter that copy, so a refresh falls back to their defaults. */

/** Sampling params sent with every chat request, and the context budget of the chat history */
/** Context budget of the chat history, in tokens. Rolling summary and in-turn truncation judge by it; it must not exceed the real window of the chosen model. The two small tiers exist for models with a short window: the default (100K) already exceeds them, and their long conversations would otherwise be rejected by the upstream on every turn without ever triggering compression */
export const CONTEXT_LENGTHS = [32_000, 64_000, 100_000, 200_000, 400_000, 1_000_000] as const;
export type ContextLength = (typeof CONTEXT_LENGTHS)[number];

export interface ChatDefaults {
  temperature: number;
  topP: number;
  contextLength: ContextLength;
}

/* Locally defined union (isomorphic to i18n's Locale): SettingsContext doesn't import i18n to avoid a module cycle between providers */
export type UiLocale = 'zh' | 'en';
export type UiTheme = 'light' | 'dark' | 'system';
/** Hub source: whether model/dataset downloads and skill listings use ModelScope (ms, default) or HuggingFace (hf) */
export type HubMode = 'ms' | 'hf';

export interface Settings {
  /** Rotate tips in the footer */
  tipsEnabled: boolean;
  /** Example prompts under the home-page input: a click fills the input and switches Auto Research on */
  showHeroCases: boolean;
  /** UI language (i18n: zh/en, default en) */
  locale: UiLocale;
  /** UI theme: light / dark / system (default system) */
  theme: UiTheme;
  /** Light/dark color schemes; stores only the preset and user color overrides */
  colorSchemes: ColorSchemes;
  /** Whether AI changes need human confirmation. On by default and strongly recommended to keep on—the graph is the single source of truth, and silent AI edits would make "who set lr to 1e-3" untraceable */
  aiConfirmBeforeApply: boolean;
  /** Assistant model selection (remembered globally): '' = never chosen, falls back to the MS default or the first in the list; shared by all page assistants */
  aiModel: string;
  /** Python interpreter spawned by the task executor. null = server default (SWIFT_PYTHON env var or built-in path); otherwise this wins */
  pythonPath: string | null;
  /** twinkle-server endpoint (global default for remote training): gateway base URL + api key. Training/research task server_base_url/server_api_key params take precedence, this next; '' = the deployment default (TRAINBENCH_SERVER_BASE_URL, filled into this field at boot so the settings page shows it), else the hub default (ms→modelscope.cn/twinkle, hf→modelscope.ai/twinkle, effective immediately on hub switch). Local mode stores it in the local settings file; expo mode keeps it only in browser session memory */
  serverBaseUrl: string | null;
  serverApiKey: string | null;
  /** Default chat sampling params */
  chatDefaults: ChatDefaults;
  /** ModelScope personal access token (PAT): auth credential for the default model in research chats and the Twinkle service. Local mode stores it in the local settings file; expo mode keeps it only in browser session memory */
  msToken: string;
  /** HuggingFace access token: credential for downloading gated/private models when hub=hf (HF_TOKEN). When empty, falls back to the standard HF_TOKEN env var in the shell. Local mode stores it in the local settings file; expo mode keeps it only in browser session memory */
  hfToken: string;
  /** System prompt library and its two bindings (chat base / research mode) */
  systemPrompts: SystemPromptsState;
  /** Hub source: hub for model/dataset downloads by task subprocesses (training/deployment etc.) and skill listing ownership. The TRAINBENCH_HUB env var takes precedence over this field (locked in integrated deployments); this is only the preference when no env is set. Read by the server on each spawn / skill listing, so switching takes effect immediately */
  hub: HubMode;
}

/** Factory defaults: the preferences page "chat params" group's reset button is driven from this single source */
export const DEFAULTS: Settings = {
  tipsEnabled: true,
  showHeroCases: true,
  locale: 'en',
  theme: 'system',
  colorSchemes: defaultColorSchemes(),
  aiConfirmBeforeApply: true,
  aiModel: '',
  msToken: '',
  hfToken: '',
  pythonPath: null,
  serverBaseUrl: null,
  serverApiKey: null,
  chatDefaults: { temperature: 0.7, topP: 0.8, contextLength: 100_000 },
  systemPrompts: PRESET_SYSTEM_PROMPTS,
  hub: 'ms',
};

/** Expo mode copy of the settings: the tab's sessionStorage, so a refresh keeps them and closing the tab drops them. Credentials and the visitor's endpoint override are not part of the copy (stripped on write): exhibition settings must fall back to defaults on refresh — the endpoint re-resolves to the deployment default */
const EXPO_STORAGE_KEY = 'trainbench-expo-settings';

/** Legacy localStorage key: for migration only (read once and discarded, machine side becomes the single source of truth) */
const LEGACY_STORAGE_KEY = 'swift-webui.settings.v1';

/** GET /api/mode payload: launch mode + deployment default twinkle-server endpoint (TRAINBENCH_SERVER_BASE_URL, '' when unset) + deployment default UI language (TRAINBENCH_LANGUAGE, 'en' when unset/unparseable) */
interface BootInfo {
  mode: 'normal' | 'expo';
  serverBaseUrl: string;
  locale: UiLocale;
}

/** The server file may hold partial fields (old versions/hand-written): merge layer by layer + dangling bindings fall back.
    localeDefault: the deployment default (TRAINBENCH_LANGUAGE via GET /api/mode) used when the copy carries no explicit locale — an explicit 'zh'/'en' always wins. */
function mergeSaved(saved: unknown, localeDefault: UiLocale = 'en'): Settings {
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return DEFAULTS;
  const s = saved as Partial<Settings>;
  /* Old copies may still carry the retired maxTokens / thinking fields: only the current three are read */
  const contextLength = CONTEXT_LENGTHS.find((n) => n === s.chatDefaults?.contextLength) ?? DEFAULTS.chatDefaults.contextLength;
  const chatDefaults: ChatDefaults = {
    temperature: typeof s.chatDefaults?.temperature === 'number' ? s.chatDefaults.temperature : DEFAULTS.chatDefaults.temperature,
    topP: typeof s.chatDefaults?.topP === 'number' ? s.chatDefaults.topP : DEFAULTS.chatDefaults.topP,
    contextLength,
  };
  let systemPrompts: SystemPromptsState =
    s.systemPrompts && Array.isArray(s.systemPrompts.prompts) && s.systemPrompts.prompts.length
      ? { ...DEFAULTS.systemPrompts, ...s.systemPrompts }
      : DEFAULTS.systemPrompts;
  /* Preset-rename migration: old copies aligned to the current factory shape, bindings normalized (systemPrompts.migrateSystemPrompts) */
  systemPrompts = migrateSystemPrompts(systemPrompts);
  if (!systemPrompts.prompts.some((p) => p.id === systemPrompts.baseId)) {
    systemPrompts = { ...systemPrompts, baseId: systemPrompts.prompts[0].id };
  }
  if (!systemPrompts.prompts.some((p) => p.id === systemPrompts.researchId)) {
    systemPrompts = { ...systemPrompts, researchId: systemPrompts.prompts[0].id };
  }
  /* Enum fields are sanitized separately (old files may lack them / hand-written files may have invalid values). An explicit 'zh'/'en' wins; missing/invalid falls to the deployment default */
  const locale: UiLocale = s.locale === 'zh' || s.locale === 'en' ? s.locale : localeDefault;
  const theme: UiTheme =
    s.theme === 'light' || s.theme === 'dark' || s.theme === 'system' ? s.theme : 'system';
  const hub: HubMode = s.hub === 'hf' ? 'hf' : 'ms';
  const msToken = typeof s.msToken === 'string' ? s.msToken : '';
  const hfToken = typeof s.hfToken === 'string' ? s.hfToken : '';
  const serverBaseUrl = typeof s.serverBaseUrl === 'string' ? s.serverBaseUrl : null;
  const serverApiKey = typeof s.serverApiKey === 'string' ? s.serverApiKey : null;
  const colorSchemes = normalizeColorSchemes(s.colorSchemes);
  return { ...DEFAULTS, ...s, locale, theme, hub, colorSchemes, msToken, hfToken, serverBaseUrl, serverApiKey, chatDefaults, systemPrompts, showHeroCases: s.showHeroCases !== false };
}

/** The deployment default (TRAINBENCH_SERVER_BASE_URL) stands in for an unset serverBaseUrl: the settings page shows it and every reader of the setting sees it.
    A value the user set always wins. */
function withServerBaseDefault(next: Settings, deploymentDefault: string): Settings {
  return next.serverBaseUrl || !deploymentDefault ? next : { ...next, serverBaseUrl: deploymentDefault };
}

interface SettingsCtx {
  settings: Settings;
  /** Change one field; for nested updates a function receives the latest sub-object to avoid consecutive operations overwriting each other */
  update: <K extends keyof Settings>(key: K, value: Settings[K] | ((previous: Settings[K]) => Settings[K])) => void;
  /** Clear a stored credential (msToken / hfToken / serverApiKey). An empty or masked value would keep the stored one server-side, so clearing is its own explicit signal */
  clearCredential: (key: 'msToken' | 'hfToken' | 'serverApiKey') => void;
  /** Restore defaults (including the prompt library back to presets) */
  reset: () => void;
  /** Whether server settings are loaded (ChatPage uses it for a one-time default sync) */
  loaded: boolean;
  /** Temporarily turn tips off for this session (the X on the footbar). Separate from settings.tipsEnabled: the X means "not now", the setting means "never again"; the former returns after refresh, the latter persists */
  tipsDismissed: boolean;
  dismissTips: () => void;
  /** Launch mode (decided solely by server GET /api/mode); expo = exhibition (shared machine) */
  mode: 'normal' | 'expo';
}

const Ctx = createContext<SettingsCtx | null>(null);

export function SettingsProvider({ children }: { children: React.ReactNode }) {
  const [settings, setSettings] = useState<Settings>(DEFAULTS);
  const [loaded, setLoaded] = useState(false);
  const [tipsDismissed, setTipsDismissed] = useState(false);
  /* Boot probe (GET /api/mode): launch mode + deployment default endpoint, in one state because they arrive in one
     response and the settings load below needs both. null = not probed yet; the app shell isn't rendered then */
  const [boot, setBoot] = useState<BootInfo | null>(null);
  const mode = boot?.mode ?? null;

    /* boot: fetch launch mode (relay of server TRAINBENCH_MODE) and the deployment default endpoint (TRAINBENCH_SERVER_BASE_URL, '' when unset).
     Failure means normal - mode distinction is meaningless when the server doesn't respond. */
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      let next: BootInfo = { mode: 'normal', serverBaseUrl: '', locale: 'en' };
      try {
        const res = await fetch('/api/mode');
        if (res.ok) {
          const body = await res.json();
          next = {
            mode: body.mode === 'expo' ? 'expo' : 'normal',
            serverBaseUrl: typeof body.serverBaseUrl === 'string' ? body.serverBaseUrl : '',
            locale: body.locale === 'zh' ? 'zh' : 'en',
          };
        }
      } catch {
        /* Unreadable: fall back to normal */
      }
      /* Relay the mode to the api layer: flows persistence branches on it (expo keeps experiments in this browser's localStorage instead of the machine-side file) */
      setFlowsExpoMode(next.mode === 'expo');
      if (!cancelled) setBoot(next);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  /* Fetch on mount. Skipped in expo mode—the server only returns an empty object (defaults), which would drag machine leftovers into the session; go straight to loaded with defaults, all changes in memory. Migration: when the server has no file yet (empty object) but old localStorage has values, merge them in—the subsequent debounced POST persists them machine-side and localStorage retires */
  useEffect(() => {
    if (!boot) return;
    /* Don't fetch before mode is probed—reading the machine-side file as normal under expo would bring shared config into the session */
    const deploymentDefault = boot.serverBaseUrl;
    if (boot.mode === 'expo') {
      /* The tab's sessionStorage (credentials + endpoint override stripped): a refresh keeps the visitor's preferences but drops the token and any hand-set server address — both must be re-entered / re-resolve to the deployment default */
      let next = DEFAULTS;
      try {
        const raw = sessionStorage.getItem(EXPO_STORAGE_KEY);
        if (raw) next = mergeSaved(JSON.parse(raw), boot.locale);
      } catch {
        /* Corrupt/unusable session copy: use the defaults */
      }
      if (next === DEFAULTS) next = { ...DEFAULTS, locale: boot.locale };
      setSettings(withServerBaseDefault(next, deploymentDefault));
      setLoaded(true);
      return;
    }
    let cancelled = false;
    fetch('/api/settings')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`status ${r.status}`))))
      .then((saved: unknown) => {
        if (cancelled) return;
        let next = mergeSaved(saved, boot.locale);
        const hasFile = saved && typeof saved === 'object' && Object.keys(saved).length > 0;
        if (!hasFile) {
          try {
            const legacy = localStorage.getItem(LEGACY_STORAGE_KEY);
            if (legacy) next = mergeSaved({ ...JSON.parse(legacy) }, boot.locale);
          } catch {
            /* Corrupt/unusable legacy data: use the defaults */
          }
        }
        setSettings(withServerBaseDefault(next, deploymentDefault));
        setLoaded(true);
      })
      .catch(() => {
        /* Server unreachable: run with defaults first; this session's changes are POSTed after recovery */
        setSettings(withServerBaseDefault({ ...DEFAULTS, locale: boot.locale }, deploymentDefault));
        setLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [boot]);

  /* Expo write-back: the tab's sessionStorage only, never the machine-side file. Credentials and the visitor's endpoint override are stripped so the stored copy never holds them: a refresh falls back to their defaults — the token is re-entered, the server address re-resolves to the deployment default (withServerBaseDefault on load) */
  useEffect(() => {
    if (!loaded || mode !== 'expo') return;
    try {
      sessionStorage.setItem(EXPO_STORAGE_KEY, JSON.stringify({ ...settings, msToken: '', hfToken: '', serverApiKey: null, serverBaseUrl: null }));
    } catch {
      /* Storage full or blocked: the settings stay in memory for this page lifetime */
    }
  }, [settings, loaded, mode]);

  /* Relay the visitor's token to the api layer: research / training / eval calls made by this tab carry it, so the server attributes them to this visitor. Normal mode sends nothing (machine-side credentials). A layout effect on purpose: children's passive effects run before their parents' passive effects, so a plain effect here would register the token one commit after the page's own listModels() - in expo the visitor's own connections would then never show in the chat model menu. */
  useLayoutEffect(() => {
    setSessionToken(mode === 'expo' ? settings.msToken : '');
  }, [settings.msToken, mode]);

  /* Debounced write-back to the server: slider-like controls fire many updates in a row and per-update POSTs would overwhelm the middleware */
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!loaded || mode === 'expo') return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settings),
      }).catch(() => {
        /* Write failed: still effective for this session; the next start reads the old value and the settings page shows the real state */
      });
    }, 300);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [settings, loaded, mode]);

  const update = useCallback(
    <K extends keyof Settings>(key: K, value: Settings[K] | ((previous: Settings[K]) => Settings[K])) =>
      setSettings((s) => ({ ...s, [key]: typeof value === 'function' ? value(s[key]) : value })),
    [],
  );

  /* Restore defaults (including the prompt library back to presets); the deployment defaults (endpoint, locale) are defaults too, so they come back with them */
  const reset = useCallback(
    () => setSettings(withServerBaseDefault({ ...DEFAULTS, locale: boot?.locale ?? 'en', colorSchemes: defaultColorSchemes() }, boot?.serverBaseUrl ?? '')),
    [boot],
  );
  const dismissTips = useCallback(() => setTipsDismissed(true), []);

  /* Expo keeps credentials in the tab: clearing is a plain state change. Normal mode: the server keeps a stored credential behind an empty or masked field, so the clear travels as an explicit `false` in its own request; the later debounced save of the whole settings then finds nothing stored and stays consistent */
  const clearCredential = useCallback(
    (key: 'msToken' | 'hfToken' | 'serverApiKey') => {
      setSettings((s) => ({ ...s, [key]: key === 'serverApiKey' ? null : '' }));
      if (mode === 'expo') return;
      fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...settings, [key]: false }),
      }).catch(() => {
        /* Write failed: shown as cleared for this session only; the next start reads the stored value back */
      });
    },
    [settings, mode],
  );

  const value = useMemo(
    () => ({ settings, update, clearCredential, reset, loaded, tipsDismissed, dismissTips, mode: mode ?? 'normal' }),
    [settings, update, clearCredential, reset, loaded, tipsDismissed, dismissTips, mode],
  );

  /* Don't render the app shell before boot has probed the mode (one local request, avoids expo semantics flickering) */
  if (mode === null) return null;

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSettings(): SettingsCtx {
  const v = useContext(Ctx);
  if (!v) throw new Error('useSettings 必须在 SettingsProvider 里用');
  return v;
}

export { DEFAULTS as DEFAULT_SETTINGS };
