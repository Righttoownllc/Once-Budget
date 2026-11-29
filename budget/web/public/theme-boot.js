// Sets the page's theme before anything is drawn, so a dark (or AMOLED) choice never flashes light and
// a Light choice never flashes dark. A plain script (not a module) loaded in <head>, because modules
// run only after the page has been parsed. Mirrors applyTheme() in src/theme.js, which takes over once
// the app starts (test/theme.test.mjs checks the two agree).
(function () {
  var pref = 'system';
  try { pref = localStorage.getItem('budget.theme') || 'system'; } catch (e) {}
  if (pref !== 'light' && pref !== 'dark' && pref !== 'amoled') pref = 'system';
  var sys = false;
  try { sys = !!matchMedia('(prefers-color-scheme: dark)').matches; } catch (e) {}
  var dark = pref === 'dark' || pref === 'amoled' || (pref === 'system' && sys);
  var root = document.documentElement;
  root.setAttribute('data-theme', dark ? 'dark' : 'light');
  if (pref === 'amoled') root.setAttribute('data-amoled', ''); else root.removeAttribute('data-amoled');
  try {
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', pref === 'amoled' ? '#000000' : dark ? '#0b1322' : '#1b2a41');
  } catch (e) {}
})();
