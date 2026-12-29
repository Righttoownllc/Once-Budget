// QA (sign-in landing): one Cloudflare sign-in at a time, and the "sign in again" banner says what is
// going on. While a sign-in is out (connect.js signInPending: the banner's reSignIn, or Settings › Sync &
// server through signInWith) the banner shows a waiting state and is not tappable, Settings' sign-in
// buttons are off, and no second server.browserLogin / server.login goes to the shell. Success: a toast
// ("Signed in as <email>" / "Signed in"), pending until the sync has ended. Failure, a rejected call or
// a redrawn banner never leave it stuck.
// Rendered with the real Preact into a tiny fake DOM; the app's shell is faked (BudgetNative).
// Fictional addresses only. Run from budget/web:  node --test test/
import 'fake-indexeddb/auto';
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { nodeGlobals } from './fake-binding-server.mjs';

const esbuild = new URL('../node_modules/esbuild/lib/main.js', import.meta.url).href;
register('data:text/javascript,' + encodeURIComponent(`
export async function load(url, ctx, next) {
  if (url.startsWith('file:') && url.endsWith('.jsx')) {
    const { transformSync } = (await import(${JSON.stringify(esbuild)})).default;
    const { readFileSync } = await import('node:fs');
    const code = transformSync(readFileSync(new URL(url), 'utf8'), { loader: 'jsx', jsx: 'automatic', jsxImportSource: 'preact', format: 'esm' }).code;
    return { format: 'module', source: code, shortCircuit: true };
  }
  return next(url, ctx);
}`));

nodeGlobals();
const ls = new Map();
globalThis.localStorage = { getItem: k => (ls.has(k) ? ls.get(k) : null), setItem: (k, v) => ls.set(k, String(v)), removeItem: k => ls.delete(k), key: i => [...ls.keys()][i] ?? null, get length() { return ls.size; } };

/**
 * The shell. server.browserLogin / server.login are held until the test answers them (the real one waits
 * for the phone's browser, up to 10 minutes). loginMethod: how the user signed in last time.
 */
const app = { loginMethod: 'browser', logins: [], calls: [], test: null, getFails: false };
const OK_TEST = { away: { status: 200, needsLogin: false, version: 'test' } };
const reply = (id, ok, v) => queueMicrotask(() => globalThis.__nativeResolve(id, ok, JSON.stringify(v)));
globalThis.BudgetNative = {
  bridgeVersion: () => '16',
  getMode: () => 'server', getBudget: () => 'main',
  call: (id, method) => {
    app.calls.push(method);
    if (method === 'server.browserLogin' || method === 'server.login') return void app.logins.push({ id, method });
    if (method === 'server.get') return app.getFails ? reply(id, false, { message: 'The app is busy. Try again.' }) : reply(id, true, { home: '', away: 'https://budget.example.test', loginMethod: app.loginMethod, paired: false });
    if (method === 'server.test') return reply(id, true, app.test || OK_TEST);
    reply(id, true, {});
  },
};
/** The shell answers sign-in n (0-based). */
const answer = (n, ok, v) => reply(app.logins[n].id, ok, v);

// platform.js and store.js are loaded before there is a document (they'd wire the real page's).
const connect = await import('../src/connect.js');
const { setDialogHost } = await import('../src/dialog.js');

// Just enough DOM for Preact to create, patch and remove elements.
class Node {
  constructor(type, name) { this.nodeType = type; this.localName = this.nodeName = name; this.childNodes = []; this.parentNode = null; this.attributes = {}; this.style = {}; this.listeners = {}; }
  get firstChild() { return this.childNodes[0] || null; }
  get nextSibling() { const s = this.parentNode?.childNodes; return s ? s[s.indexOf(this) + 1] || null : null; }
  insertBefore(n, ref) { n.parentNode?.removeChild(n); const i = ref ? this.childNodes.indexOf(ref) : -1; i < 0 ? this.childNodes.push(n) : this.childNodes.splice(i, 0, n); n.parentNode = this; return n; }
  appendChild(n) { return this.insertBefore(n, null); }
  removeChild(n) { this.childNodes.splice(this.childNodes.indexOf(n), 1); n.parentNode = null; return n; }
  remove() { this.parentNode?.removeChild(this); }
  setAttribute(k, v) { this.attributes[k] = String(v); }
  removeAttribute(k) { delete this.attributes[k]; }
  addEventListener(t, f) { this.listeners[t] = f; }
  removeEventListener(t) { delete this.listeners[t]; }
  get textContent() { return this.data ?? this.childNodes.map(c => c.textContent).join(''); }
}
globalThis.document = {
  createElement: n => new Node(1, n),
  createElementNS: (_, n) => new Node(1, n),
  createTextNode: t => Object.assign(new Node(3, '#text'), { data: String(t) }),
};

const { h, render } = await import('preact');
const { act } = await import('preact/test-utils');
const { SignInBanner, SignInButtons } = await import('../src/signin.jsx');

// tell() dialogs: recorded, and dismissed at once.
const dialogs = [];
setDialogHost(d => { dialogs.push({ message: d.message, title: d.title || '' }); d.resolve(true); });

const tick = () => sleep(5);   // a ref'd timer: nodeGlobals() unrefs setTimeout
const settle = () => act(async () => { await tick(); await tick(); });
const find = (n, pred) => (pred(n) ? n : n.childNodes.reduce((f, c) => f || find(c, pred), null));
const hasClass = (n, c) => (n.className || n.attributes.class || '').split(' ').includes(c);
const isOff = n => n.disabled === true || (n.attributes.disabled != null && n.attributes.disabled !== 'false');
const clickKey = n => Object.keys(n.listeners).find(x => x.toLowerCase() === 'click');
const click = n => act(async () => { const k = clickKey(n); assert.ok(k, `${n.localName} listens for a tap`); n.listeners[k].call(n, { type: k }); await tick(); await tick(); });

const EXPIRED = "Sign in again to syncYour server's sign-in has expired. Your changes are safe on this phone until then. Tap to sign in.";
const WAITING = 'Signing in…Waiting for the sign-in in your browser… Finish there, then come back here.';
const CHECKING = 'Signed inConnecting to your server…';

/** One screen: the banner (as Shell draws it while syncState.needsLogin) and Settings' sign-in buttons. */
function screen() {
  const s = { root: new Node(1, 'div'), toasts: [], routes: [], settingsTaps: [], after: null, afterCalls: 0, showBanner: true };
  // reSignIn's `after` (the sync in the app): held until the test lets it end.
  const after = () => { s.afterCalls++; return new Promise((res, rej) => { s.after = { end: res, fail: rej }; }); };
  s.draw = () => act(() => render(h('div', null,
    s.showBanner ? h(SignInBanner, { toast: (m, o) => s.toasts.push([m, o]), go: r => s.routes.push(r), after }) : null,
    h(SignInButtons, { again: true, onSignIn: how => s.settingsTaps.push(how) })), s.root));
  s.banner = () => find(s.root, n => n.nodeType === 1 && hasClass(n, 'banner'));
  s.buttons = () => ['Sign in again with browser', 'Sign in again here'].map(l => find(s.root, n => n.localName === 'button' && n.textContent === l));
  s.gone = () => act(() => render(null, s.root));
  return s;
}
async function fresh(loginMethod = 'browser') {
  assert.equal(connect.signInPending(), null, 'nothing is left out by the test before');
  Object.assign(app, { loginMethod, test: null, getFails: false });
  app.logins.length = 0; app.calls.length = 0; dialogs.length = 0;
  const s = screen();
  await s.draw(); await settle();
  return s;
}
const nativeLogins = () => app.calls.filter(m => m === 'server.browserLogin' || m === 'server.login');

test('the banner: expired, then waiting while the browser sign-in is out; a second tap starts nothing', async () => {
  const s = await fresh();
  assert.equal(s.banner().textContent, EXPIRED);
  assert.ok(s.buttons().every(b => b && !isOff(b)), 'Settings\' buttons are on');
  await click(s.banner());
  assert.deepEqual(nativeLogins(), ['server.browserLogin']);
  assert.equal(s.banner().textContent, WAITING, 'not "has expired… Tap to sign in" any more');
  assert.ok(hasClass(s.banner(), 'waiting'));
  assert.ok(find(s.banner(), n => n.nodeType === 1 && hasClass(n, 'spin')), 'with a busy indicator');
  assert.equal(clickKey(s.banner()), undefined, 'the waiting banner takes no taps');
  assert.equal(connect.signInPending().how, 'browser');
  assert.equal(connect.signInPending().phase, 'waiting');
  // Whatever still calls in (an old tap handler, another screen): nothing new goes to the shell.
  assert.equal(await connect.reSignIn(), false);
  await settle();
  assert.deepEqual(nativeLogins(), ['server.browserLogin'], 'one sign-in, one browser tab, one key');
  assert.deepEqual(s.toasts, []); assert.deepEqual(dialogs, []);
  answer(0, true, { ok: true, email: 'ana@example.test' }); await settle();
  s.after.end(); await settle();
  assert.equal(connect.signInPending(), null);
  await s.gone();
});

for (const [name, r, toast] of [
  ['with an email', { ok: true, email: 'ana@example.test' }, 'Signed in as ana@example.test'],
  ['with no email', { ok: true }, 'Signed in'],
]) test(`success ${name}: toast "${toast}"; pending ("Signed in… Connecting") until the sync has ended`, async () => {
  const s = await fresh();
  await click(s.banner());
  answer(0, true, r); await settle();
  assert.deepEqual(s.toasts.map(t => t[0]), [toast]);
  assert.equal(s.toasts[0][1].plain, true, 'no Undo button on it');
  assert.equal(s.afterCalls, 1, 'the sync runs');
  assert.equal(s.banner().textContent, CHECKING);
  assert.equal(clickKey(s.banner()), undefined, 'still no taps');
  assert.ok(s.buttons().every(isOff));
  assert.ok(app.calls.includes('server.test'), 'the server was asked first');
  s.after.end(); await settle();
  assert.equal(connect.signInPending(), null);
  // In the app Shell takes the banner away when that sync cleared needsLogin; one that didn't leaves it as it was.
  assert.equal(s.banner().textContent, EXPIRED);
  assert.ok(s.buttons().every(b => !isOff(b)));
  assert.deepEqual(dialogs, []);
  assert.deepEqual(nativeLogins(), ['server.browserLogin']);
  await s.gone();
});

test('failure or timeout: the shell\'s message is shown, the banner is back to normal, and a tap signs in again', async () => {
  const s = await fresh();
  await click(s.banner());
  answer(0, true, { ok: false, message: 'The sign-in wasn\'t finished in time. Try again.' }); await settle();
  assert.deepEqual(dialogs, [{ message: 'The sign-in wasn\'t finished in time. Try again.', title: 'Sign in' }]);
  assert.deepEqual(s.toasts, [], 'no "Signed in"');
  assert.equal(s.afterCalls, 0);
  assert.equal(connect.signInPending(), null);
  assert.equal(s.banner().textContent, EXPIRED);
  assert.ok(s.buttons().every(b => !isOff(b)));
  await click(s.banner());
  assert.deepEqual(nativeLogins(), ['server.browserLogin', 'server.browserLogin'], 'only now a second one');
  assert.equal(s.banner().textContent, WAITING);
  answer(1, true, { ok: false }); await settle();   // closed without signing in: no message, nothing shown
  assert.equal(dialogs.length, 1);
  assert.equal(s.banner().textContent, EXPIRED);
  await s.gone();
});

test('signed in but the server still refuses: the existing message, the banner back to normal, no toast', async () => {
  const s = await fresh();
  app.test = { away: { status: 302, needsLogin: true } };
  await click(s.banner());
  answer(0, true, { ok: true, email: 'ana@example.test' }); await settle();
  assert.equal(dialogs.length, 1);
  assert.match(dialogs[0].message, /^Cloudflare still asks for a sign-in\./);
  assert.deepEqual(s.toasts, []);
  assert.equal(s.afterCalls, 0);
  assert.equal(connect.signInPending(), null);
  assert.equal(s.banner().textContent, EXPIRED);
  await s.gone();
});

test('a rejected call never leaves it stuck: the sign-in, reading the settings, or the sync', async () => {
  let s = await fresh();
  await click(s.banner());
  answer(0, false, { message: 'No browser found on this phone.' }); await settle();
  assert.deepEqual(dialogs, [{ message: 'No browser found on this phone.', title: 'Sign in' }]);
  assert.equal(connect.signInPending(), null);
  assert.equal(s.banner().textContent, EXPIRED);
  await s.gone();

  s = await fresh();
  app.getFails = true;   // server.get rejects: the banner can't tell how to sign in
  await click(s.banner());
  assert.equal(connect.signInPending(), null);
  assert.deepEqual(nativeLogins(), []);
  assert.equal(s.banner().textContent, EXPIRED);
  assert.ok(s.buttons().every(b => !isOff(b)));
  await s.gone();

  s = await fresh();
  await click(s.banner());
  answer(0, true, { ok: true }); await settle();
  assert.equal(s.banner().textContent, CHECKING);
  s.after.fail(new Error('Server unreachable')); await settle();
  assert.equal(connect.signInPending(), null);
  assert.equal(s.banner().textContent, EXPIRED);
  await s.gone();
});

test('the banner drawn again while the sign-in is out (another screen opened) still shows waiting, then lets go', async () => {
  const s = await fresh();
  await click(s.banner());
  await s.gone();   // to another screen: Shell, and the banner with it, is drawn anew
  const b = screen();
  await b.draw(); await settle();
  assert.equal(b.banner().textContent, WAITING);
  assert.equal(clickKey(b.banner()), undefined);
  assert.ok(b.buttons().every(isOff));
  answer(0, true, { ok: true, email: 'ana@example.test' }); await settle();
  assert.deepEqual(s.toasts.map(t => t[0]), ['Signed in as ana@example.test'], 'the toast still comes (it is the app\'s, not the banner\'s)');
  assert.equal(b.banner().textContent, CHECKING);
  s.after.end(); await settle();
  assert.equal(connect.signInPending(), null);
  assert.equal(b.banner().textContent, EXPIRED);
  assert.deepEqual(nativeLogins(), ['server.browserLogin']);
  await b.gone();
});

test('Settings › Sync & server: its sign-in buttons are off while the banner\'s sign-in is out, and on again after', async () => {
  const s = await fresh();
  await click(s.banner());
  const [browser, here] = s.buttons();
  assert.ok(isOff(browser), '"Sign in again with browser" is off');
  assert.ok(isOff(here), '"Sign in again here" is off');
  // Settings' doSignIn stops at signInPending(); signInWith itself starts nothing either.
  const second = connect.signInWith('browser');
  await settle();
  assert.deepEqual(nativeLogins(), ['server.browserLogin']);
  answer(0, true, { ok: false }); await settle();
  assert.equal((await second).ok, false);
  assert.ok(s.buttons().every(b => !isOff(b)));
  await click(s.buttons()[0]);
  assert.deepEqual(s.settingsTaps, ['browser'], 'a tap reaches Settings again');
  await s.gone();

  const st = readFileSync(new URL('../src/views/Settings.jsx', import.meta.url), 'utf8');
  const fn = st.slice(st.indexOf('const doSignIn = async how => {'), st.indexOf('\n  };', st.indexOf('const doSignIn = async how => {')));
  assert.match(fn, /^const doSignIn = async how => \{\n    if \(signInPending\(\)\) return;/, 'before setBusy and before the shell is called');
  assert.match(st, /import \{ SignInButtons \} from '\.\.\/signin\.jsx';/);
  assert.match(st, /\{needsLogin && <SignInButtons onSignIn=\{doSignIn\} \/>\}/);
  assert.match(st, /\{\(needsLogin \|\| cfg\.away\) && <SignInButtons again onSignIn=\{doSignIn\} \/>\}/);
  assert.doesNotMatch(st, /const SignInButtons = /, 'the shared ones, not a copy without the check');
});

test('a sign-in started in Settings: the banner waits too, a banner tap or a second Settings tap starts nothing', async () => {
  const s = await fresh();
  const first = connect.signInWith('browser');   // Settings doSignIn('browser')
  await settle();
  assert.equal(s.banner().textContent, WAITING);
  assert.equal(clickKey(s.banner()), undefined);
  assert.ok(s.buttons().every(isOff));
  const again = connect.signInWith('app');
  assert.equal(await connect.reSignIn(), false);
  await settle();
  assert.deepEqual(nativeLogins(), ['server.browserLogin']);
  answer(0, true, { ok: true, email: 'ana@example.test' }); await settle();
  assert.equal((await first).email, 'ana@example.test');
  assert.equal((await again).email, 'ana@example.test', 'the one that was out answers both');
  assert.equal(connect.signInPending(), null, 'Settings\' own check and toast follow; nothing of the banner\'s');
  assert.equal(s.banner().textContent, EXPIRED);
  assert.deepEqual(s.toasts, []); assert.equal(s.afterCalls, 0);
  // signInWith never rejects, and lets go when the shell rejects.
  const bad = connect.signInWith('app'); await settle();
  assert.equal(s.banner().textContent, 'Signing in…', 'the in-app page: no word of a browser');
  answer(1, false, { message: 'Sign-in was closed.' });
  const r = await bad; await settle();
  assert.equal(r.ok, false); assert.equal(r.message, 'Sign-in was closed.');
  assert.equal(connect.signInPending(), null);
  await s.gone();
});

test('signed in "here" last time: the banner uses the in-app page and never mentions a browser', async () => {
  const s = await fresh('app');
  await click(s.banner());
  assert.deepEqual(nativeLogins(), ['server.login']);
  assert.equal(s.banner().textContent, 'Signing in…');
  assert.equal(clickKey(s.banner()), undefined);
  answer(0, true, { ok: true, email: 'ana@example.test' }); await settle();
  assert.deepEqual(s.toasts.map(t => t[0]), ['Signed in as ana@example.test']);
  s.after.end(); await settle();
  assert.equal(connect.signInPending(), null);
  await s.gone();
});

test('wiring and layout: Shell draws this banner with the app\'s toast; the waiting row wraps and has no fixed height', () => {
  const m = readFileSync(new URL('../src/main.jsx', import.meta.url), 'utf8');
  assert.match(m, /import \{ SignInBanner \} from '\.\/signin\.jsx';/);
  assert.match(m, /\{syncState\.needsLogin && <AppSignInBanner \/>\}/);
  assert.match(m, /return <SignInBanner toast=\{ui\.toast\} go=\{goRoute\} \/>;/, 'no `after`: the real sync');
  assert.doesNotMatch(m, /function SignInBanner\(/);
  const css = readFileSync(new URL('../src/app.css', import.meta.url), 'utf8');
  const rule = sel => { const i = css.indexOf('\n' + sel + ' {'); assert.ok(i >= 0, sel); return css.slice(i, css.indexOf('}', i)); };
  assert.match(rule('.banner.waiting'), /flex-direction: row/);
  assert.doesNotMatch(rule('.banner.waiting'), /height|nowrap|overflow: hidden/);
  assert.match(rule('.banner.waiting .waittext'), /min-width: 0/);
  assert.doesNotMatch(rule('.banner.waiting .waittext'), /height|nowrap|overflow: hidden|ellipsis/);
  assert.match(rule('.banner .spin'), /flex: 0 0 18px/, 'the spinner keeps its size; the words take the rest');
});
