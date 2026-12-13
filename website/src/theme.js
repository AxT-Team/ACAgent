// Runs before first paint: picks the theme and marks the document as scripted.
(function () {
  var root = document.documentElement;
  var theme = null;
  try { theme = localStorage.getItem('acagent-theme'); } catch (e) {}
  if (theme !== 'light' && theme !== 'dark') {
    theme = window.matchMedia && matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }
  root.dataset.theme = theme;
  root.classList.add('js');
})();
