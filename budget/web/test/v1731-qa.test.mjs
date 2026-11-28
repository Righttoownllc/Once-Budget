// QA v1.73.1:
// - A 404 from /api/sync after a 401 clears "Pair this phone again to sync": the server accepted the device.
// - What's new only shows when a budget's screens move forward, never for a downgrade (disconnecting drops
//   the app back to its built-in, older screens) and not again on coming back up.
// - "Pair again with a code" isn't offered while the server's mode is unknown, unless the phone holds a key
//   (or the app is too old to say).
// Run from budget/web:  node --test test/
import 'fake-indexeddb/auto';
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const mem = {};
globalThis.localStorage = { getItem: k => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: k => { delete mem[k]; } };
const clear = () => { for (const k of Object.keys(mem)) delete mem[k]; };

// ---- platform.js, real, inside the app -----------------------------------------------------------
let n = 0;
async function app(budget, bridge = '13') {
  globalThis.window = {
    BudgetNative: {
      bridgeVersion: () => bridge, getMode: () => 'server', getBudget: () => budget,
      call: (id) => queueMicrotask(() => window.__nativeResolve(id, true, '{}')),
    },
  };
  return import('../src/platform.js?v1731-' + ++n);
}

test("What's new: 1.73.1 -> 1.72.0 -> 1.73.1 shows it at most once, never for the downgrade", async () => {
  clear();
  const p = await app('main');
  assert.equal(p.takeSeenVersion('1.73.1'), null);   // first run
  assert.equal(p.takeSeenVersion('1.72.0'), null, 'disconnected: the built-in older screens show nothing');
  assert.equal(mem['budget.seenVersion.main'], '1.73.1', 'the higher version is kept');
  assert.equal(p.takeSeenVersion('1.73.1'), null, 'reconnected: already seen');
  assert.equal(p.takeSeenVersion('1.73.1'), null);
});

test("What's new: coming from 1.72.0 to 1.73.1 then down and up again shows it exactly once", async () => {
  clear();
  const p = await app('main');
  assert.equal(p.takeSeenVersion('1.72.0'), null);
  const shown = ['1.73.1', '1.72.0', '1.73.1', '1.72.0', '1.73.1'].map(v => p.takeSeenVersion(v)).filter(Boolean);
  assert.deepEqual(shown, ['1.72.0']);
  assert.equal(p.takeSeenVersion('1.74.0'), '1.73.1', 'a real update after that still shows');
});

test("What's new: the old shared key still seeds a budget, and a downgrade from it shows nothing", async () => {
  clear();
  mem['budget.seenVersion'] = '1.73.0';
  const p = await app('b-2');
  assert.equal(p.takeSeenVersion('1.72.0'), null);
  assert.equal(mem['budget.seenVersion.b-2'], '1.73.0');
  assert.equal(p.takeSeenVersion('1.73.1'), '1.73.0');
  assert.equal(mem['budget.seenVersion'], '1.73.0', 'the old key is never written');
});

test('cmpVer orders versions numerically', async () => {
  const p = await app('main');
  assert.ok(p.cmpVer('1.73.1', '1.72.0') > 0);
  assert.ok(p.cmpVer('1.10.0', '1.9.9') > 0);
  assert.ok(p.cmpVer('1.72.0', '1.73.1') < 0);
  assert.equal(p.cmpVer('1.73', '1.73.0'), 0);
});

test('offersPairing truth table: unknown/open/password/cloudflare x paired true/false/undefined', async () => {
  const p = await app('main');
  const cfg = paired => ({ home: 'http://h:8085', ...(paired === undefined ? {} : { paired }) });
  const want = {
    //           paired: true   false  undefined
    unknown:  [true, false, true],    // undefined = an app before bridge 13, which doesn't report it
    open:     [true, false, false],
    password: [true, true, true],
    cloudflare: [true, false, false],
  };
  for (const [mode, row] of Object.entries(want)) {
    [true, false, undefined].forEach((paired, i) => {
      const got = p.offersPairing(cfg(paired), mode === 'unknown' ? null : mode);
      assert.equal(got, row[i], `${mode} × paired ${paired}`);
    });
  }
  const old = await app('main', '11');   // no pairing at all
  assert.equal(old.offersPairing(cfg(true), 'password'), false);
});

// ---- store.js sync, platform stubbed ------------------------------------------------------------
test('a 401 then a 404 clears needsLogin; the 404 message stays', async () => {
  globalThis.__APP_VERSION__ = 'test'; globalThis.__CHANGELOG__ = [];
  globalThis.window = globalThis;
  globalThis.addEventListener ||= () => {};
  globalThis.dispatchEvent = () => true;
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true, writable: true });
  const si = globalThis.setInterval; globalThis.setInterval = (...a) => { const t = si(...a); t.unref?.(); return t; };
  const st = globalThis.setTimeout; globalThis.setTimeout = (...a) => { const t = st(...a); t.unref?.(); return t; };
  globalThis.__status = 401; globalThis.__switched = [];
  globalThis.__webBudget = null;
  const stub = `export const budgetId = () => 'main'; export const budgetDbName = () => 'budget-v1731-test';
    export const isLocal = () => false; export const isNative = false; export const haptic = () => {};
    export const apiFetch = async () => ({ ok: false, status: globalThis.__status, json: async () => ({}) });
    export const webServerBudget = () => globalThis.__webBudget; export const switchBudget = async id => { globalThis.__switched.push(id); };`;
  register('data:text/javascript,' + encodeURIComponent(`const stub = ${JSON.stringify(stub)};
export async function resolve(spec, ctx, next) {
  if (spec === './platform.js' && ctx.parentURL?.includes('/src/store.js')) return { url: 'data:text/javascript,' + encodeURIComponent(stub), shortCircuit: true };
  return next(spec, ctx);
}`));
  const store = await import('../src/store.js?v1731');
  await store.sync();
  assert.equal(store.syncState.needsLogin, true);
  assert.equal(store.syncState.lastError, 'Not signed in');
  globalThis.__status = 404;   // re-paired with a server that doesn't have this budget
  await store.sync();
  assert.equal(store.syncState.needsLogin, false, '"Pair this phone again" goes away');
  assert.match(store.syncState.lastError, /doesn't have this budget/);
  // In a browser on a server budget, a 404 still switches to the main budget, and clears needsLogin too.
  globalThis.__status = 401; await store.sync();
  assert.equal(store.syncState.needsLogin, true);
  globalThis.__status = 404; globalThis.__webBudget = 'b-2'; await store.sync();
  assert.equal(store.syncState.needsLogin, false);
  assert.deepEqual(globalThis.__switched, ['main']);
});
