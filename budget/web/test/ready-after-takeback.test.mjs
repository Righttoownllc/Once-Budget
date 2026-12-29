// Ready to pay after a take-back (payfund-fix): what the screen says about the money that's left.
// "Take back to Ready to assign" is one amount for all cards (budget.js payoffHeld's takenBack); coverageAll takes
// it off the cards' purchases (each card's `back`). The wording:
//  - Accounts' "Where the $X comes from" names no category for a card with `back` > 0: one row, "What's left after
//    the take-back";
//  - the Ready to pay card says once what was taken back and isn't refilled, and that it's one amount for all cards;
//  - Help (Ready to pay) says the same.
// Since the take-back goes by purchase date (takeback-by-date.test.mjs: the oldest unpaid purchases give it up
// first, the newest keep their money) the sentence says so, and in the worked example the $40.00 that Misc paid for
// on Gold Demo is Ready to pay on Gold Demo in either plan order (it was on Visa Demo in the avalanche order). The
// totals are those of 0308d7e throughout; card by card they are too while nothing is taken back.
// The situation is payfund-paid-min.test.mjs's (the same writes through the real store over fake-indexeddb), in
// both plan orders; the screen is drawn with Preact into a small fake DOM (no layout engine: the widths set here
// change no text, which is what is asserted). "Before" is a copy of the source at 0308d7e (git archive): its
// budget.js and features.js for the amounts, its Accounts.jsx for the text. Fictional data only.
// Run from budget/web:  node --no-warnings --test test/ready-after-takeback.test.mjs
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
    export const budgetId = () => 'main'; export const budgetDbName = () => 'budget-ready-after-takeback-test';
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
const { Accounts, AccountDetail } = await import('../src/views/Accounts.jsx');

const toasts = [];
globalThis.__ui = { toast: m => toasts.push(m), open() {}, search() {} };
const fire = (n, type, extra = {}) => { const k = Object.keys(n.listeners).find(x => x.toLowerCase() === type); assert.ok(k, `${n.localName} listens for ${type}`); return n.listeners[k].call(n, { type: k, target: n, currentTarget: n, preventDefault() {}, stopPropagation() {}, ...extra }); };
const wait = ms => new Promise(r => st(r, ms));
const click = async n => { await act(() => { Promise.resolve(fire(n, 'click')).catch(e => { throw e; }); }); await wait(40); await act(() => {}); };
const type = async (n, value) => { n.value = value; await act(() => fire(n, 'input')); };
const maybe = pred => everywhere().find(pred) || null;
const btn = (label, scope) => maybe(n => n.localName === 'button' && (!scope || within(n, scope)) && (text(n) === label || n.attributes['aria-label'] === label));
const off = n => n.disabled === true || n.attributes.disabled != null;

// ---- The source before this change (0308d7e), for before/after ---------------------------------------------
const { execSync } = await import('node:child_process');
const fs = await import('node:fs'), os = await import('node:os'), path = await import('node:path');
let B0 = null, F0 = null, A0 = null, noBase = false;
try {
  const web = path.dirname(path.dirname(new URL(import.meta.url).pathname));
  const top = execSync('git rev-parse --show-toplevel', { cwd: web, encoding: 'utf8' }).trim();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ready-base-'));
  process.on('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });
  execSync(`git archive 0308d7e budget/web/src | tar -x -C "${dir}"`, { cwd: top, stdio: 'pipe', shell: '/bin/bash' });
  fs.symlinkSync(fs.realpathSync(path.join(web, 'node_modules')), path.join(dir, 'budget/web/node_modules'));
  B0 = await import(path.join(dir, 'budget/web/src/budget.js'));
  F0 = await import(path.join(dir, 'budget/web/src/features.js'));
  A0 = await import(path.join(dir, 'budget/web/src/views/Accounts.jsx'));
} catch (e) { noBase = 'no copy of the source at 0308d7e (git archive): ' + String(e.message).split('\n')[0]; }

const M = B.ym(), P1 = B.addMonths(M, -1), P2 = B.addMonths(M, -2), N = B.addMonths(M, 1);
const T0 = M + '-28';
const asg = (c, m, a) => ({ category_id: c, month: m, assigned: a, deleted: 0 });
const show = async (View, data, props = {}) => { await act(() => render(null, root)); await act(() => render(h(View, { data, ...props }), root)); await act(() => {}); };
const unmount = () => act(() => render(null, root));
const card = cls => maybe(n => n.localName === 'div' && hasCls(n, cls));
const tap = n => act(() => { fire(n, 'click'); });
const payRow = (d, Bx = B) => Bx.monthView(d, M).groups.flatMap(g => g.rows).find(r => r.id === 'pay');
const backs = d => { const c = B.coverageAll(d, M); return Object.keys(c).sort().map(k => `${k} ${c[k].ready}/${c[k].back || 0}`).join(', '); };
const backAll = d => Object.values(B.coverageAll(d, M)).reduce((s, c) => s + (c.back || 0), 0);
// What stays readable with Hide balances on: the text with every .money element left out (app.css blurs them).
const shownHidden = n => (n.data != null ? n.data : hasCls(n, 'money') ? '' : n.childNodes.map(shownHidden).join(''));
const LINE = /was taken back to Ready to assign and isn't refilled yet\. It's one amount for all your cards: it comes off the oldest purchases that still have money set aside, whichever card they are on, so your newest purchases keep their money\./g;
// A row of "where it comes from": its words and its amount (two elements side by side, no space between them in the markup).
const rowText = r => r.childNodes.map(text).join(' ');
const NEUTRAL = "What's left after the take-back";
const CATS = /Groceries|Fuel|Misc|Hobbies|Earlier purchases|this month's purchases|already paid for/;
// The Ready to pay card as short strings: its text with every card's "where it comes from" opened in turn.
// { head, rows: { 'Visa Demo': 'Where the … comes from …' }, line: how many times the explanation is there }
async function readyCard(Acc, d) {
  await show(Acc, d);
  const box = card('rtpcard');
  if (!box) { const t = screenText(); await unmount(); return { none: true, screen: t, head: '', rows: {}, line: 0, hidden: '' }; }
  const out = { screen: screenText(), head: text(all(box).find(x => hasCls(x, 'rtphead'))), rows: {}, lines: {}, pay: {}, line: (text(box).match(LINE) || []).length, hidden: shownHidden(box), note: '' };
  const note = all(box).find(x => hasCls(x, 'rtpback'));
  if (note) out.note = text(note);
  const names = all(box).filter(x => hasCls(x, 'rtprow')).map(r => text(all(r).find(x => x.localName === 'button' && hasCls(x, 'linkish'))));
  for (let i = 0; i < names.length; i++) {
    const row = () => all(card('rtpcard')).filter(x => hasCls(x, 'rtprow'))[i];
    const b = () => all(row()).find(x => x.localName === 'button' && hasCls(x, 'linkish'));
    if (b().attributes['aria-expanded'] !== 'true') await tap(b());
    const src = all(row().parentNode).find(x => hasCls(x, 'readysrc'));
    assert.ok(src, 'where it comes from opens: ' + names[i]);
    const name = names[i].replace(/ [▴▾].*$/, '');
    out.lines[name] = names[i].replace(/[▴▾]/, '');
    const pay = all(row()).find(x => x.localName === 'button' && hasCls(x, 'primary'));
    out.pay[name] = pay ? text(pay) : '';
    out.rows[name] = all(src).filter(x => hasCls(x, 'amtrow')).map(rowText).join(' | ');
    out.rows[name] = text(all(src).find(x => hasCls(x, 'eyebrow'))) + ': ' + out.rows[name];
    out.hidden += ' ' + shownHidden(src);
  }
  await unmount();
  return out;
}
const flat = r => [r.head, ...Object.keys(r.lines || {}).map(k => `${r.lines[k]} [${r.pay[k]}] ${r.rows[k]}`)].join(' / ');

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

// The user's arrangement: the debt plan's order is Visa Demo, Gold Demo, Store card (payfund-paid-min.test.mjs).
const USER_PLAN = { 'debt:strategy': 'avalanche', 'debt:visa': JSON.stringify({ apr: 29 }) };
const S = {};   // 'plan' (snowball: Store card, Gold Demo, Visa Demo) and 'user' (avalanche): the six states of each
test('the situation in both plan orders: the amounts, and which card the take-back sits on', async () => {
  S.plan = await situation();
  S.user = await situation(USER_PLAN);
  // [card ready/back …] at the end, after the first take-back, and before any.
  // By purchase date, the same in both orders: Visa Demo's purchase of the 5th gave up all $1,050.00; Gold Demo's
  // $40.00 of the 28th keeps its money. (In the user's order it was 'gold 0/4000, store 0/0, visa 4000/101000':
  // Gold Demo, funded last in that order, gave up first.)
  assert.equal(backs(S.user[5]), 'gold 4000/0, store 0/0, visa 0/105000');
  assert.equal(backs(S.plan[5]), 'gold 4000/0, store 0/0, visa 0/105000');
  if (!noBase) assert.equal(Object.entries(B0.coverageAll(S.user[5], M)).sort().map(([k, c]) => `${k} ${c.ready}`).join(', '), 'gold 0, store 0, visa 4000', 'before');
  assert.equal(backs(S.user[0]), 'gold 0/0, store 0/0, visa 105000/0');
  assert.equal(backs(S.user[2]), 'gold 10000/0, store 0/0, visa 105000/0');
  assert.equal([backAll(S.user[5]), backAll(S.plan[5]), backAll(S.user[0]), backAll(S.user[2]), backAll(S.user[3])].join(), '105000,105000,0,0,0');
  assert.equal(B.payoffHeld(S.user[5], M).takenBack, 105000);
});

// A part taken back, so a card keeps most of its Ready to pay: $500.00 of Visa Demo's $1,050.00 (in memory, the
// assignment a take-back of $500.00 writes).
const partBack = d => { const sh = F.payoffShift(d, M, -50000, M); return { ...d, months: [...d.months.filter(b => !(b.category_id === 'pay' && b.month === M)), asg('pay', M, sh.assigned)] }; };

for (const width of [426, 864]) test(`Accounts at ${width} CSS px: Ready to pay after a take-back names no category for what's left, and says once why`, { skip: noBase }, async () => {
  assert.ok(S.user && S.plan, 'the situation was built');
  globalThis.innerWidth = width;
  // The user's order: the $40.00 left is the money of the newest purchase, Gold Demo's Misc of the 28th, and shows
  // on Gold Demo under its category; Visa Demo, whose purchases gave up the $1,050.00, has $0.00 ready and no row.
  let r = await readyCard(Accounts, S.user[5]);
  assert.equal(r.head, 'Ready to pay $40.00');
  assert.equal(Object.keys(r.rows).join(), 'Gold Demo', 'Visa Demo, $0.00 ready, is not listed');
  assert.equal(r.lines['Gold Demo'], 'Gold Demo $40.00 of $940.00 covered · $900.00 not yet');
  assert.equal(r.rows['Gold Demo'], "Where the $40.00 comes from: Misc · this month's purchases $40.00");
  assert.doesNotMatch(r.rows['Gold Demo'], /take-back/);
  assert.equal(r.line, 1, 'the explanation, once');
  assert.equal(r.note, "$1,050.00 was taken back to Ready to assign and isn't refilled yet. It's one amount for all your cards: it comes off the oldest purchases that still have money set aside, whichever card they are on, so your newest purchases keep their money.");
  // Before (0308d7e): the $40.00 showed on Visa Demo, under one of Visa Demo's categories. The total is the same.
  const was = await readyCard(A0.Accounts, S.user[5]);
  assert.equal(was.rows['Visa Demo'], "Where the $40.00 comes from: Groceries · this month's purchases $40.00");
  assert.equal(was.head, r.head, 'the total is the same');
  // The plan's own order: the take-back sits on Visa Demo alone ($0.00 ready, not listed); Gold Demo's $40.00 has
  // none of it, so its line is as before (Misc paid for it), and the explanation is there once.
  r = await readyCard(Accounts, S.plan[5]);
  const was2 = await readyCard(A0.Accounts, S.plan[5]);
  assert.equal(r.rows['Gold Demo'], "Where the $40.00 comes from: Misc · this month's purchases $40.00");
  assert.equal(flat(r), flat(was2), 'a card with nothing taken back: the same words and amounts');
  assert.equal(r.line, 1);
  assert.match(r.note, /^\$1,050\.00 was taken back/);
  // $500.00 of $1,050.00 taken back: Visa Demo keeps $550.00, with no category on it.
  for (const k of ['user', 'plan']) {
    const d = partBack(S[k][0]);
    assert.equal(backs(d), 'gold 0/0, store 0/0, visa 55000/50000');
    r = await readyCard(Accounts, d);
    assert.equal(r.rows['Visa Demo'], `Where the $550.00 comes from: ${NEUTRAL} $550.00`);
    assert.match(r.note, /^\$500\.00 was taken back/);
    assert.equal(r.line, 1);
    assert.equal((await readyCard(A0.Accounts, d)).rows['Visa Demo'], "Where the $550.00 comes from: Groceries · this month's purchases $550.00", 'before');
  }
  // Nothing taken back (before any; refilled; refilled and paid): no explanation, categories named as before.
  for (const k of ['user', 'plan']) for (const i of [0, 2, 3]) {
    const d = S[k][i];
    r = await readyCard(Accounts, d);
    assert.equal(r.line, 0, `no explanation, ${k} step ${i}`);
    assert.ok(!r.note && !/take-back|taken back/.test(Object.values(r.rows).join(' ')), `no take-back words, ${k} step ${i}`);
    assert.equal(r.rows['Visa Demo'], "Where the $1,050.00 comes from: Groceries · this month's purchases $1,050.00");
  }
  assert.match((await readyCard(Accounts, S.user[2])).rows['Gold Demo'], /^Where the \$100\.00 comes from: Card payoff · in debt plan order \$100\.00$/);
  // All of it taken back and nothing ready: no Ready to pay card, so no line.
  r = await readyCard(Accounts, S.user[4]);
  assert.ok(r.none && !LINE.test(r.screen), 'no card, no line');
  globalThis.innerWidth = 412;
});

for (const width of [426, 864]) test(`Account page at ${width} CSS px: the same row under its Ready to pay`, { skip: noBase }, async () => {
  assert.ok(S.user, 'the situation was built');
  globalThis.innerWidth = width;
  const src = async (View, d, id) => { await show(View, d, { id }); const n = card('readysrc'); const t = n ? all(n).filter(x => hasCls(x, 'amtrow')).map(rowText).join(' | ') : null; await unmount(); return t; };
  // The user's order at the end: nothing ready on Visa Demo (no list); Gold Demo's $40.00 under Misc.
  assert.equal(await src(AccountDetail, S.user[5], 'visa'), null, 'nothing ready: no list');
  assert.equal(await src(AccountDetail, S.user[5], 'gold'), "Misc · this month's purchases $40.00");
  assert.equal(await src(A0.AccountDetail, S.user[5], 'visa'), "Groceries · this month's purchases $40.00", 'before');
  assert.equal(await src(AccountDetail, partBack(S.user[0]), 'visa'), `${NEUTRAL} $550.00`);
  assert.equal(await src(AccountDetail, S.plan[5], 'gold'), "Misc · this month's purchases $40.00", 'nothing of the take-back on it: as before');
  assert.equal(await src(AccountDetail, S.user[0], 'visa'), "Groceries · this month's purchases $1,050.00");
  assert.equal(await src(AccountDetail, S.user[4], 'gold'), null, 'nothing ready: no list');
  globalThis.innerWidth = 412;
});

test('Hide balances: no amount of the Ready to pay card, its explanation or its rows stays readable', async () => {
  assert.ok(S.user, 'the situation was built');
  const cl = doc.documentElement.classList, was = cl.contains;
  cl.contains = c => c === 'hide-money';
  try {
    for (const d of [S.user[5], S.plan[5], partBack(S.user[0])]) {
      const r = await readyCard(Accounts, d);
      assert.doesNotMatch(r.hidden, /\$\s?\d|\d[.,]\d\d/, 'no amount outside a .money element');
      assert.match(r.hidden.replace(/\s+/g, ' '), /was taken back to Ready to assign and isn't refilled yet\./, 'the words stay');
      assert.match(r.hidden, /What's left after the take-back|Misc/);
    }
    await show(Accounts, S.user[5]);
    const note = all(card('rtpcard')).find(x => hasCls(x, 'rtpback'));
    const m = all(note).filter(x => hasCls(x, 'money'));
    assert.equal(m.map(text).join(), '$1,050.00', 'its amount is in a .money span, as the rest');
    assert.equal(m[0].localName, 'span');
    await unmount();
  } finally { cl.contains = was; }
});

for (const width of [426, 864]) test(`Accounts at ${width} CSS px: with nothing taken back the whole page reads as on 0308d7e`, { skip: noBase }, async () => {
  assert.ok(S.user && S.plan, 'the situation was built');
  globalThis.innerWidth = width;
  for (const k of ['user', 'plan']) for (const i of [0, 2, 3]) {
    const d = S[k][i];
    assert.equal(backAll(d), 0);
    const a = await readyCard(Accounts, d), b = await readyCard(A0.Accounts, d);
    assert.ok(a.screen.length > 200 && a.screen === b.screen, `the page's text, ${k} step ${i}`);
    assert.ok(flat(a) === flat(b) && Object.keys(a.rows).length >= 1, `every card's "where it comes from", ${k} step ${i}`);
    for (const id of ['visa', 'gold', 'store']) {
      await show(AccountDetail, d, { id }); const x = screenText(); await show(A0.AccountDetail, d, { id }); const y = screenText(); await unmount();
      assert.ok(x.length > 100 && x === y, `the account page of ${id}, ${k} step ${i}`);
    }
  }
  globalThis.innerWidth = 412;
});

test('Help (Ready to pay) says the same', async () => {
  const { HELP } = await import('../src/views/help.jsx');
  await act(() => render(null, root)); await act(() => render(HELP.readytopay.body, root));
  const t = screenText();
  assert.match(t, /Money taken back to Ready to assign and not refilled yet is one amount for all your cards\. It comes off the oldest purchases that still have money set aside, whichever card they are on, so your newest purchases keep their money\. To work out which of a card's purchases still have money, a payment to that card is counted against its newest purchases made before the payment, so a payment dated earlier than a purchase can't use that purchase's money\. \(In the budget's category figures a payment still pays the card's oldest purchases first\.\) On a card that gave some up, what's left is listed as "What's left after the take-back" instead of under a category\./);
  await unmount();
});

// ---- Generated budgets ---------------------------------------------------------------------------------
// payfund-paid-min.test.mjs's: qa-paygen's budgets, then on about two in three a take-back of part or all of what
// is set aside, and on some a payment to a card after it.
const { gen: payGen, rng } = await import('./qa-paygen.mjs');
const SEEDS = 300;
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
const none = bad => assert.ok(bad.length === 0, `${bad.length} failing, e.g.\n  ${bad.slice(0, 5).join('\n  ')}`);
const cents = s => Math.round(parseFloat(s.replace(/[^0-9.-]/g, '')) * 100);

test('generated budgets: every total of the model is that of 0308d7e, and every per-card amount too while nothing is taken back (with a take-back outstanding the cards\' sums are)', { skip: noBase }, () => {
  // A line of numbers per budget (payfund-paid-min.test.mjs's totals, with each card's Ready to pay, uncovered, rolled
  // and fromPayoff apart). In a month with a take-back outstanding, which card gave it up goes by purchase date now
  // (takeback-by-date.test.mjs): there the five figures are summed over the cards, and the per-card lists that follow
  // from them (what is set aside per card, the Payments to fund rows) are left out.
  const totals = (Bx, Fx, d) => {
    const out = [];
    for (const m of [P1, M, N]) {
      const v = Bx.monthView(d, m);
      out.push(v.ready_to_assign, v.rta_raw, v.cash ?? 0);
      for (const g of v.groups) for (const r of g.rows) out.push(r.assigned, r.activity, r.available, r.paid_down || 0);
      const c = Bx.coverageAll(d, m);
      const h = Bx.payoffHeld(d, m), sum = [0, 0, 0, 0, 0];
      for (const k of Object.keys(c).sort()) {
        const five = [c[k].ready, c[k].uncovered, c[k].rolled, c[k].back || 0, c[k].fromPayoff || 0];
        out.push(k, c[k].debt, c[k].uncategorized, c[k].overspent, c[k].ready + c[k].uncovered);
        if (h.takenBack > 0) five.forEach((x, i) => { sum[i] += x; }); else out.push(...five);
      }
      out.push(...sum, h.paidDown, h.takenBack);
    }
    if (d.prefs.payoff_category_id) {
      const s = Fx.payoffSetAside(d, M), t = Fx.payoffTakeable(d, M, M), P = Fx.paymentsToFund(d, M, T0);
      out.push(s.total, s.funded, s.spare, s.inPayoff, t.total, t.here, Fx.payoffAbsorb(d, M));
      if (!(Bx.payoffHeld(d, M).takenBack > 0)) out.push(P.fundAll, ...s.cards.map(k => k.id + ' ' + k.amount), ...P.lines.map(l => `${l.id} ${l.short} ${l.fund} ${l.ready}`));
    }
    return out.join(',');
  };
  const bad = [];
  for (const { d, info } of cases) if (totals(B, F, d) !== totals(B0, F0, d)) bad.push(`seed ${info.seed}: a number differs`);
  none(bad);
});

test('generated budgets, on screen: the Ready to pay total is that of 0308d7e, and every card\'s amount too while nothing is taken back; a card with a take-back on it names no category, the others read as before; the explanation is there exactly when something is taken back', { skip: noBase }, async () => {
  const bad = [], st = { cards: 0, withBack: 0, neutral: 0, lineOn: 0, lineOff: 0, same: 0, noCard: 0, backOther: 0 };
  for (const { d, info } of cases) {
    const say = m => bad.push(`seed ${info.seed}: ${m}`);
    try {
      const cov = B.coverageAll(d, M), tb = backAll(d), payName = d.categories.find(c => c.id === d.prefs.payoff_category_id)?.name;
      const a = await readyCard(Accounts, d), b = await readyCard(A0.Accounts, d);
      if (!!a.none !== !!b.none) { say('the card is there in one and not the other'); continue; }
      // (With a take-back outstanding the rest of the page can differ: a Payments to fund row's Fund amount follows
      // which card's purchases get the money back first.)
      if (a.none) { st.noCard++; if (!(tb > 0) && a.screen !== b.screen) say('the page differs with no Ready to pay card'); continue; }
      // Amounts: the head, each card's line and Pay button.
      if (a.head !== b.head) say(`head "${a.head}", was "${b.head}"`);
      // With a take-back outstanding the cards that still show money are the ones with the newest purchases now, so
      // the cards listed and their amounts are compared with 0308d7e only while nothing is taken back.
      if (!(tb > 0) && Object.keys(a.rows).join() !== Object.keys(b.rows).join()) { say('the cards listed differ'); continue; }
      if (a.line !== (tb > 0 ? 1 : 0)) say(`the explanation is there ${a.line} times with ${tb} taken back`);
      if (tb > 0) { st.lineOn++; if (cents(a.note.split(' was taken back')[0]) !== tb) say(`the explanation says ${a.note.split(' was')[0]}, taken back ${tb}`); } else st.lineOff++;
      if (/\$\s?\d/.test(a.hidden)) say('an amount outside .money');
      let total = 0;
      for (const acct of d.accounts) {
        const name = acct.name, c = cov[acct.id];
        if (!(name in a.rows)) { if (c?.ready > 0 && !acct.closed) say(`${name} has ${c.ready} ready and is not listed`); continue; }
        st.cards++; total += c.ready;
        if (!(tb > 0) && (a.lines[name] !== b.lines[name] || a.pay[name] !== b.pay[name])) say(`${name}: "${a.lines[name]}" [${a.pay[name]}], was "${b.lines[name]}" [${b.pay[name]}]`);
        if (a.pay[name] && cents(a.pay[name]) !== c.ready) say(`${name}: Pay button "${a.pay[name]}", Ready to pay ${c.ready}`);
        if (cents(a.lines[name].slice(name.length).split(' of ')[0]) !== c.ready) say(`${name}: line shows other than ${c.ready}`);
        const [eyebrow, list] = [a.rows[name].slice(0, a.rows[name].indexOf(': ')), a.rows[name].slice(a.rows[name].indexOf(': ') + 2)];
        if (eyebrow !== `Where the ${B.fmt(c.ready)} comes from`) say(`${name}: "${eyebrow}"`);
        const rows = list.split(' | '), sum = rows.reduce((s, x) => s + cents(x.slice(x.lastIndexOf('$'))), 0);
        if (sum !== c.ready) say(`${name}: rows come to ${sum}, Ready to pay ${c.ready}`);
        if (c.back > 0) {
          st.withBack++;
          // No category but the payoff category's own money (in its order), and the one neutral row.
          const left = rows.filter(x => x.startsWith(NEUTRAL + ' $'));
          const other = rows.filter(x => !x.startsWith(NEUTRAL + ' $') && !(payName && x.startsWith(payName + ' · in ')));
          if (other.length || CATS.test(list)) say(`${name} (${c.back} taken back) names "${list}"`);
          if (left.length !== 1) say(`${name}: ${left.length} neutral rows in "${list}"`); else st.neutral++;
          if (a.rows[name] === b.rows[name]) say(`${name}: unchanged with ${c.back} taken back`);
        } else {
          if (!(tb > 0) && a.rows[name] !== b.rows[name]) say(`${name} (nothing taken back on it): "${a.rows[name]}", was "${b.rows[name]}"`);
          if (list.includes(NEUTRAL)) say(`${name}: neutral row with nothing taken back on it`);
          if (tb > 0) st.backOther++;
        }
      }
      if (cents(a.head.replace('Ready to pay', '')) !== total) say(`head ${a.head}, cards come to ${total}`);
      if (!(tb > 0)) { if (a.screen === b.screen) st.same++; else say('nothing taken back and the page differs'); }
    } catch (e) { say('threw ' + String(e.message).split('\n')[0]); try { await unmount(); } catch {} }
  }
  none(bad);
  console.log(`on screen: ${cases.length} budgets, ${st.cards} card lines with the amounts of 0308d7e; ${st.withBack} with a take-back on them (one neutral row each, no category), ${st.backOther} beside one with none on them (as before); explanation shown on ${st.lineOn}, absent on ${st.lineOff} (${st.same} pages word for word as before); ${st.noCard} with no Ready to pay card`);
  assert.ok(st.withBack >= 20 && st.lineOn >= 20 && st.lineOff >= 60 && st.backOther >= 3, JSON.stringify(st));
});
