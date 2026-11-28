// QA for 1.70.0 (independent of scheduled-early.test.mjs): a scheduled bill posted early is dated today (its occurrence id stays the due date's), and a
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
  'platform.js': `export const budgetId = () => 'main'; export const budgetDbName = () => 'budget-sched-qa';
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

const at = (y, m, d) => mock.timers.setTime(new Date(y, m - 1, d, 12).getTime());
const back = () => at(2030, 6, 15);
const row = (amount = -8000, payee = 'Sample Power Co', date = T) => ({ account_id: 'chk', date, payee, memo: '', category_id: 'util', amount, cleared: 0, transfer_id: null });

test('QA: "That\'s the bill", Undo, then the due date: the schedule is due again and is left in the Due list (not auto-posted)', async () => {
  await wipe(); await db.history.clear();
  const s = await store.put('scheduled', sched('pow', '2030-06-17', -8000));
  await saveAsBill(row(-7912, 'Sample Power'), s);
  const batch = (await store.historyList(1))[0].batch;
  await store.undoBatch(batch);
  assert.equal((await live('transactions')).length, 0);
  assert.equal((await db.scheduled.get('pow')).next_date, '2030-06-17');
  at(2030, 6, 17);
  try {
    // Changed in 1.70.0 (L2): "That's the bill" now saves with the occurrence id, so its Undo counts as
    // "taken back", like Undo of an early Post: it stays due to Post or Skip by hand, not auto-posted.
    assert.equal(await autoPostDue(await dataNow()), 0);
    assert.equal((await live('transactions')).length, 0);
    assert.equal((await db.scheduled.get('pow')).next_date, '2030-06-17');
  } finally { back(); }
});

test('QA: "No, it\'s separate" (plain save), then the due date: autoPostDue posts the bill as usual', async () => {
  await wipe();
  await store.put('scheduled', sched('pow', '2030-06-17', -8000));
  await store.put('transactions', row(-8000, 'Corner Cafe'));
  at(2030, 6, 17);
  try {
    assert.equal(await autoPostDue(await dataNow()), 1);
    assert.equal((await live('transactions')).length, 2);
    assert.equal((await db.scheduled.get('pow')).next_date, '2030-07-17');
  } finally { back(); }
});

test('QA: early post several days ahead and across a month end is dated today, id keyed to the due date', async () => {
  await wipe();
  at(2030, 6, 28);
  try {
    const s = await store.put('scheduled', sched('rent', '2030-07-01', -150000, { payee: 'Sample Landlord' }));
    await postScheduled(s);
    const [t] = await live('transactions');
    assert.equal(t.id, 'sch-rent-2030-07-01');
    assert.equal(t.date, '2030-06-28', 'counts in June, not July');
    at(2030, 7, 1);
    assert.equal(await autoPostDue(await dataNow()), 0);
    assert.equal((await live('transactions')).length, 1);
  } finally { back(); }
});

test('QA: posting the same early occurrence twice (two taps / two devices) is still one transaction', async () => {
  await wipe();
  const s = await store.put('scheduled', sched('pow', '2030-06-17', -8000));
  await postScheduled(s); await postScheduled(s);   // stale copy of the schedule, as a second device would have
  assert.equal((await live('transactions')).length, 1);
});

test('QA: matchScheduled skips deleted schedules and zero amounts; tolerates a missing payee on the schedule', () => {
  const d = { scheduled: [sched('del', T, -8000, { deleted: 1 }), sched('zero', T, 0), sched('nop', '2030-06-16', -4200, { payee: '' })] };
  assert.equal(matchScheduled(d, { date: T, amount: -8000, payee: 'x' }), null);
  assert.equal(matchScheduled(d, { date: T, amount: -4200, payee: 'Anything' })?.id, 'nop', 'amount-only match');
  assert.equal(matchScheduled(d, { date: T, amount: -1, payee: '' }), null);
});

test('QA: matchScheduled: a one- or two-letter payee should not match any bill whose name contains those letters', () => {
  const d = { scheduled: [sched('pow', '2030-06-16', -8000)] };
  assert.equal(matchScheduled(d, { date: T, amount: -555, payee: 'co' }), null);
  assert.equal(matchScheduled(d, { date: T, amount: -555, payee: 'a' }), null);
});

test('QA: matchScheduled: whole words only; "Amazon" matches "Amazon Prime", "Amaz" does not', () => {
  const d = { scheduled: [sched('amz', '2030-06-16', -1499, { payee: 'Amazon Prime' })] };
  assert.equal(matchScheduled(d, { date: T, amount: -555, payee: 'Amazon' })?.id, 'amz');
  assert.equal(matchScheduled(d, { date: T, amount: -555, payee: 'Amaz' }), null);
  assert.equal(matchScheduled(d, { date: T, amount: -555, payee: 'Amazon Prime' })?.id, 'amz', 'equal still matches');
  assert.equal(matchScheduled(d, { date: T, amount: -1499, payee: 'Amaz' })?.id, 'amz', 'exact amount still matches');
  const two = { scheduled: [sched('ab', '2030-06-16', -1499, { payee: 'AB' })] };
  assert.equal(matchScheduled(two, { date: T, amount: -555, payee: 'ab' })?.id, 'ab', 'equal short names still match');
});

test('QA: "That\'s the bill" saves with the occurrence id (a second device\'s auto-post collapses into it)', async () => {
  await wipe();
  const s = await store.put('scheduled', sched('pow', '2030-06-17', -8000));
  const saved = await saveAsBill(row(-7912, 'Sample Power'), s);
  assert.equal(saved.id, occurrenceId(s));
  assert.equal(saved.id, 'sch-pow-2030-06-17');
  assert.equal(saved.amount, -7912);
  // The other device, not yet synced, auto-posts the same occurrence on the due date: same row id.
  const stale = { ...s };
  at(2030, 6, 17);
  try { await postScheduled(stale, stale.next_date, true); } finally { back(); }
  assert.equal((await live('transactions')).length, 1);
});

test('QA: "That\'s the bill" on a tap-to-pay capture keeps its capture id', async () => {
  await wipe();
  const s = await store.put('scheduled', sched('pow', '2030-06-17', -8000));
  const saved = await saveAsBill({ ...row(), id: 'cap-test-1' }, s);
  assert.equal(saved.id, 'cap-test-1');
  assert.deepEqual((await live('transactions')).map(t => t.id), ['cap-test-1']);
  assert.equal((await db.scheduled.get('pow')).next_date, '2030-07-17');
});

test('QA: "Add purchases": postScheduled by hand writes nothing (no half-applied post); autoPostDue posts nothing', async () => {
  await wipe(); await db.history.clear(); await db.outbox.clear();
  const s = await store.put('scheduled', sched('pow', T, -8000));
  await db.history.clear(); await db.outbox.clear();
  const was = { ...store.access };
  store.access.role = 'spender'; store.access.actor = 'sam';
  try {
    assert.equal(await postScheduled(s), null);
    assert.equal(await autoPostDue(await dataNow()), 0);
    assert.equal((await db.transactions.toArray()).length, 0);
    assert.equal((await db.scheduled.get('pow')).next_date, T);
    assert.equal((await db.outbox.toArray()).length, 0);
    assert.equal((await db.history.toArray()).length, 0);
  } finally { store.access.role = was.role; store.access.actor = was.actor; }
});
