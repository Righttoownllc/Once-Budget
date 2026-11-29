// v1.73.5: a phone budget is bound to one server budget id. Before, a phone budget linked to your MAIN
// server budget sent no X-Budget header, so when that budget was deleted the server answered for your
// next main budget: the phone silently synced with it and its waiting changes went into it.
// Real platform.js and store.js, with the app's shell and the server faked (fake-binding-server.mjs).
// Run from budget/web:  node --test test/
import 'fake-indexeddb/auto';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { fakeServer, fakeShell, nodeGlobals, TABLES } from './fake-binding-server.mjs';

nodeGlobals();
let S, sh;
// platform.js reads window.BudgetNative once, at import: hand every call on to this test's shell.
globalThis.BudgetNative = {
  bridgeVersion: () => '15',
  getMode: () => sh.native.getMode(), getBudget: () => 'main',
  call: (...a) => sh.native.call(...a),
};
const P = await import('../src/platform.js');
const store = await import('../src/store.js');
const connect = await import('../src/connect.js');
const { missingBudgetText } = await import('../src/synccard.js');
const { mainMovedText, pinMismatchText } = await import('../src/binding.js');
const { db, syncState } = store;

/** This phone's copy: budget `id`'s rows as downloaded from the server (meta as an install from before v1.73.5 has it). */
async function copyOf(id, { bound = null, epoch } = {}) {
  const b = S.budgets.get(id);
  for (const t of TABLES) await db[t].bulkPut(JSON.parse(JSON.stringify(b.data[t])));
  await store.setMeta('cursor', b.seq);
  await store.setMeta('epoch', epoch ?? b.epoch);
  if (bound) await store.setMeta('serverBudget', bound);
}
/** An edit made while offline: waiting in the outbox. */
async function offlineEdit(id = 'tx-offline') {
  await db.transactions.put({ id, account_id: 'a', date: '2026-11-20', amount: -1234, payee: 'Corner Bakery', deleted: 0, updated_at: Date.now() });
  await db.outbox.add({ tbl: 'transactions', row_id: id });
}
const sets = () => sh.calls.filter(([m]) => m === 'server.set').map(([, a]) => a);
const syncs = () => S.log.filter(l => l.path === '/api/sync');

beforeEach(async () => {
  for (const t of [...TABLES, 'outbox', 'meta', 'history']) await db[t].clear();
  Object.assign(syncState, { lastError: null, needsLogin: false, unreachable: false, lastSync: null });
  S = fakeServer().add('hh-home', 'Home').add('hh-trip', 'Beach Trip');
  sh = fakeShell(S);
});

test('first sync after the update pins the budget the phone follows (your main one) before anything is sent', async () => {
  await copyOf('hh-home');
  await offlineEdit();
  await store.sync();
  assert.equal(sh.prefs.serverBudget, 'hh-home', 'pinned in the shell');
  assert.equal(await store.getMeta('serverBudget'), 'hh-home', 'remembered with the copy');
  assert.deepEqual(syncs().map(l => l.budget), ['hh-home'], 'the one /api/sync already carried X-Budget');
  const meAt = S.log.findIndex(l => l.path === '/api/me'), syncAt = S.log.findIndex(l => l.path === '/api/sync');
  assert.ok(meAt >= 0 && meAt < syncAt, 'the id was learned before the sync');
  assert.ok(S.has('hh-home', 'transactions', 'tx-offline'));
  assert.equal(syncState.lastError, null);
});

test('server.set gets the saved addresses and service-token id back unchanged, and no secret (so it stays)', async () => {
  await copyOf('hh-home');
  const before = { ...sh.prefs };
  await store.sync();
  assert.deepEqual(sets(), [{ home: before.home, away: before.away, cfClientId: before.cfClientId, serverBudget: 'hh-home' }]);
  assert.equal(sh.prefs.home, before.home);
  assert.equal(sh.prefs.away, before.away);
  assert.equal(sh.prefs.cfClientId, before.cfClientId);
  assert.equal(sh.prefs.cfClientSecret, 'secret-1', 'secret kept');
  assert.equal(sh.prefs.loginMethod, 'browser');
  // pinArgs on its own: blanks stay blank (server.set would clear a field that's left out anyway).
  assert.deepEqual(P.pinArgs({ home: 'http://10.0.0.5:8085', away: '', cfClientId: '' }, 'x'), { home: 'http://10.0.0.5:8085', away: '', cfClientId: '', serverBudget: 'x' });
});

test('pinned, then the main budget is deleted on the server: the 404 reason, and the waiting edit goes nowhere', async () => {
  await copyOf('hh-home');
  await store.sync();   // pins hh-home
  await offlineEdit();
  S.remove('hh-home');   // the person's main budget is now Beach Trip
  assert.equal(S.main, 'hh-trip');
  await store.sync();
  assert.equal(syncState.lastError, missingBudgetText(true));
  assert.equal(syncState.needsLogin, false);
  assert.ok(!S.has('hh-trip', 'transactions', 'tx-offline'), 'not written into the other budget');
  assert.deepEqual(S.uploads().filter(u => u.budget !== 'hh-home'), [], 'no rows sent anywhere else');
  assert.equal(await db.outbox.count(), 1, 'the edit is still waiting on the phone');
  assert.ok(await db.transactions.get('tx-offline'), 'and still shown');
  assert.equal(sh.prefs.serverBudget, 'hh-home', 'still pinned to the deleted one');
  // Again later: same answer, still nothing sent.
  await store.sync();
  assert.equal(syncState.lastError, missingBudgetText(true));
  assert.ok(!S.has('hh-trip', 'transactions', 'tx-offline'));
});

test('a copy that knows its budget but lost the pin is pinned back to that one, not to the new main', async () => {
  await copyOf('hh-home', { bound: 'hh-home' });
  await offlineEdit();
  S.remove('hh-home');
  await store.sync();
  assert.equal(sh.prefs.serverBudget, 'hh-home');
  assert.equal(syncState.lastError, missingBudgetText(true));
  assert.ok(!S.has('hh-trip', 'transactions', 'tx-offline'));
  assert.equal(await db.outbox.count(), 1);
});

test('an install from before the fix whose main budget already moved: detected from its rows, nothing sent, not pinned', async () => {
  await copyOf('hh-home');   // no serverBudget in meta
  await offlineEdit();
  S.remove('hh-home');
  await store.sync();
  assert.equal(syncState.lastError, mainMovedText());
  assert.equal(sh.prefs.serverBudget, '', 'not pinned to the other budget');
  assert.deepEqual(syncs(), [], 'no /api/sync at all');
  assert.ok(!S.has('hh-trip', 'transactions', 'tx-offline'));
  // Checked once: the next sync doesn't download the other budget again.
  const boots = () => S.log.filter(l => l.path === '/api/bootstrap').length;
  const n = boots();
  await store.sync();
  assert.equal(boots(), n);
  assert.equal(syncState.lastError, mainMovedText());
  assert.deepEqual(syncs(), []);
});

test('an install from before the fix with a different epoch proves nothing: pinned to the current main (the known limit)', async () => {
  S.budgets.get('hh-trip').epoch = 1767000000000;   // Beach Trip was restored once
  await copyOf('hh-home', { epoch: 0 });
  S.remove('hh-home');
  await store.sync();
  assert.equal(sh.prefs.serverBudget, 'hh-trip');
});

test('pinned and remembered alike: syncs with X-Budget, no new pin', async () => {
  sh.prefs.serverBudget = 'hh-trip';
  await copyOf('hh-trip', { bound: 'hh-trip' });
  await offlineEdit();
  await store.sync();
  assert.deepEqual(sets(), []);
  assert.deepEqual(S.uploads(), [{ budget: 'hh-trip', sent: 1 }]);
  assert.equal(S.log.filter(l => l.path === '/api/me').length, 0, 'no extra request once pinned');
});

test('a budget pinned before v1.73.5 (added from the server) remembers its pin on the first sync', async () => {
  sh.prefs.serverBudget = 'hh-trip';
  await copyOf('hh-trip');
  await store.sync();
  assert.equal(await store.getMeta('serverBudget'), 'hh-trip');
  assert.deepEqual(sets(), []);
});

test('pin and copy disagree: nothing is sent', async () => {
  sh.prefs.serverBudget = 'hh-trip';
  await copyOf('hh-home', { bound: 'hh-home' });
  await offlineEdit();
  await store.sync();
  assert.equal(syncState.lastError, pinMismatchText());
  assert.deepEqual(syncs(), []);
  assert.ok(!S.has('hh-trip', 'transactions', 'tx-offline'));
});

test('offline (local) mode: no pin, no requests', async () => {
  sh.prefs.mode = 'local';
  await offlineEdit();
  await store.sync();
  await store.bootstrapIfEmpty();
  assert.deepEqual(sh.calls.filter(([m]) => m === 'server.set' || m === 'http' || m === 'server.get'), []);
  assert.equal(sh.prefs.serverBudget, '');
});

test('signed out or unreachable while learning the id: no pin and no sync, with the usual reason', async () => {
  await copyOf('hh-home');
  await offlineEdit();
  sh.unreachable = true;
  await store.sync();
  assert.equal(syncState.lastError, 'Server unreachable');
  assert.equal(syncState.unreachable, true);
  assert.equal(sh.prefs.serverBudget, '');
  sh.unreachable = false;
  const real = S.handle;
  S.handle = (m, p, b, x) => (p === '/api/me' ? { status: 401, body: { error: 'unauthenticated', needsLogin: true } } : real(m, p, b, x));
  await store.sync();
  assert.equal(syncState.lastError, 'Not signed in');
  assert.equal(syncState.needsLogin, true);
  assert.deepEqual(syncs(), []);
  S.handle = real;
});

test("the pin can't be saved: syncs on only while the main budget is still the remembered one", async () => {
  await copyOf('hh-home', { bound: 'hh-home' });
  sh.failSet = true;
  await offlineEdit();
  await store.sync();   // main is still hh-home: safe
  assert.ok(S.has('hh-home', 'transactions', 'tx-offline'));
  await offlineEdit('tx-offline-2');
  S.remove('hh-home');
  await store.sync();
  assert.equal(syncState.lastError, missingBudgetText(true));
  assert.ok(!S.has('hh-trip', 'transactions', 'tx-offline-2'));
  assert.equal(await db.outbox.count(), 1);
});

test('a fresh download (no copy yet) pins first, then downloads with the header', async () => {
  await store.bootstrapIfEmpty();
  assert.equal(sh.prefs.serverBudget, 'hh-home');
  assert.deepEqual(S.log.filter(l => l.path === '/api/bootstrap').map(l => l.budget), ['hh-home']);
  assert.equal(await store.getMeta('serverBudget'), 'hh-home');
  assert.ok(await db.accounts.get('hh-home-a1'));
});

test('new link to your main budget (Settings › Connect, Load it): pinned by id, remembered with the copy', async () => {
  sh.prefs.mode = 'local';
  const id = await connect.bindNewLink(undefined);
  assert.equal(id, 'hh-home');
  assert.equal(sh.prefs.serverBudget, 'hh-home');
  const boot = await connect.serverData();
  assert.equal(S.log.at(-1).budget, 'hh-home', 'downloaded with the header');
  await connect.useServer(boot, id);
  assert.equal(await store.getMeta('serverBudget'), 'hh-home');
  assert.equal(sh.prefs.mode, 'server');
  // Then the main budget is deleted: the 404 path, not Beach Trip.
  await offlineEdit();
  S.remove('hh-home');
  await store.sync();
  assert.equal(syncState.lastError, missingBudgetText(true));
  assert.ok(!S.has('hh-trip', 'transactions', 'tx-offline'));
});

test('new link to your main budget with an old pin left from before (to a deleted budget): pinned to main by id', async () => {
  sh.prefs.mode = 'local'; sh.prefs.serverBudget = 'hh-gone';
  assert.equal(await connect.bindNewLink(undefined), 'hh-home');
  assert.equal(sh.prefs.serverBudget, 'hh-home');
  assert.deepEqual(sets().map(a => a.serverBudget), ['', 'hh-home']);
  assert.equal(sh.prefs.cfClientSecret, 'secret-1');
});

test('new link, picked on the list or merged: the picked id is kept as is', async () => {
  sh.prefs.mode = 'local'; sh.prefs.serverBudget = 'hh-trip';   // Settings' save(pick) set it
  assert.equal(await connect.bindNewLink('hh-trip'), 'hh-trip');
  assert.deepEqual(sets(), []);
  const boot = await connect.serverData();
  await connect.merge(boot, { accounts: [], category_groups: [], categories: [], transactions: [{ id: 'tx-p', account_id: 'x', date: '2026-11-01', amount: -100, payee: 'Fuel Stop' }], budget_months: [], scheduled: [], payee_rules: [], household_prefs: [] }, 'hh-trip');
  assert.equal(await store.getMeta('serverBudget'), 'hh-trip');
  await store.sync();
  assert.deepEqual(S.withPayee('Fuel Stop'), ['hh-trip'], 'only into the budget picked (under a fresh id: Trip never had it)');
});

test('apps before bridge 5 are never asked to pin', async () => {
  const saved = globalThis.BudgetNative.bridgeVersion;
  globalThis.BudgetNative.bridgeVersion = () => '4';
  const P4 = await import('../src/platform.js?bridge4');
  globalThis.BudgetNative.bridgeVersion = saved;
  assert.equal(P4.hasServerBudgets(), false);
  assert.equal(await P4.pinServerBudget('hh-home'), false);
  assert.equal(await P4.pinnedServerBudget(), '');
  assert.deepEqual(sh.calls, []);
});
