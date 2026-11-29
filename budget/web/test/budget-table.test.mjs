// v1.73.4: the Budget table at large text. At font scale 2.0 category names were cut to one letter
// ("I…"), the header read "C ASSIGNED" and a group's "… LEFT" ran off the card. Android's font size
// reaches the WebView as text zoom (text grows; em/rem/ch/px lengths and breakpoints don't), so the
// table now wraps by content: the columns' minimums are hidden sample text that grows with the text,
// and the name takes its own line when it can't keep a few letters beside the amounts. The layout was
// checked on an emulator at 1.0, 1.3 and 2.0; this keeps the stylesheet and markup that way.
// Run from budget/web:  node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../src/app.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const jsx = readFileSync(new URL('../src/views/Budget.jsx', import.meta.url), 'utf8');
const rules = sel => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(m => m[1].split(',').some(s => s.trim() === sel)).map(m => m[2]).join(';');

test('rows and header wrap by content (flex-wrap), not a fixed four-column grid', () => {
  for (const sel of ['.ccols', '.crow']) {
    const r = rules(sel);
    assert.match(r, /display:\s*flex/, sel);
    assert.match(r, /flex-wrap:\s*wrap/, sel);
    assert.doesNotMatch(r, /grid-template-columns/, sel);
  }
  assert.doesNotMatch(css, /\.c(cols|row)[^{]*\{[^}]*grid-template-columns/, 'no grid columns left anywhere (media/container rules too)');
  assert.match(rules('.crow .thin'), /flex:\s*0 0 100%/, 'the progress bar keeps its own line');
});

test('name: grows (1000) against the amounts (1), its minimum is a sample of ~6 characters, not its own text', () => {
  for (const sel of ['.crow > .n', '.ccols > .cn']) {
    assert.match(rules(sel), /flex:\s*1000 1 0/, sel);
    assert.match(rules(sel), /min-width:\s*min-content/, sel);
    assert.match(rules(sel + '::before'), /content:\s*"0{6}"/, sel + ' ghost');
  }
  // Nothing else may zero the name's minimum (an older rule did: the name then shrank to nothing at 1.3).
  for (const sel of ['.crow .n', '.crow > .n', '.ccols > .cn']) assert.doesNotMatch(rules(sel), /min-width:\s*0\b/, sel);
  // The real name (and the header's word "Category") never widens the minimum: a long name is cut beside
  // the amounts or moves to its own line, instead of squeezing the amounts.
  for (const sel of ['.crow .n .nline', '.crow .n .grp', '.ccols > .cn > span']) assert.match(rules(sel), /contain:\s*inline-size/, sel);
});

test('the three amounts are one unit (.amts), so it is the name that takes its own line, never "Available" alone', () => {
  assert.match(jsx, /const ColHeads = \(\) => <div class="ccols"><span class="cn"><span>Category<\/span><\/span><span class="amts"><span class="arow"><span>Assigned<\/span><span>Spent<\/span><span>Available<\/span><\/span><\/span><\/div>;/);
  assert.match(jsx, /<span class="amts"><span class="arow">\s*<span class=\{'a money'[\s\S]*?<Roll class=\{'s money[\s\S]*?<Roll class=\{'av money[\s\S]*?<\/span><\/span>/);
  for (const sel of ['.crow > .amts', '.ccols > .amts']) {
    assert.match(rules(sel), /display:\s*block/, sel + ': a block, so its ghost is not a flex item');
    assert.match(rules(sel), /flex:\s*1 1 auto/, sel);
    assert.match(rules(sel), /max-width:\s*100%/, sel + ': at 2.0 the ghost is wider than the row; the unit never is');
    assert.doesNotMatch(rules(sel), /min-width:\s*min-content/, sel + ': the ghost must not become a minimum (it would overflow at 2.0)');
  }
  // Header and rows share the same ghost in the same font, so they wrap together.
  assert.equal(rules('.crow > .amts::before'), rules('.ccols > .amts::before'));
  const ghost = rules('.crow > .amts::before');
  assert.match(ghost, /content:\s*"\$[\d,. $]+"/);
  assert.match(ghost, /font-size:\s*15px/, 'a fixed font size (text zoom still enlarges it, like the amounts)');
  const common = rules('.crow > .n::before');
  for (const want of [/display:\s*block/, /height:\s*0/, /visibility:\s*hidden/, /white-space:\s*pre/, /text-transform:\s*none/, /letter-spacing:\s*0/]) assert.match(common, want);
  // Inside the unit: just under the old 68/84/88px columns as starting widths, plus an equal share of the
  // ghost's width (normal text looks as before), never
  // narrower than their amount, sharing extra room; they may wrap when even that doesn't fit (2.0).
  assert.match(rules('.crow .arow'), /flex-wrap:\s*wrap/);
  assert.match(rules('.crow .arow > *'), /flex:\s*1 0 66px/);
  assert.match(rules('.crow .arow > *'), /min-width:\s*min-content/);
  assert.match(rules('.crow .arow > :nth-child(2)'), /flex-basis:\s*82px/);
  assert.match(rules('.crow .arow > :nth-child(3)'), /flex-basis:\s*86px/);
});

test('no em/rem/ch widths, bases or em breakpoints in the table rules', () => {
  const tbl = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(m => /\.c(cols|row)\b/.test(m[1])).map(m => m[2]).join(';');
  assert.doesNotMatch(tbl, /(^|[;\s])((min-|max-)?width|flex(-basis)?|gap|column-gap)\s*:[^;]*\d(\.\d+)?(em|rem|ch)\b/);
  assert.doesNotMatch(css, /@(media|container)[^{]*\d(\.\d+)?em\)[^{]*\{[^}]*\.c(cols|row)/);
});

test('narrow screens (≤400px, or a narrow widget) still put the name on its own line', () => {
  const media = css.match(/@media \(max-width: 400px\) \{([\s\S]*?)\n\}/)[1];
  assert.match(media, /\.ccols > \.cn \{ display: none; \}/);
  assert.match(media, /\.crow > \.n \{ flex-basis: 100%;/);
  const cont = css.match(/@container \(max-width: 400px\) \{([\s\S]*?)\n\}/)[1];
  assert.match(cont, /\.crow > \.n \{ flex-basis: 100%;/);
});

test('group headings: "… left" moves under a long name instead of running off the card', () => {
  assert.match(rules('.row.grphead'), /flex-wrap:\s*wrap/);
  assert.match(rules('.row.grphead > .eyebrow:first-child'), /min-width:\s*0/);
  assert.match(rules('.row.grphead > .eyebrow.money'), /margin-left:\s*auto/);
  // All three headings (the sorted list, each group, search results) use it.
  assert.equal((jsx.match(/row between grphead/g) || []).length, 3);
  assert.match(jsx, /class=\{'row between grphead' \+ \(renamingGroup === g\.id \? ' grprename' : ''\)\}/);
});
