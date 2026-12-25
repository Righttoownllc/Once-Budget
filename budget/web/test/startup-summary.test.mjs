// "While you were away" and toasts that get out of the way.
// Opening the app after several tap-to-pay purchases used to raise one toast per purchase (7 s each, over
// the + button, with no way to dismiss it). Now what the app did by itself is collected for a moment
// (src/startup-summary.js): one item is the ordinary toast, two or more are ONE dialog in the What's new
// style (views/Away.jsx) whose rows keep the toast's Undo and "+ Tip" / Choose. And every toast has a ✕,
// goes when a sheet opens or a text field is used, and only its buttons do anything (Toast.jsx).
// The collector runs on a fake clock; the views are Preact in a small fake DOM; logConfirmed is the real
// one with the real store (fake-indexeddb). Fictional data only (Demo Shop, Visa Demo, Demo Checking, Groceries).
// Run from budget/web:  node --test test/startup-summary.test.mjs
import 'fake-indexeddb/auto';
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

globalThis.__APP_VERSION__ = 'test'; globalThis.__CHANGELOG__ = [];
globalThis.window = globalThis;
// Window and document events, kept so the tests can send them (budget:modal, focusin, input).
const winL = new Map(), docL = new Map();
const on = map => (t, f) => { if (!map.has(t)) map.set(t, new Set()); map.get(t).add(f); };
const offL = map => (t, f) => map.get(t)?.delete(f);
const send = (map, type, extra = {}) => { for (const f of [...(map.get(type) || [])]) f({ type, ...extra }); };
globalThis.addEventListener = on(winL); globalThis.removeEventListener = offL(winL);
globalThis.dispatchEvent = e => send(winL, e.type);
globalThis.Event ||= class { constructor(type) { this.type = type; } };
globalThis.innerWidth = 412;
globalThis.location ||= { hash: '#/budget' };
globalThis.localStorage ||= { getItem: () => null, setItem: () => {}, removeItem: () => {} };
globalThis.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });
globalThis.requestAnimationFrame = f => setTimeout(f, 0); globalThis.cancelAnimationFrame = t => clearTimeout(t);
const si = globalThis.setInterval; globalThis.setInterval = (...a) => { const t = si(...a); t.unref?.(); return t; };
const st = globalThis.setTimeout; globalThis.setTimeout = (...a) => { const t = st(...a); t.unref?.(); return t; };

// The real platform.js with this test's database; main.jsx (the whole app) stubbed. Its useSheetFocus does
// what the real one does with focus (in on open, back on close) so the dialog's wiring can be seen.
const platform = new URL('../src/platform.js', import.meta.url).href + '?real';
const stubs = {
  'platform.js': `export * from ${JSON.stringify(platform)};
    export const budgetId = () => 'main'; export const budgetDbName = () => 'budget-startup-summary-test';
    export const isLocal = () => true; export const isNative = false; export const haptic = () => {};
    export const listCaptures = async () => []; export const finishCapture = async () => {}; export const captureBudget = () => 'main';
    export const apiFetch = async () => { throw new Error('offline'); }; export const webServerBudget = () => null;`,
  'main.jsx': `import { useEffect } from ${JSON.stringify(import.meta.resolve('preact/hooks'))};
    const T = globalThis.__t;
    export const useModal = onClose => { useEffect(() => { T.modals.push(onClose); return () => { T.modals.splice(T.modals.indexOf(onClose), 1); }; }, []); };
    export const useSheetFocus = ref => { useEffect(() => { const before = document.activeElement; T.focusRef = ref.current; ref.current?.focus(); return () => { before?.focus(); }; }, []); };
    export const confirmUndo = async label => { T.asked.push(label); return T.answer; };
    export const nav = () => {}; export const useUI = () => ({ toast() {}, open() {} });`,
};
const T = globalThis.__t = { modals: [], asked: [], answer: true, focusRef: null };
const esbuild = new URL('../node_modules/esbuild/lib/main.js', import.meta.url).href;
register('data:text/javascript,' + encodeURIComponent(`const stubs = ${JSON.stringify(stubs)};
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
}`));

// ---- A tiny DOM, enough for Preact -----------------------------------------------------------------------
class Node {
  constructor(type, name) { this.nodeType = type; this.localName = this.nodeName = name; this.childNodes = []; this.parentNode = null; this.attributes = {}; this.style = {}; this.listeners = {}; }
  get firstChild() { return this.childNodes[0] || null; }
  get nextSibling() { const s = this.parentNode?.childNodes; return s ? s[s.indexOf(this) + 1] || null : null; }
  insertBefore(n, ref) { n.parentNode?.removeChild(n); const i = ref ? this.childNodes.indexOf(ref) : -1; i < 0 ? this.childNodes.push(n) : this.childNodes.splice(i, 0, n); n.parentNode = this; return n; }
  appendChild(n) { return this.insertBefore(n, null); }
  removeChild(n) { this.childNodes.splice(this.childNodes.indexOf(n), 1); n.parentNode = null; return n; }
  remove() { this.parentNode?.removeChild(this); }
  contains(n) { for (let x = n; x; x = x.parentNode) if (x === this) return true; return false; }
  setAttribute(k, v) { this.attributes[k] = String(v); }
  getAttribute(k) { return this.attributes[k] ?? null; }
  removeAttribute(k) { delete this.attributes[k]; }
  addEventListener(t, f) { this.listeners[t] = f; }
  removeEventListener(t) { delete this.listeners[t]; }
  focus() { globalThis.document.activeElement = this; }
  get textContent() { return this.data ?? this.childNodes.map(c => c.textContent).join(''); }
  get cls() { return this.className ?? this.attributes.class ?? ''; }
}
const doc = { hidden: false, activeElement: null, addEventListener: on(docL), removeEventListener: offL(docL), createElement: n => new Node(1, n), createElementNS: (_, n) => new Node(1, n), createTextNode: t => Object.assign(new Node(3, '#text'), { data: String(t) }), getElementById: () => null, documentElement: { style: { setProperty() {} }, classList: { contains: () => false, add() {}, remove() {}, toggle() {} } } };
doc.body = new Node(1, 'body');
globalThis.document = doc;
const root = new Node(1, 'div');
const all = (n = root, out = []) => { out.push(n); for (const c of n.childNodes) all(c, out); return out; };
const text = n => n.textContent.replace(/ /g, ' ').replace(/\s+/g, ' ').trim();
const hasCls = (n, c) => (' ' + n.cls + ' ').includes(' ' + c + ' ');
const within = (n, a) => { for (let x = n; x; x = x.parentNode) if (x === a) return true; return false; };
const maybe = pred => all().find(pred) || null;
const find = (pred, label) => { const n = maybe(pred); assert.ok(n, 'found: ' + label); return n; };
const btn = (label, scope) => maybe(n => n.localName === 'button' && (!scope || within(n, scope)) && (text(n) === label || n.attributes['aria-label'] === label));
const button = (label, scope) => { const b = btn(label, scope); assert.ok(b, `button "${label}"`); return b; };
const same = (a, b, msg) => assert.ok(a === b, `${msg}: got ${typeof a === 'object' ? '(object)' : JSON.stringify(a)}, expected ${typeof b === 'object' ? '(object)' : JSON.stringify(b)}`);   // never assert.equal on fake-DOM nodes (they print cyclically)
const ok = (x, msg) => assert.ok(!!x, msg);
const rows = () => all().filter(n => n.localName === 'li');
const rowOf = word => { const r = rows().find(n => text(n).includes(word)); assert.ok(r, 'row with ' + word); return r; };
/** Every "$…" on screen sits inside an element with class "money" (what Hide balances blurs). */
const unmasked = () => all().filter(n => n.nodeType === 3 && /\$\d/.test(n.data) && !(() => { for (let x = n.parentNode; x; x = x.parentNode) if (hasCls(x, 'money')) return true; return false; })()).map(n => n.data);

const store = await import('../src/store.js');
const B = await import('../src/budget.js');
const C = await import('../src/captures.js');
const { h, render } = await import('preact');
const { act } = await import('preact/test-utils');
const { createSummary, SETTLE, MAX_WAIT, WINDOW, GAP } = await import('../src/startup-summary.js');
const { Away, AWAY_TITLE } = await import('../src/views/Away.jsx');
const { Toast, isTextField } = await import('../src/Toast.jsx');
const src = f => readFileSync(new URL('../src/' + f, import.meta.url), 'utf8');

const fire = (n, type, extra = {}) => { const k = Object.keys(n.listeners).find(x => x.toLowerCase() === type); assert.ok(k, `${n.localName} listens for ${type}`); return n.listeners[k].call(n, { type: k, target: n, currentTarget: n, preventDefault() {}, stopPropagation() {}, ...extra }); };
const wait = ms => new Promise(r => st(r, ms));
const click = async n => { await act(() => { Promise.resolve(fire(n, 'click')).catch(e => { throw e; }); }); await wait(40); await act(() => {}); };
const draw = vnode => act(() => render(vnode, root));

// ---- A clock the tests move by hand, and a host like App's (main.jsx) ----------------------------------------
function rig() {
  let now = 1_000_000, id = 0;
  const timers = new Map();
  const clock = {
    now: () => now,
    setTimer: (f, ms) => { timers.set(++id, { f, at: now + ms }); return id; },
    clearTimer: t => timers.delete(t),
    tick(ms) {
      const end = now + ms;
      for (;;) {
        const next = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        timers.delete(next[0]); now = next[1].at; next[1].f();
      }
      now = end;
    },
  };
  const S = createSummary(clock);
  const r = { S, clock, toasts: [], shown: [], dialog: null, blocked: false, showing: null, hidden: 0 };
  S.setHost({
    blocked: () => r.blocked,
    toast: it => { r.toasts.push(it.msg); r.showing = it.key; },
    showing: it => r.showing === it.key,
    hide: () => { r.hidden++; r.showing = null; },
    show: l => { r.dialog = l; r.shown.push(l.map(i => i.msg).join(' | ')); },
  });
  // App's showToast: `auto` goes to the collector; anything else, and anything it declines, is a toast now.
  r.toast = (msg, opts = {}) => { if (opts.auto && S.collect({ ...opts.auto, msg, opts })) return; r.toasts.push(msg); };
  r.close = () => { S.closed(); r.dialog = null; };
  return r;
}
const purchase = (n, extra = {}) => [`Logged $${n}.00 at Demo Shop · Groceries now $${100 - n}.00`, { undo: async () => {}, action: { label: '+ Tip', fn: () => {} }, auto: { id: 'cap:' + n, kind: 'purchase', when: 5000 + n, amount: `$${n}.00`, payee: 'Demo Shop', category: 'Groceries', available: `$${100 - n}.00`, ...extra } }];

// ---- The collector --------------------------------------------------------------------------------------------
test('nothing collected: nothing shown; one item: the ordinary toast after the settling time, no dialog', () => {
  const r = rig();
  r.clock.tick(60000);
  same(r.toasts.length + r.shown.length, 0, 'nothing by itself');
  r.toast(...purchase(12));
  same(r.toasts.length, 0, 'held while more may be coming');
  r.clock.tick(SETTLE - 1);
  same(r.toasts.length, 0, 'still held just before the settling time');
  r.clock.tick(1);
  same(r.toasts.join('|'), 'Logged $12.00 at Demo Shop · Groceries now $88.00', 'then the same toast as before');
  same(r.shown.length, 0, 'no dialog for one item');
});

test('five purchases at open: one dialog with five rows, newest first, and no toast at all', () => {
  const r = rig();
  for (const n of [3, 1, 5, 2, 4]) { r.toast(...purchase(n)); r.clock.tick(150); }
  same(r.toasts.length, 0, 'no toast while they arrive');
  r.clock.tick(SETTLE);
  same(r.shown.length, 1, 'one dialog');
  same(r.dialog.map(i => i.amount).join(' '), '$5.00 $4.00 $3.00 $2.00 $1.00', 'newest (latest postedAt) first');
  r.clock.tick(60000);
  same(r.toasts.length, 0, 'and never a toast chain');
  same(r.shown.length, 1, 'shown once');
});

test('the same ids are never shown twice: while waiting, while open, after it closed', () => {
  const r = rig();
  r.toast(...purchase(1)); r.toast(...purchase(2)); r.toast(...purchase(1));
  same(r.S.waiting(), 2, 'a repeat while waiting is dropped');
  r.clock.tick(SETTLE);
  same(r.dialog.length, 2, 'two rows');
  r.toast(...purchase(2));
  same(r.dialog.length, 2, 'a repeat while open adds no row');
  r.close();
  r.toast(...purchase(1)); r.toast(...purchase(2));
  r.clock.tick(60000);
  same(r.shown.length, 1, 'never reopened for the same items');
  same(r.toasts.length, 0, 'nor toasted');
});

test('a long stream is shown after MAX_WAIT at the latest; what arrives while the dialog is open becomes a row', () => {
  const r = rig();
  for (let n = 1; n <= 9; n++) { r.toast(...purchase(n)); r.clock.tick(1000); }   // one a second: never 2 s of quiet
  same(r.shown.length >= 1, true, 'shown without waiting for the stream to end');
  same(r.dialog.length, 9, 'later ones were added to the open dialog');
  same(r.toasts.length, 0, 'no toasts');
  ok(MAX_WAIT >= SETTLE, 'the cap is not shorter than the settling time');
  const q = rig();
  q.toast(...purchase(1)); q.clock.tick(1500); q.toast(...purchase(2)); q.clock.tick(1500); q.toast(...purchase(3)); q.clock.tick(1500); q.toast(...purchase(4)); q.clock.tick(1499);
  same(q.shown.length, 0, 'not before MAX_WAIT');
  q.clock.tick(1);
  same(q.shown.length, 1, 'at MAX_WAIT after the first item');
});

test('waits behind What\'s new, the first run and open sheets; shown shortly after they close', () => {
  const r = rig();
  r.blocked = true;   // What's new (or onboarding, a capture sheet, Quick add) is up
  r.toast(...purchase(1)); r.toast(...purchase(2));
  r.clock.tick(60000);
  same(r.shown.length + r.toasts.length, 0, 'nothing on top of it');
  r.S.poke(); r.clock.tick(GAP);
  same(r.shown.length, 0, 'a poke while still blocked changes nothing');
  r.blocked = false;
  r.S.poke();
  same(r.shown.length, 0, 'not in the same instant the sheet closes');
  r.clock.tick(GAP);
  same(r.shown.length, 1, 'queued, then shown');
  // One item that waited behind a sheet is still just a toast.
  const q = rig(); q.blocked = true;
  q.toast(...purchase(7)); q.clock.tick(30000);
  same(q.toasts.length, 0, 'held');
  q.blocked = false; q.S.poke(); q.clock.tick(GAP);
  same(q.toasts.length, 1, 'toast once the sheet is gone');
  same(q.shown.length, 0, 'no dialog');
});

test('status messages and toasts for something the user just tapped are never collected', () => {
  const r = rig();
  r.toast('Synced ✓', { plain: true });
  r.toast('Rule added');
  r.toast('Moved $5.00 to Groceries', { undo: async () => {} });
  same(r.toasts.join('|'), 'Synced ✓|Rule added|Moved $5.00 to Groceries', 'shown at once, as before');
  same(r.S.waiting(), 0, 'nothing held');
  r.clock.tick(60000);
  same(r.shown.length, 0, 'and no dialog');
  // With purchases waiting they still pass straight through and are not listed.
  r.toast(...purchase(1)); r.toast(...purchase(2)); r.toast('Synced ✓', { plain: true });
  same(r.toasts.length, 4, 'the status toast is shown');
  r.clock.tick(SETTLE);
  same(r.dialog.length, 2, 'only the two purchases are listed');
  // The call sites: pull-to-sync passes no `auto`.
  ok(!/auto:/.test(src('pullsync.js')), 'pullsync.js never marks its toast automatic');
});

test('milestones and badges: a toast at once after a tap; collected in the first seconds after opening or coming back', () => {
  const win = (msg, lines) => [msg, { plain: true, win: true, auto: { kind: 'win', live: true, ...(lines ? { lines } : {}) } }];
  const r = rig();
  r.toast(...win('🎯 Groceries reached its target of $100.00'));
  same(r.toasts.length, 1, 'outside the window: straight away (the user did something)');
  r.S.arm();
  r.clock.tick(WINDOW - 1);
  r.toast(...win('🏅 Badge earned: 🛡️ Clean finish'));
  same(r.toasts.length, 1, 'inside the window: held');
  r.clock.tick(SETTLE);
  same(r.toasts.length, 2, 'alone, it is a toast');
  // Roll + scheduled + badge at open: one dialog.
  const q = rig(); q.S.arm();
  q.toast('Rolled $25.00 of card overspending into Card payoff', { plain: true, auto: { kind: 'roll' } });
  q.toast('3 scheduled transactions posted', { auto: { kind: 'scheduled' } });
  q.clock.tick(1600);   // badges are checked 1.5 s after the data settles
  q.toast(...win('🏅 2 badges earned: 🛡️ 🌱', ['🏅 Badge earned: 🛡️ Clean finish', '🏅 Badge earned: 🌱 First month']));
  q.clock.tick(SETTLE);
  same(q.toasts.length, 0, 'no toasts');
  same(q.dialog.map(i => i.kind).sort().join(' '), 'roll scheduled win', 'all three in one dialog');
  // A badge that arrives while the dialog is open is a row, not a toast over it.
  q.toast(...win('🎉 Every dollar has a job'));
  same(q.dialog.length, 4, 'added');
  same(q.toasts.length, 0, 'still no toast');
});

test('worst case for automatic toasts: one; a second automatic item while it shows turns both into the dialog', () => {
  const r = rig();
  r.toast(...purchase(1)); r.clock.tick(SETTLE);
  same(r.toasts.length, 1, 'one purchase: its toast');
  r.clock.tick(3000);   // the toast is still up (7 s)
  r.toast('🏅 Badge earned: 🛡️ Clean finish', { plain: true, win: true, auto: { kind: 'win', live: true } });
  same(r.toasts.length, 1, 'held, not a second toast');
  r.clock.tick(SETTLE);
  same(r.hidden, 1, 'the toast is taken down');
  same(r.dialog.length, 2, 'and both are in the dialog');
  // Once the toast is gone (timed out, ✕, or its button used) a later item stands alone.
  const q = rig();
  q.toast(...purchase(1)); q.clock.tick(SETTLE); q.showing = null;
  q.toast(...purchase(2)); q.clock.tick(SETTLE);
  same(q.toasts.length, 2, 'a toast each');
  same(q.shown.length, 0, 'no dialog');
});

test('without a host (tests, a page still loading) nothing is swallowed', () => {
  const S = createSummary();
  same(S.collect({ id: 'cap:1', kind: 'purchase', msg: 'x', opts: {} }), false, 'the caller toasts');
});

test('purchases confirmed one at a time while the app is in the background: held, shown on return (one: a toast; more: the dialog)', () => {
  // The host is blocked while document.hidden (main.jsx); coming back arms and pokes.
  let r = rig();
  r.blocked = true;
  r.toast(...purchase(1)); r.clock.tick(60000);
  r.toast(...purchase(2)); r.clock.tick(120000);
  r.toast(...purchase(3)); r.clock.tick(300000);
  same(r.toasts.length + r.shown.length, 0, 'nothing is shown (and so nothing expires) while nobody is looking');
  same(r.S.waiting(), 3, 'all three wait');
  r.blocked = false; r.S.arm(); r.S.poke();
  r.clock.tick(GAP);
  same(r.shown.length, 1, 'one dialog on return');
  same(r.dialog.length, 3, 'with the three purchases');
  same(r.toasts.length, 0, 'and no toast');
  // One only: its toast appears on return, not minutes earlier to nobody.
  r = rig();
  r.blocked = true;
  r.toast(...purchase(4)); r.clock.tick(600000);
  same(r.toasts.length, 0, 'not toasted in the background');
  r.blocked = false; r.S.arm(); r.S.poke();
  r.clock.tick(GAP - 1);
  same(r.toasts.length, 0, 'a moment after coming back');
  r.clock.tick(1);
  same(r.toasts.join(), purchase(4)[0], 'the ordinary toast, when it can be seen');
  same(r.shown.length, 0, 'no dialog for one');
});

test('a text field has focus: the dialog waits for it to let go (it would take the focus and the typing)', () => {
  const r = rig();
  r.blocked = true;                                  // main.jsx: isTextField(document.activeElement)
  r.toast(...purchase(1)); r.toast(...purchase(2));
  r.clock.tick(MAX_WAIT * 3);
  same(r.shown.length, 0, 'not while typing');
  r.S.poke(); r.clock.tick(GAP);                    // focus moved to another field: still blocked
  same(r.shown.length, 0, 'nor while the next field has focus');
  r.blocked = false; r.S.poke();                    // focusout, nothing else focused
  r.clock.tick(GAP - 1);
  same(r.shown.length, 0, 'the usual gap first');
  r.clock.tick(1);
  same(r.shown.length, 1, 'then the dialog');
  same(r.dialog.length, 2, 'with both');
});

// ---- The real logConfirmed into the dialog ----------------------------------------------------------------------
const M = B.ym();
const data0 = () => ({
  accounts: [{ id: 'chk', name: 'Demo Checking', type: 'checking', on_budget: 1, sort: 0 }, { id: 'visa', name: 'Visa Demo', type: 'credit', on_budget: 1, sort: 1 }],
  groups: [{ id: 'g', name: 'Everyday', sort: 0 }],
  categories: [{ id: 'groc', group_id: 'g', name: 'Groceries', sort: 0, target: 0, note: '' }],
  months: [{ category_id: 'groc', month: M, assigned: 10000, deleted: 0 }],
  txs: [{ id: 't0', account_id: 'chk', amount: 50000, date: M + '-01', category_id: null, payee: 'Paycheck', created_at: 1 }],
  scheduled: [], rules: [], prefs: { 'card:1234': 'visa' },
});
const cap = (n, extra = {}) => ({ id: 'c' + n, amount: n * 100, merchant: 'Demo Shop', card: 'Visa Demo', last4: '1234', postedAt: Date.now() - (10 - n) * 60000, confirm: 'groc', ...extra });
const liveTx = async id => { const t = await store.db.transactions.get(id); return t && !t.deleted ? t : null; };
// The budget as App would hand it to the dialog: `d` plus the purchases logged from tap to pay, as stored now.
const withLive = async d => ({ ...d, txs: d.txs.concat((await store.db.transactions.toArray()).filter(t => !t.deleted && t.id.startsWith('cap-'))) });
const nowLine = () => { const n = maybe(x => hasCls(x, 'awaynow')); return n ? text(n) : ''; };

test('five tap-to-pay purchases confirmed while the app was closed: one dialog, five rows; Undo and + Tip per row', async () => {
  const r = rig(), opened = [], d = data0();
  const caps = [1, 2, 3, 4, 5].map(n => cap(n));
  await C.logConfirmed(d, caps, r.toast, tx => opened.push(tx.id), () => {});
  for (const c of caps) ok(await liveTx('cap-' + c.id), 'written as before: cap-' + c.id);
  same(r.toasts.length, 0, 'no toast per purchase');
  r.clock.tick(SETTLE);
  same(r.shown.length, 1, 'one dialog');
  // A second pass over the same list (the list changed, the page drew again) adds nothing.
  await C.logConfirmed(d, caps, r.toast, () => {}, () => {});
  r.clock.tick(SETTLE);
  same(r.dialog.length, 5, 'still five');
  same(r.toasts.length, 0, 'still no toast');

  let closed = 0;
  const outside = new Node(1, 'button'); doc.activeElement = outside;
  const ui = async (extra = {}) => h(Away, { items: r.dialog, data: await withLive(d), onClose: () => { closed++; }, covered: false, capWaiting: () => true, onGo: () => {}, ...extra });
  await draw(await ui());
  const sheet = find(n => n.attributes.role === 'dialog', 'the dialog');
  same(sheet.attributes['aria-modal'], 'true', 'aria-modal');
  const title = find(n => n.attributes.id === sheet.attributes['aria-labelledby'], 'the heading it is labelled by');
  same(text(title), AWAY_TITLE, 'heading');
  same(title.attributes.role, 'heading', 'a heading for screen readers');
  ok(hasCls(sheet, 'sheet') && hasCls(sheet, 'fitbody') && hasCls(sheet.parentNode, 'scrim'), "the What's new sheet's classes");
  ok(T.focusRef === sheet && doc.activeElement === sheet, 'focus moves into the dialog');
  same(T.modals.length, 1, 'Back closes it (useModal)');
  same(rows().length, 5, 'five rows');
  ok(rows().every(li => li.parentNode.localName === 'ul'), 'a real list');
  same(text(rows()[0]), '$5.00 at Demo Shop · GroceriesUndo+ Tip', 'newest first: amount (no minus sign), payee, category; no "now" figure on a row');
  same(text(rows()[4]), '$1.00 at Demo Shop · GroceriesUndo+ Tip', 'oldest last');
  ok(!rows().some(li => /now/.test(text(li))), 'no row carries a "now" figure');
  same(nowLine(), 'Groceries now $85.00', 'one line for the category: its Available now ($100 less all five), from monthView at render');
  ok(within(find(x => hasCls(x, 'awaynow'), 'the line'), find(x => x.attributes.id === 'away-purchase', 'group heading').parentNode), 'under the "Logged from tap to pay" group');
  ok(!hasCls(find(x => hasCls(x, 'awaynow'), 'the line').childNodes[0].childNodes.find(c => c.localName === 'b'), 'neg'), 'not red while there is money left');
  same(unmasked().join('|'), '', 'every amount is in a .money span (Hide balances)');
  ok(all().filter(n => n.localName === 'button').every(b => !/\$/.test(b.attributes['aria-label'] || '')), 'no amount in a button name');

  // Undo on one row: asks first, removes that transaction only, marks the row; the others keep their buttons.
  const r3 = rowOf('$3.00');
  T.answer = false;
  await click(button('Undo', r3));
  ok(await liveTx('cap-c3'), '"Keep it": nothing removed');
  ok(btn('Undo', r3), 'and the row keeps its Undo');
  T.answer = true;
  await click(button('Undo', r3));
  same(T.asked[T.asked.length - 1], 'Logged $3.00 at Demo Shop · Groceries', 'asks with what the row says (no "now" figure)');
  same(await liveTx('cap-c3'), null, 'that purchase is removed');
  for (const n of [1, 2, 4, 5]) ok(await liveTx('cap-c' + n), `cap-c${n} untouched`);
  same(text(rowOf('$3.00')), '$3.00 at Demo Shop · GroceriesUndone', 'the row says so and has no buttons');
  await draw(await ui());   // App draws again when the data has reloaded
  same(nowLine(), 'Groceries now $88.00', 'the category line follows the Undo');
  same(text(rowOf('$3.00')), '$3.00 at Demo Shop · GroceriesUndone', 'the undone row still says what it was');
  ok(hasCls(rowOf('$3.00'), 'gone'), 'and is struck through');
  ok(btn('Undo', rowOf('$4.00')) && btn('+ Tip', rowOf('$4.00')), 'other rows stay usable');

  // + Tip: what the toast's button did (opens that transaction's sheet), and it can be used again.
  await click(button('+ Tip', rowOf('$4.00')));
  await click(button('+ Tip', rowOf('$4.00')));
  same(opened.join(' '), 'cap-c4 cap-c4', 'opens the sheet for that row');
  // While that sheet is on top, the dialog is inert.
  await draw(await ui({ covered: true }));
  ok(find(n => hasCls(n, 'scrim'), 'scrim').attributes.inert != null || find(n => hasCls(n, 'scrim'), 'scrim').inert === true, 'inert under the sheet');
  // A tip added in that sheet: the row re-reads its transaction, and the category line moves with it.
  await store.put('transactions', { ...(await liveTx('cap-c4')), amount: -475 });
  await draw(await ui());
  same(text(rowOf('$4.75')), '$4.75 at Demo Shop · GroceriesUndo+ Tip', 'the row shows the amount with the tip');
  same(nowLine(), 'Groceries now $87.25', 'and so does Available');
  // A toast raised meanwhile ("Updated…") is drawn in the dialog above OK, not over the rows.
  await draw(await ui({ notice: h(Toast, { toast: { id: 9, msg: 'Updated: Demo Shop $4.75', undo: async () => {} }, inline: true, onClose: () => {}, onUndo: () => {} }) }));
  const inl = find(x => hasCls(x, 'toast'), 'the toast');
  ok(hasCls(inl, 'inline') && inl.parentNode === sheet, 'inside the sheet, in its flow');
  const kids = sheet.childNodes;
  ok(kids.indexOf(inl) > kids.indexOf(find(x => hasCls(x, 'grow'), 'list')) && kids.indexOf(inl) < kids.indexOf(button('OK')), 'between the list and OK');
  await draw(await ui());
  // A purchase deleted in that sheet: the row says Undone by itself, with no buttons left to reopen it.
  await store.remove('transactions', 'cap-c5');
  await draw(await ui());
  ok(text(rowOf('$5.00')).endsWith('Undone') && hasCls(rowOf('$5.00'), 'gone'), 'marked Undone from the live data');
  ok(!btn('+ Tip', rowOf('$5.00')) && !btn('Undo', rowOf('$5.00')), 'no buttons on it');
  same(opened.length, 2, 'nothing opened');
  same(nowLine(), 'Groceries now $92.25', 'Available counts what is left: $100 - 1 - 2 - 4.75');
  // Overspent: the figure is red, as elsewhere.
  await draw(await ui({ data: { ...(await withLive(d)), months: [{ category_id: 'groc', month: M, assigned: 500, deleted: 0 }] } }));
  same(nowLine(), 'Groceries now -$2.75', 'negative Available');
  ok(hasCls(find(x => hasCls(x, 'awaynow'), 'line').childNodes[0].childNodes.find(c => c.localName === 'b'), 'neg') , 'in the negative colour');
  same(unmasked().join('|'), '', 'the line\'s amount is in a .money span too');
  // A row added while the dialog is open, before the data has it: not "Undone" (it was never seen and lost).
  const early = { key: 'cap:zz', kind: 'purchase', txId: 'cap-zz', cents: 900, amount: '-$9.00', payee: 'Demo Cafe', category: 'Groceries', categoryId: 'groc', msg: 'x', opts: { undo: async () => {} } };
  await draw(await ui({ items: [early, ...r.dialog] }));
  same(text(rowOf('Demo Cafe')), '$9.00 at Demo Cafe · GroceriesUndo', 'shown from what was logged, usable');
  await draw(await ui());

  // Escape and OK close it; focus goes back.
  fire(sheet, 'keydown', { key: 'Escape' });
  same(closed, 1, 'Escape closes');
  fire(sheet, 'keydown', { key: 'a' });
  same(closed, 1, 'other keys do not');
  await click(button('OK'));
  same(closed, 2, 'OK closes');
  await draw(null);
  ok(doc.activeElement === outside, 'focus returns to where it was');
  same(T.modals.length, 0, 'and Back is released');
});

test('a card not learned yet: a "New cards" row with Choose; other kinds in their groups with the History link', async () => {
  const r = rig(), chosen = [], went = [], d = data0();
  await C.logConfirmed(d, [cap(6, { last4: '9999' }), cap(7)], r.toast, () => {}, c => chosen.push(c.id));
  same(await liveTx('cap-c6'), null, 'not logged to a guessed account');
  r.toast('Rolled $25.00 of card overspending into Card payoff', { plain: true, auto: { kind: 'roll' } });
  r.toast('2 scheduled transactions posted', { auto: { kind: 'scheduled' } });
  r.toast('🏅 2 badges earned: 🛡️ 🌱', { plain: true, win: true, auto: { kind: 'win', live: true, lines: ['🏅 Badge earned: 🛡️ Clean finish', '🏅 Badge earned: 🌱 First month'] } });
  r.clock.tick(SETTLE);
  same(r.toasts.length, 0, 'no toasts');
  let waiting = true;
  await draw(h(Away, { items: r.dialog, data: await withLive(d), onClose: () => {}, covered: false, capWaiting: () => waiting, onGo: hsh => went.push(hsh) }));
  same(text(rowOf('$7.00')), '$7.00 at Demo Shop · GroceriesUndo+ Tip', 'the logged purchase next to the new-card one');
  const heads = all().filter(n => hasCls(n, 'eyebrow')).map(text);
  same(heads.join(' | '), 'Logged from tap to pay | New cards | Scheduled | Card overspending | Milestones and badges', 'groups, in order');
  for (const u of all().filter(n => n.localName === 'ul')) ok(all().some(n => n.attributes.id === u.attributes['aria-labelledby']), 'each list is named by its group heading');
  const card = rowOf('New card');
  same(text(card), 'New card ••9999: choose its account to log -$6.00 at Demo ShopChoose', 'the new-card row');
  await click(button('Choose', card));
  same(chosen.join(' '), 'c6', 'Choose opens that purchase');
  waiting = false;   // logged from the sheet it opened
  await click(button('Choose', rowOf('New card')));
  same(chosen.length, 1, 'not opened a second time once it is logged');
  ok(text(rowOf('New card')).endsWith('Logged'), 'the row says Logged');
  same(text(rowOf('Rolled')), 'Rolled $25.00 of card overspending into Card payoff', 'roll row: amount and category');
  same(text(rowOf('scheduled')), '2 scheduled transactions postedSee them in History', 'scheduled row with its link');
  await click(button('See them in History'));
  same(went.join(' '), '#/history', 'the link goes to History, where each posted one is listed');
  same(text(rowOf('Clean finish')), '🏅 Badge earned: 🛡️ Clean finish🏅 Badge earned: 🌱 First month', 'each badge on its own line');
  same(unmasked().join('|'), '', 'amounts masked by Hide balances in every row');
  await draw(null);
});

test('the call sites mark what the app does by itself, and only that', () => {
  const b = src('views/Budget.jsx'), c = src('captures.js'), f = src('fun.js'), a = src('achievements.js');
  assert.match(b, /Rolled \$\{fmt\(r\.rolled\)\} of card overspending into [^\n]*\{ plain: true, auto: \{ kind: 'roll' \} \}/);
  assert.match(b, /scheduled transaction\$\{n === 1 \? '' : 's'\} posted`, \{ auto: \{ kind: 'scheduled' \} \}/);
  same((b.match(/auto: \{/g) || []).length, 2, 'no other Budget toast is collected');
  assert.match(c, /auto: \{ id: 'cap:' \+ cap\.id, kind: 'purchase'/);
  assert.match(c, /auto: \{ id: 'card:' \+ cap\.id, kind: 'card'/);
  assert.match(f, /auto: \{ kind: 'win', live: true, lines: wins\.map\(x => x\.msg\) \}/);
  same((a.match(/auto: \{ kind: 'win', live: true/g) || []).length, 2, 'both badge toasts');
  for (const file of ['views/Accounts.jsx', 'views/QuickAdd.jsx', 'views/Settings.jsx', 'views/Cover.jsx', 'views/TakeBack.jsx', 'pullsync.js'])
    ok(!/auto: \{ (id|kind)/.test(src(file)), file + ': toasts for taps are not collected');
});

test('App: collected first, queued behind onboarding, What\'s new, the menu and sheets; the dialog sits under sheets it opens', () => {
  const m = src('main.jsx');
  assert.match(m, /const showToast = \(msg, opts = \{\}\) => \{ if \(opts\.auto && collect\(\{ \.\.\.opts\.auto, msg, opts \}\)\) return; rawToast\(msg, opts\); \};/);
  assert.match(m, /awayBlock\.current = !data \|\| !obReady \|\| showOb \|\| !!sheet \|\| !!whatsNew \|\| menu \|\| !!launchCap;/);
  assert.match(m, /blocked: \(\) => awayBlock\.current \|\| modalStack\.length > 0 \|\| document\.hidden \|\| isTextField\(document\.activeElement\),/, 'and any other sheet or dialog (useModal), the background, a text field being typed in');
  assert.match(m, /if \(!document\.hidden\) \{ armSummary\(\); pokeSummary\(\); \}/, 'coming back to the front shows what waited');
  assert.match(m, /document\.addEventListener\('focusout', blur\)/, 'and so does a text field letting go');
  assert.match(m, /useEffect\(\(\) => \{ if \(data\) armSummary\(\); \}, \[!!data\]\)/, 'opening');
  const um = m.slice(m.indexOf('export function useModal'), m.indexOf('let setPageInert'));
  assert.match(um, /dispatchEvent\(new Event\('budget:modal'\)\)/, 'every sheet and dialog tells the toast');
  assert.match(um, /pokeSummary\(\)/, 'and a closing one lets the summary through');
  ok(m.indexOf('{away && <Away') > 0 && m.indexOf('{away && <Away') < m.indexOf('{data && sheet && <QuickAdd'), 'drawn before Quick add, so the sheet a row opens is on top');
  assert.match(m, /<Away items=\{away\} data=\{data\} onClose=\{closeAway\} covered=\{!!sheet\} notice=\{toastInAway \? toastEl : null\}/, 'live data in; a toast raised meanwhile is drawn inside it');
  assert.match(m, /const toastInAway = !!away && !sheet;/);
  assert.match(m, /\{!toastInAway && toastEl\}/, 'and not floating over its rows as well');
  // A double tap on a row's Undo: the second tap can land on the confirmation's scrim before its useModal has
  // registered; it must not close the dialog underneath.
  assert.match(m, /const prev = lastTap; lastTap = e\.timeStamp \|\| performance\.now\(\);\s+if \(!\(e\.target\.classList && e\.target\.classList\.contains\('scrim'\) && modalStack\.length\)\) return;\s+if \(lastTap - prev < DOUBLE_TAP\) return;/);
  // Android: a sheet that opens by itself adds no history entry (one added without a tap makes Back close the
  // app); Back then leaves the screen under it and the app steps forward again and closes the sheet.
  assert.match(um, /onClose\.entry = openedByTap\(\);\s+if \(onClose\.entry\) history\.pushState\(\{ modal: true \}, ''\);/);
  assert.match(um, /if \(onClose\.entry && history\.state && history\.state\.modal\) \{ suppressPop\+\+; history\.back\(\); \}/);
  assert.match(m, /if \(top\.entry === false\) \{ suppressPop\+\+; history\.forward\(\); \}\s+else history\.pushState\(\{ modal: true \}, ''\);/);
  assert.match(m, /const openedByTap = \(\) => \{ try \{ return !isNative \|\| !navigator\.userActivation \|\| navigator\.userActivation\.isActive; \}/, 'only in the Android app, only without a tap');
  const away = src('views/Away.jsx');
  assert.match(away, /import \{ useModal, useSheetFocus, confirmUndo \} from '\.\.\/main\.jsx';/);
  assert.match(away, /useModal\(onClose\);\s+const ref = useRef\(null\);\s+useSheetFocus\(ref\);/, 'Back closes; focus in, Tab trapped, focus back (main.jsx useSheetFocus)');
  // Nothing stored, nothing synced: the collector imports nothing.
  ok(!/^import /m.test(src('startup-summary.js')), 'startup-summary.js has no imports (no store, no budget logic)');
});

// ---- Toasts ---------------------------------------------------------------------------------------------------
test('every toast has a Dismiss button; only its buttons act; it leaves when a sheet opens or a text field is used', async () => {
  const calls = [];
  const show = t => draw(h(Toast, { key: t.id, toast: t, onClose: () => calls.push('close'), onUndo: () => calls.push('undo'), onUndoLatest: () => calls.push('latest'), onAction: () => calls.push('action') }));
  await show({ id: 1, msg: 'Logged $12.00 at Demo Shop · Groceries now $88.00', undo: async () => {}, action: { label: '+ Tip', fn: () => {} } });
  const toast = find(n => hasCls(n, 'toast'), 'toast');
  same(toast.attributes.role, 'status', 'still a status');
  same(unmasked().join('|'), '', 'amounts in .money spans');
  ok(!Object.keys(toast.listeners).some(k => k.toLowerCase() === 'click'), 'the toast itself is not a tap target: a stray tap on it does nothing');
  const x = button('Dismiss');
  same(x.localName, 'button', 'a real button named Dismiss');
  await click(x);
  same(calls.join(' '), 'close', 'Dismiss only closes: no undo, no action');
  await click(button('Undo')); await click(button('+ Tip'));
  same(calls.join(' '), 'close undo action', 'the buttons do what they say');

  // "Undo the latest change" is a button now, not a tap anywhere on the toast.
  calls.length = 0;
  await show({ id: 2, msg: '3 scheduled transactions posted', undoBatch: { label: 'Posted Rent', batch: 'b1' } });
  ok(!/tap to undo/.test(text(root)), 'no "tap to undo"');
  await click(button('Dismiss'));
  same(calls.join(' '), 'close', 'Dismiss cannot undo by mistake');
  await click(button('Undo'));
  same(calls.join(' '), 'close latest', 'Undo is explicit');

  // A sheet or dialog opens (useModal): gone.
  calls.length = 0;
  await show({ id: 3, msg: 'Synced ✓' });
  ok(btn('Dismiss'), 'plain toasts have it too');
  dispatchEvent(new Event('budget:modal'));
  same(calls.join(' '), 'close', 'hidden when a sheet opens');
  // A text field takes focus, or is typed in: gone. A button taking focus is not a reason.
  calls.length = 0;
  const input = Object.assign(new Node(1, 'input'), { type: 'text' }), check = Object.assign(new Node(1, 'input'), { type: 'checkbox' });
  send(docL, 'focusin', { target: new Node(1, 'button') }); send(docL, 'focusin', { target: check });
  same(calls.length, 0, 'buttons and checkboxes leave it alone');
  send(docL, 'focusin', { target: input });
  same(calls.join(' '), 'close', 'hidden when a text field is focused');
  // Typed in (a toast that arrived while the field already had focus): it goes too, but never inside the
  // keystroke's own event. A close there redraws App before the field's onInput has run, the controlled
  // field is put back to its old value and the character is lost (QA: typing 1 2 [toast] 5 0 gave "120").
  send(docL, 'input', { target: input }); send(docL, 'input', { target: input });
  same(calls.join(' '), 'close', 'nothing happens while the input event is being handled');
  await wait(15);
  same(calls.join(' '), 'close close', 'closed once, in a task of its own after the event');
  send(docL, 'input', { target: check });
  await wait(15);
  same(calls.length, 2, 'a checkbox changing is not typing');
  ok(isTextField(new Node(1, 'textarea')) && isTextField(new Node(1, 'select')) && isTextField(Object.assign(new Node(1, 'input'), { type: 'number' })) && !isTextField(Object.assign(new Node(1, 'input'), { type: 'range' })), 'what counts as a text field');
  // Gone before that task runs (its time ran out, another toast took its place): the old one closes nothing.
  calls.length = 0;
  send(docL, 'input', { target: input });
  await draw(null);
  await wait(15);
  same(calls.length, 0, 'a removed toast does not close its successor');
  same((docL.get('focusin')?.size || 0) + (docL.get('input')?.size || 0) + (winL.get('budget:modal')?.size || 0), 0, 'listeners removed with the toast');
  const tsrc = src('Toast.jsx');
  ok(!/addEventListener\('(input|keydown|beforeinput)', field/.test(tsrc), 'no listener closes the toast synchronously on a keystroke');
});

// The mechanism itself, with a controlled field as the app's sheets have them: Preact, a field whose value
// is its state, and a toast above it whose close is App state. Events are delivered as a browser does:
// document's capture listeners first, then the field's own onInput, with the redraw Preact queued in between
// allowed to run (a microtask checkpoint between listeners).
test('typing while a toast is up: every character reaches a controlled field, whenever the toast appears or goes', async () => {
  const { useState } = await import('preact/hooks');
  let api;
  function Page() {
    const [v, setV] = useState('');
    const [toast, setToast] = useState(null);
    api = { setToast };
    return h('div', null,
      h('input', { type: 'text', value: v, onInput: e => setV(e.target.value) }),
      toast && h(Toast, { key: toast.id, toast, onClose: () => setToast(null) }));
  }
  await draw(h(Page));
  const field = find(n => n.localName === 'input', 'field');
  const type = async ch => {
    field.value = (field.value || '') + ch;                // the browser puts the character in
    send(docL, 'input', { target: field });               // capture phase at document
    await Promise.resolve(); await Promise.resolve();      // microtasks between listeners: a queued redraw runs here
    await act(() => { fire(field, 'input'); });            // then the field's own onInput
  };
  let n = 0;
  for (const [i, ch] of [...'1250.75'].entries()) {
    if (i % 2 === 0) await act(() => { api.setToast({ id: ++n, msg: 'Demo notice ' + n }); });   // toasts keep arriving mid-word
    await type(ch);
    if (i === 3) await wait(15);                           // and one has time to close between keys
  }
  await wait(15); await act(() => {});
  same(field.value, '1250.75', 'the field holds exactly what was typed');
  ok(!maybe(x => hasCls(x, 'toast')), 'and the last toast has gone after the typing');
  await draw(null);
});

test('targets are 44px; the dialog list scrolls inside the sheet; lengths that must hold at large text are px', () => {
  const css = src('app.css').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(css, /\.toast > button \{[^}]*min-height: 44px; min-width: 44px;/);
  assert.match(css, /\.toast \{ flex-wrap: wrap;/, 'buttons wrap under long text');
  assert.match(css, /\.toast > \.tmsg \{[^}]*overflow-wrap: anywhere;/);
  ok(!/\.toast\.tappable/.test(css), 'no tap-anywhere toast style left');
  assert.match(css, /\.awaylist \.awayacts button \{ min-height: 44px; min-width: 44px; \}/);
  assert.match(css, /\.awaylist > li \{[^}]*flex-wrap: wrap;/, 'buttons drop under the text when it is large');
  assert.match(css, /\.sheet\.fitbody > \.grow \{[^}]*overflow-y: auto;/, 'the list scrolls; heading and OK stay put');
  const raw = src('app.css');
  const mine = raw.slice(raw.indexOf('/* ---- Toasts that get out of the way'), raw.indexOf('/* ---- First run')).replace(/\/\*[\s\S]*?\*\//g, '');
  ok(mine.includes('.awaylist') && mine.length < 3000, 'this feature\'s rules');
  ok(!/\d(em|rem)\b/.test(mine), 'no em lengths (they do not grow with the WebView font scale)');
  ok(!/#[0-9a-f]{3,6}/i.test(mine.slice(mine.indexOf('.sheet.away'))), 'the dialog takes its colours from the theme variables');
  const m = src('main.jsx');
  assert.match(m, /\(opts\.undo \|\| opts\.action\) \? 7000 : opts\.win \? 4200 : 2500/, 'toast times unchanged');
});
