// Copyright (c) ModelScope Contributors. All rights reserved.

import { useCallback, useEffect, useState } from 'react';
import { TaskListPage } from '@/components/TaskListPage';
import { MODULES } from '@/theme/modules';
import { PageAssistant } from '@/components/PageAssistant';
import { useSettings } from '@/settings/SettingsContext';
import { mapTaskStatus, type TaskItem } from '@/mock/types';
import { deleteEvalRecord, evalUnderTestLabel, listEvals, renameEval, stopEval, splitEvalName, type EvalTaskInfo } from '@/api/eval';
import { useTrCtx, useTrMap } from '@/hooks/useTrCtx';
import { useT, type MessageKey } from '@/i18n';

/** Backend evaluation status -> list page task status; starting also counts as running (launch chain in progress); t is passed by the caller */
function toTaskItem(task: EvalTaskInfo, t: (key: MessageKey, vars?: Record<string, string | number>) => string): TaskItem {
  const status = mapTaskStatus(task.status);
  return {
    id: task.id,
    type: 'eval',
    label: task.name ?? `${task.modelId} · ${task.items.map((it) => (it.limit ? `${it.dataset}(${it.limit})` : it.dataset)).join(' + ')}`,
    /* Segment-level exemption: auto-named (nameBy!=='user') session short-name segments join display
     * translation; manual renames and the 'model · dataset summary' technical concatenation stay verbatim */
    nameTr: task.name ? task.nameBy !== 'user' : false,
    name: task.name,
    /* Model-under-test display value: research evals (local direct eval) show 'base · checkpoint', manual evals
     * show the deployment instance name (modelId=served-name) -- the internal research:* routing key never
     * reaches the user */
    model: evalUnderTestLabel(task),
    status,
    createdAt: task.startedAt,
    runner: 'local',
  };
}

/** Evaluation list: real tasks (run serially per dataset by the vite task runner), polled every 2s */
export function EvalListPage() {
  const { t } = useT();
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  /* Page AI assistant: task management tools (list/stop/delete/rename), opened from the header Bot button */
  const [assistantOpen, setAssistantOpen] = useState(false);
  const { settings } = useSettings();
  /* Segment-level send (same as the research session short-name convention): only the short name goes to the
   * translation service; the Auto Research prefix (a neutral proper noun) and dataset technical names never
   * enter the translation channel, and exempt entries stay verbatim */
  const trCtx = useTrCtx();
  const nameTr = useTrMap(
    tasks.flatMap((x) => (x.nameTr !== false ? splitEvalName(x.label)?.[0] ?? [] : [])),
    trCtx,
  );
  const viewTasks = tasks.map((x) => {
    const seg = x.nameTr !== false ? splitEvalName(x.label) : null;
    return seg ? { ...x, labelTr: `Auto Research · ${nameTr.get(seg[0]) ?? seg[0]} · ${seg[1]}` } : x;
  });

  const refresh = useCallback(async () => {
    try {
      setTasks((await listEvals()).map((x) => toTaskItem(x, t)));
    } catch {
      /* Keep the previous list while the backend is unreachable */
    }
  }, [t]);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 2000);
    return () => clearInterval(timer);
  }, [refresh]);

  return (
    <>
      <TaskListPage
        module={MODULES.eval}
        tasks={viewTasks}
        onAssistant={() => setAssistantOpen(true)}
        options={{
          sourceLabel: t('ev.modelUnderTest'),
          showProgress: true,
          onRefresh: refresh,
          onRename: async (id, name) => {
            await renameEval(id, name);
            await refresh();
          },
          onStop: async (id) => {
            await stopEval(id);
            await new Promise((r) => setTimeout(r, 1500));
            await refresh();
          },
          onDelete: async (id) => {
            await deleteEvalRecord(id);
            await refresh();
          },
          /* Eval-specific confirm copy: the record goes away but result files already produced stay on disk */
          deleteDesc: t('ev.deleteHint'),
        }}
      />
      <PageAssistant
        open={assistantOpen}
        onClose={() => setAssistantOpen(false)}
        module={MODULES.eval.key}
        toolNames={['task:eval']}
        confirmBeforeApply={settings.aiConfirmBeforeApply}
      />
    </>
  );
}
