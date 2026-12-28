// v1.76: card payments. A. Accounts' "Payments to fund" (features.js paymentsToFund: which cards are listed,
// due dates, and the Fund amounts, found by simulating the payoff category's minimums-first share-out).
// B. Taking money back from the payoff category to Ready to assign (payoffSetAside, payoffShift,
// takeBackFromPayoff), and Move… using the same cap. C. The On cards tile's "+ $X to fund" line, the payoff
// line's Fund minimums / Fund all, the Fund wording of the Cover sheet, and the row's "tap to fund".
// The sums run on the real store.js over fake-indexeddb; the screens (Accounts, Budget) are rendered with
// Preact into a small fake DOM. Fictional data only (Visa Demo, Store card, Gold Demo, Demo Shop).
// Run from budget/web:  node --test test/card-payments.test.mjs
import 'fake-indexeddb/auto';
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.__APP_VERSION__ = 'test'; globalThis.__CHANGELOG__ = [];
globalThis.window = globalThis;
globalThis.addEventListener ||= () => {};
globalThis.removeEventListener ||= () => {};
globalThis.innerWidth = 412;
globalThis.location ||= { hash: '#/accounts' };
globalThis.dispatchEvent ||= () => {};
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
    export const budgetId = () => 'main'; export const budgetDbName = () => 'budget-card-payments-test';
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
  closest() { return null; }   // enough for Select's sheet title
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
const B = await import('../src/budget.js');
const F = await import('../src/features.js');
const { h, render } = await import('preact');
const { act } = await import('preact/test-utils');
const { Budget } = await import('../src/views/Budget.jsx');
const { Accounts } = await import('../src/views/Accounts.jsx');

const toasts = [];
globalThis.__ui = { toast: m => toasts.push(m), open() {}, search() {} };
const fire = (n, type, extra = {}) => { const k = Object.keys(n.listeners).find(x => x.toLowerCase() === type); assert.ok(k, `${n.localName} listens for ${type}`); return n.listeners[k].call(n, { type: k, target: n, currentTarget: n, preventDefault() {}, stopPropagation() {}, ...extra }); };
const wait = ms => new Promise(r => st(r, ms));
const click = async n => { await act(() => { Promise.resolve(fire(n, 'click')).catch(e => { throw e; }); }); await wait(40); await act(() => {}); };
const type = async (n, value) => { n.value = value; await act(() => fire(n, 'input')); };
const maybe = pred => everywhere().find(pred) || null;
const btn = (label, scope) => maybe(n => n.localName === 'button' && (!scope || within(n, scope)) && (text(n) === label || n.attributes['aria-label'] === label));
const off = n => n.disabled === true || n.attributes.disabled != null;
const same = (a, b, msg) => assert.ok(a === b, msg);   // never assert.equal on fake-DOM nodes (they print cyclically)

// ---- The fictional budget (cents) -------------------------------------------------------------------------
// Three cards. Visa Demo started $500.00 in debt (put in Card payoff), then $300.00 of groceries two months
// ago ($100.00 assigned: $200.00 rolled) and $60.00 this month (paid for by Groceries). Store card: $150.00
// of hobbies last month, nothing assigned (all rolled). Gold Demo: an $800.00 starting balance with no
// category. So Card payoff holds $850.00 of card debt (Visa Demo $700.00, Store card $150.00); Visa Demo
// has $160.00 Ready to pay from its categories, the other two nothing. Minimums: $50.00, $35.00, $40.00.
const M = B.ym(), P1 = B.addMonths(M, -1), P2 = B.addMonths(M, -2), P3 = B.addMonths(M, -3), N = B.addMonths(M, 1);
const T0 = M + '-13';
const accounts = [
  { id: 'chk', name: 'Demo Checking', type: 'checking', on_budget: 1, sort: 0 },
  { id: 'visa', name: 'Visa Demo', type: 'credit', on_budget: 1, sort: 1 },
  { id: 'store', name: 'Store card', type: 'credit', on_budget: 1, sort: 2 },
  { id: 'gold', name: 'Gold Demo', type: 'credit', on_budget: 1, sort: 3 },
];
const groups = [{ id: 'g', name: 'Everyday', sort: 0 }, { id: 'd', name: 'Debt', sort: 1 }];
const categories = [['groc', 'Groceries', 'g'], ['fun', 'Hobbies', 'g'], ['gas', 'Fuel', 'g'], ['pay', 'Card payoff', 'd']].map(([id, name, group_id], i) => ({ id, group_id, name, sort: i, target: 0, note: '', ...(id === 'pay' ? { icon: '💳' } : {}) }));
const basePrefs = {
  payoff_category_id: 'pay', roll_card_overspending: '1',
  'debt:visa': JSON.stringify({ apr: 24, min: 5000 }), 'debt:store': JSON.stringify({ apr: 29, min: 3500 }), 'debt:gold': JSON.stringify({ apr: 19, min: 4000 }),
};
let n = 0;
const tx = (acct, cents, date, cat, extra = {}) => ({ id: 't' + (++n), account_id: acct, amount: cents, date, category_id: cat, payee: 'Demo Shop', created_at: n, ...extra });
const asg = (c, m, a) => ({ category_id: c, month: m, assigned: a, deleted: 0 });
const pay = (card, cents, date, id) => [tx('chk', -cents, date, null, { transfer_id: id, payee: 'Transfer' }), tx(card, cents, date, null, { transfer_id: id, payee: 'Transfer' })];
function roll(d, from, through) {
  const { after } = F.planRoll(d, from, through, 'pay');
  const by = {};
  for (const b of after.months) by[b.category_id + '|' + b.month] = (by[b.category_id + '|' + b.month] || 0) + b.assigned;
  return { ...after, months: Object.entries(by).map(([k, a]) => { const [c, m] = k.split('|'); return asg(c, m, a); }), prefs: { ...after.prefs, rolled_through: through } };
}
function base({ payAssign = 0, payMonth = M, extraTx = () => [], extraMonths = [], prefs = {}, scheduled = [], rolled = true } = {}) {
  n = 0;
  const txs = [
    tx('chk', 600000, P3 + '-01', null, { payee: 'Paycheck' }),
    tx('visa', -50000, P3 + '-02', 'pay', { payee: 'Starting balance' }),
    tx('gold', -80000, P3 + '-02', null, { payee: 'Starting balance' }),
    tx('visa', -30000, P2 + '-10', 'groc'),
    tx('store', -15000, P1 + '-12', 'fun'),
    tx('visa', -6000, M + '-03', 'groc'),
  ];
  txs.push(...extraTx());
  let d = { accounts, groups, categories, months: [asg('groc', P2, 10000), asg('groc', M, 10000), ...extraMonths], txs, scheduled, rules: [], prefs: { ...basePrefs, ...prefs } };
  if (rolled) d = roll(d, P3, P1);
  if (payAssign) d = assignPay(d, payAssign, payMonth);   // one row per category and month, as the store keeps them
  return d;
}
const ready = (d, m = M) => Object.fromEntries(Object.entries(B.coverageAll(d, m)).map(([k, c]) => [k, c.ready]));
const payRow = (d, m = M) => B.monthView(d, m).groups.flatMap(g => g.rows).find(r => r.id === 'pay');
const rta = (d, m = M) => B.monthView(d, m).ready_to_assign;
const assignPay = (d, extra, m = M) => ({ ...d, months: [...d.months.filter(b => !(b.category_id === 'pay' && b.month === m)), asg('pay', m, d.months.filter(b => b.category_id === 'pay' && b.month === m).reduce((t, b) => t + b.assigned, 0) + extra)] });
const line = (P, id) => P.lines.find(l => l.id === id);

// ---- A. paymentsToFund ------------------------------------------------------------------------------------
test('paymentsToFund lists the cards whose minimum has no money behind it, and says why', () => {
  const d = base();
  assert.equal(payRow(d).available, -85000);
  assert.deepEqual(ready(d), { visa: 16000, store: 0, gold: 0 });
  const P = F.paymentsToFund(d, M, T0);
  assert.equal(P.payoff.id, 'pay'); assert.equal(P.noPayoff, false);
  // Visa Demo's $160.00 ready is over its $50.00 minimum: not listed.
  assert.deepEqual(P.lines.map(l => l.id).sort(), ['gold', 'store']);
  const s = line(P, 'store');
  assert.deepEqual([s.min, s.minSet, s.debt, s.ready, s.paid, s.target, s.short, s.fund, s.left, s.due], [3500, true, 15000, 0, 0, 3500, 3500, 3500, 0, null]);
  // Gold Demo's debt is an uncategorized starting balance: nothing held in Card payoff, so funding can't help.
  const g = line(P, 'gold');
  assert.deepEqual([g.short, g.fund, g.left, g.uncat.n, g.uncat.amount, g.overspent], [4000, 0, 4000, 1, 80000, 0]);
  assert.equal(P.fundAll, 3500, 'only what funding can fix');
});

test('a card that already paid its minimum this month is not listed; a part payment lowers what is needed', () => {
  const paid = base({ extraTx: () => pay('store', 3500, M + '-05', 'p1') });
  assert.ok(!line(F.paymentsToFund(paid, M, T0), 'store'), 'paid its $35.00 minimum');
  const part = base({ extraTx: () => pay('store', 2000, M + '-05', 'p2') });
  const s = line(F.paymentsToFund(part, M, T0), 'store');
  assert.deepEqual([s.paid, s.target, s.short], [2000, 1500, 1500]);
  // A refund or a purchase isn't a payment.
  const refund = base({ extraTx: () => [tx('store', 3500, M + '-06', 'fun')] });
  assert.equal(line(F.paymentsToFund(refund, M, T0), 'store').paid, 0);
  // Last month's payment doesn't count for this month.
  const old = base({ extraTx: () => pay('store', 3500, P1 + '-20', 'p3') });
  assert.equal(line(F.paymentsToFund(old, M, T0), 'store').paid, 0);
});

test('due dates come from the card\'s next scheduled payment: soon within 7 days, overdue once passed', () => {
  const sched = (id, to, next_date) => ({ id, payee: 'Transfer', amount: -3500, frequency: 'monthly', next_date, account_id: 'chk', transfer_to: to, auto: 0 });
  const d = base({ scheduled: [sched('s1', 'store', M + '-20'), sched('s0', 'store', N + '-20'), sched('s2', 'gold', M + '-05'), sched('s3', 'chk', M + '-01')] });
  const P = F.paymentsToFund(d, M, T0);
  const s = line(P, 'store'), g = line(P, 'gold');
  assert.deepEqual([s.due, s.days, s.soon, s.overdue], [M + '-20', 7, true, false], 'the earliest of its scheduled payments');
  assert.deepEqual([g.due, g.soon, g.overdue], [M + '-05', false, true]);
  assert.deepEqual(P.lines.map(l => l.id), ['gold', 'store'], 'overdue first');
  assert.equal(line(F.paymentsToFund(d, M, M + '-12'), 'store').soon, false, '8 days away');
  assert.equal(line(F.paymentsToFund(base(), M, T0), 'store').due, null, 'no scheduled payment: no date');
});

test('an estimated minimum is flagged; no payoff category means nothing can be funded', () => {
  const est = base({ prefs: { 'debt:store': JSON.stringify({ apr: 29 }) } });
  const s = line(F.paymentsToFund(est, M, T0), 'store');
  assert.equal(s.minSet, false);
  assert.equal(s.min, B.debtList(est).find(x => x.id === 'store').min, "the debt plan's estimate");
  const none = base({ rolled: false, prefs: { payoff_category_id: '', roll_card_overspending: '0' } });
  const P = F.paymentsToFund(none, M, T0);
  assert.equal(P.noPayoff, true); assert.equal(P.payoff, null); assert.equal(P.fundAll, 0);
  assert.ok(P.lines.length > 0 && P.lines.every(l => l.fund === 0));
  // Store card's hobbies are overspent in their category (nothing rolled): the pointer is "cover overspending".
  assert.ok(line(P, 'store').overspent > 0);
});

// The property the buttons rely on: funding `fund` is enough, and one cent less is not.
const scenarios = {
  'snowball (default)': () => base(),
  'avalanche, the other card first in line': () => base({ prefs: { 'debt:strategy': 'avalanche', 'debt:visa': JSON.stringify({ apr: 31, min: 5000 }) } }),
  '$10.00 already assigned': () => base({ payAssign: 1000 }),
  '$10.00 assigned last month': () => base({ payAssign: 1000, payMonth: P1 }),
  'your own card order, Visa Demo first': () => base({ prefs: { roll_fund_by_plan: '0', roll_fund_order: JSON.stringify(['visa', 'store']) } }),
  'Visa Demo paid $300.00 this month (more than was ready)': () => base({ extraTx: () => pay('visa', 30000, M + '-05', 'p9'), prefs: { 'debt:visa': JSON.stringify({ apr: 24, min: 40000 }) } }),
  "Visa Demo's groceries not paid for this month": () => base({ extraMonths: [asg('groc', M, -10000)] }),
  'Store card left out of the debt plan': () => base({ prefs: { 'debt:exclude': JSON.stringify(['store']) } }),
};
for (const [name, make] of Object.entries(scenarios)) test(`Fund amounts are the smallest that work: ${name}`, () => {
  const d = make();
  const P = F.paymentsToFund(d, M, T0);
  const can = P.lines.filter(l => l.fund > 0);
  assert.ok(can.length > 0, 'something to fund');
  const deficit = -payRow(d).available;
  const most = ready(assignPay(d, P.absorb + deficit));
  for (const l of can) {
    const goal = Math.min(l.target, most[l.id]);
    assert.equal(l.left, l.target - goal);
    assert.ok(ready(assignPay(d, P.absorb + l.fund))[l.id] >= goal, `${l.name}: funding ${l.fund} is enough`);
    assert.ok(ready(assignPay(d, P.absorb + l.fund - 1))[l.id] < goal, `${l.name}: a cent less is not`);
    assert.ok(l.fund <= deficit);
    // And it costs exactly that much of Ready to assign.
    assert.equal(rta(d) - rta(assignPay(d, P.absorb + l.fund)), l.fund, `${l.name}: Ready to assign drops by the amount`);
  }
  const after = ready(assignPay(d, P.absorb + P.fundAll)), before = ready(assignPay(d, P.absorb + P.fundAll - 1));
  assert.ok(can.every(l => after[l.id] >= Math.min(l.target, most[l.id])), 'Fund all leaves no fundable card short');
  assert.ok(can.some(l => before[l.id] < Math.min(l.target, most[l.id])), 'a cent less leaves one short');
  assert.ok(P.fundAll >= Math.max(...can.map(l => l.fund)));
  // Once funded, those cards leave the list (or keep only what funding can't fix).
  const P2 = F.paymentsToFund(assignPay(d, P.absorb + P.fundAll), M, T0);
  assert.equal(P2.fundAll, 0);
  assert.ok(P2.lines.every(l => l.fund === 0));
});

test('minimums are shared first across every card, so one card can need more than it is short', () => {
  // Avalanche with Visa Demo at the higher rate: Card payoff's first $50.00 is Visa Demo's minimum, even
  // though Visa Demo already has $160.00 ready from its categories.
  const d = base({ prefs: { 'debt:strategy': 'avalanche', 'debt:visa': JSON.stringify({ apr: 31, min: 5000 }) } });
  const s = line(F.paymentsToFund(d, M, T0), 'store');
  assert.deepEqual([s.short, s.fund], [3500, 8500]);
  assert.equal(F.fundNote(d, M, s.fund, ['Store card']), "For Store card's minimum payment. Visa Demo's Ready to pay rises to $210.00; Store card's to $35.00.");
});

test('after a payment beyond what was set aside, the Fund writes the re-labelled part on top (payoffAbsorb)', async () => {
  // Visa Demo paid $300.00 with $160.00 ready: $140.00 of Card payoff's debt was paid straight from Ready
  // to assign. The next $140.00 assigned there this month only re-labels that payment.
  const d = base({ extraTx: () => pay('visa', 30000, M + '-05', 'p9') });
  assert.equal(payRow(d).paid_down, 14000);
  assert.equal(F.payoffAbsorb(d, M), 14000);
  assert.equal(F.payoffAbsorb(base(), M), 0);
  const half = assignPay(d, 7000);
  assert.deepEqual([rta(half), payRow(half).available, ready(half).store], [rta(d), payRow(d).available, 0], 'assigning $70.00 changes nothing anyone sees');
  assert.equal(F.payoffAbsorb(half, M), 7000);
  const P = F.paymentsToFund(d, M, T0);
  assert.deepEqual([P.absorb, line(P, 'store').fund], [14000, 3500], 'the Fund amount is the real cost');
  // The Cover sheet's write (coverFrom) puts both in: $35.00 from Ready to assign counts in full.
  const loadD = await seed(d);
  const used = await F.coverFrom(d, M, ['pay'], 'rta', 3500, 'Funded $35.00 into Card payoff from Ready to assign');
  const d2 = await loadD();
  assert.equal(used, 3500);
  assert.equal(d2.months.filter(b => b.category_id === 'pay' && b.month === M).reduce((t, b) => t + b.assigned, 0), 17500);
  assert.equal(ready(d2).store, 3500);
  assert.equal(rta(d) - rta(d2), 3500);
  assert.ok(!line(F.paymentsToFund(d2, M, T0), 'store'));
});

// ---- B. Money set aside, and taking it back --------------------------------------------------------------
// Since the payment-attribution change, "set aside for card payments" is every budget card's Ready to pay (what its
// purchases' categories paid for too), plus what Card payoff holds that no card needs: all of it can be taken back.
// The part that is Card payoff's own money (what this test was written for, and what `total` used to be) is
// `inPayoff`. Every budget here has Visa Demo's $160.00 that Groceries paid for, so each old total is $160.00 higher:
//   nothing assigned $0.00 -> $160.00; $85.00 assigned -> $245.00 (Visa Demo $160.00 + $50.00, Store card $35.00);
//   $1,000.00 assigned -> $1,160.00 ($850.00 behind the cards' held debt, $150.00 spare, $160.00 from Groceries);
//   $85.00 assigned and $35.00 of it used by a payment -> $210.00.
test('payoffSetAside: the cards\' Ready to pay, from their categories and from Card payoff (what was assigned in and not used by a payment yet, this month or carried), and what no card needs', () => {
  assert.deepEqual(F.payoffSetAside(base(), M), { total: 16000, funded: 16000, spare: 0, inPayoff: 0, cards: [{ id: 'visa', name: 'Visa Demo', amount: 16000, ready: 16000, fromPayoff: 0 }] });
  const d = base({ payAssign: 8500 });
  const a = F.payoffSetAside(d, M);
  assert.deepEqual([a.total, a.funded, a.spare, a.inPayoff], [24500, 24500, 0, 8500]);
  assert.deepEqual(a.cards.map(k => [k.name, k.amount, k.fromPayoff]), [['Visa Demo', 21000, 5000], ['Store card', 3500, 3500]]);
  // Assigned last month: the same, carried.
  const carried = base({ payAssign: 8500, payMonth: P1 });
  assert.equal(payRow(carried).assigned, 0);
  assert.deepEqual([F.payoffSetAside(carried, M).total, F.payoffSetAside(carried, M).inPayoff], [24500, 8500]);
  // More than the debt: the rest is spare.
  const over = base({ payAssign: 100000, payMonth: P1 }), o = F.payoffSetAside(over, M);
  assert.deepEqual([payRow(over).available, o.funded, o.spare, o.total, o.inPayoff], [15000, 101000, 15000, 116000, 100000]);
  // A payment used some of it: only the rest is set aside.
  const used = base({ payAssign: 8500, extraTx: () => pay('store', 3500, M + '-06', 'p4') });
  assert.deepEqual([F.payoffSetAside(used, M).total, F.payoffSetAside(used, M).inPayoff], [21000, 5000]);
});

for (const [name, make] of Object.entries({
  'assigned this month': () => base({ payAssign: 8500 }),
  'assigned last month': () => base({ payAssign: 8500, payMonth: P1 }),
  'more than the debt, assigned last month': () => base({ payAssign: 100000, payMonth: P1 }),
  'part used by a payment': () => base({ payAssign: 8500, extraTx: () => pay('store', 3500, M + '-06', 'p4') }),
  'part used by a payment, assigned last month': () => base({ payAssign: 8500, payMonth: P1, extraTx: () => pay('store', 3500, M + '-06', 'p4') }),
})) test(`taking back up to the set-aside amount lands in Ready to assign in full, this month and next: ${name}`, () => {
  const d = make();
  const cap = F.payoffSetAside(d, M).total;
  assert.ok(cap > 0);
  // The cap is $160.00 higher than it was in each case (Visa Demo's Ready to pay from Groceries: see above).
  const A = F.payoffSetAside(d, M), usedThisMonth = /part used/.test(name) ? 3500 : 0;
  for (const x of [1, Math.floor(cap / 2), cap]) {
    const sh = F.payoffShift(d, M, -x);
    assert.equal(sh.delta, -x);
    // What is written: Assigned lower by x. One case writes more (this was always `assigned - x` while only Card
    // payoff's own money could be taken): Store card's $35.00 payment this month used money that was in Card payoff,
    // and money assigned to the category counts for the month's payments first. Taking more than Card payoff still
    // holds ($50.00) would leave that payment without it (which changes nothing anyone sees), so Assigned is lowered
    // past it, by the $35.00 the payment used (payoffUnassignFor). Everything shown below still moves by exactly x.
    assert.equal(sh.assigned, payRow(d).assigned - x - (x > A.inPayoff ? usedThisMonth : 0));
    const after = { ...d, months: [...d.months.filter(b => !(b.category_id === 'pay' && b.month === M)), asg('pay', M, sh.assigned)] };
    assert.equal(rta(after) - rta(d), x, `${x}: Ready to assign rises by all of it`);
    assert.equal(sh.rtaAfter, rta(after));
    assert.equal(rta(after, N) - rta(d, N), x, 'and next month');
    assert.equal(payRow(after).available, payRow(d).available - x);
    assert.equal(F.payoffSetAside(after, M).total, cap - x, 'what is left set aside');
    for (const c of sh.cards) assert.equal(ready(after)[c.id], c.after);
  }
  // Asking for more is capped at what's set aside.
  assert.equal(F.payoffShift(d, M, -(cap + 5000)).delta, -cap);
});

test('payoffShift says what a take-back does to each card; takeBackFromPayoff writes it as one change', async () => {
  const d = base({ payAssign: 8500, payMonth: P1 });
  const sh = F.payoffShift(d, M, -8500);
  assert.deepEqual(sh.cards.map(c => [c.name, c.before, c.after]), [['Visa Demo', 21000, 16000], ['Store card', 3500, 0]]);
  assert.equal(F.payoffShiftLine(sh), "Visa Demo's Ready to pay drops to $160.00; Store card's to $0.00.");
  assert.equal(sh.assigned, -8500, "a negative Assigned this month, for money that came from last month's");
  // What's left ($50.00) is shared minimums-first again: Store card keeps its $35.00, Visa Demo gets the rest.
  assert.equal(F.payoffShiftLine(F.payoffShift(d, M, -3500)), "Visa Demo's Ready to pay drops to $175.00.");
  const loadD = await seed(d);
  const took = await F.takeBackFromPayoff(d, M, 8500);
  const d2 = await loadD();
  assert.equal(took, 8500);
  assert.equal(rta(d2) - rta(d), 8500);
  assert.deepEqual(ready(d2), { visa: 16000, store: 0, gold: 0 });
  const hist = await store.historyList(5);
  assert.equal(hist.length, 1, 'one history entry: one Undo');
  assert.match(hist[0].label, /Took \$85\.00 back from Card payoff to Ready to assign/);
  await store.undoBatch(hist[0].batch);
  // ($245.00: the $85.00 in Card payoff and Visa Demo's $160.00 from Groceries. It was $85.00 while only the first counted.)
  const back = await loadD();
  assert.deepEqual([F.payoffSetAside(back, M).total, F.payoffSetAside(back, M).inPayoff, rta(back)], [24500, 8500, rta(d)], 'Undo puts it back');
  // A closed month's assignments are locked.
  await assert.rejects(F.takeBackFromPayoff({ ...d, prefs: { ...d.prefs, closed_through: M } }, M, 100), /is closed/);
  // All of it, what the cards' categories set aside too: every card's Ready to pay goes to $0.00, no balance and no
  // other category changes, Card payoff shows the $245.00 more as card debt to fund, and Undo restores it exactly.
  const all = F.payoffShift(back, M, -24500);
  assert.deepEqual(all.cards.map(c => [c.name, c.before, c.after]), [['Visa Demo', 21000, 0], ['Store card', 3500, 0]]);
  assert.equal(all.assigned, -24500);
  assert.equal(await F.takeBackFromPayoff(back, M, 99999), 24500, 'capped at all of it');
  const d3 = await loadD();
  assert.deepEqual([rta(d3) - rta(d), payRow(d3).available, payRow(d).available], [24500, -101000, -76500]);
  assert.deepEqual(ready(d3), { visa: 0, store: 0, gold: 0 });
  assert.deepEqual(Object.values(B.coverageAll(d3, M)).map(c => c.debt), Object.values(B.coverageAll(d, M)).map(c => c.debt), 'no balance changes');
  for (const id of ['groc', 'fun', 'gas']) assert.equal(B.monthView(d3, M).groups.flatMap(g => g.rows).find(r => r.id === id).available, B.monthView(d, M).groups.flatMap(g => g.rows).find(r => r.id === id).available, id);
  assert.equal(F.payoffSetAside(d3, M).total, 0);
  // Nothing set aside: nothing written.
  assert.equal(await F.takeBackFromPayoff(d3, M, 100), 0);
  assert.equal((await store.historyList(9)).filter(x => !/^Undo: /.test(x.label || '')).length, 2, 'no entry for the take-back of nothing');
  await store.undoBatch((await store.historyList(9)).find(x => /Took \$245\.00 back/.test(x.label || '')).batch);
  const d4 = await loadD();
  assert.deepEqual([rta(d4), F.payoffSetAside(d4, M).total, payRow(d4).assigned], [rta(d), 24500, payRow(d).assigned], 'Undo of the whole take-back');
});

// ---- On screen --------------------------------------------------------------------------------------------
async function seed(d) {
  const { db } = store;
  for (const t of ['budget_months', 'household_prefs', 'history', 'outbox']) await db[t].clear();
  for (const b of d.months) await store.assign(b.category_id, b.month, b.assigned);
  for (const [k, v] of Object.entries(d.prefs)) await store.setPref(k, v);
  await db.history.clear(); await db.outbox.clear();
  return async () => ({ ...d, months: (await db.budget_months.toArray()).filter(r => !r.deleted), prefs: Object.fromEntries((await db.household_prefs.toArray()).filter(r => !r.deleted).map(r => [r.id, r.value])) });
}
const show = async (View, data, fresh = true) => { if (fresh) await act(() => render(null, root)); await act(() => render(h(View, { data }), root)); await wait(30); await act(() => {}); };
const unmount = () => act(() => render(null, root));
const tile = label => find(n => n.localName === 'button' && hasCls(n, 'stile') && text(n).startsWith(label), 'tile ' + label);
const card = cls => maybe(n => n.localName === 'div' && hasCls(n, cls));
const sched = (id, to, next_date) => ({ id, payee: 'Transfer', amount: -3500, frequency: 'monthly', next_date, account_id: 'chk', transfer_to: to, auto: 0 });

test('Accounts: Payments to fund sits above Ready to pay, with due dates in words and a Fund per line', async () => {
  const t = B.today();
  let d = base({ payAssign: 1000, scheduled: [sched('s1', 'store', B.addDays(t, 3)), sched('s2', 'gold', B.addDays(t, -2))], prefs: { 'debt:gold': JSON.stringify({ apr: 19 }) } });
  const loadD = await seed(d);
  d = await loadD();
  await show(Accounts, d);
  const s = screenText();
  assert.ok(s.indexOf('Payments to fund') >= 0 && s.indexOf('Payments to fund') < s.indexOf('Ready to pay'), 'above Ready to pay');
  const box = card('ptf');
  const lines = all(box).filter(x => hasCls(x, 'ptfline')).map(text);
  assert.equal(lines.length, 2);
  // Overdue first: Gold Demo, whose debt is an uncategorized starting balance (no Fund, a pointer instead).
  assert.match(lines[0], /^Gold Demo ?Overdue ?About \$\d+\.\d\d minimum, estimated · was due \w+ \d+ ?\$0\.00 ready · \$\d+\.\d\d short/);
  assert.match(lines[0], /Enter the real minimum/);
  assert.match(lines[0], /can't be funded in Card payoff yet: that debt isn't there\./);
  assert.match(lines[0], /1 uncategorized purchase ›/);
  assert.doesNotMatch(lines[0], /Fund \$/);
  assert.match(lines[1], /^Store card ?Due in 3 days ?\$35\.00 minimum · due \w+ \d+ ?\$10\.00 ready · \$25\.00 short ?Fund \$25\.00$/);
  assert.ok(!btn('Fund all · $25.00', box), 'one fundable card: no Fund all');
  const link = find(x => x.localName === 'a' && text(x).startsWith('1 uncategorized'), 'the pointer');
  assert.equal(link.attributes.href, '#/accounts/gold');
  assert.equal(find(x => x.localName === 'a' && text(x).startsWith('Enter the real'), 'estimate link').attributes.href, '#/debt');

  // Fund: the Cover sheet in its Fund wording, limited to the amount.
  const fundBtn = find(x => x.localName === 'button' && x.attributes['aria-label'] === 'Fund $25.00 for Store card', 'Fund');
  await click(fundBtn);
  const sh = sheetText();
  assert.match(sh, /Fund \$25\.00 of card debt/);
  assert.match(sh, /Card payoff holds \$840\.00 of card debt\. Where should the money come from\?/);
  assert.match(sh, /For Store card's minimum payment\. Store card's Ready to pay rises to \$35\.00\./);
  assert.doesNotMatch(sh, /overspent/i);
  const rtaRow = find(x => x.localName === 'button' && hasCls(x, 'tlrow') && text(x).includes('Ready to assign'), 'Ready to assign as a source');
  assert.match(text(rtaRow), /Fund \$25\.00$/);
  toasts.length = 0;
  await click(rtaRow);
  await wait(80);
  d = await loadD();
  await show(Accounts, d, false);
  assert.equal(payRow(d).assigned, 3500);
  assert.equal(ready(d).store, 3500);
  assert.match(toasts.join('|'), /Funded \$25\.00 into Card payoff from Ready to assign\./);
  const hist = await store.historyList(5);
  assert.match(hist[0].label, /Funded \$25\.00 into Card payoff from Ready to assign/, 'one history entry, so the toast offers Undo');
  assert.equal(sheetText(), '', 'the sheet closed');
  assert.deepEqual(all(card('ptf')).filter(x => hasCls(x, 'ptfline')).map(x => text(x).slice(0, 9)), ['Gold Demo'], 'Store card left the list');
  await wait(120);
  same(doc.activeElement, card('ptf'), 'its Fund button went with the line: focus goes to the card');
  await unmount();
});

test('Accounts: two short cards get Fund all; once funded the card says so; viewers see lines without buttons', async () => {
  // Visa Demo's groceries aren't paid for this month (its category is overspent), and its minimum is $200.00.
  let d = base({ prefs: { 'debt:visa': JSON.stringify({ apr: 24, min: 20000 }) } });
  const loadD = await seed(d);
  d = await loadD();
  const P = F.paymentsToFund(d, M);
  assert.deepEqual(P.lines.filter(l => l.fund > 0).map(l => [l.name, l.fund]), [['Store card', 3500], ['Visa Demo', 7500]]);
  assert.equal(P.fundAll, 7500);
  await show(Accounts, d);
  const all2 = find(x => x.localName === 'button' && text(x) === 'Fund all · $75.00', 'Fund all');
  await click(all2);
  assert.match(sheetText(), /Fund \$75\.00 of card debt/);
  assert.match(sheetText(), /For Store card and Visa Demo's minimum payments\./);
  await click(find(x => x.localName === 'button' && hasCls(x, 'tlrow') && text(x).includes('Ready to assign'), 'Ready to assign'));
  await wait(80);
  d = await loadD();
  await show(Accounts, d, false);
  const left = all(root).filter(x => hasCls(x, 'ptfline')).map(x => text(x).slice(0, 9));
  assert.deepEqual(left, ['Gold Demo'], 'only the card funding cannot fix is left');
  await unmount();

  // Everything fundable funded and Gold Demo categorized: the list is gone.
  // Viewers and "add purchases" people: the lines, no buttons.
  d = base();
  const load2 = await seed(d);
  d = await load2();
  store.access.role = 'viewer';
  try {
    await show(Accounts, d);
    const box = card('ptf');
    assert.ok(box, 'the card shows');
    assert.match(text(box), /Store card ?\$35\.00 minimum ?\$0\.00 ready · \$35\.00 short/);
    assert.equal(all(box).filter(x => x.localName === 'button' && /Fund/.test(text(x))).length, 0, 'no Fund buttons');
  } finally { store.access.role = null; }
  await unmount();
});

test('Accounts: a source with only part of it leaves the sheet open for the rest, not the first amount again', async () => {
  // Ready to assign has $20.00; Fuel holds the rest. Store card needs $35.00.
  let d = base({ extraMonths: [asg('gas', M, rta(base()) - 2000)] });
  const loadD = await seed(d);
  d = await loadD();
  assert.equal(rta(d), 2000);
  await show(Accounts, d);
  await click(find(x => x.localName === 'button' && x.attributes['aria-label'] === 'Fund $35.00 for Store card', 'Fund'));
  assert.match(sheetText(), /Fund \$35\.00 of card debt/);
  const row = find(x => x.localName === 'button' && hasCls(x, 'tlrow') && text(x).includes('Ready to assign'), 'Ready to assign');
  assert.match(text(row), /Take \$20\.00$/);
  toasts.length = 0;
  await click(row);
  await wait(80);
  d = await loadD();
  await show(Accounts, d, false);
  assert.match(toasts.join('|'), /\$20\.00 from Ready to assign\. \$15\.00 still to fund\./);
  assert.match(sheetText(), /Fund \$15\.00 of card debt/, 'the rest');
  assert.match(sheetText(), /Store card's Ready to pay rises to \$35\.00\./);
  const fuel = find(x => x.localName === 'button' && hasCls(x, 'tlrow') && text(x).includes('Fuel'), 'Fuel as a source');
  assert.match(text(fuel), /Fund \$15\.00$/);
  await click(fuel);
  await wait(80);
  d = await loadD();
  await show(Accounts, d, false);
  assert.equal(sheetText(), '');
  assert.equal(payRow(d).assigned, 3500);
  assert.equal(ready(d).store, 3500);
  assert.equal(rta(d), 0);
  await unmount();
});

test('Accounts: nothing short, no card; no payoff category, one line pointing to Budget rules', async () => {
  let d = base({ payAssign: 8500, extraTx: () => [] });
  d = { ...d, txs: d.txs.map(t => (t.account_id === 'gold' ? { ...t, category_id: 'pay' } : t)) };
  d = { ...d, months: [...d.months.filter(b => b.category_id !== 'pay' || b.month !== M), asg('pay', M, 8500 + 4000)] };
  let loadD = await seed(d);
  d = await loadD();
  assert.equal(F.paymentsToFund(d, M).lines.length, 0);
  await show(Accounts, d);
  assert.ok(!card('ptf'), 'not shown when no payment needs funding');
  assert.doesNotMatch(screenText(), /Payments to fund/);
  await unmount();

  d = base({ rolled: false, prefs: { payoff_category_id: '', roll_card_overspending: '0' } });
  loadD = await seed(d);
  d = await loadD();
  await show(Accounts, d);
  const box = card('ptf');
  assert.match(text(box), /There's no payoff category yet.*Set one up in Settings › Budget rules/);
  assert.equal(find(x => x.localName === 'a' && text(x).startsWith('Set one up'), 'rules link').attributes.href, '#/more/rules');
  assert.equal(all(box).filter(x => x.localName === 'button' && /Fund/.test(text(x))).length, 0, 'no Fund without a payoff category');
  assert.match(text(box), /Cover overspending ›/, "Store card's debt is in an overspent category");
  // The pointer asks the Budget tab for its On cards list.
  await click(find(x => x.localName === 'a' && text(x).startsWith('Cover overspending'), 'pointer'));
  assert.equal(F.takeTile(), 'card');
  assert.equal(F.takeTile(), null, 'asked once');
  await unmount();
});

test('Budget: the On cards tile says what is to fund; the payoff line offers Fund minimums beside Fund all', async () => {
  let d = base();
  const loadD = await seed(d);
  d = await loadD();
  await show(Budget, d);
  assert.match(text(tile('On cards')), /^On cards ?\$0\.00 ?\+ \$850\.00 to fund$/);
  assert.ok(!hasCls(tile('On cards'), 'ok'), 'no ✓ while card debt waits');
  // The Card payoff row has its cue back.
  const row = find(x => hasCls(x, 'crow') && text(x).includes('Card payoff'), 'Card payoff row');
  assert.match(text(row), /Card debt to fund: \$850\.00 · tap to fund/);
  await click(tile('On cards'));
  const s = screenText();
  assert.match(s, /Already in Card payoff/);
  // The line says what the button funds ($35.00), and apart from it what can't be funded here (Gold Demo's
  // $40.00: its debt has no category yet), with the way to it.
  assert.match(s, /Minimum payments are short\. Funding \$35\.00 covers Store card \$35\.00 ?\$40\.00 of the minimums can't be funded here yet: that debt isn't in Card payoff\. See Payments to fund/);
  assert.doesNotMatch(s, /Covering any of these is optional/, 'not said of the payoff line');
  assert.ok(btn('Fund all of Card payoff'));
  const mins = find(x => x.localName === 'button' && text(x) === 'Fund minimums · $35.00', 'Fund minimums');
  await click(mins);
  assert.match(sheetText(), /Fund \$35\.00 of card debt/);
  assert.match(sheetText(), /Card payoff holds \$850\.00 of card debt/);
  assert.match(sheetText(), /For Store card's minimum payment\. Store card's Ready to pay rises to \$35\.00\./);
  await click(find(x => x.localName === 'button' && hasCls(x, 'tlrow') && text(x).includes('Ready to assign'), 'Ready to assign'));
  await wait(80);
  d = await loadD();
  await show(Budget, d, false);
  assert.equal(payRow(d).assigned, 3500);
  assert.match(text(tile('On cards')), /\+ \$815\.00 to fund$/);
  assert.doesNotMatch(screenText(), /Fund minimums|Minimum payments are short/, 'the minimums are funded');
  assert.ok(btn('Fund all of Card payoff'), 'Fund all stays');
  // Fund all: the whole debt, in the Fund wording.
  await click(btn('Fund all of Card payoff'));
  assert.match(sheetText(), /Fund card debt/);
  assert.match(sheetText(), /Card payoff holds \$815\.00 of card debt/);
  assert.doesNotMatch(sheetText(), /overspent/i);
  await click(btn('Cancel', doc.body));
  await unmount();
});

test('Budget: a request from another screen opens on the On cards list', async () => {
  let d = base();
  const loadD = await seed(d);
  d = await loadD();
  F.goTile('card');
  await show(Budget, d);
  assert.equal(tile('On cards').attributes['aria-pressed'], 'true');
  assert.match(screenText(), /Already in Card payoff/);
  await unmount();
  await show(Budget, d);
  assert.equal(tile('On cards').attributes['aria-pressed'], 'false', 'only once');
  await unmount();
});

// Numbers changed with the payment-attribution change: what is set aside for card payments, and can be taken back,
// is now the cards' whole Ready to pay. Here that is the $85.00 carried in Card payoff (Visa Demo $50.00, Store card
// $35.00: what this test had) plus Visa Demo's $160.00 that Groceries paid for: $245.00, Visa Demo $210.00. And
// Move… out of Card payoff goes to Ready to assign only.
test('Card payoff sheet: Take back to Ready to assign, for money carried from last month and for what the cards\' categories set aside; Move… uses the same cap and goes to Ready to assign only', async () => {
  let d = base({ payAssign: 8500, payMonth: P1 });
  const loadD = await seed(d);
  d = await loadD();
  const rta0 = rta(d), debt0 = Object.values(B.coverageAll(d, M)).map(c => c.debt).join(), groc0 = B.monthView(d, M).groups.flatMap(g => g.rows).find(r => r.id === 'groc').available;
  await show(Budget, d);
  await click(find(x => hasCls(x, 'crow') && text(x).includes('Card payoff'), 'Card payoff row'));
  assert.match(sheetText(), /\$245\.00 set aside for card payments ?Visa Demo \$210\.00 · Store card \$35\.00/);
  assert.ok(!btn('Zero', doc.body), 'nothing assigned this month: no Zero (the old dead end)');

  // Move… no longer says "Only -$765.00 available there".
  await click(btn('Move…', doc.body));
  let move = find(x => x.attributes['aria-label'] === 'Move money', 'Move sheet');
  await click(find(x => x.localName === 'button' && within(x, move) && text(x) === 'From Card payoff', 'From'));
  assert.ok(find(x => x.localName === 'button' && within(x, move) && text(x) === 'All $245.00', 'All chip'));
  // Out of Card payoff: to Ready to assign only, and the sheet says so.
  assert.match(text(move), /Money set aside for card payments goes back to Ready to assign only\. From there you can assign it anywhere\./);
  await click(find(x => x.localName === 'button' && hasCls(x, 'selectbtn') && within(x, move), 'the To list'));
  let opts = everywhere().filter(x => x.localName === 'button' && x.attributes.role === 'option').map(text);
  assert.ok(opts.length === 1 && opts[0].startsWith('Ready to assign'), opts.join(' | '));
  await click(find(x => x.localName === 'button' && x.attributes.role === 'option', 'Ready to assign'));
  // Into Card payoff: the categories are still there.
  await click(find(x => x.localName === 'button' && within(x, move) && text(x) === 'Into Card payoff', 'Into'));
  assert.doesNotMatch(text(move), /goes back to Ready to assign only/);
  await click(find(x => x.localName === 'button' && hasCls(x, 'selectbtn') && within(x, move), 'the From list'));
  opts = everywhere().filter(x => x.localName === 'button' && x.attributes.role === 'option').map(text);
  assert.ok(opts.some(o => o.includes('Groceries')) && opts.some(o => o.startsWith('Ready to assign')), opts.join(' | '));
  await click(find(x => x.localName === 'button' && x.attributes.role === 'option' && text(x).startsWith('Ready to assign'), 'Ready to assign'));
  await click(find(x => x.localName === 'button' && within(x, move) && text(x) === 'From Card payoff', 'From'));
  const amt = find(x => x.localName === 'input' && within(x, move), 'amount');
  await type(amt, '250');
  assert.match(text(move), /Only \$245\.00 is set aside there\./);
  assert.ok(off(find(x => x.localName === 'button' && within(x, move) && text(x) === 'Move $250.00', 'Move')), 'over the cap');
  await type(amt, '245');
  assert.ok(!off(find(x => x.localName === 'button' && within(x, move) && text(x) === 'Move $245.00', 'Move')), 'the set-aside money can move');
  await click(find(x => x.localName === 'button' && within(x, move) && text(x) === 'Cancel', 'Cancel'));

  // Take back: all by default, with what it does to the cards.
  const takeBtn = btn('Take back to Ready to assign', doc.body);
  await click(takeBtn);
  let tb = find(x => x.attributes['aria-label'] === 'Take back to Ready to assign' && x.attributes.role === 'dialog', 'Take back sheet');
  let box = find(x => x.localName === 'input' && within(x, tb), 'amount');
  assert.equal(box.value ?? box.attributes.value, '245.00', 'all of it by default');
  assert.match(text(tb), /\$245\.00 is set aside for card payments\. Taking it back doesn't change what you owe on any card: that part of the balance just isn't set aside any more, and shows in Card payoff as card debt to fund\./);
  assert.match(text(tb), /Visa Demo's Ready to pay drops to \$0\.00; Store card's to \$0\.00\. Ready to assign becomes \$5,160\.00, Card payoff -\$1,010\.00\./);
  await type(box, '250');
  assert.match(text(tb), /Only \$245\.00 is set aside there\./);
  assert.ok(off(find(x => x.localName === 'button' && within(x, tb) && text(x).startsWith('Take back $'), 'go')));
  await type(box, '35');
  assert.match(text(tb), /Visa Demo's Ready to pay drops to \$175\.00\. Ready to assign becomes \$4,950\.00, Card payoff -\$800\.00\./);
  assert.doesNotMatch(text(tb), /Store card/, 'Store card keeps its minimum');
  toasts.length = 0;
  await click(find(x => x.localName === 'button' && within(x, tb) && text(x) === 'Take back $35.00', 'go'));
  await wait(80);
  d = await loadD();
  await show(Budget, d, false);
  assert.equal(rta(d) - rta0, 3500);
  assert.equal(payRow(d).assigned, -3500);
  assert.deepEqual(ready(d), { visa: 17500, store: 3500, gold: 0 });
  assert.match(toasts.join('|'), /Took \$35\.00 back to Ready to assign/);
  assert.ok(!maybe(x => x.attributes['aria-label'] === 'Take back to Ready to assign' && x.attributes.role === 'dialog'), 'the sheet closed');
  assert.match(sheetText(), /\$210\.00 set aside for card payments ?Visa Demo \$175\.00 · Store card \$35\.00/);

  // $200.00 more: the $50.00 left in Card payoff first (Store card's $35.00, Visa Demo's $15.00), then $150.00 of what
  // Groceries set aside for Visa Demo. Visa Demo keeps $10.00 Ready to pay; its balance, and Groceries, don't change;
  // Card payoff shows the $150.00 as more card debt to fund: -$800.00 - $200.00 = -$1,000.00.
  await click(btn('Take back to Ready to assign', doc.body));
  tb = find(x => x.attributes['aria-label'] === 'Take back to Ready to assign' && x.attributes.role === 'dialog', 'Take back sheet');
  box = find(x => x.localName === 'input' && within(x, tb), 'amount');
  assert.equal(box.value ?? box.attributes.value, '210.00');
  await type(box, '200');
  assert.match(text(tb), /Visa Demo's Ready to pay drops to \$10\.00; Store card's to \$0\.00\. Ready to assign becomes \$5,150\.00, Card payoff -\$1,000\.00\./);
  await click(find(x => x.localName === 'button' && within(x, tb) && text(x) === 'Take back $200.00', 'go'));
  await wait(80);
  d = await loadD();
  await show(Budget, d, false);
  assert.deepEqual([rta(d) - rta0, payRow(d).assigned, payRow(d).available], [23500, -23500, -100000]);
  assert.deepEqual(ready(d), { visa: 1000, store: 0, gold: 0 });
  assert.equal(Object.values(B.coverageAll(d, M)).map(c => c.debt).join(), debt0, 'no card balance changed');
  assert.equal(B.monthView(d, M).groups.flatMap(g => g.rows).find(r => r.id === 'groc').available, groc0, 'Groceries is as it was');
  assert.match(sheetText(), /\$10\.00 set aside for card payments ?Visa Demo \$10\.00/);

  // Move… out: the last $10.00, to Ready to assign, as a take-back (its own History entry).
  await click(btn('Move…', doc.body));
  move = find(x => x.attributes['aria-label'] === 'Move money', 'Move sheet');
  await click(find(x => x.localName === 'button' && within(x, move) && text(x) === 'From Card payoff', 'From'));
  await type(find(x => x.localName === 'input' && within(x, move), 'amount'), '10');
  toasts.length = 0;
  await click(find(x => x.localName === 'button' && within(x, move) && text(x) === 'Move $10.00', 'Move'));
  await wait(80);
  d = await loadD();
  assert.deepEqual([rta(d) - rta0, payRow(d).assigned, F.payoffSetAside(d, M).total], [24500, -24500, 0]);
  assert.match(toasts.join('|'), /Moved \$10\.00 → Ready to assign/);
  assert.match((await store.historyList(5))[0].label, /Took \$10\.00 back from Card payoff to Ready to assign/);
  // Nothing left: no Take back.
  await show(Budget, d, false);
  assert.ok(!btn('Take back to Ready to assign', doc.body), 'nothing set aside any more');
  assert.doesNotMatch(sheetText(), /set aside for card payments/);
  await click(btn('Close', doc.body));
  await unmount();
});

test('Accounts: in a closed month the Fund buttons are disabled and a line says why', async () => {
  let d = base({ prefs: { closed_through: M, 'debt:visa': JSON.stringify({ apr: 24, min: 20000 }) } });
  const loadD = await seed(d);
  d = await loadD();
  await show(Accounts, d);
  const box = card('ptf');
  const funds = all(box).filter(x => x.localName === 'button' && /^Fund/.test(text(x)));
  assert.equal(funds.length, 3, 'Fund all and one per fundable line');
  for (const b of funds) assert.ok(off(b), text(b) + ' is disabled');
  assert.match(text(box), new RegExp(`🔒 ${B.monthLabel(M)} is closed\\. Assignments are locked\\. Reopen under Settings › Budget rules if you need to change it\\.`));
  await click(funds[1]);
  assert.equal(sheetText(), '', 'no Fund sheet opens');
  await unmount();
  // An open month: no such line, the buttons work.
  d = base();
  d = await (await seed(d))();
  await show(Accounts, d);
  assert.doesNotMatch(text(card('ptf')), /is closed/);
  assert.ok(!off(find(x => x.localName === 'button' && x.attributes['aria-label'] === 'Fund $35.00 for Store card', 'Fund')));
  await unmount();
});

test('Accounts: a Fund above the card\'s shortfall says where the rest goes: other spending in Card payoff, or other cards\' minimums', async () => {
  // $50.00 of cash spending filed in Card payoff: it's filled before any card.
  let d = base({ extraTx: () => [tx('chk', -5000, M + '-04', 'pay')] });
  d = await (await seed(d))();
  await show(Accounts, d);
  let ln = all(card('ptf')).filter(x => hasCls(x, 'ptfline')).map(text).find(t => t.startsWith('Store card'));
  assert.match(ln, /\$35\.00 short ?Funding it takes \$85\.00: Card payoff is \$50\.00 overspent apart from its card debt, and that's filled first\. ?Fund \$85\.00$/);
  assert.doesNotMatch(ln, /other cards/);
  await unmount();
  // Visa Demo's minimum ahead of Store card (avalanche), Store card 20 cents short: $50.20, and the old wording.
  d = base({ prefs: { 'debt:strategy': 'avalanche', 'debt:visa': JSON.stringify({ apr: 31, min: 5000 }) }, extraTx: () => [tx('store', -3480, M + '-04', 'gas')], extraMonths: [asg('gas', M, 3480)] });
  d = await (await seed(d))();
  await show(Accounts, d);
  ln = all(card('ptf')).filter(x => hasCls(x, 'ptfline')).map(text).find(t => t.startsWith('Store card'));
  assert.match(ln, /\$0\.20 short ?Funding it takes \$50\.20: Card payoff pays other cards' minimums first\. ?Fund \$50\.20$/);
  await unmount();
});

test('Card payoff sheet after a payment beyond what was set aside: a typed Assigned is kept as typed with a note; Add and Move… in deliver what they say', async () => {
  // Visa Demo paid $300.00 with $160.00 ready: $140.00 of anything assigned this month only matches that payment.
  let d = base({ extraTx: () => pay('visa', 30000, M + '-05', 'pp1') });
  const loadD = await seed(d);
  d = await loadD();
  const d0 = d, rta0 = rta(d), avail0 = payRow(d).available;
  await show(Budget, d);
  await click(find(x => hasCls(x, 'crow') && text(x).includes('Card payoff'), 'Card payoff row'));
  assert.doesNotMatch(sheetText(), /matches card payments/, 'nothing assigned yet: no note');
  // Typed: $50.00 is written as $50.00, and the note says none of it counts. No Zero (it would give nothing back).
  const box = find(x => x.localName === 'input' && x.attributes['aria-label'] === 'Assigned this month', 'Assigned box');
  await type(box, '50');
  await act(() => fire(box, Object.keys(box.listeners).some(k => k.toLowerCase() === 'blur') ? 'blur' : 'focusout'));
  await wait(80);
  d = await loadD();
  await show(Budget, d, false);
  assert.deepEqual([payRow(d).assigned, rta(d), payRow(d).available], [5000, rta0, avail0], 'literal, and nothing else moved');
  assert.match(sheetText(), /This \$50\.00 matches card payments you already made this month beyond what was set aside\. None of it is set aside, and lowering it gives nothing back\./);
  assert.ok(!btn('Zero', doc.body), 'no Zero while all of Assigned is matched');
  // Add $35.00: Ready to assign falls $35.00, Card payoff rises $35.00, Store card has its minimum.
  const addBox = find(x => x.localName === 'input' && x.attributes['aria-label'] === 'Amount to add', 'Add box');
  await type(addBox, '35');
  toasts.length = 0;
  await click(find(x => x.localName === 'button' && text(x) === '+ $35.00', 'Add'));
  await wait(80);
  d = await loadD();
  await show(Budget, d, false);
  assert.deepEqual([payRow(d).assigned, rta0 - rta(d), payRow(d).available - avail0, ready(d).store], [17500, 3500, 3500, 3500]);
  assert.match(toasts.join('|'), new RegExp('Card payoff now ' + B.fmt(avail0 + 3500).replace(/[$.]/g, '\\$&')));
  assert.match(sheetText(), /\$140\.00 of Assigned matches card payments you already made this month beyond what was set aside\. The other \$35\.00 counts in Available\./);
  assert.ok(btn('Zero', doc.body), 'Zero is back: it gives the $35.00 back');
  await click(btn('Close', doc.body));
  await unmount();

  // Move… $10.00 in from Ready to assign, from the start: Ready to assign -$10.00, Card payoff +$10.00 (from a
  // category: qa-card-payments' "Add, Move… in and Fill to targets").
  const load2 = await seed(d0);
  d = await load2();
  const groc0 = B.monthView(d, M).groups.flatMap(g => g.rows).find(r => r.id === 'groc').available;
  await show(Budget, d);
  await click(find(x => hasCls(x, 'crow') && text(x).includes('Card payoff'), 'Card payoff row'));
  await click(btn('Move…', doc.body));
  const move = find(x => x.attributes['aria-label'] === 'Move money', 'Move sheet');
  await click(find(x => x.localName === 'button' && within(x, move) && text(x) === 'Into Card payoff', 'Into'));
  await type(find(x => x.localName === 'input' && within(x, move), 'amount'), '10');
  await click(find(x => x.localName === 'button' && within(x, move) && text(x) === 'Move $10.00', 'Move'));
  await wait(80);
  d = await load2();
  const groc1 = B.monthView(d, M).groups.flatMap(g => g.rows).find(r => r.id === 'groc').available;
  assert.deepEqual([groc1 - groc0, payRow(d).available - avail0, rta(d) - rta0, payRow(d).assigned], [0, 1000, -1000, 15000]);
  assert.equal((await store.historyList(3))[0].label, 'Moved $10.00 from Ready to assign to Card payoff');
  await unmount();
  await act(() => render(null, doc.body));
});

test('Card payoff sheet on a later month\'s page: money set aside earlier is taken back on this month\'s page (a link), only what was assigned there comes back there', async () => {
  const next = B.monthLabel(N).split(' ')[0], cur = B.monthLabel(M).split(' ')[0];
  let d = base({ payAssign: 8500 });
  let loadD = await seed(d);
  d = await loadD();
  await show(Budget, d);
  await click(btn('Next month', root));
  await click(find(x => hasCls(x, 'crow') && text(x).includes('Card payoff'), 'Card payoff row'));
  // ($245.00, Visa Demo $210.00: the $85.00 in Card payoff plus Visa Demo's $160.00 from Groceries. Was $85.00 / $50.00.)
  assert.match(sheetText(), new RegExp(`\\$245\\.00 set aside for card payments ?Visa Demo \\$210\\.00 · Store card \\$35\\.00 ?It was set aside before ${next}\\. ?Take money back on ${cur}'s page`));
  assert.ok(!maybe(x => x.localName === 'button' && /^Take back/.test(text(x))), 'no Take back button there');
  // Nothing is added to it on a later month's page: no Add box, no Fund, one line pointing to this month's page.
  assert.match(sheetText(), new RegExp(`Fund card debt on ${cur}'s page`));
  assert.ok(!maybe(x => x.localName === 'input' && x.attributes['aria-label'] === 'Amount to add'), 'no Add box');
  assert.ok(!maybe(x => x.localName === 'button' && /^(Fund|Cover) \$/.test(text(x))), 'no Fund button');
  assert.doesNotMatch(sheetText(), /use all/);
  assert.ok(find(x => x.localName === 'input' && x.attributes['aria-label'] === 'Assigned this month', 'the typed Assigned stays'));
  // The link goes to this month's page, with the category open.
  const sent = [], was = globalThis.dispatchEvent;
  globalThis.dispatchEvent = e => { sent.push([e.type, e.detail]); };
  try { await click(find(x => x.localName === 'button' && text(x).startsWith('Take money back on'), 'the link')); } finally { globalThis.dispatchEvent = was; }
  assert.equal(JSON.stringify(sent), JSON.stringify([['budget:gocat', { id: 'pay', month: M }]]));
  // Move… out of it: nothing here either, with the same pointer.
  await click(btn('Move…', doc.body));
  let move = find(x => x.attributes['aria-label'] === 'Move money', 'Move sheet');
  await click(find(x => x.localName === 'button' && within(x, move) && text(x) === 'From Card payoff', 'From'));
  assert.ok(find(x => x.localName === 'button' && within(x, move) && text(x) === 'All $0.00', 'All chip'));
  // Move… in isn't offered there either.
  assert.ok(off(find(x => x.localName === 'button' && within(x, move) && text(x) === 'Into Card payoff', 'Into')), 'Into is off');
  // (The line no longer adds "and out of it only to Ready to assign": that is true on every page now, and said under the list.)
  assert.match(text(move), new RegExp(`On a later month's page, money isn't moved into Card payoff\\. ?Fund card debt on ${cur}'s page`));
  assert.match(text(move), /Money set aside for card payments goes back to Ready to assign only\./);
  assert.match(text(move), new RegExp(`\\$245\\.00 was set aside before ${next}\\. ?Move it on ${cur}'s page`));
  await type(find(x => x.localName === 'input' && within(x, move), 'amount'), '10');
  assert.ok(off(find(x => x.localName === 'button' && within(x, move) && text(x) === 'Move $10.00', 'Move')));
  await click(find(x => x.localName === 'button' && within(x, move) && text(x) === 'Cancel', 'Cancel'));
  await unmount();
  await act(() => render(null, doc.body));

  // $40.00 more assigned next month: Take back $40.00 there, the $85.00 still pointed at this month.
  d = base({ payAssign: 8500, extraMonths: [asg('pay', N, 4000)] });
  loadD = await seed(d);
  d = await loadD();
  const rtaM = rta(d), rtaN = rta(d, N);
  await show(Budget, d);
  await click(btn('Next month', root));
  await click(find(x => hasCls(x, 'crow') && text(x).includes('Card payoff'), 'Card payoff row'));
  // ($285.00 and $245.00: each $160.00 more than before, Visa Demo's Ready to pay from Groceries.)
  assert.match(sheetText(), new RegExp(`\\$285\\.00 set aside for card payments.*Take back \\$40\\.00 ?to Ready to assign ?\\$245\\.00 of it was set aside before ${next}\\. ?Take that back on ${cur}'s page`));
  await click(find(x => x.localName === 'button' && /^Take back \$40\.00 ?to Ready to assign$/.test(text(x)), 'Take back'));
  const tb = find(x => x.attributes['aria-label'] === 'Take back to Ready to assign' && x.attributes.role === 'dialog', 'Take back sheet');
  const box = find(x => x.localName === 'input' && within(x, tb), 'amount');
  assert.equal(box.value ?? box.attributes.value, '40.00');
  assert.match(text(tb), new RegExp(`\\$40\\.00 was set aside in Card payoff for card payments in ${B.monthLabel(N)}\\.`));
  await type(box, '50');
  assert.ok(off(find(x => x.localName === 'button' && within(x, tb) && text(x).startsWith('Take back $'), 'go')), 'over what was assigned there');
  await type(box, '40');
  await click(find(x => x.localName === 'button' && within(x, tb) && text(x) === 'Take back $40.00', 'go'));
  await wait(80);
  d = await loadD();
  assert.deepEqual([payRow(d, N).assigned, rta(d, N) - rtaN, rta(d) - rtaM, F.payoffSetAside(d, M).total, F.payoffSetAside(d, N).total, F.payoffSetAside(d, M).inPayoff, F.payoffSetAside(d, N).inPayoff], [0, 4000, 4000, 24500, 24500, 8500, 8500]);
  await unmount();
  await act(() => render(null, doc.body));
});

test('A later month\'s page: the On cards list points to this month\'s page instead of Fund all; other categories can\'t Move… into Card payoff; Fill to targets leaves it out', async () => {
  const cur = B.monthLabel(M).split(' ')[0];
  // The state where an Add there cost this month more than it said: $200.00 of Hobbies on Visa Demo this month, Visa Demo paid $200.00.
  let d = base({ extraTx: () => [tx('visa', -20000, M + '-07', 'fun'), ...pay('visa', 20000, M + '-10', 'pq1')] });
  d = { ...d, categories: d.categories.map(c => (c.id === 'groc' ? { ...c, target: 40000 } : c)) };
  const loadD = await seed(d);
  d = { ...(await loadD()), categories: d.categories };
  const rtaM = rta(d), rtaN = rta(d, N);
  await show(Budget, d);
  await click(btn('Next month', root));
  // Fill to targets there: Groceries only, and its chip says what this month pays.
  const fills = F.fillToTargets(d, N);
  assert.deepEqual(fills.map(f => f.id), ['groc']);
  assert.ok(find(x => x.localName === 'button' && text(x) === 'Fill to targets · ' + B.fmt(fills[0].add), 'Fill to targets chip'));
  await click(tile('On cards'));
  const s = screenText();
  assert.match(s, /Already in Card payoff/);
  assert.match(s, new RegExp(`Fund card debt on ${cur}'s page`));
  assert.ok(!btn('Fund all of Card payoff'), 'no Fund all on a later page');
  assert.doesNotMatch(s, /Fund minimums/);
  const sent = [], was = globalThis.dispatchEvent;
  globalThis.dispatchEvent = e => { sent.push([e.type, e.detail]); };
  try { await click(find(x => x.localName === 'button' && text(x).startsWith('Fund card debt on'), 'the pointer')); } finally { globalThis.dispatchEvent = was; }
  assert.equal(JSON.stringify(sent), JSON.stringify([['budget:gocat', { id: 'pay', month: M }]]));
  await click(tile('On cards'));
  // Groceries › Move… › From Groceries: Card payoff isn't a place to move money to on this page.
  await click(find(x => hasCls(x, 'crow') && text(x).includes('Groceries'), 'Groceries row'));
  await click(btn('Move…', doc.body));
  const move = find(x => x.attributes['aria-label'] === 'Move money', 'Move sheet');
  await click(find(x => x.localName === 'button' && within(x, move) && text(x) === 'From Groceries', 'From'));
  await click(find(x => x.localName === 'button' && hasCls(x, 'selectbtn') && within(x, move), 'the To list'));
  const opts = everywhere().filter(x => x.localName === 'button' && x.attributes.role === 'option').map(text);
  assert.ok(opts.some(o => o.includes('Hobbies')) && !opts.some(o => o.includes('Card payoff')), opts.join(' | '));
  await click(find(x => x.localName === 'button' && x.attributes.role === 'option' && text(x).includes('Hobbies'), 'Hobbies'));
  await click(find(x => x.localName === 'button' && within(x, move) && text(x) === 'Cancel', 'Cancel'));
  assert.deepEqual([rta(await loadD()), rta(await loadD(), N)], [rtaM, rtaN], 'nothing was written');
  await unmount();
  await act(() => render(null, doc.body));

  // This month's page still offers all of it, with "optional" under the card lines it is about, not under the payoff block.
  d = base({ extraTx: () => [tx('store', -2000, M + '-09', 'gas')] });
  const load2 = await seed(d);
  d = await load2();
  await show(Budget, d);
  await click(tile('On cards'));
  const t = screenText(), at = x => t.indexOf(x);
  assert.ok(at('Covering any of these is optional.') > 0 && at('Covering any of these is optional.') < at('Already in Card payoff'), 'optional sits with the card lines');
  assert.ok(at('Fund all') > at('Already in Card payoff') && !t.slice(at('Already in Card payoff')).includes('optional'), 'nothing says optional under the payoff block');
  assert.ok(btn('Fund all of Card payoff'));
  await unmount();
  await act(() => render(null, doc.body));
});

// QA round 3: the pages of earlier months do what later ones do. The "deliver exactly" write is exact from the page
// it is written on only, so Add, Fund and Move… in exist on this month's page alone; and money leaves Card payoff
// for another category on this month's page alone (elsewhere: to Ready to assign).
test('An earlier month\'s page: no Add, Fund or Move… in for Card payoff, a pointer to this month\'s page; Move… out goes to Ready to assign only; other categories\' Move sheets leave it out', async () => {
  const cur = B.monthLabel(M).split(' ')[0];
  // $85.00 set aside last month, all of it still set aside now.
  let d = base({ payAssign: 8500, payMonth: P1 });
  const loadD = await seed(d);
  d = await loadD();
  const rta0 = rta(d), rtaP = rta(d, P1);
  await show(Budget, d);
  await click(btn('Previous month', root));
  // On cards there: the pointer, not Fund all.
  await click(tile('On cards'));
  const s = screenText();
  assert.match(s, /Already in Card payoff/);
  assert.match(s, new RegExp(`Fund card debt on ${cur}'s page`));
  assert.ok(!btn('Fund all of Card payoff'), 'no Fund all on an earlier page');
  assert.doesNotMatch(s, /Fund minimums/);
  await click(tile('On cards'));
  // The sheet: no Add box, no Fund, no "use all"; the pointer; the typed Assigned stays.
  await click(find(x => hasCls(x, 'crow') && text(x).includes('Card payoff'), 'Card payoff row'));
  assert.match(sheetText(), new RegExp(`Fund card debt on ${cur}'s page`));
  assert.ok(!maybe(x => x.localName === 'input' && x.attributes['aria-label'] === 'Amount to add'), 'no Add box');
  assert.ok(!maybe(x => x.localName === 'button' && /^(Fund|Cover) \$/.test(text(x))), 'no Fund button');
  assert.doesNotMatch(sheetText(), /use all/);
  assert.ok(find(x => x.localName === 'input' && x.attributes['aria-label'] === 'Assigned this month', 'the typed Assigned stays'));
  {
    const sent = [], was = globalThis.dispatchEvent;
    globalThis.dispatchEvent = e => { sent.push([e.type, e.detail]); };
    try { await click(find(x => x.localName === 'button' && text(x).startsWith('Fund card debt on'), 'the pointer')); } finally { globalThis.dispatchEvent = was; }
    assert.equal(JSON.stringify(sent), JSON.stringify([['budget:gocat', { id: 'pay', month: M }]]));
  }
  // Move…: Into is off; out goes to Ready to assign only (no category in the list).
  await click(btn('Move…', doc.body));
  let move = find(x => x.attributes['aria-label'] === 'Move money', 'Move sheet');
  assert.ok(off(find(x => x.localName === 'button' && within(x, move) && text(x) === 'Into Card payoff', 'Into')), 'Into is off');
  assert.match(text(move), new RegExp(`On an earlier month's page, money isn't moved into Card payoff\\. ?Fund card debt on ${cur}'s page`));
  assert.match(text(move), /Money set aside for card payments goes back to Ready to assign only\./);
  await click(find(x => x.localName === 'button' && hasCls(x, 'selectbtn') && within(x, move), 'the To list'));
  let opts = everywhere().filter(x => x.localName === 'button' && x.attributes.role === 'option').map(text);
  assert.ok(opts.length === 1 && opts[0].startsWith('Ready to assign'), opts.join(' | '));
  await click(find(x => x.localName === 'button' && x.attributes.role === 'option', 'Ready to assign'));
  // (All $245.00, was $85.00: Visa Demo's $160.00 from Groceries is set aside too, and nothing has changed since
  // last month that would stop it coming back on that page.)
  assert.ok(find(x => x.localName === 'button' && within(x, move) && text(x) === 'All $245.00', 'All chip'));
  await type(find(x => x.localName === 'input' && within(x, move), 'amount'), '10');
  await click(find(x => x.localName === 'button' && within(x, move) && text(x) === 'Move $10.00', 'Move'));
  await wait(80);
  d = await loadD();
  assert.deepEqual([rta(d) - rta0, rta(d, P1) - rtaP, F.payoffSetAside(d, M).inPayoff, F.payoffSetAside(d, M).total], [1000, 1000, 7500, 23500], 'exactly $10.00 back, on that page and this month');
  await unmount();
  await act(() => render(null, doc.body));
  // Hobbies › Move… on that page: Card payoff is in neither list.
  await show(Budget, d);
  await click(btn('Previous month', root));
  await click(find(x => hasCls(x, 'crow') && text(x).includes('Hobbies'), 'Hobbies row'));
  await click(btn('Move…', doc.body));
  move = find(x => x.attributes['aria-label'] === 'Move money', 'Move sheet');
  for (const dir of ['From Hobbies', 'Into Hobbies']) {
    await click(find(x => x.localName === 'button' && within(x, move) && text(x) === dir, dir));
    await click(find(x => x.localName === 'button' && hasCls(x, 'selectbtn') && within(x, move), 'the list'));
    opts = everywhere().filter(x => x.localName === 'button' && x.attributes.role === 'option').map(text);
    assert.ok(opts.some(o => o.includes('Groceries')) && !opts.some(o => o.includes('Card payoff')), dir + ': ' + opts.join(' | '));
    await click(find(x => x.localName === 'button' && x.attributes.role === 'option' && text(x).includes('Groceries'), 'Groceries'));
  }
  await click(find(x => x.localName === 'button' && within(x, move) && text(x) === 'Cancel', 'Cancel'));
  await unmount();
  await act(() => render(null, doc.body));

  // This month's page. Was: "Card payoff's Move… still offers the categories". Now money leaves Card payoff to
  // Ready to assign only on every page, so its own "From" list is Ready to assign alone; into it, the categories
  // are offered as before. And from Groceries' sheet: Card payoff is a destination, never a source.
  await show(Budget, d);
  await click(find(x => hasCls(x, 'crow') && text(x).includes('Card payoff'), 'Card payoff row'));
  await click(btn('Move…', doc.body));
  move = find(x => x.attributes['aria-label'] === 'Move money', 'Move sheet');
  await click(find(x => x.localName === 'button' && within(x, move) && text(x) === 'From Card payoff', 'From'));
  await click(find(x => x.localName === 'button' && hasCls(x, 'selectbtn') && within(x, move), 'the To list'));
  opts = everywhere().filter(x => x.localName === 'button' && x.attributes.role === 'option').map(text);
  assert.ok(opts.length === 1 && opts[0].startsWith('Ready to assign'), opts.join(' | '));
  await click(find(x => x.localName === 'button' && x.attributes.role === 'option', 'Ready to assign'));
  await click(find(x => x.localName === 'button' && within(x, move) && text(x) === 'Into Card payoff', 'Into'));
  await click(find(x => x.localName === 'button' && hasCls(x, 'selectbtn') && within(x, move), 'the From list'));
  opts = everywhere().filter(x => x.localName === 'button' && x.attributes.role === 'option').map(text);
  assert.ok(opts.some(o => o.includes('Hobbies')), opts.join(' | '));
  await click(find(x => x.localName === 'button' && x.attributes.role === 'option' && text(x).includes('Hobbies'), 'Hobbies'));
  await click(find(x => x.localName === 'button' && within(x, move) && text(x) === 'Cancel', 'Cancel'));
  await unmount();
  await act(() => render(null, doc.body));
  await show(Budget, d);
  await click(find(x => hasCls(x, 'crow') && text(x).includes('Groceries'), 'Groceries row'));
  await click(btn('Move…', doc.body));
  move = find(x => x.attributes['aria-label'] === 'Move money', 'Move sheet');
  for (const [dir, has] of [['From Groceries', true], ['Into Groceries', false]]) {
    await click(find(x => x.localName === 'button' && within(x, move) && text(x) === dir, dir));
    await click(find(x => x.localName === 'button' && hasCls(x, 'selectbtn') && within(x, move), 'the list'));
    opts = everywhere().filter(x => x.localName === 'button' && x.attributes.role === 'option').map(text);
    assert.ok(opts.some(o => o.includes('Hobbies')) && opts.some(o => o.includes('Card payoff')) === has, dir + ': ' + opts.join(' | '));
    await click(find(x => x.localName === 'button' && x.attributes.role === 'option' && text(x).includes('Hobbies'), 'Hobbies'));
  }
  await click(find(x => x.localName === 'button' && within(x, move) && text(x) === 'Cancel', 'Cancel'));
  await unmount();
  await act(() => render(null, doc.body));
});

test('Card payoff sheet on an earlier month\'s page: Take back offers what is still set aside now, and says what it does to this month', async () => {
  const prev = B.monthLabel(P1).split(' ')[0], cur = B.monthLabel(M).split(' ')[0];
  // $85.00 set aside last month; this month Store card was paid $35.00 and $35.00 of Groceries went on it.
  let d = base({ payAssign: 8500, payMonth: P1, extraTx: () => [...pay('store', 3500, M + '-06', 'pe1'), tx('store', -3500, M + '-08', 'groc')] });
  const loadD = await seed(d);
  d = await loadD();
  const rta0 = rta(d);
  await show(Budget, d);
  await click(btn('Previous month', root));
  await click(find(x => hasCls(x, 'crow') && text(x).includes('Card payoff'), 'Card payoff row'));
  // That page shows $245.00 set aside (Card payoff's $85.00 and Visa Demo's $160.00 from Groceries; it showed the $85.00
  // while only Card payoff's own money counted). $50.00 comes back there, as before: a lower assignment last month
  // can't reach past this month's payment, which used $35.00 of it. The other $195.00 is still set aside ($245.00 on
  // this month's page), so the line no longer says it "isn't set aside any more": it says this page doesn't take it.
  assert.match(sheetText(), new RegExp(`\\$245\\.00 set aside for card payments.*Take back \\$50\\.00 ?to Ready to assign ?The other \\$195\\.00 isn't taken back on this page: card payments, purchases or take-backs have changed it since ${prev}\\. ?See what's set aside on ${cur}'s page`));
  await click(find(x => x.localName === 'button' && /^Take back \$50\.00 ?to Ready to assign$/.test(text(x)), 'Take back'));
  const tb = find(x => x.attributes['aria-label'] === 'Take back to Ready to assign' && x.attributes.role === 'dialog', 'Take back sheet');
  const box = find(x => x.localName === 'input' && within(x, tb), 'amount');
  assert.equal(box.value ?? box.attributes.value, '50.00');
  assert.match(text(tb), new RegExp(`\\$50\\.00 of the money set aside for card payments can be taken back on ${B.monthLabel(P1)}'s page\\.`));
  // The effect line is this month's: its Ready to assign, by name.
  assert.match(text(tb), new RegExp(`${cur}'s Ready to assign becomes ${B.fmt(rta0 + 5000).replace(/[$.]/g, '\\$&')}\\.`));
  await type(box, '60');
  assert.match(text(tb), /Only \$50\.00 can be taken back on this page\./);
  assert.ok(off(find(x => x.localName === 'button' && within(x, tb) && text(x).startsWith('Take back $'), 'go')));
  await type(box, '50');
  await click(find(x => x.localName === 'button' && within(x, tb) && text(x) === 'Take back $50.00', 'go'));
  await wait(80);
  d = await loadD();
  assert.deepEqual([rta(d) - rta0, F.payoffSetAside(d, M).inPayoff, F.payoffSetAside(d, M).total], [5000, 0, 19500], 'this month got exactly what the sheet said; the cards keep what their categories set aside ($160.00 + $35.00)');
  // Nothing left now: no Take back on that page, a pointer to this month's page.
  await show(Budget, d);
  await click(btn('Previous month', root));
  await click(find(x => hasCls(x, 'crow') && text(x).includes('Card payoff'), 'Card payoff row'));
  assert.deepEqual([F.payoffSetAside(d, P1).total, F.payoffTakeable(d, P1, M).here, F.payoffTakeable(d, M, M).here], [19500, 0, 19500], 'that page shows what is set aside now; this month\'s page takes it back');
  {
    assert.ok(!maybe(x => x.localName === 'button' && /^Take back/.test(text(x))), 'no Take back button');
    assert.match(sheetText(), new RegExp(`None of it is taken back on this page: card payments, purchases or take-backs have changed it since ${prev}\\. ?See what's set aside on ${cur}'s page`));
    const sent = [], was = globalThis.dispatchEvent;
    globalThis.dispatchEvent = e => { sent.push([e.type, e.detail]); };
    try { await click(find(x => x.localName === 'button' && text(x).startsWith("See what's set aside on"), 'the pointer')); } finally { globalThis.dispatchEvent = was; }
    assert.equal(JSON.stringify(sent), JSON.stringify([['budget:gocat', { id: 'pay', month: M }]]));
  }
  await unmount();
  await act(() => render(null, doc.body));
});

test('Card payoff sheet: nothing set aside, no Take back; a closed month disables it', async () => {
  // (The plain budget has Visa Demo's $160.00 from Groceries set aside now, so "nothing set aside" is that budget
  // with the $160.00 taken back: Card payoff then shows -$1,010.00.)
  let d = base();
  assert.equal(F.payoffSetAside(d, M).total, 16000);
  d = assignPay(d, -16000);
  assert.deepEqual([F.payoffSetAside(d, M).total, ready(d).visa, payRow(d).available], [0, 0, -101000]);
  let loadD = await seed(d);
  d = await loadD();
  await show(Budget, d);
  await click(find(x => hasCls(x, 'crow') && text(x).includes('Card payoff'), 'Card payoff row'));
  assert.ok(!btn('Take back to Ready to assign', doc.body));
  assert.ok(btn('Fund $1,010.00', doc.body), 'its button says Fund, not Cover');
  await click(btn('Close', doc.body));
  await unmount();
  d = base({ payAssign: 8500, prefs: { closed_through: M } });
  loadD = await seed(d);
  d = await loadD();
  await show(Budget, d);
  await click(find(x => hasCls(x, 'crow') && text(x).includes('Card payoff'), 'Card payoff row'));
  assert.ok(off(btn('Take back to Ready to assign', doc.body)), 'closed month');
  await click(btn('Close', doc.body));
  await unmount();
  // Other categories are as before: no set-aside block, Move… capped by Available.
  d = base({ payAssign: 8500 });
  loadD = await seed(d);
  d = await loadD();
  await show(Budget, d);
  await click(find(x => hasCls(x, 'crow') && text(x).includes('Groceries'), 'Groceries row'));
  assert.doesNotMatch(sheetText(), /set aside for card payments|Take back/);
  await click(btn('Move…', doc.body));
  const move = find(x => x.attributes['aria-label'] === 'Move money', 'Move sheet');
  assert.ok(find(x => x.localName === 'button' && within(x, move) && text(x) === 'All $40.00', 'All chip'));
  await unmount();
  await act(() => render(null, doc.body));
});
