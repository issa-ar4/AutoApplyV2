import { describe, expect, it } from 'vitest';
import { formatUsd, convertMicros, isValidCurrency } from './currency.ts';
import { median, outputTokenRange, percentile } from './stats.ts';

describe('percentile', () => {
  it('interpolates between ranks', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([1, 2, 3, 4])).toBe(2.5);
    expect(percentile([10, 20, 30, 40, 50, 60, 70, 80, 90, 100], 90)).toBe(91);
    expect(percentile([5], 90)).toBe(5);
  });

  it('refuses an empty list', () => {
    expect(() => percentile([], 50)).toThrow(RangeError);
  });
});

describe('outputTokenRange', () => {
  const tenCalls = [100, 200, 300, 400, 500, 600, 700, 800, 900, 1000];

  it('uses 1.5 × the default until there are enough calls', () => {
    expect(outputTokenRange([5000], 400, 10)).toEqual({
      low: 400,
      high: 600,
      source: 'default',
      samples: 1,
    });
  });

  it('switches to median and 90th percentile with 10 calls', () => {
    expect(outputTokenRange(tenCalls, 400, 10)).toEqual({
      low: 550,
      high: 910,
      source: 'history',
      samples: 10,
    });
  });
});

describe('second currency', () => {
  // A rate the user typed in, for the test only.
  const cad = { code: 'CAD', ratePerUsd: 1.4 };

  it('converts micro-dollars at the user rate, to cents', () => {
    expect(convertMicros(1_000_000, cad)).toBe(1.4);
    expect(convertMicros(23_700, cad)).toBe(0.03);
  });

  it('checks the code and rate', () => {
    expect(isValidCurrency(cad)).toBe(true);
    expect(isValidCurrency({ code: 'cad', ratePerUsd: 1.4 })).toBe(false);
    expect(isValidCurrency({ code: 'CAD', ratePerUsd: 0 })).toBe(false);
  });

  it('shows small USD amounts with more decimals', () => {
    expect(formatUsd(1_270_000)).toBe('$1.27');
    expect(formatUsd(4_200)).toBe('$0.0042');
    expect(formatUsd(0)).toBe('$0.00');
  });
});
