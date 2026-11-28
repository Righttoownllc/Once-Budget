// D6: a month's roll (applyRoll) is all or nothing. This runs the real store.js on the real Dexie,
// over an in-memory IndexedDB (fake-indexeddb), and fails the roll part way: nothing of that month
// may be left, not the assignments, the 'rolled:M' record, rolled_through, history or outbox rows.
// Run from budget/web:  node --test test/
//
// fake-indexeddb (a devDependency) gives store.js a real IndexedDB in memory.
import 'fake-indexeddb/auto';
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';

// What store.js expects of a browser page.
globalThis.__APP_VERSION__ = 'test'; globalThis.__CHANGELOG__ = [];
globalThis.window = globalThis;
globalThis.addEventListener ||= () => {};
const si = globalThis.setInterval; globalThis.setInterval = (...a) => { const t = si(...a); t.unref?.(); return t; };
const st = globalThis.setTimeout; globalThis.setTimeout = (...a) => { const t = st(...a); t.unref?.(); return t; };
const stubs = {
  'platform.js': `export const budgetId = () => 'main'; export const budgetDbName = () => 'budget-roll-test';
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
const features = await import('../src/features.js');

const P = '2026-09', Q = '2026-10';
const planFor = month => ({ month, moves: [{ id: 'groc', amount: 3000, assigned: 30000 }, { id: 'fun', amount: 500, assigned: 1000 }], total: 3500, payoffAssigned: -3500 });
const snapshot = async () => {
  const { db, liveRows } = store;
  return {
    months: (await db.budget_months.toArray()).map(r => [r.category_id, r.month, r.assigned]).sort(),
    prefs: Object.fromEntries((await db.household_prefs.toArray()).map(r => [r.id, r.value])),
    history: await db.history.count(),
    outbox: await db.outbox.count(),
    mirror: (await liveRows('budget_months')).length,   // the in-memory copy agrees with storage
  };
};
const wipe = async () => { const { db } = store; for (const t of ['budget_months', 'household_prefs', 'history', 'outbox']) await db[t].clear(); };
// Makes the n-th new budget_months row fail (as a crash part way would), until the returned function is called.
const failOn = n => { let i = 0; const h = function () { if (++i === n) throw new Error('killed part way'); }; store.db.budget_months.hook('creating', h); return () => store.db.budget_months.hook('creating').unsubscribe(h); };

test('D6: a roll that fails after its first assignment writes nothing at all', async () => {
  await wipe();
  let redraws = 0; const un = store.subscribe(() => redraws++);
  const off = failOn(2);
  await assert.rejects(features.applyRoll([planFor(P)], 'pay', 'Card payoff'), /killed part way/);
  off(); un();
  assert.deepEqual(await snapshot(), { months: [], prefs: {}, history: 0, outbox: 0, mirror: 0 });
  assert.equal(redraws, 1);   // once, after the rollback: never from inside the transaction
});

test('D6: in a two-month roll, a failure in the second month leaves the first whole and the second untouched', async () => {
  await wipe();
  const off = failOn(5);   // month one makes 3 rows; the 2nd row of month two fails
  await assert.rejects(features.applyRoll([planFor(P), planFor(Q)], 'pay', 'Card payoff'), /killed part way/);
  off();
  const s = await snapshot();
  assert.deepEqual(s.months, [['fun', P, 1500], ['groc', P, 33000], ['pay', P, -3500]]);
  assert.deepEqual(s.prefs, { rolled_through: P, ['rolled:' + P]: JSON.stringify({ groc: 3000, fun: 500 }) });
  assert.equal(s.history, 5); assert.equal(s.outbox, 5); assert.equal(s.mirror, 3);
});

test('D6: a whole roll lands with its history and outbox rows; undoing it leaves rolled_through', async () => {
  await wipe();
  await features.applyRoll([planFor(P)], 'pay', 'Card payoff');
  const s = await snapshot();
  assert.deepEqual(s.months, [['fun', P, 1500], ['groc', P, 33000], ['pay', P, -3500]]);
  assert.equal(s.prefs.rolled_through, P);
  assert.equal(s.history, 5); assert.equal(s.outbox, 5);
  // Undo the roll's batch (the newest): the record and assignments go, rolled_through stays, so it doesn't run again.
  const [roll] = await store.historyList();
  assert.match(roll.label, /^Rolled \$35\.00 overspending/);
  assert.equal(roll.count, 4);
  await store.undoBatch(roll.batch);
  const u = await store.db.household_prefs.toArray();
  assert.equal(u.find(r => r.id === 'rolled_through').deleted, 0);
  assert.equal(u.find(r => r.id === 'rolled:' + P).deleted, 1);
});
