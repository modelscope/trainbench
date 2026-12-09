// Copyright (c) ModelScope Contributors. All rights reserved.

import { useRef, useState, type MouseEvent } from 'react';
import { Check, ChevronDown, Search } from 'lucide-react';
import { cn } from 'cn';
import { tStatic, useT } from '@/i18n';
import type { SearchOption } from './SearchSelect';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './ui/tabs';
import { VendorIcon } from './VendorIcon';

export interface ModelChoice {
  value: string;
  label?: string;
  hint?: string;
  badge?: string;
  disabled?: boolean;
  onSelect?: () => void;
}
export interface ModelGroup {
  id: string;
  label: string;
  options: ModelChoice[];
  actions?: { label: string; onSelect: () => void }[];
  /** Whole-tab gray-out (e.g. local checkpoints under remote training): the tab is disabled and its hover explanation sits on a wrapping span — a disabled trigger swallows pointer events (Chrome shows no title on disabled controls) */
  disabled?: boolean;
  disabledHint?: string;
}

export function sourceModelGroups(options: SearchOption[]): ModelGroup[] {
  return [
    { id: 'local', label: tStatic('picker.local'), options: options.filter((o) => o.group === 'local') },
    { id: 'hub', label: 'Hub', options: options.filter((o) => o.group !== 'local') },
  ];
}

export function ModelPicker({ value, onChange, groups, display, className, disabled, allowCustom, clearable,
  values, onValuesChange, max = 3, onEditingChange }: {
  value?: string;
  onChange?: (value: string) => void;
  groups: ModelGroup[];
  display?: string;
  className?: string;
  disabled?: boolean;
  allowCustom?: boolean;
  /** Show an ✕ on the trigger that resets the selection (onChange('') / onValuesChange([])) without opening the popover. Off by default: chat-side consumers have no meaningful empty state; the create forms (train/deploy/export) opt in. */
  clearable?: boolean;
  values?: string[];
  onValuesChange?: (values: string[]) => void;
  max?: number;
  onEditingChange?: (editing: boolean) => void;
}) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState(groups[0]?.id ?? 'local');
  const [query, setQuery] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const choices = groups.flatMap((g) => g.options);
  const selected = choices.find((o) => o.value === value && !o.onSelect);
  /* Trigger text stays compact: hub ids drop the org prefix (Qwen/Qwen3 -> Qwen3; the full id remains in the
     dropdown list and is what actually gets sent), and every label is capped so a long id cannot stretch the
     trigger even when the row has room. display overrides (checkpoint echoes like "base:ckpt") are already
     short forms, so they skip the strip but still get capped. */
  const raw = display || selected?.label || value || '';
  const short = display ? raw : raw.includes('/') ? raw.split('/').pop()! : raw;
  const capped = short.length > 24 ? `${short.slice(0, 24)}…` : short;
  const label = values?.length ? t('picker.selectedCount', { n: values.length })
    : capped || t('picker.selectModel');
  const hasValue = values ? values.length > 0 : Boolean(value);
  const clear = (e: MouseEvent) => {
    /* Keep the popover closed: Radix fires on the trigger element, so stopping here suffices */
    e.preventDefault();
    e.stopPropagation();
    if (values && onValuesChange) onValuesChange([]);
    else onChange?.('');
  };
  const changeOpen = (next: boolean) => {
    setOpen(next);
    onEditingChange?.(next);
    if (next) {
      setQuery('');
      const group = groups.find((g) => g.options.some((o) => o.value === value && !o.onSelect) && !g.disabled);
      setTab(group?.id ?? (groups.find((g) => g.options.length && !g.disabled)?.id || groups[0]?.id));
    }
  };
  const pick = (o: ModelChoice) => {
    if (o.onSelect) {
      changeOpen(false);
      o.onSelect();
    } else if (values && onValuesChange) {
      onValuesChange(values.includes(o.value) ? values.filter((v) => v !== o.value) : [...values, o.value]);
    } else {
      onChange?.(o.value);
      changeOpen(false);
    }
  };
  return (
    <div className="relative">
      <Popover open={open} onOpenChange={changeOpen}>
        <PopoverTrigger asChild>
          <Button type="button" variant="outline" disabled={disabled}
            className={cn('model-picker-trigger h-10 w-full min-w-0 justify-between gap-2 text-sm font-normal', className)}>
            <span className="flex min-w-0 items-center gap-2"><VendorIcon id={`${value ?? ''} ${selected?.hint ?? ''} ${display ?? ''}`} className="text-primary" /><span className="truncate">{label}</span></span>
            <ChevronDown size={14} className="shrink-0 text-muted-foreground" />
          </Button>
        </PopoverTrigger>
      <PopoverContent align="start" sideOffset={8} collisionPadding={12}
        className="flex max-h-[var(--radix-popover-content-available-height)] w-[420px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-lg p-0 shadow-lg"
        onOpenAutoFocus={(e) => { e.preventDefault(); input.current?.focus(); }}>
        <Tabs value={tab} onValueChange={setTab} className="min-h-0 flex-1 gap-0">
          <div className="shrink-0 border-b p-3">
            <TabsList className="w-full">
              {groups.map((g) => g.disabled
                ? <span key={g.id} title={g.disabledHint} className="flex-1 cursor-not-allowed">
                    <TabsTrigger value={g.id} disabled className="pointer-events-none w-full flex-1">{g.label}</TabsTrigger>
                  </span>
                : <TabsTrigger key={g.id} value={g.id} className="flex-1">{g.label}</TabsTrigger>)}
            </TabsList>
            <div className="relative mt-3">
              <Search size={15} className="pointer-events-none absolute left-3 top-3 text-muted-foreground" />
              <Input ref={input} value={query} onChange={(e) => setQuery(e.target.value)}
                aria-label={t('picker.search')} placeholder={t('picker.search')} className="h-10 pl-9"
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault(); panel.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
                  }
                }} />
            </div>
          </div>
          {groups.map((g) => {
            const q = query.trim().toLowerCase();
            const filtered = g.options.filter((o) => `${o.value} ${o.label ?? ''} ${o.hint ?? ''}`.toLowerCase().includes(q));
            return (
              <TabsContent key={g.id} value={g.id} className="m-0 flex min-h-0 flex-1 flex-col data-[state=inactive]:hidden">
                <div ref={tab === g.id ? panel : undefined} className="max-h-72 min-h-0 flex-1 overflow-y-auto overscroll-contain p-2"
                  onKeyDown={(e) => {
                    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
                    const items = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
                    const i = items.indexOf(document.activeElement as HTMLButtonElement);
                    e.preventDefault(); items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
                  }}>
                  {filtered.slice(0, 50).map((o) => {
                    const active = values ? values.includes(o.value) : value === o.value && !o.onSelect;
                    return <button type="button" key={o.value} aria-pressed={active}
                      disabled={o.disabled || Boolean(values && !active && values.length >= max && !o.onSelect)}
                      onClick={() => pick(o)}
                      className={cn('flex w-full items-start gap-3 rounded-lg px-3 py-2.5 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50', active && 'bg-secondary')}>
                      <VendorIcon id={`${o.value} ${o.hint ?? ''}`} className="mt-0.5 text-muted-foreground" />
                      <span className="min-w-0 flex-1"><span className="block break-words text-sm font-medium">{o.label || o.value}</span>
                        {o.hint && <span className="mt-0.5 block break-words text-xs leading-5 text-muted-foreground">{o.hint}</span>}</span>
                      {o.badge && <span className="shrink-0 rounded-md bg-muted px-1.5 py-1 text-xs text-muted-foreground">{o.badge}</span>}
                      {active && <Check size={16} className="mt-0.5 shrink-0 text-primary" />}
                    </button>;
                  })}
                  {!filtered.length && <div className="px-4 py-8 text-center text-sm text-muted-foreground">{t(q ? 'picker.noResults' : 'picker.empty')}</div>}
                  {filtered.length > 50 && <div className="p-3 text-xs text-muted-foreground">{t('picker.refineSearch')}</div>}
                </div>
                {(g.actions?.length || (allowCustom && query.trim())) && <div className="flex shrink-0 flex-wrap gap-2 border-t bg-muted/30 p-3">
                  {g.actions?.map((a) => <Button key={a.label} type="button" variant="outline" size="sm" className="h-9" onClick={() => { changeOpen(false); a.onSelect(); }}>{a.label}</Button>)}
                  {allowCustom && query.trim() && <Button type="button" size="sm" className="h-9" onClick={() => pick({ value: query.trim() })}>{t('picker.useInput')}</Button>}
                </div>}
              </TabsContent>
            );
          })}
        </Tabs>
      </PopoverContent>
      </Popover>
      {/* Clear pill floats on the frame's top-right corner (absolute over the border); opt-in via clearable. Sits outside the trigger, so clicking it never opens the popover. */}
      {clearable && !disabled && hasValue && (
        <span role="button" aria-label={t('picker.clear')} title={t('picker.clear')}
          onClick={clear}
          className="absolute -top-2 right-2 z-10 cursor-pointer rounded-full border border-border bg-background px-1.5 text-[10px] leading-4 text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground">
          {t('picker.clear')}
        </span>
      )}
    </div>
  );
}
