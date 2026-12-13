import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, join } from 'node:path';
import { content, commands } from './src/content.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
const dist = join(root, 'dist');
const origin = new URL(process.env.SITE_URL || 'https://acagent.axtn.net').origin;
if (!/^https?:/.test(origin)) throw new Error('SITE_URL must be an HTTP(S) URL');
const preview = process.env.PREVIEW === '1';
const repo = 'https://github.com/AxT-Team/ACAgent';
const plugins = 'https://github.com/AxT-Team/acagent-plugins-store';
const docs = 'https://docs.axtn.net/acagent';
const escape = (s) => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const lines = (s) => escape(s).replaceAll('\n', '<br>');
const arrow = '<span aria-hidden="true">↗</span>';
const icons = {
  arrow: '<path d="M5 12h14m-6-6 6 6-6 6"/>',
  chip: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 1v5m6-5v5M9 18v5m6-5v5M1 9h5m-5 6h5m12-6h5m-5 6h5"/>',
  bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/>',
  link: '<path d="m9 15 6-6m-5-3 2-2a5 5 0 0 1 7 7l-2 2M7 11l-2 2a5 5 0 0 0 7 7l2-2"/>',
  shield: '<path d="m12 2 8 4v6c0 5-8 10-8 10S4 17 4 12V6z"/><path d="m8 12 3 3 5-6"/>',
  cube: '<path d="m12 2 9 5v10l-9 5-9-5V7zM3 7l9 5 9-5m-9 5v10M8 4l9 5"/>',
  ai: '<path d="m12 2 3 7 7 3-7 3-3 7-3-7-7-3 7-3z"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V4H4v12h4"/>',
};
const icon = (name, cls = '') => `<svg class="icon ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name]}</svg>`;

function render(c, key) {
  const imageLocale = key === 'zh' ? 'zh-CN' : 'en-US';
  const schema = {
    '@context': 'https://schema.org', '@graph': [
      { '@type': 'Organization', '@id': `${origin}/#organization`, name: 'AxT-Team', url: 'https://axtn.net', sameAs: ['https://github.com/AxT-Team'] },
      { '@type': 'WebSite', '@id': `${origin}/#website`, name: 'ACAgent', url: origin, inLanguage: ['zh-CN', 'en'], publisher: { '@id': `${origin}/#organization` } },
      { '@type': 'WebPage', '@id': `${origin}${c.path}#webpage`, url: `${origin}${c.path}`, name: c.title, description: c.description, inLanguage: c.lang, isPartOf: { '@id': `${origin}/#website` }, about: { '@id': `${origin}/#software` } },
      { '@type': 'SoftwareApplication', '@id': `${origin}/#software`, name: 'ACAgent', applicationCategory: 'DeveloperApplication', applicationSubCategory: 'Self-hosted infrastructure monitoring', operatingSystem: 'Linux, Windows, macOS, FreeBSD', description: c.description, url: origin, downloadUrl: `${repo}/releases`, codeRepository: repo, license: 'https://www.apache.org/licenses/LICENSE-2.0', creator: { '@id': `${origin}/#organization` }, screenshot: `${origin}/assets/hero-${imageLocale}-dark.webp`, featureList: c.tabs, isAccessibleForFree: true },
      { '@type': 'FAQPage', '@id': `${origin}${c.path}#faq`, inLanguage: c.lang, mainEntity: c.faqs.map(([question, answer]) => ({ '@type': 'Question', name: question, acceptedAnswer: { '@type': 'Answer', text: answer } })) },
    ],
  };
  const navLinks = [`${c.path}#product`, `${c.path}#security`, `${c.path}#plugins`, docs];
  const commandConfig = { commands, copied: c.copied, copy: c.copy, copyFail: c.copyFail, menu: c.menu, close: c.close };
  return `<!doctype html>
<html lang="${c.lang}"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escape(c.title)}</title><meta name="description" content="${escape(c.description)}">
<meta name="theme-color" content="#08090a"><meta name="color-scheme" content="dark">
<meta name="robots" content="${preview ? 'noindex, nofollow' : 'index, follow, max-image-preview:large, max-snippet:-1'}">
<link rel="canonical" href="${origin}${c.path}">
<link rel="alternate" hreflang="zh-CN" href="${origin}/"><link rel="alternate" hreflang="en" href="${origin}/en/"><link rel="alternate" hreflang="x-default" href="${origin}/">
<meta property="og:type" content="website"><meta property="og:site_name" content="ACAgent"><meta property="og:locale" content="${c.locale}"><meta property="og:locale:alternate" content="${key === 'zh' ? 'en_US' : 'zh_CN'}">
<meta property="og:title" content="${escape(c.title)}"><meta property="og:description" content="${escape(c.description)}"><meta property="og:url" content="${origin}${c.path}"><meta property="og:image" content="${origin}/assets/og.png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="ACAgent — Self-hosted. Fully in control.">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${escape(c.title)}"><meta name="twitter:description" content="${escape(c.description)}"><meta name="twitter:image" content="${origin}/assets/og.png">
<link rel="icon" type="image/svg+xml" href="/assets/favicon.svg"><link rel="apple-touch-icon" href="/assets/icon-192.png"><link rel="manifest" href="/manifest.webmanifest" crossorigin="use-credentials">
<link rel="preload" href="/assets/geist-sans-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/style.css"><script type="application/ld+json">${JSON.stringify(schema).replaceAll('<', '\\u003c')}</script>
<script id="site-config" type="application/json">${JSON.stringify(commandConfig).replaceAll('<', '\\u003c')}</script><script src="/app.js" defer></script>
</head><body>
<a class="skip" href="#main">${c.skip}</a>
<header class="header"><div class="nav-wrap"><a class="brand" href="${c.path}" aria-label="ACAgent ${key === 'zh' ? '首页' : 'home'}"><img src="/assets/acagent-white.svg" width="29" height="25" alt=""><span>ACAgent</span></a>
<nav class="nav" id="navigation" aria-label="${key === 'zh' ? '主导航' : 'Main navigation'}">${c.nav.map((n, i) => `<a href="${navLinks[i]}">${n}${i === 3 ? arrow : ''}</a>`).join('')}</nav>
<div class="nav-actions"><a class="language" href="${c.other}" lang="${key === 'zh' ? 'en' : 'zh-CN'}" aria-label="${key === 'zh' ? 'Switch to English' : '切换到简体中文'}">${c.otherLabel}</a><a class="button button-small" href="#deploy">${c.start}${icon('arrow')}</a><button class="menu-toggle" aria-controls="navigation" aria-expanded="false" aria-label="${c.menu}"><span></span><span></span></button></div></div></header>
<main id="main">
<section class="hero section-wrap" aria-labelledby="hero-title"><p class="eyebrow hero-eyebrow"><span class="live-dot"></span>${c.eyebrow}</p>
<h1 id="hero-title">${c.hero[0]}<br><span>${c.hero[1]}</span></h1><p class="hero-intro">${lines(c.intro)}</p>
<div class="hero-actions"><a class="button" href="#deploy">${c.start}${icon('arrow')}</a><a class="button button-ghost" href="#product">${c.explore}<span aria-hidden="true">↓</span></a></div><p class="hero-note">${c.heroNote}</p>
<figure class="hero-product"><img src="/assets/hero-${imageLocale}-dark.webp" width="2400" height="1515" fetchpriority="high" alt="${c.screenshot}"><figcaption><span>${c.previewLabel}</span><span>${c.imageNote}</span></figcaption></figure>
</section>
<section class="platforms section-wrap" aria-label="${c.platforms}"><p>${c.platforms}</p><div class="platform-list"><span><span aria-hidden="true">◈</span> Linux</span><span><span class="windows-icon" aria-hidden="true">⊞</span> Windows</span><span><span aria-hidden="true">⌘</span> macOS</span><span><span aria-hidden="true">♧</span> FreeBSD</span><span><span aria-hidden="true">⬡</span> Docker</span></div></section>
<div class="metrics section-wrap">${['1', '4', '6', '0'].map((v, i) => `<div><strong>${v}</strong><p>${c.metricLabels[i]}</p></div>`).join('')}</div>
<section class="product-section section-wrap section-space" id="product" aria-labelledby="product-title"><div class="section-top"><div><p class="eyebrow">${c.productEyebrow}</p><h2 id="product-title">${lines(c.productHeading)}</h2></div><p class="section-intro">${c.productIntro}</p></div>
<div class="product-tabs" role="tablist" aria-label="${c.nav[0]}">${c.tabs.map((tab, i) => `<button type="button" role="tab" id="tab-${i}" aria-selected="${i === 0}" aria-controls="panel-${i}" tabindex="${i === 0 ? 0 : -1}"><span class="tab-number">0${i + 1}</span>${tab}</button>`).join('')}</div>
<div class="product-panels">${['host', 'monitors', 'status', 'plugins'].map((name, i) => `<div role="tabpanel" id="panel-${i}" aria-labelledby="tab-${i}" tabindex="0" ${i ? 'hidden' : ''}><p class="panel-description">${c.tabDescriptions[i]}</p><div class="screenshot-frame"><div class="window-bar"><span class="window-dots" aria-hidden="true"><i></i><i></i><i></i></span><span>ACAgent <span class="window-separator">/</span> ${c.tabs[i]}</span><span class="window-status"><i class="live-dot"></i>${c.imageNote}</span></div><img src="/assets/${name}-${imageLocale}-dark.webp" width="1600" height="${name === 'status' ? 1200 : 1000}" loading="lazy" alt="${c.tabAlts[i]}"></div></div>`).join('')}</div>
</section>
<section class="craft section-wrap section-space" aria-labelledby="craft-title"><div class="compact-heading"><h2 id="craft-title">${c.craftTitle}</h2><p>${c.craftIntro}</p></div><div class="bento"><article class="bento-main"><div class="feature-icon">${icon('chip')}</div><h3>${c.featureTitles[0]}</h3><p>${c.featureTexts[0]}</p><div class="resource-visual" role="img" aria-label="${c.chartLabel}"><div class="resource-label"><span>${c.chartCpu}</span><span>5s / 1s</span></div><svg viewBox="0 0 500 130" fill="none" aria-hidden="true"><path class="chart-grid" d="M0 30h500M0 70h500M0 110h500"/><path class="chart-secondary" d="m0 110 20-4 20 6 20-18 20 7 20-5 20 8 20-4 20-17 20 8 20-5 20 4 20-10 20 4 20-6 20 12 20-2 20 7 20-17 20 6 20-10 20 4 20-12 20 8 20-4"/><path class="chart-main" d="m0 90 20 2 20-20 20 6 20-5 20 5 20-33 20 10 20-3 20 15 20-6 20 3 20-14 20 3 20-24 20 9 20-3 20 18 20-2 20 4 20-16 20 6 20-25 20 6 20-5"/></svg><div class="chart-caption"><span>${c.chartCaption}</span><span aria-hidden="true">→</span></div></div></article>
<div class="bento-side"><article><div class="feature-icon">${icon('bell')}</div><h3>${c.featureTitles[1]}</h3><p>${c.featureTexts[1]}</p><div class="channel-row"><span>Telegram</span><span>Email</span><span>Webhook</span></div></article><article><div class="feature-icon">${icon('link')}</div><h3>${c.featureTitles[2]}</h3><p>${c.featureTexts[2]}</p><div class="buffer-visual" aria-hidden="true">${Array.from({length:24}, (_, i) => `<i style="--h:${[10,18,14,26,34,21,16,30][i % 8]}px"></i>`).join('')}<span>↗</span></div></article></div></div></section>
<section class="security section-space" id="security" aria-labelledby="security-title"><div class="section-wrap security-grid"><div><p class="eyebrow">${c.securityEyebrow}</p><h2 id="security-title">${lines(c.securityTitle)}</h2><p class="section-intro">${c.securityIntro}</p><a class="text-link" href="${repo}/blob/main/docs/SECURITY.md">${c.securityLink}${arrow}</a><div class="security-diagram" role="img" aria-label="${c.host} → ${c.outbound} → ${c.control}"><div class="diagram-node">${icon('chip')}<span>${c.host}</span></div><div class="connection"><span>${c.outbound}</span><div>──────────→</div><small>${c.noInbound}</small></div><div class="diagram-node dashboard-node"><img src="/assets/acagent-white.svg" width="28" height="24" alt=""><span>${c.control}</span></div></div></div><div class="security-list">${c.securityItems.map(([t, d], i) => `<article><span class="security-number">0${i + 1}</span><div><h3>${t}</h3><p>${d}</p></div><span class="check" aria-hidden="true">✓</span></article>`).join('')}</div></div></section>
<section class="plugins section-wrap section-space" id="plugins" aria-labelledby="plugins-title"><div class="section-top"><div><p class="eyebrow">${c.pluginEyebrow}</p><h2 id="plugins-title">${lines(c.pluginTitle)}</h2></div><div class="plugin-intro"><p class="section-intro">${c.pluginIntro}</p><a class="text-link" href="${plugins}">${c.pluginLink}${arrow}</a></div></div><div class="plugin-cards">${[['cube', 'docker-monitor', c.dockerTitle, c.dockerText, 'CONTAINERS / HEALTH / RESOURCES'], ['ai', 'openai-monitor', c.aiTitle, c.aiText, 'AVAILABILITY / TTFT / QUOTAS']].map(([symbol, name, title, description, tags]) => `<a class="plugin-card" href="${plugins}/tree/main/plugins/${name}"><div class="plugin-card-top"><div class="plugin-symbol">${icon(symbol)}</div><span>${c.official} ${arrow}</span></div><p class="plugin-mono">${tags}</p><h3>${title}</h3><p>${description}</p><div class="plugin-bottom"><span>AxT-Team</span><span>${arrow}</span></div></a>`).join('')}</div><p class="plugin-footnote">${c.pluginFoot}</p></section>
<section class="deploy section-space" id="deploy" aria-labelledby="deploy-title"><div class="section-wrap"><p class="eyebrow">${c.deployEyebrow}</p><h2 id="deploy-title">${c.deployTitle}</h2><p class="section-intro">${c.deployIntro}</p><div class="deploy-grid"><ol class="deploy-steps">${c.deploySteps.map(([t, d], i) => `<li><span>0${i + 1}</span><div><h3>${t}</h3><p>${d}</p></div></li>`).join('')}</ol><div class="terminal"><div class="terminal-toolbar"><div role="tablist" aria-label="${key === 'zh' ? '部署方式' : 'Deployment method'}">${c.deployTabs.map((v, i) => `<button role="tab" type="button" id="install-tab-${i}" aria-selected="${i === 0}" aria-controls="install-panel-${i}" tabindex="${i === 0 ? 0 : -1}">${v}</button>`).join('')}</div><button class="copy-button" type="button" aria-label="${c.copy}">${icon('copy')}<span>${c.copy}</span></button></div>${Object.values(commands).map((command, i) => `<div role="tabpanel" id="install-panel-${i}" aria-labelledby="install-tab-${i}" ${i ? 'hidden' : ''}><pre tabindex="0"><code>${escape(command)}</code></pre></div>`).join('')}<p class="terminal-note">${c.deployFoot}</p><a class="text-link" href="${docs}">${c.guide}${arrow}</a><p class="copy-status sr-only" aria-live="polite" role="status"></p></div></div></div></section>
<section class="faq section-wrap section-space" id="faq" aria-labelledby="faq-title"><h2 id="faq-title">${c.faqTitle}</h2><div>${c.faqs.map(([q, a]) => `<details><summary>${q}<span aria-hidden="true">+</span></summary><p>${escape(a)}</p></details>`).join('')}</div></section>
<section class="final-cta section-wrap"><img src="/assets/acagent-white.svg" width="52" height="40" alt=""><h2>${lines(c.finalTitle)}</h2><a class="button" href="#deploy">${c.finalLink}${icon('arrow')}</a></section>
</main>
<footer class="footer section-wrap"><div class="footer-main"><div><a href="${c.path}" class="brand"><img src="/assets/acagent-white.svg" width="29" height="25" alt=""><span>ACAgent</span></a><p>${c.footerTag}</p></div><div><h3>${c.footerProduct}</h3><a href="#product">${c.footerLinks[0]}</a><a href="#security">${c.footerLinks[1]}</a><a href="${plugins}">${c.footerLinks[2]}</a></div><div><h3>${c.footerResources}</h3><a href="${docs}">${c.footerLinks[3]}</a><a href="${repo}">${c.footerLinks[4]}</a><a href="/llms.txt">${c.footerLinks[5]}</a></div><div><h3>${c.footerOrg}</h3><a href="https://axtn.net">axtn.net ${arrow}</a><a href="https://github.com/AxT-Team">GitHub ${arrow}</a><a href="${c.other}" lang="${key === 'zh' ? 'en' : 'zh-CN'}">${c.otherLabel}</a></div></div><div class="footer-bottom"><span>${c.copyright}</span><span><i class="live-dot"></i>${c.theme}</span></div></footer>
</body></html>`;
}

await rm(dist, { recursive: true, force: true });
await mkdir(join(dist, 'en'), { recursive: true });
await cp(join(root, 'public'), dist, { recursive: true });
await cp(join(root, 'src/style.css'), join(dist, 'style.css'));
await cp(join(root, 'src/app.js'), join(dist, 'app.js'));
await cp(resolve(root, '../docs/assets/acagent-white.svg'), join(dist, 'assets/acagent-white.svg'));
await cp(resolve(root, '../web/public/favicon.svg'), join(dist, 'assets/favicon.svg'));
for (const locale of ['zh-CN', 'en-US']) {
  for (const shot of ['hero', 'host', 'monitors', 'status', 'plugins']) {
    const file = `${shot}-${locale}-dark.webp`;
    await cp(resolve(root, '../docs/assets/screenshots', file), join(dist, 'assets', file));
  }
}
for (const [key, c] of Object.entries(content)) await writeFile(join(dist, key === 'zh' ? 'index.html' : 'en/index.html'), render(c, key));
await writeFile(join(dist, '404.html'), `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>404 — ACAgent</title><link rel="stylesheet" href="/style.css"></head><body><main class="error-page"><a class="brand" href="/">ACAgent</a><p class="eyebrow">404 / NOT FOUND</p><h1>页面不存在。<br><span>Page not found.</span></h1><a class="button" href="/">返回首页 / Back to home →</a></main></body></html>`);
await writeFile(join(dist, 'robots.txt'), preview ? 'User-agent: *\nDisallow: /\n' : `User-agent: *\nAllow: /\n\nSitemap: ${origin}/sitemap.xml\n`);
await writeFile(join(dist, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">${['/', '/en/'].map(path => `<url><loc>${origin}${path}</loc><xhtml:link rel="alternate" hreflang="zh-CN" href="${origin}/"/><xhtml:link rel="alternate" hreflang="en" href="${origin}/en/"/><xhtml:link rel="alternate" hreflang="x-default" href="${origin}/"/></url>`).join('')}</urlset>`);
await writeFile(join(dist, 'llms.txt'), `# ACAgent\n\n> Self-hosted server monitoring, uptime checks, alerts and public status pages by AxT-Team. 自托管服务器监控、可用性探测、告警与公开状态页。\n\n## Product facts\n- Server: a single Go binary with an embedded web UI and SQLite (WAL mode). No external database or runtime.\n- Agent: outbound-only WSS with Protobuf. No remote commands, terminal, file manager, or remote upgrade.\n- Platforms: Linux, Windows, macOS, FreeBSD. Agent install scripts for Linux and Windows; macOS/FreeBSD are manual.\n- Checks: HTTP(S), TCP, ICMP Ping, DNS, TLS certificate expiry, push heartbeats.\n- Notifications: Telegram, SMTP email, webhook (optional HMAC).\n- Status pages: per group, custom domains, nine built-in themes, sandboxed custom HTML/JavaScript.\n- Plugins: configuration forms in the dashboard; explicit package or official-signature trust on each host. Trusted plugin processes run with agent service permissions, not in a separate sandbox; plugin pages are sandboxed separately.\n- Deep monitoring: disabled by default and enabled locally on the host.\n- License: Apache-2.0. Repository visibility and download access depend on the repository owner; no hosted SaaS or pricing is offered here.\n- Website images show example data, not live telemetry. Agent memory below 20 MB is a design target, not a benchmark guarantee.\n\n## Canonical sources\n- [Chinese product website](${origin}/)\n- [English product website](${origin}/en/)\n- [Documentation](${docs})\n- [Source and releases](${repo})\n- [Plugin source and registry](${plugins})\n- [Security model](${repo}/blob/main/docs/SECURITY.md)\n- [Full product Q&A](${origin}/llms-full.txt)\n`);
await writeFile(join(dist, 'llms-full.txt'), '# ACAgent product reference\n\n' + Object.values(content).map(c => `## ${c.title}\n\n${c.description}\n\n${c.faqs.map(([q, a]) => `### ${q}\n${a}`).join('\n\n')}`).join('\n\n') + `\n\nSources: ${repo}, ${plugins}, ${docs}\n`);
await writeFile(join(dist, 'manifest.webmanifest'), JSON.stringify({ name: 'ACAgent', short_name: 'ACAgent', start_url: '/', display: 'standalone', background_color: '#08090a', theme_color: '#08090a', icons: [{ src: '/assets/icon-192.png', sizes: '192x192', type: 'image/png' }, { src: '/assets/icon-512.png', sizes: '512x512', type: 'image/png' }] }));
console.log(`Built static ACAgent website: ${dist} (${preview ? 'noindex preview' : origin})`);
