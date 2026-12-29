// QA helper (not a test): the independent tester's harness and budget generator for the payfund-fix change
// (met minimums not reserved; Payments to fund wording; Ready to pay after a take-back).
// Loads this tree's budget.js / features.js / views and, beside them, the same files of v1.75.10 (c80d263,
// by `git archive` into a temp dir, or from QA_PAYFUND_BASE=<dir holding budget/web/src>), draws views with
// Preact into a small fake DOM, and generates fictional budgets. Fictional data only.
// NEVER assert.equal / print fake-DOM nodes or whole budgets: compare numbers and short strings.
import 'fake-indexeddb/auto';
import { register } from 'node:module';
import assert from 'node:assert/strict';

globalThis.__APP_VERSION__ = 'test'; globalThis.__CHANGELOG__ = [];
globalThis.window = globalThis;
globalThis.addEventListener ||= () => {};
globalThis.removeEventListener ||= () => {};
globalThis.innerWidth = 412;
globalThis.location ||= { hash: '#/accounts' };
globalThis.dispatchEvent ||= () => {};
globalThis.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });
globalThis.requestAnimationFrame = f => setTimeout(f, 0); globalThis.cancelAnimationFrame = t => clearTimeout(t);
const si = globalThis.setInterval; globalThis.setInterval = (...a) => { const t = si(...a); t.unref?.(); return t; };
const st = globalThis.setTimeout; globalThis.setTimeout = (...a) => { const t = st(...a); t.unref?.(); return t; };

const platform = new URL('../src/platform.js', import.meta.url).href + '?real';
const preactUrl = import.meta.resolve('preact'), jsxUrl = import.meta.resolve('preact/jsx-runtime');
const stubs = {
  'platform.js': `export * from ${JSON.stringify(platform)};
    export const budgetId = () => 'main'; export const budgetDbName = () => 'budget-qa-payfund-test';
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

// ---- A tiny DOM, enough for Preact -------------------------------------------------------------------------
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
  closest() { return null; }
  get isConnected() { let n = this; while (n.parentNode) n = n.parentNode; return n === globalThis.document.body || n === root; }
  get textContent() { return this.data ?? this.childNodes.map(c => c.textContent).join(''); }
  get cls() { return this.className ?? this.attributes.class ?? ''; }
}
let hideMoney = false;
export const setHideMoney = v => { hideMoney = !!v; };
const doc = { addEventListener() {}, removeEventListener() {}, createElement: n => new Node(1, n), createElementNS: (_, n) => new Node(1, n), createTextNode: t => Object.assign(new Node(3, '#text'), { data: String(t) }), getElementById: () => null, documentElement: { style: { setProperty() {} }, classList: { contains: c => hideMoney && c === 'hide-money', add() {}, remove() {}, toggle() {} } } };
doc.body = new Node(1, 'body');
globalThis.document = doc;
export const root = new Node(1, 'div');
export const all = (n = root, out = []) => { out.push(n); for (const c of n.childNodes) all(c, out); return out; };
export const everywhere = () => [...all(root), ...all(doc.body)];
export const text = n => n.textContent.replace(/ /g, ' ').replace(/\s+/g, ' ').trim();
export const hasCls = (n, c) => (' ' + n.cls + ' ').includes(' ' + c + ' ');
export const within = (n, a) => { for (let x = n; x; x = x.parentNode) if (x === a) return true; return false; };
export const maybe = pred => everywhere().find(pred) || null;
export const screenText = () => text(root);
export const sheetText = () => text(doc.body);
// What stays readable with Hide balances on: the text with every .money element left out (app.css blurs them).
export const shownHidden = n => (n.data != null ? n.data : hasCls(n, 'money') ? '' : n.childNodes.map(shownHidden).join(''));

export const store = await import('../src/store.js');
export const B = await import('../src/budget.js');
export const F = await import('../src/features.js');
export const { h, render } = await import('preact');
export const { act } = await import('preact/test-utils');
export const Views = { ...(await import('../src/views/Accounts.jsx')), Budget: (await import('../src/views/Budget.jsx')).Budget, HELP: (await import('../src/views/help.jsx')).HELP };

export const toasts = [];
export const opened = [];
globalThis.__ui = { toast: m => toasts.push(m), open: x => opened.push(x), search() {} };
export const fire = (n, type, extra = {}) => { const k = Object.keys(n.listeners).find(x => x.toLowerCase() === type); assert.ok(k, `${n.localName} listens for ${type}`); return n.listeners[k].call(n, { type: k, target: n, currentTarget: n, preventDefault() {}, stopPropagation() {}, ...extra }); };
export const wait = ms => new Promise(r => st(r, ms));
export const click = async n => { await act(() => { Promise.resolve(fire(n, 'click')).catch(e => { throw e; }); }); await wait(30); await act(() => {}); };
export const tap = n => act(() => { fire(n, 'click'); });
export const show = async (View, data, props = {}) => { await act(() => render(null, root)); await act(() => render(h(View, { data, ...props }), root)); await act(() => {}); };
export const unmount = () => act(() => render(null, root));

// ---- v1.75.10 (c80d263) beside it ----------------------------------------------------------------------------
const { execSync } = await import('node:child_process');
const fs = await import('node:fs'), os = await import('node:os'), path = await import('node:path');
export let B0 = null, F0 = null, Views0 = null, noBase = false;
// The release compared with: v1.75.10 (c80d263) unless QA_PAYFUND_REF names another commit (4add68a = v1.75.11).
export const BASE_REF = /^[0-9a-f]{7,40}$/.test(process.env.QA_PAYFUND_REF || '') ? process.env.QA_PAYFUND_REF : 'c80d263';
try {
  let dir = process.env.QA_PAYFUND_BASE;
  if (!dir) {
    const web = path.dirname(path.dirname(new URL(import.meta.url).pathname));
    const top = execSync('git rev-parse --show-toplevel', { cwd: web, encoding: 'utf8' }).trim();
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-payfund-base-'));
    const d0 = dir;
    process.on('exit', () => { try { fs.rmSync(d0, { recursive: true, force: true }); } catch {} });
    execSync(`git archive ${BASE_REF} budget/web/src | tar -x -C "${dir}"`, { cwd: top, stdio: 'pipe', shell: '/bin/bash' });
    fs.symlinkSync(fs.realpathSync(path.join(web, 'node_modules')), path.join(dir, 'budget/web/node_modules'));
  }
  B0 = await import(path.join(dir, 'budget/web/src/budget.js'));
  F0 = await import(path.join(dir, 'budget/web/src/features.js'));
  Views0 = { ...(await import(path.join(dir, 'budget/web/src/views/Accounts.jsx'))) };
} catch (e) { noBase = `no copy of the baseline (git archive ${BASE_REF}): ` + String(e.message).split('\n')[0]; }

// ---- Months and small helpers --------------------------------------------------------------------------------
export const M = B.ym(), P1 = B.addMonths(M, -1), P2 = B.addMonths(M, -2), P3 = B.addMonths(M, -3), N = B.addMonths(M, 1), N2 = B.addMonths(M, 2);
export const T0 = M + '-28';
export const lastDay = m => { const [y, mo] = m.split('-').map(Number); return m + '-' + String(new Date(Date.UTC(y, mo, 0)).getUTCDate()).padStart(2, '0'); };
export const asg = (c, m, a) => ({ category_id: c, month: m, assigned: a, deleted: 0 });
export const sumAsg = (d, c, m) => d.months.filter(b => b.category_id === c && b.month === m && !b.deleted).reduce((t, b) => t + b.assigned, 0);
export const setAsg = (d, c, m, a) => ({ ...d, months: [...d.months.filter(b => !(b.category_id === c && b.month === m)), asg(c, m, a)] });
export const payRow = (d, Bx = B, m = M) => Bx.monthView(d, m).groups.flatMap(g => g.rows).find(r => r.id === 'pay') || null;
export const rta = (d, Bx = B, m = M) => Bx.monthView(d, m).ready_to_assign;
/** `d` with x funded into Card payoff as a Fund writes it. */
export const fundWith = (Fx, d, x) => setAsg(d, 'pay', M, sumAsg(d, 'pay', M) + Fx.payoffAssignFor(d, M, x));
/** `d` after taking x back as the Take back sheet writes it; { d, took }. */
export const takeBack = (Fx, d, x) => { const sh = Fx.payoffShift(d, M, -x, M); return sh.delta < 0 ? { d: setAsg(d, 'pay', M, sh.assigned), took: -sh.delta, sh } : { d, took: 0, sh }; };
/** Payments (transfers in) to a card dated in month m. */
export const paidTo = (d, id, m = M) => d.txs.filter(t => t.account_id === id && !t.deleted && t.transfer_id && t.amount > 0 && t.date.slice(0, 7) === m).reduce((s, t) => s + t.amount, 0);
export const cents = s => Math.round(parseFloat(String(s).replace(/[^0-9.-]/g, '')) * 100);
export const rng = seed => { let s = seed >>> 0; return () => { s |= 0; s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; };

let txn = 0;
export const mkPay = (card, amount, date, from = 'chk') => { const id = 'qp' + (++txn); const t = { date, category_id: null, payee: 'Transfer', transfer_id: id, deleted: 0 }; return [{ ...t, id: id + 'a', account_id: from, amount: -amount, created_at: 5e6 + txn }, { ...t, id: id + 'b', account_id: card, amount, created_at: 5e6 + txn }]; };
export const addPay = (d, card, amount, date) => ({ ...d, txs: [...d.txs, ...mkPay(card, amount, date)] });

/**
 * A generated budget and what was done to it. 2-5 cards (one may be off budget, one closed, some left out of the
 * debt plan), entered and estimated minimums, snowball / avalanche / your own order, three earlier months of
 * purchases, refunds, payments (also on the last day of last month) and month-end rolls (or none, or one left
 * out), then this month a run of steps as the screens write them: purchases, refunds, assignments, funding Card
 * payoff (also by a row's Fund amount and Fund all), take-backs (part or all), payments below / at / above the
 * minimum, "what it shows" or the whole balance, dated the 1st, mid-month, the 28th or the 1st of NEXT month, and
 * payments deleted or edited down again.
 * { d, info: { seed, steps: [..], lost: { card: cents its Ready to pay fell by in take-backs }, ... } }
 */
export function gen(seed, Bx = B, Fx = F) {
  const r = rng(seed * 2654435761 % 4294967296 + 17), int = (a, b) => a + Math.floor(r() * (b - a + 1)), pick = a => a[int(0, a.length - 1)], chance = p => r() < p;
  const money = (a, b) => (chance(0.5) ? int(a, b) * 100 : int(a * 100, b * 100));
  let n = 0;
  const tx = (acct, amount, date, cat, extra = {}) => ({ id: 'g' + seed + '_' + (++n), account_id: acct, amount, date, category_id: cat, payee: 'Demo Shop', created_at: n, deleted: 0, ...extra });
  const day = (m, a = 2, b = 27) => m + '-' + String(int(a, b)).padStart(2, '0');
  const NAMES = ['Visa Demo', 'Gold Demo', 'Store card', 'Demo Rewards', 'Travel Demo'];
  const nc = pick([2, 2, 3, 3, 3, 4, 4, 5]);
  const cards = NAMES.slice(0, nc).map((name, i) => ({ id: 'k' + i, name, type: 'credit', on_budget: 1, sort: i + 1 }));
  const offBudget = nc > 2 && chance(0.18) ? pick(cards) : null;
  if (offBudget) offBudget.on_budget = 0;
  const closedCard = nc > 2 && chance(0.15) ? pick(cards.filter(c => c !== offBudget)) : null;
  const accounts = [{ id: 'chk', name: 'Demo Checking', type: 'checking', on_budget: 1, sort: 0 }, ...cards];
  const groups = [{ id: 'g', name: 'Everyday', sort: 0 }, { id: 'd', name: 'Debt', sort: 1 }];
  const hasPayoff = !chance(0.04);
  const categories = [['groc', 'Groceries', 'g'], ['gas', 'Fuel', 'g'], ['misc', 'Misc', 'g'], ['pay', 'Card payoff', 'd']].map(([id, name, group_id], i) => ({ id, group_id, name, sort: i, target: 0, note: '' }));
  const cats = ['groc', 'gas', 'misc'];
  const rollOn = hasPayoff && !chance(0.12);
  const prefs = { ...(hasPayoff ? { payoff_category_id: 'pay' } : {}), roll_card_overspending: rollOn ? '1' : '0' };
  for (const c of cards) if (chance(0.7)) prefs['debt:' + c.id] = JSON.stringify({ ...(chance(0.8) ? { apr: pick([0, 9.9, 17.5, 21, 24.99, 29]) } : {}), ...(chance(0.7) ? { min: pick([1000, 2500, 3500, 5000, 10000, 15000, 25000, int(500, 20000)]) } : {}) });
  const excl = cards.filter(() => chance(0.14)).map(c => c.id);
  if (excl.length) prefs['debt:exclude'] = JSON.stringify(excl);
  const strategy = pick(['snowball', 'snowball', 'avalanche', 'avalanche', 'custom']);
  if (strategy === 'avalanche') prefs['debt:strategy'] = 'avalanche';
  if (strategy === 'custom') { prefs.roll_fund_by_plan = '0'; prefs.roll_fund_order = JSON.stringify(cards.filter(() => chance(0.75)).map(c => c.id).sort(() => r() - 0.5)); }
  const txs = [tx('chk', int(4000, 12000) * 100, P3 + '-01', null, { payee: 'Paycheck' })];
  let months = [];
  for (const c of cards) {
    if (c === closedCard) continue;
    const k = r();
    if (k < 0.45 && hasPayoff && c.on_budget) txs.push(tx(c.id, -money(80, 1500), P3 + '-02', 'pay', { payee: 'Starting balance' }));
    else if (k < 0.55) txs.push(tx(c.id, -money(80, 900), P3 + '-02', null, { payee: 'Starting balance' }));
  }
  for (const m of [P3, P2, P1]) {
    for (const cat of cats) if (chance(0.55)) months.push(asg(cat, m, money(20, 400)));
    for (const c of cards) {
      if (c === closedCard) continue;
      for (let i = int(0, 2); i > 0; i--) txs.push(tx(c.id, -money(5, 300), day(m), !c.on_budget || chance(0.07) ? null : pick(cats)));
      if (chance(0.08)) txs.push(tx(c.id, money(5, 60), day(m), c.on_budget ? pick(cats) : null, { payee: 'Demo Shop refund' }));
    }
    if (chance(0.3)) txs.push(tx('chk', -money(5, 150), day(m), pick(cats)));
    if (chance(0.5)) txs.push(tx('chk', int(500, 3000) * 100, m + '-15', null, { payee: 'Paycheck' }));
  }
  let d = { accounts, groups, categories, months, txs, scheduled: [], rules: [], prefs };
  const consolidate = x => { const by = {}; for (const b of x.months) by[b.category_id + '|' + b.month] = (by[b.category_id + '|' + b.month] || 0) + b.assigned; return { ...x, months: Object.entries(by).map(([k, a]) => { const [c, m] = k.split('|'); return asg(c, m, a); }) }; };
  d = consolidate(d);
  // Earlier payments: two months ago, last month, and on the very last day of last month.
  for (const c of cards) {
    if (c === closedCard) continue;
    if (chance(0.2)) d = addPay(d, c.id, money(10, 300), day(P2, 5, 25));
    if (chance(0.2)) d = addPay(d, c.id, money(10, 300), day(P1, 5, 25));
    if (chance(0.15)) d = addPay(d, c.id, money(10, 300), lastDay(P1));
  }
  let rollMode = 'off';
  if (rollOn) {
    rollMode = pick(['all', 'all', 'all', 'all', 'notP1', 'none']);
    const doRoll = (from, through) => { const { after } = Fx.planRoll(d, from, through, 'pay'); d = consolidate(after); };
    if (rollMode === 'all') doRoll(P3, P1);
    if (rollMode === 'notP1') doRoll(P3, P2);
    d = { ...d, prefs: { ...d.prefs, rolled_through: P1 } };
  }
  if (closedCard) d = { ...d, accounts: d.accounts.map(a => (a.id === closedCard.id ? { ...a, closed: 1 } : a)) };
  if (hasPayoff) { if (chance(0.2)) d = setAsg(d, 'pay', P2, sumAsg(d, 'pay', P2) + money(10, 300)); if (chance(0.3)) d = setAsg(d, 'pay', P1, sumAsg(d, 'pay', P1) + money(10, 500)); }
  // ---- This month, step by step ----
  const steps = [], lost = {}, live = cards.filter(c => c !== closedCard);
  const budgetCards = live.filter(c => c.on_budget);
  const payments = [];   // transfer ids made this month (to delete or edit down)
  for (const cat of cats) if (chance(0.6)) d = setAsg(d, cat, M, money(20, 600));
  const nSteps = int(3, 11);
  for (let i = 0; i < nSteps; i++) {
    const k = r();
    if (k < 0.2) {
      const c = pick(live), cat = !c.on_budget || chance(0.06) ? null : chance(0.1) && hasPayoff ? 'pay' : pick(cats);
      d = { ...d, txs: [...d.txs, tx(c.id, -money(5, 400), day(M, 1, 28), cat)] }; steps.push('buy');
    } else if (k < 0.24) {
      const c = pick(live);
      d = { ...d, txs: [...d.txs, tx(c.id, money(5, 80), day(M, 1, 28), c.on_budget ? pick(cats) : null, { payee: 'Demo Shop refund' })] }; steps.push('refund');
    } else if (k < 0.3) {
      const cat = pick(cats); d = setAsg(d, cat, M, Math.max(0, sumAsg(d, cat, M) + pick([1, 1, -1]) * money(10, 200))); steps.push('assign');
    } else if (k < 0.45 && hasPayoff) {
      // Fund: an amount of one's own, a row's Fund amount, or Fund all.
      const P = Fx.paymentsToFund(d, M, T0), can = P.lines.filter(l => l.fund > 0);
      const kk = r();
      const x = kk < 0.35 && can.length ? pick(can).fund : kk < 0.55 && P.fundAll > 0 ? P.fundAll : money(5, 600);
      d = fundWith(Fx, d, x); steps.push(kk < 0.35 && can.length ? 'fund-row' : kk < 0.55 && P.fundAll > 0 ? 'fund-all' : 'fund');
    } else if (k < 0.65 && hasPayoff) {
      const here = Fx.payoffTakeable(d, M, M).here;
      if (here > 0) {
        const x = chance(0.4) ? here : 1 + Math.floor(r() * here);
        const t = takeBack(Fx, d, x);
        if (t.took) { for (const c of t.sh.cards) lost[c.id] = (lost[c.id] || 0) + Math.max(0, c.before - c.after); d = t.d; steps.push(x === here ? 'take-all' : 'take'); }
      }
    } else if (k < 0.92) {
      const c = pick(live), dl = Bx.debtList(d).find(x => x.id === c.id), cov = Bx.coverageAll(d, M)[c.id];
      if (dl && dl.balance > 0) {
        const kk = r();
        const amt = Math.max(1, Math.min(dl.balance, kk < 0.15 ? dl.min : kk < 0.3 ? dl.min - 1 : kk < 0.45 ? dl.min + money(1, 300) : kk < 0.65 ? (cov?.ready || dl.min) : kk < 0.75 ? dl.balance : kk < 0.88 ? Math.max(1, Math.floor(r() * dl.min)) : money(1, 500)));
        const w = r(), date = w < 0.12 ? N + '-01' : w < 0.3 ? M + '-01' : w < 0.6 ? day(M, 2, 27) : M + '-28';
        const pay = mkPay(c.id, amt, date);
        d = { ...d, txs: [...d.txs, ...pay] };
        if (date.slice(0, 7) === M) payments.push(pay[0].transfer_id);
        steps.push(date.slice(0, 7) === N ? 'pay-next-month' : kk < 0.15 ? 'pay-min' : kk < 0.3 ? 'pay-below' : kk < 0.45 ? 'pay-above' : kk < 0.65 ? 'pay-shown' : kk < 0.75 ? 'pay-all' : 'pay-other');
      }
    } else if (payments.length) {
      const id = payments.splice(int(0, payments.length - 1), 1)[0];
      if (chance(0.5)) { d = { ...d, txs: d.txs.filter(t => t.transfer_id !== id) }; steps.push('pay-deleted'); }
      else { d = { ...d, txs: d.txs.map(t => (t.transfer_id === id ? { ...t, amount: Math.sign(t.amount) * Math.max(1, Math.floor(Math.abs(t.amount) * r())) } : t)) }; steps.push('pay-edited-down'); }
    }
  }
  return { d, info: { seed, nc, hasPayoff, rollOn, rollMode, strategy, byPlan: strategy !== 'custom', excl, offBudget: offBudget?.id || null, closed: closedCard?.id || null, steps, lost, budgetCards: budgetCards.map(c => c.id) } };
}

/** The situation of payfund-paid-min.test.mjs, in memory (the same writes, as assignments): the six states. */
export function situation(plan = {}) {
  const accounts = [
    { id: 'chk', name: 'Demo Checking', type: 'checking', on_budget: 1, sort: 0 },
    { id: 'visa', name: 'Visa Demo', type: 'credit', on_budget: 1, sort: 1 },
    { id: 'gold', name: 'Gold Demo', type: 'credit', on_budget: 1, sort: 2 },
    { id: 'store', name: 'Store card', type: 'credit', on_budget: 1, sort: 3 },
  ];
  const groups = [{ id: 'g', name: 'Everyday', sort: 0 }, { id: 'd', name: 'Debt', sort: 1 }];
  const categories = [['groc', 'Groceries', 'g'], ['gas', 'Fuel', 'g'], ['misc', 'Misc', 'g'], ['pay', 'Card payoff', 'd']].map(([id, name, group_id], i) => ({ id, group_id, name, sort: i, target: 0, note: '' }));
  let n = 0;
  const tx = (acct, amount, date, cat, extra = {}) => ({ id: 's' + (++n), account_id: acct, amount, date, category_id: cat, payee: 'Demo Shop', created_at: n, deleted: 0, ...extra });
  let d = { accounts, groups, categories, scheduled: [], rules: [], months: [asg('groc', M, 105000)],
    txs: [tx('chk', 600000, P2 + '-01', null, { payee: 'Paycheck' }), tx('store', -15000, P2 + '-02', 'pay', { payee: 'Starting balance' }), tx('gold', -195000, P1 + '-10', 'misc'), tx('visa', -105000, M + '-05', 'groc'), tx('visa', -85000, M + '-06', 'gas')],
    prefs: { payoff_category_id: 'pay', roll_card_overspending: '1', 'debt:gold': JSON.stringify({ min: 10000, apr: 28 }), ...plan } };
  const { after } = F.planRoll(d, P2, P1, 'pay');
  d = { ...after, prefs: { ...after.prefs, rolled_through: P1 } };
  const at = [d];
  const push = x => { at.push(x); return x; };
  d = push(takeBack(F, d, 105000).d);
  d = push(fundWith(F, d, 115000));
  d = push(addPay(d, 'gold', 105000, T0));
  d = push(takeBack(F, d, 105000).d);
  d = { ...d, txs: [...d.txs, tx('gold', -4000, T0, 'misc', { payee: 'Reconciliation adjustment', created_at: 9e6 })] };
  d = push(setAsg(d, 'misc', M, sumAsg(d, 'misc', M) + 4000));
  return at;
}
