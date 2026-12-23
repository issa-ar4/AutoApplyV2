import { MICROS_PER_USD } from '../cost.ts';

/** A second currency the user picked, at the rate they entered. */
export interface SecondCurrency {
  /** ISO 4217 code, e.g. CAD. */
  code: string;
  /** Units of this currency per 1 USD. */
  ratePerUsd: number;
}

export function isValidCurrency(c: SecondCurrency): boolean {
  return /^[A-Z]{3}$/.test(c.code) && Number.isFinite(c.ratePerUsd) && c.ratePerUsd > 0;
}

/** Converts micro-dollars into the second currency, rounded to cents. */
export function convertMicros(micros: number, currency: SecondCurrency): number {
  return Math.round((micros / MICROS_PER_USD) * currency.ratePerUsd * 100) / 100;
}

/** USD with enough decimals to show small amounts: $0.0042, $1.27. */
export function formatUsd(micros: number): string {
  const usd = micros / MICROS_PER_USD;
  const digits = usd !== 0 && Math.abs(usd) < 0.01 ? 4 : 2;
  return `$${usd.toFixed(digits)}`;
}
