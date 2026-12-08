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

// Category sheet QA: the category sheet at font scale 2.0 showed "Clos", amounts cut to "-$8…", and the Goal /
// Monthly target row ran 41px off the sheet (layout checked on an emulator at 1.0, 1.3, 1.5 and 2.0).
test('category sheet: Close keeps its word, the name flows under it, the amounts wrap to fewer columns, Goal/target and the spending header wrap', () => {
  const b = readFileSync(new URL('../src/views/Budget.jsx', import.meta.url), 'utf8');
  // Close comes first so it can float top right; the name flows around it and then takes the whole width
  // under it, instead of a narrow column beside a 108px Close (QA: "Fictio/nal" at 320px, font 2.0).
  assert.match(b, /<div class="catdetail-head">\s*<button class="ghost" onClick=\{onClose\}>Close<\/button>\s*<b class="catdetail-name"><Icon data=\{data\} c=\{c\} \/>\{c\.name\}<\/b>\s*<span class="head">/,
    'Close, then the name (icon inline), then the group line, in one block');
  assert.match(rules('.catdetail-head'), /display:\s*flow-root/, 'the header holds its floated Close');
  const close = rules('.catdetail-head > button');
  assert.match(close, /float:\s*right/);
  assert.match(close, /min-height:\s*48px/, '48px tap target');
  assert.match(close, /margin:\s*-4px 0 -4px 8px/, 'the extra height hangs outside the 40px row, so normal text looks the same');
  const name = rules('.catdetail-name');
  assert.match(name, /display:\s*block/, 'not a flex row: text flows around Close and the icon sits on the first line');
  assert.match(name, /overflow-wrap:\s*break-word/, 'a word moves under Close before it is broken; only a word longer than a line breaks');
  assert.doesNotMatch(name, /anywhere/, 'anywhere split ordinary words beside Close');
  assert.match(rules('.catdetail-name > .cicon'), /vertical-align:/, 'the icon stays centred on a one-line name');
  // "Spending · 6 months" and "avg $X/mo · target $Y" ran 26px off a 320px sheet at font 2.0.
  assert.match(b, /<div class="row between trendhead"><span class="eyebrow">Spending · 6 months<\/span>/);
  assert.match(rules('.row.trendhead'), /flex-wrap:\s*wrap/);
  const nums = rules('.catdetail-nums'), tile = rules('.catdetail-nums > div');
  assert.doesNotMatch(nums, /grid-template-columns/, 'no fixed three columns');
  assert.match(nums, /display:\s*flex/);
  assert.match(nums, /flex-wrap:\s*wrap/);
  assert.match(tile, /flex:\s*1 1 0(px)?\b/, 'equal thirds while they fit');
  assert.match(tile, /min-width:\s*max-content/, 'a tile is never narrower than its amount, so it wraps instead of cutting it');
  assert.match(rules('.catdetail .grid2'), /flex-wrap:\s*wrap/);
  const g = rules('.catdetail .grid2 > *');
  assert.match(g, /max-width:\s*100%/, 'at least its content (the select\'s longest option), but never wider than the sheet');
  assert.doesNotMatch(g, /min-width:\s*0/, 'a select narrower than its option would cut it: wrap instead');
  assert.match(g, /flex:\s*1 1 calc\(\d+(\.\d+)?em \* var\(--tz, 1\)\)/, 'the wrap point follows the phone\'s text zoom');
});

// ---- 1.74.12: large text, layout, keyboard and screen reader (checked on an emulator's WebView at font
// scale 1.0/1.3/1.5/2.0, 412 and 320px wide, light and dark, Hide balances on and off) -------------------
const src = f => readFileSync(new URL('../src/' + f, import.meta.url), 'utf8');
const rulesIn = (sel, text = css) => [...text.replace(/@media[^{]*\{(?:[^{}]*\{[^}]*\})*\s*\}/g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  .filter(m => m[1].split(',').some(s => s.trim() === sel)).map(m => m[2]).join(';');

test('Scheduled rows wrap like Budget\'s Due rows (one word a line and the amount over the date at font 2.0)', () => {
  const s = src('views/Scheduled.jsx');
  assert.match(s, /<div class="due duewrap" key=\{s\.id\}>/);
  assert.match(s, /<span class="dueacts">\s*<span class=\{'money ' \+ \(s\.amount > 0 \? 'pos' : ''\)\}[^\n]*\n\s*\{s\.next_date <= today\(\)[^\n]*Post<\/button>\}\s*<\/span>/, 'the amount and Post move together');
  assert.match(s, /<div class="row between" style="flex-wrap:wrap"><span class="eyebrow">Net per month<\/span><b [^>]*style="margin-left:auto">/, 'Net per month: the amount takes its own line rather than running off');
});

test('Reports: a table too wide for large text shows an edge shadow where it scrolls; print has none', () => {
  const t = rulesIn('.report-page .tscroll');
  assert.match(t, /overflow-x:\s*auto/);
  assert.equal((t.match(/no-repeat local/g) || []).length, 2, 'covers that move with the table (hide the shadow at an end you reached)');
  assert.equal((t.match(/no-repeat scroll/g) || []).length, 2, 'shadows fixed at the edges');
  assert.match(css, /@media print \{ \.report-page \.tscroll \{ overflow: visible; background: none; \} \}/);
});

test('category sheet: Recent rows, the schedule link, a long name beside Close, the trend average', () => {
  // Recent: the payee keeps ~10em (x text zoom) beside the amount and ✕, else they go under it.
  assert.match(rulesIn('.recentwrap .txrow'), /flex-wrap:\s*wrap/);
  assert.equal(rulesIn('.recentwrap .txrow .main').trim(), 'flex: 1 1 calc(10em * var(--tz, 1));');
  assert.match(rulesIn('.recentwrap .txrow > .recacts'), /display: flex; align-items: center; gap: 12px; flex: none; margin-left: auto/, 'the amount and ✕ move as one');
  assert.match(src('views/Budget.jsx'), /<span class="recacts">\s*<span class=\{'money '[^\n]*\{fmt\(t\.amount\)\}<\/span>\s*<button class="ghost"[^\n]*aria-label="Delete"[^\n]*✕<\/button>\s*<\/span>/);
  assert.match(src('views/Budget.jsx'), /<div class="recentwrap"><RecentForCategory /);
  // The schedule link was flex-shrunk to 8px in the scrolling sheet, its text on "Name".
  assert.match(rulesIn('.catdetail .schedlink'), /flex-shrink:\s*0/);
  // Close's float ends a little sooner as the text zoom grows: exactly -4px at normal text.
  const mb = rulesIn('.catdetail-head > button').match(/margin-bottom:\s*min\(-4px, calc\((\d+)px - (\d+)px \* var\(--tz, 1\)\)\)/);
  assert.ok(mb, 'margin-bottom follows --tz');
  const at = tz => Math.min(-4, Number(mb[1]) - Number(mb[2]) * tz);
  assert.equal(at(1), -4, 'normal text: as before');
  assert.equal(at(0.85), -4, 'small text: as before');
  // Close is max(48, 1.4 x 15px x tz + 18px) tall, drawn 4px above the name's first line (18px x 1.4 x tz).
  for (const tz of [1.5, 2]) assert.ok(Math.max(48, 21 * tz + 18) - 4 + at(tz) <= 25.2 * tz, `at ${tz} line 2 starts below Close`);
  assert.match(rulesIn('.row.trendhead > .head'), /text-align:\s*end/, 'the average stays right when it wraps');
});

test('card Ready to pay: Of balance keeps its width (it ran under Pay)', () => {
  assert.match(rulesIn('.row.covhead > .col'), /min-width:\s*auto/);
  assert.match(css, /\.row > \* \{ min-width: 0; \}/, 'what it overrides');
});

test('Money check: Show › / Fix › / Hide keep their line; the bars look as before', () => {
  assert.match(rulesIn('button.warn > :last-child'), /flex:\s*none;\s*white-space:\s*nowrap/);
  assert.match(rulesIn('button.warn'), /min-height:\s*0/, 'the old div bars\' height, not a button\'s 40px');
  assert.match(rulesIn('button.warn::before'), /inset:\s*-4px 0/, 'a taller touch area inside the 8px gaps');
});

test('Age of money: a 48px tap area that doesn\'t move the header or reach into Ready to assign', () => {
  assert.match(rulesIn('.aomline'), /position:\s*relative/);
  const b = rulesIn('.aomline::before');
  assert.match(b, /top:\s*0/, 'not up into Ready to assign');
  assert.match(b, /bottom:\s*-15px/, '33px drawn + 15px = 48px');
  assert.match(b, /right:\s*12px/, 'clear of Hold for … beside it on a narrow phone');
});

test('category picker tiles show the whole name (two lines cut long names at large text)', () => {
  const nm = rulesIn('.ctile .nm');
  assert.doesNotMatch(nm, /line-clamp|overflow:\s*hidden/);
  assert.match(nm, /overflow-wrap:\s*anywhere/);
});

test('Money check toggles are buttons that say whether they\'re open', () => {
  const b = src('views/Budget.jsx');
  assert.doesNotMatch(b, /<div class="warn[^"]*" onClick/, 'no clickable div bars left');
  // v1.76: the overspent and rolling-card toggles left with the overspending (status tiles).
  for (const st of ['tipsOpen', 'uncatOpen', 'dupOpen'])
    assert.match(b, new RegExp(`<button type="button" class="warn[^"]*" aria-expanded=\\{${st}\\} onClick=\\{\\(\\) => set\\w+\\(o => !o\\)\\}>`), st);
  // The › is decoration: TalkBack reads "Show" / "Fix" with the expanded state.
  assert.equal((b.match(/<>(Show|Fix)<span aria-hidden="true"> ›<\/span><\/>/g) || []).length, 3);
});

test('category sheet: focus moves in, Tab stays inside, the page behind is inert, focus goes back on close', () => {
  const m = src('main.jsx'), b = src('views/Budget.jsx');
  assert.match(m, /<div inert=\{sheet \|\| whatsNew \|\| menu \|\| pageInert \? true : undefined\}>\{view\}<\/div>/);
  assert.match(m, /export function useSheetFocus\(ref\)/);
  const f = m.slice(m.indexOf('export function useSheetFocus'), m.indexOf('\ndocument.addEventListener', m.indexOf('export function useSheetFocus')));
  assert.match(f, /const before = document\.activeElement;/);
  assert.match(f, /setPageInert\(\+\+pageInertCount\)/);
  assert.match(f, /setPageInert\(--pageInertCount\)/);
  assert.match(f, /e\.key !== 'Tab'/);
  assert.match(f, /before\.focus\(/);
  const sheet = b.slice(b.indexOf('function CatSheet('), b.indexOf('\n}\n', b.indexOf('function CatSheet(')));
  assert.match(sheet, /useSheetFocus\(ref\);/);
  assert.match(sheet, /<div class="sheet catdetail" role="dialog" aria-modal="true" aria-label=\{c\.name\} ref=\{ref\} tabIndex=\{-1\}>/);
});
