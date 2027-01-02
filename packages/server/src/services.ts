import { existsSync } from 'node:fs';
import { LLM_STEP_NAMES, type LlmStep } from '@autoapply/core';
import type { Db } from './db/client.ts';
import { EstimateService } from './estimate/service.ts';
import {
  AnthropicTokenCounter,
  CachedTokenCounter,
  type TokenCounter,
} from './estimate/token-counter.ts';
import { HostRateLimiter, PoliteHttp, USER_AGENT } from './jobs/http.ts';
import { PlaywrightRenderer, type PageRenderer } from './jobs/render.ts';
import { PostingService } from './jobs/service.ts';
import { AnthropicKeyChecker, type KeyChecker } from './keys/check.ts';
import { KeyedBatchClient, KeyedLlmClient, KeyedTokenCounter } from './keys/clients.ts';
import { KeyStore } from './keys/store.ts';
import { AnthropicBatchClient, AnthropicLlmClient } from './llm/anthropic.ts';
import { LlmGateway } from './llm/gateway.ts';
import type { BatchClient, LlmClient } from './llm/types.ts';
import { PROMPTS_DIR, loadPrompt } from './prompts.ts';
import { RankService } from './rank/service.ts';
import { PlaywrightPdfEngine, type PdfEngine } from './render/pdf.ts';
import { RenderService } from './render/service.ts';
import { ResumeService } from './resume/service.ts';
import { ReviewService } from './review/service.ts';
import { SetupService } from './setup/service.ts';
import { RunEvents } from './runs/events.ts';
import { ServiceLimits } from './runs/limiter.ts';
import { TailorService } from './tailor/service.ts';
import { CompanyResolver } from './discover/resolver.ts';

/** Everything the routes and the runner use. Tests swap in fakes. */
export interface Services {
  db: Db;
  dataDir: string;
  gateway: LlmGateway;
  batch: BatchClient;
  /** How long a Batch step waits between checks on its results. */
  batchPollMs: number;
  sleep: (ms: number) => Promise<void>;
  /** The clock, so tests can fix it. */
  now: () => Date;
  estimates: EstimateService;
  resumes: ResumeService;
  postings: PostingService;
  companies: CompanyResolver;
  rank: RankService;
  tailor: TailorService;
  render: RenderService;
  review: ReviewService;
  setup: SetupService;
  keys: KeyStore;
  events: RunEvents;
  limits: ServiceLimits;
  close(): Promise<void>;
}

export interface ServiceOptions {
  db: Db;
  dataDir: string;
  /**
   * Where the Anthropic key lives. Real clients follow it, so a key typed into
   * the wizard works at once. `apiKey` alone makes an in-memory store.
   */
  keys?: KeyStore;
  apiKey?: string;
  checker?: KeyChecker;
  llm?: LlmClient;
  batch?: BatchClient;
  batchPollMs?: number;
  counter?: TokenCounter;
  http?: PoliteHttp;
  renderer?: PageRenderer;
  pdf?: PdfEngine;
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
}

/** The instructions of every step that has a prompt file, so estimates count them exactly. */
export function promptTexts(): Partial<Record<LlmStep, string>> {
  const out: Partial<Record<LlmStep, string>> = {};
  for (const step of LLM_STEP_NAMES) {
    if (existsSync(new URL(`${step}.md`, PROMPTS_DIR))) out[step] = loadPrompt(step);
  }
  return out;
}

export function createServices(options: ServiceOptions): Services {
  const { db, dataDir } = options;
  const keys = options.keys ?? new KeyStore({ key: options.apiKey });
  const llm =
    options.llm ?? new KeyedLlmClient(keys, (apiKey) => new AnthropicLlmClient({ apiKey }));
  const batch =
    options.batch ?? new KeyedBatchClient(keys, (apiKey) => new AnthropicBatchClient({ apiKey }));
  const counter = new CachedTokenCounter(
    db,
    options.counter ??
      new KeyedTokenCounter(keys, (apiKey) => new AnthropicTokenCounter({ apiKey })),
  );
  const estimates = new EstimateService({ db, counter, promptText: promptTexts() });
  const gateway = new LlmGateway({
    client: llm,
    db,
    // The user's model choices from settings, read on every call.
    models: () => estimates.modelOverrides(),
    ...(options.sleep ? { sleep: options.sleep } : {}),
  });
  const http = options.http ?? new PoliteHttp({ limiter: new HostRateLimiter() });
  const renderer = options.renderer ?? new PlaywrightRenderer({ userAgent: USER_AGENT });
  const pdf = options.pdf ?? new PlaywrightPdfEngine();
  const now = options.now ?? (() => new Date());
  const tailor = new TailorService({ db, gateway, estimates });
  const render = new RenderService({ db, dataDir, engine: pdf, now });
  return {
    db,
    dataDir,
    gateway,
    batch,
    batchPollMs: options.batchPollMs ?? 60_000,
    sleep: options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))),
    estimates,
    resumes: new ResumeService({ db, gateway, estimates, dataDir }),
    postings: new PostingService({ db, gateway, estimates, http, renderer, now }),
    companies: new CompanyResolver({ http, gateway, estimates }),
    now,
    rank: new RankService({ db, gateway, estimates, now }),
    tailor,
    render,
    review: new ReviewService({ db, tailor, render }),
    setup: new SetupService({
      db,
      dataDir,
      keys,
      checker: options.checker ?? new AnthropicKeyChecker(),
    }),
    keys,
    events: new RunEvents(),
    limits: new ServiceLimits(),
    async close() {
      await Promise.allSettled([renderer.close(), pdf.close()]);
    },
  };
}
