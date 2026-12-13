import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { content } from './src/content.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
const dist = join(root, 'dist');

for (const [key, c] of Object.entries(content)) {
  test(`${key}: rendered HTML is crawlable and metadata matches visible content`, async () => {
    const html = await readFile(join(dist, key === 'zh' ? 'index.html' : 'en/index.html'), 'utf8');
    assert.match(html, new RegExp(`<html lang="${c.lang}">`));
    assert.equal((html.match(/<h1[ >]/g) || []).length, 1);
    assert.ok(html.includes(c.title));
    assert.ok(html.includes(c.description));
    for (const lang of ['zh-CN', 'en', 'x-default']) assert.ok(html.includes(`hreflang="${lang}"`));
    assert.match(html, /rel="canonical" href="https:\/\/acagent\.axtn\.net/);
    assert.match(html, /name="twitter:card" content="summary_large_image"/);
    const schema = JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/s)[1]);
    assert.equal(schema['@context'], 'https://schema.org');
    const faq = schema['@graph'].find(item => item['@type'] === 'FAQPage');
    assert.equal(faq.mainEntity.length, c.faqs.length);
    for (const [i, [question, answer]] of c.faqs.entries()) {
      assert.equal(faq.mainEntity[i].name, question);
      assert.equal(faq.mainEntity[i].acceptedAnswer.text, answer);
      assert.ok(html.includes(question));
    }
    assert.ok(!html.includes('aggregateRating'));
    const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
    assert.equal(new Set(ids).size, ids.length, 'No duplicate IDs');
    for (const match of html.matchAll(/(?:aria-controls|aria-labelledby)="([^"]+)"/g)) {
      for (const id of match[1].split(' ')) assert.ok(ids.includes(id), `ARIA reference ${id} exists`);
    }
    for (const match of html.matchAll(/<(?:img|link|script|a)\b[^>]*?(?:src|href)="([^"]+)"/g)) {
      const url = new URL(match[1], `https://acagent.axtn.net${c.path}`);
      if (url.origin !== 'https://acagent.axtn.net') continue;
      if (url.pathname === c.path && url.hash) assert.ok(ids.includes(url.hash.slice(1)), `Anchor ${url.hash} exists`);
      const file = join(dist, url.pathname, url.pathname.endsWith('/') ? 'index.html' : '');
      assert.ok((await stat(file)).isFile(), `Local asset or route exists: ${url.pathname}`);
    }
    for (const match of html.matchAll(/<img\b([^>]+)>/g)) assert.match(match[1], /\balt="[^"]*"/);
  });
}

test('discovery assets, font references, social cards and sitemap are complete', async () => {
  const robots = await readFile(join(dist, 'robots.txt'), 'utf8');
  assert.match(robots, /Sitemap: https:\/\/acagent\.axtn\.net\/sitemap\.xml/);
  const sitemap = await readFile(join(dist, 'sitemap.xml'), 'utf8');
  assert.equal((sitemap.match(/<url>/g) || []).length, 2);
  const llms = await readFile(join(dist, 'llms.txt'), 'utf8');
  assert.match(llms, /not in a separate sandbox/);
  assert.match(llms, /design target/);
  const full = await readFile(join(dist, 'llms-full.txt'), 'utf8');
  for (const c of Object.values(content)) for (const [question] of c.faqs) assert.ok(full.includes(question));
  const css = await readFile(join(dist, 'style.css'), 'utf8');
  for (const [, asset] of css.matchAll(/url\('([^']+)'\)/g)) await stat(join(dist, asset));
  for (const file of ['assets/og.png', 'assets/icon-192.png', 'assets/icon-512.png']) {
    const png = await readFile(join(dist, file));
    assert.equal(png.readUInt32BE(0), 0x89504e47);
    assert.equal(png.readUInt32BE(16), file.endsWith('og.png') ? 1200 : file.includes('192') ? 192 : 512);
  }
  const manifest = JSON.parse(await readFile(join(dist, 'manifest.webmanifest'), 'utf8'));
  assert.equal(manifest.icons.length, 2);
});

test('production HTTP server returns correct routes, headers, methods and errors', async () => {
  const child = spawn(process.execPath, ['server.mjs'], { cwd: root, env: { ...process.env, PORT: '0' }, stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    // Port zero is reported by the server after the OS picks an available port.
    const address = await new Promise((resolveReady, reject) => {
      const timeout = setTimeout(() => reject(new Error('Server startup timed out')), 5000);
      child.once('error', reject);
      child.stdout.on('data', chunk => {
        const match = String(chunk).match(/0\.0\.0\.0:(\d+)/);
        if (match) { clearTimeout(timeout); resolveReady(`http://127.0.0.1:${match[1]}`); }
      });
    });
    for (const path of ['/', '/en/', '/robots.txt', '/sitemap.xml', '/llms.txt', '/llms-full.txt', '/style.css', '/app.js', '/assets/og.png']) {
      const response = await fetch(address + path);
      assert.equal(response.status, 200, path);
      assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    }
    const html = await fetch(address + '/');
    assert.match(html.headers.get('content-type'), /text\/html/);
    const redirect = await fetch(address + '/en?q=1', { redirect: 'manual' });
    assert.equal(redirect.status, 308);
    assert.equal(redirect.headers.get('location'), '/en/?q=1');
    const missing = await fetch(address + '/missing-route');
    assert.equal(missing.status, 404);
    assert.match(await missing.text(), /Page not found/);
    const method = await fetch(address + '/', { method: 'POST' });
    assert.equal(method.status, 405);
    const head = await fetch(address + '/', { method: 'HEAD' });
    assert.equal(await head.text(), '');
    assert.ok(Number(head.headers.get('content-length')) > 1000);
    assert.equal((await fetch(address + '/assets/%E0%A4%A')).status, 400);
  } finally {
    child.kill();
    await once(child, 'exit');
  }
});

test('preview build is noindex and production build can be restored', async () => {
  try {
    const run = spawn(process.execPath, ['build.mjs'], { cwd: root, env: { ...process.env, PREVIEW: '1' }, stdio: 'ignore' });
    assert.equal((await once(run, 'exit'))[0], 0);
    assert.match(await readFile(join(dist, 'robots.txt'), 'utf8'), /Disallow: \//);
    for (const path of ['index.html', 'en/index.html']) assert.match(await readFile(join(dist, path), 'utf8'), /content="noindex, nofollow"/);
  } finally {
    const restore = spawn(process.execPath, ['build.mjs'], { cwd: root, env: { ...process.env, PREVIEW: '0' }, stdio: 'ignore' });
    assert.equal((await once(restore, 'exit'))[0], 0);
  }
});
