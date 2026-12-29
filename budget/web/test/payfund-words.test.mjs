// Three sentences about card payments that could say something untrue (wording only: no amount changes).
// F1: a card's own page claimed its share of the take-back as "set aside for this card and taken back". The
//     take-back is one amount for all cards (coverageAll shares it out in a fixed order), so the share can sit
//     on a card no take-back lowered. The sentence now says only what is true whatever the split.
// F2: Payments to fund, a card left out of the debt plan behind ANOTHER left-out card: "then the cards in your
//     debt plan" left out the other left-out card. It says "other cards" there.
// F5: the Fund sheet accounts for its whole amount: the payoff category's own shortfall and the taken-back
//     money it refills are each said (only when not $0.00), beside each card's Ready to pay.
// F6: the taken-back sentence on the Fund sheet says the amount is PART of the cards' figures that follow (or how
//     much of it is, or that none is), so a reader's sum of what the sheet names comes to the button's amount.
// Uses the QA harness (qa-payfund-lib.mjs: fake DOM, generator, the worked example of payfund-paid-min.test.mjs
// in memory). Fictional data only. NEVER assert.equal / print fake-DOM nodes or whole budgets.
// Run from budget/web:  node --no-warnings --test test/payfund-words.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { B, F, Views, M, T0, gen, situation, fundWith, cents, show, unmount, text, root, all, hasCls, maybe, click, sheetText, shownHidden, setHideMoney } from './qa-payfund-lib.mjs';

const USER = { 'debt:strategy': 'avalanche', 'debt:visa': JSON.stringify({ apr: 29 }) };
const none = bad => assert.ok(bad.length === 0, `${bad.length} failing, e.g.\n  ${bad.slice(0, 5).join('\n  ')}`);
const AMT = /\$\s?\d|\d[.,]\d\d/;
const BACK = /(\$[\d,]+\.\d\d) isn't set aside because money for card payments was taken back to Ready to assign \(one amount for all your cards\): fund it on the Budget tab\./;
const CLAIM = /set aside for this card|taken back from this card|this card's money/;
const cases = [];
for (let s = 1; s <= 400; s++) cases.push(gen(s));

// ---- F1 ---------------------------------------------------------------------------------------------------
/** A card's page: its text, and what of the "not covered" paragraph stays readable with Hide balances on. */
async function page(d, id) {
  await show(Views.AccountDetail, d, { id });
  const t = text(root), el = all(root).filter(x => hasCls(x, 'head') && /not covered by the budget/.test(text(x))).pop();
  const shown = el ? shownHidden(el) : '';
  await unmount();
  return { t, shown };
}
test('F1. the worked example, both plan orders: each card\'s page says its share isn\'t set aside because of the take-back (one amount for all cards), never that it was this card\'s money', async () => {
  // Both take-backs lowered Visa Demo's Ready to pay ($1,050.00 in all); Gold Demo's and Store card's never.
  // The $1,050.00 not refilled all shows on Visa Demo, in either order: it comes off the oldest unpaid purchases
  // (Visa Demo's of the 5th and 6th), and Gold Demo's $40.00 of the 28th keeps its money (takeback-by-date.test.mjs).
  // It was $1,010.00 on Visa Demo and $40.00 on Gold Demo in the avalanche order, where the plan's order decided it
  // (the old words said "$40.00 was set aside for this card and taken back" there).
  for (const [plan, want] of [[{}, { visa: 105000, gold: 0, store: 0 }], [USER, { visa: 105000, gold: 0, store: 0 }]]) {
    const d = situation(plan)[5], c = B.coverageAll(d, M);
    for (const id of ['visa', 'gold', 'store']) {
      assert.ok((c[id].back || 0) === want[id], `${id}: share ${c[id].back || 0}`);
      const { t, shown } = await page(d, id);
      assert.doesNotMatch(t, CLAIM, id);
      const m = t.match(BACK);
      if (!want[id]) { assert.ok(!m && !/taken back to Ready to assign/.test(t), `${id}: no share, no sentence`); continue; }
      assert.ok(m && cents(m[1]) === want[id], `${id}: ${m ? m[1] : 'no sentence'}`);
      assert.ok((t.match(/isn't set aside because/g) || []).length === 1, `${id}: once`);
      assert.ok(!AMT.test(shown), `${id}: the amount is in a .money element (Hide balances): ${shown.slice(0, 80)}`);
    }
  }
  // Gold Demo's page: the $900.00 held in Card payoff, and nothing about a take-back (its $40.00 is Ready to pay).
  const { t } = await page(situation(USER)[5], 'gold');
  assert.match(t, /\$900\.00 not covered by the budget\. \$900\.00 is card overspending rolled into Card payoff: fund it on the Budget tab\./);
  assert.doesNotMatch(t, /taken back to Ready to assign/);
  // Visa Demo's: all of its balance.
  const v = (await page(situation(USER)[5], 'visa')).t;
  assert.match(v, /\$1,900\.00 not covered by the budget\. \$850\.00 is in overspent categories — cover them on the Budget tab\. \$1,050\.00 isn't set aside because money for card payments was taken back to Ready to assign \(one amount for all your cards\): fund it on the Budget tab\./);
});
test('F1. generated budgets: the sentence is on the page of every card carrying a share and of no other, with the share as its amount; the shares add up to no more than all that is taken back', async () => {
  const bad = []; let pages = 0, never = 0;
  for (const { d, info } of cases.slice(0, 150)) {
    const c = B.coverageAll(d, M);
    let sum = 0;
    for (const a of d.accounts) {
      if (a.type !== 'credit' || !c[a.id] || !(c[a.id].debt > 0)) continue;
      const back = c[a.id].back || 0; sum += back;
      const { t } = await page(d, a.id), m = t.match(BACK);
      if (CLAIM.test(t)) bad.push(`seed ${info.seed}: ${a.id} claims the money for this card`);
      if (!back) { if (m) bad.push(`seed ${info.seed}: ${a.id} has the sentence with no share`); continue; }
      pages++; if (!(info.lost[a.id] > 0)) never++;
      if (!m || cents(m[1]) !== back) bad.push(`seed ${info.seed}: ${a.id} says ${m ? m[1] : 'nothing'} for a share of ${back}`);
    }
    if (sum > B.payoffHeld(d, M).takenBack) bad.push(`seed ${info.seed}: shares ${sum} over what is taken back`);
  }
  none(bad);
  assert.ok(pages >= 60 && never >= 1, `${pages} pages with the sentence, ${never} on a card no take-back lowered`);
});

// ---- F2 ---------------------------------------------------------------------------------------------------
/** The smallest case: Gold Demo owes $30.00 and Store card $50.00, both held in Card payoff; `excl` are left out of the debt plan. */
function twoCards(excl) {
  let n = 0;
  const tx = (acct, amount, cat, payee) => ({ id: 'w' + (++n), account_id: acct, amount, date: M + '-02', category_id: cat, payee, created_at: n, deleted: 0 });
  return {
    accounts: [{ id: 'chk', name: 'Demo Checking', type: 'checking', on_budget: 1, sort: 0 }, { id: 'gold', name: 'Gold Demo', type: 'credit', on_budget: 1, sort: 1 }, { id: 'store', name: 'Store card', type: 'credit', on_budget: 1, sort: 2 }],
    groups: [{ id: 'd', name: 'Debt', sort: 0 }], categories: [{ id: 'pay', group_id: 'd', name: 'Card payoff', sort: 0, target: 0, note: '' }], scheduled: [], rules: [], months: [],
    txs: [tx('chk', 100000, null, 'Paycheck'), tx('gold', -3000, 'pay', 'Starting balance'), tx('store', -5000, 'pay', 'Starting balance')],
    prefs: { payoff_category_id: 'pay', roll_card_overspending: '1', ...(excl.length ? { 'debt:exclude': JSON.stringify(excl) } : {}) },
  };
}
const sentences = async d => { await show(Views.Accounts, d); const s = all(root).filter(x => hasCls(x, 'ptffirst')).map(text); await unmount(); return s.join(' | '); };
const ready = d => { const c = B.coverageAll(d, M); return Object.keys(c).sort().map(k => `${k} ${c[k].ready}`).join(', '); };
test('F2. Gold Demo $30.00 and Store card $50.00, both left out of the debt plan: Store card\'s $55.00 pays Gold Demo\'s $30.00 first, and the row says "other cards", not "the cards in your debt plan"', async () => {
  const d = twoCards(['gold', 'store']), P = F.paymentsToFund(d, M, T0), l = P.lines.find(x => x.id === 'store');
  // Estimated minimums of $25.00 each. A left-out card has no minimum reserved: Gold Demo's whole $30.00 comes
  // before Store card (smaller balance first), so Store card's $25.00 takes $55.00.
  assert.ok(l.fund === 5500 && l.short === 2500 && l.first.cards === 3000 && l.planOut && l.aheadOut && !l.mins, [l.fund, l.short, l.first.cards, l.planOut, l.aheadOut, l.mins].join());
  assert.equal(ready(fundWith(F, d, 5500)), 'gold 3000, store 2500');
  assert.equal(await sentences(d), 'Funding it takes $55.00: Card payoff pays other cards first.');
  // Only Store card left out: Gold Demo is in the plan, and the ending is as it was.
  const one = twoCards(['store']), l1 = F.paymentsToFund(one, M, T0).lines.find(x => x.id === 'store');
  assert.ok(l1.fund === 5500 && l1.planOut && !l1.aheadOut, [l1.fund, l1.planOut, l1.aheadOut].join());
  assert.equal(await sentences(one), 'Funding it takes $55.00: Card payoff pays the cards in your debt plan first.');
  // Neither left out: Gold Demo's $25.00 minimum only.
  assert.equal(await sentences(twoCards([])), "Funding it takes $50.00: Card payoff pays other cards' minimums first.");
  // After a prefix ("…, then …"): $10.00 of cash spending filed in Card payoff is filled first.
  const cash = d0 => ({ ...d0, txs: [...d0.txs, { id: 'wc', account_id: 'chk', amount: -1000, date: M + '-03', category_id: 'pay', payee: 'Demo Shop', created_at: 50, deleted: 0 }] });
  assert.equal(await sentences(cash(d)), "Funding it takes $35.00: Card payoff is $10.00 overspent apart from its card debt, and that's filled first. | Funding it takes $65.00: Card payoff is $10.00 overspent apart from its card debt, and that's filled first, then other cards.");
  assert.match(await sentences(cash(one)), /Funding it takes \$65\.00: Card payoff is \$10\.00 overspent apart from its card debt, and that's filled first, then the cards in your debt plan\.$/);
});
test('F2. generated budgets: "the cards in your debt plan" only when every card the rest reaches is in the plan; a left-out card\'s row changes its ending only when one is not', () => {
  const bad = []; let inPlan = 0, other = 0;
  for (const { d, info } of cases) {
    if (!info.hasPayoff || !info.byPlan) continue;
    const P = F.paymentsToFund(d, M, T0), c0 = B.coverageAll(d, M), plan = Object.fromEntries(B.debtList(d).map(p => [p.id, p]));
    for (const l of P.lines) {
      if (!l.planOut || !(l.fund > 0) || l.mins || !(l.first.cards - l.refill.cards > 0)) continue;
      // The cards (not this one) that get more than their own taken-back money put back.
      const c1 = B.coverageAll(fundWith(F, d, l.fund), M);
      const rose = Object.keys(c1).filter(id => id !== l.id && Math.max(0, c1[id].ready - c0[id].ready) > Math.max(0, (c0[id].back || 0) - (c1[id].back || 0)));
      const out = rose.some(id => !plan[id] || plan[id].excluded);
      if (out !== l.aheadOut) bad.push(`seed ${info.seed}: ${l.id} aheadOut ${l.aheadOut}, but ${out ? 'a' : 'no'} card outside the plan gets money`);
      if (l.aheadOut) other++; else inPlan++;
    }
  }
  none(bad);
  assert.ok(inPlan >= 5 && other >= 1, `${inPlan} rows ending "the cards in your debt plan", ${other} "other cards"`);
});

// ---- F5 ---------------------------------------------------------------------------------------------------
const NOTE = /^For (.+?)'s minimum payments?\.(?: (.+?) is (\$[\d,]+\.\d\d) overspent apart from its card debt, and that's filled first\.)?(?: (\$[\d,]+\.\d\d) of the amount puts back money you took back to Ready to assign(?:: it is part of the cards?'s? figures? that follows?, not on top of (?:it|them)|: \$[\d,]+\.\d\d of it is in the cards?'s? figures? that follows?, the rest shows on no card| and shows on no card)\.)?(?: (.*))?$/;
/**
 * A Fund sheet's note against what funding `x` does. The amounts it names: the payoff category's own shortfall
 * (own), the taken-back money refilled (back), and each changed card's Ready to pay after it. They account for
 * x to the cent: x = the cards' rises + own + the part of `back` that shows on no card (the rest of `back` is
 * in the cards' rises: their taken-back shares put back).
 */
function checkNote(d, x, who, bad, st) {
  const t = F.fundNote(d, M, x, who), m = t.match(NOTE);
  if (!m) { bad(`fund ${x}: does not parse: "${t}"`); return null; }
  const own = m[3] ? cents(m[3]) : 0, back = m[4] ? cents(m[4]) : 0;
  const ids = Object.fromEntries(d.accounts.map(a => [a.name, a.id]));
  const c0 = B.coverageAll(d, M), a = fundWith(F, d, x), c1 = B.coverageAll(a, M);
  const said = {};
  for (const k of (m[5] || '').matchAll(/([A-Z][A-Za-z ]+?)'s (?:Ready to pay rises )?to (\$[\d,]+\.\d\d)/g)) said[ids[k[1].trim()]] = cents(k[2]);
  let rises = 0, shown = 0;
  for (const id of Object.keys(c1)) {
    const changed = c1[id].ready !== c0[id].ready;
    if (changed ? said[id] !== c1[id].ready : id in said) bad(`fund ${x}: ${id} said ${said[id]}, is ${c1[id].ready}`);
    if (id in said) { rises += said[id] - c0[id].ready; shown += Math.min(Math.max(0, said[id] - c0[id].ready), Math.max(0, (c0[id].back || 0) - (c1[id].back || 0))); }
  }
  // Each sentence only when its amount isn't $0.00, and with the right amount.
  if (m[3] && !(own > 0)) bad(`fund ${x}: names an own shortfall of $0.00`);
  if (m[4] && !(back > 0)) bad(`fund ${x}: names $0.00 of taken-back money`);
  if (m[2] && m[2] !== 'Card payoff') bad(`fund ${x}: names "${m[2]}"`);
  const refilled = B.payoffHeld(d, M).takenBack - B.payoffHeld(a, M).takenBack;
  if (back !== refilled) bad(`fund ${x}: says ${back} taken back is refilled, ${refilled} is`);
  if (back < shown) bad(`fund ${x}: the cards show ${shown} of taken-back money put back, the sheet says ${back}`);
  // The whole amount, to the cent.
  if (rises + own + (back - shown) !== x) bad(`fund ${x}: rises ${rises} + own ${own} + taken back on no card ${back - shown} = ${rises + own + back - shown}: "${t}"`);
  // "filled first" / "refilled first": within own + back, no card gets anything but its taken-back share put back.
  if (own + back > 0 && own + back < x) {
    const cy = B.coverageAll(fundWith(F, d, own + back), M);
    if (Object.keys(cy).some(id => cy[id].ready - c0[id].ready > Math.max(0, (c0[id].back || 0) - (cy[id].back || 0)))) bad(`fund ${x}: a card gets other money within the first ${own + back}: "${t}"`);
  }
  st.sheets++; if (own) st.own++; if (back) st.back++; if (own && back) st.both++; if (!own && !back) st.neither++; if (back - shown > 0) st.noCard++;
  return { own, back, shown, t };
}
test('F5. generated budgets, every Fund sheet (each row\'s and Fund all): the amounts named add up to the button\'s amount to the cent, each sentence only when its amount isn\'t $0.00; a row\'s sheet agrees with the row\'s sentence', () => {
  const bad = [], st = { sheets: 0, own: 0, back: 0, both: 0, neither: 0, noCard: 0, all: 0 };
  for (const { d, info } of cases) {
    if (!info.hasPayoff) continue;
    const say = msg => bad.push(`seed ${info.seed}: ${msg}`);
    const P = F.paymentsToFund(d, M, T0), can = P.lines.filter(l => l.fund > 0), c0 = B.coverageAll(d, M);
    for (const l of can) {
      const r = checkNote(d, l.fund, [l.name], say, st);
      if (!r) continue;
      // The row's sentence ("Funding it takes …") names the same own shortfall, and the same taken-back money less this card's own share.
      const c1 = B.coverageAll(fundWith(F, d, l.fund), M), mine = Math.min(Math.max(0, c1[l.id].ready - c0[l.id].ready), Math.max(0, (c0[l.id].back || 0) - (c1[l.id].back || 0)));
      if (r.own !== l.first.other - l.refill.other) say(`${l.id}: sheet own shortfall ${r.own}, row ${l.first.other - l.refill.other}`);
      if (r.back !== l.refill.cards + l.refill.other + mine) say(`${l.id}: sheet taken back ${r.back}, row ${l.refill.cards + l.refill.other} + its own ${mine}`);
    }
    if (can.length > 1) { st.all++; checkNote(d, P.fundAll, can.map(l => l.name), say, st); }
  }
  none(bad);
  for (const [k, min] of Object.entries({ sheets: 300, all: 80, own: 10, back: 150, both: 5, neither: 20, noCard: 20 })) assert.ok(st[k] >= min, `${k}: ${st[k]}`);
});
test('F5. the example: $50.00 of cash spending filed in Card payoff, Fund all $1,225.00: the sheet says the $50.00 and the $1,050.00, and with the cards\' rises that is $1,225.00', async () => {
  const at = situation(USER)[1];
  const d = { ...at, txs: [...at.txs, { id: 'cash1', account_id: 'chk', amount: -5000, date: M + '-04', category_id: 'pay', payee: 'Demo Shop', created_at: 99, deleted: 0 }] };
  assert.ok(F.paymentsToFund(d, M, T0).fundAll === 122500);
  assert.equal(ready(d), 'gold 0, store 0, visa 0');
  const WANT = "For Gold Demo, Store card and Visa Demo's minimum payments. Card payoff is $50.00 overspent apart from its card debt, and that's filled first. $1,050.00 of the amount puts back money you took back to Ready to assign: it is part of the cards' figures that follow, not on top of them. Visa Demo's Ready to pay rises to $1,050.00; Gold Demo's to $100.00; Store card's to $25.00.";
  assert.equal(F.fundNote(d, M, 122500, ['Gold Demo', 'Store card', 'Visa Demo']), WANT);
  assert.ok(5000 + 105000 + 10000 + 2500 === 122500);   // own shortfall + Visa Demo's rise (all of it the $1,050.00 refilled) + Gold Demo's + Store card's
  const bad = [], st = { sheets: 0, own: 0, back: 0, both: 0, neither: 0, noCard: 0 };
  checkNote(d, 122500, ['Gold Demo', 'Store card', 'Visa Demo'], m => bad.push(m), st);
  none(bad);
  // As drawn, with Hide balances on: the Fund all sheet carries it, every amount in a .money element.
  setHideMoney(true);
  try {
    await show(Views.Accounts, d);
    await click(maybe(n => n.localName === 'button' && hasCls(n, 'fundall')));
    const st1 = sheetText(), fn = maybe(n => hasCls(n, 'fundnote'));
    assert.ok(st1.includes('Fund $1,225.00 of card debt'), st1.slice(0, 80));
    assert.ok(fn && text(fn) === WANT, fn ? text(fn) : 'no note');
    assert.ok(!AMT.test(shownHidden(fn)), shownHidden(fn));
    await unmount();
    // A row's sheet: Visa Demo's $64.92 is all taken-back money put back (refilled before the category's own $50.00).
    await show(Views.Accounts, d);
    await click(maybe(n => n.localName === 'button' && n.attributes['aria-label'] === 'Fund $64.92 for Visa Demo'));
    const fn2 = maybe(n => hasCls(n, 'fundnote'));
    assert.ok(fn2 && text(fn2) === "For Visa Demo's minimum payment. $64.92 of the amount puts back money you took back to Ready to assign: it is part of the card's figure that follows, not on top of it. Visa Demo's Ready to pay rises to $64.92.", fn2 ? text(fn2) : 'no note');
    await unmount();
  } finally { setHideMoney(false); }
  // Nothing taken back, nothing of the category's own: neither sentence.
  const plain = situation()[0];
  const P = F.paymentsToFund(plain, M, T0);
  if (P.fundAll > 0) assert.doesNotMatch(F.fundNote(plain, M, P.fundAll, P.lines.filter(l => l.fund > 0).map(l => l.name)), /filled first|puts back/);
});

// ---- F6 ---------------------------------------------------------------------------------------------------
// The taken-back sentence, read as a reader does: how much of the amount it names is in the figures that follow.
const HOW = /(\$[\d,]+\.\d\d) of the amount puts back money you took back to Ready to assign(?:(: it is part of (the cards' figures that follow, not on top of them|the card's figure that follows, not on top of it))|: (\$[\d,]+\.\d\d) of it is in (the cards' figures that follow|the card's figure that follows), the rest shows on no card| and shows on no card)\./;
test('F6. the three shapes in words', () => {
  const lead = '$163.49 of the amount puts back money you took back to Ready to assign';
  assert.ok(F.refillPartWords(16349, 16349, 2) === lead + ": it is part of the cards' figures that follow, not on top of them");
  assert.ok(F.refillPartWords(16349, 16349, 1) === lead + ": it is part of the card's figure that follows, not on top of it");
  assert.ok(F.refillPartWords(16349, 2522, 3) === lead + ": $25.22 of it is in the cards' figures that follow, the rest shows on no card");
  assert.ok(F.refillPartWords(16349, 2522, 1) === lead + ": $25.22 of it is in the card's figure that follows, the rest shows on no card");
  assert.ok(F.refillPartWords(16349, 0, 2) === lead + ' and shows on no card');
  assert.ok(F.refillPartWords(16349, 16349, 0) === lead + ' and shows on no card', 'no card figures listed');
  // The row on the Payments to fund card keeps its own words.
  assert.ok(F.refillWords(105000) === '$1,050.00 you took back to Ready to assign is refilled first');
});
test('F6. generated budgets, every Fund sheet: the button\'s amount = own shortfall + the listed cards\' rises + the part of the refill said to show on no card, to the cent; each of the three shapes occurs and is the right one', () => {
  const bad = [], st = { sheets: 0, noBack: 0, all: 0, part: 0, none: 0, one: 0, many: 0 };
  const more = []; for (let s = 401; s <= 1000; s++) more.push(gen(s));
  for (const { d, info } of [...cases, ...more]) {
    if (!info.hasPayoff) continue;
    const P = F.paymentsToFund(d, M, T0), can = P.lines.filter(l => l.fund > 0), c0 = B.coverageAll(d, M);
    const ids = Object.fromEntries(d.accounts.map(a => [a.name, a.id]));
    const sheets = can.map(l => [l.fund, [l.name]]);
    if (can.length > 1) sheets.push([P.fundAll, can.map(l => l.name)]);
    for (const [x, who] of sheets) {
      const t = F.fundNote(d, M, x, who), m = t.match(NOTE), say = msg => bad.push(`seed ${info.seed}: fund ${x}: ${msg}: "${t}"`);
      if (!m) { say('does not parse'); continue; }
      st.sheets++;
      if (/refilled first|below/.test(t)) say('the old words, or "below" for figures in the same paragraph');
      // What the sheet says, and nothing else: the own shortfall, the cards' figures, the taken-back sentence.
      const own = m[3] ? cents(m[3]) : 0, h = t.match(HOW), back = m[4] ? cents(m[4]) : 0;
      if (!!h !== !!m[4] || (h && cents(h[1]) !== back) || (t.match(/puts back money/g) || []).length > 1) { say('the taken-back sentence does not read'); continue; }
      const said = [...(m[5] || '').matchAll(/([A-Z][A-Za-z ]+?)'s (?:Ready to pay rises )?to (\$[\d,]+\.\d\d)/g)].map(k => [ids[k[1].trim()], cents(k[2])]);
      if (said.some(([id]) => !id) || new Set(said.map(k => k[0])).size !== said.length) { say('a card figure does not read'); continue; }
      const rises = said.reduce((sum, [id, to]) => sum + to - c0[id].ready, 0);
      const inFigures = !h ? 0 : h[2] ? back : h[4] ? cents(h[4]) : 0, noCard = back - inFigures;
      // A reader's sum: nothing counted twice, nothing left out.
      if (own + rises + noCard !== x) say(`own ${own} + rises ${rises} + on no card ${noCard} = ${own + rises + noCard}`);
      if (!h) { st.noBack++; continue; }
      // The right shape, against what the Fund does: the listed cards' taken-back shares put back.
      const a = fundWith(F, d, x), c1 = B.coverageAll(a, M);
      const refilled = B.payoffHeld(d, M).takenBack - B.payoffHeld(a, M).takenBack;
      let shown = 0;
      for (const [id, to] of said) shown += Math.min(Math.max(0, to - c0[id].ready), Math.max(0, (c0[id].back || 0) - (c1[id].back || 0)));
      if (back !== refilled) say(`says ${back} is put back, ${refilled} is`);
      if (inFigures !== shown) say(`says ${inFigures} of it is in the figures, ${shown} is`);
      const shape = h[2] ? 'all' : h[4] ? 'part' : 'none', want = shown === 0 ? 'none' : shown === back ? 'all' : 'part';
      if (shape !== want) say(`shape "${shape}", should be "${want}" (${shown} of ${back} on the listed cards)`);
      if (h[4] && !(noCard > 0 && inFigures > 0)) say('"the rest" of $0.00, or $0.00 "of it"');
      st[shape]++;
      // "the card's figure" exactly when one figure follows; with none following, only "shows on no card".
      const words = h[3] || h[5];
      if (words) { const one = /^the card's figure/.test(words); if (one !== (said.length === 1)) say(`${said.length} figures follow`); st[one ? 'one' : 'many']++; }
    }
  }
  none(bad);
  for (const [k, min] of Object.entries({ sheets: 800, noBack: 50, all: 500, part: 100, none: 2, one: 100, many: 400 })) assert.ok(st[k] >= min, `${k}: ${st[k]}`);
});
