import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { ConfigError } from '@autoapply/core';
import { loadConfig } from './config.ts';
import { openDataDirDatabase } from './db/client.ts';
import { buildApp } from './http/app.ts';
import { Runner } from './runs/runner.ts';
import { stepHandlers } from './runs/steps.ts';
import { createServices } from './services.ts';

/**
 * `npm start`: one local process that serves the API and the built UI on
 * http://localhost:PORT, and picks up any run a restart interrupted.
 */
async function main(): Promise<void> {
  let config;
  try {
    config = loadConfig();
  } catch (error) {
    if (error instanceof ConfigError) {
      console.error(error.message);
      process.exit(1);
    }
    throw error;
  }
  const dataDir = resolve(config.DATA_DIR);
  mkdirSync(dataDir, { recursive: true });
  const handle = openDataDirDatabase(dataDir);
  const services = createServices({ db: handle.db, dataDir, apiKey: config.ANTHROPIC_API_KEY });
  const runner = new Runner({
    db: handle.db,
    handlers: stepHandlers(services),
    limits: services.limits,
    events: services.events,
  });
  const app = buildApp({
    services,
    runner,
    apiKey: config.ANTHROPIC_API_KEY,
    webDist: resolve(import.meta.dirname, '../../web/dist'),
    logger: true,
  });

  const resumed = runner.resumeAll();
  if (resumed.length) app.log.info(`Picked up ${resumed.length} interrupted run(s).`);

  // Localhost only: the app holds your keys and data and is never meant to be reachable from outside.
  await app.listen({ host: '127.0.0.1', port: config.PORT });
  console.log(`AutoApplyV2 is running at http://localhost:${config.PORT}`);

  const stop = async () => {
    await app.close();
    await services.close();
    handle.close();
    process.exit(0);
  };
  process.once('SIGINT', () => void stop());
  process.once('SIGTERM', () => void stop());
}

void main();
