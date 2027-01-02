import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv as parseDotenv } from 'node:util';
import { parseEnv, type Env, type StartupEnv } from '@autoapply/core';

export interface LoadConfigOptions {
  /** Path to the .env file. Defaults to `.env` in the current directory. */
  envFile?: string;
  /** Values that override the file, usually `process.env`. */
  env?: Record<string, string | undefined>;
}

/** Reads a .env file into a plain object. A missing file counts as empty. */
export function readEnvFile(path: string): Record<string, string> {
  if (!existsSync(path)) return {};
  return parseDotenv(readFileSync(path, 'utf8')) as Record<string, string>;
}

/**
 * Loads settings from .env and the process environment, then validates them.
 * Real environment variables win over the file, so a one-off `PORT=5000 npm start` works.
 * Throws ConfigError with the problems listed; values never appear in the message.
 */
export function loadConfig(options?: LoadConfigOptions & { requireKey?: true }): Env;
export function loadConfig(options: LoadConfigOptions & { requireKey: false }): StartupEnv;
export function loadConfig(
  options: LoadConfigOptions & { requireKey?: boolean } = {},
): Env | StartupEnv {
  const envFile = resolve(options.envFile ?? '.env');
  const fromFile = readEnvFile(envFile);
  const fromProcess = options.env ?? process.env;
  const merged: Record<string, string | undefined> = { ...fromFile };
  for (const [key, value] of Object.entries(fromProcess)) {
    if (value !== undefined && value !== '') merged[key] = value;
  }
  return options.requireKey === false ? parseEnv(merged, { requireKey: false }) : parseEnv(merged);
}

/** Where `.env` is read from and where the wizard writes the key. */
export function envFilePath(options: LoadConfigOptions = {}): string {
  return resolve(options.envFile ?? '.env');
}
