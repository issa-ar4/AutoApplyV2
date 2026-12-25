import { describe, expect, it } from 'vitest';
import {
  FetchError,
  HostRateLimiter,
  PoliteHttp,
  RobotsDisallowedError,
  USER_AGENT,
  parseRobots,
  robotsAllows,
} from './http.ts';
import { fakeWeb } from './test/fake-web.ts';

function fakeClock() {
  let now = 0;
  const waits: number[] = [];
  return {
    now: () => now,
    sleep: (ms: number) => {
      waits.push(ms);
      now += ms;
      return Promise.resolve();
    },
    waits,
  };
}

describe('HostRateLimiter', () => {
  it('lets 2 requests a second through to each host', async () => {
    const clock = fakeClock();
    const limiter = new HostRateLimiter(clock);
    await limiter.wait('a.example');
    await limiter.wait('b.example');
    await limiter.wait('a.example');
    await limiter.wait('a.example');
    expect(clock.waits).toEqual([500, 500]);
  });
});

describe('robots.txt', () => {
  const rules = parseRobots(
    'User-agent: *\nDisallow: /internal/\nAllow: /internal/public\n\nUser-agent: OtherBot\nDisallow: /\n',
  );

  it('uses the group for everyone when none names the app', () => {
    expect(robotsAllows(rules, '/careers/1')).toBe(true);
    expect(robotsAllows(rules, '/internal/x')).toBe(false);
    expect(robotsAllows(rules, '/internal/public/x')).toBe(true);
  });

  it('prefers a group that names the app, and supports * and $', () => {
    const own = parseRobots(
      'User-agent: *\nDisallow:\n\nUser-agent: AutoApplyV2\nDisallow: /*.pdf$\n',
    );
    expect(robotsAllows(own, '/cv.pdf')).toBe(false);
    expect(robotsAllows(own, '/cv.pdf?x=1')).toBe(true);
    expect(robotsAllows(parseRobots(''), '/anything')).toBe(true);
  });
});

describe('PoliteHttp', () => {
  const quick = () => new HostRateLimiter({ sleep: () => Promise.resolve() });

  it('sends only GETs that name the app', async () => {
    const web = fakeWeb({ 'https://a.example/x': { body: '{"ok":true}' } });
    const http = new PoliteHttp({ fetch: web.fetch, limiter: quick() });
    expect(await http.getJson('https://a.example/x')).toEqual({ ok: true });
    expect(web.requests[0]).toMatchObject({ method: 'GET', headers: { 'user-agent': USER_AGENT } });
    expect(USER_AGENT).toMatch(/^AutoApplyV2\/.+github\.com\/issa-ar4\/AutoApplyV2/);
  });

  it('retries once when an API answers with HTML, then gives up', async () => {
    const html = { body: '<html>busy</html>', contentType: 'text/html' };
    const web = fakeWeb({
      'https://api.example/ok': [html, { body: '[1]' }],
      'https://api.example/bad': html,
    });
    const http = new PoliteHttp({ fetch: web.fetch, limiter: quick() });
    expect(await http.getJson('https://api.example/ok')).toEqual([1]);
    await expect(http.getJson('https://api.example/bad')).rejects.toThrow(/did not return JSON/);
    expect(web.requests.filter((r) => r.url.endsWith('/bad'))).toHaveLength(2);
  });

  it('reports gone pages and network failures', async () => {
    const http = new PoliteHttp({ fetch: fakeWeb({}).fetch, limiter: quick() });
    const error = await http.getOk('https://a.example/missing').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(FetchError);
    expect((error as FetchError).gone).toBe(true);
    const broken = new PoliteHttp({
      fetch: () => Promise.reject(new Error('ECONNREFUSED')),
      limiter: quick(),
    });
    await expect(broken.get('https://a.example/')).rejects.toThrow(/could not be reached/);
  });

  it('checks robots.txt once per site', async () => {
    const web = fakeWeb({
      'https://a.example/robots.txt': {
        body: 'User-agent: *\nDisallow: /private',
        contentType: 'text/plain',
      },
    });
    const http = new PoliteHttp({ fetch: web.fetch, limiter: quick() });
    await http.checkRobots('https://a.example/jobs/1');
    await expect(http.checkRobots('https://a.example/private/2')).rejects.toThrow(
      RobotsDisallowedError,
    );
    expect(web.requests.filter((r) => r.url.endsWith('robots.txt'))).toHaveLength(1);
    // A site without robots.txt has no rules.
    await http.checkRobots('https://b.example/anything');
  });
});
