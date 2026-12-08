// 1.74.6 screens fixes. Run from budget/web:  node --test test/
// 1. Header buttons stacked in a column (Ready to assign, Net worth, Age of money) are only as wide as
//    what they show: a tap on empty header space beside them opens nothing.
// 2. An amount box's "money" class (Hide balances' blur hook) leaves its digits as they were.
// 3. Budget's sort tabs are equal widths again, and still wrap with large text.
// 4. Large text: Budget's Due/overspent rows, the Recap bar and a card's Ready to pay row wrap.
// 5. Onboarding: Back during a slow pairing frees the pairing screen; pairing again waits for the old one.
// The layouts themselves were checked in Chromium and on an emulator; this keeps the stylesheet and markup
// that make them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const SRC = new URL('../src/', import.meta.url);
const read = f => readFileSync(new URL(f, SRC), 'utf8');
const css = read('app.css').replace(/\/\*[\s\S]*?\*\//g, '');
/** Declarations of every rule whose selector list contains `sel` exactly (outside @media). */
const rules = sel => [...css.replace(/@media[^{]*\{(?:[^{}]*\{[^}]*\})*\s*\}/g, '').matchAll(/([^{}]+)\{([^}]*)\}/g)]
  .filter(([, s]) => s.split(',').map(x => x.trim()).includes(sel)).map(m => m[2]);
const decl = (sel, prop) => { let v; for (const b of rules(sel)) { const m = b.match(new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`)); if (m) v = m[1].trim(); } return v; };

test('header buttons in a column are only as wide as their content', () => {
  for (const sel of ['.rtabtn', '.aomline']) assert.equal(decl(sel, 'align-self'), 'flex-start', sel);
  // Where they are: in a .col (a flex column, which stretches its children).
  const b = read('views/Budget.jsx'), a = read('views/Accounts.jsx');
  assert.match(b, /<div class="col">\s*<span class="eyebrow">Ready to assign[^\n]*\n\s*<button type="button" class="rtabtn"/);
  assert.match(b, /<AomLine data=\{data\} ui=\{ui\} \/>\s*<\/div>/);
  assert.match(b, /return <button class="aomline"/);
  assert.match(a, /<div class="col">\s*<span class="eyebrow">Net worth[^\n]*\n\s*<button type="button" class="rtabtn"/);
  // Age of money keeps a tap area taller than its small text, without moving the header (its text sits
  // where the old 2px top margin put it) and without reaching up into Ready to assign: its top edge stops
  // at .col's 2px gap, so a tap on Ready to assign's bottom pixels opens Ready to assign.
  assert.equal(decl('.aomline', 'padding'), '4px 12px 12px 6px');
  assert.equal(decl('.aomline', 'margin'), '-2px 0 -12px -6px');
  assert.equal(decl('.col', 'gap'), '2px');
  // Focus rings: a plain box, outside Ready to assign (clear of its ›) and inside Age of money's padding
  // (clear of the amount's comma above it).
  assert.equal(decl('.rtabtn:focus-visible', 'outline'), '2px solid var(--head-ink)');
  assert.equal(decl('.aomline:focus-visible', 'outline'), '2px solid var(--head-ink)');
  assert.equal(decl('.rtabtn:focus-visible', 'outline-offset'), '3px');
  assert.equal(decl('.aomline:focus-visible', 'outline-offset'), '-1px');
  // Large text still lets Ready to assign wrap inside the header.
  assert.match(css, /\.hdr \.rtabtn \{ max-width: 100%; flex-wrap: nowrap; \}/, 'the › stays beside the amount');
  assert.match(css, /\.hdr \.rtabtn \.rta \{ white-space: normal; overflow-wrap: break-word; min-width: 0; flex: 0 1 auto; max-width: 100%; \}/, 'only an amount wider than the header breaks');
});

test('an amount box keeps its own digits with Hide balances off; .num boxes stay tabular', () => {
  const i = css.indexOf('.money { font-variant-numeric: tabular-nums; white-space: nowrap; }');
  const j = css.indexOf('input.money:not(.num) { font-variant-numeric: inherit; }');
  assert.ok(i >= 0 && j > i, 'input.money:not(.num) undoes .money\'s tabular digits, after it');
  assert.match(css, /input\.num \{ text-align: right; font-variant-numeric: tabular-nums; \}/);
  // The boxes that had no class before "money" was added (Debt extra and minimum, Needs target, TipClear).
  // (Since 1.74.12 the bordered ones sit in a .mbox wrapper, which sets no digits of its own.)
  assert.match(read('views/Debt.jsx'), /const box = <input class=\{money \? 'money' : undefined\}/);
  assert.match(read('views/Debt.jsx'), /on top of the minimums<span class="mbox"><input class="money"/);
  assert.match(read('views/Budget.jsx'), /'Target each month'\}<span class="mbox"><input class="money"/);
  assert.doesNotMatch(css, /\.mbox[^{]*\{[^}]*font-variant/);
  assert.match(read('views/TipClear.jsx'), /<input class="money" inputMode="decimal"/);
});

test('sort tabs: equal widths, wrapping with large text', () => {
  assert.equal(decl('.sortseg button', 'flex'), '1 1 0');
  assert.equal(decl('.sortseg', 'flex-wrap'), 'wrap');
  assert.equal(decl('.sortseg button', 'white-space'), 'nowrap', 'a label keeps its width, so the row wraps rather than squeezing it');
  assert.equal(decl('.sortseg button', 'min-width'), undefined, 'the automatic minimum (its label) is what makes it wrap');
});

test('print shows an amount box\'s placeholder amount (TipClear) unblurred', () => {
  // 1.74.12: the placeholder blurs with its box (filter), which print turns off, focused and empty too.
  assert.match(css, /@media print \{ \.hide-money input\.money:not\(:focus\):not\(\.peek\), \.hide-money \.field input\.money:placeholder-shown:not\(\.peek\) \{ filter: none; \} \}/);
  assert.doesNotMatch(css, /::placeholder \{[^}]*(text-shadow|transparent)/, 'nothing else hides the placeholder');
});

test('Sharing names Settings › Sync & server for Pair a phone', () => {
  const s = read('views/Sharing.jsx');
  assert.doesNotMatch(s, /Pair a phone page/);
  for (const line of s.split('\n').filter(l => /Pair a phone/.test(l) && !/^\s*(\/\/|\*)/.test(l))) assert.match(line, /Settings › Sync & server › Pair a phone/);
});

test('large text: Due rows, the Recap bar and a card\'s Ready to pay row wrap', () => {
  const b = read('views/Budget.jsx');
  // v1.76: overspending moved out of Money check into the status tiles' lists (their own wrapping rows).
  assert.equal((b.match(/<div class="due duewrap"/g) || []).length, 1, 'Due rows');
  assert.equal((b.match(/<span class="dueacts">/g) || []).length, 1);
  assert.equal(decl('.due.duewrap', 'flex-wrap'), 'wrap');
  // The name gets ~9em (scaled by the phone's text zoom, which em doesn't follow) before the amount and its
  // buttons move under it, and never less than its longest word: names wrap between words, not mid-word.
  assert.equal(decl('.due.duewrap > .main', 'flex'), '1 1 calc(9em * var(--tz, 1))');
  assert.equal(decl('.due.duewrap > .main', 'min-width'), 'auto', 'overrides .due .main\'s min-width: 0');
  assert.equal(decl('.due.duewrap > .main', 'max-width'), '100%', 'only a word wider than the whole row breaks');
  assert.equal(decl('.due .main', 'min-width'), '0');
  assert.equal(decl('.due .dueacts', 'margin-left'), 'auto');
  assert.equal(decl('.due .main', 'flex'), '1', 'other .due rows (Scheduled, History, CSV import) unchanged');
  assert.equal(decl('.report-bar', 'flex-wrap'), 'wrap');
  // Equal auto margins either side of the month navigator keep it centred between ✕ and Save (as
  // justify-content: space-between did), and between ✕ and the edge when Save drops under (1.74.12: it sat
  // at the right); flex-end keeps Save right-aligned on its own line.
  assert.equal(decl('.report-bar', 'justify-content'), 'flex-end');
  assert.equal(decl('.report-bar > :last-child', 'margin-left'), undefined);
  assert.equal(decl('.report-bar > :nth-child(2)', 'margin-left'), 'auto');
  assert.equal(decl('.report-bar > :nth-child(2)', 'margin-right'), 'auto');
  for (const f of ['views/Recap.jsx', 'views/YearRecap.jsx', 'views/Report.jsx']) {
    const bar = read(f).match(/<div class="report-bar no-print">([\s\S]*?)\n {6}<\/div>\n/)[1];
    assert.equal((bar.match(/^ {8}<(?!\/)/gm) || []).length, 3, f + ': the bar has three children: ✕, the month navigator, Save');
  }
  for (const f of ['views/Recap.jsx', 'views/YearRecap.jsx', 'views/Report.jsx'])
    assert.match(read(f), /<button class="primary" onClick=\{save\}>Save as PDF<\/button>\s*<\/div>/, f + ': Save is the bar\'s last child');
  assert.match(read('views/Accounts.jsx'), /<div class="row between covhead">\s*<div class="col"><span class="eyebrow">Ready to pay/);
  assert.equal(decl('.row.covhead', 'flex-wrap'), 'wrap');
  assert.equal(decl('.row.covhead > button', 'margin-left'), 'auto');
});

test('onboarding: Back during pairing frees the screen; a new pairing starts at once (onboarding-pair-cancel)', () => {
  const s = read('views/Onboarding.jsx');
  const i = s.indexOf('const doPair = async'), body = s.slice(i, s.indexOf('\n  };', i));
  assert.match(s, /useEffect\(\(\) => \{ const p = pairOut\.current; if \(p && !still\(p\.at\)\) \{ pairOut\.current = null; setBusy\(''\); \} \}, \[stack\]\);/);
  assert.match(body, /const free = \(\) => \{ if \(pairOut\.current === mine\) \{ pairOut\.current = null; setBusy\(''\); \} \};/);
  assert.doesNotMatch(body.replace(/const free = [^\n]*/, ''), /setBusy\(''\)/, 'only free() clears it: a late answer leaves a newer wait\'s busy alone');
  // Only a put-back already under way goes first (quick, local); never the dropped pairing's request.
  assert.match(body, /await undoQ\.current\.catch\(\(\) => \{\}\);[^\n]*\n\s*if \(!still\(at\)\) \{ await P\.settle\(mine, 'failed'\); return free\(\); \}/);
  assert.doesNotMatch(body, /await before/);
  assert.match(body, /if \(still\(at\)\) setPf\(\{ url: '', code: '' \}\);/, 'a late answer doesn\'t wipe what was typed since');
});

test('large text: a card\'s Ready to pay sources and Recap\'s Where it went keep their amounts on screen', () => {
  assert.match(read('views/Accounts.jsx'), /<div class="row between amtrow" key=\{r\.label\}>[^\n]*<b class="money rowamt">\{fmt\(r\.amt\)\}<\/b>/);
  assert.match(read('views/Recap.jsx'), /<div class="row between amtrow"><span>[^\n]*<span class="rowamt"><b class="money">\{fmt\(r\.spent\)\}/);
  assert.match(read('views/YearRecap.jsx'), /<div class="row between amtrow"><span>[^\n]*<b class="money rowamt">\{fmt\(x\.spent\)\}/);
  assert.match(css, /\.row\.amtrow \{ flex-wrap: wrap; row-gap: 2px; \}/);
});
