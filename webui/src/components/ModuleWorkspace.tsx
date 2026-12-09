// Copyright (c) ModelScope Contributors. All rights reserved.

import { useContext, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Link, NavLink, Outlet, UNSAFE_LocationContext, UNSAFE_RouteContext, useLocation } from 'react-router-dom';
import { ArrowUpRight, RefreshCw } from 'lucide-react';
import { cn } from 'cn';
import { listTrains } from '@/api/train';
import { useT } from '@/i18n';
import type { ModuleMeta } from '@/theme/modules';

export function ModuleWorkspace({ module, configure, history, defaultTab = 'configure', showConfigureTab = true }: {
  module: ModuleMeta; configure: ReactNode; history: ReactNode;
  /** 'history' for modules whose root is the list (workflow): the module root renders the list and the configure tab points at the create route until an editor URL is visited. */
  defaultTab?: 'configure' | 'history';
  /** Workflow passes false: it has no configure form -- the editor is entered from the list's New-flow dialog and row actions, so a configure tab would only duplicate those entries (its reused-instance stale href even sent users to the deploy page). */
  showConfigureTab?: boolean;
}) {
  const location = useLocation();
  const { pathname, search } = location;
  const listFirst = defaultTab === 'history';
  const isHistory = pathname === `${module.path}/history` || (listFirst && pathname === module.path);
  const routeContext = useContext(UNSAFE_RouteContext);
  const locationContext = useContext(UNSAFE_LocationContext);
  const configRoute = useRef({ routeContext, locationContext });
  const configHref = useRef(listFirst ? `${module.path}/new` : module.path);
  if (!isHistory) {
    configRoute.current = { routeContext, locationContext };
    if (!pathname.endsWith('/new')) configHref.current = pathname + search + location.hash;
  }
  const [visited, setVisited] = useState({ configure: !isHistory, history: isHistory });
  const [generation, setGeneration] = useState(0);
  const lastIntent = useRef(search);
  const previousPath = useRef(pathname);
  const { t } = useT();
  const [live, setLive] = useState<{ id?: string; count: number } | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    setVisited((v) => ({ configure: v.configure || !isHistory, history: v.history || isHistory }));
    // 新建或显式模板入口重建表单；普通切换历史保留组件与草稿。
    if (pathname.endsWith('/new') && pathname !== previousPath.current) setGeneration((n) => n + 1);
    else if (!isHistory && search && search !== lastIntent.current) setGeneration((n) => n + 1);
    if (!isHistory) lastIntent.current = search;
    previousPath.current = pathname;
  }, [pathname, search, isHistory]);
  useEffect(() => {
    if (module.key !== 'train') return;
    let active = true;
    const pull = async () => {
      try {
        const tasks = await listTrains();
        if (!active) return;
        const running = tasks.filter((x) => x.status === 'running');
        setLive({ id: running[0]?.id, count: running.length });
        setUnavailable(false);
      } catch {
        if (active) { setUnavailable(true); setLive(null); }
      }
    };
    void pull();
    const timer = setInterval(() => void pull(), 5000);
    return () => { active = false; clearInterval(timer); };
  }, [module.key, refresh]);
  return (
    <div className="module-workspace" style={{ '--module-nav-h': '48px' } as CSSProperties}>
      <nav aria-label={t(module.label)} className="sticky top-0 z-20 flex h-12 items-center gap-1 border-b bg-background px-4 sm:px-8">
        {[
          ...(showConfigureTab ? [{ to: configHref.current, label: t('module.configure'), active: !isHistory }] : []),
          { to: `${module.path}/history`, label: t('module.history'), active: isHistory },
        ].map((tab) => <NavLink key={tab.to} to={tab.to} end
          className={cn('inline-flex h-9 items-center rounded-lg px-4 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            tab.active ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-muted hover:text-foreground')}>
          {tab.label}
        </NavLink>)}
        {module.key === 'train' && <div className="ms-auto min-w-0 text-xs text-muted-foreground">
          {unavailable ? <button type="button" onClick={() => setRefresh((n) => n + 1)} className="inline-flex items-center gap-2 rounded p-1 focus-visible:ring-2 focus-visible:ring-ring">
            <RefreshCw size={13} />{t('module.statusUnknown')}
          </button> : live?.id ? <Link to={`/train/${live.id}/metrics`} className="inline-flex items-center gap-2 text-primary">
            <span className="size-1.5 rounded-full bg-state-running" />{t('module.running', { n: live.count })}<ArrowUpRight size={13} />
          </Link> : live ? <span>{t('module.noRunning')}</span> : null}
        </div>}
      </nav>
      {(visited.configure || !isHistory) && <div key={generation} hidden={isHistory}>
        {/* 隐藏的草稿仍使用原路由，避免历史页参数触发模板恢复或工作流会话切换。 */}
        <UNSAFE_LocationContext.Provider value={configRoute.current.locationContext}>
          <UNSAFE_RouteContext.Provider value={configRoute.current.routeContext}>{configure}</UNSAFE_RouteContext.Provider>
        </UNSAFE_LocationContext.Provider>
      </div>}
      {(visited.history || isHistory) && <div hidden={!isHistory}>{history}</div>}
      <Outlet />
    </div>
  );
}
