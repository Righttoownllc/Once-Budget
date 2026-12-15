// Take back from the payoff category in a month that has borrowed from a later one. The month's
// Ready to assign shows $0.00 because next month's money covers its shortfall (a __borrow__ row), so the first
// cents taken back repay that borrow and the Ready to assign shown rises by less than what was taken. Take back
// measured itself against the shown figure, found no amount that "came back in full", and wasn't offered.
// It now measures against Ready to assign before borrows (monthView's rta_raw): X taken always frees X, and
// the sheet, the toast and History say how much of it repays the later month.
// Here: the reported shape with its exact numbers, held money, a borrow two months ahead, the earlier and the
// later page, next month's view of the write, Undo through the real store (fake-indexeddb), the screens (Preact
// in a small fake DOM), and two sweeps over generated budgets (no borrow: nothing changes; borrowed and held:
// the write frees exactly X). Fictional data only (Demo Checking, Visa Demo, Store card).
// Run from budget/web:  node --test test/take-back-borrow.test.mjs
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
    export const budgetId = () => 'main'; export const budgetDbName = () => 'budget-take-back-borrow-test';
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

const toasts = [];
globalThis.__ui = { toast: m => toasts.push(m), open() {}, search() {} };
const fire = (n, type, extra = {}) => { const k = Object.keys(n.listeners).find(x => x.toLowerCase() === type); assert.ok(k, `${n.localName} listens for ${type}`); return n.listeners[k].call(n, { type: k, target: n, currentTarget: n, preventDefault() {}, stopPropagation() {}, ...extra }); };
const wait = ms => new Promise(r => st(r, ms));
const click = async n => { await act(() => { Promise.resolve(fire(n, 'click')).catch(e => { throw e; }); }); await wait(40); await act(() => {}); };
const type = async (n, value) => { n.value = value; await act(() => fire(n, 'input')); };
const maybe = pred => everywhere().find(pred) || null;
const btn = (label, scope) => maybe(n => n.localName === 'button' && (!scope || within(n, scope)) && (text(n) === label || n.attributes['aria-label'] === label));
const off = n => n.disabled === true || n.attributes.disabled != null;
const same = (a, b, msg) => assert.ok(a === b, `${msg}: got ${typeof a === "object" ? "(object)" : JSON.stringify(a)}, expected ${typeof b === "object" ? "(object)" : JSON.stringify(b)}`);   // never assert.equal on fake-DOM nodes (they print cyclically)
const ok = (x, msg) => assert.ok(!!x, msg);

const { gen: payGen } = await import('./qa-paygen.mjs');
const { gen: modelGen } = await import('./qa-modelgen.mjs');
const { gen: rollGen } = await import('./qa-rollgen.mjs');
const { planRollOld } = await import('./qa-oldroll.mjs');

// ---- The fictional budget (cents) -------------------------------------------------------------------------
// Rolling on, rolled through last month. Store card: $1,964.73 of hobbies last month with nothing assigned, all
// rolled into Card payoff (its Available -$1,964.73, nothing assigned this month). Visa Demo: $1,019.16 of
// groceries this month, paid for by Groceries (Ready to pay), and $711.15 of fuel with nothing assigned
// (overspent): it owes $1,730.31. Next month has $1,250.00 assigned (Groceries $750.00, Fuel $500.00).
// Cash: a $2,107.78 paycheck. Ready to assign before borrows:
//   cash 2,107.78 - 1,964.73 - 1,730.31 = -1,587.26; Available: Groceries 0, Hobbies 0, Fuel -711.15,
//   Card payoff -1,964.73 = -2,675.88; so -1,587.26 + 2,675.88 - 1,250.00 = -161.38,
// covered by $161.38 borrowed from next month: Ready to assign shows $0.00.
const M = B.ym(), P1 = B.addMonths(M, -1), P2 = B.addMonths(M, -2), P3 = B.addMonths(M, -3), N = B.addMonths(M, 1), N2 = B.addMonths(M, 2);
const PAGES = [P3, P2, P1, M, N, N2];
const mon = m => B.monthLabel(m).split(' ')[0];
const accounts = [
  { id: 'chk', name: 'Demo Checking', type: 'checking', on_budget: 1, sort: 0 },
  { id: 'visa', name: 'Visa Demo', type: 'credit', on_budget: 1, sort: 1 },
  { id: 'store', name: 'Store card', type: 'credit', on_budget: 1, sort: 2 },
];
const groups = [{ id: 'g', name: 'Everyday', sort: 0 }, { id: 'd', name: 'Debt', sort: 1 }];
const categories = [['groc', 'Groceries', 'g'], ['fun', 'Hobbies', 'g'], ['gas', 'Fuel', 'g'], ['pay', 'Card payoff', 'd']].map(([id, name, group_id], i) => ({ id, group_id, name, sort: i, target: 0, note: '' }));
let n = 0;
const tx = (acct, cents, date, cat, extra = {}) => ({ id: 't' + (++n), account_id: acct, amount: cents, date, category_id: cat, payee: 'Demo Shop', created_at: n, ...extra });
const asg = (c, m, a) => ({ category_id: c, month: m, assigned: a, deleted: 0 });
const sumAsg = (d, c, m) => d.months.filter(b => b.category_id === c && b.month === m && !b.deleted).reduce((t, b) => t + b.assigned, 0);
const setAsg = (d, c, m, a) => ({ ...d, months: [...d.months.filter(b => !(b.category_id === c && b.month === m)), asg(c, m, a)] });
const addAsg = (d, c, m, x) => setAsg(d, c, m, sumAsg(d, c, m) + x);
function roll(d, from, through) {
  const { after } = F.planRoll(d, from, through, 'pay');
  const by = {};
  for (const b of after.months) by[b.category_id + '|' + b.month] = (by[b.category_id + '|' + b.month] || 0) + b.assigned;
  return { ...after, months: Object.entries(by).map(([k, a]) => { const [c, m] = k.split('|'); return asg(c, m, a); }), prefs: { ...after.prefs, rolled_through: through } };
}
const view = (d, m = M) => B.monthView(d, m);
const rta = (d, m = M) => view(d, m).ready_to_assign;
const raw = (d, m = M) => view(d, m).rta_raw;
const rowsOf = (d, m = M) => view(d, m).groups.flatMap(g => g.rows);
const payRow = (d, m = M) => rowsOf(d, m).find(r => r.id === 'pay');
const ready = (d, m = M) => Object.fromEntries(Object.entries(B.coverageAll(d, m)).map(([k, c]) => [k, c.ready]));
const debts = (d, m = M) => JSON.stringify(Object.entries(B.coverageAll(d, m)).map(([k, c]) => [k, c.debt]));
const others = (d, m = M) => JSON.stringify(rowsOf(d, m).filter(r => r.id !== 'pay').map(r => [r.id, r.assigned, r.available]));
/** Everything a page shows that a take-back could move. */
const pageOf = (d, m) => { const v = view(d, m), o = { rta: v.ready_to_assign, raw: v.rta_raw, next: v.borrowed_from_next, prev: v.borrowed_by_prev, held: v.held_for_next }; for (const r of rowsOf(d, m)) o[r.id] = r.available; for (const [id, c] of Object.entries(B.coverageAll(d, m))) o['ready.' + id] = c.ready; return JSON.stringify(Object.keys(o).sort().map(k => [k, o[k]])); };
/** The write a take-back makes, on a copy. */
const taken = (d, sh, m = M) => setAsg(d, 'pay', m, sh.assigned);
/**
 * borrow: 'exact' (what this month is short, as the app records it), a number, or 0. borrow2: recorded two
 * months ahead. hold: held for next month. payP1 / payN: assigned to Card payoff last month / next month.
 */
function budget({ cash = 210778, borrow = 'exact', borrow2 = 0, hold = 0, payP1 = 0, payN = 0 } = {}) {
  n = 0;
  const txs = [
    tx('chk', cash, P3 + '-01', null, { payee: 'Paycheck' }),
    tx('store', -196473, P1 + '-12', 'fun'),
    tx('visa', -101916, M + '-03', 'groc'),
    tx('visa', -71115, M + '-04', 'gas'),
  ];
  let d = { accounts, groups, categories, months: [asg('groc', M, 101916), asg('groc', N, 75000), asg('gas', N, 50000)], txs, scheduled: [], rules: [], prefs: { payoff_category_id: 'pay', roll_card_overspending: '1' } };
  d = roll(d, P3, P1);
  if (payP1) d = addAsg(d, 'pay', P1, payP1);
  if (payN) d = addAsg(d, 'pay', N, payN);
  if (hold) d = setAsg(d, B.HOLD, N, hold);
  const short = Math.max(0, -raw(d));
  if (borrow) d = setAsg(d, B.BORROW, N, -(borrow === 'exact' ? short : borrow));
  if (borrow2) d = setAsg(d, B.BORROW, N2, -borrow2);
  return d;
}
const line = sh => [F.payoffShiftLine(sh), F.payoffRepayLine(sh)].filter(Boolean).join(' ');

// ---- The reported shape -----------------------------------------------------------------------------------
test('the reported shape: a month that borrowed $161.38 from next month offers all $1,019.16; $50.00 repays the borrow, the full amount leaves $857.78', () => {
  const d = budget();
  const v = view(d);
  same(v.rta_raw, -16138, 'Ready to assign before borrows'); same(v.borrowed_from_next, 16138, 'borrowed'); same(v.ready_to_assign, 0, 'shown');
  same(sumAsg(d, B.BORROW, N), -16138, 'the borrow row');
  same(payRow(d).available, -196473, 'Card payoff holds Store card\'s rolled debt'); same(payRow(d).assigned, 0, 'nothing assigned this month');
  same(JSON.stringify(ready(d)), JSON.stringify({ visa: 101916, store: 0 }), 'Ready to pay');
  same(B.coverageAll(d, M).visa.debt, 173031, 'Visa Demo owes'); same(B.coverageAll(d, M).visa.overspent, 71115, 'overspent');
  same(F.payoffSetAside(d, M).total, 101916, 'set aside');
  const T = F.payoffTakeable(d, M);
  same(T.here, 101916, 'all of it is offered (was 0)'); same(T.total, 101916, 'total'); same(T.earlier, 0, 'earlier');
  same(F.payoffBorrowed(d, M), 16138, 'payoffBorrowed');

  // $50.00: all of it repays next month; Ready to assign stays $0.00.
  const s50 = F.payoffShift(d, M, -5000);
  same(s50.delta, -5000, 'delta (was 0)'); same(s50.assigned, -5000, 'the write'); same(s50.repays, 5000, 'repays'); same(s50.repaysNext, 5000, 'to next month');
  same(s50.rta, 0, 'rta'); same(s50.rtaAfter, 0, 'rtaAfter');
  same(JSON.stringify(s50.cards.map(c => [c.name, c.before, c.after])), JSON.stringify([['Visa Demo', 101916, 96916]]), 'cards');
  const a50 = taken(d, s50);
  same(raw(a50), -11138, 'raw after $50.00'); same(view(a50).borrowed_from_next, 11138, 'still borrowed'); same(rta(a50), 0, 'shown after $50.00');
  same(payRow(a50).available, -201473, 'Card payoff after $50.00');
  same(line(s50), `Visa Demo's Ready to pay drops to $969.16. $50.00 goes back to ${mon(N)}'s money that ${mon(M)} borrowed`, 'the effect line');
  same(F.takeBackWhere(s50), ` to ${mon(N)}'s money that ${mon(M)} borrowed`, 'where, all repaid');

  // All $1,019.16: $161.38 repays next month, $857.78 reaches Ready to assign; Card payoff -$2,983.89.
  const sAll = F.payoffShift(d, M, -101916);
  same(sAll.delta, -101916, 'delta'); same(sAll.repays, 16138, 'repays'); same(sAll.repaysNext, 16138, 'to next month'); same(sAll.rtaAfter, 85778, 'rtaAfter');
  const aAll = taken(d, sAll);
  same(raw(aAll), 85778, 'raw after all'); same(view(aAll).borrowed_from_next, 0, 'nothing borrowed any more'); same(rta(aAll), 85778, 'shown after all');
  same(payRow(aAll).available, -298389, 'Card payoff after all'); same(JSON.stringify(ready(aAll)), JSON.stringify({ visa: 0, store: 0 }), 'Ready to pay after all');
  same(line(sAll), `Visa Demo's Ready to pay drops to $0.00. $161.38 goes back to ${mon(N)}'s money that ${mon(M)} borrowed`, 'the effect line, all');
  same(F.takeBackWhere(sAll), `: $161.38 to ${mon(N)}'s money that ${mon(M)} borrowed, $857.78 to Ready to assign`, 'where, part repaid');
  same(F.takeBackWhere(sAll, '→'), `: $161.38 → ${mon(N)}'s money that ${mon(M)} borrowed, $857.78 → Ready to assign`, 'where, for Move');
  // Exactly the borrow, and a cent more.
  same(F.payoffShift(d, M, -16138).rtaAfter, 0, 'the borrow exactly: still $0.00'); same(F.payoffShift(d, M, -16139).rtaAfter, 1, 'a cent more: 1 cent arrives'); same(F.payoffShift(d, M, -16139).repays, 16138, 'and no more is repaid');
  // No balance and no other category changes; asking for more is capped.
  for (const a of [a50, aAll]) { same(debts(a), debts(d), 'balances'); same(others(a), others(d), 'other categories'); same(others(a, N), others(d, N), 'next month\'s categories'); }
  same(F.payoffShift(d, M, -999999).delta, -101916, 'capped');
  // Without the borrow row (the month just shows -$161.38) nothing is repaid and the old wording stands.
  const plain = budget({ borrow: 0 });
  same(rta(plain), -16138, 'no borrow: shown as short');
  const sp = F.payoffShift(plain, M, -5000);
  same(sp.repays, 0, 'no borrow: repays'); same(sp.rtaAfter, -11138, 'no borrow: rtaAfter'); same(F.payoffRepayLine(sp), '', 'no borrow: no repay line'); same(F.takeBackWhere(sp), ' to Ready to assign', 'no borrow: where');
  same(F.payoffTakeable(plain, M).here, 101916, 'no borrow: offered'); same(F.payoffBorrowed(plain, M), 0, 'no borrow: payoffBorrowed');
});

test('next month\'s page sees the same write: its Ready to assign rises by all of X, and what it lent this month falls by what was repaid', () => {
  const d = budget();
  // Next month has no income of its own here: before borrows it is as short as this month, and the borrow isn't
  // added back there (it's this month's page that shows $0.00).
  same(raw(d, N), -16138, 'next month before'); same(rta(d, N), -16138, 'next month shown'); same(view(d, N).borrowed_by_prev, 16138, 'lent to this month');
  for (const [x, shown, lent] of [[5000, -11138, 11138], [16138, 0, 0], [101916, 85778, 0]]) {
    const a = taken(d, F.payoffShift(d, M, -x));
    same(rta(a, N), shown, `${x}: next month shows`); same(rta(a, N) - rta(d, N), x, `${x}: next month rises by all of it`);
    same(view(a, N).borrowed_by_prev, lent, `${x}: still lent`); same(view(a).borrowed_from_next, lent, `${x}: and this month borrows the same`);
    same(ready(d, N).visa - ready(a, N).visa, x, `${x}: next month's Ready to pay falls by it too`);
  }
  // The recorded borrow row is not rewritten: a take-back is one assignment (Undo restores the borrow's effect).
  const a = taken(d, F.payoffShift(d, M, -5000));
  same(sumAsg(a, B.BORROW, N), -16138, 'the borrow row stays'); same(a.months.length, d.months.length + 1, 'one row written');
  // What's recorded beyond what the month still needs is the leftover the money check already offers to clear.
  const sb = F.moneyCheck(a, M).staleBorrow;
  ok(sb && sb.recorded === 16138 && sb.used === 11138 && sb.extra === 5000, 'To check: a leftover $50.00 taken from next month'); ok(!F.moneyCheck(d, M).staleBorrow, 'none before');
});

test('money held for next month, a stale borrow, a borrow two months ahead, and both at once', () => {
  // Held: $300.00 held for next month and no borrow needed ($461.38 more cash). Nothing to repay: X arrives.
  const held = budget({ cash: 210778 + 46138, hold: 30000 });
  same(raw(held), 0, 'held: raw'); same(view(held).held_for_next, 30000, 'held: held'); same(sumAsg(held, B.BORROW, N), 0, 'held: no borrow');
  same(F.payoffTakeable(held, M).here, 101916, 'held: offered');
  let sh = F.payoffShift(held, M, -5000);
  same(sh.repays, 0, 'held: repays'); same(sh.rtaAfter, 5000, 'held: rtaAfter'); same(view(taken(held, sh)).held_for_next, 30000, 'held: the hold stays'); same(rta(taken(held, sh), N) - rta(held, N), 5000, 'held: next month too');
  // Held and borrowed: the hold makes the month $300.00 shorter, the borrow covers $461.38.
  const both = budget({ hold: 30000 });
  same(raw(both), -46138, 'held+borrowed: raw'); same(rta(both), 0, 'held+borrowed: shown'); same(F.payoffTakeable(both, M).here, 101916, 'held+borrowed: offered');
  sh = F.payoffShift(both, M, -101916);
  same(sh.repays, 46138, 'held+borrowed: repays'); same(sh.rtaAfter, 55778, 'held+borrowed: 1,019.16 - 461.38'); same(view(taken(both, sh)).held_for_next, 30000, 'held+borrowed: the hold stays');
  // A stale borrow: $300.00 recorded, $161.38 needed. Only what's counted is repaid.
  const stale = budget({ borrow: 30000 });
  same(view(stale).borrowed_from_next, 16138, 'stale: counted'); same(rta(stale), 0, 'stale: shown');
  sh = F.payoffShift(stale, M, -101916);
  same(sh.repays, 16138, 'stale: repays'); same(sh.rtaAfter, 85778, 'stale: rtaAfter');
  // A borrow smaller than the shortfall: $100.00 of $161.38. Shown -$61.38; $50.00 comes in full (the month still
  // needs all of the borrow), and of the whole amount $100.00 is repaid.
  const part = budget({ borrow: 10000 });
  same(rta(part), -6138, 'part: shown');
  sh = F.payoffShift(part, M, -5000);
  same(sh.repays, 0, 'part: $50.00 repays nothing'); same(sh.rtaAfter, -1138, 'part: $50.00 arrives');
  sh = F.payoffShift(part, M, -101916);
  same(sh.repays, 10000, 'part: all repays the $100.00'); same(sh.rtaAfter, 85778, 'part: rtaAfter');
  // Recorded two months ahead instead (next month's shortfall covered by the month after): this month's page
  // counts it too (monthView's borrowedLater), and the line names "later months".
  const later = budget({ borrow: 0, borrow2: 16138 });
  same(view(later).borrowed_from_next, 0, 'later: none from next'); same(rta(later), 0, 'later: shown'); same(F.payoffBorrowed(later, M), 16138, 'later: counted');
  same(F.payoffTakeable(later, M).here, 101916, 'later: offered');
  sh = F.payoffShift(later, M, -5000);
  same(sh.repays, 5000, 'later: repays'); same(sh.repaysNext, 0, 'later: none of it to next month'); same(sh.rtaAfter, 0, 'later: stays');
  same(F.payoffRepayLine(sh), `$50.00 goes back to later months' money that ${mon(M)} borrowed`, 'later: the line');
  same(F.takeBackWhere(sh), ` to later months' money that ${mon(M)} borrowed`, 'later: where');
  sh = F.payoffShift(later, M, -101916);
  same(sh.repays, 16138, 'later: all repays'); same(sh.rtaAfter, 85778, 'later: rtaAfter');
  // Both recorded (next month and the one after): monthView counts each, so this month shows $161.38, and a
  // take-back shrinks both at once. The numbers stay the model's: shown after = shown + X - repays.
  const two = budget({ borrow2: 16138 });
  same(rta(two), 16138, 'two: shown (both counted)'); same(F.payoffTakeable(two, M).here, 101916, 'two: offered');
  for (const x of [5000, 16138, 101916]) {
    sh = F.payoffShift(two, M, -x);
    same(sh.delta, -x, `two ${x}: delta`); same(raw(taken(two, sh)) - raw(two), x, `two ${x}: frees X`);
    same(sh.rtaAfter, rta(taken(two, sh)), `two ${x}: rtaAfter is the page's`); same(sh.rtaAfter - sh.rta, x - sh.repays, `two ${x}: shown = X - repays`);
  }
});

test('other pages: next month\'s (its own assignment) and last month\'s, with this month borrowed', () => {
  // $200.00 assigned to Card payoff next month: this month is $361.38 short and borrows it. On next month's page
  // only that $200.00 comes back; next month hasn't borrowed, so nothing is repaid there and its Ready to assign
  // (shown short) rises by X. This month's page stays $0.00: it needs that much less of the borrow.
  const nx = budget({ payN: 20000 });
  same(raw(nx), -36138, 'later page: this month raw'); same(rta(nx), 0, 'later page: this month shown'); same(rta(nx, N), -36138, 'later page: next month shown');
  let T = F.payoffTakeable(nx, N, M);
  same(T.here, 20000, 'later page: what was assigned there'); same(T.earlier, T.total - 20000, 'later page: the rest sits earlier');
  let sh = F.payoffShift(nx, N, -5000, M);
  same(sh.at, N, 'later page: at'); same(sh.delta, -5000, 'later page: delta'); same(sh.repays, 0, 'later page: repays'); same(sh.rtaAfter, -31138, 'later page: rtaAfter');
  let a = taken(nx, sh, N);
  same(rta(a, N), -31138, 'later page: written'); same(rta(a), 0, 'later page: this month stays $0.00'); same(view(a).borrowed_from_next, 31138, 'later page: this month borrows less');
  same(F.payoffTakeable(nx, M).here, 101916, 'later page: this month still offers its own');
  // $300.00 assigned to Card payoff last month ($300.00 more cash, so this month is short the same $161.38).
  // Last month's page: what's still set aside now comes back there; the numbers are this month's. $300.00 of it:
  const pv = budget({ cash: 210778 + 30000, payP1: 30000 });
  same(raw(pv), -16138, 'earlier page: this month raw'); same(F.payoffSetAside(pv, M).total, 131916, 'earlier page: set aside now');
  T = F.payoffTakeable(pv, P1, M);
  // (That page shows this month's purchases as Ready to pay too, and all of what's still set aside now comes back
  // there: the same as for this budget without its borrow row.)
  same(T.here, 131916, 'earlier page: offered there'); same(F.payoffTakeable({ ...pv, months: pv.months.filter(b => b.category_id !== B.BORROW) }, P1, M).here, 131916, 'earlier page: as without the borrow');
  sh = F.payoffShift(pv, P1, -30000, M);
  same(sh.at, M, 'earlier page: at'); same(sh.delta, -30000, 'earlier page: delta'); same(sh.repays, 16138, 'earlier page: repays'); same(sh.rtaAfter, 13862, 'earlier page: 300.00 - 161.38');
  a = taken(pv, sh, P1);
  same(rta(a), 13862, 'earlier page: written'); same(raw(a) - raw(pv), 30000, 'earlier page: frees X now'); same(raw(a, P1) - raw(pv, P1), 30000, 'earlier page: and on that page');
  same(F.payoffSetAside(a, M).total, 101916, 'earlier page: set aside falls by X'); same(debts(a), debts(pv), 'earlier page: balances');
  same(F.payoffRepayLine(sh), `$161.38 goes back to ${mon(N)}'s money that ${mon(M)} borrowed`, 'earlier page: the line names this month');
});

test('funding in the borrowed month (the other direction): the amount arrives in Card payoff and leaves Ready to assign before borrows; no search to fail', () => {
  // The borrow is exactly what the month was short: $50.00 more funded shows as -$50.00 (nothing more is borrowed).
  const d = budget();
  same(F.payoffAssignFor(d, M, 5000), 5000, 'the write is X');
  let sh = F.payoffShift(d, M, 5000);
  same(sh.delta, 5000, 'delta'); same(sh.assigned, 5000, 'assigned'); same(sh.rta, 0, 'rta'); same(sh.rtaAfter, -5000, 'rtaAfter'); same(sh.repays, 0, 'repays');
  let a = taken(d, sh);
  same(payRow(a).available - payRow(d).available, 5000, 'Card payoff +X'); same(raw(a) - raw(d), -5000, 'before borrows -X'); same(view(a).borrowed_from_next, 16138, 'the borrow is as recorded');
  same(JSON.stringify(sh.cards.map(c => [c.name, c.before, c.after])), JSON.stringify([['Store card', 0, 5000]]), 'Store card gets it');
  // A stale borrow ($300.00 recorded, $161.38 needed): the same write, and the month uses $50.00 more of what was
  // recorded, as it does for an assignment to any category: Ready to assign stays $0.00.
  const stale = budget({ borrow: 30000 });
  sh = F.payoffShift(stale, M, 5000); a = taken(stale, sh);
  same(sh.rtaAfter, 0, 'stale: rtaAfter'); same(raw(a), -21138, 'stale: before borrows'); same(view(a).borrowed_from_next, 21138, 'stale: borrowed');
  same(payRow(a).available - payRow(stale).available, 5000, 'stale: Card payoff +X');
});

// ---- Through the real store -------------------------------------------------------------------------------
async function seed(d) {
  const { db } = store;
  for (const t of ['budget_months', 'household_prefs', 'history', 'outbox']) await db[t].clear();
  for (const b of d.months) await store.assign(b.category_id, b.month, b.assigned);
  for (const [k, v] of Object.entries(d.prefs)) await store.setPref(k, v);
  await db.history.clear(); await db.outbox.clear();
  return async () => ({ ...d, months: (await db.budget_months.toArray()).filter(r => !r.deleted).map(({ category_id, month, assigned }) => asg(category_id, month, assigned)), prefs: Object.fromEntries((await db.household_prefs.toArray()).filter(r => !r.deleted).map(r => [r.id, r.value])) });
}
const keyOf = d => JSON.stringify([d.months.filter(b => b.assigned !== 0).map(b => [b.category_id, b.month, b.assigned]).sort(), Object.entries(d.prefs).sort()]);
const pages = d => PAGES.map(m => pageOf(d, m)).join('\n');
/** The same with the cards' Ready to pay as one total per page. */
const sums = (d, from = 0) => PAGES.slice(from).map(m => { const v = view(d, m), c = B.coverageAll(d, m); return JSON.stringify([v.ready_to_assign, v.rta_raw, v.borrowed_from_next, v.borrowed_by_prev, v.held_for_next, rowsOf(d, m).map(r => [r.id, r.available]), Object.values(c).reduce((t, x) => t + x.ready, 0), Object.entries(c).map(([k, x]) => [k, x.debt])]); }).join('\n');

test('the write and Undo through the real store: one history entry that says where the money went; Undo restores every page, the borrow included', async () => {
  const d0 = budget();
  const loadD = await seed(d0);
  let d = await loadD();
  const k0 = keyOf(d), p0 = pages(d);
  same(await F.takeBackFromPayoff(d, M, 5000), 5000, 'took $50.00');
  let d1 = await loadD();
  same(rta(d1), 0, 'shown stays $0.00'); same(raw(d1), -11138, 'raw'); same(view(d1).borrowed_from_next, 11138, 'borrowed'); same(ready(d1).visa, 96916, 'Ready to pay');
  let hist = (await store.historyList(9)).filter(x => !/^Undo: /.test(x.label || ''));
  same(hist.length, 1, 'one history entry');
  same(hist[0].label, `Took $50.00 back from Card payoff to ${mon(N)}'s money that ${mon(M)} borrowed`, 'the label');
  await store.undoBatch(hist[0].batch);
  d = await loadD();
  same(keyOf(d), k0, 'Undo: the rows'); same(pages(d), p0, 'Undo: every page');
  same(view(d).borrowed_from_next, 16138, 'Undo: borrowed again'); same(F.payoffTakeable(d, M).here, 101916, 'Undo: offered again');
  // All of it.
  same(await F.takeBackFromPayoff(d, M, 999999), 101916, 'took all, capped');
  d1 = await loadD();
  same(rta(d1), 85778, 'shown'); same(view(d1).borrowed_from_next, 0, 'borrowed'); same(payRow(d1).available, -298389, 'Card payoff'); same(sumAsg(d1, B.BORROW, N), -16138, 'the borrow row is untouched');
  same(rta(d1, N), 85778, 'next month'); same(F.payoffSetAside(d1, M).total, 0, 'nothing set aside');
  hist = (await store.historyList(9)).filter(x => /^Took /.test(x.label || ''));
  same(hist[0].label, `Took $1,019.16 back from Card payoff: $161.38 to ${mon(N)}'s money that ${mon(M)} borrowed, $857.78 to Ready to assign`, 'the label, part repaid');
  // Funding it again (the Fund write) puts every page back; then Undo of both does too.
  same(await F.coverFrom(d1, M, ['pay'], 'rta', 101916, 'Funded'), 101916, 'funded again');
  const d2 = await loadD();
  same(pages(d2), p0, 'funded again: every page as at the start');
  await store.undoBatch((await store.historyList(9)).find(x => /^Funded/.test(x.label || '')).batch);
  await store.undoBatch(hist[0].batch);
  d = await loadD();
  same(pages(d), p0, 'Undo of both: every page'); same(sumAsg(d, 'pay', M), 0, 'Undo of both: nothing assigned');
});

// ---- The screens ------------------------------------------------------------------------------------------
const show = async (View, data, fresh = true) => { if (fresh) await act(() => render(null, root)); await act(() => render(h(View, { data }), root)); await wait(30); await act(() => {}); };
const dialog = label => maybe(x => x.attributes['aria-label'] === label && x.attributes.role === 'dialog');
const moneySpans = n => all(n).filter(x => x.localName === 'span' && hasCls(x, 'money')).map(text);

test('Card payoff sheet in the borrowed month: Take back is offered, the sheet says what repays next month, and the toast and History do too; Move… → Ready to assign the same', async () => {
  const loadD = await seed(budget());
  let d = await loadD();
  await show(Budget, d);
  await click(find(x => hasCls(x, 'crow') && text(x).includes('Card payoff'), 'Card payoff row'));
  assert.match(sheetText(), /\$1,019\.16 set aside for card payments ?Visa Demo \$1,019\.16/);
  // The button doesn't promise Ready to assign: the first of it repays next month.
  ok(!btn('Take back to Ready to assign', doc.body), 'not "to Ready to assign"');
  await click(find(x => x.localName === 'button' && within(x, doc.body) && text(x) === 'Take back', 'Take back'));
  ok(!dialog('Take back to Ready to assign'), 'the sheet\'s title doesn\'t promise it either');
  let tb = dialog('Take back'); ok(tb, 'the Take back sheet');
  let box = find(x => x.localName === 'input' && within(x, tb), 'amount');
  same(box.value ?? box.attributes.value, '1019.16', 'all of it by default');
  assert.match(text(tb), /\$1,019\.16 is set aside for card payments\. Taking it back doesn't change what you owe on any card: that part of the balance just isn't set aside any more, and shows in Card payoff as card debt to fund\./);
  const eff = () => text(find(x => hasCls(x, 'tbeffect') && within(x, tb), 'effect line'));
  same(eff(), `Visa Demo's Ready to pay drops to $0.00. $161.38 goes back to ${mon(N)}'s money that ${mon(M)} borrowed; Ready to assign becomes $857.78, Card payoff -$2,983.89.`, 'effect, all');
  await type(box, '50');
  same(eff(), `Visa Demo's Ready to pay drops to $969.16. $50.00 goes back to ${mon(N)}'s money that ${mon(M)} borrowed; Ready to assign stays $0.00, Card payoff -$2,014.73.`, 'effect, $50.00');
  // Every amount in the line is a money span (Hide balances), and the line's numbers are the model's.
  const sh = F.payoffShift(d, M, -5000);
  const spans = moneySpans(find(x => hasCls(x, 'tbeffect') && within(x, tb), 'effect line'));
  same(spans.join('|'), [B.fmt(sh.cards[0].after), B.fmt(sh.repays), B.fmt(sh.rtaAfter), B.fmt(payRow(d).available - 5000)].join('|'), 'money spans');
  await type(box, '1019.17');
  assert.match(text(tb), /Only \$1,019\.16 is set aside there\./);
  await type(box, '50');
  toasts.length = 0;
  await click(find(x => x.localName === 'button' && within(x, tb) && text(x) === 'Take back $50.00', 'go'));
  await wait(80);
  d = await loadD();
  same(toasts.join('|'), `Took $50.00 back to ${mon(N)}'s money that ${mon(M)} borrowed`, 'toast');
  same((await store.historyList(5))[0].label, `Took $50.00 back from Card payoff to ${mon(N)}'s money that ${mon(M)} borrowed`, 'History');
  same(rta(d), 0, 'Ready to assign stays'); same(ready(d).visa, 96916, 'Ready to pay'); same(payRow(d).available, -201473, 'Card payoff');
  await show(Budget, d, false);
  ok(!dialog('Take back'), 'the sheet closed');

  // Move… → Ready to assign: the same write, the same truth. $200.00: $111.38 still repays, $88.62 arrives.
  await click(btn('Move…', doc.body));
  const move = find(x => x.attributes['aria-label'] === 'Move money', 'Move sheet');
  await click(find(x => x.localName === 'button' && within(x, move) && text(x) === 'From Card payoff', 'From'));
  ok(find(x => x.localName === 'button' && within(x, move) && text(x) === 'All $969.16', 'All chip'));
  const amt = find(x => x.localName === 'input' && within(x, move), 'amount');
  await type(amt, '100');
  assert.ok(text(move).includes(`$100.00 goes back to ${mon(N)}'s money that ${mon(M)} borrowed; Ready to assign stays $0.00.`), 'Move: all repaid');
  await type(amt, '200');
  assert.ok(text(move).includes(`$111.38 goes back to ${mon(N)}'s money that ${mon(M)} borrowed; Ready to assign becomes $88.62.`), 'Move: part repaid');
  toasts.length = 0;
  await click(find(x => x.localName === 'button' && within(x, move) && text(x) === 'Move $200.00', 'Move'));
  await wait(80);
  d = await loadD();
  same(toasts.join('|'), `Moved $200.00: $111.38 → ${mon(N)}'s money that ${mon(M)} borrowed, $88.62 → Ready to assign`, 'Move toast');
  same((await store.historyList(5))[0].label, `Took $200.00 back from Card payoff: $111.38 to ${mon(N)}'s money that ${mon(M)} borrowed, $88.62 to Ready to assign`, 'Move History');
  same(rta(d), 8862, 'Ready to assign'); same(view(d).borrowed_from_next, 0, 'nothing borrowed any more');

  // Nothing borrowed any more: the old wording is back, untouched.
  await show(Budget, d, false);
  await click(btn('Take back to Ready to assign', doc.body));
  tb = dialog('Take back to Ready to assign'); ok(tb, 'the usual title');
  box = find(x => x.localName === 'input' && within(x, tb), 'amount');
  await type(box, '50');
  same(eff(), 'Visa Demo\'s Ready to pay drops to $719.16. Ready to assign becomes $138.62, Card payoff -$2,264.73.', 'the usual effect line');
  toasts.length = 0;
  await click(find(x => x.localName === 'button' && within(x, tb) && text(x) === 'Take back $50.00', 'go'));
  await wait(80);
  same(toasts.join('|'), 'Took $50.00 back to Ready to assign', 'the usual toast');
  same((await store.historyList(5))[0].label, 'Took $50.00 back from Card payoff to Ready to assign', 'the usual History');
  await act(() => render(null, root));
});

// ---- Sweeps over generated budgets -------------------------------------------------------------------------
const none = bad => assert.ok(bad.length === 0, `${bad.length} failing, e.g.\n  ${bad.slice(0, 8).join('\n  ')}`);
const SWEEP = +process.env.TB_SWEEP || 150;
const hasPay = d => d.prefs?.payoff_category_id === 'pay' && d.categories.some(c => c.id === 'pay');

test('no borrow, no hold: nothing changes. Over generated budgets (three generators) Ready to assign before borrows is the one shown on every page, before and after a take-back, so the new measure is the old one', () => {
  const bad = []; let cases = 0, takes = 0;
  const gens = [['model', s => modelGen(s, B, [F.planRoll, planRollOld(B, F)]).d], ['roll', s => rollGen(s, B, F).d], ['pay', s => payGen(s, B, F).d]];
  for (const [name, make] of gens) for (let s = 1; s <= SWEEP; s++) {
    const d = make(s), say = m => bad.push(`${name} ${s}: ${m}`);
    if (d.months.some(b => b.category_id === B.BORROW || b.category_id === B.HOLD)) { say('the generator made a borrow or a hold'); continue; }
    cases++;
    for (const m of PAGES) if (rta(d, m) !== raw(d, m)) say(`${m}: shown ${rta(d, m)} but raw ${raw(d, m)}`);
    if (!hasPay(d)) { if (F.payoffTakeable(d, M).here !== 0) say('takeable without a payoff category'); continue; }
    for (const m of [P1, M, N]) {
      const T = F.payoffTakeable(d, m, M);
      if (F.payoffBorrowed(d, m, M) !== 0) say(`${m}: payoffBorrowed`);
      for (const x of [...new Set([T.here, Math.ceil(T.here / 2), 1])]) {
        if (!(x > 0) || x > T.here) continue;
        const sh = F.payoffShift(d, m, -x, M), a = taken(d, sh, m);
        takes++;
        if (sh.delta !== -x) say(`${m} ${x}: delta ${sh.delta}`);
        if (sh.repays !== 0 || sh.repaysNext !== 0) say(`${m} ${x}: repays ${sh.repays}`);
        if (sh.rtaAfter - sh.rta !== x) say(`${m} ${x}: Ready to assign rises ${sh.rtaAfter - sh.rta}`);
        if (rta(a, m) - rta(d, m) !== x || rta(a, M) - rta(d, M) !== x) say(`${m} ${x}: the pages rise ${rta(a, m) - rta(d, m)} / ${rta(a, M) - rta(d, M)}`);
        for (const p of PAGES) if (rta(a, p) !== raw(a, p)) say(`${m} ${x}: after, ${p} shown differs from raw`);
        if (F.takeBackWhere(sh) !== ' to Ready to assign' || F.payoffRepayLine(sh) !== '') say(`${m} ${x}: wording`);
      }
    }
  }
  none(bad);
  ok(cases >= SWEEP * 3 - 5 && takes >= SWEEP, `enough: ${cases} budgets, ${takes} take-backs`);
});

/** A generated budget made short, borrowed and/or held: money assigned next month, a hold, borrow rows (exact, too small, stale; sometimes two months ahead too). */
function shorten(d, seed) {
  let s = (seed * 2654435761) >>> 0;
  const r = () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const int = (a, b) => a + Math.floor(r() * (b - a + 1));
  const kind = { hold: r() < 0.35, borrow: r() < 0.85, later: r() < 0.25 };
  if (kind.hold) d = setAsg(d, B.HOLD, N, int(1, 40000));
  if (kind.borrow) {
    if (raw(d) >= 0) d = addAsg(d, 'groc', N, raw(d) + int(1, 60000));
    const short = -raw(d), k = r();
    d = setAsg(d, B.BORROW, N, -(k < 0.6 ? short : k < 0.8 ? int(1, short) : short + int(1, 30000)));
    if (kind.later && -raw(d, N) > 0) d = setAsg(d, B.BORROW, N2, -int(1, -raw(d, N)));
  }
  return { d, kind };
}

test('borrowed and held months, generated: the same amount is offered as without the borrow, taking X frees exactly X (Ready to assign before borrows +X, set aside -X, balances and other categories unchanged), the line\'s numbers are the model\'s, and funding X again restores every page', () => {
  const bad = []; const st = { n: 0, borrowed: 0, held: 0, later: 0, repaid: 0, part: 0, full: 0, used: 0, same: 0, plain: 0 };
  for (let seed = 1; seed <= SWEEP * 2; seed++) {
    const g = payGen(seed, B, F);
    if (!g.info.hasPayoff) continue;
    const { d, kind } = shorten(g.d, seed), say = m => bad.push(`seed ${seed}: ${m}`);
    const bare = { ...d, months: d.months.filter(b => b.category_id !== B.BORROW) };
    const T = F.payoffTakeable(d, M), T0 = F.payoffTakeable(bare, M);
    if (T.here !== T0.here || T.total !== T0.total) say(`offered ${T.here} of ${T.total}; without the borrow rows ${T0.here} of ${T0.total}`);
    if (!(T.here > 0)) continue;
    st.n++; if (F.payoffBorrowed(d, M) > 0) st.borrowed++; if (kind.hold) st.held++; if (sumAsg(d, B.BORROW, N2)) st.later++;
    const p0 = pages(d), set0 = F.payoffSetAside(d, M).total, lent0 = F.payoffBorrowed(d, M);
    for (const x of [...new Set([1, Math.ceil(T.here / 3), Math.min(T.here, lent0 || 1), Math.min(T.here, lent0 + 1), T.here])]) {
      const sh = F.payoffShift(d, M, -x), sb = F.payoffShift(bare, M, -x), a = taken(d, sh);
      if (sh.delta !== -x) { say(`${x}: delta ${sh.delta}`); continue; }
      if (sh.assigned !== sb.assigned || JSON.stringify(sh.cards) !== JSON.stringify(sb.cards)) say(`${x}: the write or the cards differ from the budget without borrow rows`);
      if (sh.assigned !== sumAsg(d, 'pay', M) - x) st.used++;
      if (raw(a) - raw(d) !== x) say(`${x}: Ready to assign before borrows rises ${raw(a) - raw(d)}`);
      if (raw(a, N) - raw(d, N) !== x) say(`${x}: next month's rises ${raw(a, N) - raw(d, N)}`);
      if (set0 - F.payoffSetAside(a, M).total !== x) say(`${x}: set aside falls ${set0 - F.payoffSetAside(a, M).total}`);
      if (payRow(d).available - payRow(a).available !== x) say(`${x}: the category falls ${payRow(d).available - payRow(a).available}`);
      if (debts(a) !== debts(d)) say(`${x}: a balance changed`);
      if (others(a) !== others(d) || others(a, N) !== others(d, N)) say(`${x}: another category changed`);
      if (view(a).held_for_next !== view(d).held_for_next) say(`${x}: the hold changed`);
      for (const c of sh.cards) if (ready(a)[c.id] !== c.after || ready(d)[c.id] !== c.before) say(`${x}: ${c.name}'s Ready to pay`);
      // The line's numbers.
      if (sh.rta !== rta(d) || sh.rtaAfter !== rta(a)) say(`${x}: rta ${sh.rta} -> ${sh.rtaAfter}, the pages say ${rta(d)} -> ${rta(a)}`);
      if (sh.repays !== lent0 - F.payoffBorrowed(a, M) || sh.repays < 0) say(`${x}: repays ${sh.repays}, the borrows counted fell ${lent0 - F.payoffBorrowed(a, M)}`);
      if (sh.rtaAfter - sh.rta !== x - sh.repays) say(`${x}: shown rises ${sh.rtaAfter - sh.rta}, not X - repays = ${x - sh.repays}`);
      if (sh.repaysNext !== view(d).borrowed_from_next - view(a).borrowed_from_next) say(`${x}: repaysNext ${sh.repaysNext}`);
      // (Stated apart from the code, for a borrow from next month alone: it's counted as far as the month is short.)
      const rec = Math.max(0, -sumAsg(d, B.BORROW, N)), want = lent0 - Math.min(rec, Math.max(0, -(raw(d) + x)));
      if (!sumAsg(d, B.BORROW, N2) && (sh.repays > x || sh.repays !== want)) say(`${x}: repays ${sh.repays}, expected ${want} (${lent0} counted of ${rec} recorded, ${-raw(d)} short)`);
      if ((sh.repays > 0) !== (F.payoffRepayLine(sh) !== '')) say(`${x}: the repay line`);
      if (sh.repays > 0 && !F.payoffRepayLine(sh).startsWith(B.fmt(sh.repays) + ' goes back to ')) say(`${x}: the repay line's amount`);
      if (sh.repays > 0) { st.repaid++; if (sh.rtaAfter > sh.rta) st.part++; else st.full++; }
      // Funding X again (what a Fund writes) restores every page.
      // (Every figure of every page; of the cards' Ready to pay, the total: money funded into the category is
      // shared minimums-first, which needn't be the cards the taken money had been set aside for.)
      const back = addAsg(a, 'pay', M, F.payoffAssignFor(a, M, x));
      // When a payment this month had used set-aside money, the take-back lowers Assigned past that part and the
      // Fund doesn't add it again (it changes nothing from this month on): earlier months' pages, which carry
      // later assignments in full, then differ by it. So: this month's page and later always, earlier ones when the
      // write was X itself. (The same with and without borrow rows.)
      const plain = sh.assigned === sumAsg(d, 'pay', M) - x, from = plain ? 0 : PAGES.indexOf(M);
      if (sums(back, from) !== sums(d, from)) say(`${x}: funding it again doesn't restore ${plain ? 'every page' : 'this month\'s page and later'}`);
      if (plain) st.plain++;
      if (pages(back) === p0) st.same++;
    }
  }
  none(bad);
  if (process.env.TB_STATS) console.log(JSON.stringify(st));
  for (const [k, min] of Object.entries({ n: 60, borrowed: 40, held: 15, later: 5, repaid: 80, part: 20, full: 40, same: 100, plain: 150, used: 20 })) ok(st[k] >= min, `${k}: ${st[k]}`);
});
