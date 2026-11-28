// v1.71.0: /api/sync may answer with `adjusted` (rows this device just sent that the server stored
// differently). The server's copy wins, unless the row was edited again here and is still waiting
// in the outbox. Older servers don't send the field, which must change nothing.
// Run from budget/web:  node --test test/
import 'fake-indexeddb/auto';
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.__APP_VERSION__ = 'test'; globalThis.__CHANGELOG__ = [];
globalThis.window = globalThis;
globalThis.addEventListener ||= () => {};
globalThis.dispatchEvent = () => true;
Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true, writable: true });
const si = globalThis.setInterval; globalThis.setInterval = (...a) => { const t = si(...a); t.unref?.(); return t; };
const st = globalThis.setTimeout; globalThis.setTimeout = (...a) => { const t = st(...a); t.unref?.(); return t; };
// The server's answer to the next /api/sync, set by each test; what was sent is kept.
globalThis.__syncReply = null; globalThis.__sent = [];
const stubs = {
  'platform.js': `export const budgetId = () => 'main'; export const budgetDbName = () => 'budget-sync-adjusted-test';
    export const isLocal = () => false; export const isNative = false; export const haptic = () => {};
    export const apiFetch = async (url, opts) => { globalThis.__sent.push(JSON.parse(opts.body)); const body = await globalThis.__syncReply(JSON.parse(opts.body));
      return { ok: true, status: 200, json: async () => body }; };
    export const webServerBudget = () => null; export const switchBudget = async () => {};`,
};
const hooks = `const stubs = ${JSON.stringify(stubs)};
export async function resolve(spec, ctx, next) {
  const f = spec.split('/').pop();
  if (spec.startsWith('.') && stubs[f] && ctx.parentURL?.includes('/src/')) return { url: 'data:text/javascript,' + encodeURIComponent(stubs[f]), shortCircuit: true };
  return next(spec, ctx);
}`;
register('data:text/javascript,' + encodeURIComponent(hooks));
const store = await import('../src/store.js');
const { db } = store;

const empty = () => Object.fromEntries(store.TABLES.map(t => [t, []]));
const reply = (extra = {}) => ({ cursor: 1, changes: empty(), version: 'test', ...extra });
const mirrored = async (t, id) => (await store.liveRows(t)).find(r => r.id === id);

test('an adjusted row replaces the local copy even when the local updated_at is later', async () => {
  const sent = await store.put('transactions', { id: 'tx-adj', account_id: 'a', date: '2026-11-01', amount: -500, payee: 'Fast clock' });
  await store.liveRows('transactions');   // the in-memory copy is in use
  const serverRow = { ...sent, payee: 'Fast clock', updated_at: sent.updated_at - 60 * 60 * 1000 };   // clamped earlier
  globalThis.__syncReply = () => reply({ adjusted: { transactions: [serverRow] } });
  await store.sync();
  assert.equal(store.syncState.lastError, null);
  assert.equal((await db.transactions.get('tx-adj')).updated_at, serverRow.updated_at, 'stored row is the server\'s');
  assert.equal((await mirrored('transactions', 'tx-adj')).updated_at, serverRow.updated_at, 'in-memory copy too');
  assert.equal(await db.outbox.count(), 0);
});

test('an adjusted row does not overwrite an edit made while the sync was in flight', async () => {
  const sent = await store.put('transactions', { id: 'tx-pend', account_id: 'a', date: '2026-11-02', amount: -700, payee: 'First' });
  const serverRow = { ...sent, payee: 'First (server)', updated_at: sent.updated_at - 1000 };
  globalThis.__syncReply = async () => {
    // A newer edit lands after the outbox was read but before the answer is applied.
    await store.put('transactions', { ...sent, payee: 'Second' });
    return reply({ adjusted: { transactions: [serverRow] } });
  };
  await store.sync();
  assert.equal((await db.transactions.get('tx-pend')).payee, 'Second', 'local edit kept');
  assert.equal((await mirrored('transactions', 'tx-pend')).payee, 'Second');
  const pending = await db.outbox.toArray();
  assert.ok(pending.some(o => o.tbl === 'transactions' && o.row_id === 'tx-pend'), 'still queued to send');
  // Next sync sends it; no adjustment this time.
  globalThis.__sent = []; globalThis.__syncReply = () => reply();
  await store.sync();
  assert.equal(globalThis.__sent[0].changes.transactions.find(r => r.id === 'tx-pend').payee, 'Second');
  assert.equal((await db.transactions.get('tx-pend')).payee, 'Second');
});

test('a pending edit to a different table with the same id does not block an adjustment', async () => {
  const sent = await store.put('categories', { id: 'same-id', group_id: 'g', name: 'Cat', goal_type: 'monthly' });
  const serverRow = { ...sent, name: 'Cat (server)', updated_at: sent.updated_at - 1000 };
  globalThis.__syncReply = async () => {
    await store.setPref('same-id', 'x');
    return reply({ adjusted: { categories: [serverRow] } });
  };
  await store.sync();
  assert.equal((await db.categories.get('same-id')).name, 'Cat (server)');
});

test('no adjusted field (an older server) changes nothing', async () => {
  const sent = await store.put('transactions', { id: 'tx-old', account_id: 'a', date: '2026-11-03', amount: -900, payee: 'Old server' });
  const before = await db.transactions.toArray();
  globalThis.__syncReply = () => reply();
  await store.sync();
  assert.equal(store.syncState.lastError, null);
  assert.deepEqual(await db.transactions.toArray(), before);
  assert.deepEqual(await db.transactions.get('tx-old'), sent);
  assert.equal(await db.outbox.count(), 0);
});

test('adjusted entries for unknown tables or malformed rows are ignored', async () => {
  await store.put('transactions', { id: 'tx-junk', account_id: 'a', date: '2026-11-04', amount: -100, payee: 'Junk' });
  const before = await db.transactions.toArray();
  globalThis.__syncReply = () => reply({ adjusted: { outbox: [{ id: 1 }], meta: [{ key: 'cursor', id: 'cursor' }], transactions: [null, {}], bogus: 'x' } });
  await store.sync();
  assert.equal(store.syncState.lastError, null);
  assert.deepEqual(await db.transactions.toArray(), before);
  assert.equal(await store.getMeta('cursor'), 1);
});
