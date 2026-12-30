// QA (signed screens follow-up): a safe ask() focuses Cancel on EVERY dialog, not just the first one
// since page load (autoFocus is applied once per document). DialogCard focuses through a ref in an
// effect each time a dialog opens. Rendered with the real Preact into a tiny fake DOM (no jsdom here).
// Run from budget/web: node --test test/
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

// Just enough DOM for Preact to create, patch and remove elements, and for focus() to be seen.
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
  // As a browser does it: focusing scrolls every scrolling ancestor until the element shows (here: to "the
  // end", 500), unless preventScroll is given, which an old WebView ignores (doc.oldWebView).
  focus(o) { doc.activeElement = this; this.focusOpts = o; if (!o?.preventScroll || doc.oldWebView) for (let n = this.parentNode; n; n = n.parentNode) n.scrollTop = 500; }
  get textContent() { return this.data ?? this.childNodes.map(c => c.textContent).join(''); }
}
const doc = {
  activeElement: null,
  createElement: n => new Node(1, n),
  createElementNS: (_, n) => new Node(1, n),
  createTextNode: t => Object.assign(new Node(3, '#text'), { data: String(t) }),
};
globalThis.document = doc;

const { h, render } = await import('preact');
const { act } = await import('preact/test-utils');
const { DialogCard } = await import('../src/DialogCard.jsx');

const root = new Node(1, 'div');
const find = (n, pred) => (pred(n) ? n : n.childNodes.reduce((f, c) => f || find(c, pred), null));
const button = label => find(root, n => n.localName === 'button' && n.textContent === label);
const show = d => act(() => render(d ? h(DialogCard, { d, done: () => {} }) : null, root));

test('safe dialogs focus Cancel every time, not only the first time since page load', async () => {
  for (let i = 0; i < 3; i++) {
    await show(null);   // DialogHost removes the card between dialogs
    doc.activeElement = null;
    await show({ message: 'Trust the new key? ' + i, cancel: 'Cancel', ok: 'Trust', safe: true });
    assert.equal(doc.activeElement, button('Cancel'), 'dialog ' + (i + 1));
  }
});

test('a second dialog straight after the first (same card, new question) moves the focus again', async () => {
  await show({ message: 'Delete this?', cancel: 'Cancel', ok: 'Delete' });
  assert.equal(doc.activeElement, button('Delete'));   // ordinary questions: the confirm button
  await show({ message: 'Install screens?', cancel: 'Cancel', ok: 'Install', safe: true });
  assert.equal(doc.activeElement, button('Cancel'));
  await show({ message: 'Saved.', cancel: null, ok: 'OK', safe: true });   // tell(): only OK to focus
  assert.equal(doc.activeElement, button('OK'));
  await show(null);
});

test('N1: a dialog opens scrolled to its top: focusing the default button does not scroll the card to its end', async () => {
  const card = () => find(root, n => n.attributes.class === 'dialog');
  const long = { title: 'Fill this check', message: 'Assign $1,180.00 to 8 categories for this paycheck?\n\n' + ['Rent', 'Electric', 'Internet', 'Phone', 'Groceries'].map(n => `• ${n}: +$10.00`).join('\n'), cancel: 'Cancel', ok: 'Fill', alt: 'Whole month instead · $2,000.00', note: 'Can wait for a later paycheck: $500.00 (Fuel).' };
  for (const oldWebView of [false, true]) {
    doc.oldWebView = oldWebView;
    await show(null);
    doc.activeElement = null;
    await show(long);
    assert.ok(doc.activeElement === button('Fill'), 'the confirm button still has the focus');
    assert.ok(button('Fill').focusOpts?.preventScroll === true, 'focused without scrolling');
    assert.ok(card().scrollTop === 0, `the card is at its top (old WebView: ${oldWebView}), scrollTop ${card().scrollTop}`);
    // The same card asked again (a second question straight after): at its top again.
    card().scrollTop = 300;
    await show({ ...long, message: 'Again?', safe: true });
    assert.ok(doc.activeElement === button('Cancel') && card().scrollTop === 0, 'second question: Cancel focused, card at its top');
  }
  doc.oldWebView = false;
  await show(null);
});
