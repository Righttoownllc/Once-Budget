// QA (independent) for v1.76's status tiles on screen: a tile keeps its DOM node (keyboard and TalkBack
// focus) across renders, and the On cards header names the right date. Same fictional budget and
// harness as status-tiles.test.mjs. Run from budget/web:  node --test test/qa-status-tiles-ui.test.mjs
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
    export const budgetId = () => 'main'; export const budgetDbName = () => 'budget-qa-status-tiles-ui';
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
const { Budget } = await import('../src/views/Budget.jsx');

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


const show = async (data, fresh = true) => { if (fresh) await act(() => render(null, root)); await act(() => render(h(Budget, { data }), root)); };
const tile = label => find(n => n.localName === 'button' && hasCls(n, 'stile') && text(n).startsWith(label), 'tile ' + label);

// Keyboard/TalkBack: a tile pressed with Enter must keep focus (Budget.jsx StatusTiles declares Tile
// inside its render, so every render makes a new component type and Preact replaces all three buttons).
test('a tile stays the same element when the screen re-renders (focus is not lost)', async () => {
  const d = await setup();
  await show(d);
  const cash = tile('Cash to cover');
  cash.focus();
  await click(cash);
  assert.equal(tile('Cash to cover').attributes['aria-pressed'], 'true');
  // Compare identity with assert.ok, never assert.equal(nodeA, nodeB): on failure node's AssertionError
  // util.inspect()s both fake-DOM trees (cyclic parent/child links, depth 1000) and runs out of memory.
  assert.ok(tile('Cash to cover') === cash, 'the pressed tile was replaced by a new node: keyboard and TalkBack focus are lost');
  assert.ok(globalThis.document.activeElement.isConnected, 'focus is on a node that left the page');
  await act(() => render(null, root));
});

// Next month, the card parts carried from this month move to Card payoff at the end of THIS month
// (each line says so), so the header must not say they move at the end of next month.
test('On cards header in a later month does not contradict its lines', async () => {
  const d = await setup();
  await show(d);
  await click(button('Next month'));
  await click(tile('On cards'));
  const t = screenText();
  const lineDates = [...t.matchAll(/Moves to 💳 Card payoff (on \w+ \d+)/g)].map(m => m[1]);
  assert.ok(lineDates.length > 0, 'card lines name a date');
  const head = t.match(/it moves to 💳 Card payoff (on \w+ \d+)/)?.[1];
  for (const w of lineDates) assert.equal(head, w, `header says "${head}", a line says "${w}"`);
  await act(() => render(null, root));
});

// TalkBack: focus stays on the tile, so what the list now shows is said by a polite live region that is
// always on the page (in the header), not one that appears with the list.
test('pressing a tile announces the filtered list in a live region that stays on the page', async () => {
  const d = await setup();
  await show(d);
  const live = find(n => n.localName === 'span' && hasCls(n, 'srlive'), 'live region');
  assert.equal(live.attributes.role, 'status');
  assert.equal(live.attributes['aria-live'], 'polite');
  assert.equal(text(live), '');
  await click(tile('Cash to cover'));
  assert.ok(find(n => hasCls(n, 'srlive'), 'live region') === live, 'the live region was replaced, so it would not be announced');
  assert.equal(text(live), '4 categories with cash to cover');
  await click(tile('On cards'));
  assert.equal(text(live), '3 categories with card overspending');
  await click(tile('To check'));
  assert.match(text(live), /^\d+ things? to check$/);
  await click(tile('To check'));
  assert.equal(text(live), '');
  await act(() => render(null, root));
});

// Defect 3: Cover all cash lives in the list's heading (in the flow, right under the tiles). A compact copy
// shows in thumb reach only while that one is out of view (scrolled past, or below the fold under a tall
// header at large text), placed above the Menu bar by its measured height, never under it.
test('Cover all cash is in the Cash to cover heading; the bottom bar only while that is out of view', async () => {
  const d = await setup();
  await show(d);
  await click(tile('Cash to cover'));
  const head = find(n => hasCls(n, 'fhead'), 'filter heading');
  const btn = button('Cover all cash · $103.25');
  assert.ok(within(btn, head), 'Cover all cash is inside the heading');
  assert.ok(!everywhere().some(n => hasCls(n, 'fbar')), 'no bottom bar without IntersectionObserver');
  await act(() => render(null, root));

  // The heading's button out of view: the bar shows, above a 50px Menu bar; back in view: gone.
  const seen = [];
  globalThis.IntersectionObserver = class { constructor(cb, o) { this.cb = cb; seen.push(this); this.o = o; } observe(el) { this.el = el; } disconnect() { this.off = true; } };
  const bbar = { getClientRects: () => [1], getBoundingClientRect: () => ({ height: 50 }) };
  doc.querySelector = sel => (sel === '.bbar' ? bbar : null);
  try {
    await show(d);
    await click(tile('Cash to cover'));
    const io = seen.filter(x => !x.off).pop();
    assert.ok(io && hasCls(io.el, 'fcover'), "watches the heading's Cover all cash");
    assert.equal(io.o.rootMargin, '0px 0px -50px 0px', 'under the Menu bar counts as out of view');
    await act(() => io.cb([{ intersectionRatio: 0, isIntersecting: false }]));
    const bar = find(n => hasCls(n, 'fbar'), 'bottom bar');
    assert.equal(bar.style.bottom, '58px', 'above the Menu bar');
    assert.ok(!hasCls(bar, 'wide'), 'phone layout keeps clear of the + button');
    assert.equal(everywhere().filter(n => n.localName === 'button' && text(n).startsWith('Cover all cash')).length, 2);
    await act(() => io.cb([{ intersectionRatio: 1, isIntersecting: true }]));
    assert.ok(!everywhere().some(n => hasCls(n, 'fbar')), 'heading in view: no second Cover all cash');
    await act(() => render(null, root));
  } finally { delete globalThis.IntersectionObserver; delete doc.querySelector; }

  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../src/app.css', import.meta.url), 'utf8');
  const rule = css.match(/\.fhead \.fcover \{([^}]*)\}/)?.[1];
  assert.ok(rule, '.fhead .fcover rule');
  assert.match(rule, /min-height: 48px/, 'a 48px target');
  assert.match(rule, /flex: 1 1 100%/, 'its own line, so it never squeezes the title at large text');
  const fbar = css.match(/\n\.fbar \{([^}]*)\}/)?.[1];
  assert.ok(fbar, '.fbar rule');
  assert.doesNotMatch(fbar, /bottom:/, 'no fixed offset: set from the Menu bar\'s measured height');
  assert.match(css, /\.fbar\.wide \{ right: 14px; \}/, 'no room kept for the + button in the wide layout (before it is measured)');
  assert.match(css, /\.tz-big \.fbar \.fbamt \{ display: none; \}/, 'one line at large text');
  const src = readFileSync(new URL('../src/views/Budget.jsx', import.meta.url), 'utf8');
  assert.match(src, /wide=\{wide\}/, 'FilterView knows the wide layout');
});

// Cover the cash parts by assigning them. Groceries' newest purchase is cash, so it's covered whole: what's
// left is only on cards ($148.50: Gifts $100.00, Dining out $48.50).
async function cashCovered(d) {
  const extra = { gifts: 3000, groc: 6500, gas: 2200, home: 1125 };
  for (const [id, a] of Object.entries(extra)) await store.assign(id, M, ASSIGN[id] + a);
  return load();
}

test('No cash to cover says what is still on cards, as rolling on or off has it', async () => {
  for (const roll of [true, false]) {
    let d = await setup({ roll });
    d = await cashCovered(d);
    await show(d);
    await click(tile('Cash to cover'));
    const t = screenText();
    assert.match(t, /No cash to cover/);
    if (roll) assert.match(t, /The \$148\.50 left on cards can wait: on \w+ \d+ it moves to 💳 Card payoff\./);
    else {
      assert.match(t, /The \$148\.50 left on cards stays overspent until you cover it\./);
      assert.doesNotMatch(t, /can wait/);
    }
    assert.ok(button('See On cards'));
    await act(() => render(null, root));
  }
});

test('No cash to cover leaves the cards sentence out when nothing is on cards', async () => {
  let d = await setup();
  for (const [id, a] of Object.entries({ gifts: 23000, groc: 66500, dine: 19850, gas: 20200, home: 9125 })) await store.assign(id, M, a);
  d = await load();
  await show(d);
  await click(tile('Cash to cover'));
  const t = screenText();
  assert.match(t, /No cash to cover/);
  assert.doesNotMatch(t, /left on cards/);
  await act(() => render(null, root));
});

test("Money check's pill counts the Unaccounted line, so it never reads \"0 to fix\"", async () => {
  const { moneyCheckFixes } = await import('../src/views/Budget.jsx');
  const T0 = { check: { count: 0 } }, T2 = { check: { count: 2 } };
  assert.equal(moneyCheckFixes({ unaccounted: 0 }, T0), 0, '✓ All accounted for');
  assert.equal(moneyCheckFixes({ unaccounted: 1250 }, T0), 1, 'Unaccounted is off: 1 to fix');
  assert.equal(moneyCheckFixes({ unaccounted: -500 }, T2), 3);
  assert.equal(moneyCheckFixes({ unaccounted: 0 }, T2), 2);
  const src = (await import('node:fs')).readFileSync(new URL('../src/views/Budget.jsx', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /`\$\{T\.check\.count\} to fix`/, 'the pill shows the same count it checks');
});
