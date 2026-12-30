// Copyright (c) ModelScope Contributors. All rights reserved.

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
