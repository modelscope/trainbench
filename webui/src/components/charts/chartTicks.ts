// Copyright (c) ModelScope Contributors. All rights reserved.

/** Scan each series in place. Spreading a long history into Math.min/max can exceed the argument limit. */
export function chartBounds(series: Array<Array<{ x: number; y: number }>>, thresholdY?: number) {
  let xMin = Infinity;
  let xMax = -Infinity;
  let yMin = thresholdY ?? Infinity;
  let yMax = thresholdY ?? -Infinity;
  let hasPoints = false;
  for (const points of series) {
    for (const { x, y } of points) {
      hasPoints = true;
      xMin = Math.min(xMin, x);
      xMax = Math.max(xMax, x);
      yMin = Math.min(yMin, y);
      yMax = Math.max(yMax, y);
    }
  }
  return hasPoints ? { xMin, xMax, yMin, yMax } : null;
}

/** Round the positions with the labels so each training step appears at most once. */
export function trainingStepTicks(min: number, max: number): number[] {
  const ticks = Array.from({ length: 5 }, (_, i) => min + ((max - min) / 4) * i);
  if (!Number.isInteger(min) || !Number.isInteger(max)) return ticks;
  return [...new Set(ticks.map(Math.round))];
}

/** Keep the usual decimal labels when they distinguish neighboring grid lines. */
export function formatYTicks(ticks: number[], decimals = 2): string[] {
  const count = new Set(ticks).size;
  for (let digits = decimals; digits <= 4; digits += 1) {
    const labels = ticks.map((t) => t.toFixed(digits));
    if (new Set(labels.map(Number)).size === count) return labels;
  }

  // Tiny learning rates need significant digits to fit in the axis margin.
  for (let digits = 3; digits <= 17; digits += 1) {
    const rounded = ticks.map((t) => Number(t.toPrecision(digits)));
    if (new Set(rounded).size === count) {
      return rounded.map((t) => {
        const plain = String(t);
        const scientific = t.toExponential();
        return scientific.length < plain.length ? scientific : plain;
      });
    }
  }
  return ticks.map(String);
}
