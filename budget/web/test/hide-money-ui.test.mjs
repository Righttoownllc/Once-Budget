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
  ['views/Grid.jsx', /<span class="mbox inl"><input class="num cellin money" inputMode="decimal"/, 'Budget table Assigned cell (wide screens)'],
  ['views/Grid.jsx', /<span class="lbl">Assigned<\/span><input class="num money"/, 'Budget table cell sheet (phones)'],
  ['views/Budget.jsx', /<span class="mbox"><input class="num money" inputMode="decimal" value=\{val \?\? \(c\.assigned \/ 100\)/, 'category sheet, Assigned this month'],
  ['views/Budget.jsx', /'Monthly target'\}<span class="mbox"><input class="num money"/, 'category sheet, target'],
  ['views/Budget.jsx', /'Target each month'\}<span class="mbox"><input class="money"/, 'Needs, target'],
  ['views/Budget.jsx', /Amount to hold<\/span><input class="num money"/, 'Hold amount'],
  ['views/Budget.jsx', /<span class="lbl">Amount<\/span><input class="num money" inputMode="decimal" value=\{val\}/, 'Move amount'],
  ['views/Debt.jsx', /const box = <input class=\{money \? 'money' : undefined\}[^\n]*\n\s*return money \? <span class="mbox">\{box\}<\/span> : box;/, 'Debt planner box'],
  ['views/Debt.jsx', /Minimum a month<Draft money value=/, 'Debt planner minimum'],
  ['views/Debt.jsx', /on top of the minimums<span class="mbox"><input class="money"/, 'Debt planner extra'],
  ['views/Scheduled.jsx', /<span class="lbl">Amount<\/span><input class="num money"/, 'Scheduled editor amount'],
  ['views/Accounts.jsx', /<span class="mbox"><input class="num money" inputMode="decimal" value=\{stmt\}/, 'reconcile balance'],
  ['views/Accounts.jsx', /Minimum payment<span class="mbox"><input class="num money" inputMode="decimal" value=\{ed\.min\}/, 'account minimum payment'],
  ['views/TipClear.jsx', /<input class="money" inputMode="decimal" autofocus placeholder=\{\(total \/ 100\)/, 'tip clear (the amount is its placeholder)'],
  ['views/QuickAdd.jsx', /<span class="mbox" style="width:96px"><input class="num money" inputMode="decimal" style="min-height:36px/, 'Quick add split amounts'],
];
for (const [f, re, what] of BOXES) test(`amount box blurs at rest: ${what}`, () => assert.match(read(f), re));

test('amount boxes blur like a drawn amount at rest, not while focused; a placeholder amount stays blurred', () => {
  const rule = sel => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(m => m[1].split(',').some(s => s.trim() === sel)).map(m => m[2]).join(';');
  // The same filter as a drawn amount (.hide-money .money), so the box's text is just as soft. The old
  // text-shadow was cut off by the box's inner text area into a hard-edged grey bar.
  const blur = 'filter: blur(calc(max(7px, .38em) * var(--tz, 1)))';
  assert.ok(rule('.hide-money .money').includes(blur));
  assert.ok(rule('.hide-money input.money:not(:focus):not(.peek)').includes(blur));
  assert.doesNotMatch(css, /text-shadow:[^;}]*var\(--(ink|muted)\)/, 'no text-shadow blur left');
  // Tip clear's box shows the amount as its placeholder and opens focused: it stays blurred until you type.
  assert.ok(rule('.hide-money .field input.money:placeholder-shown:not(.peek)').includes(blur));
  assert.match(read('views/TipClear.jsx'), /<label class="field">[^\n]*\n\s*<input class="money"[^>]*placeholder=\{\(total \/ 100\)/);
  // Only the resting rule (and the empty placeholder one) blur: nothing blurs a focused box with text in it.
  assert.doesNotMatch(css, /input\.money:focus[^{,]*\{[^}]*(transparent|blur)/);
  // Quick add's amount box has no input.money resting rule applied to it: it's a div.
  assert.match(read('views/QuickAdd.jsx'), /<div class=\{'amt money typing ' \+/);
});

// A filter blurs the whole element, border too. A bordered amount box sits in .mbox, which draws the
// border and background (behind the box) while the box's own are see-through, so the edge stays sharp.
test('a bordered amount box keeps a sharp border while its text blurs', () => {
  const rule = sel => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(m => m[1].split(',').some(s => s.trim() === sel)).map(m => m[2]).join(';');
  assert.match(rule('.mbox'), /display: inline-block; width: 100%; position: relative; isolation: isolate/, 'the box\'s own size and baseline');
  assert.match(rule('.mbox.inl'), /width: auto/, 'a fixed-width box (Budget table cell)');
  assert.match(rule('.hide-money .mbox > input.money:not(:focus):not(.peek)'), /border-color: transparent; background-color: transparent/);
  const before = rule('.hide-money .mbox::before');
  for (const d of ['position: absolute', 'inset: 0', 'z-index: -1', 'border: 1px solid var(--line)', 'border-radius: 10px', 'background: var(--card)']) assert.ok(before.includes(d), d);
  assert.match(rule('.hide-money .mbox:has(> input:disabled)::before'), /content: none/, 'a locked cell has no border');
  // Every bordered amount box has the wrapper; the borderless ones are in a .field (no border to keep).
  const SRC_FILES = ['views/Grid.jsx', 'views/Budget.jsx', 'views/Debt.jsx', 'views/Accounts.jsx', 'views/QuickAdd.jsx', 'views/Scheduled.jsx', 'views/TipClear.jsx'];
  for (const f of SRC_FILES) {
    const src = read(f);
    for (const m of src.matchAll(/<input class=(?:"[^"]*\bmoney\b[^"]*"|\{money \? 'money' : undefined\})/g)) {
      const before = src.slice(Math.max(0, m.index - 300), m.index);
      const wrapped = /<span class="mbox[^"]*"[^>]*>$/.test(before) || /const box = $/.test(before);
      const inField = /<(label|div) class="field"[^>]*>(?:(?!<\/(label|div)>)[\s\S])*$/.test(before);
      assert.ok(wrapped || inField, `${f}: amount box at ${m.index} is neither in .mbox nor in a .field`);
    }
  }
});

// ---- large text ----------------------------------------------------------------------------------------
test('the blur grows with the phone\'s font size (text zoom), measured into --tz', () => {
  assert.match(css, /\.hide-money \.money \{ filter: blur\(calc\(max\(7px, \.38em\) \* var\(--tz, 1\)\)\);/);
  const p = read('platform.js');
  assert.match(p, /document\.documentElement\.style\.setProperty\('--tz'/);
  assert.match(p, /addEventListener\('resize', measureTextZoom\)/);
});
