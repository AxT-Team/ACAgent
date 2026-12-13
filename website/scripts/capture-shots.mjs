// Captures the dashboard (web/ running with VITE_MOCK=1) into src/shots/.
// Usage: APP_URL=http://localhost:5199 CHROME=/path/to/chrome node scripts/capture-shots.mjs
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const out = join(dirname(fileURLToPath(import.meta.url)), '../src/shots');
const app = process.env.APP_URL ?? 'http://localhost:5199';
const pages = { overview: '/', host: '/hosts', monitors: '/monitors', status: '/status', plugins: '/plugins' };
const views = [
  { tag: '', viewport: { width: 1440, height: 900 }, scale: 2, width: 2400 },
  { tag: '-mobile', viewport: { width: 390, height: 800 }, scale: 3, width: 780 },
];

mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROME });
for (const lang of ['zh-CN', 'en-US'])
  for (const theme of ['dark', 'light'])
    for (const view of views) {
      const ctx = await browser.newContext({ viewport: view.viewport, deviceScaleFactor: view.scale, colorScheme: theme, locale: lang });
      await ctx.addInitScript(([l, t]) => {
        localStorage.setItem('acagent.lang', l);
        localStorage.setItem('acagent.theme', t);
      }, [lang, theme]);
      const page = await ctx.newPage();
      for (const [name, path] of Object.entries(pages)) {
        if (view.tag && name !== 'overview') continue;
        await page.goto(app + path);
        await page.waitForTimeout(1800);
        if (name === 'host') {
          await page.locator('a[href^="/hosts/"]').nth(4).click();
          await page.waitForTimeout(2200);
        }
        const base = join(out, `${name}${view.tag}-${lang}-${theme}`);
        await page.screenshot({ path: `${base}.png` });
        execFileSync('convert', [`${base}.png`, '-resize', `${view.width}x`, '-quality', '85', `${base}.webp`]);
        rmSync(`${base}.png`);
      }
      await ctx.close();
    }
await browser.close();
