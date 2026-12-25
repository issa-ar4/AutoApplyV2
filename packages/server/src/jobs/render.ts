/**
 * Renders a page that needs JavaScript and returns its HTML. The interface keeps
 * Playwright out of unit tests; the real renderer is exercised by the browser
 * tests in CI.
 */
export interface PageRenderer {
  render(url: string): Promise<{ url: string; html: string }>;
  close(): Promise<void>;
}

export const RENDER_TIMEOUT_MS = 20_000;

type Browser = import('playwright').Browser;

/**
 * Headless Chromium through Playwright. Opens one browser on first use and a fresh
 * context per page. Images, media and fonts are skipped, downloads are refused,
 * and nothing on the page is clicked or submitted.
 */
export class PlaywrightRenderer implements PageRenderer {
  private browser: Promise<Browser> | undefined;
  private readonly userAgent: string;
  private readonly timeoutMs: number;

  constructor(options: { userAgent: string; timeoutMs?: number }) {
    this.userAgent = options.userAgent;
    this.timeoutMs = options.timeoutMs ?? RENDER_TIMEOUT_MS;
  }

  private launch(): Promise<Browser> {
    this.browser ??= import('playwright').then(({ chromium }) =>
      chromium.launch({ headless: true }),
    );
    return this.browser;
  }

  async render(url: string): Promise<{ url: string; html: string }> {
    const browser = await this.launch();
    const context = await browser.newContext({
      userAgent: this.userAgent,
      acceptDownloads: false,
      javaScriptEnabled: true,
    });
    try {
      await context.route('**/*', (route) => {
        const type = route.request().resourceType();
        return ['image', 'media', 'font'].includes(type) ? route.abort() : route.continue();
      });
      const page = await context.newPage();
      await page.goto(url, { waitUntil: 'networkidle', timeout: this.timeoutMs });
      return { url: page.url(), html: await page.content() };
    } finally {
      await context.close();
    }
  }

  async close(): Promise<void> {
    const browser = await this.browser?.catch(() => undefined);
    this.browser = undefined;
    await browser?.close();
  }
}
