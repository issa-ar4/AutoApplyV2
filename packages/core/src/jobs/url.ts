/**
 * Link handling with no I/O: which job board a link belongs to, the canonical form
 * used to merge duplicates, and the sites the app must never fetch.
 */

/** Sites the app never fetches, by the spec's safety rules. */
export const NO_FETCH_HOSTS = [
  'linkedin.com',
  'indeed.com',
  'glassdoor.com',
  'glassdoor.ca',
  'ziprecruiter.com',
  'monster.com',
  'monster.ca',
  'simplyhired.com',
  'careerbuilder.com',
  'wellfound.com',
] as const;

export type BoardLink =
  | { board: 'greenhouse'; token: string; jobId?: string }
  | { board: 'lever'; site: string; postingId?: string; eu: boolean }
  | { board: 'ashby'; token: string; jobId?: string }
  | { board: 'no_fetch'; host: string }
  | { board: 'other' };

/** Query parameters that only track where a click came from. */
const TRACKING_PARAMS =
  /^(utm_.*|gh_src|gh_jid|lever-source.*|lever-origin|source|src|ref|referrer|trk|trackingid|ashby_jid|fbclid|gclid|mc_cid|mc_eid)$/i;

function parse(link: string): URL | undefined {
  try {
    const url = new URL(link.trim());
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : undefined;
  } catch {
    return undefined;
  }
}

/** True for an http(s) link. */
export function isHttpLink(link: string): boolean {
  return parse(link) !== undefined;
}

const hostIs = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

/** True when the link is on a site the app must never fetch. */
export function isNoFetchHost(host: string): boolean {
  const h = host.toLowerCase();
  return NO_FETCH_HOSTS.some((d) => hostIs(h, d) || h.startsWith(`${d.split('.')[0]}.`));
}

/** Which board a link is on, with the board token and job ID when the link has them. */
export function detectBoard(link: string): BoardLink {
  const url = parse(link);
  if (!url) return { board: 'other' };
  const host = url.hostname.toLowerCase();
  const parts = url.pathname.split('/').filter(Boolean);

  if (isNoFetchHost(host)) return { board: 'no_fetch', host };

  if (
    host === 'boards.greenhouse.io' ||
    host === 'job-boards.greenhouse.io' ||
    host === 'job-boards.eu.greenhouse.io'
  ) {
    // /{token}, /{token}/jobs/{id}, or /embed/job_app?for={token}&token={id}
    if (parts[0] === 'embed') {
      const token = url.searchParams.get('for');
      const jobId = url.searchParams.get('token') ?? undefined;
      return token
        ? { board: 'greenhouse', token, ...(jobId ? { jobId } : {}) }
        : { board: 'other' };
    }
    const token = parts[0];
    if (!token) return { board: 'other' };
    const jobId = parts[1] === 'jobs' && parts[2] && /^\d+$/.test(parts[2]) ? parts[2] : undefined;
    return { board: 'greenhouse', token, ...(jobId ? { jobId } : {}) };
  }
  if (
    host === 'boards-api.greenhouse.io' &&
    parts[0] === 'v1' &&
    parts[1] === 'boards' &&
    parts[2]
  ) {
    const jobId = parts[3] === 'jobs' ? parts[4] : undefined;
    return { board: 'greenhouse', token: parts[2], ...(jobId ? { jobId } : {}) };
  }
  if (host === 'jobs.lever.co' || host === 'jobs.eu.lever.co') {
    const site = parts[0];
    if (!site) return { board: 'other' };
    const postingId = parts[1] && /^[0-9a-f-]{36}$/i.test(parts[1]) ? parts[1] : undefined;
    return {
      board: 'lever',
      site,
      eu: host === 'jobs.eu.lever.co',
      ...(postingId ? { postingId } : {}),
    };
  }
  if (host === 'jobs.ashbyhq.com') {
    const token = parts[0];
    if (!token) return { board: 'other' };
    const jobId = parts[1] && /^[0-9a-f-]{36}$/i.test(parts[1]) ? parts[1] : undefined;
    return { board: 'ashby', token: decodeURIComponent(token), ...(jobId ? { jobId } : {}) };
  }
  return { board: 'other' };
}

/**
 * The link in one standard form: https, lower-case host without "www.", no
 * fragment, no tracking parameters, sorted query, no trailing slash. Two links to
 * the same job board posting give the same canonical link even when the host
 * differs (Greenhouse has two job-board hosts).
 */
export function canonicalUrl(link: string): string | undefined {
  const url = parse(link);
  if (!url) return undefined;
  const board = detectBoard(link);
  if (board.board === 'greenhouse' && board.jobId) {
    return `https://boards.greenhouse.io/${board.token.toLowerCase()}/jobs/${board.jobId}`;
  }
  if (board.board === 'lever' && board.postingId) {
    return `https://jobs.lever.co/${board.site.toLowerCase()}/${board.postingId.toLowerCase()}`;
  }
  if (board.board === 'ashby' && board.jobId) {
    return `https://jobs.ashbyhq.com/${board.token.toLowerCase()}/${board.jobId.toLowerCase()}`;
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  const params = [...url.searchParams.entries()]
    .filter(([key]) => !TRACKING_PARAMS.test(key))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const query = params.length
    ? `?${params.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&')}`
    : '';
  const path = url.pathname.replace(/\/+$/, '');
  return `https://${host}${url.port ? `:${url.port}` : ''}${path}${query}`;
}

/** The host of a link, lower case, without "www.". */
export function hostOf(link: string): string | undefined {
  return parse(link)
    ?.hostname.toLowerCase()
    .replace(/^www\./, '');
}
