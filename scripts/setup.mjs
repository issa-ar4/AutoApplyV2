// Creates the local data folder. `npm run setup` runs this after installing Playwright's Chromium.
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const dataDir = resolve(process.env.DATA_DIR || 'data');
for (const sub of ['', 'uploads', 'renders', 'screenshots']) {
  mkdirSync(resolve(dataDir, sub), { recursive: true });
}
console.log(`Data folder ready at ${dataDir}`);
