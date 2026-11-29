// v1.73.3 QA follow-up, web side. Run from budget/web:  node --test test/
// 1. Large text in the Android app: the phone's font size reaches the WebView as text zoom, which
//    enlarges text but not em/rem/ch lengths, so em widths and em breakpoints never followed it.
//    Quick add's account/date row, its button row and Settings' card list now wrap by content size;
//    this checks the stylesheet keeps them that way (the layout itself was checked on an emulator).
// 2. ui.theme: with a dialog's see-through overlay over the bottom of the screen, the colour sent is
//    the page colour with the overlay blended in, and opening or closing a dialog re-sends it.
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const platform = `const S = globalThis.__lt;
  export const hasUiTheme = () => S.bridge >= 15;
  export const hasUiThemeTop = () => S.bridge >= 16;
  export const setUiTheme = (dark, background) => { S.calls.push({ dark: !!dark, background }); return Promise.resolve({ ok: true }); };`;
const hooks = `export async function resolve(spec, ctx, next) {
  if (spec === './platform.js' && ctx.parentURL?.includes('/src/navtheme.js')) return { url: 'data:text/javascript,' + encodeURIComponent(${JSON.stringify(platform)} + '\\n// ' + (ctx.parentURL.split('?')[1] || '')), shortCircuit: true };
  return next(spec, ctx);
}`;
register('data:text/javascript,' + encodeURIComponent(hooks));
const S = globalThis.__lt = { bridge: 15, calls: [] };
let n = 0;
const themeModule = (bridge = 15) => { S.bridge = bridge; S.calls = []; return import('../src/navtheme.js?lt' + ++n); };

// ---- 1. stylesheet ---------------------------------------------------------------------------------------
const css = readFileSync(new URL('../src/app.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const rules = sel => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(m => m[1].split(',').some(s => s.trim() === sel)).map(m => m[2]).join(';');

test('account and date: content-sized, no em widths; the date input is never narrower than its text', () => {
  const acct = rules('.acctdate .field.acctf'), date = rules('.acctdate .field.datef input[type=date]');
  assert.doesNotMatch(acct + date, /\d(\.\d+)?(em|rem|ch)\b/, 'no em/rem/ch sizes');
  assert.match(acct, /flex:\s*\d+\s+1\s+auto/, 'account basis is its content');
  assert.match(date, /min-width:\s*max-content/);
  assert.match(rules('.acctdate .field.acctf .pickbtn .pv'), /white-space:\s*normal/, 'a long name wraps on its own line instead of being cut');
});

test('Quick add buttons: the row wraps and Save keeps at least its word\'s width', () => {
  assert.match(rules('.padclosed'), /flex-wrap:\s*wrap/);
  assert.match(rules('.padclosed > *'), /min-width:\s*auto/);
  const qa = readFileSync(new URL('../src/views/QuickAdd.jsx', import.meta.url), 'utf8');
  assert.doesNotMatch(qa, /class="save" style="flex:1"/, 'no inline flex:1 squeezing Save');
  assert.match(rules('.sheet .pad button'), /height:\s*auto/, 'keypad keys grow for wrapped words');
});

test('learned cards: flex-wrap by content, no em container query', () => {
  assert.doesNotMatch(css, /@container[^{]*\d(\.\d+)?em/, 'no em container queries left');
  assert.match(rules('.cardrow'), /flex-wrap:\s*wrap/);
  const sel = rules('.cardrow > .selectbtn');
  assert.match(sel, /max-width:\s*100%/);
  assert.match(sel, /flex:\s*1\s+1\s+auto/, 'the account keeps its whole name\'s width, up to the row');
  assert.match(rules('.cardrow > .selectbtn .pv'), /overflow-wrap:\s*break-word/, 'wraps at spaces, not letter by letter');
});

// v1.73.4: Quick add's category showed "Choose a c…" beside Split at font scale 2.0.
test("Quick add category: the label wraps beside Category and Split instead of being cut", () => {
  const span = rules('.sheet.addsheet button.catbtn span:first-child');
  assert.match(span, /white-space:\s*normal/);
  assert.match(span, /overflow-wrap:\s*anywhere/, 'a word wider than the room still fits');
  assert.match(rules('button.catbtn'), /flex:\s*1 1 0/, 'the button keeps its place between the label and Split (no line of its own)');
  const qa = readFileSync(new URL('../src/views/QuickAdd.jsx', import.meta.url), 'utf8');
  assert.match(qa, /<div class="field big">\s*<span class="lbl">Category<\/span>\s*<CatInput[\s\S]*?>Split<\/button>}\s*<\/div>/, 'Split stays in the category field');
});

// v1.73.4: the group rename box was 12em (156px) wide, showing one word of a long name at font scale 2.0.
test('group rename: sized by its characters (size), not em', () => {
  const g = rules('input.grpname');
  assert.doesNotMatch(g, /width:\s*\d+(\.\d+)?(em|rem|ch)\b/);
  assert.match(g, /width:\s*auto/);
  assert.match(g, /max-width:\s*100%/);
  const b = readFileSync(new URL('../src/views/Budget.jsx', import.meta.url), 'utf8');
  assert.match(b, /class="grpname"[^>]*size=\{grpSize\(g\.name\)\}/);
  assert.match(b, /onInput=\{e => \{ e\.target\.size = grpSize\(e\.target\.value\); \}\}/, 'grows as you type');
  const grpSize = eval(b.match(/const grpSize = (name => [^;]+);/)[1]);
  assert.equal(grpSize('Bills'), 16, 'the old width at least');
  assert.equal(grpSize('Household and Family Essentials'), 27);
  assert.equal(grpSize(undefined), 16);
  assert.ok(grpSize('x'.repeat(60)) > grpSize('x'.repeat(40)), 'grows with the name');
  // While renaming, the "… left" amount may take a line of its own so the box can use the whole row.
  assert.match(b, /class=\{'row between grphead' \+ \(renamingGroup === g\.id \? ' grprename' : ''\)\}/);
  assert.match(rules('.row.grprename'), /flex-wrap:\s*wrap/);
  assert.match(rules('.row.grprename > .eyebrow:first-child'), /max-width:\s*100%/);
});

// Checked at font scale 2.0 on an emulator and left alone: these em sizes are minimums or flex bases that
// content overrides, so nothing clips (the date column grows past 5.3em; the rows wrap by content).
test('Cover sheet rows: em minimums/bases stay overridable by content', () => {
  assert.match(rules('.tlrow'), /flex-wrap:\s*wrap/);
  assert.match(rules('.srow'), /flex-wrap:\s*wrap/);
  assert.match(rules('.tlrow .when'), /flex:\s*0 0 auto/, 'the date column is its content\'s width, 5.3em only a minimum');
  assert.match(rules('.coversheet .coverlast .coverpick'), /flex-wrap:\s*wrap/);
  assert.match(rules('.tlrow .act'), /max-width:\s*100%/);
});

// ---- 2. ui.theme under a dialog --------------------------------------------------------------------------
function fakeWindow({ dark = false, stack = [], styles = {} } = {}) {
  const listeners = {};
  const observers = [];
  const el = cls => ({ cls, parentElement: null });
  const html = el('html'), body = el('body');
  body.parentElement = html;
  const w = {
    innerWidth: 400, innerHeight: 800, stack, styles,
    matchMedia: () => ({ matches: dark, addEventListener() {}, removeEventListener() {} }),
    document: { body, documentElement: html, elementsFromPoint: () => w.stack.map(c => (typeof c === 'string' ? el(c) : c)), elementFromPoint: () => null },
    getComputedStyle: e => ({ backgroundColor: 'rgba(0, 0, 0, 0)', opacity: '1', ...(w.styles[e.cls] || {}) }),
    addEventListener: (t, f) => { (listeners[t] ||= new Set()).add(f); }, removeEventListener: (t, f) => listeners[t]?.delete(f),
    requestAnimationFrame: f => f(),
    MutationObserver: class { constructor(f) { this.f = f; observers.push(this); } observe(t, o) { this.t = t; this.o = o; } disconnect() { this.off = true; } },
    observers,
  };
  return w;
}

test('parseColor reads alpha; toHex still skips see-through colours', async () => {
  const T = await themeModule();
  assert.deepEqual(T.parseColor('rgba(15, 23, 42, 0.45)'), { r: 15, g: 23, b: 42, a: 0.45 });
  assert.deepEqual(T.parseColor('rgb(15 23 42 / 45%)'), { r: 15, g: 23, b: 42, a: 0.45 });
  assert.deepEqual(T.parseColor('#fff'), { r: 255, g: 255, b: 255, a: 1 });
  assert.equal(T.parseColor('transparent').a, 0);
  assert.equal(T.parseColor('nonsense'), null);
  assert.equal(T.toHex('rgba(15, 23, 42, .45)'), null);
  assert.equal(T.toHex('rgb(244, 245, 247)'), '#f4f5f7');
});

test('a dialog overlay over the bottom: its colour is blended over the solid colour under it', async () => {
  const T = await themeModule();
  const w = fakeWindow({
    stack: ['scrim', 'bbar', 'body', 'html'],
    styles: { scrim: { backgroundColor: 'rgba(15, 23, 42, 0.45)' }, bbar: { backgroundColor: 'rgb(255, 255, 255)' }, body: { backgroundColor: 'rgb(244, 245, 247)' } },
  });
  // 255 * .55 + (15, 23, 42) * .45 = (147, 151, 159)
  assert.deepEqual(T.currentTheme(w), { dark: false, background: '#93979f' });
  w.stack = ['bbar', 'body', 'html'];
  assert.deepEqual(T.currentTheme(w), { dark: false, background: '#ffffff' }, 'closed: the bar\'s own colour');
  w.styles.scrim.opacity = '0';
  w.stack = ['scrim', 'bbar'];
  assert.equal(T.currentTheme(w).background, '#ffffff', 'an overlay faded to nothing changes nothing');
});

test('a sheet covering the bottom: the sheet\'s solid colour, not the overlay\'s', async () => {
  const T = await themeModule();
  const w = fakeWindow({ dark: true, stack: ['sheet', 'scrim', 'body'], styles: { sheet: { backgroundColor: 'rgb(30, 41, 59)' }, scrim: { backgroundColor: 'rgba(15, 23, 42, 0.45)' }, body: { backgroundColor: 'rgb(15, 23, 42)' } } });
  assert.deepEqual(T.currentTheme(w), { dark: true, background: '#1e293b' });
});

test('a dialog overlay (.scrim) added or removed anywhere in the page re-sends the theme; other changes don\'t', async () => {
  const T = await themeModule();
  const w = fakeWindow({ stack: ['bbar'], styles: { bbar: { backgroundColor: 'rgb(255, 255, 255)' }, scrim: { backgroundColor: 'rgba(15, 23, 42, 0.45)' } } });
  const stop = T.watchTheme(w);
  assert.deepEqual(S.calls, [{ dark: false, background: '#ffffff' }]);
  const mo = w.observers[0];
  assert.equal(mo.t, w.document.body);
  assert.deepEqual(mo.o, { childList: true, subtree: true });
  const scrim = { nodeType: 1, classList: { contains: c => c === 'scrim' } };
  const wrapper = { nodeType: 1, classList: { contains: () => false }, querySelector: q => (q === '.scrim' ? scrim : null) };
  const other = { nodeType: 1, classList: { contains: () => false }, querySelector: () => null };
  w.stack = ['scrim', 'bbar'];
  mo.f([{ addedNodes: [other], removedNodes: [] }]);
  assert.equal(S.calls.length, 1, 'an ordinary re-render: not checked');
  mo.f([{ addedNodes: [wrapper], removedNodes: [] }]);
  assert.deepEqual(S.calls.at(-1), { dark: false, background: '#93979f' }, 'dialog opened: the dimmed colour');
  w.stack = ['bbar'];
  mo.f([{ addedNodes: [], removedNodes: [scrim] }]);
  assert.deepEqual(S.calls.at(-1), { dark: false, background: '#ffffff' }, 'closed: back to the bar');
  assert.equal(S.calls.length, 3);
  stop();
  assert.equal(mo.off, true, 'stopped');
});
