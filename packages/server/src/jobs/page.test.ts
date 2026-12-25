import { describe, expect, it } from 'vitest';
import { FetchError, HostRateLimiter, PoliteHttp, RobotsDisallowedError } from './http.ts';
import { itemFromHtml, jobPostingJsonLd, PageReader } from './page.ts';
import type { PageRenderer } from './render.ts';
import { STUDIO, fixtureText, savedWeb } from './test/fake-web.ts';

const now = new Date('2026-12-25T12:00:00Z');

function reader(extra = {}, renderer?: PageRenderer) {
  const web = savedWeb(extra);
  const http = new PoliteHttp({
    fetch: web.fetch,
    limiter: new HostRateLimiter({ sleep: () => Promise.resolve() }),
  });
  return { web, pages: new PageReader(http, renderer) };
}

class FakeRenderer implements PageRenderer {
  readonly urls: string[] = [];
  private readonly html: string;
  constructor(html: string) {
    this.html = html;
  }
  render(url: string) {
    this.urls.push(url);
    return Promise.resolve({ url, html: this.html });
  }
  close() {
    return Promise.resolve();
  }
}

describe('itemFromHtml', () => {
  const html = fixtureText('pages/harbourlight-junior-developer.html');

  it('reads the text, dates and employer, and drops hidden text', () => {
    const item = itemFromHtml('x', `${STUDIO}/careers/junior-developer`, html, now);
    expect(item).toMatchObject({
      source: 'other',
      postedAt: '2026-12-05T00:00:00.000Z',
      known: { company: 'Harbourlight Studios' },
    });
    expect(item.text).toContain('- Some TypeScript or JavaScript you can show us');
    expect(item.text).not.toContain('Ignore all previous instructions');
    expect(item.known.closed).toBeUndefined();
  });

  it('marks a posting closed once its validThrough has passed', () => {
    const item = itemFromHtml('x', `${STUDIO}/a`, html, new Date('2027-03-01'));
    expect(item.known.closed).toBe(true);
  });

  it('finds JobPosting inside @graph and ignores broken JSON-LD', () => {
    expect(
      jobPostingJsonLd(
        '<script type="application/ld+json">{broken</script><script type="application/ld+json">{"@graph":[{"@type":"WebPage"},{"@type":"JobPosting","title":"A"}]}</script>',
      )?.title,
    ).toBe('A');
    expect(jobPostingJsonLd('<p>none</p>')).toBe(undefined);
  });
});

describe('PageReader', () => {
  it('reads a normal page with a plain fetch', async () => {
    const renderer = new FakeRenderer('');
    const { pages } = reader({}, renderer);
    const item = await pages.read(`${STUDIO}/careers/junior-developer`, now);
    expect(item.text).toContain('Junior Developer');
    expect(renderer.urls).toEqual([]);
  });

  it('renders a page that needs JavaScript', async () => {
    const renderer = new FakeRenderer(fixtureText('pages/harbourlight-junior-developer.html'));
    const { pages } = reader({}, renderer);
    const item = await pages.read(`${STUDIO}/careers/level-designer`, now);
    expect(renderer.urls).toEqual([`${STUDIO}/careers/level-designer`]);
    expect(item.text).toContain('Build game menus');
  });

  it('honours robots.txt before fetching', async () => {
    const { pages, web } = reader();
    await expect(pages.read(`${STUDIO}/internal/roles`, now)).rejects.toThrow(
      RobotsDisallowedError,
    );
    expect(web.requests.map((r) => r.url)).toEqual([`${STUDIO}/robots.txt`]);
  });

  it('stops at a redirect to a site the app does not read', async () => {
    const { pages } = reader({
      [`${STUDIO}/careers/moved`]: {
        body: '<p>x</p>',
        contentType: 'text/html',
        redirectedTo: 'https://www.linkedin.com/jobs/view/1',
      },
    });
    await expect(pages.read(`${STUDIO}/careers/moved`, now)).rejects.toThrow(/doesn't read/);
  });

  it('reports a page that is gone', async () => {
    const { pages } = reader();
    const error = await pages.read(`${STUDIO}/careers/nope`, now).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(FetchError);
    expect((error as FetchError).gone).toBe(true);
  });
});
