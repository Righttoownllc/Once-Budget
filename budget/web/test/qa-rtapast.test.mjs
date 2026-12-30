// QA (independent tester) of "an earlier month's page shows today's Ready to assign" (budget.js readyToAssign).
// What test/rta-past.test.mjs leaves open (found by mutating the change: each of these edits passed that file):
// the header notes of an earlier month's page, the Remaining list's category sheet, and the release of a hold
// in a closed month. And the two defects of the first round, fixed by the fix pass (ad0df1c), as plain tests now:
//   - the Bank check "stops at the end of <month>": its "Set aside to pay cards" line and the Debts note
//     counted card purchases made after that month (now coverageAsOf: the month's end);
//   - Fill to targets on an earlier month's page put money into the card payoff category, and today's Ready
//     to assign then fell by less than the dialog's total (now the chip, the dialog and "Assign like" leave
//     that category out on an earlier month's page, as does Review for a next month that is over).
// Second round (combined build) adds: the Money check's two "taken" lines, and a Cover on an earlier month's
// page never offering more from a category than it has kept since that month.
// The harness (fake DOM, real store over fake-indexeddb, clock at Tue Dec 15, 2026) is the one of
// test/rta-past.test.mjs. Fictional data only. Run from budget/web:  node --test test/qa-rtapast.test.mjs
import 'fake-indexeddb/auto';
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const RealDate = Date, T0 = RealDate.now();
const START = new RealDate(2026, 11, 15, 10).getTime();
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
    export const budgetId = () => 'main'; export const budgetDbName = () => 'budget-qa-rtapast';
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
const B = await import('../src/budget.js');
const F = await import('../src/features.js');
const { monthView, readyToAssign, readyView, readyMonth, addMonths, fmt, HOLD, BORROW } = B;
const { h, render } = await import('preact');
const { act } = await import('preact/test-utils');
const { Budget } = await import('../src/views/Budget.jsx');
const { Grid } = await import('../src/views/Grid.jsx');
const { Report } = await import('../src/views/Report.jsx');
const { Review } = await import('../src/views/Review.jsx');
const { HELP } = await import('../src/views/help.jsx');
const dialog = await import('../src/dialog.js');
const { gen, rng, CATS: GCATS, addAsg } = await import('./qa-modelgen.mjs');
const { withBorrows } = await import('./qa-borrowgen.mjs');
const { pathToFileURL } = await import('node:url');

const { setTimeout: realTimeout } = await import('node:timers');
let PAUSE = 30;   // the generated-budget walks only read what is drawn: a shorter wait there
const pause = () => new Promise(r => realTimeout(r, PAUSE));
const toasts = [];
globalThis.__ui = { toast: m => toasts.push(m), open() {}, search() {} };
globalThis.localStorage = { m: {}, getItem(k) { return this.m[k] ?? null; }, setItem(k, v) { this.m[k] = String(v); }, removeItem(k) { delete this.m[k]; } };
const asked = []; let answer = false;
dialog.setDialogHost(d => { asked.push(d); d.resolve(typeof answer === 'function' ? answer(d) : answer); });
const fire = (n, type, extra = {}) => { const k = Object.keys(n.listeners).find(x => x.toLowerCase() === type); assert.ok(k, `${n.localName} listens for ${type}`); return n.listeners[k].call(n, { type: k, target: n, currentTarget: n, preventDefault() {}, stopPropagation() {}, ...extra }); };
const click = async n => { await act(() => fire(n, 'click')); await act(() => pause()); };
const type = async (n, value) => { n.value = value; await act(() => fire(n, 'input')); };
const isOff = n => n.disabled === true || (n.attributes.disabled != null && n.attributes.disabled !== 'false');
const byCls = (c, scope = root) => all(scope).filter(n => hasCls(n, c));
const inBody = c => byCls(c, doc.body);
/** Every amount under `scope` sits in a .money element (Hide balances blurs it) or an input. */
const moneyHidden = scope => { const strip = n => (n.nodeType === 3 ? n.data : hasCls(n, 'money') || (n.localName === 'input') ? '' : n.childNodes.map(strip).join('')); return !/\$\d/.test(strip(scope)); };
/** Where two texts first differ, for a failure message (never the whole texts). */
const diffAt = (a, b) => { let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++; return a === b ? '' : `at ${i}: new "${a.slice(Math.max(0, i - 40), i + 60)}" / before "${b.slice(Math.max(0, i - 40), i + 60)}"`; };
const same = (a, b, what) => assert.ok(a === b, `${what} ${diffAt(a, b)}`);

const NOW = '2026-12', NOV = '2026-11', OCT = '2026-10', SEP = '2026-09', JAN = '2027-01';
assert.ok(B.ym() === NOW, 'the clock is set to December 2026');
const GROUPS = ['Bills', 'Everyday', 'Savings', 'Cards'];
const CATS = [['rent', 'Rent', 'Bills', 150000], ['groc', 'Groceries', 'Everyday', 60000], ['fun', 'Fun money', 'Everyday', 10000], ['save', 'Rainy day', 'Savings', 0], ['pay', 'Card payoff', 'Cards', 0]];
const inc = (m, c) => ({ id: 'in' + m, account_id: 'chk', amount: c, date: m + '-01', category_id: null, payee: 'Paycheck' });
const buy = (id, m, cat, c, acct = 'chk') => ({ id, account_id: acct, amount: -c, date: m + '-05', category_id: cat, payee: 'Demo Shop' });
// The owner's example: $3,000.00 paid in November and in December, each assigned in full in its own month.
const EXAMPLE = { assigned: { [NOV]: { rent: 150000, groc: 150000 }, [NOW]: { rent: 150000, groc: 150000 } }, txs: [inc(NOV, 300000), inc(NOW, 300000)] };
// Three months, $250.00 still to assign today; November ended with Groceries $50.00 overspent (cash) and two
// categories below target (Groceries $100.00, Fun money $100.00).
const THREE = (save = 80000) => ({
  assigned: { [OCT]: { rent: 150000, groc: 60000, save: 90000 }, [NOV]: { rent: 150000, groc: 50000, save: 100000 }, [NOW]: { rent: 150000, groc: 60000, fun: 10000, save } },
  txs: [inc(OCT, 300000), inc(NOV, 300000), inc(NOW, 325000), buy('r1', OCT, 'rent', 150000), buy('g1', OCT, 'groc', 60000), buy('r2', NOV, 'rent', 150000), buy('g2', NOV, 'groc', 55000), buy('r3', NOW, 'rent', 150000)],
});
let X = { txs: [] };
async function setup({ assigned = {}, txs = [], prefs = {}, view = 'groups', goals = {} } = {}) {
  const { db } = store;
  X = { txs, goals };   // goals: { categoryId: { target, date } } makes that category a savings goal with a date
  for (const t of ['budget_months', 'household_prefs', 'history', 'outbox']) await db[t].clear();
  for (const [m, by] of Object.entries(assigned)) for (const [id, a] of Object.entries(by)) await store.assign(id, m, a);
  for (const [k, val] of Object.entries(prefs)) await store.setPref(k, val);
  await db.history.clear(); await db.outbox.clear();
  localStorage.m = { 'budget.catSort': view, 'budget.reviewedMonth': NOV, 'budget.lastSeenMonth': NOW };
  toasts.length = 0; asked.length = 0; answer = false;
  return load();
}
async function load() {
  const { db } = store;
  return {
    accounts: [{ id: 'chk', name: 'Demo Checking', type: 'checking', on_budget: 1, sort: 0 }, { id: 'visa', name: 'Visa Demo', type: 'credit', on_budget: 1, sort: 1 }],
    groups: GROUPS.map((name, i) => ({ id: 'g' + i, name, sort: i })),
    categories: CATS.map(([id, name, g, target], i) => ({ id, group_id: 'g' + GROUPS.indexOf(g), name, sort: i, target, goal_type: 'monthly', note: '', ...(X.goals?.[id] ? { target: X.goals[id].target, goal_type: 'by_date', goal_date: X.goals[id].date } : {}) })),
    months: (await db.budget_months.toArray()).filter(r => !r.deleted),
    txs: X.txs, scheduled: [], rules: [],
    prefs: Object.fromEntries((await db.household_prefs.toArray()).filter(r => !r.deleted).map(r => [r.id, r.value])),
  };
}
const clearBody = () => { for (const c of [...doc.body.childNodes]) doc.body.removeChild(c); };
const show = async (el) => { await act(() => render(null, root)); clearBody(); await act(() => render(el, root)); await act(() => pause()); };
const showBudget = (data, C = Budget) => show(h(C, { data }));
const again = async () => { const d = await load(); await act(() => render(h(Budget, { data: d }), root)); await act(() => pause()); return d; };
const prevMonth = () => click(button('Previous month'));
const nextMonth = () => click(button('Next month'));
const header = () => find(n => hasCls(n, 'rtarow'), 'the Ready to assign header');
const headerFigure = () => text(find(n => hasCls(n, 'rta') && within(n, header()), 'the header figure'));
const eyebrow = () => text(find(n => hasCls(n, 'eyebrow') && within(n, header()), 'the header eyebrow'));
const title = () => text(find(n => hasCls(n, 'title'), 'the month title'));
const needsTab = () => find(n => n.localName === 'button' && text(n).startsWith('Needs') && n.attributes['aria-pressed'] != null, 'the Needs tab');
const row = name => find(n => hasCls(n, 'crow') && text(n).includes(name), `${name}'s row`);
const sheet = cls => find(n => hasCls(n, cls) && within(n, doc.body), `the ${cls} sheet`);
const closeSheet = async cls => click(button('Close', sheet(cls)));
/** A list of lines "label amount": each line's amount in cents (the last $ figure in it). */
const cents = s => { const m = [...s.matchAll(/(-|−)?\$([\d,]+\.\d\d)/g)].pop(); assert.ok(m, 'an amount in: ' + s.slice(0, 60)); return (m[1] ? -1 : 1) * Math.round(Number(m[2].replace(/,/g, '')) * 100); };

const openCheck = async () => { await click(find(n => hasCls(n, 'rtabtn'), 'the figure\'s button')); return sheet('readysheet'); };
function bankCheck() {
  const card = find(n => hasCls(n, 'inner') && within(n, sheet('readysheet')), 'the Bank check card');
  const rl = all(card).filter(n => hasCls(n, 'rl'));
  const at = rl.findIndex(n => text(n).startsWith('Should be in the bank'));
  const bankAt = rl.findIndex(n => text(n).startsWith('Your bank accounts'));
  return { lines: rl.slice(0, at).map(text), total: cents(text(rl[at])), bank: cents(text(rl[bankAt])), text: text(card) };
}
const pay = (id, m, c) => [{ id: id + 'a', account_id: 'chk', amount: -c, date: m + '-10', category_id: null, payee: 'Transfer', transfer_id: id }, { id: id + 'b', account_id: 'visa', amount: c, date: m + '-10', category_id: null, payee: 'Transfer', transfer_id: id }];
const CARDS = { payoff_category_id: 'pay', roll_card_overspending: '0', rolled_through: NOV };

// ---------------------------------------------------------------------------------------------------------------
test('QA: the notes under an earlier month\'s figure are today\'s month\'s (its hold for January, what it paid back), never the page month\'s own', async () => {
  // November held $100.00 for December and covered $50.00 with December's money; December holds $40.00 for January.
  const s = THREE();
  s.assigned[NOV].groc = 55000; s.assigned[NOW][BORROW] = -5000; s.assigned[NOW][HOLD] = 10000; s.assigned[JAN] = { [HOLD]: 4000 };
  const d = await setup(s);
  const vNov = monthView(d, NOV), vNow = monthView(d, NOW);
  assert.ok(vNov.held_for_next === 10000 && vNov.borrowed_from_next === 5000 && vNow.held_for_next === 4000 && vNow.held_from_prev === 10000 && vNow.borrowed_by_prev === 5000 && vNow.borrowed_from_next === 0, 'the case is as described');
  await showBudget(d);
  const dec = text(header());
  await prevMonth();
  const nov = text(header());
  assert.ok(title() === 'November 2026' && headerFigure() === fmt(vNow.ready_to_assign), headerFigure());
  assert.ok(nov.includes('includes $100.00 held from November') && nov.includes('holding $40.00 for January') && nov.includes('after $50.00 that covered November\'s overspending'), nov);
  assert.ok(!nov.includes('holding $100.00') && !nov.includes('for December') && !nov.includes('money covered overspending') && !nov.includes('held from October'), 'nothing of November\'s own: ' + nov);
  // Every note December's page has, and no other.
  const notes = t => ['includes', 'holding', 'after', 'money covered overspending'].map(w => t.includes(w)).join();
  assert.ok(notes(nov) === notes(dec), 'the same notes as on December\'s page');
});

test('QA: the Remaining list on an earlier month\'s page: the category sheet offers today\'s figure', async () => {
  const d = await setup({ ...THREE(), view: 'remaining' });
  await showBudget(d);
  await prevMonth();
  assert.ok(title() === 'November 2026' && headerFigure() === '$250.00');
  await click(row('Rainy day'));
  const t = text(sheet('catdetail'));
  assert.ok(t.includes('Ready to assign: $250.00 · use all') && !/3,000\.00/.test(t), t.slice(0, 200));
});

test('QA: a hold made by a month that is now closed cannot be released from its page', async () => {
  const s = THREE(); s.assigned[NOW][HOLD] = 10000;
  const d = await setup({ ...s, prefs: { closed_through: NOV } });
  await showBudget(d);
  await prevMonth();
  const sh = await openCheck();
  const tabs = all(sh).filter(n => n.attributes.role === 'tab');
  assert.ok(tabs.length === 2 && text(tabs[1]) === 'Held for December · $100.00', tabs.map(text).join(' | '));
  await click(tabs[1]);
  assert.ok(isOff(button('Release the hold', sh)), 'Release is off while November is closed');
});

test('QA: Bank check of an earlier month counts only what was set aside for cards at that month\'s end', async () => {
  // A $40.00 card purchase in October (Fun money has the money) and an $80.00 one in November (Groceries has it).
  // At the end of October: Demo Checking $1,000.00, the card owes $40.00, categories hold $960.00.
  const d = await setup({ assigned: { [OCT]: { rent: 80000, groc: 10000, fun: 10000 }, [NOV]: { rent: 90000, groc: 10000 }, [NOW]: { rent: 100000 } },
    txs: [inc(OCT, 100000), inc(NOV, 100000), inc(NOW, 100000), buy('f', OCT, 'fun', 4000, 'visa'), buy('g', NOV, 'groc', 8000, 'visa')], prefs: CARDS });
  const v = monthView(d, OCT);
  assert.ok(v.cash === 96000 && v.totals.available === 96000, 'October as described');
  await showBudget(d);
  await prevMonth(); await prevMonth();
  assert.ok(title() === 'October 2026');
  await openCheck();
  const c = bankCheck();
  assert.ok(c.bank === 100000 && c.text.includes('This check stops at the end of October'), 'the bank side is October\'s, and the sheet says so');
  assert.ok(c.lines.some(l => l.startsWith('Set aside to pay cards') && l.includes('in the bank then') && cents(l) === 4000), 'set aside at the end of October: the $40.00 the card owed then; shown: ' + c.lines.filter(l => l.startsWith('Set aside')).join());
  assert.ok(c.total === c.bank && c.text.includes('✓ Matches your bank accounts'), `should be in the bank ${fmt(c.total)} against ${fmt(c.bank)}`);
  // The Debts card is October's too: the card owed $40.00 then, all of it ready to pay.
  const debts = text(sheet('readysheet'));
  assert.ok(debts.includes('Visa Demo · $40.00 ready to pay') && debts.includes('-$40.00') && debts.includes('What you owed at the end of October.') && !debts.includes('$120.00'), debts.slice(-260));
  // A payment and a take-back made later change nothing on October's check.
  await closeSheet('readysheet');
  X.txs = [...X.txs, ...pay('p9', NOV, 4000)];
  await store.assign('pay', NOW, -1000);
  await again();
  await openCheck();
  const c2 = bankCheck();
  assert.ok(c2.total === c.total && c2.bank === c.bank && c2.lines.join('|') === c.lines.join('|'), 'October\'s check is the same after a November payment and a December take-back');
});

test('QA: Fill to targets on an earlier month\'s page leaves Card payoff out: chip = dialog = what is assigned = the fall in today\'s figure', async () => {
  // October: the card's $300.00 starting debt is in Card payoff. November: the card was paid in full.
  // (1) Card payoff is October's only shortfall: nothing to fill on October's page.
  const base = { txs: [inc(OCT, 400000), { id: 'sb', account_id: 'visa', amount: -30000, date: OCT + '-02', category_id: 'pay', payee: 'Starting balance' }, ...pay('p1', NOV, 30000)], prefs: CARDS };
  let d = await setup({ assigned: { [OCT]: { rent: 150000, groc: 60000, fun: 10000 } }, ...base });
  let fills = F.fillToTargets(d, OCT);
  assert.ok(monthView(d, NOW).ready_to_assign === 150000 && fills.length === 1 && fills[0].id === 'pay' && fills[0].add === 30000, 'October\'s only shortfall is Card payoff\'s $300.00; today $1,500.00 is ready to assign');
  await showBudget(d);
  await prevMonth(); await prevMonth();
  assert.ok(title() === 'October 2026' && headerFigure() === '$1,500.00');
  assert.ok(!everywhere().some(n => n.localName === 'button' && text(n).startsWith('Fill to targets')), 'no Fill to targets chip when only Card payoff is short');
  // (2) Fun money is short too ($100.00): the chip, the dialog and the fall are Fun money's $100.00 alone.
  d = await setup({ assigned: { [OCT]: { rent: 150000, groc: 60000 } }, ...base });
  const before = monthView(d, NOW).ready_to_assign; fills = F.fillToTargets(d, OCT);
  assert.ok(before === 160000 && fills.length === 2 && fills.reduce((t, f) => t + f.add, 0) === 40000, 'October is short Fun money $100.00 and Card payoff $300.00');
  await showBudget(d);
  await prevMonth(); await prevMonth();
  assert.ok(title() === 'October 2026' && headerFigure() === '$1,600.00');
  assert.ok(!everywhere().some(n => n.localName === 'button' && text(n) === 'Fill to targets · $400.00'), 'the chip does not count Card payoff');
  answer = true;
  await click(button('Fill to targets · $100.00'));
  assert.ok(asked.length === 1 && asked[0].message.startsWith('Assign $100.00 to 1 category') && asked[0].message.includes('Fun money: +$100.00') && !asked[0].message.includes('Card payoff'), asked[0]?.message);
  d = await again();
  const got = (id, m) => d.months.filter(b => b.category_id === id && b.month === m).reduce((t, b) => t + b.assigned, 0);
  assert.ok(got('fun', OCT) === 10000 && got('pay', OCT) === 0, 'Fun money got its $100.00 in October; nothing went into Card payoff');
  assert.ok(monthView(d, NOW).ready_to_assign === before - 10000 && headerFigure() === '$1,500.00', `the dialog said $100.00; today's figure went from $1,600.00 to ${headerFigure()}`);
  assert.ok(new Set((await store.db.history.toArray()).map(r => r.batch)).size === 1, 'one History entry');
});

test('QA: Review of a month whose next month is over too: its "targets need" leaves Card payoff out', async () => {
  // September is reviewed in December: its next month, October, is over. October is short Fun money $100.00 and Card payoff $300.00.
  const d = await setup({ assigned: { [SEP]: { rent: 150000 }, [OCT]: { rent: 150000, groc: 60000 } },
    txs: [inc(SEP, 150000), inc(OCT, 400000), { id: 'sb', account_id: 'visa', amount: -30000, date: OCT + '-02', category_id: 'pay', payee: 'Starting balance' }, ...pay('p1', NOV, 30000)], prefs: CARDS });
  await show(h(Review, { data: d, month: SEP, onClose() {} }));
  const t = screenText() + ' ' + sheetText();
  assert.ok(t.includes('October\'s targets') && t.includes('Ready to assign today: $1,600.00') && t.includes('October\'s targets need $100.00') && !t.includes('need $400.00'), t.slice(-300));
});

test('QA: Money check of an earlier month with borrows: three lines that add up to $0.00, what the month took from the next one is said in words, nothing is called Unaccounted that is accounted for (N3)', async () => {
  // October covered $70.00 with November's money, November covered $50.00 with December's.
  const s = THREE();
  s.assigned[OCT].groc = 67000; s.assigned[NOV][BORROW] = -7000; s.assigned[NOV].groc = 55000; s.assigned[NOW][BORROW] = -5000;
  const d = await setup(s);
  const vOct = monthView(d, OCT), mc = F.moneyCheck(d, OCT);
  assert.ok(vOct.borrowed_from_next === 7000 && monthView(d, NOV).borrowed_from_next === 5000, `the case is as described (${vOct.borrowed_from_next}, ${monthView(d, NOV).borrowed_from_next})`);
  await showBudget(d);
  await prevMonth(); await prevMonth();
  assert.ok(title() === 'October 2026');
  const card = () => find(n => hasCls(n, 'mcheck'), 'the Money check card');
  if (!all(card()).some(n => hasCls(n, 'ln'))) await click(find(n => hasCls(n, 'between') && within(n, card()), 'the Money check header'));
  const lns = all(card()).filter(n => hasCls(n, 'ln')).map(text);
  const line = start => { const l = lns.find(x => x.startsWith(start)); assert.ok(l, `line "${start}" in: ${lns.join(' | ')}`); return cents(l); };
  const cash = line('Cash in budget accounts'), inCats = line('− In categories'), notIn = line('− Not in a category'), un = line('= Unaccounted');
  assert.ok(mc.unaccounted === -12000 && notIn === mc.cash - mc.inCats, 'the engine\'s figures: $70.00 and $50.00 taken, and the cash that was in no category');
  assert.ok(lns.length === 4 && cash - inCats - notIn === un && un === 0 && lns[3] === '= Unaccounted$0.00 ✓', `the list adds up to $0.00: ${lns.join(' | ')}`);
  assert.ok(!lns.some(l => l.includes('Taken')), 'no borrow line in the sum');
  assert.ok(text(card()).includes('October took $70.00 of November\'s money to cover overspending.'), text(card()).slice(0, 400));
  assert.ok(moneyHidden(card()), 'every amount of the card is hidden under Hide balances');
});

test('QA: Cover on an earlier month\'s page: a category offers no more than it has kept since that month, and says so', async () => {
  // November: Groceries $50.00 overspent. Today's Ready to assign is $0.00, so the sheet lists categories.
  const s = THREE(105000);
  const d = await setup(s);
  assert.ok(monthView(d, NOW).ready_to_assign === 0, 'nothing ready to assign today: ' + monthView(d, NOW).ready_to_assign);
  const src = F.coverSourcesPast(d, NOV, { exclude: ['groc'], t0: '2026-12-15' });
  const min = id => Math.min(...[NOV, NOW].map(m => monthView(d, m).groups.flatMap(g => g.rows).find(r => r.id === id).available));
  const offers = [...src.free, ...src.goals];
  assert.ok(offers.length + src.items.length > 0, 'something is offered');
  for (const x of offers) assert.ok(x.amount <= Math.max(0, min(x.id)), `${x.name} offers ${fmt(x.amount)}, kept ${fmt(min(x.id))} since November`);
  for (const x of src.items) assert.ok(Math.max(0, x.free) + x.amount <= Math.max(0, min(x.id)), `${x.name} (kept money) fits what it has kept`);
  // Fun money got its $100.00 in December: it had $0.00 at the end of November, so nothing of it can be taken there.
  assert.ok(min('fun') === 0 && ![...offers, ...src.items].some(x => x.id === 'fun'), 'Fun money is not a source on November\'s page');
  const save = offers.find(x => x.id === 'save');
  assert.ok(save && save.amount === min('save') && save.only === true && save.amount < monthView(d, NOW).groups.flatMap(g => g.rows).find(r => r.id === 'save').available, `Rainy day is cut to what it had in November: ${save && fmt(save.amount)}`);
  await showBudget(d);
  await prevMonth();
  await click(row('Groceries'));
  await click(find(n => n.localName === 'button' && /^Cover \$50\.00/.test(text(n)), 'Groceries\' Cover button'));
  const sh = text(sheet('coversheet'));
  assert.ok(sh.includes(`Only ${fmt(save.amount)} of its `) && sh.includes('can be taken in November'), sh.slice(0, 500));
  assert.ok(!sh.includes('Fun money'), 'Fun money is not listed: ' + sh.slice(0, 300));
  assert.ok(moneyHidden(sheet('coversheet')), 'every amount on the sheet is hidden under Hide balances');
});

test('QA: Cover on an earlier month\'s page from a savings goal: cut to what it had kept, the confirm box starts from what it has today, one History entry', async () => {
  // Rainy day is a goal ($5,000.00 by June 2027): $1,900.00 at the end of November, $2,950.00 today. Groceries is $50.00 overspent in November.
  let d = await setup({ ...THREE(105000), goals: { save: { target: 500000, date: '2027-06-01' } } });
  const avail = (x, m, id) => monthView(x, m).groups.flatMap(g => g.rows).find(r => r.id === id).available;
  assert.ok(avail(d, NOV, 'save') === 190000 && avail(d, NOW, 'save') === 295000 && avail(d, NOV, 'groc') === -5000 && monthView(d, NOW).ready_to_assign === 0, 'the case is as described');
  const src = F.coverSourcesPast(d, NOV, { exclude: ['groc'], t0: '2026-12-15' });
  assert.ok(src.goals.length === 1 && src.goals[0].id === 'save' && src.goals[0].amount === 190000 && src.goals[0].had === 295000 && src.goals[0].only === true, 'the goal is cut to $1,900.00 of its $2,950.00');
  await showBudget(d);
  await prevMonth();
  await click(row('Groceries'));
  await click(find(n => n.localName === 'button' && /^Cover \$50\.00/.test(text(n)), 'Groceries\' Cover button'));
  const sh = text(sheet('coversheet'));
  assert.ok(sh.includes('Only $1,900.00 of its $2,950.00 can be taken in November'), sh.slice(0, 500));
  await click(find(n => n.localName === 'button' && hasCls(n, 'tlrow') && text(n).includes('Rainy day') && within(n, doc.body), 'the Rainy day row'));
  const cf = text(sheet('coversheet'));
  assert.ok(cf.includes('Take $50.00 from Rainy day?') && /Rainy day now\s*\$2,950\.00/.test(cf) && /Rainy day after\s*\$2,900\.00/.test(cf) && !cf.includes('$1,900.00'), cf.slice(0, 400));
  assert.ok(moneyHidden(sheet('coversheet')), 'every amount of the confirm step is hidden under Hide balances');
  await click(find(n => n.localName === 'button' && hasCls(n, 'primary') && /^Take \$50\.00 from Rainy day$/.test(text(n)) && within(n, doc.body), 'the Take button'));
  d = await load();
  for (const m of [NOV, NOW]) for (const id of ['rent', 'groc', 'fun', 'save']) assert.ok(avail(d, m, id) >= 0, `${id} is not below $0.00 in ${m}`);
  assert.ok(avail(d, NOV, 'save') === 185000 && avail(d, NOW, 'save') === 290000 && avail(d, NOV, 'groc') === 0 && monthView(d, NOW).ready_to_assign === 0, 'the $50.00 moved in November, and today\'s figure did not');
  assert.ok(toasts.length === 1 && toasts[0] === 'Covered Groceries from Rainy day.', toasts.join(' | '));
  const hist = await store.db.history.toArray();
  assert.ok(new Set(hist.map(r => r.batch)).size === 1 && hist.some(r => r.label === 'Covered $50.00 of Groceries from Rainy day'), 'one History entry, named for what it did: ' + [...new Set(hist.map(r => r.label).filter(Boolean))].join(' | '));
});
