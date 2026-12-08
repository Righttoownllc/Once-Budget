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

// v1.76: the list rows are no longer a four-column table (the Table view, #/grid, keeps the grid). Each
// row is the whole name with only Available beside it, the bar, and a quiet "Spent $X of $Y · Group"
// line; the name wraps instead of being cut to "Gro…". The same content-sized rules keep it safe at 2.0.
test('rows wrap by content (flex-wrap), not a fixed grid; the bar and the Spent line get their own lines', () => {
  const r = rules('.crow');
  assert.match(r, /display:\s*flex/);
  assert.match(r, /flex-wrap:\s*wrap/);
  assert.doesNotMatch(css, /\.crow[^{]*\{[^}]*grid-template-columns/, 'no grid columns left anywhere (media/container rules too)');
  assert.match(rules('.crow .thin'), /flex:\s*0 0 100%/, 'the progress bar keeps its own line');
  assert.match(rules('.crow > .meta'), /flex:\s*0 0 100%/, 'the Spent line too');
  assert.match(rules('.crow > .meta'), /flex-wrap:\s*wrap/, 'the group moves under "Spent …" at large text');
  assert.doesNotMatch(css, /\.ccols|\.amts|\.arow/, 'the column header and the three-amount unit are gone');
  assert.doesNotMatch(jsx, /ColHeads|class="amts"/);
});

test('name: grows (1000) against Available, wraps, never "…"; its minimum is a ~6 character sample', () => {
  assert.match(rules('.crow > .n'), /flex:\s*1000 1 0/);
  assert.match(rules('.crow > .n'), /min-width:\s*min-content/);
  assert.match(rules('.crow > .n'), /overflow-wrap:\s*break-word/);
  assert.match(rules('.crow > .n::before'), /content:\s*"0{6}"/);
  for (const sel of ['.crow .n', '.crow > .n', '.crow .n .nline', '.crow .n .nm']) {
    assert.doesNotMatch(rules(sel), /text-overflow:\s*ellipsis|white-space:\s*nowrap/, sel + ': no "Gro…"');
    assert.doesNotMatch(rules(sel), /min-width:\s*0\b/, sel);
  }
  assert.doesNotMatch(css, /\.crow > span \{[^}]*white-space:\s*nowrap/, 'no catch-all nowrap on the row\'s parts');
  assert.match(rules('.crow .n .nline'), /contain:\s*inline-size/, 'the real name never widens the minimum');
  // The ✓ / ▲ badge stays whole after the last word.
  assert.match(rules('.crow .n .nline .pill'), /display:\s*inline-block/);
});

test('Available sits beside the name at its own size, and moves under it only when it must', () => {
  assert.match(jsx, /<span class="avw"><Roll class=\{'av money ' \+ avCls\} value=\{c\.available\} \/><\/span>/);
  assert.match(rules('.crow > .avw'), /flex:\s*none/);
  assert.match(rules('.crow > .avw'), /margin-left:\s*auto/);
  assert.match(rules('.crow > .avw'), /max-width:\s*100%/);
  assert.match(jsx, /<span class="meta"><span>\{spentLine\}<\/span>\{showGroup && <span class="grp">\{c\.group_name\}<\/span>\}<\/span>/);
  // The repeated two-line note is gone: the chips say how it was paid.
  assert.doesNotMatch(jsx, /Overspent by \$\{fmt|tap to cover|over plan \(spent/);
});

test('no em/rem/ch widths, bases or em breakpoints in the row rules', () => {
  const tbl = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(m => /\.crow\b/.test(m[1])).map(m => m[2]).join(';');
  assert.doesNotMatch(tbl, /(^|[;\s])((min-|max-)?width|flex(-basis)?|gap|column-gap)\s*:[^;]*\d(\.\d+)?(em|rem|ch)\b/);
  assert.doesNotMatch(css, /@(media|container)[^{]*\d(\.\d+)?em\)[^{]*\{[^}]*\.crow/);
});

test('group headings: "… left" moves under a long name instead of running off the card', () => {
  assert.match(rules('.row.grphead'), /flex-wrap:\s*wrap/);
  assert.match(rules('.row.grphead > .eyebrow:first-child'), /min-width:\s*0/);
  assert.match(rules('.row.grphead > .eyebrow.money'), /margin-left:\s*auto/);
  // All three headings (the sorted list, each group, search results) use it.
  assert.equal((jsx.match(/row between grphead/g) || []).length, 3);
  assert.match(jsx, /class=\{'row between grphead' \+ \(renamingGroup === g\.id \? ' grprename' : ''\)\}/);
});
