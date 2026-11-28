// QA cases found while testing the running app. Each is a way the "newest purchases caused it" rule
// (overspendByAccount) gives the wrong account. Run from budget/web:  node --test test/
// The stub set-up is the same as overspend.test.mjs.
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const stubs = {
  'store.js': `export const liveRows = async () => []; export const put = async () => {}; export const uuid = () => 'id';
    export const assign = async () => {}; export const beginBatch = () => {}; export const endBatch = () => {};
    export const setPref = async () => {}; export const canChangeAll = () => true; export const db = {}; export const atomically = fn => fn();`,
  'platform.js': `export const budgetId = () => 'main';`,
};
const hooks = `const stubs = ${JSON.stringify(stubs)};
export async function resolve(spec, ctx, next) {
  const f = spec.split('/').pop();
  if (spec.startsWith('.') && stubs[f] && ctx.parentURL?.includes('/src/')) return { url: 'data:text/javascript,' + encodeURIComponent(stubs[f]), shortCircuit: true };
  return next(spec, ctx);
}`;
register('data:text/javascript,' + encodeURIComponent(hooks));
const { overspendByAccount, monthView, ym, addMonths } = await import('../src/budget.js');
const { cardPartOfOverspend, rollMoves } = await import('../src/features.js');
const M = ym();
const P = addMonths(M, -1);
let seq = 0;
const tx = (account_id, cents, date, category_id = 'groc') => ({ id: 'q' + ++seq, account_id, amount: -cents, date, category_id, created_at: 1000 + seq, cleared: 0 });
const budget = ({ txs, months, prefs = {} }) => ({
  accounts: [
    { id: 'chk', name: 'Checking', type: 'checking', on_budget: 1, sort: 0 },
    { id: 'visa', name: 'Visa', type: 'credit', on_budget: 1, sort: 1 },
  ],
  groups: [{ id: 'g', name: 'Everyday', sort: 0 }],
  categories: [{ id: 'groc', group_id: 'g', name: 'Groceries', sort: 0 }, { id: 'dine', group_id: 'g', name: 'Dining', sort: 1 }, { id: 'pay', group_id: 'g', name: 'Card payoff', sort: 2 }],
  months, txs, scheduled: [], rules: [],
  prefs: { roll_card_overspending: '1', payoff_category_id: 'pay', ...prefs },
});
const row = (data, month, id = 'groc') => monthView(data, month).groups.flatMap(g => g.rows).find(r => r.id === id);
const split = (data, month = M) => overspendByAccount(data, month, 'groc', row(data, month).available);
const covers = list => JSON.stringify(list.map(([to, amount]) => ({ to, from: 'dine', amount, date: M + '-12' })));
// Scenario 3 purchases: $280 debit, $50 Visa, $10 debit, with $300 assigned.
const s3 = () => [tx('chk', 28000, M + '-03'), tx('visa', 5000, M + '-06'), tx('chk', 1000, M + '-09')];

test('QA-1: covered all $40 (card part too), then a new $10 debit: the new overspending is cash', () => {
  // In the app: Cover sheet "All $40.00" from Dining Out writes assigned 340 and covers:M [{to: groc, 40}].
  const data = budget({
    txs: [...s3(), tx('chk', 1000, M + '-20')],
    months: [{ category_id: 'groc', month: M, assigned: 34000 }, { category_id: 'dine', month: M, assigned: 16000 }],
    prefs: { ['covers:' + M]: covers([['groc', 4000]]) },
  });
  assert.equal(row(data, M).available, -1000);
  // The newest purchase ($10 debit) caused it: no card part, so the Cover sheet must not offer "Leave it on the card".
  assert.equal(split(data).card, 0);
  assert.equal(cardPartOfOverspend(data, M, row(data, M)), 0);
});

test('QA-2: a cover later taken back by lowering the assignment is not still counted as covering the cash part', () => {
  // Covered $40, then the user set Groceries back to $300 by hand: $40 overspent again, $30 card and $10 cash.
  const data = budget({
    txs: s3(),
    months: [{ category_id: 'groc', month: M, assigned: 30000 }, { category_id: 'dine', month: M, assigned: 16000 }],
    prefs: { ['covers:' + M]: covers([['groc', 4000]]) },
  });
  assert.equal(row(data, M).available, -4000);
  assert.equal(split(data).card, 3000);
  assert.equal(split(data).cash, 1000);
});

test('QA-3: last month\'s debit overspending carried into this month is not card money because of this month\'s funded card purchases', () => {
  // Last month: $300 assigned, $330 debit -> -$30 cash, which stays red (cash never rolls). This month:
  // $300 assigned, $300 on Visa, fully funded. Available is still -$30, all of it last month's debit.
  const data = budget({
    txs: [tx('chk', 33000, P + '-10'), tx('visa', 30000, M + '-05')],
    months: [{ category_id: 'groc', month: P, assigned: 30000 }, { category_id: 'groc', month: M, assigned: 30000 }],
  });
  assert.equal(row(data, P).available, -3000);
  assert.equal(rollMoves(data, P, 'pay').length, 0);   // last month's roll correctly moved nothing
  assert.equal(row(data, M).available, -3000);
  assert.equal(split(data).card, 0);                   // but this month calls it card money ...
  assert.equal(rollMoves(data, M, 'pay').find(x => x.id === 'groc')?.amount || 0, 0);   // ... and would roll it
});
