// Restoring a backup into another budget (a fresh install, a new budget) gives every row a fresh id
// (freshIds, features.js; Settings › Import). Every setting that names an account, category or
// scheduled item must follow it, or the copy loses settings and its money math changes (QA: Ready
// to Assign $950 in the original, $1,000 in the copy).
// Run from budget/web:  node --test test/
//
// store.js and platform.js are swapped for stubs as in overspend.test.mjs.
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';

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

const asData = d => ({ accounts: d.accounts, groups: d.category_groups, categories: d.categories, months: d.budget_months, txs: d.transactions, scheduled: d.scheduled || [], rules: d.payee_rules || [], prefs: Object.fromEntries(d.household_prefs.map(r => [r.id, r.value])) });
const toExport = data => ({ accounts: data.accounts, category_groups: data.groups, categories: data.categories, budget_months: data.months, transactions: data.txs, scheduled: data.scheduled, payee_rules: data.rules, household_prefs: Object.entries(data.prefs).map(([id, value]) => ({ id, value, deleted: 0 })) });
// old id -> new id, from the rows' positions (freshIds keeps every table's order).
const idMap = (raw, copy) => { const m = {}; for (const t of Object.keys(raw)) if (t !== 'household_prefs') raw[t].forEach((r, i) => { m[r.id] = copy[t][i].id; }); return m; };

// ---- QA's case ------------------------------------------------------------------------------
const raw = {
  accounts: [{ id: 'chk', name: 'Chk', type: 'checking', on_budget: 1, sort: 0 }, { id: 'visa', name: 'Visa', type: 'credit', on_budget: 1, sort: 1 }, { id: 'loan', name: 'Car', type: 'loan', on_budget: 0, sort: 2 }],
  category_groups: [{ id: 'g', name: 'Everyday', sort: 0, is_income: 0 }, { id: 'gi', name: 'Income', sort: 9, is_income: 1 }],
  categories: [{ id: 'dine', group_id: 'g', name: 'Dining', sort: 0 }, { id: 'payoff', group_id: 'g', name: 'Card payoff', sort: 1 }, { id: 'pay', group_id: 'gi', name: 'Paycheck', sort: 0 }],
  budget_months: [
    { id: 'bm1', category_id: 'dine', month: '2026-10', assigned: 5000 },     // the roll, as assignments
    { id: 'bm2', category_id: 'payoff', month: '2026-10', assigned: -5000 },
  ],
  transactions: [
    { id: 't1', account_id: 'chk', date: '2026-10-01', amount: 100000, payee: 'Job', category_id: 'pay' },
    { id: 't2', account_id: 'visa', date: '2026-10-05', amount: -5000, payee: 'Bistro', category_id: 'dine' },
    { id: 't3', account_id: 'chk', date: '2026-11-03', amount: -5000, payee: 'Transfer', transfer_id: 'x1', category_id: null },
    { id: 't4', account_id: 'visa', date: '2026-11-03', amount: 5000, payee: 'Transfer', transfer_id: 'x1', category_id: null },
  ],
  scheduled: [{ id: 'sch', account_id: 'chk', payee: 'Rent', amount: -90000, frequency: 'monthly', next_date: '2026-12-01', category_id: 'dine' }],
  payee_rules: [],
  household_prefs: [
    { id: 'payoff_category_id', value: 'payoff' }, { id: 'roll_card_overspending', value: '1' },
    { id: 'rolled:2026-10', value: JSON.stringify({ dine: 5000 }) }, { id: 'rolled_through', value: '2026-10' },
    { id: 'networth:loan', value: '0' }, { id: 'loanpay:loan', value: '0' }, { id: 'loankind:loan', value: 'car' },
    { id: 'roll_fund_order', value: JSON.stringify(['visa']) },
    { id: 'covers:2026-10', value: JSON.stringify([{ to: 'dine', from: 'rta', amount: 100 }, { to: 'dine', from: 'payoff', amount: 50 }, { to: 'dine', from: 'next', amount: 25, part: 'cash', assignedAfter: 5000 }]) },
    { id: 'borrow:2026-10', value: JSON.stringify([{ cat: 'dine', amount: 25, date: '2026-10-20' }]) },
    { id: 'refills', value: JSON.stringify([{ id: 'r1', cat: 'dine', amount: 100, by: '2026-12-01', sid: 'sch', occ: '2026-12-01', to: ['payoff', 'dine'] }]) },
    { id: 'csv:chk:abc123', value: '2026-10-02' }, { id: 'debt:visa', value: '{"apr":21}' }, { id: 'debt:rollover', value: '0' },
    { id: 'debt:exclude', value: JSON.stringify(['loan']) }, { id: 'reports:hide', value: JSON.stringify(['visa']) }, { id: 'reports:piehide', value: JSON.stringify(['dine']) },
    { id: 'card:4242', value: 'visa' }, { id: 'icon:dine', value: '🍽️' }, { id: 'setup:done', value: '1' },
  ],
};
const copy = F.freshIds(raw);
const map = idMap(raw, copy);
const prefOf = (d, k) => d.household_prefs.find(p => p.id === k)?.value;

test('id-bearing prefs follow their account/category through freshIds', () => {
  const keys = copy.household_prefs.map(p => p.id);
  const { loan, visa, dine, payoff, chk, sch } = map;
  for (const k of ['networth:' + loan, 'loanpay:' + loan, 'loankind:' + loan, 'debt:' + visa, 'icon:' + dine, `csv:${chk}:abc123`]) assert.ok(keys.includes(k), k + ' missing; keys: ' + keys);
  // Id-free settings keep their keys (debt:rollover used to be taken for an account's id).
  for (const k of ['debt:rollover', 'setup:done', 'rolled_through', 'roll_card_overspending', 'payoff_category_id']) assert.ok(keys.includes(k), k);
  assert.equal(prefOf(copy, 'payoff_category_id'), payoff);
  assert.equal(prefOf(copy, 'card:4242'), visa);
  assert.deepEqual(JSON.parse(prefOf(copy, 'rolled:2026-10')), { [dine]: 5000 });
  assert.deepEqual(JSON.parse(prefOf(copy, 'roll_fund_order')), [visa]);
  assert.deepEqual(JSON.parse(prefOf(copy, 'debt:exclude')), [loan]);
  assert.deepEqual(JSON.parse(prefOf(copy, 'reports:hide')), [visa]);
  assert.deepEqual(JSON.parse(prefOf(copy, 'reports:piehide')), [dine]);
  assert.deepEqual(JSON.parse(prefOf(copy, 'covers:2026-10')).map(x => [x.to, x.from]), [[dine, 'rta'], [dine, payoff], [dine, 'next']]);
  assert.deepEqual(JSON.parse(prefOf(copy, 'borrow:2026-10')).map(x => x.cat), [dine]);
  const r = JSON.parse(prefOf(copy, 'refills'))[0];
  assert.deepEqual([r.cat, r.sid, r.to], [dine, sch, [payoff, dine]]);
  // Nothing from the original is left anywhere in the copy's settings.
  const old = Object.keys(map);
  for (const p of copy.household_prefs) for (const o of old) assert.ok(!new RegExp(`(^|[^\\w-])${o}([^\\w-]|$)`).test(p.id + ' ' + p.value), `${p.id} = ${p.value} still names ${o}`);
});

test('Ready to Assign and card coverage are the same after freshIds', () => {
  const a = asData(raw), b = asData(copy);
  for (const m of ['2026-10', '2026-11']) {
    const va = B.monthView(a, m), vb = B.monthView(b, m);
    assert.equal(vb.ready_to_assign, va.ready_to_assign, `RTA ${m}`);
    assert.equal(B.cardCoverage({ id: map.visa }, b, m).ready, B.cardCoverage({ id: 'visa' }, a, m).ready, `visa ready ${m}`);
  }
});

test('a malformed id-bearing setting is copied unchanged rather than breaking the import', () => {
  const c = F.freshIds({ ...raw, household_prefs: [{ id: 'rolled:2026-09', value: '{not json' }, { id: 'refills', value: '' }, { id: 'some:future', value: 'x' }] });
  assert.deepEqual(c.household_prefs.map(p => p.value), ['{not json', '', 'x']);
});

// ---- Every setting the app uses is accounted for ----------------------------------------------
// Scans src/ for household_prefs keys (prefs.x, prefs?.['x…'], setPref('x…'), pref(data, 'x…'), key
// builders like coverKey = month => 'covers:' + month) and checks each is in PREF_IDS, as a setting
// with ids (and how) or explicitly without. A new setting that isn't listed fails here.
test('every household_prefs key used in src/ is listed in PREF_IDS', () => {
  const dir = new URL('../src/', import.meta.url);
  const files = [];
  const walk = d => { for (const e of readdirSync(d, { withFileTypes: true })) { const u = new URL(e.name + (e.isDirectory() ? '/' : ''), d); if (e.isDirectory()) walk(u); else if (/\.(js|jsx)$/.test(e.name)) files.push(u); } };
  walk(dir);
  const found = new Map();   // key (or prefix) -> where
  const add = (k, where) => { if (k && !found.has(k)) found.set(k, where); };
  // The fixed part of a key: the whole key ('reports:piehide'), or its prefix when the rest is added ('debt:' + id).
  const keyOf = lit => (/^[a-z][\w:]*$/i.test(lit) ? lit : null);
  const JS = new Set(['get', 'set', 'has', 'map', 'filter', 'find', 'length', 'hasOwnProperty']);
  for (const f of files) {
    const src = readFileSync(f, 'utf8'), name = f.pathname.split('/src/')[1];
    for (const m of src.matchAll(/\bprefs\??\.([a-z_]\w*)/gi)) if (!JS.has(m[1])) add(m[1], name);
    for (const m of src.matchAll(/\bprefs\??\.?\[\s*['`]([^'`$]+)/g)) add(keyOf(m[1]), name);
    for (const m of src.matchAll(/\b(?:setPref|getPref)\(\s*['`]([^'`$]+)/g)) add(keyOf(m[1]), name);
    for (const m of src.matchAll(/\bpref\(\s*data,\s*['`]([^'`$]+)/g)) add(keyOf(m[1]), name);
    for (const m of src.matchAll(/household_prefs['"]\s*,\s*\{\s*id:\s*['`]([^'`$]+)/g)) add(keyOf(m[1]), name);
    for (const m of src.matchAll(/household_prefs['"]\s*,\s*['`]([^'`$]+)/g)) add(keyOf(m[1]), name);
    // Key builders and constants: const coverKey = month => 'covers:' + month; REFILL_KEY = 'refills'; `csv:${…}`
    for (const m of src.matchAll(/\b\w*(?:[kK]ey|KEY)\s*=\s*(?:\(?[\w\s,]*\)?\s*=>\s*)?['`]([^'`$]+)/g)) {
      const lit = m[1];
      if (/^budget\./.test(lit) || /localStorage|perBudget/.test(src.slice(m.index, m.index + 120))) continue;   // this device only, not a budget setting
      add(keyOf(lit), name);
    }
  }
  // Sanity: the scan does find the ones this test is about.
  for (const k of ['networth:', 'loanpay:', 'loankind:', 'rolled:', 'covers:', 'borrow:', 'refills', 'roll_fund_order', 'payoff_category_id', 'csv:']) assert.ok(found.has(k), 'scan missed ' + k);
  const missing = [...found].filter(([k]) => !F.prefRule(k));
  assert.deepEqual(missing, [], 'household_prefs keys not in PREF_IDS (features.js): add each, with where its ids are, or as id-free');
});

// ---- Round trip on the five-year synthetic backup ----------------------------------------------
// Export -> import as a copy (fresh ids) -> every month's Ready to Assign, every category's available,
// every card's Ready to pay and the debt plan come out the same. Rolled card overspending and the
// other id-bearing settings are added first, so they're part of what's checked.
const ISSUES = f => new URL('../../../Issues/' + f, import.meta.url);
for (const file of ['once-budget-5-years.json', 'once-budget-5-years-busy.json']) {
  const skip = existsSync(ISSUES(file)) ? false : `needs ../Issues/${file} (synthetic test data, not in the repository)`;
  test(`round trip with fresh ids keeps every month's numbers: ${file}`, { skip }, () => {
    const d = JSON.parse(readFileSync(ISSUES(file))).data;
    const live = l => (l || []).filter(r => !r.deleted);
    let data = asData(Object.fromEntries(Object.entries(d).map(([t, rows]) => [t, live(rows)])));
    const all = data.txs.map(t => t.date.slice(0, 7)).sort();
    const months = []; for (let m = all[0]; m <= all[all.length - 1]; m = B.addMonths(m, 1)) months.push(m);
    // Roll every month's card overspending into the payoff category, as the app would.
    data = { ...data, prefs: { ...data.prefs, roll_card_overspending: '1', payoff_category_id: 'c-payoff', roll_fund_by_plan: '0' } };
    const { plan, after } = F.planRoll(data, months[0], months[months.length - 2], 'c-payoff');
    assert.ok(plan.length > 0, 'something rolled');
    data = after;
    const cats = data.categories.filter(c => c.id !== 'c-payoff');
    const cards = data.accounts.filter(a => a.type === 'credit');
    const loan = data.accounts.find(a => a.type === 'loan');
    data.prefs = {
      ...data.prefs,
      roll_fund_order: JSON.stringify([...cards].reverse().map(a => a.id)),
      ['networth:' + cards[0].id]: '0', ['loanpay:' + loan.id]: '0', ['loankind:' + loan.id]: 'car',
      ['covers:' + months[3]]: JSON.stringify([{ to: cats[0].id, from: cats[1].id, amount: 500 }]),
      refills: JSON.stringify([{ id: 'r1', cat: cats[0].id, amount: 500, by: '2999-01-01', sid: data.scheduled[0].id, to: [cats[1].id] }]),
      'debt:exclude': JSON.stringify([loan.id]),
    };
    const exp = toExport(data);
    const cp = F.freshIds(JSON.parse(JSON.stringify(exp)));
    const m = idMap(exp, cp);
    const back = asData(cp);
    assert.ok(Object.keys(back.prefs).some(k => k.startsWith('rolled:')), 'rolled records came across');
    let checked = 0;
    for (const mo of months) {
      const va = B.monthView(data, mo), vb = B.monthView(back, mo);
      assert.equal(vb.ready_to_assign, va.ready_to_assign, `Ready to Assign ${mo}`);
      const availA = Object.fromEntries(va.groups.flatMap(g => g.rows).map(r => [m[r.id], r.available]));
      const availB = Object.fromEntries(vb.groups.flatMap(g => g.rows).map(r => [r.id, r.available]));
      assert.deepEqual(availB, availA, `available per category ${mo}`);
      const ca = B.coverageAll(data, mo), cb = B.coverageAll(back, mo);
      for (const a of cards) assert.equal(cb[m[a.id]]?.ready, ca[a.id]?.ready, `${a.name} Ready to pay ${mo}`);
      checked++;
    }
    assert.deepEqual(B.debtList(back).map(x => [x.balance, x.apr, x.min, x.excluded]), B.debtList(data).map(x => [x.balance, x.apr, x.min, x.excluded]));
    assert.deepEqual(F.liveRefills(back, months[months.length - 1] + '-01').map(e => e.need), F.liveRefills(data, months[months.length - 1] + '-01').map(e => e.need));
    console.log(`# ${file}: ${checked} months, ${plan.length} rolled, identical after fresh ids`);
  });
}
