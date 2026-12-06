// Speed guards on a busy five-year budget (6,647 transactions), and proof the faster versions give the
// same answers: ageOfMoney (was quadratic in transfers), moneyCheck (dates worked out per transaction)
// and monthView / coverageAll (cached per data, asked for 8 times per Budget redraw).
// Run from budget/web:  node --test test/
//
// The export is synthetic test data kept outside the repository (Issues/ is git-ignored): on a checkout
// without it, these tests are skipped (and say so) rather than failing.
// The reference versions below are the code as it was before the speed-up, copied verbatim
// (oldMonthView, oldMoneyCheck, oldAgeOfMoney), so results are compared against the real old answers.
// Exception: oldMoneyCheck's duplicate condition follows later rule changes (see there).
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const stubs = {
  'store.js': `export const liveRows = async () => []; export const put = async () => {}; export const uuid = () => 'id';
    export const assign = async () => {}; export const beginBatch = () => {}; export const endBatch = () => {};
    export const setPref = async () => {}; export const canChangeAll = () => true; export const atomically = async fn => fn();
    export const db = {};`,
  'platform.js': `export const budgetId = () => 'main';`,
};
const hooks = `const stubs = ${JSON.stringify(stubs)};
export async function resolve(spec, ctx, next) {
  const f = spec.split('/').pop();
  if (spec.startsWith('.') && stubs[f] && ctx.parentURL?.includes('/src/')) return { url: 'data:text/javascript,' + encodeURIComponent(stubs[f]), shortCircuit: true };
  return next(spec, ctx);
}`;
register('data:text/javascript,' + encodeURIComponent(hooks));
const { monthView, coverageAll, cardCoverage, payoffHeld, safeCents, addMonths, addDays, today, ym, HOLD, BORROW, newestFirst } = await import('../src/budget.js');
const { ageOfMoney, ageOfMoneySeries, moneyCheck, notDupKey } = await import('../src/features.js');

const issuesFile = f => new URL('../../../Issues/' + f, import.meta.url);
const BUSY = 'once-budget-5-years-busy.json';
const noBusy = existsSync(issuesFile(BUSY)) ? false : `needs ../Issues/${BUSY} (synthetic test data, not in the repository)`;
const load = () => {
  const d = JSON.parse(readFileSync(issuesFile(BUSY))).data;
  const live = l => (l || []).filter(r => !r.deleted);
  const accounts = live(d.accounts).sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0) || a.name.localeCompare(b.name));
  return {
    accounts, groups: live(d.category_groups), categories: live(d.categories), months: live(d.budget_months),
    txs: live(d.transactions), scheduled: live(d.scheduled), rules: live(d.payee_rules),
    prefs: Object.fromEntries(live(d.household_prefs).map(r => [r.id, r.value])),
  };
};
let cached;
const busy = () => (cached ||= load());
// New arrays (as a reload or a sync makes), so nothing comes from a cache.
const fresh = d => ({ ...d, txs: d.txs.slice(), months: d.months.slice(), accounts: d.accounts.slice(), categories: d.categories.slice(), groups: d.groups.slice(), prefs: { ...d.prefs } });
const monthsOf = d => { const all = d.txs.map(t => t.date.slice(0, 7)).sort(); const out = []; for (let m = all[0]; m <= addMonths(ym(), 2); m = addMonths(m, 1)) out.push(m); return out; };
// Median time of fn(setup()) over n runs; setup (fresh arrays, say) isn't timed.
const median = (fn, n = 15, setup = () => undefined) => { for (let i = 0; i < 3; i++) fn(setup()); const ts = []; for (let i = 0; i < n; i++) { const x = setup(); const t = performance.now(); fn(x); ts.push(performance.now() - t); } ts.sort((a, b) => a - b); return ts[n >> 1]; };
const J = x => JSON.stringify(x);
const withPayoff = d => ({ ...d, prefs: { ...d.prefs, payoff_category_id: 'c-payoff' } });

// ---- the code before the speed-up (verbatim, renamed) ----------------------------------------
function oldMonthView({ accounts, groups, categories, months, txs, prefs }, month, raw = false) {
  const onBudget = new Set(accounts.filter(a => a.on_budget).map(a => a.id));
  const assignedNow = {}, assignedThrough = {}, actNow = {}, actThrough = {};
  let assignedFuture = 0, cash = 0;

  // safeCents: a bad stored amount counts as $0 for that row, not NaN for the category's whole history.
  for (const b of months) {
    const a = safeCents(b.assigned);
    if (b.month === month) assignedNow[b.category_id] = (assignedNow[b.category_id] || 0) + a;
    if (b.month <= month) assignedThrough[b.category_id] = (assignedThrough[b.category_id] || 0) + a;
    else if (b.category_id !== BORROW) assignedFuture += a;   // borrows: below, as much as is needed
  }
  let incomeUncat = 0;
  for (const t of txs) {
    const m = t.date.slice(0, 7), amt = safeCents(t.amount);
    if (m <= month && onBudget.has(t.account_id)) cash += amt;
    if (!t.category_id) { if (m === month && amt > 0 && !t.transfer_id && onBudget.has(t.account_id)) incomeUncat += amt; continue; }
    if (m === month) actNow[t.category_id] = (actNow[t.category_id] || 0) + amt;
    if (m <= month) actThrough[t.category_id] = (actThrough[t.category_id] || 0) + amt;
  }

  const gmap = Object.fromEntries(groups.map(g => [g.id, g]));
  const incomeCatIds = new Set(categories.filter(c => gmap[c.group_id]?.is_income).map(c => c.id));
  const income = categories.filter(c => incomeCatIds.has(c.id)).map(c => ({ ...c, group_name: gmap[c.group_id].name, activity: actNow[c.id] || 0, total: actThrough[c.id] || 0 }));
  const rows = categories
    .filter(c => gmap[c.group_id] && !incomeCatIds.has(c.id))
    .map(c => ({
      ...c,
      group_name: gmap[c.group_id].name,
      group_sort: gmap[c.group_id].sort,
      assigned: assignedNow[c.id] || 0,
      activity: actNow[c.id] || 0,
      available: (assignedThrough[c.id] || 0) + (actThrough[c.id] || 0),
    }))
    .sort((a, b) => a.group_sort - b.group_sort || a.sort - b.sort || a.name.localeCompare(b.name));

  // The payoff category holds card debt (rolled overspending, starting balances). Paying a card down
  // beyond its Ready to pay pays that debt, so the category shows only what's still held, and the
  // payment comes out of Ready to Assign (the cash is gone). See payoffHeld.
  const payoffRow = prefs?.payoff_category_id ? rows.find(r => r.id === prefs.payoff_category_id) : null;
  let paidDown = 0;
  if (payoffRow) {
    const availByCat = Object.fromEntries(rows.map(r => [r.id, r.available]));
    paidDown = payoffHeld({ accounts, txs, prefs, months }, month, availByCat).paidDown;
    payoffRow.available += paidDown;
    payoffRow.paid_down = paidDown;
  }
  const totalAvailable = rows.reduce((s, r) => s + r.available, 0);
  const next = addMonths(month, 1);
  const heldForNext = months.filter(b => b.category_id === HOLD && b.month === next).reduce((s, b) => s + safeCents(b.assigned), 0);
  const heldFromPrev = months.filter(b => b.category_id === HOLD && b.month === month).reduce((s, b) => s + safeCents(b.assigned), 0);
  const sumAt = (id, m) => months.filter(b => b.category_id === id && b.month === m).reduce((s, b) => s + safeCents(b.assigned), 0);
  // Ready to Assign before any borrow from next month, then each borrow (a negative row in the month
  // after the one it covers) counted only as far as that month needs it to reach $0.
  const rtaRaw = cash - totalAvailable - assignedFuture;
  const recorded = m => Math.max(0, -sumAt(BORROW, m));
  const effective = m => { const r = recorded(m); if (!r) return 0; const before = addMonths(m, -1); return Math.min(r, Math.max(0, -(before === month ? rtaRaw : oldMonthView({ accounts, groups, categories, months, txs, prefs }, before, true).rta_raw))); };
  let borrowedLater = 0;
  if (!raw) for (const m of new Set(months.filter(b => b.category_id === BORROW && b.month > next).map(b => b.month))) borrowedLater += effective(m);
  const fromNext = raw ? 0 : effective(next);
  const byGroup = [...groups].filter(g => !g.is_income).sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name))
    .map(g => ({ id: g.id, name: g.name, rows: [], assigned: 0, activity: 0, available: 0 }));
  for (const r of rows) {
    const g = byGroup.find(x => x.id === r.group_id);
    g.rows.push(r); g.assigned += r.assigned; g.activity += r.activity; g.available += r.available;
  }
  return {
    month,
    ready_to_assign: rtaRaw + fromNext + borrowedLater,
    rta_raw: rtaRaw,
    assigned_future: assignedFuture,
    held_for_next: heldForNext,
    held_from_prev: heldFromPrev,
    borrowed_from_next: fromNext,                                  // next month's money covering overspending here
    borrowed_by_prev: raw ? 0 : effective(month),                  // this month's money that covered last month's
    cash,
    income,                                   // income categories with this month's activity
    income_total: income.reduce((s, c) => s + c.activity, 0) + (incomeUncat || 0),
    income_uncategorized: incomeUncat || 0,   // inflows with no category this month
    groups: byGroup,
    totals: { assigned: rows.reduce((s, r) => s + r.assigned, 0), activity: rows.reduce((s, r) => s + r.activity, 0), available: totalAvailable },
  };
}
function oldMoneyCheck(data, month) {
  const v = oldMonthView(data, month);
  const inCats = v.totals.available;
  const held = v.assigned_future;
  const unaccounted = v.cash - inCats - held - v.ready_to_assign;   // always 0 by construction
  // The payoff category's shortfall is card debt to fund, not overspending (see Card payoff below).
  const payoffId = data.prefs?.payoff_category_id || null;
  const overspent = [];
  let payoffDebt = null;
  for (const g of v.groups) for (const r of g.rows) {
    if (r.id === payoffId) { if (r.available < 0) payoffDebt = { cat: r, amount: -r.available }; continue; }
    if (r.available < 0) overspent.push(r);
  }
  const onBudget = new Set(data.accounts.filter(a => a.on_budget).map(a => a.id));
  const isStart = t => t.payee === 'Starting balance';
  // Only on-budget, non-transfer outflows with no category. Starting balances on cards are
  // tracked by the card's own "not covered" figure, not here.
  const uncategorized = data.txs.filter(t => onBudget.has(t.account_id) && !t.transfer_id && !t.category_id && t.amount < 0 && !isStart(t) && t.date.slice(0, 7) <= month)
    .sort(newestFirst);
  const cardDebt = data.accounts.filter(a => a.on_budget && a.type === 'credit' && !a.closed)
    .map(a => ({ a, uncovered: data.txs.filter(t => t.account_id === a.id && !t.transfer_id && !t.category_id && t.amount < 0 && isStart(t)).reduce((s, t) => s + t.amount, 0) }))
    .filter(x => x.uncovered < 0);
  // Possible duplicates: same account, same amount, within a day, newest 60 days. The loop is the old
  // (per-pair addDays) one; the condition is kept in step with features.js (v1.72.0: two ordinary
  // purchases count, the two legs of one transfer don't, and a pair marked "Not a duplicate" is hidden),
  // so this compares the speed-up and not an old rule.
  const prefs = data.prefs || {};
  const recent = data.txs.filter(t => t.date >= addDays(today(), -60) && !t.deleted && t.payee !== 'Starting balance').sort((a, b) => a.date.localeCompare(b.date));
  const dups = [];
  for (let i = 0; i < recent.length; i++) for (let j = i + 1; j < recent.length; j++) {
    const a = recent[i], b = recent[j];
    if (b.date > addDays(a.date, 1)) break;
    if (a.account_id === b.account_id && a.amount === b.amount && !(a.transfer_id && a.transfer_id === b.transfer_id) && !prefs[notDupKey(a.id, b.id)]) dups.push([a, b]);
  }
  // Leftovers that no longer count: a "take from next month" bigger than what it still covers (its
  // overspending was deleted or covered another way). Ignored by the math; listed so it can be cleared.
  const next = addMonths(month, 1);
  const recordedBorrow = -data.months.filter(b => b.category_id === BORROW && b.month === next && !b.deleted).reduce((s, b) => s + b.assigned, 0);
  const staleBorrow = recordedBorrow > v.borrowed_from_next ? { month: next, recorded: recordedBorrow, used: v.borrowed_from_next, extra: recordedBorrow - v.borrowed_from_next } : null;
  return { cash: v.cash, inCats, held, rta: v.ready_to_assign, unaccounted, overspent, payoffDebt, uncategorized, cardDebt, dups, staleBorrow, view: v };
}
function oldAgeOfMoney(data, asOf = today()) {
  const onBudget = new Set(data.accounts.filter(a => a.on_budget).map(a => a.id));
  // A starting balance that's a debt (what a card already owed when you added it) isn't spending:
  // counting it would use up your oldest money on paper and make real purchases look brand new.
  const txs = data.txs.filter(t => onBudget.has(t.account_id) && !t.transfer_id && t.date <= asOf && !(t.amount < 0 && t.payee === 'Starting balance'))
    .sort((a, b) => a.date.localeCompare(b.date) || a.updated_at - b.updated_at);
  // Transfers to off-budget accounts (loan payments) are real outflows from the budget's view.
  const loanPays = data.txs.filter(t => onBudget.has(t.account_id) && t.transfer_id && t.amount < 0 && t.date <= asOf &&
    data.txs.some(x => x.transfer_id === t.transfer_id && x.id !== t.id && !onBudget.has(x.account_id)));
  const all = txs.concat(loanPays).sort((a, b) => a.date.localeCompare(b.date));
  const inflows = [];   // queue of { date, left }
  const ages = [];      // age in days of each outflow, in order
  let qi = 0;
  for (const t of all) {
    if (t.amount > 0) { inflows.push({ date: t.date, left: t.amount }); continue; }
    let need = -t.amount, weighted = 0, used = 0;
    while (need > 0 && qi < inflows.length) {
      const inf = inflows[qi]; const take = Math.min(need, inf.left);
      weighted += take * daysBetween(inf.date, t.date); used += take; need -= take; inf.left -= take;
      if (inf.left === 0) qi++;
    }
    if (used > 0) ages.push(weighted / used);
  }
  if (ages.length < 3) return null;
  const last = ages.slice(-10);
  return { days: Math.round(last.reduce((s, a) => s + a, 0) / last.length), samples: last.length };
}
const daysBetween = (a, b) => Math.max(0, Math.round((new Date(b + 'T00:00:00') - new Date(a + 'T00:00:00')) / 86400000));
function oldAgeOfMoneySeries(data, n = 6) {
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const m = addMonths(ym(), -i);
    const [y, mo] = m.split('-').map(Number);
    const end = i === 0 ? today() : `${m}-${String(new Date(y, mo, 0).getDate()).padStart(2, '0')}`;
    out.push({ month: m, age: oldAgeOfMoney(data, end) });
  }
  return out;
}

// ---- same answers ---------------------------------------------------------------------------
test('monthView and coverageAll match the old code for every month, raw too, with and without card payoff', { skip: noBusy }, () => {
  for (const d of [busy(), withPayoff(busy())]) {
    for (const m of monthsOf(d)) {
      assert.equal(J(monthView(d, m)), J(oldMonthView(d, m)), `monthView ${m}`);
      assert.equal(J(monthView(d, m, true)), J(oldMonthView(d, m, true)), `monthView raw ${m}`);
      // Asked again (now cached): the same answer, the same object.
      assert.equal(monthView(d, m), monthView(d, m));
      assert.deepEqual(coverageAll(d, m), coverageAll(fresh(d), m), `coverageAll ${m}`);
    }
  }
});

test('a changed copy of the data is worked out again, never served from the cache', { skip: noBusy }, () => {
  // The fixture's last month with category spending, not this month (which has none once the fixture
  // is older than today), so the test doesn't depend on today's date.
  const d = busy(), m = d.txs.filter(t => t.category_id && t.amount < 0).map(t => t.date.slice(0, 7)).sort().pop();
  const before = monthView(d, m), cover = coverageAll(d, m);
  const groc = before.groups.flatMap(g => g.rows).find(r => r.activity < 0);
  const card = d.accounts.find(a => a.type === 'credit');
  // As Quick add's toast preview does: the same data with one more purchase.
  const txs = d.txs.concat([{ id: 'perf-new', account_id: card.id, category_id: groc.id, amount: -123456, date: `${m}-01`, payee: 'Test', cleared: 0, created_at: 1, updated_at: 1 }]);
  const after = monthView({ ...d, txs }, m);
  assert.notEqual(after, before);
  assert.equal(J(after), J(oldMonthView({ ...d, txs }, m)));
  assert.equal(after.groups.flatMap(g => g.rows).find(r => r.id === groc.id).activity, groc.activity - 123456);
  assert.notEqual(coverageAll({ ...d, txs }, m), cover);
  assert.equal(cardCoverage(card, { ...d, txs }, m).debt, cardCoverage(card, d, m).debt + 123456);
  // Changed prefs (card payoff turned on) are a new key too.
  assert.equal(J(monthView(withPayoff(d), m)), J(oldMonthView(withPayoff(d), m)));
  // And the original is untouched.
  assert.equal(monthView(d, m), before);
  assert.equal(J(before), J(oldMonthView(d, m)));
});

test('ageOfMoney and ageOfMoneySeries match the old code on many as-of dates', { skip: noBusy }, () => {
  for (const d of [busy(), withPayoff(busy())]) {
    let seen = 0;
    for (const m of monthsOf(d)) for (const day of ['01', '10', '15', '28', '31']) {
      const e = `${m}-${day}`;
      const x = ageOfMoney(d, e);
      assert.deepEqual(x, oldAgeOfMoney(d, e), e);
      if (x) seen++;
    }
    assert.ok(seen > 100, 'age of money worked out for most dates');
    assert.deepEqual(ageOfMoney(d), oldAgeOfMoney(d));
    assert.deepEqual(ageOfMoneySeries(d, 6), oldAgeOfMoneySeries(d, 6));
    assert.deepEqual(ageOfMoneySeries(d, 24), oldAgeOfMoneySeries(d, 24));
  }
  // An off-budget loan payment counts as spending: drop the loan leg and the answer changes back.
  const d = busy();
  const off = new Set(d.accounts.filter(a => !a.on_budget).map(a => a.id));
  const noLoan = { ...d, txs: d.txs.filter(t => !off.has(t.account_id)) };
  assert.deepEqual(ageOfMoney(noLoan), oldAgeOfMoney(noLoan));
});

test('moneyCheck matches the old code', { skip: noBusy }, () => {
  for (const d of [busy(), withPayoff(busy())]) for (const m of monthsOf(d).slice(-14)) assert.equal(J(moneyCheck(d, m)), J(oldMoneyCheck(d, m)), m);
  // Duplicates are only looked for in the last 60 days: plant pairs there. A purchase copied next to
  // one leg of a transfer, two identical ordinary purchases (flagged since v1.72.0), the same pair
  // again but marked "Not a duplicate" (hidden), and a deleted copy (never counted).
  const d = busy(), t = d.txs.find(x => x.date <= today() && x.date >= addDays(today(), -30) && x.transfer_id && x.payee !== 'Starting balance');
  const p = { ...t, id: 'perf-buy', transfer_id: null, category_id: null, account_id: t.account_id, amount: -1234567, date: addDays(today(), -10) };
  const planted = [
    { ...t, id: 'perf-dup', transfer_id: null, date: addDays(t.date, 1) },
    p, { ...p, id: 'perf-buy2' },
    { ...p, id: 'perf-nd1', amount: -7654321 }, { ...p, id: 'perf-nd2', amount: -7654321 },
    { ...p, id: 'perf-del', amount: -1111111, deleted: 1 }, { ...p, id: 'perf-del2', amount: -1111111 },
  ];
  const dup = { ...d, txs: d.txs.concat(planted), prefs: { ...d.prefs, [notDupKey('perf-nd1', 'perf-nd2')]: '1' } };
  const mc = moneyCheck(dup, ym());
  const has = id => mc.dups.some(([a, b]) => a.id === id || b.id === id);
  assert.ok(has('perf-dup') && has('perf-buy') && has('perf-buy2'));
  assert.ok(!has('perf-nd1') && !has('perf-nd2') && !has('perf-del') && !has('perf-del2'));
  assert.equal(J(mc), J(oldMoneyCheck(dup, ym())));
});

// ---- fast enough ----------------------------------------------------------------------------
// Medians over fresh data (nothing cached), so these time the work, not a cache lookup.
test('ageOfMoney takes under 5 ms on the busy budget', { skip: noBusy }, () => {
  const d = busy();
  const ms = median(x => ageOfMoney(x), 15, () => fresh(d));
  console.log(`ageOfMoney: ${ms.toFixed(2)} ms (old code ${median(() => oldAgeOfMoney(d), 5).toFixed(1)} ms)`);
  assert.ok(ms < 5, `ageOfMoney took ${ms.toFixed(1)} ms`);
});

test('moneyCheck takes under 5 ms on the busy budget', { skip: noBusy }, () => {
  const d = busy(), m = ym();
  const ms = median(x => moneyCheck(x, m), 15, () => fresh(d));
  console.log(`moneyCheck: ${ms.toFixed(2)} ms (old code ${median(() => oldMoneyCheck(d, m), 5).toFixed(1)} ms)`);
  assert.ok(ms < 5, `moneyCheck took ${ms.toFixed(1)} ms`);
});

test('asking for the same month 8 times costs under 3 times one ask', { skip: noBusy }, () => {
  for (const d of [busy(), withPayoff(busy())]) {
    const m = ym();
    const one = median(x => monthView(x, m), 15, () => fresh(d));
    const eight = median(x => { for (let i = 0; i < 8; i++) monthView(x, m); }, 15, () => fresh(d));
    console.log(`monthView${d.prefs.payoff_category_id ? ' (card payoff)' : ''}: one ${one.toFixed(2)} ms, eight ${eight.toFixed(2)} ms`);
    assert.ok(eight < 3 * one, `8 calls ${eight.toFixed(2)} ms vs one ${one.toFixed(2)} ms`);
  }
});
