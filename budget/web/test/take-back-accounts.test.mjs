// "Take back to Ready to assign…" on Accounts: ONE link in the green Ready to pay card opens the payoff
// category's Take back sheet (the one on the Budget tab, now views/TakeBack.jsx) for this month. The money can't
// be taken from one chosen card (it comes off the cards' Ready to pay in the model's order, as a lower
// assignment in the payoff category), so: when a take-back can reach exactly one card the link sits under that
// card's line and the amount starts at its Ready to pay; when it can reach two or more there is no link under
// any card, one at the bottom of the card, and the sheet opens at all that can be taken back. Nothing says
// "from Visa Demo": the sheet's line lists every card that changes. Also the Budget tab's side of finding it:
// the payoff category's row isn't folded under "unused categories hidden" while money is set aside, its Move…
// sheet opens on "From Card payoff", and the tap targets are 44px.
// Preact in a small fake DOM, the real store (fake-indexeddb), and a sweep over generated budgets that counts
// how often the tapped card is not the only one that changes. Fictional data only (Demo Checking, Visa Demo,
// Store card, Demo Shop).
// Run from budget/web:  node --test test/take-back-accounts.test.mjs   (TB_STATS=1 prints the sweep's counts)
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
    export const budgetId = () => 'main'; export const budgetDbName = () => 'budget-take-back-accounts-test';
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
const { Accounts } = await import('../src/views/Accounts.jsx');
const { readFileSync } = await import('node:fs');
const src = f => readFileSync(new URL('../src/' + f, import.meta.url), 'utf8');

const M = B.ym(), P1 = B.addMonths(M, -1), P3 = B.addMonths(M, -3), N = B.addMonths(M, 1);
const mon = m => B.monthLabel(m).split(' ')[0];
const accounts = [
  { id: 'chk', name: 'Demo Checking', type: 'checking', on_budget: 1, sort: 0 },
  { id: 'visa', name: 'Visa Demo', type: 'credit', on_budget: 1, sort: 1 },
  { id: 'store', name: 'Store card', type: 'credit', on_budget: 1, sort: 2 },
];
const groups = [{ id: 'g', name: 'Everyday', sort: 0 }, { id: 'd', name: 'Debt', sort: 1 }];
const categories = [['groc', 'Groceries', 'g'], ['gas', 'Fuel', 'g'], ['fun', 'Hobbies', 'g'], ['trip', 'Travel', 'g'], ['pay', 'Card payoff', 'd']].map(([id, name, group_id], i) => ({ id, group_id, name, sort: i, target: 0, note: '' }));
let n = 0;
const tx = (acct, cents, date, cat, extra = {}) => ({ id: 't' + (++n), account_id: acct, amount: cents, date, category_id: cat, payee: 'Demo Shop', created_at: n, ...extra });
const asg = (c, m, a) => ({ category_id: c, month: m, assigned: a, deleted: 0 });
const view = (d, m = M) => B.monthView(d, m);
const rta = (d, m = M) => view(d, m).ready_to_assign;
const rowsOf = (d, m = M) => view(d, m).groups.flatMap(g => g.rows);
const payRow = (d, m = M) => rowsOf(d, m).find(r => r.id === 'pay');
const ready = (d, m = M) => Object.fromEntries(Object.entries(B.coverageAll(d, m)).map(([k, c]) => [k, c.ready]));
/**
 * Demo Checking $1,120.00; Groceries $200.00, Fuel $120.00, Hobbies $80.00 assigned (Ready to assign $720.00),
 * Travel and Card payoff untouched. `visa`: bought at Demo Shop on Visa Demo, in Groceries; `store`: on Store
 * card, in Fuel. Both paid for by their categories, so they're Ready to pay with $0.00 in Card payoff's columns.
 */
function budget({ visa = 10000, store = 0, prefs = {} } = {}) {
  n = 0;
  const txs = [tx('chk', 112000, P3 + '-01', null, { payee: 'Paycheck' })];
  if (visa) txs.push(tx('visa', -visa, M + '-03', 'groc'));
  if (store) txs.push(tx('store', -store, M + '-04', 'gas'));
  return { accounts, groups, categories, months: [asg('groc', M, 20000), asg('gas', M, 12000), asg('fun', M, 8000)], txs, scheduled: [], rules: [], prefs: { payoff_category_id: 'pay', roll_card_overspending: '1', rolled_through: P1, ...prefs } };
}
/** The borrowed month of take-back-borrow.test.mjs: Visa Demo $1,019.16 ready, the month $161.38 short and borrowing it from next month. */
function borrowed() {
  n = 0;
  const cats = [['groc', 'Groceries', 'g'], ['fun', 'Hobbies', 'g'], ['gas', 'Fuel', 'g'], ['pay', 'Card payoff', 'd']].map(([id, name, group_id], i) => ({ id, group_id, name, sort: i, target: 0, note: '' }));
  const txs = [tx('chk', 210778, P3 + '-01', null, { payee: 'Paycheck' }), tx('store', -196473, P1 + '-12', 'fun'), tx('visa', -101916, M + '-03', 'groc'), tx('visa', -71115, M + '-04', 'gas')];
  let d = { accounts, groups, categories: cats, months: [asg('groc', M, 101916), asg('groc', N, 75000), asg('gas', N, 50000)], txs, scheduled: [], rules: [], prefs: { payoff_category_id: 'pay', roll_card_overspending: '1' } };
  const { after } = F.planRoll(d, P3, P1, 'pay');
  const by = {};
  for (const b of after.months) by[b.category_id + '|' + b.month] = (by[b.category_id + '|' + b.month] || 0) + b.assigned;
  d = { ...after, months: Object.entries(by).map(([k, a]) => { const [c, m] = k.split('|'); return asg(c, m, a); }), prefs: { ...after.prefs, rolled_through: P1 } };
  return { ...d, months: [...d.months, asg(B.BORROW, N, -Math.max(0, -view(d).rta_raw))] };
}
async function seed(d) {
  const { db } = store;
  for (const t of ['budget_months', 'household_prefs', 'history', 'outbox']) await db[t].clear();
  for (const b of d.months) await store.assign(b.category_id, b.month, b.assigned);
  for (const [k, v] of Object.entries(d.prefs)) await store.setPref(k, v);
  await db.history.clear(); await db.outbox.clear();
  return async () => ({ ...d, months: (await db.budget_months.toArray()).filter(r => !r.deleted).map(({ category_id, month, assigned }) => asg(category_id, month, assigned)), prefs: Object.fromEntries((await db.household_prefs.toArray()).filter(r => !r.deleted).map(r => [r.id, r.value])) });
}
const keyOf = d => JSON.stringify(d.months.filter(b => b.assigned !== 0).map(b => [b.category_id, b.month, b.assigned]).sort());
const show = async (View, data, fresh = true) => { if (fresh) await act(() => render(null, root)); await act(() => render(h(View, { data }), root)); await wait(30); await act(() => {}); };
const dialog = label => maybe(x => x.attributes['aria-label'] === label && x.attributes.role === 'dialog');
const moneySpans = x => all(x).filter(y => y.localName === 'span' && hasCls(y, 'money')).map(text);
const LINK = 'Take back to Ready to assign…';
const links = () => everywhere().filter(x => x.localName === 'button' && hasCls(x, 'rtptake'));
/** The link under this card's line (its block in the Ready to pay card), or null. */
const linkOf = name => { const l = links().find(b => underRow(b) && text(b.parentNode).startsWith(name + ' ')); return l || null; };
/** Under one card's line: in that card's block (the Pay row first), not a child of the Ready to pay card itself. */
const underRow = l => !hasCls(l.parentNode, 'rtpcard') && !!l.parentNode.childNodes[0] && hasCls(l.parentNode.childNodes[0], 'rtprow');
/** The whole card's link: a child of the Ready to pay card, after every card's block (each starts with its Pay row). Returns how many blocks precede it, or -1. */
const atBottom = l => { const card = l.parentNode; if (!hasCls(card, 'rtpcard')) return -1; const kids = card.childNodes, i = kids.indexOf(l); const blocks = kids.filter(k => k.childNodes[0] && hasCls(k.childNodes[0], 'rtprow')); return blocks.every(k => kids.indexOf(k) < i) && i === kids.length - 1 ? blocks.length : -1; };
const ALL_NAME = 'Take back to Ready to assign the money set aside for card payments';
const eff = tb => text(find(x => hasCls(x, 'tbeffect') && within(x, tb), 'effect line'));
const amount = tb => { const box = find(x => x.localName === 'input' && within(x, tb), 'amount'); return box; };
const valOf = box => box.value ?? box.attributes.value;
const unmount = () => act(() => render(null, root));

test('one card: the link sits under Visa Demo, opens the Take back sheet at that card\'s Ready to pay, and Take back writes what the Budget tab\'s does (same History, same numbers); the sheet closes and focus is back on the link', async () => {
  let loadD = await seed(budget());
  let d = await loadD();
  same(ready(d).visa, 10000, 'Visa Demo ready'); same(rta(d), 72000, 'Ready to assign'); same(F.payoffTakeable(d, M).here, 10000, 'takeable');
  await show(Accounts, d);
  same(links().length, 1, 'one link');
  const link = linkOf('Visa Demo'); ok(link, 'under Visa Demo');
  same(text(link), LINK, 'the link\'s words');
  ok(!off(link), 'enabled');
  ok(hasCls(link, 'link') && !hasCls(link, 'primary'), 'a link, not a second green button');
  same(link.attributes['aria-label'] ?? null, null, 'no label naming a card');
  ok(moneySpans(link).length === 0, 'no amount in the link');
  // Second to Pay: it comes after the card's row (and its sources) in the block.
  const kids = link.parentNode.childNodes;
  ok(kids.indexOf(link) === kids.length - 1 && hasCls(kids[0], 'rtprow'), 'last in the card\'s block, the Pay row first');
  ok(btn('Pay $100.00'), 'Pay stays');
  await click(link);
  const tb = dialog('Take back to Ready to assign'); ok(tb, 'the Take back sheet');
  const box = amount(tb);
  same(valOf(box), '100.00', 'starts at the card\'s Ready to pay');
  assert.match(text(tb), /\$100\.00 is set aside for card payments\. Taking it back doesn't change what you owe on any card: that part of the balance just isn't set aside any more, and shows in Card payoff as card debt to fund\./);
  same(eff(tb), 'Visa Demo\'s Ready to pay drops to $0.00. Ready to assign becomes $820.00, Card payoff -$100.00.', 'effect, all');
  await type(box, '50');
  same(eff(tb), 'Visa Demo\'s Ready to pay drops to $50.00. Ready to assign becomes $770.00, Card payoff -$50.00.', 'effect, $50.00');
  same(moneySpans(find(x => hasCls(x, 'tbeffect') && within(x, tb), 'effect line')).join('|'), '$50.00|$770.00|-$50.00', 'the line\'s amounts are money spans');
  toasts.length = 0; doc.activeElement = null;
  await click(find(x => x.localName === 'button' && within(x, tb) && text(x) === 'Take back $50.00', 'go'));
  await wait(160); await act(() => {});
  ok(!dialog('Take back to Ready to assign'), 'the sheet closed');
  ok(doc.activeElement === link, 'focus is back on the link');
  d = await loadD();
  const fromAccounts = { key: keyOf(d), toast: toasts.join('|'), label: (await store.historyList(5))[0].label, n: (await store.historyList(5)).length };
  same(fromAccounts.toast, 'Took $50.00 back to Ready to assign', 'toast');
  same(fromAccounts.label, 'Took $50.00 back from Card payoff to Ready to assign', 'History');
  same(rta(d), 77000, 'Ready to assign'); same(ready(d).visa, 5000, 'Ready to pay'); same(payRow(d).available, -5000, 'Card payoff');
  // The page with the new numbers: the link is still there for the $50.00 left.
  await show(Accounts, d);
  assert.match(screenText(), /Visa Demo ▴ ?\$50\.00 of \$100\.00 covered · \$50\.00 not yet/);
  ok(linkOf('Visa Demo'), 'still offered');
  // Undo (the history entry) puts it back.
  await store.undoBatch((await store.historyList(5))[0].batch); d = await loadD();
  same(rta(d), 72000, 'Undo: Ready to assign'); same(ready(d).visa, 10000, 'Undo: Ready to pay');

  // The same from the Budget tab.
  loadD = await seed(budget()); d = await loadD();
  await show(Budget, d);
  await click(find(x => hasCls(x, 'crow') && text(x).includes('Card payoff'), 'Card payoff row'));
  await click(btn('Take back to Ready to assign', doc.body));
  const tb2 = dialog('Take back to Ready to assign');
  same(valOf(amount(tb2)), '100.00', 'from Budget it starts at all of it, as before');
  await type(amount(tb2), '50');
  same(eff(tb2), 'Visa Demo\'s Ready to pay drops to $50.00. Ready to assign becomes $770.00, Card payoff -$50.00.', 'the same line');
  toasts.length = 0;
  await click(find(x => x.localName === 'button' && within(x, tb2) && text(x) === 'Take back $50.00', 'go'));
  await wait(120);
  d = await loadD();
  same(keyOf(d), fromAccounts.key, 'the same assignments written');
  same(toasts.join('|'), fromAccounts.toast, 'the same toast');
  same((await store.historyList(5))[0].label, fromAccounts.label, 'the same History label');
  same((await store.historyList(5)).length, fromAccounts.n, 'one history entry each');
  await unmount();
});

test('two cards (Visa Demo $100.00, Store card $60.00 ready): one link for the whole card, after both rows, none under a row; the sheet opens at all $160.00; $50.00 comes off the older purchase (Visa Demo\'s of the 3rd: $50.00 left there, Store card\'s $60.00 of the 4th untouched; it was shared $68.75 / $41.25 in proportion) and the line names the card that changes', async () => {
  const loadD = await seed(budget({ store: 6000 }));
  let d = await loadD();
  same(ready(d).visa, 10000, 'Visa Demo'); same(ready(d).store, 6000, 'Store card');
  await show(Accounts, d);
  same(links().length, 1, 'exactly one link');
  ok(!linkOf('Visa Demo') && !linkOf('Store card'), 'none under a card\'s row');
  const link = links()[0];
  ok(!underRow(link), 'not in a card\'s block');
  same(atBottom(link), 2, 'a child of the Ready to pay card, last, after both cards\' blocks');
  // Both rows come before it on the page.
  const page = screenText(), at = page.lastIndexOf(LINK);
  ok(page.indexOf('Visa Demo') >= 0 && page.indexOf('Visa Demo') < at && page.indexOf('Store card') >= 0 && page.indexOf('Store card') < at, 'after both rows in reading order');
  ok(page.indexOf(LINK) === at, 'the words appear once');
  same(text(link), LINK, 'the link\'s words');
  ok(hasCls(link, 'link') && hasCls(link, 'rtptakeall') && !hasCls(link, 'primary'), 'a link, marked as the whole card\'s');
  same(link.attributes['aria-label'] ?? null, ALL_NAME, 'its accessible name');
  ok(ALL_NAME.startsWith(LINK.replace('…', '')), 'the name starts with the words shown');
  ok(!/Visa Demo|Store card/.test(text(link) + (link.attributes['aria-label'] || '') + (link.attributes.title || '')), 'no card named in the link');
  ok(moneySpans(link).length === 0, 'no amount in the link');
  ok(!off(link), 'enabled');
  ok(btn('Pay $100.00') && btn('Pay $60.00'), 'both Pay buttons stay');
  const fromOne = /(from|off|out of) (Visa Demo|Store card)|(Visa Demo|Store card)'s (money|\$)|for (Visa Demo|Store card)/i;
  doc.activeElement = null;
  await click(link);
  let tb = dialog('Take back to Ready to assign'); ok(tb, 'the sheet');
  same(valOf(amount(tb)), '160.00', 'no preset: it opens at all that can be taken back');
  ok(text(tb).includes('$160.00 is set aside for card payments.'), 'the sheet says what\'s set aside in all');
  ok(btn('All $160.00', tb), 'All is all of it');
  ok(!fromOne.test(text(tb)), `nothing says "from one card": ${text(tb)}`);
  same(eff(tb), 'Visa Demo\'s Ready to pay drops to $0.00; Store card\'s to $0.00. Ready to assign becomes $880.00, Card payoff -$160.00.', 'effect, all: both cards named');
  await type(amount(tb), '50');
  // By purchase date: the oldest unpaid purchase gives it up first (takeback-by-date.test.mjs).
  same(eff(tb), 'Visa Demo\'s Ready to pay drops to $50.00. Ready to assign becomes $770.00, Card payoff -$50.00.', 'effect, $50.00');
  same(moneySpans(find(x => hasCls(x, 'tbeffect') && within(x, tb), 'effect line')).join('|'), '$50.00|$770.00|-$50.00', 'the line\'s amounts are money spans');
  ok(!fromOne.test(text(tb)), 'nor at $50.00');
  await click(find(x => x.localName === 'button' && within(x, tb) && text(x) === 'Cancel', 'Cancel'));
  await wait(120); await act(() => {});
  ok(!dialog('Take back to Ready to assign'), 'Cancel closes it');
  ok(doc.activeElement === links()[0] && links().length === 1, 'focus back on the link');
  same(keyOf(await loadD()), keyOf(d), 'Cancel writes nothing');
  // Opened again it is at all of it again (nothing kept from the last time), and the same as from the Budget tab.
  await click(links()[0]);
  tb = dialog('Take back to Ready to assign');
  same(valOf(amount(tb)), '160.00', 'opens at all of it again');
  await type(amount(tb), '50');
  toasts.length = 0; doc.activeElement = null;
  await click(find(x => x.localName === 'button' && within(x, tb) && text(x) === 'Take back $50.00', 'go'));
  await wait(160); await act(() => {});
  ok(doc.activeElement === links()[0], 'focus back on the link after taking back');
  d = await loadD();
  same(ready(d).visa, 5000, 'Visa Demo after'); same(ready(d).store, 6000, 'Store card after'); same(rta(d), 77000, 'Ready to assign after');
  same(toasts.join('|'), 'Took $50.00 back to Ready to assign', 'toast');
  same((await store.historyList(5))[0].label, 'Took $50.00 back from Card payoff to Ready to assign', 'History');
  // The page with the new numbers: still two cards reachable, still the one link at the bottom.
  await show(Accounts, d);
  same(links().length, 1, 'one link after'); same(atBottom(links()[0]), 2, 'still at the bottom');
  // With its "where it comes from" lists open, the link is still after them.
  for (const name of ['Visa Demo', 'Store card']) { const t = maybe(x => x.localName === 'button' && hasCls(x, 'linkish') && text(x).startsWith(name)); if (t) await click(t); }
  same(links().length, 1, 'one link with a list open'); same(atBottom(links()[0]), 2, 'after the lists');
  await unmount();
});

test('not shown: no payoff category, viewers and spenders, nothing to take back; a card a take-back can\'t reach has none', async () => {
  // No payoff category.
  let d = budget({ prefs: { payoff_category_id: '' } });
  await show(Accounts, d);
  ok(screenText().includes('Ready to pay'), 'Ready to pay is there');
  same(links().length, 0, 'no payoff category: no link');
  // Roles.
  d = budget({ store: 6000 });
  for (const role of ['viewer', 'spender']) {
    store.access.role = role;
    try { await show(Accounts, d); assert.match(screenText(), /Visa Demo ▾ ?\$100\.00 of \$100\.00 covered/); same(links().length, 0, role + ': no link'); ok(!btn('Pay $100.00'), role + ': no Pay either'); } finally { store.access.role = null; }
  }
  for (const role of ['owner', 'member']) {
    store.access.role = role;
    try { await show(Accounts, d); same(links().length, 1, role + ': the one link'); ok(atBottom(links()[0]) === 2, role + ': at the bottom'); } finally { store.access.role = null; }
  }
  // Nothing ready: no Ready to pay card, no link.
  await show(Accounts, budget({ visa: 0 }));
  same(links().length, 0, 'nothing ready');
  // A card off the budget keeps its own Ready to pay figure but isn't money set aside in the budget: no link there.
  d = budget({ store: 6000 });
  d = { ...d, accounts: d.accounts.map(a => (a.id === 'store' ? { ...a, on_budget: 0 } : a)) };
  await show(Accounts, d);
  const reach = new Set(F.payoffShift(d, M, -F.payoffTakeable(d, M).here).cards.map(k => k.id));
  same(links().length, 1, 'one link');
  ok(reach.has('visa'), 'Visa Demo is reached');
  // One card reached: under it, and not under the card a take-back can't reach. Both reached: at the bottom.
  if (reach.size === 1) { ok(linkOf('Visa Demo') && !linkOf('Store card'), 'under Visa Demo, the only card reached'); same(links()[0].attributes['aria-label'] ?? null, null, 'no label'); }
  else ok(atBottom(links()[0]) === 2 && !linkOf('Visa Demo') && !linkOf('Store card'), 'both reached: the one link at the bottom');
  await unmount();
});

test('a closed month: the link is there but disabled, a line says why, and tapping opens nothing', async () => {
  const d = budget({ prefs: { closed_through: M } });
  ok(F.isClosedMonth(d, M), 'closed');
  await show(Accounts, d);
  const link = linkOf('Visa Demo'); ok(link, 'the link');
  ok(off(link), 'disabled');
  ok(screenText().includes(`${B.monthLabel(M)} is closed. Assignments are locked, so money isn't taken back. Reopen under Settings › Budget rules if you need to change it.`), 'says why');
  await click(link);
  ok(!dialog('Take back to Ready to assign') && !dialog('Take back'), 'no sheet');
  // The Budget tab's own button is disabled there too.
  await show(Budget, d);
  await click(find(x => hasCls(x, 'crow') && text(x).includes('Card payoff'), 'Card payoff row'));
  ok(off(btn('Take back to Ready to assign', doc.body)), 'Budget\'s button is disabled as well');
  // Two cards, closed: one disabled link at the bottom and the line once, not once per card.
  const d2 = budget({ store: 6000, prefs: { closed_through: M } });
  await show(Accounts, d2);
  same(links().length, 1, 'two cards, closed: one link'); same(atBottom(links()[0]), 2, 'at the bottom');
  ok(off(links()[0]), 'disabled');
  same(screenText().split(' is closed.').length - 1, 1, 'the closed line once');
  await click(links()[0]);
  ok(!dialog('Take back to Ready to assign') && !dialog('Take back'), 'no sheet');
  await unmount();
  // Open month: no such line.
  await show(Accounts, budget());
  ok(!screenText().includes('is closed'), 'no closed line in an open month');
  await unmount();
});

test('a month that borrowed from next month: the link is "Take back…", and the sheet says what repays next month', async () => {
  const loadD = await seed(borrowed());
  let d = await loadD();
  same(rta(d), 0, 'Ready to assign shows $0.00'); same(F.payoffBorrowed(d, M), 16138, 'borrowed'); same(ready(d).visa, 101916, 'ready');
  await show(Accounts, d);
  assert.match(screenText(), /Visa Demo ▴ ?\$1,019\.16 of \$1,730\.31 covered · \$711\.15 not yet/);
  const link = linkOf('Visa Demo'); ok(link, 'the link');
  same(text(link), 'Take back…', 'doesn\'t promise Ready to assign');
  await click(link);
  ok(!dialog('Take back to Ready to assign'), 'nor does the title');
  const tb = dialog('Take back'); ok(tb, 'the sheet');
  same(valOf(amount(tb)), '1019.16', 'starts at the card\'s Ready to pay');
  same(eff(tb), `Visa Demo's Ready to pay drops to $0.00. $161.38 goes back to ${mon(N)}'s money that ${mon(M)} borrowed; Ready to assign becomes $857.78, Card payoff -$2,983.89.`, 'effect, all');
  await type(amount(tb), '50');
  same(eff(tb), `Visa Demo's Ready to pay drops to $969.16. $50.00 goes back to ${mon(N)}'s money that ${mon(M)} borrowed; Ready to assign stays $0.00, Card payoff -$2,014.73.`, 'effect, $50.00');
  toasts.length = 0;
  await click(find(x => x.localName === 'button' && within(x, tb) && text(x) === 'Take back $50.00', 'go'));
  await wait(160);
  d = await loadD();
  same(toasts.join('|'), `Took $50.00 back to ${mon(N)}'s money that ${mon(M)} borrowed`, 'toast');
  same((await store.historyList(5))[0].label, `Took $50.00 back from Card payoff to ${mon(N)}'s money that ${mon(M)} borrowed`, 'History');
  same(ready(d).visa, 96916, 'Ready to pay');
  await unmount();
});

test('Budget tab: the payoff category\'s row isn\'t folded under "unused categories hidden" while money is set aside or it has a shortfall', async () => {
  // Set aside by Groceries' money: Card payoff shows $0.00 in every column, and still has its row.
  let d = budget();
  const p = payRow(d);
  ok(p.assigned === 0 && p.activity === 0 && p.available === 0, 'Card payoff is $0.00 / $0.00 / $0.00');
  same(F.payoffSetAside(d, M).total, 10000, 'with $100.00 set aside');
  await show(Budget, d);
  ok(screenText().includes('Lowest remaining first'), 'the Remaining view');
  ok(maybe(x => hasCls(x, 'crow') && text(x).includes('Card payoff')), 'Card payoff has a row');
  ok(screenText().includes('1 unused category hidden · show all groups'), 'only Travel is hidden');
  ok(!maybe(x => hasCls(x, 'crow') && text(x).includes('Travel')), 'Travel has none');
  // Its sheet has Take back.
  await click(find(x => hasCls(x, 'crow') && text(x).includes('Card payoff'), 'Card payoff row'));
  ok(btn('Take back to Ready to assign', doc.body), 'and Take back is in its sheet');
  // Nothing set aside, no shortfall: hidden like any unused category.
  d = budget({ visa: 0 });
  same(F.payoffSetAside(d, M).total, 0, 'nothing set aside');
  await show(Budget, d);
  ok(!maybe(x => hasCls(x, 'crow') && text(x).includes('Card payoff')), 'no row');
  ok(screenText().includes('2 unused categories hidden · show all groups'), 'Travel and Card payoff hidden');
  // A shortfall (all taken back: Assigned -$100.00, Available -$100.00): shown.
  d = budget(); d = { ...d, months: [...d.months, asg('pay', M, F.payoffShift(d, M, -10000).assigned)] };
  ok(payRow(d).available < 0 && F.payoffSetAside(d, M).total === 0, 'a shortfall, nothing set aside');
  await show(Budget, d);
  ok(maybe(x => hasCls(x, 'crow') && text(x).includes('Card payoff')), 'the row with a shortfall');
  await unmount();
});

test('Move… from the payoff category opens on "From Card payoff" when money is set aside there; on "Into" when none is; other categories as before', async () => {
  const side = move => ['From', 'Into'].find(w => { const b = maybe(x => x.localName === 'button' && within(x, move) && text(x).startsWith(w + ' ')); return b && hasCls(b, 'on'); });
  const openMove = async (d, name) => {
    await show(Budget, d);
    await click(find(x => hasCls(x, 'crow') && text(x).includes(name), name + ' row'));
    await click(btn('Move…', doc.body));
    return find(x => x.attributes['aria-label'] === 'Move money', 'Move sheet');
  };
  let d = budget({ store: 6000 });
  let move = await openMove(d, 'Card payoff');
  same(side(move), 'From', 'Card payoff with $160.00 set aside and $0.00 available');
  ok(btn('All $160.00', move), 'All is what\'s set aside');
  ok(text(move).includes('Money set aside for card payments goes back to Ready to assign only. From there you can assign it anywhere.'), 'the note');
  // A shortfall and money set aside (part taken back): still "From".
  d = { ...d, months: [...d.months, asg('pay', M, F.payoffShift(d, M, -5000).assigned)] };
  ok(payRow(d).available < 0 && F.payoffTakeable(d, M).here === 11000, 'a shortfall with $110.00 set aside');
  move = await openMove(d, 'Card payoff');
  same(side(move), 'From', 'Card payoff with a shortfall and money set aside');
  // The Move there is the Take back write.
  const loadD = await seed(d);
  d = await loadD();
  move = await openMove(d, 'Card payoff');
  await type(find(x => x.localName === 'input' && within(x, move), 'amount'), '10');
  toasts.length = 0;
  await click(find(x => x.localName === 'button' && within(x, move) && text(x) === 'Move $10.00', 'Move'));
  await wait(120);
  same(toasts.join('|'), 'Moved $10.00 → Ready to assign', 'Move toast');
  same((await store.historyList(5))[0].label, 'Took $10.00 back from Card payoff to Ready to assign', 'Move History');
  // Nothing set aside (all taken back): "Into", as before.
  d = budget(); d = { ...d, months: [...d.months, asg('pay', M, F.payoffShift(d, M, -10000).assigned)] };
  move = await openMove(d, 'Card payoff');
  same(side(move), 'Into', 'Card payoff with nothing set aside');
  // Other categories: money in it, "From"; none, "Into".
  move = await openMove(budget(), 'Hobbies');
  same(side(move), 'From', 'Hobbies with $80.00');
  move = await openMove(budget({ visa: 20000 }), 'Groceries');
  same(side(move), 'Into', 'Groceries with $0.00');
  await unmount();
});

test('tap targets and Help: 44px floors (no fixed heights) on the link, Move…, From/Into and Move; the link wraps; Help says where to take money back', () => {
  const css = src('app.css');
  const rule = sel => { const i = css.indexOf('\n' + sel + ' {'); ok(i >= 0, 'rule ' + sel); return css.slice(i, css.indexOf('}', i)); };
  const link = rule('button.rtptake');
  for (const want of ['min-height: 44px', 'white-space: normal', 'overflow-wrap: break-word', 'max-width: 100%', 'color: var(--credit-ink)', 'text-decoration: underline']) ok(link.includes(want), 'link: ' + want);
  ok(!/[^-]height:/.test(link), 'the link has no fixed height');
  // The whole card's link adds to that rule (same floor, wrapping and colour); it only stretches across under a rule.
  const whole = rule('button.rtptake.rtptakeall');
  ok(whole.includes('align-self: stretch') && whole.includes('border-top:'), 'the whole card\'s link: across the card, under a rule');
  ok(!/height|white-space|max-width|overflow/.test(whole), 'and keeps the 44px floor and the wrapping');
  // One link, drawn in one of two places, never both: the source has the two and no third.
  ok(src('views/Accounts.jsx').split('class="link rtptake').length - 1 === 2, 'two places in the source');
  ok(rule('.cat .edit > button, .sheet.catdetail .edit > button').includes('min-height: 44px'), 'Move… in the category sheet');
  ok(rule('.sheet.movesheet .seg button, .sheet.movesheet > .row:last-child > button').includes('min-height: 44px'), 'From/Into and Move/Cancel');
  // The Move sheet's rule comes after the sheets' general 32px segment rule, so it wins.
  ok(css.indexOf('.sheet.movesheet .seg button') > css.indexOf('.sheet .seg button { padding: 6px 4px; min-height: 32px; }'), 'after the 32px rule');
  const help = src('views/help.jsx');
  ok(help.includes('<p>Changed your mind? You can take this money back to Ready to assign: tap "Take back to Ready to assign…" in Ready to pay on the Accounts tab, or open your payoff category on the Budget tab. What you owe on the card stays the same.</p>'), 'Help: Ready to pay');
  // One sheet, shared: Budget.jsx and Accounts.jsx import it, neither defines its own.
  for (const f of ['views/Budget.jsx', 'views/Accounts.jsx']) { const s = src(f); ok(s.includes("import { TakeBackSheet } from './TakeBack.jsx';") && !/function TakeBackSheet/.test(s), f + ' uses the shared sheet'); }
});

// ---- Generated budgets -------------------------------------------------------------------------------------
const none = bad => assert.ok(bad.length === 0, `${bad.length} failing, e.g.\n  ${bad.slice(0, 8).join('\n  ')}`);
const SWEEP = +process.env.TB_SWEEP || 150;
const gens = [['model', s => modelGen(s, B, [F.planRoll, planRollOld(B, F)]).d], ['roll', s => rollGen(s, B, F).d], ['pay', s => payGen(s, B, F).d]];
const hasPay = d => !!d.prefs?.payoff_category_id && d.categories.some(c => c.id === d.prefs.payoff_category_id && !c.deleted);
/** What the Ready to pay card lists (Accounts.jsx): open cards and loans with Ready to pay. */
const listed = d => B.balances(d.accounts, d.txs).filter(a => !a.closed && (a.type === 'credit' || a.type === 'loan')).map(a => ({ a, c: B.cardCoverage(a, d, M) })).filter(x => x.c.ready > 0);

test('generated budgets: where the link shows, what the sheet starts at, and how often the tapped card is not the only one that changes (the line always names exactly the cards that change)', () => {
  const bad = []; const st = { budgets: 0, withReady: 0, offered: 0, twoPlus: 0, taps: 0, only: 0, withOthers: 0, othersOnly: 0, noCard: 0, noLinkCards: 0, budgetsMixed: 0 };
  for (const [name, make] of gens) for (let s = 1; s <= SWEEP; s++) {
    const d = make(s), say = m => bad.push(`${name} ${s}: ${m}`);
    st.budgets++;
    const items = listed(d);
    if (!items.length) continue;
    st.withReady++;
    const here = hasPay(d) ? F.payoffTakeable(d, M).here : 0;
    if (!(here > 0)) continue;
    const reach = new Set(F.payoffShift(d, M, -here).cards.map(k => k.id));
    const tappable = items.filter(x => reach.has(x.a.id));
    st.noLinkCards += items.length - tappable.length;
    if (!tappable.length) continue;
    st.offered++;
    const multi = items.length >= 2;
    if (multi) st.twoPlus++;
    let mixed = false;
    for (const { a, c } of tappable) {
      const start = Math.min(c.ready, here);
      const sh = F.payoffShift(d, M, -start);
      if (sh.delta !== -start) say(`${a.name}: the start ${start} isn't taken in full (${sh.delta})`);
      const changed = sh.cards.map(k => k.id), line = F.payoffShiftLine(sh);
      for (const k of sh.cards) { if (!reach.has(k.id)) say(`${a.name}: ${k.name} changes at ${start} but not when all is taken`); if (!(k.after < k.before)) say(`${a.name}: ${k.name} doesn't drop`); }
      // The line names exactly the cards that change, each once (names are distinct in the generators).
      for (const x of d.accounts) { const inLine = line.includes(x.name + "'s "); if (inLine !== changed.includes(x.id)) say(`${a.name}: the line ${inLine ? 'names' : 'leaves out'} ${x.name}`); }
      if (!multi) continue;
      st.taps++;
      const me = changed.includes(a.id), others = changed.some(id => id !== a.id);
      if (me && !others) st.only++; else if (me) { st.withOthers++; mixed = true; } else if (others) { st.othersOnly++; mixed = true; } else { st.noCard++; mixed = true; }
    }
    if (mixed) st.budgetsMixed++;
  }
  none(bad);
  if (process.env.TB_STATS) console.log(JSON.stringify(st));
  ok(st.offered >= SWEEP / 3 && st.taps >= 30, `enough: ${JSON.stringify(st)}`);
});

test('generated budgets on screen: 0 or 1 link always; under a card\'s row only when exactly one card can be reached (opening at min(its Ready to pay, what can be taken back)), else at the bottom (opening at all of it); none without a payoff category or with nothing to take back', async () => {
  let shown = 0, withLinks = 0, without = 0, opened = 0, under = 0, bottom = 0;
  // The first 25 of each generator, and of the rest (to SWEEP) up to 4 more each where no link is due.
  for (const [name, make] of gens) for (let s = 1, extra = 0; s <= SWEEP; s++) {
    const d = make(s), items = listed(d);
    if (!items.length) continue;
    const here = hasPay(d) ? F.payoffTakeable(d, M).here : 0;
    const reach = here > 0 ? new Set(F.payoffShift(d, M, -here).cards.map(k => k.id)) : new Set();
    const want = items.filter(x => reach.has(x.a.id));
    if (s > 25 && (want.length || extra++ >= 4)) continue;
    await show(Accounts, d);
    shown++;
    const ls = links();
    ok(ls.length <= 1, `${name} ${s}: at most one link (${ls.length})`);
    same(ls.length, want.length ? 1 : 0, `${name} ${s}: links`);
    if (!want.length) { without++; continue; }
    withLinks++;
    const l = ls[0], borrowedNow = F.payoffBorrowed(d, M) > 0;
    same(text(l), borrowedNow ? 'Take back…' : LINK, `${name} ${s}: words`);
    same(underRow(l), want.length === 1, `${name} ${s}: under a row only when exactly one card is reachable (${want.length} are)`);
    let start;
    if (want.length === 1) {
      under++;
      ok(text(l.parentNode).startsWith(want[0].a.name + ' '), `${name} ${s}: under the reachable card's row`);
      same(l.attributes['aria-label'] ?? null, null, `${name} ${s}: no label under a row`);
      start = Math.min(want[0].c.ready, here);
    } else {
      bottom++;
      same(atBottom(l), items.length, `${name} ${s}: last in the card, after all ${items.length} blocks`);
      same(l.attributes['aria-label'] ?? null, borrowedNow ? 'Take back money set aside for card payments' : ALL_NAME, `${name} ${s}: the whole card's name`);
      start = here;
    }
    await click(l);
    const tb = dialog(borrowedNow ? 'Take back' : 'Take back to Ready to assign'); ok(tb, `${name} ${s}: the sheet`);
    same(valOf(amount(tb)), (start / 100).toFixed(2), `${name} ${s}: starts at`);
    ok(btn(`Take back ${B.fmt(start)}`, tb) && !off(btn(`Take back ${B.fmt(start)}`, tb)), `${name} ${s}: can be confirmed as it opens`);
    opened++;
  }
  await unmount();
  ok(shown >= 30 && withLinks >= 15 && without >= 4 && opened >= 15 && under >= 5 && bottom >= 5, `enough: ${shown} shown, ${withLinks} with links (${under} under a row, ${bottom} at the bottom), ${without} without, ${opened} opened`);
});
