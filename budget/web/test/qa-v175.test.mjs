// Money-handling fixes with "Roll card overspending" (and covers in general), on the real store.js over
// fake-indexeddb: "Not now" card debt rolled later lands on the right card (no phantom paid-down money),
// this month with last month's roll still pending, the rollsAhead cache across a month change,
// rollsBefore without an available, "shortly" for people who can't run the roll, the Cover all sheet's
// per-category amounts, cover notes only while in effect, off-budget cards in "Spending this month",
// and the "left over" note. Fictional data only.
// Run from budget/web:  node --test test/money-fixes.test.mjs
import 'fake-indexeddb/auto';
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

globalThis.__APP_VERSION__ = 'test'; globalThis.__CHANGELOG__ = [];
globalThis.window = globalThis;
globalThis.addEventListener ||= () => {};
const si = globalThis.setInterval; globalThis.setInterval = (...a) => { const t = si(...a); t.unref?.(); return t; };
const st = globalThis.setTimeout; globalThis.setTimeout = (...a) => { const t = st(...a); t.unref?.(); return t; };
const stubs = {
  'platform.js': `export const budgetId = () => 'main'; export const budgetDbName = () => 'budget-qa-v175';
    export const isLocal = () => false; export const isNative = false; export const haptic = () => {};
    export const apiFetch = async () => { throw new Error('offline'); }; export const webServerBudget = () => null; export const switchBudget = async () => {};`,
  'main.jsx': 'export const useModal = () => {}; export const nav = () => {};',
  'Info.jsx': 'export const Help = () => null;',
};
const esbuild = new URL('../node_modules/esbuild/lib/main.js', import.meta.url).href;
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
// QA (independent) for 1.75.0: assign in one transaction, "Not now" card debt with card payments,
// covers then rolls, the left-over note's wording. Fictional data only.
// Run from budget/web:  node --test test/qa-v175.test.mjs
const store = await import('../src/store.js');
const { ym, monthView, addMonths, payoffHeld, loadAll } = await import('../src/budget.js');
const F = await import('../src/features.js');

const M = ym(), P = addMonths(M, -1), P2 = addMonths(M, -2), N1 = addMonths(M, 1), N2 = addMonths(M, 2);
const ACCOUNTS = [
  { id: 'chk', name: 'Demo Checking', type: 'checking', on_budget: 1, sort: 0 },
  { id: 'visa', name: 'Visa Demo', type: 'credit', on_budget: 1, sort: 1 },
  { id: 'store', name: 'Store Card Demo', type: 'credit', on_budget: 1, sort: 2 },
  { id: 'third', name: 'Third Card Demo', type: 'credit', on_budget: 1, sort: 3 },
];
let TXS = [];
async function reset({ txs, assigns = [], prefs = {}, roll = true }) {
  const { db } = store;
  TXS = txs;
  for (const t of ['budget_months', 'household_prefs', 'history', 'outbox']) await db[t].clear();
  for (const [c, m, v] of assigns) await store.assign(c, m, v);
  if (roll) { await store.setPref('roll_card_overspending', '1'); await store.setPref('payoff_category_id', 'pay'); }
  for (const [k, v] of Object.entries(prefs)) await store.setPref(k, v);
  await db.history.clear(); await db.outbox.clear();
  return load();
}
async function load() {
  const { db } = store;
  return {
    accounts: ACCOUNTS,
    groups: [{ id: 'g', name: 'Everyday', sort: 0 }],
    categories: [['groc', 'Fictional Grocer'], ['fun', 'Hobbies'], ['pay', 'Card payoff']].map(([id, name], i) => ({ id, group_id: 'g', name, sort: i, target: 0 })),
    months: (await db.budget_months.toArray()).filter(r => !r.deleted),
    txs: [{ id: 'inc', account_id: 'chk', amount: 1000000, date: addMonths(M, -3) + '-01', category_id: null }, ...TXS],
    scheduled: [], rules: [],
    prefs: Object.fromEntries((await db.household_prefs.toArray()).filter(r => !r.deleted).map(r => [r.id, r.value])),
  };
}
const rowIn = (d, m, id) => monthView(d, m).groups.flatMap(g => g.rows).find(r => r.id === id);
const tx = (id, acct, cents, m, day, cat) => ({ id, account_id: acct, amount: -cents, date: `${m}-${String(day).padStart(2, '0')}`, category_id: cat });
const firstUnrolled = d => (F.rollSettings(d).through ? addMonths(F.rollSettings(d).through, 1) : addMonths(M, -1));
async function runRolls(d, through) {
  const { plan } = F.planRoll(d, firstUnrolled(d), through, 'pay');
  await F.applyRoll(plan, 'pay', 'Card payoff');
  return load();
}
const avails = (d, m) => Object.fromEntries(monthView(d, m).groups.flatMap(g => g.rows).map(r => [r.id, r.available]));
const mon = m => new Date(m + '-15').toLocaleString(undefined, { month: 'long' });

// ---- assign: one transaction -------------------------------------------------------------------
test('two assigns for the same new category/month at once leave one live row', async () => {
  await reset({ txs: [], roll: false });
  await Promise.all([store.assign('fun', N2, 1000), store.assign('fun', N2, 2500)]);
  const rows = (await store.db.budget_months.where('[category_id+month]').equals(['fun', N2]).toArray()).filter(r => !r.deleted);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].assigned, 2500, 'the later one wins');
  const ob = (await store.db.outbox.toArray()).filter(o => o.tbl === 'budget_months');
  assert.ok(ob.length >= 1 && ob.every(o => o.row_id === rows[0].id), 'every outbox entry is for the one row');
});

test('two Cover all taps at once (stale data): category ends at $0, covered once', async () => {
  const d = await reset({ txs: [tx('a', 'chk', 3000, M, 3, 'fun')], roll: false });
  const rta0 = monthView(d, M).ready_to_assign;
  await Promise.all([F.coverFrom(d, M, ['fun'], 'rta', 3000, 'Covered', null), F.coverFrom(d, M, ['fun'], 'rta', 3000, 'Covered', null)]);
  const d2 = await load();
  assert.equal(rowIn(d2, M, 'fun').available, 0);
  assert.equal(monthView(d2, M).ready_to_assign, rta0 - 3000);
  assert.equal(d2.months.filter(b => b.category_id === 'fun' && b.month === M).length, 1);
});

test('a cover in a batch is undone in one step and leaves no stray rows', async () => {
  let d = await reset({ txs: [tx('a', 'chk', 3000, M, 3, 'fun')], assigns: [['groc', M, 10000]], roll: false });
  await F.coverFromMany(d, M, ['fun'], [{ src: 'groc', amount: 1000 }, { src: 'rta', amount: 2000 }], 'Covered Hobbies', { fun: 3000 });
  d = await load();
  assert.equal(rowIn(d, M, 'fun').available, 0);
  assert.equal(rowIn(d, M, 'groc').assigned, 9000);
  const [b] = await store.historyList(1);
  assert.equal(b.label, 'Covered Hobbies');
  await store.undoBatch(b.batch);
  d = await load();
  assert.equal(rowIn(d, M, 'fun').available, -3000);
  assert.equal(rowIn(d, M, 'groc').assigned, 10000);
  const ob = await store.db.outbox.toArray();
  for (const o of ob) assert.ok(await store.db[o.tbl].get(o.row_id), 'every outbox entry names a real row');
});

test('a store listener that reads the database during a plain assign does not fail (notify inside the transaction)', async () => {
  await reset({ txs: [], roll: false });
  await store.db.categories.put({ id: 'qa-cat', name: 'QA', group_id: 'g', sort: 9, deleted: 0 });
  // Drop the in-memory copy of categories the way an aborted write does (store.js after(): delete mirror[t]).
  if (process.env.QA_ABORT) { console.log('# aborting'); await store.atomically(async () => { await store.put('categories', { id: 'qa-cat', name: 'QA2', group_id: 'g' }); throw new Error('abort on purpose'); }).catch(e => console.log('# abort gave', e.message)); console.log('# aborted'); }
  const errors = [];
  const un = store.subscribe(() => { loadAll().catch(e => errors.push(e.message)); store.liveRows('accounts').catch(e => errors.push(e.message)); });
  try {
    console.log('# assigning'); await store.assign('fun', M, 1234); console.log('# assigned');
    for (let i = 0; i < 20; i++) await new Promise(r => setImmediate(r));
  } finally { un(); }
  assert.deepEqual(errors, [], 'loadAll run by a listener (main.jsx useData) during assign');
});

// ---- "Not now" debt, rolled later, with card payments in between ---------------------------------
function rng(seed) { return () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }; }
test('fuzz: Not now debt on 3 cards, rolled later: held per card never beyond that card\'s debt, sum = what rolled (no payments), RTA unchanged by the roll', async () => {
  const bad = [];
  for (let seed = 1; seed <= 120; seed++) {
    const R = rng(seed), pick = a => a[Math.floor(R() * a.length)];
    const txs = [], assigns = [];
    let k = 0;
    for (const m of [P2, P, M]) for (const c of ['groc', 'fun']) {
      for (let i = 0, n = 1 + Math.floor(R() * 3); i < n; i++) txs.push(tx(`q${seed}-${k++}`, pick(['chk', 'visa', 'store', 'third']), (1 + Math.floor(R() * 10)) * 500, m, 1 + Math.floor(R() * 27), c));
      if (R() < 0.4) assigns.push([c, m, Math.floor(R() * 6) * 500]);
    }
    let d = await reset({ txs, assigns, prefs: { rolled_through: P } });   // "Not now": P2 and P left unrolled
    const rta = [M, N1].map(m => monthView(d, m).ready_to_assign);
    d = await runRolls(d, M);
    const rolledTot = Object.values(JSON.parse(d.prefs['rolled:' + M] || '{}')).reduce((s, x) => s + x, 0);
    const held = payoffHeld(d, M, avails(d, M)).byCard;
    const debt = id => Math.max(0, -d.txs.filter(t => t.account_id === id).reduce((s, t) => s + t.amount, 0));
    const sumHeld = Object.values(held).reduce((s, x) => s + x.held, 0);
    const over = Object.entries(held).filter(([id, x]) => x.held > debt(id));
    const rta1 = [M, N1].map(m => monthView(d, m).ready_to_assign);
    const pd = [M, N1].map(m => rowIn(d, m, 'pay').paid_down || 0);
    if (over.length || sumHeld !== rolledTot || rta1.join() !== rta.join() || pd.some(x => x))
      bad.push({ seed, rolledTot, sumHeld, over, rta, rta1, pd });
  }
  assert.deepEqual(bad.slice(0, 5), [], `${bad.length} bad`);
});

test('Not now debt on Store Card, rolled with this month on Visa, then the Store card is paid: paid-down money only from the payment', async () => {
  // Last month: $50 Store in Hobbies, nothing assigned ("Not now"). This month: $20 Visa in Hobbies.
  let d = await reset({ txs: [tx('a', 'store', 5000, P, 10, 'fun'), tx('b', 'visa', 2000, M, 5, 'fun')], prefs: { rolled_through: P } });
  const rta = monthView(d, N1).ready_to_assign;
  d = await runRolls(d, M);
  let held = payoffHeld(d, M, avails(d, M)).byCard;
  assert.deepEqual([held.store.held, held.visa.held], [5000, 2000]);
  assert.equal(monthView(d, N1).ready_to_assign, rta);
  // Next month: pay $50 to Store Card from checking, with $50 assigned in Card payoff.
  TXS = [...TXS, { id: 'p1', account_id: 'chk', amount: -5000, date: `${N1}-03`, transfer_id: 'tp', category_id: null }, { id: 'p2', account_id: 'store', amount: 5000, date: `${N1}-03`, transfer_id: 'tp', category_id: null }];
  await store.assign('pay', N1, (rowIn(d, N1, 'pay').assigned || 0) + 5000);
  d = await load();
  held = payoffHeld(d, N1, avails(d, N1)).byCard;
  assert.deepEqual([held.store.held, held.visa.held], [0, 2000]);
  assert.equal(rowIn(d, N1, 'pay').paid_down || 0, 0, 'paid from money assigned to Card payoff');
  assert.equal(monthView(d, N1).ready_to_assign, rta - 5000, 'only the assignment');
});

// ---- Left-over note ---------------------------------------------------------------------------
test('left-over note: two cards in one month, wording with "and" and "move"', async () => {
  const d = await reset({ txs: [tx('a', 'visa', 6000, M, 3, 'fun'), tx('b', 'store', 2000, M, 4, 'fun')], assigns: [['fun', N1, 8000]], prefs: { rolled_through: P } });
  const l = F.rollLeftover(d, N1, 'fun');
  assert.ok(l);
  assert.equal(l.leftover, 8000);
  assert.match(l.lead, new RegExp(`^${mon(M)}'s \\$\\d+\\.00 left on (Visa|Store Card) Demo and ${mon(M)}'s \\$\\d+\\.00 left on (Visa|Store Card) Demo move to$`));
  assert.equal(l.tail, ', so $80.00 assigned here will be left over.');
});

test('left-over note: shown two months ahead too, not in a month with nothing assigned by hand', async () => {
  const d = await reset({ txs: [tx('a', 'visa', 6000, M, 3, 'fun')], assigns: [['fun', N2, 6000]], prefs: { rolled_through: P } });
  assert.equal(F.rollLeftover(d, N1, 'fun'), null, 'N1: nothing assigned there');
  const l = F.rollLeftover(d, N2, 'fun');
  assert.equal(l?.leftover, 6000);
});

test('left-over note: hand-assigned money in the current month while last month\'s roll is pending (gap check)', async () => {
  const d = await reset({ txs: [tx('a', 'visa', 6000, P, 3, 'fun')], assigns: [['fun', M, 6000]], prefs: { rolled_through: P2 } });
  assert.equal(rowIn(d, M, 'fun').available, 0);
  const l = F.rollLeftover(d, M, 'fun');
  // Shown in the month the money was assigned (this month), not again in the next one.
  assert.deepEqual(l, { leftover: 6000, lead: `${mon(P)}'s $60.00 left on Visa Demo moves to`, when: 'shortly', tail: ', so $60.00 assigned here will be left over.' });
  assert.equal(F.rollLeftover(d, N1, 'fun'), null, 'the same money is not said again next month');
  assert.equal(F.rollLeftover(d, N2, 'fun'), null);
});

test('with every table already loaded (as in the app), listeners during a plain assign: loadAll and historyList see the write', async () => {
  await reset({ txs: [], roll: false });
  await loadAll();   // the app's first load fills the in-memory copies
  const seen = { errors: [], hist: null, months: null };
  const un = store.subscribe(() => {
    loadAll().then(d => { seen.months = d.months.find(b => b.category_id === 'fun' && b.month === N1)?.assigned; }).catch(e => seen.errors.push('loadAll: ' + e.message));
    store.historyList(5).then(l => { seen.hist = l[0]?.label || null; }).catch(e => seen.errors.push('historyList: ' + e.message));
  });
  try {
    await store.assign('fun', N1, 4321);
    for (let i = 0; i < 20; i++) await new Promise(r => setImmediate(r));
  } finally { un(); }
  assert.deepEqual(seen.errors, []);
  assert.equal(seen.months, 4321);
  assert.ok(seen.hist, 'history shows the change');
});

test('cover notes: a cover taken back by hand when the category already had money assigned is no longer listed', async () => {
  // Hobbies: $100 assigned by hand, $130 spent by debit (overspent $30). Cover $30 from Ready to assign
  // (assigned now $130), then the assignment is put back to $100 by hand: the cover is no longer in effect.
  let d = await reset({ txs: [tx('a', 'chk', 13000, M, 3, 'fun')], assigns: [['fun', M, 10000]], roll: false });
  assert.equal(await F.coverFrom(d, M, ['fun'], 'rta', 3000, 'Covered', null), 3000);
  d = await load();
  assert.equal(F.coverNotes(d, M, 'fun').got.length, 1, 'listed while in effect');
  await store.assign('fun', M, 10000);
  d = await load();
  assert.equal(rowIn(d, M, 'fun').available, -3000, 'overspent again: the cover is gone');
  assert.equal(F.coverNotes(d, M, 'fun').got.length, 0, 'cover note still shown after it was taken back');
});

test('cover notes: an ordinary cover logged before 1.75.0 (no assignedAfter) still counts against the assigned', async () => {
  // As older versions wrote it: Hobbies $30 overspent by debit, covered $30 from Ready to assign.
  const old = [{ to: 'fun', from: 'rta', amount: 3000, date: `${M}-04` }];
  let d = await reset({ txs: [tx('a', 'chk', 3000, M, 3, 'fun')], assigns: [['fun', M, 3000]], prefs: { [F.coverKey(M)]: JSON.stringify(old) }, roll: false });
  assert.equal(F.coverNotes(d, M, 'fun').got.length, 1, 'in effect');
  await store.assign('fun', M, 1000);   // lowered by hand: $10 of it still there
  d = await load();
  assert.deepEqual(F.coverNotes(d, M, 'fun').got.map(x => x.amount), [3000], 'partly in place: still listed');
  await store.assign('fun', M, 0);
  d = await load();
  assert.equal(F.coverNotes(d, M, 'fun').got.length, 0, 'taken back');
});

test('cover notes: a part cover the ledger still counts stays listed after a later ordinary cover over the same band', async () => {
  // Hobbies: $40 on Visa Demo, then $30 by debit, nothing assigned. The cash part is covered ($30 from Ready
  // to assign, assigned $0 → $30), the assignment is put back to $0 by hand, then an ordinary cover brings
  // it to $40. The ledger reads only part covers, so it still counts the cash cover's $30 (band $0–30, under
  // the $40 assigned); the notes used to let the newer ordinary cover's band ($0–40) claim it and hid it.
  const log = [
    { to: 'fun', from: 'rta', amount: 3000, date: `${M}-05`, part: 'cash', assignedAfter: 3000 },
    { to: 'fun', from: 'rta', amount: 4000, date: `${M}-06`, assignedAfter: 4000 },
  ];
  const txs = [tx('a', 'visa', 4000, M, 3, 'fun'), tx('b', 'chk', 3000, M, 4, 'fun')];
  const d = await reset({ txs, assigns: [['fun', M, 4000]], prefs: { [F.coverKey(M)]: JSON.stringify(log) }, roll: false });
  const r = rowIn(d, M, 'fun');
  assert.equal(r.available, -3000);
  // The ledger counts the part cover: without it in the log, the split comes out differently.
  const { overspendByAccount } = await import('../src/budget.js');
  const withPart = overspendByAccount(d, M, 'fun', r.available);
  const noPart = overspendByAccount({ ...d, prefs: { ...d.prefs, [F.coverKey(M)]: JSON.stringify(log.slice(1)) } }, M, 'fun', r.available);
  assert.deepEqual([withPart.card, withPart.cash], [3000, 0], 'the ledger counts the cash cover: only card debt left');
  assert.deepEqual([noPart.card, noPart.cash], [0, 3000], 'without it, the debit purchase would be the overspending');
  // ...and so do the notes: both covers listed, newest first.
  assert.deepEqual(F.coverNotes(d, M, 'fun').got.map(x => [x.amount, x.part || null]), [[4000, null], [3000, 'cash']]);
  // Lowered to $0 by hand again: the ledger stops counting the part cover, and the notes drop both.
  await store.assign('fun', M, 0);
  const d0 = await load();
  assert.deepEqual(F.coverNotes(d0, M, 'fun').got, []);
});
