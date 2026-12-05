// Hide balances, 1.74.5: the eye button follows the setting, a peek isn't a tap, and amount boxes blur at
// rest. Run from budget/web:  node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const SRC = new URL('../src/', import.meta.url);
const read = f => readFileSync(new URL(f, SRC), 'utf8');
const css = read('app.css').replace(/\/\*[\s\S]*?\*\//g, '');

// ---- the eye button -----------------------------------------------------------------------------------
test('the eye button follows Hide balances wherever it changes (Settings › Privacy too)', () => {
  const src = read('main.jsx');
  const eye = src.slice(src.indexOf('function EyeToggle()'), src.indexOf('\n}\n', src.indexOf('function EyeToggle()')));
  assert.match(eye, /addEventListener\('budget:privacy', f\)/, 'listens for the setting changing');
  assert.match(eye, /removeEventListener\('budget:privacy', f\)/, 'and stops listening when it goes');
  assert.match(eye, /const f = \(\) => setHidden\(moneyHidden\(\)\)/, 're-reads the setting, not its own copy');
  // Its tap flips what's saved now, so the first tap after Settings changed it does something.
  assert.match(eye, /const flip = \(\) => \{ const on = !moneyHidden\(\); setMoneyHidden\(on\); setHidden\(on\); \}/);
  // And Settings' checkbox follows the eye.
  const settings = read('views/Settings.jsx');
  const priv = settings.slice(settings.indexOf('function Privacy()'), settings.indexOf('function Privacy()') + 800);
  assert.match(priv, /addEventListener\('budget:privacy', f\)/);
});

test('setMoneyHidden tells the page (budget:privacy), which the eye listens for', async () => {
  const p = await import('../src/platform.js?eye');   // loaded outside a page; the page globals come next
  const store = new Map(), events = [], cls = new Set();
  globalThis.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  globalThis.document = { documentElement: { classList: { toggle: (c, on) => (on ? cls.add(c) : cls.delete(c)) } } };
  globalThis.window = globalThis;
  globalThis.dispatchEvent = e => events.push(e.type);
  try {
    p.setMoneyHidden(true);
    assert.equal(p.moneyHidden(), true);
    assert.ok(cls.has('hide-money'));
    assert.deepEqual(events, ['budget:privacy']);
    p.setMoneyHidden(false);
    assert.equal(p.moneyHidden(), false);
    assert.deepEqual(events, ['budget:privacy', 'budget:privacy']);
  } finally {
    for (const k of ['localStorage', 'document', 'window', 'dispatchEvent']) delete globalThis[k];
  }
});

// ---- press and hold to peek is not a tap ---------------------------------------------------------------
const { installPeek, PEEK_MS } = await import('../src/platform.js?peek');

function fakeDoc(hidden = true) {
  const html = { classList: new Set(hidden ? ['hide-money'] : []) };
  html.classList.contains = html.classList.has;
  const peeked = new Set();
  const amount = { classList: { add: c => c === 'peek' && peeked.add(amount), remove: c => c === 'peek' && peeked.delete(amount) } };
  const tile = { closest: s => (s === '.money' ? null : tile) };   // the tile's padding, outside the amount
  const inAmount = { closest: s => (s === '.money' ? amount : null) };
  const doc = { documentElement: html, addEventListener() {}, querySelectorAll: () => [...peeked] };
  return { doc, peeked, amount, inAmount, tile };
}
const click = () => { const e = { prevented: false, stopped: false, preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; } }; return e; };

test('a held press on a hidden amount peeks, and the click it ends with (mouse) is dropped', () => {
  let t = 1000;
  const f = fakeDoc(), h = installPeek(f.doc, () => t);
  h.onDown({ target: f.inAmount });
  assert.ok(f.peeked.has(f.amount), 'peeking while held');
  t += PEEK_MS + 200;
  h.onUp();
  assert.equal(f.peeked.size, 0, 'blurred again on release');
  const e = click(); h.onClick(e);
  assert.ok(e.prevented && e.stopped, 'the category tile is not picked');
  // The next ordinary tap still works.
  h.onDown({ target: f.inAmount }); t += 80; h.onUp();
  const e2 = click(); h.onClick(e2);
  assert.ok(!e2.prevented && !e2.stopped, 'a short tap on the amount picks');
});

test('a short tap on a hidden amount is a tap; a tap outside the amount is untouched', () => {
  let t = 0;
  const f = fakeDoc(), h = installPeek(f.doc, () => t);
  h.onDown({ target: f.inAmount }); t += PEEK_MS - 100; h.onUp();
  const e = click(); h.onClick(e);
  assert.ok(!e.prevented && !e.stopped);
  h.onDown({ target: f.tile }); t += 2000; h.onUp();
  const e2 = click(); h.onClick(e2);
  assert.ok(!e2.prevented, 'a long press on the tile name is not a peek');
});

test('touch: a long press with no click after it (Android) never swallows the next tap', () => {
  let t = 0;
  const f = fakeDoc(), h = installPeek(f.doc, () => t);
  h.onDown({ target: f.inAmount }); t += 900; h.onUp();   // no click follows on touch
  t += 3000;
  h.onDown({ target: f.tile }); t += 60; h.onUp();
  const e = click(); h.onClick(e);
  assert.ok(!e.prevented, 'the next tap picks');
  // A press that turns into a scroll is cancelled: no swallow either.
  h.onDown({ target: f.inAmount }); t += 900; h.onCancel();
  const e2 = click(); h.onClick(e2);
  assert.ok(!e2.prevented);
  assert.equal(f.peeked.size, 0);
});

test('with Hide balances off, pressing an amount neither peeks nor drops a click', () => {
  let t = 0;
  const f = fakeDoc(false), h = installPeek(f.doc, () => t);
  h.onDown({ target: f.inAmount });
  assert.equal(f.peeked.size, 0);
  t += 2000; h.onUp();
  const e = click(); h.onClick(e);
  assert.ok(!e.prevented);
});

// ---- amount boxes ---------------------------------------------------------------------------------------
// A box holding an amount you already have (not one you're typing from scratch) is class "money": its text
// blurs at rest and is readable while focused. Quick add's big amount (.typing) stays readable throughout.
const BOXES = [
  ['views/Grid.jsx', /<input class="num cellin money" inputMode="decimal"/, 'Budget table Assigned cell (wide screens)'],
  ['views/Grid.jsx', /<span class="lbl">Assigned<\/span><input class="num money"/, 'Budget table cell sheet (phones)'],
  ['views/Budget.jsx', /<input class="num money" inputMode="decimal" value=\{val \?\? \(c\.assigned \/ 100\)/, 'category sheet, Assigned this month'],
  ['views/Budget.jsx', /'Monthly target'\}<input class="num money"/, 'category sheet, target'],
  ['views/Budget.jsx', /'Target each month'\}<input class="money"/, 'Needs, target'],
  ['views/Budget.jsx', /Amount to hold<\/span><input class="num money"/, 'Hold amount'],
  ['views/Budget.jsx', /<span class="lbl">Amount<\/span><input class="num money" inputMode="decimal" value=\{val\}/, 'Move amount'],
  ['views/Debt.jsx', /return <input class=\{money \? 'money' : undefined\}/, 'Debt planner box'],
  ['views/Debt.jsx', /Minimum a month<Draft money value=/, 'Debt planner minimum'],
  ['views/Debt.jsx', /on top of the minimums<input class="money"/, 'Debt planner extra'],
  ['views/Scheduled.jsx', /<span class="lbl">Amount<\/span><input class="num money"/, 'Scheduled editor amount'],
  ['views/Accounts.jsx', /<input class="num money" inputMode="decimal" value=\{stmt\}/, 'reconcile balance'],
  ['views/Accounts.jsx', /Minimum payment<input class="num money" inputMode="decimal" value=\{ed\.min\}/, 'account minimum payment'],
  ['views/TipClear.jsx', /<input class="money" inputMode="decimal" autofocus placeholder=\{\(total \/ 100\)/, 'tip clear (the amount is its placeholder)'],
  ['views/QuickAdd.jsx', /<input class="num money" inputMode="decimal" style="width:96px/, 'Quick add split amounts'],
];
for (const [f, re, what] of BOXES) test(`amount box blurs at rest: ${what}`, () => assert.match(read(f), re));

test('amount boxes blur their text at rest, not while focused; a placeholder amount stays blurred', () => {
  const rule = sel => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(m => m[1].split(',').some(s => s.trim() === sel)).map(m => m[2]).join(';');
  const rest = rule('.hide-money input.money:not(:focus):not(.peek)');
  assert.match(rest, /color: transparent/);
  assert.match(rest, /text-shadow: 0 0 calc\(max\(14px, \.8em\) \* var\(--tz, 1\)\) var\(--ink\)/);
  assert.match(rule('.hide-money input.money::placeholder'), /color: transparent; text-shadow:/);
  // Only the resting rule hides the text: nothing blurs a focused box.
  assert.doesNotMatch(css, /input\.money:focus[^{,]*\{[^}]*(transparent|blur)/);
  // Quick add's amount box has no input.money resting rule applied to it: it's a div.
  assert.match(read('views/QuickAdd.jsx'), /<div class=\{'amt money typing ' \+/);
});

// ---- large text ----------------------------------------------------------------------------------------
test('the blur grows with the phone\'s font size (text zoom), measured into --tz', () => {
  assert.match(css, /\.hide-money \.money \{ filter: blur\(calc\(max\(7px, \.38em\) \* var\(--tz, 1\)\)\);/);
  const p = read('platform.js');
  assert.match(p, /document\.documentElement\.style\.setProperty\('--tz'/);
  assert.match(p, /addEventListener\('resize', measureTextZoom\)/);
});
