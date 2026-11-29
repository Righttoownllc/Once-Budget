// v1.73.3, web side of three phone fixes. Run from budget/web:  node --test test/
// 1. A purchase the phone upgrades in place (same id, Android hid the details at first, then the phone
//    read them) is shared again, so other devices stop showing "amount hidden by Android". Only from the
//    phone holding it, once per new version, nothing for unchanged ones, and no loop.
// 2. Dismiss in the phone's notification (bridge 15, captures.dismissed → {ids}) clears the purchase's
//    shared copy like Dismiss in the app, so it isn't shown as "caught on another phone". Older apps: unchanged.
// 3. ui.theme (bridge 15): {dark, background: "#rrggbb"} when the theme is applied or changes; older apps: no call.
//
// store.js and platform.js are stubs (as in capture-switch.test.mjs); BRIDGE_VERSION comes from globalThis.__v.
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const stubs = {
  'store.js': `const S = globalThis.__v;
    export const setPref = (k, v) => { S.setPrefs.push([k, v]); return S.setPrefResult(); };
    export const put = async (t, r) => r; export const remove = async (t, id) => { S.removed.push([t, id]); };
    export const canChangeAll = () => S.canChange; export const canAddPurchases = () => true; export const actorName = () => 'Me';
    export const syncState = { lastSync: null };`,
  'platform.js': `const S = globalThis.__v;
    export const BRIDGE_VERSION = S.bridge;
    export const listCaptures = async () => S.native.slice(); export const finishCapture = async id => { S.finished.push(id); };
    export const onNative = () => () => {}; export const isNative = false; export const isLocal = () => false;
    export const callNative = async (m, a) => { S.calls.push([m, a]); return m === 'captures.dismissed' ? { ids: S.dismissed.slice() } : { ok: true }; };
    export const captureBudget = () => 'b1'; export const budgetId = () => 'b1';
    export const hasDismissedList = () => BRIDGE_VERSION >= 15;
    export const dismissedCaptures = () => (hasDismissedList() ? callNative('captures.dismissed').then(r => (Array.isArray(r?.ids) ? r.ids.map(String) : [])) : Promise.resolve([]));
    export const hasUiTheme = () => BRIDGE_VERSION >= 15;
    export const hasUiThemeTop = () => BRIDGE_VERSION >= 16;
    export const setUiTheme = (dark, background) => (hasUiTheme() ? callNative('ui.theme', { dark: !!dark, background }) : Promise.resolve(null));`,
  'features.js': `export const applyRules = () => ({ rule: null }); export const ruleKey = s => (s || '').toLowerCase(); export const getDefaultAccount = () => null;`,
  'budget.js': `export const payeeMemory = () => ({}); export const monthView = () => ({ groups: [] }); export const ym = () => '2026-11'; export const fmt = String;`,
};
const hooks = `const stubs = ${JSON.stringify(stubs)};
export async function resolve(spec, ctx, next) {
  const f = spec.split('/').pop();
  if (spec.startsWith('.') && stubs[f] && ctx.parentURL?.includes('/src/')) return { url: 'data:text/javascript,' + encodeURIComponent(stubs[f] + '\\n// ' + (ctx.parentURL.split('?')[1] || '')), shortCircuit: true };   // fresh stubs per page
  return next(spec, ctx);
}`;
register('data:text/javascript,' + encodeURIComponent(hooks));

const store = new Map();
globalThis.localStorage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) };
const S = globalThis.__v = { bridge: 15, native: [], dismissed: [], setPrefs: [], finished: [], removed: [], calls: [], canChange: true, setPrefResult: () => Promise.resolve() };

const hiddenCap = { id: 'c1', hidden: true, postedAt: 1000 };
const fullCap = { id: 'c1', amount: 1250, merchant: 'CORNER MART 4821', card: 'Maple Bank Debit', last4: '2468', postedAt: 1000, hidden: false };
const data = (prefs, txs = []) => ({ prefs, txs, accounts: [], categories: [], rules: [] });
const pref = (c, by = 'Me') => JSON.stringify({ id: c.id, amount: c.amount, merchant: c.merchant, card: c.card, last4: c.last4, postedAt: c.postedAt, hidden: !!c.hidden, by });
let n = 0;
/** A fresh page (new module state) with this bridge version and phone queue. */
async function page({ bridge = 15, native = [], dismissed = [] } = {}) {
  store.clear();
  Object.assign(S, { bridge, native, dismissed, setPrefs: [], finished: [], removed: [], calls: [], canChange: true, setPrefResult: () => Promise.resolve() });
  const C = await import('../src/captures.js?v' + ++n);
  await C.refreshCaptures();
  return C;
}
const tick = () => new Promise(r => setTimeout(r, 0));

// ---- 1. upgraded purchase is shared again ---------------------------------------------------------
test('upgraded in place: the phone shares the new details once; the matching copy stops it (no loop)', async () => {
  const C = await page({ native: [fullCap] });
  C.setCaptureData(data({ 'capture:c1': pref(hiddenCap, 'Alex') }));   // the old, hidden copy (shared by Alex's phone)
  await tick();
  assert.equal(S.setPrefs.length, 1);
  const [k, v] = S.setPrefs[0];
  assert.equal(k, 'capture:c1');
  const sent = JSON.parse(v);
  assert.deepEqual({ ...sent }, { id: 'c1', amount: 1250, merchant: 'CORNER MART 4821', card: 'Maple Bank Debit', last4: '2468', postedAt: 1000, hidden: false, by: 'Alex' }, 'new details, same catcher');
  // Redraws before the write comes back: not sent again.
  C.setCaptureData(data({ 'capture:c1': pref(hiddenCap, 'Alex') }));
  await C.refreshCaptures();
  assert.equal(S.setPrefs.length, 1);
  // The new copy arrives: nothing more, however often the data changes.
  for (let i = 0; i < 3; i++) C.setCaptureData(data({ 'capture:c1': v }));
  await C.refreshCaptures();
  assert.equal(S.setPrefs.length, 1);
  assert.deepEqual(C.captures().map(c => [c.id, !!c.shared, c.amount]), [['c1', false, 1250]]);
});

test('unchanged purchase: never shared again', async () => {
  const C = await page({ native: [fullCap] });
  for (let i = 0; i < 3; i++) C.setCaptureData(data({ 'capture:c1': pref(fullCap) }));
  await C.refreshCaptures();
  assert.deepEqual(S.setPrefs, []);
});

test('a device without the purchase on its queue (another phone, the browser) never rewrites the shared copy', async () => {
  const C = await page({ native: [] });
  C.setCaptureData(data({ 'capture:c1': pref(hiddenCap, 'Alex') }));
  await tick();
  assert.deepEqual(S.setPrefs, []);
  assert.deepEqual(C.captures().map(c => [c.id, !!c.shared, !!c.hidden]), [['c1', true, true]]);
});

test('sharing the new details failed: tried again on the next pass, then stops', async () => {
  const C = await page({ native: [fullCap] });
  S.setPrefResult = () => Promise.reject(new Error('offline'));
  C.setCaptureData(data({ 'capture:c1': pref(hiddenCap) }));
  await tick();
  S.setPrefResult = () => Promise.resolve();
  C.setCaptureData(data({ 'capture:c1': pref(hiddenCap) }));
  await tick();
  assert.equal(S.setPrefs.length, 2);
  C.setCaptureData(data({ 'capture:c1': pref(hiddenCap) }));
  await tick();
  assert.equal(S.setPrefs.length, 2);
});

// ---- 2. dismissed from the notification ----------------------------------------------------------------
test('bridge 15: a purchase dismissed in the notification has its shared copy removed once, quietly', async () => {
  const C = await page({ native: [], dismissed: ['c1'] });
  assert.ok(S.calls.some(([m]) => m === 'captures.dismissed'));
  const d = data({ 'capture:c1': pref(fullCap), 'capture:c2': pref({ ...fullCap, id: 'c2', postedAt: 2000 }) });
  C.setCaptureData(d);
  await tick();
  assert.deepEqual(S.removed, [['household_prefs', 'capture:c1']]);
  assert.deepEqual(C.captures().map(c => c.id), ['c2'], 'not shown as caught on another phone');
  // The same ids keep coming back (idempotent), the data hasn't caught up yet: no second delete.
  C.setCaptureData(d);
  await C.refreshCaptures();
  await C.refreshCaptures();
  assert.equal(S.removed.length, 1);
  assert.deepEqual(S.finished, [], 'nothing else touched on the phone');
  // The removal lands.
  C.setCaptureData(data({ 'capture:c2': pref({ ...fullCap, id: 'c2', postedAt: 2000 }) }));
  await C.refreshCaptures();
  assert.equal(S.removed.length, 1);
});

test('bridge 15: dismissed but already logged (cap-<id>), already gone, or still on the queue: left alone', async () => {
  let C = await page({ native: [], dismissed: ['c1', 'c3'] });
  C.setCaptureData(data({ 'capture:c1': pref(fullCap) }, [{ id: 'cap-c1' }]));
  await tick();
  assert.deepEqual(S.removed, [], 'logged: the save path clears it');
  C = await page({ native: [{ ...fullCap, id: 'c4' }], dismissed: ['c4'] });
  C.setCaptureData(data({ 'capture:c4': pref({ ...fullCap, id: 'c4' }) }));
  await tick();
  assert.deepEqual(S.removed, []);
  assert.deepEqual(C.captures().map(c => c.id), ['c4']);
});

test('bridge 15: someone else\'s purchase (you can only add purchases) is not removed', async () => {
  const C = await page({ native: [], dismissed: ['c1'] });
  S.canChange = false;
  C.setCaptureData(data({ 'capture:c1': pref(fullCap, 'Alex') }));
  await tick();
  assert.deepEqual(S.removed, []);
});

test('bridge 15: the list is read before the data loads; the removal waits for the data', async () => {
  const C = await page({ native: [], dismissed: ['c1'] });
  assert.deepEqual(S.removed, []);
  C.setCaptureData(data({ 'capture:c1': pref(fullCap) }));
  await tick();
  assert.deepEqual(S.removed, [['household_prefs', 'capture:c1']]);
});

test('bridge 14: no captures.dismissed call; the shared copy shows as before', async () => {
  const C = await page({ bridge: 14, native: [], dismissed: ['c1'] });
  C.setCaptureData(data({ 'capture:c1': pref(fullCap) }));
  await C.refreshCaptures();
  assert.ok(!S.calls.some(([m]) => m === 'captures.dismissed'));
  assert.deepEqual(S.removed, []);
  assert.deepEqual(C.captures().map(c => [c.id, !!c.shared]), [['c1', true]]);
});

test('Dismiss in the app still removes the shared copy (same path)', async () => {
  const C = await page({ native: [fullCap] });
  C.setCaptureData(data({ 'capture:c1': pref(fullCap) }));
  await C.doneCapture(fullCap);
  assert.deepEqual(S.finished, ['c1']);
  assert.deepEqual(S.removed, [['household_prefs', 'capture:c1']]);
});

// ---- 3. ui.theme ------------------------------------------------------------------------------------------
function fakeWindow({ dark = false, colors = {} } = {}) {
  const listeners = {}, mqListeners = new Set();
  const el = (cls, parent) => ({ cls, parentElement: parent });
  const html = el('html', null), body = el('body', html), bar = el('bbar', body), inner = el('blast', bar);
  const w = {
    dark, innerWidth: 400, innerHeight: 800, atBottom: inner,
    matchMedia: () => ({ get matches() { return w.dark; }, addEventListener: (_, f) => mqListeners.add(f), removeEventListener: (_, f) => mqListeners.delete(f) }),
    document: { body, documentElement: html, elementFromPoint: () => w.atBottom },
    getComputedStyle: e => ({ backgroundColor: (w.colors[e.cls] ?? 'rgba(0, 0, 0, 0)') }),
    colors,
    addEventListener: (t, f) => { (listeners[t] ||= new Set()).add(f); }, removeEventListener: (t, f) => listeners[t]?.delete(f),
    requestAnimationFrame: f => f(),
    fire: t => [...(listeners[t] || [])].forEach(f => f()),
    flip: d => { w.dark = d; [...mqListeners].forEach(f => f()); },
    els: { html, body, bar, inner },
  };
  return w;
}
async function themeModule(bridge) {
  S.bridge = bridge; S.calls = [];
  return import('../src/navtheme.js?t' + ++n);
}
const themeCalls = () => S.calls.filter(([m]) => m === 'ui.theme').map(([, a]) => a);

test('toHex reads computed colours; see-through ones are skipped', async () => {
  const T = await themeModule(15);
  assert.equal(T.toHex('rgb(30, 41, 59)'), '#1e293b');
  assert.equal(T.toHex('rgba(255, 255, 255, 1)'), '#ffffff');
  assert.equal(T.toHex('rgb(15 23 42 / 100%)'), '#0f172a');
  assert.equal(T.toHex('#FFF'), '#ffffff');
  assert.equal(T.toHex('rgba(0, 0, 0, 0)'), null);
  assert.equal(T.toHex('rgba(15, 23, 42, .5)'), null);
  assert.equal(T.toHex('transparent'), null);
});

test('bridge 15: sends {dark, background} at start, on a system theme change and a screen change; only changes', async () => {
  const T = await themeModule(15);
  const w = fakeWindow({ dark: false, colors: { bbar: 'rgb(255, 255, 255)', body: 'rgb(244, 245, 247)' } });
  const stop = T.watchTheme(w);
  assert.deepEqual(themeCalls(), [{ dark: false, background: '#ffffff' }], 'the bottom bar\'s colour, under its see-through text');
  w.fire('hashchange');
  assert.equal(themeCalls().length, 1, 'same theme: not sent again');
  w.colors = { bbar: 'rgb(30, 41, 59)', body: 'rgb(15, 23, 42)' };
  w.flip(true);
  assert.deepEqual(themeCalls().at(-1), { dark: true, background: '#1e293b' });
  w.atBottom = w.els.body;   // a screen without the bottom bar
  w.fire('hashchange');
  assert.deepEqual(themeCalls().at(-1), { dark: true, background: '#0f172a' });
  assert.equal(themeCalls().length, 3);
  stop();
  w.flip(false);
  assert.equal(themeCalls().length, 3, 'stopped');
  for (const a of themeCalls()) assert.match(a.background, /^#[0-9a-f]{6}$/);
});

test('bridge 15: nothing solid at the bottom: falls back to the page colour for the theme', async () => {
  const T = await themeModule(15);
  const w = fakeWindow({ dark: true, colors: {} });
  assert.deepEqual(T.sendTheme(w), { dark: true, background: '#0f172a' });
  assert.deepEqual(themeCalls(), [{ dark: true, background: '#0f172a' }]);
});

test('bridge 14: no ui.theme call', async () => {
  const T = await themeModule(14);
  const w = fakeWindow({ dark: true, colors: { bbar: 'rgb(30, 41, 59)' } });
  T.watchTheme(w);
  w.flip(false);
  w.fire('hashchange');
  assert.equal(T.sendTheme(w), null);
  assert.deepEqual(themeCalls(), []);
});
