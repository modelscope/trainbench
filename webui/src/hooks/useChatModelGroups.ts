// Copyright (c) ModelScope Contributors. All rights reserved.

import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { listCatalog } from '@/api/catalog';
import type { ModelConfig } from '@/api/models';
import type { ModelGroup } from '@/components/ModelPicker';
import { useSettings } from '@/settings/SettingsContext';
import { useT } from '@/i18n';

export function useChatModelGroups(configs: ModelConfig[]): ModelGroup[] {
  const { t } = useT();
  const { mode } = useSettings();
  const navigate = useNavigate();
  const [cached, setCached] = useState<string[]>([]);
  useEffect(() => {
    let active = true;
    listCatalog().then(({ models }) => {
      if (active) setCached(models.filter((m) => m.cached).map((m) => m.id));
    }).catch(() => {});
    return () => { active = false; };
  }, []);
  const local = configs.filter((c) => c.note === 'swift 部署');
  const deploy = (model: string) => navigate(`/deploy?model=${encodeURIComponent(model)}`);
  return [
    {
      id: 'local', label: t('picker.local'), options: [
        ...local.map((c) => ({
          value: c.id, label: c.id, hint: c.model,
          badge: t(c.alive === false ? 'picker.needsDeploy' : 'picker.ready'),
          ...(c.alive === false ? { disabled: mode === 'expo', onSelect: () => deploy(c.model) } : {}),
        })),
        ...cached.filter((m) => !local.some((c) => c.model === m)).map((m) => ({
          value: `cache:${m}`, label: m, badge: t('picker.needsDeploy'),
          hint: t(mode === 'expo' ? 'picker.expoLocal' : 'picker.cachedHint'),
          disabled: mode === 'expo', onSelect: () => deploy(m),
        })),
      ],
    },
    {
      id: 'connected', label: 'Connected',
      options: configs.filter((c) => c.note !== 'swift 部署').map((c) => ({ value: c.id, label: c.id, hint: c.model })),
      actions: [
        { label: 'ModelScope API', onSelect: () => navigate('/settings#ms-token') },
        { label: t('picker.addConnection'), onSelect: () => navigate('/settings#model-connections') },
      ],
    },
  ];
}
