// "Upload" (or Merge) of a phone budget into a server budget other than the one its data came from
// (QA15, older issue). The copy's rows carried budget A's ids; ids are global on a server and a row
// never moves between budgets (server/db.js upsert), so the server counted every row as a conflict and
// stored none. replaceWithServer had also cleared the copy's epoch, so the first sync took the copy for
// one the server had replaced, cleared it and downloaded B: the phone showed 0 transactions, no message.
// Now: rows the target doesn't have go up under fresh ids (connect.js idsForTarget), the epoch is kept,
// and a sync the server reports conflicts for never clears the copy and says what happened.
// Real platform.js, store.js and connect.js, with the app's shell and the server faked
// (fake-binding-server.mjs, which refuses ids owned by another budget as the server does).
// Run from budget/web:  node --test test/
import 'fake-indexeddb/auto';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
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
const { conflictsText } = await import('../src/synccard.js');
const { db, syncState } = store;

const PAYEES = ['Maple Street Rent', 'Corner Bakery', 'Fuel Stop', 'Transfer', 'Hardware Barn'];
/** Budget A ("hh-home"): fictional rows with a transfer, a split, a month's assignment, a bill and settings. */
function homeRows() {
  const g = [{ id: 'A-g1', name: 'Bills', sort: 0 }, { id: 'A-g2', name: 'Everyday', sort: 1 }];
  const c = [{ id: 'A-c1', group_id: 'A-g1', name: 'Rent / Mortgage', sort: 0 }, { id: 'A-c2', group_id: 'A-g2', name: 'Groceries', sort: 0 }, { id: 'A-c3', group_id: 'A-g2', name: 'Home repairs', sort: 1 }];
  const a = [{ id: 'A-a1', name: 'Everyday Checking', type: 'checking' }, { id: 'A-a2', name: 'Rewards Card', type: 'credit' }];
  const tx = [
    { id: 'A-t1', account_id: 'A-a1', category_id: 'A-c1', date: '2026-11-01', amount: -120000, payee: 'Maple Street Rent' },
    { id: 'A-t2', account_id: 'A-a2', category_id: 'A-c2', date: '2026-11-03', amount: -2350, payee: 'Corner Bakery' },
    { id: 'A-t3', account_id: 'A-a2', category_id: 'A-c2', date: '2026-11-04', amount: -4100, payee: 'Fuel Stop' },
    { id: 'A-t4', account_id: 'A-a1', category_id: null, date: '2026-11-10', amount: -5000, payee: 'Transfer', transfer_id: 'A-x1' },
    { id: 'A-t5', account_id: 'A-a2', category_id: null, date: '2026-11-10', amount: 5000, payee: 'Transfer', transfer_id: 'A-x1' },
    { id: 'A-t6', account_id: 'A-a1', category_id: 'A-c2', date: '2026-11-12', amount: -1500, payee: 'Hardware Barn', split_id: 'A-s1' },
    { id: 'A-t7', account_id: 'A-a1', category_id: 'A-c3', date: '2026-11-12', amount: -3500, payee: 'Hardware Barn', split_id: 'A-s1' },
  ];
  return {
    category_groups: g, categories: c, accounts: a, transactions: tx,
    budget_months: [{ id: 'A-m1', category_id: 'A-c2', month: '2026-11', assigned: 40000 }],
    scheduled: [{ id: 'A-r1', account_id: 'A-a1', category_id: 'A-c1', payee: 'Maple Street Rent', amount: -120000, frequency: 'monthly', next_date: '2026-12-01' }],
    payee_rules: [{ id: 'A-p1', match: 'bakery', payee: 'Corner Bakery', category_id: 'A-c2' }],
    household_prefs: [{ id: 'card:0007', value: 'A-a2' }, { id: 'debt:A-a2', value: '{"apr":19.9}' }, { id: 'setup:done', value: '1' }],
  };
}
/** An empty server budget: starter categories only (hasRealData false, so Settings offers "Upload"). */
const starterRows = id => ({
  category_groups: [{ id: id + '-g1', name: 'Bills', sort: 0 }, { id: id + '-g2', name: 'Everyday', sort: 1 }],
  categories: [{ id: id + '-c1', group_id: id + '-g1', name: 'Rent / Mortgage', sort: 0 }, { id: id + '-c2', group_id: id + '-g2', name: 'Groceries', sort: 0 }],
});
const clone = x => JSON.parse(JSON.stringify(x));
const live = rows => rows.filter(r => !r.deleted);
const phoneTx = async () => live(await db.transactions.toArray());
const notes = name => globalThis.events.filter(e => e.type === name).map(e => e.detail);

/** This phone's copy of A, connected and bound to it, as a sync left it. */
async function copyOfHome() {
  sh.prefs.serverBudget = 'hh-home';
  const b = S.budgets.get('hh-home');
  for (const t of TABLES) await db[t].bulkPut(clone(b.data[t]));
  await store.setMeta('cursor', b.seq);
  await store.setMeta('epoch', b.epoch);
  await store.setMeta('serverBudget', 'hh-home');
}
/** Settings › Sync & server › Disconnect, then Set up by address › Connect › pick (as ServerCard does it). */
async function reconnectTo(pick) {
  await connect.disconnect();
  await connect.saveServerSettings({ home: sh.prefs.home, away: sh.prefs.away, cfClientId: sh.prefs.cfClientId, serverBudget: '' });
  assert.ok((await P.serverBudgets()).list.some(b => b.id === pick));
  await connect.saveServerSettings({ home: sh.prefs.home, away: sh.prefs.away, cfClientId: sh.prefs.cfClientId, serverBudget: pick });
  const bound = await connect.bindNewLink(pick);
  return { bound, boot: await connect.serverData(), phone: await connect.localData() };
}
/** Settings' finish() reloads the app after connecting: a fresh page starts with a fresh syncState. */
const reloaded = () => Object.assign(syncState, { lastError: null, needsLogin: false, unreachable: false, lastSync: null, conflicts: 0 });

beforeEach(async () => {
  for (const t of [...TABLES, 'outbox', 'meta', 'history']) await db[t].clear();
  reloaded();
  globalThis.events = [];
  // B's epoch 0 is what the server answers for a budget never restored (db.js epochOf): the copy's
  // missing epoch (undefined) never equalled it, which is what cleared the phone.
  S = fakeServer().add('hh-home', 'Home', { rows: homeRows() }).add('hh-new', 'Holiday Fund', { rows: starterRows('hh-new') });
  sh = fakeShell(S);
});

test('Upload into a different, empty budget: rows land there under new ids, the phone shows them, A is untouched', async () => {
  await copyOfHome();
  const homeBefore = clone(S.budgets.get('hh-home').data);
  const { bound, boot, phone } = await reconnectTo('hh-new');
  assert.equal(bound, 'hh-new');
  assert.ok(connect.hasRealData(phone) && !connect.hasRealData(boot.data), 'phone has data, server none: Settings asks "Upload"');
  await connect.merge(boot, phone, bound);   // what Settings' Upload runs
  assert.equal(await store.getMeta('epoch'), 0, "the server budget's epoch is kept with the copy");
  reloaded();
  await store.sync();
  assert.equal(syncState.lastError, null);
  assert.ok(!syncState.conflicts, 'nothing refused');
  assert.deepEqual(notes('budget:conflicts'), []);
  assert.deepEqual(notes('budget:limited'), [], 'no "restored or erased" re-download');

  const B = S.budgets.get('hh-new').data;
  assert.deepEqual(live(B.transactions).map(t => t.payee).sort(), [...homeRows().transactions.map(t => t.payee)].sort(), 'every transaction landed in B');
  assert.ok(B.transactions.every(t => !t.id.startsWith('A-')), 'under new ids');
  assert.deepEqual(S.budgets.get('hh-home').data, homeBefore, 'A unchanged');

  // The phone shows exactly what B holds, and its references point at B's rows.
  const mine = await phoneTx();
  assert.equal(mine.length, 7, 'the phone still shows all 7 transactions');
  assert.deepEqual(mine.map(t => t.id).sort(), live(B.transactions).map(t => t.id).sort());
  assert.equal(await db.outbox.count(), 0, 'all sent');
  const acctIds = new Set(B.accounts.map(a => a.id)), catIds = new Set(B.categories.map(c => c.id));
  for (const t of mine) {
    assert.ok(acctIds.has(t.account_id), 'account in B: ' + t.payee);
    if (t.category_id) assert.ok(catIds.has(t.category_id), 'category in B: ' + t.payee);
  }
  // Starter categories matched by name (one "Groceries"); the transfer and split stay pairs, under new pair ids.
  assert.equal(live(B.categories).filter(c => c.name === 'Groceries').length, 1);
  assert.equal(mine.find(t => t.payee === 'Corner Bakery').category_id, 'hh-new-c2');
  const legs = mine.filter(t => t.transfer_id);
  assert.equal(legs.length, 2); assert.equal(legs[0].transfer_id, legs[1].transfer_id); assert.notEqual(legs[0].transfer_id, 'A-x1');
  const split = mine.filter(t => t.split_id);
  assert.equal(split.length, 2); assert.equal(split[0].split_id, split[1].split_id); assert.notEqual(split[0].split_id, 'A-s1');
  // Settings that name an account follow it.
  const card = B.accounts.find(a => a.name === 'Rewards Card').id;
  assert.equal((await db.household_prefs.get('card:0007')).value, card);
  assert.ok(await db.household_prefs.get('debt:' + card));

  // A later sync doesn't wipe it either.
  await store.sync();
  assert.equal((await phoneTx()).length, 7);
});

test('the relink route (Sync card: "Connect to another budget on this server") into another budget with data, Merge', async () => {
  S.add('hh-trip', 'Beach Trip', { rows: { ...starterRows('hh-trip'), accounts: [{ id: 'hh-trip-a1', name: 'Travel Savings', type: 'savings' }], transactions: [{ id: 'hh-trip-t1', account_id: 'hh-trip-a1', date: '2026-10-01', amount: 50000, payee: 'Paycheck' }] } });
  await copyOfHome();
  const homeBefore = clone(S.budgets.get('hh-home').data);
  const dialogs = { ask: async () => true, tell: async () => {} };
  assert.equal(await connect.relinkBudget(16, dialogs), true);   // disconnects, leaves the 'connect' action
  const { bound, boot, phone } = await reconnectTo('hh-trip');
  assert.ok(connect.hasRealData(phone) && connect.hasRealData(boot.data), 'both have data: Merge both');
  await connect.merge(boot, phone, bound);
  reloaded();
  await store.sync();
  assert.ok(!syncState.conflicts);
  const T = S.budgets.get('hh-trip').data;
  assert.equal(live(T.transactions).length, 8, "Trip's own plus the 7 from the phone");
  assert.equal((await phoneTx()).length, 8, 'and the phone shows them');
  assert.deepEqual(S.budgets.get('hh-home').data, homeBefore, 'A unchanged');
});

test('Upload back into the budget the copy came from keeps its ids (rows update in place, no duplicates)', async () => {
  // A emptied on the server (every row deleted there): the phone still has them, and the server is "empty".
  await copyOfHome();
  const A = S.budgets.get('hh-home').data;
  for (const t of ['accounts', 'transactions', 'budget_months', 'scheduled']) for (const r of A[t]) r.deleted = 1;
  const ids = A.transactions.map(t => t.id).sort();
  const { bound, boot, phone } = await reconnectTo('hh-home');
  assert.ok(connect.hasRealData(phone) && !connect.hasRealData(boot.data), 'Upload is offered');
  await connect.merge(boot, phone, bound);
  reloaded();
  await store.sync();
  assert.ok(!syncState.conflicts);
  assert.deepEqual(A.transactions.map(t => t.id).sort(), ids, 'same ids, no new rows');
  assert.equal(live(A.transactions).length, 7, 'live again');
  assert.deepEqual((await phoneTx()).map(t => t.id).sort(), ids);
});

test('Merge back into the budget the copy came from: its rows keep their ids, an offline edit is added once', async () => {
  await copyOfHome();
  await db.transactions.put({ id: 'tx-offline', account_id: 'A-a1', category_id: 'A-c2', date: '2026-11-20', amount: -1234, payee: 'Night Market', deleted: 0, updated_at: Date.now() });
  await db.outbox.add({ tbl: 'transactions', row_id: 'tx-offline' });
  const { bound, boot, phone } = await reconnectTo('hh-home');
  await connect.merge(boot, phone, bound);
  reloaded();
  await store.sync();
  const A = S.budgets.get('hh-home').data;
  assert.equal(A.transactions.length, 8, 'no duplicates of the 7');
  assert.ok(homeRows().transactions.every(t => S.has('hh-home', 'transactions', t.id)));
  assert.deepEqual(S.withPayee('Night Market'), ['hh-home']);
  assert.equal(A.transactions.find(t => t.payee === 'Night Market').account_id, 'A-a1', 'pointing at A\'s own account');
  assert.equal((await phoneTx()).length, 8);
});

test('conflicts still reported: the copy is kept, the person is told what happened and what to do', async () => {
  await copyOfHome();
  const { bound, boot, phone } = await reconnectTo('hh-new');
  await connect.merge(boot, phone, bound);
  const bakery = (await phoneTx()).find(t => t.payee === 'Corner Bakery');
  S.conflictIds.add(bakery.id);   // the server refuses this one, for whatever reason
  reloaded();
  await store.sync();
  assert.equal(syncState.conflicts, 1);
  assert.ok(!S.has('hh-new', 'transactions', bakery.id), 'not stored on the server');
  assert.equal((await phoneTx()).length, 7, 'nothing wiped');
  assert.ok(await db.transactions.get(bakery.id), 'the refused row is still on the phone');
  assert.deepEqual(notes('budget:conflicts'), [conflictsText(1, true)]);
  assert.match(conflictsText(1, true), /^1 change wasn't uploaded because the same items belong to another budget on your server\. They're still on this phone.*Disconnect.*Merge both/);
  assert.match(conflictsText(3, false), /^3 changes weren't uploaded.*still in this browser/);
});

test('conflicts and an epoch change in the same sync: no wipe (the refused rows would vanish), the epoch is taken', async () => {
  await copyOfHome();
  const { bound, boot, phone } = await reconnectTo('hh-new');
  await connect.merge(boot, phone, bound);
  await store.setMeta('epoch', 12345);   // as if the server's copy had been restored meanwhile
  const fuel = (await phoneTx()).find(t => t.payee === 'Fuel Stop');
  S.conflictIds.add(fuel.id);
  reloaded();
  await store.sync();
  assert.equal((await phoneTx()).length, 7, 'kept');
  assert.equal(await store.getMeta('epoch'), 0);
  assert.deepEqual(notes('budget:conflicts'), [conflictsText(1, true)]);
  assert.deepEqual(notes('budget:limited'), [], 'not the "downloaded it again" note');
  await store.sync();
  assert.equal((await phoneTx()).length, 7, 'and the next sync does not wipe it either');
});

test('an epoch change without conflicts still downloads the budget again (unchanged)', async () => {
  await copyOfHome();
  await store.setMeta('epoch', 12345);
  await store.sync();
  assert.equal(await store.getMeta('epoch'), 0);
  assert.equal(notes('budget:limited').length, 1);
  assert.equal((await phoneTx()).length, 7);
});

test('the advice works: rows refused because A owns their ids go up as new copies after Disconnect, connect, Merge', async () => {
  // A copy bound to B that still holds rows with A's ids (from before this fix): sent, they're refused.
  sh.prefs.serverBudget = 'hh-new';
  const B = S.budgets.get('hh-new');
  for (const t of TABLES) await db[t].bulkPut(clone(B.data[t]));
  await store.setMeta('cursor', B.seq); await store.setMeta('epoch', 0); await store.setMeta('serverBudget', 'hh-new');
  const stray = clone(homeRows().transactions.find(t => t.id === 'A-t2'));
  await db.accounts.put({ ...clone(homeRows().accounts[1]), deleted: 0, updated_at: 5 });
  await db.transactions.put({ ...stray, deleted: 0, updated_at: 5 });
  await db.outbox.bulkAdd([{ tbl: 'accounts', row_id: 'A-a2' }, { tbl: 'transactions', row_id: 'A-t2' }]);
  await store.sync();
  assert.equal(syncState.conflicts, 2);
  assert.ok(await db.transactions.get('A-t2'), 'kept on the phone');
  const { bound, boot, phone } = await reconnectTo('hh-new');
  await connect.merge(boot, phone, bound);
  reloaded();
  await store.sync();
  assert.ok(!syncState.conflicts);
  assert.deepEqual(S.withPayee('Corner Bakery').sort(), ['hh-home', 'hh-new'], 'now in B too, as its own copy');
  assert.ok(S.has('hh-home', 'transactions', 'A-t2') && !S.has('hh-new', 'transactions', 'A-t2'));
});

test('idsForTarget: only rows the target lacks get new ids; references, pairs and settings follow', () => {
  const phone = homeRows();
  const server = { category_groups: [{ id: 'A-g1' }], categories: [{ id: 'A-c1' }], accounts: [{ id: 'A-a1' }], transactions: [{ id: 'A-t4', transfer_id: 'A-x1' }], household_prefs: [{ id: 'card:0007', value: 'zzz' }] };
  const out = connect.idsForTarget(phone, server);
  const byPayee = p => out.transactions.filter(t => t.payee === p);
  assert.equal(out.accounts.find(a => a.name === 'Everyday Checking').id, 'A-a1', 'the target has it: kept');
  const card = out.accounts.find(a => a.name === 'Rewards Card').id;
  assert.notEqual(card, 'A-a2');
  assert.equal(byPayee('Maple Street Rent')[0].category_id, 'A-c1');
  assert.equal(byPayee('Corner Bakery')[0].account_id, card);
  assert.equal(out.categories.find(c => c.name === 'Groceries').group_id, out.category_groups.find(g => g.name === 'Everyday').id);
  assert.ok(byPayee('Transfer').every(t => t.transfer_id === 'A-x1'), 'a transfer the target knows keeps its pair id');
  assert.ok(byPayee('Hardware Barn').every(t => t.split_id && t.split_id !== 'A-s1'));
  assert.equal(out.household_prefs.find(p => p.id === 'card:0007').value, card);
  assert.ok(out.household_prefs.some(p => p.id === 'debt:' + card));
  assert.equal(out.scheduled[0].account_id, 'A-a1'); assert.notEqual(out.scheduled[0].id, 'A-r1');
  for (const t of TABLES) assert.equal(new Set(out[t].map(r => r.id)).size, phone[t].length, t + ': one id per row');
  assert.deepEqual(phone, homeRows(), 'the input is not changed');
});

test('Settings: "Upload" runs merge (so it re-ids too); the sync card and the app use one conflicts text', async () => {
  const { readFileSync } = await import('node:fs');
  const settings = readFileSync(new URL('../src/views/Settings.jsx', import.meta.url), 'utf8');
  assert.match(settings, /ok: 'Upload' \}\)\)\) return setBusy\(''\);\s*await merge\(boot, phone, bound\);/);
  assert.match(settings, /conflictsText\(syncState\.conflicts, isNative\)/);
  const main = readFileSync(new URL('../src/main.jsx', import.meta.url), 'utf8');
  assert.match(main, /addEventListener\('budget:conflicts', conflicts\)/);
});
