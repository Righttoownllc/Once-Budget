// v1.76: the Budget tab's status tiles ("Cash to cover", "On cards", "To check") and the lists they filter
// to. The sums (statusTiles) on the real store.js over fake-indexeddb, and the real Budget screen rendered
// with Preact into a small fake DOM: tapping a tile filters the list, Show all / the tile again / another
// month end the filter, a category covered from its sheet stays listed until the sheet closes (then a
// green line says where its card part went, and Show all doesn't pop the sheet back), Fund opens the
// Cover sheet for Card payoff, Cover all cash covers only the cash parts, and Money check no longer lists
// overspending. Fictional data only (made-up stores and cards: Visa Demo, Store card).
// Run from budget/web:  node --test test/status-tiles.test.mjs
import 'fake-indexeddb/auto';
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.__APP_VERSION__ = 'test'; globalThis.__CHANGELOG__ = [];
globalThis.window = globalThis;
globalThis.addEventListener ||= () => {};
globalThis.removeEventListener ||= () => {};
globalThis.innerWidth = 412;
globalThis.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });   // reduced motion: no animation frames
globalThis.requestAnimationFrame = f => setTimeout(f, 0); globalThis.cancelAnimationFrame = t => clearTimeout(t);
const si = globalThis.setInterval; globalThis.setInterval = (...a) => { const t = si(...a); t.unref?.(); return t; };
const st = globalThis.setTimeout; globalThis.setTimeout = (...a) => { const t = st(...a); t.unref?.(); return t; };

// The real platform.js (its own exports shadow the star export), with this test's database; main.jsx (the
// whole app) and Info.jsx (help pop-ups) stubbed: Shell draws the header's `top` and the body.
const platform = new URL('../src/platform.js', import.meta.url).href + '?real';
const preactUrl = import.meta.resolve('preact'), jsxUrl = import.meta.resolve('preact/jsx-runtime');
const stubs = {
  'platform.js': `export * from ${JSON.stringify(platform)};
    export const budgetId = () => 'main'; export const budgetDbName = () => 'budget-status-tiles-test';
    export const isLocal = () => false; export const isNative = false; export const haptic = () => {};
    export const apiFetch = async () => { throw new Error('offline'); }; export const webServerBudget = () => null;`,
  'main.jsx': `import { createContext } from ${JSON.stringify(preactUrl)}; import { jsx } from ${JSON.stringify(jsxUrl)};
    export const Embedded = createContext(false);
    export const useUI = () => globalThis.__ui; export const useModal = () => {}; export const useSheetFocus = () => {};
    export const nav = () => {}; export const confirmUndo = async () => true; export const undoToast = () => {};
    export const applyUpdate = () => {}; export const connState = () => ({}); export const enablePush = async () => {};
    export const disablePush = async () => {}; export const pushStatus = async () => ({}); export const setPickerActive = () => {};
    export const Shell = ({ top, children }) => jsx('div', { class: 'shell', children: [jsx('header', { class: 'hdr', children: top }), jsx('main', { class: 'body', children })] });`,
  'Info.jsx': 'export const Help = () => null;',
};
const esbuild = new URL('../node_modules/esbuild/lib/main.js', import.meta.url).href;
const hooks = `const stubs = ${JSON.stringify(stubs)};
export async function resolve(spec, ctx, next) {
  const f = spec.split('/').pop();
  if (spec.startsWith('.') && stubs[f] && ctx.parentURL?.includes('/src/') && !ctx.parentURL.startsWith('data:')) return { url: 'data:text/javascript,' + encodeURIComponent(stubs[f]), shortCircuit: true };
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

// ---- A tiny DOM, enough for Preact -----------------------------------------------------------------------
class Node {
  constructor(type, name) { this.nodeType = type; this.localName = this.nodeName = name; this.childNodes = []; this.parentNode = null; this.attributes = {}; this.style = {}; this.listeners = {}; }
  get firstChild() { return this.childNodes[0] || null; }
  get nextSibling() { const s = this.parentNode?.childNodes; return s ? s[s.indexOf(this) + 1] || null : null; }
  insertBefore(n, ref) { n.parentNode?.removeChild(n); const i = ref ? this.childNodes.indexOf(ref) : -1; i < 0 ? this.childNodes.push(n) : this.childNodes.splice(i, 0, n); n.parentNode = this; return n; }
  appendChild(n) { return this.insertBefore(n, null); }
  removeChild(n) { this.childNodes.splice(this.childNodes.indexOf(n), 1); n.parentNode = null; return n; }
  remove() { this.parentNode?.removeChild(this); }
  setAttribute(k, v) { this.attributes[k] = String(v); }
  getAttribute(k) { return this.attributes[k] ?? null; }
  removeAttribute(k) { delete this.attributes[k]; }
  addEventListener(t, f) { this.listeners[t] = f; }
  removeEventListener(t) { delete this.listeners[t]; }
  focus() { globalThis.document.activeElement = this; }
  scrollIntoView() {}
  get isConnected() { let n = this; while (n.parentNode) n = n.parentNode; return n === globalThis.document.body || n === root; }
  get textContent() { return this.data ?? this.childNodes.map(c => c.textContent).join(''); }
  get cls() { return this.className ?? this.attributes.class ?? ''; }
}
const doc = { addEventListener() {}, removeEventListener() {}, createElement: n => new Node(1, n), createElementNS: (_, n) => new Node(1, n), createTextNode: t => Object.assign(new Node(3, '#text'), { data: String(t) }), getElementById: () => null, documentElement: { style: { setProperty() {} }, classList: { contains: () => false, add() {}, remove() {}, toggle() {} } } };
doc.body = new Node(1, 'body');
globalThis.document = doc;
const root = new Node(1, 'div');
const all = (n = root, out = []) => { out.push(n); for (const c of n.childNodes) all(c, out); return out; };
const everywhere = () => [...all(root), ...all(doc.body)];
const text = n => n.textContent.replace(/ /g, ' ').replace(/\s+/g, ' ').trim();
const find = (pred, label) => { const n = everywhere().find(pred); assert.ok(n, 'found: ' + label); return n; };
const hasCls = (n, c) => (' ' + n.cls + ' ').includes(' ' + c + ' ');
const button = (label, scope) => find(n => n.localName === 'button' && (!scope || within(n, scope)) && (text(n) === label || n.attributes['aria-label'] === label), `button "${label}"`);
const within = (n, a) => { for (let x = n; x; x = x.parentNode) if (x === a) return true; return false; };
const screenText = () => text(root);
const sheetText = () => text(doc.body);

const store = await import('../src/store.js');
const { ym, addMonths } = await import('../src/budget.js');
const F = await import('../src/features.js');
const { h, render } = await import('preact');
const { act } = await import('preact/test-utils');
const { Budget, coverBarPlace, measureCoverBar, focusAfterCoverAll } = await import('../src/views/Budget.jsx');

const toasts = [];
globalThis.__ui = { toast: m => toasts.push(m), open() {}, search() {} };
// Preact keeps a handler under the event's name as written (onClick: "Click", this DOM has no onclick).
const fire = (n, type, extra = {}) => { const k = Object.keys(n.listeners).find(x => x.toLowerCase() === type); assert.ok(k, `${n.localName} listens for ${type}`); return n.listeners[k].call(n, { type: k, target: n, currentTarget: n, preventDefault() {}, stopPropagation() {}, ...extra }); };
const click = async n => act(() => fire(n, 'click'));

// ---- The fictional budget ($ in cents) ------------------------------------------------------------------
// This month, Ready to assign $0.00 (the rest is in Emergency fund). Five categories overspent $276.75: the newest purchases are
// what's short, so Gifts is $30 cash, $60 Visa Demo, $40 Store card; Groceries $40 cash + $25 Visa Demo;
// Dining out $48.50 Visa Demo only; Gas $22 cash only; Household $11.25 cash only. Cash $103.25, cards
// $173.50. Card payoff is $30 short (card debt to fund); two purchases have no category.
const M = ym(), N = addMonths(M, 1);
const day = d => `${M}-0${d}`;
const CATS = [['gifts', 'Gifts', 'Extras'], ['groc', 'Groceries', 'Everyday'], ['dine', 'Dining out', 'Everyday'], ['gas', 'Gas', 'Everyday'], ['home', 'Household', 'Everyday'], ['pay', 'Card payoff', 'Debt'], ['efund', 'Emergency fund', 'Savings']];
const TXS = [
  ['in', 'chk', 400000, 1, null, 'Paycheck'],
  ['g1', 'chk', -10000, 1, 'gifts', 'Gift Corner'], ['g2', 'chk', -3000, 2, 'gifts', 'Gift Corner'], ['g3', 'visa', -6000, 3, 'gifts', 'Toy Barn'], ['g4', 'store', -4000, 4, 'gifts', 'Book Nook'],
  ['r1', 'chk', -60000, 1, 'groc', 'Green Basket Market'], ['r2', 'visa', -2500, 2, 'groc', 'Green Basket Market'], ['r3', 'chk', -4000, 3, 'groc', 'Green Basket Market'],
  ['d1', 'chk', -15000, 1, 'dine', 'Noodle Spot'], ['d2', 'visa', -4850, 2, 'dine', 'Taco Stand'],
  ['f1', 'chk', -20200, 2, 'gas', 'Fuel Stop'],
  ['h1', 'chk', -9125, 3, 'home', 'Home Bits'],
  ['u1', 'chk', -1840, 4, null, 'Pop-up Market'], ['u2', 'chk', -600, 5, null, 'City Parking'],
].map(([id, account_id, amount, d, category_id, payee]) => ({ id, account_id, amount, date: day(d), category_id, payee }));
const ASSIGN = { gifts: 10000, groc: 60000, dine: 15000, gas: 18000, home: 8000, pay: -3000, efund: 289560 };   // Ready to assign: $0.00

async function setup({ roll = true } = {}) {
  const { db } = store;
  for (const t of ['budget_months', 'household_prefs', 'history', 'outbox']) await db[t].clear();
  for (const [id, a] of Object.entries(ASSIGN)) await store.assign(id, M, a);
  await store.setPref('payoff_category_id', 'pay');
  // The month-end roll is on, and last month's has run (so nothing is pending).
  await store.setPref('rolled_through', addMonths(M, -1));
  if (roll) await store.setPref('roll_card_overspending', '1');
  await db.history.clear(); await db.outbox.clear();
  return load();
}
async function load() {
  const { db } = store;
  return {
    accounts: [
      { id: 'chk', name: 'Everyday Checking', type: 'checking', on_budget: 1, sort: 0 },
      { id: 'visa', name: 'Visa Demo', type: 'credit', on_budget: 1, sort: 1 },
      { id: 'store', name: 'Store card', type: 'credit', on_budget: 1, sort: 2 },
    ],
    groups: [...new Set(CATS.map(c => c[2]))].map((name, i) => ({ id: 'g' + i, name, sort: i })),
    categories: CATS.map(([id, name, g], i) => ({ id, group_id: 'g' + [...new Set(CATS.map(c => c[2]))].indexOf(g), name, sort: i, target: 0, note: '' })),
    months: (await db.budget_months.toArray()).filter(r => !r.deleted),
    txs: TXS, scheduled: [], rules: [],
    prefs: Object.fromEntries((await db.household_prefs.toArray()).filter(r => !r.deleted).map(r => [r.id, r.value])),
  };
}
const brief = T => ({
  cash: T.cash, card: T.card,
  cashCats: T.cashCats.map(x => [x.r.id, x.cash]),
  cardCats: T.cardCats.map(x => [x.r.id, x.card, x.cards.map(k => [k.name, k.here, k.before.length])]),
  payoff: T.payoffDebt?.amount ?? 0, check: T.check.count,
});

// ---- The sums ------------------------------------------------------------------------------------------
for (const roll of [true, false]) test(`tile sums with rolling ${roll ? 'on' : 'off'}: cash-only, card-only, mixed and two cards`, async () => {
  const d = await setup({ roll });
  const T = F.statusTiles(d, M);
  assert.deepEqual(brief(T), {
    cash: 10325, card: 17350,
    // Most cash first: mixed (Groceries, Gifts), then cash-only (Gas, Household). Dining out is card-only.
    cashCats: [['groc', 4000], ['gifts', 3000], ['gas', 2200], ['home', 1125]],
    // Most on cards first: Gifts on two cards (the larger first), Dining out card-only, Groceries mixed.
    cardCats: [['gifts', 10000, [['Visa Demo', 6000, 0], ['Store card', 4000, 0]]], ['dine', 4850, [['Visa Demo', 4850, 0]]], ['groc', 2500, [['Visa Demo', 2500, 0]]]],
    payoff: 3000, check: 2,
  });
  // The card parts move at the end of this month only with rolling on; off, they stay overspent.
  assert.equal(T.when, roll ? M : null);
  // Card payoff's shortfall is not overspending: in neither total, and not "to check" either.
  assert.ok(!T.cashCats.concat(T.cardCats).some(x => x.r.id === 'pay'));
  assert.deepEqual(T.check, { uncategorized: 2, dups: 0, cardDebt: 0, staleBorrow: 0, count: 2 });
});

test('card debt that already rolls to Card payoff before the month is never "cash to cover"', async () => {
  const d = await setup({ roll: true });
  // Next month, nothing assigned: this month's overspending carries in. Its card part moves to Card
  // payoff at the end of this month, so in next month it's card debt that rolls first (rollsBefore).
  const T = F.statusTiles(d, N);
  assert.equal(T.cash, 10325, 'only the cash parts');
  assert.deepEqual(T.cashCats.map(x => [x.r.id, x.cash]), [['groc', 4000], ['gifts', 3000], ['gas', 2200], ['home', 1125]]);
  assert.ok(!T.cashCats.some(x => x.r.id === 'dine'), 'Dining out was all on Visa Demo: not cash');
  // It's still on cards, as debt that moves before the month (no Cover: nothing to cover there).
  const dine = T.cardCats.find(x => x.r.id === 'dine');
  assert.deepEqual(dine.cards.map(k => [k.name, k.here, k.before]), [['Visa Demo', 0, [[M, 4850]]]]);
  assert.equal(T.card, 17350);
  // Past months: a month whose roll already ran keeps its card part ("stays overspent").
  assert.equal(F.cardRollWhen(d, addMonths(M, -2)), null);
  assert.equal(F.cardRollWhen(d, addMonths(M, -1)), null, 'last month has rolled');
  const pending = { ...d, prefs: { ...d.prefs, rolled_through: addMonths(M, -2) } };
  assert.equal(F.cardRollWhen(pending, addMonths(M, -1)), 'pending', "last month's roll is still to run");
});

// ---- On screen ------------------------------------------------------------------------------------------
const show = async (data, fresh = true) => { if (fresh) await act(() => render(null, root)); await act(() => render(h(Budget, { data }), root)); };
const tile = label => find(n => n.localName === 'button' && hasCls(n, 'stile') && text(n).startsWith(label), 'tile ' + label);
const rows = () => all(root).filter(n => n.localName === 'span' && hasCls(n, 'nm')).map(text);

test('the tiles show the sums; Money check keeps only the bookkeeping', async () => {
  const d = await setup();
  await show(d);
  assert.match(text(tile('Cash to cover')), /^Cash to cover ?\$103\.25$/);
  // Card payoff's $30.00 of card debt to fund is on the tile's second line, not in its figure.
  assert.match(text(tile('On cards')), /^On cards ?\$173\.50 ?\+ \$30\.00 to fund$/);
  assert.match(text(tile('To check')), /^To check ?2$/);
  for (const k of ['Cash to cover', 'On cards', 'To check']) assert.equal(tile(k).attributes['aria-pressed'], 'false');
  const mc = find(n => hasCls(n, 'mcheck'), 'Money check');
  assert.match(text(mc), /2 to fix/, 'the two uncategorized purchases only');
  assert.doesNotMatch(text(mc), /overspent|Card debt to fund|Cover/);
  assert.match(text(mc), /2 uncategorized/);
  // The normal list: whole names, the split as chips, no "Overspent by … tap to cover" note.
  assert.doesNotMatch(screenText(), /tap to cover|Overspent by/);
  const gifts = find(n => n.attributes?.id === 'cat-gifts', 'Gifts row');
  assert.match(text(gifts), /Gifts.*-\$130\.00.*Spent \$230\.00 of \$100\.00.*Extras.*Cash \$30\.00.*Visa Demo \$60\.00.*Store card \$40\.00/);
  await act(() => render(null, root));
});

test('nothing wrong: ✓ $0.00 and ✓ 0', async () => {
  const d = await setup();
  const clean = { ...d, txs: d.txs.filter(t => !/^(g[2-4]|r[23]|d2|f1|h1|u[12])$/.test(t.id)), months: d.months.filter(b => b.category_id !== 'pay') };
  await show(clean);
  assert.match(text(tile('Cash to cover')), /^Cash to cover ?✓ \$0\.00$/);
  assert.match(text(tile('On cards')), /^On cards ?✓ \$0\.00$/);
  assert.match(text(tile('To check')), /^To check ?✓ 0$/);
  await click(tile('Cash to cover'));
  assert.match(screenText(), /No cash to cover/);
  assert.doesNotMatch(screenText(), /0 categories with cash to cover/, 'an empty list shows only its empty state');
  await click(button('Show all categories'));
  assert.doesNotMatch(screenText(), /No cash to cover/);
  await act(() => render(null, root));
});

test('filter lifecycle: a tile filters, Show all, the tile again and another month end it', async () => {
  const d = await setup();
  await show(d);
  await click(tile('Cash to cover'));
  assert.equal(tile('Cash to cover').attributes['aria-pressed'], 'true');
  assert.match(screenText(), /4 categories with cash to cover/);
  assert.deepEqual(rows(), ['Groceries', 'Gifts', 'Gas', 'Household'], 'most cash first, whole names');
  assert.match(screenText(), /with cash to cover ?Show all ?Cover all cash · \$103\.25/, "in the list's heading");
  assert.doesNotMatch(screenText(), /Money check|Dining out/);
  // Show all
  await click(button('Show all'));
  assert.equal(tile('Cash to cover').attributes['aria-pressed'], 'false');
  assert.match(screenText(), /Money check/);
  assert.ok(rows().length > 4);
  // The selected tile again
  await click(tile('On cards'));
  assert.deepEqual(rows(), ['Gifts', 'Dining out', 'Groceries']);
  await click(tile('On cards'));
  assert.equal(tile('On cards').attributes['aria-pressed'], 'false');
  assert.match(screenText(), /Money check/);
  // Another month
  await click(tile('Cash to cover'));
  await click(button('Next month'));
  assert.equal(tile('Cash to cover').attributes['aria-pressed'], 'false');
  assert.doesNotMatch(screenText(), /with cash to cover/);
  await act(() => render(null, root));
});

test('On cards wording follows Roll card overspending', async () => {
  for (const roll of [true, false]) {
    const d = await setup({ roll });
    await show(d);
    await click(tile('On cards'));
    const t = screenText();
    if (roll) {
      assert.match(t, /Visa Demo \$60\.00 ?Can wait · moves to 💳 Card payoff on /);
      assert.match(t, /Covering any of these is optional/);
      assert.doesNotMatch(t, /Stays overspent until you cover it/);
    } else {
      assert.match(t, /Visa Demo \$60\.00 ?Stays overspent until you cover it/);
      assert.doesNotMatch(t, /Can wait|optional/);
    }
    assert.match(t, /\+ 💵 \$30\.00 cash, under Cash to cover/, "Gifts' cash part is only mentioned");
    await act(() => render(null, root));
  }
});

test('Fund opens the Cover sheet for Card payoff; Cover all cash covers the 4 cash parts', async () => {
  const d = await setup();
  await show(d);
  await click(tile('On cards'));
  assert.match(screenText(), /Already in Card payoff.*-\$30\.00/);
  assert.doesNotMatch(screenText(), /Fund minimums/, 'no card is short of its minimum here');
  await click(button('Fund all of Card payoff'));
  assert.match(sheetText(), /Fund card debt/);
  assert.match(sheetText(), /Card payoff holds \$30\.00 of card debt/);
  assert.doesNotMatch(sheetText(), /overspent/, 'card debt to fund is not overspending');
  assert.match(sheetText(), /Emergency fund/, 'any category can pay for it, not only Ready to assign');
  await click(button('Cancel', doc.body));
  assert.equal(sheetText(), '');
  await click(tile('Cash to cover'));
  await click(button('Cover all cash · $103.25'));
  assert.match(sheetText(), /Cover \$103\.25 of 4 categories/);
  assert.match(sheetText(), /The cash or debit part\. \$85\.00 on Visa Demo and \$40\.00 on Store card stay on the cards\./);
  await click(button('Cancel', doc.body));
  await act(() => render(null, root));
});

test('a category covered from its sheet stays listed until the sheet closes, then a green line', async () => {
  let d = await setup();
  await show(d);
  await click(tile('Cash to cover'));
  // Open Groceries' sheet from the filtered list.
  await click(find(n => hasCls(n, 'crow') && text(n).includes('Groceries'), 'Groceries row'));
  assert.match(sheetText(), /Overspent \$65\.00/);
  // Its cash part is covered (as the sheet's Cover $40.00 does): the row stays, and so does the sheet.
  await F.coverFromMany(d, M, ['groc'], [{ src: 'efund', amount: 4000 }], 'Covered the cash part of Groceries', { groc: 4000 });
  d = await load();
  await show(d, false);
  assert.match(text(tile('Cash to cover')), /^Cash to cover ?\$63\.25$/);
  assert.deepEqual(rows(), ['Groceries', 'Gifts', 'Gas', 'Household'], 'kept in place while its sheet is open');
  assert.match(sheetText(), /Overspent \$25\.00/, 'the sheet is still open, now all on Visa Demo');
  assert.doesNotMatch(screenText(), /cash covered/);
  // Close: it leaves the list and the green line says where its card part went; focus goes there.
  await click(button('Close', doc.body));
  assert.equal(sheetText(), '');
  assert.deepEqual(rows(), ['Gifts', 'Gas', 'Household']);
  assert.match(screenText(), /3 categories with cash to cover/);
  const line = find(n => hasCls(n, 'fdone'), 'the covered line');
  assert.equal(text(line), '✓ Groceries: cash covered. Its $25.00 on Visa Demo can wait · On cards');
  assert.equal(line.attributes.role, 'status');
  await new Promise(r => st(r, 150));
  assert.equal(doc.activeElement, line, 'TalkBack lands on the explanation');
  // Show all: the sheet doesn't pop back open.
  await click(button('Show all'));
  assert.equal(sheetText(), '');
  assert.ok(rows().includes('Groceries'));
  await act(() => render(null, root));
});

test("the row's own Cover opens the Cover sheet for its cash part; closing it without covering shows no line", async () => {
  const d = await setup();
  await show(d);
  await click(tile('Cash to cover'));
  await click(button("Cover Gas's cash part"));
  assert.match(sheetText(), /Cover \$22\.00 of Gas/);
  await click(button('Cancel', doc.body));
  assert.deepEqual(rows(), ['Groceries', 'Gifts', 'Gas', 'Household']);
  assert.ok(!all(root).some(n => hasCls(n, 'fdone')));
  await act(() => render(null, root));
});

test('search shows search results over the filter; clearing it returns to the filter', async () => {
  const d = await setup();
  await show(d);
  await click(tile('Cash to cover'));
  const input = find(n => n.localName === 'input' && n.attributes.type === 'search', 'search box');
  await act(() => { input.value = 'Dining'; fire(input, 'input'); });
  assert.match(screenText(), /1 category/);
  assert.doesNotMatch(screenText(), /with cash to cover/);
  await act(() => { input.value = ''; fire(input, 'input'); });
  assert.match(screenText(), /4 categories with cash to cover/);
  await act(() => render(null, root));
});

// ---- Cover all cash: the fixed bottom bar and focus after covering --------------------------------------
// The bar is position: fixed (a sticky one couldn't leave the page body, so under a tall header it sat below
// the fold or under the Menu bar), placed from measurements: above the Menu bar, across the list's column,
// short of the + button when that's over the column.
test('coverBarPlace: above the Menu bar, on the list column, clear of the + button, room at the list end', () => {
  // Phone, 412px: column 14..398, Menu bar 62px (large text), + button at 340..402, body padding 110px.
  let p = coverBarPlace({ vw: 412, col: { left: 14, right: 398 }, bbar: 62, fab: { left: 340, right: 402 }, barH: 62, padBottom: 110 });
  assert.equal(p.bottom, 70, '8px above the Menu bar');
  assert.equal(p.left, 14);
  assert.equal(p.right, 80, '8px short of the + button (412 - 340 + 8)');
  assert.equal(p.pad, 70 + 62 + 8 - 110, "the list's end clears the bar's top");
  // Wide layout: the column is to the left of the + button in the window's corner: no room kept for it.
  p = coverBarPlace({ vw: 1280, col: { left: 24, right: 640 }, bbar: 50, fab: { left: 1190, right: 1252 }, barH: 62, padBottom: 110 });
  assert.equal(p.right, 640, 'the column edge (1280 - 640), not the + button');
  assert.equal(p.left, 24);
  // No Menu bar: bottom left to CSS (8px above the safe area).
  p = coverBarPlace({ vw: 1280, col: { left: 24, right: 640 }, bbar: 0, fab: null, barH: 0, padBottom: 200 });
  assert.equal(p.bottom, null);
  assert.equal(p.pad, 0, 'the body padding is already enough');
  // No + button (view-only member) and the column not measured: CSS fallbacks.
  p = coverBarPlace({ vw: 412, col: null, bbar: 50, fab: null, barH: 60, padBottom: 110 });
  assert.equal(p.left, null); assert.equal(p.right, null); assert.equal(p.bottom, 58);
  p = coverBarPlace({ vw: 412, col: { left: 14, right: 398 }, bbar: 50, fab: null, barH: 60, padBottom: 110 });
  assert.equal(p.right, 14, 'no + button: the column edge');
});

test('measureCoverBar reads the Menu bar, the column, the + button (or where it was) and the bar', () => {
  const R = (top, bottom, left, right) => ({ getClientRects: () => [1], getBoundingClientRect: () => ({ top, bottom, left, right, height: bottom - top, width: right - left }) });
  const hidden = { getClientRects: () => [], getBoundingClientRect: () => ({ top: 0, bottom: 0, left: 0, right: 0, height: 0, width: 0 }) };
  const els = { '.bbar': R(700, 761.4, 0, 412), '.fab': R(600, 662, 344, 406) };
  const d = { querySelector: s => els[s] || null, documentElement: { clientWidth: 412 } };
  const btn = { parentNode: R(900, 1000, 14, 398), closest: () => null };
  let m = measureCoverBar(btn, R(0, 64, 0, 0), d);
  assert.equal(m.bbar, 62, 'Menu bar height, rounded up');
  assert.deepEqual(m.place, { left: 14, right: 76, bottom: 70, pad: 70 + 64 + 8 });
  // The + button away (a sheet is open): where it was still counts.
  els['.fab'] = null;
  m = measureCoverBar(btn, null, d, { left: 344, right: 406 });
  assert.equal(m.place.right, 76);
  // A Menu bar that isn't displayed counts as none.
  els['.bbar'] = hidden;
  assert.equal(measureCoverBar(btn, null, d).place.bottom, null);
});

test('the bar is fixed to the window (CSS), with the measured place on it, and the list end padded', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../src/app.css', import.meta.url), 'utf8');
  const fbar = css.match(/\n\.fbar \{([^}]*)\}/)?.[1];
  assert.ok(fbar, '.fbar rule');
  assert.match(fbar, /position: fixed;/, 'fixed: a sticky bar is held inside the page body');
  assert.doesNotMatch(fbar, /margin-right/, 'room for the + button comes from measuring it');
  assert.doesNotMatch(fbar, /bottom:/, 'bottom comes from the Menu bar\'s measured height');

  const d = await setup();
  const seen = [];
  globalThis.IntersectionObserver = class { constructor(cb, o) { this.cb = cb; this.o = o; seen.push(this); } observe(el) { this.el = el; } disconnect() { this.off = true; } };
  const R = (top, bottom, left, right) => ({ getClientRects: () => [1], getBoundingClientRect: () => ({ top, bottom, left, right, height: bottom - top, width: right - left }) });
  const els = { '.bbar': R(700, 762, 0, 412), '.fab': R(600, 662, 344, 406) };
  doc.querySelector = s => els[s] || null;
  doc.documentElement.clientWidth = 412;
  try {
    await show(d);
    await click(tile('Cash to cover'));
    const head = find(n => hasCls(n, 'fhead'), 'heading');
    head.getClientRects = () => [1]; head.getBoundingClientRect = () => ({ top: 800, bottom: 900, left: 14, right: 398, height: 100, width: 384 });
    const io = seen.filter(x => !x.off).pop();
    assert.equal(io.o.rootMargin, '0px 0px -62px 0px', 'under the Menu bar counts as out of view');
    await act(() => io.cb([{ intersectionRatio: 0.4 }]));   // the heading's button half under the Menu bar
    const bar = find(n => hasCls(n, 'fbar'), 'the bar');
    assert.equal(bar.style.bottom, '70px');
    assert.equal(bar.style.left, '14px');
    assert.equal(bar.style.right, '76px', 'clear of the + button');
    const pad = find(n => hasCls(n, 'fbarpad'), 'room at the end of the list');
    assert.ok(parseFloat(pad.style.height) >= 70 + 48 + 8 - 0, 'at least the bar and the gap over the Menu bar');
    assert.equal(pad.attributes['aria-hidden'], 'true');
    await act(() => io.cb([{ intersectionRatio: 1 }]));
    assert.ok(!everywhere().some(n => hasCls(n, 'fbar')), 'heading button fully in view: no bar');
    await act(() => render(null, root));
  } finally { delete globalThis.IntersectionObserver; delete doc.querySelector; delete doc.documentElement.clientWidth; }
});

test('focusAfterCoverAll: the empty state, else a Cover all cash only when focus was lost', () => {
  const d = { body: {} };
  const mk = (on = true) => ({ isConnected: on, focus(o) { d.activeElement = this; this.opts = o; } });
  const empty = mk(), bar = mk(), cover = mk(), other = mk();
  d.activeElement = d.body;
  assert.ok(focusAfterCoverAll(empty, [bar, cover], d) === empty && d.activeElement === empty, 'an emptied list: its "No cash to cover"');
  d.activeElement = d.body;
  assert.ok(focusAfterCoverAll(null, [bar, cover], d) === bar && d.activeElement === bar, 'still listed, focus lost: the bar while it shows');
  assert.equal(bar.opts?.preventScroll, true, 'without scrolling the page');
  d.activeElement = d.body;
  assert.ok(focusAfterCoverAll(null, [null, cover], d) === cover, 'no bar: the heading button');
  d.activeElement = other;
  assert.ok(focusAfterCoverAll(null, [bar, cover], d) === null && d.activeElement === other, 'focus the sheet gave back stays');
});

test('after Cover all cash empties the list, focus goes to "No cash to cover"', async () => {
  let d = await setup();
  await show(d);
  await click(tile('Cash to cover'));
  const open = button('Cover all cash · $103.25');
  open.focus();
  await click(open);
  assert.match(sheetText(), /Cover \$103\.25 of 4 categories/);
  // The sheet covers every cash part (as its source buttons do); the list empties under it.
  const T = F.statusTiles(d, M, F.moneyCheck(d, M));
  const parts = Object.fromEntries(T.cashCats.map(x => [x.r.id, x.cash]));
  await F.coverFromMany(d, M, Object.keys(parts), [{ src: 'efund', amount: T.cash }], 'Covered the cash parts', parts);
  d = await load();
  await show(d, false);
  // Its opener has gone with the list; the sheet closes (it can't hand focus back).
  doc.activeElement = doc.body;
  const close = everywhere().find(n => n.localName === 'button' && within(n, doc.body) && /^(Cancel|Close|OK.*)$/.test(text(n)));
  assert.ok(close, 'a way to close the sheet');
  await click(close);
  assert.equal(sheetText(), '');
  const title = find(n => hasCls(n, 'fetitle'), 'the empty state title');
  assert.equal(text(title), 'No cash to cover');
  assert.equal(String(title.attributes.tabIndex ?? title.tabIndex), '-1', 'focusable from script, not a Tab stop');
  await new Promise(r => st(r, 150));
  assert.ok(doc.activeElement === title, 'focus is on "No cash to cover", not lost to the page');
  await act(() => render(null, root));
});
