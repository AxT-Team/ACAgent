import { readFileSync } from 'node:fs';

const here = new URL('.', import.meta.url);
const read = (p) => readFileSync(new URL(p, here), 'utf8');

export const esc = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const lines = (s) => esc(s).replace(/\n/g, '<br>');
const rich = (s) => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>');

const svgInner = (raw) =>
  raw
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<title>[\s\S]*?<\/title>/g, '')
    .replace(/^[\s\S]*?<svg[^>]*>/, '')
    .replace(/<\/svg>\s*$/, '')
    .replace(/\s*\n\s*/g, '')
    .trim();
const cache = new Map();
const inner = (dir, name) => {
  const key = `${dir}/${name}`;
  if (!cache.has(key)) cache.set(key, svgInner(read(`icons/${dir}/${name}.svg`)));
  return cache.get(key);
};
/** Lucide UI icon (ISC). */
export const icon = (name, cls = '') =>
  `<svg class="i${cls ? ' ' + cls : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${inner('ui', name)}</svg>`;
/** Official brand mark from Simple Icons (CC0). */
export const brand = (name, cls = '') =>
  `<svg class="b${cls ? ' ' + cls : ''}" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">${inner('brand', name)}</svg>`;

export const logoMark = (cls = 'mark') =>
  `<svg class="${cls}" viewBox="20 51 281 200" fill="currentColor" aria-hidden="true" focusable="false"><path d="M26 181.5 97.5 72.5C104 62.5 114.5 57 127 57H236L216.5 86.5C212 93.2 206.5 96.5 198 96.5H145C135.5 96.5 129 100.5 123.5 109L82 172C78 178.2 72.3 181.5 64.5 181.5Z"/><path d="M98 168.5 106 157H136.5L141.5 165 166.2 114.5 184.5 157H216L208 168.5H176.5L165 141.8 141.5 189 129 168.5Z"/><path d="M74 245 93.5 215.7C98 209 104.5 206.5 112 206.5H181C190.1 206.5 196.4 202.7 202.2 194L242.4 132.2C247.5 124.4 254.5 120.7 263 120.7H285C292.8 120.7 297.4 127.3 293.2 134L230 229.5C222.8 240.5 214 245 201.5 245Z"/></svg>`;

const PLATFORMS = [
  ['linux', 'Linux'],
  ['windows', 'Windows'],
  ['apple', 'macOS'],
  ['freebsd', 'FreeBSD'],
  ['docker', 'Docker'],
];
const THEME_SWATCHES = ['#3b82f6', '#38bdf8', '#4ade80', '#fb923c', '#c084fc', '#fb7185', '#f59e0b', '#22c55e', '#818cf8'];

// Deterministic pseudo-random so builds are reproducible.
const rng = (seed) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
const ticks = (seed, n, downAt = [], warn = true) => {
  const r = rng(seed);
  let out = '';
  for (let i = 0; i < n; i++) {
    const s = downAt.includes(i) ? 'down' : warn && r() > 0.965 ? 'warn' : 'up';
    out += `<i class="t-${s}"></i>`;
  }
  return `<span class="ticks" aria-hidden="true">${out}</span>`;
};

const highlight = (code) =>
  code
    .split('\n')
    .map((line) => {
      const cut = line.search(/(^|\s)#\s/);
      const body = cut >= 0 ? line.slice(0, cut) : line;
      const comment = cut >= 0 ? line.slice(cut) : '';
      let h = esc(body)
        .replace(/(&#39;|')([^']*)(&#39;|')/g, '<span class="tk-s">\'$2\'</span>')
        .replace(/(^|\s)(--?[A-Za-z][\w-]*)/g, '$1<span class="tk-f">$2</span>')
        .replace(/^(\s*)(sudo |&amp; )?([a-z][\w-]*)/, '$1$2<span class="tk-c">$3</span>')
        .replace(/(\\|`)$/, '<span class="tk-d">$1</span>');
      if (comment) h += `<span class="tk-d">${esc(comment)}</span>`;
      return h;
    })
    .join('\n');

const codeBlock = (t, tabs, group) => {
  const many = tabs.length > 1;
  const head = many
    ? `<div class="code-tabs" role="tablist" aria-label="${esc(group)}">${tabs
        .map(
          (tab, i) =>
            `<button type="button" role="tab" id="${group}-tab-${i}" aria-controls="${group}-panel-${i}" aria-selected="${i === 0}" tabindex="${i === 0 ? 0 : -1}">${esc(tab.label)}</button>`,
        )
        .join('')}</div>`
    : `<div class="code-tabs"><span class="code-label">${esc(tabs[0].label)}</span></div>`;
  return `<div class="code" data-tabs>
  <div class="code-head">${head}<button type="button" class="copy" data-copy aria-label="${esc(t.a11y.copy)}" data-copied="${esc(t.a11y.copied)}">${icon('copy')}${icon('check')}<span>${esc(t.a11y.copy)}</span></button></div>
  ${tabs
    .map(
      (tab, i) =>
        `<div class="code-panel" role="tabpanel" id="${group}-panel-${i}" aria-labelledby="${group}-tab-${i}"${i ? ' hidden' : ''} tabindex="0"><pre><code data-lang="${tab.lang}">${highlight(tab.code)}</code></pre></div>`,
    )
    .join('\n  ')}
</div>`;
};

const shot = (name, t, alt, { eager = false, w = 2400, h = 1500 } = {}) => {
  const src = (mode) => `/assets/shots/${name}-${t.shots}-${mode}.webp`;
  return `<img class="only-dark" src="${src('dark')}" alt="${esc(alt)}" width="${w}" height="${h}" ${eager ? 'fetchpriority="high" decoding="async"' : 'loading="lazy" decoding="async"'}>
<img class="only-light" src="${src('light')}" alt="${esc(alt)}" width="${w}" height="${h}" loading="lazy" decoding="async">`;
};

// A browser window drawn in HTML around a raw capture of the product UI.
const windowFrame = (name, t, alt, { eager = false, path = '' } = {}) => `<div class="window">
  <div class="window-bar" aria-hidden="true"><span class="window-dots"><i></i><i></i><i></i></span><span class="window-url">${icon('lock')}${esc(t.showcase.url + path)}</span></div>
  ${shot(name, t, alt, { eager })}
</div>`;

const sectionHead = (s, { center = false, id } = {}) => `<header class="section-head${center ? ' center' : ''}" data-reveal>
  <p class="eyebrow">${esc(s.eyebrow)}</p>
  <h2${id ? ` id="${id}"` : ''}>${lines(s.title)}</h2>
  ${s.sub ? `<p class="lede">${esc(s.sub)}</p>` : ''}
</header>`;

const sparkPath = () => {
  const r = rng(7);
  let v = 38;
  const pts = [];
  for (let i = 0; i <= 40; i++) {
    v = Math.max(12, Math.min(88, v + (r() - 0.48) * 22));
    pts.push(v);
  }
  return pts;
};

function header(t, cfg, other, base = '') {
  const links = [
    ['#product', t.nav.product],
    ['#security', t.nav.security],
    ['#plugins', t.nav.plugins],
    ['#deploy', t.nav.deploy],
    ['#faq', t.nav.faq],
  ];
  return `<a class="skip" href="#main">${esc(t.a11y.skip)}</a>
<header class="nav" data-nav>
  <div class="nav-inner">
    <a class="brand" href="${t.path}" aria-label="${esc(t.a11y.home)}">${logoMark()}<span>ACAgent</span></a>
    <nav class="nav-links" aria-label="${esc(t.a11y.primaryNav)}">
      ${links.map(([h, l]) => `<a href="${base}${h}">${esc(l)}</a>`).join('\n      ')}
      <a href="${cfg.docs}" rel="noopener">${esc(t.nav.docs)}${icon('arrow-up-right', 'ext')}</a>
    </nav>
    <div class="nav-actions">
      <a class="icon-btn" href="${other.path}" hreflang="${other.lang}" lang="${other.lang}" aria-label="${esc(t.a11y.languageLabel)}" title="${esc(t.a11y.language)}">${icon('languages')}</a>
      <button class="icon-btn" type="button" data-theme-toggle aria-label="${esc(t.a11y.theme)}" title="${esc(t.a11y.theme)}">${icon('sun', 'only-dark')}${icon('moon', 'only-light')}</button>
      <a class="icon-btn" href="${cfg.repo}" rel="noopener" aria-label="GitHub" title="GitHub">${brand('github')}</a>
      <a class="btn btn-primary btn-sm nav-cta" href="${base}#deploy">${esc(t.nav.cta)}</a>
      <button class="icon-btn menu-btn" type="button" data-menu aria-expanded="false" aria-controls="mobile-menu" aria-label="${esc(t.a11y.menu)}" data-open-label="${esc(t.a11y.menu)}" data-close-label="${esc(t.a11y.closeMenu)}">${icon('menu', 'menu-open')}${icon('x', 'menu-close')}</button>
    </div>
  </div>
  <div class="mobile-menu" id="mobile-menu" hidden>
    <nav aria-label="${esc(t.a11y.primaryNav)}">
      ${links.map(([h, l]) => `<a href="${base}${h}">${esc(l)}</a>`).join('\n      ')}
      <a href="${cfg.docs}" rel="noopener">${esc(t.nav.docs)}${icon('arrow-up-right', 'ext')}</a>
      <a href="${cfg.repo}" rel="noopener">GitHub${icon('arrow-up-right', 'ext')}</a>
    </nav>
    <a class="btn btn-primary" href="${base}#deploy">${esc(t.nav.cta)}</a>
  </div>
</header>`;
}

function hero(t, cfg) {
  const h = t.hero;
  return `<section class="hero" aria-labelledby="hero-title">
  <div class="wrap hero-copy">
    <div class="hero-head">
      <a class="pill" href="${cfg.repo}" rel="noopener"><span class="pill-dot"></span>${esc(h.pill)}${icon('arrow-right')}</a>
      <h1 id="hero-title">${h.title.map((l) => `<span>${esc(l)}</span>`).join(' ')}</h1>
    </div>
    <div class="hero-side">
      <p class="hero-sub">${esc(h.sub)}</p>
      <div class="hero-actions">
        <a class="btn btn-primary btn-lg" href="#deploy">${esc(h.primary)}${icon('arrow-right')}</a>
        <a class="btn btn-ghost btn-lg" href="${cfg.repo}" rel="noopener">${brand('github')}${esc(h.secondary)}</a>
      </div>
      <div class="hero-cmd"><span class="prompt" aria-hidden="true">$</span><code>${esc(h.command)}</code><button type="button" class="copy copy-icon" data-copy="${esc(h.command)}" aria-label="${esc(t.a11y.copy)}" data-copied="${esc(t.a11y.copied)}">${icon('copy')}${icon('check')}</button></div>
    </div>
  </div>
  <div class="wrap">
    <div class="hero-stage" data-reveal>
      ${windowFrame('overview', t, h.alt, { eager: true })}
      <div class="phone">${shot('overview-mobile', t, h.altMobile, { eager: true, w: 780, h: 1600 })}</div>
    </div>
  </div>
</section>

<section class="platforms" aria-labelledby="platforms-title">
  <div class="wrap">
    <h2 class="platforms-label" id="platforms-title">${esc(t.platforms.label)}</h2>
    <ul class="platform-list">
      ${PLATFORMS.map(([b, n]) => `<li>${brand(b)}<span>${n}</span></li>`).join('\n      ')}
    </ul>
    <dl class="stats" data-reveal>
      ${t.stats.map((s) => `<div><dt>${esc(s.label)}</dt><dd>${esc(s.value)}</dd></div>`).join('\n      ')}
    </dl>
  </div>
</section>`;
}

function pillars(t) {
  const p = t.pillars;
  return `<section class="section" aria-labelledby="why-title">
  <div class="wrap">
    ${sectionHead(p, { id: 'why-title' })}
    <div class="pillars">
      ${p.items
        .map(
          (it) => `<article class="pillar" data-reveal>
        <span class="pillar-icon">${icon(it.icon)}</span>
        <h3>${esc(it.title)}</h3>
        <p>${esc(it.text)}</p>
      </article>`,
        )
        .join('\n      ')}
    </div>
  </div>
</section>`;
}

function showcase(t) {
  const s = t.showcase;
  return `<section class="section" id="product" aria-labelledby="product-title">
  <div class="wrap">
    ${sectionHead(s, { id: 'product-title' })}
    <div class="showcase" data-showcase data-reveal>
      <div class="showcase-tabs" role="tablist" aria-label="${esc(s.eyebrow)}">
        ${s.tabs
          .map(
            (tab, i) => `<button type="button" role="tab" id="shot-tab-${tab.id}" aria-controls="shot-panel-${tab.id}" aria-selected="${i === 0}" tabindex="${i === 0 ? 0 : -1}">
          <span class="showcase-tab-title">${icon(tab.icon)}${esc(tab.title)}</span>
          <span class="showcase-tab-text">${esc(tab.text)}</span>
          <span class="showcase-progress" aria-hidden="true"><i></i></span>
        </button>`,
          )
          .join('\n        ')}
      </div>
      <div class="showcase-stage">
        ${s.tabs
          .map(
            (tab, i) => `<figure class="showcase-panel" role="tabpanel" id="shot-panel-${tab.id}" aria-labelledby="shot-tab-${tab.id}"${i ? ' hidden' : ''}>
          ${windowFrame(tab.id, t, tab.alt, { path: { host: '/hosts', monitors: '/monitors', status: '/status', plugins: '/plugins' }[tab.id] })}
          <figcaption class="sr-only">${esc(tab.title)} — ${esc(tab.text)}</figcaption>
        </figure>`,
          )
          .join('\n        ')}
      </div>
    </div>
    <p class="fineprint">${esc(s.note)}</p>
  </div>
</section>`;
}

function features(t) {
  const f = t.features;
  const channelIcon = { telegram: brand('telegram'), mail: icon('mail'), webhook: icon('webhook') };
  const pts = sparkPath();
  const d = pts.map((v, i) => `${i ? 'L' : 'M'}${(i * 8).toFixed(0)} ${(100 - v).toFixed(1)}`).join(' ');
  const dots = ['s', 's', 's', 's', 'b', 'b', 'b', 'b', 's', 's', 's', 's'];
  return `<section class="section" aria-labelledby="features-title">
  <div class="wrap">
    ${sectionHead(f, { id: 'features-title' })}
    <div class="bento">
      <article class="card span-2" data-reveal>
        <div class="card-visual v-uptime" aria-hidden="true">
          <div class="mock-table">
            ${f.uptime.rows
              .map(
                (r, i) => `<div class="mock-row"><span class="dot dot-${r.state}"></span><span class="mock-name">${esc(r.name)}</span><span class="tag">${esc(r.type)}</span>${ticks(11 + i * 7, 34, r.state === 'down' ? [30, 31, 32, 33] : [])}<span class="mock-ms${r.state === 'down' ? ' is-down' : ''}">${esc(r.ms)}</span></div>`,
              )
              .join('\n            ')}
          </div>
        </div>
        <div class="card-body">
          <h3>${esc(f.uptime.title)}</h3>
          <p>${esc(f.uptime.text)}</p>
          <ul class="chips">${f.uptime.types.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
        </div>
      </article>

      <article class="card" data-reveal>
        <div class="card-visual v-alerts" aria-hidden="true">
          ${f.alerts.items
            .map(
              (a) => `<div class="toast"><span class="toast-icon ch-${a.channel}">${channelIcon[a.channel]}</span><span class="toast-body"><b>${esc(a.title)}</b><small>${esc(a.name)} · ${esc(a.meta)}</small></span></div>`,
            )
            .join('\n          ')}
        </div>
        <div class="card-body">
          <h3>${esc(f.alerts.title)}</h3>
          <p>${esc(f.alerts.text)}</p>
        </div>
      </article>

      <article class="card" data-reveal>
        <div class="card-visual v-live" aria-hidden="true" data-live>
          <div class="live-head"><span>${esc(f.live.label)}</span><b data-live-value>38.2%</b><span class="live-rate"><i></i>${esc(f.live.boost)}</span></div>
          <svg viewBox="0 0 320 100" preserveAspectRatio="none"><defs><linearGradient id="live-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--accent)" stop-opacity=".28"/><stop offset="1" stop-color="var(--accent)" stop-opacity="0"/></linearGradient></defs><path data-live-area d="${d} L320 100 L0 100 Z" fill="url(#live-fill)"/><path data-live-line d="${d}" fill="none" stroke="var(--accent)" stroke-width="1.5" vector-effect="non-scaling-stroke" stroke-linejoin="round"/></svg>
        </div>
        <div class="card-body">
          <h3>${esc(f.live.title)}</h3>
          <p>${esc(f.live.text)}</p>
        </div>
      </article>

      <article class="card" data-reveal>
        <div class="card-visual v-buffer" aria-hidden="true">
          <div class="buffer-gap"><span>${icon('unplug')}${esc(f.buffer.offline)}</span></div>
          <div class="buffer-dots">${dots.map((k, i) => `<i class="${k === 'b' ? 'buf' : 'ok'}" style="--n:${i}"></i>`).join('')}</div>
          <div class="buffer-legend"><span><i class="ok"></i>${esc(f.buffer.sent)}</span><span><i class="buf"></i>${esc(f.buffer.buffered)}</span></div>
        </div>
        <div class="card-body">
          <h3>${esc(f.buffer.title)}</h3>
          <p>${esc(f.buffer.text)}</p>
        </div>
      </article>

      <article class="card" data-reveal>
        <div class="card-visual v-deep" aria-hidden="true">
          ${f.deep.rows.map((r, i) => `<div class="switch-row">${icon(i ? 'scan-search' : 'file-search')}<span>${esc(r)}</span><em>${esc(f.deep.off)}</em><span class="switch"></span></div>`).join('\n          ')}
          <p class="switch-note">${icon('lock')}${esc(f.deep.note)}</p>
        </div>
        <div class="card-body">
          <h3>${esc(f.deep.title)}</h3>
          <p>${esc(f.deep.text)}</p>
        </div>
      </article>

      <article class="card span-2" data-reveal>
        <div class="card-visual v-status" aria-hidden="true">
          <div class="status-mock">
            <div class="status-banner">${icon('circle-check')}${esc(f.status.ok)}</div>
            ${f.status.services.map((s, i) => `<div class="status-row"><span>${esc(s)}</span>${ticks(40 + i * 13, 44, [], i === 1)}<b>${['100%', '99.98%', '100%'][i]}</b></div>`).join('\n            ')}
          </div>
          <div class="swatches"><span>${esc(f.status.themes)}</span>${THEME_SWATCHES.map((c, i) => `<i style="--c:${c}"${i === 0 ? ' class="on"' : ''}></i>`).join('')}</div>
        </div>
        <div class="card-body">
          <h3>${esc(f.status.title)}</h3>
          <p>${esc(f.status.text)}</p>
        </div>
      </article>

      <article class="card" data-reveal>
        <div class="card-visual v-access" aria-hidden="true">
          ${f.access.rows.map((r, i) => `<div class="access-row">${icon(i === 2 ? 'key-round' : 'users')}<span>${esc(r.name)}</span><em>${esc(r.role)}</em></div>`).join('\n          ')}
        </div>
        <div class="card-body">
          <h3>${esc(f.access.title)}</h3>
          <p>${esc(f.access.text)}</p>
        </div>
      </article>
    </div>
  </div>
</section>`;
}

function security(t, cfg) {
  const s = t.security;
  return `<section class="section section-security" id="security" aria-labelledby="security-title">
  <div class="wrap">
    <div class="split">
      <div>
        ${sectionHead(s, { id: 'security-title' })}
        <a class="link" href="${cfg.repo}/blob/main/docs/SECURITY.md" rel="noopener" data-reveal>${esc(s.link)}${icon('arrow-right')}</a>
      </div>
      <div class="wire" data-reveal role="img" aria-label="${esc(`${s.host}: acagent → ${s.wire} → ${s.server}: acserver. ${s.blocked}.`)}">
        <div class="wire-node">
          <small>${esc(s.host)}</small>
          <b>${icon('server')}acagent</b>
          <span>${esc(s.agentNote)}</span>
        </div>
        <div class="wire-link" aria-hidden="true">
          <span class="wire-label">${esc(s.wire)}</span>
          <span class="wire-line wire-out"><i></i></span>
          <span class="wire-line wire-in"><em>${icon('ban')}</em></span>
          <span class="wire-label wire-blocked">${esc(s.blocked)}</span>
        </div>
        <div class="wire-node">
          <small>${esc(s.server)}</small>
          <b>${logoMark('mark i')}acserver</b>
          <span>${esc(s.serverNote)}</span>
        </div>
      </div>
    </div>
    <div class="sec-grid">
      <div class="sec-card" data-reveal>
        <h3>${esc(s.neverTitle)}</h3>
        <ul class="never">${s.never.map((x) => `<li>${icon('x')}<span>${esc(x)}</span></li>`).join('')}</ul>
      </div>
      <div class="sec-card" data-reveal>
        <h3>${esc(s.alwaysTitle)}</h3>
        <ul class="always">${s.always.map((x) => `<li>${icon('check')}<span>${rich(x)}</span></li>`).join('')}</ul>
      </div>
    </div>
  </div>
</section>`;
}

const node = ([title, note], cls = '') => `<div class="dg-node${cls}"><strong>${esc(title)}</strong><span>${esc(note)}</span></div>`;

function diagram(d) {
  return `<div class="dg" data-reveal>
      <div class="dg-group">
        <p class="dg-label">${esc(d.host)}</p>
        ${node(d.plugins)}
        <p class="dg-pipe"><i></i>${esc(d.pipe)}</p>
        ${node(d.agent, ' is-key')}
      </div>
      <div class="dg-wire"><span>${esc(d.wire)}</span><i></i><small>${esc(d.wireNote)}</small></div>
      <div class="dg-group dg-server">
        <p class="dg-label">${esc(d.server[0])} <span>${esc(d.server[1])}</span></p>
        ${d.blocks.map((b, i) => node(b, i === 0 ? ' is-key' : '')).join('\n        ')}
      </div>
      <div class="dg-fan" aria-hidden="true"><i></i><i></i><i></i></div>
      <div class="dg-outs">
        ${d.outs.map((o) => node(o)).join('\n        ')}
      </div>
    </div>`;
}

function architecture(t) {
  const a = t.architecture;
  return `<section class="section" id="architecture" aria-labelledby="arch-title">
  <div class="wrap">
    ${sectionHead(a, { center: true, id: 'arch-title' })}
    ${diagram(a.diagram)}
    <div class="facts">
      ${a.items.map((it) => `<div class="fact" data-reveal>${icon(it.icon)}<h3>${esc(it.title)}</h3><p>${esc(it.text)}</p></div>`).join('\n      ')}
    </div>
  </div>
</section>`;
}

function plugins(t, cfg) {
  const p = t.plugins;
  return `<section class="section" id="plugins" aria-labelledby="plugins-title">
  <div class="wrap">
    <div class="split split-top">
      <div>
        ${sectionHead(p, { id: 'plugins-title' })}
        <div class="link-row" data-reveal>
          <a class="link" href="${cfg.store}" rel="noopener">${esc(p.link)}${icon('arrow-right')}</a>
          <a class="link link-muted" href="${cfg.repo}/blob/main/docs/PLUGINS.md" rel="noopener">${esc(p.devLink)}${icon('arrow-right')}</a>
        </div>
      </div>
      <div class="terminal" data-reveal>
        <div class="terminal-head"><span class="lights" aria-hidden="true"><i></i><i></i><i></i></span><span>${esc(p.terminalTitle)}</span></div>
        <pre><code>${p.terminal
          .map((l) =>
            l.c ? `<span class="tk-d">${esc(l.c)}</span>` : l.p ? `<span class="tk-p">$</span> ${highlight(l.p)}` : `<span class="tk-o">${esc(l.o)}</span>`,
          )
          .join('\n')}</code></pre>
      </div>
    </div>
    <div class="plugin-grid">
      ${p.items
        .map(
          (it) => `<article class="plugin" data-reveal>
        <div class="plugin-top"><span class="plugin-icon">${brand(it.brand)}</span><span class="badge">${icon('shield-check')}${esc(p.signed)}</span></div>
        <h3>${esc(it.title)}</h3>
        <p>${esc(it.text)}</p>
        <a class="plugin-name" href="${cfg.store}/tree/main/plugins/${it.name}" rel="noopener"><code>${esc(it.name)}</code>${icon('arrow-up-right')}</a>
      </article>`,
        )
        .join('\n      ')}
      <article class="plugin plugin-add" data-reveal>
        <div class="plugin-top"><span class="plugin-icon">${icon('plus')}</span></div>
        <h3>${esc(p.third.title)}</h3>
        <p>${esc(p.third.text)}</p>
        <a class="plugin-name" href="${cfg.store}/blob/main/CONTRIBUTING.md" rel="noopener"><code>registry/external.json</code>${icon('arrow-up-right')}</a>
      </article>
    </div>
    <p class="callout" data-reveal>${icon('shield-check')}<span>${esc(p.caution)}</span></p>
  </div>
</section>`;
}

function deploy(t, cfg) {
  const d = t.deploy;
  return `<section class="section" id="deploy" aria-labelledby="deploy-title">
  <div class="wrap">
    ${sectionHead(d, { center: true, id: 'deploy-title' })}
    <ol class="steps">
      ${d.steps
        .map(
          (s, i) => `<li class="step" data-reveal>
        <div class="step-copy">
          <span class="step-num" aria-hidden="true">${i + 1}</span>
          <h3>${esc(s.title)}</h3>
          <p>${esc(s.text)}</p>
          ${i === 0 ? `<p class="step-note">${icon('lock')}<span>${esc(d.tls)}</span></p>` : ''}
          ${i === 2 ? `<a class="link" href="${cfg.repo}/blob/main/docs/DEPLOY.md" rel="noopener">${esc(d.guide)}${icon('arrow-right')}</a>` : ''}
        </div>
        ${
          s.tabs
            ? codeBlock(t, s.tabs, `step${i + 1}`)
            : `<ul class="channels" aria-hidden="true"><li>${brand('telegram')}Telegram</li><li>${icon('mail')}SMTP</li><li>${icon('webhook')}Webhook</li></ul>`
        }
      </li>`,
        )
        .join('\n      ')}
    </ol>
  </div>
</section>`;
}

function faq(t) {
  const f = t.faq;
  return `<section class="section" id="faq" aria-labelledby="faq-title">
  <div class="wrap faq-wrap">
    ${sectionHead(f, { id: 'faq-title' })}
    <div class="faq" data-reveal>
      ${f.items
        .map(
          (it, i) => `<details${i === 0 ? ' open' : ''}>
        <summary><h3>${esc(it.q)}</h3>${icon('plus')}</summary>
        <p>${esc(it.a)}</p>
      </details>`,
        )
        .join('\n      ')}
    </div>
  </div>
</section>`;
}

function cta(t, cfg) {
  const c = t.cta;
  return `<section class="cta" aria-labelledby="cta-title">
  <div class="wrap">
    <div class="cta-card" data-reveal>
      ${logoMark('mark cta-mark')}
      <h2 id="cta-title">${lines(c.title)}</h2>
      <p>${esc(c.sub)}</p>
      <div class="hero-actions">
        <a class="btn btn-primary btn-lg" href="#deploy">${esc(c.primary)}${icon('arrow-right')}</a>
        <a class="btn btn-ghost btn-lg" href="${cfg.docs}" rel="noopener">${icon('book-open')}${esc(c.secondary)}</a>
      </div>
    </div>
  </div>
</section>`;
}

function footer(t, cfg, other, base = '') {
  const f = t.footer;
  const href = (h) => (h.startsWith('#') ? base : '') + h.replace('{repo}', cfg.repo).replace('{store}', cfg.store).replace('{docs}', cfg.docs);
  return `<footer class="footer">
  <div class="wrap">
    <div class="footer-top">
      <div class="footer-brand">
        <a class="brand" href="${t.path}" aria-label="${esc(t.a11y.home)}">${logoMark()}<span>ACAgent</span></a>
        <p>${esc(f.tagline)}</p>
      </div>
      <nav class="footer-cols" aria-label="${esc(t.a11y.footerNav)}">
        ${f.columns
          .map(
            (c) => `<div><h2>${esc(c.title)}</h2><ul>${c.links
              .map(([l, h]) => `<li><a href="${href(h)}"${h.startsWith('#') ? '' : ' rel="noopener"'}>${esc(l)}</a></li>`)
              .join('')}</ul></div>`,
          )
          .join('\n        ')}
      </nav>
    </div>
    <div class="footer-bottom">
      <p>© ${cfg.year} <a href="${cfg.org}" rel="noopener">AxT-Team</a> · <a href="${cfg.repo}/blob/main/LICENSE" rel="noopener">${esc(f.legal)}</a></p>
      <p><a href="${other.path}" hreflang="${other.lang}" lang="${other.lang}">${esc(t.a11y.language)}</a></p>
    </div>
  </div>
</footer>`;
}

export function head(t, cfg, { other, title, description, canonical, jsonLd, noindex }) {
  const abs = (p) => cfg.site + p;
  return `<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
${noindex ? '<meta name="robots" content="noindex, nofollow">' : `<meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1">
<meta name="keywords" content="${esc(t.meta.keywords)}">
<link rel="canonical" href="${canonical}">
<link rel="alternate" hreflang="zh-CN" href="${abs('/')}">
<link rel="alternate" hreflang="en" href="${abs('/en/')}">
<link rel="alternate" hreflang="x-default" href="${abs('/en/')}">
<link rel="alternate" type="text/plain" href="${abs('/llms.txt')}" title="llms.txt">`}
<meta name="author" content="AxT-Team">
<meta name="theme-color" content="#08090a" media="(prefers-color-scheme: dark)">
<meta name="theme-color" content="#f6f6f7" media="(prefers-color-scheme: light)">
<meta name="color-scheme" content="dark light">
<meta property="og:type" content="website">
<meta property="og:site_name" content="ACAgent">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${canonical}">
<meta property="og:locale" content="${t.ogLocale}">
<meta property="og:locale:alternate" content="${other.ogLocale}">
<meta property="og:image" content="${abs(`/assets/og-${t.code}.png`)}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${esc(t.meta.ogAlt)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(description)}">
<meta name="twitter:image" content="${abs(`/assets/og-${t.code}.png`)}">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="manifest" href="/site.webmanifest">
<link rel="preload" href="/assets/fonts/geist-sans-latin-500-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/assets/fonts/geist-sans-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/assets/${cfg.css}">
<script src="/assets/${cfg.themeJs}"></script>
<script src="/assets/${cfg.appJs}" defer></script>
${jsonLd ? `<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>` : ''}`;
}

export function page(t, cfg, other, jsonLd) {
  return `<!doctype html>
<html lang="${t.lang}" data-theme="dark">
<head>
${head(t, cfg, { other, title: t.meta.title, description: t.meta.description, canonical: cfg.site + t.path, jsonLd, noindex: cfg.preview })}
</head>
<body>
${header(t, cfg, other)}
<main id="main">
${hero(t, cfg)}
${pillars(t)}
${showcase(t)}
${features(t)}
${security(t, cfg)}
${architecture(t)}
${plugins(t, cfg)}
${deploy(t, cfg)}
${faq(t)}
${cta(t, cfg)}
</main>
${footer(t, cfg, other)}
</body>
</html>
`;
}

export function notFound(t, cfg, other) {
  const n = t.notFound;
  return `<!doctype html>
<html lang="${t.lang}" data-theme="dark">
<head>
${head(t, cfg, { other, title: `${n.title} — ACAgent`, description: n.text, canonical: cfg.site + t.path, noindex: true })}
</head>
<body>
${header(t, cfg, other, t.path)}
<main id="main" class="nf">
  <div class="wrap">
    <p class="nf-code">404</p>
    <h1>${esc(n.title)}</h1>
    <p class="hero-sub">${esc(n.text)}</p>
    <a class="btn btn-primary btn-lg" href="${t.path}">${esc(n.back)}${icon('arrow-right')}</a>
  </div>
</main>
${footer(t, cfg, other, t.path)}
</body>
</html>
`;
}
