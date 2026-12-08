// QA re-test (v1.76 status tiles): On cards dates when card debt from an unrolled earlier month (pending) and
// this month's (Dec 31) are both listed, for a full member and a spender; focus after Cover all cash.
// Harness copied from qa-status-tiles-ui.test.mjs. Fictional data only. Run from budget/web:
//   node --test test/qa2-tiles-retest.test.mjs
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
    export const budgetId = () => 'main'; export const budgetDbName = () => 'budget-qa2-tiles-retest';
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
let EXTRA = [];   // more transactions for one test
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
    txs: [...TXS, ...EXTRA], scheduled: [], rules: [],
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

// Last month's card purchase in Dining out ($50.00 on Visa Demo, nothing assigned there) hasn't rolled yet
// (rolled_through two months back), so it moves "shortly"; this month's card parts move on Dec 31.
const P = addMonths(M, -1);
async function pendingBudget() {
  EXTRA = [{ id: 'n1', account_id: 'visa', amount: -5000, date: `${P}-10`, category_id: 'dine', payee: 'Taco Stand' }];
  await setup();
  await store.setPref('rolled_through', addMonths(M, -2));
  return load();
}
const endOf = m => { const [y, mo] = m.split('-').map(Number); return 'on ' + new Date(Date.UTC(y, mo, 0)).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' }); };   // text() reads a no-break space as a space

const headWhen = t => t.match(/it moves to 💳 Card payoff (\(.*?\)|on \S+ \d+|shortly)/)?.[1];
// Every card line's amount and when, summed by when: the header must say the same.
function linesByWhen(t) {
  const out = {};
  for (const m of t.matchAll(/💳 Visa Demo|💳 Store card/g)) {
    const rest = t.slice(m.index, m.index + 200);
    const x = rest.match(/^💳 [\w ]+? \$([\d,.]+)(?:Can wait · m|M)oves to 💳 Card payoff (on \S+ \d+|shortly|when someone who can change everything opens the budget)/);
    if (x) out[x[2]] = Math.round(((out[x[2]] || 0) + +x[1].replace(/,/g, '')) * 100) / 100;
  }
  return out;
}

for (const who of ['owner', 'spender']) {
  test(`On cards header lists both the pending roll and this month's, as its lines do (${who}, this month and next)`, async () => {
    const d = await pendingBudget();
    store.access.role = who === 'spender' ? 'spender' : null;
    try {
      const soon = who === 'spender' ? 'when someone who can change everything opens the budget' : 'shortly';
      await show(d);
      for (const step of ['this', 'next']) {
        if (step === 'next') await click(button('Next month'));
        await click(tile('On cards'));
        const t = screenText();
        const lines = linesByWhen(t);
        assert.deepEqual(lines, { [soon]: 50, [endOf(M)]: 173.5 }, `${step} month: card lines by when`);
        assert.equal(headWhen(t), `($50.00 ${soon} and $173.50 ${endOf(M)})`, `${step} month header`);
      }
      await act(() => render(null, root));
    } finally { store.access.role = null; EXTRA = []; }
  });
}

test("No cash to cover with cards moving at two times says both, like the On cards header", async () => {
  let d = await pendingBudget();
  for (const [id, a] of Object.entries({ gifts: 3000, groc: 6500, gas: 2200, home: 1125 })) await store.assign(id, M, ASSIGN[id] + a);
  d = await load();
  try {
    await show(d);
    await click(tile('Cash to cover'));
    const t = screenText();
    assert.match(t, /No cash to cover/);
    assert.ok(t.includes(`The $198.50 left on cards can wait: it moves to 💳 Card payoff ($50.00 shortly and $148.50 ${endOf(M)}).`), t.slice(0, 600));
    await act(() => render(null, root));
  } finally { EXTRA = []; }
});
