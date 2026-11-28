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
  focus() { doc.activeElement = this; }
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
