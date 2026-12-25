import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test } from '@playwright/test';
import { PlaywrightRenderer } from '../packages/server/src/jobs/render.ts';

/**
 * The page renderer behind the posting fetcher, against a local page that only
 * shows its job once a script runs. No outside site is contacted.
 */
const SHELL = `<!doctype html><html><head><title>Careers</title></head><body>
<div id="root"></div>
<script>
  document.getElementById('root').innerHTML =
    '<h1>Level Designer</h1><p>Harbourlight Studios is hiring a level designer.</p>';
</script>
</body></html>`;

let server: Server;
let base: string;

test.beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.url === '/careers/level-designer') {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(SHELL);
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

test.afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

test('renders a page that needs JavaScript', async () => {
  const renderer = new PlaywrightRenderer({ userAgent: 'AutoApplyV2/test' });
  try {
    const { url, html } = await renderer.render(`${base}/careers/level-designer`);
    expect(url).toBe(`${base}/careers/level-designer`);
    expect(html).toContain('<h1>Level Designer</h1>');
    expect(html).toContain('hiring a level designer');
  } finally {
    await renderer.close();
  }
});
