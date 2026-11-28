// QA (1.69.0): hidden-from-net-worth note, "Include hidden accounts", Starting-balance reconcile.
// Synthetic data only; the clock is pinned with mock Date. Run from budget/web: node --test test/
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


const { netWorthSeries, hiddenFromNetWorth, netWorthAccounts, reconcileAdjustment } = await import('../src/features.js');
const tx = (id, account_id, date, amount, extra = {}) => ({ id, account_id, date, amount, payee: '', category_id: null, memo: '', cleared: 1, transfer_id: null, ...extra });
const start = (id, account_id, date, amount) => tx(id, account_id, date, amount, { payee: 'Starting balance' });

// Synthetic household: checking in net worth since 2029; a loan hidden from net worth; an old loan
// hidden AND closed that still carries a balance (closed without being paid to zero).
function household() {
  return {
    accounts: [
      { id: 'chk', name: 'Test Checking', type: 'checking', on_budget: 1, closed: 0, sort: 0 },
      { id: 'loan', name: 'Test Loan', type: 'loan', on_budget: 0, closed: 0, sort: 1 },
      { id: 'old', name: 'Old Loan', type: 'loan', on_budget: 0, closed: 1, sort: 2 },
    ],
    groups: [{ id: 'g', name: 'Everyday', sort: 0, is_income: 0 }],
    categories: [{ id: 'food', group_id: 'g', name: 'Food', sort: 0, target: 0 }],
    months: [], scheduled: [], rules: [],
    txs: [
      start('s-chk', 'chk', '2029-11-01', 100000),
      start('s-loan', 'loan', '2029-11-01', -500000),
      start('s-old', 'old', '2029-11-01', -300000),
      tx('adj', 'chk', '2030-03-02', 40000, { payee: 'Reconciliation adjustment' }),
      tx('pay-out', 'chk', '2030-04-10', -20000, { payee: 'Transfer', transfer_id: 'pay-in' }),
      tx('pay-in', 'loan', '2030-04-10', 20000, { payee: 'Transfer', transfer_id: 'pay-out' }),
    ],
    prefs: { 'networth:loan': '0', 'networth:old': '0' },
  };
}

test('clock pinned', () => assert.equal(ym(), '2030-06'));

test('renaming a reconciliation adjustment to "Starting balance" takes exactly its amount out of the net-worth change', () => {
  const h = household();
  const before = yearStats(h, 2030), mBefore = recapStats(h, '2030-03');
  h.txs.find(t => t.id === 'adj').payee = 'Starting balance';
  const after = yearStats(h, 2030), mAfter = recapStats(h, '2030-03');
  assert.equal(before.nwChange - after.nwChange, 40000);
  assert.equal(mBefore.nwChange - mAfter.nwChange, 40000);
  assert.equal(after.debtDown, before.debtDown);
  assert.equal(after.debtDown, 20000);   // the payment to the hidden loan
});

test('the hidden-accounts note counts one open hidden account (singular), not the closed one', () => {
  assert.deepEqual(hiddenFromNetWorth(household()).map(a => a.id), ['loan']);
});

test('reconciling an empty credit card records a negative Starting balance with no category', () => {
  const row = reconcileAdjustment({ id: 'card', type: 'credit' }, [tx('x', 'chk', '2030-01-01', 1)], -7500, '2030-06-15');
  assert.equal(row.payee, 'Starting balance');
  assert.equal(row.amount, -7500);
  assert.equal(row.category_id, null);
});

// Was a defect (fixed in 1.69.0): "Include hidden accounts" said "Including 1 hidden account" (hiddenFromNetWorth skips
// closed accounts) but netWorthSeries({ all: true }) also added every closed hidden account's balance.
// Expected: the accounts { all } adds are exactly the ones the note counts.
test('"Include hidden accounts" adds only the accounts the note counts', () => {
  const h = household();
  const added = [...netWorthAccounts(h, { all: true })].filter(id => !netWorthAccounts(h).has(id));
  assert.deepEqual(added.sort(), hiddenFromNetWorth(h).map(a => a.id).sort());
  const jun = s => s.find(p => p.month === '2030-06').net;
  const loanBal = h.txs.filter(t => t.account_id === 'loan').reduce((s, t) => s + t.amount, 0);
  assert.equal(jun(netWorthSeries(h, 12, { all: true })) - jun(netWorthSeries(h, 12)), loanBal);
});

test('recaps with `all` count the open hidden loan but not the closed hidden one', () => {
  const h = household();
  h.txs.push(tx('loan-pay', 'loan', '2030-05-10', 10000, { payee: 'Payment' }), tx('old-int', 'old', '2030-05-12', -5000, { payee: 'Interest' }));
  // May: the open hidden loan's +10000 is added with `all`; the closed one's -5000 never is.
  assert.equal(recapStats(h, '2030-05', { all: true }).nwChange - recapStats(h, '2030-05').nwChange, 10000);
  assert.equal(yearStats(h, 2030, { all: true }).nwChange - yearStats(h, 2030).nwChange, 30000);   // April's 20000 + May's 10000
});

// D5: a card's opening balance (or a reconcile adjustment) that carries a category isn't a purchase.
test('recap purchase stats skip Starting balance and Reconciliation adjustment rows', () => {
  const h = household();
  h.accounts.push({ id: 'card', name: 'Test Card', type: 'credit', on_budget: 1, closed: 0, sort: 3 });
  h.txs.push(
    start('s-card', 'card', '2030-05-02', -90000),
    tx('adj-card', 'card', '2030-05-03', -60000, { payee: 'Reconciliation adjustment' }),
    tx('buy1', 'card', '2030-05-06', -2500, { payee: 'Test Grocer' }),
    tx('buy2', 'chk', '2030-05-20', -1200, { payee: 'Test Cafe' }),
  );
  for (const t of h.txs) if (['s-card', 'adj-card', 'buy1', 'buy2'].includes(t.id)) t.category_id = 'food';
  const m = recapStats(h, '2030-05'), y = yearStats(h, 2030);
  for (const s of [m, y]) {
    assert.equal(s.biggest.id, 'buy1');
    assert.equal(s.count, 2);
    assert.ok(['Test Grocer', 'Test Cafe'].includes(s.regular[0]));
  }
  assert.equal(m.noSpend, m.daysIn - 2);   // spend days: the 6th and the 20th only
});
