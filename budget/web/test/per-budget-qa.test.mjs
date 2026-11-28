// QA (signed screens follow-up, v1.73.0):
// - The refused-update banner state and What's new's "last seen version" are kept per budget: every
//   budget on the phone shares the page's localStorage, and each can be on its own server and screens.
// - The "sign in again" banner of a budget paired by code with no away address leads to pairing again
//   (signing in needs an away address); "Pair again with a code" isn't offered for open-mode servers.
// - ScreensKeyNote's "Your data still syncs." follows sync state changes (useSyncValue).
// Run from budget/web:  node --test test/
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';

let n = 0;
const mem = {};
globalThis.localStorage = { getItem: k => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: k => { delete mem[k]; } };
const clear = () => { for (const k of Object.keys(mem)) delete mem[k]; };
/** A fresh platform.js inside the app (bridge 13) running as `budget`, answering http calls with `http`. */
async function app(budget, http = () => ({ status: 200, body: '{}' })) {
  globalThis.window = {
    BudgetNative: {
      bridgeVersion: () => '13', getMode: () => 'server', getBudget: () => budget,
      call: (id, method, json) => queueMicrotask(() => window.__nativeResolve(id, true, JSON.stringify(method === 'http' ? http(JSON.parse(json)) : {}))),
    },
  };
  return import('../src/platform.js?app' + ++n);
}
async function browser() { globalThis.window = {}; return import('../src/platform.js?web' + ++n); }

test('a refused update hides the banner in that budget only', async () => {
  clear();
  const a = await app('main'), b = await app('b-2');
  a.hideUpdateBanner('1.74.0');
  assert.equal(a.updateBannerHidden('1.74.0'), true);
  assert.equal(b.updateBannerHidden('1.74.0'), false, 'an unrelated budget still shows Update ready');
  b.hideUpdateBanner('1.75.0');
  a.hideUpdateBanner(null);   // paired again / trusted in budget a
  assert.equal(a.updateBannerHidden('1.74.0'), false);
  assert.equal(b.updateBannerHidden('1.75.0'), true);
});

test('the shared key from before is dropped, not applied to every budget', async () => {
  clear();
  mem['budget.updateBlocked'] = '1.74.0';
  const a = await app('main');
  assert.equal(a.updateBannerHidden('1.74.0'), false);
  a.hideUpdateBanner('1.74.0');
  assert.equal(mem['budget.updateBlocked'], undefined);
});

test("What's new: once per budget per version, not on every switch between budgets on different screens", async () => {
  clear();
  const a = await app('main'), b = await app('b-2');
  assert.equal(a.takeSeenVersion('1.73.0'), null);   // first run: nothing to show
  assert.equal(b.takeSeenVersion('1.72.0'), null);
  // Switching back and forth: a stays on 1.73.0 and b on 1.72.0 (b's server is older).
  for (let i = 0; i < 3; i++) {
    assert.equal(a.takeSeenVersion('1.73.0'), null);
    assert.equal(b.takeSeenVersion('1.72.0'), null);
  }
  assert.equal(b.takeSeenVersion('1.73.0'), '1.72.0');   // b got the new screens: shown once
  assert.equal(b.takeSeenVersion('1.73.0'), null);
});

test("What's new: each budget starts from the one shared version kept before v1.73.0", async () => {
  clear();
  mem['budget.seenVersion'] = '1.72.0';
  const a = await app('main'), b = await app('b-2');
  assert.equal(a.takeSeenVersion('1.73.0'), '1.72.0');
  assert.equal(b.takeSeenVersion('1.73.0'), '1.72.0');   // not swallowed by budget a's first run
  assert.equal(mem['budget.seenVersion'], '1.72.0', 'the old key is never written again');
  assert.equal(a.takeSeenVersion('1.73.0'), null);
});

test('browser (one budget per server pick): per-budget keys still work', async () => {
  clear();
  const p = await browser();
  assert.equal(p.budgetKey('budget.seenVersion'), 'budget.seenVersion.main');
  assert.equal(p.takeSeenVersion('1.73.0'), null);
  assert.equal(p.takeSeenVersion('1.74.0'), '1.73.0');
  p.hideUpdateBanner('1.75.0');
  assert.equal(p.updateBannerHidden('1.75.0'), true);
});

test('sign-in banner: a code-paired budget with no away address pairs again, never "Set the away address first"', async () => {
  const p = await app('main');
  // The app says the phone holds a device key (server.get paired).
  assert.equal(p.signInFix({ home: 'http://h:8085', away: '', paired: true }, null), 'pair');
  // Apps that don't report it: the server in password mode means pairing.
  assert.equal(p.signInFix({ home: 'http://h:8085', away: '' }, 'password'), 'pair');
  // With an away address it's an expired Cloudflare sign-in, as before.
  assert.equal(p.signInFix({ home: 'http://h:8085', away: 'https://b.example', paired: true }, 'password'), 'signin');
  assert.equal(p.signInFix({ home: '', away: 'https://b.example' }, null), 'signin');
  // No away address and nothing to pair with (open server): Settings, not a sign-in that can't work.
  assert.equal(p.signInFix({ home: 'http://h:8085', away: '' }, 'open'), 'settings');
  assert.equal(p.signInFix({ home: 'http://h:8085', away: '', paired: false }, null), 'settings');
});

test('serverAuthMode reads /healthz; unknown on errors', async () => {
  let asked = null;
  const p = await app('main', a => { asked = a.path; return { status: 200, body: JSON.stringify({ ok: true, auth: 'password', version: '1.73.0' }) }; });
  assert.equal(await p.serverAuthMode(), 'password');
  assert.equal(asked, '/healthz');
  const down = await app('main', () => ({ status: 0, error: 'unreachable' }));
  assert.equal(await down.serverAuthMode(), null);
  const odd = await app('main', () => ({ status: 200, body: 'not json' }));
  assert.equal(await odd.serverAuthMode(), null);
});

test('"Pair again with a code": not for open-mode budgets; offered in password mode, when code-paired, or when unknown to an older app', async () => {
  const p = await app('main');
  assert.equal(p.offersPairing({ home: 'http://h:8085' }, 'open'), false);
  assert.equal(p.offersPairing({ home: 'http://h:8085' }, 'cloudflare'), false);
  assert.equal(p.offersPairing({ home: 'http://h:8085', paired: false }, 'open'), false);
  assert.equal(p.offersPairing({ home: 'http://h:8085' }, 'password'), true);
  assert.equal(p.offersPairing({ home: 'http://h:8085', paired: true }, 'open'), true);
  assert.equal(p.offersPairing({ home: 'http://h:8085' }, null), true);   // server not answering, app doesn't say (before bridge 13)
  assert.equal(p.offersPairing({ home: 'http://h:8085', paired: false }, null), false);   // v1.73.1: not while unknown
  assert.equal(p.isCodePaired({ paired: false }, 'password'), false);
  assert.equal(p.isCodePaired({}, 'password'), true);
  assert.equal(p.isCodePaired({}, 'open'), false);
});

// ---- useSyncValue (ScreensKeyNote's sync sentence) ----------------------------------------------
const stubStore = `export const syncState = globalThis.__sync.state; export const subscribe = fn => { globalThis.__sync.subs.add(fn); return () => globalThis.__sync.subs.delete(fn); };`;
register('data:text/javascript,' + encodeURIComponent(`const stub = ${JSON.stringify(stubStore)};
export async function resolve(spec, ctx, next) {
  if (spec === './store.js' && ctx.parentURL?.includes('/src/useSync.js')) return { url: 'data:text/javascript,' + encodeURIComponent(stub), shortCircuit: true };
  return next(spec, ctx);
}`));

test('useSyncValue: the screens-key note drops "Your data still syncs." when a sync fails, and gets it back', async () => {
  const state = { lastSync: 1, lastError: null, needsLogin: false };
  globalThis.__sync = { state, subs: new Set() };
  const p = await app('main');   // before the fake document (platform.js only wires up taps when there is one)
  class Node {
    constructor(type, name) { this.nodeType = type; this.localName = this.nodeName = name; this.childNodes = []; this.parentNode = null; this.style = {}; }
    get firstChild() { return this.childNodes[0] || null; }
    get nextSibling() { const s = this.parentNode?.childNodes; return s ? s[s.indexOf(this) + 1] || null : null; }
    insertBefore(c, ref) { c.parentNode?.removeChild(c); const i = ref ? this.childNodes.indexOf(ref) : -1; i < 0 ? this.childNodes.push(c) : this.childNodes.splice(i, 0, c); c.parentNode = this; return c; }
    appendChild(c) { return this.insertBefore(c, null); }
    removeChild(c) { this.childNodes.splice(this.childNodes.indexOf(c), 1); c.parentNode = null; return c; }
    setAttribute() {} removeAttribute() {} addEventListener() {} removeEventListener() {}
    get textContent() { return this.data ?? this.childNodes.map(c => c.textContent).join(''); }
  }
  globalThis.document = { addEventListener() {}, createElement: t => new Node(1, t), createElementNS: (_, t) => new Node(1, t), createTextNode: t => Object.assign(new Node(3, '#text'), { data: String(t) }) };
  const { h, render } = await import('preact');
  const { act } = await import('preact/test-utils');
  const { useSyncValue } = await import('../src/useSync.js');
  let draws = 0;
  const Note = () => { draws++; return h('span', null, useSyncValue(p.mismatchNoteText)); };
  const root = new Node(1, 'div');
  await act(() => render(h(Note), root));
  assert.match(root.textContent, /Your data still syncs\.$/);
  const announce = () => act(() => globalThis.__sync.subs.forEach(f => f()));
  state.lastError = 'Server unreachable'; await announce();
  assert.doesNotMatch(root.textContent, /still syncs/);
  const before = draws;
  await announce();   // nothing changed: no redraw
  assert.equal(draws, before);
  state.lastError = null; state.lastSync = 2; await announce();
  assert.match(root.textContent, /Your data still syncs\.$/);
  state.needsLogin = true; await announce();
  assert.doesNotMatch(root.textContent, /still syncs/);
  await act(() => render(null, root));
  assert.equal(globalThis.__sync.subs.size, 0, 'unsubscribed when the note goes away');
});
