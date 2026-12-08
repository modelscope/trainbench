// Copyright (c) ModelScope Contributors. All rights reserved.

import type { ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from 'cn';
import { useT } from '@/i18n';

export function AdvancedSection({ title, configured = 0, children, className }: {
  title: string; configured?: number; children: ReactNode; className?: string;
}) {
  const { t } = useT();
  return <details className={cn('group/advanced', className)}>
    <summary className="flex cursor-pointer list-none items-center gap-2 rounded-lg py-4 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
      <ChevronDown size={15} className="shrink-0 text-muted-foreground transition-transform group-open/advanced:rotate-180" />
      {title}
      {configured > 0 && <span className="ms-auto rounded-md bg-secondary px-2 py-1 text-xs text-primary">{t('form.modified', { n: configured })}</span>}
    </summary>
    <div className="pb-5 pt-1">{children}</div>
  </details>;
}
