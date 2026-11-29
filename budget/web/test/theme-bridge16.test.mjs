// Bridge 16 ui.theme, end to end through the real platform.js (window.BudgetNative faked, as in
// signed-screens.test.mjs): the exact payload the shell gets per bridge version.
// - bridge 16: {dark, background, top, forced, transient}, always all five, the right types and formats;
// - bridge 15: exactly {dark, background} (what 1.73.4 sends), even when a caller passes more;
// - bridge 14: no ui.theme call;
// - deduped on the whole payload; the forced re-send on a system change still happens.
// Run from budget/web:  node --test test/
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';

// navtheme.js imports './platform.js', which reads window.BudgetNative once: give each navtheme copy its own
// platform.js copy (same query), loaded after this test's fake bridge is in place.
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(spec, ctx, next) {
  if (spec === './platform.js' && ctx.parentURL?.includes('/src/navtheme.js?')) {
    const r = await next(spec, ctx);
    return { ...r, url: r.url + '?' + ctx.parentURL.split('?')[1], shortCircuit: true };
  }
  return next(spec, ctx);
}`));

let n = 0;
/** A fresh navtheme.js + platform.js over a fake shell of this bridge version; calls: what ui.theme got. */
async function shell(version) {
  const calls = [];
  globalThis.window = {
    BudgetNative: {
      bridgeVersion: () => String(version),
      getMode: () => 'local',
      call: (id, method, json) => {
        calls.push({ method, args: JSON.parse(json) });
        queueMicrotask(() => window.__nativeResolve(id, true, JSON.stringify({ ok: true })));
      },
    },
  };
  const T = await import('../src/navtheme.js?b' + version + '-' + ++n);
  const P = await import('../src/platform.js?b' + version + '-' + n);
  return { T, P, calls, themes: () => calls.filter(c => c.method === 'ui.theme').map(c => c.args) };
}

/** A page (fictional colours): header at the top, bottom bar at the bottom, optional dialog overlay. */
function page({ stored, theme = 'dark', amoled = false, sysDark = false } = {}) {
  const store = new Map(stored ? [['budget.theme', stored]] : []);
  const attrs = new Map([['data-theme', theme], ...(amoled ? [['data-amoled', '']] : [])]);
  const listeners = {}, mq = new Set();
  const el = cls => ({ cls });
  const hdr = el('hdr'), bbar = el('bbar'), body = el('body'), scrim = el('scrim');
  const w = {
    innerWidth: 400, innerHeight: 800, sysDark, scrim: false,
    colors: { hdr: 'rgb(0, 0, 0)', bbar: 'rgb(10, 10, 10)', body: 'rgb(0, 0, 0)', scrim: 'rgba(15, 23, 42, 0.45)' },
    localStorage: { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) },
    matchMedia: () => ({ get matches() { return w.sysDark; }, addEventListener: (_, f) => mq.add(f), removeEventListener: (_, f) => mq.delete(f) }),
    document: {
      body, hidden: false,
      documentElement: { getAttribute: k => (attrs.has(k) ? attrs.get(k) : null), hasAttribute: k => attrs.has(k) },
      elementsFromPoint: (x, y) => [...(w.scrim ? [scrim] : []), y < 60 ? hdr : bbar, body],
      querySelector: s => (s === '.scrim' && w.scrim ? scrim : null),
      addEventListener() {}, removeEventListener() {},
    },
    getComputedStyle: e => ({ backgroundColor: w.colors[e.cls] ?? 'rgba(0, 0, 0, 0)', opacity: '1' }),
    requestAnimationFrame: f => f(),
    addEventListener: (t, f) => (listeners[t] ||= new Set()).add(f), removeEventListener: (t, f) => listeners[t]?.delete(f),
    flip: d => { w.sysDark = d; for (const f of mq) f(); },
  };
  return w;
}
const HEX = /^#[0-9a-f]{6}$/;

test('bridge 16: every ui.theme carries dark, background, top, forced and transient, well formed', async () => {
  const { T, themes } = await shell(16);
  const w = page({ stored: 'amoled', amoled: true });
  T.sendTheme(w);
  assert.deepEqual(themes(), [{ dark: true, background: '#0a0a0a', top: '#000000', forced: true, transient: false }]);
  w.scrim = true;
  T.sendTheme(w);
  // (10, 10, 10) * .55 + (15, 23, 42) * .45 = (12, 16, 24); (0, 0, 0) * .55 + … = (7, 10, 19)
  assert.deepEqual(themes()[1], { dark: true, background: '#0c1018', top: '#070a13', forced: true, transient: true });
  for (const a of themes()) {
    assert.deepEqual(Object.keys(a).sort(), ['background', 'dark', 'forced', 'top', 'transient']);
    assert.match(a.background, HEX); assert.match(a.top, HEX);
    assert.equal(typeof a.dark, 'boolean'); assert.equal(typeof a.forced, 'boolean'); assert.equal(typeof a.transient, 'boolean');
  }
});

test('bridge 16: Follow system sends forced false; deduped on the whole payload', async () => {
  const { T, themes } = await shell(16);
  const w = page({ theme: 'dark', sysDark: true });
  T.sendTheme(w); T.sendTheme(w);
  assert.equal(themes().length, 1);
  assert.equal(themes()[0].forced, false);
  w.localStorage.setItem('budget.theme', 'dark');   // same colours, now picked on purpose
  T.sendTheme(w);
  assert.equal(themes().length, 2);
  assert.equal(themes()[1].forced, true);
  w.scrim = true; w.colors.scrim = 'rgba(0, 0, 0, 0)';   // an overlay with no dimming yet: transient alone changes
  T.sendTheme(w);
  assert.equal(themes().length, 3);
  assert.deepEqual({ ...themes()[2], transient: false }, themes()[1]);
});

test('bridge 16: a fixed theme is still re-sent on a system dark-mode change (now and RESEND_MS later)', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { T, themes } = await shell(16);
  const w = page({ stored: 'light', theme: 'light' });
  w.colors = { hdr: 'rgb(27, 42, 65)', bbar: 'rgb(255, 255, 255)', body: 'rgb(244, 245, 247)' };
  const stop = T.watchTheme(w);
  w.flip(true);
  t.mock.timers.tick(T.RESEND_MS);
  const light = { dark: false, background: '#ffffff', top: '#1b2a41', forced: true, transient: false };
  assert.deepEqual(themes(), [light, light, light]);
  stop();
});

test('bridge 15: exactly { dark, background }, whatever the caller passes', async () => {
  const { T, P, themes } = await shell(15);
  const w = page({ stored: 'amoled', amoled: true });
  w.scrim = true;
  assert.deepEqual(Object.keys(T.sendTheme(w)), ['dark', 'background']);
  await P.setUiTheme(true, '#000000', { top: '#000000', forced: true, transient: true });
  assert.deepEqual(themes(), [{ dark: true, background: '#0c1018' }, { dark: true, background: '#000000' }]);
  assert.equal(P.hasUiTheme(), true);
  assert.equal(P.hasUiThemeTop(), false);
});

test('bridge 14: no ui.theme call', async () => {
  const { T, P, themes } = await shell(14);
  assert.equal(T.sendTheme(page()), null);
  assert.equal(await P.setUiTheme(true, '#000000', { forced: true }), null);
  assert.deepEqual(themes(), []);
});
