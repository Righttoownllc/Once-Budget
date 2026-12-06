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
  'platform.js': `export const budgetId = () => 'main'; export const budgetDbName = () => 'budget-money-fixes';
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
const store = await import('../src/store.js');
const { ym, monthView, addMonths, payoffHeld } = await import('../src/budget.js');
const F = await import('../src/features.js');

const M = ym(), P = addMonths(M, -1), N1 = addMonths(M, 1), N2 = addMonths(M, 2);
const ACCOUNTS = [
  { id: 'chk', name: 'Demo Checking', type: 'checking', on_budget: 1, sort: 0 },
  { id: 'visa', name: 'Visa Demo', type: 'credit', on_budget: 1, sort: 1 },
  { id: 'store', name: 'Store Card Demo', type: 'credit', on_budget: 1, sort: 2 },
  { id: 'off', name: 'Old Card Demo', type: 'credit', on_budget: 0, sort: 3 },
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
    txs: [{ id: 'inc', account_id: 'chk', amount: 1000000, date: addMonths(M, -2) + '-01', category_id: null }, ...TXS],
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
const lastDayText = m => { const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y, mo, 0)).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' }).replace(' ', ' '); };

// ---- 1. "Not now" card debt rolled by a later roll ------------------------------------------------
test('card debt left unrolled ("Not now") and moved by a later roll lands on its own card: no paid-down money, Ready to assign unchanged', async () => {
  // Last month: $35 assigned, $55 on Store Card Demo then $35 on Visa Demo (so $20 Store + $35 Visa short).
  // "Not now": rolled_through = last month with that left in Hobbies. This month: $10 on Visa Demo.
  let d = await reset({ txs: [tx('a', 'store', 5500, P, 15, 'fun'), tx('b', 'visa', 3500, P, 18, 'fun'), tx('c', 'visa', 1000, M, 7, 'fun')],
    assigns: [['fun', P, 3500]], prefs: { rolled_through: P } });
  const rta = [M, N1].map(m => monthView(d, m).ready_to_assign);
  d = await runRolls(d, M);   // this month's roll, as autoRoll runs it at its end
  assert.equal(JSON.parse(d.prefs['rolled:' + M]).fun, 6500);
  for (const m of [M, N1]) assert.equal(rowIn(d, m, 'pay').paid_down, 0, `no card payment, nothing paid down (${m})`);
  assert.deepEqual([M, N1].map(m => monthView(d, m).ready_to_assign), rta, 'the roll alone never moves Ready to assign');
  const avail = Object.fromEntries(monthView(d, M).groups.flatMap(g => g.rows).map(r => [r.id, r.available]));
  const held = payoffHeld(d, M, avail).byCard;
  assert.deepEqual([held.store.held, held.visa.held], [2000, 4500], "each card holds its own debt, not this month's purchases' share");
});

// ---- 3. This month, with last month's roll still to run ------------------------------------------
test("this month, last month's roll pending: its card debt isn't asked for here, and says it moves shortly", async () => {
  const d = await reset({ txs: [tx('a', 'visa', 3000, P, 10, 'fun')], prefs: { rolled_through: addMonths(M, -2) } });
  const r = rowIn(d, M, 'fun');
  assert.equal(r.available, -3000);
  assert.equal(F.coverableOverspend(d, M, r), 0);
  const e = F.rollsBefore(d, M, 'fun', null, r.available);
  assert.deepEqual(e.byWhen, { pending: 3000 });
  assert.deepEqual(e.whenByCard, { visa: { pending: 3000 } });
  const o = F.coverableLedger(d, M, 'fun', r.available);
  assert.deepEqual([o.cash, o.card], [0, 0], 'no Cover button for it on the card row (L2)');
  const ot = F.overspentToFix(d, M, F.moneyCheck(d, M).overspent);
  assert.deepEqual([ot.fix.length, ot.rolling.map(x => x.r.id)], [0, ['fun']]);
  assert.equal(await F.coverFrom(d, M, ['fun'], 'rta', 3000, 'Covered all', null), 0, 'Cover all covers nothing');
});

test("this month, last month's roll pending: card and cash covers, then the roll: $0, no surplus, Ready to assign down by the cover only (F4)", async () => {
  // Last month $30 on Visa Demo (roll pending). This month $20 on Visa Demo and $10 debit.
  const txs = [tx('a', 'visa', 3000, P, 10, 'fun'), tx('b', 'visa', 2000, M, 3, 'fun'), tx('c', 'chk', 1000, M, 4, 'fun')];
  for (const mode of ['parts', 'all']) {
    let d = await reset({ txs, prefs: { rolled_through: addMonths(M, -2) } });
    const r = rowIn(d, M, 'fun');
    assert.equal(r.available, -6000);
    assert.equal(F.coverableOverspend(d, M, r), 3000);
    const rta0 = monthView(d, M).ready_to_assign;
    let covered = 0;
    if (mode === 'parts') {
      const o = F.coverableLedger(d, M, 'fun', r.available);
      assert.deepEqual([o.cash, o.byCard], [1000, { visa: 2000 }], "the Visa part is only this month's $20");
      covered += await F.coverFromMany(d, M, ['fun'], [{ src: 'rta', amount: 2000 }], 'Covered Visa', { fun: 2000 }, { card: 'visa' });
      d = await load();
      covered += await F.coverFromMany(d, M, ['fun'], [{ src: 'rta', amount: 1000 }], 'Covered cash', { fun: 1000 });
    } else covered += await F.coverFrom(d, M, ['fun'], 'rta', 6000, 'Covered all', null);
    assert.equal(covered, 3000);
    d = await load();
    assert.equal(F.coverableOverspend(d, M, rowIn(d, M, 'fun')), 0, mode);
    d = await runRolls(d, P);   // last month's roll runs (autoRoll)
    assert.equal(rowIn(d, M, 'fun').available, 0, `${mode}: no +$30 surplus`);
    assert.equal(monthView(d, M).ready_to_assign, rta0 - 3000, mode);
  }
});

// ---- 5. The rollsAhead cache across a month change; rollsBefore's available ------------------------
test('the same data a month later is worked out again (the first month not rolled moved)', async () => {
  // Last month $60 on Visa Demo in Hobbies, nothing rolled yet. This month $60 assigned; in two months $60 debit.
  const d = await reset({ txs: [tx('a', 'visa', 6000, P, 10, 'fun'), tx('b', 'chk', 6000, N2, 4, 'fun')], assigns: [['fun', M, 6000]] });
  const r = rowIn(d, N2, 'fun');
  // Now: last month's roll (pending) moves the $60, so this month's $60 is free and pays the debit.
  assert.equal(F.coverableOverspend(d, N2, r), 0);
  // Next month, same data (no write in between): autoRoll would roll only this month, whose $60 paid the
  // card debt, so nothing moves and the debit is to cover.
  const RealDate = Date, at = new RealDate(`${N1}-15T12:00:00Z`).getTime();
  globalThis.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [at])); } static now() { return at; } };
  try {
    assert.equal(ym(), N1);
    assert.equal(F.coverableOverspend(d, N2, r), 6000);
  } finally { globalThis.Date = RealDate; }
  assert.equal(F.coverableOverspend(d, N2, r), 0);
});

test('rollsBefore without an available reads it, never takes it as $0', async () => {
  const d = await reset({ txs: [tx('a', 'visa', 6000, M, 2, 'fun'), tx('c', 'chk', 6000, N2, 4, 'fun')], assigns: [['fun', N1, 3000]] });
  const r = rowIn(d, N2, 'fun');
  const want = F.rollsBefore(d, N2, 'fun', null, r.available);
  assert.equal(want.total, 6000);
  assert.deepEqual(F.rollsBefore(d, N2, 'fun'), want);
  assert.deepEqual(F.rollsBefore(d, N2, 'fun', null), want);
});

// ---- 6. "shortly" only for people whose app runs the roll ------------------------------------------
test('a pending roll: "shortly" for owners and members, who has to open the budget for the others', () => {
  const was = store.access.role;
  try {
    for (const role of [null, 'owner', 'member']) { store.access.role = role; assert.equal(F.rollWhenText('pending'), 'shortly', String(role)); }
    for (const role of ['spender', 'viewer']) {
      store.access.role = role;
      assert.equal(F.rollWhenText('pending'), 'when someone who can change everything opens the budget', role);
      assert.match(F.rollWhenPhrase({ pending: 3000, [N1]: 2000 }), /\$30\.00 when someone who can change everything opens the budget and \$20\.00 on /);
    }
  } finally { store.access.role = was; }
});

// ---- 7. The Cover all sheet for several categories ------------------------------------------------
class Node {
  constructor(type, name) { this.nodeType = type; this.localName = this.nodeName = name; this.childNodes = []; this.parentNode = null; this.attributes = {}; this.style = {}; this.listeners = {}; }
  get firstChild() { return this.childNodes[0] || null; }
  get nextSibling() { const s = this.parentNode?.childNodes; return s ? s[s.indexOf(this) + 1] || null : null; }
  insertBefore(n, ref) { n.parentNode?.removeChild(n); const i = ref ? this.childNodes.indexOf(ref) : -1; i < 0 ? this.childNodes.push(n) : this.childNodes.splice(i, 0, n); n.parentNode = this; return n; }
  appendChild(n) { return this.insertBefore(n, null); }
  removeChild(n) { this.childNodes.splice(this.childNodes.indexOf(n), 1); n.parentNode = null; return n; }
  remove() { this.parentNode?.removeChild(this); }
  setAttribute(k, v) { this.attributes[k] = String(v); }
  removeAttribute(k) { delete this.attributes[k]; }
  addEventListener(t, f) { this.listeners[t] = f; }
  removeEventListener(t) { delete this.listeners[t]; }
  get textContent() { return this.data ?? this.childNodes.map(c => c.textContent).join(''); }
}
async function renderSheet(props) {
  const doc = { createElement: n => new Node(1, n), createElementNS: (_, n) => new Node(1, n), createTextNode: t => Object.assign(new Node(3, '#text'), { data: String(t) }) };
  doc.body = new Node(1, 'body');
  globalThis.document = doc;
  const { h, render } = await import('preact');
  const { act } = await import('preact/test-utils');
  const { CoverSheet } = await import('../src/views/Cover.jsx');
  const root = new Node(1, 'div');
  await act(() => render(h(CoverSheet, { ui: { toast() {} }, onClose() {}, ...props }), root));
  const text = doc.body.textContent.replace(/ /g, ' ');
  await act(() => render(null, root));
  delete globalThis.document;
  return text;
}

test('Cover all for several categories lists what can be covered in each, matching its total', async () => {
  // Fictional Grocer: $40 on Visa Demo this month (rolls at its end), $10 debit next month. Hobbies: $20 debit next month.
  const d = await reset({ txs: [tx('a', 'visa', 4000, M, 3, 'groc'), tx('b', 'chk', 1000, N1, 3, 'groc'), tx('c', 'chk', 2000, N1, 4, 'fun')] });
  assert.equal(rowIn(d, N1, 'groc').available, -5000);
  const t = await renderSheet({ data: d, month: N1, ids: ['groc', 'fun'] });
  assert.match(t, /Cover \$30\.00 overspent/);
  assert.match(t, /Fictional Grocer -\$10\.00 · Hobbies -\$20\.00/);
  assert.doesNotMatch(t, /\$50\.00/);
});

// ---- 8. Cover notes only for covers still in effect -----------------------------------------------
test('a cover taken back by hand (assigned lowered) and made again is noted once', async () => {
  for (const kind of ['whole', 'cash part']) {
    let d = await reset({ txs: [tx('a', 'chk', 3000, M, 3, 'fun')], assigns: [['groc', M, 10000]], roll: false });
    const cover = async () => (kind === 'whole' ? F.coverFrom(d, M, ['fun'], 'groc', 3000, 'Covered', null)
      : F.coverFromMany(d, M, ['fun'], [{ src: 'groc', amount: 3000 }], 'Covered cash', { fun: 3000 }));
    assert.equal(await cover(), 3000);
    d = await load();
    assert.equal(F.coverNotes(d, M, 'fun').got.length, 1);
    await store.assign('fun', M, 0);   // taken back by hand
    d = await load();
    assert.deepEqual([F.coverNotes(d, M, 'fun').got.length, F.coverNotes(d, M, 'groc').gave.length], [0, 0], `${kind}: nothing in effect`);
    assert.equal(await cover(), 3000);
    d = await load();
    const n = F.coverNotes(d, M, 'fun');
    assert.deepEqual(n.got.map(x => [x.from, x.amount]), [['groc', 3000]], kind);
    assert.equal(F.coverNotes(d, M, 'groc').gave.length, 1, kind);
  }
});

// ---- 9. Spending this month: off-budget cards are with cash ---------------------------------------
test('Spending this month counts an off-budget card with cash or debit, as the Overspent block does', async () => {
  const d = await reset({ txs: [tx('a', 'off', 2000, M, 3, 'fun'), tx('b', 'visa', 1000, M, 4, 'fun'), tx('c', 'chk', 500, M, 5, 'fun')], roll: false });
  const p = F.spendSplit(d, M, 'fun');
  assert.deepEqual({ card: p.card, cash: p.cash, cards: p.cards.map(x => x.id), offCard: p.offCard }, { card: 1000, cash: 2500, cards: ['visa'], offCard: true });
  assert.equal(F.spendSplit(await reset({ txs: [tx('b', 'visa', 1000, M, 4, 'fun')], roll: false }), M, 'fun').offCard, false);
  const src = readFileSync(new URL('../src/views/Budget.jsx', import.meta.url), 'utf8');
  const pw = src.slice(src.indexOf('function PaidWith('), src.indexOf('function MoveSheet('));
  assert.match(pw, /\{p\.offCard \? 'Cash, debit or off-budget card' : 'Cash or debit'\}/);
});

// ---- 10. Money left over after a pending roll ------------------------------------------------------
test('the category sheet says what a roll will leave unused in a later month', async () => {
  // This month $60 on Visa Demo in Hobbies; next month $60 assigned by hand and $20 debit.
  let d = await reset({ txs: [tx('a', 'visa', 6000, M, 3, 'fun'), tx('b', 'chk', 2000, N1, 4, 'fun')], assigns: [['fun', N1, 6000]], prefs: { rolled_through: P } });
  const mon = m => new Date(m + '-15').toLocaleString(undefined, { month: 'long' });
  assert.deepEqual(F.rollLeftover(d, N1, 'fun'), { leftover: 4000, lead: `${mon(M)}'s $60.00 left on Visa Demo moves to`, when: `on ${lastDayText(M)}`, tail: ', so $40.00 assigned here will be left over.' });
  // Not for this month, the payoff category, or with rolling off; and not when nothing is left over.
  assert.equal(F.rollLeftover(d, M, 'fun'), null);
  assert.equal(F.rollLeftover(d, N1, 'pay'), null);
  assert.equal(F.rollLeftover({ ...d, prefs: { ...d.prefs, roll_card_overspending: '0' } }, N1, 'fun'), null);
  d = await reset({ txs: [tx('a', 'visa', 6000, M, 3, 'fun'), tx('b', 'chk', 2000, N1, 4, 'fun')], prefs: { rolled_through: P } });
  assert.equal(F.rollLeftover(d, N1, 'fun'), null, 'nothing assigned: nothing left over');
  // Last month's roll still to run: "shortly"; positive now too: only the difference.
  d = await reset({ txs: [tx('a', 'visa', 6000, P, 3, 'fun'), tx('b', 'chk', 2000, N1, 4, 'fun')], assigns: [['fun', N1, 9000]], prefs: { rolled_through: addMonths(M, -2) } });
  assert.equal(rowIn(d, N1, 'fun').available, 1000);
  assert.deepEqual(F.rollLeftover(d, N1, 'fun'), { leftover: 6000, lead: `${mon(P)}'s $60.00 left on Visa Demo moves to`, when: 'shortly', tail: ', so $60.00 assigned here will be left over.' });
  // The sheet: one quiet line, amounts in .money (blurred by Hide balances, still read out), the icon hidden.
  const src = readFileSync(new URL('../src/views/Budget.jsx', import.meta.url), 'utf8');
  const fn = src.slice(src.indexOf('function LeftoverNote('), src.indexOf('function PaidWith('));
  assert.match(fn, /<div class="head leftover">\{moneyText\(l\.lead\)\} \{pIcon && <span aria-hidden="true">\{pIcon\}\{'\\u00a0'\}<\/span>\}\{payoff\?\.name\} \{moneyText\(l\.when\)\}\{moneyText\(l\.tail\)\}<\/div>/);
  assert.match(src, /<LeftoverNote data=\{data\} month=\{month\} c=\{c\} \/>/);
});
