/** Why an API call failed, reduced to what the gateway acts on. */
export type LlmErrorKind =
  'rate_limited' | 'overloaded' | 'connection' | 'auth' | 'bad_request' | 'server' | 'other';

export class LlmApiError extends Error {
  readonly kind: LlmErrorKind;
  readonly status: number | undefined;
  /** From the retry-after header, when the API sent one. */
  readonly retryAfterMs: number | undefined;

  constructor(
    kind: LlmErrorKind,
    message: string,
    options: { status?: number | undefined; retryAfterMs?: number | undefined } = {},
  ) {
    super(message);
    this.name = 'LlmApiError';
    this.kind = kind;
    this.status = options.status;
    this.retryAfterMs = options.retryAfterMs;
  }

  /** 429 and 529, plus dropped connections, are worth waiting out. */
  get retryable(): boolean {
    return this.kind === 'rate_limited' || this.kind === 'overloaded' || this.kind === 'connection';
  }
}

export function kindForStatus(status: number | undefined): LlmErrorKind {
  if (status === undefined) return 'connection';
  if (status === 429) return 'rate_limited';
  if (status === 529) return 'overloaded';
  if (status === 401 || status === 403) return 'auth';
  if (status >= 400 && status < 500) return 'bad_request';
  if (status >= 500) return 'server';
  return 'other';
}

/** Parses a retry-after header: seconds, or an HTTP date. */
export function parseRetryAfter(
  value: string | null | undefined,
  now = Date.now(),
): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.round(seconds * 1000);
  const date = Date.parse(value);
  if (!Number.isNaN(date)) return Math.max(0, date - now);
  return undefined;
}

/** The run would pass its spending cap; it pauses and asks the user. */
export class BudgetCapError extends Error {
  readonly spentMicros: number;
  readonly capMicros: number;
  readonly callHighMicros: number;
  constructor(spentMicros: number, callHighMicros: number, capMicros: number) {
    super(
      `Spending cap reached: spent ${spentMicros} + next call up to ${callHighMicros} would pass ${capMicros} micro-dollars`,
    );
    this.name = 'BudgetCapError';
    this.spentMicros = spentMicros;
    this.capMicros = capMicros;
    this.callHighMicros = callHighMicros;
  }
}

/** The model's reply didn't match the schema, even after one repair attempt. */
export class StructuredOutputError extends Error {
  readonly issues: string[];
  readonly lastText: string;
  constructor(issues: string[], lastText: string) {
    super(`Model output did not match the schema: ${issues.join('; ')}`);
    this.name = 'StructuredOutputError';
    this.issues = issues;
    this.lastText = lastText;
  }
}

/** The model declined the request. Not retried: the user decides what to do. */
export class RefusalError extends Error {
  constructor(step: string) {
    super(`The model declined the ${step} request`);
    this.name = 'RefusalError';
  }
}
