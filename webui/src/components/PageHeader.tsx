// Copyright (c) ModelScope Contributors. All rights reserved.

import type { ReactNode } from 'react';
import type { ModuleMeta } from '@/theme/modules';
import { Column } from './Column';

/** 标题与主操作共享完整页头，滚动时操作不会覆盖内容。 */
export function PageHeader({
  module: _module,
  title,
  desc,
  extra,
  back,
  titleExtra,
  wide,
}: {
  /** Not used yet; kept for per-module header colors later. Pages without a module (settings) may omit it */
  module?: ModuleMeta;
  /* Detail pages may pass a ReactNode (title with inline rename pencil and click behavior); list pages still pass plain text */
  title: string | ReactNode;
  desc?: ReactNode;
  extra?: ReactNode;
  back?: ReactNode;
  /** Content attached to the title line, e.g. a status tag */
  titleExtra?: ReactNode;
  /** Detail pages use a wide column aligned with the left edge of the charts/logs below */
  wide?: boolean;
  size?: 'lg' | 'md';
}) {
  return (
    <header className="relative z-10 shrink-0 border-b border-border/60 bg-background">
      <Column wide={wide} className="py-6">
        {/* Cancel the ghost button's inner padding so the arrow/text sit flush with the title edge; the hover fill intentionally bleeds 10px into the gutter */}
        {back && <div className="-mx-2.5">{back}</div>}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-2xl font-semibold leading-8 tracking-tight text-foreground">{title}</h1>
              {titleExtra}
            </div>
            {desc && <div className="mt-2 max-w-[70ch] text-sm leading-6 text-muted-foreground">{desc}</div>}
          </div>
          {extra && <div className="ms-auto flex shrink-0 flex-wrap items-center gap-2">{extra}</div>}
        </div>
      </Column>
    </header>
  );
}
