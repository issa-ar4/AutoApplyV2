import { z } from 'zod';

/** Turns blank strings into undefined: in .env an empty value means "not set". */
const blankToUndefined = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);

const optionalString = z.preprocess(blankToUndefined, z.string().trim().optional());

const portNumber = z.coerce.number().int().min(1).max(65535);

/**
 * The settings AutoApplyV2 reads from the environment. Only the Anthropic key is
 * required; Apollo and SMTP stay off until the user adds them.
 */
export const envSchema = z.object({
  ANTHROPIC_API_KEY: z.preprocess(
    (v) => (typeof v === 'string' ? v.trim() : v),
    z.string({ error: 'ANTHROPIC_API_KEY is missing' }).min(1, 'ANTHROPIC_API_KEY is empty'),
  ),
  PORT: z.preprocess(blankToUndefined, portNumber.default(4317)),
  DATA_DIR: z.preprocess(blankToUndefined, z.string().trim().default('data')),
  APOLLO_API_KEY: optionalString,
  SMTP_HOST: optionalString,
  SMTP_PORT: z.preprocess(blankToUndefined, portNumber.optional()),
  SMTP_USER: optionalString,
  SMTP_PASS: optionalString,
  SMTP_FROM: optionalString,
});

export type Env = z.infer<typeof envSchema>;

/**
 * What `npm start` accepts: the same settings, with the Anthropic key optional so
 * the setup wizard can ask for it. Every call that spends money still needs it.
 */
export const startupEnvSchema = envSchema.extend({
  ANTHROPIC_API_KEY: z.preprocess(blankToUndefined, z.string().trim().optional()),
});

export type StartupEnv = z.infer<typeof startupEnvSchema>;

/** Names of every key the app reads. `.env.example` must list each one. */
export const ENV_KEYS = Object.keys(envSchema.shape) as (keyof Env)[];

/** Keys whose values are secrets and must never be printed. */
export const SECRET_KEYS: readonly (keyof Env)[] = [
  'ANTHROPIC_API_KEY',
  'APOLLO_API_KEY',
  'SMTP_PASS',
];

export class ConfigError extends Error {
  readonly issues: string[];
  constructor(issues: string[]) {
    super(`Invalid configuration:\n${issues.map((i) => `  - ${i}`).join('\n')}`);
    this.name = 'ConfigError';
    this.issues = issues;
  }
}

/**
 * Validates raw environment values. Error messages name the key and the problem,
 * never the value, so a mistyped key can't end up in a log.
 */
export function parseEnv(raw: Record<string, string | undefined>): Env;
export function parseEnv(
  raw: Record<string, string | undefined>,
  options: { requireKey: false },
): StartupEnv;
export function parseEnv(
  raw: Record<string, string | undefined>,
  options: { requireKey?: boolean } = {},
): Env | StartupEnv {
  const schema = options.requireKey === false ? startupEnvSchema : envSchema;
  const result = schema.safeParse(raw);
  if (result.success) return result.data;
  const issues = result.error.issues.map((issue) => {
    const key = issue.path.join('.') || 'config';
    const message = issue.message.startsWith(key) ? issue.message : `${key}: ${describe(issue)}`;
    return message;
  });
  throw new ConfigError(issues);
}

/** Zod's default messages can quote the input, so build our own from the issue code. */
function describe(issue: z.core.$ZodIssue): string {
  switch (issue.code) {
    case 'invalid_type':
      return `expected ${issue.expected}`;
    case 'too_small':
      return `must be at least ${String(issue.minimum)}`;
    case 'too_big':
      return `must be at most ${String(issue.maximum)}`;
    default:
      return 'invalid value';
  }
}

/** SMTP is usable only when host, user and password are all set. */
export function smtpConfigured(env: Env): boolean {
  return Boolean(env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS);
}

/** Shows only the last 4 characters of a secret, as the UI does. */
export function maskSecret(secret: string | undefined): string {
  if (!secret) return '(not set)';
  return secret.length <= 4 ? '••••' : `••••${secret.slice(-4)}`;
}
