import { APP_NAME, APP_VERSION } from '@autoapply/core';

/** Every request names the app and its repo, as the spec asks. */
export const USER_AGENT = `${APP_NAME}/${APP_VERSION} (+https://github.com/issa-ar4/AutoApplyV2)`;

/** At most this many requests per second to any one host. */
export const MAX_REQUESTS_PER_SECOND_PER_HOST = 2;

export const FETCH_TIMEOUT_MS = 20_000;
/** Pages and board JSON larger than this are cut off. */
export const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;

export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

export class FetchError extends Error {
  readonly url: string;
  /** HTTP status, or undefined when the request never got an answer. */
  readonly status: number | undefined;
  constructor(url: string, message: string, status?: number) {
    super(message);
    this.name = 'FetchError';
    this.url = url;
    this.status = status;
  }

  /** The page is gone for good: the job is dead, not just unreachable. */
  get gone(): boolean {
    return this.status === 404 || this.status === 410;
  }
}

export class RobotsDisallowedError extends Error {
  readonly url: string;
  constructor(url: string) {
    super(`The site's robots.txt asks apps not to read ${url}.`);
    this.name = 'RobotsDisallowedError';
    this.url = url;
  }
}

/**
 * Spaces out requests so no host gets more than `perSecond` a second. Waits are
 * per host, so reading many boards at once stays fast.
 */
export class HostRateLimiter {
  private readonly next = new Map<string, number>();
  private readonly gapMs: number;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(
    options: {
      perSecond?: number;
      now?: () => number;
      sleep?: (ms: number) => Promise<void>;
    } = {},
  ) {
    this.gapMs = 1000 / (options.perSecond ?? MAX_REQUESTS_PER_SECOND_PER_HOST);
    this.now = options.now ?? Date.now;
    this.sleep = options.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  /** Resolves when a request to `host` may go out. */
  async wait(host: string): Promise<void> {
    const now = this.now();
    const slot = Math.max(now, this.next.get(host) ?? 0);
    this.next.set(host, slot + this.gapMs);
    if (slot > now) await this.sleep(slot - now);
  }
}

interface RobotsRules {
  allow: string[];
  disallow: string[];
}

/** The rules of a robots.txt that apply to this app: its own group, or `*`. */
export function parseRobots(text: string, agent = APP_NAME): RobotsRules {
  const groups: { agents: string[]; rules: RobotsRules }[] = [];
  let current: { agents: string[]; rules: RobotsRules } | undefined;
  let lastWasAgent = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    const match = /^([a-z-]+)\s*:\s*(.*)$/i.exec(line);
    if (!match) continue;
    const key = (match[1] ?? '').toLowerCase();
    const value = (match[2] ?? '').trim();
    if (key === 'user-agent') {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: { allow: [], disallow: [] } };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!current) continue;
    if (key === 'allow' && value) current.rules.allow.push(value);
    if (key === 'disallow' && value) current.rules.disallow.push(value);
  }
  const own = groups.find((g) =>
    g.agents.some((a) => a !== '*' && agent.toLowerCase().includes(a)),
  );
  return (own ?? groups.find((g) => g.agents.includes('*')))?.rules ?? { allow: [], disallow: [] };
}

function ruleMatches(rule: string, path: string): number {
  // Supports * and a trailing $, as the common robots.txt extensions do.
  const anchored = rule.endsWith('$');
  const body = anchored ? rule.slice(0, -1) : rule;
  const pattern = body
    .split('*')
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  return new RegExp(`^${pattern}${anchored ? '$' : ''}`).test(path) ? body.length : -1;
}

/** Longest matching rule wins; Allow wins a tie. */
export function robotsAllows(rules: RobotsRules, path: string): boolean {
  const allow = Math.max(-1, ...rules.allow.map((r) => ruleMatches(r, path)));
  const disallow = Math.max(-1, ...rules.disallow.map((r) => ruleMatches(r, path)));
  return disallow < 0 || allow >= disallow;
}

export interface FetchedText {
  url: string;
  status: number;
  contentType: string;
  text: string;
}

export interface PoliteHttpOptions {
  fetch?: FetchFn;
  limiter?: HostRateLimiter;
  timeoutMs?: number;
}

/**
 * The one way the app reads the web: names itself, keeps to 2 requests a second
 * per host, follows robots.txt for pages, times out, and caps the response size.
 * It only ever sends GET requests.
 */
export class PoliteHttp {
  private readonly fetchFn: FetchFn;
  private readonly limiter: HostRateLimiter;
  private readonly timeoutMs: number;
  private readonly robots = new Map<string, Promise<RobotsRules>>();

  constructor(options: PoliteHttpOptions = {}) {
    this.fetchFn = options.fetch ?? ((input, init) => fetch(input, init));
    this.limiter = options.limiter ?? new HostRateLimiter();
    this.timeoutMs = options.timeoutMs ?? FETCH_TIMEOUT_MS;
  }

  /** Waits for this host's turn. Also used before a browser render. */
  async waitTurn(url: string): Promise<void> {
    await this.limiter.wait(new URL(url).host);
  }

  /** Throws RobotsDisallowedError when the site's robots.txt rules out this page. */
  async checkRobots(url: string): Promise<void> {
    const target = new URL(url);
    let rules = this.robots.get(target.origin);
    if (!rules) {
      rules = this.get(`${target.origin}/robots.txt`)
        .then((res) => (res.status === 200 ? parseRobots(res.text) : { allow: [], disallow: [] }))
        // No robots.txt, or one we can't read, means no rules.
        .catch(() => ({ allow: [], disallow: [] }));
      this.robots.set(target.origin, rules);
    }
    if (!robotsAllows(await rules, `${target.pathname}${target.search}`)) {
      throw new RobotsDisallowedError(url);
    }
  }

  /** A GET that returns the body as text whatever the status. */
  async get(url: string, accept = '*/*'): Promise<FetchedText> {
    await this.waitTurn(url);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const res = await this.fetchFn(url, {
        method: 'GET',
        headers: { 'user-agent': USER_AGENT, accept },
        redirect: 'follow',
        signal: controller.signal,
      });
      const length = Number(res.headers.get('content-length') ?? 0);
      if (length > MAX_RESPONSE_BYTES) {
        throw new FetchError(url, 'The page is too large to read.', res.status);
      }
      const buffer = new Uint8Array(await res.arrayBuffer()).subarray(0, MAX_RESPONSE_BYTES);
      return {
        url: res.url || url,
        status: res.status,
        contentType: (res.headers.get('content-type') ?? '').toLowerCase(),
        text: new TextDecoder().decode(buffer),
      };
    } catch (error) {
      if (error instanceof FetchError) throw error;
      const reason = controller.signal.aborted ? 'timed out' : 'could not be reached';
      throw new FetchError(url, `${url} ${reason}.`);
    } finally {
      clearTimeout(timer);
    }
  }

  /** A GET that must succeed. */
  async getOk(url: string, accept?: string): Promise<FetchedText> {
    const res = await this.get(url, accept);
    if (res.status < 200 || res.status >= 300) {
      throw new FetchError(url, `${url} answered ${res.status}.`, res.status);
    }
    return res;
  }

  /** JSON from a public API. Retries once when the answer isn't JSON (Lever sometimes sends HTML). */
  async getJson(url: string): Promise<unknown> {
    for (let attempt = 1; ; attempt++) {
      const res = await this.getOk(url, 'application/json');
      const looksJson = res.contentType.includes('json') || /^\s*[[{]/.test(res.text);
      if (looksJson) {
        try {
          return JSON.parse(res.text) as unknown;
        } catch {
          // Fall through to the retry.
        }
      }
      if (attempt >= 2) throw new FetchError(url, `${url} did not return JSON.`, res.status);
    }
  }
}
