// Copyright (c) ModelScope Contributors. All rights reserved.

import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Bot, Info, TriangleAlert } from 'lucide-react';
import { Hint } from './Hint';
import { PageHeader } from './PageHeader';
import { Column } from './Column';
import { Panel } from './TaskDetailShell';
import { AdvancedSection } from './AdvancedSection';
import { CopyText } from './CopyText';
import { Button } from './ui/button';
import { PageAssistant, type ConfigField } from './PageAssistant';
import { useSettings } from '@/settings/SettingsContext';
import { useT } from '@/i18n';
import type { ModuleMeta } from '@/theme/modules';

export interface ConfigSection {
  title: string;
  hint?: ReactNode;
  extra?: ReactNode;
  content: ReactNode;
  advanced?: boolean;
  configured?: number;
}

/** Shell of the create-task pages: form sections on the left, a preview of what will run on the right. The preview shows the exact run.sh that lands in the task directory. Sections reuse the detail page's Panel so one content block has one look across the app. The AI assistant is wired here once rather than in each of the four create pages - they differ only in which fields they expose, while opening the drawer, preferences and writing proposals back are identical. */
export function ConfigFormShell({
  module,
  title,
  desc,
  sections,
  preview,
  side,
  warning,
  fields,
  actions,
  extraArgs,
  onExtraArgsChange,
  assistantAutoOpen,
  assistantIntro,
  assistantConv,
  assistantModel,
  onSubmit,
  hideBack,
}: {
  module: ModuleMeta;
  title: string;
  desc?: string;
  sections: ConfigSection[];
  preview: string;
  side?: ReactNode;
  warning?: string;
  /** The page's own submit area (submit button + validation state); every create page has a real submit action */
  actions: ReactNode;
  /** Fields exposed to the AI assistant. Each field carries its own setter, so no onApply is needed. Required (may be an empty array): a new create page must state explicitly whether its fields are visible to the AI. */
  fields: ConfigField[];
  /** Extra args written directly under 'will run' (CLI flags not exposed by the form); the input is not rendered when omitted */
  extraArgs?: string;
  onExtraArgsChange?: (v: string) => void;
  /** When prefilled with conversation context (navigated from the home page AI create tool), the assistant opens automatically: the opening message uses assistantIntro (restated request + overview of filled params) instead of the default config check. */
  assistantAutoOpen?: boolean;
  /** Assistant opening message override (used with assistantAutoOpen) */
  assistantIntro?: string;
  /** Id of the home-page conversation that initiated creation: the assistant continues that conversation (used with assistantAutoOpen) */
  assistantConv?: string;
  /** Model id that initiated creation: the continued conversation loads that model's turns bucket */
  assistantModel?: string;
  /** Real submit action: when provided, the assistant gets the submit_form tool (triggered after heavy approval). A returned string is the failure reason (fed back to the model); null/undefined = success */
  onSubmit?: () => string | null | undefined | Promise<string | null | undefined>;
  /** Omit the 'back to list' link: for a module whose create form IS its home page (train), the list is a sibling tab, so a back link to itself is meaningless */
  hideBack?: boolean;
}) {
  const navigate = useNavigate();
  const { settings } = useSettings();
  const { t } = useT();
  const [assistantOpen, setAssistantOpen] = useState(false);

  /* Arrived via AI prefill: open the assistant on mount (respecting field availability) */
  useEffect(() => {
    if (assistantAutoOpen && fields.length > 0) setAssistantOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <>
      <PageHeader
        module={module}
        title={title}
        desc={desc}
        wide
        back={
          !hideBack ? (
            <button
              type="button"
              onClick={() => navigate(module.path)}
              className="text-muted-foreground hover:text-foreground mb-0.5 inline-flex cursor-pointer items-center gap-1 text-[12.5px] transition-colors"
            >
              <ArrowLeft size={12} /> {t('shell.backToList', { module: t(module.label) })}
            </button>
          ) : undefined
        }
        extra={
          <>
            {/* The assistant sits before the two submit buttons: it is a pre-submit step and ranks below 'Submit run' */}
            {fields.length > 0 && (
              <Hint title={t('shell.askConfig')}>
                <Button
                  variant={assistantOpen ? 'secondary' : 'ghost'}
                  onClick={() => setAssistantOpen(true)}
                >
                  <Bot /> {t('task.aiAssistant')}
                </Button>
              </Hint>
            )}
            {actions}
          </>
        }
      />

      {/* Body and header share one Column (wide 1240 + px-8) so the title, alert bar and section cards align strictly on the left; the width rule has a single source, the Column */}
      <Column wide className="pt-6 pb-8">
        <div className="config-layout grid items-start gap-6">
          <div className="flex min-w-0 flex-col gap-5">
            {warning && (
              <div className="border-state-paused/25 bg-state-paused/8 text-foreground flex items-start gap-2.5 rounded-md border px-3.5 py-2.5 text-[13px] leading-5">
                <TriangleAlert size={14} className="text-state-paused mt-0.5 flex-none" />
                {warning}
              </div>
            )}
            {sections.map((s) => s.advanced ? (
              <AdvancedSection key={s.title} title={s.title} configured={s.configured} className="rounded-lg border bg-card px-5">
                {s.content}
              </AdvancedSection>
            ) : (
              <Panel key={s.title} title={s.title} hint={s.hint} extra={s.extra}>{s.content}</Panel>
            ))}
          </div>

          {/* Only pages with a side panel switch to 'inner scroll on the right column'; other new pages keep the original layout */}
          <aside className="config-sidebar flex min-w-0 flex-col gap-5">
            <div className="flex-none">
              <Panel title={t('shell.willRun')} extra={<CopyText text={preview}>{t('copy.copy')}</CopyText>}>
              {/* 保留参数与路径的完整行，长命令可横向滚动并完整复制。 */}
              <pre className="bg-muted/50 text-foreground max-h-[320px] overflow-auto rounded-lg p-4 font-mono text-xs leading-6 whitespace-pre">
                {preview}
              </pre>
              {extraArgs !== undefined && onExtraArgsChange && (
                <div className="mt-3 border-t pt-3">
                  <div className="text-foreground mb-1.5 text-[13px] font-medium">{t('shell.extraArgs')}</div>
                  {/* CLI args not exposed by the form go here and are appended verbatim to the command line on submit. Textarea because values often contain spaces and wrap visibly. */}
                  <textarea
                    value={extraArgs}
                    rows={2}
                    placeholder={t('shell.extraArgsPlaceholder')}
                    className="border-border bg-background text-foreground placeholder:text-muted-foreground w-full resize-y rounded-md border px-2.5 py-1.5 font-mono text-xs leading-5 outline-none focus-visible:border-ring/40"
                    onChange={(e) => onExtraArgsChange(e.target.value)}
                  />
                  <div className="text-muted-foreground mt-1.5 text-[11px] leading-4">
                    {t('shell.extraArgsFormat')}
                  </div>
                </div>
              )}
              <div className="text-muted-foreground mt-2.5 flex items-start gap-2 text-xs leading-[18px]">
                <Info size={13} className="mt-0.5 flex-none" />
                {t('shell.runScriptHint')}
              </div>
              </Panel>
            </div>
            {side && <div className="min-w-0">{side}</div>}
          </aside>
        </div>
      </Column>

      <PageAssistant
        open={assistantOpen}
        onClose={() => setAssistantOpen(false)}
        module={module.key}
        fields={fields}
        onSubmit={onSubmit}
        confirmBeforeApply={settings.aiConfirmBeforeApply}
        intro={assistantIntro}
        initialConv={assistantConv}
        initialModel={assistantModel}
      />
    </>
  );
}
