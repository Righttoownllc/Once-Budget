// Which accounts a category's overspending landed on (overspendByAccount), and the three places that
// use it: the Cover sheet's card part, the month-end roll, and card coverage.
// Run from budget/web:  node --test test/
//
// budget.js and features.js import store.js (IndexedDB, window, build-time constants) and platform.js
// (the native bridge). The math under test never touches them, so they're swapped for empty stubs.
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
const { overspendByAccount, coverageAll, monthView, ym, addMonths } = await import('../src/budget.js');
const { cardPartOfOverspend, rollMoves, planRoll } = await import('../src/features.js');

const M = ym();                 // this month: the Cover sheet only offers the card part before month end
const P = addMonths(M, -1);     // last month
let seq = 0;
const tx = (account_id, cents, date, category_id = 'groc') => ({ id: 't' + ++seq, account_id, amount: -cents, date, category_id, created_at: 1000 + seq, cleared: 0 });
const budget = ({ txs, months = [{ category_id: 'groc', month: M, assigned: 30000 }], prefs = {} }) => ({
  accounts: [
    { id: 'chk', name: 'Checking', type: 'checking', on_budget: 1, sort: 0 },
    { id: 'visa', name: 'Visa', type: 'credit', on_budget: 1, sort: 1 },
    { id: 'amex', name: 'Amex', type: 'credit', on_budget: 1, sort: 2 },
  ],
  groups: [{ id: 'g', name: 'Everyday', sort: 0 }],
  categories: [{ id: 'groc', group_id: 'g', name: 'Groceries', sort: 0 }, { id: 'pay', group_id: 'g', name: 'Card payoff', sort: 1 }],
  months, txs, scheduled: [], rules: [],
  prefs: { roll_card_overspending: '1', payoff_category_id: 'pay', ...prefs },
});
const row = (data, month, id = 'groc') => monthView(data, month).groups.flatMap(g => g.rows).find(r => r.id === id);
const split = (data, month = M) => overspendByAccount(data, month, 'groc', row(data, month).available);
const rolled = (data, month = M) => rollMoves(data, month, 'pay').find(x => x.id === 'groc')?.amount || 0;

test('(a) overspending caused by a debit purchase is cash: no card part, no toggle', () => {
  const data = budget({ txs: [tx('visa', 25000, M + '-03'), tx('chk', 8000, M + '-10')] });
  assert.equal(row(data, M).available, -3000);
  assert.deepEqual(split(data), { card: 0, cash: 3000, byCard: {}, byAcct: { chk: 3000 } });
  assert.equal(cardPartOfOverspend(data, M, row(data, M)), 0);   // Cover.jsx: cardTotal 0 hides the toggle
  assert.equal(rolled(data), 0);
});

test('(b) overspending caused by a card purchase is all card', () => {
  const data = budget({ txs: [tx('chk', 25000, M + '-03'), tx('visa', 8000, M + '-10')] });
  assert.equal(split(data).card, 3000);
  assert.equal(split(data).cash, 0);
  assert.equal(cardPartOfOverspend(data, M, row(data, M)), 3000);
  assert.equal(rolled(data), 3000);
});

test('same-day purchases: the one entered last is the newest', () => {
  // $300 available: $270 debit, then on the same day $40 Visa and $20 debit: $30 over.
  const data = budget({ txs: [tx('chk', 27000, M + '-03'), tx('visa', 4000, M + '-10'), tx('chk', 2000, M + '-10')] });
  assert.deepEqual(split(data), { card: 1000, cash: 2000, byCard: { visa: 1000 }, byAcct: { chk: 2000, visa: 1000 } });
  // Entered the other way round, the Visa purchase is the newest.
  const swapped = budget({ txs: [tx('chk', 27000, M + '-03'), tx('chk', 2000, M + '-10'), tx('visa', 4000, M + '-10')] });
  assert.deepEqual(split(swapped), { card: 3000, cash: 0, byCard: { visa: 3000 }, byAcct: { visa: 3000 } });
});

test('(c) mixed: the last purchase straddles zero', () => {
  // $300 available. $280 debit, then a $50 card purchase crosses zero, then a $10 debit: $40 over.
  const data = budget({ txs: [tx('chk', 28000, M + '-02'), tx('visa', 5000, M + '-12'), tx('chk', 1000, M + '-20')] });
  assert.equal(row(data, M).available, -4000);
  assert.deepEqual(split(data), { card: 3000, cash: 1000, byCard: { visa: 3000 }, byAcct: { chk: 1000, visa: 3000 } });
  assert.equal(cardPartOfOverspend(data, M, row(data, M)), 3000);   // Cover.jsx: "Cash part $10.00"
  assert.equal(rolled(data), 3000);
});

test('covering the cash part leaves the card part as it was', () => {
  const txs = [tx('chk', 28000, M + '-02'), tx('visa', 5000, M + '-12'), tx('chk', 1000, M + '-20')];
  // The Cover sheet's "Cash part $10" from Ready to Assign: +$10 assigned, logged in covers:<month> as
  // a cash-part cover (coverFrom with caps writes part 'cash' and the assigned right after it).
  const cash10 = { to: 'groc', from: 'rta', amount: 1000, date: M + '-21', part: 'cash', assignedAfter: 31000 };
  const data = budget({ txs, months: [{ category_id: 'groc', month: M, assigned: 31000 }], prefs: { ['covers:' + M]: JSON.stringify([cash10]) } });
  assert.deepEqual(split(data), { card: 3000, cash: 0, byCard: { visa: 3000 }, byAcct: { visa: 3000 } });
  assert.equal(rolled(data), 3000);
  // Then $25 more as an ordinary cover: that's just assigned money, so it pays the purchases oldest
  // first, and $5 of the Visa purchase is still card.
  const more = budget({ txs, months: [{ category_id: 'groc', month: M, assigned: 33500 }], prefs: { ['covers:' + M]: JSON.stringify([cash10, { to: 'groc', from: 'rta', amount: 2500, date: M + '-22' }]) } });
  assert.deepEqual(split(more), { card: 500, cash: 0, byCard: { visa: 500 }, byAcct: { visa: 500 } });
  // An ordinary $35 cover alone (no cash part marked) leaves the newest purchase, the $10 debit, $5 short: cash.
  const plain = budget({ txs, months: [{ category_id: 'groc', month: M, assigned: 33500 }], prefs: { ['covers:' + M]: JSON.stringify([{ to: 'groc', from: 'rta', amount: 3500, date: M + '-21' }]) } });
  assert.deepEqual(split(plain), { card: 0, cash: 500, byCard: {}, byAcct: { chk: 500 } });
});

test('(d) two cards: split per card, newest first', () => {
  // $300 available: $250 debit, $60 Visa, $40 Amex (newest): $50 over = Amex $40 + Visa $10.
  const data = budget({ txs: [tx('chk', 25000, M + '-02'), tx('visa', 6000, M + '-08'), tx('amex', 4000, M + '-15')] });
  assert.deepEqual(split(data), { card: 5000, cash: 0, byCard: { amex: 4000, visa: 1000 }, byAcct: { amex: 4000, visa: 1000 } });
  const cov = coverageAll(data, M);
  assert.equal(cov.visa.overspent, 1000);
  assert.equal(cov.amex.overspent, 4000);
  assert.equal(cov.visa.uncovered, 1000);
  assert.equal(cov.visa.ready, 5000);
});

test('(e) negative carried over from last month, caused by a card purchase', () => {
  // Last month: $100 assigned, $90 debit, then $30 on the Visa: -$20 carries into this month.
  const data = budget({ txs: [tx('chk', 9000, P + '-05'), tx('visa', 3000, P + '-25')], months: [{ category_id: 'groc', month: P, assigned: 10000 }] });
  assert.equal(row(data, M).available, -2000);
  assert.deepEqual(split(data), { card: 2000, cash: 0, byCard: { visa: 2000 }, byAcct: { visa: 2000 } });
  assert.equal(cardPartOfOverspend(data, M, row(data, M)), 2000);
  assert.equal(coverageAll(data, M).visa.overspent, 2000);
  // Purchases after the month being asked about don't count.
  assert.equal(overspendByAccount(budget({ txs: [tx('chk', 9000, P + '-05'), tx('visa', 3000, M + '-02')], months: [{ category_id: 'groc', month: P, assigned: 5000 }] }), P, 'groc', -4000).card, 0);
});

test('(f) coverageAll does not count rolled card money twice', () => {
  // Last month: $100 assigned, $120 debit, then $30 Visa: $50 over, $30 of it card. The roll moves $30
  // to the payoff category; the $20 cash part stays red and carries into this month.
  const base = budget({ txs: [tx('chk', 12000, P + '-05'), tx('visa', 3000, P + '-25')], months: [{ category_id: 'groc', month: P, assigned: 10000 }] });
  const { plan, after } = planRoll(base, P, P, 'pay');
  assert.equal(plan[0].total, 3000);
  assert.equal(after.prefs['rolled:' + P], JSON.stringify({ groc: 3000 }));
  assert.equal(row(after, M).available, -2000);
  // The leftover $20 is cash: the Visa purchase was already rolled.
  assert.deepEqual(split(after), { card: 0, cash: 2000, byCard: {}, byAcct: { chk: 2000 } });
  assert.equal(cardPartOfOverspend(after, M, row(after, M)), 0);
  let cov = coverageAll(after, M).visa;
  assert.equal(cov.debt, 3000);
  assert.equal(cov.overspent, 0);   // not in (b) ...
  assert.equal(cov.rolled, 3000);   // ... only in (c)
  assert.equal(cov.uncovered, 3000);
  // A new $10 Visa purchase this month: that $10 is new card overspending, the rolled $30 still once.
  const more = { ...after, txs: [...after.txs, tx('visa', 1000, M + '-04')] };
  assert.deepEqual(split(more), { card: 1000, cash: 2000, byCard: { visa: 1000 }, byAcct: { visa: 1000, chk: 2000 } });
  cov = coverageAll(more, M).visa;
  assert.equal(cov.debt, 4000);
  assert.equal(cov.overspent, 1000);
  assert.equal(cov.rolled, 3000);
  assert.equal(cov.uncovered, 4000);
  assert.equal(cov.ready, 0);
});

test('a roll over several months sees the earlier months it rolled', () => {
  const P2 = addMonths(M, -2);
  const data = budget({ txs: [tx('chk', 12000, P2 + '-05'), tx('visa', 3000, P2 + '-25')], months: [{ category_id: 'groc', month: P2, assigned: 10000 }] });
  const { plan } = planRoll(data, P2, P, 'pay');
  assert.deepEqual(plan.map(p => [p.month, p.total]), [[P2, 3000]]);   // nothing rolls again in P
});

test('(g) rollMoves and the Cover sheet agree with overspendByAccount', () => {
  const cases = [
    [tx('visa', 25000, M + '-03'), tx('chk', 8000, M + '-10')],
    [tx('chk', 25000, M + '-03'), tx('visa', 8000, M + '-10')],
    [tx('chk', 28000, M + '-02'), tx('visa', 5000, M + '-12'), tx('chk', 1000, M + '-20')],
    [tx('chk', 25000, M + '-02'), tx('visa', 6000, M + '-08'), tx('amex', 4000, M + '-15')],
    [tx('visa', 20000, M + '-01'), tx('chk', 5000, M + '-09'), tx('amex', 9000, M + '-09'), { ...tx('chk', -2000, M + '-11'), amount: 2000 }],
  ];
  for (const txs of cases) {
    const data = budget({ txs });
    const want = split(data).card;
    assert.equal(rolled(data), want);
    assert.equal(cardPartOfOverspend(data, M, row(data, M)), want);
    const cov = coverageAll(data, M);
    assert.equal(cov.visa.overspent + cov.amex.overspent, want);
  }
});

test('guards: payoff category, not overspent, rolling off', () => {
  const data = budget({ txs: [tx('visa', 5000, M + '-03', 'pay')], months: [] });
  assert.equal(cardPartOfOverspend(data, M, row(data, M, 'pay')), 0);
  assert.equal(rollMoves(data, M, 'pay').length, 0);
  const ok = budget({ txs: [tx('visa', 5000, M + '-03')] });
  assert.deepEqual(split(ok), { card: 0, cash: 0, byCard: {}, byAcct: {} });
  const off = budget({ txs: [tx('chk', 25000, M + '-03'), tx('visa', 8000, M + '-10')], prefs: { roll_card_overspending: '0' } });
  assert.equal(cardPartOfOverspend(off, M, row(off, M)), 0);
});
