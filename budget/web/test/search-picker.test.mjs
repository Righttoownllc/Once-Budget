// Search results carry the account list's cleared circle (ClearBubble), and the category sheet opens with its
// search field focused.
//
//   S1-S6  SearchResults: the three states, one tap = one transaction row changed and nothing else, reconciled is
//          locked, a waiting tip asks first (TipClear), transfers and closed months behave as on the account page,
//          and inside an account every kind of match stays in that account.
//   A1     The account page draws the same circle (shared component) with the same labels and write.
//   P1-P4  CatInput / CatPicker: the search field has the focus after opening, for the props each opener passes;
//          typing filters; picking and Close give the focus back to what opened the sheet.
//   P5     On a page too short for the keyboard and tiles together (a phone held sideways) the field is not focused:
//          the sheet opens as it used to. The height that counts is the page's with the keyboard down.
//   P6     The sheet keeps the height it has with every category listed while the search shortens the list.
//   P7     Measuring that height does not lose the place in the list, and happens only when what the list draws
//          has changed (a category added, renamed, hidden, an amount), not on every write.
//   P8     Text larger than 1.3 times the normal size asks for a taller page before the field takes the focus.
//
// useModal is the real one, cut out of src/main.jsx (the rest of main.jsx is the whole app). What a fake DOM
// cannot show (the soft keyboard, layout above it) was checked on an emulator, not here.
// Fake DOM: numbers and short strings are compared, nodes and budget objects never are.
// Run from budget/web:  node --no-warnings --test test/search-picker.test.mjs
import 'fake-indexeddb/auto';
import { register } from 'node:module';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.__APP_VERSION__ = 'test'; globalThis.__CHANGELOG__ = [];
globalThis.window = globalThis;
globalThis.addEventListener ||= () => {};
globalThis.removeEventListener ||= () => {};
globalThis.innerWidth = 412;
globalThis.location ||= { hash: '#/accounts' };
globalThis.dispatchEvent = () => true;
globalThis.history = { state: null, pushState(s) { this.state = s; }, back() { this.state = null; } };
globalThis.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });   // reduced motion: no animation frames
globalThis.requestAnimationFrame = f => setTimeout(f, 0); globalThis.cancelAnimationFrame = t => clearTimeout(t);
const si = globalThis.setInterval; globalThis.setInterval = (...a) => { const t = si(...a); t.unref?.(); return t; };
const st = globalThis.setTimeout; globalThis.setTimeout = (...a) => { const t = st(...a); t.unref?.(); return t; };

// The real useModal with the helpers it reads (ownScrim, focusNow, focusOn), as written in main.jsx.
const mainSrc = readFileSync(new URL('../src/main.jsx', import.meta.url), 'utf8');
const from = mainSrc.indexOf('// The scrim a sheet has just drawn'), to = mainSrc.indexOf('// Tab and Shift+Tab stay inside the sheet on top.');
assert.ok(from > 0 && to > from, 'useModal found in main.jsx');
const modalSrc = mainSrc.slice(from, to);
assert.ok(modalSrc.includes('export function useModal(close, guard)') && modalSrc.includes('const before = focusNow();'), 'the cut holds useModal');

const platform = new URL('../src/platform.js', import.meta.url).href + '?real';
const preactUrl = import.meta.resolve('preact'), jsxUrl = import.meta.resolve('preact/jsx-runtime'), hooksUrl = import.meta.resolve('preact/hooks');
const stubs = {
  'platform.js': `export * from ${JSON.stringify(platform)};
    export const budgetId = () => 'main'; export const budgetDbName = () => 'budget-search-picker';
    export const isLocal = () => false; export const isNative = false; export const haptic = () => {};
    export const apiFetch = async () => { throw new Error('offline'); }; export const webServerBudget = () => null;`,
  'main.jsx': `import { createContext } from ${JSON.stringify(preactUrl)}; import { jsx } from ${JSON.stringify(jsxUrl)};
    import { useEffect, useRef } from ${JSON.stringify(hooksUrl)};
    const modalStack = globalThis.__modals = []; const openedByTap = () => true; let suppressPop = 0;
    const whenSettled = f => f(); const pokeSummary = () => {}; let setPageInert = () => {}; let pageInertCount = 0;
    ${modalSrc}
    export const Embedded = createContext(false);
    export const useUI = () => globalThis.__ui; export const useSheetFocus = () => {};
    export const nav = () => {}; export const confirmUndo = async () => true; export const undoToast = () => {};
    export const applyUpdate = () => {}; export const connState = () => ({}); export const enablePush = async () => {};
    export const disablePush = async () => {}; export const pushStatus = async () => ({}); export const setPickerActive = () => {};
    export const afterClose = f => f();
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

// ---- A tiny DOM, enough for Preact and for useModal's focus handling -----------------------------------
let focused = null, focusCalls = 0;
const simple = (n, s) => {
  if (s[0] === '.') return s.slice(1).split('.').every(c => (' ' + n.cls + ' ').includes(' ' + c + ' '));
  const m = /^\[([\w-]+)="([^"]*)"\]$/.exec(s);
  return m ? n.attributes[m[1]] === m[2] : n.localName === s;
};
// 'a, b' lists and 'a b' descendants of .class, .class.class, [attr="v"] and tag names: all the app and this file use.
const matches = (n, sel) => sel.split(',').map(s => s.trim()).some(s => {
  const parts = s.split(/\s+/);
  if (!simple(n, parts.pop())) return false;
  for (let x = n.parentNode; parts.length && x; x = x.parentNode) if (x.nodeType === 1 && simple(x, parts[parts.length - 1])) parts.pop();
  return !parts.length;
});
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
  hasAttribute(k) { return k in this.attributes; }
  removeAttribute(k) { delete this.attributes[k]; }
  addEventListener(t, f) { this.listeners[t] = f; }
  removeEventListener(t) { delete this.listeners[t]; }
  focus() { focused = this; focusCalls++; }
  scrollIntoView() {}
  contains(n) { for (let x = n; x; x = x.parentNode) if (x === this) return true; return false; }
  querySelectorAll(sel) { return all(this).filter(n => n !== this && n.nodeType === 1 && matches(n, sel)); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  get isConnected() { let n = this; while (n.parentNode) n = n.parentNode; return n === globalThis.document.body || n === root; }
  get textContent() { return this.data ?? this.childNodes.map(c => c.textContent).join(''); }
  get cls() { return this.className ?? this.attributes.class ?? ''; }
}
const all = (n, out = []) => { out.push(n); for (const c of n.childNodes) all(c, out); return out; };
const doc = { addEventListener() {}, removeEventListener() {}, createElement: n => new Node(1, n), createElementNS: (_, n) => new Node(1, n), createTextNode: t => Object.assign(new Node(3, '#text'), { data: String(t) }), getElementById: () => null, documentElement: { style: { setProperty() {} }, classList: { contains: () => false, add() {}, remove() {}, toggle() {} } } };
doc.body = new Node(1, 'body');
doc.body.classList = { add() {}, remove() {}, contains: () => false, toggle() {} };
const root = new Node(1, 'div');
// As in a browser: an element that has left the page no longer has the focus (the body has).
Object.defineProperty(doc, 'activeElement', { get: () => (focused && focused.isConnected ? focused : doc.body) });
doc.querySelectorAll = sel => [...root.querySelectorAll(sel), ...doc.body.querySelectorAll(sel)];
globalThis.document = doc;

const everywhere = () => [...all(root), ...all(doc.body)];
const text = n => n.textContent.replace(/ /g, ' ').replace(/\s+/g, ' ').trim();
const hasCls = (n, c) => (' ' + n.cls + ' ').includes(' ' + c + ' ');
const many = pred => everywhere().filter(pred);
const maybe = pred => everywhere().find(pred) || null;
const within = (n, a) => { for (let x = n; x; x = x.parentNode) if (x === a) return true; return false; };
const is = (a, b, msg) => assert.ok(a === b, `${msg}: got ${JSON.stringify(typeof a === 'object' && a ? '(object)' : a)}, expected ${JSON.stringify(typeof b === 'object' && b ? '(object)' : b)}`);
const yes = (v, msg) => assert.ok(v === true, msg);

const store = await import('../src/store.js');
const B = await import('../src/budget.js');
const { h, render } = await import('preact');
const { act } = await import('preact/test-utils');
const { SearchResults } = await import('../src/views/Search.jsx');
const { AccountDetail } = await import('../src/views/Accounts.jsx');
const { CatInput, CatPicker, KEYBOARD_ROOM, roomForKeyboard, keyboardRoom } = await import('../src/views/CatInput.jsx');
const { db } = store;

const toasts = [], opened = [];
globalThis.__ui = { toast: m => toasts.push(m), open: o => opened.push(o.tx ? o.tx.id : '?'), search() {} };
const fire = (n, type, extra = {}) => { const k = Object.keys(n.listeners).find(x => x.toLowerCase() === type); assert.ok(k, `${n.localName} listens for ${type}`); return n.listeners[k].call(n, { type: k, target: n, currentTarget: n, preventDefault() {}, stopPropagation() {}, ...extra }); };
const wait = ms => new Promise(r => st(r, ms));
const click = async n => { await act(() => { Promise.resolve(fire(n, 'click')).catch(e => { throw e; }); }); await wait(40); await act(() => {}); };
const type = async (n, value) => { n.value = value; await act(() => fire(n, 'input')); };
const clear = async () => { await act(() => render(null, root)); await wait(10); for (const c of [...doc.body.childNodes]) c.remove(); focused = null; };
const show = async vnode => { await clear(); await act(() => render(vnode, root)); await wait(30); await act(() => {}); };

// ---- fictional budget ------------------------------------------------------------------------------------
const M = B.ym(), P1 = B.addMonths(M, -1), P2 = B.addMonths(M, -2);
const tx = (id, account_id, amount, date, category_id, payee, more = {}) => ({ id, account_id, amount, date, category_id, payee, memo: '', cleared: 0, created_at: 1, ...more });
const TABLE_OF = { accounts: 'accounts', groups: 'category_groups', categories: 'categories', months: 'budget_months', txs: 'transactions' };
const budget = () => ({
  accounts: [{ id: 'chk', name: 'Demo Checking', type: 'checking', on_budget: 1, sort: 0 }, { id: 'visa', name: 'Visa Demo', type: 'credit', on_budget: 1, sort: 1 }],
  groups: [{ id: 'g', name: 'Everyday', sort: 0 }, { id: 'inc', name: 'Income', sort: 1, is_income: 1 }],
  categories: [['groc', 'Groceries', 'g'], ['gas', 'Fuel', 'g'], ['eat', 'Eating out', 'g'], ['pay', 'Paycheck', 'inc']].map(([id, name, group_id], i) => ({ id, group_id, name, sort: i, target: 0, note: '' })),
  months: [{ category_id: 'groc', month: M, assigned: 40000, deleted: 0 }, { category_id: 'gas', month: M, assigned: 10000, deleted: 0 }],
  txs: [
    tx('s0', 'chk', 500000, P2 + '-01', null, 'Starting balance', { cleared: 2 }),
    tx('open', 'chk', -1250, M + '-05', 'groc', 'Corner Market'),
    tx('done', 'chk', -3000, M + '-04', 'groc', 'Corner Market', { cleared: 1 }),
    tx('rec', 'chk', -4500, M + '-03', 'groc', 'Corner Market', { cleared: 2 }),
    tx('tip', 'visa', -2300, M + '-02', 'eat', 'Corner Market Cafe', { tip_pending: 300 }),
    tx('memo', 'visa', -700, M + '-02', 'gas', 'Fuel Stop', { memo: 'beside Corner Market' }),
    tx('amt', 'visa', -1250, M + '-01', 'gas', 'Kiosk'),
    tx('old', 'chk', -900, P2 + '-10', 'groc', 'Corner Market'),                                        // in a closed month
    tx('tr1', 'chk', -5000, M + '-06', null, 'Transfer', { transfer_id: 'tr', memo: 'Corner Market card' }),
    tx('tr2', 'visa', 5000, M + '-06', null, 'Transfer', { transfer_id: 'tr', memo: 'Corner Market card' }),
  ],
  prefs: { closed_through: P2 },
});
async function seed(d = budget()) {
  for (const t of [...store.TABLES, 'history', 'outbox']) await db[t].clear();
  for (const [k, t] of Object.entries(TABLE_OF)) await db[t].bulkPut(d[k].map((r, i) => ({ deleted: 0, updated_at: 1, ...(k === 'months' ? { id: 'bm' + i } : {}), ...r })));
  await db.household_prefs.bulkPut(Object.entries(d.prefs).map(([id, value]) => ({ id, value, deleted: 0, updated_at: 1 })));
  toasts.length = 0; opened.length = 0;
  return B.loadAll();
}
/** Every row of every table as a short string, so two snapshots can be compared row by row. */
async function snapshot() {
  const out = new Map();
  for (const t of store.TABLES) for (const r of await db[t].toArray()) out.set(t + '/' + r.id, JSON.stringify(Object.keys(r).sort().map(k => [k, r[k]])));
  return out;
}
/** What differs between two snapshots: 'table/id: field,field' per changed row, plus added and removed rows. */
function changes(a, b) {
  const out = [];
  for (const [k, v] of b) {
    if (!a.has(k)) { out.push(k + ': added'); continue; }
    if (a.get(k) === v) continue;
    const x = Object.fromEntries(JSON.parse(a.get(k))), y = Object.fromEntries(JSON.parse(v));
    out.push(k + ': ' + [...new Set([...Object.keys(x), ...Object.keys(y)])].filter(f => f !== 'updated_at' && JSON.stringify(x[f]) !== JSON.stringify(y[f])).sort().join(','));
  }
  for (const k of a.keys()) if (!b.has(k)) out.push(k + ': removed');
  return out.sort().join(' | ');
}
const txRow = id => db.transactions.get(id);

// ---- reading the search card -------------------------------------------------------------------------------
const rows = () => many(n => n.nodeType === 1 && hasCls(n, 'txrow'));
const rowOf = payeeLine => { const r = rows().filter(n => text(n.querySelector('.main')).startsWith(payeeLine)); is(r.length, 1, `one row starting "${payeeLine}"`); return r[0]; };
const bubble = row => row.querySelector('.clr');
/** A row's circle in a few words: kind of element, classes, label, what it shows. */
const bubbleSays = row => { const b = bubble(row); return b ? `${b.localName}|${b.cls.trim()}|${b.attributes['aria-label'] ?? b.attributes.title ?? ''}|${text(b)}` : 'none'; };
const summary = () => { const e = many(n => n.nodeType === 1 && hasCls(n, 'eyebrow')); return e.slice(0, 2).map(text).join(' / '); };
const tipSheet = () => maybe(n => n.nodeType === 1 && n.attributes.role === 'dialog' && hasCls(n, 'tipclear'));
const search = async (q, account_id) => { const data = await B.loadAll(); await show(h(SearchResults, { data, q, account_id })); };
const OPEN = 'button|clr|Tap to mark cleared|', DONE = 'button|clr c1|Cleared, tap to unclear|✓', REC = 'span|clr c2|Reconciled|R';

test('S1. search rows show the three states: an empty circle, a tick, and a locked "R" for reconciled', async () => {
  await seed();
  await search('corner market');
  is(rows().length, 8, 'eight hits');
  is(summary(), '8 results / -$126.50', 'count and total as before');
  is(bubbleSays(rowOf('Corner Market' + B.dayLabel(M + '-05'))), OPEN, 'not cleared');
  is(bubbleSays(rowOf('Corner Market' + B.dayLabel(M + '-04'))), DONE, 'cleared');
  const rec = rowOf('Corner Market' + B.dayLabel(M + '-03'));
  is(bubbleSays(rec), REC, 'reconciled');
  is(Object.keys(bubble(rec).listeners).length, 0, 'the R takes no taps');
  yes(hasCls(rec, 'rec'), 'a reconciled row is dimmed as on the account page');
  is(hasCls(rowOf('Corner Market' + B.dayLabel(M + '-05')), 'rec'), false, 'others are not');
  // The circle comes first in the row, then the text, then the amount.
  is(rec.childNodes.filter(n => n.nodeType === 1).map(n => n.cls.trim().split(' ')[0]).join(','), 'clr,main,money', 'row order');
  is(many(n => n.nodeType === 1 && hasCls(n, 'clr')).length, 8, 'one circle per row');
});

test('S2. a tap clears, another unclears: one transaction row changes each time (cleared only), nothing else; the row does not open', async () => {
  await seed();
  await search('corner market');
  let before = await snapshot();
  await click(bubble(rowOf('Corner Market' + B.dayLabel(M + '-05'))));
  let after = await snapshot();
  is(changes(before, after), 'transactions/open: cleared', 'what changed');
  is((await txRow('open')).cleared, 1, 'cleared = 1');
  is((await txRow('open')).amount, -1250, 'amount untouched');
  is(opened.length, 0, 'the transaction sheet did not open');
  is(tipSheet(), null, 'no tip question');
  await search('corner market');
  is(bubbleSays(rowOf('Corner Market' + B.dayLabel(M + '-05'))), DONE, 'drawn cleared');
  is(summary(), '8 results / -$126.50', 'count and total unchanged');
  before = after;
  await click(bubble(rowOf('Corner Market' + B.dayLabel(M + '-05'))));
  after = await snapshot();
  is(changes(before, after), 'transactions/open: cleared', 'what changed back');
  is((await txRow('open')).cleared, 0, 'cleared = 0');
  // An already cleared one: unclear.
  before = after;
  await click(bubble(rowOf('Corner Market' + B.dayLabel(M + '-04'))));
  is(changes(before, await snapshot()), 'transactions/done: cleared', 'unclearing');
  is((await txRow('done')).cleared, 0, 'done is uncleared');
  is(opened.length, 0, 'still nothing opened');
});

test('S3. reconciled is locked: no button, nothing to tap, nothing written; the rest of the row still opens the transaction', async () => {
  await seed();
  await search('corner market');
  const before = await snapshot();
  const rec = rowOf('Corner Market' + B.dayLabel(M + '-03'));
  is(bubble(rec).localName, 'span', 'a span, not a button');
  is(rec.querySelectorAll('button').length, 0, 'no button in the row');
  await click(rec.querySelector('.main'));
  is(opened.join(','), 'rec', 'tapping the text opens it');
  await click(rowOf('Corner Market' + B.dayLabel(M + '-05')).querySelector('.main'));
  is(opened.join(','), 'rec,open', 'and so for the others');
  is(changes(before, await snapshot()), '', 'nothing written');
});

test('S4. clearing a purchase whose tip is waiting asks first; "Not yet" writes nothing, "Yes" clears it and drops the waiting tip', async () => {
  await seed();
  await search('cafe');
  is(rows().length, 1, 'one hit');
  let before = await snapshot();
  await click(bubble(rows()[0]));
  let sheet = tipSheet();
  yes(!!sheet, 'the tip question opened');
  is(sheet.attributes['aria-label'], 'Did the bank post the tip?', 'its name');
  yes(text(sheet).startsWith('Did the bank post $23.00?'), 'its words: ' + text(sheet).slice(0, 40));
  is(changes(before, await snapshot()), '', 'nothing written yet');
  await click(sheet.querySelectorAll('button').find(b => text(b) === 'Not yet'));
  is(tipSheet(), null, 'closed');
  is(changes(before, await snapshot()), '', 'Not yet: nothing written');
  is(bubbleSays(rows()[0]), OPEN, 'still not cleared');
  await click(bubble(rows()[0]));
  sheet = tipSheet();
  await click(sheet.querySelectorAll('button').find(b => text(b).startsWith('Yes, it shows')));
  is(changes(before, await snapshot()), 'transactions/tip: cleared,tip_pending', 'Yes: that row, cleared and tip');
  is((await txRow('tip')).cleared, 1, 'cleared'); is((await txRow('tip')).tip_pending, 0, 'no tip waiting'); is((await txRow('tip')).amount, -2300, 'amount kept');
  is(toasts.at(-1), 'Cleared $23.00 at Corner Market Cafe', 'toast');
  // Unclearing it later asks nothing.
  before = await snapshot();
  await search('cafe');
  is(bubbleSays(rows()[0]), DONE, 'drawn cleared');
  await click(bubble(rows()[0]));
  is(tipSheet(), null, 'no question to unclear');
  is(changes(before, await snapshot()), 'transactions/tip: cleared', 'unclear');
});

test('S5. as on the account page: a transfer\'s circle changes that half only, and a closed month\'s row can still be cleared', async () => {
  await seed();
  await search('corner market card', 'chk');
  is(rows().length, 1, 'the checking half');
  let before = await snapshot();
  await click(bubble(rows()[0]));
  is(changes(before, await snapshot()), 'transactions/tr1: cleared', 'one half');
  is((await txRow('tr2')).cleared, 0, 'the other half is left alone');
  await search('corner market', 'chk');
  const old = rowOf('Corner Market' + B.dayLabel(P2 + '-10'));
  is(bubbleSays(old), OPEN, 'closed month: a normal circle');
  before = await snapshot();
  await click(bubble(old));
  is(changes(before, await snapshot()), 'transactions/old: cleared', 'cleared');
});

test('S6. inside an account, memo, category and amount matches stay in that account too', async () => {
  await seed();
  const ids = () => rows().map(r => text(r.querySelector('.main .p'))).join(',');
  // payee: was right before
  await search('kiosk', 'chk'); is(rows().length, 0, 'payee in another account');
  yes(/No matches/.test(text(root)), 'says so');
  // memo: 'beside Corner Market' is on a Visa Demo purchase
  await search('beside', 'chk'); is(rows().length, 0, 'memo in another account');
  await search('beside', 'visa'); is(ids(), 'Fuel Stop', 'memo in this account');
  // category: Fuel is used on Visa Demo only
  await search('fuel', 'chk'); is(rows().length, 0, 'category in another account');
  await search('fuel', 'visa'); is(ids(), 'Fuel Stop,Kiosk', 'category in this account');
  // amount: 12.50 is in both accounts
  await search('12.50', 'chk'); is(ids(), 'Corner Market', 'amount, checking only'); is(summary(), '1 result / -$12.50', 'total of this account\'s hit');
  await search('12.50', 'visa'); is(ids(), 'Kiosk', 'amount, card only');
  await search('corner market', 'visa');
  is(rows().every(r => text(r.querySelector('.main .s')).includes('Visa Demo')), true, 'every hit names this account');
  is(rows().length, 3, 'the cafe, the memo and the transfer half');
  // No account: everything, as before.
  await search('12.50'); is(rows().length, 2, 'both accounts on the Budget and Accounts tabs');
  await search('fuel'); is(rows().length, 2, 'category, all accounts');
  await search('beside'); is(rows().length, 1, 'memo, all accounts');
});

test('A1. the account page draws the same circle: same states and labels, same single write, the tip question, and its search has it too', async () => {
  let data = await seed();
  await show(h(AccountDetail, { data, id: 'chk' }));
  const row = payee => { const r = rows().filter(n => text(n.querySelector('.main .p')) === payee); return r; };
  const cm = row('Corner Market');
  is(cm.length, 4, 'four Corner Market rows');
  is(cm.map(bubbleSays).sort().join(' ; '), [OPEN, OPEN, DONE, REC].sort().join(' ; '), 'the three states');
  const before = await snapshot();
  await click(bubble(cm.find(r => bubbleSays(r) === DONE)));
  is(changes(before, await snapshot()), 'transactions/done: cleared', 'one write');
  data = await B.loadAll();
  await show(h(AccountDetail, { data, id: 'visa' }));
  await click(bubble(row('Corner Market Cafe')[0]));
  yes(!!tipSheet(), 'the tip question, from the account page');
  await click(tipSheet().querySelectorAll('button').find(b => text(b) === 'Not yet'));
  // The page's own search field → SearchResults for this account, with circles.
  const field = maybe(n => n.localName === 'input' && n.attributes.placeholder === 'Search Visa Demo…');
  await type(field, 'corner market');
  is(rows().length, 3, 'search inside the card');
  is(rows().map(r => bubbleSays(r)).join(' ; '), [OPEN, OPEN, OPEN].join(' ; '), 'each with its circle');
});

// ---- category sheet --------------------------------------------------------------------------------------
const sheet = () => maybe(n => n.nodeType === 1 && hasCls(n, 'catsheet'));
const field = () => sheet().querySelector('.catsearch');
const name = t => text(t.querySelector('.nm')).replace(/^[^\p{L}\p{N}(—]+/u, '');   // without the category's icon
const tiles = () => sheet().querySelectorAll('.ctile').map(name);
const catbtn = () => maybe(n => n.localName === 'button' && hasCls(n, 'catbtn'));
// The props each screen passes (QuickAdd, a split line, Scheduled, payee rules, the payoff setting, CSV import).
const OPENERS = [
  ['Quick add, spent', { spending: true, placeholder: 'Choose a category', suggest: ['gas', null, 'groc'], month: M, noneLabel: 'Uncategorized' }, 'Uncategorized,Fuel,Groceries,Groceries,Fuel,Eating out'],
  ['Quick add, received', { income: true, placeholder: 'Ready to assign (or pick an income category)', suggest: [], month: M, noneLabel: 'Ready to assign' }, 'Ready to assign,Paycheck'],
  ['Quick add, a split line', { spending: true, small: true, placeholder: 'Category…', suggest: ['groc'], month: M }, '—,Groceries,Groceries,Fuel,Eating out'],
  ['Scheduled', { spending: true, noneLabel: 'Uncategorized', placeholder: 'Category…' }, 'Uncategorized,Groceries,Fuel,Eating out'],
  ['Settings, payee rule', { noneLabel: 'none' }, 'none,Groceries,Fuel,Eating out,Paycheck'],
  ['Settings, payoff category', { spending: true, placeholder: 'Search categories…', noneLabel: '(choose one)' }, '(choose one),Groceries,Fuel,Eating out'],
  ['CSV import', { small: true, placeholder: 'Category…', noneLabel: 'Uncategorized' }, 'Uncategorized,Groceries,Fuel,Eating out,Paycheck'],
];

test('P1. every opener: the search field has the focus once the sheet is open; Close gives it back to the button', async () => {
  const data = await seed();
  for (const [name, props, all] of OPENERS) {
    await show(h(CatInput, { data, value: null, onChange() {}, ...props }));
    is(sheet(), null, name + ': closed to begin with');
    catbtn().focus();   // a tap puts the focus on the button
    await click(catbtn());
    yes(!!sheet(), name + ': the sheet opened');
    is(field().attributes.type, 'search', name + ': a search field');
    yes(doc.activeElement === field(), name + ': the search field has the focus');
    is(tiles().join(','), all, name + ': every tile, nothing filtered');
    is(globalThis.__modals.length, 1, name + ': one sheet on the stack');
    await click(sheet().querySelectorAll('button').find(b => text(b) === 'Close'));
    await wait(20);
    is(sheet(), null, name + ': closed');
    yes(doc.activeElement === catbtn(), name + ': focus is back on the button');
    is(globalThis.__modals.length, 0, name + ': stack empty');
  }
});

test('P2. the sheet opened on its own (Quick add\'s loan payment "More…"): focused the same; the focus is not moved again afterwards', async () => {
  const data = await seed();
  let picked = 'nothing', closed = 0;
  const opener = new Node(1, 'button'); root.appendChild(opener);
  await clear(); root.appendChild(opener); opener.focus();
  await act(() => render(h(CatPicker, { data, value: 'groc', spending: true, noneLabel: 'None (from Ready to Assign)', suggest: ['groc', 'gas'], month: M, title: 'Pay this loan from', onPick: id => { picked = id; }, onClose: () => { closed++; } }), root));
  await wait(30); await act(() => {});
  yes(doc.activeElement === field(), 'the search field has the focus');
  yes(text(sheet()).startsWith('Pay this loan from'), 'its title');
  const calls = focusCalls;
  await wait(60); await act(() => {});
  is(focusCalls, calls, 'nothing takes the focus afterwards');
  yes(doc.activeElement === field(), 'still the search field');
  // Drawing again (new data, the same sheet) does not focus again: a tile reached with Tab keeps the focus.
  const tile = sheet().querySelector('.ctile'); tile.focus();
  await act(() => render(h(CatPicker, { data: { ...data }, value: 'groc', spending: true, noneLabel: 'None (from Ready to Assign)', suggest: ['groc', 'gas'], month: M, title: 'Pay this loan from', onPick: id => { picked = id; }, onClose: () => { closed++; } }), root));
  await wait(30);
  yes(doc.activeElement === tile, 'a redraw leaves the focus where it is');
  await click(sheet().querySelectorAll('.ctile').find(t => name(t) === 'Fuel'));
  is(picked, 'gas', 'picked Fuel'); is(closed, 0, 'the opener closes it');
  await act(() => render(null, root)); await wait(20);
  yes(doc.activeElement === opener, 'focus is back where it was');
  opener.remove();
});

test('P3. typing filters at once (name or group), without a tap on the field first; clearing it brings everything back', async () => {
  const data = await seed();
  await show(h(CatInput, { data, value: null, onChange() {}, spending: true, suggest: ['gas'], noneLabel: 'Uncategorized' }));
  catbtn().focus(); await click(catbtn());
  yes(doc.activeElement === field(), 'focused');
  await type(field(), 'fu');
  is(tiles().join(','), 'Fuel', '"fu"');
  yes(doc.activeElement === field(), 'the focus stays in the field while typing');
  await type(field(), 'EAT');
  is(tiles().join(','), 'Eating out', 'any case');
  await type(field(), 'everyday');
  is(tiles().join(','), 'Groceries,Fuel,Eating out', 'a group name');
  await type(field(), 'zzz');
  is(tiles().length, 0, 'no match'); yes(text(sheet()).includes('No category matches "zzz".'), 'says so');
  await type(field(), '');
  is(tiles().join(','), 'Uncategorized,Fuel,Groceries,Fuel,Eating out', 'everything again, with the suggestion');
});

test('P4. picking a tile after a search: the choice is made, the sheet closes, the focus returns to the button, which shows the choice', async () => {
  const data = await seed();
  let value = null;
  const draw = () => act(() => render(h(CatInput, { data, value, onChange: id => { value = id; }, spending: true, noneLabel: 'Uncategorized' }), root));
  await clear(); await draw(); await wait(20);
  catbtn().focus(); await click(catbtn());
  await type(field(), 'groc');
  is(tiles().join(','), 'Groceries', 'one tile');
  await click(sheet().querySelector('.ctile'));
  await draw(); await wait(20);
  is(value, 'groc', 'chosen'); is(sheet(), null, 'closed');
  yes(doc.activeElement === catbtn(), 'focus is back on the button');
  yes(text(catbtn()).includes('Groceries'), 'the button shows it');
  // Opened again: focused again, and the search starts empty.
  await click(catbtn());
  yes(doc.activeElement === field(), 'second opening: focused again');
  is(field().value ?? field().attributes.value ?? '', '', 'empty search');
  is(tiles().length, 4, 'all tiles');
  await click(sheet().querySelector('.ctile.none') || sheet().querySelector('.ctile'));
});

// The page as the picker sees it. A new width starts the "tallest seen" again, as turning the phone does.
const page = (w, hgt) => { globalThis.innerWidth = w; globalThis.innerHeight = hgt; };
const openPicker = async data => {
  await show(h(CatInput, { data, value: null, onChange() {}, spending: true, noneLabel: 'Uncategorized' }));
  catbtn().focus(); await click(catbtn());
};
const closePicker = async () => { await click(sheet().querySelectorAll('button').find(b => text(b) === 'Close')); await wait(20); };

test('P5. the field takes the focus only where the page has room for the keyboard and tiles; the keyboard already being up does not count against it', async () => {
  const data = await seed();
  try {
    is(KEYBOARD_ROOM, 560, 'the height asked for');
    // [name, width, height, focused?]
    const pages = [
      ['phone 360 upright', 360, 711, true], ['phone 393 upright', 393, 778, true], ['phone 430 upright', 430, 854, true],
      ['small phone upright (360 x 640 screen)', 360, 574, true], ['the same with three buttons below', 361, 568, true], ['smallest phone upright (320 x 569 screen)', 320, 515, false],
      ['phone held sideways', 802, 345, false], ['big phone held sideways', 932, 430, false], ['small tablet on its side', 960, 552, false],
      ['one px short', 700, 559, false], ['just enough', 701, 560, true], ['unfolded, near square', 880, 950, true],
      ['tablet on its side', 1280, 720, true], ['desktop', 1440, 900, true],
    ];
    for (const [name, w, hgt, focus] of pages) {
      page(w, hgt);
      is(roomForKeyboard(), focus, name + ': room');
      await openPicker(data);
      yes(!!sheet(), name + ': the sheet opened');
      is(doc.activeElement === field(), focus, name + ': the field has the focus');
      if (!focus) {
        // As before the field took the focus: useModal put it on the sheet, so the keyboard stays down.
        yes(doc.activeElement === sheet(), name + ': the sheet has the focus');
        is(tiles().length, 4, name + ': every tile is drawn');
        await type(field(), 'fu');
        is(tiles().join(','), 'Fuel', name + ': the field still filters once the user goes to it');
      }
      await closePicker();
      is(sheet(), null, name + ': closed');
      yes(doc.activeElement === catbtn(), name + ': focus is back on the button');
    }
    // Upright, typing in another field: the keyboard is up and the page has shrunk to what the keyboard leaves.
    // The category sheet still takes the focus (the keyboard stays up); the page's own height is what counts.
    page(360, 711); is(roomForKeyboard(), true, 'upright, keyboard down');
    page(360, 432); is(roomForKeyboard(), true, 'upright, keyboard up: still room');
    await openPicker(data);
    yes(doc.activeElement === field(), 'opened with the keyboard up: focused');
    await closePicker();
    // Turned sideways with the keyboard up, then the keyboard goes down: no room either way.
    page(802, 121); is(roomForKeyboard(), false, 'sideways, keyboard up');
    page(802, 345); is(roomForKeyboard(), false, 'sideways, keyboard down');
    // Turned back upright.
    page(360, 711); is(roomForKeyboard(), true, 'upright again');
    // No height to go by (not a browser window): focus, as everywhere else in this file.
    page(412, undefined); is(roomForKeyboard(), true, 'unknown height');
  } finally { page(412, undefined); roomForKeyboard(); }
});

test('P6. the sheet keeps the height of the whole list while the search shortens it; measured again when the page changes size or the search is cleared', async () => {
  const data = await seed();
  // What a browser would answer: the sheet's own height when nothing holds it (max-height lifted, no height set),
  // which is the whole list's; otherwise whatever it is held to.
  let natural = 900, measures = 0;
  const resize = [], add = globalThis.addEventListener, rem = globalThis.removeEventListener;
  Node.prototype.getBoundingClientRect = function () {
    const free = this.style.maxHeight === 'none' && !this.style.height;
    if (free) measures++;
    return { height: free ? natural + 0.4 : 600 };
  };
  globalThis.addEventListener = (t, f) => { if (t === 'resize') resize.push(f); };
  globalThis.removeEventListener = (t, f) => { const i = resize.indexOf(f); if (t === 'resize' && i >= 0) resize.splice(i, 1); };
  try {
    await openPicker(data);
    is(sheet().style.height, '901px', 'held at the whole list\'s height, rounded up');
    is(sheet().style.maxHeight, '', 'the stylesheet\'s max-height is back in charge (keyboard, turning)');
    is(resize.length, 1, 'listening for the page changing size');
    const m0 = measures;
    await type(field(), 'fu');
    is(tiles().join(','), 'Fuel', 'filtered');
    is(sheet().style.height, '901px', 'the same height with one match');
    await type(field(), 'zzz');
    is(sheet().style.height, '901px', 'and with none');
    is(measures, m0, 'not measured while filtered (the short list is not the height wanted)');
    natural = 1200; for (const f of [...resize]) f();
    is(sheet().style.height, '901px', 'a resize while filtered keeps the height');
    await type(field(), '');
    is(sheet().style.height, '1201px', 'cleared: measured again');
    natural = 700; for (const f of [...resize]) f();
    is(sheet().style.height, '701px', 'a resize with the whole list drawn measures again');
    is(sheet().style.maxHeight, '', 'max-height left alone again');
    await closePicker();
    is(resize.length, 0, 'closed: no listener left');
  } finally {
    delete Node.prototype.getBoundingClientRect;
    globalThis.addEventListener = add; globalThis.removeEventListener = rem;
  }
});

test('P7. measuring keeps the place in the list; a write that changes nothing drawn does not measure, a changed list does', async () => {
  let data = await seed();
  // A browser's part: with nothing holding the sheet the list has nothing to scroll, so it is put back at the top.
  let natural = 900, measures = 0, list = null, top = 0, sets = 0, zeroed = 0;
  const resize = [], add = globalThis.addEventListener, rem = globalThis.removeEventListener;
  Node.prototype.getBoundingClientRect = function () {
    const free = this.style.maxHeight === 'none' && !this.style.height;
    if (free) { measures++; if (top) zeroed++; top = 0; }
    return { height: free ? natural : 600 };
  };
  globalThis.addEventListener = (t, f) => { if (t === 'resize') resize.push(f); };
  globalThis.removeEventListener = (t, f) => { const i = resize.indexOf(f); if (t === 'resize' && i >= 0) resize.splice(i, 1); };
  const props = () => ({ data, value: null, onChange() {}, spending: true, noneLabel: 'Uncategorized' });
  // The same picker drawn again with newly loaded data, as after a write or a sync (the sheet stays open).
  const reload = async () => { data = await B.loadAll(); await act(() => render(h(CatInput, props()), root)); await wait(20); await act(() => {}); };
  const row = (table, r) => db[table].put({ deleted: 0, updated_at: 2, ...r });
  try {
    await openPicker(data);
    list = sheet().querySelector('.catscroll');
    yes(!!list, 'the list is there');
    Object.defineProperty(list, 'scrollTop', { configurable: true, get: () => top, set: v => { sets++; top = v; } });
    is(sheet().style.height, '900px', 'measured on opening');
    is(measures, 1, 'once');

    // The keyboard goes down or comes up, or the phone is turned: measured again, the place kept.
    top = 600; sets = 0;
    natural = 880; for (const f of [...resize]) f();
    is(measures, 2, 'a resize measures again');
    is(zeroed, 1, 'and the measuring did send the list to the top (the fake behaves as a browser)');
    is(sheet().style.height, '880px', 'the new height is held');
    is(top, 600, 'the list is where it was');
    is(sets, 1, 'put back once');
    top = 0; sets = 0; for (const f of [...resize]) f();
    is(measures, 3, 'measured at the top of the list too');
    is(sets, 0, 'nothing to put back there');
    is(top, 0, 'still at the top');

    // A transaction is ticked off elsewhere: every object in `data` is new, nothing the sheet draws has changed.
    top = 600; sets = 0;
    const before = tiles().join(',');
    await row('transactions', { ...(await txRow('open')), cleared: 1 });
    await reload();
    yes(!!sheet(), 'still open after the write');
    is(tiles().join(','), before, 'the same tiles');
    is(measures, 3, 'a write that changes nothing drawn: not measured');
    is(top, 600, 'the list is not touched'); is(sets, 0, 'nor written to');
    is(resize.length, 1, 'still one listener');

    // What the list draws changes: measured again each time, and the place is still kept.
    const again = async (what, n, hgt) => { natural = hgt; await reload(); is(measures, n, what + ': measured again'); is(sheet().style.height, hgt + 'px', what + ': the new height'); is(top, 600, what + ': the place is kept'); is(resize.length, 1, what + ': one listener'); };
    await row('categories', { id: 'pets', group_id: 'g', name: 'Pets', sort: 9, target: 0, note: '' });
    await again('a category added', 4, 950);
    is(tiles().length, 5, 'the new tile is drawn');
    await row('categories', { ...(await db.categories.get('pets')), name: 'Pets and their very long list of needs' });
    await again('a category renamed', 5, 970);
    await row('categories', { ...(await db.categories.get('pets')), hidden: 1 });
    await again('a category hidden', 6, 900);
    is(tiles().length, 4, 'its tile is gone');
    await row('category_groups', { ...(await db.category_groups.get('g')), name: 'Everyday spending' });
    await again('a group renamed', 7, 905);
    await row('transactions', tx('more', 'chk', -9999900, M + '-07', 'groc', 'Corner Market'));
    await again('an amount that changed', 8, 910);

    // While a search is typed nothing is measured, whatever arrives; clearing it measures once.
    await type(field(), 'fu');
    await row('categories', { id: 'fun', group_id: 'g', name: 'Fun', sort: 10, target: 0, note: '' });
    natural = 300; await reload();
    is(tiles().join(','), 'Fuel,Fun', 'the new category matches the search');
    is(measures, 8, 'not measured while filtered');
    is(sheet().style.height, '910px', 'the height is held');
    natural = 990; await type(field(), '');
    is(measures, 9, 'cleared: measured once');
    is(sheet().style.height, '990px', 'for the list as it is now');
    await closePicker();
    is(resize.length, 0, 'closed: no listener left');
  } finally {
    delete Node.prototype.getBoundingClientRect;
    globalThis.addEventListener = add; globalThis.removeEventListener = rem;
  }
});

test('P8. large text asks for a taller page: unchanged up to 1.3 times, the 360 x 640 screen at twice the size opens keyboard down', async () => {
  const data = await seed(), had = globalThis.getComputedStyle;
  let rootPx = 16;
  globalThis.getComputedStyle = () => ({ fontSize: rootPx + 'px' });
  try {
    for (const px of [undefined, 0, NaN, 12, 16, 18.4, 20.8]) is(keyboardRoom(px), 560, `root font ${px}: the height asked for is the same`);
    yes(keyboardRoom(24) > 575 && keyboardRoom(24) <= 592, '1.5 times: a little more, the 592 page still has room');
    yes(keyboardRoom(28.8) > 592, '1.8 times: more than the 592 page');
    yes(keyboardRoom(32) > 592 && keyboardRoom(32) <= 712, 'twice: more than the 592 page, no more than the smallest usual upright page');
    // [name, width, height, root font, focused?]: pages measured in the Android app
    const pages = [
      ['360 x 640 screen', 360, 592, 16, true], ['the same, 1.3 times', 362, 592, 20.8, true], ['the same, twice', 360, 592, 32, false],
      ['360 x 640 screen, shorter page', 361, 574, 16, true], ['the same, 1.3 times', 363, 574, 20.8, true], ['the same, twice', 361, 574, 32, false],
      ['360 x 800 screen, twice', 364, 752, 32, true], ['393 x 873 screen, 1.3 times', 393, 825, 20.8, true], ['393 x 873 screen, twice', 394, 825, 32, true],
      ['430 wide, twice', 430, 851, 32, true], ['sideways, twice', 873, 345, 32, false], ['sideways', 874, 345, 16, false],
    ];
    for (const [name, w, hgt, px, focus] of pages) {
      page(w, hgt); rootPx = px;
      is(roomForKeyboard(), focus, name + ': room');
      await openPicker(data);
      is(doc.activeElement === field(), focus, name + ': the field has the focus');
      if (!focus) yes(doc.activeElement === sheet(), name + ': the sheet has the focus (keyboard down)');
      await closePicker();
    }
    // A root font that cannot be read counts as the normal size.
    globalThis.getComputedStyle = () => { throw new Error('no styles'); };
    page(365, 592); is(roomForKeyboard(), true, 'unreadable font size: as normal text');
    globalThis.getComputedStyle = () => ({ fontSize: '' });
    page(366, 592); is(roomForKeyboard(), true, 'empty font size: as normal text');
  } finally { globalThis.getComputedStyle = had; if (had === undefined) delete globalThis.getComputedStyle; page(412, undefined); roomForKeyboard(); }
});
