const config = JSON.parse(document.querySelector('#site-config').textContent);

// Manual tab activation follows the ARIA tabs keyboard pattern.
function setupTabs(tablist, onSelect = () => {}) {
  const tabs = [...tablist.querySelectorAll('[role=tab]')];
  function select(tab) {
    for (const item of tabs) {
      const selected = item === tab;
      item.setAttribute('aria-selected', String(selected));
      item.tabIndex = selected ? 0 : -1;
      document.getElementById(item.getAttribute('aria-controls')).hidden = !selected;
    }
    onSelect(tabs.indexOf(tab));
  }
  tabs.forEach((tab, i) => {
    tab.addEventListener('click', () => select(tab));
    tab.addEventListener('keydown', (event) => {
      let next;
      if (event.key === 'ArrowRight') next = (i + 1) % tabs.length;
      if (event.key === 'ArrowLeft') next = (i + tabs.length - 1) % tabs.length;
      if (event.key === 'Home') next = 0;
      if (event.key === 'End') next = tabs.length - 1;
      if (next !== undefined) {
        event.preventDefault();
        tabs[next].focus();
      }
      if (event.key === ' ' || event.key === 'Enter') {
        event.preventDefault();
        select(tab);
      }
    });
  });
}

let activeCommand = 0;
for (const tablist of document.querySelectorAll('[role=tablist]')) {
  setupTabs(tablist, (index) => {
    if (tablist.closest('.terminal')) activeCommand = index;
  });
}

const copyButton = document.querySelector('.copy-button');
let copyTimer;
copyButton.addEventListener('click', async () => {
  const command = Object.values(config.commands)[activeCommand];
  const status = document.querySelector('.copy-status');
  try {
    await navigator.clipboard.writeText(command);
    copyButton.querySelector('span').textContent = config.copied;
    copyButton.setAttribute('aria-label', config.copied);
    status.textContent = config.copied;
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => {
      copyButton.querySelector('span').textContent = config.copy;
      copyButton.setAttribute('aria-label', config.copy);
      status.textContent = '';
    }, 2200);
  } catch {
    status.classList.remove('sr-only');
    status.textContent = config.copyFail;
    const code = document.querySelector('.terminal [role=tabpanel]:not([hidden]) code');
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(code);
    selection.removeAllRanges();
    selection.addRange(range);
  }
});

const menu = document.querySelector('.menu-toggle');
const nav = document.querySelector('.nav');
function closeMenu() {
  nav.classList.remove('open');
  menu.setAttribute('aria-expanded', 'false');
  menu.setAttribute('aria-label', config.menu);
}
menu.addEventListener('click', () => {
  const expanded = menu.getAttribute('aria-expanded') !== 'true';
  nav.classList.toggle('open', expanded);
  menu.setAttribute('aria-expanded', String(expanded));
  menu.setAttribute('aria-label', expanded ? config.close : config.menu);
});
for (const link of nav.querySelectorAll('a')) link.addEventListener('click', closeMenu);
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && menu.getAttribute('aria-expanded') === 'true') {
    closeMenu();
    menu.focus();
  }
});
document.addEventListener('click', (event) => {
  if (!event.target.closest('.header')) closeMenu();
});
