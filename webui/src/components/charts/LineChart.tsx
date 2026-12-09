// Copyright (c) ModelScope Contributors. All rights reserved.

import { useId, type KeyboardEvent, type MouseEvent } from 'react';
import { neutral } from '@/theme/theme';

/** Learning rates and other tiny values would print as 0.0000 */
export function formatChartValue(v: number): string {
  return v !== 0 && Math.abs(v) < 1e-3 ? v.toExponential(2) : v.toFixed(4);
}

/** Minimal line chart. Deliberately no chart library: only trends are needed, and swapping to echarts later means replacing this one component without changing caller props. The hovered step is passed in (hoverX) rather than kept inside, so every chart on a page can mark the same step. */
export function LineChart({
  points,
  color,
  height = 240,
  yLabel,
  xLabel = 'step',
  thresholdY,
  thresholdLabel,
  xInteger,
  hoverX,
  onHoverX,
}: {
  points: Array<{ x: number; y: number }>;
  color: string;
  height?: number;
  yLabel?: string;
  xLabel?: string;
  /** Target line (e.g. research pass threshold): merged into the y domain so it stays visible; dashed horizontal line + end label */
  thresholdY?: number;
  thresholdLabel?: string;
  /** Pass true when x is discrete integers (rounds/steps): integer-step ticks land on data points instead of drifting off evenly approximated ones */
  xInteger?: boolean;
  /** Step marked on this chart; null/undefined marks none. Shared by every chart of one page so a hover highlights the same step everywhere */
  hoverX?: number | null;
  /** Reports the hovered step (nearest data point); omit to keep the chart static */
  onHoverX?: (x: number | null) => void;
}) {
  const W = 720;
  const H = height;
  /* bottom fits two rows below the axis: tick numbers (+18) and the axis title (H-6) on separate lines - 28 squeezed them into a 6px baseline gap, and in integer mode the rightmost tick sits at the canvas edge right over the title */
  const pad = { top: 16, right: 16, bottom: 40, left: 48 };
  /** The gradient id must come from useId, not the color. With var(--chart-1) a color-derived id becomes grad-var(--chart-1) and url(#...) resolves to nothing - a failed SVG fill reference falls back to black, filling the whole chart black. tsc and build cannot catch this. */
  const gradId = `chart-grad-${useId().replace(/:/g, '')}`;

  if (points.length === 0) return null;

  const xs = points.map((p) => p.x);
  /* Threshold line merged into the y domain: the line always lands inside the chart (curve flattens when scores are far below, but the target stays visible) */
  const ys = points.map((p) => p.y).concat(thresholdY !== undefined ? [thresholdY] : []);
  const xMin = Math.min(...xs);
  const xMax = Math.max(...xs);
  const yMin = Math.min(...ys);
  const yMax = Math.max(...ys);
  const yPad = (yMax - yMin) * 0.12 || 0.1;

  const sx = (x: number) =>
    pad.left + ((x - xMin) / (xMax - xMin || 1)) * (W - pad.left - pad.right);
  const sy = (y: number) =>
    H - pad.bottom - ((y - (yMin - yPad)) / (yMax + yPad - (yMin - yPad) || 1)) * (H - pad.top - pad.bottom);

  const path = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${sx(p.x)},${sy(p.y)}`).join(' ');
  const area = `${path} L${sx(xMax)},${H - pad.bottom} L${sx(xMin)},${H - pad.bottom} Z`;

  /* Nice y ticks: step rounded to 1/2/5 x 10^n so ticks land on whole grid lines - coarse granularity, clean values, precision derived from the rounded step, and adjacent ticks never collide (old behavior: five equal parts + fixed two decimals collided into '0.49' on narrow ranges). */
  const rawYStep = (yMax + yPad - (yMin - yPad)) / 4;
  const yMag = Math.pow(10, Math.floor(Math.log10(rawYStep)));
  const yNorm = rawYStep / yMag;
  const yStep = (yNorm <= 1 ? 1 : yNorm <= 2 ? 2 : yNorm <= 5 ? 5 : 10) * yMag;
  const yDecimals = Math.max(2, Math.min(6, Math.ceil(-Math.log10(yStep))));
  const yStart = Math.ceil((yMin - yPad) / yStep) * yStep;
  const yTicks = Array.from(
    { length: Math.floor((yMax + yPad - yStart) / yStep) + 1 },
    (_, i) => yStart + i * yStep,
  );
  /* x axis: integer mode takes ticks at integer steps (every point labeled when span <= 9, step grows automatically for larger spans), aligned with data points; non-integer mode keeps the old five-way approximation (compatible with the training page) */
  const xSpan = xMax - xMin;
  const xStep = Math.max(1, Math.ceil(xSpan / 4));
  const xRelaxed = xStep <= 2 ? 1 : xStep;
  const xTicks = xInteger
    ? Array.from({ length: Math.floor(xSpan / xRelaxed) + 1 }, (_, i) => xMin + i * xRelaxed)
    : Array.from({ length: 5 }, (_, i) => xMin + (xSpan / 4) * i);

  const nearestIndex = (x: number) => {
    let best = 0;
    let bestDistance = Infinity;
    for (let i = 0; i < points.length; i += 1) {
      const d = Math.abs(points[i].x - x);
      if (d < bestDistance) {
        bestDistance = d;
        best = i;
      }
    }
    return best;
  };

  const hovered = hoverX === null || hoverX === undefined ? null : points[nearestIndex(hoverX)];
  const last = points[points.length - 1];

  const report = (x: number | null) => onHoverX?.(x);

  const onMove = (e: MouseEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const viewX = ((e.clientX - box.left) / box.width) * W;
    const dataX = xMin + ((viewX - pad.left) / (W - pad.left - pad.right)) * (xMax - xMin);
    report(points[nearestIndex(dataX)].x);
  };

  const onKeyDown = (e: KeyboardEvent<SVGSVGElement>) => {
    if (e.key === 'Escape') {
      report(null);
      return;
    }
    const dir = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!dir) return;
    e.preventDefault();
    const current = hovered ? nearestIndex(hovered.x) : points.length - 1;
    report(points[Math.min(points.length - 1, Math.max(0, current + dir))].x);
  };

  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        style={{ width: '100%', height: 'auto', display: 'block' }}
        role="img"
        aria-label={yLabel ? `${yLabel} by ${xLabel}` : undefined}
        {...(onHoverX
          ? {
              tabIndex: 0,
              onMouseMove: onMove,
              onMouseLeave: () => report(null),
              onKeyDown,
              className: 'focus-visible:outline-ring rounded outline-none focus-visible:outline-2',
            }
          : {})}
      >
        <defs>
          {/* Color goes through style rather than the stopColor attribute: attribute-form stop-color has inconsistent var() support across engines, while a CSS declaration reliably works. */}
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" style={{ stopColor: color, stopOpacity: 0.16 }} />
            <stop offset="100%" style={{ stopColor: color, stopOpacity: 0 }} />
          </linearGradient>
        </defs>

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
              {t.toFixed(yDecimals)}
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

        <path d={area} fill={`url(#${gradId})`} />
        <path d={path} fill="none" style={{ stroke: color }} strokeWidth={1.8} strokeLinejoin="round" />
        <circle cx={sx(last.x)} cy={sy(last.y)} r={3.5} style={{ fill: color }} />

        {/* Hovered step: a vertical guide plus a haloed marker on the curve; the readout sits in the corner so it never covers the line it describes */}
        {hovered && (
          <g>
            <line
              x1={sx(hovered.x)}
              y1={pad.top}
              x2={sx(hovered.x)}
              y2={H - pad.bottom}
              style={{ stroke: neutral.textTertiary }}
              strokeWidth={1}
              strokeDasharray="3 3"
            />
            <circle cx={sx(hovered.x)} cy={sy(hovered.y)} r={8} style={{ fill: color, opacity: 0.16 }} />
            <circle cx={sx(hovered.x)} cy={sy(hovered.y)} r={4} style={{ fill: color }} />
          </g>
        )}

        {/* Target line (dashed) and endpoint labels: drawn above the data layer, below the text layer */}
        {thresholdY !== undefined && (
          <g>
            <line
              x1={pad.left}
              y1={sy(thresholdY)}
              x2={W - pad.right}
              y2={sy(thresholdY)}
              style={{ stroke: neutral.textTertiary }}
              strokeWidth={1}
              strokeDasharray="5 4"
            />
            {thresholdLabel && (
              <text x={W - pad.right} y={sy(thresholdY) - 6} textAnchor="end" fontSize={11} fill={neutral.textSecondary}>
                {thresholdLabel}
              </text>
            )}
          </g>
        )}

        {yLabel && (
          <text x={pad.left} y={12} fontSize={11} fill={neutral.textSecondary}>
            {yLabel}
          </text>
        )}
        <text x={W - pad.right} y={H - 6} textAnchor="end" fontSize={11} fill={neutral.textTertiary}>
          {xLabel}
        </text>
      </svg>

      {hovered && (
        <div className="bg-card border-border pointer-events-none absolute top-2 right-3 rounded-md border px-2 py-1 text-[11.5px] shadow-2xs">
          <span className="text-muted-foreground">
            {xLabel} {hovered.x}
          </span>
          <span className="text-foreground ms-2 font-medium tabular">{formatChartValue(hovered.y)}</span>
        </div>
      )}
    </div>
  );
}
