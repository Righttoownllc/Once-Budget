// Hide balances (Settings › Privacy & security, or the eye in the top bar) blurs every element with
// class "money" (app.css .hide-money .money). An amount drawn outside one stays readable, so this scans
// the source for every amount and checks where it ends up. Run from budget/web:  node --test test/
//
// An amount is a call to fmt() (budget.js) or one of the few local formatters below, or a <Roll>. Each
// must be one of:
//   - drawn inside an element whose class has "money" (a <span class="money">, a <td class="money">);
//   - passed through moneyText() (money.jsx: splits a string into .money spans) or moneyMask() (for
//     text that can't blur: a title tooltip, a native <option>);
//   - in an aria-* attribute (screen readers keep the amount: blurring is for the eyes only);
//   - in a toast, ask()/tell() dialog or undo-history label: their hosts draw the text through
//     moneyText() (checked at the end of this file);
//   - in a prop of a component listed in PROPS, which draws that prop in .money or through moneyText();
//   - built into a value listed in ALLOW, with why it's safe.
// Typed amounts (inputs, Quick add's big amount) aren't fmt() calls and stay readable while editing. A box
// that holds an amount at rest is <input class="money">: its text blurs until focused (hide-money-ui.test.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const { parse } = await import(new URL('../node_modules/@babel/parser/lib/index.js', import.meta.url).href);
const SRC = new URL('../src/', import.meta.url);

// The first-run screens are tested separately and use fictional amounts only.
const SKIP = new Set(['onboarding.js', 'views/Onboarding.jsx']);
// Local money formatters, by file.
const FORMATTERS = { 'views/Grid.jsx': ['whole'], 'store.js': ['money'] };
// Calls whose text is drawn by a host that runs it through moneyText(): toasts (main.jsx), ask()/tell()
// (DialogCard.jsx), and undo-history labels (beginBatch; shown in the menu, the bottom bar, History).
const HOSTED = new Set(['toast', 'showToast', 'ask', 'tell', 'beginBatch', 'confirmUndo', 'undoToast', 'coverFrom', 'coverFromMany', 'takeMany', 'coverToast', 'fundPayday', 'fundRun']);
// Local functions and components that draw what they're given in .money or through moneyText().
const LOCAL = { 'views/Cover.jsx': ['head'] };   // head(title): <b class="ttl">{moneyText(title)}</b>
const PROPS = {
  'views/Cover.jsx': { CoverRow: ['sub'] },      // <span class="sub">{moneyText(sub)}</span>
  'views/Review.jsx': { Line: ['v'] },           // <b class="money">{val}</b>
  'views/Budget.jsx': { Row: ['sub'] },          // <span class="head">{moneyText(sub)}</span>
};
// Amounts built outside JSX: file → the name they're stored under → where they end up.
const ALLOW = {
  'widget.js': { widgetSnapshot: 'the home-screen widget: sent with hidden: moneyHidden(), and the widget masks them' },
  'main.jsx': { CatPill: 'its odometer digits (a, b) are drawn in <span class="roll money">' },
  'captures.js': { captureSummary: 'the tap-to-pay banner: main.jsx draws it through moneyText()' },
  'features.js': { refillWords: "taken-back money a Fund amount refills first: Accounts' Payments to fund line draws it through moneyText()", refillPartWords: "taken-back money a Fund amount puts back, and how much of it is in the cards' figures: the Fund sheet's note (fundNote) draws it through moneyText()", payoffOwnWords: "the payoff category's own shortfall a Fund amount fills first: the Fund sheet's note (fundNote) draws it through moneyText()", payoffRepayLine: 'what a take-back repays of a borrow from a later month: the Take back and Move sheets draw it through moneyText()', takeBackWhere: 'where a take-back went: part of a toast (Take back, Move…) and of the take-back\'s undo-history label (beginBatch)', payoffShiftLine: "what funding or taking back does to each card's Ready to pay: the Fund sheet (note) and the Take back sheet draw it through moneyText()", rollLabel: 'the month-end roll\'s undo-history label (beginBatch; Review draws it through moneyText())', rollWhenPhrase: 'when card debt moves to the payoff category: the Cover sheet and Money check draw it through moneyText()', rollLeftover: "the category sheet's left-over note: LeftoverNote draws lead, when and tail through moneyText()" },
  'payfund.js': { listed: 'the names and amounts in payFundLists (below)', payFundLists: "what Fund all funds and leaves: part of payFundToast and payFundNote", payFundToast: 'a toast', payFundNote: "the Before payday list's line when Ready to assign is short: drawn through moneyText()", payWaitsText: "the Before payday list's \"Not listed\" note: drawn through moneyText()", waitWhyText: "what an amount in that note is beyond its bills: part of payWaitsText, drawn through moneyText()", payWhere: 'where a Fund amount is assigned when not all of it goes into this month (" ($80.00 in December, $250.00 in January)"): part of toasts, of undo-history labels (fundPayday: beginBatch), of payFundLists, and of aria-labels; never drawn as text by itself' },
  'fun.js': { msg: 'celebration messages: watchMilestones() shows them as toasts' },
  'store.js': { labelFor: 'undo-history labels (see HOSTED)' },
  'views/Accounts.jsx': { msg: "NewAccount's onDone(msg): a toast" },
  'views/Away.jsx': { label: 'what the Undo question quotes for a row: ask() draws its message through moneyText()' },
  'views/Budget.jsx': {
    list: 'part of an ask() message',
    whole: 'what "Whole month instead" would leave to fund: part of the Fill this check ask() message, which draws through moneyText()',
    short: 'part of an ask() message',
    extra: 'category row details: drawn through moneyText(extra)',
    what: 'a Row sub (see PROPS)',
    why: 'part of an ask() message (Fill this check)',
    neg: 'part of an ask() message (Fill this check): what a negative Assigned adds to a row',
    note: "ask()'s smaller line: DialogCard draws it through moneyText()",
    into: 'part of an ask() message (Fill this check): how much goes into a later month',
  },
  'views/Cover.jsx': { doneToast: 'a toast ("Funded $35.00 into Card payoff from …")', eff: 'drawn through moneyText(eff)', itemSub: 'a CoverRow sub (see PROPS)', stay: 'the one-part line: drawn through moneyText(onlyLine())', rollsOutLine: 'the left-out card debt line: drawn through moneyText(rollsOutLine())' },
  'views/Fun.jsx': { goalMsg: 'a toast, and the chip title through moneyMask()' },
  'views/QuickAdd.jsx': { label: "transfer()'s undo-history label (see HOSTED)" },
  'views/Recap.jsx': { facts: 'tiles: value and note drawn through moneyText()' },
  'views/YearRecap.jsx': { facts: 'tiles: value and note drawn through moneyText()' },
};

const files = dir => readdirSync(new URL(dir, SRC), { withFileTypes: true }).flatMap(d =>
  d.isDirectory() ? files(dir + d.name + '/') : /\.(jsx?|mjs)$/.test(d.name) && d.name !== 'sw.js' ? [dir + d.name] : []);

const kids = n => Object.entries(n).filter(([k]) => k !== 'loc' && k !== 'extra').flatMap(([, v]) => (Array.isArray(v) ? v : [v])).filter(v => v && typeof v.type === 'string');
const strings = n => n.type === 'StringLiteral' ? [n.value] : n.type === 'TemplateElement' ? [n.value.raw] : kids(n).flatMap(strings);
const attr = (el, name) => el.openingElement.attributes.find(a => a.type === 'JSXAttribute' && a.name.name === name);
const hasMoney = el => { const a = attr(el, 'class') || attr(el, 'className'); return !!a?.value && strings(a.value).some(s => /(^|\s)money(\s|$)/.test(s)); };
const tagName = el => el.openingElement.name.name || '';
const calleeName = c => c.callee.type === 'Identifier' ? c.callee.name : c.callee.type === 'MemberExpression' && !c.callee.computed ? c.callee.property.name : '';
// The name a JS value is stored under: const x = …, function x() {}, { x: … }, x = ….
const ownerName = n => n.type === 'VariableDeclarator' && n.id.type === 'Identifier' ? n.id.name
  : (n.type === 'FunctionDeclaration' || n.type === 'FunctionExpression') && n.id ? n.id.name
  : n.type === 'ObjectProperty' && n.key.type === 'Identifier' ? n.key.name
  : n.type === 'AssignmentExpression' && n.left.type === 'Identifier' ? n.left.name : null;

/** Where the amount at the end of `path` goes: null if it's hidden, else a description of the leak. */
function verdict(file, path) {
  let names = [];
  for (let i = path.length - 2; i >= 0; i--) {
    const p = path[i], child = path[i + 1];
    if (p.type === 'CallExpression' && p.arguments.includes(child)) {
      const c = calleeName(p);
      if (c === 'moneyText' || c === 'moneyMask' || HOSTED.has(c) || LOCAL[file]?.includes(c)) return null;
    }
    if (p.type === 'JSXAttribute') {
      const name = p.name.name, el = path[i - 1], tag = el.name.name || '';
      if (/^aria-/.test(name)) return null;
      if (PROPS[file]?.[tag]?.includes(name)) return null;
      // An event handler: what it does with the text decides (a toast or ask() is fine, see HOSTED).
      if (/^on[A-Z]/.test(name)) break;
      return `${name}= on <${tag}>`;
    }
    if (p.type === 'JSXElement' && child !== p.openingElement) {
      // Drawn as a child: some element on the way up (within this JSX tree) must be .money.
      for (let j = i; j >= 0; j--) {
        const q = path[j];
        if (q.type === 'JSXAttribute') break;
        if (q.type === 'JSXElement' && hasMoney(q)) return null;
      }
      return `shown in <${tagName(p)}> with no .money around it`;
    }
    if (p.type === 'JSXFragment') {
      for (let j = i; j >= 0; j--) { const q = path[j]; if (q.type === 'JSXAttribute') break; if (q.type === 'JSXElement' && hasMoney(q)) return null; }
      return 'shown in a fragment with no .money around it';
    }
    const o = ownerName(p);
    if (o) { names.push(o); if (ALLOW[file]?.[o]) return null; }
  }
  return `built outside JSX${names.length ? ` (in ${names.join(' ← ')})` : ''}: draw it in .money or moneyText(), or add it to ALLOW`;
}

function scan(file) {
  const src = readFileSync(new URL(file, SRC), 'utf8');
  const ast = parse(src, { sourceType: 'module', plugins: ['jsx'] });
  const fmts = new Set(['fmt', ...(FORMATTERS[file] || [])]);
  const out = [];
  const walk = (n, path) => {
    path.push(n);
    let leak;
    if (n.type === 'CallExpression' && n.callee.type === 'Identifier' && fmts.has(n.callee.name)) leak = verdict(file, path);
    // An amount written by hand: `$${…}` in a template.
    if (n.type === 'TemplateLiteral' && n.quasis.some((q, k) => k < n.expressions.length && /\$$/.test(q.value.cooked))) leak = verdict(file, path);
    // <Roll> formats with fmt() unless told otherwise: it needs class "money" itself.
    if (n.type === 'JSXElement' && tagName(n) === 'Roll' && !attr(n, 'format') && !hasMoney(n) && verdict(file, path)) leak = '<Roll> without class "money" on it or around it';
    if (leak) out.push(`${file}:${n.loc.start.line}  ${leak}  ·  ${src.slice(n.start, n.end).slice(0, 70)}`);
    for (const k of kids(n)) walk(k, path);
    path.pop();
  };
  walk(ast.program, []);
  return out;
}

const all = files('').filter(f => !SKIP.has(f));

test('every amount on screen is blurred by Hide balances', () => {
  const leaks = all.flatMap(scan);
  assert.deepEqual(leaks, [], 'amounts that stay readable with Hide balances on:\n' + leaks.join('\n'));
});

test('every ALLOW and PROPS entry still matches code (no stale exceptions)', () => {
  for (const [file, names] of Object.entries(ALLOW)) {
    const src = readFileSync(new URL(file, SRC), 'utf8');
    for (const n of Object.keys(names)) assert.match(src, new RegExp(`(const|let|function|var)\\s+${n}\\b|\\b${n}\\s*[:=]`), `${file}: ${n}`);
  }
  for (const [file, comps] of Object.entries(PROPS)) {
    const src = readFileSync(new URL(file, SRC), 'utf8');
    for (const c of Object.keys(comps)) assert.match(src, new RegExp(`<${c}\\b`), `${file}: <${c}>`);
  }
});

test('toasts, dialogs and undo-history labels draw their text through moneyText()', () => {
  const main = readFileSync(new URL('main.jsx', SRC), 'utf8');
  assert.match(readFileSync(new URL('Toast.jsx', SRC), 'utf8'), /\{moneyText\(toast\.msg\)\}/, 'toast (drawn by Toast.jsx since the toast got its Dismiss button)');
  assert.match(main, /<span class="head">Last:<\/span> \{moneyText\(last\.label\)\}/, 'bottom bar');
  assert.match(main, /last \? moneyText\(last\.label\)/, 'menu Undo');
  assert.match(main, /\{moneyText\(rd\.label\)\}/, 'menu Redo');
  assert.match(main, /\{moneyText\(captureSummary\(c\)\)\}/, 'tap-to-pay banner');
  const card = readFileSync(new URL('DialogCard.jsx', SRC), 'utf8');
  assert.match(card, /\{moneyText\(d\.message\)\}/, 'dialog message');
  assert.match(card, /\{moneyText\(d\.title\)\}/, 'dialog title');
  assert.match(readFileSync(new URL('views/Settings.jsx', SRC), 'utf8'), /\{moneyText\(b\.label\)/, 'History list');
});

test('moneyText puts each amount in a .money span; moneyMask masks only while hidden', async () => {
  const { transformSync } = (await import(new URL('../node_modules/esbuild/lib/main.js', import.meta.url).href)).default;
  const code = transformSync(readFileSync(new URL('money.jsx', SRC), 'utf8'), { loader: 'jsx', jsx: 'automatic', jsxImportSource: 'preact', format: 'esm' }).code
    .replace(/from\s*"preact\/jsx-runtime"/, `from ${JSON.stringify(new URL('../node_modules/preact/jsx-runtime/dist/jsxRuntime.mjs', import.meta.url).href)}`);
  const { moneyText, moneyMask } = await import('data:text/javascript,' + encodeURIComponent(code));
  const flat = x => (Array.isArray(x) ? x.map(flat).join('') : typeof x === 'string' ? x : x && x.props ? `[${flat(x.props.children)}]` : '');
  assert.equal(flat(moneyText('Moved $1,234.56 → Groceries, −$5.00 and +$12 left.')), 'Moved [$1,234.56] → Groceries, [−$5.00] and [+$12] left.');
  assert.equal(flat(moneyText('Paid -$40.00')), 'Paid [-$40.00]');
  assert.equal(moneyText('No amounts here'), 'No amounts here');
  assert.equal(moneyText(null), null);
  assert.equal(flat(moneyText([`a $1.00`, 'b'])), 'a [$1.00]b');
  const cls = new Set();
  globalThis.document = { documentElement: { classList: { contains: c => cls.has(c) } } };
  assert.equal(moneyMask('Mar: $12.00 (cash $3.00)'), 'Mar: $12.00 (cash $3.00)');
  cls.add('hide-money');
  assert.equal(moneyMask('Mar: $12.00 (cash $3.00)'), 'Mar: $••• (cash $•••)');
  delete globalThis.document;
});

test('print and PDF keep amounts; typed amounts stay readable while editing', () => {
  const css = readFileSync(new URL('app.css', SRC), 'utf8');
  assert.match(css, /@media print \{ \.hide-money \.money \{ filter: none; \} \}/);
  assert.match(css, /\.hide-money input\.money/);
  // input.money's filter: none (below) is for typing; at rest the box blurs again (its border kept sharp by
  // .mbox), and print undoes that too, an empty box's placeholder amount included (Tip clear).
  assert.match(css, /\.hide-money input\.money:not\(:focus\):not\(\.peek\), \.hide-money \.field input\.money:placeholder-shown:not\(\.peek\) \{ filter: blur\(/);
  assert.match(css, /@media print \{ \.hide-money input\.money:not\(:focus\):not\(\.peek\), \.hide-money \.field input\.money:placeholder-shown:not\(\.peek\) \{ filter: none; \} \}/);
});

// The blur is cancelled only for what's being typed: rules under .hide-money that set filter: none.
// A selector there that also matches a drawn amount (a <span class="money …"> holding fmt()) un-blurs
// it, as `.hide-money .amt.money` once did for the category picker tiles (CatInput.jsx, class "money amt").
const unblurRules = css => [...css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/@media print \{[^{}]*\{[^}]*\}\s*\}/g, '').matchAll(/([^{}]+)\{([^}]*)\}/g)]
  .filter(([, , body]) => /filter:\s*none/.test(body))
  .flatMap(([, sels]) => sels.split(',').map(x => x.trim()).filter(x => /^\.hide-money\s/.test(x)))
  .map(x => { const last = x.split(/\s+/).at(-1), m = last.match(/^([a-z]*)((?:\.[\w-]+)*)$/); return { sel: x, tag: m?.[1] || '', classes: m ? m[2].split('.').filter(Boolean) : null }; });

test('Hide balances un-blurs only typed amounts, never a drawn one', () => {
  const css = readFileSync(new URL('app.css', SRC), 'utf8');
  const rules = unblurRules(css);
  assert.deepEqual(rules.map(r => r.sel).sort(), ['.hide-money .money.peek', '.hide-money .money.typing', '.hide-money input.money'],
    'a new filter: none under .hide-money: check it matches only typed amounts, then list it here');
  for (const r of rules) assert.ok(r.classes, `selector too complex to check: ${r.sel}`);
  const bad = [];
  for (const f of all) {
    const src = readFileSync(new URL(f, SRC), 'utf8');
    const walk = n => {
      if (n.type === 'JSXElement' && hasMoney(n)) {
        const a = attr(n, 'class') || attr(n, 'className'), cls = new Set(strings(a.value).flatMap(s => s.split(/\s+/)).filter(Boolean));
        for (const r of rules) {
          if (r.tag && r.tag !== tagName(n)) continue;
          if (!r.classes.every(c => cls.has(c))) continue;
          const typedInput = tagName(n) === 'input' || tagName(n) === 'textarea';
          const quickAddBox = f === 'views/QuickAdd.jsx' && cls.has('typing') && !/\bfmt\(/.test(src.slice(n.start, n.end));
          if (!typedInput && !quickAddBox) bad.push(`${f}:${n.loc.start.line}  <${tagName(n)} class="${[...cls].join(' ')}"> matches ${r.sel}`);
        }
      }
      for (const k of kids(n)) walk(k);
    };
    walk(parse(src, { sourceType: 'module', plugins: ['jsx'] }).program);
  }
  assert.deepEqual(bad, [], 'amounts that Hide balances leaves readable because a CSS rule cancels the blur:\n' + bad.join('\n'));
  // .typing is Quick add's typed amount box and nothing else.
  const uses = [];
  for (const f of all) {
    const walk = n => {
      if (n.type === 'JSXElement') { const a = attr(n, 'class') || attr(n, 'className'); if (a?.value && strings(a.value).some(s => /(^|\s)typing(\s|$)/.test(s))) uses.push(`${f}:${n.loc.start.line}`); }
      for (const k of kids(n)) walk(k);
    };
    walk(parse(readFileSync(new URL(f, SRC), 'utf8'), { sourceType: 'module', plugins: ['jsx'] }).program);
  }
  assert.equal(uses.length, 1, 'class "typing" (un-blurred) belongs only on Quick add\'s amount box: ' + uses.join(', '));
  assert.match(uses[0], /^views\/QuickAdd\.jsx:/);
  assert.match(readFileSync(new URL('views/QuickAdd.jsx', SRC), 'utf8'), /<div class=\{'amt money typing ' \+/);
});

test('the category picker tiles (CatInput) blur with Hide balances', () => {
  const css = readFileSync(new URL('app.css', SRC), 'utf8');
  const tile = readFileSync(new URL('views/CatInput.jsx', SRC), 'utf8').match(/<span class="([^"]*\bmoney\b[^"]*)">\{fmt\(a\)\}<\/span>/);
  assert.ok(tile, 'tile amount span found');
  const cls = tile[1].split(/\s+/);
  const hit = unblurRules(css).find(r => !r.tag && r.classes.every(c => cls.includes(c)));
  assert.equal(hit, undefined, `tile amount class="${tile[1]}" is un-blurred by ${hit?.sel}`);
});

test('every file that uses moneyText() or moneyMask() imports it', () => {
  for (const f of all) {
    const src = readFileSync(new URL(f, SRC), 'utf8');
    if (f === 'money.jsx') continue;
    for (const fn of ['moneyText', 'moneyMask']) {
      if (new RegExp(`\\b${fn}\\(`).test(src)) assert.match(src, new RegExp(`import \\{[^}]*\\b${fn}\\b[^}]*\\} from '\\.\\.?/money\\.jsx'`), `${f} uses ${fn}() without importing it`);
    }
  }
});
