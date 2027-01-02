import {
  boardNameMatches,
  boardSlugs,
  careersPageSchema,
  detectBoard,
  isNoFetchHost,
  slugConfirms,
} from '@autoapply/core';
import type { EstimateRequest, EstimateService } from '../estimate/service.ts';
import { ashbyApi, greenhouseApi, greenhouseCompany, leverApi } from '../jobs/boards.ts';
import type { PoliteHttp } from '../jobs/http.ts';
import type { LlmGateway } from '../llm/gateway.ts';
import { loadPrompt } from '../prompts.ts';

export type BoardName = 'greenhouse' | 'lever' | 'ashby';
export interface FoundBoard {
  board: BoardName;
  token: string;
  /** Lever's EU region. */
  eu?: boolean;
}

export interface Resolution {
  company: string;
  /** How the roles were found, or why they weren't. */
  status: 'board' | 'careers_page' | 'not_found' | 'skipped';
  board?: FoundBoard;
  /** What to read next: a board's root link, or the job links on a careers page. */
  links: string[];
  /** One line for the user. */
  note: string;
  webSearches: number;
}

/** Links that look like one job, on a careers page that isn't a known board. */
const JOB_PATH = /\/(jobs?|careers?|positions?|openings?|vacanc(y|ies)|roles?)\/[^/?#]+/i;
const MAX_PAGE_LINKS = 30;

export const boardRoot = ({ board, token, eu }: FoundBoard): string =>
  board === 'greenhouse'
    ? `https://boards.greenhouse.io/${token}`
    : board === 'lever'
      ? `https://jobs.${eu ? 'eu.' : ''}lever.co/${token}`
      : `https://jobs.ashbyhq.com/${token}`;

/** The board a link belongs to, if it's on Greenhouse, Lever or Ashby. */
function boardOf(link: string): FoundBoard | undefined {
  const b = detectBoard(link);
  if (b.board === 'greenhouse' || b.board === 'ashby') return { board: b.board, token: b.token };
  if (b.board === 'lever') return { board: 'lever', token: b.site, ...(b.eu ? { eu: true } : {}) };
  return undefined;
}

/**
 * Pipeline 3's first step. For each company: try Greenhouse, Lever and Ashby
 * board names built from the name, and keep one only when it's confirmed as that
 * company's. Otherwise one web search finds the careers page, and the board is
 * detected from its links, or its job links are read directly.
 */
export class CompanyResolver {
  private readonly http: PoliteHttp;
  private readonly gateway: LlmGateway;
  private readonly estimates: EstimateService;

  constructor(options: { http: PoliteHttp; gateway: LlmGateway; estimates: EstimateService }) {
    this.http = options.http;
    this.gateway = options.gateway;
    this.estimates = options.estimates;
  }

  async resolve(
    company: string,
    options: { estimateId: string; request: EstimateRequest; runId?: string; skip?: string[] },
  ): Promise<Resolution> {
    const name = company.trim();
    const base = { company: name, links: [] as string[], webSearches: 0 };
    if ((options.skip ?? []).some((s) => boardNameMatches(s, name))) {
      return { ...base, status: 'skipped', note: `${name} is on your list of companies to skip.` };
    }

    const found = await this.tryBoards(name);
    if (found) {
      return {
        ...base,
        status: 'board',
        board: found,
        links: [boardRoot(found)],
        note: `Found ${name}'s ${label(found.board)} board.`,
      };
    }

    this.estimates.requireConfirmed(options.estimateId, options.request);
    const search = await this.gateway.structured({
      step: 'company_resolve',
      system: loadPrompt('company_resolve'),
      prompt: `Find this company's careers page.\n\n<company>\n${name}\n</company>`,
      schema: careersPageSchema,
      tools: [{ type: 'web_search_20260318', name: 'web_search', max_uses: 1 }],
      budget: this.estimates.guardFor(options.estimateId, 'company_resolve'),
      ...(options.runId ? { runId: options.runId } : {}),
    });
    const webSearches = search.usage.webSearches;
    const url = search.data.careersUrl;
    if (!url || !/^https:\/\//i.test(url) || isNoFetchHost(new URL(url).hostname)) {
      return {
        ...base,
        webSearches,
        status: 'not_found',
        note: `Couldn't find a careers page for ${name}.`,
      };
    }

    // The careers page may itself be a board, or link to one.
    const direct = boardOf(url);
    if (direct) return this.viaPage(base, webSearches, name, direct);
    let links: string[];
    try {
      await this.http.checkRobots(url);
      const page = await this.http.getOk(url, 'text/html');
      links = pageLinks(page.text, page.url);
    } catch {
      return {
        ...base,
        webSearches,
        status: 'not_found',
        note: `Found ${name}'s careers page but couldn't read it.`,
      };
    }
    const linked = links.map(boardOf).find((b) => b !== undefined);
    if (linked) return this.viaPage(base, webSearches, name, linked);
    const host = new URL(url).hostname;
    const jobLinks = links
      .filter((l) => {
        const u = new URL(l);
        return u.hostname === host && JOB_PATH.test(u.pathname) && u.href !== url;
      })
      .slice(0, MAX_PAGE_LINKS);
    if (jobLinks.length === 0) {
      return {
        ...base,
        webSearches,
        status: 'not_found',
        note: `${name}'s careers page lists no roles the app can read.`,
      };
    }
    return {
      ...base,
      webSearches,
      status: 'careers_page',
      links: jobLinks,
      note: `Read ${jobLinks.length} job link${jobLinks.length === 1 ? '' : 's'} from ${name}'s careers page.`,
    };
  }

  /** A board the company's own careers page points to counts as confirmed. */
  private viaPage(
    base: { company: string; links: string[]; webSearches: number },
    webSearches: number,
    name: string,
    board: FoundBoard,
  ): Resolution {
    return {
      ...base,
      webSearches,
      status: 'board',
      board,
      links: [boardRoot(board)],
      note: `Found ${name}'s ${label(board.board)} board through its careers page.`,
    };
  }

  /** The first board, by likely name, that is confirmed as this company's. Free: public JSON only. */
  private async tryBoards(company: string): Promise<FoundBoard | undefined> {
    for (const slug of boardSlugs(company)) {
      const greenhouseName = await this.exists(greenhouseApi(slug)).then((ok) =>
        ok ? greenhouseCompany(this.http, slug) : undefined,
      );
      if (greenhouseName && boardNameMatches(greenhouseName, company)) {
        return { board: 'greenhouse', token: slug };
      }
      // Lever and Ashby don't say whose a board is, so only a slug of the whole name counts.
      if (!slugConfirms(slug, company)) continue;
      if (await this.exists(`${leverApi(slug, false)}?mode=json`))
        return { board: 'lever', token: slug };
      if (await this.exists(ashbyApi(slug))) return { board: 'ashby', token: slug };
    }
    return undefined;
  }

  private async exists(url: string): Promise<boolean> {
    try {
      await this.http.getJson(url);
      return true;
    } catch {
      return false;
    }
  }
}

const label = (board: BoardName) =>
  board === 'greenhouse' ? 'Greenhouse' : board === 'lever' ? 'Lever' : 'Ashby';

/** Every absolute http(s) link on a page, resolved against its address, without fragments. */
export function pageLinks(html: string, base: string): string[] {
  const out = new Set<string>();
  for (const match of html.matchAll(/<a\b[^>]*\bhref\s*=\s*["']([^"']+)["']/gi)) {
    const href = match[1];
    if (!href) continue;
    try {
      const url = new URL(href.replace(/&amp;/g, '&'), base);
      if (url.protocol !== 'https:' && url.protocol !== 'http:') continue;
      url.hash = '';
      out.add(url.href);
    } catch {
      // Not a link.
    }
  }
  return [...out];
}
