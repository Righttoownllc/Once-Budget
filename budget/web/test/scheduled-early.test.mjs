// 1.70.0: a scheduled bill posted early is dated today (its occurrence id stays the due date's), and a
// bill entered by hand in Quick add can be matched to its schedule ("That's the bill") so the
// automatic post doesn't make a second one. Runs the real store.js on fake-indexeddb.
// Synthetic data only; the clock is pinned with mock Date. Run from budget/web:  node --test test/
import 'fake-indexeddb/auto';
import { register } from 'node:module';
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';

globalThis.__APP_VERSION__ = 'test'; globalThis.__CHANGELOG__ = [];
globalThis.window = globalThis;
globalThis.addEventListener ||= () => {};
const si = globalThis.setInterval; globalThis.setInterval = (...a) => { const t = si(...a); t.unref?.(); return t; };
const st = globalThis.setTimeout; globalThis.setTimeout = (...a) => { const t = st(...a); t.unref?.(); return t; };
const stubs = {
  'platform.js': `export const budgetId = () => 'main'; export const budgetDbName = () => 'budget-sched-test';
    export const isLocal = () => false; export const isNative = false; export const haptic = () => {};
    export const apiFetch = async () => { throw new Error('offline'); }; export const webServerBudget = () => null; export const switchBudget = async () => {};`,
};
const hooks = `const stubs = ${JSON.stringify(stubs)};
export async function resolve(spec, ctx, next) {
  const f = spec.split('/').pop();
  if (spec.startsWith('.') && stubs[f] && ctx.parentURL?.includes('/src/')) return { url: 'data:text/javascript,' + encodeURIComponent(stubs[f]), shortCircuit: true };
  return next(spec, ctx);
}`;
register('data:text/javascript,' + encodeURIComponent(hooks));

// Noon local time so today() is the same day in any time zone the test runs in.
mock.timers.enable({ apis: ['Date'], now: new Date(2030, 5, 15, 12, 0, 0) });
const store = await import('../src/store.js');
const { today } = await import('../src/budget.js');
const { postScheduled, autoPostDue, occurrenceId, matchScheduled, saveAsBill, postDate } = await import('../src/features.js');
const T = today();
assert.equal(T, '2030-06-15');

const { db } = store;
const wipe = async () => { for (const t of ['transactions', 'scheduled', 'history', 'outbox']) await db[t].clear(); };
const sched = (id, next_date, amount, extra = {}) => ({ id, account_id: 'chk', payee: 'Sample Power Co', category_id: 'util', memo: '', amount, frequency: 'monthly', next_date, auto: 1, transfer_to: null, deleted: 0, ...extra });
const live = async tbl => (await db[tbl].toArray()).filter(r => !r.deleted);
const dataNow = async () => ({ scheduled: await live('scheduled'), txs: await live('transactions') });

test('posted before its due date: dated today, occurrence id of the due date, next_date advanced', async () => {
  await wipe();
  const s = await store.put('scheduled', sched('pow', '2030-06-17', -8000));
  assert.equal(postDate(s), T);
  await postScheduled(s);
  const txs = await live('transactions');
  assert.equal(txs.length, 1);
  assert.equal(txs[0].id, occurrenceId(s, '2030-06-17'));
  assert.equal(txs[0].id, 'sch-pow-2030-06-17');
  assert.equal(txs[0].date, T);
  assert.equal(txs[0].amount, -8000);
  assert.equal((await db.scheduled.get('pow')).next_date, '2030-07-17');
});

test('early transfer schedule: both legs dated today, ids keyed to the due date', async () => {
  await wipe();
  const s = await store.put('scheduled', sched('sav', '2030-06-16', -5000, { payee: 'Transfer', transfer_to: 'savings', category_id: null }));
  await postScheduled(s);
  const txs = (await live('transactions')).sort((a, b) => a.id.localeCompare(b.id));
  assert.deepEqual(txs.map(t => [t.id, t.date, t.amount]), [['sch-sav-2030-06-16-a', T, -5000], ['sch-sav-2030-06-16-b', T, 5000]]);
});

test('posted on or after its due date: keeps the due date (unchanged)', async () => {
  await wipe();
  const onTime = await store.put('scheduled', sched('a', T, -1000));
  const late = await store.put('scheduled', sched('b', '2030-06-12', -2000));
  assert.equal(postDate(onTime), T);
  assert.equal(postDate(late), '2030-06-12');
  await postScheduled(onTime); await postScheduled(late);
  const by = Object.fromEntries((await live('transactions')).map(t => [t.id, t.date]));
  assert.deepEqual(by, { 'sch-a-2030-06-15': T, 'sch-b-2030-06-12': '2030-06-12' });
});

test('an explicit date is still used as given (autoPostDue path)', async () => {
  await wipe();
  const s = await store.put('scheduled', sched('x', '2030-06-17', -1000));
  await postScheduled(s, s.next_date, true);
  assert.equal((await live('transactions'))[0].date, '2030-06-17');
});

test('autoPostDue does not post again after an early post', async () => {
  await wipe();
  const s = await store.put('scheduled', sched('pow', '2030-06-17', -8000));
  await postScheduled(s);
  // The due date arrives.
  mock.timers.setTime(new Date(2030, 5, 17, 12).getTime());
  try {
    assert.equal(await autoPostDue(await dataNow()), 0);
    assert.equal((await live('transactions')).length, 1);
  } finally { mock.timers.setTime(new Date(2030, 5, 15, 12).getTime()); }
});

test('Undo of an early post takes back the transaction and the schedule, and autoPostDue then leaves it alone', async () => {
  await wipe();
  const s = await store.put('scheduled', sched('pow', '2030-06-17', -8000));
  const batch = await postScheduled(s);
  await store.undoBatch(batch);
  assert.equal((await live('transactions')).length, 0);
  assert.equal((await db.scheduled.get('pow')).next_date, '2030-06-17');
  mock.timers.setTime(new Date(2030, 5, 17, 12).getTime());
  try {
    assert.equal(await autoPostDue(await dataNow()), 0, 'taken back: stays in the Due list, not auto-posted');
  } finally { mock.timers.setTime(new Date(2030, 5, 15, 12).getTime()); }
});

test("\"That's the bill\": transaction saved as entered and schedule advanced in one change; autoPostDue posts nothing", async () => {
  await wipe();
  const s = await store.put('scheduled', sched('pow', '2030-06-17', -8000));
  await db.history.clear();   // only what "That's the bill" writes
  const row = { account_id: 'chk', date: T, payee: 'SAMPLE POWER CO #4411', memo: '', category_id: 'util', amount: -8123, cleared: 0, transfer_id: null };
  assert.equal(matchScheduled(await dataNow(), row)?.id, 'pow');
  const saved = await saveAsBill(row, s);
  const txs = await live('transactions');
  assert.equal(txs.length, 1);
  assert.equal(txs[0].id, saved.id);
  assert.equal(saved.id, occurrenceId(s), 'same id an auto-post of this occurrence would use');
  assert.equal(txs[0].amount, -8123, 'saved as the user entered it');
  assert.equal(txs[0].date, T);
  assert.equal((await db.scheduled.get('pow')).next_date, '2030-07-17');
  // One Undo entry for both.
  const hist = await db.history.toArray();
  assert.equal(new Set(hist.map(h => h.batch)).size, 1);
  mock.timers.setTime(new Date(2030, 5, 17, 12).getTime());
  try {
    assert.equal(await autoPostDue(await dataNow()), 0);
    assert.equal((await live('transactions')).length, 1);
  } finally { mock.timers.setTime(new Date(2030, 5, 15, 12).getTime()); }
  // And Undo takes back both.
  await store.undoBatch(hist[0].batch);
  assert.equal((await live('transactions')).length, 0);
  assert.equal((await db.scheduled.get('pow')).next_date, '2030-06-17');
});

test('"Add purchases" (spender) in a shared budget: saveAsBill saves only the transaction, the schedule is untouched', async () => {
  await wipe();
  const s = await store.put('scheduled', sched('pow', '2030-06-17', -8000));
  await db.history.clear(); await db.outbox.clear();
  const was = { ...store.access };
  store.access.role = 'spender'; store.access.actor = 'sam';
  try {
    assert.equal(store.canChangeAll(), false);
    const row = { account_id: 'chk', date: T, payee: 'Sample Power Co', memo: '', category_id: 'util', amount: -8000, cleared: 0, transfer_id: null };
    const saved = await saveAsBill(row, s);   // resolves: no refused schedule write
    const txs = await live('transactions');
    assert.equal(txs.length, 1);
    assert.equal(txs[0].id, saved.id);
    assert.equal(txs[0].created_by, 'sam');
    const after = await db.scheduled.get('pow');
    assert.equal(after.next_date, '2030-06-17', 'schedule not moved');
    assert.equal(after.updated_at, s.updated_at, 'schedule not written at all');
    assert.deepEqual((await db.outbox.toArray()).map(o => o.tbl), ['transactions'], 'nothing for the server but the transaction');
    assert.deepEqual([...new Set((await db.history.toArray()).map(h => h.tbl))], ['transactions']);
  } finally { store.access.role = was.role; store.access.actor = was.actor; }
});

// ---- matchScheduled (pure) ----
const D = { scheduled: [] };
const tx = (date, amount, payee = '') => ({ date, amount, payee });
const withS = (...s) => ({ ...D, scheduled: s });

test('matchScheduled: payee match (ruleKey, either contains the other), amount may differ', () => {
  const data = withS(sched('pow', '2030-06-17', -8000));
  assert.equal(matchScheduled(data, tx(T, -7311, 'Sample Power Co'))?.id, 'pow');
  assert.equal(matchScheduled(data, tx(T, -7311, 'SAMPLE POWER CO*AB12CD'))?.id, 'pow');
  assert.equal(matchScheduled(data, tx(T, -7311, 'Sample Power'))?.id, 'pow', 'typed payee inside the scheduled one');
  assert.equal(matchScheduled(data, tx(T, -7311, 'Sample Power Co Online Payment'))?.id, 'pow', 'scheduled payee inside the typed one');
  assert.equal(matchScheduled(data, tx(T, -7311, 'Corner Market')), null);
});

test('matchScheduled: exact amount match with a different payee', () => {
  const data = withS(sched('pow', '2030-06-17', -8000));
  assert.equal(matchScheduled(data, tx(T, -8000, 'Something Else'))?.id, 'pow');
  assert.equal(matchScheduled(data, tx(T, -8000, ''))?.id, 'pow');
  assert.equal(matchScheduled(data, tx(T, -8001, 'Something Else')), null);
});

test('matchScheduled: within 3 days either side only', () => {
  const data = withS(sched('pow', '2030-06-15', -8000));
  assert.equal(matchScheduled(data, tx('2030-06-12', -8000))?.id, 'pow');
  assert.equal(matchScheduled(data, tx('2030-06-18', -8000))?.id, 'pow');
  assert.equal(matchScheduled(data, tx('2030-06-11', -8000)), null);
  assert.equal(matchScheduled(data, tx('2030-06-19', -8000)), null);
});

test('matchScheduled: transfer schedules are ignored', () => {
  const data = withS(sched('sav', '2030-06-15', -8000, { payee: 'Transfer', transfer_to: 'savings' }));
  assert.equal(matchScheduled(data, tx(T, -8000, 'Transfer')), null);
});

test('matchScheduled: opposite sign is ignored', () => {
  const data = withS(sched('pay', '2030-06-15', 250000, { payee: 'Sample Employer' }));
  assert.equal(matchScheduled(data, tx(T, -250000, 'Sample Employer')), null);
  assert.equal(matchScheduled(data, tx(T, 250000, 'Sample Employer'))?.id, 'pay', 'income matches income');
});

test('matchScheduled: the closest due date wins', () => {
  const data = withS(sched('far', '2030-06-12', -8000), sched('near', '2030-06-16', -8000, { payee: 'Sample Water' }), sched('mid', '2030-06-17', -9999, { payee: 'Sample Power Co' }));
  assert.equal(matchScheduled(data, tx(T, -8000, 'Sample Power Co'))?.id, 'near');
  assert.equal(matchScheduled(data, tx('2030-06-13', -8000, 'Sample Power Co'))?.id, 'far');
});

test('matchScheduled: deleted schedules and empty input are ignored', () => {
  assert.equal(matchScheduled(withS(sched('pow', T, -8000, { deleted: 1 })), tx(T, -8000)), null);
  assert.equal(matchScheduled(withS(sched('pow', T, -8000)), tx(T, 0)), null);
  assert.equal(matchScheduled({}, tx(T, -8000)), null);
});
