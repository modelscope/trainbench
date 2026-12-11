// Copyright (c) ModelScope Contributors. All rights reserved.

import type { ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  BookOpen,
  Check,
  FlaskConical,
  Globe,
  KeyRound,
  Monitor,
  Moon,
  Network,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Plug,
  Rocket,
  Settings,
  SquareTerminal,
  Sun,
  Workflow,
  X,
  Zap,
} from 'lucide-react';
import { cn } from 'cn';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import type { ModuleKey } from '@/theme/modules';
import { MODULES, NAV_GROUPS } from '@/theme/modules';
import { features } from '@/config/features';
import { useSettings } from '@/settings/SettingsContext';
import { removeRecent, useRecent } from '@/store/recent';
import { LOCALES, useT, type MessageKey } from '@/i18n';
import { ChromeIconButton } from './ChromeIconButton';

const ICONS: Record<ModuleKey, ReactNode> = {
  chat: <Plus size={14} />,
  train: <Zap size={14} />,
  eval: <Network size={14} />,
  export: <Package size={14} />,
  deploy: <Rocket size={14} />,
  workflow: <Workflow size={14} />,
  research: <FlaskConical size={14} />,
  scripts: <SquareTerminal size={14} />,
  plugins: <Plug size={14} />,
};

/** Menus popping from the sidebar, colored with the sidebar's own palette. Not shadcn's default bg-popover (content-area/overlay semantics, lighter than the sidebar); sidebar-* makes the menu look like it grows out of the sidebar itself, as in VS Code. */
const MENU_CLS = 'bg-sidebar border-sidebar-border text-sidebar-foreground min-w-[168px]';
const MENU_ITEM_CLS =
  'text-sidebar-foreground/80 focus:bg-sidebar-accent focus:text-sidebar-foreground text-[13px]';

/** Group label used to break up long lists instead of one long evenly spaced menu */
function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <div className="text-sidebar-foreground/70 mt-6 mb-2 px-3 text-xs font-medium select-none">
      {children}
    </div>
  );
}

/* Module-level helpers cannot use hooks: t is passed in from the caller (only the subset of the signature used) */
type TFn = (key: MessageKey) => string;

/** ModelScope token status row at the bottom: icon + "MS Token · configured/not configured"; click to open settings (the PAT is the credential for the research chat's default model and the Twinkle service). Collapsed: icon only, with the full name in a hover tooltip. */
function tokenRow(
  collapsed: boolean,
  configured: boolean,
  onOpen: () => void,
  t: TFn,
) {
  const label = t('sidebar.msToken');
  const state = configured ? t('sidebar.msTokenOn') : t('sidebar.msTokenOff');
  const full = `${label} · ${state}`;
  const row = (
    <button
      type="button"
      onClick={onOpen}
      data-tour="ms-token"
      title={full}
      className={cn(
        'flex h-[34px] w-full cursor-pointer items-center gap-2 rounded-md outline-none',
        collapsed ? 'justify-center px-0' : 'justify-start px-[11px]',
        'text-sidebar-foreground/60 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground',
      )}
    >
      <KeyRound size={14} className="shrink-0" />
      {!collapsed && (
        <span className="truncate text-[13px]" title={full}>
          {label}
          <span className={cn('ml-1.5 text-[11px]', configured ? 'text-primary' : 'text-sidebar-foreground/40')}>
            {state}
          </span>
        </span>
      )}
    </button>
  );
  return collapsed ? (
    <Tooltip>
      <TooltipTrigger asChild>{row}</TooltipTrigger>
      <TooltipContent side="right">{full}</TooltipContent>
    </Tooltip>
  ) : (
    row
  );
}

/** Left navigation. Information design follows Codex: small font, compact line height, thin icons; the selected state is just a low-contrast background — no brand color in navigation, the content area does the emphasis. Action buttons go "non-linear": edge-hugging frameless ghost buttons rather than side-by-side button groups. */
export function Sidebar({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }) {
  /* Take search too: recent item paths carry params like ?conv=, comparing pathname alone would never match */
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const { t, locale, setLocale } = useT();

  /** "Recent" group: actions the user actually performed (new chat, new deploy...), see store/recent.ts */
  const recent = useRecent();

  /* Token status (PAT lives in global settings; clicking the row opens settings) */
  const { settings, update } = useSettings();

  /* The window titlebar is gone: shell-level actions live in the sidebar — collapse (expanded) / expand (collapsed) sit in the brand corner at the top, theme cycle and docs stay in the footer. Theme cycles light → dark → system, the icon shows the current state. */
  const nextTheme = settings.theme === 'light' ? 'dark' : settings.theme === 'dark' ? 'system' : 'light';
  const ThemeIcon = settings.theme === 'light' ? Sun : settings.theme === 'dark' ? Moon : Monitor;
  const docsUrl = `https://modelscope.github.io/ms-swift-space/${locale}/docs/latest/get-started/quick-start/`;

  /* Shared shape of nav rows. Selected/unselected differ only by a background layer and font weight */
  const row = (active: boolean, extra?: string) =>
    cn(
      'flex h-10 items-center gap-3 rounded-lg text-sm no-underline transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring',
      collapsed ? 'justify-center px-0' : 'justify-start px-[11px]',
      active
        ? 'bg-sidebar-accent text-sidebar-primary font-semibold'
        : 'text-sidebar-foreground/80 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground',
      extra,
    );

  /** Nav row for one module; wraps a tooltip when collapsed (hover for the full name) */
  const renderModule = (m: (typeof MODULES)[ModuleKey]) => {
    /* The selected state is decided by real prefix match, not moduleOf: standalone routes like /settings fall back to chat there, so the new-chat row would light up on the settings page (same rule in Titlebar) */
    const active = pathname === m.path || pathname.startsWith(`${m.path}/`);
    const link = (
      <Link to={m.path} data-tour={m.key} aria-current={active ? 'page' : undefined} aria-label={t(m.navLabel ?? m.label)} className={row(active)}>
        <span className="inline-flex text-current opacity-90">{ICONS[m.key]}</span>
        {!collapsed && t(m.navLabel ?? m.label)}
      </Link>
    );
    return collapsed ? (
      <Tooltip key={m.key}>
        <TooltipTrigger asChild>{link}</TooltipTrigger>
        <TooltipContent side="right">{t(m.navLabel ?? m.label)}</TooltipContent>
      </Tooltip>
    ) : (
      <div key={m.key}>{link}</div>
    );
  };

  return (
    <div
      className="bg-sidebar border-sidebar-border flex h-full shrink-0 flex-col overflow-hidden border-r transition-[width] duration-200"
      style={{ width: collapsed ? 60 : 240 }}
    >
      {/* Brand area: logo + wordmark (no dropdown), borderless icons pinned to the right. Collapsed: the
          expand affordance lives right under the logo (NOT in the footer) — after collapsing, the eye lands
          on the brand corner first, so the way back is where the collapse button was. The strip is NOT
          height-crammed: auto height + vertical padding leaves breathing room around the logo and pushes
          the first nav row (the plus icon) down a little, so it does not sit flush against the brand. */}
      <div
        className={cn(
          'flex shrink-0 items-center gap-1.5',
          collapsed ? 'h-auto flex-col gap-1 px-4 py-2.5' : 'h-[46px] pr-3 pl-3.5',
        )}
      >
        {collapsed ? (
          <>
            {/* Brand mark doubles as the home link: home is /chat (index and 404 fallback agree) */}
            <Link
              to="/chat"
              className="transition-opacity hover:opacity-75"
            >
              <img src="/logo.png" alt="TrainBench" className="h-5 w-5" />
            </Link>
            <ChromeIconButton
              icon={<PanelLeftOpen size={13} />}
              label={t('titlebar.expandSidebar')}
              onClick={onToggle}
              side="right"
              size={24}
            />
          </>
        ) : (
          <>
            <Link
              to="/chat"
              className="text-sidebar-foreground inline-flex cursor-pointer items-center gap-1.5 text-[15px] font-semibold tracking-wide transition-opacity hover:opacity-75"
            >
              <img src="/logo.png" alt="" className="h-5 w-5" />
              TrainBench
            </Link>

            {/* Language switch (right of the brand name): current language short code + dropdown; language names are always written in their own language */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  title={t('lang.switch')}
                  className="text-sidebar-foreground/70 hover:text-sidebar-foreground hover:bg-sidebar-accent/60 inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
                >
                  <Globe size={13} />
                  <span className="text-[11px] font-medium">{LOCALES.find((l) => l.value === locale)?.short}</span>
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className={MENU_CLS}>
                {LOCALES.map((l) => (
                  <DropdownMenuItem key={l.value} className={MENU_ITEM_CLS} onClick={() => setLocale(l.value)}>
                    {l.label}
                    {locale === l.value && <Check size={12} className="ms-auto" />}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>

            <ChromeIconButton
              icon={<PanelLeftClose size={14} />}
              label={t('titlebar.collapseSidebar')}
              onClick={onToggle}
              className="ms-auto"
            />
          </>
        )}
      </div>

      <div className="flex-1 overflow-y-auto px-2 py-0.5">
        {/* Module navigation: chat is the main entry and sits on top alone; the other nine items form one ungrouped column. NAV_GROUPS only defines the listing order, group titles are no longer rendered (the 'Recent' group label is unaffected). */}
        {features.modules.includes('chat') && (
          <div className="mb-1">{renderModule(MODULES.chat)}</div>
        )}
        {NAV_GROUPS.map((group) => (
          /* Collapsed: mt-1 makes every icon-to-icon center distance uniform (44px: brand→plus, plus→first
              module, module groups alike); mt-4 used to leave the plus icon with far more space below than above */
          <div key={group[0]} className={collapsed ? 'mt-1' : undefined}>
            {group.filter((k) => features.modules.includes(k)).map((k) => renderModule(MODULES[k]))}
          </div>
        ))}

        {/* Recent: conversations the user actually chatted in (from store/recent.ts, chat ids only). Hover
           reveals an X that removes just the shortcut - the conversation itself is untouched. */}
        {!collapsed && recent.length > 0 && (
          <>
            <SectionLabel>{t('common.recent')}</SectionLabel>
            {recent.map((item) => (
              <Link
                key={item.id}
                to={item.path}
                title={item.label}
                className={row(
                  /* here is shaped like item.path (pathname + ?query) so chat items can match */
                  pathname + search === item.path || (pathname + search).startsWith(`${item.path}/`),
                  'group relative h-[30px]',
                )}
              >
                <span className="truncate">{item.label}</span>
                <button
                  type="button"
                  title={t('common.removeRecentHint')}
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    removeRecent(item.id);
                  }}
                  className="text-muted-foreground/60 hover:text-state-failed absolute top-1/2 right-1.5 -translate-y-1/2 rounded p-1 opacity-0 transition-opacity group-hover:opacity-100"
                >
                  <X size={12} />
                </button>
              </Link>
            ))}
          </>
        )}
      </div>

      {/* Bottom: ModelScope token status row (click goes to the token group in settings via the #ms-token anchor; the demo-mode token lives only in this browser session's memory, local mode stores it in the local settings file); gear opens settings, pinned bottom-right. Expand/collapse do NOT live here: both directions are in the brand corner at the top. */}
      <div className="border-sidebar-border shrink-0 border-t p-2">
        {tokenRow(collapsed, Boolean(settings.msToken), () => navigate('/settings#ms-token'), t)}

        <div
          className={cn(
            'flex items-center gap-0.5',
            collapsed ? 'flex-col justify-center px-0 pt-1' : 'h-[34px] justify-end px-[11px]',
          )}
        >
          <ChromeIconButton
            icon={<ThemeIcon size={13} />}
            label={t(`theme.${settings.theme}` as MessageKey)}
            onClick={() => update('theme', nextTheme)}
            side="top"
          />
          <ChromeIconButton
            icon={<BookOpen size={13} />}
            label={t('common.docs')}
            href={docsUrl}
            side="top"
          />
          <ChromeIconButton
            icon={<Settings size={13} />}
            label={t('sidebar.preferences')}
            onClick={() => navigate('/settings')}
            side="top"
          />
        </div>
      </div>
    </div>
  );
}
