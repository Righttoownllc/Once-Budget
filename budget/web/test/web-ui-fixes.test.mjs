// Web UI fixes after 1.75.0 (checked on an emulator at font 1.0 and 2.0, 412px and 320px; these keep the
// markup and stylesheet that way). Run from budget/web:  node --test test/web-ui-fixes.test.mjs
// 1. Accounts at large text: balances, Ready to pay's total and Pay buttons wrap under the name instead
//    of being cut or running off the card; the Pay row only changes with larger text (.tz-big).
// 2. An account's "Reconcile ›" bars are buttons, wrapping as the divs did (no aria-expanded: they're only
//    drawn while Reconcile is closed; the header's Reconcile toggle keeps it).
// 6. A credit card's "ready" / "not covered" pills wrap as a whole, never split as two pill halves.
// 3. Budget category rows: Tab reaches them, Enter/Space opens the sheet (and its focus restore lands
//    back on the row); a focus ring only from the keyboard.
// 5. 💳 is joined to the payoff category's name by a no-break space, so it never wraps away from it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = f => readFileSync(new URL('../src/' + f, import.meta.url), 'utf8');
const css = src('app.css').replace(/\/\*[\s\S]*?\*\//g, '');
const rules = sel => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(m => m[1].split(',').some(s => s.trim() === sel)).map(m => m[2]).join(';');
const accounts = src('views/Accounts.jsx'), budget = src('views/Budget.jsx');

test('1. account rows: the balance keeps its whole width and moves under the name when both don\'t fit', () => {
  assert.match(rules('.acct'), /flex-wrap:\s*wrap/);
  const col = rules('.acct > .col');
  assert.match(col, /flex:\s*1 1 calc\(9em \* var\(--tz, 1\)\)/, 'the name gets ~9em times the text zoom first');
  assert.match(col, /min-width:\s*0/);
  assert.match(col, /overflow-wrap:\s*break-word/);
  const bal = rules('.acct > .money');
  assert.match(bal, /flex:\s*none/, 'never squeezed');
  assert.match(bal, /margin-left:\s*auto/, 'right-aligned on a line of its own');
  assert.match(bal, /white-space:\s*nowrap/);
  assert.doesNotMatch(rules('.acct'), /gap:\s*8px/, 'no extra gap at normal size (the 8px is .tz-big only)');
  assert.match(rules('.tz-big .acct'), /column-gap:\s*8px/);
  // The section heads (Cash, Credit cards…) use the Budget group heading's wrapping row.
  assert.match(accounts, /<div class="row between grphead"><span class="eyebrow">\{title\}<\/span><span class="eyebrow money">/);
});

test('1. Ready to pay: the total wraps; each Pay button wraps under its card only with larger text', () => {
  assert.match(accounts, /<div class="row between rtphead"><span class="eyebrow" style="color:var\(--pos-ink\)">Ready to pay/);
  assert.match(accounts, /<div class="row between rtprow">\n\s*<button type="button" class="col linkish"/);
  assert.match(rules('.row.rtphead'), /flex-wrap:\s*wrap/);
  assert.match(rules('.row.rtphead > .money'), /flex:\s*none.*margin-left:\s*auto/s);
  assert.equal(rules('.row.rtprow'), '', 'normal text: the row as before');
  assert.match(rules('.tz-big .row.rtprow'), /flex-wrap:\s*wrap/);
  assert.match(rules('.tz-big .row.rtprow > .linkish'), /flex:\s*1 1 calc\(8em \* var\(--tz, 1\)\)/);
  const pay = rules('.tz-big .row.rtprow > .primary');
  assert.match(pay, /flex:\s*none/);
  assert.match(pay, /max-width:\s*100%/);
  // platform.js sets .tz-big beside --tz, from the same measurement.
  const p = src('platform.js'), m = p.slice(p.indexOf('function measureTextZoom('), p.indexOf('if (typeof document', p.indexOf('function measureTextZoom(')));
  assert.match(m, /setProperty\('--tz'[\s\S]*classList\.toggle\('tz-big', z > 1\)/);
});

test('2. "Reconcile ›" bars are buttons (no aria-expanded: drawn only while closed), keeping the .warn look', () => {
  assert.doesNotMatch(accounts, /<div class="warn[^"]*" onClick/, 'no clickable divs left');
  const bars = accounts.match(/<button type="button" class="warn amber recon" onClick=\{\(\) => setRecon\(true\)\}>/g) || [];
  assert.equal(bars.length, 2, 'both: reconciled long ago, and never reconciled');
  assert.doesNotMatch(accounts, /class="warn amber recon"[^>]*aria-expanded/, 'it would always say "false"');
  assert.equal((accounts.match(/<span>Reconcile<span aria-hidden="true"> ›<\/span><\/span><\/button>/g) || []).length, 2, 'the › isn\'t read out');
  assert.match(accounts, /<button class="white" aria-expanded=\{recon\} onClick=\{\(\) => setRecon\(r => !r\)\}>Reconcile<\/button>/, 'the header toggle says it too');
  assert.match(rules('button.warn'), /width:\s*100%/, 'full width, as the div was');
  const last = rules('button.warn.recon > :last-child');
  assert.match(last, /flex:\s*0 1 auto/, '"Reconcile ›" may wrap at large text, as in the div');
  assert.match(last, /white-space:\s*normal/);
});

test('3. category rows: focusable, Enter/Space open the sheet, a keyboard-only ring', () => {
  const row = budget.slice(budget.indexOf('<div class="crow"'), budget.indexOf('<span class="n">', budget.indexOf('<div class="crow"')));
  assert.match(row, /onClick=\{onToggle\}/, 'taps as before');
  assert.match(row, /role="button"/);
  assert.match(row, /tabIndex=\{0\}/);
  assert.match(row, /aria-expanded=\{open \|\| picked\}/);
  const h = row.match(/onKeyDown=\{(e => \{[\s\S]*?\})\}>/);
  assert.ok(h, 'has a key handler');
  // Run the handler: Enter and Space on the row open it (Space without scrolling the page); other keys,
  // or keys from something inside the row, do nothing.
  let toggles = 0;
  const onKeyDown = new Function('onToggle', 'return ' + h[1])(() => toggles++);
  const ev = (key, inside = false) => { const row = {}; const e = { key, currentTarget: row, target: inside ? {} : row, prevented: false, preventDefault() { this.prevented = true; } }; onKeyDown(e); return e; };
  assert.equal(ev('Enter').prevented, true);
  assert.equal(ev(' ').prevented, true, 'Space doesn\'t scroll the page');
  assert.equal(toggles, 2);
  assert.equal(ev('Tab').prevented, false);
  assert.equal(ev('a').prevented, false);
  assert.equal(ev('Enter', true).prevented, false, 'not from a child');
  assert.equal(toggles, 2);
  assert.match(rules('.crow:focus-visible'), /outline:\s*2px solid var\(--pos\)/);
  assert.doesNotMatch(css, /\.crow:focus\s*\{/, 'no ring on tap (only :focus-visible)');
});

test('5. 💳 stays with the payoff category\'s name (no-break space), in every "moves to" sentence', () => {
  const nb = /<span aria-hidden="true">\{(catIcon\(data, payoffCat\)|pIcon)\}\{'\\u00a0'\}<\/span>\}\{payoff(Cat)?\??\.name\}/g;
  assert.equal((budget.match(nb) || []).length, 4, "the On cards list's heading and card lines, the category sheet's card parts, the left-over note");
  assert.doesNotMatch(budget, /<span aria-hidden="true">\{(catIcon\(data, payoffCat\)|pIcon)\} <\/span>/, 'no plain space left after the icon');
  const lo = budget.slice(budget.indexOf('function LeftoverNote('), budget.indexOf('function PaidWith('));
  assert.match(lo, /\{pIcon && <span aria-hidden="true">\{pIcon\}\{'\\u00a0'\}<\/span>\}\{payoff\?\.name\}/);
});

test('6. card pills ("$… not covered") wrap as a whole; the amount and "not covered" stay unbroken', () => {
  const pill = rules('.head > .uncov');
  assert.match(pill, /display:\s*inline-block/, 'one box: never two pill halves on two lines');
  assert.match(pill, /max-width:\s*100%/);
  assert.match(rules('.head > .cover'), /display:\s*inline-block/);
  assert.match(rules('.money'), /white-space:\s*nowrap/);
  assert.match(accounts, /<span class="uncov"><span class="money">\{fmt\(c\.uncovered\)\}<\/span> \{'not\\u00a0covered'\}<\/span>/);
});
