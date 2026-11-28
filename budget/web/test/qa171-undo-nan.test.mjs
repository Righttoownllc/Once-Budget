// QA v1.71.0: Undo of a fix to an amount an older version saved as NaN.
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
  'platform.js': `export const budgetId = () => 'main'; export const budgetDbName = () => 'budget-qa171-undo-test';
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

// A category's assignment saved as NaN by an older version is shown as $0 (healMoney). The user fixes
// it by typing $50, then taps Undo. Undo puts back the row as it was before (assigned: NaN), which
// put() now refuses, so the Undo throws and is never marked done.
test('Undo after fixing a NaN assignment does not throw, and leaves no NaN', async () => {
  await store.db.budget_months.put({ id: 'bm-nan', category_id: 'cat-u', month: '2026-10', assigned: NaN, deleted: 0, updated_at: 1 });
  const batch = store.beginBatch('Fix');
  try { await store.assign('cat-u', '2026-10', 5000); } finally { store.endBatch(); }
  assert.equal((await store.db.budget_months.get('bm-nan')).assigned, 5000);
  await store.undoBatch(batch);   // must not throw
  const v = (await store.db.budget_months.get('bm-nan')).assigned;
  assert.ok(Number.isFinite(v), 'no NaN written back: ' + v);
});

// A transaction amount saved as NaN by an older version (shown as $0): the user deletes it, then
// taps Undo. Undo puts back the row as it was (amount NaN) and is refused.
test('Undo of deleting a transaction whose amount is NaN does not throw', async () => {
  await store.db.transactions.put({ id: 't-nan', account_id: 'a', date: '2026-10-02', amount: NaN, payee: 'Old', deleted: 0, updated_at: 1 });
  const batch = store.beginBatch('Delete');
  try { await store.remove('transactions', 't-nan'); } finally { store.endBatch(); }
  assert.equal((await store.db.transactions.get('t-nan')).deleted, 1);
  await store.undoBatch(batch);
  const t = await store.db.transactions.get('t-nan');
  assert.equal(t.deleted, 0, 'the purchase is back');
});
