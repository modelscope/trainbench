// Copyright (c) ModelScope Contributors. All rights reserved.

import { useCallback, useEffect, useState } from 'react';
import { TaskListPage } from '@/components/TaskListPage';
import { MODULES } from '@/theme/modules';
import { PageAssistant } from '@/components/PageAssistant';
import { useSettings } from '@/settings/SettingsContext';
import { mapTaskStatus, type TaskItem } from '@/mock/types';
import { evalUnderTestLabel, listEvals, renameEval, stopEval, splitEvalName, type EvalTaskInfo } from '@/api/eval';
import { useTrCtx, useTrMap } from '@/hooks/useTrCtx';
import { useT, type MessageKey } from '@/i18n';

/** Backend evaluation status -> list page task status; starting also counts as running (launch chain in progress); t is passed by the caller */
function toTaskItem(task: EvalTaskInfo, t: (key: MessageKey, vars?: Record<string, string | number>) => string): TaskItem {
  const status = mapTaskStatus(task.status);
  return {
    id: task.id,
    type: 'eval',
    label: task.name ?? `${task.modelId} · ${task.items.map((it) => (it.limit ? `${it.dataset}(${it.limit})` : it.dataset)).join(' + ')}`,
    /* 段级翻译豁免判定：研究自动命名（nameBy!=='user'）的会话短名段参与显示层
     * 翻译；用户显式改名与「模型 · 数据集摘要」技术拼接一律原文 */
    nameTr: task.name ? task.nameBy !== 'user' : false,
    name: task.name,
    /* 被测模型显示值：研究评测（本地直评）显示「底座 · 断点」，手动评测显示部署实例名
     * （modelId=served-name）——内部路由键 research:* 不对用户露出 */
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
  /* 会话短名段级送翻（同研究会话短名惯例）：只把短名送翻译服务，Auto Research
   * 前缀（中立专有名词）与数据集技术名不进翻译通道；豁免条目整串原文 */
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
          createText: t('ev.newEval'),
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
