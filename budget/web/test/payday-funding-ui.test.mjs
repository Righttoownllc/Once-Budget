// Payday funding on the real Budget screen (Preact in a small fake DOM, the real store.js over fake-indexeddb),
// with the clock set to the design mockups' day: the Before payday tile in each state, its list with Fund and
// Fund all (one change, one Undo entry), the Needs view per paycheck, Fill this check with "Whole month instead",
// the category rows' words, "You're ahead", and that with the switch off the screen reads as before.
// Fictional data only. Run from budget/web:  node --test test/payday-funding-ui.test.mjs
// With PF_BASE=<a copy of the previous release's src/, with a node_modules link beside it> the switch-off
// screens are compared with that release's, text for text.
import 'fake-indexeddb/auto';
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';

// The clock: the mockups' day, Wednesday January 6, 2027 (the screen reads today's date itself).
const RealDate = Date, T0 = RealDate.now();
let START = new RealDate(2027, 0, 6, 10).getTime();
/** Another day of January 2027 (10:00): the screens read today's date themselves. */
const setDay = day => { START = new RealDate(2027, 0, day, 10).getTime(); };
globalThis.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(START + (RealDate.now() - T0)); } static now() { return START + (RealDate.now() - T0); } };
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
    export const budgetId = () => 'main'; export const budgetDbName = () => 'budget-payday-funding-ui';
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
const { monthView } = await import('../src/budget.js');
const { h, render } = await import('preact');
const { act } = await import('preact/test-utils');
const { Budget } = await import('../src/views/Budget.jsx');
const { PayCard } = await import('../src/views/PaySchedule.jsx');
const { DialogCard } = await import('../src/DialogCard.jsx');
const { HELP } = await import('../src/views/help.jsx');
const dialog = await import('../src/dialog.js');
const { pathToFileURL } = await import('node:url');
const BASE = process.env.PF_BASE ? pathToFileURL(process.env.PF_BASE.replace(/\/?$/, '/')).href : null;
const OldBudget = BASE ? (await import(BASE + 'views/Budget.jsx')).Budget : null;

// A real pause (this file's setTimeout is unref'd, so it can't hold a test open): lets writes and effects finish.
const { setTimeout: realTimeout } = await import('node:timers');
const pause = () => new Promise(r => realTimeout(r, 30));
const toasts = [];
globalThis.__ui = { toast: m => toasts.push(m), open() {}, search() {} };
globalThis.localStorage = { m: {}, getItem(k) { return this.m[k] ?? null; }, setItem(k, v) { this.m[k] = String(v); }, removeItem(k) { delete this.m[k]; } };
// ask(): the test answers (true, false or 'alt') and keeps what was asked.
const asked = []; let answer = false;
dialog.setDialogHost(d => { asked.push(d); d.resolve(typeof answer === 'function' ? answer(d) : answer); });
const fire = (n, type, extra = {}) => { const k = Object.keys(n.listeners).find(x => x.toLowerCase() === type); assert.ok(k, `${n.localName} listens for ${type}`); return n.listeners[k].call(n, { type: k, target: n, currentTarget: n, preventDefault() {}, stopPropagation() {}, ...extra }); };
const click = async n => { await act(() => fire(n, 'click')); await act(() => pause()); };

const M = '2027-01';
const SEMI = [{ id: 'p', name: '', freq: 'semimonthly', days: [1, 15], weekend: 'before' }];
const CATS = [['rent', 'Rent', 'Bills', 110000], ['elec', 'Electric', 'Bills', 9500], ['net', 'Internet', 'Bills', 6000], ['phone', 'Phone', 'Bills', 5500], ['car', 'Car insurance', 'Bills', 11200],
  ['groc', 'Groceries', 'Everyday', 40000], ['fuel', 'Fuel', 'Everyday', 12000], ['fun', 'Fun money', 'Everyday', 8000], ['misc', 'Misc', 'Everyday', 5000], ['pay', 'Card payoff', 'Cards', 0]];
const GROUPS = ['Bills', 'Everyday', 'Cards'];
const BILLS = [['rent', 110000, '2027-02-01'], ['elec', 9500, '2027-01-12'], ['net', 6000, '2027-01-22'], ['phone', 5500, '2027-01-14'], ['car', 11200, '2027-01-13']];
const ASSIGNED = { rent: 60000, elec: 5000, net: 6000, groc: 20000, fuel: 4000, misc: 5000 };
let INCOME = 131000;
// What load() builds the budget from besides the database: a test may give its own categories, schedule and extra transactions.
let X = { cats: CATS, scheduled: null, txs: [] };
async function setup({ pay = SEMI, split = false, income = 131000, assigned = ASSIGNED, view = 'groups', day = 6, cats = CATS, scheduled = null, txs = [], prefs = {} } = {}) {
  const { db } = store;
  INCOME = income;
  X = { cats, scheduled, txs };
  setDay(day);
  for (const t of ['budget_months', 'household_prefs', 'history', 'outbox']) await db[t].clear();
  for (const [id, a] of Object.entries(assigned)) await store.assign(id, M, a);
  await store.setPref('payoff_category_id', 'pay'); await store.setPref('rolled_through', '2026-12');
  if (pay) await store.setPref('pay:schedule', JSON.stringify(pay));
  if (split) await store.setPref('pay:split', '1');
  for (const [k, val] of Object.entries(prefs)) await store.setPref(k, val);
  await db.history.clear(); await db.outbox.clear();
  localStorage.m = { 'budget.catSort': view, 'budget.reviewedMonth': '2026-12', 'budget.lastSeenMonth': M };
  toasts.length = 0; asked.length = 0;
  return load();
}
async function load() {
  const { db } = store;
  return {
    accounts: [{ id: 'chk', name: 'Demo Checking', type: 'checking', on_budget: 1, sort: 0 }, { id: 'visa', name: 'Visa Demo', type: 'credit', on_budget: 1, sort: 1 }, { id: 'loan', name: 'Demo Car Loan', type: 'loan', on_budget: 0, sort: 2 }],
    groups: GROUPS.map((name, i) => ({ id: 'g' + i, name, sort: i })),
    categories: X.cats.map(([id, name, g, target, extra], i) => ({ id, group_id: 'g' + GROUPS.indexOf(g), name, sort: i, target, goal_type: 'monthly', note: '', ...(extra || {}) })),
    months: (await db.budget_months.toArray()).filter(r => !r.deleted),
    txs: [{ id: 'in', account_id: 'chk', amount: INCOME, date: '2027-01-01', category_id: null, payee: 'Paycheck' },
      { id: 't1', account_id: 'chk', amount: -6138, date: '2027-01-04', category_id: 'groc', payee: 'Green Basket Market' }, { id: 't2', account_id: 'chk', amount: -2310, date: '2027-01-05', category_id: 'fuel', payee: 'Fuel Stop' }, ...X.txs],
    scheduled: X.scheduled || BILLS.map(([c, amount, next_date]) => ({ id: 's-' + c, account_id: 'chk', payee: c, category_id: c, amount: -amount, next_date, frequency: 'monthly' })), rules: [],
    prefs: Object.fromEntries((await db.household_prefs.toArray()).filter(r => !r.deleted).map(r => [r.id, r.value])),
  };
}
const show = async (data, C = Budget) => { await act(() => render(null, root)); await act(() => render(h(C, { data }), root)); await act(() => pause()); };
const again = async () => { const d = await load(); await act(() => render(h(Budget, { data: d }), root)); return d; };
const tiles = () => all(root).filter(n => n.localName === 'button' && hasCls(n, 'stile')).map(text);
const payTile = () => find(n => n.localName === 'button' && hasCls(n, 't-pay'), 'the Before payday tile');
const noIcons = t => t.replace(/\p{Extended_Pictographic}\uFE0F?/gu, '');
const isOff = n => n.disabled === true || (n.attributes.disabled != null && n.attributes.disabled !== 'false');
const byCls = c => all(root).filter(n => hasCls(n, c));
const rta = d => monthView(d, M).ready_to_assign;
/** Every amount of the new parts sits in a .money element (Hide balances blurs it). */
const moneyHidden = scope => { const strip = n => (n.nodeType === 3 ? n.data : hasCls(n, 'money') || (n.localName === 'input') ? '' : n.childNodes.map(strip).join('')); return !/\$\d/.test(strip(scope)); };

test('switch off: the tile reads $212.00 · 3 bills; its list, Fund all as one change, then ✓ $0.00 and Ready to assign $98.00', async () => {
  let d = await setup();
  await show(d);
  assert.ok(tiles().join(' | ') === 'Cash to cover✓ $0.00 | On cards✓ $0.00 | To check✓ 0 | Before payday$212.003 bills', tiles().join(' | '));
  assert.ok(payTile().attributes['aria-pressed'] === 'false' && moneyHidden(payTile()));
  await click(payTile());
  assert.ok(payTile().attributes['aria-pressed'] === 'true');
  const head = text(byCls('fhead')[0]);
  assert.ok(head === '3 bills to fund before payday Show allDue on or before Fri, Jan 15, your next payday, and not fully funded. Earliest first.Fund all · $212.00Ready to assign $310.00 · after funding these $98.00', head);
  const rows = byCls('frow2').map(text).map(noIcons);
  assert.ok(rows.join(' | ') === 'ElectricDue Tue, Jan 12 · $95.00 bill$50.00 set aside · needs $45.00Fund $45.00 | Car insuranceDue Wed, Jan 13 · $112.00 bill$0.00 set aside · needs $112.00Fund $112.00 | PhoneDue Thu, Jan 14 · $55.00 bill$0.00 set aside · needs $55.00Fund $55.00', rows.join(' | '));
  assert.ok(byCls('frow2').every(moneyHidden) && moneyHidden(byCls('fhead')[0]), 'every amount blurs with Hide balances');
  assert.ok(screenText().includes('Not listed: Rent needs $500.00 more by Mon, Feb 1. That is after the Fri, Jan 15 payday, so it can wait for that paycheck.'));
  // B2: one line under the list for a bill that was paid by hand; nothing about bills that are not checked (there are none).
  assert.ok(byCls('paidhint').length === 1 && text(byCls('paidhint')[0]) === 'Already paid one of these yourself? Skip its scheduled entry, or move its next date under Scheduled, so it is not counted again.');
  assert.ok(byCls('unchecked').length === 0 && !screenText().includes('checked here'));
  assert.ok(text(find(n => hasCls(n, 'srlive'), 'live region')) === '3 bills before payday');
  // One row's own Fund.
  await click(button('Fund Electric: $45.00'));
  d = await again();
  assert.ok(rta(d) === 26500 && toasts.pop() === 'Electric +$45.00' && text(payTile()) === 'Before payday$167.002 bills', text(payTile()));
  // Fund all: one history entry for both writes.
  const before = await store.db.history.count();
  await click(find(n => n.localName === 'button' && hasCls(n, 'fundall'), 'Fund all'));
  d = await again();
  assert.ok(rta(d) === 9800, 'Ready to assign $98.00');
  assert.ok(toasts.pop() === 'Funded $167.00 before payday: Car insurance $112.00, Phone $55.00');
  const hist = (await store.db.history.toArray()).slice(before);
  assert.ok(hist.length === 2 && new Set(hist.map(x => x.batch)).size === 1 && hist[0].label === 'Funded $167.00 before payday', 'one undoable change: ' + hist.map(x => x.label).join());
  assert.ok(text(payTile()) === 'Before payday✓ $0.00' && hasCls(payTile(), 'ok'));
  assert.ok(text(byCls('fempty')[0]) === '✓Nothing to fund before paydayEvery scheduled bill in a budget category due on or before Fri, Jan 15, your next payday, has its money set aside.Show all categories', text(byCls('fempty')[0]));
  assert.ok(text(find(n => hasCls(n, 'srlive'), 'live region')) === 'Nothing to fund before payday');
  assert.ok(byCls('frow2').length === 0);
});

test('not enough in Ready to assign: the button and the line say exactly what gets funded; nothing goes below $0.00', async () => {
  let d = await setup({ income: 115000 });
  await show(d);
  await click(payTile());
  const head = text(byCls('fhead')[0]);
  assert.ok(head.includes('Fund $150.00 of $212.00') && head.includes('Ready to assign has $150.00, $62.00 less than these need. It funds, in this order: Electric $45.00, Car insurance $105.00 of $112.00. Not funded: Car insurance $7.00, Phone $55.00.'), head);
  await click(find(n => n.localName === 'button' && hasCls(n, 'fundall'), 'Fund all'));
  d = await again();
  assert.ok(rta(d) === 0 && toasts.pop() === 'Funded $150.00 of $212.00: Electric $45.00, Car insurance $105.00 of $112.00. Not funded: Car insurance $7.00, Phone $55.00');
  assert.ok(text(payTile()) === 'Before payday$62.002 bills');
  const fa = find(n => n.localName === 'button' && hasCls(n, 'fundall'), 'Fund all');
  assert.ok(isOff(fa) && /Ready to assign is \$0\.00, so there is nothing to fund these with yet\./.test(text(byCls('fhead')[0])));
  assert.ok(all(root).filter(n => hasCls(n, 'fundbtn')).every(isOff));
});

test('no pay schedule: the tile asks for paydays and opens "When do you get paid?"; another month has no fourth tile', async () => {
  const d = await setup({ pay: null, split: true });
  await show(d);
  assert.ok(text(payTile()) === 'Before paydaySet paydays ›' && payTile().attributes['aria-pressed'] === undefined);
  await click(payTile());
  assert.ok(/When do you get paid\?/.test(sheetText()), 'the pay sheet opened');
  assert.ok(!/From this paycheck|this check/.test(screenText()), 'no schedule: nothing is split, switch or not');
  await show(await setup());
  await click(button('Next month'));
  assert.ok(tiles().length === 3 && !/Before payday|From this paycheck|this check/.test(screenText()), 'February: ' + tiles().join(' | '));
});

test('switch on: Needs is cut per paycheck ($272.00 + $800.00 = $1,072.00); badge, Fill this check, rows', async () => {
  let d = await setup({ split: true, view: 'needs' });
  await show(d);
  assert.ok(text(payTile()) === 'Before payday$272.005 to fund');
  assert.ok(text(find(n => hasCls(n, 'needcount'), 'badge')) === '5');
  const cards = byCls('needs');
  assert.ok(cards.length === 2);
  const head = c => text(c.childNodes[0]);
  assert.ok(head(cards[0]) === 'From this paycheck · paid Fri, Jan 1 $272.00 needed' && head(cards[1]) === 'From later paychecks · next Fri, Jan 15$800.00', head(cards[0]) + ' / ' + head(cards[1]));
  const rows = c => all(c).filter(n => hasCls(n, 'needrow')).map(text).map(noIcons);
  assert.ok(rows(cards[0]).join(' | ') === 'ElectricBills$50.00 set aside of $95.00 · needs $45.00Bill Tue, Jan 12 · full amount+$45.00 | Car insuranceBills$0.00 set aside of $112.00 · needs $112.00Bill Wed, Jan 13 · full amount+$112.00 | PhoneBills$0.00 set aside of $55.00 · needs $55.00Bill Thu, Jan 14 · full amount+$55.00 | Fun moneyEverydayShare 1 of 2: $0.00 of $40.00 · needs $40.00+$40.00 | FuelEverydayShare 1 of 2: $40.00 of $60.00 · needs $20.00+$20.00', rows(cards[0]).join(' | '));
  assert.ok(rows(cards[1]).join(' | ') === 'RentBills$500.00 · no bill due by Fri, Jan 15 needs it (next bill Mon, Feb 1)can wait | GroceriesEveryday$200.00 · share 2 of 2 · Fri, Jan 15waits for payday | FuelEveryday$60.00 · share 2 of 2 · Fri, Jan 15waits for payday | Fun moneyEveryday$40.00 · share 2 of 2 · Fri, Jan 15waits for payday', rows(cards[1]).join(' | '));
  assert.ok(screenText().includes('$272.00 from this paycheck + $800.00 later = $1,072.00 below target this month.'));
  assert.ok(screenText().includes('January has 2 paydays (Fri, Jan 1 and Fri, Jan 15): a monthly target with no scheduled bill is asked for in 2 equal shares, one for each payday. This is share 1 of 2, for the Fri, Jan 1 payday. Scheduled bills in a budget category that are due on or before Fri, Jan 15, your next payday, are asked for in full.Payday settings ›'), text(cards[0]).slice(-400));
  // The shares are the Jan 15 payday's. Rent's bill is due Feb 1: from Jan 15 it is checked against February's money
  // and what it needs is assigned in February, so January's $500.00 is not said to move up.
  assert.ok(text(cards[1]).includes('Nothing to do here yet. Each share moves up at its payday; the bill money is not needed by a bill due on or before Fri, Jan 15.') && !text(cards[1]).includes('this list moves up'), text(cards[1]).slice(-300));
  assert.ok(!/[Cc]heck \d of \d/.test(screenText()), 'shares are numbered, not checks');
  assert.ok(cards.every(moneyHidden), 'every amount blurs with Hide balances');
  // Fill this check: Cancel writes nothing; "Whole month instead" asks the whole-month question; Fill fills $272.00.
  const chip = () => find(n => n.localName === 'button' && hasCls(n, 'chip') && /^Fill/.test(text(n)), 'the Fill chip');
  assert.ok(text(chip()) === 'Fill this check · $272.00');
  answer = false; await click(chip());
  assert.ok(asked.length === 1 && asked[0].title === 'Fill this check' && asked[0].alt === 'Whole month instead · $1,072.00' && asked[0].ok === 'Fill');
  assert.ok(asked[0].message.startsWith('Assign $272.00 to 5 categories for this paycheck?\n\n• Electric: +$45.00 (bill Jan 12)') && asked[0].message.includes('• Fuel: +$20.00 (share 1 of 2 of its $120.00 target)') && !/more than you have/.test(asked[0].message), asked[0].message);
  assert.ok(asked[0].note === 'Can wait for a later paycheck: $800.00 (Rent, Groceries, Fuel, Fun money).', asked[0].note);
  assert.ok(rta(await load()) === 31000, 'Cancel: nothing written');
  answer = dlg => (dlg.title === 'Fill this check' ? 'alt' : false); await click(chip());
  assert.ok(asked.length === 3 && asked[2].title === 'Fill to targets' && asked[2].message.startsWith('Assign $1,072.00 to 7 categories to reach their targets?') && rta(await load()) === 31000);
  answer = true; await click(chip());
  d = await again();
  assert.ok(rta(d) === 3800 && toasts.pop() === 'Filled 5 categories for this paycheck', 'Ready to assign $38.00');
  assert.ok(text(payTile()) === 'Before payday✓ $0.00' && !all(root).some(n => hasCls(n, 'needcount')));
  assert.ok(screenText().includes('Nothing more is needed from this paycheck') && screenText().includes('$0.00 from this paycheck + $800.00 later = $800.00 below target this month.'));
  // L3: what is left is money the same screen says can wait, so the chip names it as the whole month, not "to targets".
  assert.ok(text(chip()) === 'Fill the whole month · $800.00', text(chip()));
  answer = false; await click(chip());
  assert.ok(asked[asked.length - 1].title === 'Fill to targets' && asked[asked.length - 1].message.startsWith('Assign $800.00 to 4 categories to reach their targets?'));
});

test('switch on: category rows say what this check asks for; switch off: as before', async () => {
  const line = name => { const row = find(n => hasCls(n, 'cat') && all(n).some(x => hasCls(x, 'nm') && text(x) === name), name); return text(all(row).find(x => hasCls(x, 'head')) || { textContent: '' }); };
  await show(await setup({ split: true }));
  assert.ok(line('Fuel') === '$0.65/day for 26 days · $20.00 to target this check · $80.00 this month', line('Fuel'));
  assert.ok(line('Fun money') === '$40.00 to target this check · $80.00 this month' && line('Groceries') === '$5.33/day for 26 days · ✓ this check · $200.00 more this month', line('Groceries'));
  assert.ok(line('Rent') === '$23.07/day for 26 days · $500.00 to target' && line('Phone') === '$55.00 to target', 'bill categories are not split');
  await show(await setup());
  assert.ok(line('Fuel') === '$0.65/day for 26 days · $80.00 to target' && line('Groceries') === '$5.33/day for 26 days · $200.00 to target');
});

test('the Payday card: the switch, what it does this month, and that it writes the synced setting', async () => {
  let d = await setup();
  await show(d, PayCard);
  assert.ok(screenText().includes('Spread monthly targets across my paychecks') && screenText().includes('Off: every target asks for its whole month at once. The Budget tab shows one "Below target" list ($1,072.00 needed).'), screenText());
  const box = find(n => n.localName === 'input' && (n.type === 'checkbox' || n.attributes.type === 'checkbox'), 'the switch');
  assert.ok(!box.checked && box.attributes.checked == null, 'off by default');
  await act(() => fire(box, 'change', { target: { checked: true } })); await act(() => pause());
  d = await load();
  assert.ok(d.prefs['pay:split'] === '1' && toasts.pop() === 'Monthly targets now ask for a share each paycheck');
  await show(d, PayCard);
  assert.ok(screenText().includes('January has 2 paydays (Fri, Jan 1 and Fri, Jan 15), so each monthly target is asked for in 2 equal shares (half each), one for each payday. Categories with a scheduled bill are not spread: they ask for the bill in full by its date.'), screenText());
  await show(await setup({ pay: null }), PayCard);
  assert.ok(!screenText().includes('Spread monthly targets'), 'no schedule: no switch to turn');
});

test('"You\'re ahead": offered when every target is funded before the month\'s last payday; never switches by itself', async () => {
  const full = Object.fromEntries(CATS.filter(c => c[3]).map(c => [c[0], c[3]]));
  let d = await setup({ split: true, assigned: full, income: 215648 });
  await show(d);
  const card = () => all(root).find(n => hasCls(n, 'ahead'));
  assert.ok(card() && text(card()).startsWith("You're aheadEvery target for January is funded, and the Fri, Jan 15 paycheck hasn't arrived yet."), text(card() || root).slice(0, 200));
  assert.ok(d.prefs['pay:split'] === '1', 'showing it changes nothing');
  await click(button('Keep a share per paycheck'));
  d = await again();
  assert.ok(d.prefs['pay:split'] === '1' && d.prefs['pay:ahead'] === '1' && !card(), 'kept, and not offered again');
  d = await setup({ split: true, assigned: full, income: 215648 });
  await show(d);
  await click(button('Fund whole months'));
  d = await again();
  assert.ok(d.prefs['pay:split'] === '0' && !card() && toasts.pop() === 'Targets now ask for the whole month. Change it back any time under Forecast › Payday.');
});

// ---- Fix pass: loan payments and unchecked bills (B1), help (B2), ahead (B3), shares and paydays (M1-M3), small ones ----
const needCards = () => byCls('needs');
const cardHead = c => text(c.childNodes[0]);
const needRows = c => all(c).filter(n => hasCls(n, 'needrow')).map(text).map(noIcons);
const fundAllBtn = () => find(n => n.localName === 'button' && hasCls(n, 'fundall'), 'Fund all');
const LOANCATS = [...CATS.slice(0, 9), ['carloan', 'Car loan', 'Bills', 30000], CATS[9]];
const sched = (id, category_id, amount, next_date, extra = {}) => ({ id, account_id: 'chk', payee: id, category_id, amount: -amount, next_date, frequency: 'monthly', ...extra });

test('B1: a scheduled loan payment is listed and funded; a bill with no category is named as not checked, with the list and without', async () => {
  // Car loan $300.00 due Jan 10 (a transfer to the loan, paid from its category, which holds $0.00); Gym $42.00 due
  // Jan 9 with no category; Electric $95.00 due Jan 12, funded. Today Jan 6, payday Jan 15.
  const scheduled = [sched('s-loan', 'carloan', 30000, '2027-01-10', { transfer_to: 'loan', payee: 'Transfer' }), sched('Gym', null, 4200, '2027-01-09'), sched('s-elec', 'elec', 9500, '2027-01-12')];
  let d = await setup({ cats: LOANCATS, scheduled, assigned: { ...ASSIGNED, elec: 9500, rent: 50000 } });
  await show(d);
  assert.ok(text(payTile()) === 'Before payday$300.001 bill', text(payTile()));
  await click(payTile());
  const rows = byCls('frow2').map(text).map(noIcons);
  assert.ok(rows.join(' | ') === 'Car loanDue Sun, Jan 10 · $300.00 bill$0.00 set aside · needs $300.00Fund $300.00', rows.join(' | '));
  const NOTE = "1 scheduled bill that isn't in a budget category ($42.00) is also due on or before Fri, Jan 15. It isn't checked here: Forecast shows whether the account can pay it.";
  assert.ok(byCls('unchecked').length === 1 && text(byCls('unchecked')[0]) === NOTE && moneyHidden(byCls('unchecked')[0]), text(byCls('unchecked')[0] || root).slice(0, 300));
  await click(fundAllBtn());
  d = await again();
  assert.ok(toasts.pop() === 'Funded $300.00 before payday: Car loan $300.00' && text(payTile()) === 'Before payday✓ $0.00');
  // Quiet: only what was checked is claimed, and the Gym bill is still named.
  assert.ok(text(byCls('fempty')[0]) === '✓Nothing to fund before paydayEvery scheduled bill in a budget category due on or before Fri, Jan 15, your next payday, has its money set aside.Show all categories', text(byCls('fempty')[0]));
  assert.ok(byCls('unchecked').length === 1 && text(byCls('unchecked')[0]) === NOTE);
  assert.ok(!screenText().includes('Every scheduled bill due'), 'never "every scheduled bill" without "with a category"');
});

test('B1: no bill in a budget category in the window, two without one and one in Card payoff: each said exactly', async () => {
  const scheduled = [sched('Gym', null, 4200, '2027-01-07', { frequency: 'weekly' }), sched('Card fee', 'pay', 9900, '2027-01-08'),
    { id: 'cardpay', account_id: 'chk', transfer_to: 'visa', payee: 'Transfer', category_id: null, amount: -20000, next_date: '2027-01-10', frequency: 'monthly' }];
  await show(await setup({ scheduled }));
  assert.ok(text(payTile()) === 'Before payday✓ $0.00');
  await click(payTile());
  assert.ok(text(byCls('fempty')[0]) === '✓Nothing to fund before paydayNo scheduled bill in a budget category other than Card payoff is due on or before Fri, Jan 15, your next payday.Show all categories', text(byCls('fempty')[0]));
  const notes = byCls('unchecked').map(text);
  // Gym on Jan 7 and Jan 14: $84.00. The $200.00 card payment (a transfer with no category) is not a bill and is not counted.
  assert.ok(notes.join(' | ') === "2 scheduled bills that aren't in a budget category ($84.00) are also due on or before Fri, Jan 15. They aren't checked here: Forecast shows whether the account can pay them. | 1 scheduled bill in Card payoff ($99.00) is also due on or before Fri, Jan 15. It isn't checked here: that category is paid down, not filled.", notes.join(' | '));
  assert.ok(byCls('unchecked').every(moneyHidden) && byCls('paidhint').length === 0);
});

test('B2: Help says what the two lists add up to, when a paid bill stops being counted, and numbers shares', async () => {
  const body = async k => { await act(() => render(null, root)); await act(() => render(h('div', null, HELP[k].body), root)); return screenText(); };
  const split = await body('paysplit');
  assert.ok(split.includes("The two lists add up to the whole month's Below target total, plus whatever that total does not count: a bill that needs more than its category's target still asks for (or that has no target), the extra a category needs while its Assigned is below $0.00, and money for a bill due next month that next month's money doesn't cover (it is assigned in that month, so this month's Below target never counts it)."), split);
  assert.ok(!split.includes("the two add up to the whole month's Below target total.") && split.includes('share 1 of 2 and share 2 of 2') && split.includes('Before the month\'s first payday, share 1 is already asked for, ahead of that payday, so the month starts funded'));
  const bp = await body('beforepayday');
  assert.ok(bp.includes('A bill you already paid stops being counted when its scheduled entry moves on: when the entry is posted, when you enter the payment and confirm it is that bill, or when you skip the entry. If you entered the payment yourself and the bill still shows here, skip its scheduled entry or move its next date (Scheduled).'), bp);
  assert.ok(!bp.includes('A bill you already posted or entered as paid is not counted again') && bp.includes('a scheduled loan payment paid from a category is one of them') && bp.includes('A bill that isn\'t in a budget category is not checked'));
  for (const k of ['paysplit', 'beforepayday', 'payday']) assert.ok(!/check \d of \d|earliest checks/i.test(await body(k)), k);
});

test('B3: "You\'re ahead" stays away while Groceries is overspent or Ready to assign is below $0.00', async () => {
  const full = Object.fromEntries(CATS.filter(c => c[3]).map(c => [c[0], c[3]]));
  const card = () => all(root).find(n => hasCls(n, 'ahead'));
  await show(await setup({ split: true, assigned: full, income: 215648 }));
  assert.ok(card(), 'the plain case shows it');
  // Repro A: Groceries overspent by $599.00 (its $400.00 assigned, $61.38 + $937.62 spent).
  let d = await setup({ split: true, assigned: full, income: 215648 + 93762, txs: [{ id: 'big', account_id: 'chk', amount: -93762, date: '2027-01-05', category_id: 'groc', payee: 'Green Basket Market' }] });
  await show(d);
  assert.ok(monthView(d, M).groups.flatMap(g => g.rows).find(r => r.id === 'groc').available === -59900 && rta(d) >= 0);
  assert.ok(!card() && !screenText().includes("You're ahead"), 'overspent: not ahead');
  // Repro B: Ready to assign -$795.00.
  d = await setup({ split: true, assigned: full, income: 215648 - 79500 - 0 });
  await show(d);
  assert.ok(rta(d) < 0 && !card() && !screenText().includes("You're ahead"), 'Ready to assign ' + rta(d));
});

test('M1: a share whose Assigned and Available are below $0.00: the row asks for what one tap adds, says why, and is gone after it', async () => {
  const tx = [{ id: 'f', account_id: 'chk', amount: -3000, date: '2027-01-05', category_id: 'fun', payee: 'Cinema' }];
  let d = await setup({ split: true, view: 'needs', assigned: { ...ASSIGNED, fun: -5000 }, txs: tx });
  await show(d);
  const fun = () => needRows(needCards()[0]).find(r => r.startsWith('Fun money'));
  assert.ok(fun() === 'Fun moneyEverydayShare 1 of 2: $0.00 of $40.00 · needs $90.00$50.00 of it because Assigned is -$50.00+$90.00', fun());
  assert.ok(screenText().includes("$322.00 from this paycheck + $800.00 later = $1,122.00: the $1,072.00 below target this month, plus $50.00 that Below target doesn't count, because Assigned is below zero (Fun money $50.00)."), text(needCards()[1]).slice(-300));
  assert.ok(needCards().every(moneyHidden));
  await click(button('Add $90.00 to Fun money'));
  d = await again();
  assert.ok(toasts.pop() === 'Fun money +$90.00 · share 1 of 2 funded' && !fun(), 'one tap: the row is gone');
  assert.ok(needRows(needCards()[1]).some(r => r === 'Fun moneyEveryday$40.00 · share 2 of 2 · Fri, Jan 15waits for payday') && screenText().includes('$232.00 from this paycheck + $800.00 later = $1,032.00 below target this month.'), 'what waits has not moved');
  // The tile's list says the same of the row, and Fund all leaves the tile quiet.
  d = await setup({ split: true, assigned: { ...ASSIGNED, fun: -5000 }, txs: tx, income: 150000 });
  await show(d);
  await click(payTile());
  const row = byCls('frow2').map(text).map(noIcons).find(r => r.startsWith('Fun money'));
  assert.ok(row === 'Fun moneyShare 1 of 2 of its $80.00 monthly target$0.00 of $40.00 · needs $90.00$50.00 of it because Assigned is -$50.00Fund $90.00', row);
  await click(fundAllBtn());
  d = await again();
  assert.ok(text(payTile()) === 'Before payday✓ $0.00' && byCls('frow2').length === 0, text(payTile()));
});

const BIWEEK = [{ id: 'p', name: '', freq: 'biweekly', start: '2026-12-25', weekend: 'before' }];   // Fri Dec 25, Jan 8, Jan 22, Feb 5
test('M2: Jan 3, Jan 8, Jan 10 and Jan 22 with paydays Jan 8 and Jan 22: a share is numbered, and each sentence names one payday', async () => {
  const at = async day => { await show(await setup({ pay: BIWEEK, split: true, view: 'needs', day, scheduled: [], assigned: {}, income: 300000 })); return needCards(); };
  // Jan 3: before January's first payday. "This paycheck" is the last one, Dec 25; share 1 is asked ahead of Jan 8.
  let c = await at(3);
  assert.ok(cardHead(c[0]) === 'From this paycheck · paid Fri, Dec 25 $1,036.00 needed', cardHead(c[0]));
  assert.ok(text(c[0]).includes("January has 2 paydays (Fri, Jan 8 and Fri, Jan 22): a monthly target with no scheduled bill is asked for in 2 equal shares, one for each payday. January's first share is asked for now, ahead of its first payday (Fri, Jan 8), so the month starts funded. Scheduled bills in a budget category that are due on or before Fri, Jan 8, your next payday, are asked for in full."), text(c[0]).slice(-420));
  assert.ok(needRows(c[0])[0] === 'RentBillsShare 1 of 2: $0.00 of $550.00 · needs $550.00+$550.00', needRows(c[0])[0]);
  // What waits is share 2, at the Jan 22 payday: not "the next paycheck" (that is Jan 8), and it does not "move up on Jan 8".
  assert.ok(cardHead(c[1]) === 'From later paychecks · next Fri, Jan 8$1,036.00', cardHead(c[1]));
  assert.ok(needRows(c[1])[0] === 'RentBills$550.00 · share 2 of 2 · Fri, Jan 22waits for payday' && text(c[1]).includes('Nothing to do here yet. Each share moves up at its payday.') && !text(c[1]).includes('this list moves up'));
  assert.ok(!/check \d of \d/i.test(screenText()) && !screenText().includes('this is check'));
  // Jan 8, the payday itself: still share 1, now said to be today's payday's; the next one is "the payday after this one".
  c = await at(8);
  assert.ok(cardHead(c[0]) === 'From this paycheck · paid Fri, Jan 8 $1,036.00 needed', cardHead(c[0]));
  assert.ok(text(c[0]).includes("This is share 1 of 2, for today's payday (Fri, Jan 8). Scheduled bills in a budget category that are due on or before Fri, Jan 22, the payday after this one, are asked for in full."), text(c[0]).slice(-300));
  assert.ok(cardHead(c[1]) === 'From the paycheck after this one · Fri, Jan 22$1,036.00' && text(c[1]).includes('Nothing to do here yet. On Jan 22 this list moves up.'), cardHead(c[1]));
  assert.ok(!screenText().includes('your next payday') && !screenText().includes('asked for now, ahead'));
  // Jan 10: share 1 belongs to the Jan 8 payday; Jan 22 is the next payday again.
  c = await at(10);
  assert.ok(text(c[0]).includes('This is share 1 of 2, for the Fri, Jan 8 payday. Scheduled bills in a budget category that are due on or before Fri, Jan 22, your next payday, are asked for in full.'));
  assert.ok(cardHead(c[1]) === 'From the next paycheck · Fri, Jan 22$1,036.00');
  // Jan 22: share 2 of 2, and nothing waits.
  c = await at(22);
  assert.ok(c.length === 1 && cardHead(c[0]) === 'From this paycheck · paid Fri, Jan 22 $2,072.00 needed', cardHead(c[0]));
  assert.ok(needRows(c[0])[0] === 'RentBillsShare 2 of 2: $0.00 of $1,100.00 · needs $1,100.00+$1,100.00' && text(c[0]).includes("This is share 2 of 2, for today's payday (Fri, Jan 22). Scheduled bills in a budget category that are due on or before Fri, Feb 5, the payday after this one, are asked for in full."), text(c[0]).slice(-300));
});

test('M3: on a payday (Jan 15) the tile list and Needs say "Today is payday" and name Feb 1 as the payday after this one, as the Payday card does', async () => {
  let d = await setup({ day: 15, income: 200000 });
  await show(d, PayCard);
  assert.ok(screenText().includes('Next Fri, Jan 15, then Mon, Feb 1'), 'the Payday card: ' + screenText().slice(0, 200));
  await show(d);
  await click(payTile());
  const head = text(byCls('fhead')[0]);
  assert.ok(head.includes('4 bills to fund before payday') && head.includes('Today is payday. Due on or before Mon, Feb 1, the payday after this one, and not fully funded. Earliest first.'), head);
  assert.ok(!screenText().includes('your next payday'), 'Feb 1 is never called the next payday on Jan 15');
  // The bills of Jan 12, 13 and 14 were not posted: they count as due today, and the rows say since when they are overdue.
  const m3rows = byCls('frow2').map(text).map(noIcons);
  assert.ok(m3rows[0] === 'Car insuranceOverdue since Wed, Jan 13 · $112.00 bill$0.00 set aside · needs $112.00Fund $112.00' && m3rows[3] === 'RentDue Mon, Feb 1 · $1,100.00 bill$600.00 set aside in February · needs $500.00Fund puts $500.00 into February, the month the bill is due.Fund $500.00', m3rows.join(' | '));
  assert.ok(!screenText().includes('Due Fri, Jan 15'), 'an overdue bill is not said to be due today');
  await click(fundAllBtn());
  d = await again();
  assert.ok(text(byCls('fempty')[0]) === '✓Nothing to fund before paydayToday is payday. Every scheduled bill in a budget category due on or before Mon, Feb 1, the payday after this one, has its money set aside. A bill due in February is checked against the money its category has in February.Show all categories', text(byCls('fempty')[0]));
  // Needs, switch on.
  d = await setup({ day: 15, split: true, view: 'needs' });
  await show(d);
  const c = needCards();
  assert.ok(cardHead(c[0]).startsWith('From this paycheck · paid Fri, Jan 15 '), cardHead(c[0]));
  assert.ok(needRows(c[0])[0] === 'Car insuranceBills$0.00 set aside of $112.00 · needs $112.00Bill overdue since Wed, Jan 13 · full amount+$112.00', needRows(c[0])[0]);
  assert.ok(text(c[0]).includes("This is share 2 of 2, for today's payday (Fri, Jan 15). Scheduled bills in a budget category that are due on or before Mon, Feb 1, the payday after this one, are asked for in full."), text(c[0]).slice(-300));
  assert.ok(!screenText().includes('your next payday') && !screenText().includes('From the next paycheck'));
  // Rent's Feb 1 bill is asked for in February; the $500.00 January's target still asks for waits, and says why no bill needs it.
  assert.ok(needRows(c[0]).find(r => r.startsWith('Rent')) === 'RentBills$600.00 set aside in February of $1,100.00 · needs $500.00Bill Mon, Feb 1 · full amount$310.00 goes into February+$310.00', needRows(c[0]).find(r => r.startsWith('Rent')));   // Ready to assign has $310.00: the + funds what it can
  assert.ok(needRows(c[1]).find(r => r.startsWith('Rent')) === "RentBills$500.00 · January's target, not needed for a bill: what its bills still need is assigned in February. Assigning it in January instead would cover that bill too (what January doesn't use carries into February), so the $500.00 asked for above would no longer be neededcan wait", needRows(c[1]).find(r => r.startsWith('Rent')));
  await click(payTile());
  assert.ok(text(byCls('fhead')[0]).includes('Today is payday. Bills due on or before Mon, Feb 1, the payday after this one, that are not fully funded, earliest first. Then what your targets ask for from this paycheck.'), text(byCls('fhead')[0]));
});

test('L2, L4, L5: what waits is only said to move up when all of it does; the sum line and an overspent bill row in plain words', async () => {
  // Internet: target $60.00, nothing assigned, a $25.00 bill on Jan 22 (after payday): $60.00 waits and only part of it is a bill's.
  const bills = BILLS.map(([c, amount, next_date]) => sched('s-' + c, c, c === 'net' ? 2500 : amount, next_date, { payee: c }));
  // Electric: $50.00 assigned, $70.00 spent: $20.00 overspent with a $95.00 bill.
  const tx = [{ id: 'o', account_id: 'chk', amount: -7000, date: '2027-01-03', category_id: 'elec', payee: 'Power Co' }];
  await show(await setup({ split: true, view: 'needs', scheduled: bills, assigned: { ...ASSIGNED, net: 0 }, txs: tx }));
  let c = needCards();
  assert.ok(needRows(c[0])[0] === 'ElectricBills$20.00 overspent · bill $95.00 · needs $115.00Bill Tue, Jan 12 · full amount+$115.00', needRows(c[0])[0]);
  assert.ok(cardHead(c[1]) === 'From later paychecks · next Fri, Jan 15$860.00', cardHead(c[1]));
  assert.ok(text(c[1]).includes('Nothing to do here yet. Each share moves up at its payday; the bill money is not needed by a bill due on or before Fri, Jan 15.') && !text(c[1]).includes('this list moves up'), text(c[1]).slice(-400));
  assert.ok(text(c[1]).includes("$342.00 from this paycheck + $860.00 later = $1,202.00: the $1,132.00 below target this month, plus $70.00 for bills and overspending that targets don't cover (Electric $70.00)."), text(c[1]).slice(-300));
  assert.ok(!screenText().includes('no target asks for') && !screenText().includes('overspent of'));
  // Jan 20: the next payday is Feb 1, in another month. Only bill money waits, and nothing is said to move up.
  await show(await setup({ split: true, view: 'needs', day: 20, scheduled: bills, assigned: { ...ASSIGNED, net: 0 }, income: 300000 }));
  c = needCards();
  const net = needRows(c[1]).find(r => r.startsWith('Internet'));
  assert.ok(cardHead(c[1]).startsWith('From later paychecks · next Mon, Feb 1') && net === 'InternetBills$35.00 · no bill due by Mon, Feb 1 needs it (next bill Mon, Feb 22)can wait', cardHead(c[1]) + ' / ' + net);
  assert.ok(text(c[1]).includes('Nothing to do here yet: no bill due on or before Mon, Feb 1 needs this money.') && !text(c[1]).includes('moves up'));
});

test('L6: two activations in the same instant fund once; a tap before the page has redrawn does nothing', async () => {
  let d = await setup();
  await show(d);
  await click(payTile());
  // N8: no pause here. A handler returns the promise of its whole run (the question, the writes, the toast),
  // so each activation is awaited itself: the writes are done when tap() and twice() return, however busy the machine is.
  const tap = async (n, times = 1) => { await act(async () => { await Promise.all(Array.from({ length: times }, () => fire(n, 'click'))); }); };
  const twice = n => tap(n, 2);
  const before = await store.db.history.count();
  await twice(button('Fund Electric: $45.00'));
  assert.ok(toasts.length === 1 && toasts[0] === 'Electric +$45.00' && (await store.db.history.count()) === before + 1, 'one write, one toast: ' + toasts.join(' / '));
  // The page still shows the old figures (no redraw yet): another row's Fund, and Fund all, do nothing.
  await tap(button('Fund Phone: $55.00'));
  await tap(fundAllBtn());
  assert.ok(toasts.length === 1 && (await store.db.history.count()) === before + 1 && rta(await load()) === 26500);
  d = await again();
  await twice(fundAllBtn());
  d = await again();
  assert.ok(rta(d) === 9800 && toasts.length === 2 && toasts[1] === 'Funded $167.00 before payday: Car insurance $112.00, Phone $55.00', 'Fund all, once: ' + toasts.join(' / '));
  const hist = (await store.db.history.toArray()).slice(before + 1);
  assert.ok(hist.length === 2 && new Set(hist.map(x => x.batch)).size === 1);
  // Needs (switch on): a row's + twice, and the Fill chip twice (one question, one fill).
  d = await setup({ split: true, view: 'needs' });
  await show(d);
  await twice(button('Add $20.00 to Fuel'));
  d = await again();
  assert.ok(rta(d) === 29000 && toasts.length === 1, 'Fuel +$20.00 once');
  answer = true;
  await twice(find(n => n.localName === 'button' && hasCls(n, 'chip') && /^Fill this check/.test(text(n)), 'the Fill chip'));
  d = await again();
  assert.ok(asked.length === 1 && rta(d) === 29000 - 25200 && text(payTile()) === 'Before payday✓ $0.00', `asked ${asked.length}, Ready to assign ${rta(d)}`);
  answer = false;
});

test('a closed month: the list is shown, nothing in it can be funded, and no Fill chip', async () => {
  let d = await setup({ prefs: { closed_through: M } });
  await show(d);
  await click(payTile());
  assert.ok(screenText().includes('January 2027 is closedAssignments are locked, so nothing here can be funded. Reopen it under Settings › Budget rules if you need to.'), screenText().slice(0, 600));
  assert.ok(isOff(fundAllBtn()) && all(root).filter(n => hasCls(n, 'fundbtn')).length === 3 && all(root).filter(n => hasCls(n, 'fundbtn')).every(isOff));
  const head = text(byCls('fhead')[0]);
  assert.ok(head.includes('Fund all · $212.00January 2027 is closed, so nothing can be funded.') && !head.includes('after funding these'), head);
  d = await setup({ split: true, view: 'needs', prefs: { closed_through: M } });
  await show(d);
  assert.ok(all(root).filter(n => hasCls(n, 'needfund')).length === 5 && all(root).filter(n => hasCls(n, 'needfund')).every(isOff));
  assert.ok(!all(root).some(n => n.localName === 'button' && hasCls(n, 'chip') && /^Fill/.test(text(n))), 'no Fill chip in a closed month');
  assert.ok(rta(await load()) === 31000);
});

test('turning the switch on again clears the answered "You\'re ahead" offer, so it can be made again', async () => {
  const full = Object.fromEntries(CATS.filter(c => c[3]).map(c => [c[0], c[3]]));
  let d = await setup({ assigned: full, income: 215648, prefs: { 'pay:ahead': '1' } });
  assert.ok(d.prefs['pay:ahead'] === '1' && d.prefs['pay:split'] !== '1');
  await show(d, PayCard);
  const box = find(n => n.localName === 'input' && (n.type === 'checkbox' || n.attributes.type === 'checkbox'), 'the switch');
  await act(() => fire(box, 'change', { target: { checked: true } })); await act(() => pause());
  d = await load();
  assert.ok(d.prefs['pay:split'] === '1' && d.prefs['pay:ahead'] === '0', `split ${d.prefs['pay:split']}, ahead ${d.prefs['pay:ahead']}`);
  await show(d);
  assert.ok(all(root).some(n => hasCls(n, 'ahead')), 'offered again');
  // Turning it off leaves the answer alone.
  d = await setup({ split: true, prefs: { 'pay:ahead': '1' } });
  await show(d, PayCard);
  await act(() => fire(find(n => n.localName === 'input' && (n.type === 'checkbox' || n.attributes.type === 'checkbox'), 'the switch'), 'change', { target: { checked: false } })); await act(() => pause());
  d = await load();
  assert.ok(d.prefs['pay:split'] === '0' && d.prefs['pay:ahead'] === '1');
});

test('the dialog card: the third answer (alt) resolves "alt", the note is drawn under the message, amounts blur', async () => {
  const got = [];
  const dlg = { title: 'Fill this check', message: 'Assign $272.00 to 5 categories for this paycheck?', ok: 'Fill', cancel: 'Cancel', note: 'Can wait for a later paycheck: $800.00 (Rent, Groceries).', alt: 'Whole month instead · $1,072.00' };
  await act(() => render(null, root)); await act(() => render(h(DialogCard, { d: dlg, done: a => got.push(a) }), root));
  const btns = () => all(root).filter(n => n.localName === 'button');
  assert.ok(btns().map(text).join(' | ') === 'Whole month instead · $1,072.00 | Cancel | Fill' && hasCls(btns()[0], 'dalt'), btns().map(text).join(' | '));
  assert.ok(screenText().includes('Can wait for a later paycheck: $800.00 (Rent, Groceries).') && moneyHidden(root));
  for (const b of btns()) await click(b);
  assert.ok(got.length === 3 && got[0] === 'alt' && got[1] === false && got[2] === true, got.map(String).join());
  // Without alt: the two-button card, as every other question.
  await act(() => render(null, root)); await act(() => render(h(DialogCard, { d: { message: 'Sure?', ok: 'OK', cancel: 'Cancel' }, done() {} }), root));
  assert.ok(btns().map(text).join(' | ') === 'Cancel | OK' && !all(root).some(n => hasCls(n, 'dalt') || hasCls(n, 'stack')));
  // ask() itself, through a host that draws the real card: tapping the link resolves 'alt'.
  dialog.setDialogHost(q => { render(h(DialogCard, { d: q, done: q.resolve }), root); });
  try {
    await act(() => render(null, root));
    let res; let p;
    await act(() => { p = dialog.ask('Assign $272.00?', { title: 'Fill this check', ok: 'Fill', alt: 'Whole month instead · $1,072.00' }).then(v => { res = v; }); });
    await click(find(n => n.localName === 'button' && hasCls(n, 'dalt'), 'the alt link'));
    await p;
    assert.ok(res === 'alt');
  } finally { dialog.setDialogHost(q => { asked.push(q); q.resolve(typeof answer === 'function' ? answer(q) : answer); }); }
});

test('switch off: the Budget screen reads exactly as the previous release, the fourth tile aside', { skip: !OldBudget && 'set PF_BASE to a copy of the previous release\'s src/ (with node_modules beside it) to compare' }, async () => {
  for (const view of ['groups', 'needs', 'remaining', 'spent']) for (const pay of [SEMI, null]) {
    const d = await setup({ view, pay });
    await show(d, OldBudget);
    const old = screenText();
    await show(d);
    const tile = text(payTile()), now = screenText();
    assert.ok(now.replace(tile, '') === old, `${view}${pay ? '' : ', no schedule'}: differs from the previous release at ${[...now.replace(tile, '')].findIndex((c, i) => c !== old[i])}`);
    assert.ok(old.length > 300);
  }
});

// ---- QA round 2: N1 (what moves up), N2 and N6 (the Fill chip), N3 (overdue dates), N5 (bills not in a budget category) ----
test('N1: an overspent category whose only bill is months away is not said to move up at the next payday', async () => {
  // Electric: target $90.00, nothing assigned, $100.00 spent (Available -$100.00); its only bill is due Mar 1.
  const cats = [['elec', 'Electric', 'Bills', 9000], ['pay', 'Card payoff', 'Cards', 0]];
  const tx = [{ id: 'o', account_id: 'chk', amount: -10000, date: '2027-01-03', category_id: 'elec', payee: 'Power Co' }];
  await show(await setup({ split: true, view: 'needs', cats, assigned: {}, txs: tx, scheduled: [sched('s-elec', 'elec', 9000, '2027-03-01')] }));
  let c = needCards();
  assert.ok(c.length === 2 && cardHead(c[1]) === 'From later paychecks · next Fri, Jan 15$90.00', cardHead(c[1] || c[0]));
  assert.ok(needRows(c[1]).join(' | ') === 'ElectricBills$90.00 · no bill due by Fri, Jan 15 needs it (next bill Mon, Mar 1)can wait', needRows(c[1]).join(' | '));
  assert.ok(text(c[1]).includes('Nothing to do here yet: no bill due on or before Fri, Jan 15 needs this money.') && !screenText().includes('moves up') && !screenText().includes('From the next paycheck'));
  // On Jan 15 it is as the card said: still nothing asked for now, the same $90.00 waiting.
  await show(await setup({ split: true, view: 'needs', day: 15, cats, assigned: {}, txs: tx, scheduled: [sched('s-elec', 'elec', 9000, '2027-03-01')] }));
  c = needCards();
  assert.ok(cardHead(c[0]).endsWith('$0.00 needed') && needRows(c[0]).length === 0 && needRows(c[1]).length === 1 && needRows(c[1])[0].startsWith('ElectricBills$90.00 · no bill due by Mon, Feb 1 needs it'), needRows(c[1]).join(' | '));
  // With the bill due Jan 20 instead (after Jan 15, before Feb 1) all of it is asked for on Jan 15, and the card says so.
  await show(await setup({ split: true, view: 'needs', cats, assigned: {}, txs: tx, scheduled: [sched('s-elec', 'elec', 9000, '2027-01-20')] }));
  c = needCards();
  assert.ok(cardHead(c[1]) === 'From the next paycheck · Fri, Jan 15$90.00' && text(c[1]).includes('Nothing to do here yet. On Jan 15 this list moves up.'), cardHead(c[1]));
  await show(await setup({ split: true, view: 'needs', day: 15, cats, assigned: {}, txs: tx, scheduled: [sched('s-elec', 'elec', 9000, '2027-01-20')] }));
  c = needCards();
  assert.ok(c.length === 1 && needRows(c[0]).join(' | ') === 'ElectricBills$100.00 overspent · bill $90.00 · needs $190.00Bill Wed, Jan 20 · full amount+$190.00', needRows(c[0]).join(' | '));
});

test('N3: several overdue bills in one category: oldest first, apart from the ones still to come', async () => {
  // Groceries has a weekly $30.00 delivery bill last posted before Dec 28: on Jan 15 four are overdue, three more are due by Feb 1.
  const cats = [['groc', 'Groceries', 'Everyday', 0], ['pay', 'Card payoff', 'Cards', 0]];
  const scheduled = [sched('s-box', 'groc', 3000, '2026-12-28', { frequency: 'weekly' }), sched('s-big', 'groc', 5000, '2027-01-12', { frequency: 'yearly' })];
  await show(await setup({ day: 15, cats, assigned: {}, scheduled }));
  await click(payTile());
  const row = byCls('frow2').map(text).map(noIcons)[0];
  assert.ok(row.startsWith('GroceriesOverdue since Mon, Dec 28 (also Mon, Jan 4, Mon, Jan 11 and Tue, Jan 12), then due Mon, Jan 18 and Mon, Jan 25 · $200.00 in 6 bills$61.38 overspent · needs $261.38Due Mon, Feb 1 · $30.00 bill$0.00 set aside in February after its earlier bills · needs $30.00Fund puts $261.38 into January and $30.00 into February, each in the month its bills are due.Fund $291.38'), row);
});

test('N5: a bill whose category was deleted is counted as not in a budget category, and said so', async () => {
  const scheduled = [sched('Old club', 'gone', 1500, '2027-01-08'), sched('Gym', null, 4200, '2027-01-09')];
  await show(await setup({ scheduled }));
  await click(payTile());
  const notes = byCls('unchecked').map(text);
  assert.ok(notes.join(' | ') === "2 scheduled bills that aren't in a budget category ($57.00) are also due on or before Fri, Jan 15. They aren't checked here: Forecast shows whether the account can pay them.", notes.join(' | '));
  assert.ok(!screenText().includes('with no category'));
});

test('N6, N2: before the first payday the chip and its dialog are named as the list is headed; the Fill chip can wrap', async () => {
  // A pay schedule that starts on Fri, Jan 8: on Jan 6 no payday has arrived yet.
  const pay = [{ id: 'p', name: '', freq: 'biweekly', start: '2027-01-08', weekend: 'before' }];
  let d = await setup({ pay, split: true, view: 'needs' });
  await show(d);
  const chip = () => find(n => n.localName === 'button' && hasCls(n, 'chip') && /^Fill/.test(text(n)), 'the Fill chip');
  assert.ok(cardHead(needCards()[0]).startsWith('To fund now · before your first payday'), cardHead(needCards()[0]));
  // Nothing is due by Jan 8; the first shares of Fun money ($40.00) and Fuel ($20.00) are asked for.
  const total = '$60.00';
  assert.ok(text(payTile()) === 'Before payday$60.002 to fund', text(payTile()));
  assert.ok(text(chip()) === `Fill what's needed now · ${total}` && !screenText().includes('this check') && !screenText().includes('this paycheck'), text(chip()) + ' / ' + text(payTile()) + ' / ' + (screenText().match(/.{60}this (pay)?check.{40}/) || [''])[0]);
  answer = true; await click(chip());
  assert.ok(asked.length === 1 && asked[0].title === "Fill what's needed now" && asked[0].message.startsWith(`Assign ${total} to `) && asked[0].message.includes(' now?'), asked[0].title + ' / ' + asked[0].message.slice(0, 60));
  answer = false;
  assert.ok((await store.db.history.toArray()).filter(x => x.label).map(x => x.label).join() === "Fill what's needed now", 'the Undo entry has the same name');
  // With a payday behind us it is "Fill this check", then "Fill the whole month" (see the switch-on test above).
  d = await setup({ split: true, view: 'needs' });
  await show(d);
  assert.ok(text(chip()) === 'Fill this check · $272.00' && hasCls(chip(), 'fillchip') && moneyHidden(chip()));
  // N2: these chips wrap instead of running off the screen at large text, and the amount stays in one piece.
  // Other chips keep the one-line rule.
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../src/app.css', import.meta.url), 'utf8');
  const rule = sel => (css.match(new RegExp('^' + sel.replace(/[.]/g, '\\.') + ' \\{([^}]*)\\}', 'm')) || [])[1] || '';
  assert.ok(/white-space: normal/.test(rule('.chip.fillchip')) && /max-width: 100%/.test(rule('.chip.fillchip')) && /white-space: nowrap/.test(rule('.chip.fillchip .money')), rule('.chip.fillchip'));
  assert.ok(/white-space: nowrap/.test(rule('.chip')), 'other chips are as they were');
  assert.ok(!/\.fnote\.(unchecked|paidhint)[^{]*\{[^}]*text-align/.test(css), 'the notes under the list are centred like "Not listed"');
});

test('fix pass 3: an overspent bill category in the "Not listed" note, the sum line, the rows and the Fill dialog', async () => {
  // Electric: target $90.00, nothing assigned, $100.00 overspent, one $90.00 bill on Jan 20. Groceries: a plain target.
  const cats = [['elec', 'Electric', 'Bills', 9000], ['groc', 'Groceries', 'Everyday', 40000], ['pay', 'Card payoff', 'Cards', 0]];
  const o = { split: true, cats, assigned: { groc: 40000 }, scheduled: [sched('s-elec', 'elec', 9000, '2027-01-20', { payee: 'Power Co' })], txs: [{ id: 'o', account_id: 'chk', amount: -10000, date: '2027-01-03', category_id: 'elec', payee: 'Corner Shop' }] };
  // Jan 6: the bill is after the Jan 15 payday. The note's amount is what Jan 15 asks for, with its two parts.
  await show(await setup(o));
  await click(payTile());
  const note = 'Not listed: Electric needs $190.00 more by Wed, Jan 20: its $90.00 bill and the $100.00 it is overspent. That is after the Fri, Jan 15 payday, so it can wait for that paycheck.';
  const noteEl = byCls('fnote').find(n => text(n).startsWith('Not listed'));
  assert.ok(noteEl && text(noteEl) === note && moneyHidden(noteEl), noteEl && text(noteEl));
  assert.ok(byCls('frow2').length === 0);
  // Jan 15, the same budget: the row asks for that $190.00.
  await show(await setup({ ...o, day: 15 }));
  await click(payTile());
  const rows = byCls('frow2').map(text).map(noIcons);
  assert.ok(rows.join(' | ') === 'ElectricDue Wed, Jan 20 · $90.00 bill$100.00 overspent · needs $190.00Fund $190.00', rows.join(' | '));
  assert.ok(!screenText().includes('Not listed'));
  // Needs: the row, and the sum line's reason is the overspending, not a bill the target doesn't cover.
  await show(await setup({ ...o, day: 15, view: 'needs' }));
  const c = needCards();
  assert.ok(needRows(c[0])[0] === 'ElectricBills$100.00 overspent · bill $90.00 · needs $190.00Bill Wed, Jan 20 · full amount+$190.00', needRows(c[0])[0]);
  assert.ok(screenText().includes("$190.00 from this paycheck + $0.00 later = $190.00: the $90.00 below target this month, plus $100.00 for overspending in a bill's category that targets don't cover (Electric $100.00)."), text(c[c.length - 1]).slice(-300));
  assert.ok(!screenText().includes("for bills that targets don't cover"));
  // Fill this check: the line gives both reasons for its $190.00.
  answer = false; await click(find(n => n.localName === 'button' && hasCls(n, 'chip') && /^Fill/.test(text(n)), 'the Fill chip'));
  assert.ok(asked.length === 1 && asked[0].message.includes('• Electric: +$190.00 (bill Jan 20, and $100.00 overspent)'), asked[0]?.message);
});

test('fix pass 3: a waiting total of three weekly bills is dated from the first to the last', async () => {
  const cats = [['elec', 'Electric', 'Bills', 9000], ['groc', 'Groceries', 'Everyday', 40000], ['pay', 'Card payoff', 'Cards', 0]];
  await show(await setup({ cats, assigned: { groc: 40000 }, scheduled: [sched('s-elec', 'elec', 2500, '2027-01-18', { frequency: 'weekly', payee: 'Power Co' })] }));
  await click(payTile());
  assert.ok(screenText().includes('Not listed: Electric needs $75.00 more for 3 bills from Mon, Jan 18 to Mon, Feb 1. That is after the Fri, Jan 15 payday, so it can wait for that paycheck.'), screenText().slice(-400));
  assert.ok(!screenText().includes('more by Mon, Jan 18'));
});

// ---- A bill dated in next month is checked against next month's money (1.75.15) -------------------------------
// The owner's case, on this file's January clock: paid every other Friday (Jan 22, Feb 5), today Friday Jan 29,
// the page is January. Rent $2,200.00 is due Feb 1 and Car loan $400.00 Feb 4; January's are paid (Available $0.00).
const FEB = '2027-02';
const { fmt: fmtD } = await import('../src/budget.js');
const AHEADCATS = [['rent', 'Rent', 'Bills', 220000], ['carloan', 'Car loan', 'Bills', 40000], ['elec', 'Electric', 'Bills', 0], ['groc', 'Groceries', 'Everyday', 40000], ['pay', 'Card payoff', 'Cards', 0]];
const PAID = [{ id: 'r', account_id: 'chk', amount: -220000, date: '2027-01-01', category_id: 'rent', payee: 'Maple Court' }, { id: 'c', account_id: 'chk', amount: -40000, date: '2027-01-05', category_id: 'carloan', payee: 'Demo Auto Finance' }];
const AHEADBILLS = [sched('s-rent', 'rent', 220000, '2027-02-01', { payee: 'Maple Court' }), sched('s-car', 'carloan', 40000, '2027-02-04', { payee: 'Demo Auto Finance' })];
/** feb: February's Assigned by category (the owner budgets ahead); the rest as setup(). */
async function ahead({ feb = {}, jan = {}, scheduled = AHEADBILLS, txs = [], income = 900000, ...o } = {}) {
  await setup({ pay: BIWEEK, day: 29, cats: AHEADCATS, assigned: { rent: 220000, carloan: 40000, groc: 40000, ...jan }, scheduled, txs: [...PAID, ...txs], income, ...o });
  for (const [id, a] of Object.entries(feb)) await store.assign(id, FEB, a);
  await store.db.history.clear(); await store.db.outbox.clear();
  return load();
}
const febAssigned = (d, id) => monthView(d, FEB).groups.flatMap(g => g.rows).find(r => r.id === id).assigned;

test('next month: Rent and Car loan are due in February and February has their money: the tile is quiet and says how it checked', async () => {
  const d = await ahead({ feb: { rent: 220000, carloan: 70000 } });
  await show(d);
  assert.ok(text(payTile()) === 'Before payday✓ $0.00' && hasCls(payTile(), 'ok'), text(payTile()));
  await click(payTile());
  assert.ok(text(byCls('fempty')[0]) === '✓Nothing to fund before paydayEvery scheduled bill in a budget category due on or before Fri, Feb 5, your next payday, has its money set aside. A bill due in February is checked against the money its category has in February.Show all categories', text(byCls('fempty')[0]));
  assert.ok(byCls('frow2').length === 0 && !screenText().includes('Not listed'));
});

test('next month: February has $150.00 of Car loan\'s $400.00: the row, its Fund into February, the toast, History, and then quiet', async () => {
  let d = await ahead({ feb: { rent: 220000, carloan: 15000 } });
  const before = rta(d);
  await show(d);
  assert.ok(text(payTile()) === 'Before payday$250.001 bill', text(payTile()));
  await click(payTile());
  const head = text(byCls('fhead')[0]);
  assert.ok(head === `1 bill to fund before payday Show allDue on or before Fri, Feb 5, your next payday, and not fully funded. Earliest first. A bill due in February is checked against the money its category has in February, and what it still needs is assigned there.Fund all · $250.00Ready to assign ${fmtD(before)} · after funding these ${fmtD(before - 25000)} · all of it goes into February`, head);
  const rows = byCls('frow2').map(text).map(noIcons);
  assert.ok(rows.join(' | ') === 'Car loanDue Thu, Feb 4 · $400.00 bill$150.00 set aside in February · needs $250.00Fund puts $250.00 into February, the month the bill is due.Fund $250.00', rows.join(' | '));
  assert.ok(byCls('frow2').every(moneyHidden) && moneyHidden(byCls('fhead')[0]), 'every amount blurs with Hide balances');
  const n0 = await store.db.history.count();
  await click(button('Fund Car loan: $250.00 in February'));
  d = await again();
  assert.ok(toasts.pop() === 'Car loan +$250.00 in February');
  assert.ok(rta(d) === before - 25000 && febAssigned(d, 'carloan') === 40000 && monthView(d, M).groups.flatMap(g => g.rows).find(r => r.id === 'carloan').assigned === 40000, 'February\'s Assigned rose by $250.00; January\'s did not move');
  const hist = (await store.db.history.toArray()).slice(n0);
  assert.ok(hist.length === 1 && hist[0].label === 'Funded Car loan before payday in February', hist.map(x => x.label).join());
  assert.ok(text(payTile()) === 'Before payday✓ $0.00' && byCls('frow2').length === 0 && text(byCls('fempty')[0]).includes('has its money set aside. A bill due in February is checked against the money its category has in February.'));
  // Fund all does the same, and its toast and History entry say where.
  d = await ahead({ feb: { rent: 200000, carloan: 15000 } });
  await show(d); await click(payTile());
  assert.ok(text(fundAllBtn()) === 'Fund all · $450.00' && text(payTile()) === 'Before payday$450.002 bills');
  const n1 = await store.db.history.count();
  await click(fundAllBtn());
  d = await again();
  assert.ok(toasts.pop() === 'Funded $450.00 before payday: Rent $200.00 in February, Car loan $250.00 in February');
  const h2 = (await store.db.history.toArray()).slice(n1);
  assert.ok(h2.length === 2 && new Set(h2.map(x => x.batch)).size === 1 && h2[0].label === 'Funded $450.00 before payday in February', h2.map(x => x.label).join());
  assert.ok(febAssigned(d, 'rent') === 220000 && febAssigned(d, 'carloan') === 40000 && text(payTile()) === 'Before payday✓ $0.00');
});

test('next month: one category with a bill this month and one next month, in the list, in Needs with its sum line, and in Fill this check', async () => {
  // Electric: $100.00 due Jan 30 and $400.00 due Feb 4; January holds $20.00, February has $150.00 assigned. Groceries: $200.00 of $400.00.
  const o = { scheduled: [...AHEADBILLS, sched('e1', 'elec', 10000, '2027-01-30', { payee: 'Power Co' }), sched('e2', 'elec', 40000, '2027-02-04', { payee: 'Power Co' })], jan: { elec: 2000, groc: 20000 }, feb: { rent: 220000, carloan: 40000, elec: 15000 } };
  let d = await ahead(o);
  const before = rta(d);
  await show(d); await click(payTile());
  assert.ok(text(payTile()) === 'Before payday$330.002 bills', text(payTile()));
  const rows = byCls('frow2').map(text).map(noIcons);
  assert.ok(rows.join(' | ') === 'ElectricDue Sat, Jan 30 · $100.00 bill$20.00 set aside · needs $80.00Due Thu, Feb 4 · $400.00 bill$150.00 set aside in February after its earlier bills · needs $250.00Fund puts $80.00 into January and $250.00 into February, each in the month its bills are due.Fund $330.00', rows.join(' | '));
  assert.ok(text(byCls('fhead')[0]).endsWith(`Fund all · $330.00Ready to assign ${fmtD(before)} · after funding these ${fmtD(before - 33000)} · $250.00 of the $330.00 goes into February`), text(byCls('fhead')[0]));
  await click(button('Fund Electric: $330.00 ($80.00 in January, $250.00 in February)'));
  d = await again();
  assert.ok(toasts.pop() === 'Electric +$330.00 ($80.00 in January, $250.00 in February)' && rta(d) === before - 33000 && febAssigned(d, 'elec') === 40000 && text(payTile()) === 'Before payday✓ $0.00');
  // Needs, switch on.
  d = await ahead({ ...o, split: true, view: 'needs' });
  await show(d);
  const c = needCards();
  assert.ok(cardHead(c[0]) === 'From this paycheck · paid Fri, Jan 22 $530.00 needed', cardHead(c[0]));
  assert.ok(needRows(c[0])[0] === 'ElectricBills$20.00 set aside of $100.00 (needs $80.00) · bill $400.00 due in February: $150.00 set aside in February after its earlier bills (needs $250.00) · needs $330.00Bills Sat, Jan 30 and Thu, Feb 4 · full amount$250.00 goes into February+$330.00', needRows(c[0])[0]);
  assert.ok(screenText().includes("$530.00 from this paycheck + $0.00 later = $530.00: the $200.00 below target this month, plus $80.00 for bills that targets don't cover (Electric $80.00), plus $250.00 for bills due in February that February's money doesn't cover (Electric $250.00)."), text(c[c.length - 1]).slice(-400));
  assert.ok(text(c[0]).includes('are asked for in full. A bill due in February is checked against the money its category has in February, and what it still needs is assigned there.'), text(c[0]).slice(-400));
  assert.ok(c.every(moneyHidden), 'every amount blurs with Hide balances');
  // Fill this check: the dialog says where the money goes; Fill writes each part in its month.
  const chip = () => find(n => n.localName === 'button' && hasCls(n, 'chip') && /^Fill/.test(text(n)), 'the Fill chip');
  assert.ok(text(chip()) === 'Fill this check · $530.00');
  answer = true; await click(chip());
  assert.ok(asked[0].message === "Assign $530.00 to 2 categories for this paycheck?\n\n• Electric: +$330.00 (bill Jan 30, $250.00 of it into February)\n• Groceries: +$200.00 (share 2 of 2 of its $400.00 target)\n\n$250.00 of this is for bills due in February: it goes into February's Assigned, and comes out of Ready to Assign all the same.\n\nWhole month instead fills January's targets only: the Before payday list would still ask for $330.00 (Electric).", asked[0].message);
  d = await again();
  assert.ok(toasts.pop() === 'Filled 2 categories for this paycheck · $250.00 of it in February');
  assert.ok(rta(d) === before - 53000 && febAssigned(d, 'elec') === 40000 && monthView(d, M).groups.flatMap(g => g.rows).find(r => r.id === 'elec').assigned === 10000 && text(payTile()) === 'Before payday✓ $0.00');
  // The + of a row in Needs: Car loan only short in February.
  d = await ahead({ split: true, view: 'needs', jan: { groc: 40000 }, feb: { rent: 220000, carloan: 15000 } });
  await show(d);
  const c2 = needCards();
  assert.ok(needRows(c2[0])[0] === 'Car loanBills$150.00 set aside in February of $400.00 · needs $250.00Bill Thu, Feb 4 · full amount$250.00 goes into February+$250.00', needRows(c2[0])[0]);
  assert.ok(screenText().includes("$250.00 from this paycheck + $0.00 later = $250.00: the $0.00 below target this month, plus $250.00 for bills due in February that February's money doesn't cover (Car loan $250.00)."), text(c2[c2.length - 1]).slice(-300));
  await click(button('Add $250.00 to Car loan in February'));
  d = await again();
  assert.ok(toasts.pop() === 'Car loan +$250.00 in February · funded for its bill' && febAssigned(d, 'carloan') === 40000 && text(payTile()) === 'Before payday✓ $0.00');
});

test('next month: an overspent category whose bill is due in February says so, and covers the overspending in January first', async () => {
  // Electric: $80.00 spent with nothing assigned (debit), its $400.00 bill is due Feb 4.
  const d = await ahead({ scheduled: [...AHEADBILLS, sched('e2', 'elec', 40000, '2027-02-04', { payee: 'Power Co' })], feb: { rent: 220000, carloan: 40000 }, txs: [{ id: 'o', account_id: 'chk', amount: -8000, date: '2027-01-20', category_id: 'elec', payee: 'Corner Shop' }] });
  await show(d); await click(payTile());
  const rows = byCls('frow2').map(text).map(noIcons);
  assert.ok(rows.join(' | ') === 'ElectricDue Thu, Feb 4 · $400.00 bill$80.00 overspent in February · needs $480.00Fund puts $80.00 into January to cover the overspending and $400.00 into February, the month the bill is due.Fund $480.00', rows.join(' | '));
});

// ---- QA round on the next-month rule ---------------------------------------------------------------------------
const janAssigned = (d, id) => monthView(d, M).groups.flatMap(g => g.rows).find(r => r.id === id).assigned;
const fillChip = () => find(n => n.localName === 'button' && hasCls(n, 'chip') && /^Fill/.test(text(n)), 'the Fill chip');
// Electric: $100.00 due Jan 30 and $400.00 due Feb 4; January holds $20.00, February has $150.00 assigned. Groceries: $200.00 of $400.00.
const BOTH = { scheduled: [...AHEADBILLS, sched('e1', 'elec', 10000, '2027-01-30', { payee: 'Power Co' }), sched('e2', 'elec', 40000, '2027-02-04', { payee: 'Power Co' })], jan: { elec: 2000, groc: 20000 }, feb: { rent: 220000, carloan: 40000, elec: 15000 } };

test('QA D1: one tap that writes two months is one History entry and one Undo: the Needs +, the list\'s Fund, Fill this check', async () => {
  /** What the tap just made, as the toast's Undo finds it (the latest change), then that Undo. */
  const one = async (n0, label, rows) => {
    const hist = (await store.db.history.toArray()).slice(n0);
    assert.ok(hist.length === rows && new Set(hist.map(x => x.batch)).size === 1, `one History entry for ${rows} writes: ${hist.map(x => `${x.batch.slice(0, 4)} ${x.label}`).join(' | ')}`);
    assert.ok(hist[0].label === label && hist.slice(1).every(x => !x.label), hist.map(x => x.label).join(' | '));
    const latest = (await store.historyList(3))[0];
    assert.ok(latest.batch === hist[0].batch && latest.label === label && latest.count === rows);
    await store.undoBatch(latest.batch);
    return again();
  };
  // The + of the Needs row.
  let d = await ahead({ ...BOTH, split: true, view: 'needs' });
  const before = rta(d);
  await show(d);
  let n0 = await store.db.history.count();
  await click(button('Add $330.00 to Electric ($80.00 in January, $250.00 in February)'));
  d = await again();
  assert.ok(toasts.pop() === 'Electric +$330.00 ($80.00 in January, $250.00 in February) · funded for its bills' && janAssigned(d, 'elec') === 10000 && febAssigned(d, 'elec') === 40000 && rta(d) === before - 33000);
  d = await one(n0, 'Funded Electric before payday ($80.00 in January, $250.00 in February)', 2);
  assert.ok(janAssigned(d, 'elec') === 2000 && febAssigned(d, 'elec') === 15000 && rta(d) === before, 'one Undo takes both months back');
  assert.ok(text(payTile()) === 'Before payday$530.002 to fund', text(payTile()));
  // Ready to assign has $100.00: the + funds $80.00 in January and $20.00 in February, still one change.
  d = await ahead({ ...BOTH, split: true, view: 'needs', income: 900000 - before + 10000 });
  if (rta(d) === 10000) {
    await show(d);
    n0 = await store.db.history.count();
    await click(button('Add $100.00 to Electric ($80.00 in January, $20.00 in February)'));
    d = await again();
    const said = toasts.pop();
    assert.ok(said === 'Electric +$100.00 ($80.00 in January, $20.00 in February) ($230.00 still needed from this paycheck)', said);
    d = await one(n0, 'Funded Electric before payday ($80.00 in January, $20.00 in February)', 2);
    assert.ok(janAssigned(d, 'elec') === 2000 && febAssigned(d, 'elec') === 15000 && rta(d) === 10000);
  } else assert.fail('the short budget should leave $100.00 in Ready to assign, has ' + fmtD(rta(d)));
  // A + that writes one month only stays the plain assignment it was.
  d = await ahead({ split: true, view: 'needs', jan: { groc: 40000 }, feb: { rent: 220000, carloan: 15000 } });
  await show(d);
  n0 = await store.db.history.count();
  await click(button('Add $250.00 to Car loan in February'));
  let hist = (await store.db.history.toArray()).slice(n0);
  assert.ok(hist.length === 1 && febAssigned(await again(), 'carloan') === 40000, hist.map(x => x.label).join(' | '));
  // The list's Fund on the same row.
  d = await ahead(BOTH);
  await show(d); await click(payTile());
  n0 = await store.db.history.count();
  await click(button('Fund Electric: $330.00 ($80.00 in January, $250.00 in February)'));
  d = await one(n0, 'Funded Electric before payday ($80.00 in January, $250.00 in February)', 2);
  assert.ok(janAssigned(d, 'elec') === 2000 && febAssigned(d, 'elec') === 15000);
  // Fund all.
  n0 = await store.db.history.count();
  await click(fundAllBtn());
  d = await one(n0, 'Funded $330.00 before payday ($80.00 in January, $250.00 in February)', 2);
  assert.ok(janAssigned(d, 'elec') === 2000 && febAssigned(d, 'elec') === 15000);
  // Fill this check: three writes (Electric in two months, Groceries), one change.
  d = await ahead({ ...BOTH, split: true, view: 'needs' });
  await show(d);
  n0 = await store.db.history.count();
  answer = true; await click(fillChip());
  d = await again();
  assert.ok(janAssigned(d, 'elec') === 10000 && febAssigned(d, 'elec') === 40000 && janAssigned(d, 'groc') === 40000);
  d = await one(n0, 'Fill this check', 3);
  assert.ok(janAssigned(d, 'elec') === 2000 && febAssigned(d, 'elec') === 15000 && janAssigned(d, 'groc') === 20000 && rta(d) === before);
});

test('QA D4, D7: a Needs row with earlier bills names the later month\'s bill as that; "the month the bills are due" for several', async () => {
  // January's $100.00 bill is covered, so only February's is asked for, after the earlier bill.
  let d = await ahead({ ...BOTH, jan: { elec: 10000, groc: 40000 }, split: true, view: 'needs' });
  await show(d);
  assert.ok(needRows(needCards()[0])[0] === 'ElectricBillsbill $400.00 due in February: $150.00 set aside in February after its earlier bills · needs $250.00Bill Thu, Feb 4 · full amount$250.00 goes into February+$250.00', needRows(needCards()[0])[0]);
  assert.ok(!/earlier bills of/.test(screenText()) && needCards().every(moneyHidden));
  // Two bills in February (Feb 2 and Feb 4), nothing in January.
  d = await ahead({ scheduled: [...AHEADBILLS, sched('e1', 'elec', 10000, '2027-02-02', { payee: 'Power Co' }), sched('e2', 'elec', 40000, '2027-02-04', { payee: 'Power Co' })], feb: { rent: 220000, carloan: 40000, elec: 15000 } });
  await show(d); await click(payTile());
  const rows = byCls('frow2').map(text).map(noIcons);
  assert.ok(rows.join(' | ') === 'ElectricDue Tue, Feb 2 and Thu, Feb 4 · $500.00 in 2 bills$150.00 set aside in February · needs $350.00Fund puts $350.00 into February, the month the bills are due.Fund $350.00', rows.join(' | '));
});

test('QA D6: Fill this check says what "Whole month instead" would leave on the Before payday list', async () => {
  // Groceries: share 2 of 2, $200.00. Car loan: $250.00 into February. The whole month is Groceries' $200.00 only.
  const o = { split: true, view: 'needs', jan: { groc: 20000 }, feb: { rent: 220000, carloan: 15000 } };
  let d = await ahead(o);
  await show(d);
  assert.ok(text(fillChip()) === 'Fill this check · $450.00');
  answer = q => (q.title === 'Fill this check' ? 'alt' : true); await click(fillChip());
  assert.ok(asked[0].alt === 'Whole month instead · $200.00');
  assert.ok(asked[0].message === "Assign $450.00 to 2 categories for this paycheck?\n\n• Car loan: +$250.00 (bill Feb 4, into February)\n• Groceries: +$200.00 (share 2 of 2 of its $400.00 target)\n\n$250.00 of this is for bills due in February: it goes into February's Assigned, and comes out of Ready to Assign all the same.\n\nWhole month instead fills January's targets only: $250.00 for bills due in February would still need funding (Car loan).", asked[0].message);
  // ... and that is what it leaves.
  d = await again();
  assert.ok(asked.length === 2 && asked[1].title === 'Fill to targets' && janAssigned(d, 'groc') === 40000 && febAssigned(d, 'carloan') === 15000);
  assert.ok(text(payTile()) === 'Before payday$250.001 bill', text(payTile()));
  // A bill of this month beyond its target is left too: Electric (no target) needs $80.00 in January and $250.00 in February.
  d = await ahead({ ...BOTH, split: true, view: 'needs' });
  await show(d);
  asked.length = 0; await click(fillChip());
  assert.ok(asked[0].message.endsWith("\n\nWhole month instead fills January's targets only: the Before payday list would still ask for $330.00 (Electric)."), asked[0].message);
  d = await again();
  assert.ok(text(payTile()) === 'Before payday$330.002 bills', text(payTile()));
  // Nothing would be left: nothing is said (the mockups' budget, all in January).
  setDay(6);
  d = await setup({ split: true, view: 'needs' });
  await show(d);
  answer = false; await click(fillChip());
  assert.ok(asked[0].alt === 'Whole month instead · $1,072.00' && !asked[0].message.includes('Whole month instead'), asked[0].message);
});

test('QA D5: a waiting target that would also cover the category\'s February bill says so; "Whole month instead" then leaves nothing', async () => {
  // Gym: target $400.00, nothing assigned or spent in January, February has $150.00, its $400.00 bill is due Feb 4.
  const o = { cats: [...AHEADCATS.slice(0, 4), ['gym', 'Gym', 'Bills', 40000], AHEADCATS[4]], scheduled: [...AHEADBILLS, sched('s-gym', 'gym', 40000, '2027-02-04', { payee: 'Demo Fitness' })], feb: { rent: 220000, carloan: 40000, gym: 15000 }, split: true, view: 'needs' };
  let d = await ahead(o);
  await show(d);
  const c = needCards();
  assert.ok(needRows(c[0])[0] === 'GymBills$150.00 set aside in February of $400.00 · needs $250.00Bill Thu, Feb 4 · full amount$250.00 goes into February+$250.00', needRows(c[0])[0]);
  assert.ok(needRows(c[1])[0] === "GymBills$400.00 · January's target, not needed for a bill: what its bills still need is assigned in February. Assigning it in January instead would cover that bill too (what January doesn't use carries into February), so the $250.00 asked for above would no longer be neededcan wait", needRows(c[1])[0]);
  assert.ok(screenText().includes('$250.00 from this paycheck + $400.00 later = $650.00') && c.every(moneyHidden));
  // The dialog has nothing to add about "Whole month instead": it fills the target, and the bill's row goes.
  answer = q => (q.title === 'Fill this check' ? 'alt' : true); await click(fillChip());
  assert.ok(asked[0].alt === 'Whole month instead · $400.00' && !asked[0].message.includes('Whole month instead fills'), asked[0].message);
  d = await again();
  assert.ok(janAssigned(d, 'gym') === 40000 && febAssigned(d, 'gym') === 15000 && text(payTile()) === 'Before payday✓ $0.00', text(payTile()));
  // January already has $300.00 of the target and February's Assigned is -$150.00: the other $100.00 would not cover the bill's $250.00, and nothing says it would.
  d = await ahead({ ...o, jan: { gym: 30000 }, feb: { ...o.feb, gym: -15000 } });
  await show(d);
  const later = needRows(needCards()[1])[0];
  assert.ok(later === "GymBills$100.00 · January's target, not needed for a bill: what its bills still need is assigned in Februarycan wait", later);
});

test('holes #38, #54: card overspending that rolls before the bill is said in the row; a next-month bill\'s bar shows that month\'s money', async () => {
  // Electric: $80.00 on the card in January with nothing assigned, rolling on; its $400.00 bill is due Feb 4.
  const o = { scheduled: [...AHEADBILLS, sched('e2', 'elec', 40000, '2027-02-04', { payee: 'Power Co' })], feb: { rent: 220000, carloan: 40000, elec: 10000 }, txs: [{ id: 'o', account_id: 'visa', amount: -8000, date: '2027-01-20', category_id: 'elec', payee: 'Corner Shop' }], prefs: { roll_card_overspending: '1' } };
  let d = await ahead(o);
  assert.ok(monthView(d, FEB).groups.flatMap(g => g.rows).find(r => r.id === 'elec').available === 2000, 'February\'s page shows $20.00: the $100.00 less the $80.00');
  await show(d); await click(payTile());
  const rows = byCls('frow2').map(text).map(noIcons);
  assert.ok(rows.join(' | ') === 'ElectricDue Thu, Feb 4 · $400.00 bill$100.00 set aside in February (counting $80.00 of card overspending that moves to Card payoff before then) · needs $300.00Fund puts $300.00 into February, the month the bill is due.Fund $300.00', rows.join(' | '));
  assert.ok(byCls('frow2').every(moneyHidden));
  d = await ahead({ ...o, split: true, view: 'needs' });
  await show(d);
  const card = needCards()[0], row = () => all(card).find(n => hasCls(n, 'needrow') && text(n).includes('Electric'));
  assert.ok(noIcons(text(row())) === 'ElectricBills$100.00 set aside in February (counting $80.00 of card overspending that moves to Card payoff before then) of $400.00 · needs $300.00Bill Thu, Feb 4 · full amount$300.00 goes into February+$300.00', noIcons(text(row())));
  // The bar: $100.00 of $400.00 (February's money), not January's Available (-$80.00, which would be an empty bar).
  const bar = r => { const i = all(r).find(n => n.localName === 'i' && n.parentNode && hasCls(n.parentNode, 'thin')); return typeof i.style === 'string' ? i.style : (i.style.cssText ?? i.attributes.style); };
  assert.ok(bar(row()) === 'width:25%', String(bar(row())));
  // Car loan: January's Available is $0.00, February has $150.00 of the $400.00.
  d = await ahead({ split: true, view: 'needs', jan: { groc: 40000 }, feb: { rent: 220000, carloan: 15000 } });
  await show(d);
  assert.ok(bar(all(needCards()[0]).find(n => hasCls(n, 'needrow'))) === 'width:38%');
  // A row in two months: what both hold for their bills ($20.00 and $150.00 of $500.00).
  d = await ahead({ ...BOTH, split: true, view: 'needs' });
  await show(d);
  assert.ok(bar(all(needCards()[0]).find(n => hasCls(n, 'needrow'))) === 'width:34%');
});

test('QA D3 on screen: the note names what is beyond the bill as February\'s Available, and every amount blurs', async () => {
  // Electric: $94.11 overspent in January (debit); its $57.02 bill is due Feb 10, after the Feb 5 payday; February has $57.02 assigned.
  const d = await ahead({ scheduled: [...AHEADBILLS, sched('e3', 'elec', 5702, '2027-02-10', { payee: 'Power Co' })], feb: { rent: 220000, carloan: 40000, elec: 5702 }, txs: [{ id: 'o', account_id: 'chk', amount: -9411, date: '2027-01-20', category_id: 'elec', payee: 'Corner Shop' }] });
  await show(d); await click(payTile());
  const note = byCls('fnote').find(n => text(n).startsWith('Not listed'));
  assert.ok(text(note) === 'Not listed: Electric needs $94.11 more by Wed, Feb 10: its $57.02 bill and the $37.09 its Available in February is below $0.00, which counts the $94.11 it is overspent now. That is after the Fri, Feb 5 payday, so it can wait for that paycheck.', text(note));
  assert.ok(moneyHidden(note));
});

// ---- This month's overspending is covered first (the owner's decision) -------------------------------------------
// Rent: $2,200.00 assigned and paid in January, and $50.00 more spent (debit): January's Available is -$50.00. Its
// $1,200.00 bill is due Mon, Feb 1 (before the Feb 5 payday). `febRent` is what February has assigned to it.
const RENTOVER = febRent => ({ scheduled: [sched('s-rent', 'rent', 120000, '2027-02-01', { payee: 'Maple Court' }), AHEADBILLS[1]], feb: { rent: febRent, carloan: 40000 },
  txs: [{ id: 'o', account_id: 'chk', amount: -5000, date: '2027-01-20', category_id: 'rent', payee: 'Corner Shop' }] });
const tile = k => text(find(n => n.localName === 'button' && hasCls(n, 't-' + k), `the ${k} tile`));
/** The change the last tap made: `rows` writes in one History entry named `label`; then its Undo. */
async function undoOne(n0, label, rows) {
  const hist = (await store.db.history.toArray()).slice(n0);
  assert.ok(hist.length === rows && new Set(hist.map(x => x.batch)).size === 1, `one History entry for ${rows} writes: ${hist.map(x => `${String(x.batch).slice(0, 4)} ${x.label}`).join(' | ')}`);
  const latest = (await store.historyList(3))[0];
  assert.ok(latest.batch === hist[0].batch && latest.label === label && latest.count === rows, `${latest.label} (${latest.count})`);
  await store.undoBatch(latest.batch);
  return again();
}

test('cover first: the list\'s row says $50.00 goes into January to cover the overspending and $500.00 into February; Fund is one History entry and one Undo takes both back', async () => {
  let d = await ahead(RENTOVER(70000));
  const before = rta(d);
  assert.ok(monthView(d, M).groups.flatMap(g => g.rows).find(r => r.id === 'rent').available === -5000 && monthView(d, FEB).groups.flatMap(g => g.rows).find(r => r.id === 'rent').available === 65000);
  await show(d);
  assert.ok(tile('cash') === 'Cash to cover$50.00' && tile('pay') === 'Before payday$550.001 bill', tiles().join(' | '));
  await click(payTile());
  const rows = byCls('frow2').map(text).map(noIcons);
  assert.ok(rows.join(' | ') === 'RentDue Mon, Feb 1 · $1,200.00 bill$650.00 set aside in February · needs $550.00Fund puts $50.00 into January to cover the overspending and $500.00 into February, the month the bill is due.Fund $550.00', rows.join(' | '));
  const head = text(byCls('fh-pay')[0]);
  assert.ok(head.includes('A bill due in February is checked against the money its category has in February, and what it still needs is assigned there, after covering what the category is overspent this month.') && head.includes(`after funding these ${fmtD(before - 55000)} · $500.00 of the $550.00 goes into February`), head);
  assert.ok(byCls('frow2').every(moneyHidden) && moneyHidden(byCls('fh-pay')[0]));
  // The row's Fund.
  let n0 = await store.db.history.count();
  await click(button('Fund Rent: $550.00 ($50.00 in January, $500.00 in February)'));
  d = await again();
  let said = toasts.pop();
  assert.ok(said === 'Rent +$550.00 ($50.00 in January, $500.00 in February)', said);
  assert.ok(janAssigned(d, 'rent') === 225000 && febAssigned(d, 'rent') === 120000 && rta(d) === before - 55000, 'Ready to assign falls by exactly $550.00');
  // January is no longer overspent, and nothing is left before payday.
  assert.ok(tile('cash') === 'Cash to cover✓ $0.00' && tile('pay') === 'Before payday✓ $0.00', tiles().join(' | '));
  d = await undoOne(n0, 'Funded Rent before payday ($50.00 in January, $500.00 in February)', 2);
  assert.ok(janAssigned(d, 'rent') === 220000 && febAssigned(d, 'rent') === 70000 && rta(d) === before && tile('cash') === 'Cash to cover$50.00' && tile('pay') === 'Before payday$550.001 bill', 'one Undo takes both months back');
  // Fund all.
  n0 = await store.db.history.count();
  await click(fundAllBtn());
  d = await again();
  said = toasts.pop();
  assert.ok(said === 'Funded $550.00 before payday: Rent $550.00 ($50.00 in January, $500.00 in February)', said);
  d = await undoOne(n0, 'Funded $550.00 before payday ($50.00 in January, $500.00 in February)', 2);
  assert.ok(janAssigned(d, 'rent') === 220000 && febAssigned(d, 'rent') === 70000 && rta(d) === before);
});

test('cover first: the heading claims covering only when every overspent row of a later month covers; with a row that card overspending moves out of, it points to the rows', async () => {
  const ALL = ', and what it still needs is assigned there, after covering what the category is overspent this month.';
  const SOME = 'A bill due in February is checked against the money its category has in February, and what it still needs is assigned there, except what a row says goes into this month to cover overspending.';
  const elecBill = sched('e1', 'elec', 9000, '2027-02-04', { payee: 'Power Co' });
  const rentOver = { id: 'o', account_id: 'chk', amount: -5000, date: '2027-01-20', category_id: 'rent', payee: 'Corner Shop' };
  const elecCard = { id: 'k', account_id: 'visa', amount: -2000, date: '2027-01-10', category_id: 'elec', payee: 'Corner Shop' }, elecCash = { id: 'o2', account_id: 'chk', amount: -3000, date: '2027-01-21', category_id: 'elec', payee: 'Corner Shop' };
  const scene = (txs, prefs) => ahead({ scheduled: [sched('s-rent', 'rent', 120000, '2027-02-01', { payee: 'Maple Court' }), AHEADBILLS[1], elecBill], feb: { rent: 70000, carloan: 40000 }, txs, ...(prefs ? { prefs } : {}) });
  const read = async d => { await show(d); await click(payTile()); return { head: text(byCls('fh-pay')[0]), rows: byCls('frow2').map(text).map(noIcons) }; };
  // Rolling on. Rent: $50.00 debit overspending, covered. Electric: $20.00 on the card and $30.00 debit; the card part
  // moves to Card payoff at month end, so nothing of Electric's goes into January: its row covers nothing.
  let s = await read(await scene([rentOver, elecCard, elecCash], { roll_card_overspending: '1' }));
  assert.ok(s.rows.length === 2 && s.rows[0].includes('Fund puts $50.00 into January to cover the overspending and $500.00 into February, the month the bill is due.'), s.rows[0]);
  assert.ok(s.rows[1].startsWith('Electric') && s.rows[1].includes('$30.00 overspent in February (counting $20.00 of card overspending that moves to Card payoff before then)') && s.rows[1].includes('Fund puts $120.00 into February, the month the bill is due.') && !/to cover/.test(s.rows[1]), s.rows[1]);
  assert.ok(s.head.includes(SOME) && !/after covering/.test(s.head), s.head);
  // Only rows that cover (rolling off, both overspent by debit): the heading says so.
  s = await read(await scene([rentOver, elecCash]));
  assert.ok(s.rows.length === 2 && s.rows[1].includes('Fund puts $30.00 into January to cover the overspending and $90.00 into February, the month the bill is due.'), s.rows[1]);
  assert.ok(s.head.includes(ALL) && !/except what a row says/.test(s.head), s.head);
  // A row that covers only part of its overspending (Rent's bill is $30.00 short, $50.00 overspent): not "after covering what the category is overspent".
  s = await read(await ahead(RENTOVER(122000)));
  assert.ok(s.rows[0].includes('to cover part of the overspending') && s.head.includes(SOME) && !/after covering/.test(s.head), s.head);
  // No row covers: no clause at all.
  s = await read(await ahead({ feb: { rent: 200000, carloan: 40000 } }));
  assert.ok(s.rows.length === 1 && s.head.includes('and what it still needs is assigned there.') && !/cover/.test(s.head), s.head);
});

test('cover first: February already covers the bill: nothing is listed, and the overspending stays on the Cash to cover tile', async () => {
  const d = await ahead(RENTOVER(125000));
  await show(d);
  assert.ok(tile('cash') === 'Cash to cover$50.00' && tile('pay') === 'Before payday✓ $0.00', tiles().join(' | '));
});

test('cover first: when less is missing than is overspent, all of it goes into January and the row says it carries over', async () => {
  let d = await ahead(RENTOVER(122000));
  const before = rta(d);
  await show(d); await click(payTile());
  const rows = byCls('frow2').map(text).map(noIcons);
  assert.ok(rows.join(' | ') === 'RentDue Mon, Feb 1 · $1,200.00 bill$1,170.00 set aside in February · needs $30.00Fund puts $30.00 into January to cover part of the overspending. It carries over into February, for the bill due there.Fund $30.00', rows.join(' | '));
  const n0 = await store.db.history.count();
  await click(button('Fund Rent: $30.00'));
  d = await again();
  const said = toasts.pop();
  assert.ok(said === 'Rent +$30.00' && janAssigned(d, 'rent') === 223000 && febAssigned(d, 'rent') === 122000 && rta(d) === before - 3000, said);
  assert.ok(tile('cash') === 'Cash to cover$20.00' && tile('pay') === 'Before payday✓ $0.00', tiles().join(' | '));
  d = await undoOne(n0, 'Funded Rent before payday', 1);
  assert.ok(janAssigned(d, 'rent') === 220000 && rta(d) === before);
});

test('cover first: the Needs row, the row that waits, the sum line and Fill this check say where each part goes', async () => {
  // Rent's target is $2,300.00: $100.00 below target. The $50.00 that covers the overspending counts toward it.
  const cats = [['rent', 'Rent', 'Bills', 230000], ...AHEADCATS.slice(1)];
  let d = await ahead({ ...RENTOVER(70000), cats, split: true, view: 'needs', jan: { groc: 40000 } });
  const before = rta(d);
  await show(d);
  const [now, later] = needCards();
  const row = c => noIcons(text(all(c).find(n => hasCls(n, 'needrow') && text(n).includes('Rent'))));
  assert.ok(row(now) === 'RentBills$650.00 set aside in February of $1,200.00 · needs $550.00Bill Mon, Feb 1 · full amount$50.00 covers what it is overspent in January · $500.00 goes into February+$550.00', row(now));
  assert.ok(row(later) === 'RentBills$50.00 · January\'s target, not needed for a bill: what its bills still need is asked for above ($50.00 of it in January, to cover what it is overspent, the rest in February)can wait', row(later));
  const sumLine = text(byCls('latersum')[0]);
  assert.ok(sumLine === '$550.00 from this paycheck + $50.00 later = $600.00: the $100.00 below target this month, plus $500.00 for bills due in February that February\'s money doesn\'t cover (Rent $500.00).', sumLine);
  assert.ok(all(now).filter(n => hasCls(n, 'needrow')).every(moneyHidden) && all(later).filter(n => hasCls(n, 'needrow')).every(moneyHidden));
  // Fill this check.
  let n0 = await store.db.history.count();
  answer = true; await click(fillChip());
  d = await again();
  const msg = asked[asked.length - 1].message;
  assert.ok(msg.includes('• Rent: +$550.00 (bill Feb 1, $50.00 of it to cover its overspending in January, $500.00 of it into February)') && msg.includes('$500.00 of this is for bills due in February: it goes into February\'s Assigned, and comes out of Ready to Assign all the same.'), msg);
  let said = toasts.pop();
  assert.ok(said === 'Filled 1 category for this paycheck · $500.00 of it in February' && janAssigned(d, 'rent') === 225000 && febAssigned(d, 'rent') === 120000 && rta(d) === before - 55000, said);
  d = await undoOne(n0, 'Fill this check', 2);
  assert.ok(janAssigned(d, 'rent') === 220000 && febAssigned(d, 'rent') === 70000 && rta(d) === before);
  // The row's + button: one change for both months; what waits stays as it is.
  n0 = await store.db.history.count();
  await click(button('Add $550.00 to Rent ($50.00 in January, $500.00 in February)'));
  d = await again();
  said = toasts.pop();
  assert.ok(said === 'Rent +$550.00 ($50.00 in January, $500.00 in February) · funded for its bill', said);
  const cards = needCards();
  assert.ok(cardHead(cards[0]).includes('$0.00 needed') && row(cards[1]).startsWith('RentBills$50.00 · no bill due by'), `${cardHead(cards[0])} / ${row(cards[1])}`);
  d = await undoOne(n0, 'Funded Rent before payday ($50.00 in January, $500.00 in February)', 2);
  assert.ok(janAssigned(d, 'rent') === 220000 && febAssigned(d, 'rent') === 70000);
});

// ---- QA (independent tester, payday-cover): "part of" on the Needs row's tag and in Fill this check ---------------
// A mutation pass left both untested: with "part of" removed from either sentence the suite stayed green. Rent is $50.00
// overspent in January; with February Assigned $1,220.00 the bill is $30.00 short, so the $30.00 covers PART of the
// overspending; with February Assigned $1,200.00 it is $50.00 short, and the $50.00 covers all of it.
test('QA cover first: the Needs row\'s tag and Fill this check say "part of" exactly when less is asked than is overspent', async () => {
  const row = c => noIcons(text(all(c).find(n => hasCls(n, 'needrow') && text(n).includes('Rent'))));
  let d = await ahead({ ...RENTOVER(122000), split: true, view: 'needs', jan: { groc: 40000 } });
  await show(d);
  assert.ok(row(needCards()[0]) === 'RentBills$1,170.00 set aside in February of $1,200.00 · needs $30.00Bill Mon, Feb 1 · full amount$30.00 covers part of what it is overspent in January+$30.00', row(needCards()[0]));
  answer = false; await click(fillChip());
  let msg = asked[asked.length - 1].message;
  assert.ok(msg.includes('• Rent: +$30.00 (bill Feb 1, all of it to cover part of its overspending in January)') && !/goes into February's Assigned/.test(msg), msg);
  d = await ahead({ ...RENTOVER(120000), split: true, view: 'needs', jan: { groc: 40000 } });
  await show(d);
  assert.ok(row(needCards()[0]) === 'RentBills$1,150.00 set aside in February of $1,200.00 · needs $50.00Bill Mon, Feb 1 · full amount$50.00 covers what it is overspent in January+$50.00', row(needCards()[0]));
  answer = false; await click(fillChip());
  msg = asked[asked.length - 1].message;
  assert.ok(msg.includes('• Rent: +$50.00 (bill Feb 1, all of it to cover its overspending in January)') && !/part of/.test(msg), msg);
});
