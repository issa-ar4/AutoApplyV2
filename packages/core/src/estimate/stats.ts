/** Linear-interpolated percentile of a list, p in [0, 100]. */
export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) throw new RangeError('percentile of an empty list');
  const sorted = [...values].sort((a, b) => a - b);
  const rank = (p / 100) * (sorted.length - 1);
  const lo = Math.floor(rank);
  const hi = Math.ceil(rank);
  const loValue = sorted[lo] ?? 0;
  const hiValue = sorted[hi] ?? loValue;
  return loValue + (hiValue - loValue) * (rank - lo);
}

export function median(values: readonly number[]): number {
  return percentile(values, 50);
}

export interface OutputTokenRange {
  low: number;
  high: number;
  source: 'history' | 'default';
  samples: number;
}

/**
 * Output tokens per call for a step. With enough history, the median is the low
 * end and the 90th percentile the high end. Otherwise the default is the low end
 * and 1.5 × the default the high end.
 */
export function outputTokenRange(
  history: readonly number[],
  defaultTokens: number,
  minSamples: number,
): OutputTokenRange {
  if (history.length >= minSamples) {
    return {
      low: Math.round(median(history)),
      high: Math.round(percentile(history, 90)),
      source: 'history',
      samples: history.length,
    };
  }
  return {
    low: defaultTokens,
    high: Math.round(defaultTokens * 1.5),
    source: 'default',
    samples: history.length,
  };
}
