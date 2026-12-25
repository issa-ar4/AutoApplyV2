import {
  DEFAULT_MAX_POSTING_AGE_DAYS,
  canonicalUrl,
  detectBoard,
  dropReason,
  isHttpLink,
  mergeDuplicates,
  type JobPosting,
} from '@autoapply/core';
import type { Db } from '../db/client.ts';
import { findDuplicateJob, updateJob, upsertJob, type JobRow } from '../db/repos/jobs.ts';
import type { JsonObject } from '../db/schema.ts';
import { sha256 } from '../estimate/hash.ts';
import type { EstimateRequest, EstimateService } from '../estimate/service.ts';
import type { LlmGateway } from '../llm/gateway.ts';
import {
  readAshbyBoard,
  readGreenhouseBoard,
  readGreenhouseJob,
  readLeverPosting,
  readLeverSite,
} from './boards.ts';
import { extractPosting, postingText } from './extract.ts';
import { FetchError, RobotsDisallowedError, type PoliteHttp } from './http.ts';
import { PageReader } from './page.ts';
import type { PageRenderer } from './render.ts';
import type { ReadFailure, SourceItem } from './source.ts';

/**
 * Finds the employer's own posting for a link the app may not fetch (LinkedIn and
 * the like). Pipelines plug in the one-web-search matcher; without one, such
 * links stay with the user to apply by hand.
 */
export interface LinkMatcher {
  match(link: string): Promise<string | undefined>;
}

export interface ReadInputs {
  links?: string[];
  pasted?: string[];
}

export interface Gathered {
  items: SourceItem[];
  /** Links that gave no posting: dead, blocked, unreachable. */
  failures: ReadFailure[];
}

export interface ReadResult {
  jobs: JobRow[];
  /** Postings dropped as closed or older than the age limit. */
  dropped: ReadFailure[];
  /** How many duplicates were folded into another posting. */
  merged: number;
}

export interface PostingServiceOptions {
  db: Db;
  gateway: LlmGateway;
  estimates: EstimateService;
  http: PoliteHttp;
  renderer?: PageRenderer;
  matcher?: LinkMatcher;
  /** Postings older than this are dropped. Defaults to 45 days. */
  maxAgeDays?: number;
  now?: () => Date;
}

/** A stored job's link: the posting's own, or a stable stand-in for pasted text. */
const storedLink = (p: JobPosting) =>
  p.canonicalUrl ?? p.url ?? `pasted:${sha256(p.description).slice(0, 16)}`;

/**
 * Reading postings, for every pipeline. `gather` fetches and is free; `extract`
 * has Haiku read each posting, which needs a confirmed estimate, then drops closed
 * and stale postings, merges duplicates and stores the rest.
 */
export class PostingService {
  private readonly db: Db;
  private readonly gateway: LlmGateway;
  private readonly estimates: EstimateService;
  private readonly http: PoliteHttp;
  private readonly pages: PageReader;
  private readonly matcher: LinkMatcher | undefined;
  private readonly maxAgeDays: number;
  private readonly now: () => Date;

  constructor(options: PostingServiceOptions) {
    this.db = options.db;
    this.gateway = options.gateway;
    this.estimates = options.estimates;
    this.http = options.http;
    this.pages = new PageReader(options.http, options.renderer);
    this.matcher = options.matcher;
    this.maxAgeDays = options.maxAgeDays ?? DEFAULT_MAX_POSTING_AGE_DAYS;
    this.now = options.now ?? (() => new Date());
  }

  /** Fetches every link and collects pasted postings. No model calls. */
  async gather(inputs: ReadInputs): Promise<Gathered> {
    const items: SourceItem[] = [];
    const failures: ReadFailure[] = [];
    const seen = new Set<string>();

    for (const raw of inputs.links ?? []) {
      const link = raw.trim();
      if (!link) continue;
      const key = canonicalUrl(link) ?? link;
      if (seen.has(key)) continue;
      seen.add(key);
      try {
        items.push(...(await this.readLink(link)));
      } catch (error) {
        failures.push(this.failure(link, error));
      }
    }
    (inputs.pasted ?? []).forEach((text, i) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      items.push({ input: `Pasted posting ${i + 1}`, source: 'pasted', known: {}, text: trimmed });
    });
    return { items: dedupeItems(items), failures };
  }

  /** The texts the estimate counts for extraction, in the order they'll be read. */
  postingTexts(gathered: Gathered): string[] {
    return gathered.items.map(postingText);
  }

  /**
   * Reads each gathered posting with the model, then filters, merges and stores.
   * `request` must be the estimate request the user confirmed for this work.
   */
  async extract(
    gathered: Gathered,
    options: { estimateId: string; request: EstimateRequest; runId?: string },
  ): Promise<ReadResult> {
    this.estimates.requireConfirmed(options.estimateId, options.request);
    const budget = this.estimates.guardFor(options.estimateId, 'posting_extract');
    const now = this.now();
    const read: JobPosting[] = [];
    const dropped: ReadFailure[] = [];

    for (const item of gathered.items) {
      const posting = await extractPosting(this.gateway, item, {
        budget,
        ...(options.runId ? { runId: options.runId } : {}),
      });
      const reason = dropReason(posting, now, this.maxAgeDays);
      if (reason) {
        dropped.push({
          input: item.input,
          reason,
          message:
            reason === 'closed'
              ? `${posting.title} at ${posting.company} is closed.`
              : `${posting.title} at ${posting.company} was posted more than ${this.maxAgeDays} days ago.`,
        });
        this.markStored(posting, 'closed');
        continue;
      }
      read.push(posting);
    }

    const { postings, merged } = mergeDuplicates(read);
    const jobs = postings.map((p) => this.store(p, now));
    return { jobs, dropped, merged };
  }

  private async readLink(link: string): Promise<SourceItem[]> {
    if (!isHttpLink(link)) {
      throw new ReadFailureError('not_a_link', `"${link}" isn't a web link.`);
    }
    const board = detectBoard(link);
    switch (board.board) {
      case 'greenhouse':
        return board.jobId
          ? [await readGreenhouseJob(this.http, board.token, board.jobId)]
          : readGreenhouseBoard(this.http, board.token);
      case 'lever':
        return board.postingId
          ? [await readLeverPosting(this.http, board.site, board.postingId, board.eu)]
          : readLeverSite(this.http, board.site, board.eu);
      case 'ashby': {
        const jobs = await readAshbyBoard(this.http, board.token);
        if (!board.jobId) return jobs;
        const job = jobs.find((j) => j.boardRef?.id.toLowerCase() === board.jobId?.toLowerCase());
        if (!job) throw new FetchError(link, 'This job is no longer on the Ashby board.', 404);
        return [job];
      }
      case 'no_fetch': {
        const employerLink = await this.matcher?.match(link);
        if (employerLink && detectBoard(employerLink).board !== 'no_fetch') {
          return this.readLink(employerLink);
        }
        throw new ReadFailureError(
          'no_fetch',
          `The app doesn't read ${board.host}, and no matching posting on the employer's own site was found. Apply to this one by hand.`,
        );
      }
      case 'other':
        return [await this.pages.read(link, this.now())];
    }
  }

  private failure(input: string, error: unknown): ReadFailure {
    if (error instanceof ReadFailureError) {
      return { input, reason: error.reason, message: error.message };
    }
    if (error instanceof RobotsDisallowedError) {
      return { input, reason: 'robots', message: error.message };
    }
    if (error instanceof FetchError && error.gone) {
      this.markDead(input);
      return { input, reason: 'dead', message: 'This posting is no longer online.' };
    }
    const message = error instanceof Error ? error.message : String(error);
    return { input, reason: 'unreachable', message };
  }

  private markDead(link: string): void {
    const c = canonicalUrl(link);
    const existing = c
      ? findDuplicateJob(this.db, { canonicalUrl: c, company: '', title: '' })
      : undefined;
    if (existing) updateJob(this.db, existing.id, { status: 'dead' });
  }

  private markStored(posting: JobPosting, status: 'closed'): void {
    const existing = findDuplicateJob(this.db, {
      canonicalUrl: posting.canonicalUrl ?? null,
      company: posting.company,
      title: posting.title,
      location: posting.locations[0] ?? null,
    });
    if (existing) updateJob(this.db, existing.id, { status });
  }

  private store(posting: JobPosting, now: Date): JobRow {
    const link = storedLink(posting);
    const values = {
      url: posting.url ?? link,
      canonicalUrl: link,
      board: posting.source,
      company: posting.company,
      companyDomain: posting.companyDomain ?? null,
      title: posting.title,
      location: posting.locations[0] ?? null,
      posting: posting as unknown as JsonObject,
      status: 'open' as const,
      applyByHand: posting.applyByHand,
      postedAt: posting.postedAt ? new Date(posting.postedAt) : null,
      fetchedAt: now,
    };
    const { job, created } = upsertJob(this.db, values);
    if (created) return job;
    // A job read again gets the fresh reading.
    return (
      updateJob(this.db, job.id, {
        posting: values.posting,
        status: 'open',
        fetchedAt: now,
        postedAt: values.postedAt,
      }) ?? job
    );
  }
}

class ReadFailureError extends Error {
  readonly reason: ReadFailure['reason'];
  constructor(reason: ReadFailure['reason'], message: string) {
    super(message);
    this.name = 'ReadFailureError';
    this.reason = reason;
  }
}

/** A whole board and one of its jobs can both be given; read each job once. */
function dedupeItems(items: SourceItem[]): SourceItem[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = item.canonicalUrl ?? `text:${sha256(item.text)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
