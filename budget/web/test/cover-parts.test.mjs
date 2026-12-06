// Covering one part of a category's overspending (the category sheet's "Overspent" block): the cash or
// debit part, or one credit card's part. On the real store.js and Dexie over an in-memory IndexedDB
// (fake-indexeddb), so Undo is the app's own. Checks the split with rolling on and off, that a cash cover
// leaves exactly the card part, that a card cover pays only that card, Undo, the month-end roll after a
// card cover, and that old covers entries (no part) read as before. In a later month with rolling on, "Cover all" (and the
// Cover sheet for whole categories, rendered) leaves out card debt that rolls before it, and Money check counts
// only what can be covered (overspentToFix). Fictional data only.
// Run from budget/web:  node --test test/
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
  'platform.js': `export const budgetId = () => 'main'; export const budgetDbName = () => 'budget-cover-parts-test';
    export const isLocal = () => false; export const isNative = false; export const haptic = () => {};
    export const apiFetch = async () => { throw new Error('offline'); }; export const webServerBudget = () => null; export const switchBudget = async () => {};`,
};
// For rendering the Cover sheet: main.jsx (the whole app) and Info.jsx (help pop-ups) stubbed, and
// .jsx compiled with the project's esbuild.
stubs['main.jsx'] = 'export const useModal = () => {}; export const nav = () => {};';
stubs['Info.jsx'] = 'export const Help = () => null;';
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
const { ym, monthView, overspendLedger } = await import('../src/budget.js');
const F = await import('../src/features.js');

const M = ym();
// Groceries: $600 assigned. $600 debit, then $25 on Visa, $40 debit, and (with two cards) $40 on the
// Store card: the newest purchases are what's short. So $40 cash and $25 Visa, plus $40 Store card.
async function setup({ roll = true, twoCards = false, prefs = {}, extra = [] } = {}) {
  const { db } = store;
  extraTxs = extra;
  for (const t of ['budget_months', 'household_prefs', 'history', 'outbox']) await db[t].clear();
  await store.assign('groc', M, 60000);
  await store.assign('fun', M, 20000);
  if (roll) { await store.setPref('roll_card_overspending', '1'); await store.setPref('payoff_category_id', 'pay'); }
  for (const [k, v] of Object.entries(prefs)) await store.setPref(k, v);
  await db.history.clear(); await db.outbox.clear();
  return load(twoCards);
}
let cards2 = false;
let extraTxs = [];   // purchases added by a test (next month's), kept across reloads
async function load(twoCards = cards2) {
  cards2 = twoCards;
  const { db } = store;
  const txs = [
    { id: 'in', account_id: 'chk', amount: 300000, date: M + '-01', category_id: null },
    { id: 't1', account_id: 'chk', amount: -60000, date: M + '-01', category_id: 'groc' },
    { id: 't2', account_id: 'visa', amount: -2500, date: M + '-02', category_id: 'groc' },
    { id: 't3', account_id: 'chk', amount: -4000, date: M + '-03', category_id: 'groc' },
  ];
  if (twoCards) txs.push({ id: 't4', account_id: 'store', amount: -4000, date: M + '-04', category_id: 'groc' });
  txs.push(...extraTxs);
  return {
    accounts: [
      { id: 'chk', name: 'Checking', type: 'checking', on_budget: 1, sort: 0 },
      { id: 'visa', name: 'Visa', type: 'credit', on_budget: 1, sort: 1 },
      { id: 'store', name: 'Store card', type: 'credit', on_budget: 1, sort: 2 },
    ],
    groups: [{ id: 'g', name: 'Everyday', sort: 0 }],
    categories: [['groc', 'Groceries'], ['fun', 'Hobbies'], ['pay', 'Card payoff']].map(([id, name], i) => ({ id, group_id: 'g', name, sort: i, target: 0 })),
    months: (await db.budget_months.toArray()).filter(r => !r.deleted),
    txs, scheduled: [], rules: [],
    prefs: Object.fromEntries((await db.household_prefs.toArray()).filter(r => !r.deleted).map(r => [r.id, r.value])),
  };
}
const row = (data, id = 'groc') => monthView(data, M).groups.flatMap(g => g.rows).find(r => r.id === id);
const ledger = data => { const { card, cash, byCard } = overspendLedger(data, M, 'groc', row(data).available); return { card, cash, byCard }; };
const pref = async k => { const r = await store.db.household_prefs.get(k); return r && !r.deleted ? JSON.parse(r.value) : null; };
const strip = l => l.map(({ date, ...x }) => x);
// What the sheet passes for one part: caps from the ledger, and the card for a card's part.
const coverPart = async (data, part, src = 'rta') => {
  const l = overspendLedger(data, M, 'groc', row(data).available);
  const card = part.card || null, cap = card ? l.byCard[card] : l.cash;
  return F.coverFromMany(data, M, ['groc'], [{ src, amount: cap }], 'Covered a part of Groceries', { groc: cap }, { card });
};

for (const roll of [true, false]) {
  const on = roll ? 'on' : 'off';
  test(`the split shows with rolling ${on}: $40 cash, $25 on Visa`, async () => {
    const data = await setup({ roll });
    assert.equal(row(data).available, -6500);
    assert.deepEqual(ledger(data), { card: 2500, cash: 4000, byCard: { visa: 2500 } });
    // The Cover sheet's own All/Cash choice still follows the setting (unchanged).
    assert.equal(F.cardPartOfOverspend(data, M, row(data)), roll ? 2500 : 0);
  });

  test(`cover cash with rolling ${on} leaves exactly the card part`, async () => {
    const data = await setup({ roll });
    assert.equal(await coverPart(data, 'cash'), 4000);
    const after = await load();
    assert.equal(row(after).available, -2500);
    assert.deepEqual(ledger(after), { card: 2500, cash: 0, byCard: { visa: 2500 } });
    assert.deepEqual(strip(await pref('covers:' + M)), [{ to: 'groc', from: 'rta', amount: 4000, part: 'cash', assignedAfter: 64000 }]);
  });
}

test('cover one card when cash and two cards are owed: the cash and the other card are untouched', async () => {
  const data = await setup({ twoCards: true });
  assert.deepEqual(ledger(data), { card: 6500, cash: 4000, byCard: { visa: 2500, store: 4000 } });
  // The Store card (the newest purchase: ordinary money would have paid the older Visa and cash first),
  // taken from another category, as the sheet's free-money rows do.
  assert.equal(await coverPart(data, { card: 'store' }, 'fun'), 4000);
  const after = await load();
  assert.equal(row(after).available, -6500);
  assert.equal(row(after, 'fun').assigned, 16000);
  assert.deepEqual(ledger(after), { card: 2500, cash: 4000, byCard: { visa: 2500 } });
  assert.deepEqual(strip(await pref('covers:' + M)), [{ to: 'groc', from: 'fun', amount: 4000, part: 'card', acct: 'store', assignedAfter: 64000 }]);
  // Visa's part next: only the cash is left.
  await coverPart(after, { card: 'visa' });
  assert.deepEqual(ledger(await load()), { card: 0, cash: 4000, byCard: {} });
});

test('the same with rolling off: a card cover pays that card only', async () => {
  const data = await setup({ roll: false, twoCards: true });
  await coverPart(data, { card: 'store' });
  assert.deepEqual(ledger(await load()), { card: 2500, cash: 4000, byCard: { visa: 2500 } });
  // And with only cash and one card owed, covering the card leaves exactly the cash.
  await coverPart(await setup({ roll: false }), { card: 'visa' });
  assert.deepEqual(ledger(await load()), { card: 0, cash: 4000, byCard: {} });
});

test('Undo puts a card cover back: the assignment, the log and the split', async () => {
  const data = await setup({ twoCards: true });
  const before = ledger(data);
  await coverPart(data, { card: 'store' }, 'fun');
  assert.deepEqual(ledger(await load()), { card: 2500, cash: 4000, byCard: { visa: 2500 } });
  const batches = await store.historyList();
  assert.equal(batches.length, 1);
  await store.undoBatch(batches[0].batch);
  const after = await load();
  assert.equal(row(after).assigned, 60000);
  assert.equal(row(after, 'fun').assigned, 20000);
  assert.equal(await pref('covers:' + M), null);
  assert.deepEqual(ledger(after), before);
});

test('the month-end roll after a card cover rolls only what is left on the cards', async () => {
  const data = await setup({ twoCards: true });
  assert.deepEqual(F.rollMoves(data, M, 'pay').map(x => [x.id, x.amount]), [['groc', 6500]]);
  await coverPart(data, { card: 'store' });
  const after = await load();
  assert.deepEqual(F.rollMoves(after, M, 'pay').map(x => [x.id, x.amount]), [['groc', 2500]]);
  // After a cash cover too, the roll still takes only Visa's $25, which is all that's left.
  await coverPart(after, 'cash');
  const both = await load();
  assert.deepEqual(F.rollMoves(both, M, 'pay').map(x => [x.id, x.amount]), [['groc', 2500]]);
  assert.equal(row(both).available, -2500);
});

test('a card cover counts only as far as it is still assigned', async () => {
  const data = await setup({ twoCards: true });
  await coverPart(data, { card: 'store' });
  // Assigned lowered by $10 by hand: $10 of the Store card cover is taken back, onto the Store card.
  await store.assign('groc', M, 63000);
  assert.deepEqual(ledger(await load()), { card: 3500, cash: 4000, byCard: { visa: 2500, store: 1000 } });
});

// Cover a part, put the assignment back by hand ($600), cover the same part again: both covers sit on
// the same $600-$640 of assigned, so they count once ($40), not twice.
for (const part of [{ card: 'store' }, 'cash']) {
  test(`covering the ${part.card ? 'Store card' : 'cash'} part again after the assignment was put back counts once`, async () => {
    const data = await setup({ twoCards: true });
    const before = ledger(data);
    await coverPart(data, part);
    await store.assign('groc', M, 60000);
    let d = await load();
    assert.deepEqual(ledger(d), before, 'the first cover is taken back');
    await coverPart(d, part);
    d = await load();
    const log = strip(await pref('covers:' + M));
    assert.deepEqual(log.map(x => x.assignedAfter), [64000, 64000]);
    assert.equal(row(d).available, -6500);
    assert.deepEqual(ledger(d), part.card ? { card: 2500, cash: 4000, byCard: { visa: 2500 } } : { card: 6500, cash: 0, byCard: { visa: 2500, store: 4000 } });
    // Lowering the assignment takes the newest cover back first, and only the band still in place counts.
    await store.assign('groc', M, 63000);
    assert.deepEqual(ledger(await load()), part.card ? { card: 3500, cash: 4000, byCard: { visa: 2500, store: 1000 } } : { card: 6500, cash: 1000, byCard: { visa: 2500, store: 4000 } });
  });
}

test('an old covers entry without a part reads as before: ordinary assigned money', async () => {
  // $25 covered before parts existed: it is just $25 more assigned, which pays the oldest purchases first.
  const plain = await setup({ twoCards: true });
  await store.assign('groc', M, 62500);
  const asAssigned = ledger(await load());
  assert.deepEqual(asAssigned, { card: 4000, cash: 4000, byCard: { store: 4000 } });
  await setup({ twoCards: true, prefs: { ['covers:' + M]: JSON.stringify([{ to: 'groc', from: 'rta', amount: 2500, date: M + '-05' }]) } });
  await store.assign('groc', M, 62500);
  assert.deepEqual(ledger(await load()), asAssigned);
  // A card entry with no account, or a part this version doesn't know, is ordinary money too.
  for (const odd of [{ part: 'card' }, { part: 'later', acct: 'store' }]) {
    await setup({ twoCards: true, prefs: { ['covers:' + M]: JSON.stringify([{ to: 'groc', from: 'rta', amount: 2500, date: M + '-05', ...odd, assignedAfter: 62500 }]) } });
    await store.assign('groc', M, 62500);
    assert.deepEqual(ledger(await load()), asAssigned, JSON.stringify(odd));
  }
  void plain;
});

// The block's layout with large text (the phone's text zoom reaches the WebView as bigger text, not
// bigger em/px lengths): each row wraps by content, so the Cover button drops under its text instead of
// squeezing it. The layout itself was checked in headless Chromium at 1.0, 1.5 and 2.0.
test('the Overspent block wraps with large text, and Spending this month uses the card violet', () => {
  const css = readFileSync(new URL('../src/app.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = sel => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(m => m[1].split(',').some(s => s.trim() === sel)).map(m => m[2]).join(';');
  assert.match(rules('.osplit .orow'), /flex-wrap:\s*wrap/);
  assert.match(rules('.osplit .orow > .col'), /flex:\s*1 1 calc\(11em \* var\(--tz, 1\)\)/, 'the text basis follows the text zoom');
  assert.match(rules('.osplit .orow > .col'), /min-width:\s*0/);
  assert.match(rules('.osplit .orow button'), /max-width:\s*100%/);
  assert.match(rules('.osplit .orow button'), /min-height:\s*48px/, 'touch target');
  assert.match(rules('.osplit .oh'), /flex-wrap:\s*wrap/);
  assert.match(rules('.paidwith .pwcard'), /background:\s*var\(--credit\)/);
  assert.doesNotMatch(rules('.paidwith .pwdot.pwcard'), /amber/);
  const b = readFileSync(new URL('../src/views/Budget.jsx', import.meta.url), 'utf8');
  assert.match(b, /<span class="pwnote">Spending this month<\/span>/);
  // Not .card or .cash: .card is the app's column card (it turned a row into a column).
  assert.match(b, /<div class="orow ocash">/);
  assert.match(b, /<div class="orow ocard" key=/);
});

test("a card cover in a later month pays that month's purchases on the card, not debt carried from before", async () => {
  const { addMonths } = await import('../src/budget.js');
  const N = addMonths(M, 1);
  const data = await setup({ twoCards: false });
  data.txs = [...data.txs, { id: 't5', account_id: 'visa', amount: -1500, date: N + '-05', category_id: 'groc' }];
  const av = m => monthView(data, m).groups.flatMap(g => g.rows).find(r => r.id === 'groc').available;
  assert.equal(av(N), -8000);
  // $15 covered on Visa in the later month (assigned 0 -> 15): this month's $25 on Visa is left, to roll at its end.
  data.months = [...data.months, { category_id: 'groc', month: N, assigned: 1500, deleted: 0 }];
  data.prefs = { ...data.prefs, ['covers:' + N]: JSON.stringify([{ to: 'groc', from: 'rta', amount: 1500, part: 'card', acct: 'visa', assignedAfter: 1500 }]) };
  const l = overspendLedger(data, N, 'groc', av(N));
  assert.deepEqual(l.byCard, { visa: 2500 });
  assert.deepEqual(l.pieces.filter(p => p.card).map(p => [p.month, p.amount]), [[M, 2500]]);
});

// ---- "Cover all" in a later month leaves out card debt that rolls before it ------------------------
// QA's repro (v1.74.8): rolling on, next month's Groceries is $145 overspent: this month's $40 cash,
// $25 on Visa and $40 on the Store card carried in, plus next month's own $30 on Visa and $10 debit.
// This month's card debt ($65) rolls to Card payoff at the end of this month, so covering it next month
// as well would set it aside twice.
const { addMonths } = await import('../src/budget.js');
const N = addMonths(M, 1);
const nextTxs = () => [
  { id: 'n1', account_id: 'visa', amount: -3000, date: N + '-03', category_id: 'groc' },
  { id: 'n2', account_id: 'chk', amount: -1000, date: N + '-04', category_id: 'groc' },
];
const rowIn = (data, m, id = 'groc') => monthView(data, m).groups.flatMap(g => g.rows).find(r => r.id === id);

test('next month, rolling on: Cover all covers all but the card debt that rolls this month end, and nothing is set aside twice', async () => {
  let d = await setup({ twoCards: true, extra: nextTxs() });
  const r = rowIn(d, N);
  assert.equal(r.available, -14500);
  const early = F.rollsBefore(d, N, 'groc', null, r.available);
  assert.equal(early.total, 6500);
  assert.deepEqual(early.byMonth, { [M]: 6500 });
  assert.deepEqual(early.byCard, { visa: { [M]: 2500 }, store: { [M]: 4000 } });
  assert.equal(F.coverableOverspend(d, N, r), 8000);
  const rta = monthView(d, N).ready_to_assign;
  // The sheet asks for what it shows ($80); asking for all $145 (an older caller) is capped the same way.
  assert.equal(await F.coverFrom(d, N, ['groc'], 'rta', 14500, 'Covered all of Groceries', null), 8000);
  d = await load();
  assert.equal(rowIn(d, N).available, -6500, 'only the debt that rolls this month end is left');
  assert.equal(monthView(d, N).ready_to_assign, rta - 8000);
  // Capped, so logged as part 'here': it pays next month's cash and card parts, not the debt that rolls.
  assert.deepEqual(strip(await pref('covers:' + N)), [{ to: 'groc', from: 'rta', amount: 8000, part: 'here', assignedAfter: 8000 }]);
  // This month's roll: $65 moves to Card payoff, and next month's Groceries is then exactly 0.
  const { plan, after } = F.planRoll(d, M, M, 'pay');
  assert.equal(plan[0].total, 6500);
  assert.equal(rowIn(after, N).available, 0);
  assert.equal(monthView(after, N).ready_to_assign, rta - 8000, 'Ready to assign reduced once');
});

test('next month with only card debt that rolls before it: nothing to cover, nothing written', async () => {
  let d = await setup({ twoCards: true });
  await coverPart(d, 'cash');   // this month's cash part covered: only $65 on cards is left, to roll
  d = await load();
  const r = rowIn(d, N);
  assert.equal(r.available, -6500);
  assert.equal(F.coverableOverspend(d, N, r), 0);
  await store.db.history.clear();
  assert.equal(await F.coverFrom(d, N, ['groc'], 'rta', 6500, 'Covered all of Groceries', null), 0);
  d = await load();
  assert.equal(rowIn(d, N).assigned, 0);
  assert.equal(await pref('covers:' + N), null);
});

test('this month (and rolling off next month): Cover all covers it all, as before', async () => {
  // This month, rolling on: the whole $105, no part.
  let d = await setup({ twoCards: true });
  assert.equal(F.rollsBefore(d, M, 'groc', null, row(d).available).total, 0);
  assert.equal(await F.coverFrom(d, M, ['groc'], 'rta', 10500, 'Covered all of Groceries', null), 10500);
  d = await load();
  assert.equal(row(d).available, 0);
  assert.deepEqual(strip(await pref('covers:' + M)), [{ to: 'groc', from: 'rta', amount: 10500, assignedAfter: 70500 }]);
  // Next month with rolling off: nothing rolls, so all $145 is covered there.
  d = await setup({ roll: false, twoCards: true, extra: nextTxs() });
  assert.equal(rowIn(d, N).available, -14500);
  assert.equal(F.coverableOverspend(d, N, rowIn(d, N)), 14500);
  assert.equal(await F.coverFrom(d, N, ['groc'], 'rta', 14500, 'Covered all of Groceries', null), 14500);
  d = await load();
  assert.equal(rowIn(d, N).available, 0);
  assert.deepEqual(strip(await pref('covers:' + N)), [{ to: 'groc', from: 'rta', amount: 14500, assignedAfter: 14500 }]);
});

test("part covers keep their logging: a capped cash or card cover still writes its part", async () => {
  let d = await setup({ twoCards: true, extra: nextTxs() });
  const l = overspendLedger(d, N, 'groc', rowIn(d, N).available);
  await F.coverFromMany(d, N, ['groc'], [{ src: 'rta', amount: l.cash }], 'cash', { groc: l.cash });
  d = await load();
  await F.coverFromMany(d, N, ['groc'], [{ src: 'rta', amount: 3000 }], 'visa', { groc: 3000 }, { card: 'visa' });
  assert.deepEqual(strip(await pref('covers:' + N)).map(x => [x.part, x.acct, x.amount]), [['cash', undefined, 5000], ['card', 'visa', 3000]]);
});

// The block: "Cover all" only with two or more coverable parts, for what they come to.
test('the Overspent block: Cover all only for 2+ coverable parts, for their total', () => {
  const b = readFileSync(new URL('../src/views/Budget.jsx', import.meta.url), 'utf8');
  const blk = b.slice(b.indexOf('function Overspent('), b.indexOf('function PaidWith('));
  assert.match(blk, /const early = rollsBefore\(data, month, c\.id, null, c\.available\);/, 'the same rule as the Cover sheet');
  assert.match(blk, /const o = coverableLedger\(data, month, c\.id, c\.available\);/, 'its parts: what can be covered here');
  assert.match(blk, /const nCover = \(o\.cash > 0 \? 1 : 0\) \+ coverable\.length;/);
  const btn = blk.slice(blk.indexOf('{nCover > 1 && <button class="link"'));
  assert.ok(btn.length < blk.length, 'Cover all shows only for 2+ coverable parts');
  assert.ok(btn.includes('aria-label={`Cover all ${fmt(allAmount)}`}>Cover all <span class="money">{fmt(allAmount)}</span>'), 'for their total');
  assert.match(blk, /const allAmount = o\.cash \+ coverable\.reduce\(\(t, k\) => t \+ k\.here, 0\);/);
  assert.doesNotMatch(blk, /rollsIn/, 'no second copy of the rule');
});

// ---- The Cover sheet, rendered (real Preact into a tiny fake DOM) -----------------------------------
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
const lastDayText = m => { const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y, mo, 0)).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' }); };

test('the Cover sheet for next month says what it leaves out, and covers only the rest', async () => {
  const d = await setup({ twoCards: true, extra: nextTxs() });
  const t = await renderSheet({ data: d, month: N, ids: ['groc'] });
  assert.match(t, /Cover \$80\.00 overspent/);
  assert.ok(new RegExp(`\\$65\\.00 on cards moves to (\\S+ )?Card payoff on ${lastDayText(M)}, so it isn't covered here\\.`).test(t), t);
  assert.match(t, /All \$80\.00/, 'the All choice is the coverable amount');
  assert.match(t, /\$30\.00 of it was on a credit card/, "only next month's own card part");
  assert.match(t, /Cover \$80\.00/);
  // This month: as before, no such line.
  const cur = await renderSheet({ data: d, month: M, ids: ['groc'] });
  assert.match(cur, /Cover \$105\.00 overspent/);
  assert.doesNotMatch(cur, /isn't covered here/);
});

test('the Cover sheet with only rolling card debt covers $0 and says so', async () => {
  let d = await setup({ twoCards: true });
  await coverPart(d, 'cash');
  d = await load();
  const t = await renderSheet({ data: d, month: N, ids: ['groc'] });
  assert.match(t, /Nothing to cover here/);
  assert.ok(new RegExp(`\\$65\\.00 on cards moves to (\\S+ )?Card payoff on ${lastDayText(M)}, so it isn't covered here\\.`).test(t), t);
  assert.match(t, /OK, leave it/);
  assert.doesNotMatch(t, /Ready to assign|Where should the money come from/);
});

// ---- Money check in a later month: only what can be covered there is "to fix" ----------------------
// overspentToFix splits moneyCheck's overspent categories: fix (count, total, per-row amount and "Cover
// all" use coverableOverspend) and rolling (all card debt that moves to Card payoff before that month).
const toFix = (d, m) => F.overspentToFix(d, m, F.moneyCheck(d, m).overspent);
const brief = ot => ({
  fix: ot.fix.map(x => [x.r.id, x.amount, x.early.total]), total: ot.total,
  rolling: ot.rolling.map(x => [x.r.id, x.early.total]), rolls: ot.rolls,
});

test('Money check next month, rolling on: Groceries is to fix for $80, with $65 noted as moving at this month end', async () => {
  const d = await setup({ twoCards: true, extra: nextTxs() });
  assert.deepEqual(F.moneyCheck(d, N).overspent.map(r => r.id), ['groc']);
  const ot = toFix(d, N);
  assert.deepEqual(brief(ot), { fix: [['groc', 8000, 6500]], total: 8000, rolling: [], rolls: { total: 0, byWhen: {} } });
  assert.deepEqual(ot.fix[0].early.byWhen, { [M]: 6500 }, "this month's roll has run (or isn't due): on its last day");
});

test('Money check next month: overspending that is all rolling card debt is not to fix, and covering everything leaves only that', async () => {
  // Only this month's card debt is left: nothing to fix next month.
  let d = await setup({ twoCards: true });
  await coverPart(d, 'cash');
  d = await load();
  assert.deepEqual(brief(toFix(d, N)), { fix: [], total: 0, rolling: [['groc', 6500]], rolls: { total: 6500, byWhen: { [M]: 6500 } } });
  // The repro: cover all that's coverable next month, then nothing is left to fix, only the rolling note.
  d = await setup({ twoCards: true, extra: nextTxs() });
  const ot = toFix(d, N);
  assert.equal(await F.coverFrom(d, N, ot.fix.map(x => x.r.id), 'rta', ot.total, 'Covered all overspending', null), 8000);
  d = await load();
  assert.deepEqual(brief(toFix(d, N)), { fix: [], total: 0, rolling: [['groc', 6500]], rolls: { total: 6500, byWhen: { [M]: 6500 } } });
});

test('Money check this month, and next month with rolling off: everything is to fix at its full amount, as before', async () => {
  for (const [roll, m, full] of [[true, M, 10500], [false, M, 10500], [false, N, 14500]]) {
    const d = await setup({ roll, twoCards: true, extra: nextTxs() });
    const over = F.moneyCheck(d, m).overspent;
    const ot = F.overspentToFix(d, m, over);
    assert.deepEqual(ot.fix.map(x => x.r), over, `${m} rolling ${roll}: the same rows, in order`);
    assert.deepEqual(brief(ot), { fix: [['groc', full, 0]], total: full, rolling: [], rolls: { total: 0, byWhen: {} } });
    assert.equal(ot.total, -over.reduce((s, r) => s + r.available, 0), 'the total Money check showed before');
  }
});

// D2: card debt from a month that has ended moves when its roll runs (autoRoll, as soon as the Budget
// screen opens), not at the end of this month. Hobbies: $15 on Visa last month, nothing assigned since.
test("card debt from an ended month whose roll hasn't run moves to Card payoff shortly", async () => {
  const P = addMonths(M, -1);
  const lastMonth = [{ id: 'p1', account_id: 'visa', amount: -1500, date: P + '-10', category_id: 'fun' }];
  for (const [through, when] of [[null, 'pending'], [addMonths(M, -2), 'pending'], [P, M]]) {
    await setup({ extra: lastMonth, prefs: through ? { rolled_through: through } : {} });
    await store.assign('fun', M, 0);
    const d = await load();
    const r = rowIn(d, N, 'fun');
    assert.equal(r.available, -1500);
    const e = F.rollsBefore(d, N, 'fun', null, r.available);
    assert.deepEqual([e.total, e.byMonth, e.byWhen, e.whenByCard], [1500, { [M]: 1500 }, { [when]: 1500 }, { visa: { [when]: 1500 } }], `rolled through ${through}`);
    assert.equal(F.coverableOverspend(d, N, r), 0, 'what can be covered is unchanged');
    const t = await renderSheet({ data: d, month: N, ids: ['fun'] });
    const said = when === 'pending' ? 'shortly' : `on ${lastDayText(M)}`;
    assert.ok(new RegExp(`\\$15\\.00 on cards moves to (\\S+ )?Card payoff ${said}, so it isn't covered here\\.`).test(t), t);
  }
  assert.equal(F.rollWhenText('pending'), 'shortly');
  assert.equal(F.rollWhenPhrase({ [M]: 3500, pending: 1500 }), `($15.00 shortly and $35.00 on ${lastDayText(M).replace(' ', '\u00a0')})`);
});

// The Money check block draws its count, total, rows and "Cover all" from overspentToFix.
test('Money check on the Budget screen uses what can be covered', () => {
  const b = readFileSync(new URL('../src/views/Budget.jsx', import.meta.url), 'utf8');
  const blk = b.slice(b.indexOf('{/* 5. Money check */}'), b.indexOf('{staleTips(data).length > 0'));
  assert.doesNotMatch(blk, /mc\.overspent/, 'nothing counts the full overspending');
  assert.match(blk, /\$\{ot\.fix\.length \+ mc\.uncategorized\.length/, 'the "to fix" pill');
  assert.match(blk, /\{ot\.fix\.length\} overspent · <span class="money">\{fmt\(-ot\.total\)\}<\/span>/);
  assert.match(blk, /<span class="money neg" style="font-weight:600">\{fmt\(-amount\)\}<\/span>/);
  assert.match(blk, /\{ot\.fix\.length > 1 && !closed && \(\s*<button class="primary" style="margin-top:6px" onClick=\{\(\) => setCovering\(\{ month, ids: ot\.fix\.map\(x => x\.r\.id\) \}\)\}>Cover all · <span class="money">\{fmt\(ot\.total\)\}<\/span>/);
  // The rolling note: no Cover button.
  const roll = blk.slice(blk.indexOf('{ot.rolls.total > 0 && ('));
  assert.ok(roll.length < blk.length);
  assert.doesNotMatch(roll, /Cover/);
});

// ---- A capped whole-category cover (part 'here') mixed with part covers --------------------------
// QA (v1.74.8 + Money check): a part cover from the category block, then Money check's Cover for what
// it says is left. The capped cover is logged as part 'here' so the ledger pays cash, then next month's
// own card pieces, and leaves this month's card debt for its roll: nothing is set aside twice.
const afterRoll = d => F.planRoll(d, M, M, 'pay').after;
const doneNext = { fix: [], total: 0, rolling: [['groc', 6500]], rolls: { total: 6500, byWhen: { [M]: 6500 } } };

test("card-part cover, then Money check's row Cover: nothing left to fix, $65 rolls, then Groceries is 0", async () => {
  let d = await setup({ twoCards: true, extra: nextTxs() });
  await F.coverFromMany(d, N, ['groc'], [{ src: 'rta', amount: 3000 }], 'Covered a part of Groceries', { groc: 3000 }, { card: 'visa' });
  d = await load();
  assert.deepEqual(brief(toFix(d, N)), { fix: [['groc', 5000, 6500]], total: 5000, rolling: [], rolls: { total: 0, byWhen: {} } });
  assert.equal(await F.coverFrom(d, N, ['groc'], 'rta', 5000, 'Covered Groceries', null), 5000);
  d = await load();
  assert.deepEqual(strip(await pref('covers:' + N)).map(x => [x.part, x.amount, x.assignedAfter]), [['card', 3000, 3000], ['here', 5000, 8000]]);
  assert.deepEqual(brief(toFix(d, N)), doneNext);
  const l = overspendLedger(d, N, 'groc', rowIn(d, N).available);
  assert.deepEqual(l.pieces.map(p => [p.acct, p.month, p.amount]), [['visa', M, 2500], ['store', M, 4000]], "only this month's card debt is left");
  assert.equal(rowIn(afterRoll(d), N).available, 0);
});

test("cash-part cover, then Money check's row Cover: nothing left to fix, then Groceries is 0 after the roll", async () => {
  let d = await setup({ twoCards: true, extra: nextTxs() });
  const l0 = overspendLedger(d, N, 'groc', rowIn(d, N).available);
  assert.equal(l0.cash, 5000);
  await F.coverFromMany(d, N, ['groc'], [{ src: 'rta', amount: 5000 }], 'cash', { groc: 5000 });
  d = await load();
  assert.deepEqual(brief(toFix(d, N)), { fix: [['groc', 3000, 6500]], total: 3000, rolling: [], rolls: { total: 0, byWhen: {} } });
  assert.equal(await F.coverFrom(d, N, ['groc'], 'rta', 3000, 'Covered Groceries', null), 3000);
  d = await load();
  assert.deepEqual(strip(await pref('covers:' + N)).map(x => [x.part, x.amount]), [['cash', 5000], ['here', 3000]]);
  assert.deepEqual(brief(toFix(d, N)), doneNext);
  assert.equal(rowIn(afterRoll(d), N).available, 0);
});

test('card cover, then Cover all across several categories: each is covered once, nothing left after the roll', async () => {
  // Hobbies: $215 on Visa this month against $200 ($15 rolls at its end), and $20 debit next month.
  const extra = [...nextTxs(),
    { id: 'h1', account_id: 'visa', amount: -21500, date: M + '-06', category_id: 'fun' },
    { id: 'h2', account_id: 'chk', amount: -2000, date: N + '-02', category_id: 'fun' }];
  let d = await setup({ twoCards: true, extra });
  assert.deepEqual(brief(toFix(d, N)).fix, [['groc', 8000, 6500], ['fun', 2000, 1500]]);
  await F.coverFromMany(d, N, ['groc'], [{ src: 'rta', amount: 3000 }], 'visa', { groc: 3000 }, { card: 'visa' });
  d = await load();
  const ot = toFix(d, N);
  assert.equal(ot.total, 7000);
  const rta = monthView(d, N).ready_to_assign;
  assert.equal(await F.coverFrom(d, N, ot.fix.map(x => x.r.id), 'rta', ot.total, 'Covered all overspending', null), 7000);
  d = await load();
  assert.equal(monthView(d, N).ready_to_assign, rta - 7000);
  assert.deepEqual(brief(toFix(d, N)), { fix: [], total: 0, rolling: [['groc', 6500], ['fun', 1500]], rolls: { total: 8000, byWhen: { [M]: 8000 } } });
  const after = afterRoll(d);
  assert.equal(rowIn(after, N).available, 0);
  assert.equal(rowIn(after, N, 'fun').available, 0);
});

test('Cover all from several sources (coverFromMany, no caps) after a card cover: each source logged as here, nothing set aside twice', async () => {
  let d = await setup({ twoCards: true, extra: nextTxs() });
  await store.assign('fun', N, 2000);   // Hobbies has $20 next month to give
  d = await load();
  await F.coverFromMany(d, N, ['groc'], [{ src: 'rta', amount: 3000 }], 'visa', { groc: 3000 }, { card: 'visa' });
  d = await load();
  assert.equal(await F.coverFromMany(d, N, ['groc'], [{ src: 'fun', amount: 2000 }, { src: 'rta', amount: 3000 }], 'Covered Groceries'), 5000);
  d = await load();
  assert.deepEqual(strip(await pref('covers:' + N)).map(x => [x.from, x.part, x.amount, x.assignedAfter]), [['rta', 'card', 3000, 3000], ['fun', 'here', 2000, 5000], ['rta', 'here', 3000, 8000]]);
  assert.equal(rowIn(d, N, 'fun').assigned, 0);
  assert.deepEqual(brief(toFix(d, N)), doneNext);
  assert.equal(rowIn(afterRoll(d), N).available, 0);
});

test("Undo puts a capped whole-category cover back: the assignment, the log and what's to fix", async () => {
  let d = await setup({ twoCards: true, extra: nextTxs() });
  await F.coverFromMany(d, N, ['groc'], [{ src: 'rta', amount: 3000 }], 'visa', { groc: 3000 }, { card: 'visa' });
  d = await load();
  const before = brief(toFix(d, N)), log = await pref('covers:' + N);
  await store.db.history.clear();
  await F.coverFrom(d, N, ['groc'], 'rta', 5000, 'Covered Groceries', null);
  const batches = await store.historyList();
  assert.equal(batches.length, 1);
  await store.undoBatch(batches[0].batch);
  d = await load();
  assert.equal(rowIn(d, N).assigned, 3000);
  assert.deepEqual(await pref('covers:' + N), log);
  assert.deepEqual(brief(toFix(d, N)), before);
});

test("lowering the assignment takes a 'here' cover back, as part covers", async () => {
  let d = await setup({ twoCards: true, extra: nextTxs() });
  await F.coverFrom(d, N, ['groc'], 'rta', 8000, 'Covered Groceries', null);
  await store.assign('groc', N, 3000);   // $50 of the $80 taken back by hand
  d = await load();
  assert.equal(rowIn(d, N).available, -11500);
  // The $30 still in place pays cash, oldest first ($30 of this month's $40): $10 of that and next month's
  // $10 debit, and all the card debt, are left.
  const l = overspendLedger(d, N, 'groc', rowIn(d, N).available);
  assert.deepEqual([l.cash, l.byCard], [2000, { visa: 5500, store: 4000 }]);
  assert.equal(toFix(d, N).total, 5000);
});

test('the ledger reads entries without a part, cash and card as before, and a here cover pays cash then that month\'s cards', async () => {
  const base = await setup({ twoCards: true, extra: nextTxs() });
  const at = (log, assigned) => {
    const d = { ...base, months: [...base.months, { category_id: 'groc', month: N, assigned, deleted: 0 }], prefs: { ...base.prefs, ['covers:' + N]: JSON.stringify(log) } };
    return overspendLedger(d, N, 'groc', rowIn(d, N).available).pieces.map(p => [p.acct, p.month, p.amount]);
  };
  // No part: generic money, pays next month's purchases first, then this month's cash.
  assert.deepEqual(at([{ to: 'groc', from: 'rta', amount: 5000 }], 5000), [['visa', M, 2500], ['store', M, 4000], ['chk', M, 3000]]);
  // 'cash' and 'card' as before: cash oldest first, then card; that card newest first.
  assert.deepEqual(at([{ to: 'groc', from: 'rta', amount: 6000, part: 'cash', assignedAfter: 6000 }], 6000), [['visa', M, 1500], ['store', M, 4000], ['visa', N, 3000]]);
  assert.deepEqual(at([{ to: 'groc', from: 'rta', amount: 3000, part: 'card', acct: 'visa', assignedAfter: 3000 }], 3000), [['visa', M, 2500], ['store', M, 4000], ['chk', M, 4000], ['chk', N, 1000]]);
  // 'here': cash oldest first ($40, then the $10 debit), then next month's Visa, newest first.
  assert.deepEqual(at([{ to: 'groc', from: 'rta', amount: 6000, part: 'here', assignedAfter: 6000 }], 6000), [['visa', M, 2500], ['store', M, 4000], ['visa', N, 2000]]);
  // Over what's coverable here: older card debt (oldest first), then surplus.
  assert.deepEqual(at([{ to: 'groc', from: 'rta', amount: 9000, part: 'here', assignedAfter: 9000 }], 9000), [['visa', M, 1500], ['store', M, 4000]]);
});

// ---- Two or more months ahead: money assigned in a month in between, which a pending roll frees ------
// rollsBefore runs the rolls still due before the month (planRoll on the result of each one), so money
// assigned in between that paid older card debt (and is freed when that debt rolls anyway) counts, and
// no prompt asks for it again. Hobbies: $260 on Visa this month against its $200, so $60 on Visa.
const F2 = addMonths(M, 2), M3 = addMonths(M, 3);
const visaHobby = { id: 'h1', account_id: 'visa', amount: -26000, date: M + '-08', category_id: 'fun' };
const later = async (extra, assigns, prefs = {}, roll = true) => {
  await setup({ extra, prefs, roll });
  for (const [m, cents] of assigns) await store.assign('fun', m, cents);
  return load();
};
const fixFun = (d, m) => { const x = toFix(d, m); const f = x.fix.find(y => y.r.id === 'fun'); return [f?.amount || 0, (f?.early || x.rolling.find(y => y.r.id === 'fun')?.early)?.total || 0]; };
const funLedger = (d, m) => { const l = F.coverableLedger(d, m, 'fun', rowIn(d, m, 'fun').available); return [l.cash, l.byCard]; };

test("QA: two months ahead, January's money pays December's Visa debt: February asks for $30, not $60", async () => {
  // $30 assigned in January; $60 debit in February. February is $90 overspent; its own ledger says $30 of
  // December's Visa is left (January's $30 paid the rest) and $60 debit. But December's roll moves all
  // $60, freeing January's $30, so only $30 of February's debit is left to cover.
  let d = await later([visaHobby, { id: 'h2', account_id: 'chk', amount: -6000, date: F2 + '-04', category_id: 'fun' }], [[N, 3000]]);
  const r = rowIn(d, F2, 'fun');
  assert.equal(r.available, -9000);
  assert.deepEqual(overspendLedger(d, F2, 'fun', r.available).byCard, { visa: 3000 }, "the month's own ledger (what was counted before)");
  const e = F.rollsBefore(d, F2, 'fun', null, r.available);
  assert.deepEqual([e.total, e.byCard, e.byMonth, e.byWhen, e.whenByCard], [6000, { visa: { [M]: 6000 } }, { [M]: 6000 }, { [M]: 6000 }, { visa: { [M]: 6000 } }]);
  assert.equal(F.coverableOverspend(d, F2, r), 3000);
  assert.deepEqual(fixFun(d, F2), [3000, 6000], 'Money check');
  assert.deepEqual(funLedger(d, F2), [3000, {}], "the category sheet's parts: $30 cash, no card part");
  const t = await renderSheet({ data: d, month: F2, ids: ['fun'] });
  assert.match(t, /Cover \$30\.00 overspent/);
  assert.ok(new RegExp(`\\$60\\.00 on cards moves to (\\S+ )?Card payoff on ${lastDayText(M)}, so it isn't covered here\\.`).test(t), t);
  assert.doesNotMatch(t, /Cash part|of it was on a credit card/);
  assert.match(await renderSheet({ data: d, month: F2, ids: ['fun'], part: 'cash' }), /Cover \$30\.00 of Hobbies/, "the block's cash Cover");
  // Cover all, then the rolls: February ends at exactly 0, Ready to assign down by the $30 once.
  const rta = monthView(d, F2).ready_to_assign;
  assert.equal(await F.coverFrom(d, F2, ['fun'], 'rta', 9000, 'Covered all of Hobbies', null), 3000);
  d = await load();
  assert.deepEqual(fixFun(d, F2), [0, 6000]);
  const after = F.planRoll(d, M, N, 'pay').after;
  assert.equal(rowIn(after, F2, 'fun').available, 0);
  assert.equal(monthView(after, F2).ready_to_assign, rta - 3000);
});

test("D3: January's ordinary assignment for December's card debt isn't asked for again in January or February", async () => {
  // $60 assigned in January to fund December's $60 on Visa; $20 debit in January, $50 in February.
  let d = await later([visaHobby,
    { id: 'h2', account_id: 'chk', amount: -2000, date: N + '-04', category_id: 'fun' },
    { id: 'h3', account_id: 'chk', amount: -5000, date: F2 + '-04', category_id: 'fun' }], [[N, 6000]]);
  assert.equal(rowIn(d, N, 'fun').available, -2000);
  assert.equal(rowIn(d, F2, 'fun').available, -7000);
  // January: its own debit came first out of the $60, the $20 left over is December's Visa: it rolls.
  assert.deepEqual(fixFun(d, N), [0, 2000]);
  assert.match(await renderSheet({ data: d, month: N, ids: ['fun'] }), /Nothing to cover here/);
  // February: before, its ledger showed $20 of Visa (rolls) and $50 debit, so it asked for $50. December's
  // roll moves all $60 and frees $40 of January's money, which pays $40 of it: $10 is left to cover.
  assert.deepEqual(fixFun(d, F2), [1000, 6000]);
  assert.deepEqual(funLedger(d, F2), [1000, {}]);
  const rta = monthView(d, F2).ready_to_assign;
  assert.equal(await F.coverFrom(d, F2, ['fun'], 'rta', 7000, 'Covered all of Hobbies', null), 1000);
  d = await load();
  assert.deepEqual([fixFun(d, N), fixFun(d, F2)], [[0, 2000], [0, 6000]], 'nothing more to fix in either month');
  // December's roll (applied, as autoRoll does), then January's: as predicted, January has $40 that the
  // roll freed and February ends at 0; Ready to assign went down only by the $10 cover.
  const { plan } = F.planRoll(d, M, N, 'pay');
  assert.deepEqual(plan.map(p => [p.month, p.total]), [[M, 6000 + 2500]], "December's: Hobbies' $60 and Groceries' $25");
  await F.applyRoll(plan, 'pay', 'Card payoff');
  d = await load();
  assert.equal(rowIn(d, M, 'fun').available, 0);
  assert.equal(rowIn(d, N, 'fun').available, 4000);
  assert.equal(rowIn(d, F2, 'fun').available, 0);
  assert.equal(monthView(d, F2).ready_to_assign, rta - 1000);
});

test('three months ahead, cash and two cards: what rolls in each month, and only the rest to cover', async () => {
  // Hobbies this month: $200 debit (its $200), then $30 Visa, $20 Store card, $10 debit: $60 short. January:
  // $40 assigned, $15 on Visa. February: $25 debit. March: $5 on the Store card and $5 debit.
  const tx = (id, acct, cents, m, day) => ({ id, account_id: acct, amount: -cents, date: `${m}-${day}`, category_id: 'fun' });
  let d = await later([tx('h1', 'chk', 20000, M, '01'), tx('h2', 'visa', 3000, M, '05'), tx('h3', 'store', 2000, M, '06'), tx('h4', 'chk', 1000, M, '07'),
    tx('h5', 'visa', 1500, N, '03'), tx('h6', 'chk', 2500, F2, '03'), tx('h7', 'store', 500, M3, '03'), tx('h8', 'chk', 500, M3, '04')], [[N, 4000]], {}, true);
  await store.assign('fun', M, 20000);
  d = await load();
  const r = rowIn(d, M3, 'fun');
  assert.equal(r.available, -7000);
  // Before: March's own ledger had $15 Visa and $20 Store card from this month (rolling) and $35 to cover.
  assert.equal(overspendLedger(d, M3, 'fun', r.available).card, 4000);
  // This month's roll moves all $50 on cards (January's $40 paid its $15, this month's $10 debit and $15
  // of Visa, which is freed), so $15 of that pays February's debit: $10 of it, and March's $10, are left.
  const e = F.rollsBefore(d, M3, 'fun', null, r.available);
  assert.deepEqual([e.total, e.byCard, e.byMonth], [5000, { visa: { [M]: 3000 }, store: { [M]: 2000 } }, { [M]: 5000 }]);
  assert.equal(F.coverableOverspend(d, M3, r), 2000);
  assert.deepEqual(fixFun(d, M3), [2000, 5000]);
  assert.deepEqual(funLedger(d, M3), [1500, { store: 500 }], "the block: $15 cash and March's own $5 on the Store card");
  assert.deepEqual(funLedger(d, F2), [1000, {}]);
  // The Store card's part, then the rest; after the rolls March is 0 and nothing was set aside twice.
  const rta = monthView(d, M3).ready_to_assign;
  await F.coverFromMany(d, M3, ['fun'], [{ src: 'rta', amount: 500 }], 'Covered a part of Hobbies', { fun: 500 }, { card: 'store' });
  d = await load();
  assert.deepEqual(fixFun(d, M3), [1500, 5000]);
  assert.equal(await F.coverFrom(d, M3, ['fun'], 'rta', 6500, 'Covered all of Hobbies', null), 1500);
  d = await load();
  assert.deepEqual(fixFun(d, M3), [0, 5000]);
  const after = F.planRoll(d, M, F2, 'pay').after;
  assert.equal(rowIn(after, M3, 'fun').available, 0);
  assert.equal(monthView(after, M3).ready_to_assign, rta - 2000);
});

test("two months ahead: a pending roll of last month frees January's money ('shortly'), and one that ran doesn't", async () => {
  // Last month: $15 on Visa for Hobbies, nothing this month. January: $15 assigned; February: $10 debit.
  const P = addMonths(M, -1);
  const extra = [{ id: 'p1', account_id: 'visa', amount: -1500, date: P + '-10', category_id: 'fun' }, { id: 'h2', account_id: 'chk', amount: -1000, date: F2 + '-04', category_id: 'fun' }];
  for (const [through, when] of [[null, 'pending'], [addMonths(M, -2), 'pending'], [P, M], [M, null]]) {
    const d = await later(extra, [[M, 0], [N, 1500]], through ? { rolled_through: through } : {});
    const r = rowIn(d, F2, 'fun');
    assert.equal(r.available, -1000);
    const e = F.rollsBefore(d, F2, 'fun', null, r.available);
    if (!when) {
      // This month already rolled (closed early): nothing left to roll before February, all of it is to cover.
      assert.equal(e.total, 0);
      assert.equal(F.coverableOverspend(d, F2, r), 1000);
      continue;
    }
    // Before, February's ledger had only the $10 debit (January's $15 paid last month's Visa): it asked for $10.
    assert.deepEqual([e.total, e.byMonth, e.byWhen, e.whenByCard], [1000, { [M]: 1000 }, { [when]: 1000 }, { visa: { [when]: 1000 } }], `rolled through ${through}`);
    assert.equal(F.coverableOverspend(d, F2, r), 0);
    assert.deepEqual(fixFun(d, F2), [0, 1000]);
    const t = await renderSheet({ data: d, month: F2, ids: ['fun'] });
    const said = when === 'pending' ? 'shortly' : `on ${lastDayText(M)}`;
    assert.ok(new RegExp(`\\$10\\.00 on cards moves to (\\S+ )?Card payoff ${said}, so it isn't covered here\\.`).test(t), t);
    assert.match(t, /Nothing to cover here/);
  }
});

test('rolling off, and this month: the same as before (the whole overspending, its own ledger)', async () => {
  const extra = [visaHobby, { id: 'h2', account_id: 'chk', amount: -6000, date: F2 + '-04', category_id: 'fun' }];
  for (const roll of [false, true]) {
    const d = await later(extra, [[N, 3000]], {}, roll);
    for (const m of roll ? [M] : [M, N, F2, M3]) {
      const r = rowIn(d, m, 'fun');
      assert.equal(F.rollsBefore(d, m, 'fun', null, r.available).total, 0, `${m} rolling ${roll}`);
      assert.equal(F.coverableOverspend(d, m, r), -r.available);
      assert.deepEqual(F.coverableLedger(d, m, 'fun', r.available), overspendLedger(d, m, 'fun', r.available));
      assert.deepEqual(fixFun(d, m), [-r.available, 0]);
    }
  }
  // Rolling off, February: all $90 covered there.
  const d = await later(extra, [[N, 3000]], {}, false);
  assert.match(await renderSheet({ data: d, month: F2, ids: ['fun'] }), /Cover \$90\.00 overspent/);
  assert.equal(await F.coverFrom(d, F2, ['fun'], 'rta', 9000, 'Covered all of Hobbies', null), 9000);
  assert.deepEqual(strip(await pref('covers:' + F2)), [{ to: 'fun', from: 'rta', amount: 9000, assignedAfter: 9000 }]);
});
