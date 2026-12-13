import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import en from './src/content/en.mjs';
import zh from './src/content/zh.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
const dist = join(root, 'dist');
const site = 'https://acagent.axtn.net';
execFileSync(process.execPath, [join(root, 'build.mjs')], { env: { ...process.env, SITE_URL: site, PREVIEW: '' }, stdio: 'ignore' });
const read = (p) => readFileSync(join(dist, p), 'utf8');
const pages = { zh: read('index.html'), en: read('en/index.html') };

const shape = (v) => (Array.isArray(v) ? v.map(shape) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, shape(v[k])])) : typeof v);

test('both locales have the same content structure', () => {
  assert.deepEqual(shape(zh), shape(en));
});

test('pages carry complete SEO metadata', () => {
  for (const [key, t] of [['zh', zh], ['en', en]]) {
    const html = pages[key];
    assert.match(html, new RegExp(`<html lang="${t.lang}"`));
    assert.ok(html.includes(`<link rel="canonical" href="${site}${t.path}">`));
    for (const alt of ['hreflang="zh-CN" href="https://acagent.axtn.net/"', 'hreflang="en" href="https://acagent.axtn.net/en/"', 'hreflang="x-default"']) assert.ok(html.includes(alt), alt);
    assert.ok(html.includes('content="index, follow'));
    assert.ok(html.includes(`property="og:image" content="${site}/assets/og-${t.code}.png"`));
    assert.ok(html.includes('name="twitter:card" content="summary_large_image"'));
    assert.equal(html.match(/<h1[ >]/g).length, 1);
    assert.ok(t.meta.title.length <= 70, 'title length');
    assert.ok(t.meta.description.length >= 50 && t.meta.description.length <= 170, `description length ${t.meta.description.length}`);
    assert.ok(existsSync(join(dist, `assets/og-${t.code}.png`)));
  }
});

test('structured data is valid and matches the visible FAQ', () => {
  for (const [key, t] of [['zh', zh], ['en', en]]) {
    const raw = pages[key].match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1];
    const graph = JSON.parse(raw)['@graph'];
    const types = graph.map((n) => n['@type']);
    for (const type of ['Organization', 'WebSite', 'WebPage', 'SoftwareApplication', 'SoftwareSourceCode', 'HowTo', 'FAQPage']) assert.ok(types.includes(type), type);
    const faq = graph.find((n) => n['@type'] === 'FAQPage');
    assert.equal(faq.mainEntity.length, t.faq.items.length);
    for (const item of t.faq.items) assert.ok(pages[key].includes(item.q.replace(/&/g, '&amp;')), item.q);
  }
});

test('every local asset and anchor resolves', () => {
  for (const html of [...Object.values(pages), read('404.html')]) {
    const refs = [...html.matchAll(/(?:src|href)="(\/[^"#?]*)["#]/g)].map((m) => m[1]);
    assert.ok(refs.length > 10);
    for (const ref of refs) assert.ok(existsSync(join(dist, ref.endsWith('/') ? `${ref}index.html` : ref)), `missing ${ref}`);
    const ids = new Set([...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]));
    for (const [, hash] of html.matchAll(/href="#([^"]+)"/g)) assert.ok(ids.has(hash), `missing #${hash}`);
    for (const [, id] of html.matchAll(/aria-(?:controls|labelledby)="([^"]+)"/g)) assert.ok(ids.has(id), `missing id ${id}`);
    assert.equal(ids.size, [...html.matchAll(/ id="([^"]+)"/g)].length, 'duplicate ids');
  }
});

test('images are sized and described; icons are vendored SVG files', () => {
  for (const html of Object.values(pages)) {
    for (const [img] of html.matchAll(/<img [^>]+>/g)) {
      assert.match(img, / alt="[^"]{12,}"/, img);
      assert.match(img, / width="\d+" height="\d+"/, img);
    }
    assert.ok(!/[\u2196-\u2199\u2713\u2715\u2717\u{1F300}-\u{1FAFF}]/u.test(html), 'no arrow, tick or emoji glyphs standing in for icons');
    assert.ok(!/https?:\/\/(fonts\.|cdn\.|unpkg|jsdelivr)/.test(html), 'no third-party runtime requests');
  }
  for (const name of ['linux', 'windows', 'apple', 'freebsd', 'docker', 'telegram', 'github', 'openai'])
    assert.ok(readdirSync(join(root, 'src/icons/brand')).includes(`${name}.svg`), name);
});

test('crawler and generative-engine files are complete', () => {
  assert.match(read('robots.txt'), /Allow: \/\n[\s\S]*Sitemap: https:\/\/acagent\.axtn\.net\/sitemap\.xml/);
  const sitemap = read('sitemap.xml');
  assert.equal(sitemap.match(/<loc>/g).length, 2);
  assert.equal(sitemap.match(/hreflang=/g).length, 6);
  const llms = read('llms.txt');
  assert.match(llms, /^# ACAgent\n\n> /);
  for (const link of [`${site}/en/`, `${site}/llms-full.txt`, 'https://docs.axtn.net/acagent', 'https://github.com/AxT-Team/ACAgent', 'https://github.com/AxT-Team/acagent-plugins-store']) assert.ok(llms.includes(link), link);
  const full = read('llms-full.txt');
  for (const t of [en, zh]) for (const item of t.faq.items) assert.ok(full.includes(item.q) && full.includes(item.a));
  assert.ok(full.includes('docker run') && full.includes('install.ps1'));
});

test('preview builds are not indexable', () => {
  execFileSync(process.execPath, [join(root, 'build.mjs')], { env: { ...process.env, PREVIEW: '1' }, stdio: 'ignore' });
  assert.ok(read('index.html').includes('content="noindex, nofollow"'));
  assert.equal(read('robots.txt'), 'User-agent: *\nDisallow: /\n');
  execFileSync(process.execPath, [join(root, 'build.mjs')], { env: { ...process.env, SITE_URL: site, PREVIEW: '' }, stdio: 'ignore' });
});

test('server serves routes with security headers', async (t) => {
  const child = spawn(process.execPath, [join(root, 'server.mjs')], { env: { ...process.env, PORT: '0', PREVIEW: '' }, stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => child.kill());
  const port = await new Promise((resolve) => child.stdout.on('data', (d) => { const m = String(d).match(/:(\d+)\s*$/); if (m) resolve(m[1]); }));
  const get = (path, init) => fetch(`http://127.0.0.1:${port}${path}`, { redirect: 'manual', ...init });

  const home = await get('/');
  assert.equal(home.status, 200);
  assert.match(home.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal(home.headers.get('x-content-type-options'), 'nosniff');
  assert.match(await home.text(), /<html lang="zh-CN"/);
  assert.match(await (await get('/en/')).text(), /<html lang="en"/);
  assert.equal((await get('/en')).status, 308);
  const missing = await get('/nope');
  assert.equal(missing.status, 404);
  assert.match(await missing.text(), /404/);
  assert.equal((await get('/..%2f..%2fpackage.json')).status, 403);
  assert.equal((await get('/', { method: 'POST' })).status, 405);
  assert.match((await get('/llms.txt')).headers.get('content-type'), /text\/plain/);
  const css = pages.en.match(/\/assets\/styles\.[0-9a-f]{10}\.css/)[0];
  assert.match((await get(css)).headers.get('cache-control'), /immutable/);
});
