// "Your year so far" (views/YearRecap.jsx yearStats) and the monthly recap (views/Recap.jsx recapStats):
// the Net worth tile (nwChange) and "Debt paid down" (debtDown).
// Net worth takes the change in netWorthSeries, which only counts accounts in net worth
// (household_prefs networth:<id> != '0'), and then takes out "Starting balance" transactions so that
// adding an account isn't a gain or a loss. The starting balances taken out must be the same set the
// series counted: an account left out of net worth (or a transaction left behind by a deleted
// account) never entered the series.
// Debt paid down (since 1.68.0) is the sum of what went onto every card and loan in the period, in
// net worth or not, leaving out their starting balances: paying off a loan you keep out of net worth
// is still paying it off. A new $20,000 loan is never "$20,000 of debt paid down".
// Synthetic data only. The clock is fixed (mock Date) so ym() and the 24-month window are stable.
// Run from budget/web:  node --test test/
import { register } from 'node:module';
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';

const esbuild = new URL('../node_modules/esbuild/lib/main.js', import.meta.url).href;
const stubs = {
  'store.js': `export const liveRows = async () => []; export const put = async () => {}; export const uuid = () => 'id';
    export const assign = async () => {}; export const beginBatch = () => {}; export const endBatch = () => {};
    export const setPref = async () => {}; export const canChangeAll = () => true; export const atomically = async fn => fn();
    export const db = {};`,
  'platform.js': `export const budgetId = () => 'main'; export const isNative = false; export const callNative = () => {}; export const haptic = () => {};`,
  'main.jsx': `export const nav = () => {}; export const useModal = () => {};`,
  'fun.js': `export const confetti = () => {};`,
};
// Stubs for the browser-only modules, and a JSX transform (esbuild, already installed with vite) so
// the real view modules load in node.
const hooks = `const stubs = ${JSON.stringify(stubs)};
export async function resolve(spec, ctx, next) {
  const f = spec.split('/').pop();
  if (spec.startsWith('.') && stubs[f] && ctx.parentURL?.includes('/src/')) return { url: 'data:text/javascript,' + encodeURIComponent(stubs[f]), shortCircuit: true };
  return next(spec, ctx);
}
export async function load(url, ctx, next) {
  if (url.startsWith('file:') && url.endsWith('.jsx')) {
    const { transformSync } = (await import(${JSON.stringify(esbuild)})).default;
    const { readFileSync } = await import('node:fs');
    const code = transformSync(readFileSync(new URL(url), 'utf8'), { loader: 'jsx', jsx: 'automatic', jsxImportSource: 'preact', format: 'esm' }).code;
    return { format: 'module', source: code, shortCircuit: true };
  }
  return next(url, ctx);
}`;
register('data:text/javascript,' + encodeURIComponent(hooks));

mock.timers.enable({ apis: ['Date'], now: new Date('2030-06-15T12:00:00Z') });
const { ym } = await import('../src/budget.js');
const { yearStats } = await import('../src/views/YearRecap.jsx');
const { recapStats } = await import('../src/views/Recap.jsx');

const tx = (id, account_id, date, amount, extra = {}) => ({ id, account_id, date, amount, payee: '', category_id: null, memo: '', cleared: 1, transfer_id: null, ...extra });
const start = (id, account_id, date, amount) => tx(id, account_id, date, amount, { payee: 'Starting balance' });

/**
 * Checking (in net worth) opens in Dec 2029 with $1,000. A store card (in net worth) is added in
 * February owing $300, $40 is spent on it, and $100 is paid to it in March. A car loan owing $20,000
 * is added in March and left OUT of net worth; $500 is paid to it from checking.
 *   Debt paid down this year = $60 on the card (-$40 + $100) + $500 on the loan = $560; openings never count.
 *   Net worth: Dec $1,000 → Jun $400 checking - $240 card = $160, less the card's -$300 opening = -$540
 *   (the $40 spent and the $500 that left counted money for the uncounted loan).
 */
function household({ excludeLoan = true, orphanStart = false } = {}) {
  const txs = [
    start('s-chk', 'chk', '2029-12-01', 100000),
    start('s-card', 'card', '2030-02-05', -30000),
    tx('buy', 'card', '2030-02-10', -4000, { payee: 'Corner Shop', category_id: 'food' }),
    start('s-loan', 'loan', '2030-03-03', -2000000),
    tx('pay-loan-out', 'chk', '2030-03-04', -50000, { payee: 'Transfer', transfer_id: 'pay-loan-in' }),
    tx('pay-loan-in', 'loan', '2030-03-04', 50000, { payee: 'Transfer', transfer_id: 'pay-loan-out' }),
    tx('pay-card-out', 'chk', '2030-03-20', -10000, { payee: 'Transfer', transfer_id: 'pay-card-in' }),
    tx('pay-card-in', 'card', '2030-03-20', 10000, { payee: 'Transfer', transfer_id: 'pay-card-out' }),
  ];
  // A starting balance left behind by an account that has since been deleted (the server's integrity
  // check counts such orphan transactions, so they do occur).
  if (orphanStart) txs.push(start('s-gone', 'gone', '2030-04-01', -500000));
  return {
    accounts: [
      { id: 'chk', name: 'Everyday Checking', type: 'checking', on_budget: 1, closed: 0, sort: 0 },
      { id: 'card', name: 'Store Card', type: 'credit', on_budget: 1, closed: 0, sort: 1 },
      { id: 'loan', name: 'Car Loan', type: 'loan', on_budget: 0, closed: 0, sort: 2 },
    ],
    groups: [{ id: 'g', name: 'Everyday', sort: 0, is_income: 0 }],
    categories: [{ id: 'food', group_id: 'g', name: 'Food', sort: 0, target: 0 }],
    months: [], txs, scheduled: [], rules: [],
    prefs: excludeLoan ? { 'networth:loan': '0', 'networth:card': '1' } : {},
  };
}

test('the clock is pinned for these tests', () => assert.equal(ym(), '2030-06'));

test('control: starting balances of counted accounts are left out of the year (passes today)', () => {
  const s = yearStats(household({ excludeLoan: false }), 2030);
  // Everything counted: debt -$240 card - $19,500 loan; both openings taken out.
  assert.equal(s.debtDown, 6000 + 50000);      // $60 off the card + $500 off the loan
  assert.equal(s.nwChange, -4000);             // only the $40 spent
});

test('year: payments to a loan left out of net worth still count as debt paid down', () => {
  const s = yearStats(household(), 2030);
  assert.equal(s.debtDown, 6000 + 50000, `debtDown ${s.debtDown}: $60 off the card + $500 off the uncounted loan, no -$20,000 opening`);
});

test('year: an account left out of net worth does not count as a net-worth gain', () => {
  const s = yearStats(household(), 2030);
  assert.equal(s.nwChange, -54000, `nwChange ${s.nwChange}: the uncounted loan's -$20,000 opening was taken out of counted net worth`);
});

test("year: a deleted account's leftover starting balance does not change the year", () => {
  // Everything else counted (as in the control), so only the orphan can move the numbers.
  const s = yearStats(household({ excludeLoan: false, orphanStart: true }), 2030);
  assert.equal(s.debtDown, 56000, `debtDown ${s.debtDown}`);
  assert.equal(s.nwChange, -4000, `nwChange ${s.nwChange}`);
});

test('month recap: the month an uncounted loan is added', () => {
  // March: Feb net $1,000 - $340 = $660 → Mar $400 - $240 = $160; $100 off the card and $500 off the loan.
  const s = recapStats(household(), '2030-03');
  assert.equal(s.debtDown, 10000 + 50000, `debtDown ${s.debtDown}`);
  assert.equal(s.nwChange, -50000, `nwChange ${s.nwChange}`);
});

test("month recap: a deleted account's leftover starting balance does not change the month", () => {
  const s = recapStats(household({ excludeLoan: false, orphanStart: true }), '2030-04');
  assert.equal(s.debtDown, 0, `debtDown ${s.debtDown}`);
  assert.equal(s.nwChange, 0, `nwChange ${s.nwChange}`);
});

test('month recap: a payment to a loan left out of net worth counts as debt paid down', () => {
  const h = household();
  h.txs = h.txs.filter(t => t.account_id !== 'card' && !t.id.startsWith('pay-card'));   // only the loan's payment in March
  const s = recapStats(h, '2030-03');
  assert.equal(s.debtDown, 50000, `debtDown ${s.debtDown}`);
});

test("a loan's starting balance never counts as debt paid down (or added)", () => {
  for (const excludeLoan of [true, false]) {
    const h = household({ excludeLoan });
    h.txs = h.txs.filter(t => t.account_id === 'loan' ? t.payee === 'Starting balance' : true).filter(t => t.id !== 'pay-loan-out');
    assert.equal(recapStats(h, '2030-03').debtDown, 10000, `excludeLoan=${excludeLoan}: March is just $100 off the card`);
    assert.equal(yearStats(h, 2030).debtDown, 6000, `excludeLoan=${excludeLoan}: the year is just $60 off the card`);
  }
  // A positive opening (an overpaid loan) isn't a payment either.
  const h = household();
  h.txs.push(start('s-over', 'loan', '2030-05-01', 2500));
  assert.equal(recapStats(h, '2030-05').debtDown, 0);
});

test('net worth still ignores a loan left out of net worth', () => {
  const h = household();
  // Interest charged on the uncounted loan: more owed on it, but not in net worth.
  h.txs.push(tx('interest', 'loan', '2030-04-30', -8000, { payee: 'Interest' }));
  const y = yearStats(h, 2030), m = recapStats(h, '2030-04');
  assert.equal(y.nwChange, -54000, `year nwChange ${y.nwChange}: same as without the interest`);
  assert.equal(m.nwChange, 0, `April nwChange ${m.nwChange}`);
  assert.equal(y.debtDown, 56000 - 8000, `year debtDown ${y.debtDown}: the interest is debt added`);
  assert.equal(m.debtDown, -8000, `April debtDown ${m.debtDown}: negative, so no "Debt paid down" fact`);
});

test('spending on a card reduces debt paid down', () => {
  const h = household();
  // February: the card opens owing $300 (ignored) and $40 goes on it.
  assert.equal(recapStats(h, '2030-02').debtDown, -4000);
  // A $25 purchase on the card in March: $100 + $500 paid, $25 spent.
  h.txs.push(tx('buy2', 'card', '2030-03-25', -2500, { payee: 'Corner Shop', category_id: 'food' }));
  assert.equal(recapStats(h, '2030-03').debtDown, 60000 - 2500);
  assert.equal(yearStats(h, 2030).debtDown, 56000 - 2500);
});

// Reconcile's "Add adjustment" (features.js reconcileAdjustment, used by views/Accounts.jsx).
const { reconcileAdjustment } = await import('../src/features.js');

test('reconciling an empty account records a Starting balance', () => {
  const acct = { id: 'sav', name: 'Rainy Day Savings', type: 'savings' };
  const row = reconcileAdjustment(acct, [], 123456, '2030-06-15');
  assert.deepEqual(row, { account_id: 'sav', date: '2030-06-15', payee: 'Starting balance', category_id: null, memo: '', amount: 123456, cleared: 1 });
  // A deleted row, or another account's, doesn't make it non-empty.
  assert.equal(reconcileAdjustment(acct, [tx('old', 'sav', '2030-01-01', 500, { deleted: 1 }), tx('x', 'chk', '2030-01-01', 500)], 100, '2030-06-15').payee, 'Starting balance');
});

test('reconciling an account with transactions records a Reconciliation adjustment', () => {
  const acct = { id: 'sav', name: 'Rainy Day Savings', type: 'savings' };
  const row = reconcileAdjustment(acct, [tx('dep', 'sav', '2030-05-01', 5000)], -250, '2030-06-15');
  assert.equal(row.payee, 'Reconciliation adjustment');
  assert.equal(row.amount, -250);
  assert.equal(row.category_id, null);
  assert.equal(row.cleared, 1);
});

// "Include hidden accounts" (1.69.0): netWorthSeries(data, n, { all: true }) and the recaps' { all }
// count every account, even ones left out of net worth; the starting balances taken out follow.
const { netWorthSeries, debtPaidDown, hiddenFromNetWorth } = await import('../src/features.js');

test('netWorthSeries leaves a hidden account out by default and counts it with { all: true }', () => {
  const h = household();
  const jun = (s) => s.find(p => p.month === '2030-06');
  const shown = jun(netWorthSeries(h, 12)), every = jun(netWorthSeries(h, 12, { all: true }));
  // Checking $400, card -$240; the hidden loan owes $19,500.
  assert.deepEqual(shown, { month: '2030-06', cash: 40000, debt: -24000, net: 16000 });
  assert.deepEqual(every, { month: '2030-06', cash: 40000, debt: -24000 - 1950000, net: 16000 - 1950000 });
  // With nothing hidden, { all } changes nothing.
  assert.deepEqual(netWorthSeries(household({ excludeLoan: false }), 12, { all: true }), netWorthSeries(household({ excludeLoan: false }), 12));
});

test("{ all: true } recaps count a hidden account's activity but not its opening balance", () => {
  const h = household();
  // Interest charged on the hidden loan in April.
  h.txs.push(tx('interest', 'loan', '2030-04-30', -8000, { payee: 'Interest' }));
  // Default: the hidden loan doesn't move net worth at all.
  assert.equal(recapStats(h, '2030-04').nwChange, 0);
  assert.equal(yearStats(h, 2030).nwChange, -54000);
  // All accounts: the interest counts; the loan's -$20,000 opening (March) is not a loss.
  assert.equal(recapStats(h, '2030-04', { all: true }).nwChange, -8000);
  assert.equal(recapStats(h, '2030-03', { all: true }).nwChange, 0, 'March: $600 moved between accounts, the opening is taken out');
  assert.equal(yearStats(h, 2030, { all: true }).nwChange, -4000 - 8000, 'the year: $40 spent on the card + $80 interest');
  // { all } doesn't touch debt paid down (it already counts every card and loan).
  assert.equal(yearStats(h, 2030, { all: true }).debtDown, yearStats(h, 2030).debtDown);
});

test('debtPaidDown ignores future-dated transactions in the current period', () => {
  const h = household();
  const june = t => t.date.slice(0, 7) === '2030-06';
  h.txs.push(tx('pay-today', 'card', '2030-06-15', 2000, { payee: 'Payment' }));
  h.txs.push(tx('pay-later', 'card', '2030-06-28', 9000, { payee: 'Payment' }));    // scheduled for later this month
  h.txs.push(tx('loan-later', 'loan', '2030-12-01', 50000, { payee: 'Payment' }));  // later this year
  assert.equal(debtPaidDown(h, june), 2000, "only what's been paid by today");
  assert.equal(recapStats(h, '2030-06').debtDown, 2000);
  assert.equal(yearStats(h, 2030).debtDown, 56000 + 2000);
});

test('hiddenFromNetWorth lists open accounts left out of net worth only', () => {
  const h = household();
  assert.deepEqual(hiddenFromNetWorth(h).map(a => a.id), ['loan']);
  h.accounts.find(a => a.id === 'loan').closed = 1;   // a closed account doesn't need the note
  assert.deepEqual(hiddenFromNetWorth(h), []);
  assert.deepEqual(hiddenFromNetWorth(household({ excludeLoan: false })), []);
});
