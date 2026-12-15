// QA (independent) for Take back on screen: the "Take back…" link in Ready to pay on Accounts, the shared sheet, the
// same write and History entry as from the Budget tab, a month that borrowed from next month, the payoff row never
// folded away while money is set aside, and which side Move… opens on. Fake DOM: text is compared, nodes never are.
// Run from budget/web:  node --no-warnings --test test/qa-tb-ui.test.mjs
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
    export const budgetId = () => 'main'; export const budgetDbName = () => 'budget-qa-tb-ui';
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
const { h, render } = await import('preact');
const { act } = await import('preact/test-utils');
const { Budget } = await import('../src/views/Budget.jsx');
const { Accounts } = await import('../src/views/Accounts.jsx');
const { db } = store;

const toasts = [];
globalThis.__ui = { toast: m => toasts.push(m), open() {}, search() {} };
const fire = (n, type, extra = {}) => { const k = Object.keys(n.listeners).find(x => x.toLowerCase() === type); assert.ok(k, `${n.localName} listens for ${type}`); return n.listeners[k].call(n, { type: k, target: n, currentTarget: n, preventDefault() {}, stopPropagation() {}, ...extra }); };
const wait = ms => new Promise(r => st(r, ms));
const click = async n => { await act(() => { Promise.resolve(fire(n, 'click')).catch(e => { throw e; }); }); await wait(40); await act(() => {}); };
const type = async (n, value) => { n.value = value; await act(() => fire(n, 'input')); };
const maybe = pred => everywhere().find(pred) || null;
const many = pred => everywhere().filter(pred);
const off = n => n.disabled === true || n.attributes.disabled != null;
const is = (a, b, msg) => assert.ok(a === b, `${msg}: got ${JSON.stringify(typeof a === 'object' && a ? '(object)' : a)}, expected ${JSON.stringify(typeof b === 'object' && b ? '(object)' : b)}`);
const show = async (View, data) => { await act(() => render(null, root)); for (const c of [...doc.body.childNodes]) c.remove(); await act(() => render(h(View, { data }), root)); await wait(30); await act(() => {}); };
const links = () => many(n => n.localName === 'button' && hasCls(n, 'rtptake'));
const dialog = () => maybe(n => n.attributes.role === 'dialog' && hasCls(n, 'takeback'));
const inSheet = (sheet, pred) => everywhere().find(n => within(n, sheet) && pred(n));
const effect = sheet => { const e = inSheet(sheet, n => hasCls(n, 'tbeffect')); return e ? text(e) : ''; };
const amount = sheet => { const n = inSheet(sheet, x => x.localName === 'input'); if (n.value === undefined) n.value = n.attributes.value; return n; };

const M = B.ym(), P1 = B.addMonths(M, -1), P3 = B.addMonths(M, -3), N = B.addMonths(M, 1);
const mon = m => B.monthLabel(m).split(' ')[0];
const WHO = `${mon(N)}'s money that ${mon(M)} borrowed`;
const A = (c, m, a) => ({ category_id: c, month: m, assigned: a, deleted: 0 });
const TABLE_OF = { accounts: 'accounts', groups: 'category_groups', categories: 'categories', months: 'budget_months', txs: 'transactions' };
async function seed(d) {
  for (const t of [...store.TABLES, 'history', 'outbox']) await db[t].clear();
  for (const [k, t] of Object.entries(TABLE_OF)) await db[t].bulkPut(d[k].map((r, i) => ({ deleted: 0, updated_at: 1, ...(k === 'months' ? { id: 'bm' + i } : {}), ...r })));
  await db.household_prefs.bulkPut(Object.entries(d.prefs).map(([id, value]) => ({ id, value, deleted: 0, updated_at: 1 })));
  toasts.length = 0;
  return B.loadAll();
}
const base = () => ({
  accounts: [{ id: 'chk', name: 'Demo Checking', type: 'checking', on_budget: 1, sort: 0 }, { id: 'visa', name: 'Visa Demo', type: 'credit', on_budget: 1, sort: 1 }, { id: 'shop', name: 'Store card', type: 'credit', on_budget: 1, sort: 2 }],
  groups: [{ id: 'g', name: 'Everyday', sort: 0 }, { id: 'dg', name: 'Debt', sort: 1 }],
  categories: [['groc', 'Groceries', 'g'], ['fun', 'Hobbies', 'g'], ['gas', 'Fuel', 'g'], ['pay', 'Card payoff', 'dg']].map(([id, name, group_id], i) => ({ id, group_id, name, sort: i, target: 0, note: '' })),
  months: [], scheduled: [], rules: [], txs: [], prefs: { payoff_category_id: 'pay', roll_card_overspending: '1', rolled_through: P1 },
});
const tx = (id, account_id, amount, date, category_id, payee = 'Demo Shop') => ({ id, account_id, amount, date, category_id, payee, created_at: 1 });
/** The reported shape (see qa-tb-borrow.test.mjs): Ready to assign $0.00 with $161.38 owed to next month. */
function borrowed() {
  let d = { ...base(), months: [A('gas', P1, 658726)], txs: [tx('s0', 'chk', 869504, P3 + '-01', null, 'Starting balance'), tx('t1', 'shop', -196473, P1 + '-12', 'fun')] };
  d.prefs = { payoff_category_id: 'pay', roll_card_overspending: '1' };
  d = F.planRoll(d, P1, P1, 'pay').after;
  return { ...d, months: [...d.months, A('groc', M, 101916), A('gas', N, 125000), A('__borrow__', N, -16138)], txs: [...d.txs, tx('t2', 'visa', -173031, M + '-05', 'groc')],
    prefs: { ...d.prefs, rolled_through: P1, ['borrow:' + M]: JSON.stringify([{ cat: 'groc', amount: 16138, date: M + '-06' }]) } };
}
/** Two cards with Ready to pay, no borrow: Groceries $300.00 with $120.00 on Visa Demo, Fuel $200.00 with $80.00 on Store card; $500.00 unassigned. */
const twoCards = () => ({ ...base(), months: [A('groc', M, 30000), A('gas', M, 20000)], txs: [tx('s0', 'chk', 100000, P3 + '-01', null, 'Starting balance'), tx('a', 'visa', -12000, M + '-03', 'groc'), tx('b', 'shop', -8000, M + '-04', 'gas')] });
/** The owner's example: Groceries $200.00, $100.00 of it spent on Visa Demo. Card payoff shows $0.00 in every column. */
const example = () => ({ ...base(), months: [A('groc', M, 20000)], txs: [tx('s0', 'chk', 100000, P3 + '-01', null, 'Starting balance'), tx('a', 'visa', -10000, M + '-03', 'groc')] });
const payAssigned = async () => (await B.loadAll()).months.filter(b => b.category_id === 'pay' && b.month === M).reduce((t, b) => t + b.assigned, 0);

test('U1. Accounts, a month that borrowed: one "Take back…" under Visa Demo; the sheet starts at the card\'s Ready to pay and says where the money goes; $50.00 then the rest; toasts, History, focus', async () => {
  let d = await seed(borrowed());
  await show(Accounts, d);
  let ls = links();
  is(ls.length, 1, 'one link'); is(text(ls[0]), 'Take back…', 'its words'); is(hasCls(ls[0], 'rtptakeall'), false, 'under the card, not at the bottom');
  assert.ok(text(ls[0].parentNode).startsWith('Visa Demo'), 'it sits in Visa Demo\'s block: ' + text(ls[0].parentNode).slice(0, 60));
  is(ls[0].attributes['aria-label'] ?? null, null, 'the visible words are its name');
  await click(ls[0]);
  let sh = dialog();
  assert.ok(sh, 'the sheet opened'); is(sh.attributes['aria-label'], 'Take back', 'dialog name'); is(sh.attributes['aria-modal'], 'true', 'modal');
  is(text(inSheet(sh, n => hasCls(n, 'ttl'))), 'Take back', 'title');
  is(amount(sh).value, '1019.16', 'starts at min(the card\'s Ready to pay, what can be taken back)');
  is(effect(sh), `Visa Demo's Ready to pay drops to $0.00. $161.38 goes back to ${WHO}; Ready to assign becomes $857.78, Card payoff -$2,983.89.`, 'effect line, all');
  await type(amount(sh), '50');
  is(effect(sh), `Visa Demo's Ready to pay drops to $969.16. $50.00 goes back to ${WHO}; Ready to assign stays $0.00, Card payoff -$2,014.73.`, 'effect line, $50.00');
  await type(amount(sh), '1019.17');
  assert.ok(/Only \$1,019\.16 is set aside there\./.test(text(sh)) && effect(sh) === '' && off(inSheet(sh, n => n.localName === 'button' && hasCls(n, 'primary'))), 'a cent too much is refused');
  await type(amount(sh), '50');
  await click(inSheet(sh, n => n.localName === 'button' && text(n) === 'Take back $50.00'));
  await wait(120);
  is(dialog(), null, 'the sheet closed'); is(toasts.at(-1), `Took $50.00 back to ${WHO}`, 'toast');
  assert.ok(document.activeElement === links()[0], 'focus is back on the link');
  is(await payAssigned(), -5000, 'Card payoff assigned');
  is((await store.historyList())[0].label, `Took $50.00 back from Card payoff to ${WHO}`, 'History');
  d = await B.loadAll(); await show(Accounts, d);
  assert.ok(/Visa Demo [▾▴] ?\$969\.16 of \$1,730\.31 covered/.test(screenText()), screenText().slice(0, 400));
  ls = links(); is(ls.length, 1, 'still one link'); is(text(ls[0]), 'Take back…', 'still borrowed');
  await click(ls[0]); sh = dialog();
  is(amount(sh).value, '969.16', 'second time');
  is(effect(sh), `Visa Demo's Ready to pay drops to $0.00. $111.38 goes back to ${WHO}; Ready to assign becomes $857.78, Card payoff -$2,983.89.`, 'effect line, the rest');
  await click(inSheet(sh, n => n.localName === 'button' && text(n) === 'Take back $969.16'));
  is(toasts.at(-1), `Took $969.16 back: $111.38 to ${WHO}, $857.78 to Ready to assign`, 'toast 2');
  d = await B.loadAll(); await show(Accounts, d);
  is(links().length, 0, 'nothing left to take back: no link');
  is(B.monthView(d, M).ready_to_assign, 85778, 'Ready to assign');
});

test('U2. Budget, the same month: the button reads "Take back", the same sheet, the same write and History entry as from Accounts; Move… opens on "From Card payoff" and says the same', async () => {
  let d = await seed(borrowed());
  await show(Budget, d);
  assert.ok(/Owed to/.test(screenText()), 'the "Owed to" row shows');
  await click(maybe(x => hasCls(x, 'crow') && text(x).includes('Card payoff')));
  const cat = maybe(n => n.attributes.role === 'dialog' && hasCls(n, 'catdetail')) || root;
  const tb = everywhere().find(n => n.localName === 'button' && hasCls(n, 'outline') && text(n).startsWith('Take back'));
  assert.ok(tb, 'the Take back button'); is(text(tb), 'Take back', 'no "to Ready to assign" in a borrowed month');
  assert.ok(/\$1,019\.16 set aside for card payments/.test(text(doc.body) + screenText()), 'the set-aside block');
  await click(tb);
  const sh = dialog();
  is(sh.attributes['aria-label'], 'Take back', 'dialog name'); is(amount(sh).value, '1019.16', 'from Budget it starts at all of it');
  await type(amount(sh), '50');
  is(effect(sh), `Visa Demo's Ready to pay drops to $969.16. $50.00 goes back to ${WHO}; Ready to assign stays $0.00, Card payoff -$2,014.73.`, 'effect line');
  await click(inSheet(sh, n => n.localName === 'button' && text(n) === 'Take back $50.00'));
  is(toasts.at(-1), `Took $50.00 back to ${WHO}`, 'toast'); is(await payAssigned(), -5000, 'the same write');
  is((await store.historyList())[0].label, `Took $50.00 back from Card payoff to ${WHO}`, 'the same History entry');
  void cat;
  // Move…
  d = await B.loadAll(); await show(Budget, d);
  await click(maybe(x => hasCls(x, 'crow') && text(x).includes('Card payoff')));
  await click(everywhere().find(n => n.localName === 'button' && text(n) === 'Move…'));
  const mv = maybe(n => n.attributes.role === 'dialog' && hasCls(n, 'movesheet'));
  assert.ok(mv, 'Move sheet');
  const seg = many(n => n.localName === 'button' && within(n, mv) && /^(From|Into) Card payoff$/.test(text(n)));
  is(seg.length, 2, 'two sides'); is(seg.find(n => hasCls(n, 'on')) && text(seg.find(n => hasCls(n, 'on'))), 'From Card payoff', 'opens on From');
  await type(amount(mv), '969.16');
  assert.ok(text(mv).includes(`$111.38 goes back to ${WHO}; Ready to assign becomes $857.78.`), 'Move line: ' + text(mv).slice(0, 500));
  await type(amount(mv), '50');
  assert.ok(text(mv).includes(`$50.00 goes back to ${WHO}; Ready to assign stays $0.00.`), 'Move line $50: ' + text(mv).slice(0, 500));
  await click(inSheet(mv, n => n.localName === 'button' && text(n) === 'Move $50.00'));
  is(toasts.at(-1), `Moved $50.00 → ${WHO}`, 'Move toast'); is(await payAssigned(), -10000, 'Move writes the take-back');
  is((await store.historyList())[0].label, `Took $50.00 back from Card payoff to ${WHO}`, 'Move History');
});

test('U3. two cards with Ready to pay: ONE link, the last thing in the card, named for the whole card; the sheet starts at all of it and lists both cards', async () => {
  let d = await seed(twoCards());
  await show(Accounts, d);
  const ls = links(); is(ls.length, 1, 'one link');
  is(text(ls[0]), 'Take back to Ready to assign…', 'words'); is(hasCls(ls[0], 'rtptakeall'), true, 'the bottom one');
  is(ls[0].attributes['aria-label'], 'Take back to Ready to assign the money set aside for card payments', 'name');
  const card = ls[0].parentNode; is(hasCls(card, 'rtpcard'), true, 'a child of the card itself');
  const kids = card.childNodes.filter(n => n.nodeType === 1); assert.ok(kids[kids.length - 1] === ls[0], 'the last element of the card');
  assert.ok(/Ready to pay ?\$200\.00/.test(text(card)), text(card).slice(0, 80));
  await click(ls[0]);
  const sh = dialog();
  is(sh.attributes['aria-label'], 'Take back to Ready to assign', 'dialog name'); is(amount(sh).value, '200.00', 'no preset: all of it');
  is(effect(sh), "Visa Demo's Ready to pay drops to $0.00; Store card's to $0.00. Ready to assign becomes $700.00, Card payoff -$200.00.", 'both cards listed');
  await click(inSheet(sh, n => n.localName === 'button' && text(n) === 'Cancel')); await wait(120);
  is(dialog(), null, 'Cancel closes'); assert.ok(document.activeElement === links()[0], 'focus back on the link');
  is(await payAssigned(), 0, 'Cancel wrote nothing');
  // take $150.00: one card is left with Ready to pay, the link moves under it
  await click(links()[0]); await type(amount(dialog()), '150');
  const line = effect(dialog());
  await click(inSheet(dialog(), n => n.localName === 'button' && text(n) === 'Take back $150.00'));
  is(toasts.at(-1), 'Took $150.00 back to Ready to assign', 'toast');
  d = await B.loadAll(); await show(Accounts, d);
  const cov = B.coverageAll(d, M); is(cov.visa.ready + cov.shop.ready, 5000, 'Ready to pay left');
  for (const k of ['visa', 'shop']) assert.ok(line.includes(B.fmt(cov[k].ready)), `the line said ${k} ends at ${B.fmt(cov[k].ready)}: ${line}`);
  const l2 = links(); is(l2.length, 1, 'one link');
  const left = cov.visa.ready > 0 && cov.shop.ready > 0 ? null : cov.visa.ready > 0 ? 'Visa Demo' : 'Store card';
  if (left) { is(hasCls(l2[0], 'rtptakeall'), false, 'under the one card'); assert.ok(text(l2[0].parentNode).startsWith(left), 'under ' + left); await click(l2[0]); is(amount(dialog()).value, '50.00', 'preset'); }
});

test('U4. who sees it: not a viewer or a spender; not without a payoff category; a closed month: the link is disabled, one line says why, a tap does nothing', async () => {
  let d = await seed(twoCards());
  for (const role of ['viewer', 'spender']) {
    store.access.role = role;
    try { await show(Accounts, d); is(links().length, 0, role); assert.ok(/Ready to pay ?\$200\.00/.test(screenText()), role + ' still sees Ready to pay'); } finally { store.access.role = null; }
  }
  for (const role of ['owner', 'member']) { store.access.role = role; try { await show(Accounts, d); is(links().length, 1, role); } finally { store.access.role = null; } }
  const { payoff_category_id, ...noPay } = twoCards().prefs;
  d = await seed({ ...twoCards(), prefs: noPay }); await show(Accounts, d); is(links().length, 0, 'no payoff category');
  for (const mk of [twoCards, borrowed]) {
    d = await seed({ ...mk(), prefs: { ...mk().prefs, closed_through: M } }); await show(Accounts, d);
    const ls = links(); is(ls.length, 1, 'closed: the link is there'); is(off(ls[0]), true, 'closed: disabled');
    const want = `🔒 ${B.monthLabel(M)} is closed. Assignments are locked, so money isn't taken back. Reopen under Settings › Budget rules if you need to change it.`;
    is(many(n => hasCls(n, 'rtpclosed')).length, 1, 'the line, once'); is(text(many(n => hasCls(n, 'rtpclosed'))[0]), want, 'the line');
    await click(ls[0]); is(dialog(), null, 'a tap opens nothing');
  }
});

test('U5. Budget: Card payoff is not folded under "unused category hidden" while money is set aside (every column $0.00) or it is short; it is when neither; Move… opens on "From" only where money can leave', async () => {
  let d = await seed(example());
  await show(Budget, d);
  const row = () => maybe(x => hasCls(x, 'crow') && text(x).includes('Card payoff'));
  assert.ok(row(), 'Card payoff shows with $100.00 set aside and $0.00 in every column');
  assert.ok(/2 unused categories hidden/.test(screenText()) && !/3 unused/.test(screenText()), 'Hobbies and Fuel are folded, Card payoff is not');
  const side = async name => {
    await click(maybe(x => hasCls(x, 'crow') && text(x).includes(name)));
    await click(everywhere().find(n => n.localName === 'button' && text(n) === 'Move…'));
    const mv = maybe(n => n.attributes.role === 'dialog' && hasCls(n, 'movesheet'));
    return text(many(n => n.localName === 'button' && within(n, mv) && hasCls(n, 'on'))[0]);
  };
  is(await side('Card payoff'), 'From Card payoff', 'set aside, Available $0.00');
  await show(Budget, d); is(await side('Groceries'), 'From Groceries', 'a category with money');
  // taken back in full: short $100.00, nothing set aside -> shown (short), Move… opens on Into
  await F.takeBackFromPayoff(d, M, 10000); d = await B.loadAll(); await show(Budget, d);
  assert.ok(row() && /-\$100\.00/.test(text(row())), 'short: shown');
  is(await side('Card payoff'), 'Into Card payoff', 'nothing set aside: Into');
  // no card spending at all: folded like any unused category
  d = await seed({ ...example(), txs: example().txs.slice(0, 1) }); await show(Budget, d);
  assert.ok(!row() && /3 unused categories hidden/.test(screenText()), 'unused: folded: ' + screenText().slice(-200));
  await act(() => render(null, root));
});
