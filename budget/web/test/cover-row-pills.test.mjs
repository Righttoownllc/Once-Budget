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
    export const budgetId = () => 'main'; export const budgetDbName = () => 'budget-cover-row-pills';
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

const show = async (data, fresh = true) => { if (fresh) await act(() => render(null, root)); await act(() => render(h(Budget, { data }), root)); };
const tile = label => find(n => n.localName === 'button' && hasCls(n, 'stile') && text(n).startsWith(label), 'tile ' + label);
const rowOf = name => find(n => hasCls(n, 'cat') && all(n).some(x => hasCls(x, 'nm') && text(x) === name), name + ' row');
const btns = n => all(n).filter(x => x.localName === 'button');
const pills = n => all(n).filter(x => hasCls(x, 'pchip')).map(text);
const row = (d, id) => F.moneyCheck(d, M).overspent.find(r => r.id === id);
const rc = (d, id) => { const r = row(d, id); return F.rowCover(d, M, r, F.overspendParts(d, M, r)); };

// ---- rowCover: the data behind the row's button ------------------------------------------------------------
test('rowCover: cash part, all cash, all card, with and without the month-end roll', async () => {
  let d = await setup();
  let x = rc(d, 'groc');
  assert.ok(x.kind === 'cash' && x.amount === 4000 && x.switch === true && x.open.start === 'cash' && !x.open.part, 'Groceries: cash part, sheet opens on it');
  x = rc(d, 'gas');
  assert.ok(x.kind === 'cash' && x.amount === 2200 && x.switch === false && !x.open.start && !x.open.part, 'Gas: all cash, the whole sheet');
  x = rc(d, 'dine');
  assert.ok(x.kind === 'card' && x.amount === 4850 && x.switch === true && x.open.start === 'cash', 'Dining out: all on a card');
  assert.ok(x.why === 'can stay on the card' && x.on === 'Visa Demo', x.why + ' / ' + x.on);
  x = rc(d, 'gifts');
  assert.ok(x.kind === 'cash' && x.amount === 3000 && x.open.start === 'cash', 'Gifts: $30 cash of three parts');
  // Rolling off: the split still shows; the cash button covers the cash part alone (the sheet has no choice).
  d = await setup({ roll: false });
  x = rc(d, 'groc');
  assert.ok(x.kind === 'cash' && x.amount === 4000 && x.switch === false && x.open.part === 'cash', 'rolling off: the cash part on its own');
  x = rc(d, 'dine');
  assert.ok(x.kind === 'card' && x.why === 'stays overspent until you cover it' && !x.open.start && !x.open.part, 'rolling off: nothing says it can stay');
  assert.ok(F.rowCover(d, M, { id: 'efund', name: 'Emergency fund', available: 5 }, null) === null);
});

test('rowCover: the amount on the button is the amount the sheet covers, over every overspent row', async () => {
  for (const roll of [true, false]) {
    const d = await setup({ roll });
    for (const r of F.moneyCheck(d, M).overspent) {
      const p = F.overspendParts(d, M, r), x = F.rowCover(d, M, r, p);
      if (!x) continue;
      const led = F.coverableLedger(d, M, r.id, r.available);
      if (x.kind === 'cash') assert.ok(x.amount === led.cash && x.amount > 0, `${r.name}: the ledger's cash part`);
      // No choice in the sheet and no part: the sheet covers all of it, which must then be the cash.
      if (x.kind === 'cash' && !x.switch && !x.open.part) assert.ok(x.amount === -r.available, `${r.name}: all cash`);
    }
  }
});

// ---- The rows ------------------------------------------------------------------------------------------
test('the Budget list: pills and a Cover for the cash part; an all-card row gets a quiet Cover…', async () => {
  const d = await setup();
  await show(d);
  assert.ok(!/tap to cover|Overspent by/.test(screenText()));
  const g = rowOf('Groceries');
  assert.ok(pills(g).join('|') === '💵 Cash $40.00|💳 Visa Demo $25.00', pills(g).join('|'));
  let b = btns(g);
  assert.ok(b.length === 1 && text(b[0]) === 'Cover $40.00' && hasCls(b[0], 'primary'), 'one filled Cover with the cash amount');
  assert.ok(b[0].attributes['aria-label'] === 'Cover $40.00 cash for Groceries');
  assert.ok(all(b[0]).some(x => hasCls(x, 'money') && text(x) === '$40.00'), 'the amount blurs with Hide balances');
  assert.ok(all(g).filter(x => hasCls(x, 'pchip')).every(p => all(p).some(x => hasCls(x, 'money'))), 'every pill amount blurs');
  const gi = rowOf('Gifts');
  assert.ok(pills(gi).join('|') === '💵 Cash $30.00|💳 Visa Demo $60.00|💳 Store card $40.00', 'one pill per card: ' + pills(gi).join('|'));
  assert.ok(text(btns(gi)[0]) === 'Cover $30.00');
  const gas = rowOf('Gas');
  assert.ok(pills(gas).join('|') === '💵 Cash $22.00' && text(btns(gas)[0]) === 'Cover $22.00');
  const di = rowOf('Dining out');
  b = btns(di);
  assert.ok(pills(di).join('|') === '💳 Visa Demo $48.50' && b.length === 1 && text(b[0]) === 'Cover…' && hasCls(b[0], 'quiet') && !hasCls(b[0], 'primary'));
  assert.ok(text(di).includes('can stay on the card'));
  assert.ok(b[0].attributes['aria-label'] === 'Cover Dining out: $48.50 on Visa Demo');
  // A category that isn't overspent, and Card payoff (card debt to fund), have neither.
  assert.ok(btns(rowOf('Emergency fund')).length === 0 && pills(rowOf('Emergency fund')).length === 0);
  assert.ok(btns(rowOf('Card payoff')).length === 0 && pills(rowOf('Card payoff')).length === 0);
  await act(() => render(null, root));
});

test('Cover $40.00 opens the Cover sheet with the cash part first and picked; All is one tap away', async () => {
  let d = await setup();
  await show(d);
  await click(button('Cover $40.00 cash for Groceries'));
  assert.ok(/Cover \$65\.00 overspent/.test(sheetText()), sheetText().slice(0, 80));
  const seg = find(n => hasCls(n, 'seg') && within(n, doc.body), 'the choice');
  const sb = btns(seg);
  assert.ok(sb.length === 2 && text(sb[0]) === 'Cash part $40.00' && text(sb[1]) === 'All $65.00', 'cash first');
  assert.ok(sb[0].attributes['aria-pressed'] === 'true' && sb[1].attributes['aria-pressed'] === 'false', 'cash picked');
  assert.ok(/That part stays on the card/.test(sheetText()));
  assert.ok(/Cover \$40\.00/.test(sheetText()) && !/(Cover|Take) \$65\.00 (?!overspent)/.test(sheetText()), 'sources ask for $40.00');
  await click(sb[1]);
  assert.ok(/Covering it now sets the money aside/.test(sheetText()) && /Cover \$65\.00 /.test(sheetText()));
  await click(sb[0]);
  // Take it from Emergency fund: Groceries keeps only its card part, Ready to assign is untouched.
  const rta0 = F.moneyCheck(d, M) && (await import('../src/budget.js')).monthView(d, M).ready_to_assign;
  await click(find(n => n.localName === 'button' && within(n, doc.body) && text(n).includes('Emergency fund'), 'Emergency fund source'));
  d = await load();
  const after = (await import('../src/budget.js')).monthView(d, M);
  const groc = after.groups.flatMap(x => x.rows).find(r => r.id === 'groc');
  assert.ok(groc.available === -2500, 'only the cash part was covered: ' + groc.available);
  assert.ok(after.ready_to_assign === rta0, 'Ready to assign unchanged');
  await show(d, false);
  const g = rowOf('Groceries');
  assert.ok(pills(g).join('|') === '💳 Visa Demo $25.00' && text(btns(g)[0]) === 'Cover…' && text(g).includes('can stay on the card'), 'now an all-card row');
  await act(() => render(null, root));
});

test('Cover… on an all-card row: "Leave it on the card" is picked and nothing is asked for', async () => {
  const d = await setup();
  await show(d);
  await click(button('Cover Dining out: $48.50 on Visa Demo'));
  const sb = btns(find(n => hasCls(n, 'seg') && within(n, doc.body), 'the choice'));
  assert.ok(text(sb[0]) === 'Leave it on the card' && sb[0].attributes['aria-pressed'] === 'true' && text(sb[1]) === 'All $48.50');
  assert.ok(/OK, leave it/.test(sheetText()) && !/Emergency fund/.test(sheetText()), 'no sources until All is picked');
  await click(sb[1]);
  assert.ok(/Emergency fund/.test(sheetText()) && /Cover \$48\.50/.test(sheetText()));
  await click(button('Cancel', doc.body));
  assert.ok(sheetText() === '');
  await act(() => render(null, root));
});

test('all cash: the whole Cover sheet, no choice; rolling off: the cash part alone', async () => {
  let d = await setup();
  await show(d);
  await click(button('Cover $22.00 cash for Gas'));
  assert.ok(/Cover \$22\.00 overspent/.test(sheetText()) && !/Cash part|Leave it on the card/.test(sheetText()));
  await click(button('Cancel', doc.body));
  d = await setup({ roll: false });
  await show(d);
  const di = rowOf('Dining out');
  assert.ok(text(di).includes('stays overspent until you cover it') && !text(di).includes('can stay'));
  await click(button('Cover $40.00 cash for Groceries'));
  assert.ok(/Cover \$40\.00 of Groceries/.test(sheetText()), sheetText().slice(0, 80));
  assert.ok(/The cash or debit part\. \$25\.00 on Visa Demo stays on the card\./.test(sheetText()));
  await click(button('Cancel', doc.body));
  await act(() => render(null, root));
});

test('the other ways into Cover still open on All; the tiles\' lists keep their own buttons', async () => {
  const d = await setup();
  await show(d);
  await click(tile('Cash to cover'));
  const g = rowOf('Groceries');
  assert.ok(btns(g).length === 1 && text(btns(g)[0]) === 'Cover' && btns(g)[0].attributes['aria-label'] === "Cover Groceries's cash part", 'the Cash to cover list is as it was');
  await click(tile('On cards'));
  assert.ok(!all(root).some(n => hasCls(n, 'rowcover')), 'no row Cover in the On cards list');
  await click(button('Show all'));
  await act(() => render(null, root));
});

test('a closed month: the buttons are disabled; view only and add purchases: no buttons at all', async () => {
  let d = await setup();
  await store.setPref('closed_through', M);
  d = await load();
  assert.ok(F.isClosedMonth(d, M));
  await show(d);
  const rcs = all(root).filter(n => hasCls(n, 'rowcover'));
  assert.ok(rcs.length === 5 && rcs.every(b => b.disabled === true || b.attributes.disabled !== undefined), 'disabled in a closed month: ' + rcs.length);
  d = await setup();
  for (const role of ['viewer', 'spender']) {
    store.access.role = role;
    try {
      await show(d);
      assert.ok(!all(root).some(n => hasCls(n, 'rowcover')), role + ': no Cover on rows');
      assert.ok(pills(rowOf('Groceries')).length === 2 && !text(rowOf('Dining out')).includes('can stay'), role + ': pills only');
      await click(tile('Cash to cover'));
      assert.ok(btns(rowOf('Groceries')).length === 0, role + ': none in the Cash to cover list either');
      await click(button('Show all'));
    } finally { store.access.role = null; }
  }
  await act(() => render(null, root));
});
