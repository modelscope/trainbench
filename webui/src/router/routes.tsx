// Copyright (c) ModelScope Contributors. All rights reserved.

import { createBrowserRouter, Navigate, useLocation } from 'react-router-dom';
import { AppLayout } from '@/layout/AppLayout';
import { ChatPage } from '@/pages/chat/ChatPage';
import { TrainListPage } from '@/pages/train/TrainListPage';
import { ModuleWorkspace } from '@/components/ModuleWorkspace';
import { MODULES } from '@/theme/modules';
import { TrainNewPage } from '@/pages/train/TrainNewPage';
import { TrainDetailPage } from '@/pages/train/TrainDetailPage';
import { TrainComparePage } from '@/pages/train/TrainComparePage';
import { EvalListPage } from '@/pages/eval/EvalListPage';
import { EvalNewPage } from '@/pages/eval/EvalNewPage';
import { EvalDetailPage } from '@/pages/eval/EvalDetailPage';
import { ExportListPage } from '@/pages/export/ExportListPage';
import { ExportNewPage } from '@/pages/export/ExportNewPage';
import { ExportDetailPage } from '@/pages/export/ExportDetailPage';
import { DeployListPage } from '@/pages/deploy/DeployListPage';
import { DeployNewPage } from '@/pages/deploy/DeployNewPage';
import { DeployDetailPage } from '@/pages/deploy/DeployDetailPage';
import { WorkflowListPage } from '@/pages/workflow/WorkflowListPage';
import { WorkflowEditorPage } from '@/pages/workflow/WorkflowEditorPage';
import { ResearchListPage } from '@/pages/research/ResearchListPage';
import { ResearchDetailPage } from '@/pages/research/ResearchDetailPage';
import { ScriptsListPage } from '@/pages/scripts/ScriptsListPage';
import { ScriptsNewPage } from '@/pages/scripts/ScriptsNewPage';
import { ScriptsDetailPage } from '@/pages/scripts/ScriptsDetailPage';
import { PluginsListPage } from '@/pages/plugins/PluginsListPage';
import { PluginsNewPage } from '@/pages/plugins/PluginsNewPage';
import { SettingsPage } from '@/pages/settings/SettingsPage';

function NewTaskRedirect({ path }: { path: string }) {
  const { search, hash } = useLocation();
  return <Navigate to={{ pathname: path, search, hash }} replace />;
}

/** Route table. List / new / detail pattern; detail carries the tab in a :tab segment so refresh and shared links stay on the same tab. Mount new modules here */
export const router = createBrowserRouter([
  {
    path: '/',
    element: <AppLayout />,
    children: [
      { index: true, element: <Navigate to="/chat" replace /> },

      { path: 'chat', element: <ChatPage /> },

      {
        path: 'train',
        element: <ModuleWorkspace key={MODULES.train.key} module={MODULES.train} configure={<TrainNewPage />} history={<TrainListPage />} />,
        children: [
          { index: true, element: <></> },
          { path: 'history', element: <></> },
          { path: 'new', element: <NewTaskRedirect path="/train" /> },
        ],
      },
      /* Experiment compare: entered via multi-select on the list, all ids in the query (shareable/refreshable); must precede train/:id */
      { path: 'train/compare', element: <TrainComparePage /> },
      { path: 'train/:id/metrics', element: <TrainDetailPage tab="metrics" /> },
      { path: 'train/:id/log', element: <TrainDetailPage tab="log" /> },
      { path: 'train/:id', element: <Navigate to="metrics" replace /> },

      {
        path: 'eval',
        element: <ModuleWorkspace key={MODULES.eval.key} module={MODULES.eval} configure={<EvalNewPage />} history={<EvalListPage />} />,
        children: [{ index: true, element: <></> }, { path: 'history', element: <></> }, { path: 'new', element: <NewTaskRedirect path="/eval" /> }],
      },
      { path: 'eval/:id/result', element: <EvalDetailPage tab="result" /> },
      { path: 'eval/:id/log', element: <EvalDetailPage tab="log" /> },
      { path: 'eval/:id', element: <Navigate to="result" replace /> },

      {
        path: 'export',
        element: <ModuleWorkspace key={MODULES.export.key} module={MODULES.export} configure={<ExportNewPage />} history={<ExportListPage />} />,
        children: [{ index: true, element: <></> }, { path: 'history', element: <></> }, { path: 'new', element: <NewTaskRedirect path="/export" /> }],
      },
      { path: 'export/:id/artifact', element: <ExportDetailPage tab="artifact" /> },
      { path: 'export/:id/log', element: <ExportDetailPage tab="log" /> },
      { path: 'export/:id', element: <Navigate to="artifact" replace /> },

      {
        path: 'deploy',
        element: <ModuleWorkspace key={MODULES.deploy.key} module={MODULES.deploy} configure={<DeployNewPage />} history={<DeployListPage />} />,
        children: [{ index: true, element: <></> }, { path: 'history', element: <></> }, { path: 'new', element: <NewTaskRedirect path="/deploy" /> }],
      },
      { path: 'deploy/:id/overview', element: <DeployDetailPage tab="overview" /> },
      { path: 'deploy/:id/log', element: <DeployDetailPage tab="log" /> },
      { path: 'deploy/:id', element: <Navigate to="overview" replace /> },

      {
        path: 'workflow',
        element: <ModuleWorkspace key={MODULES.workflow.key} module={MODULES.workflow} configure={<WorkflowEditorPage />} history={<WorkflowListPage />} defaultTab="history" showConfigureTab={false} />,
        children: [{ index: true, element: <></> }, { path: 'history', element: <></> }, { path: 'new', element: <></> }, { path: ':id/edit', element: <></> }],
      },

      /* Research sessions have no create page: sessions are created by the chat agent's create_research. The new route only catches "new from this template" jumps from list/detail (the meta action is meaningless; back to list) */
      { path: 'research', element: <ResearchListPage /> },
      { path: 'research/new', element: <Navigate to="/research" replace /> },
      { path: 'research/:id/iterations', element: <ResearchDetailPage tab="iterations" /> },
      { path: 'research/:id/events', element: <ResearchDetailPage tab="events" /> },
      { path: 'research/:id/scores', element: <ResearchDetailPage tab="scores" /> },
      { path: 'research/:id/scripts', element: <ResearchDetailPage tab="scripts" /> },
      { path: 'research/:id', element: <Navigate to="iterations" replace /> },

      /* Script tasks are mostly created by the home agent's run_script tool; the create page covers "run an existing script again / with different params" */
      { path: 'scripts', element: <ScriptsListPage /> },
      { path: 'scripts/new', element: <ScriptsNewPage /> },
      { path: 'scripts/:id/log', element: <ScriptsDetailPage /> },
      { path: 'scripts/:id', element: <Navigate to="log" replace /> },

      { path: 'plugins', element: <PluginsListPage /> },
      { path: 'plugins/new', element: <PluginsNewPage /> },
      { path: 'plugins/:id/edit', element: <PluginsNewPage /> },

      /* Belongs to no module, absent from the side nav, reached from the brand dropdown */
      { path: 'settings', element: <SettingsPage /> },

      { path: '*', element: <Navigate to="/chat" replace /> },
    ],
  },
]);
