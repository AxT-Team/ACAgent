// Builds the static site into dist/. No dependencies; needs Node.js 22+.
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import en from './src/content/en.mjs';
import zh from './src/content/zh.mjs';
import { page, notFound } from './src/render.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
const dist = join(root, 'dist');
const site = new URL(process.env.SITE_URL || 'https://acagent.axtn.net').origin;
if (!/^https?:/.test(site)) throw new Error('SITE_URL must be an HTTP(S) URL');
const preview = process.env.PREVIEW === '1';

const repo = 'https://github.com/AxT-Team/ACAgent';
const store = 'https://github.com/AxT-Team/acagent-plugins-store';
const docs = 'https://docs.axtn.net/acagent';
const org = 'https://axtn.net';
const locales = [zh, en];
const SHOTS = ['hero', 'host', 'monitors', 'status', 'plugins', 'architecture'];

await rm(dist, { recursive: true, force: true });
await mkdir(join(dist, 'en'), { recursive: true });
await cp(join(root, 'public'), dist, { recursive: true });
await mkdir(join(dist, 'assets/shots'), { recursive: true });
for (const locale of ['zh-CN', 'en-US'])
  for (const name of SHOTS)
    for (const mode of ['dark', 'light']) {
      const file = `${name}-${locale}-${mode}.webp`;
      await cp(resolve(root, '../docs/assets/screenshots', file), join(dist, 'assets/shots', file));
    }

// Content-hashed CSS and JS so they can be cached forever.
const emit = async (src, name, ext) => {
  const body = await readFile(join(root, 'src', src));
  const out = `${name}.${createHash('sha256').update(body).digest('hex').slice(0, 10)}.${ext}`;
  await writeFile(join(dist, 'assets', out), body);
  return out;
};
const cfg = {
  site, repo, store, docs, org, preview,
  year: new Date().getUTCFullYear(),
  css: await emit('styles.css', 'styles', 'css'),
  themeJs: await emit('theme.js', 'theme', 'js'),
  appJs: await emit('app.js', 'app', 'js'),
};

const plain = (s) => s.replace(/`/g, '');
const jsonLd = (t) => {
  const url = site + t.path;
  const featureList = [
    ...t.showcase.tabs.map((x) => `${x.title}: ${x.text}`),
    ...['uptime', 'alerts', 'live', 'buffer', 'deep', 'status', 'access'].map((k) => `${t.features[k].title}: ${t.features[k].text}`),
  ];
  return {
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'Organization', '@id': `${site}/#organization`, name: 'AxT-Team', url: org, sameAs: ['https://github.com/AxT-Team'] },
      { '@type': 'WebSite', '@id': `${site}/#website`, name: 'ACAgent', url: `${site}/`, inLanguage: ['zh-CN', 'en'], publisher: { '@id': `${site}/#organization` } },
      {
        '@type': 'WebPage', '@id': `${url}#webpage`, url, name: t.meta.title, description: t.meta.description, inLanguage: t.lang,
        isPartOf: { '@id': `${site}/#website` }, about: { '@id': `${site}/#software` },
        primaryImageOfPage: { '@type': 'ImageObject', url: `${site}/assets/og-${t.code}.png`, width: 1200, height: 630 },
      },
      {
        '@type': 'SoftwareApplication', '@id': `${site}/#software`, name: 'ACAgent', url: `${site}/`, description: t.meta.description,
        applicationCategory: 'DeveloperApplication', applicationSubCategory: 'Self-hosted server monitoring',
        operatingSystem: 'Linux, Windows, macOS, FreeBSD', softwareHelp: docs, downloadUrl: `${repo}/releases`,
        license: 'https://www.apache.org/licenses/LICENSE-2.0', isAccessibleForFree: true,
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
        author: { '@id': `${site}/#organization` }, publisher: { '@id': `${site}/#organization` },
        screenshot: SHOTS.slice(0, 5).map((n) => `${site}/assets/shots/${n}-${t.shots}-dark.webp`),
        featureList, sameAs: [repo],
      },
      { '@type': 'SoftwareSourceCode', '@id': `${site}/#source`, name: 'ACAgent', codeRepository: repo, programmingLanguage: ['Go', 'TypeScript'], license: 'https://www.apache.org/licenses/LICENSE-2.0', targetProduct: { '@id': `${site}/#software` } },
      {
        '@type': 'HowTo', '@id': `${url}#deploy`, name: plain(t.deploy.title.replace(/\n/g, ' ')), description: t.deploy.sub, inLanguage: t.lang,
        step: t.deploy.steps.map((s, i) => ({ '@type': 'HowToStep', position: i + 1, name: s.title, text: s.text, url: `${url}#deploy` })),
      },
      {
        '@type': 'FAQPage', '@id': `${url}#faq`, inLanguage: t.lang,
        mainEntity: t.faq.items.map((x) => ({ '@type': 'Question', name: x.q, acceptedAnswer: { '@type': 'Answer', text: x.a } })),
      },
    ],
  };
};

await writeFile(join(dist, 'index.html'), page(zh, cfg, en, jsonLd(zh)));
await writeFile(join(dist, 'en/index.html'), page(en, cfg, zh, jsonLd(en)));
await writeFile(join(dist, '404.html'), notFound(en, cfg, zh));

await writeFile(
  join(dist, 'robots.txt'),
  preview
    ? 'User-agent: *\nDisallow: /\n'
    : `# AI assistants and search crawlers are welcome. See /llms.txt for a short product reference.\nUser-agent: *\nAllow: /\n\nSitemap: ${site}/sitemap.xml\n`,
);
const today = new Date().toISOString().slice(0, 10);
await writeFile(
  join(dist, 'sitemap.xml'),
  `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${locales
  .map(
    (t) => `  <url>
    <loc>${site}${t.path}</loc>
    <lastmod>${today}</lastmod>
    <xhtml:link rel="alternate" hreflang="zh-CN" href="${site}/"/>
    <xhtml:link rel="alternate" hreflang="en" href="${site}/en/"/>
    <xhtml:link rel="alternate" hreflang="x-default" href="${site}/en/"/>
  </url>`,
  )
  .join('\n')}
</urlset>
`,
);

// llms.txt (https://llmstxt.org): a short, citable reference for generative engines.
const t = en;
const bullets = (items) => items.map((x) => `- ${plain(x)}`).join('\n');
await writeFile(
  join(dist, 'llms.txt'),
  `# ACAgent

> ${t.meta.description}

ACAgent is built by AxT-Team and licensed under Apache-2.0. It is self-hosted software: there is no hosted SaaS plan and no pricing. Screenshots on the website show example data.

## Key facts
${bullets(t.pillars.items.map((x) => `${x.title}: ${x.text}`))}
${bullets(t.architecture.items.map((x) => `${x.title}: ${x.text}`))}

## What the agent never does
${bullets(t.security.never)}

## Pages
- [ACAgent website (English)](${site}/en/): product overview, security model, plugins, deployment and FAQ
- [ACAgent 官网（简体中文）](${site}/): the same content in Simplified Chinese
- [Full product reference](${site}/llms-full.txt): every feature, deployment command and FAQ answer as plain text

## Documentation and source
- [Documentation](${docs})
- [Source code and releases](${repo})
- [Deployment guide](${repo}/blob/main/docs/DEPLOY.md)
- [Security model](${repo}/blob/main/docs/SECURITY.md)
- [Architecture](${repo}/blob/main/docs/ARCHITECTURE.md)
- [Plugin guide](${repo}/blob/main/docs/PLUGINS.md)
- [Plugin store](${store})
`,
);

const full = (t) => `# ${t.meta.title}

${t.meta.description}

## ${t.pillars.title.replace(/\n/g, ' ')}
${bullets(t.pillars.items.map((x) => `${x.title}: ${x.text}`))}

## ${t.showcase.title.replace(/\n/g, ' ')}
${bullets(t.showcase.tabs.map((x) => `${x.title}: ${x.text}`))}

## ${t.features.title.replace(/\n/g, ' ')}
${bullets(['uptime', 'alerts', 'live', 'buffer', 'deep', 'status', 'access'].map((k) => `${t.features[k].title}: ${t.features[k].text}`))}

## ${t.security.title.replace(/\n/g, ' ')}
${t.security.sub}

### ${t.security.neverTitle}
${bullets(t.security.never)}

### ${t.security.alwaysTitle}
${bullets(t.security.always)}

## ${t.architecture.title.replace(/\n/g, ' ')}
${t.architecture.sub}
${bullets(t.architecture.items.map((x) => `${x.title}: ${x.text}`))}

## ${t.plugins.title.replace(/\n/g, ' ')}
${t.plugins.sub}
${bullets([...t.plugins.items.map((x) => `${x.name} (${x.title}): ${x.text}`), `${t.plugins.third.title}: ${t.plugins.third.text}`])}

${t.plugins.caution}

## ${t.deploy.title.replace(/\n/g, ' ')}
${t.deploy.steps
  .map(
    (s, i) => `### ${i + 1}. ${s.title}
${s.text}
${(s.tabs || []).map((tab) => `\n${tab.label}:\n\n\`\`\`${tab.lang}\n${tab.code}\n\`\`\``).join('\n')}`,
  )
  .join('\n\n')}

${t.deploy.tls}

## ${t.faq.title.replace(/\n/g, ' ')}
${t.faq.items.map((x) => `### ${x.q}\n${x.a}`).join('\n\n')}
`;
await writeFile(
  join(dist, 'llms-full.txt'),
  `${full(en)}\n---\n\n${full(zh)}\n---\n\nSources: ${repo} · ${store} · ${docs}\n`,
);

await writeFile(
  join(dist, 'site.webmanifest'),
  JSON.stringify({
    name: 'ACAgent', short_name: 'ACAgent', description: en.meta.description, start_url: '/', display: 'browser',
    background_color: '#08090a', theme_color: '#08090a',
    icons: [{ src: '/favicon.svg', sizes: 'any', type: 'image/svg+xml' }, { src: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
  }),
);
console.log(`Built ${dist} for ${preview ? 'preview (noindex)' : site}`);
