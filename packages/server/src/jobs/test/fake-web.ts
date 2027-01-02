import { readFileSync } from 'node:fs';
import type { FetchFn } from '../http.ts';

const fixtures = new URL('../../../../../tests/fixtures/', import.meta.url);

/** A file from tests/fixtures, as text. */
export function fixtureText(path: string): string {
  return readFileSync(new URL(path, fixtures), 'utf8');
}

export interface FakeRoute {
  status?: number;
  body: string;
  contentType?: string;
  /** The URL the response says it came from, to stand in for a redirect. */
  redirectedTo?: string;
}

export interface FakeWeb {
  fetch: FetchFn;
  /** Every URL requested, in order, with its headers. */
  requests: { url: string; method: string; headers: Record<string, string> }[];
}

/**
 * Stands in for the internet. Answers from a route table keyed by full URL; any
 * other URL gets a 404, so a test can never reach a real site.
 */
export function fakeWeb(routes: Record<string, FakeRoute | FakeRoute[]>): FakeWeb {
  const requests: FakeWeb['requests'] = [];
  const queues = new Map(
    Object.entries(routes).map(([url, r]) => [url, Array.isArray(r) ? [...r] : [r]] as const),
  );
  const fetch: FetchFn = (input, init) => {
    const headers = Object.fromEntries(
      Object.entries((init?.headers ?? {}) as Record<string, string>).map(([k, v]) => [
        k.toLowerCase(),
        v,
      ]),
    );
    requests.push({ url: input, method: init?.method ?? 'GET', headers });
    const queue = queues.get(input);
    const route = queue && (queue.length > 1 ? queue.shift() : queue[0]);
    if (!route) return Promise.resolve(new Response('Not found', { status: 404 }));
    const response = new Response(route.body, {
      status: route.status ?? 200,
      headers: { 'content-type': route.contentType ?? 'application/json; charset=utf-8' },
    });
    if (route.redirectedTo) Object.defineProperty(response, 'url', { value: route.redirectedTo });
    else Object.defineProperty(response, 'url', { value: input });
    return Promise.resolve(response);
  };
  return { fetch, requests };
}

const html = (path: string): FakeRoute => ({
  body: fixtureText(path),
  contentType: 'text/html; charset=utf-8',
});

export const GH = 'https://boards-api.greenhouse.io/v1/boards/northwindrobotics';
export const LEVER = 'https://api.lever.co/v0/postings/blueheronfoods';
export const ASHBY =
  'https://api.ashbyhq.com/posting-api/job-board/quillco?includeCompensation=true';
export const STUDIO = 'https://careers.harbourlight.example';

/** The saved boards and pages, at the URLs the app would request. */
export function savedWeb(extra: Record<string, FakeRoute | FakeRoute[]> = {}): FakeWeb {
  return fakeWeb(savedRoutes(extra));
}

/** The route table behind `savedWeb`, for the in-process app harness. */
export function savedRoutes(
  extra: Record<string, FakeRoute | FakeRoute[]> = {},
): Record<string, FakeRoute | FakeRoute[]> {
  return {
    [GH]: { body: fixtureText('boards/greenhouse-northwindrobotics.json') },
    [`${GH}/jobs?content=true`]: {
      body: fixtureText('boards/greenhouse-northwindrobotics-jobs.json'),
    },
    [`${GH}/jobs/4012345?questions=true`]: {
      body: fixtureText('boards/greenhouse-northwindrobotics-job-4012345.json'),
    },
    [`${LEVER}?mode=json`]: { body: fixtureText('boards/lever-blueheronfoods.json') },
    [ASHBY]: { body: fixtureText('boards/ashby-quillco.json') },
    [`${STUDIO}/robots.txt`]: {
      body: fixtureText('pages/harbourlight-robots.txt'),
      contentType: 'text/plain',
    },
    [`${STUDIO}/careers/junior-developer`]: html('pages/harbourlight-junior-developer.html'),
    [`${STUDIO}/careers/qa-tester`]: html('pages/harbourlight-closed.html'),
    [`${STUDIO}/careers/level-designer`]: html('pages/harbourlight-js-shell.html'),
    ...extra,
  };
}
