// Copyright (c) ModelScope Contributors. All rights reserved.

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { ExternalLink, KeyRound } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useT } from '@/i18n';
import { useSettings } from '@/settings/SettingsContext';

/** 'Already prompted' flag (non-sensitive), kept per TAB: in expo mode the token itself lives in the tab's sessionStorage and is gone when the tab closes, so a browser-level flag would prompt once per browser and leave every later tab without a token and without the prompt -- chat still works on the machine-side connections, and the first remote training / Auto Research request is rejected for a missing token. */
const INTRO_KEY = 'trainbench.token-intro';

/** Page to obtain a ModelScope personal access token */
const TOKEN_URL = 'https://modelscope.cn/my/myaccesstoken';

/** Token guidance for demo mode (local mode uses the TourDialog tour, not this): shown when the token is empty and it has not been prompted before - explains what the PAT is for (default model for research chats, Tinker service), gives the link, and states what works without one. Once per tab while the token is empty; skippable; configurable later in settings. */
export function TokenIntroDialog() {
  const { t } = useT();
  const { settings, update, loaded, mode } = useSettings();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState('');

  useEffect(() => {
    if (mode !== 'expo' || !loaded || settings.msToken) return;
    try {
      if (sessionStorage.getItem(INTRO_KEY)) return;
    } catch {
      /* Storage restricted: don't show again in this session (the in-memory flag is the open state itself) */
    }
    setOpen(true);
  }, [mode, loaded, settings.msToken]);

  const close = () => {
    try {
      sessionStorage.setItem(INTRO_KEY, '1');
    } catch {
      /* Same as above */
    }
    setOpen(false);
  };

  const save = () => {
    const v = value.trim();
    if (!v) {
      close();
      return;
    }
    update('msToken', v);
    toast.success(t('token.introSaved'));
    close();
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <KeyRound size={15} className="flex-none" />
            {t('token.introTitle')}
          </DialogTitle>
          <DialogDescription>{t('token.introDesc')}</DialogDescription>
        </DialogHeader>
        <div className="space-y-2.5">
          <Input
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder={t('token.introPlaceholder')}
            type="password"
          />
          <a
            href={TOKEN_URL}
            target="_blank"
            rel="noreferrer"
            className="text-primary inline-flex items-center gap-1 text-xs hover:underline"
          >
            {t('token.introGet')}
            <ExternalLink size={11} className="flex-none" />
          </a>
          <p className="text-muted-foreground text-[12px] leading-[18px]">{t('token.introOptional')}</p>
        </div>
        <DialogFooter>
          <Button variant="ghost" size="sm" onClick={close}>
            {t('token.introSkip')}
          </Button>
          <Button size="sm" onClick={save}>
            {t('token.introSave')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
