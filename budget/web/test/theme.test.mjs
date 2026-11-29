// v1.73.4: Settings › General › Theme (Follow system / Light / Dark / AMOLED), per device.
// Run from budget/web:  node --test test/
// 1. theme.js: storage (localStorage, this device only), the palette each choice gives, applying it to
//    <html> without a reload, following the system only while "Follow system".
// 2. Apply order: public/theme-boot.js (a plain script in <head>, before the stylesheet and the app)
//    sets the same attributes theme.js would, so there's no flash; main.jsx loads theme.js first.
// 3. app.css: every dark rule hangs off :root[data-theme=dark] (no prefers-color-scheme left), the
//    AMOLED palette is design A, text on green fills is --on-pos with enough contrast in every theme,
//    selected fills use --sel (not the black header colour).
// 4. navtheme.js (Android navigation bar): `dark` is the theme in use, and a theme change re-sends;
//    a system dark-mode change or coming back re-sends even an unchanged theme (the shell repaints the bar).
// 5. Bridge 16 (status bar too): top is the colour at the top of the page with an overlay blended in,
//    forced follows the choice (Follow system: false), transient is true while a .scrim is open;
//    bridge 15 gets none of them.
// Fictional data only.
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { THEME_KEY, THEMES, themePref, resolveTheme, applyTheme, setThemePref, watchSystemTheme, THEME_COLOR } from '../src/theme.js';

const src = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

// ---- a small fake window: localStorage, matchMedia (switchable), <html> attributes, meta, events ----
function fakeWin({ dark = false, stored } = {}) {
  const store = new Map(stored ? [[THEME_KEY, stored]] : []);
  const attrs = new Map();
  const mqListeners = new Set(), listeners = {};
  const meta = { content: '#1b2a41', setAttribute(k, v) { if (k === 'content') this.content = v; } };
  const events = [];
  const w = {
    sysDark: dark, events, meta,
    localStorage: { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) },
    matchMedia: q => ({ get matches() { return q === '(prefers-color-scheme: dark)' && w.sysDark; }, addEventListener: (t, f) => mqListeners.add(f), removeEventListener: (t, f) => mqListeners.delete(f) }),
    setSystem(d) { w.sysDark = d; for (const f of mqListeners) f({ matches: d }); },
    document: {
      documentElement: { getAttribute: k => (attrs.has(k) ? attrs.get(k) : null), setAttribute: (k, v) => attrs.set(k, String(v)), removeAttribute: k => attrs.delete(k), hasAttribute: k => attrs.has(k) },
      querySelector: q => (q === 'meta[name="theme-color"]' ? meta : null),
    },
    Event: class { constructor(type) { this.type = type; } },
    addEventListener: (t, f) => (listeners[t] ||= new Set()).add(f),
    removeEventListener: (t, f) => listeners[t]?.delete(f),
    dispatchEvent: e => { events.push(e.type); for (const f of listeners[e.type] || []) f(e); return true; },
    store, attrs, mqListeners,
  };
  w.state = () => ({ theme: attrs.get('data-theme') ?? null, amoled: attrs.has('data-amoled'), meta: meta.content });
  return w;
}

// ---- 1. theme.js --------------------------------------------------------------------------------------
test('choices: Follow system (default), Light, Dark, AMOLED; anything else is Follow system', () => {
  assert.deepEqual(THEMES, ['system', 'light', 'dark', 'amoled']);
  assert.equal(THEME_KEY, 'budget.theme', 'a this-device key next to budget.haptics / budget.hideMoney');
  for (const t of THEMES) assert.equal(themePref(fakeWin({ stored: t }).localStorage), t);
  assert.equal(themePref(fakeWin().localStorage), 'system');
  assert.equal(themePref(fakeWin({ stored: 'purple' }).localStorage), 'system');
  assert.equal(themePref({ getItem() { throw new Error('blocked'); } }), 'system', 'no storage: Follow system');
  assert.equal(themePref(undefined), 'system');
});

test('the palette each choice gives, on a light and on a dark system', () => {
  const expect = {
    system: [{ theme: 'light', amoled: false }, { theme: 'dark', amoled: false }],
    light: [{ theme: 'light', amoled: false }, { theme: 'light', amoled: false }],
    dark: [{ theme: 'dark', amoled: false }, { theme: 'dark', amoled: false }],
    amoled: [{ theme: 'dark', amoled: true }, { theme: 'dark', amoled: true }],
  };
  for (const [p, [onLight, onDark]] of Object.entries(expect)) {
    assert.deepEqual(resolveTheme(p, false), onLight, p + ' on a light system');
    assert.deepEqual(resolveTheme(p, true), onDark, p + ' on a dark system');
  }
});

test('setThemePref stores per device and applies at once; Follow system removes the key', () => {
  const w = fakeWin({ dark: true });
  applyTheme(w);
  assert.deepEqual(w.state(), { theme: 'dark', amoled: false, meta: THEME_COLOR.dark });
  setThemePref('light', w);
  assert.equal(w.store.get(THEME_KEY), 'light');
  assert.deepEqual(w.state(), { theme: 'light', amoled: false, meta: THEME_COLOR.light }, 'Light on a dark system');
  setThemePref('amoled', w);
  assert.deepEqual(w.state(), { theme: 'dark', amoled: true, meta: '#000000' });
  setThemePref('dark', w);
  assert.deepEqual(w.state(), { theme: 'dark', amoled: false, meta: THEME_COLOR.dark }, 'data-amoled removed');
  setThemePref('system', w);
  assert.equal(w.store.has(THEME_KEY), false, 'the default leaves nothing stored');
  setThemePref('bogus', w);
  assert.equal(w.store.has(THEME_KEY), false);
});

test('budget:theme fires only when the palette changes (navtheme re-sends the navigation bar on it)', () => {
  const w = fakeWin();
  applyTheme(w);
  assert.deepEqual(w.events, ['budget:theme'], 'first apply');
  applyTheme(w);
  assert.equal(w.events.length, 1, 'nothing changed: no event');
  setThemePref('dark', w); setThemePref('amoled', w); setThemePref('amoled', w);
  assert.deepEqual(w.events, ['budget:theme', 'budget:theme', 'budget:theme']);
});

test('Follow system follows the system live; a fixed choice ignores it', () => {
  const w = fakeWin({ dark: false });
  applyTheme(w);
  const stop = watchSystemTheme(w);
  w.setSystem(true);
  assert.equal(w.state().theme, 'dark', 'system went dark');
  w.setSystem(false);
  assert.equal(w.state().theme, 'light');
  setThemePref('dark', w);
  w.setSystem(false);
  assert.equal(w.state().theme, 'dark', 'Dark on a light system stays dark');
  setThemePref('light', w);
  w.setSystem(true);
  assert.equal(w.state().theme, 'light', 'Light on a dark system stays light');
  stop();
  assert.equal(w.mqListeners.size, 0, 'stops listening');
});

// ---- 2. apply order: the boot script ---------------------------------------------------------------------
function runBoot(w) {
  const ctx = { localStorage: w.localStorage, matchMedia: w.matchMedia, document: w.document };
  vm.runInNewContext(src('public/theme-boot.js'), ctx);
  return w.state();
}

test('public/theme-boot.js gives exactly what theme.js gives, for every choice and system', () => {
  for (const stored of [undefined, ...THEMES, 'nonsense']) for (const dark of [false, true]) {
    const a = fakeWin({ dark, stored }), b = fakeWin({ dark, stored });
    assert.deepEqual(runBoot(a), (applyTheme(b), b.state()), `${stored} on a ${dark ? 'dark' : 'light'} system`);
  }
  const broken = fakeWin({ dark: true });
  broken.localStorage = { getItem() { throw new Error('blocked'); } };
  assert.equal(runBoot(broken).theme, 'dark', 'no storage: follows the system');
});

test('index.html runs the boot script in <head> before the app and the stylesheet; main.jsx loads theme.js first', () => {
  const html = src('index.html');
  const head = html.slice(0, html.indexOf('</head>'));
  const boot = head.search(/<script src="\.\/theme-boot\.js"><\/script>/);
  assert.ok(boot > 0, 'a plain (blocking) script in <head>');
  assert.doesNotMatch(head.match(/<script[^>]*theme-boot[^>]*>/)[0], /type=|async|defer/, 'not a module, not deferred');
  const firstModule = html.search(/<script type="module"/), firstCss = html.search(/<link rel="stylesheet"/);
  assert.ok(firstModule < 0 || boot < firstModule, 'before the app');
  assert.ok(firstCss < 0 || boot < firstCss, 'before any stylesheet link');
  assert.doesNotMatch(html, /<script>(?!\s*<\/script>)/, 'no inline script (CSP: script-src \'self\')');
  const main = src('src/main.jsx');
  assert.match(main.split('\n').find(l => l.startsWith('import ')), /^import '\.\/theme\.js';/, 'theme.js is the first import');
});

// ---- 3. stylesheet -----------------------------------------------------------------------------------------
const rawCss = src('src/app.css');
const css = rawCss.replace(/\/\*[\s\S]*?\*\//g, '');
/** Every rule as { sel, body, media } (one level of @media/@container nesting is enough for app.css). */
function parseRules(text) {
  const out = [];
  let i = 0;
  const walk = (s, media) => {
    let j = 0;
    while (j < s.length) {
      const open = s.indexOf('{', j);
      if (open < 0) break;
      const sel = s.slice(j, open).trim();
      let depth = 1, k = open + 1;
      while (k < s.length && depth) { if (s[k] === '{') depth++; else if (s[k] === '}') depth--; k++; }
      const body = s.slice(open + 1, k - 1);
      if (sel.startsWith('@')) walk(body, sel); else out.push({ sel, body, media });
      j = k;
    }
  };
  walk(text, null);
  return out;
}
const all = parseRules(css);
const decl = (sel, prop) => {
  const r = all.filter(x => !x.media && x.sel.split(',').map(s => s.trim()).includes(sel));
  let v = null;
  for (const x of r) for (const m of x.body.matchAll(new RegExp('(?:^|;)\\s*' + prop.replace(/[-]/g, '\\-') + '\\s*:\\s*([^;]+)', 'g'))) v = m[1].trim();
  return v;
};
const palette = sel => {
  const vars = {};
  for (const x of all.filter(r => !r.media && r.sel === sel)) for (const m of x.body.matchAll(/(--[\w-]+)\s*:\s*([^;]+)/g)) vars[m[1]] = m[2].trim();
  return vars;
};
const LIGHT = palette(':root'), DARK = { ...LIGHT, ...palette(':root[data-theme=dark]') };
const AMOLED = { ...DARK, ...palette(':root[data-theme=dark][data-amoled]') };

test('no rule reads prefers-color-scheme: the theme is data-theme only (Light stays light on a dark phone)', () => {
  assert.doesNotMatch(css, /prefers-color-scheme/);
  assert.match(decl(':root', 'color-scheme') || '', /^light$/, 'light form controls in Light');
  assert.match(decl(':root[data-theme=dark]', 'color-scheme') || '', /^dark$/, 'dark form controls and scrollbars in Dark and AMOLED');
});

test('every dark-only rule is reachable from data-theme (the palette blocks and the per-component ones)', () => {
  // What the dark theme changed before 1.73.4 (then under @media (prefers-color-scheme: dark)): each still
  // changes, now keyed off :root[data-theme=dark].
  const darkVars = ['--bg', '--card', '--ink', '--muted', '--line', '--chip', '--head', '--pos', '--neg', '--neg-bg', '--pos-bg', '--rec-bg', '--rec-ink',
    '--cash', '--cash-bg', '--credit', '--credit-bg', '--loan', '--loan-bg', '--rule', '--rule-bg',
    '--soon-zone', '--soon-head', '--soon-edge', '--soon-ink', '--soon-cd-ink', '--soon-cd-bg', '--safe', '--sub', '--later-ink', '--later-bg', '--info-bg', '--info-ink'];
  const darkOnly = palette(':root[data-theme=dark]');
  for (const v of darkVars) {
    assert.ok(darkOnly[v], v + ' set for dark');
    assert.notEqual(darkOnly[v], LIGHT[v], v + ' differs from light');
  }
  for (const sel of ['.warn.amber', '.banner.warn', '.tipwait'])
    assert.ok(all.some(r => !r.media && r.sel === ':root[data-theme=dark] ' + sel), sel + ' has its dark colours');
  // Anything else theme-specific is keyed off the attributes, never off a media query.
  for (const r of all) if (/data-theme|data-amoled/.test(r.sel))
    for (const s of r.sel.split(',')) assert.match(s.trim(), /^(:root)?\[data-(theme=dark|amoled)\]/, 'theme selectors start at the root: ' + s);
  // Every variable a theme sets exists in light too (no theme-only variable that light would leave unset).
  for (const v of Object.keys({ ...palette(':root[data-theme=dark]'), ...palette(':root[data-theme=dark][data-amoled]') }))
    assert.ok(v in LIGHT, v + ' has a light value');
});

test('AMOLED is design "A · Pure black"', () => {
  const want = { '--bg': '#000000', '--card': '#000000', '--head': '#000000', '--chip': '#1c1c1e', '--line': '#2e2e32', '--ink': '#e6e6e6', '--muted': '#a1a1a6', '--sheet-shadow': 'none' };
  for (const [k, v] of Object.entries(want)) assert.equal(AMOLED[k], v, k);
  for (const k of ['--pos', '--neg', '--pos-bg', '--neg-bg', '--cash', '--credit', '--loan']) assert.equal(AMOLED[k], DARK[k], k + ': accents as in Dark');
  assert.ok(all.some(r => r.sel.includes('[data-amoled] .card') && /inset 0 0 0 1px var\(--line\)/.test(r.body)), '1px card outlines');
  const amoled = all.filter(r => r.sel.includes('[data-amoled]')).map(r => r.sel).join(',');
  for (const s of ['.scrim', '.handle', '.pad button:not(.save)', '.pad button.fn', '.toast:not(.win)', '.selbar', '.hdr button.white', '.card.hold', '.clr'])
    assert.ok(amoled.includes('[data-amoled] ' + s), s + ' adjusted for black');
  assert.doesNotMatch(all.filter(r => r.sel.includes('[data-amoled]')).map(r => r.body).join(';'), /#fff\b|#ffffff/i, 'off-white, never pure white');
});

// WCAG contrast ratio.
const lum = h => { const c = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const full = h => (h.length === 4 ? '#' + [...h.slice(1)].map(c => c + c).join('') : h).toLowerCase();
const ratio = (a, b) => { const x = lum(full(a)), y = lum(full(b)); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

test('text on green fills (+ button, Save, primary buttons) is --on-pos with at least 4.5:1 in every theme', () => {
  for (const [name, p] of Object.entries({ light: LIGHT, dark: DARK, amoled: AMOLED })) {
    const r = ratio(p['--on-pos'], p['--pos']);
    assert.ok(r >= 4.5, `${name}: ${p['--on-pos']} on ${p['--pos']} is ${r.toFixed(2)}:1`);
  }
  assert.ok(ratio('#ffffff', DARK['--pos']) < 2, 'the old white on the dark green really was the bug');
  for (const sel of ['button.primary', '.fab', '.pad button.save', '.padclosed .save', 'a.btnlink.primary', '.clr.c1', '.ordnum.now'])
    assert.equal(decl(sel, 'color'), 'var(--on-pos)', sel);
  // No rule paints white text on the green fill any more.
  for (const r of all) if (/background:\s*var\(--pos\)/.test(r.body)) assert.doesNotMatch(r.body, /(^|;)\s*color:\s*#fff\b/, r.sel);
});

test('AMOLED key pairs meet contrast', () => {
  const pairs = [
    ['--ink', '--bg', 7], ['--muted', '--bg', 4.5], ['--ink', '--chip', 7], ['--muted', '--chip', 4.5], ['--head-ink', '--sel', 4.5],
    ['--head-muted', '--head', 4.5], ['--head-pos', '--head', 4.5], ['--pos', '--bg', 4.5], ['--neg', '--bg', 4.5],
    ['--pos', '--pos-bg', 4.5], ['--neg', '--neg-bg', 4.5], ['--on-pos', '--pos', 4.5],
  ];
  for (const [fg, bg, min] of pairs) {
    const r = ratio(AMOLED[fg], AMOLED[bg]);
    assert.ok(r >= min, `${fg} ${AMOLED[fg]} on ${bg} ${AMOLED[bg]}: ${r.toFixed(2)}:1 (want ${min})`);
  }
  assert.ok(ratio(AMOLED['--sel'], AMOLED['--bg']) > 1.3, 'the selected fill shows on black');
});

test('selected fills use --sel (the header colour in Light/Dark, a grey in AMOLED where the header is black)', () => {
  assert.equal(LIGHT['--sel'], LIGHT['--head']);
  assert.equal(DARK['--sel'], DARK['--head']);
  assert.notEqual(AMOLED['--sel'], AMOLED['--head']);
  for (const sel of ['.chip.on', '.seg button.on', '.pick.on', 'button.dark']) {
    assert.equal(decl(sel, 'background'), 'var(--sel)', sel);
    assert.equal(decl(sel, 'color'), 'var(--head-ink)', sel + ': off-white in AMOLED');
  }
});

// ---- 4. navigation bar -----------------------------------------------------------------------------------------
const platform = `const S = globalThis.__th;
  export const hasUiTheme = () => true;
  export const hasUiThemeTop = () => S.bridge >= 16;
  export const setUiTheme = (dark, background, more) => { S.calls.push({ dark: !!dark, background }); S.last = S.bridge >= 16 ? { dark: !!dark, background, top: more.top, forced: more.forced, transient: more.transient } : { dark: !!dark, background }; return Promise.resolve({ ok: true }); };`;
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(spec, ctx, next) {
  if (spec === './platform.js' && ctx.parentURL?.includes('/src/navtheme.js') && ctx.parentURL.includes('?th')) return { url: 'data:text/javascript,' + encodeURIComponent(${JSON.stringify(platform)} + '\\n// ' + ctx.parentURL.split('?')[1]), shortCircuit: true };
  return next(spec, ctx);
}`));
const TH = globalThis.__th = { calls: [], bridge: 15 };
let nth = 0;

function navWin({ sysDark, theme, amoled = false, bg }) {
  const w = fakeWin({ dark: sysDark });
  const el = { cls: 'body', parentElement: null };
  w.document.documentElement.setAttribute('data-theme', theme);
  if (amoled) w.document.documentElement.setAttribute('data-amoled', '');
  Object.assign(w, {
    innerWidth: 400, innerHeight: 800, bg,
    getComputedStyle: () => ({ backgroundColor: w.bg, opacity: '1' }),
    requestAnimationFrame: f => f(),
    MutationObserver: class { observe() {} disconnect() {} },
  });
  w.document.body = el;
  w.document.elementsFromPoint = () => [el];
  return w;
}

test('navigation bar: `dark` is the theme in use, not the system\'s', async () => {
  const T = await import('../src/navtheme.js?th' + ++nth);
  assert.deepEqual(T.currentTheme(navWin({ sysDark: true, theme: 'light', bg: 'rgb(255, 255, 255)' })), { dark: false, background: '#ffffff' }, 'Light on a dark system');
  assert.deepEqual(T.currentTheme(navWin({ sysDark: false, theme: 'dark', bg: 'rgb(30, 41, 59)' })), { dark: true, background: '#1e293b' }, 'Dark on a light system');
  assert.deepEqual(T.currentTheme(navWin({ sysDark: false, theme: 'dark', amoled: true, bg: 'rgb(0, 0, 0)' })), { dark: true, background: '#000000' }, 'AMOLED');
});

test('navigation bar: changing the theme setting re-sends it, without a reload', async () => {
  const T = await import('../src/navtheme.js?th' + ++nth);
  TH.calls = [];
  const w = navWin({ sysDark: false, theme: 'light', bg: 'rgb(255, 255, 255)' });
  const stop = T.watchTheme(w);
  assert.deepEqual(TH.calls, [{ dark: false, background: '#ffffff' }]);
  w.bg = 'rgb(0, 0, 0)';   // the page as it is once theme.js has switched to AMOLED
  setThemePref('amoled', w);
  assert.deepEqual(TH.calls.at(-1), { dark: true, background: '#000000' });
  w.bg = 'rgb(255, 255, 255)';
  setThemePref('light', w);
  assert.deepEqual(TH.calls.at(-1), { dark: false, background: '#ffffff' });
  assert.equal(TH.calls.length, 3);
  stop();
  setThemePref('dark', w);
  assert.equal(TH.calls.length, 3, 'stopped');
});

test('navigation bar: a fixed theme is re-sent when the system\'s dark mode changes or the app comes back (the shell repainted the bar), now and RESEND_MS later', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const T = await import('../src/navtheme.js?th' + ++nth);
  TH.calls = [];
  const docListeners = {};
  const w = navWin({ sysDark: false, theme: 'dark', amoled: true, bg: 'rgb(0, 0, 0)' });
  Object.assign(w.document, { hidden: false, addEventListener: (k, f) => (docListeners[k] ||= new Set()).add(f), removeEventListener: (k, f) => docListeners[k]?.delete(f) });
  const black = { dark: true, background: '#000000' };
  const stop = T.watchTheme(w);
  assert.deepEqual(TH.calls, [black]);
  w.dispatchEvent(new w.Event('hashchange'));
  assert.equal(TH.calls.length, 1, 'a screen change with the same colours: still only changes are sent');
  w.setSystem(true);
  assert.deepEqual(TH.calls, [black, black], 'system went dark: AMOLED sent again at once');
  t.mock.timers.tick(T.RESEND_MS);
  assert.deepEqual(TH.calls, [black, black, black], '… and again after the shell\'s repaint');
  w.setSystem(false); w.setSystem(true);   // quick flips: one delayed re-send, for the last
  t.mock.timers.tick(T.RESEND_MS);
  assert.equal(TH.calls.length, 6);
  w.document.hidden = true; for (const f of docListeners.visibilitychange) f();
  assert.equal(TH.calls.length, 6, 'hidden: nothing');
  w.document.hidden = false; for (const f of docListeners.visibilitychange) f();
  t.mock.timers.tick(T.RESEND_MS);
  assert.equal(TH.calls.length, 8, 'back in view: sent again, now and later');
  w.dispatchEvent(new w.Event('pageshow'));
  assert.equal(TH.calls.length, 9);
  stop();
  t.mock.timers.tick(T.RESEND_MS);
  assert.equal(TH.calls.length, 9, 'stopped: the pending re-send is cancelled');
  assert.equal(docListeners.visibilitychange.size, 0);
  w.setSystem(false);
  assert.equal(TH.calls.length, 9);
  assert.ok(TH.calls.every(c => c.dark && c.background === '#000000'), 'never the system\'s colours');
});

test('navigation bar: Light on a system going dark stays light', async () => {
  const T = await import('../src/navtheme.js?th' + ++nth);
  TH.calls = [];
  const w = navWin({ sysDark: false, theme: 'light', bg: 'rgb(255, 255, 255)' });
  const stop = T.watchTheme(w);
  w.setSystem(true);
  stop();
  assert.deepEqual(TH.calls, [{ dark: false, background: '#ffffff' }, { dark: false, background: '#ffffff' }]);
});

test('Settings › General has the Theme picker (all four choices), and its summary says so', () => {
  const s = src('src/views/Settings.jsx');
  assert.match(s, /show\('general'\) && <>[\s\S]*?<ThemeCard \/>/);
  assert.match(s, /function ThemeCard\(\)[\s\S]*?<Select value=\{pref\} onChange=\{e => \{ setThemePref\(e\.target\.value\)/);
  assert.match(s, /THEMES\.map\(t => <option value=\{t\}>\{THEME_LABELS\[t\]\}<\/option>\)/);
  assert.match(s, /title: 'General', sub: \(\) => '[^']*theme/);
});

// ---- 5. bridge 16: top, forced, transient (status bar) -------------------------------------------------------
// A page with a header at the top and a bottom bar at the bottom; a dialog's overlay (.scrim) over both, and
// optionally a sheet tall enough to cover the top. Colours: the light theme's (fictional values for the test).
function page16({ sysDark = false, stored, theme = 'light', amoled = false } = {}) {
  const w = fakeWin({ dark: sysDark, stored });
  w.document.documentElement.setAttribute('data-theme', theme);
  if (amoled) w.document.documentElement.setAttribute('data-amoled', '');
  const els = { hdr: { cls: 'hdr' }, bbar: { cls: 'bbar' }, body: { cls: 'body' }, scrim: { cls: 'scrim' }, sheet: { cls: 'sheet' } };
  const colors = { hdr: 'rgb(27, 42, 65)', bbar: 'rgb(255, 255, 255)', body: 'rgb(244, 245, 247)', scrim: 'rgba(15, 23, 42, 0.45)', sheet: 'rgb(255, 255, 255)' };
  Object.assign(w, {
    innerWidth: 400, innerHeight: 800, colors, scrim: false, bottomSheet: false, tallSheet: false, opacity: {},
    getComputedStyle: e => ({ backgroundColor: w.colors[e.cls] ?? 'rgba(0, 0, 0, 0)', opacity: w.opacity[e.cls] ?? '1' }),
    requestAnimationFrame: f => f(),
    MutationObserver: class { constructor(f) { w.mutate = f; } observe() {} disconnect() {} },
  });
  w.document.body = els.body;
  w.document.elementsFromPoint = (x, y) => {
    const base = y < 60 ? [els.hdr, els.body] : y > 740 ? [els.bbar, els.body] : [els.body];
    const sheet = w.tallSheet || (w.bottomSheet && y > 400) ? [els.sheet] : [];   // a centred dialog: neither
    return w.scrim ? [...sheet, els.scrim, ...base] : base;
  };
  const docL = {};
  w.document.addEventListener = (t, f) => (docL[t] ||= new Set()).add(f);
  w.document.removeEventListener = (t, f) => docL[t]?.delete(f);
  w.docFire = (t, target) => [...(docL[t] || [])].forEach(f => f({ type: t, target }));
  w.scrimEl = els.scrim; w.docL = docL;
  els.scrim.classList = { contains: c => c === 'scrim' };
  const q = w.document.querySelector;
  w.document.querySelector = s => (s === '.scrim' ? (w.scrim ? els.scrim : null) : q(s));
  // Open or close the dialog the way the page does: the overlay is added to / removed from the page.
  w.dialog = open => { w.scrim = open; w.mutate?.([{ addedNodes: open ? [{ nodeType: 1, classList: { contains: c => c === 'scrim' } }] : [], removedNodes: open ? [] : [{ nodeType: 1, classList: { contains: c => c === 'scrim' } }] }]); };
  return w;
}
const nav16 = async (bridge = 16) => { TH.bridge = bridge; TH.calls = []; return import('../src/navtheme.js?th' + ++nth); };

test('bridge 16: top is the colour at the top of the page (the header), separately from the bottom', async () => {
  const T = await nav16();
  const w = page16();
  assert.deepEqual(T.fullTheme(w), { dark: false, background: '#ffffff', top: '#1b2a41', forced: false, transient: false });
  w.colors.hdr = 'rgb(0, 0, 0)'; w.colors.bbar = 'rgb(17, 17, 17)';
  assert.deepEqual(T.fullTheme(w), { dark: false, background: '#111111', top: '#000000', forced: false, transient: false });
  delete w.colors.hdr; delete w.colors.body;   // nothing solid at the top: the header colour for the theme
  assert.equal(T.fullTheme(w).top, THEME_COLOR.light);
  w.document.documentElement.setAttribute('data-theme', 'dark');
  assert.equal(T.fullTheme(w).top, THEME_COLOR.dark);
  w.document.documentElement.setAttribute('data-amoled', '');
  assert.equal(T.fullTheme(w).top, '#000000');
});

test('bridge 16: forced is true exactly for Light, Dark and AMOLED (Follow system: false), on either system', async () => {
  const T = await nav16();
  for (const sysDark of [false, true]) for (const stored of [undefined, ...THEMES, 'nonsense']) {
    const w = page16({ sysDark, stored });
    applyTheme(w);
    assert.equal(T.fullTheme(w).forced, stored === 'light' || stored === 'dark' || stored === 'amoled', `${stored} on a ${sysDark ? 'dark' : 'light'} system`);
  }
});

test('bridge 16: picking Dark on a dark system re-sends with forced (same colours), and back to Follow system', async () => {
  const T = await nav16();
  const w = page16({ sysDark: true, theme: 'dark' });
  w.colors = { hdr: 'rgb(11, 19, 34)', bbar: 'rgb(30, 41, 59)', body: 'rgb(15, 23, 42)' };
  applyTheme(w);
  const stop = T.watchTheme(w);
  const base = { dark: true, background: '#1e293b', top: '#0b1322', transient: false };
  assert.deepEqual(TH.calls.map(c => c), [{ dark: true, background: '#1e293b' }], 'the stub records dark/background');
  assert.equal(T.sendTheme(w), null, 'unchanged: deduped on the whole payload');
  setThemePref('dark', w);
  assert.equal(TH.calls.length, 2, 'only forced changed: sent again');
  assert.deepEqual(TH.last, { ...base, forced: true });
  setThemePref('dark', w);
  assert.equal(TH.calls.length, 2, 'the same choice again: nothing');
  setThemePref('system', w);
  assert.equal(TH.calls.length, 3);
  assert.deepEqual(TH.last, { ...base, forced: false });
  stop();
});

test('bridge 16: transient while a dialog\'s overlay is open (both strips dimmed), not after it closes', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const T = await nav16();
  const w = page16({ stored: 'light' });
  applyTheme(w);
  const stop = T.watchTheme(w);
  assert.deepEqual(TH.last, { dark: false, background: '#ffffff', top: '#1b2a41', forced: true, transient: false });
  w.dialog(true);
  t.mock.timers.tick(260);
  // bottom: 255 * .55 + (15, 23, 42) * .45 = (147, 151, 159); top: (27, 42, 65) * .55 + (15, 23, 42) * .45 = (22, 33, 55)
  assert.deepEqual(TH.last, { dark: false, background: '#93979f', top: '#162137', forced: true, transient: true });
  w.dialog(false);
  t.mock.timers.tick(260);
  assert.deepEqual(TH.last, { dark: false, background: '#ffffff', top: '#1b2a41', forced: true, transient: false }, 'closed: the saved colours again');
  stop();
});

test('bridge 16: a sheet covering the top gives its own colour; a faded-out overlay blends nothing', async () => {
  const T = await nav16();
  const w = page16();
  w.scrim = true; w.bottomSheet = true;
  assert.deepEqual(T.fullTheme(w), { dark: false, background: '#ffffff', top: '#162137', forced: false, transient: true }, 'a sheet over the bottom only: its colour below, the dimmed header above');
  w.tallSheet = true;
  assert.deepEqual(T.fullTheme(w), { dark: false, background: '#ffffff', top: '#ffffff', forced: false, transient: true });
  w.tallSheet = w.bottomSheet = false; w.opacity.scrim = '0';
  assert.deepEqual(T.fullTheme(w), { dark: false, background: '#ffffff', top: '#1b2a41', forced: false, transient: true }, 'still open (fading): transient, colours undimmed');
});

test('bridge 15: sendTheme sends and returns exactly { dark, background } (no top/forced/transient)', async () => {
  const T = await nav16(15);
  const w = page16({ stored: 'amoled', theme: 'dark', amoled: true });
  w.scrim = true;
  const t = T.sendTheme(w);
  assert.deepEqual(Object.keys(t), ['dark', 'background']);
  assert.deepEqual(TH.last, t);
});

test('bridge 15/16: a slow fade still ends fully dimmed: re-checked when the overlay\'s animation or transition ends', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const T = await nav16();
  const w = page16({ stored: 'light' });
  applyTheme(w);
  const stop = T.watchTheme(w);
  w.opacity.scrim = '0.25';   // the phone is slow: a quarter faded in when the fixed wait is over
  w.dialog(true);
  t.mock.timers.tick(260);
  assert.notEqual(TH.last.background, '#93979f');
  w.opacity.scrim = '1';
  w.docFire('animationend', { classList: { contains: () => false } });   // the dialog's own pop-in: ignored
  const n = TH.calls.length;
  w.docFire('animationend', w.scrimEl);
  assert.equal(TH.calls.length, n + 1);
  assert.deepEqual(TH.last, { dark: false, background: '#93979f', top: '#162137', forced: true, transient: true });
  w.opacity.scrim = '0';   // closing: faded out, not yet removed
  w.docFire('transitionend', w.scrimEl);
  assert.deepEqual(TH.last, { dark: false, background: '#ffffff', top: '#1b2a41', forced: true, transient: true });
  w.dialog(false);
  assert.deepEqual(TH.last, { dark: false, background: '#ffffff', top: '#1b2a41', forced: true, transient: false });
  stop();
  assert.equal(w.docL.animationend.size + w.docL.transitionend.size, 0, 'stopped listening');
});
