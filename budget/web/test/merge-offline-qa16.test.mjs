// What the phone sends up when it connects (QA16, older defects in connect.js planMerge / merge):
//   D1  a category matched by name never went up: a target or goal set offline on it was lost, and
//       matching ignored the group ("Household Essentials/Groceries" collapsed into "Everyday/Groceries").
//   D2  rows deleted on the phone while it was offline came back after reconnecting to the same budget.
//   O1  only card: settings followed a matched row; icon:, debt:, networth: … pointed at nothing.
//   O2  Merge both replaced the server's settings with the phone's (card:, payoff_category_id, reports:hide).
//   O3  "N changes weren't uploaded" lived in memory only: gone from the Sync card after a restart.
// Plus the light theme's red text on its red pill (4.47:1, now at least 4.5:1).
// Real platform.js, store.js and connect.js, with the app's shell and the server faked
// (fake-binding-server.mjs). Fictional data only. Run from budget/web:  node --test test/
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
const { db, syncState } = store;

const clone = x => JSON.parse(JSON.stringify(x));
const live = rows => (rows || []).filter(r => !r.deleted);
const reloaded = () => Object.assign(syncState, { lastError: null, needsLogin: false, unreachable: false, lastSync: null, conflicts: 0 });
const T0 = 1_700_000_000_000;   // when the copy last synced (rows' updated_at)

/** Budget "Home": two groups, a target on Groceries, an account with settings that name it. */
function homeRows() {
  return {
    category_groups: [{ id: 'H-g1', name: 'Bills', sort: 0 }, { id: 'H-g2', name: 'Everyday', sort: 1 }],
    categories: [
      { id: 'H-c1', group_id: 'H-g1', name: 'Rent / Mortgage', sort: 0, target: 0, goal_type: 'monthly', note: '' },
      { id: 'H-c2', group_id: 'H-g2', name: 'Groceries', sort: 0, target: 15000, goal_type: 'monthly', note: '' },
      { id: 'H-c3', group_id: 'H-g2', name: 'Fuel', sort: 1, target: 0, goal_type: 'monthly', note: '' },
    ],
    accounts: [{ id: 'H-a1', name: 'Everyday Checking', type: 'checking' }, { id: 'H-a2', name: 'Rewards Card', type: 'credit' }],
    transactions: [
      { id: 'H-t1', account_id: 'H-a1', category_id: 'H-c1', date: '2026-11-01', amount: -90000, payee: 'Maple Street Rent' },
      { id: 'H-t2', account_id: 'H-a2', category_id: 'H-c2', date: '2026-11-03', amount: -2350, payee: 'Corner Bakery' },
      { id: 'H-t3', account_id: 'H-a2', category_id: 'H-c3', date: '2026-11-04', amount: -4100, payee: 'Fuel Stop' },
      { id: 'H-t4', account_id: 'H-a1', category_id: null, date: '2026-11-10', amount: -5000, payee: 'Transfer', transfer_id: 'H-x1' },
      { id: 'H-t5', account_id: 'H-a2', category_id: null, date: '2026-11-10', amount: 5000, payee: 'Transfer', transfer_id: 'H-x1' },
    ],
    budget_months: [{ id: 'H-m1', category_id: 'H-c2', month: '2026-11', assigned: 40000 }],
    scheduled: [], payee_rules: [],
    household_prefs: [{ id: 'card:0007', value: 'H-a2' }, { id: 'reports:hide', value: '["H-a2"]' }, { id: 'payoff_category_id', value: 'H-c3' }],
  };
}
const stamp = d => { for (const t of TABLES) d[t] = (d[t] || []).map(r => ({ deleted: 0, updated_at: T0, ...r })); return d; };
/** An empty server budget with its own starters (fresh ids), Groceries without a target. */
const starter = id => stamp({
  category_groups: [{ id: id + '-g1', name: 'Bills', sort: 0 }, { id: id + '-g2', name: 'Everyday', sort: 1 }],
  categories: [
    { id: id + '-c1', group_id: id + '-g1', name: 'Rent / Mortgage', sort: 0, target: 0, goal_type: 'monthly', note: '' },
    { id: id + '-c2', group_id: id + '-g2', name: 'Groceries', sort: 0, target: 0, goal_type: 'monthly', note: '' },
  ],
});

beforeEach(async () => {
  for (const t of [...TABLES, 'outbox', 'meta', 'history']) await db[t].clear();
  reloaded();
  globalThis.events = [];
  S = fakeServer().add('hh-home', 'Home', { rows: stamp(homeRows()) }).add('hh-new', 'Holiday Fund', { rows: starter('hh-new') });
  sh = fakeShell(S);
});

/** This phone's copy of a server budget, connected and bound to it, as a sync left it. */
async function copyOf(id) {
  sh.prefs.serverBudget = id;
  const b = S.budgets.get(id);
  for (const t of TABLES) await db[t].bulkPut(clone(b.data[t]));
  await store.setMeta('cursor', b.seq); await store.setMeta('epoch', b.epoch); await store.setMeta('serverBudget', id);
}
/** Settings › Sync & server › Disconnect (offline from here: writes don't go to the outbox). */
async function goOffline() { await connect.disconnect(); assert.equal(P.isLocal(), true); }
/** Set up by address › Connect › pick, then Merge both / Upload (both run merge), then a sync. */
async function connectAndMerge(pick) {
  await connect.saveServerSettings({ home: sh.prefs.home, away: sh.prefs.away, cfClientId: sh.prefs.cfClientId, serverBudget: pick });
  const bound = await connect.bindNewLink(pick);
  const boot = await connect.serverData(), phone = await connect.localData();
  const matched = await connect.merge(boot, phone, bound);
  reloaded();
  await store.sync();
  assert.equal(syncState.lastError, null);
  assert.ok(!syncState.conflicts, 'nothing refused');
  return matched;
}
/** A phone that has never been connected: its own starters and data, in offline mode. */
async function offlinePhone(d) {
  sh.prefs.mode = 'local';
  for (const t of TABLES) await db[t].bulkPut(clone(stamp(d)[t] || []));
}
const srv = (id, t) => S.rowsOf(id, t);
const byName = (rows, n) => live(rows).filter(r => r.name === n);

// ---- D1 ------------------------------------------------------------------------------------------------

test('D1: Upload into a new budget keeps a target set offline on the starter Groceries, and keeps both Groceries in their own groups', async () => {
  await offlinePhone({
    category_groups: [{ id: 'p-g1', name: 'Bills' }, { id: 'p-g2', name: 'Everyday' }, { id: 'p-g3', name: 'Household Essentials' }],
    categories: [
      { id: 'p-c1', group_id: 'p-g1', name: 'Rent / Mortgage', target: 0, goal_type: 'monthly', note: '' },
      { id: 'p-c2', group_id: 'p-g2', name: 'Groceries', target: 25000, goal_type: 'by_date', goal_date: '2027-01-31', note: 'Weekly shop' },
      { id: 'p-c3', group_id: 'p-g3', name: 'Groceries', target: 40000, goal_type: 'monthly', note: '' },
    ],
    accounts: [{ id: 'p-a1', name: 'Cash Tin', type: 'cash' }],
    transactions: [
      { id: 'p-t1', account_id: 'p-a1', category_id: 'p-c2', date: '2026-11-02', amount: -1800, payee: 'Farm Stand' },
      { id: 'p-t2', account_id: 'p-a1', category_id: 'p-c3', date: '2026-11-02', amount: -900, payee: 'Soap Shop' },
    ],
  });
  const before = live(await db.categories.toArray()).length;
  await connectAndMerge('hh-new');
  const B = S.budgets.get('hh-new').data;
  assert.equal(live(B.categories).length, before, 'no category lost or doubled (3 -> 3)');
  const groupOf = c => B.category_groups.find(g => g.id === c.group_id).name;
  const groc = byName(B.categories, 'Groceries').map(c => ({ group: groupOf(c), target: c.target })).sort((a, b) => a.group.localeCompare(b.group));
  assert.deepEqual(groc, [{ group: 'Everyday', target: 25000 }, { group: 'Household Essentials', target: 40000 }]);
  const everyday = byName(B.categories, 'Groceries').find(c => groupOf(c) === 'Everyday');
  assert.equal(everyday.id, 'hh-new-c2', "the server's own starter row, not a second one");
  assert.equal(everyday.goal_type, 'by_date'); assert.equal(everyday.goal_date, '2027-01-31');
  assert.equal(everyday.note, 'Weekly shop', 'the note too, the server had none');
  const tx = live(B.transactions);
  assert.equal(tx.find(t => t.payee === 'Farm Stand').category_id, 'hh-new-c2');
  assert.notEqual(tx.find(t => t.payee === 'Soap Shop').category_id, 'hh-new-c2', 'stays in Household Essentials');
  // The phone shows what the server holds.
  assert.equal((await db.categories.get('hh-new-c2')).target, 25000);
  assert.equal(live(await db.categories.toArray()).length, before);
});

test("D1: merging into another budget keeps the server's own target (the phone's is only carried over when the server has none)", async () => {
  S.budgets.get('hh-new').data.categories.find(c => c.name === 'Groceries').target = 30000;
  await offlinePhone({
    category_groups: [{ id: 'p-g2', name: 'Everyday' }],
    categories: [{ id: 'p-c2', group_id: 'p-g2', name: 'groceries ', target: 25000, goal_type: 'monthly', note: '' }],
    accounts: [{ id: 'p-a1', name: 'Cash Tin', type: 'cash' }],
    transactions: [{ id: 'p-t1', account_id: 'p-a1', category_id: 'p-c2', date: '2026-11-02', amount: -1800, payee: 'Farm Stand' }],
  });
  await connectAndMerge('hh-new');
  const B = S.budgets.get('hh-new').data;
  assert.equal(live(B.categories).filter(c => c.name.trim().toLowerCase() === 'groceries').length, 1, 'matched by group and name');
  assert.equal(B.categories.find(c => c.id === 'hh-new-c2').target, 30000);
  assert.equal(B.categories.find(c => c.id === 'hh-new-c2').name, 'Groceries', "the server's row as it was");
});

test('D1: reconnecting to the same budget, a target changed offline on a category the server has goes up (no duplicate)', async () => {
  await copyOf('hh-home');
  await goOffline();
  await store.put('categories', { ...(await db.categories.get('H-c2')), target: 17777, note: 'Bulk buys' });
  const m = await connectAndMerge('hh-home');
  const H = S.budgets.get('hh-home').data;
  assert.equal(H.categories.length, 3, 'no new category');
  assert.equal(H.categories.find(c => c.id === 'H-c2').target, 17777);
  assert.equal(H.categories.find(c => c.id === 'H-c2').note, 'Bulk buys');
  assert.equal((await db.categories.get('H-c2')).target, 17777, 'and the phone keeps it');
  assert.equal(m.categories, 3, 'the message still counts the categories both sides share');
});

// ---- D2 ------------------------------------------------------------------------------------------------

test('D2: a transaction deleted offline stays deleted after reconnecting to the same budget and Merge both', async () => {
  await copyOf('hh-home');
  await goOffline();
  await store.remove('transactions', 'H-t3');
  await store.remove('transactions', 'H-t4'); await store.remove('transactions', 'H-t5');   // a transfer, both legs
  await connectAndMerge('hh-home');
  const H = S.budgets.get('hh-home').data;
  for (const id of ['H-t3', 'H-t4', 'H-t5']) {
    assert.equal(H.transactions.find(t => t.id === id).deleted, 1, id + ' deleted on the server');
    assert.equal((await db.transactions.get(id)).deleted, 1, id + ' and still on the phone');
  }
  assert.deepEqual(live(await db.transactions.toArray()).map(t => t.id).sort(), ['H-t1', 'H-t2']);
  await store.sync();
  assert.equal(live(await db.transactions.toArray()).length, 2, 'a later sync does not bring it back');
});

test('D2: a category or account deleted offline is deleted on the server too; a deletion never reaches another budget', async () => {
  await copyOf('hh-home');
  await goOffline();
  await store.remove('transactions', 'H-t3');
  await store.remove('categories', 'H-c3');
  await connectAndMerge('hh-home');
  assert.equal(S.budgets.get('hh-home').data.categories.find(c => c.id === 'H-c3').deleted, 1);

  // The same copy, now merged into another budget: its deleted rows were never there, nothing goes up for them.
  await goOffline();
  await store.remove('transactions', 'H-t2');
  const newBefore = clone(S.budgets.get('hh-new').data);
  const homeBefore = clone(S.budgets.get('hh-home').data);
  await connectAndMerge('hh-new');
  const B = S.budgets.get('hh-new').data;
  assert.ok(!B.transactions.some(t => t.payee === 'Corner Bakery'), 'the deleted transaction did not go up');
  assert.ok(!B.categories.some(c => c.name === 'Fuel'), 'nor the deleted category');
  assert.ok(B.transactions.every(t => !t.deleted), 'and no tombstones of rows B never had');
  assert.ok(newBefore.transactions.length < B.transactions.length);
  assert.deepEqual(S.budgets.get('hh-home').data, homeBefore, 'Home untouched');
});

test('D2 (the other way): a row edited on the server after Disconnect is not overwritten by the phone\'s unchanged copy', async () => {
  await copyOf('hh-home');
  await goOffline();
  const t2 = S.budgets.get('hh-home').data.transactions.find(t => t.id === 'H-t2');
  Object.assign(t2, { amount: -2600, memo: 'tip added on the web', updated_at: Date.now() + 5 });
  const t1 = S.budgets.get('hh-home').data.transactions.find(t => t.id === 'H-t1');
  Object.assign(t1, { deleted: 1, updated_at: Date.now() + 5 });   // deleted on the web; the phone never touched it
  await connectAndMerge('hh-home');
  const H = S.budgets.get('hh-home').data;
  assert.equal(H.transactions.find(t => t.id === 'H-t2').amount, -2600);
  assert.equal((await db.transactions.get('H-t2')).amount, -2600, 'the phone shows the server\'s edit');
  // A row the server deleted that the phone still has live goes up again (nothing on the phone is lost),
  // as Upload back into an emptied budget always did.
  assert.equal(H.transactions.find(t => t.id === 'H-t1').deleted, 0);
});

// ---- O1 / O2: settings ---------------------------------------------------------------------------------

test('O1: settings that name a matched category or account follow it (icon:, debt:, networth:, card:, payoff)', async () => {
  S.add('hh-plain', 'Plain', { rows: stamp({ ...starter('hh-plain'), accounts: [{ id: 'hh-plain-a1', name: 'Everyday Checking', type: 'checking' }, { id: 'hh-plain-a2', name: 'Car Loan', type: 'loan' }] }) });
  await offlinePhone({
    category_groups: [{ id: 'p-g2', name: 'Everyday' }],
    categories: [{ id: 'p-c2', group_id: 'p-g2', name: 'Groceries', target: 0, goal_type: 'monthly', note: '' }],
    accounts: [{ id: 'p-a1', name: 'Everyday Checking', type: 'checking' }, { id: 'p-a2', name: 'Car Loan', type: 'loan' }],
    transactions: [{ id: 'p-t1', account_id: 'p-a1', category_id: 'p-c2', date: '2026-11-02', amount: -1800, payee: 'Farm Stand' }],
    household_prefs: [
      { id: 'icon:p-c2', value: 'cart' }, { id: 'debt:p-a2', value: '{"apr":6.5,"min":25000}' }, { id: 'networth:p-a1', value: 'hide' },
      { id: 'loankind:p-a2', value: 'car' }, { id: 'card:0042', value: 'p-a1' }, { id: 'payoff_category_id', value: 'p-c2' },
    ],
  });
  await connectAndMerge('hh-plain');
  const prefs = Object.fromEntries(live(S.rowsOf('hh-plain', 'household_prefs')).map(p => [p.id, p.value]));
  assert.equal(prefs['icon:hh-plain-c2'], 'cart');
  assert.equal(prefs['debt:hh-plain-a2'], '{"apr":6.5,"min":25000}');
  assert.equal(prefs['networth:hh-plain-a1'], 'hide');
  assert.equal(prefs['loankind:hh-plain-a2'], 'car');
  assert.equal(prefs['card:0042'], 'hh-plain-a1');
  assert.equal(prefs.payoff_category_id, 'hh-plain-c2');
  assert.ok(!Object.keys(prefs).some(k => /p-[ac]\d/.test(k)), 'none left pointing at the phone\'s old rows');
  assert.equal((await db.household_prefs.get('icon:hh-plain-c2')).value, 'cart', 'the phone has them under the same keys');
});

test("O2: Merge both keeps the server's settings for keys it has; the phone's go up only where it has none", async () => {
  await offlinePhone({
    category_groups: [{ id: 'p-g1', name: 'Bills' }],
    categories: [{ id: 'p-c1', group_id: 'p-g1', name: 'Card payoff', target: 0, goal_type: 'monthly', note: '' }],
    accounts: [{ id: 'p-a1', name: 'Store Card', type: 'credit' }],
    transactions: [{ id: 'p-t1', account_id: 'p-a1', category_id: 'p-c1', date: '2026-11-02', amount: -1800, payee: 'Garden Centre' }],
    household_prefs: [
      { id: 'card:0007', value: 'p-a1', updated_at: Date.now() }, { id: 'payoff_category_id', value: 'p-c1', updated_at: Date.now() },
      { id: 'reports:hide', value: '["p-a1"]', updated_at: Date.now() }, { id: 'card:0099', value: 'p-a1', updated_at: Date.now() },
    ],
  });
  await connectAndMerge('hh-home');
  const H = Object.fromEntries(live(S.rowsOf('hh-home', 'household_prefs')).map(p => [p.id, p.value]));
  assert.equal(H['card:0007'], 'H-a2', "the server's card stays");
  assert.equal(H.payoff_category_id, 'H-c3');
  assert.equal(H['reports:hide'], '["H-a2"]');
  const card = live(S.rowsOf('hh-home', 'accounts')).find(a => a.name === 'Store Card').id;
  assert.equal(H['card:0099'], card, 'a card the server had none for goes up');
  assert.equal((await db.household_prefs.get('card:0007')).value, 'H-a2', 'the phone shows the server\'s');
});

test('O2: reconnecting to the same budget, a setting changed offline (newer) goes up; one the server changed since stays', async () => {
  await copyOf('hh-home');
  await goOffline();
  await store.setPref('reports:hide', '[]');
  S.budgets.get('hh-home').data.household_prefs.find(p => p.id === 'card:0007').value = 'H-a1';   // changed on the web since
  S.budgets.get('hh-home').data.household_prefs.find(p => p.id === 'card:0007').updated_at = Date.now() + 5;
  await connectAndMerge('hh-home');
  const H = Object.fromEntries(live(S.rowsOf('hh-home', 'household_prefs')).map(p => [p.id, p.value]));
  assert.equal(H['reports:hide'], '[]');
  assert.equal(H['card:0007'], 'H-a1');
});

// ---- O3 ------------------------------------------------------------------------------------------------

test('O3: the refused-changes count is kept with the copy, read again after a restart, and goes with the next Merge', async () => {
  await copyOf('hh-home');
  await db.transactions.put({ id: 'H-t9', account_id: 'H-a1', date: '2026-11-21', amount: -700, payee: 'Night Market', deleted: 0, updated_at: Date.now() });
  await db.outbox.add({ tbl: 'transactions', row_id: 'H-t9' });
  S.conflictIds.add('H-t9');
  await store.sync();
  assert.equal(syncState.conflicts, 1);
  assert.equal(await store.getMeta(store.CONFLICTS_META), 1, 'kept');
  await store.sync();   // a later sync with nothing refused doesn't take the hint away: the row still isn't there
  assert.equal(await store.getMeta(store.CONFLICTS_META), 1);
  // A restart: a fresh page starts with a fresh syncState, which reads the count back.
  reloaded();
  await store.loadConflicts();   // what store.js runs as it loads
  assert.equal(syncState.conflicts, 1, 'the Sync card still says so after a restart');
  assert.match(readFileSync(new URL('../src/store.js', import.meta.url), 'utf8'), /\nloadConflicts\(\);/, 'run at start');
  const settings = readFileSync(new URL('../src/views/Settings.jsx', import.meta.url), 'utf8');
  assert.match(settings, /syncState\.conflicts > 0 && <div class="neg">\{conflictsText\(syncState\.conflicts, isNative\)\}/);
  // Following the advice (Disconnect, connect, Merge both) makes the copy again: the count goes.
  S.conflictIds.clear();
  await goOffline();
  await connectAndMerge('hh-home');
  assert.equal(await store.getMeta(store.CONFLICTS_META), undefined);
  assert.equal(syncState.conflicts, 0);
});

// ---- planMerge, pure -----------------------------------------------------------------------------------

test('planMerge: same-origin rows go up only when the phone changed them last; new rows match by group and name', () => {
  const server = stamp(homeRows());
  const phone = clone(server);
  phone.transactions.find(t => t.id === 'H-t2').amount = -9999;
  phone.transactions.find(t => t.id === 'H-t2').updated_at = T0 + 10;
  Object.assign(phone.transactions.find(t => t.id === 'H-t3'), { deleted: 1, updated_at: T0 + 10 });
  phone.category_groups.push({ id: 'n-g', name: 'Fun', deleted: 0, updated_at: T0 + 10 });
  phone.categories.push({ id: 'n-c', group_id: 'n-g', name: 'Groceries', deleted: 0, updated_at: T0 + 10 });   // another group's Groceries
  phone.transactions.push({ id: 'n-t', account_id: 'H-a1', category_id: 'n-c', deleted: 1, updated_at: T0 + 10 });   // new and deleted: nothing
  const { rows } = connect.planMerge(phone, server);
  assert.deepEqual(rows.transactions.map(t => [t.id, t.deleted]), [['H-t2', 0], ['H-t3', 1]]);
  assert.deepEqual(rows.categories.map(c => c.id), ['n-c'], 'kept apart from Everyday/Groceries');
  assert.deepEqual(rows.category_groups.map(g => g.id), ['n-g']);
  assert.deepEqual(rows.household_prefs, [], 'unchanged settings stay as the server has them');
});

// ---- assignments when merging into another budget --------------------------------------------------
// QA16: Merge both into a different budget left Groceries November assigned 206000 (the phone's) instead
// of 246000: the phone's row went up for the slot and the server retired its own. Both budgets'
// transactions are added, so assignments add too; reconnecting to the same budget, newest still wins.

const budget = await import('../src/budget.js');
/** A budget's rows as loadAll hands them to the screens (live rows, settings by key). */
const asData = d => ({
  accounts: live(d.accounts), groups: live(d.category_groups), categories: live(d.categories), months: live(d.budget_months),
  txs: live(d.transactions), scheduled: live(d.scheduled), rules: live(d.payee_rules),
  prefs: Object.fromEntries(live(d.household_prefs).map(p => [p.id, p.value])),
});
const slotRows = (rows, cat, month) => live(rows).filter(b => b.category_id === cat && b.month === month);
/** An offline phone with its own Everyday/Groceries (matches Home's), a category Home lacks, cash and assignments. */
const assigningPhone = () => ({
  category_groups: [{ id: 'p-g2', name: 'Everyday', sort: 0 }, { id: 'p-g9', name: 'Pets', sort: 1 }],
  categories: [
    { id: 'p-c2', group_id: 'p-g2', name: 'Groceries', sort: 0, target: 0, goal_type: 'monthly', note: '' },
    { id: 'p-c9', group_id: 'p-g9', name: 'Pet Food', sort: 0, target: 0, goal_type: 'monthly', note: '' },
  ],
  accounts: [{ id: 'p-a1', name: 'Cash Tin', type: 'cash', on_budget: 1, sort: 0 }],
  transactions: [
    { id: 'p-t1', account_id: 'p-a1', category_id: null, date: '2026-11-01', amount: 300000, payee: 'Garden Gig' },
    { id: 'p-t2', account_id: 'p-a1', category_id: 'p-c2', date: '2026-11-05', amount: -12000, payee: 'Farm Stand' },
    { id: 'p-t3', account_id: 'p-a1', category_id: 'p-c9', date: '2026-11-06', amount: -3000, payee: 'Kibble Barn' },
  ],
  budget_months: [
    { id: 'p-m1', category_id: 'p-c2', month: '2026-11', assigned: 206000 },
    { id: 'p-m2', category_id: 'p-c9', month: '2026-11', assigned: 5000 },
    { id: 'p-m3', category_id: 'p-c2', month: '2026-12', assigned: 7000 },   // Home has none for December
    { id: 'p-m4', category_id: budget.HOLD, month: '2026-12', assigned: 2500 },
  ],
});

test('Merge both into another budget: a category and month both assigned adds up, in the server\'s one row (QA16 Groceries 40000 + 206000)', async () => {
  S.budgets.get('hh-home').data.budget_months.push({ id: 'H-m2', category_id: budget.HOLD, month: '2026-12', assigned: 1000, deleted: 0, updated_at: T0 });
  await offlinePhone(assigningPhone());
  await connectAndMerge('hh-home');
  const H = S.budgets.get('hh-home').data;
  const groc = slotRows(H.budget_months, 'H-c2', '2026-11');
  assert.equal(groc.length, 1, 'one row for the slot, no second one for the server to retire');
  assert.equal(groc[0].id, 'H-m1', "the server's row");
  assert.equal(groc[0].assigned, 246000);
  const hold = slotRows(H.budget_months, budget.HOLD, '2026-12');
  assert.deepEqual(hold.map(b => [b.id, b.assigned]), [['H-m2', 3500]], 'held for next month adds up too');
  assert.equal((await db.budget_months.get('H-m1')).assigned, 246000, 'the phone shows the sum');
  assert.equal(live(await db.budget_months.where('[category_id+month]').equals(['H-c2', '2026-11']).toArray()).length, 1);
});

test('Merge both into another budget: assignments only the phone has carry over as they are', async () => {
  await offlinePhone(assigningPhone());
  await connectAndMerge('hh-home');
  const H = S.budgets.get('hh-home').data;
  assert.deepEqual(slotRows(H.budget_months, 'H-c2', '2026-12').map(b => b.assigned), [7000], 'matched category, a month the server has none for');
  const pet = live(H.categories).find(c => c.name === 'Pet Food');
  assert.ok(pet && pet.id !== 'p-c9', 'the unmatched category went up under a fresh id');
  assert.deepEqual(slotRows(H.budget_months, pet.id, '2026-11').map(b => b.assigned), [5000]);
  assert.equal(live(H.budget_months).length, 4, 'Groceries Nov (summed), Groceries Dec, Pet Food Nov, Hold Dec');
});

test('Merge both into another budget: Ready to assign and the totals are the two budgets\' added up', async () => {
  const home = asData(S.budgets.get('hh-home').data);
  const phoneRows = stamp(assigningPhone());
  const phone = asData(phoneRows);
  await offlinePhone(assigningPhone());
  await connectAndMerge('hh-home');
  const merged = await budget.loadAll();   // what the Budget screen reads after the merge
  // The real server keeps one row per category and month (db.js upsert): a row written to a held slot
  // retires the one there. The fake doesn't, so do it here: of a slot's live rows the last written stays.
  const H = S.budgets.get('hh-home').data;
  const kept = new Map(live(H.budget_months).map(b => [b.category_id + '|' + b.month, b]));
  const onServer = asData({ ...H, budget_months: [...kept.values()] });
  for (const m of ['2026-11', '2026-12']) {
    const [a, b, v, w] = [home, phone, merged, onServer].map(d => budget.monthView(d, m));
    assert.equal(v.ready_to_assign, a.ready_to_assign + b.ready_to_assign, m + ' Ready to assign');
    assert.equal(v.totals.assigned, a.totals.assigned + b.totals.assigned, m + ' assigned');
    assert.equal(v.totals.activity, a.totals.activity + b.totals.activity, m + ' activity');
    assert.equal(v.totals.available, a.totals.available + b.totals.available, m + ' available');
    assert.equal(v.held_for_next, a.held_for_next + b.held_for_next, m + ' held');
    assert.deepEqual([w.ready_to_assign, w.totals], [v.ready_to_assign, v.totals], m + ': the web (server) shows what the phone shows');
  }
  const nov = budget.monthView(merged, '2026-11');
  assert.equal(nov.groups.flatMap(g => g.rows).find(r => r.id === 'H-c2').assigned, 246000);
});

test('reconnecting to the same budget, an assignment changed offline replaces the server\'s (newest wins, no sum)', async () => {
  await copyOf('hh-home');
  await goOffline();
  await store.assign('H-c2', '2026-11', 50000);
  await connectAndMerge('hh-home');
  const H = S.budgets.get('hh-home').data;
  assert.deepEqual(slotRows(H.budget_months, 'H-c2', '2026-11').map(b => [b.id, b.assigned]), [['H-m1', 50000]]);
  assert.equal((await db.budget_months.get('H-m1')).assigned, 50000);
});

test('reconnecting to the same budget, an unchanged assignment stays as the server changed it since', async () => {
  await copyOf('hh-home');
  await goOffline();
  Object.assign(S.budgets.get('hh-home').data.budget_months.find(b => b.id === 'H-m1'), { assigned: 41000, updated_at: Date.now() + 5 });
  await connectAndMerge('hh-home');
  assert.deepEqual(slotRows(S.budgets.get('hh-home').data.budget_months, 'H-c2', '2026-11').map(b => b.assigned), [41000]);
});

test('planMerge into another budget: month-end roll records add up, cover and borrow logs join, rolled_through takes the earlier month', () => {
  const server = stamp(homeRows());
  server.household_prefs.push(
    { id: 'rolled:2026-10', value: JSON.stringify({ 'H-c2': 1000 }), deleted: 0, updated_at: T0 },
    { id: 'rolled_through', value: '2026-10', deleted: 0, updated_at: T0 },
    { id: 'covers:2026-11', value: JSON.stringify([{ to: 'H-c2', from: 'rta', amount: 400 }]), deleted: 0, updated_at: T0 },
    { id: 'closed_through', value: '2026-09', deleted: 0, updated_at: T0 },
  );
  const phone = stamp(assigningPhone());
  phone.household_prefs = stamp({ household_prefs: [
    { id: 'rolled:2026-10', value: JSON.stringify({ 'p-c2': 500, 'p-c9': 300 }) },
    { id: 'rolled:2026-09', value: JSON.stringify({ 'p-c9': 200 }) },   // a month only the phone rolled: goes up as it is
    { id: 'rolled_through', value: '2026-09' },
    { id: 'covers:2026-11', value: JSON.stringify([{ to: 'p-c9', from: 'p-c2', amount: 250 }]) },
    { id: 'closed_through', value: '2026-08' },
  ] }).household_prefs;
  const { rows } = connect.planMerge(phone, server);
  const prefs = Object.fromEntries(rows.household_prefs.map(p => [p.id, p.value]));
  assert.deepEqual(JSON.parse(prefs['rolled:2026-10']), { 'H-c2': 1500, 'p-c9': 300 });
  assert.deepEqual(JSON.parse(prefs['rolled:2026-09']), { 'p-c9': 200 });
  assert.equal(prefs.rolled_through, '2026-09');
  assert.deepEqual(JSON.parse(prefs['covers:2026-11']), [{ to: 'H-c2', from: 'rta', amount: 400 }, { to: 'p-c9', from: 'H-c2', amount: 250 }]);
  assert.ok(!('closed_through' in prefs), "a choice, not an amount: the server's stays");
  const groc = rows.budget_months.filter(b => b.category_id === 'H-c2' && b.month === '2026-11');
  assert.deepEqual(groc.map(b => [b.id, b.assigned]), [['H-m1', 246000]]);
});

test('planMerge, same budget: an assignment and a roll record changed offline go up as the phone has them (no sum)', () => {
  const server = stamp(homeRows());
  server.household_prefs.push({ id: 'rolled:2026-10', value: JSON.stringify({ 'H-c2': 1000 }), deleted: 0, updated_at: T0 });
  const phone = clone(server);
  Object.assign(phone.budget_months.find(b => b.id === 'H-m1'), { assigned: 50000, updated_at: T0 + 10 });
  Object.assign(phone.household_prefs.find(p => p.id === 'rolled:2026-10'), { value: JSON.stringify({ 'H-c2': 1200 }), updated_at: T0 + 10 });
  const { rows } = connect.planMerge(phone, server);
  assert.deepEqual(rows.budget_months.map(b => [b.id, b.assigned]), [['H-m1', 50000]]);
  assert.deepEqual(rows.household_prefs.map(p => [p.id, p.value]), [['rolled:2026-10', '{"H-c2":1200}']]);
  const untouched = connect.planMerge(clone(server), server).rows;
  assert.deepEqual([untouched.budget_months, untouched.household_prefs], [[], []], 'unchanged: nothing goes up');
});

// ---- contrast ------------------------------------------------------------------------------------------

test('light theme: red text on the red pill is at least 4.5:1; dark and AMOLED keep their reds', () => {
  const css = readFileSync(new URL('../src/app.css', import.meta.url), 'utf8');
  const block = sel => css.match(new RegExp(sel.replace(/[[\]]/g, '\\$&') + '\\s*\\{([^}]*)\\}'))[1];
  const v = (b, k) => { const h = b.match(new RegExp(k + ':\\s*(#[0-9a-f]{3,6})\\b', 'i'))[1].toLowerCase(); return h.length === 4 ? '#' + [...h.slice(1)].map(c => c + c).join('') : h; };
  const lum = h => { const c = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(x => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const light = block(':root'), dark = block(':root[data-theme=dark]');
  for (const bg of ['--neg-bg', '--card', '--bg']) assert.ok(ratio(v(light, '--neg'), v(light, bg)) >= 4.5, `light --neg on ${bg}: ${ratio(v(light, '--neg'), v(light, bg)).toFixed(2)}`);
  assert.equal(v(dark, '--neg'), '#f87171'); assert.equal(v(dark, '--neg-bg'), '#4a1d1d');
  assert.ok(!/--neg:/.test(block(':root[data-theme=dark][data-amoled]')), 'AMOLED uses the dark red');
});
