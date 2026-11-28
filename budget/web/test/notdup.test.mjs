// Money check "possible duplicates" (features.js moneyCheck): same account, same amount, same day or
// the next, newest 60 days. Before v1.72.0 two ordinary purchases (both transfer_id null) were never
// flagged; only a transfer next to a purchase was. A pair marked "Not a duplicate" (household_prefs
// notdup:<smaller id>:<larger id>) stays hidden, and a copied budget (freshIds) re-points that key.
// Run from budget/web:  node --test test/
//
// store.js and platform.js are swapped for stubs as in freshids.test.mjs.
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const stubs = {
  'store.js': `export const liveRows = async () => []; export const put = async (t, r) => r; let n = 0; export const uuid = () => 'new-' + (++n);
    export const assign = async () => {}; export const beginBatch = () => {}; export const endBatch = () => {};
    export const setPref = async () => {}; export const canChangeAll = () => true; export const getPref = async (k, d = null) => d;
    export const atomically = async fn => fn(); export const db = {};`,
  'platform.js': `export const budgetId = () => 'main'; export const isNative = false; export const isLocal = () => true;`,
};
const hooks = `const stubs = ${JSON.stringify(stubs)};
export async function resolve(spec, ctx, next) {
  const f = spec.split('/').pop();
  if (spec.startsWith('.') && stubs[f] && ctx.parentURL?.includes('/src/')) return { url: 'data:text/javascript,' + encodeURIComponent(stubs[f]), shortCircuit: true };
  return next(spec, ctx);
}`;
register('data:text/javascript,' + encodeURIComponent(hooks));
const B = await import('../src/budget.js');
const F = await import('../src/features.js');

const T = B.today(), day = n => B.addDays(T, n);
const base = {
  accounts: [{ id: 'chk', name: 'Checking', type: 'checking', on_budget: 1, sort: 0 }, { id: 'sav', name: 'Savings', type: 'savings', on_budget: 1, sort: 1 }],
  groups: [{ id: 'g', name: 'Everyday', sort: 0 }],
  categories: [{ id: 'food', group_id: 'g', name: 'Food', sort: 0 }],
  months: [], scheduled: [], rules: [], prefs: {},
};
let n = 0;
const tx = (o = {}) => ({ id: 't' + String(++n).padStart(3, '0'), account_id: 'chk', date: day(-3), amount: -1250, payee: 'Cafe', category_id: 'food', transfer_id: null, ...o });
const check = (txs, prefs = {}) => F.moneyCheck({ ...base, txs, prefs }, T.slice(0, 7)).dups.map(([a, b]) => [a.id, b.id].sort().join('+'));

test('two plain purchases, same account and amount, same day or next: flagged', () => {
  const a = tx(), b = tx(), c = tx({ date: day(-10) }), d = tx({ date: day(-9) });
  assert.deepEqual(check([a, b, c, d]).sort(), [[a.id, b.id].sort().join('+'), [c.id, d.id].sort().join('+')].sort());
});

test('a transfer next to a purchase of the same amount is still flagged (as before)', () => {
  const p = tx(), t = tx({ transfer_id: 'x1', category_id: null, payee: '' }), other = tx({ account_id: 'sav', transfer_id: 'x1', amount: 1250, category_id: null });
  assert.deepEqual(check([p, t, other]), [[p.id, t.id].sort().join('+')]);
});

test('the two legs of one transfer are never a duplicate', () => {
  // Same account and amount on both legs can't happen in practice, but the check must still skip them.
  const a = tx({ transfer_id: 'x2', category_id: null }), b = tx({ transfer_id: 'x2', category_id: null });
  assert.deepEqual(check([a, b]), []);
  // Two different transfers of the same amount on the same day are flagged.
  const c = tx({ transfer_id: 'x3', category_id: null }), d = tx({ transfer_id: 'x4', category_id: null });
  assert.equal(check([c, d]).length, 1);
});

test('different account, different amount, or two or more days apart: not flagged', () => {
  assert.deepEqual(check([tx(), tx({ account_id: 'sav' })]), []);
  assert.deepEqual(check([tx(), tx({ amount: -1251 })]), []);
  assert.deepEqual(check([tx({ date: day(-5) }), tx({ date: day(-3) })]), []);
});

test('Starting balance rows and deleted rows are left out', () => {
  assert.deepEqual(check([tx({ payee: 'Starting balance' }), tx()]), []);
  assert.deepEqual(check([tx({ deleted: 1 }), tx()]), []);
});

test('older than 60 days: not flagged', () => {
  assert.deepEqual(check([tx({ date: day(-61) }), tx({ date: day(-61) })]), []);
  assert.equal(check([tx({ date: day(-60) }), tx({ date: day(-60) })]).length, 1);
});

test('a pair marked "Not a duplicate" is hidden; other pairs are not', () => {
  const a = tx(), b = tx(), c = tx({ date: day(-20) }), d = tx({ date: day(-20) });
  assert.equal(F.notDupKey(b.id, a.id), F.notDupKey(a.id, b.id));
  assert.equal(F.notDupKey(a.id, b.id), `notdup:${a.id}:${b.id}`);   // smaller id first
  assert.deepEqual(check([a, b, c, d], { [F.notDupKey(a.id, b.id)]: '1' }), [[c.id, d.id].join('+')]);
  // Three of the same: dismissing one pair leaves the other two pairs.
  const e = tx();
  assert.equal(check([a, b, e], { [F.notDupKey(a.id, b.id)]: '1' }).length, 2);
});

test('a copied budget (freshIds) keeps "Not a duplicate", re-pointed at the new ids', () => {
  const a = tx({ id: 'zz-old' }), b = tx({ id: 'aa-old' });
  const key = F.notDupKey(a.id, b.id);
  assert.ok(F.prefRule(key), 'notdup: is in PREF_IDS');
  const copy = F.freshIds({ accounts: base.accounts, transactions: [a, b], household_prefs: [{ id: key, value: '1' }] });
  const [na, nb] = copy.transactions;
  assert.notEqual(na.id, a.id);
  assert.deepEqual(copy.household_prefs, [{ id: F.notDupKey(na.id, nb.id), value: '1' }]);
  const data = { ...base, accounts: copy.accounts, txs: copy.transactions, prefs: Object.fromEntries(copy.household_prefs.map(r => [r.id, r.value])) };
  assert.deepEqual(F.moneyCheck(data, T.slice(0, 7)).dups, []);
});
