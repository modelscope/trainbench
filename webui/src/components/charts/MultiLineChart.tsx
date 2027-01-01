// Copyright (c) ModelScope Contributors. All rights reserved.

import { useId } from 'react';
import { neutral } from '@/theme/theme';
import { formatYTicks, trainingStepTicks } from './chartTicks';

/** Multi-series line chart (compare page): same minimal SVG route as LineChart, except the y domain is the union of all series (ablation losses share a scale so convergence speed is comparable), one color per line, task names in the legend. Each series is sampled independently: experiments with unaligned steps (different max_steps / logging_steps) each draw their own curve with no interpolation - interpolation would fabricate data. */
export interface ChartSeries {
  /** Legend name (task display name) */
  label: string;
  points: Array<{ x: number; y: number }>;
  color: string;
}

export function MultiLineChart({
  series,
  height = 280,
  yLabel,
  xLabel = 'step',
}: {
  series: ChartSeries[];
  height?: number;
  yLabel?: string;
  xLabel?: string;
}) {
  const W = 760;
  const H = height;
  /* bottom fits two rows below the axis: tick numbers (+18) and the axis title (H-6) on separate lines - 28 squeezed them into a 6px baseline gap, and in integer mode the rightmost tick sits at the canvas edge right over the title (same fix as LineChart) */
  const pad = { top: 16, right: 16, bottom: 40, left: 52 };

  /* Union of all series' points (including single-point series: no line, but a dot) */
  const all = series.flatMap((s) => s.points);
  if (all.length === 0) return null;

  const xs = all.map((p) => p.x);
  const ys = all.map((p) => p.y);
  const xMin = Math.min(...xs);
  const xMax = Math.max(...xs);
  const yMin = Math.min(...ys);
  const yMax = Math.max(...ys);
  const yPad = (yMax - yMin) * 0.12 || 0.1;
  const yLo = yMin - yPad;
  const yHi = yMax + yPad;

  const sx = (x: number) => pad.left + ((x - xMin) / (xMax - xMin || 1)) * (W - pad.left - pad.right);
  const sy = (y: number) => H - pad.bottom - ((y - yLo) / (yHi - yLo || 1)) * (H - pad.top - pad.bottom);

  const yTicks = Array.from({ length: 5 }, (_, i) => yLo + ((yHi - yLo) / 4) * i);
  const yLabels = formatYTicks(yTicks);
  const xTicks = trainingStepTicks(xMin, xMax);

  const legendId = `multi-chart-${useId().replace(/:/g, '')}`;

  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto', display: 'block' }}>
        {yTicks.map((t, i) => (
          <g key={i}>
            <line
              x1={pad.left}
              y1={sy(t)}
              x2={W - pad.right}
              y2={sy(t)}
              stroke={neutral.borderLight}
              strokeWidth={1}
            />
            <text x={pad.left - 8} y={sy(t) + 4} textAnchor="end" fontSize={11} fill={neutral.textTertiary}>
              {yLabels[i]}
            </text>
          </g>
        ))}

        {xTicks.map((t, i) => (
          <text
            key={i}
            x={sx(t)}
            y={H - pad.bottom + 18}
            textAnchor="middle"
            fontSize={11}
            fill={neutral.textTertiary}
          >
            {Math.round(t)}
          </text>
        ))}

        {series.map((s) => {
          /* Single-point series draw only a dot (a path needs two points) */
          if (s.points.length === 1) {
            return (
              <circle key={s.label} cx={sx(s.points[0].x)} cy={sy(s.points[0].y)} r={3.5} style={{ fill: s.color }} />
            );
          }
          if (s.points.length === 0) return null;
          const path = s.points.map((p, i) => `${i === 0 ? 'M' : 'L'}${sx(p.x)},${sy(p.y)}`).join(' ');
          const lastP = s.points[s.points.length - 1];
          return (
            <g key={s.label}>
              <path d={path} fill="none" style={{ stroke: s.color }} strokeWidth={1.8} strokeLinejoin="round" />
              <circle cx={sx(lastP.x)} cy={sy(lastP.y)} r={3.5} style={{ fill: s.color }} />
            </g>
          );
        })}

        {yLabel && (
          <text x={pad.left} y={12} fontSize={11} fill={neutral.textSecondary}>
            {yLabel}
          </text>
        )}
        <text x={W - pad.right} y={H - 6} textAnchor="end" fontSize={11} fill={neutral.textTertiary}>
          {xLabel}
        </text>
      </svg>

      {/* Legend: one row under the chart, color dot + task name (ablations typically have 2-5, which fits) */}
      <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1">
        {series.map((s) => (
          <span key={`${legendId}-${s.label}`} className="flex items-center gap-1.5 text-[12px]">
            <span className="inline-block h-2 w-2 rounded-full" style={{ background: s.color }} />
            <span className="text-muted-foreground max-w-64 truncate">{s.label}</span>
          </span>
        ))}
      </div>
    </div>
  );
}
