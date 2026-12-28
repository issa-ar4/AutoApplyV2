/**
 * Turns the resume HTML into a PDF and counts its pages, with headless Chromium
 * through Playwright. The interface keeps the browser out of unit tests; the
 * real engine is covered by the browser tests in CI.
 */
export interface PdfEngine {
  /** Pages the HTML fills when printed on US Letter with the template's margins. */
  pageCount(html: string): Promise<number>;
  pdf(html: string): Promise<Uint8Array>;
  close(): Promise<void>;
}

type Browser = import('playwright').Browser;
type Page = import('playwright').Page;

/** CSS pixels per inch in print. */
const PX_PER_IN = 96;

export class PlaywrightPdfEngine implements PdfEngine {
  private browser: Promise<Browser> | undefined;
  private readonly page: { widthIn: number; heightIn: number; marginIn: number };

  constructor(page = { widthIn: 8.5, heightIn: 11, marginIn: 0.5 }) {
    this.page = page;
  }

  private launch(): Promise<Browser> {
    this.browser ??= import('playwright').then(({ chromium }) =>
      chromium.launch({ headless: true }),
    );
    return this.browser;
  }

  /**
   * Loads the HTML with nothing outside it: the context is offline, and the
   * template has no scripts (every value in it is escaped).
   */
  private async withPage<T>(html: string, fn: (page: Page) => Promise<T>): Promise<T> {
    const browser = await this.launch();
    const context = await browser.newContext({
      offline: true,
      viewport: {
        width: Math.round((this.page.widthIn - 2 * this.page.marginIn) * PX_PER_IN),
        height: Math.round((this.page.heightIn - 2 * this.page.marginIn) * PX_PER_IN),
      },
    });
    try {
      const page = await context.newPage();
      await page.emulateMedia({ media: 'print' });
      await page.setContent(html, { waitUntil: 'load' });
      return await fn(page);
    } finally {
      await context.close();
    }
  }

  async pageCount(html: string): Promise<number> {
    const printable = (this.page.heightIn - 2 * this.page.marginIn) * PX_PER_IN;
    // The viewport is the printable width, so the layout height is the printed height.
    // The function runs in the page, where `document` exists; it's passed as a
    // string so the server's Node types don't need the DOM.
    const height = await this.withPage(html, (page) =>
      page.evaluate<number>('document.documentElement.scrollHeight'),
    );
    return Math.max(1, Math.ceil(height / printable));
  }

  async pdf(html: string): Promise<Uint8Array> {
    return this.withPage(
      html,
      async (page) =>
        new Uint8Array(await page.pdf({ preferCSSPageSize: true, printBackground: false })),
    );
  }

  async close(): Promise<void> {
    const browser = await this.browser?.catch(() => undefined);
    this.browser = undefined;
    await browser?.close();
  }
}
