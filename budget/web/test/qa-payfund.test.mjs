// Independent QA of payfund-fix (on v1.75.10): a card's minimum is reserved from Card payoff only as far as it is
// still unpaid this month; Payments to fund says why a Fund amount is more than the shortfall; Ready to pay after
// a take-back names no category for what is left.
// Own generator (qa-payfund-lib.mjs: 2-5 cards, closed / off-budget / left-out cards, three orders, payments on
// the last day of last month, this month and the 1st of next month, deleted and edited-down payments, refunds,
// take-backs, funding), compared with v1.75.10 (git archive c80d263). The long runs are qa-payfund-sweep.mjs
// (engine, thousands of budgets) and qa-payfund-screen.mjs (every sentence on Accounts); the layout checks are
// qa-payfund-screens.browser.mjs. Fictional data only.
// Run from budget/web:  node --no-warnings --test test/qa-payfund.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { B, F, B0, F0, Views, noBase, store, M, P1, N, T0, gen, situation, fundWith, takeBack, addPay, paidTo, payRow, rta, sumAsg, setAsg, lastDay, show, unmount, text, root, all, hasCls, maybe } from './qa-payfund-lib.mjs';
import { checkBudget, cnt as seen, ex as seenEx } from './qa-payfund-screen.mjs';

const SEEDS = 400;
const cases = [];
for (let s = 1; s <= SEEDS; s++) cases.push(gen(s));
const none = bad => assert.ok(bad.length === 0, `${bad.length} failing, e.g.\n  ${bad.slice(0, 5).join('\n  ')}`);
const USER = { 'debt:strategy': 'avalanche', 'debt:visa': JSON.stringify({ apr: 29 }) };
const per = (Bx, d, m = M) => { const c = Bx.coverageAll(d, m); return Object.keys(c).sort().map(k => `${k} ${c[k].ready}`).join(', '); };

test('the generator reaches the cases that matter', () => {
  const st = {};
  for (const { info } of cases) { for (const s of new Set(info.steps)) st[s] = (st[s] || 0) + 1; st[info.strategy] = (st[info.strategy] || 0) + 1; st['cards' + info.nc] = (st['cards' + info.nc] || 0) + 1; if (info.excl.length) st.excl = (st.excl || 0) + 1; if (info.closed) st.closed = (st.closed || 0) + 1; if (info.offBudget) st.off = (st.off || 0) + 1; }
  for (const [k, min] of Object.entries({ 'take': 100, 'take-all': 80, 'fund-row': 20, 'fund-all': 10, 'pay-min': 40, 'pay-below': 40, 'pay-above': 40, 'pay-shown': 50, 'pay-next-month': 30, 'pay-deleted': 15, 'pay-edited-down': 15, refund: 40, snowball: 100, avalanche: 100, custom: 40, cards2: 50, cards5: 20, excl: 80, closed: 20, off: 20 })) assert.ok(st[k] >= min, `${k}: ${st[k]} of ${SEEDS}`);
});

// ---- A. No total changes ----------------------------------------------------------------------------------
function totals(Bx, Fx, d) {
  const out = [];
  for (const m of [P1, M, N]) {
    const v = Bx.monthView(d, m);
    out.push(m, v.ready_to_assign, v.rta_raw, v.cash ?? 0, v.assigned_future ?? 0, v.held_for_next ?? 0, v.borrowed_from_next ?? 0);
    for (const g of v.groups) for (const r of g.rows) out.push(r.assigned, r.activity, r.available, r.paid_down || 0);
    const c = Bx.coverageAll(d, m);
    let rdy = 0, unc = 0, rolled = 0, from = 0;
    for (const k of Object.keys(c).sort()) { rdy += c[k].ready; unc += c[k].uncovered; rolled += c[k].rolled; from += c[k].fromPayoff || 0; out.push(k, c[k].debt, c[k].uncategorized, c[k].overspent, c[k].back || 0, c[k].rolled + (c[k].fromPayoff || 0)); }
    out.push('S', rdy, unc, rolled, from);
    const h = Bx.payoffHeld(d, m); out.push(h.paidDown, h.takenBack);
  }
  if (d.prefs.payoff_category_id) {
    for (const m of [P1, M, N]) { const s = Fx.payoffSetAside(d, m), t = Fx.payoffTakeable(d, m, M); out.push('T', s.total, s.funded, s.spare, s.inPayoff, t.total, t.here, t.earlier); }
    out.push(Fx.payoffAbsorb(d, M), Fx.payoffMatched(d, M).counts);
  }
  const T = Fx.statusTiles(d, M); out.push(T.cash ?? 0, T.card ?? 0, T.payoffDebt ? T.payoffDebt.amount : 0);
  return out.join(',');
}
test('A. no total differs from v1.75.10: Ready to assign, every category row, Card payoff, set aside and takeable, each card\'s debt and taken-back share, the sums over cards (last, this and next month; also after a Fund and a take-back)', { skip: noBase }, () => {
  const bad = []; let n = 0;
  for (const { d, info } of cases) {
    const states = [d];
    if (info.hasPayoff) {
      const row = payRow(d);
      if (row && row.available < 0) states.push(fundWith(F, d, Math.ceil(-row.available / 3)));
      const here = F.payoffTakeable(d, M, M).here;
      if (here > 1) states.push(takeBack(F, d, Math.ceil(here / 2)).d);
    }
    for (const x of states) { n++; if (totals(B, F, x) !== totals(B0, F0, x)) bad.push(`seed ${info.seed}: a total differs`); }
  }
  none(bad);
  assert.ok(n > 900, `${n} comparisons`);
});

// ---- B. Which card shows the money ----------------------------------------------------------------------
test('B. a card\'s Ready to pay differs from v1.75.10 only in the plan\'s order, in a month with a payment to a card, and never to the loss of a card with nothing paid', { skip: noBase }, () => {
  const bad = []; let moved = 0;
  for (const { d, info } of cases) for (const m of [P1, M, N]) {
    if (per(B, d, m) === per(B0, d, m)) continue;
    moved++;
    if (!info.byPlan) bad.push(`seed ${info.seed}: differs in your own card order`);
    if (!info.budgetCards.some(id => paidTo(d, id, m) > 0)) bad.push(`seed ${info.seed}: differs in ${m} with no payment dated in it`);
    const c1 = B.coverageAll(d, m), c0 = B0.coverageAll(d, m);
    for (const id of Object.keys(c1)) if (c1[id].ready < c0[id].ready && !(paidTo(d, id, m) > 0)) bad.push(`seed ${info.seed}: ${id}, nothing paid, shows ${c1[id].ready} (was ${c0[id].ready})`);
  }
  none(bad);
  assert.ok(moved >= 10, `the split differs on ${moved} month pages`);
});
test('B. no card becomes short, or more short, that has paid nothing this month; and while a minimum still waits no card holds more of Card payoff\'s money than its own unpaid minimum (v1.75.10 did)', { skip: noBase }, () => {
  const bad = []; let was = 0;
  for (const { d, info } of cases) {
    if (!info.hasPayoff) continue;
    const P = F.paymentsToFund(d, M, T0), Q = F0.paymentsToFund(d, M, T0);
    for (const l of P.lines) { const o = Q.lines.find(z => z.id === l.id); if ((!o || l.short > o.short) && !(paidTo(d, l.id) > 0)) bad.push(`seed ${info.seed}: ${l.id} short ${l.short}, was ${o ? o.short : 'not listed'}`); }
    if (!info.byPlan) continue;
    const plan = B.debtList(d), left = p => (p.excluded ? 0 : Math.max(0, p.min - paidTo(d, p.id)));
    for (const [Bx, isNew] of [[B, true], [B0, false]]) {
      const c = Bx.coverageAll(d, M);
      const waiting = plan.some(p => c[p.id] && info.budgetCards.includes(p.id) && (c[p.id].fromPayoff || 0) < left(p) && c[p.id].rolled - (c[p.id].back || 0) > 0);
      if (waiting && plan.some(p => c[p.id] && (c[p.id].fromPayoff || 0) > left(p))) { if (isNew) bad.push(`seed ${info.seed}: money parked beyond an unpaid minimum while another minimum waits`); else was++; }
    }
  }
  none(bad);
  assert.ok(was >= 3, `the rule bites: v1.75.10 breaks it in ${was} budgets`);
});
test('B. the month a payment counts for: the last day of last month and the 1st of next month do not count for this month', { skip: noBase }, () => {
  // The example before any take-back, $110.00 funded into Card payoff (avalanche order: Gold Demo before Store card):
  // Gold Demo's $100.00 minimum, then $10.00 of Store card's (about $25.00).
  const d = fundWith(F, situation(USER)[0], 11000);
  assert.equal(per(B, d), 'gold 10000, store 1000, visa 105000');
  assert.equal(per(B0, d), per(B, d));
  // Gold Demo is paid $60.00 of its $100.00 minimum out of that money. $50.00 is left in Card payoff.
  const on = date => addPay(d, 'gold', 6000, date);
  // Dated this month (the 1st, the 28th, the last day): $40.00 of the minimum is still to pay and reserved; Store card keeps its $10.00.
  for (const date of [M + '-01', T0, lastDay(M)]) {
    assert.equal(per(B, on(date)), 'gold 4000, store 1000, visa 105000', date);
    assert.equal(per(B0, on(date)), 'gold 5000, store 0, visa 105000', 'v1.75.10 reserved all $100.00 again: Store card lost its $10.00');
    // Next month's page: a new month, the whole minimum is to pay again (as on v1.75.10).
    assert.equal(per(B, on(date), N), 'gold 5000, store 0, visa 105000');
    assert.equal(per(B0, on(date), N), per(B, on(date), N));
  }
  // Dated the last day of last month: no payment of this month (and it came before this month's money), so the
  // whole minimum stays reserved, as before.
  assert.equal(per(B, on(lastDay(P1))), 'gold 10000, store 1000, visa 105000');
  assert.equal(per(B0, on(lastDay(P1))), per(B, on(lastDay(P1))));
  // Dated the 1st of next month: this month's page as on v1.75.10 (the whole minimum reserved); next month's page counts it.
  assert.equal(per(B, on(N + '-01')), 'gold 5000, store 0, visa 105000');
  assert.equal(per(B0, on(N + '-01')), per(B, on(N + '-01')));
  assert.equal(per(B, on(N + '-01'), N), 'gold 4000, store 1000, visa 105000');
  assert.equal(per(B0, on(N + '-01'), N), 'gold 5000, store 0, visa 105000');
  // Deleted again: as it was. Edited down to $0.01: $99.99 of the minimum is reserved.
  assert.equal(per(B, { ...on(T0), txs: on(T0).txs.filter(t => !t.transfer_id) }), per(B, d));
  const edited = on(T0); const tiny = { ...edited, txs: edited.txs.map(t => (t.transfer_id ? { ...t, amount: Math.sign(t.amount) } : t)) };
  assert.equal(per(B, tiny), 'gold 9999, store 1000, visa 105000');
  assert.equal(per(B0, tiny), 'gold 10000, store 999, visa 105000');
  // The totals are the same in every one of them.
  for (const x of [on(M + '-01'), on(T0), on(lastDay(M)), on(lastDay(P1)), on(N + '-01'), tiny]) assert.ok(totals(B, F, x) === totals(B0, F0, x), 'totals');
});

// ---- C. Fund buttons ------------------------------------------------------------------------------------
test('C. every Fund amount and Fund all: costs Ready to assign exactly that, leaves the card as funded as funding gets it, a cent less does not; none is larger than on v1.75.10; none gives another card more than its unpaid minimum', { skip: noBase }, () => {
  const bad = []; let rows = 0, fell = 0, same = 0;
  for (const { d, info } of cases) {
    if (!info.hasPayoff) continue;
    const say = m => bad.push(`seed ${info.seed}: ${m}`);
    const P = F.paymentsToFund(d, M, T0), Q = F0.paymentsToFund(d, M, T0), c0 = B.coverageAll(d, M), plan = B.debtList(d);
    const deficit = Math.max(0, -(payRow(d)?.available || 0)), most = deficit ? B.coverageAll(fundWith(F, d, deficit), M) : c0;
    const left = p => (p.excluded ? 0 : Math.max(0, p.min - paidTo(d, p.id)));
    const short = x => Object.fromEntries(F.paymentsToFund(x, M, T0).lines.map(l => [l.id, l.short]));
    for (const l of P.lines) {
      const best = Math.min(l.target, Math.max(l.ready, most[l.id].ready));
      if ((l.fund > 0) !== (best > l.ready)) say(`${l.id}: Fund ${l.fund} but funding ${best > l.ready ? 'helps' : "can't help"}`);
      if (!l.fund) continue;
      rows++;
      const a = fundWith(F, d, l.fund), c1 = B.coverageAll(a, M);
      if (rta(d) - rta(a) !== l.fund) say(`${l.id}: Fund ${l.fund} costs ${rta(d) - rta(a)}`);
      if (c1[l.id].ready < best) say(`${l.id}: Fund ${l.fund} is not enough`);
      if ((short(a)[l.id] || 0) !== l.left) say(`${l.id}: short after its Fund is not what the row said`);
      if (l.fund > 1 && B.coverageAll(fundWith(F, d, l.fund - 1), M)[l.id].ready >= best) say(`${l.id}: a cent less than ${l.fund} is enough`);
      if (info.byPlan && !l.planOut) for (const p of plan) { if (p.id === l.id || !c1[p.id]) continue; const f1 = c1[p.id].fromPayoff || 0; if (f1 > (c0[p.id].fromPayoff || 0) && f1 > left(p)) say(`${l.id}: its Fund gives ${p.id} ${f1}, beyond its unpaid minimum ${left(p)}`); }
      const o = Q.lines.find(z => z.id === l.id);
      if (o && o.fund > 0) { if (l.fund > o.fund) say(`${l.id}: Fund ${l.fund}, was ${o.fund}`); else if (l.fund < o.fund) fell++; else same++; }
    }
    if (P.fundAll > 0) {
      const a = fundWith(F, d, P.fundAll), after = F.paymentsToFund(a, M, T0);
      if (rta(d) - rta(a) !== P.fundAll) say(`Fund all ${P.fundAll} costs ${rta(d) - rta(a)}`);
      if (after.fundAll !== 0 || after.lines.some(l => l.fund > 0)) say(`still fundable after Fund all ${P.fundAll}`);
      if (P.fundAll > 1 && !F.paymentsToFund(fundWith(F, d, P.fundAll - 1), M, T0).lines.some(l => l.fund > 0)) say(`a cent less than Fund all ${P.fundAll} is enough`);
      if (Q.fundAll > 0 && P.fundAll > Q.fundAll) say(`Fund all ${P.fundAll}, was ${Q.fundAll}`);
    }
  }
  none(bad);
  assert.ok(rows >= 250 && fell >= 8 && same >= 200, `${rows} rows, ${fell} smaller than on v1.75.10, ${same} the same`);
});
test('C. the Fund sheet says what the Fund does: each card it names ends at the figure said, no other card changes, and the taken-back amount is what this Fund refills', () => {
  const bad = []; let sheets = 0, refills = 0;
  for (const { d, info } of cases) {
    if (!info.hasPayoff) continue;
    const P = F.paymentsToFund(d, M, T0), c0 = B.coverageAll(d, M), tb0 = B.payoffHeld(d, M).takenBack, can = P.lines.filter(l => l.fund > 0);
    const ids = Object.fromEntries(d.accounts.map(a => [a.name, a.id]));
    const list = can.map(l => [l.fund, [l.name], l.refill.cards + l.refill.other]);
    if (can.length > 1) list.push([P.fundAll, can.map(l => l.name), P.refill]);
    for (const [x, who, refill] of list) {
      sheets++;
      const t = F.fundNote(d, M, x, who, refill), a = fundWith(F, d, x), c1 = B.coverageAll(a, M), said = {};
      for (const m of t.matchAll(/([A-Z][A-Za-z ]+?)'s (?:Ready to pay rises )?to (\$[\d,]+\.\d\d)/g)) said[ids[m[1].trim()]] = Math.round(parseFloat(m[2].replace(/[$,]/g, '')) * 100);
      for (const id of Object.keys(c1)) { const ch = c1[id].ready !== c0[id].ready; if (ch ? said[id] !== c1[id].ready : id in said) bad.push(`seed ${info.seed}: fund ${x}: ${id} said ${said[id]}, is ${c1[id].ready} (was ${c0[id].ready})`); }
      const rm = t.match(/(\$[\d,]+\.\d\d) of the amount puts back money you took back to Ready to assign(?:(: it is part of the cards?'s? figures? that follows?, not on top of (?:it|them)\.)|: (\$[\d,]+\.\d\d) of it is in the cards?'s? figures? that follows?, the rest shows on no card\.| and shows on no card\.)/);
      if (rm) { refills++; const v = Math.round(parseFloat(rm[1].replace(/[$,]/g, '')) * 100); if (v !== tb0 - B.payoffHeld(a, M).takenBack) bad.push(`seed ${info.seed}: fund ${x}: says ${v} refilled`);
        // The "in the cards' figures" part is the part of the refill that shows on the cards listed; "the rest" is not $0.00 exactly where part shows and part does not.
        let shown = 0; for (const id of Object.keys(said)) shown += Math.min(Math.max(0, c1[id].ready - c0[id].ready), Math.max(0, (c0[id].back || 0) - (c1[id].back || 0)));
        const inCards = rm[2] ? v : rm[3] ? Math.round(parseFloat(rm[3].replace(/[$,]/g, '')) * 100) : 0;
        if (inCards !== shown || !!rm[3] !== (shown > 0 && v - shown > 0)) bad.push(`seed ${info.seed}: fund ${x}: says ${inCards} of ${v} is in the cards' figures, ${shown} is: "${t}"`); }
    }
  }
  none(bad);
  assert.ok(sheets >= 300 && refills >= 150, `${sheets} sheets, ${refills} naming taken-back money`);
});
test('C. through the real store: the row\'s Fund and Fund all are never refused (the example in both orders and 30 generated budgets)', async () => {
  const { db } = store;
  const put = async d => {
    for (const t of ['budget_months', 'household_prefs', 'transactions', 'history', 'outbox']) await db[t].clear();
    for (const b of d.months) await store.assign(b.category_id, b.month, b.assigned);
    for (const [k, v] of Object.entries(d.prefs)) await store.setPref(k, v);
    await db.history.clear(); await db.outbox.clear();
  };
  const reload = async d => ({ ...d, months: (await db.budget_months.toArray()).filter(r => !r.deleted), prefs: Object.fromEntries((await db.household_prefs.toArray()).filter(r => !r.deleted).map(r => [r.id, r.value])) });
  const list = [situation()[5], situation(USER)[5], situation(USER)[1]];
  for (const { d, info } of cases) { if (list.length >= 33) break; if (!info.hasPayoff) continue; const P = F.paymentsToFund(d, M, T0); if (P.fundAll > 0 && rta(d) >= P.fundAll) list.push(d); }
  let n = 0;
  for (const d of list) {
    const P = F.paymentsToFund(d, M, T0);
    for (const [x, ids] of [...P.lines.filter(l => l.fund > 0).map(l => [l.fund, [l]]), [P.fundAll, P.lines]]) {
      if (!(x > 0) || rta(d) < x) continue;
      await put(d);
      const got = await F.coverFrom(d, M, ['pay'], 'rta', x, 'Funded into Card payoff from Ready to assign');
      const a = await reload(d);
      n++;
      assert.ok(got === x, `funded ${got} of ${x}`);
      assert.ok(rta(d) - rta(a) === x, `Ready to assign fell ${rta(d) - rta(a)} for ${x}`);
      const after = F.paymentsToFund(a, M, T0);
      for (const l of ids) { const z = after.lines.find(k => k.id === l.id); assert.ok((z ? z.short : 0) === l.left && !(z && z.fund > 0), `${l.id} after funding ${x}: short ${z ? z.short : 0}, the row said ${l.left} would stay`); }
    }
  }
  assert.ok(n >= 60, `${n} Funds written`);
});

// ---- D. What the screen says ----------------------------------------------------------------------------
const KNOWN = /"cards in your debt plan" but the money went to a card left out of it/;
let screenBad = null;
test('D. Accounts, every generated budget: head figures, each row\'s sentence clause by clause against what its Fund does, the Fund sheet, the Ready to pay line and rows, Hide balances', async () => {
  screenBad = [];
  for (const { d, info } of cases.slice(0, 300)) {
    try { await checkBudget(d, info, (k, m) => screenBad.push(`${k} :: seed ${info.seed}: ${m}`)); } catch (e) { screenBad.push(`THREW :: seed ${info.seed}: ${String(e.message).split('\n')[0]}`); try { await unmount(); } catch {} }
  }
  for (const [tag, plan] of [['snowball', {}], ['avalanche', USER]]) { const at = situation(plan); for (let i = 0; i < at.length; i++) await checkBudget(at[i], { seed: `example ${tag} ${i}`, lost: { visa: 210000 } }, (k, m) => screenBad.push(`${k} :: example ${tag} step ${i}: ${m}`)); }
  none(screenBad.filter(x => !KNOWN.test(x)));
  for (const [k, min] of Object.entries({ 'D: rows with a sentence (Fund is more than the card gets)': 150, 'D: sentences naming taken-back money': 120, 'D: sentences ending "other cards\' minimums"': 15, 'D: sentences ending "the cards ahead of it in your card order"': 5, 'D: sentences ending "the cards in your debt plan"': 5, 'D: heads with two figures': 80, 'D: heads with one figure': 20, 'D: Ready to pay cards with the take-back line': 60, 'D: cards with taken-back money on them, opened': 60, 'D: cards with none of it beside a card that has (categories named as before)': 20, 'D: Fund sheets opened': 20 })) assert.ok(seen[k] >= min, `${k}: ${seen[k]}`);
  // The Ready to pay line's amount is all that is taken back and not refilled, and no row says more than it.
  assert.ok(!seen["D: the line's amount differs from all that is taken back and not refilled (payoffHeld)"], 'line = taken back');
  assert.ok(!seen['D: a row says more taken-back money is refilled than the Ready to pay line says was taken back'], 'rows within the line');
});
test('D. the example on screen, avalanche order: "$49.92 short · $1,075.00 to fund", Store card\'s sentence, Visa Demo\'s neutral row and the one line', async () => {
  const d = situation(USER)[5];
  await show(Views.Accounts, d);
  const t = text(root);
  assert.match(t, /Payments to fund ?\$49\.92 short · \$1,075\.00 to fund/);
  assert.match(t, /Funding it takes \$1,075\.00: \$1,050\.00 you took back to Ready to assign is refilled first\./);
  assert.match(t, /\$1,050\.00 was taken back to Ready to assign and isn't refilled yet\. It's one amount for all your cards, so what's left can show on a different card from the one the purchases were on\./);
  assert.match(t, /Where the \$40\.00 comes from ?What's left after the take-back ?\$40\.00/);
  assert.doesNotMatch(text(maybe(n => hasCls(n, 'rtpcard'))), /Groceries|Fuel|Misc/);
  await unmount();
});

// ---- Were open (F1, F2), now fixed -----------------------------------------------------------------------
test('D (was open, F2). a card left out of the debt plan, behind ANOTHER left-out card: no row says "then the cards in your debt plan" when part of the amount goes to that other left-out card (it says "other cards")', () => {
  assert.ok(screenBad, 'the screen sweep ran');
  none(screenBad.filter(x => KNOWN.test(x)));
});
test('E (was open, F1). the account page does not say "$40.00 was set aside for this card and taken back to Ready to assign" under Gold Demo, whose money was never taken back: it says the $40.00 is not set aside because of the take-back, one amount for all cards', async () => {
  const d = situation(USER)[5];
  assert.equal(per(B, d), 'gold 0, store 0, visa 4000');
  await show(Views.AccountDetail, d, { id: 'gold' });
  const t = text(root);
  await unmount();
  // Both take-backs took Visa Demo's $1,050.00; Gold Demo's $40.00 (Misc, covered) was never taken back.
  assert.doesNotMatch(t, /\$40\.00 was set aside for this card and taken back to Ready to assign/);
  assert.doesNotMatch(t, /set aside for this card|taken back from this card/);
  assert.match(t, /\$40\.00 isn't set aside because money for card payments was taken back to Ready to assign \(one amount for all your cards\): fund it on the Budget tab\./);
});

// ---- Open (found in the wording pass; the amounts are v1.75.10's) ------------------------------------------
test('E (open, low, rare). a card\'s page says "$588.81 isn\'t set aside because money for card payments was taken back", but putting ALL the taken-back money back sets only $507.40 aside for it (the other $81.41 then reads "rolled into Card payoff")', { todo: 'low, an amount label, not from this change (the share is coverageAll\'s `back`, as on v1.75.10; the old sentence carried the same amount): where no card\'s debt is held in Card payoff any more, the category\'s shortfall is shared out over the cards in proportion and `back` is a proportional label on it, so the split between the page\'s two sentences ("rolled into Card payoff" / "isn\'t set aside because ... was taken back") is not what refilling does. The card\'s "not covered" total is right. 5 of 4,980 such pages (2 of 5,000 generated budgets: seeds 3992 and 4860, both with rolling off and their own card order). Owner: android-ui (budget.js coverageAll, the share-out without held debt)' }, async () => {
  const { d } = gen(3992), c0 = B.coverageAll(d, M), tb = B.payoffHeld(d, M).takenBack;
  assert.ok(tb === 128332 && c0.k0.back === 58881, `${tb}, ${c0.k0.back}`);
  await show(Views.AccountDetail, d, { id: 'k0' });
  const t = text(root);
  await unmount();
  const m = t.match(/(\$[\d,.]+\d) isn't set aside because money for card payments was taken back to Ready to assign/);
  assert.ok(m && m[1] === '$588.81', m ? m[1] : 'no sentence');
  const rise = B.coverageAll(fundWith(F, d, tb), M).k0.ready - c0.k0.ready;
  assert.ok(rise === 58881, `putting all $1,283.32 back raises this card by ${rise} cents, the page said 58881`);
});
