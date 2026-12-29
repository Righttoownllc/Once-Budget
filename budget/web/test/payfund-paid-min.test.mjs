// Payments to fund after a take-back and a payment (payfund-fix).
// A1: the payoff category's share-out (budget.js coverageAll) reserved a card's minimum even when that card had
//     been paid at least its minimum this month, so another card's Fund amount carried it. Now a minimum counts
//     only as far as it is still to pay this month.
// A2: a Fund amount larger than the shortfall says why in words (taken-back money is refilled first; other cards'
//     minimums only when that is what it is), the head shows what there is to fund beside what is short, and the
//     Fund sheet says the same.
// The situation is played through the write functions the screens call (takeBackFromPayoff, coverFrom,
// store.transfer, store.put) on the real store over fake-indexeddb; the screen is drawn with Preact into a small
// fake DOM (no layout engine: the widths set here change no text, which is what is asserted). "Before" figures
// come from a copy of the unchanged source (git archive c80d263). Fictional data only.
// Run from budget/web:  node --no-warnings --test test/payfund-paid-min.test.mjs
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
    export const budgetId = () => 'main'; export const budgetDbName = () => 'budget-payfund-paid-min-test';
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
const { Accounts, PaymentsToFund } = await import('../src/views/Accounts.jsx');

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


// ---- The unchanged source (v1.75.10, c80d263), for before/after -------------------------------------------
const { execSync } = await import('node:child_process');
const fs = await import('node:fs'), os = await import('node:os'), path = await import('node:path');
let B0 = null, F0 = null, noBase = false;
try {
  const web = path.dirname(path.dirname(new URL(import.meta.url).pathname));
  const top = execSync('git rev-parse --show-toplevel', { cwd: web, encoding: 'utf8' }).trim();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'payfund-base-'));
  process.on('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });
  execSync(`git archive c80d263 budget/web/src | tar -x -C "${dir}"`, { cwd: top, stdio: 'pipe', shell: '/bin/bash' });
  fs.symlinkSync(fs.realpathSync(path.join(web, 'node_modules')), path.join(dir, 'budget/web/node_modules'));
  B0 = await import(path.join(dir, 'budget/web/src/budget.js'));
  F0 = await import(path.join(dir, 'budget/web/src/features.js'));
} catch (e) { noBase = 'no copy of the unchanged source (git archive c80d263): ' + String(e.message).split('\n')[0]; }
// v1.75.11 (4add68a) too: the code before take-back went by purchase date. Which card gets Card payoff's money
// (fromPayoff) is that version's, card by card, take-back or not: check (iv).
let B1 = null;
if (!noBase) try {
  const web = path.dirname(path.dirname(new URL(import.meta.url).pathname));
  const top = execSync('git rev-parse --show-toplevel', { cwd: web, encoding: 'utf8' }).trim();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'payfund-base11-'));
  process.on('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });
  execSync(`git archive 4add68a budget/web/src | tar -x -C "${dir}"`, { cwd: top, stdio: 'pipe', shell: '/bin/bash' });
  fs.symlinkSync(fs.realpathSync(path.join(web, 'node_modules')), path.join(dir, 'budget/web/node_modules'));
  B1 = await import(path.join(dir, 'budget/web/src/budget.js'));
} catch (e) { noBase = 'no copy of v1.75.11 (git archive 4add68a): ' + String(e.message).split('\n')[0]; }

const M = B.ym(), P1 = B.addMonths(M, -1), P2 = B.addMonths(M, -2), N = B.addMonths(M, 1);
const T0 = M + '-28';
const asg = (c, m, a) => ({ category_id: c, month: m, assigned: a, deleted: 0 });
const show = async (View, data, fresh = true) => { if (fresh) await act(() => render(null, root)); await act(() => render(h(View, { data }), root)); await wait(30); await act(() => {}); };
const unmount = () => act(() => render(null, root));
const card = cls => maybe(n => n.localName === 'div' && hasCls(n, cls));
const ready = (d, Bx = B) => { const c = Bx.coverageAll(d, M); return Object.keys(c).sort().map(k => k + ' ' + c[k].ready).join(', '); };
const payRow = (d, Bx = B) => Bx.monthView(d, M).groups.flatMap(g => g.rows).find(r => r.id === 'pay');
const rta = (d, Bx = B) => Bx.monthView(d, M).ready_to_assign;
// "id fund" per fundable line, then Fund all: short strings to compare.
const funds = (d, Fx = F) => { const P = Fx.paymentsToFund(d, M, T0); return P.lines.map(l => `${l.id} short ${l.short} fund ${l.fund}`).join('; ') + ' | all ' + P.fundAll; };
const line = (d, id, Fx = F) => Fx.paymentsToFund(d, M, T0).lines.find(l => l.id === id);

// ---- The situation ---------------------------------------------------------------------------------------
// Demo Checking $6,000. Visa Demo owes $1,900 ($1,050 of this month's groceries, paid for by Groceries; $850 of
// fuel, with nothing assigned to Fuel). Gold Demo owes $1,950, overspending rolled into Card payoff last month;
// its minimum is entered as $100. Store card owes $150, a starting balance filed in Card payoff. Card payoff:
// Assigned $0.00 this month. `plan`: extra settings (the user's own arrangement, see the second test).
const accounts = [
  { id: 'chk', name: 'Demo Checking', type: 'checking', on_budget: 1, sort: 0 },
  { id: 'visa', name: 'Visa Demo', type: 'credit', on_budget: 1, sort: 1 },
  { id: 'gold', name: 'Gold Demo', type: 'credit', on_budget: 1, sort: 2 },
  { id: 'store', name: 'Store card', type: 'credit', on_budget: 1, sort: 3 },
];
const groups = [{ id: 'g', name: 'Everyday', sort: 0 }, { id: 'd', name: 'Debt', sort: 1 }];
const categories = [['groc', 'Groceries', 'g'], ['gas', 'Fuel', 'g'], ['misc', 'Misc', 'g'], ['pay', 'Card payoff', 'd']].map(([id, name, group_id], i) => ({ id, group_id, name, sort: i, target: 0, note: '' }));
async function situation(plan = {}) {
  let n = 0;
  const tx = (acct, cents, date, cat, extra = {}) => ({ id: 't' + (++n), account_id: acct, amount: cents, date, category_id: cat, payee: 'Demo Shop', created_at: n, deleted: 0, ...extra });
  let d = { accounts, groups, categories, scheduled: [], rules: [], months: [asg('groc', M, 105000)],
    txs: [
      tx('chk', 600000, P2 + '-01', null, { payee: 'Paycheck' }),
      tx('store', -15000, P2 + '-02', 'pay', { payee: 'Starting balance' }),
      tx('gold', -195000, P1 + '-10', 'misc'),
      tx('visa', -105000, M + '-05', 'groc'),
      tx('visa', -85000, M + '-06', 'gas'),
    ],
    prefs: { payoff_category_id: 'pay', roll_card_overspending: '1', 'debt:gold': JSON.stringify({ min: 10000, apr: 28 }), ...plan } };
  const { after } = F.planRoll(d, P2, P1, 'pay');
  d = { ...after, prefs: { ...after.prefs, rolled_through: P1 } };
  const { db } = store;
  for (const t of ['budget_months', 'household_prefs', 'transactions', 'history', 'outbox']) await db[t].clear();
  for (const b of d.months) await store.assign(b.category_id, b.month, b.assigned);
  for (const [k, v] of Object.entries(d.prefs)) await store.setPref(k, v);
  for (const t of d.txs) await db.transactions.put(t);
  await db.history.clear(); await db.outbox.clear();
  const load = async () => ({ ...d, txs: (await db.transactions.toArray()).filter(r => !r.deleted), months: (await db.budget_months.toArray()).filter(r => !r.deleted), prefs: Object.fromEntries((await db.household_prefs.toArray()).filter(r => !r.deleted).map(r => [r.id, r.value])) });
  // The five steps, each through the write the screen makes; `seen` after each one.
  const steps = [
    async x => assert.equal(await F.takeBackFromPayoff(x, M, 105000), 105000),
    async x => assert.equal(await F.coverFrom(x, M, ['pay'], 'rta', 115000, 'Funded $1,150.00 into Card payoff from Ready to assign'), 115000),
    async () => { await store.transfer({ from_account_id: 'chk', to_account_id: 'gold', amount: 105000, date: T0 }); },
    async x => assert.equal(await F.takeBackFromPayoff(x, M, 105000), 105000),
    async x => {
      await store.put('transactions', F.reconcileAdjustment(accounts[2], x.txs, -4000, T0));
      let y = await load();
      const adj = y.txs.find(t => t.payee === 'Reconciliation adjustment');
      assert.ok(adj && adj.account_id === 'gold' && adj.amount === -4000 && !adj.category_id, 'the adjustment, uncategorized');
      await store.put('transactions', { ...adj, category_id: 'misc' });
      y = await load();
      assert.equal(await F.coverFrom(y, M, ['misc'], 'rta', 4000, 'Covered $40.00 of Misc from Ready to assign'), 4000);
    },
  ];
  const at = [await load()];
  for (const s of steps) { await s(at[at.length - 1]); at.push(await load()); }
  return at;
}

test('the situation as written (default plan order, snowball): figures at each step; no paid minimum in any amount, before or after', { skip: noBase }, async () => {
  const at = await situation();
  // Minimums: Visa Demo estimated (1% + a month's interest at the default 21%: $52.25 of $1,900), Gold Demo $100.00 entered, Store card $25.00 estimated.
  assert.equal(B.debtList(at[0]).map(x => `${x.id} ${x.min}${x.minSet ? '' : ' est'}`).join(', '), 'visa 5225 est, gold 10000, store 2500 est');
  const want = [
    // [Ready to assign, Card payoff Assigned, Available, Ready to pay per card, Payments to fund]
    [495000, 0, -210000, 'gold 0, store 0, visa 105000', 'gold short 10000 fund 12500; store short 2500 fund 2500 | all 12500'],
    [600000, -105000, -315000, 'gold 0, store 0, visa 0', 'gold short 10000 fund 117500; store short 2500 fund 107500; visa short 5225 fund 5225 | all 117500'],
    [485000, 10000, -200000, 'gold 7500, store 2500, visa 105000', 'gold short 2500 fund 2500 | all 2500'],
    [390000, 10000, -105000, 'gold 0, store 0, visa 105000', 'store short 2500 fund 2500 | all 2500'],
    [495000, -105000, -210000, 'gold 0, store 0, visa 0', 'store short 2500 fund 107500; visa short 5225 fund 5225 | all 107500'],
    [491000, -105000, -210000, 'gold 4000, store 0, visa 0', 'store short 2500 fund 107500; visa short 5225 fund 5225 | all 107500'],
  ];
  at.forEach((d, i) => {
    assert.equal([rta(d), payRow(d).assigned, payRow(d).available, ready(d), funds(d)].join(' / '), want[i].join(' / '), 'after step ' + i);
    // Here the plan's order is Store card, Gold Demo, Visa Demo (smallest balance first): Store card's minimum
    // comes before Gold Demo's, so the unchanged code gives the same amounts. The $100.00 the user saw needs Gold
    // Demo ahead of Store card in the order: the next test.
    assert.equal(funds(d, F0), funds(d), 'before = after, step ' + i);
    assert.equal(ready(d, B0), ready(d), 'Ready to pay before = after, step ' + i);
  });
  // Different from the report: with this order the $40.00 shows on Gold Demo (Visa Demo, last in the order, gives
  // up the taken-back money first), and Store card's Fund is $1,075.00 = $1,050.00 refilled + $25.00.
  const s = line(at[5], 'store');
  assert.equal([s.fund, s.first.cards, s.first.other, s.refill.cards, s.refill.other, s.mins].join(), '107500,105000,0,105000,0,false');
});

// The user's arrangement: the debt plan's order is Visa Demo, Gold Demo, Store card (avalanche, Visa Demo's rate
// entered as 29%, above Gold Demo's 28% and Store card's default 21%; its minimum is then estimated at $64.92,
// "about $65"). With that the figures are the reported ones.
const USER_PLAN = { 'debt:strategy': 'avalanche', 'debt:visa': JSON.stringify({ apr: 29 }) };
let userEnd = null, userStep1 = null;
test('the situation in the user\'s plan order (Visa Demo, Gold Demo, Store card): the reported figures before, and after', { skip: noBase }, async () => {
  const at = await situation(USER_PLAN);
  userEnd = at[5]; userStep1 = at[1];
  assert.equal(B.debtList(at[0]).map(x => `${x.id} ${x.min}${x.minSet ? '' : ' est'}`).join(', '), 'visa 6492 est, gold 10000, store 2500 est');
  const want = [
    // [Ready to assign, Card payoff Assigned, Available, Ready to pay per card, Payments to fund now, and before the change]
    [495000, 0, -210000, 'gold 0, store 0, visa 105000', 'gold short 10000 fund 10000; store short 2500 fund 12500 | all 12500', 'same'],
    [600000, -105000, -315000, 'gold 0, store 0, visa 0', 'gold short 10000 fund 115000; store short 2500 fund 117500; visa short 6492 fund 6492 | all 117500', 'same'],
    [485000, 10000, -200000, 'gold 10000, store 0, visa 105000', 'store short 2500 fund 2500 | all 2500', 'same'],
    // Gold Demo paid $1,050.00, over ten times its $100.00 minimum. Before: Store card's Fund still carried it.
    [390000, 10000, -105000, 'gold 0, store 0, visa 105000', 'store short 2500 fund 2500 | all 2500', 'store short 2500 fund 12500 | all 12500'],
    [495000, -105000, -210000, 'gold 0, store 0, visa 0', 'store short 2500 fund 107500; visa short 6492 fund 6492 | all 107500', 'store short 2500 fund 117500; visa short 6492 fund 6492 | all 117500'],
    // What the user saw: Visa Demo $40.00 ready, Gold Demo $0.00, "about $50 short" ($25.00 + $24.92), Fund $1,175 and Fund all · $1,175.
    // Now (taken-back money comes off the oldest unpaid purchases, takeback-by-date.test.mjs): the $40.00 Misc paid
    // for on the 28th is Ready to pay on Gold Demo, the card it was bought on; Visa Demo's purchases of the 5th and
    // 6th gave up all $1,050.00, so Visa Demo has $0.00 ready and is short its whole $64.92 minimum.
    [491000, -105000, -210000, 'gold 4000, store 0, visa 0', 'store short 2500 fund 107500; visa short 6492 fund 6492 | all 107500', 'store short 2500 fund 117500; visa short 2492 fund 2492 | all 117500', 'gold 0, store 0, visa 4000'],
  ];
  at.forEach((d, i) => {
    const w = want[i];
    assert.equal([rta(d), payRow(d).assigned, payRow(d).available, ready(d), funds(d)].join(' / '), w.slice(0, 5).join(' / '), 'after step ' + i);
    assert.equal(funds(d, F0), w[5] === 'same' ? w[4] : w[5], 'the unchanged code, step ' + i);
    // No total moves: Ready to assign, Card payoff's row, each card's Ready to pay (the same card by card too, but
    // for the last step, where the $40.00 was on Visa Demo: w[6]).
    assert.equal([rta(d, B0), payRow(d, B0).assigned, payRow(d, B0).available, ready(d, B0)].join(' / '), [...w.slice(0, 3), w[6] || w[3]].join(' / '), 'totals in the unchanged code, step ' + i);
  });
  const d = at[5];
  assert.equal(B.coverageAll(d, M).gold.debt, 94000, 'Gold Demo owes $940.00');
  assert.equal(F.paymentsToFund(d, M, T0).lines.map(l => l.paid).join(), '0,0', 'Gold Demo, paid $1,050.00 this month, is not listed');
  // A1, before: Store card's Fund = $1,050.00 taken back + Gold Demo's $100.00 minimum + its own $25.00.
  const b = line(d, 'store', F0);
  assert.equal([b.fund, b.first.cards, b.first.other].join(), '117500,115000,0');
  // Where the $100.00 went: funding $1,175.00 in the unchanged code gives Gold Demo $100.00 from Card payoff (its
  // minimum, reserved ahead of Store card's although $1,050.00 was paid to it this month).
  const fundTo = (Fx, x) => ({ ...d, months: [...d.months.filter(m => !(m.category_id === 'pay' && m.month === M)), asg('pay', M, payRow(d).assigned + Fx.payoffAssignFor(d, M, x))] });
  const c0 = B0.coverageAll(fundTo(F0, 117500), M);
  assert.equal([c0.visa.ready, c0.gold.ready, c0.gold.fromPayoff, c0.store.ready].join(), '105000,14000,10000,2500');
  assert.equal(B0.coverageAll(fundTo(F0, 107500), M).store.ready, 0, 'before: $1,075.00 left Store card with nothing');
  // After: $1,075.00 = $1,050.00 refilled + $25.00, and it does leave Store card not short; a cent less doesn't.
  const s = line(d, 'store');
  assert.equal([s.fund, s.first.cards, s.first.other, s.refill.cards, s.refill.other, s.mins].join(), '107500,105000,0,105000,0,false');
  const c1 = B.coverageAll(fundTo(F, 107500), M);
  assert.equal([c1.visa.ready, c1.gold.ready, c1.gold.fromPayoff || 0, c1.store.ready].join(), '105000,4000,0,2500');
  assert.equal(B.coverageAll(fundTo(F, 107499), M).store.ready, 2499);
  // Gold Demo still gets Card payoff's money, in its turn: after every minimum still to pay.
  const c2 = B.coverageAll(fundTo(F, 117500), M);
  assert.equal([c2.gold.fromPayoff, c2.store.fromPayoff].join(), '10000,2500');
  const v = line(d, 'visa');
  assert.equal([v.fund, v.short, v.first.cards + v.first.other, v.refill.cards + v.refill.other].join(), '6492,6492,0,0', "Visa Demo's own taken-back money: nothing goes elsewhere first");
  assert.equal(F.paymentsToFund(d, M, T0).refill, 0, 'of Fund all, all the taken-back money put back reaches a listed card (it is all Visa Demo\'s)');
});

for (const width of [426, 864]) test(`Accounts at ${width} CSS px: the head, the line and the Fund sheet say why $1,075.00 is asked for $89.92 short`, { skip: noBase }, async () => {
  assert.ok(userEnd, 'the situation was built');
  globalThis.innerWidth = width;
  const d = userEnd;
  await show(Accounts, d);
  const box = card('ptf');
  assert.ok(box, 'the Payments to fund card');
  const head = text(all(box).find(x => hasCls(x, 'ptfhead')));
  assert.match(head, /^Payments to fund ?\$89\.92 short · \$1,075\.00 to fund$/, 'one line: what is short, and what there is to fund');
  const lines = all(box).filter(x => hasCls(x, 'ptfline')).map(text);
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^Store card ?About \$25\.00 minimum, estimated ?\$0\.00 ready · \$25\.00 short ?Funding it takes \$1,075\.00: \$1,050\.00 you took back to Ready to assign is refilled first\. ?Enter the real minimum › ?Fund \$1,075\.00$/);
  assert.doesNotMatch(lines[0], /other cards/, "no other card's minimum is in it");
  assert.match(lines[1], /^Visa Demo ?About \$64\.92 minimum, estimated ?\$0\.00 ready · \$64\.92 short ?Enter the real minimum › ?Fund \$64\.92$/);
  assert.ok(btn('Fund all · $1,075.00', box), 'Fund all agrees with the head');
  // In words, not in colour: the explanation is plain text in the line, and the amounts inside it are text too.
  const why = all(box).find(x => hasCls(x, 'ptffirst'));
  assert.equal(text(why), 'Funding it takes $1,075.00: $1,050.00 you took back to Ready to assign is refilled first.');
  assert.ok(all(why).every(x => !x.style || !x.style.color), 'no colour set on it');
  // The Fund sheet, for the one card and for all.
  await click(find(x => x.localName === 'button' && x.attributes['aria-label'] === 'Fund $1,075.00 for Store card', 'Fund'));
  assert.match(sheetText(), /Fund \$1,075\.00 of card debt/);
  assert.match(sheetText(), /For Store card's minimum payment\. \$1,050\.00 of the amount puts back money you took back to Ready to assign: it is part of the cards' figures that follow, not on top of them\. Visa Demo's Ready to pay rises to \$1,050\.00; Store card's to \$25\.00\./);
  await unmount(); await show(Accounts, d);
  await click(btn('Fund all · $1,075.00', card('ptf')));
  assert.match(sheetText(), /For Store card and Visa Demo's minimum payments\. \$1,050\.00 of the amount puts back money you took back to Ready to assign: it is part of the cards' figures that follow, not on top of them\. Visa Demo's Ready to pay rises to \$1,050\.00; Store card's to \$25\.00\./);
  await unmount(); await show(Accounts, d);
  await click(find(x => x.localName === 'button' && x.attributes['aria-label'] === 'Fund $64.92 for Visa Demo', 'Fund'));
  assert.match(sheetText(), /For Visa Demo's minimum payment\. \$64\.92 of the amount puts back money you took back to Ready to assign: it is part of the card's figure that follows, not on top of it\. Visa Demo's Ready to pay rises to \$64\.92\./, 'its own share only: all of it puts taken-back money back, and the sheet says so');
  await unmount();
  // The wide layout draws the same card as a widget of its own.
  await show(PaymentsToFund, d);
  assert.match(text(card('ptf')), /\$89\.92 short · \$1,075\.00 to fund.*\$1,050\.00 you took back to Ready to assign is refilled first\..*Fund all · \$1,075\.00/);
  await unmount();
  globalThis.innerWidth = 412;
});

test('Accounts: the Store card Fund button funds $1,075.00 from Ready to assign and leaves Store card not short', { skip: noBase }, async () => {
  const at = await situation(USER_PLAN);
  let d = at[5];
  const before = rta(d);
  assert.equal(await F.coverFrom(d, M, ['pay'], 'rta', line(d, 'store').fund, 'Funded $1,075.00 into Card payoff from Ready to assign'), 107500);
  const { db } = store;
  d = { ...d, months: (await db.budget_months.toArray()).filter(r => !r.deleted), prefs: Object.fromEntries((await db.household_prefs.toArray()).filter(r => !r.deleted).map(r => [r.id, r.value])) };
  assert.equal([before - rta(d), payRow(d).available, ready(d), funds(d)].join(' / '), '107500 / -102500 / gold 4000, store 2500, visa 105000 /  | all 0');
});

test('Accounts: the line names each thing filled first, in order, and "other cards\' minimums" only where it is that', { skip: noBase }, async () => {
  assert.ok(userStep1, 'the situation was built');
  const storeLine = async d => { await show(Accounts, d); const t = all(card('ptf')).filter(x => hasCls(x, 'ptfline')).map(text).find(x => x.startsWith('Store card')); const hd = text(all(card('ptf')).find(x => hasCls(x, 'ptfhead'))); await unmount(); return [t, hd]; };
  // After the first take-back, nothing paid yet: $1,050.00 refilled, then Gold Demo's $100.00 minimum (still to pay), then Store card's $25.00.
  let [t, hd] = await storeLine(userStep1);
  assert.match(t, /\$25\.00 short ?Funding it takes \$1,175\.00: \$1,050\.00 you took back to Ready to assign is refilled first, then other cards' minimums\. ?Enter the real minimum › ?Fund \$1,175\.00$/);
  assert.match(hd, /\$189\.92 short · \$1,175\.00 to fund$/);
  // Your own card order (Visa Demo, Gold Demo, Store card): all of Gold Demo's debt comes before Store card, not its minimum.
  [t] = await storeLine({ ...userStep1, prefs: { ...userStep1.prefs, roll_fund_by_plan: '0', roll_fund_order: JSON.stringify(['visa', 'gold', 'store']) } });
  assert.match(t, /Funding it takes \$3,025\.00: \$1,050\.00 you took back to Ready to assign is refilled first, then the cards ahead of it in your card order\. ?Enter the real minimum › ?Fund \$3,025\.00$/);
  assert.doesNotMatch(t, /minimums/);
  // Store card left out of the debt plan: the plan's cards come first.
  [t] = await storeLine({ ...userStep1, prefs: { ...userStep1.prefs, 'debt:exclude': JSON.stringify(['store']) } });
  assert.match(t, /Funding it takes \$3,025\.00: \$1,050\.00 you took back to Ready to assign is refilled first, then the cards in your debt plan\. ?Enter the real minimum › ?Fund \$3,025\.00$/);
  // Cash spending filed in Card payoff as well: both are filled first.
  [t] = await storeLine({ ...userStep1, txs: [...userStep1.txs, { id: 'cash1', account_id: 'chk', amount: -5000, date: M + '-04', category_id: 'pay', payee: 'Demo Shop', created_at: 99, deleted: 0 }] });
  assert.match(t, /Funding it takes \$1,225\.00: Card payoff is \$50\.00 overspent apart from its card debt, and that's filled first, as is \$1,050\.00 you took back to Ready to assign, then other cards' minimums\. ?Enter the real minimum › ?Fund \$1,225\.00$/);
  // Nothing taken back, nothing ahead: a card whose Fund is its shortfall has no such line, and the head shows one figure.
  const plain = { ...userStep1, months: userStep1.months.map(b => (b.category_id === 'pay' && b.month === M ? { ...b, assigned: 0 } : b)), prefs: { ...userStep1.prefs, 'debt:strategy': 'snowball' } };
  [t, hd] = await storeLine(plain);
  assert.doesNotMatch(t, /Funding it takes/);
  assert.match(t, /\$25\.00 short ?Enter the real minimum › ?Fund \$25\.00$/);
  assert.match(hd, /^Payments to fund ?\$125\.00 short$/, 'what is short is what there is to fund: one figure');
});

test('Help says the same: taken-back money is refilled first; a paid minimum is not set aside again', async () => {
  const { HELP } = await import('../src/views/help.jsx');
  await act(() => render(null, root)); await act(() => render(HELP.payfund.body, root));
  const t = screenText();
  assert.match(t, /Money you took back to Ready to assign is refilled first\./);
  assert.match(t, /"\$1,050\.00 you took back to Ready to assign is refilled first"/);
  assert.match(t, /A minimum you've already paid this month isn't set aside again/);
  await unmount();
});

// ---- Generated budgets ---------------------------------------------------------------------------------
// qa-paygen's budgets (2-4 cards; minimums entered or estimated; payments this month at, above and below the
// minimum; snowball, avalanche, your own order; cards left out of the plan), then, on about two in three, a
// take-back of part or all of what is set aside, and on some a payment to a card after it (above or below its
// minimum), as in the situation.
const { gen: payGen, rng } = await import('./qa-paygen.mjs');
const SEEDS = 300;
const sumAsg = (d, c, m) => d.months.filter(b => b.category_id === c && b.month === m && !b.deleted).reduce((t, b) => t + b.assigned, 0);
const setPay = (d, a) => ({ ...d, months: [...d.months.filter(b => !(b.category_id === 'pay' && b.month === M)), asg('pay', M, a)] });
const cases = [];
for (let s = 1; s <= SEEDS; s++) {
  let { d, info } = payGen(s, B, F);
  const r = rng(s * 7919 + 1);
  info = { ...info, took: 0, paidAfter: 0 };
  if (info.hasPayoff) {
    if (r() < 0.67) {
      const here = F.payoffTakeable(d, M, M).here;
      if (here > 0) { const x = r() < 0.4 ? here : 1 + Math.floor(r() * here); const sh = F.payoffShift(d, M, -x, M); if (sh.delta < 0) { d = setPay(d, sh.assigned); info.took = -sh.delta; } }
    }
    if (r() < 0.4) {
      const list = B.debtList(d).filter(x => d.accounts.find(a => a.id === x.id).on_budget && x.type === 'credit');
      if (list.length) {
        const x = list[Math.floor(r() * list.length)], amt = Math.min(x.balance, r() < 0.6 ? x.min + Math.floor(r() * 3 * x.min) : Math.max(1, Math.floor(r() * x.min)));
        const id = 'late' + s, t = { date: M + '-28', category_id: null, payee: 'Transfer', transfer_id: id, deleted: 0 };
        d = { ...d, txs: [...d.txs, { ...t, id: id + 'a', account_id: 'chk', amount: -amt, created_at: 9e6 }, { ...t, id: id + 'b', account_id: x.id, amount: amt, created_at: 9e6 + 1 }] };
        info.paidAfter = amt;
      }
    }
  }
  cases.push({ d, info });
}
const problems = check => { const bad = []; for (const c of cases) { try { check(c, m => bad.push(`seed ${c.info.seed}: ${m}`)); } catch (e) { bad.push(`seed ${c.info.seed}: threw ${e.message}`); } } return bad; };
const none = bad => assert.ok(bad.length === 0, `${bad.length} failing, e.g.\n  ${bad.slice(0, 5).join('\n  ')}`);
const paidTo = (d, id) => d.txs.filter(t => t.account_id === id && !t.deleted && t.transfer_id && t.amount > 0 && t.date.slice(0, 7) === M).reduce((s, t) => s + t.amount, 0);
// `d` with x funded into Card payoff as a Fund writes it (payoffAssignFor of the same source).
const fundWith = (Fx, d, x) => setPay(d, sumAsg(d, 'pay', M) + Fx.payoffAssignFor(d, M, x));
const short = (Fx, d) => Object.fromEntries(Fx.paymentsToFund(d, M, T0).lines.map(l => [l.id, l.short]));
// (i) stated apart from the code. After funding `x`, no card's share of Card payoff's money has risen while it
// sits above what that card still has to pay of its minimum this month, unless every minimum still to pay is
// set aside as far as it can be (then the rest is shared out in order, as always). Checked where the plan's
// order applies (in your own card order there are no minimums-first).
function metMinimumsIn(Bx, d, x, d1) {
  if (d.prefs.roll_fund_by_plan === '0') return [];
  const c0 = Bx.coverageAll(d, M), c1 = Bx.coverageAll(d1, M), plan = B.debtList(d), out = [];
  const left = p => (p.excluded ? 0 : Math.max(0, p.min - paidTo(d, p.id)));
  // Is some minimum still waiting for money it could have had? (a card with debt held in Card payoff not yet set aside)
  const waiting = plan.some(p => c1[p.id] && (c1[p.id].fromPayoff || 0) < left(p) && c1[p.id].rolled - (c1[p.id].back || 0) > 0);
  if (!waiting) return out;
  for (const p of plan) {
    const a = c0[p.id], b = c1[p.id]; if (!a || !b) continue;
    const up = (b.fromPayoff || 0) - (a.fromPayoff || 0);
    if (up > 0 && (b.fromPayoff || 0) > left(p)) out.push(`${p.id} got ${up} (to ${b.fromPayoff}) with ${left(p)} of its minimum still to pay, funding ${x}`);
  }
  return out;
}

test('the generator reaches the cases that matter', () => {
  const st = { payoff: 0, took: 0, paidMin: 0, belowMin: 0, lines: 0, fundable: 0, refill: 0, estimated: 0, entered: 0 };
  for (const { d, info } of cases) {
    if (!info.hasPayoff) continue;
    st.payoff++; if (info.took) st.took++;
    const plan = B.debtList(d).filter(x => x.type === 'credit');
    if (plan.some(x => paidTo(d, x.id) >= x.min)) st.paidMin++;
    if (plan.some(x => paidTo(d, x.id) > 0 && paidTo(d, x.id) < x.min)) st.belowMin++;
    if (plan.some(x => !x.minSet)) st.estimated++; if (plan.some(x => x.minSet)) st.entered++;
    const P = F.paymentsToFund(d, M, T0);
    if (P.lines.length) st.lines++; if (P.lines.some(l => l.fund > 0)) st.fundable++; if (P.lines.some(l => l.refill.cards + l.refill.other > 0)) st.refill++;
  }
  for (const [k, min] of Object.entries({ payoff: 250, took: 80, paidMin: 100, belowMin: 40, lines: 80, fundable: 50, refill: 15, estimated: 100, entered: 150 })) assert.ok(st[k] >= min, `${k}: ${st[k]} of ${SEEDS}`);
});

test('(i) no Fund amount, and not Fund all, includes a minimum met by payments this month (the unchanged code did)', { skip: noBase }, () => {
  let was = 0;
  none(problems(({ d, info }, bad) => {
    if (!info.hasPayoff) return;
    const P = F.paymentsToFund(d, M, T0);
    for (const x of new Set([...P.lines.map(l => l.fund), P.fundAll].filter(x => x > 0))) for (const m of metMinimumsIn(B, d, x, fundWith(F, d, x))) bad(m);
    const P0 = F0.paymentsToFund(d, M, T0);
    for (const x of new Set([...P0.lines.map(l => l.fund), P0.fundAll].filter(x => x > 0))) was += metMinimumsIn(B0, d, x, fundWith(F0, d, x)).length;
  }));
  assert.ok(was >= 5, `the check bites: the unchanged code fails it ${was} times`);
});

// With a take-back outstanding the unchanged code is no measure of a row's amount any more: which card shows what is
// left after it goes by purchase date now (takeback-by-date.test.mjs), so a card can be short where it wasn't.
test('(i) a Fund amount never grows with the change, and shrinks only by minimums already paid (budgets with nothing taken back)', { skip: noBase }, () => {
  let less = 0;
  none(problems(({ d, info }, bad) => {
    if (!info.hasPayoff) return;
    const plain = !(B.payoffHeld(d, M).takenBack > 0);   // nothing taken back: the unchanged code is the measure
    const P = F.paymentsToFund(d, M, T0), P0 = F0.paymentsToFund(d, M, T0);
    if (plain && P.lines.map(l => l.id + ' ' + l.short).join() !== P0.lines.map(l => l.id + ' ' + l.short).join() && d.prefs.roll_fund_by_plan === '0') bad('the list changed in your own card order');
    const paidMins = B.debtList(d).filter(x => !x.excluded).reduce((s, x) => s + Math.min(x.min, paidTo(d, x.id)), 0);
    for (const l of P.lines) {
      const o = P0.lines.find(z => z.id === l.id);
      if (!o || !(o.fund > 0) || !(l.fund > 0)) continue;
      if (plain && l.fund > o.fund) bad(`${l.id}: Fund ${l.fund}, was ${o.fund}`);
      if (plain && o.fund - l.fund > paidMins) bad(`${l.id}: Fund fell by ${o.fund - l.fund}, more than the ${paidMins} of minimums paid`);
      if (l.fund < o.fund) less++;
    }
  }));
  assert.ok(less >= 5, `some amounts are smaller now: ${less}`);
});

test('(ii) every Fund amount funds, costs Ready to assign exactly that, and leaves its card not short (a cent less does not)', () => none(problems(({ d, info }, bad) => {
  if (!info.hasPayoff) return;
  const P = F.paymentsToFund(d, M, T0), deficit = Math.max(0, -payRow(d).available);
  const most = deficit ? B.coverageAll(fundWith(F, d, deficit), M) : B.coverageAll(d, M);
  for (const l of P.lines) {
    const best = Math.min(l.target, Math.max(l.ready, most[l.id].ready));
    if (l.left !== l.target - best) bad(`${l.id}: left ${l.left}, should be ${l.target - best}`);
    if ((l.fund > 0) !== (best > l.ready)) bad(`${l.id}: fund ${l.fund} but funding ${best > l.ready ? 'helps' : "can't help"}`);
    if (!l.fund) continue;
    const a = fundWith(F, d, l.fund);
    if (rta(d) - rta(a) !== l.fund) bad(`${l.id}: Fund ${l.fund} costs ${rta(d) - rta(a)}`);
    if (B.coverageAll(a, M)[l.id].ready < best) bad(`${l.id}: funding ${l.fund} is not enough`);
    if ((short(F, a)[l.id] || 0) !== l.left) bad(`${l.id}: ${short(F, a)[l.id] || 0} short after its Fund, the line said ${l.left}`);
    if (F.paymentsToFund(a, M, T0).lines.some(z => z.id === l.id && z.fund > 0)) bad(`${l.id}: still offers a Fund after its Fund`);
    if (l.fund > 1 && B.coverageAll(fundWith(F, d, l.fund - 1), M)[l.id].ready >= best) bad(`${l.id}: a cent less than Fund ${l.fund} is enough too`);
    const s0 = short(F, d), s1 = short(F, a);
    for (const k in s1) if (!(s1[k] <= s0[k])) bad(`${k} became short(er) after funding ${l.id}`);
  }
})));

test('(iii) Fund all leaves no listed card short that funding can help, and a cent less leaves one', () => none(problems(({ d, info }, bad) => {
  if (!info.hasPayoff) return;
  const P = F.paymentsToFund(d, M, T0), can = P.lines.filter(l => l.fund > 0);
  if (!can.length) { if (P.fundAll) bad(`fundAll ${P.fundAll} with nothing fundable`); return; }
  if (P.fundAll < Math.max(...can.map(l => l.fund))) bad('fundAll below a line');
  if (P.fundAll > -payRow(d).available) bad("fundAll over the category's debt");
  const a = fundWith(F, d, P.fundAll), after = F.paymentsToFund(a, M, T0);
  if (rta(d) - rta(a) !== P.fundAll) bad(`Fund all ${P.fundAll} costs ${rta(d) - rta(a)}`);
  if (after.fundAll !== 0 || after.lines.some(l => l.fund > 0)) bad(`after Fund all ${P.fundAll}: still ${after.fundAll} to fund`);
  for (const l of P.lines) if ((short(F, a)[l.id] || 0) !== l.left) bad(`${l.id}: ${short(F, a)[l.id] || 0} short after Fund all, its line said ${l.left}`);
  if (P.fundAll > 1) { const b = F.paymentsToFund(fundWith(F, d, P.fundAll - 1), M, T0); if (!b.lines.some(l => l.fund > 0)) bad(`a cent less than Fund all ${P.fundAll} is enough too`); }
})));

test('(iv) no total changes: Ready to assign, every category row, Card payoff, what is set aside and takeable, are the unchanged code\'s', { skip: noBase }, () => {
  let moved = 0;
  // A line of numbers per budget: what anyone sees that is a total.
  const totals = (Bx, Fx, d) => {
    const out = [];
    for (const m of [P1, M, N]) {
      const v = Bx.monthView(d, m);
      out.push(v.ready_to_assign, v.rta_raw, v.cash ?? 0);
      for (const g of v.groups) for (const r of g.rows) out.push(r.assigned, r.activity, r.available, r.paid_down || 0);
      const c = Bx.coverageAll(d, m);
      let rdy = 0, rolled = 0, from = 0;
      const h = Bx.payoffHeld(d, m);
      let back = 0;
      for (const k of Object.keys(c).sort()) {
        rdy += c[k].ready; rolled += c[k].rolled; from += c[k].fromPayoff || 0; back += c[k].back || 0;
        // Per card: its debt, what its own purchases leave uncovered, and Card payoff's part in all (shown as set
        // aside + not set aside) but for what was taken back: which card shows a take-back goes by purchase date
        // now (takeback-by-date.test.mjs); its sum over the cards (`back`, below) is as it was. Take-back or not,
        // the debt each card has in Card payoff, and so what it gets of the money there (fromPayoff), is unchanged.
        out.push(c[k].debt, c[k].uncategorized, c[k].overspent, c[k].rolled - (c[k].back || 0) + (c[k].fromPayoff || 0));
      }
      out.push(rdy, rolled, from, back);
      out.push(h.paidDown, h.takenBack);
    }
    if (d.prefs.payoff_category_id) {
      const s = Fx.payoffSetAside(d, M), t = Fx.payoffTakeable(d, M, M);
      out.push(s.total, s.funded, s.spare, s.inPayoff, t.total, t.here, Fx.payoffAbsorb(d, M));
    }
    return out.join(',');
  };
  // Card by card, what each gets of Card payoff's money, in each month: v1.75.11's, with money taken back or not.
  const fromPay = (Bx, d) => [P1, M, N].map(m => { const c = Bx.coverageAll(d, m); return Object.keys(c).sort().map(k => k + ' ' + (c[k].fromPayoff || 0)).join(); }).join(' | ');
  let withBack = 0;
  none(problems(({ d, info }, bad) => {
    if (totals(B, F, d) !== totals(B0, F0, d)) bad('a total differs');
    if (fromPay(B, d) !== fromPay(B1, d)) bad(`a card's share of Card payoff's money differs from v1.75.11: ${fromPay(B, d)}, was ${fromPay(B1, d)}`);
    if (B.payoffHeld(d, M).takenBack > 0) withBack++;
    // After a Fund of the same amount too.
    if (info.hasPayoff && payRow(d).available < 0) {
      const a = fundWith(F, d, Math.ceil(-payRow(d).available / 3));
      if (totals(B, F, a) !== totals(B0, F0, a)) bad('a total differs after funding');
      if (fromPay(B, a) !== fromPay(B1, a)) bad(`a card's share of Card payoff's money differs from v1.75.11 after funding: ${fromPay(B, a)}, was ${fromPay(B1, a)}`);
    }
    // What may differ: which card shows Card payoff's money, and only when a card was paid this month in the plan's order
    // (or, with a take-back outstanding, which cards gave it up: by purchase date now).
    if (ready(d) !== ready(d, B0) && !(B.payoffHeld(d, M).takenBack > 0)) {
      moved++;
      if (d.prefs.roll_fund_by_plan === '0') bad('Ready to pay moved between cards in your own card order');
      if (!B.debtList(d).some(x => paidTo(d, x.id) > 0)) bad('Ready to pay moved between cards with no payment this month');
    }
  }));
  assert.ok(withBack >= 20, `the per-card comparison bites with money taken back: ${withBack} such budgets`);
  console.log(`(iv) ${cases.length} budgets (${withBack} with money taken back), totals and each card's share of Card payoff's money identical; Card payoff's money sits on a different card in ${moved} of them (a card paid this month no longer holds a reserved minimum)`);
});

test('A2: what a line says about its Fund amount is true', () => {
  let rows = 0, sayRefill = 0, sayMins = 0, sayOther = 0, wasMins = 0;
  none(problems(({ d, info }, bad) => {
    if (!info.hasPayoff) return;
    const P = F.paymentsToFund(d, M, T0), c0 = B.coverageAll(d, M), tb0 = B.payoffHeld(d, M).takenBack, plan = B.debtList(d);
    for (const l of P.lines.filter(x => x.fund > 0)) {
      const a = fundWith(F, d, l.fund), c1 = B.coverageAll(a, M), tb1 = B.payoffHeld(a, M).takenBack;
      const own = c1[l.id].ready - c0[l.id].ready, back = l.refill.cards + l.refill.other;
      if (l.first.cards + l.first.other !== l.fund - own) bad(`${l.id}: first doesn't add up`);
      if (l.refill.cards < 0 || l.refill.other < 0 || l.refill.cards > l.first.cards || l.refill.other > l.first.other) bad(`${l.id}: refill outside first`);
      // "$X you took back … is refilled first": that much taken-back money is put back by this Fund, apart from the card's own rise.
      if (back > tb0 - tb1) bad(`${l.id}: says ${back} refilled, ${tb0 - tb1} was`);
      if (back < tb0 - tb1 - own) bad(`${l.id}: says ${back} refilled, ${tb0 - tb1} was and the card rose ${own}`);
      if (!tb0 && back) bad(`${l.id}: refill with nothing taken back`);
      if (!(l.first.cards + l.first.other > 0)) continue;
      rows++; if (back > 0) sayRefill++; if (l.first.other > l.refill.other) sayOther++;
      const ahead = l.first.cards - l.refill.cards;
      if (ahead > 0 && l.first.other === 0) wasMins++;   // the old line: "pays other cards' minimums first"
      if (l.mins) {
        sayMins++;
        if (!(ahead > 0)) bad(`${l.id}: mins with nothing going to other cards`);
        // "other cards' minimums": every other card's part of Card payoff's money is within its minimum still to pay.
        for (const p of plan) if (p.id !== l.id && c1[p.id] && (c1[p.id].fromPayoff || 0) > (c0[p.id].fromPayoff || 0) && c1[p.id].fromPayoff > (p.excluded ? 0 : Math.max(0, p.min - paidTo(d, p.id)))) bad(`${l.id}: says other cards' minimums, ${p.id} got ${c1[p.id].fromPayoff}`);
      }
    }
  }));
  console.log(`A2: ${rows} lines take more than the card's own share: ${sayRefill} name taken-back money, ${sayOther} the category's other shortfall, ${sayMins} "other cards' minimums" (true for each); the old wording said "other cards' minimums" alone on ${wasMins}`);
  assert.ok(rows >= 30 && sayRefill >= 10 && sayMins >= 5, `${rows} ${sayRefill} ${sayMins}`);
});
