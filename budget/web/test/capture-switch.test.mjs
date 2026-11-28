// Tap-to-pay purchase opened from the notification when the app has to switch budgets first (QA, v1.73.0).
// The shell switches to the budget purchases go to and loads its page. That page shares the purchase
// ("capture:<id>" setting) as soon as its data loads, and in the same redraw the Quick add check
// (captures.takeLaunch → refreshCaptures) re-reads the list. Before the fix the purchase was already
// marked shared while the page's copy of the data didn't have the setting yet, so merge() read it as
// "logged or dismissed on another device", took it off the phone's queue, and Quick add never opened
// (the banner then showed it as caught on another phone). Same code in v1.72.0 (HEAD).
// Run from budget/web:  node --test test/
//
// store.js, platform.js, features.js and budget.js are stubs; the test drives captures.js the way
// main.jsx does: refreshCaptures() at launch, setCaptureData() on every data change.
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const stubs = {
  'store.js': `const S = globalThis.__cap;
    export const setPref = (k, v) => { S.setPrefs.push([k, v]); return S.setPrefResult(); };
    export const put = async (t, r) => r; export const remove = async (t, id) => { S.removed.push(id); };
    export const canChangeAll = () => true; export const canAddPurchases = () => true; export const actorName = () => 'Me';
    export const syncState = { lastSync: null };`,
  'platform.js': `const S = globalThis.__cap;
    export const listCaptures = async () => S.native.slice(); export const finishCapture = async id => { S.finished.push(id); };
    export const onNative = () => () => {}; export const isNative = false; export const isLocal = () => false; export const callNative = async () => null;
    export const captureBudget = () => 'b2'; export const budgetId = () => 'b2'; export const BRIDGE_VERSION = 13;
    export const hasDismissedList = () => false; export const dismissedCaptures = async () => [];`,
  'features.js': `export const applyRules = () => ({ rule: null }); export const ruleKey = s => (s || '').toLowerCase(); export const getDefaultAccount = () => null;`,
  'budget.js': `export const payeeMemory = () => ({}); export const monthView = () => ({ groups: [] }); export const ym = () => '2026-11'; export const fmt = String;`,
};
const hooks = `const stubs = ${JSON.stringify(stubs)};
export async function resolve(spec, ctx, next) {
  const f = spec.split('/').pop();
  if (spec.startsWith('.') && stubs[f] && ctx.parentURL?.includes('/src/')) return { url: 'data:text/javascript,' + encodeURIComponent(stubs[f]), shortCircuit: true };
  return next(spec, ctx);
}`;
register('data:text/javascript,' + encodeURIComponent(hooks));

const store = new Map();
globalThis.localStorage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) };
const S = globalThis.__cap = { native: [], setPrefs: [], finished: [], removed: [], setPrefResult: () => Promise.resolve() };

const cap = { id: 'c1', amount: 1250, merchant: 'CAFE', card: 'Visa', last4: '1234', postedAt: 1000 };
const data = prefs => ({ prefs, txs: [], accounts: [], categories: [], rules: [] });
const withPref = () => data({ 'capture:c1': JSON.stringify({ ...cap, by: 'Me' }) });
let n = 0, launch = null;
/** A fresh page load (new module state), with this phone's localStorage kept; like main.jsx, it reads
 *  the phone's queue at once, before the budget's data has loaded. */
async function page(native = [cap]) {
  Object.assign(S, { native, setPrefs: [], finished: [], removed: [] });
  const C = await import('../src/captures.js?page' + ++n);
  launch = await C.refreshCaptures();
  return C;
}
const tick = () => new Promise(r => setTimeout(r, 0));

test('switched-to budget: the tapped purchase is still there for Quick add before the data has its setting', async () => {
  store.clear();
  const C = await page();
  // Page load: the launch check runs before the budget's data has loaded.
  let l = launch;
  assert.deepEqual(l.map(c => c.id), ['c1']);
  // Data loads (no capture:c1 yet): the page shares the purchase.
  C.setCaptureData(data({}));
  assert.deepEqual(S.setPrefs.map(([k]) => k), ['capture:c1']);
  // Same redraw: takeLaunch gave 'c1', and the Quick add check re-reads the list with that same old data.
  l = await C.refreshCaptures();
  const c = l.find(x => x.id === 'c1');
  assert.ok(c, 'the tapped purchase is found, so Quick add opens');
  assert.ok(!c.shared, 'it is this phone\'s own purchase, not "caught on another phone"');
  assert.deepEqual(S.finished, [], 'not taken off the phone\'s queue');
  // Any other pass before the data catches up (a sync redraw, say) keeps it too, and shares it only once.
  C.setCaptureData(data({}));
  await tick();
  assert.deepEqual(S.finished, []);
  assert.equal(S.setPrefs.length, 1);
  // The data catches up: still this phone's purchase.
  C.setCaptureData(withPref());
  l = C.captures();
  assert.deepEqual(l.map(x => [x.id, !!x.shared]), [['c1', false]]);
  assert.deepEqual(S.finished, []);
});

test('once the setting was seen, its removal still means "finished on another device"', async () => {
  store.clear();
  const C = await page();
  C.setCaptureData(data({}));        // shared
  C.setCaptureData(withPref());      // seen in the data
  C.setCaptureData(data({}));        // dismissed on another phone (or the web app)
  await tick();
  assert.deepEqual(S.finished, ['c1']);
  assert.deepEqual(C.captures(), []);
});

test('next page load: a purchase whose setting was seen and has since gone is finished; one never seen is shared', async () => {
  store.clear();
  let C = await page();
  C.setCaptureData(data({}));
  C.setCaptureData(withPref());
  // Reload (another budget switch, say) after it was dismissed elsewhere.
  C = await page();
  C.setCaptureData(data({}));
  await tick();
  assert.deepEqual(S.finished, ['c1']);

  // The page went away right after sharing, before its data showed the setting: kept, not dropped.
  store.clear();
  C = await page();
  C.setCaptureData(data({}));
  C = await page();
  C.setCaptureData(withPref());
  await tick();
  assert.deepEqual(S.finished, []);
  assert.deepEqual(C.captures().map(x => x.id), ['c1']);
});

test('sharing failed: the purchase stays on the phone and is shared again on the next pass', async () => {
  store.clear();
  const C = await page();
  S.setPrefResult = () => Promise.reject(new Error('Save failed'));
  C.setCaptureData(data({}));
  await tick();
  S.setPrefResult = () => Promise.resolve();
  C.setCaptureData(data({}));
  await tick();
  assert.deepEqual(S.finished, []);
  assert.equal(S.setPrefs.length, 2);
  assert.deepEqual(C.captures().map(x => x.id), ['c1']);
});
