// coverFromMany (a cover from several sources) and refillFrom (the payday refill), on the real store.js
// and Dexie over an in-memory IndexedDB (fake-indexeddb): the amounts each part writes, one history
// batch for all of it (one Undo), the covers/borrow logs each single cover would write, the refill
// reminder in the same change, and all or nothing when a write fails part way.
// Run from budget/web:  node --test test/
import 'fake-indexeddb/auto';
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.__APP_VERSION__ = 'test'; globalThis.__CHANGELOG__ = [];
globalThis.window = globalThis;
globalThis.addEventListener ||= () => {};
const si = globalThis.setInterval; globalThis.setInterval = (...a) => { const t = si(...a); t.unref?.(); return t; };
const st = globalThis.setTimeout; globalThis.setTimeout = (...a) => { const t = st(...a); t.unref?.(); return t; };
const stubs = {
  'platform.js': `export const budgetId = () => 'main'; export const budgetDbName = () => 'budget-cover-test';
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
const store = await import('../src/store.js');
const { today, ym, addMonths, addDays, BORROW } = await import('../src/budget.js');
const F = await import('../src/features.js');

const T = today(), M = ym(), N = addMonths(M, 1);
const START = [['groc', 60000], ['fun2', 1000], ['dine', 4000], ['fun', 2500], ['car', 18000], ['rent', 120000]];
// Wipes the database, writes the starting assignments outside any batch, then clears history and outbox.
async function setup(prefs = {}) {
  const { db } = store;
  for (const t of ['budget_months', 'household_prefs', 'history', 'outbox']) await db[t].clear();
  for (const [c, a] of START) await store.assign(c, M, a);
  for (const [k, v] of Object.entries(prefs)) await store.setPref(k, v);
  await db.history.clear(); await db.outbox.clear();
  return load();
}
// The data the app would load now (transactions and categories live only in memory here).
async function load() {
  const { db } = store;
  return {
    accounts: [{ id: 'chk', name: 'Checking', type: 'checking', on_budget: 1, sort: 0 }],
    groups: [{ id: 'g', name: 'Everyday', sort: 0 }],
    categories: ['groc', 'fun2', 'dine', 'fun', 'car', 'rent'].map((id, i) => ({ id, group_id: 'g', name: id, sort: i, target: 0 })),
    months: (await db.budget_months.toArray()).filter(r => !r.deleted),
    txs: [
      { id: 'in', account_id: 'chk', amount: 200000 + rtaExtra, date: T, category_id: null },
      { id: 't1', account_id: 'chk', amount: -68420, date: T, category_id: 'groc' },
      { id: 't2', account_id: 'chk', amount: -3000, date: T, category_id: 'fun2' },
    ],
    scheduled: [{ id: 'srent', account_id: 'chk', payee: 'Rent', category_id: 'rent', amount: -120000, next_date: addDays(T, 8), frequency: 'yearly' }],
    rules: [],
    prefs: Object.fromEntries((await db.household_prefs.toArray()).filter(r => !r.deleted).map(r => [r.id, r.value])),
  };
}
let rtaExtra = 0;
const assigned = async () => Object.fromEntries((await store.db.budget_months.toArray()).filter(r => !r.deleted).map(r => [r.category_id + (r.month === M ? '' : '@' + r.month), r.assigned]));
const pref = async k => { const r = await store.db.household_prefs.get(k); return r && !r.deleted ? JSON.parse(r.value) : null; };
const strip = l => l.map(({ date, ...x }) => x);

test('coverFromMany: each part covers what is left after the parts before it, as one batch', async () => {
  const data = await setup();
  const used = await F.coverFromMany(data, M, ['groc'], [{ src: 'dine', amount: 4000 }, { src: 'fun', amount: 2500 }, { src: 'car', amount: 1920 }], 'Covered $84.20 of groc');
  assert.equal(used, 8420);
  const a = await assigned();
  assert.deepEqual([a.groc, a.dine, a.fun, a.car], [68420, 0, 0, 16080]);
  // The covers log has what three single covers would have written.
  assert.deepEqual(strip(await pref('covers:' + M)), [{ to: 'groc', from: 'dine', amount: 4000, assignedAfter: 64000 }, { to: 'groc', from: 'fun', amount: 2500, assignedAfter: 66500 }, { to: 'groc', from: 'car', amount: 1920, assignedAfter: 68420 }]);
  const batches = await store.historyList();
  assert.equal(batches.length, 1);
  assert.equal(batches[0].label, 'Covered $84.20 of groc');
  // One Undo takes all of it back.
  await store.undoBatch(batches[0].batch);
  const u = await assigned();
  assert.deepEqual([u.groc, u.dine, u.fun, u.car], [60000, 4000, 2500, 18000]);
  assert.equal(await pref('covers:' + M), null);
});

test('coverFromMany: a part bigger than what is left only takes what is needed; later parts see that', async () => {
  const data = await setup();
  const used = await F.coverFromMany(data, M, ['groc'], [{ src: 'car', amount: 8000 }, { src: 'rent', amount: 8000 }], 'x');
  assert.equal(used, 8420);
  const a = await assigned();
  assert.deepEqual([a.groc, a.car, a.rent], [68420, 10000, 119580]);
});

test('coverFromMany: several overspent categories, then next month\'s money, write the borrow log too', async () => {
  const data = await setup();
  // groc is $84.20 over, fun2 $20 over.
  const used = await F.coverFromMany(data, M, ['groc', 'fun2'], [{ src: 'dine', amount: 4000 }, { src: 'next', amount: 6420 }], 'y');
  assert.equal(used, 10420);
  const a = await assigned();
  assert.deepEqual([a.groc, a.fun2, a.dine, a[BORROW + '@' + N]], [68420, 3000, 0, -6420]);
  assert.deepEqual(strip(await pref('covers:' + M)), [{ to: 'groc', from: 'dine', amount: 4000, assignedAfter: 64000 }, { to: 'groc', from: 'next', amount: 4420, assignedAfter: 68420 }, { to: 'fun2', from: 'next', amount: 2000, assignedAfter: 3000 }]);
  assert.deepEqual(strip(await pref('borrow:' + M)), [{ cat: 'groc', amount: 4420 }, { cat: 'fun2', amount: 2000 }]);
  assert.equal((await store.historyList()).length, 1);
});

test('coverFromMany: the cash-part caps are shared across the parts', async () => {
  const data = await setup();
  const used = await F.coverFromMany(data, M, ['groc'], [{ src: 'dine', amount: 4000 }, { src: 'fun', amount: 2500 }], 'z', { groc: 5000 });
  assert.equal(used, 5000);
  const a = await assigned();
  assert.deepEqual([a.groc, a.dine, a.fun], [65000, 0, 1500]);
  assert.deepEqual(strip(await pref('covers:' + M)), [{ to: 'groc', from: 'dine', amount: 4000, part: 'cash', assignedAfter: 64000 }, { to: 'groc', from: 'fun', amount: 1000, part: 'cash', assignedAfter: 65000 }]);
});

test('coverFromMany: the refill reminder is written in the same change, merged by category and bill date', async () => {
  const e = { id: 'r1', cat: 'rent', amount: 1000, by: addDays(T, 8), payday: addDays(T, 5), created: T, bill: 120000, sid: 'srent', occ: addDays(T, 8), to: ['fun2'] };
  // An earlier reminder for the same bill (Rent is already $10 short), and one whose date has passed.
  const old = { ...e, id: 'r0', by: addDays(T, -2), occ: addDays(T, -2) };
  const data = await setup({ refills: JSON.stringify([e, old]) });
  await store.assign('rent', M, 119000); await store.db.history.clear();
  const d2 = await load();
  await F.coverFromMany(d2, M, ['groc'], [{ src: 'rent', amount: 8420 }], 'w', null, { refills: [{ ...e, id: 'r2', amount: 8420, to: ['groc'] }] });
  const list = await pref('refills');
  assert.deepEqual(list.map(x => [x.id, x.amount, x.to]), [['r1', 9420, ['fun2', 'groc']]]);   // the past one is pruned
  const batches = await store.historyList();
  assert.equal(batches.length, 1);
  await store.undoBatch(batches[0].batch);
  assert.deepEqual((await pref('refills')).map(x => x.id), ['r1', 'r0']);   // Undo puts the reminders back as they were
  void data;
});

test('coverFromMany: all or nothing when a write fails part way', async () => {
  const data = await setup();
  const before = await assigned();
  // The second part's covers-log write fails (the log already exists from part one, so it's an update).
  let n = 0; const h = function () { if (++n === 1) throw new Error('killed part way'); };
  store.db.household_prefs.hook('updating', h);
  try {
    await assert.rejects(F.coverFromMany(data, M, ['groc'], [{ src: 'dine', amount: 4000 }, { src: 'fun', amount: 2500 }], 'v'), /killed part way/);
  } finally { store.db.household_prefs.hook('updating').unsubscribe(h); }
  assert.deepEqual(await assigned(), before);
  assert.equal(await pref('covers:' + M), null);
  assert.equal(await store.db.history.count(), 0);
  assert.equal(await store.db.outbox.count(), 0);
});

test('coverFrom keeps its single-source behaviour', async () => {
  const data = await setup();
  const used = await F.coverFrom(data, M, ['groc'], 'car', 5000, 'single');
  assert.equal(used, 5000);
  const a = await assigned();
  assert.deepEqual([a.groc, a.car], [65000, 13000]);
  assert.deepEqual(strip(await pref('covers:' + M)), [{ to: 'groc', from: 'car', amount: 5000, assignedAfter: 65000 }]);
  assert.equal((await store.historyList()).length, 1);
});

test('refillFrom: puts back what Ready to Assign has, and updates or removes the reminder, as one change', async () => {
  const e = { id: 'r1', cat: 'rent', amount: 8420, by: addDays(T, 8), payday: T, created: T, bill: 120000, sid: 'srent', occ: addDays(T, 8), to: ['groc'] };
  // Ready to Assign: $2,000 in, $1,970.80 assigned once Rent is down to $1,115.80: $29.20, less than the $84.20.
  rtaExtra = 0;
  await setup({ refills: JSON.stringify([e]) });
  await store.assign('rent', M, 111580); await store.db.history.clear();
  let data = await load();
  const rta = (await import('../src/budget.js')).monthView(data, M).ready_to_assign;
  assert.ok(rta > 0 && rta < 8420, `Ready to assign is ${rta}`);
  let r = await F.refillFrom(data, e, T);
  assert.deepEqual(r, { gave: rta, missing: 8420 - rta });
  assert.equal((await assigned()).rent, 111580 + rta);
  assert.deepEqual((await pref('refills')).map(x => x.amount), [8420 - rta]);
  assert.equal((await store.historyList()).length, 1);
  // With enough money in, the rest goes in and the reminder is removed.
  rtaExtra = 10000;
  data = await load();
  r = await F.refillFrom(data, F.liveRefills(data, T)[0], T);
  assert.deepEqual(r, { gave: 8420 - rta, missing: 0 });
  assert.equal((await assigned()).rent, 120000);
  assert.deepEqual(await pref('refills'), []);
  rtaExtra = 0;
});

test('covering never writes into a closed month: coverFrom and coverFromMany refuse, nothing changes', async () => {
  const data = await setup({ closed_through: M });
  const before = await assigned();
  await assert.rejects(F.coverFrom(data, M, ['groc'], 'next', 8420, 'x'), /is closed/);
  await assert.rejects(F.coverFromMany(data, M, ['groc'], [{ src: 'dine', amount: 4000 }], 'y'), /is closed/);
  assert.deepEqual(await assigned(), before);
  assert.equal(await store.db.history.count(), 0);
  // The month after a closed one is open.
  const d2 = await setup({ closed_through: addMonths(M, -1) });
  assert.equal(await F.coverFrom(d2, M, ['groc'], 'dine', 4000, 'z'), 4000);
});

test('refillFrom: a partial refill keeps what was first covered (the card says it), and merging adds it up', async () => {
  const e = { id: 'r1', cat: 'rent', amount: 8420, by: addDays(T, 8), payday: T, created: T, bill: 120000, sid: 'srent', occ: addDays(T, 8), to: ['groc'] };
  rtaExtra = 0;
  await setup({ refills: JSON.stringify([e]) });
  await store.assign('rent', M, 111580); await store.db.history.clear();
  const r = await F.refillFrom(await load(), e, T);
  assert.ok(r.missing > 0);
  const [left] = await pref('refills');
  assert.deepEqual([left.amount, left.covered], [8420 - r.gave, 8420]);
  assert.equal(F.mergeRefill([left], { ...e, id: 'r2', amount: 1000 })[0].covered, 9420);
});
