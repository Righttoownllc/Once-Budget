// Ready to assign on an earlier month's page is TODAY's (budget.js readyToAssign): the same figure this month's page
// shows, because only money you have now can be assigned. Before, an earlier month showed its own bookkeeping figure
// (cash through that month, less everything assigned since), far below $0.00 in any budget that goes on.
// Here: the owner's example; every place an earlier month's page shows or uses the figure (header, chips, Fill to
// targets, Needs, category and Move sheets, search, the tiles' lists, Cover, Review, Report, both budget tables);
// assigning on an earlier month's page moves the shown figure cent for cent and the limits hold; the Bank check and
// Money check of an earlier month still add up, with no line called Ready to assign; a hold made by a month that is
// over; closed months; and that the engine's figures, and this month's and later months' screens, are unchanged.
// The real Budget screen (Preact in a small fake DOM, the real store.js over fake-indexeddb), clock set to
// Tuesday December 15, 2026. Fictional data only. Run from budget/web:  node --test test/rta-past.test.mjs
// With RTA_BASE=<a copy of the src/ this change started from, with a node_modules link beside it> the engine and
// the screens of this month and later ones are compared with it, text for text.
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
    export const budgetId = () => 'main'; export const budgetDbName = () => 'budget-rta-past';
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
const { Budget, moneyCheckLeft, moneyCheckFixes } = await import('../src/views/Budget.jsx');
const { Grid } = await import('../src/views/Grid.jsx');
const { Report } = await import('../src/views/Report.jsx');
const { Review } = await import('../src/views/Review.jsx');
const { HELP } = await import('../src/views/help.jsx');
const dialog = await import('../src/dialog.js');
const { gen, rng, CATS: GCATS, addAsg } = await import('./qa-modelgen.mjs');
const { withBorrows } = await import('./qa-borrowgen.mjs');
const { pathToFileURL } = await import('node:url');
const BASE = process.env.RTA_BASE ? pathToFileURL(process.env.RTA_BASE.replace(/\/?$/, '/')).href : null;
const Old = BASE ? { B: await import(BASE + 'budget.js'), F: await import(BASE + 'features.js'), Budget: (await import(BASE + 'views/Budget.jsx')).Budget, Grid: (await import(BASE + 'views/Grid.jsx')).Grid,
  Report: (await import(BASE + 'views/Report.jsx')).Report, Review: (await import(BASE + 'views/Review.jsx')).Review } : null;
const noBase = !Old && 'set RTA_BASE to a copy of the src/ this change started from (with node_modules beside it) to compare';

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
const GROUPS = ['Bills', 'Everyday', 'Savings'];
const CATS = [['rent', 'Rent', 'Bills', 150000], ['groc', 'Groceries', 'Everyday', 60000], ['fun', 'Fun money', 'Everyday', 10000], ['save', 'Rainy day', 'Savings', 0]];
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
async function setup({ assigned = {}, txs = [], prefs = {}, view = 'groups', payCat = false } = {}) {
  const { db } = store;
  X = { txs, payCat };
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
    categories: [...CATS.map(([id, name, g, target], i) => ({ id, group_id: 'g' + GROUPS.indexOf(g), name, sort: i, target, goal_type: 'monthly', note: '' })),
      ...(X.payCat ? [{ id: 'pay', group_id: 'g2', name: 'Card payoff', sort: 9, target: 0, goal_type: 'monthly', note: '' }] : [])],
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

// ---------------------------------------------------------------------------------------------------------------
test('the example: November\'s page shows December\'s Ready to assign ($0.00), not -$3,000.00; the engine\'s November figure is as it was', async () => {
  const d = await setup(EXAMPLE);
  // The engine: unchanged. November's own figure stops at November's cash and takes December's assignments off.
  assert.ok(monthView(d, NOV).ready_to_assign === -300000 && monthView(d, NOV).rta_raw === -300000 && monthView(d, NOV).assigned_future === 300000);
  assert.ok(monthView(d, OCT).ready_to_assign === -600000 && monthView(d, NOW).ready_to_assign === 0 && monthView(d, JAN).ready_to_assign === 0);
  // The seam: an earlier month's page shows today's; this month and later, their own.
  assert.ok(readyToAssign(d, NOV) === 0 && readyToAssign(d, OCT) === 0 && readyToAssign(d, SEP) === 0 && readyToAssign(d, NOW) === 0 && readyToAssign(d, JAN) === 0);
  assert.ok(readyMonth(NOV) === NOW && readyMonth(NOW) === NOW && readyMonth(JAN) === JAN && readyMonth(NOV, NOV) === NOV && readyMonth(OCT, NOV) === NOV);
  assert.ok(readyView(d, NOV) === monthView(d, NOW) && readyView(d, JAN) === monthView(d, JAN), 'the cached views, not new ones');
  assert.ok(readyToAssign(d, NOV, NOV) === -300000, 'with the clock in November, November is not an earlier month');
  await showBudget(d);
  assert.ok(title() === 'December 2026' && eyebrow() === 'Ready to assign' && headerFigure() === '$0.00');
  await prevMonth();
  assert.ok(title() === 'November 2026' && eyebrow() === 'Ready to assign · today' && headerFigure() === '$0.00', eyebrow() + ' ' + headerFigure());
  assert.ok(!/3,000\.00/.test(text(header())) && !screenText().includes('-$3,000.00') && !screenText().includes('−$3,000.00'), 'no -$3,000.00 anywhere on November\'s page');
  assert.ok(hasCls(find(n => hasCls(n, 'rta') && within(n, header()), 'figure'), 'ok'), 'not shown as a shortfall');
  assert.ok(find(n => hasCls(n, 'rtabtn'), 'the figure\'s button').attributes['aria-label'] === 'Ready to assign today: the bank check for the end of November');
  await prevMonth();
  assert.ok(title() === 'October 2026' && eyebrow() === 'Ready to assign · today' && headerFigure() === '$0.00' && !screenText().includes('6,000.00'));
  await nextMonth(); await nextMonth(); await nextMonth();
  assert.ok(title() === 'January 2027' && eyebrow() === 'Ready to assign' && headerFigure() === '$0.00');
});

test('an earlier month\'s page: header, chips, Fill to targets, Needs, category sheet, Move, search and the tiles\' list all use today\'s $250.00', async () => {
  const d = await setup(THREE());
  assert.ok(monthView(d, NOW).ready_to_assign === 25000 && monthView(d, NOV).ready_to_assign === -300000 && monthView(d, OCT).ready_to_assign === -600000);
  await showBudget(d);
  assert.ok(headerFigure() === '$250.00' && eyebrow() === 'Ready to assign');
  await prevMonth();
  assert.ok(title() === 'November 2026' && eyebrow() === 'Ready to assign · today' && headerFigure() === '$250.00' && moneyHidden(header()));
  assert.ok(!/-\$3,000\.00|−\$3,000\.00|6,000\.00/.test(screenText()), 'no earlier month\'s own figure on the page');
  // Fill to targets: offered because today's Ready to assign is above $0.00; its dialog says nothing is short ($200.00 of $250.00).
  const chip = button('Fill to targets · $200.00');
  await click(chip);
  assert.ok(asked.length === 1 && asked[0].message.startsWith('Assign $200.00 to 2 categories to reach their targets?') && !asked[0].message.includes('more than you have'), asked[0]?.message);
  // A category's sheet: "Ready to assign: $250.00 · use all".
  await click(row('Rainy day'));
  assert.ok(text(sheet('catdetail')).includes('Ready to assign: $250.00 · use all'), 'the sheet\'s line');
  await click(button('use all', sheet('catdetail')));
  assert.ok(button('+ $250.00', sheet('catdetail')), 'use all fills in today\'s figure');
  // Move…: Ready to assign as the other side, with today's figure, and it limits what moves in.
  await click(button('Move…', sheet('catdetail')));
  const move = sheet('movesheet');
  assert.ok(text(move).includes('Ready to assign ($250.00)'), 'Move sheet option');
  await click(button('Into Rainy day', move));
  await type(find(n => n.localName === 'input' && within(n, move), 'amount'), '250.01');
  assert.ok(text(move).includes('Only $250.00 available there.') && isOff(find(n => n.localName === 'button' && hasCls(n, 'primary') && within(n, move), 'Move')));
  await type(find(n => n.localName === 'input' && within(n, move), 'amount'), '250');
  assert.ok(!text(move).includes('Only ') && !isOff(find(n => n.localName === 'button' && hasCls(n, 'primary') && within(n, move), 'Move')));
  await click(button('Cancel', move));
  await closeSheet('catdetail');
  // Needs: today's $250.00 covers both ($200.00), so each button gives the whole need.
  await click(needsTab());
  const needs = () => byCls('needfund').map(text).join(' | ');
  assert.ok(needs() === '+$100.00 | +$100.00' && byCls('needfund').every(n => !isOff(n)) && !screenText().includes('Ready to Assign has') && !screenText().includes('Ready to Assign is empty'), needs());
  await click(button('Groups'));
  // The Cash to cover tile's list: the row's sheet has today's figure too.
  await click(find(n => n.localName === 'button' && hasCls(n, 't-cash'), 'Cash to cover'));
  await click(row('Groceries'));
  assert.ok(text(sheet('catdetail')).includes('Ready to assign: $250.00 · use all'), 'in the tile\'s list');
  await closeSheet('catdetail');
  await click(button('Show all'));
  // Search: matching categories open the same sheet.
  const box = find(n => n.localName === 'input' && n.attributes.type === 'search', 'search box');
  await type(box, 'Rainy');
  await act(() => pause());
  await click(row('Rainy day'));
  assert.ok(text(sheet('catdetail')).includes('Ready to assign: $250.00 · use all'), 'in search results');
  await closeSheet('catdetail');
});

test('Fill to targets on an earlier month\'s page with less than it needs: the dialog counts against today\'s figure', async () => {
  const d = await setup(THREE(100000));   // today's Ready to assign: $50.00
  assert.ok(monthView(d, NOW).ready_to_assign === 5000);
  await showBudget(d);
  await prevMonth();
  assert.ok(headerFigure() === '$50.00');
  await click(button('Fill to targets · $200.00'));
  assert.ok(asked[0].message.endsWith('That\'s $150.00 more than you have in Ready to Assign ($50.00).'), asked[0].message);
});

test('assigning on an earlier month\'s page moves the shown figure cent for cent, and the Needs buttons stop at $0.00', async () => {
  let d = await setup(THREE(100000));   // today's Ready to assign: $50.00
  await showBudget(d);
  await prevMonth();
  await click(needsTab());
  assert.ok(byCls('needfund').map(text).join(' | ') === '+$50.00 | +$50.00', 'each button gives what there is: ' + byCls('needfund').map(text).join(' | '));
  assert.ok(screenText().includes('Ready to Assign has $50.00: buttons fund what they can.'));
  await click(byCls('needfund')[0]);
  d = await again();
  assert.ok(monthView(d, NOW).ready_to_assign === 0 && readyToAssign(d, NOV) === 0 && headerFigure() === '$0.00', 'all of it is assigned: ' + headerFigure());
  assert.ok(d.months.filter(b => b.month === NOV).reduce((s, b) => s + b.assigned, 0) === 305000, 'the $50.00 went into November');
  assert.ok(byCls('needfund').length === 2 && byCls('needfund').every(isOff) && screenText().includes('Ready to Assign is empty, so there\'s nothing to fund these with yet.'), 'nothing more can be funded');
  assert.ok(!byCls('chip').some(n => text(n).startsWith('Fill to targets')), 'no Fill chip with nothing to assign');
  // Un-assigning in November gives it back to today's figure, cent for cent.
  await click(button('Groups'));
  await click(row('Rainy day'));
  assert.ok(text(sheet('catdetail')).includes('Nothing left in Ready to Assign'));
  const box = find(n => n.localName === 'input' && n.attributes['aria-label'] === 'Assigned this month' && within(n, sheet('catdetail')), 'Assigned box');
  await type(box, '987.65');
  await act(() => fire(box, Object.keys(box.listeners).some(k => k.toLowerCase() === 'blur') ? 'blur' : 'focusout')); await act(() => pause());
  d = await again();
  assert.ok(monthView(d, NOW).ready_to_assign === 1235 && headerFigure() === '$12.35', 'lowering November\'s Assigned by $12.35 raises today\'s figure by $12.35: ' + headerFigure());
  assert.ok(text(sheet('catdetail')).includes('Ready to assign: $12.35 · use all'));
  // Add: the sheet's own way in.
  await type(find(n => n.localName === 'input' && n.attributes['aria-label'] === 'Amount to add' && within(n, sheet('catdetail')), 'Add box'), '12.35');
  await click(button('+ $12.35', sheet('catdetail')));
  d = await again();
  assert.ok(monthView(d, NOW).ready_to_assign === 0 && headerFigure() === '$0.00');
  await closeSheet('catdetail');
  // And the engine's own November figure moved by the same cents (bookkeeping, not shown): -$3,200.00 before.
  assert.ok(monthView(d, NOV).rta_raw === -325000);
});

test('covering an earlier month\'s overspending: the Cover sheet offers today\'s Ready to assign, and takes it from there', async () => {
  let d = await setup(THREE());
  await showBudget(d);
  await prevMonth();
  await click(row('Groceries'));
  await click(button('Cover $50.00', sheet('catdetail')));
  const rows = inBody('tlrow').map(text);
  assert.ok(rows.length === 1 && rows[0].includes('Ready to assign') && rows[0].includes('$250.00 not given a job yet') && rows[0].includes('Cover $50.00'), rows.join(' | '));
  assert.ok(inBody('tlrow').every(moneyHidden));
  await click(inBody('tlrow')[0]);
  d = await again();
  assert.ok(monthView(d, NOW).ready_to_assign === 20000 && headerFigure() === '$200.00', headerFigure());
  assert.ok(monthView(d, NOV).groups.flatMap(g => g.rows).find(r => r.id === 'groc').available === 0, 'November\'s Groceries is covered');
});

test('"Take from December\'s money" on November\'s page: the $50.00 comes off December\'s Ready to assign, which is the figure the page shows', async () => {
  let d = await setup(THREE(102000));   // today's Ready to assign: $30.00, less than the $50.00 to cover
  await showBudget(d);
  await prevMonth();
  assert.ok(headerFigure() === '$30.00');
  await click(row('Groceries'));
  await click(button('Cover $50.00', sheet('catdetail')));
  const rows = inBody('tlrow').map(text);
  assert.ok(rows[0].includes('Ready to assign') && rows[0].includes('$30.00 not given a job yet') && rows[0].includes('Take $30.00'), rows.join(' | '));
  const next = find(n => hasCls(n, 'coverpick') && within(n, doc.body), 'Take from next month\'s money');
  assert.ok(text(next).includes('Take from December\'s money') && text(next).includes('$50.00 comes off December\'s Ready to assign'), text(next));
  await click(next);
  d = await again();
  assert.ok(monthView(d, NOW).ready_to_assign === -2000 && headerFigure() === '-$20.00' && eyebrow() === 'Ready to assign · today', headerFigure());
  assert.ok(text(header()).includes('after $50.00 that covered November\'s overspending') && screenText().includes('↪ Owed to December'));
  await nextMonth();
  assert.ok(headerFigure() === '-$20.00' && eyebrow() === 'Ready to assign', 'December\'s own page: the same figure');
});

test('Review of an earlier month: "Start <next month>" shows today\'s figure when that month is over too', async () => {
  const d = await setup(THREE());
  await show(h(Review, { data: d, month: OCT, onClose() {} }));
  assert.ok(sheetText().includes('November\'s targetsReady to assign today: $250.00 · November\'s targets need $200.00') && !sheetText().includes('Start November'), sheetText().slice(-200));
  assert.ok(!isOff(button('Fill to targets')) && !/-\$\d/.test(sheetText().split('Ready to assign today')[1]));
  await show(h(Review, { data: d, month: NOV, onClose() {} }));
  assert.ok(sheetText().includes('Start DecemberReady to assign in December: $250.00'), sheetText().slice(-200));
  // Nothing to assign today: Fill is off for a month that is over, as it is for this one.
  const d0 = await setup(EXAMPLE);
  await show(h(Review, { data: { ...d0, categories: d0.categories.map(c => (c.id === 'fun' ? { ...c, target: 5000 } : c)) }, month: OCT, onClose() {} }));
  assert.ok(sheetText().includes('Ready to assign today: $0.00 · November\'s targets need') && isOff(button('Fill to targets')));
});

test('Report: an earlier month\'s summary has no Ready to assign row; this month\'s and a later month\'s have theirs', async () => {
  const d = await setup(THREE());
  const summary = () => all(root).filter(n => n.localName === 'tr' && n.childNodes.length === 2).map(text);
  await show(h(Report, { data: d, month: NOV }));
  assert.ok(summary().join(' | ') === 'Income$3,000.00 | Spent from categories-$2,050.00 | Assigned this month$3,000.00 | Available in categories$1,850.00', summary().join(' | '));
  assert.ok(!/3,000\.00.*-\$3,000\.00/.test(summary().join(' ')) && !screenText().includes('-$3,000.00'));
  await show(h(Report, { data: d, month: NOW }));
  assert.ok(summary().pop() === 'Ready to assign$250.00', summary().join(' | '));
  await show(h(Report, { data: d, month: JAN }));
  assert.ok(summary().pop() === 'Ready to assign$250.00');
});

test('Budget table, wide and phone: earlier months show a dash in the Ready to assign row, this month and later ones their figure', async () => {
  const d = await setup(THREE());
  const totRow = () => all(root).filter(n => n.localName === 'tr' && hasCls(n, 'tot')).map(tr => tr.childNodes.filter(c => c.localName === 'td').map(text).filter((t, i) => i === 0 || t !== ''));
  globalThis.innerWidth = 1200;
  try {
    await show(h(Grid, { data: d }));
    assert.ok(totRow().length === 1 && totRow()[0].join(' | ') === 'Ready to assign | — | — | — | $250.00', totRow()[0].join(' | '));
    const cells = all(root).filter(n => n.localName === 'td' && within(n, all(root).find(x => hasCls(x, 'tot'))) && text(n) === '—');
    assert.ok(cells.length === 3 && cells.every(n => !hasCls(n, 'neg') && !hasCls(n, 'pos')), 'a dash is not red or green');
    await click(button('Later'));
    assert.ok(totRow()[0].join(' | ') === 'Ready to assign | — | — | $250.00 | $250.00', totRow()[0].join(' | '));
  } finally { globalThis.innerWidth = 412; }
  await show(h(Grid, { data: d }));
  assert.ok(totRow().length === 1 && totRow()[0].join(' | ') === 'Ready to assign | — | — | — | 250', totRow()[0].join(' | '));
  assert.ok(!/3,000|6,250|3\.0k|6\.3k/.test(totRow()[0].join(' ')));
  await click(button('Later'));
  assert.ok(totRow()[0].join(' | ') === 'Ready to assign | — | — | 250 | 250', totRow()[0].join(' | '));
});

// ---- Bank check and Money check of an earlier month -----------------------------------------------------------
const openCheck = async () => { await click(find(n => hasCls(n, 'rtabtn'), 'the figure\'s button')); return sheet('readysheet'); };
/** The Bank check card: its lines before "Should be in the bank", that total, the accounts' total. */
function bankCheck() {
  const card = find(n => hasCls(n, 'inner') && within(n, sheet('readysheet')), 'the Bank check card');
  const rl = all(card).filter(n => hasCls(n, 'rl'));
  const at = rl.findIndex(n => text(n).startsWith('Should be in the bank'));
  const bankAt = rl.findIndex(n => text(n).startsWith('Your bank accounts'));
  return { card, lines: rl.slice(0, at).map(text), total: cents(text(rl[at])), accounts: rl.slice(at + 1, bankAt).map(text), bank: cents(text(rl[bankAt])), text: text(card) };
}
test('Bank check of an earlier month: no Ready to assign line; "Not in a category" and the rest add up to that month\'s bank balances', async () => {
  const d = await setup(THREE());
  await showBudget(d);
  await prevMonth();
  await openCheck();
  let c = bankCheck();
  assert.ok(c.text.startsWith('Bank check · end of November'), c.text.slice(0, 60));
  assert.ok(c.lines.join(' | ') === 'Not in a category$0.00 | In categories$1,900.00', c.lines.join(' | '));
  // What the first line is: on a line of its own under it, at the card's full width (not squeezed beside the amount).
  const note = byCls('pastln', c.card);
  assert.ok(note.length === 1 && text(note[0]) === 'Cash in budget accounts at the end of November, less the categories\' Available then (overspending taken off).' && note[0].parentNode === c.card, 'the explanation is its own line');
  assert.ok(!c.lines.some(l => l.startsWith('Ready to assign')) && !/3,000\.00/.test(c.text), 'no line called Ready to assign, no -$3,000.00');
  assert.ok(c.lines.reduce((s, l) => s + cents(l), 0) === c.total && c.total === 190000, 'the lines add up to Should be in the bank');
  assert.ok(c.bank === 185000 && c.text.includes('$50.00 less in the bank than budgeted'), 'November\'s $50.00 of cash overspending is the difference, as before');
  // The same total the month's own figures always gave: its Ready to assign + In categories + assigned later.
  const v = monthView(d, NOV);
  assert.ok(c.total === v.ready_to_assign + 190000 + v.assigned_future - v.borrowed_from_next);
  assert.ok(c.text.includes('Compare "Your bank accounts" with what your bank showed at the end of November. Overspending isn\'t taken off the In categories line.'));
  assert.ok(c.text.includes('Ready to assign at the top of the page is today\'s figure, $250.00. This check stops at the end of November, so it has no Ready to assign line.'));
  assert.ok(moneyHidden(c.card), 'every amount blurs with Hide balances');
  // No hold was made in November, and none can be made from a month that is over: one tab.
  const tabs = all(sheet('readysheet')).filter(n => n.attributes.role === 'tab').map(text);
  assert.ok(tabs.join(' | ') === 'Bank check', tabs.join(' | '));
  await closeSheet('readysheet');
  // This month's check is as it was: Ready to assign first, and the Hold tab.
  await nextMonth();
  await openCheck();
  c = bankCheck();
  assert.ok(c.lines[0] === 'Ready to assign$250.00' && c.text.startsWith('Bank check ') && !c.text.includes('end of') && !c.text.includes('today\'s figure'), c.lines.join(' | '));
  assert.ok(all(sheet('readysheet')).filter(n => n.attributes.role === 'tab').map(text).join(' | ') === 'Bank check | Hold for January');
  assert.ok(c.lines.reduce((s, l) => s + cents(l), 0) === c.total);
});

test('November covered $50.00 with December\'s money: the header is December\'s figure with its own note, and both checks add up', async () => {
  const s = THREE();
  s.assigned[NOV].groc = 55000; s.assigned[NOW][BORROW] = -5000;
  const d = await setup(s);
  assert.ok(monthView(d, NOW).ready_to_assign === 20000 && monthView(d, NOW).borrowed_by_prev === 5000 && monthView(d, NOV).borrowed_from_next === 5000 && monthView(d, NOV).ready_to_assign === -300000);
  await showBudget(d);
  const decHeader = text(header());
  assert.ok(decHeader.includes('$200.00') && decHeader.includes('after $50.00 that covered November\'s overspending'), decHeader);
  assert.ok(screenText().includes('↩ Paying back November'));
  await prevMonth();
  // The same figure and the same note (it is December's figure); November's own borrow is the row below.
  assert.ok(eyebrow() === 'Ready to assign · today' && headerFigure() === '$200.00');
  assert.ok(text(header()).includes('after $50.00 that covered November\'s overspending') && !text(header()).includes('of December\'s money covered overspending'), text(header()));
  assert.ok(screenText().includes('↪ Owed to December') && moneyHidden(header()));
  // Money check: Cash − In categories − Not in a category = $0.00, to the cent; the borrow is said in words, not summed.
  await click(find(n => hasCls(n, 'between') && within(n, find(x => hasCls(x, 'mcheck'), 'Money check')), 'Money check\'s heading'));
  const ln = byCls('ln', find(x => hasCls(x, 'mcheck'), 'Money check')).map(text);
  assert.ok(ln.join(' | ') === 'Cash in budget accounts$1,850.00 | − In categories$1,900.00 | − Not in a category-$50.00 | = Unaccounted$0.00 ✓', ln.join(' | '));
  assert.ok(cents(ln[0]) - cents(ln[1]) - cents(ln[2]) === cents(ln[3]));
  assert.ok(byCls('pastln', find(x => hasCls(x, 'mcheck'), 'Money check')).map(text).join(' | ') === 'Cash in budget accounts at the end of November that was in no category. | November took $50.00 of December\'s money to cover overspending.');
  assert.ok(byCls('ln', find(x => hasCls(x, 'mcheck'), 'Money check')).every(moneyHidden));
  // Bank check: what was in no category was $50.00 short, and the total is the bank's.
  await openCheck();
  const c = bankCheck();
  assert.ok(c.lines.length === 2 && cents(c.lines[0]) === -5000 && c.lines[1] === 'In categories$1,900.00' && c.total === 185000 && c.bank === 185000 && c.text.includes('✓ Matches your bank accounts'), c.lines.join(' | '));
  assert.ok(!c.text.includes('Taken from December'), 'no borrow line: the first line already has it');
  const v = monthView(d, NOV);
  assert.ok(c.total === v.ready_to_assign + 190000 + v.assigned_future - v.borrowed_from_next, 'the same total as the month\'s own figures give');
  await closeSheet('readysheet');
  // December's page keeps the lines it had.
  await nextMonth();
  const now = byCls('ln', find(x => hasCls(x, 'mcheck'), 'Money check')).map(text);
  assert.ok(now.join(' | ').includes('− Held for future months$0.00 | − Ready to assign$200.00 | = Unaccounted$0.00'), now.join(' | '));
});

test('Money check of an earlier month without a borrow: three lines that add up, no Ready to assign', async () => {
  const d = await setup(THREE());
  await showBudget(d);
  await prevMonth();
  await click(find(n => hasCls(n, 'between') && within(n, find(x => hasCls(x, 'mcheck'), 'Money check')), 'Money check\'s heading'));
  const ln = byCls('ln', find(x => hasCls(x, 'mcheck'), 'Money check')).map(text);
  assert.ok(ln.join(' | ') === 'Cash in budget accounts$1,850.00 | − In categories$1,850.00 | − Not in a category$0.00 | = Unaccounted$0.00 ✓', ln.join(' | '));
});

test('a hold made by a month that is over: shown as "Held for December", released without changing today\'s figure; no new hold', async () => {
  const s = THREE();
  s.assigned[NOW][HOLD] = 10000;   // held in November for December
  let d = await setup(s);
  assert.ok(monthView(d, NOW).ready_to_assign === 25000 && monthView(d, NOV).held_for_next === 10000);
  await showBudget(d);
  assert.ok(text(header()).includes('includes $100.00 held from November'));
  await prevMonth();
  assert.ok(headerFigure() === '$250.00' && text(header()).includes('includes $100.00 held from November') && !text(header()).includes('holding $100.00 for December'), text(header()));
  assert.ok(button('Review') && !all(root).some(n => n.localName === 'button' && text(n).startsWith('Hold for')), 'Review, not Hold, on a month that is over');
  const sh = await openCheck();
  const tabs = () => all(sheet('readysheet')).filter(n => n.attributes.role === 'tab');
  assert.ok(tabs().map(text).join(' | ') === 'Bank check | Held for December · $100.00', tabs().map(text).join(' | '));
  assert.ok(bankCheck().lines.length === 2 && bankCheck().lines.reduce((t, l) => t + cents(l), 0) === bankCheck().total, 'the hold is not a line of its own in a month that is over');
  await click(tabs()[1]);
  const t = text(sh);
  assert.ok(t.includes('November held $100.00 for December. A hold keeps money out of Ready to assign only until the month it is held for begins, so releasing this one does not change today\'s Ready to assign.'), t.slice(-260));
  assert.ok(!all(sh).some(n => n.localName === 'input') && !t.includes('Amount to hold') && moneyHidden(sh), 'no amount to type: only the release');
  await click(button('Release the hold', sh));
  d = await again();
  assert.ok(monthView(d, NOV).held_for_next === 0 && monthView(d, NOW).held_from_prev === 0 && monthView(d, NOW).ready_to_assign === 25000 && headerFigure() === '$250.00');
  assert.ok(!text(header()).includes('held from'));
});

test('a closed earlier month keeps its lock: today\'s figure is shown, nothing can be assigned', async () => {
  const d = await setup({ ...THREE(), prefs: { closed_through: NOV }, view: 'needs' });
  await showBudget(d);
  await prevMonth();
  assert.ok(eyebrow() === 'Ready to assign · today' && headerFigure() === '$250.00');
  assert.ok(screenText().includes('November 2026 is closed') && byCls('needfund').length === 2 && byCls('needfund').every(isOff), 'Needs buttons are off');
  await click(button('Groups'));
  await click(row('Rainy day'));
  const s = sheet('catdetail');
  assert.ok(text(s).includes('Month closed — assignments locked.'));
  const addrow = find(n => hasCls(n, 'addrow') && within(n, s), 'the Add row');
  assert.ok(/display:\s*none/.test(String(addrow.attributes.style || '')) || addrow.style.display === 'none' || /display:\s*none/.test(String(addrow.style.cssText || '')), 'the Add row is hidden');
});

test('Help says what an earlier month shows', () => {
  const flat = n => (n == null || n === false ? '' : typeof n === 'string' || typeof n === 'number' ? String(n) : Array.isArray(n) ? n.map(flat).join('') : flat(n.props?.children));
  const rta = flat(HELP.rta.body), bank = flat(HELP.bankcheck.body);
  assert.ok(rta.includes('On an earlier month\'s page this is still today\'s Ready to assign, marked today: only money you have now can be assigned, whichever month you are looking at.'));
  assert.ok(rta.includes('The bank check on that page is of the month\'s end, so it has no Ready to assign line.'));
  assert.ok(bank.includes('On an earlier month\'s page it checks the end of that month:') && bank.includes('Ready to assign is not part of it, because the figure at the top of the page is today\'s.'));
});

// ---- Generated budgets -------------------------------------------------------------------------------------------
const NG = Number(process.env.RTA_N || 40);
const cases = [];
for (let s = 1; s <= NG; s++) {
  const c = withBorrows(gen(s, B, [F.planRoll]), B);
  // Some targets, so Needs and Fill to targets have something to say.
  const r = rng(s * 31 + 5);
  cases.push({ ...c, d: { ...c.d, categories: c.d.categories.map(k => (k.id !== 'pay' && r() < 0.5 ? { ...k, target: (1 + Math.floor(r() * 40)) * 1000, goal_type: 'monthly' } : k)) } });
}
const MONTHS = [-3, -2, -1, 0, 1, 2].map(n => addMonths(NOW, n));
const lent = v => v.ready_to_assign - v.rta_raw;

test(`${NG} generated budgets: an earlier month's shown figure is this month's; assigning there moves this month's figure before borrows cent for cent, and the shown one too where nothing is borrowed`, () => {
  let shown = 0, borrowed = 0;
  for (const { d, info } of cases) {
    const v0 = monthView(d, NOW);
    for (const m of MONTHS) assert.ok(readyToAssign(d, m) === monthView(d, m < NOW ? NOW : m).ready_to_assign, `seed ${info.seed} ${m}`);
    for (const m of MONTHS.filter(x => x < NOW)) for (const cat of GCATS) for (const x of [1, 2500, 100000, -1, -3300]) {
      const d1 = addAsg(d, cat, m, x), v1 = monthView(d1, NOW);
      assert.ok(v1.rta_raw === v0.rta_raw - x, `seed ${info.seed}: ${cat} ${m} ${x}: before borrows ${v0.rta_raw} -> ${v1.rta_raw}`);
      if (lent(v0) === 0 && lent(v1) === 0) { shown++; assert.ok(readyToAssign(d1, m) === readyToAssign(d, m) - x, `seed ${info.seed}: ${cat} ${m} ${x}: shown ${readyToAssign(d, m)} -> ${readyToAssign(d1, m)}`); }
      // With money borrowed from later months the shown figure moves as this month's own page has it (a borrow
      // counts only as far as it is needed: monthView), which is not always cent for cent.
      else { borrowed++; assert.ok(readyToAssign(d1, m) === v1.ready_to_assign, `seed ${info.seed}: with a borrow, still this month's figure`); }
      // Assigning all of a positive shown figure leaves exactly $0.00.
      const have = readyToAssign(d, m);
      if (have > 0 && lent(v0) === 0) assert.ok(readyToAssign(addAsg(d, cat, m, have), m) === 0, `seed ${info.seed}: ${cat} ${m}: all ${have} assigned leaves $0.00`);
    }
  }
  assert.ok(shown > 100 && borrowed > 0, `both kinds were tried: ${shown} without a borrow, ${borrowed} with`);
});

test(`${NG} generated budgets: the engine's figures are what they were, every month`, { skip: noBase }, () => {
  const nums = (Bx, Fx, d) => MONTHS.map(m => { const v = Bx.monthView(d, m), mc = Fx.moneyCheck(d, m); return [m, v.ready_to_assign, v.rta_raw, v.assigned_future, v.held_for_next, v.held_from_prev, v.borrowed_from_next, v.borrowed_by_prev, v.cash, v.totals.assigned, v.totals.activity, v.totals.available, mc.rta, mc.held, mc.unaccounted, ...v.groups.flatMap(g => g.rows.map(r => r.available))].join(','); }).join(';');
  for (const { d, info } of cases) same(nums(B, F, d), nums(Old.B, Old.F, d), `seed ${info.seed}`);
});

test(`${NG} generated budgets: an earlier month's Bank check has no Ready to assign line, adds up, and totals what the month's own figures total`, async () => {
  let laterBorrow = 0, n = 0;
  PAUSE = 6;
  for (const { d, info } of cases.slice(0, Math.min(NG, 40))) {
    localStorage.m = { 'budget.catSort': 'groups', 'budget.reviewedMonth': NOV, 'budget.lastSeenMonth': NOW };
    await showBudget(d);
    for (const m of [NOV, OCT]) {
      await prevMonth();
      assert.ok(eyebrow() === 'Ready to assign · today' && headerFigure() === fmt(monthView(d, NOW).ready_to_assign), `seed ${info.seed} ${m}: header ${headerFigure()}`);
      await openCheck();
      const c = bankCheck(), v = monthView(d, m);
      assert.ok(c.lines[0].startsWith('Not in a category') && !c.lines.some(l => l.startsWith('Ready to assign') || l.startsWith('Held for') || l.startsWith('Taken from')), `seed ${info.seed} ${m}: ${c.lines.join(' | ').slice(0, 200)}`);
      assert.ok(cents(c.lines[0]) === v.cash - v.totals.available, `seed ${info.seed} ${m}: the first line`);
      assert.ok(c.lines.reduce((s, l) => s + cents(l), 0) === c.total, `seed ${info.seed} ${m}: lines add up`);
      // The month's own figures (what this check was built from before): the same total, apart from borrows
      // recorded two or more months later, which are no part of this month's end.
      const later = v.ready_to_assign - v.rta_raw - v.borrowed_from_next;
      const cov = B.coverageAsOf(d, m), cards = d.accounts.filter(a => !a.closed && !a.deleted && a.type === 'credit' && B.balances([a], d.txs.filter(t => t.date.slice(0, 7) <= m))[0].balance !== 0).reduce((s, a) => s + (cov[a.id]?.ready || 0), 0);
      const inCats = v.groups.flatMap(g => g.rows).reduce((s, r) => s + Math.max(0, r.available), 0);
      assert.ok(c.total === v.ready_to_assign + inCats + v.assigned_future + cards - v.borrowed_from_next - later, `seed ${info.seed} ${m}: total ${c.total}`);
      if (later) laterBorrow++;
      n++;
      assert.ok(moneyHidden(c.card), `seed ${info.seed} ${m}: amounts blur`);
      await closeSheet('readysheet');
    }
  }
  PAUSE = 30;
  assert.ok(n >= 40, `${n} checks (${laterBorrow} with a borrow recorded later)`);
});

test(`${NG} generated budgets: this month's and later months' pages, sheets, tables and reports read exactly as before; earlier months' pages differ`, { skip: noBase }, async () => {
  const lsm = () => ({ 'budget.catSort': 'groups', 'budget.reviewedMonth': NOV, 'budget.lastSeenMonth': NOW });
  const walk = async (C, d, sort) => {
    const out = {};
    localStorage.m = { ...lsm(), 'budget.catSort': sort };
    await showBudget(d, C);
    out.now = screenText();
    await click(find(n => hasCls(n, 'rtabtn'), 'figure'));
    out.nowCheck = sheetText();
    await click(all(doc.body).filter(n => n.attributes.role === 'tab')[1]);
    out.nowHold = sheetText();
    await closeSheet('readysheet');
    await click(find(n => hasCls(n, 'between') && within(n, find(x => hasCls(x, 'mcheck'), 'Money check')), 'Money check'));
    out.nowMoney = text(find(x => hasCls(x, 'mcheck'), 'Money check'));
    await nextMonth();
    out.next = screenText();
    await click(find(n => hasCls(n, 'rtabtn'), 'figure'));
    out.nextCheck = sheetText();
    await closeSheet('readysheet');
    await nextMonth();
    out.next2 = screenText();
    await prevMonth(); await prevMonth(); await prevMonth();
    out.past = screenText();
    return out;
  };
  let pages = 0;
  PAUSE = 6;
  for (const [i, { d, info }] of cases.entries()) {
    const sort = ['groups', 'needs', 'remaining', 'spent'][i % 4];
    const a = await walk(Budget, d, sort), b = await walk(Old.Budget, d, sort);
    for (const k of ['now', 'nowCheck', 'nowHold', 'nowMoney', 'next', 'nextCheck', 'next2']) { same(a[k], b[k], `seed ${info.seed} (${sort}) ${k}:`); pages++; }
    assert.ok(a.past !== b.past && a.past.includes('Ready to assign · today') && !b.past.includes('· today'), `seed ${info.seed}: an earlier month's page is the one that changed`);
    if (i % 3) continue;
    // Report and Review of this month and next; the tables with only this month and later ones in view.
    for (const m of [NOW, JAN]) {
      await show(h(Report, { data: d, month: m })); const r1 = screenText().replace(/Generated [^·]*·/, '');
      await show(h(Old.Report, { data: d, month: m })); same(r1, screenText().replace(/Generated [^·]*·/, ''), `seed ${info.seed} report ${m}:`);
    }
    for (const m of [NOV, NOW]) {
      await show(h(Review, { data: d, month: m, onClose() {} })); const r1 = sheetText();
      await show(h(Old.Review, { data: d, month: m, onClose() {} })); same(r1, sheetText(), `seed ${info.seed} review ${m}:`);
    }
    for (const w of [1200, 412]) {
      globalThis.innerWidth = w;
      try {
        const table = async C => { await show(h(C, { data: d })); for (let k = 0; k < 3; k++) await click(button('Later')); return screenText(); };
        same(await table(Grid), await table(Old.Grid), `seed ${info.seed} table at ${w}:`);
      } finally { globalThis.innerWidth = 412; }
    }
  }
  PAUSE = 30;
  assert.ok(pages >= NG * 7);
});

test('a large budget: an earlier month\'s page needs this month\'s view too, which this month\'s page has already worked out', async () => {
  // Three years, about 16,000 transactions.
  const r = rng(77), int = (a, b) => a + Math.floor(r() * (b - a + 1));
  const cats = Array.from({ length: 40 }, (_, i) => ({ id: 'c' + i, group_id: 'g' + (i % 4), name: 'Demo category ' + i, sort: i, target: i % 3 ? 20000 : 0, goal_type: 'monthly', note: '' }));
  const months = [], txs = [];
  for (let k = 35; k >= -1; k--) {
    const m = addMonths(NOW, -k);
    if (k >= 0) txs.push({ id: 'p' + m, account_id: 'chk', amount: 900000, date: m + '-01', category_id: null, payee: 'Paycheck' });
    for (const c of cats) months.push({ category_id: c.id, month: m, assigned: 20000 });
    if (k >= 0) for (let i = 0; i < 445; i++) txs.push({ id: m + i, account_id: i % 5 ? 'chk' : 'visa', amount: -int(100, 3300), date: `${m}-${String(int(1, 28)).padStart(2, '0')}`, category_id: 'c' + int(0, 39), payee: 'Demo Shop' });
  }
  const mk = () => ({ accounts: [{ id: 'chk', name: 'Demo Checking', type: 'checking', on_budget: 1, sort: 0 }, { id: 'visa', name: 'Visa Demo', type: 'credit', on_budget: 1, sort: 1 }],
    groups: [0, 1, 2, 3].map(i => ({ id: 'g' + i, name: 'Group ' + i, sort: i })), categories: cats, months: [...months], txs: [...txs], scheduled: [], rules: [], prefs: {} });
  assert.ok(txs.length > 16000);
  const ms = fn => { const t = performance.now(); fn(); return performance.now() - t; };
  const best = fn => Math.min(...[0, 1, 2, 3, 4, 5, 6, 7].map(fn));
  for (let i = 0; i < 3; i++) { const d = mk(); monthView(d, NOV); monthView(d, NOW); }   // warm up
  // The engine: one month's view against that month's and this month's (new arrays each time: nothing cached).
  const one = best(() => { const d = mk(); return ms(() => monthView(d, NOV)); });
  const two = best(() => { const d = mk(); return ms(() => { monthView(d, NOV); readyToAssign(d, NOV); }); });
  const cached = (() => { const d = mk(); monthView(d, NOW); monthView(d, NOV); return ms(() => { for (let i = 0; i < 1000; i++) readyToAssign(d, NOV); }) / 1000; })();
  // The screen: this month's page, then one step back (the page a person sees), each on new data.
  localStorage.m = { 'budget.catSort': 'remaining', 'budget.reviewedMonth': NOV, 'budget.lastSeenMonth': NOW };
  const page = [], back = [];
  for (let i = 0; i < 3; i++) {
    const d = mk();
    let t = performance.now(); await act(() => render(null, root)); await act(() => render(h(Budget, { data: d }), root)); page.push(performance.now() - t);
    await act(() => pause());
    const b = button('Previous month');
    t = performance.now(); await act(() => fire(b, 'click')); back.push(performance.now() - t);
    assert.ok(eyebrow() === 'Ready to assign · today' && headerFigure() === fmt(monthView(d, NOW).ready_to_assign));
  }
  const f = x => x.toFixed(1) + ' ms';
  console.log(`# rta-past perf (${txs.length} transactions): monthView of one earlier month ${f(one)}; that plus this month's ${f(two)}; readyToAssign once cached ${(cached * 1000).toFixed(2)} µs; this month's page ${f(Math.min(...page))}; one step back to last month's page ${f(Math.min(...back))}`);
  assert.ok(cached < 0.05, 'a cached lookup');
  assert.ok(two < one * 3 + 20, `one more month's view, no more: ${f(one)} -> ${f(two)}`);
  assert.ok(Math.min(...back) < Math.min(...page) * 2 + 100, `last month's page draws in the time this month's does: ${f(Math.min(...page))} / ${f(Math.min(...back))}`);
});

// ---- Round 2: an earlier month's Bank check is of that month's end in every line --------------------------------
const pay = (id, m, c, day = '10') => [{ id: id + 'a', account_id: 'chk', amount: -c, date: `${m}-${day}`, category_id: null, payee: 'Transfer', transfer_id: id }, { id: id + 'b', account_id: 'visa', amount: c, date: `${m}-${day}`, category_id: null, payee: 'Transfer', transfer_id: id }];
const CARDS = { payoff_category_id: 'pay', roll_card_overspending: '0', rolled_through: NOV };

/** The pieces of an earlier month's Bank check, worked out here from the transactions (no screen): which coverage is used is the caller's. */
function checkOf(d, m, cov) {
  const v = monthView(d, m);
  const inCats = v.groups.flatMap(g => g.rows).reduce((s, r) => s + Math.max(0, r.available), 0);
  const bal = {};
  for (const t of d.txs) if (t.date.slice(0, 7) <= m) bal[t.account_id] = (bal[t.account_id] || 0) + t.amount;
  const live = d.accounts.filter(a => !a.closed && !a.deleted);
  const bank = live.filter(a => a.on_budget && a.type !== 'credit' && a.type !== 'loan').reduce((s, a) => s + (bal[a.id] || 0), 0);
  const cards = live.filter(a => a.type === 'credit' && (bal[a.id] || 0) !== 0).reduce((s, a) => s + (cov[a.id]?.ready || 0), 0);
  return { bank, total: v.cash - v.totals.available + inCats + cards, cards, bal, v };
}
const NB = Number(process.env.RTA_NB || 300);
test(`${NB} generated budgets: an earlier month's Bank check, with what was set aside for cards at that month's end, is the check the budget gave when that month was the last one; a month with nothing to reconcile matches its bank`, () => {
  let n = 0, clean = 0, cleanOld = 0, cleanNew = 0, allOld = 0, allNew = 0, moved = 0;
  const odd = [];
  for (let s = 1; s <= NB; s++) {
    const { d, info } = withBorrows(gen(s, B, [F.planRoll]), B);
    for (const m of [-3, -2, -1].map(k => addMonths(NOW, k))) {
      n++;
      const cut = { ...d, txs: d.txs.filter(t => t.date.slice(0, 7) <= m), months: d.months.filter(b => b.month <= m) };
      const asOf = B.coverageAsOf(d, m), old = B.coverageAll(d, m);
      const a = checkOf(d, m, asOf), o = checkOf(d, m, old);
      if (a.total !== o.total) moved++;
      // Nothing an earlier month's page shows of its categories depends on what came after it.
      const rows = x => monthView(x, m).groups.flatMap(g => g.rows.map(r => `${r.id}:${r.assigned}:${r.activity}:${r.available}`)).join();
      same(rows(d), rows(cut), `seed ${info.seed} ${m}: the month's categories`);
      // The check as it was when `m` was the last month of the budget: Ready to assign + In categories + set aside.
      const vc = monthView(cut, m), cc = B.coverageAll(cut, m);
      assert.ok(vc.assigned_future === 0 && vc.borrowed_from_next === 0 && vc.ready_to_assign === vc.cash - vc.totals.available, `seed ${info.seed} ${m}: nothing after the month in the cut budget`);
      const then = checkOf(cut, m, cc);
      assert.ok(a.total === then.total && a.bank === then.bank && a.total === vc.ready_to_assign + (then.total - then.cards - (vc.cash - vc.totals.available)) + then.cards, `seed ${info.seed} ${m}: ${a.total} / then ${then.total}`);
      for (const c of d.accounts.filter(x => x.type === 'credit')) {
        const x = asOf[c.id];
        assert.ok(x.debt === Math.max(0, -(a.bal[c.id] || 0)) && x.ready >= 0 && x.ready + x.uncovered === x.debt, `seed ${info.seed} ${m} ${c.id}: the card's debt is its balance at the month's end, and its two parts add up`);
      }
      if (a.total === a.bank) allNew++;
      if (o.total === o.bank) allOld++;
      // Nothing to reconcile at the month's end, judged from the transactions and the page's rows alone: every
      // account on budget and open, no category below $0.00, every card purchase in a category, no card in credit.
      const cards = d.accounts.filter(x => x.type === 'credit');
      const isClean = d.accounts.every(x => x.on_budget && !x.closed && !x.deleted)
        && a.v.groups.every(g => g.rows.every(r => r.available >= 0))
        && !d.txs.some(t => t.date.slice(0, 7) <= m && cards.some(c => c.id === t.account_id) && !t.category_id && !t.transfer_id)
        && cards.every(c => (a.bal[c.id] || 0) <= 0);
      if (!isClean) continue;
      clean++;
      if (o.total === o.bank) cleanOld++;
      if (a.total === a.bank) cleanNew++; else odd.push(`seed ${info.seed} ${m}: ${a.total - a.bank}`);
    }
  }
  console.log(`# rta-past bank check of earlier months: ${n} month ends of ${NB} budgets; set aside for cards differs from the whole-history figure in ${moved}; matching the bank: ${allOld} before, ${allNew} now; of the ${clean} with nothing to reconcile: ${cleanOld} before, ${cleanNew} now`);
  assert.ok(odd.length === 0, `months with nothing to reconcile that do not match: ${odd.slice(0, 8).join(' | ')}`);
  assert.ok(clean >= 20 && moved > 50, `enough of both kinds: ${clean} clean, ${moved} moved`);
});

test('Bank check of October with a card: set aside, the Debts row and the verdict are October\'s, whatever was bought, paid or taken back since', async () => {
  // Visa Demo: $40.00 of Fun money in October, $80.00 of Groceries in November, $60.00 paid on Dec 2, and $25.00
  // taken back out of Card payoff in December. None of November's or December's is part of the end of October.
  const d = await setup({ payCat: true, prefs: CARDS,
    assigned: { [OCT]: { rent: 80000, groc: 10000, fun: 10000 }, [NOV]: { rent: 90000, groc: 10000 }, [NOW]: { rent: 100000, pay: -2500 } },
    txs: [inc(OCT, 100000), inc(NOV, 100000), inc(NOW, 100000), buy('f', OCT, 'fun', 4000, 'visa'), buy('g', NOV, 'groc', 8000, 'visa'), ...pay('p', NOW, 6000, '02')] });
  assert.ok(B.coverageAsOf(d, OCT).visa.ready === 4000 && B.coverageAsOf(d, OCT).visa.debt === 4000 && B.coverageAsOf(d, NOV).visa.ready === 12000);
  assert.ok(B.coverageAsOf(d, NOW) === B.coverageAll(d, NOW) && B.coverageAsOf(d, JAN) === B.coverageAll(d, JAN), 'nothing after the month: the whole-history figures themselves');
  assert.ok(B.coverageAll(d, OCT).visa.ready !== 4000, 'the whole-history figure counts what came after October');
  await showBudget(d);
  await prevMonth(); await prevMonth();
  let sh = await openCheck(), c = bankCheck();
  assert.ok(c.lines.join(' | ') === 'Not in a category$0.00 | In categories$960.00 | Set aside to pay cards (spent on a card, in the bank then)$40.00', c.lines.join(' | '));
  assert.ok(c.total === 100000 && c.bank === 100000 && c.text.includes('✓ Matches your bank accounts') && c.lines.reduce((t, l) => t + cents(l), 0) === c.total);
  assert.ok(text(sh).includes('Visa Demo · $40.00 ready to pay-$40.00') && text(sh).includes('What you owed at the end of October. Card spending you\'ve budgeted for is the "set aside" line above'), text(sh).slice(-260));
  assert.ok(moneyHidden(sh));
  await closeSheet('readysheet');
  await nextMonth();
  sh = await openCheck(); c = bankCheck();
  assert.ok(c.lines.some(l => l.startsWith('Set aside to pay cards') && cents(l) === 12000) && c.total === 200000 && c.bank === 200000 && c.text.includes('✓ Matches'), 'November: both purchases, no payment yet: ' + c.lines.join(' | '));
  assert.ok(text(sh).includes('Visa Demo · $120.00 ready to pay-$120.00'));
  await closeSheet('readysheet');
  // This month's check keeps its own wording and the whole-history figures.
  await nextMonth();
  sh = await openCheck(); c = bankCheck();
  assert.ok(c.lines[0].startsWith('Ready to assign') && text(sh).includes('What you owe. Card spending') && !text(sh).includes('in the bank then') && !text(sh).includes('What you owed'));
  assert.ok(c.lines.filter(l => l.startsWith('Set aside')).map(cents).join() === String(B.coverageAll(d, NOW).visa.ready));
});

// ---- Round 2: Card payoff is left out of what an earlier month's page assigns in bulk ---------------------------
const DEBT = fun => ({ payCat: true, prefs: CARDS, assigned: { [OCT]: { rent: 150000, groc: 60000, fun } },
  txs: [inc(OCT, 400000), { id: 'sb', account_id: 'visa', amount: -30000, date: OCT + '-02', category_id: 'pay', payee: 'Starting balance' }, ...pay('p1', NOV, 30000)] });
test('Fill to targets on an earlier month\'s page leaves Card payoff out: chip, dialog and toast say what is assigned, and today\'s figure falls by exactly that', async () => {
  // October's only shortfall is Card payoff's $300.00 (paid in full in November): nothing to fill there.
  let d = await setup(DEBT(10000));
  assert.ok(F.fillToTargets(d, OCT).map(f => f.id).join() === 'pay' && monthView(d, NOW).ready_to_assign === 150000);
  await showBudget(d);
  await prevMonth(); await prevMonth();
  assert.ok(title() === 'October 2026' && headerFigure() === '$1,500.00' && !all(root).some(n => n.localName === 'button' && text(n).startsWith('Fill to targets')), 'no Fill chip for Card payoff alone');
  assert.ok(!needsTab().childNodes.some(n => hasCls(n, 'needcount')), 'and nothing counted under Needs');
  // Fun money $60.00 below its target as well: the chip is Fun money's alone.
  d = await setup(DEBT(4000));
  assert.ok(F.fillToTargets(d, OCT).map(f => `${f.id}:${f.add}`).join() === 'fun:6000,pay:30000' && monthView(d, NOW).ready_to_assign === 156000);
  await showBudget(d);
  await prevMonth(); await prevMonth();
  assert.ok(headerFigure() === '$1,560.00');
  answer = true;
  await click(button('Fill to targets · $60.00'));
  assert.ok(asked.length === 1 && asked[0].message === 'Assign $60.00 to 1 category to reach their targets?\n\n• Fun money: +$60.00', asked[0]?.message);
  assert.ok(toasts.join('|') === 'Filled 1 categories to target', toasts.join('|'));
  d = await again();
  assert.ok(monthView(d, NOW).ready_to_assign === 150000 && headerFigure() === '$1,500.00', 'today\'s figure fell by the $60.00 the dialog named: ' + headerFigure());
  assert.ok(!d.months.some(b => b.category_id === 'pay' && b.assigned) && d.months.find(b => b.category_id === 'fun' && b.month === OCT).assigned === 10000, 'nothing was written into Card payoff');
  assert.ok(!all(root).some(n => n.localName === 'button' && text(n).startsWith('Fill to targets')));
  // This month's page still offers Card payoff its fill (unchanged): fillToTargets itself is as it was.
  const d2 = await setup({ ...DEBT(10000), txs: DEBT(10000).txs.slice(0, 2) });   // the debt not paid yet
  assert.ok(F.fillToTargets(d2, NOW).some(f => f.id === 'pay' && f.add === 30000));
  await showBudget(d2);
  assert.ok(F.fillToTargets(d2, NOW).length === 1 && button('Fill to targets · $300.00'));
});

test('"Assign like September" on October\'s page leaves Card payoff out; Review of September fills October\'s targets without it', async () => {
  const S = () => ({ payCat: true, prefs: CARDS, assigned: { [SEP]: { rent: 150000, pay: 5000 }, [OCT]: { groc: 60000 } },
    txs: [inc(SEP, 400000), inc(OCT, 100000), { id: 'sb', account_id: 'visa', amount: -30000, date: SEP + '-02', category_id: 'pay', payee: 'Starting balance' }, ...pay('p1', NOV, 30000)] });
  let d = await setup(S());
  assert.ok(F.assignLikeLastMonth(d, OCT).map(c => c.id).sort().join() === 'pay,rent');
  const before = monthView(d, NOW).ready_to_assign;
  await showBudget(d);
  await prevMonth(); await prevMonth();
  await click(button('Assign like September'));
  d = await again();
  assert.ok(toasts.join('|') === 'Assigned like September' && d.months.find(b => b.category_id === 'rent' && b.month === OCT)?.assigned === 150000 && !d.months.some(b => b.category_id === 'pay' && b.month === OCT && b.assigned), 'Rent copied, Card payoff not');
  assert.ok(monthView(d, NOW).ready_to_assign === before - 150000 && headerFigure() === fmt(before - 150000), 'today\'s figure fell by what was copied');
  // Review of September: October is over too, so its targets are filled from today's figure, Card payoff left out.
  d = await setup(S());
  const fills = F.fillToTargets(d, OCT);
  assert.ok(fills.some(f => f.id === 'pay') && fills.some(f => f.id === 'fun'));
  const total = fills.filter(f => f.id !== 'pay').reduce((t, f) => t + f.add, 0), n = fills.filter(f => f.id !== 'pay').length;
  await show(h(Review, { data: d, month: SEP, onClose() {} }));
  assert.ok(sheetText().includes(`October's targetsReady to assign today: ${fmt(before)} · October's targets need ${fmt(total)}`), sheetText().slice(-200));
  await click(button('Fill to targets'));
  const d1 = await load();
  assert.ok(toasts.pop() === `Filled ${n} categories for October` && monthView(d1, NOW).ready_to_assign === before - total && !d1.months.some(b => b.category_id === 'pay' && b.month === OCT && b.assigned), 'today\'s figure fell by the total the sheet named');
});

test('Card payoff\'s own sheet on an earlier month\'s page: nothing is added or moved in; a typed Assigned is written as typed and may leave today\'s figure where it is, which Help says', async () => {
  let d = await setup(DEBT(10000));
  await showBudget(d);
  await prevMonth(); await prevMonth();
  await click(row('Card payoff'));
  const s = sheet('catdetail'), t = text(s);
  assert.ok(!all(s).some(n => hasCls(n, 'addrow')) && !t.includes('use all') && !t.includes('Ready to assign:') && t.includes('Fund card debt on December\'s page'), 'no Add row, no Ready to assign line, a pointer to this month\'s page');
  const box = find(n => n.localName === 'input' && n.attributes['aria-label'] === 'Assigned this month' && within(n, s), 'Assigned box');
  await type(box, '300');
  await act(() => fire(box, Object.keys(box.listeners).some(k => k.toLowerCase() === 'blur') ? 'blur' : 'focusout')); await act(() => pause());
  d = await again();
  assert.ok(d.months.find(b => b.category_id === 'pay' && b.month === OCT).assigned === 30000 && monthView(d, NOW).ready_to_assign === 150000 && headerFigure() === '$1,500.00', 'written as typed; the payment made in November uses it, so today\'s figure stays: ' + headerFigure());
  const flat = n => (n == null || n === false ? '' : typeof n === 'string' || typeof n === 'number' ? String(n) : Array.isArray(n) ? n.map(flat).join('') : flat(n.props?.children));
  const rta = flat(HELP.rta.body);
  assert.ok(rta.includes('Assigning more in an earlier month lowers it, and lowering an assigned amount there raises it; where money was taken from a later month to cover overspending, the amount taken can change instead.'));
  assert.ok(rta.includes('The card payoff category is the exception: money assigned to it in an earlier month can go to card payments made since, and then today\'s figure does not move.'));
});

test('Help\'s sentence about assigning in an earlier month holds with a borrow: the figure moves, or the amount taken from the later month does', () => {
  // December is $100.00 short and January's money covers it: today's figure is $0.00.
  const base = { accounts: [{ id: 'chk', name: 'Demo Checking', type: 'checking', on_budget: 1, sort: 0 }], groups: [{ id: 'g0', name: 'Bills', sort: 0 }],
    categories: [{ id: 'rent', group_id: 'g0', name: 'Rent', sort: 0, target: 0, note: '' }], txs: [inc(OCT, 100000)], scheduled: [], rules: [], prefs: {} };
  const mk = (oct, borrow) => ({ ...base, months: [{ category_id: 'rent', month: OCT, assigned: oct }, { category_id: 'rent', month: NOW, assigned: 60000 }, { category_id: BORROW, month: JAN, assigned: -borrow }] });
  const fig = d => [readyToAssign(d, OCT), monthView(d, NOW).borrowed_from_next].join('/');
  assert.ok(fig(mk(50000, 10000)) === '0/10000');
  assert.ok(fig(mk(51000, 10000)) === '-1000/10000', 'assigning $10.00 more in October lowers today\'s figure');
  assert.ok(fig(mk(51000, 15000)) === '0/11000', '…or, where more was recorded as taken, raises what is taken from January instead');
  assert.ok(fig(mk(49000, 10000)) === '0/9000', 'lowering it by $10.00: the amount taken shrinks instead of the figure rising');
  assert.ok(fig(mk(30000, 10000)) === '10000/0', 'lowering it past the borrow raises the figure');
});

// ---- Round 2: the Cover sheet's sources on an earlier month's page -----------------------------------------------
// October: Groceries $50.00 overspent (cash). Fun money had $100.00 then and spent it in November ($0.00 today).
// Rainy day: $800.00 at the end of October, $1,200.00 at the end of November, $2,080.00 today. Today $20.00 is ready to assign.
const COVER = () => ({
  assigned: { [OCT]: { rent: 150000, groc: 60000, fun: 10000, save: 80000 }, [NOV]: { rent: 150000, groc: 60000, save: 90000 }, [NOW]: { rent: 150000, groc: 60000, save: 88000 } },
  txs: [inc(OCT, 300000), inc(NOV, 300000), inc(NOW, 300000), buy('r1', OCT, 'rent', 150000), buy('g1', OCT, 'groc', 65000), buy('r2', NOV, 'rent', 150000), buy('f2', NOV, 'fun', 10000), buy('s2', NOV, 'save', 50000), buy('r3', NOW, 'rent', 150000)],
});
const avail = (d, m, id) => monthView(d, m).groups.flatMap(g => g.rows).find(r => r.id === id).available;
test('Cover on an earlier month\'s page: a category gives only what it has kept since that month; one that has spent it since is not listed', async () => {
  let d = await setup(COVER());
  assert.ok(monthView(d, NOW).ready_to_assign === 2000 && avail(d, OCT, 'groc') === -5000 && avail(d, OCT, 'fun') === 10000 && avail(d, NOW, 'fun') === 0);
  assert.ok([OCT, NOV, NOW].map(m => avail(d, m, 'save')).join() === '80000,120000,208000');
  const src = F.coverSourcesPast(d, OCT, { exclude: ['groc'] });
  assert.ok(src.past && src.caps.save === 80000 && src.caps.fun === 0 && src.caps.groc === 0 && src.caps.rent === 0, 'the least each has had since October');
  assert.ok(src.free.map(f => `${f.id}:${f.amount}:${f.had}:${f.available}:${f.only}`).join() === 'save:80000:208000:208000:true' && !src.items.length && !src.goals.length, src.free.map(f => f.id + f.amount).join());
  // The old list, from October's own Available, offered Fun money its $100.00.
  const old = F.coverSources(d, OCT, monthView(d, OCT), { exclude: ['groc'] });
  assert.ok([...old.free, ...old.items].some(f => f.id === 'fun' && f.amount === 10000));
  await showBudget(d);
  await prevMonth(); await prevMonth();
  await click(row('Groceries'));
  await click(button('Cover $50.00', sheet('catdetail')));
  const rows = inBody('tlrow').map(text);
  assert.ok(rows.length === 2 && rows[0].includes('Ready to assign') && rows[0].includes('$20.00 not given a job yet') && rows[0].includes('Take $20.00'), rows.join(' | '));
  assert.ok(rows[1].includes('Rainy day') && rows[1].includes('Only $800.00 of its $2,080.00 can be taken in October') && rows[1].includes('Cover $50.00'), rows[1]);
  assert.ok(!rows.some(r => r.includes('Fun money')) && !text(sheet('coversheet')).includes('Fun money'), 'Fun money has nothing left today: not a source');
  assert.ok(inBody('tlrow').every(moneyHidden));
  await click(inBody('tlrow')[1]);
  d = await again();
  assert.ok(toasts.join('|') === 'Covered Groceries from Rainy day.', toasts.join('|'));
  assert.ok(avail(d, OCT, 'groc') === 0 && [OCT, NOV, NOW].map(m => avail(d, m, 'save')).join() === '75000,115000,203000' && monthView(d, NOW).ready_to_assign === 2000);
  for (const m of [OCT, NOV, NOW]) assert.ok(monthView(d, m).groups.every(g => g.rows.every(r => r.available >= 0)), `no category below $0.00 in ${m}`);
  // Next month's money for October is November's, a month that is over too: no page shows November's own Ready to assign.
  d = await setup(COVER());
  await showBudget(d);
  await prevMonth(); await prevMonth();
  await click(row('Groceries'));
  await click(button('Cover $50.00', sheet('catdetail')));
  const next = find(n => hasCls(n, 'coverpick') && within(n, doc.body), 'Take from next month\'s money');
  assert.ok(text(next).includes('Take from November\'s money') && text(next).includes('Covers it all now; $50.00 comes out of November\'s money') && !text(next).includes('Ready to assign'), text(next));
});

test('Cover on an earlier month\'s page when no category has kept anything since: the sheet says so for that month, though categories have money today', async () => {
  // Rainy day is spent in December; Rent holds $900.00 today that it did not have in October. Ready to assign: $0.00.
  const s = COVER(); s.txs.push(buy('s3', NOW, 'save', 120000)); s.assigned[NOW].save = 0; s.assigned[NOW].rent = 240000;
  const d = await setup(s);
  assert.ok(monthView(d, NOW).ready_to_assign === 0 && avail(d, NOW, 'save') === 0 && avail(d, NOW, 'rent') === 90000 && avail(d, OCT, 'rent') === 0);
  const src = F.coverSourcesPast(d, OCT, { exclude: ['groc'] }), today = F.coverSources(d, NOW, monthView(d, NOW), { exclude: ['groc'] });
  assert.ok(!src.free.length && !src.items.length && !src.goals.length && today.free.length + today.items.length > 0, 'today\'s list has Rent; October\'s has nothing');
  await showBudget(d);
  await prevMonth(); await prevMonth();
  await click(row('Groceries'));
  await click(button('Cover $50.00', sheet('catdetail')));
  const t = text(sheet('coversheet'));
  assert.ok(inBody('tlrow').length === 0 && t.includes('No category has money that can be taken in October.') && !t.includes('to spare this month') && t.includes('Take from November\'s money'), t.slice(0, 300));
});

test(`${NG} generated budgets: every source an earlier month's Cover sheet lists can give what it says without any month since going below $0.00, and never more than today's list has`, () => {
  let entries = 0, cutN = 0, droppedN = 0;
  for (const { d, info } of cases) for (const m of MONTHS.filter(x => x < NOW)) {
    const src = F.coverSourcesPast(d, m), today = F.coverSources(d, NOW, monthView(d, NOW));
    const between = []; for (let x = m; x <= NOW; x = addMonths(x, 1)) between.push(x);
    const least = id => Math.max(0, Math.min(...between.map(x => monthView(d, x).groups.flatMap(g => g.rows).find(r => r.id === id).available)));
    assert.ok(!src.free.some(f => f.id === d.prefs.payoff_category_id) && src.current && src.past, `seed ${info.seed} ${m}`);
    for (const [kind, list, was] of [['free', src.free, today.free], ['item', src.items, today.items], ['goal', src.goals, today.goals]]) {
      droppedN += was.length - list.length;
      for (const e of list) {
        entries++;
        const t = was.find(x => x.id === e.id && x.due === e.due && x.kind === e.kind);
        assert.ok(t && e.amount > 0 && e.amount <= t.amount && e.available === t.available && src.caps[e.id] === least(e.id), `seed ${info.seed} ${m} ${kind} ${e.id}: from today's list, cut to the least it has had`);
        if (e.only) { cutN++; assert.ok(e.amount === least(e.id) && e.had === t.amount && e.amount < e.had, `seed ${info.seed} ${m} ${e.id}: cut`); } else assert.ok(e.amount === t.amount);
        // Taking it (with the category's free part, as a suggested mix may) in `m` leaves the category at or above $0.00 in every month since.
        const take = e.amount + (kind === 'item' ? Math.max(0, e.free) : 0);
        assert.ok(take <= least(e.id), `seed ${info.seed} ${m} ${kind} ${e.id}: ${take} of ${least(e.id)}`);
        const d1 = addAsg(d, e.id, m, -take);
        for (const x of between) assert.ok(monthView(d1, x).groups.flatMap(g => g.rows).find(r => r.id === e.id).available >= 0, `seed ${info.seed} ${m} ${e.id}: ${x} after taking ${take}`);
      }
    }
  }
  assert.ok(entries > 50 && cutN > 5, `${entries} entries, ${cutN} cut, ${droppedN} of today's left out`);
});

// ---- Round 2: borrow sentences and the Money check's lines -------------------------------------------------------
test('"Owed to November" on October\'s page names the money, not November\'s Ready to assign (no page shows it); "Owed to December" keeps its sentence', async () => {
  const s = THREE();
  s.assigned[OCT].groc = 65000; s.assigned[NOV][BORROW] = -5000;   // October took $50.00 of November's money
  s.txs = s.txs.map(t => (t.id === 'g1' ? { ...t, amount: -65000 } : t));
  let d = await setup(s);
  assert.ok(monthView(d, OCT).borrowed_from_next === 5000);
  await showBudget(d);
  await prevMonth(); await prevMonth();
  await click(find(n => hasCls(n, 'borrowrow') && text(n).includes('Owed to November'), 'Owed to November'));
  let t = sheetText();
  assert.ok(t.includes('October owes November $50.00') && t.includes('Overspending in October was covered with November\'s money. $50.00 of November\'s money is covering it. Money that comes in during October pays it back first, by itself.'), t.slice(0, 300));
  assert.ok(!t.includes('Ready to assign') && moneyHidden(find(n => hasCls(n, 'sheet') && within(n, doc.body), 'the sheet')));
  // November took from December: December's Ready to assign is the figure every earlier page shows.
  const s2 = THREE(); s2.assigned[NOV].groc = 55000; s2.assigned[NOW][BORROW] = -5000;
  d = await setup(s2);
  await showBudget(d);
  await prevMonth();
  await click(find(n => hasCls(n, 'borrowrow') && text(n).includes('Owed to December'), 'Owed to December'));
  t = sheetText();
  assert.ok(t.includes('Overspending in November was covered with December\'s money. December\'s Ready to assign starts $50.00 lower to pay it back.'), t.slice(0, 300));
});

test('N3. Money check with borrows: every list adds up to the total it shows, $0.00 ✓, and the pill does not say "to fix" for it (an earlier month; this month with a borrow)', async () => {
  // November took $50.00 of December's money; December, $100.00 short, took $100.00 of January's.
  const s = THREE(110000);
  s.assigned[NOV].groc = 55000; s.assigned[NOW][BORROW] = -5000; s.assigned[JAN] = { [BORROW]: -10000 };
  const d = await setup(s);
  const vN = monthView(d, NOV), vD = monthView(d, NOW);
  assert.ok(vN.borrowed_from_next === 5000 && vD.borrowed_from_next === 10000 && F.moneyCheck(d, NOV).unaccounted === -15000);
  await showBudget(d);
  const pill = () => text(find(n => hasCls(n, 'pill') && within(n, find(x => hasCls(x, 'mcheck'), 'Money check')), 'Money check\'s pill'));
  const noBook = F.statusTiles(d, NOW, F.moneyCheck(d, NOW)).check.count === 0;
  assert.ok(noBook, 'nothing else to fix in this budget, so the pill is about the list alone');
  // This month (December) took $100.00 of January's money: Ready to assign counts it, no account holds it. A "+" line, and the list closes.
  await click(find(n => hasCls(n, 'between') && within(n, find(x => hasCls(x, 'mcheck'), 'Money check')), 'Money check\'s heading'));
  const dec = byCls('ln', find(x => hasCls(x, 'mcheck'), 'Money check')).map(text), mcD = F.moneyCheck(d, NOW);
  assert.ok(dec.length === 6 && dec[0] === `Cash in budget accounts${fmt(mcD.cash)}` && dec[1] === `− In categories${fmt(mcD.inCats)}` && dec[2] === `− Held for future months${fmt(mcD.held)}` && dec[3] === `− Ready to assign${fmt(vD.ready_to_assign)}`
    && dec[4] === '+ Taken from January\'s money$100.00' && dec[5] === '= Unaccounted$0.00 ✓', dec.join(' | '));
  assert.ok(cents(dec[0]) - cents(dec[1]) - cents(dec[2]) - cents(dec[3]) + cents(dec[4]) === cents(dec[5]) && mcD.unaccounted === -10000, 'December\'s list adds up line by line');
  assert.ok(moneyCheckLeft(mcD) === 0 && moneyCheckFixes(mcD, { check: { count: 0 } }) === 0 && (!noBook || pill() === '✓ All accounted for'), pill());
  await prevMonth();
  const card = find(x => hasCls(x, 'mcheck'), 'Money check');
  const ln = byCls('ln', card).map(text);
  // November: its cash, what was in categories, and the rest. The $50.00 it took is in that rest already; what December took from January is no part of November.
  assert.ok(ln.join(' | ') === 'Cash in budget accounts$1,850.00 | − In categories$1,900.00 | − Not in a category-$50.00 | = Unaccounted$0.00 ✓', ln.join(' | '));
  assert.ok(cents(ln[0]) - cents(ln[1]) - cents(ln[2]) === cents(ln[3]) && F.moneyCheck(d, NOV).unaccounted === -15000 && moneyCheckLeft(F.moneyCheck(d, NOV)) === 0);
  assert.ok(!noBook || pill() === '✓ All accounted for', pill());
  const notes = byCls('pastln', card).map(text);
  assert.ok(notes.join(' | ') === 'Cash in budget accounts at the end of November that was in no category. | November took $50.00 of December\'s money to cover overspending.', notes.join(' | '));
  // October took nothing itself, and only later months borrowed: three lines, $0.00 ✓, nothing called Unaccounted.
  await prevMonth();
  const oct = byCls('ln', find(x => hasCls(x, 'mcheck'), 'Money check')).map(text);
  assert.ok(oct.length === 4 && !oct.some(l => l.includes('Taken')) && oct[3] === '= Unaccounted$0.00 ✓' && cents(oct[0]) - cents(oct[1]) - cents(oct[2]) === cents(oct[3]) && F.moneyCheck(d, OCT).unaccounted === -15000, oct.join(' | '));
  assert.ok(byCls('pastln', find(x => hasCls(x, 'mcheck'), 'Money check')).length === 1 && (!noBook || pill() === '✓ All accounted for'));
  // This month, and January (budgeted beyond the cash) took $40.00 of February's money: December's Ready to assign counts that too.
  const s3 = THREE(110000);
  s3.assigned[JAN] = { groc: 999900 }; s3.assigned[addMonths(JAN, 1)] = { [BORROW]: -4000 };
  const d3 = await setup(s3), v3 = monthView(d3, NOW), mc3 = F.moneyCheck(d3, NOW);
  assert.ok(v3.borrowed_from_next === 0 && v3.ready_to_assign - v3.rta_raw === 4000 && mc3.unaccounted === -4000, `the case is as described (${v3.borrowed_from_next}, ${v3.ready_to_assign - v3.rta_raw})`);
  await showBudget(d3);
  if (!byCls('ln', find(x => hasCls(x, 'mcheck'), 'Money check')).length) await click(find(n => hasCls(n, 'between') && within(n, find(x => hasCls(x, 'mcheck'), 'Money check')), 'Money check\'s heading'));
  const l3 = byCls('ln', find(x => hasCls(x, 'mcheck'), 'Money check')).map(text);
  assert.ok(l3.length === 6 && l3[3] === `− Ready to assign${fmt(v3.ready_to_assign)}` && l3[4] === '+ Taken ahead by later months$40.00' && l3[5] === '= Unaccounted$0.00 ✓'
    && cents(l3[0]) - cents(l3[1]) - cents(l3[2]) - cents(l3[3]) + cents(l3[4]) === cents(l3[5]), l3.join(' | '));
  assert.ok(byCls('pastln', find(x => hasCls(x, 'mcheck'), 'Money check')).map(text).join(' | ') === 'What months after December took from the month after them to cover overspending. Counted in Ready to assign; not in an account yet.');
  assert.ok(byCls('ln', find(x => hasCls(x, 'mcheck'), 'Money check')).every(moneyHidden));
});

test(`${NG} generated budgets: every Money check list adds up to the total it shows, $0.00; this month's "+" lines are the engine's two borrow figures, an earlier month has none`, async () => {
  let both = 0, n = 0;
  PAUSE = 6;
  for (const { d, info } of cases.slice(0, Math.min(NG, 40))) {
    localStorage.m = { 'budget.catSort': 'groups', 'budget.reviewedMonth': NOV, 'budget.lastSeenMonth': NOW };
    await showBudget(d);
    await click(find(n => hasCls(n, 'between') && within(n, find(x => hasCls(x, 'mcheck'), 'Money check')), 'Money check'));
    for (const m of [NOW, NOV, OCT]) {
      if (m !== NOW) await prevMonth();
      const ln = byCls('ln', find(x => hasCls(x, 'mcheck'), 'Money check')).map(text), v = monthView(d, m), mc = F.moneyCheck(d, m);
      const at = ln.findIndex(l => l.startsWith('= Unaccounted'));
      // Line by line: the first line, less every "−" line, plus every "+" line, is the total shown; and that is $0.00 with its tick.
      const sum = cents(ln[0]) + ln.slice(1, at).reduce((t, l) => t + (l.startsWith('+ ') ? 1 : l.startsWith('− ') ? -1 : NaN) * cents(l), 0);
      assert.ok(at >= 3 && at === ln.length - 1 && sum === cents(ln[at]) && sum === 0 && ln[at] === '= Unaccounted$0.00 ✓' && moneyCheckLeft(mc) === 0, `seed ${info.seed} ${m}: ${ln.slice(0, at + 1).join(' | ')}`);
      const from = ln.find(l => l.startsWith('+ Taken from ')), ahead = ln.find(l => l.startsWith('+ Taken ahead by later months'));
      const later = v.ready_to_assign - v.rta_raw - v.borrowed_from_next;
      if (m === NOW) assert.ok((from ? cents(from) : 0) === v.borrowed_from_next && (ahead ? cents(ahead) : 0) === later && cents(ln[3]) === v.ready_to_assign, `seed ${info.seed} ${m}: ${ln.join(' | ')}`);
      else assert.ok(!from && !ahead && at === 3 && cents(ln[2]) === mc.cash - mc.inCats && !ln.some(l => l.includes('Ready to assign') || l.includes('Taken')), `seed ${info.seed} ${m}`);
      if (from || ahead) both++;
      n++;
    }
  }
  PAUSE = 30;
  assert.ok(n >= 60, `${n} checks, ${both} with a borrow line`);
});

// ---- Round 2: layout structure, and two paths the first round's tests left open ---------------------------------
test('an earlier month\'s check lines keep short labels, with the explanation on its own line; the amounts cannot be squeezed (CSS)', async () => {
  const s = THREE(110000);
  s.assigned[NOV].groc = 55000; s.assigned[NOW][BORROW] = -5000; s.assigned[JAN] = { [BORROW]: -10000 };
  const d = await setup(s);
  await showBudget(d);
  await prevMonth();
  const card = find(x => hasCls(x, 'mcheck'), 'Money check');
  await click(find(n => hasCls(n, 'between') && within(n, card), 'Money check\'s heading'));
  for (const n of byCls('ln', card)) assert.ok(text(n.childNodes[0]).length <= 30 && hasCls(n.childNodes[n.childNodes.length - 1], 'money'), 'a short label and the amount: ' + text(n));
  await openCheck();
  const c = bankCheck();
  for (const n of all(c.card).filter(x => hasCls(x, 'rl'))) assert.ok(text(n.childNodes[0]).length <= 60 && hasCls(n.childNodes[n.childNodes.length - 1], 'money'), text(n));
  assert.ok(byCls('pastln', c.card).every(n => n.parentNode === c.card && !all(n).some(x => hasCls(x, 'money'))), 'explanations are lines of the card, without amounts');
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../src/app.css', import.meta.url), 'utf8');
  // The amount is never squeezed; the label wraps between words (its basis is its longest word), and when the two cannot
  // share a line the row wraps and the amount takes its own line at the right. A word is broken only when it is wider than the row.
  assert.ok(css.includes('.mcheck .ln > .money, .readysheet .rl > .money { flex: none; margin-left: auto; }') && css.includes('.mcheck .ln, .readysheet .rl { flex-wrap: wrap; row-gap: 0; }') && css.includes('.mcheck .ln > span:first-child, .readysheet .rl > span:first-child { flex: 1 1 min-content; min-width: 0; overflow-wrap: break-word; }') && /\.pastln \{[^}]*display: block[^}]*overflow-wrap: break-word/.test(css));
  assert.ok(/^\.money \{[^}]*white-space: nowrap/m.test(css), 'an amount never breaks');
});

test('the Held tab of an earlier month whose hold goes away while it is open (released on another device): the sheet falls back to the Bank check', async () => {
  const s = THREE(); s.assigned[NOW][HOLD] = 10000;
  await showBudget(await setup(s));
  await prevMonth();
  const sh = await openCheck();
  await click(all(sh).filter(n => n.attributes.role === 'tab')[1]);
  assert.ok(text(sh).includes('Release the hold') && text(sh).includes('November held $100.00 for December'));
  await store.assign(HOLD, NOW, 0);
  await again();
  const now = sheet('readysheet'), tabs = all(now).filter(n => n.attributes.role === 'tab').map(text);
  assert.ok(tabs.join(' | ') === 'Bank check' && !text(now).includes('Release the hold') && !text(now).includes('held $0.00'), tabs.join(' | ') + ': ' + text(now).slice(0, 120));
  assert.ok(bankCheck().lines[0].startsWith('Not in a category') && text(now).includes('Your bank accounts'), 'the Bank check is shown, not an empty sheet');
});

test('wide screens: the Category detail widget of an earlier month\'s page gets today\'s Ready to assign', async () => {
  const d = await setup(THREE());
  globalThis.innerWidth = 900;
  // The dashboard's board measures its widgets: nothing to measure in this DOM.
  const had = [globalThis.ResizeObserver, Node.prototype.querySelectorAll];
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  Node.prototype.querySelectorAll = () => [];
  try {
    await showBudget(d);
    await prevMonth();
    assert.ok(title() === 'November 2026' && headerFigure() === '$250.00');
    await click(row('Rainy day'));
    const w = find(n => hasCls(n, 'detailw'), 'the Category detail widget');
    assert.ok(text(w).includes('Ready to assign: $250.00 · use all') && !/3,000\.00 · use all/.test(text(w)), text(w).slice(0, 200));
    assert.ok(!all(doc.body).some(n => hasCls(n, 'catdetail')), 'in the widget, not in a sheet');
    await nextMonth(); await nextMonth();
    assert.ok(title() === 'January 2027' && text(find(n => hasCls(n, 'detailw'), 'widget')).includes('Ready to assign: $250.00 · use all'));
  } finally { globalThis.innerWidth = 412; await act(() => render(null, root)); [globalThis.ResizeObserver, Node.prototype.querySelectorAll] = had; if (!had[1]) delete Node.prototype.querySelectorAll; }
});
