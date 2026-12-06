// Browser push reminders and Hide balances: POST /api/push/subscribe carries hideAmounts (the server then
// sends "Payee $••••"), both when reminders are turned on and, re-posting this browser's subscription,
// whenever Hide balances is switched (and once per start). Re-posts carry updateOnly: true so the server
// never creates a subscription from them; only turning reminders on does. Fire-and-forget: a failure never reaches the switch. The Android
// app doesn't use web push, so it never posts. Fictional data only.
// Run from budget/web:  node --test test/push-hide.test.mjs
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const platform = `const S = globalThis.__ph;
  export const isNative = S.native;
  export const moneyHidden = () => S.hidden;
  export const serverBudgets = async () => { if (!S.budgets) throw new Error('no list'); return S.budgets; };`;
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(spec, ctx, next) {
  if (spec === './platform.js' && ctx.parentURL?.includes('/src/push.js')) return { url: 'data:text/javascript,' + encodeURIComponent(${JSON.stringify(platform)} + '\\n// ' + (ctx.parentURL.split('?')[1] || '')), shortCircuit: true };
  return next(spec, ctx);
}`));

const S = globalThis.__ph = { native: false, hidden: false, budgets: null };
const bus = new EventTarget();
globalThis.window = globalThis;
const listens = [];
globalThis.addEventListener = (type, f) => { listens.push(type); bus.addEventListener(type, f); };
globalThis.dispatchEvent = bus.dispatchEvent.bind(bus);
const posts = [];
let fail = false;
globalThis.fetch = async (url, opts) => { posts.push({ url, ...opts, body: JSON.parse(opts.body) }); if (fail) throw new Error('offline'); return { ok: true, json: async () => ({ id: 7 }) }; };
const SUB = { endpoint: 'https://push.example.test/send/abc', expirationTime: null, keys: { p256dh: 'BFakeKey', auth: 'fakeAuth' } };
const fakeSub = { endpoint: SUB.endpoint, toJSON: () => SUB };
let sub = fakeSub;
const setNavigator = sw => Object.defineProperty(globalThis, 'navigator', { value: sw === undefined ? {} : { serviceWorker: sw }, configurable: true, writable: true });
const withSub = () => setNavigator({ getRegistration: async () => ({ pushManager: { getSubscription: async () => sub } }) });
let n = 0;
const load = native => { S.native = native; return import('../src/push.js?ph' + ++n); };
const settle = () => new Promise(r => setTimeout(r, 10));
const privacy = async hidden => { S.hidden = hidden; dispatchEvent(new Event('budget:privacy')); await settle(); };

// Startup sync is scheduled for idle time: capture it so the tests decide when it runs.
const idle = [];
globalThis.requestIdleCallback = (f, o) => { idle.push({ f, o }); return idle.length; };
const runIdle = async () => { for (const { f } of idle.splice(0)) f(); await settle(); };

const browser = await load(false);
const startIdle = idle.splice(0);   // the browser copy's start-up job, run in the start-up tests below

test('turning reminders on posts the subscription with hideAmounts', async () => {
  posts.length = 0;
  for (const hidden of [false, true]) { S.hidden = hidden; await browser.postSubscription(fakeSub); }
  assert.deepEqual(posts.map(p => [p.url, p.method, p.headers['content-type']]), Array(2).fill(['/api/push/subscribe', 'POST', 'application/json']));
  assert.deepEqual(posts.map(p => p.body), [{ ...SUB, hideAmounts: false }, { ...SUB, hideAmounts: true }]);
  assert.ok(posts.every(p => !('updateOnly' in p.body)), 'the opt-in post may create a subscription');
  // main.jsx's enablePush uses it (no second, flag-less post), without updateOnly.
  const main = readFileSync(new URL('../src/main.jsx', import.meta.url), 'utf8');
  const en = main.slice(main.indexOf('export async function enablePush('), main.indexOf('export async function disablePush('));
  assert.match(en, /await postSubscription\(sub, \{ budget: webServerBudget\(\) \}\);/);
  assert.doesNotMatch(en, /updateOnly/);
  assert.doesNotMatch(en, /\/api\/push\/subscribe/);
});

test('switching Hide balances re-posts this browser\'s subscription with the new flag, update-only', async () => {
  withSub(); posts.length = 0;
  await privacy(true);
  await privacy(false);
  assert.deepEqual(posts.map(p => [p.url, p.body]), [['/api/push/subscribe', { ...SUB, hideAmounts: true, updateOnly: true }], ['/api/push/subscribe', { ...SUB, hideAmounts: false, updateOnly: true }]]);
  // Hide balances' switch (platform.js setMoneyHidden) is what fires the event.
  const plat = readFileSync(new URL('../src/platform.js', import.meta.url), 'utf8');
  const set = plat.slice(plat.indexOf('export function setMoneyHidden('), plat.indexOf('export const PEEK_MS'));
  assert.match(set, /dispatchEvent\(new Event\('budget:privacy'\)\)/);
});

test('no subscription, no service worker or no push: nothing is posted', async () => {
  posts.length = 0;
  sub = null; withSub(); await privacy(true);
  setNavigator({ getRegistration: async () => undefined }); await privacy(false);
  setNavigator({ getRegistration: async () => ({}) }); await privacy(true);
  setNavigator(undefined); await privacy(false);
  sub = fakeSub;
  assert.deepEqual(posts, []);
  assert.equal(await browser.pushPrivacyChanged(), false);
});

test('a failed post or lookup never throws (the switch keeps working)', async () => {
  withSub(); posts.length = 0; fail = true;
  const unhandled = []; const on = e => unhandled.push(e); process.on('unhandledRejection', on);
  try {
    await privacy(true);
    assert.equal(await browser.pushPrivacyChanged(), false);
    setNavigator({ getRegistration: async () => { throw new Error('no service worker'); } });
    assert.equal(await browser.pushPrivacyChanged(), false);
    await privacy(false);
  } finally { fail = false; process.off('unhandledRejection', on); }
  assert.equal(posts.length, 2, 'tried while it had a subscription');
  assert.deepEqual(unhandled, []);
});

test('in the Android app (native shell) web push isn\'t used: nothing is posted', async () => {
  withSub(); posts.length = 0;
  assert.deepEqual(listens, ['budget:privacy'], 'the browser copy listens');
  const native = await load(true);
  assert.deepEqual(listens, ['budget:privacy'], 'the app copy adds no listener');
  assert.equal(await native.pushPrivacyChanged(), false);
  assert.deepEqual(posts, []);
});

test('once per start, a browser with a subscription re-posts it with the current flag (old subscriptions get it)', async () => {
  assert.equal(startIdle.length, 1, 'scheduled for idle time, not run during start-up');
  assert.equal(startIdle[0].o?.timeout > 0, true, 'with a timeout so it still runs on a busy page');
  withSub(); posts.length = 0; S.hidden = true;
  startIdle[0].f(); await settle();
  assert.deepEqual(posts.map(p => [p.url, p.method, p.body]), [['/api/push/subscribe', 'POST', { ...SUB, hideAmounts: true, updateOnly: true }]], 'update-only: never subscribes this browser to a household it never opted in to');
  assert.equal(await browser.pushStartupSync(), false, 'only once per start');
  assert.equal(posts.length, 1);
  S.hidden = false;
});

test('start-up sync: nothing without a subscription, failures never throw', async () => {
  const unhandled = []; const on = e => unhandled.push(e); process.on('unhandledRejection', on);
  try {
    posts.length = 0; sub = null; withSub();
    await load(false); await runIdle();
    assert.deepEqual(posts, [], 'no subscription: nothing posted');
    setNavigator(undefined); await load(false); await runIdle();
    assert.deepEqual(posts, [], 'no service worker: nothing posted');
    sub = fakeSub;
    setNavigator({ getRegistration: async () => { throw new Error('no service worker'); } });
    const a = await load(false); idle.length = 0;
    assert.equal(await a.pushStartupSync(), false);
    withSub(); fail = true;
    const b = await load(false); idle.length = 0;
    assert.equal(await b.pushStartupSync(), false, 'a failed post resolves false');
    assert.equal(posts.length, 1, 'it did try');
  } finally { fail = false; sub = fakeSub; process.off('unhandledRejection', on); }
  assert.deepEqual(unhandled, []);
});

test('start-up sync in the Android app (native shell): not scheduled, nothing posted', async () => {
  withSub(); posts.length = 0; idle.length = 0;
  const native = await load(true);
  assert.equal(idle.length, 0, 'nothing scheduled');
  assert.equal(await native.pushStartupSync(), false);
  assert.deepEqual(posts, []);
});

// ---- re-posts reach every budget this browser knows (x-budget), not just the current main one ----
const FAMILY = { main: 'hh-maple', list: [{ id: 'hh-maple', name: 'Maple Street' }, { id: 'hh-cedar', name: 'Cedar Cabin' }] };

test('Hide balances re-posts once per known budget, each with x-budget and updateOnly', async () => {
  withSub(); posts.length = 0; S.budgets = FAMILY;
  try {
    S.hidden = true;
    assert.equal(await browser.pushPrivacyChanged(), true);   // what the budget:privacy listener runs (later loads add listeners of their own)
    assert.deepEqual(posts.map(p => [p.url, p.headers['x-budget'], p.body]).sort(),
      [['/api/push/subscribe', 'hh-cedar', { ...SUB, hideAmounts: true, updateOnly: true }], ['/api/push/subscribe', 'hh-maple', { ...SUB, hideAmounts: true, updateOnly: true }]]);
  } finally { S.budgets = null; S.hidden = false; }
});

test('start-up sync also re-posts to each known budget; a budget answering { id: null } is ignored', async () => {
  withSub(); posts.length = 0; S.budgets = FAMILY;
  const real = globalThis.fetch;
  globalThis.fetch = async (url, opts) => { posts.push({ url, ...opts, body: JSON.parse(opts.body) }); return { ok: true, json: async () => ({ id: opts.headers['x-budget'] === 'hh-cedar' ? null : 7 }) }; };
  try {
    const a = await load(false); idle.length = 0;
    assert.equal(await a.pushStartupSync(), true);
    assert.deepEqual(posts.map(p => p.headers['x-budget']).sort(), ['hh-cedar', 'hh-maple']);
    assert.ok(posts.every(p => p.body.updateOnly === true));
  } finally { globalThis.fetch = real; S.budgets = null; }
});

test('one budget failing still posts to the others and never throws; no list: one plain post', async () => {
  withSub(); S.budgets = FAMILY;
  const real = globalThis.fetch;
  posts.length = 0;
  globalThis.fetch = async (url, opts) => { posts.push({ url, ...opts, body: JSON.parse(opts.body) }); if (opts.headers['x-budget'] === 'hh-maple') throw new Error('offline'); return { ok: true, json: async () => ({ id: 3 }) }; };
  try {
    assert.equal(await browser.pushPrivacyChanged(), true, 'one went out');
    assert.equal(posts.length, 2);
  } finally { globalThis.fetch = real; S.budgets = null; }
  posts.length = 0;
  assert.equal(await browser.pushPrivacyChanged(), true);
  assert.equal(posts.length, 1);
  assert.ok(!('x-budget' in posts[0].headers), 'the server picks (as before)');
});

test('turning reminders on stays a single post for the current budget', async () => {
  posts.length = 0; S.budgets = FAMILY;
  try { await browser.postSubscription(fakeSub); } finally { S.budgets = null; }
  assert.equal(posts.length, 1);
  assert.ok(!('x-budget' in posts[0].headers));
  assert.ok(!('updateOnly' in posts[0].body));
});

test('turning reminders on subscribes the budget that is open: x-budget for a non-main one, none for main; never updateOnly', async () => {
  // The real platform.js: webServerBudget() is the open server budget in a browser, null for your main one.
  const store = new Map();
  globalThis.localStorage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) };
  try {
    const { webServerBudget } = await import('../src/platform.js?ph-open');
    posts.length = 0; S.budgets = FAMILY;
    store.set('budget.serverBudget', 'hh-cedar');   // Cedar Cabin is open (not the main budget)
    assert.equal(webServerBudget(), 'hh-cedar');
    await browser.postSubscription(fakeSub, { budget: webServerBudget() });   // as main.jsx enablePush does
    store.delete('budget.serverBudget');   // the main budget is open
    assert.equal(webServerBudget(), null);
    await browser.postSubscription(fakeSub, { budget: webServerBudget() });
    assert.deepEqual(posts.map(p => [p.url, p.method, p.headers['x-budget']]), [['/api/push/subscribe', 'POST', 'hh-cedar'], ['/api/push/subscribe', 'POST', undefined]]);
    assert.ok(!('x-budget' in posts[1].headers), 'main: no header, so the server picks your main budget');
    assert.ok(posts.every(p => !('updateOnly' in p.body)), 'the opt-in may create the subscription');
    assert.ok(posts.every(p => !('budget' in p.body)), 'the budget goes in the header, not the body');
  } finally { S.budgets = null; delete globalThis.localStorage; }
});
