// The per-month overspending ledger (overspendLedger in budget.js): cash-part covers and their clamp,
// rolls, old cover logs, the roll's write order and merge (applyRoll / autoRoll), and a sweep over a
// real five-year export checking the ledger always comes to -available.
// Run from budget/web:  node --test test/
//
// store.js and platform.js are swapped for stubs as in overspend.test.mjs; this store stub also records
// every write (globalThis.__store.writes) and keeps prefs in memory, so applyRoll can be checked.
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const stubs = {
  'store.js': `const S = globalThis.__store ||= { writes: [], prefs: {} };
    export const liveRows = async () => []; export const put = async () => {}; export const uuid = () => 'id';
    export const assign = async (cat, month, assigned) => { await null; S.writes.push(['assign', cat, month, assigned]); };
    export const beginBatch = label => { S.writes.push(['begin', label]); }; export const endBatch = () => { S.writes.push(['end']); };
    export const setPref = async (k, v) => { await null; S.prefs[k] = String(v); S.writes.push(['pref', k, String(v)]); };
    export const canChangeAll = () => true;
    export const atomically = async fn => { S.writes.push(['tx']); try { return await fn(); } finally { S.writes.push(['commit']); } };
    export const db = { household_prefs: { get: async k => (k in S.prefs ? { id: k, value: S.prefs[k], deleted: 0 } : undefined) } };`,
  'platform.js': `export const budgetId = () => 'main';`,
};
const hooks = `const stubs = ${JSON.stringify(stubs)};
export async function resolve(spec, ctx, next) {
  const f = spec.split('/').pop();
  if (spec.startsWith('.') && stubs[f] && ctx.parentURL?.includes('/src/')) return { url: 'data:text/javascript,' + encodeURIComponent(stubs[f]), shortCircuit: true };
  return next(spec, ctx);
}`;
register('data:text/javascript,' + encodeURIComponent(hooks));
const { overspendByAccount, overspendLedger, coverageAll, monthView, ym, addMonths } = await import('../src/budget.js');
const { cardPartOfOverspend, rollMoves, planRoll, applyRoll, autoRoll, coverFrom, borrowItems, coverNotes } = await import('../src/features.js');
const store = globalThis.__store;
const reset = (prefs = {}) => { store.writes.length = 0; store.prefs = { ...prefs }; };

const M = ym();
const P = addMonths(M, -1);
let seq = 0;
const tx = (account_id, cents, date, category_id = 'groc') => ({ id: 'l' + ++seq, account_id, amount: -cents, date, category_id, created_at: 1000 + seq, cleared: 0 });
const budget = ({ txs, months = [{ category_id: 'groc', month: M, assigned: 30000 }], prefs = {} }) => ({
  accounts: [
    { id: 'chk', name: 'Checking', type: 'checking', on_budget: 1, sort: 0 },
    { id: 'visa', name: 'Visa', type: 'credit', on_budget: 1, sort: 1 },
  ],
  groups: [{ id: 'g', name: 'Everyday', sort: 0 }],
  categories: [{ id: 'groc', group_id: 'g', name: 'Groceries', sort: 0 }, { id: 'fun', group_id: 'g', name: 'Fun', sort: 1 }, { id: 'pay', group_id: 'g', name: 'Card payoff', sort: 2 }],
  months, txs, scheduled: [], rules: [],
  prefs: { roll_card_overspending: '1', payoff_category_id: 'pay', ...prefs },
});
const row = (data, month, id = 'groc') => monthView(data, month).groups.flatMap(g => g.rows).find(r => r.id === id);
const split = (data, month = M, id = 'groc') => overspendByAccount(data, month, id, row(data, month, id).available);
// $300 assigned: $280 debit, $50 Visa, $10 debit: $40 over, $30 card and $10 cash.
const s3 = () => [tx('chk', 28000, M + '-03'), tx('visa', 5000, M + '-06'), tx('chk', 1000, M + '-09')];
const cashCover = (amount, assignedAfter) => ({ to: 'groc', from: 'rta', amount, date: M + '-10', part: 'cash', assignedAfter });

test('D2: a cash-part cover counts only as far as it is still assigned', () => {
  const log = { ['covers:' + M]: JSON.stringify([cashCover(1000, 31000)]) };
  // In place: the $10 covered the cash part, $30 card is left.
  let data = budget({ txs: s3(), months: [{ category_id: 'groc', month: M, assigned: 31000 }], prefs: log });
  assert.deepEqual(split(data), { card: 3000, cash: 0, byCard: { visa: 3000 }, byAcct: { visa: 3000 } });
  // Assigned set back to $300 by hand: the cover is gone, $30 card and $10 cash again.
  data = budget({ txs: s3(), months: [{ category_id: 'groc', month: M, assigned: 30000 }], prefs: log });
  assert.deepEqual(split(data), { card: 3000, cash: 1000, byCard: { visa: 3000 }, byAcct: { visa: 3000, chk: 1000 } });
  // Lowered by $5 only: $5 of the cover is still in place.
  data = budget({ txs: s3(), months: [{ category_id: 'groc', month: M, assigned: 30500 }], prefs: log });
  assert.equal(row(data, M).available, -3500);
  assert.deepEqual(split(data), { card: 3000, cash: 500, byCard: { visa: 3000 }, byAcct: { visa: 3000, chk: 500 } });
  // Two cash covers, assignment lowered below the second: only the second is taken back.
  const two = { ['covers:' + M]: JSON.stringify([cashCover(500, 30500), cashCover(500, 31000)]) };
  data = budget({ txs: s3(), months: [{ category_id: 'groc', month: M, assigned: 30500 }], prefs: two });
  assert.deepEqual(split(data), { card: 3000, cash: 500, byCard: { visa: 3000 }, byAcct: { visa: 3000, chk: 500 } });
  // The same for a cash-part cover taken from next month's money (logged in covers:M, from 'next').
  data = budget({ txs: s3(), months: [{ category_id: 'groc', month: M, assigned: 31000 }], prefs: { ['covers:' + M]: JSON.stringify([{ to: 'groc', from: 'next', amount: 1000, date: M + '-10', part: 'cash', assignedAfter: 31000 }]) } });
  assert.deepEqual(split(data), { card: 3000, cash: 0, byCard: { visa: 3000 }, byAcct: { visa: 3000 } });
});

test('an old covers entry with no part is ordinary assigned money', () => {
  // $10 covered before covers were marked: it pays the purchases oldest first like any assignment,
  // so the newest ($10 debit) and $20 of the Visa purchase are what's short.
  const data = budget({ txs: s3(), months: [{ category_id: 'groc', month: M, assigned: 31000 }], prefs: { ['covers:' + M]: JSON.stringify([{ to: 'groc', from: 'rta', amount: 1000, date: M + '-10' }]) } });
  assert.deepEqual(split(data), { card: 2000, cash: 1000, byCard: { visa: 2000 }, byAcct: { visa: 2000, chk: 1000 } });
  // Old borrow entries too.
  const b = budget({ txs: s3(), months: [{ category_id: 'groc', month: M, assigned: 31000 }], prefs: { ['borrow:' + M]: JSON.stringify([{ cat: 'groc', amount: 1000, date: M + '-10' }]) } });
  assert.deepEqual(split(b), split(data));
});

test('coverFrom marks cash-part covers and records the assigned right after', async () => {
  const data = budget({ txs: s3() });
  reset();
  await coverFrom(data, M, ['groc'], 'fun', 1000, 'cash part', { groc: 1000 });
  const log = JSON.parse(store.prefs['covers:' + M]);
  assert.deepEqual(log.map(({ date, ...x }) => x), [{ to: 'groc', from: 'fun', amount: 1000, part: 'cash', assignedAfter: 31000 }]);
  // Read back into the ledger with the assignment it made: the card part is left.
  const after = { ...data, months: [{ category_id: 'groc', month: M, assigned: 31000 }], prefs: { ...data.prefs, ...store.prefs } };
  assert.equal(cardPartOfOverspend(after, M, row(after, M)), 3000);
  // "All" has no part (the ledger counts it as assigned money), only the assigned right after (coverNotes).
  reset();
  await coverFrom(data, M, ['groc'], 'rta', 4000, 'all');
  assert.deepEqual(JSON.parse(store.prefs['covers:' + M]).map(({ date, ...x }) => x), [{ to: 'groc', from: 'rta', amount: 4000, assignedAfter: 34000 }]);
  // From next month's money: marked the same way in covers:M (from 'next'); the borrow log only tracks what's owed.
  reset();
  await coverFrom(data, M, ['groc'], 'next', 1000, 'cash part', { groc: 1000 });
  assert.deepEqual(JSON.parse(store.prefs['covers:' + M]).map(({ date, ...x }) => x), [{ to: 'groc', from: 'next', amount: 1000, part: 'cash', assignedAfter: 31000 }]);
  assert.deepEqual(JSON.parse(store.prefs['borrow:' + M]).map(({ date, ...x }) => x), [{ cat: 'groc', amount: 1000 }]);
});

test('D7: a repaid borrow, then a second borrow, leaves an earlier cash-part cover from next month in place', async () => {
  const N = addMonths(M, 1);
  // What the store stub recorded, folded into the data the way the app reloads it.
  const land = data => {
    let months = data.months;
    for (const w of store.writes) if (w[0] === 'assign') months = [...months.filter(b => !(b.category_id === w[1] && b.month === w[2])), { category_id: w[1], month: w[2], assigned: w[3], deleted: 0 }];
    return { ...data, months, prefs: { ...data.prefs, ...store.prefs } };
  };
  // Groceries: s3, $40 over ($30 Visa, $10 debit). Fun: $50 assigned, $60 debit, $10 over. $10 income so Ready to assign is $0.
  let data = budget({
    txs: [...s3(), tx('chk', 6000, M + '-04', 'fun'), { id: 'inc1', account_id: 'chk', amount: 35000, date: M + '-01', category_id: null, created_at: 1, cleared: 0 }],
    months: [{ category_id: 'groc', month: M, assigned: 30000 }, { category_id: 'fun', month: M, assigned: 5000 }],
  });
  assert.equal(monthView(data, M).ready_to_assign, 0);
  // 1. Cover Groceries' cash part with "Take from next month's money".
  reset();
  await coverFrom(data, M, ['groc'], 'next', 1000, 'cash part', { groc: 1000 });
  data = land(data);
  assert.deepEqual(split(data), { card: 3000, cash: 0, byCard: { visa: 3000 }, byAcct: { visa: 3000 } });
  // 2. $15 of income: it repays the $10 borrow.
  data = { ...data, txs: [...data.txs, { id: 'inc2', account_id: 'chk', amount: 1500, date: M + '-15', category_id: null, created_at: 2, cleared: 0 }] };
  assert.equal(borrowItems(data, M).owed, 0);
  assert.deepEqual(split(data), { card: 3000, cash: 0, byCard: { visa: 3000 }, byAcct: { visa: 3000 } });
  // 3. Cover Fun from next month too: the borrow log is rewritten with what's owed (Groceries' $0 dropped).
  reset({ ...data.prefs });
  await coverFrom(data, M, ['fun'], 'next', 1000, 'all of Fun');
  data = land(data);
  assert.deepEqual(JSON.parse(data.prefs['borrow:' + M]).map(x => x.cat), ['fun']);
  // Groceries still reads $30 card, $0 cash: its cash part was covered, whatever's still owed.
  assert.equal(row(data, M).available, -3000);
  assert.deepEqual(split(data), { card: 3000, cash: 0, byCard: { visa: 3000 }, byAcct: { visa: 3000 } });
  assert.equal(cardPartOfOverspend(data, M, row(data, M)), 3000);
  // Where it came from reads as next month's money, not a missing category.
  const name = new Date(N + '-15').toLocaleString(undefined, { month: 'long' }) + "'s money";
  assert.deepEqual(coverNotes(data, M, 'groc').got.map(x => [x.from, x.otherName, x.amount]), [['next', name, 1000]]);
  assert.deepEqual(coverNotes(data, M, 'fun').got.map(x => [x.from, x.otherName, x.amount, x.part]), [['next', name, 1000, undefined]]);
});

test('a roll, then a later purchase', () => {
  // Last month: $300 assigned, $280 debit, $50 Visa: $30 card, rolled.
  const base = budget({ txs: [tx('chk', 28000, P + '-03'), tx('visa', 5000, P + '-20')], months: [{ category_id: 'groc', month: P, assigned: 30000 }] });
  const { after } = planRoll(base, P, P, 'pay');
  assert.equal(row(after, P).available, 0);
  // A $10 debit backdated into last month after the roll: that's cash, nothing more rolls.
  const late = { ...after, txs: [...after.txs, tx('chk', 1000, P + '-28')] };
  assert.deepEqual(split(late, P), { card: 0, cash: 1000, byCard: {}, byAcct: { chk: 1000 } });
  assert.equal(rollMoves(late, P, 'pay').length, 0);
  // A $20 Visa purchase this month with nothing assigned: $20 card this month, last month's roll not counted again.
  const now = { ...after, txs: [...after.txs, tx('visa', 2000, M + '-05')] };
  assert.deepEqual(split(now), { card: 2000, cash: 0, byCard: { visa: 2000 }, byAcct: { visa: 2000 } });
  assert.equal(coverageAll(now, M).visa.overspent, 2000);
  assert.equal(coverageAll(now, M).visa.rolled, 3000);
  // Both: the backdated debit stays cash and carries; this month's Visa purchase is card.
  const both = { ...after, txs: [...after.txs, tx('chk', 1000, P + '-28'), tx('visa', 2000, M + '-05')] };
  assert.deepEqual(split(both), { card: 2000, cash: 1000, byCard: { visa: 2000 }, byAcct: { visa: 2000, chk: 1000 } });
  assert.deepEqual(rollMoves(both, M, 'pay').map(x => [x.id, x.amount]), [['groc', 2000]]);
});

test('carried debt: funding beyond this month\'s purchases pays carried cash first', () => {
  // Last month: $100 assigned, $110 debit then $30 Visa: $10 cash and $30 card carried (rolling off then).
  const months = [{ category_id: 'groc', month: P, assigned: 10000 }, { category_id: 'groc', month: M, assigned: 2000 }];
  const data = budget({ txs: [tx('chk', 11000, P + '-03'), tx('visa', 3000, P + '-20'), tx('chk', 500, M + '-02')], months, prefs: { roll_card_overspending: '0' } });
  // This month $20 assigned, $5 spent: $15 left over pays the $10 cash, then $5 of the card.
  assert.equal(row(data, M).available, -2500);
  assert.deepEqual(split(data), { card: 2500, cash: 0, byCard: { visa: 2500 }, byAcct: { visa: 2500 } });
});

test('D5: pieces say which card debt is from this month (Accounts › Ready to pay sources)', () => {
  // $300 assigned: $250 on Visa, then an $80 debit: $30 over, all cash. All $250 on the Visa is this
  // month's purchases its category paid for, none of it short.
  const data = budget({ txs: [tx('visa', 25000, M + '-02'), tx('chk', 8000, M + '-10')] });
  const l = overspendLedger(data, M, 'groc', row(data, M).available);
  assert.deepEqual(l.pieces, [{ acct: 'chk', amount: 3000, month: M, card: false }]);
  // A carried card shortfall is labelled with the month it came from.
  const old = budget({ txs: [tx('chk', 9000, P + '-05'), tx('visa', 3000, P + '-25')], months: [{ category_id: 'groc', month: P, assigned: 10000 }] });
  assert.deepEqual(overspendLedger(old, M, 'groc', row(old, M).available).pieces, [{ acct: 'visa', amount: 2000, month: P, card: true }]);
});

test('D4: a second roll of the same month merges its record, and the guard is written first', async () => {
  reset({ ['rolled:' + P]: JSON.stringify({ groc: 3000 }) });
  const plan = [{ month: P, moves: [{ id: 'fun', amount: 500, assigned: 1000 }], total: 500, payoffAssigned: -3500 }];
  await applyRoll(plan, 'pay', 'Card payoff');
  assert.deepEqual(JSON.parse(store.prefs['rolled:' + P]), { groc: 3000, fun: 500 });
  // Order, all in one transaction (D6): rolled_through, then (in the batch) the record, then the assignments.
  assert.deepEqual(store.writes.map(w => (w.length < 3 ? [w[0]] : w.slice(0, 2))), [['tx'], ['pref', 'rolled_through'], ['begin'], ['pref', 'rolled:' + P], ['assign', 'fun'], ['assign', 'pay'], ['end'], ['commit']]);
  // The same category twice adds up.
  reset({ ['rolled:' + P]: JSON.stringify({ fun: 200 }) });
  await applyRoll(plan, 'pay', 'Card payoff');
  assert.deepEqual(JSON.parse(store.prefs['rolled:' + P]), { fun: 700 });
  // planRoll merges the same way.
  const d = budget({ txs: [tx('chk', 28000, P + '-03'), tx('visa', 5000, P + '-20')], months: [{ category_id: 'groc', month: P, assigned: 30000 }], prefs: { ['rolled:' + P]: JSON.stringify({ fun: 500 }) } });
  assert.deepEqual(JSON.parse(planRoll(d, P, P, 'pay').after.prefs['rolled:' + P]), { fun: 500, groc: 3000 });
});

test('D4: autoRoll runs once when called twice at once, and not again with stale data', async () => {
  const data = budget({ txs: [tx('chk', 28000, P + '-03'), tx('visa', 5000, P + '-20')], months: [{ category_id: 'groc', month: P, assigned: 30000 }] });
  reset();
  const [a, b] = await Promise.all([autoRoll(data), autoRoll(data)]);
  assert.equal(a.rolled, 3000);
  assert.equal(b, a);
  assert.equal(store.writes.filter(w => w[0] === 'begin').length, 1);
  assert.deepEqual(JSON.parse(store.prefs['rolled:' + P]), { groc: 3000 });
  assert.equal(store.prefs.rolled_through, P);
  // Called again with the same (now stale) data: nothing more.
  store.writes.length = 0;
  assert.equal((await autoRoll(data)).rolled, 0);
  assert.equal(store.writes.length, 0);
});

// A real export (five years, two cards, a loan): every overspent category in every month comes to
// exactly -available in its ledger, before and after rolling all of its card overspending.
// The export is synthetic test data kept outside the repository (Issues/ is git-ignored): on a checkout
// without it, the sweep is skipped (and says so) rather than failing.
const issuesFile = f => new URL('../../../Issues/' + f, import.meta.url);
const FIVE_YEARS = 'once-budget-5-years.json';
const noFiveYears = existsSync(issuesFile(FIVE_YEARS)) ? false : `needs ../Issues/${FIVE_YEARS} (synthetic test data, not in the repository)`;
const load = f => {
  const d = JSON.parse(readFileSync(issuesFile(f))).data;
  const live = l => l.filter(r => !r.deleted);
  return {
    accounts: live(d.accounts), groups: live(d.category_groups), categories: live(d.categories), months: live(d.budget_months),
    txs: live(d.transactions), scheduled: live(d.scheduled), rules: live(d.payee_rules),
    prefs: Object.fromEntries(live(d.household_prefs).map(r => [r.id, r.value])),
  };
};
const monthsOf = data => { const all = data.txs.map(t => t.date.slice(0, 7)).sort(); const out = []; for (let m = all[0]; m <= all[all.length - 1]; m = addMonths(m, 1)) out.push(m); return out; };
const sweep = (data, months) => {
  let checked = 0;
  for (const m of months) for (const g of monthView(data, m).groups) for (const r of g.rows) {
    if (r.available >= 0 || r.id === data.prefs.payoff_category_id) continue;
    const l = overspendLedger(data, m, r.id, r.available);
    assert.equal(l.gap, 0, `${r.name} ${m}: ledger ${-r.available - l.gap} vs available ${r.available}`);
    assert.equal(l.card + l.cash, -r.available);
    assert.equal(Object.values(l.byCard).reduce((s, x) => s + x, 0), l.card);
    checked++;
  }
  return checked;
};

test('five-year export: the ledger equals -available for every overspent category, every month', { skip: noFiveYears }, () => {
  const data = load(FIVE_YEARS);
  const months = monthsOf(data);
  const n = sweep(data, months);
  assert.ok(n > 0);
  console.log(`# ledger sweep: ${n} overspent category-months, ${months.length} months`);
  // With rolling on and every month rolled, the roll records feed the ledger too.
  const on = { ...data, prefs: { ...data.prefs, roll_card_overspending: '1', payoff_category_id: 'c-payoff' } };
  const { plan, after } = planRoll(on, months[0], addMonths(M, -1), 'c-payoff');
  assert.ok(plan.length > 0);
  console.log(`# after rolling ${plan.length} months: ${sweep(after, months)} overspent category-months`);
  // Nothing rolled is card money again: rolling a second time moves nothing.
  assert.equal(planRoll(after, months[0], addMonths(M, -1), 'c-payoff').plan.length, 0);
});
