import { canonicalUrl, decodeEntities, detectBoard, htmlTitle, htmlToText } from '@autoapply/core';
import { FetchError, type PoliteHttp } from './http.ts';
import type { PageRenderer } from './render.ts';
import type { SourceItem } from './source.ts';

/** A page with scripts and less readable text than this probably needs JavaScript to show the job. */
export const MIN_PAGE_TEXT = 400;

/** Signs that the page is an empty shell waiting for a script. */
const NEEDS_JS = /enable javascript|requires javascript|<div id="(root|app|__next)">\s*<\/div>/i;

interface JsonLdJob {
  datePosted?: string;
  validThrough?: string;
  title?: string;
  hiringOrganization?: { name?: string; sameAs?: string } | string;
}

/** The schema.org JobPosting many career pages embed, for dates and the employer. */
export function jobPostingJsonLd(html: string): JsonLdJob | undefined {
  const blocks = html.matchAll(
    /<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi,
  );
  for (const [, body] of blocks) {
    try {
      const parsed = JSON.parse(decodeEntities(body ?? '').trim()) as unknown;
      const candidates = (Array.isArray(parsed) ? parsed : [parsed]).flatMap((node: unknown) =>
        node && typeof node === 'object' && '@graph' in node && Array.isArray(node['@graph'])
          ? (node['@graph'] as unknown[])
          : [node],
      );
      const job = candidates.find(
        (n): n is JsonLdJob & { '@type': unknown } =>
          !!n && typeof n === 'object' && (n as { '@type'?: unknown })['@type'] === 'JobPosting',
      );
      if (job) return job;
    } catch {
      // Broken JSON-LD is common; ignore it.
    }
  }
  return undefined;
}

const isoOrUndefined = (value: string | undefined) => {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
};

/** Turns fetched or rendered HTML into a source item. */
export function itemFromHtml(
  input: string,
  url: string,
  html: string,
  now = new Date(),
): SourceItem {
  const ld = jobPostingJsonLd(html);
  const title = htmlTitle(html);
  const text = [title, htmlToText(html)].filter(Boolean).join('\n\n');
  const postedAt = isoOrUndefined(ld?.datePosted);
  const validThrough = isoOrUndefined(ld?.validThrough);
  const company =
    typeof ld?.hiringOrganization === 'string'
      ? ld.hiringOrganization
      : ld?.hiringOrganization?.name;
  return {
    input,
    source: 'other',
    url,
    ...(canonicalUrl(url) ? { canonicalUrl: canonicalUrl(url) as string } : {}),
    applyUrl: url,
    ...(postedAt ? { postedAt } : {}),
    known: {
      ...(company?.trim() ? { company: company.trim() } : {}),
      ...(validThrough && new Date(validThrough) < now ? { closed: true } : {}),
    },
    text,
  };
}

/**
 * Reads any job page that isn't on a known board: a plain fetch first, then a
 * browser render when the page is a script shell. robots.txt is checked before
 * either, and a redirect to a site the app doesn't fetch stops the read.
 */
export class PageReader {
  private readonly http: PoliteHttp;
  private readonly renderer: PageRenderer | undefined;

  constructor(http: PoliteHttp, renderer?: PageRenderer) {
    this.http = http;
    this.renderer = renderer;
  }

  async read(input: string, now = new Date()): Promise<SourceItem> {
    await this.http.checkRobots(input);
    const res = await this.http.get(input, 'text/html,application/xhtml+xml');
    if (res.status === 404 || res.status === 410) {
      throw new FetchError(input, `${input} is gone (${res.status}).`, res.status);
    }
    if (res.status < 200 || res.status >= 300) {
      throw new FetchError(input, `${input} answered ${res.status}.`, res.status);
    }
    if (detectBoard(res.url).board === 'no_fetch') {
      throw new FetchError(input, `${input} redirects to a site the app doesn't read.`);
    }
    let item = itemFromHtml(input, res.url, res.text, now);
    // A short page with scripts, or one that says it needs them, is a script shell.
    const hasScripts = /<script\b[^>]*\bsrc\s*=/i.test(res.text);
    const thin =
      NEEDS_JS.test(res.text) || (hasScripts && htmlToText(res.text).length < MIN_PAGE_TEXT);
    if (thin && this.renderer) {
      await this.http.waitTurn(res.url);
      const rendered = await this.renderer.render(res.url);
      if (detectBoard(rendered.url).board === 'no_fetch') {
        throw new FetchError(input, `${input} redirects to a site the app doesn't read.`);
      }
      item = itemFromHtml(input, rendered.url, rendered.html, now);
    }
    return item;
  }
}
