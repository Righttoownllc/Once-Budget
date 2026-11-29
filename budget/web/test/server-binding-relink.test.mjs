// A phone budget whose server budget was deleted must be able to connect again (QA D1, v1.73.5 binding).
// Before: Disconnect kept the shell's pin and the copy's serverBudget, Connect saved the addresses with
// the old pin still in place, and server.test's /api/me went out with the deleted budget's X-Budget:
// 404, "Couldn't reach your server", and the budget list was never reached.
// Real platform.js, store.js and connect.js, with the app's shell and the server faked.
// Run from budget/web:  node --test test/
import 'fake-indexeddb/auto';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fakeServer, fakeShell, nodeGlobals, TABLES } from './fake-binding-server.mjs';

nodeGlobals();
let S, sh;
globalThis.BudgetNative = {
  bridgeVersion: () => '16',
  getMode: () => sh.native.getMode(), getBudget: () => 'main',
  call: (...a) => sh.native.call(...a),
};
const P = await import('../src/platform.js');
const store = await import('../src/store.js');
const connect = await import('../src/connect.js');
const { missingBudgetText } = await import('../src/synccard.js');
const { mainMovedText, pinMismatchText } = await import('../src/binding.js');
const { db, syncState } = store;

async function copyOf(id, { bound = null } = {}) {
  const b = S.budgets.get(id);
  for (const t of TABLES) await db[t].bulkPut(JSON.parse(JSON.stringify(b.data[t])));
  await store.setMeta('cursor', b.seq);
  await store.setMeta('epoch', b.epoch);
  if (bound) await store.setMeta('serverBudget', bound);
}
async function offlineEdit(id = 'tx-offline') {
  await db.transactions.put({ id, account_id: 'hh-home-a1', date: '2026-11-20', amount: -1234, payee: 'Corner Bakery', deleted: 0, updated_at: Date.now() });
  await db.outbox.add({ tbl: 'transactions', row_id: id });
}
/** Settings' finish() reloads the app after connecting: a fresh page starts with a fresh syncState. */
const reloaded = () => Object.assign(syncState, { lastError: null, needsLogin: false, unreachable: false, lastSync: null });
const ok = t => ['home', 'away'].some(k => t?.[k]?.status === 200);
const everywhere = rowId => [...S.budgets.keys()].filter(id => S.has(id, 'transactions', rowId));

/** Connected to Home, pinned, an edit waiting, then Home is deleted on the server (main moves on). */
async function stuck() {
  sh.prefs.serverBudget = 'hh-home';
  await copyOf('hh-home', { bound: 'hh-home' });
  await offlineEdit();
  S.remove('hh-home');
  await store.sync();
  assert.equal(syncState.lastError, missingBudgetText(true));
}

/**
 * Settings › Sync & server › Connect, as ServerCard does it (offline): save the addresses with no pin
 * (save(undefined) while offline), test, list the budgets, then the picked id is saved and bound.
 */
async function connectSteps(pick) {
  await connect.saveServerSettings({ home: sh.prefs.home, away: sh.prefs.away, cfClientId: sh.prefs.cfClientId, serverBudget: '' });
  const t = await connect.testServer();
  assert.ok(ok(t), 'the server answered: ' + JSON.stringify(t));
  const list = await P.serverBudgets();
  assert.ok(list.list.some(b => b.id === pick), 'the budget list is reached');
  await connect.saveServerSettings({ home: sh.prefs.home, away: sh.prefs.away, cfClientId: sh.prefs.cfClientId, serverBudget: pick });   // save(pick)
  const bound = await connect.bindNewLink(pick);
  const boot = await connect.serverData();
  return { bound, boot, list };
}

beforeEach(async () => {
  for (const t of [...TABLES, 'outbox', 'meta', 'history']) await db[t].clear();
  Object.assign(syncState, { lastError: null, needsLogin: false, unreachable: false, lastSync: null });
  S = fakeServer().add('hh-home', 'Home').add('hh-trip', 'Beach Trip').add('hh-gifts', 'Gift Fund');
  sh = fakeShell(S);
});

test('Disconnect clears the pin and the copy\'s markers; the data and the waiting edit stay', async () => {
  await stuck();
  await store.setMeta('serverBudgetMoved', 'hh-trip');
  const before = { ...sh.prefs };
  const rows = await db.transactions.count();
  await connect.disconnect();
  assert.equal(sh.prefs.mode, 'local');
  assert.equal(sh.prefs.serverBudget, '', 'pin gone');
  assert.equal(await store.getMeta('serverBudget'), undefined);
  assert.equal(await store.getMeta('serverBudgetMoved'), undefined);
  assert.equal(await store.getMeta('cursor'), undefined);
  assert.equal(await db.transactions.count(), rows, 'every row still on the phone');
  assert.ok(await db.transactions.get('tx-offline'));
  assert.equal(await db.outbox.count(), 1, 'the unsynced edit is still marked unsynced');
  for (const k of ['home', 'away', 'cfClientId', 'cfClientSecret', 'loginMethod']) assert.equal(sh.prefs[k], before[k], k + ' kept');
  assert.deepEqual(everywhere('tx-offline'), [], 'nothing sent anywhere');
});

test('Disconnect while a sync is under way: that sync finishes with the old pin, nothing goes to the new main', async () => {
  sh.prefs.serverBudget = 'hh-home';
  await copyOf('hh-home', { bound: 'hh-home' });
  await offlineEdit();
  const running = store.sync();
  await connect.disconnect();
  await running;
  assert.deepEqual(S.uploads(), [{ budget: 'hh-home', sent: 1 }]);
  assert.equal(sh.prefs.serverBudget, '');
});

test('Test with a stale pin: offline, forgetOldPin first, so /api/me goes out without the deleted id', async () => {
  sh.prefs.mode = 'local'; sh.prefs.serverBudget = 'hh-gone';
  const stale = await connect.testServer();
  assert.equal(stale.home.status, 404, 'what QA saw: the old pin answers 404');
  await connect.forgetOldPin();
  assert.equal(sh.prefs.serverBudget, '');
  const t = await connect.testServer();
  assert.equal(t.home.status, 200);
  assert.equal(t.away.status, 200);
  assert.equal(sh.prefs.cfClientSecret, 'secret-1', 'secret kept');
});

test('forgetOldPin never touches a connected budget', async () => {
  sh.prefs.serverBudget = 'hh-trip';
  await connect.forgetOldPin();
  assert.equal(sh.prefs.serverBudget, 'hh-trip');
  assert.equal(sh.calls.filter(([m]) => m === 'server.set').length, 0);
});

test('connect after the deletion: reaches the budget list, pins the one picked, merge uploads only there', async () => {
  await stuck();
  await connect.disconnect();
  const { bound, boot, list } = await connectSteps('hh-gifts');
  assert.deepEqual(list.list.map(b => b.id).sort(), ['hh-gifts', 'hh-trip']);
  assert.equal(bound, 'hh-gifts');
  assert.equal(sh.prefs.serverBudget, 'hh-gifts');
  assert.equal(S.log.at(-1).budget, 'hh-gifts', 'downloaded with the new pin');
  const phone = await connect.localData();
  assert.ok(connect.hasRealData(phone) && connect.hasRealData(boot.data), 'both have data: the first-connect choice is asked');
  await connect.merge(boot, phone, bound);
  reloaded();
  assert.equal(sh.prefs.mode, 'server');
  assert.equal(await store.getMeta('serverBudget'), 'hh-gifts');
  await store.sync();
  assert.equal(syncState.lastError, null);
  assert.deepEqual(S.withPayee('Corner Bakery'), ['hh-gifts'], 'the offline edit went only where the person chose (under a fresh id)');
  assert.ok(S.uploads().every(u => u.budget === 'hh-gifts'));
});

test('connect after the deletion, Use the server\'s budget: the phone takes it, the old edit goes nowhere', async () => {
  await stuck();
  await connect.disconnect();
  const { bound, boot } = await connectSteps('hh-trip');
  await connect.useServer(boot, bound);
  reloaded();
  await store.sync();
  assert.equal(sh.prefs.serverBudget, 'hh-trip');
  assert.equal(await store.getMeta('serverBudget'), 'hh-trip');
  assert.deepEqual(everywhere('tx-offline'), []);
  assert.deepEqual(S.withPayee('Corner Bakery'), [], 'not under another id either');
  assert.deepEqual(S.uploads(), []);
  assert.ok(await db.accounts.get('hh-trip-a1'));
  assert.ok(sh.calls.some(([m, a]) => m === 'backup.save' && /use-server/.test(a.name)), 'a safety copy was saved first');
});

test('one budget left on the server (no list): bindNewLink pins it by id after a disconnect', async () => {
  S.remove('hh-gifts');
  await stuck();
  await connect.disconnect();
  await connect.saveServerSettings({ home: sh.prefs.home, away: sh.prefs.away, cfClientId: sh.prefs.cfClientId, serverBudget: '' });
  assert.ok(ok(await connect.testServer()));
  assert.equal(await connect.bindNewLink(undefined), 'hh-trip');
  assert.equal(sh.prefs.serverBudget, 'hh-trip');
});

test('Sync card: "Connect to another budget" is offered for the stuck reasons only', () => {
  assert.equal(connect.canRelink(missingBudgetText(true)), true);
  assert.equal(connect.canRelink(mainMovedText()), true);
  assert.equal(connect.canRelink(pinMismatchText()), true);
  for (const e of [null, '', 'Server unreachable', 'Not signed in', 'Server answered 500', missingBudgetText(false)]) assert.equal(connect.canRelink(e), false, String(e));
});

test('Sync card button path (main moved, from before v1.73.5): disconnect, then the list, no data lost', async () => {
  await copyOf('hh-home');   // no serverBudget, no pin
  await offlineEdit();
  S.remove('hh-home');
  await store.sync();
  assert.equal(syncState.lastError, mainMovedText());
  assert.equal(await store.getMeta('serverBudgetMoved'), 'hh-trip');
  assert.ok(connect.canRelink(syncState.lastError));
  await connect.disconnect();   // what the button runs before reopening Settings › Sync & server
  assert.equal(await store.getMeta('serverBudgetMoved'), undefined);
  assert.equal(await db.outbox.count(), 1);
  const { bound, boot } = await connectSteps('hh-trip');
  await connect.merge(boot, await connect.localData(), bound);
  reloaded();
  await store.sync();
  assert.equal(syncState.lastError, null, 'not the "main moved" reason again');
  assert.deepEqual(S.withPayee('Corner Bakery'), ['hh-trip']);
});

test('Settings wiring: the Sync card button, the "connect" action, no stale pin on Test/Connect/pairing/Put online', () => {
  const src = readFileSync(new URL('../src/views/Settings.jsx', import.meta.url), 'utf8');
  assert.match(src, /canRelink\(syncErr\) && <button[^>]*onClick=\{relink\}>\{relinkHow\.button\}<\/button>/);
  assert.match(src, /const relinkHow = relinkSteps\(BRIDGE_VERSION\);/);
  assert.match(src, /const relink = async \(\) => \{\s*if \(!\(await relinkBudget\(BRIDGE_VERSION\)\)\) return;\s*location\.replace\('#\/more\/sync'\); reloadApp\(\);/);
  assert.match(src, /if \(act === 'connect' && local\) \{ setOpen\(true\); connect\(\); \}/);
  assert.match(src, /else if \(local && hasServerBudgets\(\)\) s\.serverBudget = '';/, 'save() while offline clears the pin');
  assert.match(src, /if \(!opts\.paired\) await save\(pick\);[^\n]*\n\s*else await forgetOldPin\(\);/);
  assert.match(src, /setBusy\('Checking your server…'\);\s*await forgetOldPin\(\)/);
});
