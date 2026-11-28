// Tap-to-pay, purchases Android hid (bridge 14):
// - openWalletPurchase sends wallet.openPurchase {id} on bridge 14+; older apps (or no id) fall back to
//   wallet.open and answer opened: 'wallet'.
// - walletOpenedNote: a toast only when Wallet's home screen opened instead of the purchase.
// - Settings' tip (HiddenTip): shown for hiddenSeen OR sensitiveAllowed === true (capture on); the advanced
//   adb fix unless Budget may already read hidden text, then a confirmation and the undo command.
// - Copy: clipboard first; if it throws, the command is selected (and the old copy command tried).
// Run from budget/web:  node --test test/
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';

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

// HiddenTip and its platform.js load first, as in a browser without the app and before any fake DOM.
const { HiddenTip, copyCommand } = await import('../src/views/HiddenTip.jsx');

let n = 0;
async function withBridge(version, answer = () => ({ ok: true })) {
  const calls = [];
  globalThis.window = {
    BudgetNative: {
      bridgeVersion: () => String(version),
      getMode: () => 'server',
      call: (id, method, json) => {
        const args = JSON.parse(json);
        calls.push({ method, args });
        const a = answer(method, args);
        queueMicrotask(() => (a instanceof Error ? window.__nativeResolve(id, false, JSON.stringify({ message: a.message })) : window.__nativeResolve(id, true, JSON.stringify(a))));
      },
    },
  };
  const p = await import('../src/platform.js?wallet' + version + '-' + ++n);
  return { p, calls };
}

test('hasWalletPurchase: bridge 14 and later only', async () => {
  for (const [v, want] of [[0, false], [3, false], [13, false], [14, true], [15, true]]) {
    const { p } = await withBridge(v);
    assert.equal(p.hasWalletPurchase(), want, 'bridge ' + v);
  }
});

test('bridge 14: openWalletPurchase passes the capture id to wallet.openPurchase', async () => {
  const { p, calls } = await withBridge(14, () => ({ ok: true, opened: 'purchase' }));
  const r = await p.openWalletPurchase('cap-42');
  assert.deepEqual(calls, [{ method: 'wallet.openPurchase', args: { id: 'cap-42' } }]);
  assert.deepEqual(r, { ok: true, opened: 'purchase' });
  assert.equal(p.walletOpenedNote(r), null, 'no toast when the purchase itself opened');
});

test('bridge 14: Wallet home screen opened instead: the toast says where to look', async () => {
  const { p } = await withBridge(14, () => ({ ok: true, opened: 'wallet' }));
  const r = await p.openWalletPurchase('c1');
  assert.equal(p.walletOpenedNote(r), 'Wallet opened — find the purchase under Transactions');
});

test('bridge 14: "Google Wallet isn\'t installed" still rejects with its message', async () => {
  const { p } = await withBridge(14, () => new Error("Google Wallet isn't installed"));
  await assert.rejects(p.openWalletPurchase('c1'), { message: "Google Wallet isn't installed" });
});

test('older apps fall back to wallet.open and answer opened: wallet (so the toast shows)', async () => {
  for (const v of [3, 13]) {
    const { p, calls } = await withBridge(v, () => null);   // wallet.open answers nothing useful
    const r = await p.openWalletPurchase('c1');
    assert.deepEqual(calls.map(c => c.method), ['wallet.open'], 'bridge ' + v);
    assert.deepEqual(calls[0].args, {});
    assert.equal(r.opened, 'wallet');
    assert.ok(p.walletOpenedNote(r));
  }
  const { p, calls } = await withBridge(14, () => null);
  assert.equal((await p.openWalletPurchase(undefined)).opened, 'wallet');
  assert.deepEqual(calls.map(c => c.method), ['wallet.open'], 'bridge 14 without an id');
});

test('older apps: a fallback that fails keeps its error', async () => {
  const { p } = await withBridge(13, () => new Error("Google Wallet isn't installed"));
  await assert.rejects(p.openWalletPurchase('c1'), { message: "Google Wallet isn't installed" });
});

test('walletOpenedNote: anything but opened:purchase gets the toast', async () => {
  const { p } = await withBridge(14);
  assert.equal(p.walletOpenedNote({ ok: true, opened: 'purchase' }), null);
  for (const r of [{ ok: true, opened: 'wallet' }, { ok: true }, null, undefined]) assert.ok(p.walletOpenedNote(r));
});

test('hiddenTipState: hiddenSeen x sensitiveAllowed', async () => {
  const { p } = await withBridge(14);
  const s = (hiddenSeen, sensitiveAllowed, listener = true) => p.hiddenTipState({ listener, hiddenSeen, sensitiveAllowed });
  assert.deepEqual(s(true, true), { hidden: true, allowed: true });
  assert.deepEqual(s(true, false), { hidden: true, allowed: false });
  assert.deepEqual(s(true, null), { hidden: true, allowed: false });
  assert.deepEqual(s(true, undefined), { hidden: true, allowed: false }, 'older apps send no sensitiveAllowed');
  assert.deepEqual(s(false, true), { hidden: false, allowed: true });
  assert.equal(s(false, false), null);
  assert.equal(s(false, null), null);
  assert.equal(s(false, undefined), null);
  assert.equal(s(true, true, false), null, 'nothing while capture is off');
  assert.equal(p.hiddenTipState(null), null);
});

test('sensitiveCommand: allow and default', async () => {
  const { p } = await withBridge(14);
  assert.equal(p.sensitiveCommand(), 'adb shell appops set com.righttoown.budget RECEIVE_SENSITIVE_NOTIFICATIONS allow');
  assert.equal(p.sensitiveCommand('default'), 'adb shell appops set com.righttoown.budget RECEIVE_SENSITIVE_NOTIFICATIONS default');
});

// ---- rendering the tip -------------------------------------------------------------
class Node {
  constructor(type, name) { this.nodeType = type; this.localName = this.nodeName = name; this.childNodes = []; this.parentNode = null; this.attributes = {}; this.style = {}; this.listeners = {}; }
  get firstChild() { return this.childNodes[0] || null; }
  get nextSibling() { const s = this.parentNode?.childNodes; return s ? s[s.indexOf(this) + 1] || null : null; }
  insertBefore(c, ref) { c.parentNode?.removeChild(c); const i = ref ? this.childNodes.indexOf(ref) : -1; i < 0 ? this.childNodes.push(c) : this.childNodes.splice(i, 0, c); c.parentNode = this; return c; }
  appendChild(c) { return this.insertBefore(c, null); }
  removeChild(c) { this.childNodes.splice(this.childNodes.indexOf(c), 1); c.parentNode = null; return c; }
  setAttribute(k, v) { this.attributes[k] = String(v); }
  removeAttribute(k) { delete this.attributes[k]; }
  addEventListener(t, f) { this.listeners[t] = f; }
  removeEventListener(t) { delete this.listeners[t]; }
  get textContent() { return this.data ?? this.childNodes.map(c => c.textContent).join(''); }
}
let selected = null, execResult = false;
// Set up only once the platform tests are done: platform.js wires up taps when it sees a document.
let domReady = false;
const dom = () => {
  if (domReady) return; domReady = true;
  globalThis.document = {
    createElement: t => new Node(1, t), createElementNS: (_, t) => new Node(1, t),
    createTextNode: t => Object.assign(new Node(3, '#text'), { data: String(t) }),
    createRange: () => ({ selectNodeContents(el) { this.el = el; } }),
    execCommand: () => execResult,
  };
  globalThis.window = { getSelection: () => ({ removeAllRanges() { selected = null; }, addRange(r) { selected = r.el; } }) };
};
const { h, render } = await import('preact');
const { act } = await import('preact/test-utils');
const root = new Node(1, 'div');
const all = (nd, pred, out = []) => { if (pred(nd)) out.push(nd); nd.childNodes.forEach(c => all(c, pred, out)); return out; };
const tip = async st => { dom(); const toasts = []; await act(() => render(h(HiddenTip, { st, toast: m => toasts.push(m) }), root)); return toasts; };
const text = () => root.textContent;
const click = b => { const k = Object.keys(b.listeners).find(t => t.toLowerCase() === 'click'); return b.listeners[k].call(b, { type: k, target: b }); };
const buttons = () => all(root, x => x.localName === 'button');
const codes = () => all(root, x => x.localName === 'code' && x.attributes['aria-label']);

test('tip: nothing when no purchase was hidden and Budget may not read hidden text', async () => {
  for (const sensitiveAllowed of [false, null, undefined]) {
    await tip({ listener: true, hiddenSeen: false, sensitiveAllowed });
    assert.equal(text(), '', String(sensitiveAllowed));
  }
  await tip({ listener: false, hiddenSeen: true, sensitiveAllowed: true });
  assert.equal(text(), '');
});

test('tip: hidden purchase, not allowed (false or unknown): why, Enhanced notifications, the advanced fix', async () => {
  for (const sensitiveAllowed of [false, null, undefined]) {
    await tip({ listener: true, hiddenSeen: true, sensitiveAllowed });
    const t = text();
    assert.match(t, /^Android hid a purchase's details/);
    assert.match(t, /"CORNER MART 4821"/);
    assert.match(t, /See this purchase in Google Wallet/);
    assert.match(t, /Enhanced notifications/);
    assert.match(t, /Advanced fix \(needs a computer with adb\)/);
    assert.match(t, /Budget still reads only Google Wallet notifications/);
    assert.doesNotMatch(t, /Budget can read hidden payment details/);
    assert.deepEqual(codes().map(c => c.textContent), ['adb shell appops set com.righttoown.budget RECEIVE_SENSITIVE_NOTIFICATIONS allow']);
    assert.equal(String(codes()[0].tabIndex ?? codes()[0].attributes.tabIndex ?? codes()[0].attributes.tabindex), '0', 'the command can be focused');
    assert.deepEqual(buttons().map(b => b.textContent), ['Open notification settings', 'Copy']);
    assert.equal(buttons()[1].attributes['aria-label'], 'Copy the adb command');
  }
});

test('tip: allowed: a confirmation and the undo command instead of the advanced fix', async () => {
  for (const hiddenSeen of [true, false]) {
    await tip({ listener: true, hiddenSeen, sensitiveAllowed: true });
    const t = text();
    assert.match(t, hiddenSeen ? /^Android hid a purchase's details/ : /^Hidden purchase details/);
    assert.match(t, /Budget can read hidden payment details on this phone\./);
    assert.doesNotMatch(t, /Advanced fix/);
    assert.deepEqual(codes().map(c => c.textContent), ['adb shell appops set com.righttoown.budget RECEIVE_SENSITIVE_NOTIFICATIONS default']);
    assert.equal(buttons().at(-1).attributes['aria-label'], 'Copy the undo command');
  }
});

test('copy: clipboard first; if it throws, the command is selected', async () => {
  const wrote = [];
  Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText: async t => { wrote.push(t); } } }, configurable: true });
  let toasts = await tip({ listener: true, hiddenSeen: true, sensitiveAllowed: false });
  await act(() => click(buttons().at(-1)));
  await new Promise(r => setTimeout(r, 0));
  assert.deepEqual(wrote, ['adb shell appops set com.righttoown.budget RECEIVE_SENSITIVE_NOTIFICATIONS allow']);
  assert.deepEqual(toasts, ['Command copied']);

  Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText: async () => { throw new Error('denied'); } } }, configurable: true });
  toasts = await tip({ listener: true, hiddenSeen: true, sensitiveAllowed: false });
  selected = null; execResult = false;
  await act(() => click(buttons().at(-1)));
  await new Promise(r => setTimeout(r, 0));
  assert.equal(selected, codes()[0], 'the command is selected for a long-press copy');
  assert.match(toasts[0], /selected/);

  execResult = true;
  assert.equal(await copyCommand('x', codes()[0]), 'Command copied', 'the old copy command worked');
  Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true });
  execResult = false;
  assert.match(await copyCommand('x', null), /Couldn't copy/);
  await act(() => render(null, root));
});
