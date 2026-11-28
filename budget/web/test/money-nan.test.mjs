// A money box holding just "-" or "." must never save NaN. Before, parseMoney('.') was NaN, assign()
// stored it, and monthView's sum for that category became NaN, then `|| 0`: every month's
// assignments for the category vanished from the math (QA: Ready to Assign $8,124.16 -> $27,231.01).
// Three layers are checked: reading what was typed (readMoney / parseMoney), the store refusing an
// amount that isn't a number and rounding one that's just off whole cents (real store.js on
// fake-indexeddb, as in roll-atomic.test.mjs), and the math
// counting a bad stored amount as $0 for that row only.
// Run from budget/web:  node --test test/
import 'fake-indexeddb/auto';
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.__APP_VERSION__ = 'test'; globalThis.__CHANGELOG__ = [];
globalThis.window = globalThis;
globalThis.addEventListener ||= () => {};
const events = [];
globalThis.dispatchEvent = e => { events.push(e); return true; };
const si = globalThis.setInterval; globalThis.setInterval = (...a) => { const t = si(...a); t.unref?.(); return t; };
const st = globalThis.setTimeout; globalThis.setTimeout = (...a) => { const t = st(...a); t.unref?.(); return t; };
const stubs = {
  'platform.js': `export const budgetId = () => 'main'; export const budgetDbName = () => 'budget-nan-test';
    export const isLocal = () => true; export const isNative = false; export const haptic = () => {};
    export const apiFetch = async () => { throw new Error('offline'); }; export const webServerBudget = () => null; export const switchBudget = async () => {};`,
};
const hooks = `const stubs = ${JSON.stringify(stubs)};
export async function resolve(spec, ctx, next) {
  const f = spec.split('/').pop();
  if (spec.startsWith('.') && stubs[f] && ctx.parentURL?.includes('/src/')) return { url: 'data:text/javascript,' + encodeURIComponent(stubs[f]), shortCircuit: true };
  return next(spec, ctx);
}`;
register('data:text/javascript,' + encodeURIComponent(hooks));
const store = await import('../src/store.js');
const B = await import('../src/budget.js');
const features = await import('../src/features.js');

test('readMoney: an empty box is $0, anything that is not an amount is null', () => {
  const cases = { '': 0, '  ': 0, '0': 0, '12.34': 1234, '$1,234.5': 123450, '-5': -500, '-0': 0, '.5': 50, '5.': 500, '5-': 500,
    '-': null, '.': null, '-.': null, '--5': null, '..': null, '$': 0, 'abc': 0, '99999999999999999999': null };
  for (const [s, want] of Object.entries(cases)) assert.equal(B.readMoney(s), want, JSON.stringify(s));
  assert.equal(B.readMoney(null), 0);
  assert.equal(B.readMoney(undefined), 0);
  assert.ok(Object.is(B.readMoney('-0'), 0), 'never -0');
});

test('parseMoney never returns NaN', () => {
  for (const s of ['-', '.', '-.', '--5', '', 'x', '1e400', '99999999999999999999', null, undefined]) {
    const v = B.parseMoney(s);
    assert.ok(Number.isSafeInteger(v), `${JSON.stringify(s)} -> ${v}`);
  }
  assert.equal(B.parseMoney('-'), 0);
  assert.equal(B.parseMoney('12.345'), 1235);
});

test('assign refuses what is not a number; nothing is written', async () => {
  await store.assign('cat-a', '2026-10', 5000);
  const before = await store.db.budget_months.toArray();
  events.length = 0;
  for (const bad of [NaN, Infinity, -Infinity, 'abc', '', '-', '1e3', {}, [], true, null, undefined]) {
    await assert.rejects(store.assign('cat-a', '2026-10', bad), e => e.badAmount && e.limited, String(bad));
  }
  assert.deepEqual(await store.db.budget_months.toArray(), before);
  assert.ok(events.some(e => e.detail === store.BAD_AMOUNT_MSG), 'the refusal is explained with a toast');
});

test('assign rounds a fraction of a cent and reads a numeric string, then saves', async () => {
  const at = async () => (await store.db.budget_months.where('[category_id+month]').equals(['cat-a', '2026-10']).toArray()).filter(r => !r.deleted).map(r => r.assigned);
  await store.assign('cat-a', '2026-10', 12.5);
  assert.deepEqual(await at(), [13]);
  await store.assign('cat-a', '2026-10', '-500');
  assert.deepEqual(await at(), [-500]);
  await store.assign('cat-a', '2026-10', ' 250.4 ');
  assert.deepEqual(await at(), [250]);
  await store.assign('cat-a', '2026-10', -0.2);
  const [z] = await at();
  assert.ok(Object.is(z, 0), 'never -0');
});

test('put refuses a money column that is not a number, allows clearing an optional one', async () => {
  await assert.rejects(store.put('transactions', { account_id: 'a', date: '2026-10-01', amount: NaN, payee: 'x' }), e => e.badAmount);
  await assert.rejects(store.put('transactions', { account_id: 'a', date: '2026-10-01', amount: Infinity, payee: 'x' }), e => e.badAmount);
  await assert.rejects(store.put('transactions', { account_id: 'a', date: '2026-10-01', amount: 'abc', payee: 'x' }), e => e.badAmount);
  await assert.rejects(store.put('transactions', { account_id: 'a', date: '2026-10-01', amount: -100, tip_pending: NaN, payee: 'x' }), e => e.badAmount);
  await assert.rejects(store.put('scheduled', { account_id: 'a', amount: -Infinity, frequency: 'monthly', next_date: '2026-11-01' }), e => e.badAmount);
  await assert.rejects(store.put('categories', { group_id: 'g', name: 'X', target: NaN }), e => e.badAmount);
  await assert.rejects(store.put('categories', { group_id: 'g', name: 'X', target: { cents: 5 } }), e => e.badAmount);
  await assert.rejects(store.put('budget_months', { category_id: 'c', month: '2026-10', assigned: NaN }), e => e.badAmount);
  assert.equal((await store.db.transactions.toArray()).length, 0);
  assert.equal((await store.db.scheduled.toArray()).length, 0);
  // Fine: whole cents, no target, a category without a target field at all.
  await store.put('categories', { id: 'c1', group_id: 'g', name: 'X', target: null });
  await store.put('categories', { id: 'c2', group_id: 'g', name: 'Y' });
  await store.put('transactions', { id: 't1', account_id: 'a', date: '2026-10-01', amount: -1234, payee: 'x' });
  assert.equal((await store.db.transactions.get('t1')).amount, -1234);
});

test('put rounds a fraction of a cent and reads a numeric string, like the server', async () => {
  const s = await store.put('scheduled', { id: 's-frac', account_id: 'a', amount: 0.5, frequency: 'monthly', next_date: '2026-11-01' });
  assert.equal(s.amount, 1);
  assert.equal((await store.db.scheduled.get('s-frac')).amount, 1);
  await store.put('transactions', { id: 't-str', account_id: 'a', date: '2026-10-01', amount: '-500', tip_pending: '25.6', payee: 'x' });
  const t = await store.db.transactions.get('t-str');
  assert.equal(t.amount, -500);
  assert.equal(t.tip_pending, 26);
  await store.put('categories', { id: 'c-frac', group_id: 'g', name: 'F', target: 9999.49 });
  assert.equal((await store.db.categories.get('c-frac')).target, 9999);
  await store.put('budget_months', { id: 'bm-frac', category_id: 'c', month: '2026-10', assigned: -12.5 });
  assert.equal((await store.db.budget_months.get('bm-frac')).assigned, -12);   // Math.round, as the server
  const row = { id: 't-same', account_id: 'a', date: '2026-10-01', amount: 7.7, payee: 'x' };
  await store.put('transactions', row);
  assert.equal(row.amount, 7.7, "the caller's row is not changed");
});

test('postScheduled on a schedule with a fractional amount posts a rounded transaction', async () => {
  // As an older version (or an import) would have left it: written straight to the database.
  const s = { id: 'sch-frac', account_id: 'chk', payee: 'Power', category_id: 'bills', memo: '', amount: -8450.6, frequency: 'monthly', next_date: '2026-10-15', deleted: 0, updated_at: 1 };
  await store.db.scheduled.put(s);
  await features.postScheduled(s, '2026-10-15');
  const txs = (await store.db.transactions.toArray()).filter(t => t.payee === 'Power' && !t.deleted);
  assert.equal(txs.length, 1);
  assert.equal(txs[0].amount, -8451);
  assert.equal(txs[0].date, '2026-10-15');
  const after = await store.db.scheduled.get('sch-frac');
  assert.equal(after.next_date, '2026-11-15', 'the schedule moved on');
  assert.equal(after.amount, -8451, 'and its amount is whole cents from now on');
  // A transfer schedule too: both legs rounded.
  const tr = { id: 'sch-frac-tr', account_id: 'chk', transfer_to: 'sav', payee: 'Transfer', memo: '', amount: 1000.5, frequency: 'monthly', next_date: '2026-10-20', deleted: 0, updated_at: 1 };
  await store.db.scheduled.put(tr);
  await features.postScheduled(tr, '2026-10-20');
  const legs = (await store.db.transactions.toArray()).filter(t => t.transfer_id && t.date === '2026-10-20' && !t.deleted).map(t => t.amount).sort((a, b) => a - b);
  assert.deepEqual(legs, [-1001, 1001]);
});

test('transfer with a half cent: both legs round to the same size', async () => {
  const id = await store.transfer({ from_account_id: 'chk', to_account_id: 'sav', amount: 2000.5, date: '2026-10-25' });
  const legs = (await store.db.transactions.toArray()).filter(t => t.transfer_id === id).map(t => t.amount).sort((a, b) => a - b);
  assert.deepEqual(legs, [-2001, 2001]);
});

test('a bad row already stored can still be deleted (and restores from a backup as $0)', async () => {
  // As an older version would have left it: written straight to the database.
  await store.db.budget_months.put({ id: 'bad', category_id: 'cat-b', month: '2026-09', assigned: NaN, deleted: 0, updated_at: 1 });
  await store.remove('budget_months', 'bad');
  assert.equal((await store.db.budget_months.get('bad')).deleted, 1);
  // Restoring a backup that holds bad amounts: they come in as $0 (or no target), the rest as they were.
  await store.putMany('budget_months', [{ id: 'r1', category_id: 'cat-c', month: '2026-09', assigned: NaN }, { id: 'r2', category_id: 'cat-c', month: '2026-10', assigned: 700 }, { id: 'r3', category_id: 'cat-c', month: '2026-11', assigned: 12.6 }]);
  await store.putMany('categories', [{ id: 'c3', group_id: 'g', name: 'Z', target: NaN }]);
  assert.deepEqual((await store.db.budget_months.bulkGet(['r1', 'r2', 'r3'])).map(r => r.assigned), [0, 700, 13]);
  assert.equal((await store.db.categories.get('c3')).target, null);
});

// ---- the math ----------------------------------------------------------------------------------
const base = () => ({
  accounts: [{ id: 'chk', name: 'Checking', type: 'checking', on_budget: 1, sort: 0 }],
  groups: [{ id: 'g', name: 'Everyday', sort: 0, is_income: 0 }],
  categories: [{ id: 'groc', group_id: 'g', name: 'Groceries', sort: 0 }, { id: 'fun', group_id: 'g', name: 'Fun', sort: 1 }],
  months: [
    { id: 'm1', category_id: 'groc', month: '2026-08', assigned: 40000 },
    { id: 'm2', category_id: 'groc', month: '2026-09', assigned: 40000 },
    { id: 'm3', category_id: 'groc', month: '2026-10', assigned: 40000 },
    { id: 'm4', category_id: 'fun', month: '2026-10', assigned: 5000 },
  ],
  txs: [
    { id: 't1', account_id: 'chk', date: '2026-08-01', amount: 300000, payee: 'Job', category_id: null },
    { id: 't2', account_id: 'chk', date: '2026-10-05', amount: -12000, payee: 'Store', category_id: 'groc' },
  ],
  scheduled: [], rules: [], prefs: {},
});
const row = (v, id) => v.groups.flatMap(g => g.rows).find(r => r.id === id);

test('monthView: a NaN assignment counts as $0 for that row only, not for the whole category', () => {
  const good = base();
  const bad = base(); bad.months = [...bad.months, { id: 'm5', category_id: 'groc', month: '2026-10', assigned: NaN }];
  bad.months[2] = { ...bad.months[2], assigned: NaN };   // October's "." saved over 400.00
  const vGood = B.monthView(good, '2026-10'), vBad = B.monthView(bad, '2026-10');
  // Only October's 400.00 is lost, not August's and September's (before: all three).
  assert.equal(row(vBad, 'groc').available, row(vGood, 'groc').available - 40000);
  assert.equal(row(vBad, 'groc').assigned, 0);
  assert.equal(vBad.ready_to_assign, vGood.ready_to_assign + 40000);
  for (const k of ['ready_to_assign', 'rta_raw', 'assigned_future', 'cash']) assert.ok(Number.isFinite(vBad[k]), k);
  for (const k of ['assigned', 'activity', 'available']) assert.ok(Number.isFinite(vBad.totals[k]), 'totals.' + k);
  // September keeps its own assignments (only October's, assigned ahead from there, is missing).
  assert.equal(B.monthView(bad, '2026-09').ready_to_assign, B.monthView(good, '2026-09').ready_to_assign + 40000);
  assert.equal(row(B.monthView(bad, '2026-09'), 'groc').available, 80000);
});

test('monthView and balances: a NaN transaction amount counts as $0, the others still count', () => {
  const d = base(); d.txs = [...d.txs, { id: 't3', account_id: 'chk', date: '2026-10-06', amount: NaN, payee: 'Bad', category_id: 'groc' }];
  const v = B.monthView(d, '2026-10');
  assert.equal(row(v, 'groc').activity, -12000);
  assert.equal(v.ready_to_assign, B.monthView(base(), '2026-10').ready_to_assign);
  assert.equal(B.balances(d.accounts, d.txs)[0].balance, 300000 - 12000);
});

test('healMoney: only bad rows are copied (as $0), good data comes back as the same array', () => {
  const rows = [{ id: 'a', assigned: 100 }, { id: 'b', assigned: 200 }];
  assert.equal(B.healMoney(rows, 'assigned'), rows);
  const mixed = [{ id: 'a', assigned: 100 }, { id: 'b', assigned: NaN }];
  const out = B.healMoney(mixed, 'assigned');
  assert.equal(out[0], mixed[0]);
  assert.deepEqual(out[1], { id: 'b', assigned: 0 });
  assert.ok(Number.isNaN(mixed[1].assigned), 'the stored row is not changed');
  const cats = [{ id: 'c', target: null }, { id: 'd' }, { id: 'e', target: NaN }];
  assert.deepEqual(B.healMoney(cats, 'target', true).map(c => c.target), [null, undefined, 0]);
});

// The debt planner's APR box (QA D4): minus signs used to be dropped, so "-5" and "--5" saved 5%.
test('readRate: rates read as typed', () => {
  assert.equal(B.readRate('5'), 5);
  assert.equal(B.readRate('19.99'), 19.99);
  assert.equal(B.readRate(' 24.5 % '), 24.5);
  assert.equal(B.readRate('.5'), 0.5);
  assert.equal(B.readRate('7.'), 7);
  assert.equal(B.readRate('0'), 0);
  assert.equal(B.readRate(''), 0);
});
test('readRate: negative or garbled rates are refused (the box keeps its old value)', () => {
  for (const s of ['-5', '--5', '5-', '-', '.', '-.', '1.2.3', '-0.5', '-%']) assert.equal(B.readRate(s), null, JSON.stringify(s));
});
// Letters in the APR box ("abc", "n/a") used to be stripped to "" and save 0%; only a blank box is 0.
test('readRate: a blank box is 0', () => {
  for (const s of ['', '   ', '\t\n', null, undefined]) assert.equal(B.readRate(s), 0, JSON.stringify(s));
});
test('readRate: letters only are refused, not 0%', () => {
  for (const s of ['abc', 'garbage', 'n/a', 'N/A', '%', ' x ']) assert.equal(B.readRate(s), null, JSON.stringify(s));
});
test('readRate: "19.99" and "5%" still read', () => {
  assert.equal(B.readRate('19.99'), 19.99);
  assert.equal(B.readRate('5%'), 5);
});
