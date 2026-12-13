(() => {
  const root = document.documentElement;
  const $$ = (sel, el = document) => Array.from(el.querySelectorAll(sel));
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Theme
  const themeBtn = document.querySelector('[data-theme-toggle]');
  themeBtn?.addEventListener('click', () => {
    const next = root.dataset.theme === 'light' ? 'dark' : 'light';
    root.dataset.theme = next;
    try { localStorage.setItem('acagent-theme', next); } catch {}
  });

  // Nav
  const nav = document.querySelector('[data-nav]');
  const onScroll = () => nav?.classList.toggle('is-stuck', scrollY > 8);
  addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  const menuBtn = document.querySelector('[data-menu]');
  const menu = document.getElementById('mobile-menu');
  const setMenu = (open) => {
    if (!menuBtn || !menu) return;
    menu.hidden = !open;
    nav.classList.toggle('is-open', open);
    menuBtn.setAttribute('aria-expanded', String(open));
    menuBtn.setAttribute('aria-label', open ? menuBtn.dataset.closeLabel : menuBtn.dataset.openLabel);
  };
  menuBtn?.addEventListener('click', () => setMenu(menu.hidden));
  menu?.addEventListener('click', (e) => { if (e.target.closest('a')) setMenu(false); });
  addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && menu && !menu.hidden) { setMenu(false); menuBtn.focus(); }
  });
  matchMedia('(min-width: 1021px)').addEventListener('change', (e) => { if (e.matches) setMenu(false); });

  // Tabs (WAI-ARIA pattern with roving tabindex)
  const select = (tabs, tab, focus) => {
    tabs.forEach((t) => {
      const on = t === tab;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
      const panel = document.getElementById(t.getAttribute('aria-controls'));
      if (panel) panel.hidden = !on;
    });
    if (focus) tab.focus();
  };
  $$('[role="tablist"]').forEach((list) => {
    const tabs = $$('[role="tab"]', list);
    const vertical = () => getComputedStyle(list).flexDirection === 'column';
    list.addEventListener('click', (e) => {
      const tab = e.target.closest('[role="tab"]');
      if (tab) { select(tabs, tab); list.dispatchEvent(new CustomEvent('tabs:user')); }
    });
    list.addEventListener('keydown', (e) => {
      const i = tabs.indexOf(document.activeElement);
      if (i < 0) return;
      const prev = vertical() ? 'ArrowUp' : 'ArrowLeft';
      const next = vertical() ? 'ArrowDown' : 'ArrowRight';
      let j = -1;
      if (e.key === next) j = (i + 1) % tabs.length;
      else if (e.key === prev) j = (i - 1 + tabs.length) % tabs.length;
      else if (e.key === 'Home') j = 0;
      else if (e.key === 'End') j = tabs.length - 1;
      if (j < 0) return;
      e.preventDefault();
      select(tabs, tabs[j], true);
      list.dispatchEvent(new CustomEvent('tabs:user'));
    });
  });

  // Product tour: advances on its own until the visitor takes over.
  const showcase = document.querySelector('[data-showcase]');
  if (showcase && !reduced) {
    const list = showcase.querySelector('[role="tablist"]');
    const tabs = $$('[role="tab"]', list);
    const ms = 7000;
    let timer = 0, visible = false, hover = false, stopped = false;
    showcase.style.setProperty('--auto-ms', `${ms}ms`);
    const tick = () => {
      clearTimeout(timer);
      const run = visible && !hover && !stopped && !document.hidden;
      showcase.classList.toggle('is-auto', !stopped);
      showcase.classList.toggle('is-paused', !run);
      if (!run) return;
      timer = setTimeout(() => {
        const i = tabs.findIndex((t) => t.getAttribute('aria-selected') === 'true');
        select(tabs, tabs[(i + 1) % tabs.length]);
        tick();
      }, ms);
    };
    list.addEventListener('tabs:user', () => { stopped = true; tick(); });
    showcase.addEventListener('pointerenter', () => { hover = true; tick(); });
    showcase.addEventListener('pointerleave', () => { hover = false; tick(); });
    showcase.addEventListener('focusin', () => { stopped = true; tick(); });
    document.addEventListener('visibilitychange', tick);
    new IntersectionObserver(([e]) => { visible = e.isIntersecting; tick(); }, { threshold: 0.35 }).observe(showcase);
  }

  // Copy
  const copyText = async (text) => {
    try { await navigator.clipboard.writeText(text); return true; } catch {}
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;opacity:0';
    document.body.append(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch {}
    ta.remove();
    return ok;
  };
  $$('[data-copy]').forEach((btn) => {
    const label = btn.querySelector('span');
    const idle = btn.getAttribute('aria-label');
    let timer = 0;
    btn.addEventListener('click', async () => {
      const text = btn.dataset.copy || btn.closest('.code')?.querySelector('.code-panel:not([hidden]) code')?.textContent || '';
      if (!(await copyText(text))) return;
      btn.classList.add('is-copied');
      btn.setAttribute('aria-label', btn.dataset.copied);
      if (label) label.textContent = btn.dataset.copied;
      clearTimeout(timer);
      timer = setTimeout(() => {
        btn.classList.remove('is-copied');
        btn.setAttribute('aria-label', idle);
        if (label) label.textContent = idle;
      }, 1800);
    });
  });

  // Reveal on scroll
  const reveal = $$('[data-reveal]');
  if (reduced || !('IntersectionObserver' in window)) reveal.forEach((el) => el.classList.add('is-in'));
  else {
    const io = new IntersectionObserver((entries) => {
      entries.filter((e) => e.isIntersecting).forEach((e, i) => {
        e.target.style.setProperty('--d', `${Math.min(i, 5) * 70}ms`);
        e.target.classList.add('is-in');
        io.unobserve(e.target);
      });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });
    reveal.forEach((el) => io.observe(el));
  }

  // Live chart: one new sample per second, like an opened host page.
  const live = document.querySelector('[data-live]');
  if (live && !reduced) {
    const line = live.querySelector('[data-live-line]');
    const area = live.querySelector('[data-live-area]');
    const value = live.querySelector('[data-live-value]');
    const pts = (line.getAttribute('d').match(/[ML]\d+ ([\d.]+)/g) || []).map((s) => 100 - parseFloat(s.split(' ')[1]));
    let on = false;
    new IntersectionObserver(([e]) => { on = e.isIntersecting; }).observe(live);
    setInterval(() => {
      if (!on || document.hidden) return;
      const last = pts[pts.length - 1];
      pts.push(Math.max(12, Math.min(88, last + (Math.random() - 0.48) * 22)));
      pts.shift();
      const d = pts.map((v, i) => `${i ? 'L' : 'M'}${i * 8} ${(100 - v).toFixed(1)}`).join(' ');
      line.setAttribute('d', d);
      area.setAttribute('d', `${d} L320 100 L0 100 Z`);
      value.textContent = `${pts[pts.length - 1].toFixed(1)}%`;
    }, 1000);
  }
})();
