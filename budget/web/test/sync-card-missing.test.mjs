// v1.73.4 QA: after the server lost this budget (deleted there), Settings › Sync & server showed
// "Connected" and an old "Last sync" while the header said "Error", and nothing on the Sync card said why.
// Settings read the sync state only when it was drawn and never listened for changes, so a sync that
// failed after the card was up changed the header (Shell listens) but not the card. Now the card listens
// (useSyncValue(syncCardKey)) and shows the reason: the sync's own error, or, before any sync has come
// back, /api/me's "no such budget". "Connected" still means signed in.
// Run from budget/web:  node --test test/
import 'fake-indexeddb/auto';
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// The modules' own timers (the minute sync, the write debounce) must not keep the test running.
const si = globalThis.setInterval; globalThis.setInterval = (...a) => { const t = si(...a); t.unref?.(); return t; };
const st = globalThis.setTimeout; globalThis.setTimeout = (...a) => { const t = st(...a); t.unref?.(); return t; };

const { missingBudgetText, syncCardError, syncCardKey } = await import('../src/synccard.js');
const src = f => readFileSync(new URL('../src/' + f, import.meta.url), 'utf8');

test('the reason text: the existing words in the app, "this browser" in a browser', () => {
  assert.equal(missingBudgetText(true), "Your server doesn't have this budget for you any more: it was deleted, or its owner stopped sharing it. Everything stays on this phone.");
  assert.equal(missingBudgetText(), missingBudgetText(true), 'the app by default');
  assert.match(missingBudgetText(false), /doesn't have this budget for you any more.*Everything stays on this browser\.$/);
});

test("the card's reason: the sync's error first, else /api/me's missing budget, else nothing", () => {
  const missing = { me: null, signedOut: false, missing: true, status: 404 };
  // Right after a restart: no sync has come back yet, but /api/me already said the budget is gone.
  assert.equal(syncCardError({ lastError: null, lastSync: null }, missing, true), missingBudgetText(true));
  assert.equal(syncCardError({ lastError: null }, missing, false), missingBudgetText(false));
  // The sync's own error wins (it is the newer, more specific answer).
  assert.equal(syncCardError({ lastError: 'Server unreachable' }, missing), 'Server unreachable');
  assert.equal(syncCardError({ lastError: missingBudgetText(true) }, null), missingBudgetText(true), 'after a restart, once the first sync came back');
  // Nothing known: no line.
  assert.equal(syncCardError({ lastError: null }, null), null);
  assert.equal(syncCardError({ lastError: null }, { me: { user: {} }, missing: false, status: 200 }), null);
  assert.equal(syncCardError({ lastError: null }, { me: null, signedOut: true, missing: false, status: 401 }), null, 'signed out says so on its own line');
  assert.equal(syncCardError(undefined, undefined), null);
});

test('syncCardKey changes with what the card shows, not with other sync traffic', () => {
  const s = { busy: false, lastError: null, lastSync: 1000, needsLogin: false, conflicts: 0, pending: 0, unreachable: false, online: true };
  const k = syncCardKey(s);
  assert.equal(syncCardKey({ ...s, busy: true, pending: 3, serverVersion: '9.9.9' }), k, 'a sync starting or a write: no redraw');
  for (const change of [{ lastError: missingBudgetText(true) }, { lastSync: 2000 }, { needsLogin: true }, { conflicts: 2 }, { unreachable: true }]) {
    assert.notEqual(syncCardKey({ ...s, ...change }), k, JSON.stringify(change));
  }
  assert.equal(typeof k, 'string', 'compared by value, so useSyncValue redraws only on a real change');
});

test('Settings: the Sync card listens to the sync state and shows the reason; "Connected" still means signed in', async () => {
  const st = src('views/Settings.jsx');
  assert.match(st, /const syncKey = useSyncValue\(syncCardKey\);/);
  assert.match(st, /loadMe\(\); loadKey\(\);\s*db\.outbox\.count\(\)\.then\(setPending\);\s*\}, \[syncKey\]\);/, 'asks /api/me again when the sync state changes');
  assert.match(st, /const syncErr = syncCardError\(syncState, meState, isNative\);/);
  assert.match(st, /\{syncErr && <div class="neg" role="status">\{syncErr\}<\/div>\}/);
  assert.doesNotMatch(st, /\{syncState\.lastError && /, 'no line that only reads the state as it was when drawn');
  assert.match(st, /meAsked \|\| meState \? meStateLabel\(meState, syncState\.needsLogin\) : 'Checking…'/, 'not "Not connected" before /api/me answers');
  // No new native call: works with any app version.
  assert.doesNotMatch(src('synccard.js'), /^\s*import\b|BudgetNative|callNative/m);
  // meStateLabel is unchanged: a missing budget is still "Connected" (signed in), signed out is "Not signed in".
  globalThis.window = { addEventListener() {}, dispatchEvent() {} };
  globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
  const p = await import('../src/platform.js?sync-card');
  assert.equal(p.meStateLabel({ me: null, signedOut: false, missing: true, status: 404 }), 'Connected');
  assert.equal(p.meStateLabel({ me: null, signedOut: true, missing: false, status: 401 }), 'Not signed in');
  delete globalThis.window;
});

// ---- store.js: the failed sync sets the reason and announces it (what the card now listens for) ---------
test('store: a 404 sync sets the reason and notifies listeners; app and browser wording', async () => {
  const mem = {};
  globalThis.localStorage = { getItem: k => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: k => { delete mem[k]; } };
  globalThis.__APP_VERSION__ = 'test'; globalThis.__CHANGELOG__ = [];
  globalThis.window = globalThis;
  globalThis.addEventListener ||= () => {};
  globalThis.dispatchEvent = () => true;
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true, writable: true });
  globalThis.__sc = { status: 200, native: true };
  const stub = `export const budgetId = () => 'main'; export const budgetDbName = () => 'budget-sync-card-test';
    export const isLocal = () => false; export const isNative = globalThis.__sc.native; export const haptic = () => {};
    export const apiFetch = async () => ({ ok: globalThis.__sc.status === 200, status: globalThis.__sc.status, json: async () => ({ cursor: 1, changes: {} }) });
    export const webServerBudget = () => null; export const switchBudget = async () => {};`;
  register('data:text/javascript,' + encodeURIComponent(`const stub = ${JSON.stringify(stub)};
export async function resolve(spec, ctx, next) {
  if (spec === './platform.js' && ctx.parentURL?.includes('/src/store.js?sync-card')) return { url: 'data:text/javascript,' + encodeURIComponent(stub + '\\n// ' + ctx.parentURL.split('?')[1]), shortCircuit: true };
  return next(spec, ctx);
}`));
  const store = await import('../src/store.js?sync-card-app');
  await store.sync();
  assert.equal(store.syncState.lastError, null);
  const synced = store.syncState.lastSync;
  assert.ok(synced, 'a working sync first');
  const keys = [];
  const off = store.subscribe(() => keys.push(syncCardKey(store.syncState)));
  globalThis.__sc.status = 404;   // the server budget was deleted
  await store.sync();
  off();
  assert.equal(store.syncState.lastError, missingBudgetText(true));
  assert.equal(store.syncState.lastSync, synced, 'Last sync keeps the last time it worked');
  assert.equal(store.syncState.needsLogin, false, 'still signed in');
  assert.ok(keys.length > 0 && keys.at(-1) !== syncCardKey({ ...store.syncState, lastError: null }), 'listeners hear about it, with the new key');
  assert.equal(syncCardError(store.syncState, null, true), missingBudgetText(true), 'the card shows it');
  // The browser build says "this browser".
  globalThis.__sc = { status: 404, native: false };
  const web = await import('../src/store.js?sync-card-web');
  await web.sync();
  assert.equal(web.syncState.lastError, missingBudgetText(false));
});
