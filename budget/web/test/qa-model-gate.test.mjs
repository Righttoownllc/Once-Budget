// QA release gate for the payment-attribution change (payoffHeld walk, Take back of Ready to pay, paid card
// overspending as cash). Independent of the builders' tests: its own generator (qa-modelgen.mjs: 1-4 cards, payments
// before and after purchases and rolls, over-payments, refunds of every kind, purchases and cash spending filed in Card
// payoff, a categorized transfer out of a card, payments and purchases dated ahead, "Not now" and twice-rolled months,
// cards deleted or off budget, no payoff category, rolling off, negative Card payoff assignments), months rolled by the
// current roll or by the v1.75.4 one (qa-oldroll.mjs), pages three months back to two ahead.
// The owner's rule: "If Groceries has $200 and a credit card is used for $100, Groceries goes to $100 and Ready to pay
// on the card goes to $100. If the user moves that Ready to pay, it can only go back to Ready to assign. The card's
// balance does not change from that; Ready to pay just shows the remainder; the part of the balance no longer set aside
// shows as still needing money."
// Budgets: QA_GATE_BUDGETS (default 1,000; the gate itself was run over 3,000). Fictional data only.
// Run from budget/web:  node --no-warnings --test test/qa-model-gate.test.mjs
import 'fake-indexeddb/auto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gen, rng, CATS, setAsg, addAsg, sumAsg, consolidate } from './qa-modelgen.mjs';
import { planRollOld } from './qa-oldroll.mjs';

globalThis.window = globalThis; globalThis.addEventListener ||= () => {}; globalThis.removeEventListener ||= () => {}; globalThis.dispatchEvent ||= () => {};
globalThis.__APP_VERSION__ = 'test'; globalThis.__CHANGELOG__ = [];
const si = globalThis.setInterval; globalThis.setInterval = (...a) => { const t = si(...a); t.unref?.(); return t; };
const st = globalThis.setTimeout; globalThis.setTimeout = (...a) => { const t = st(...a); t.unref?.(); return t; };
const B = await import('../src/budget.js');
const F = await import('../src/features.js');
const store = await import('../src/store.js');
const { db } = store;
const M = B.ym(), P1 = B.addMonths(M, -1), P2 = B.addMonths(M, -2), P3 = B.addMonths(M, -3), N = B.addMonths(M, 1), N2 = B.addMonths(M, 2);
const PAGES = [P3, P2, P1, M, N, N2];
const NB = +process.env.QA_GATE_BUDGETS || 1000;
const rollers = [F.planRoll, planRollOld(B, F)];
const rta = (d, m = M) => B.monthView(d, m).ready_to_assign;
const rows = (d, m = M) => B.monthView(d, m).groups.flatMap(g => g.rows);
const avail = (d, id, m = M) => rows(d, m).find(r => r.id === id)?.available;
const usd = c => (c / 100).toFixed(2);
const none = bad => assert.ok(bad.length === 0, `${bad.length} failing, e.g.\n  ${bad.slice(0, 8).join('\n  ')}`);
let un = 0;
const buy = (card, cents, date, cat) => ({ id: 'gb' + (++un), account_id: card, amount: -cents, date, category_id: cat, payee: 'Demo Shop', created_at: 5e9 + un });
const pay = (card, cents, date) => { const id = 'gp' + (++un); return [{ id: id + 'a', account_id: 'chk', amount: -cents, date, category_id: null, payee: 'Transfer', transfer_id: id, created_at: 5e9 + un }, { id: id + 'b', account_id: card, amount: cents, date, category_id: null, payee: 'Transfer', transfer_id: id, created_at: 5e9 + un }]; };
const pageOf = (d, m) => { const o = { rta: rta(d, m) }; for (const r of rows(d, m)) o[r.id] = r.available; for (const [id, c] of Object.entries(B.coverageAll(d, m))) o['ready.' + id] = c.ready; return JSON.stringify(Object.keys(o).sort().map(k => [k, o[k]])); };

const cases = [];
for (let s = 1; s <= NB; s++) cases.push(gen(s, B, rollers));
const budgetCards = d => d.accounts.filter(a => a.type === 'credit' && a.on_budget);
const isCard = (d, id) => d.accounts.find(a => a.id === id)?.type === 'credit';

test('G0. the generator reaches the kinds asked for', () => {
  const k = {};
  for (const { info } of cases) for (const [f, v] of Object.entries(info)) if (v === true || (typeof v === 'number' && v > 0 && f !== 'seed' && f !== 'nc')) k[f] = (k[f] || 0) + 1;
  for (const f of ['refunds', 'refundPay', 'overpaid', 'rolls', 'twice', 'cashInPay', 'buyInPay', 'advance', 'futurePay', 'futureBuy', 'negPay', 'payLater', 'payments']) assert.ok(k[f] >= NB / 40, `${f}: ${k[f]} of ${NB}`);
  assert.ok(cases.filter(c => c.info.gone).length >= NB / 40 && cases.filter(c => !c.info.hasPayoff).length >= NB / 60 && cases.filter(c => c.info.hasPayoff && !c.info.rollOn).length >= NB / 30);
});

test('G1. Add $X to an ordinary category costs exactly X (this month for a page up to it, that page for a later one, and every page after); a Move between two never changes Ready to assign', () => {
  const bad = []; let n = 0;
  for (const { d, info } of cases) {
    const r = rng(info.seed + 999), int = (a, b) => a + Math.floor(r() * (b - a + 1)), pick = a => a[int(0, a.length - 1)];
    const R0 = Object.fromEntries(PAGES.map(m => [m, rta(d, m)]));
    for (const p of PAGES) {
      const cat = pick(CATS), X = pick([1, 100, 2500, 10000, int(1, 50000)]), to = pick(CATS.filter(c => c !== cat));
      const a = addAsg(d, cat, p, X), mv = addAsg(addAsg(d, cat, p, -X), to, p, X);
      n++;
      for (const q of PAGES) {
        if (q >= p && rta(a, q) !== R0[q] - X) bad.push(`seed ${info.seed}: Add ${usd(X)} to ${cat} on ${p}: ${q} ${usd(R0[q])} -> ${usd(rta(a, q))}`);
        if (rta(mv, q) !== R0[q]) bad.push(`seed ${info.seed}: Move ${usd(X)} ${cat} -> ${to} on ${p}: ${q} ${usd(R0[q])} -> ${usd(rta(mv, q))}`);
      }
    }
  }
  assert.ok(n === NB * 6);
  none(bad);
});

test('G2. a card purchase its category has the money for, entered as the newest thing this month: Ready to assign unchanged on this month\'s page, always; the cards\' Ready to pay up by it in all but the counted classes', () => {
  const bad = []; const k = { n: 0, exact: 0, credit: 0, shift: 0, orphan: 0 };
  for (const { d, info } of cases) {
    const r = rng(info.seed + 999), int = (a, b) => a + Math.floor(r() * (b - a + 1)), pick = a => a[int(0, a.length - 1)];
    for (const card of budgetCards(d)) {
      const rs = rows(d).filter(x => CATS.includes(x.id) && x.available > 0);
      if (!rs.length) continue;
      const row = pick(rs), X = pick([row.available, 1, Math.ceil(row.available / 2)]);
      const d2 = { ...d, txs: [...d.txs, buy(card.id, X, M + '-28', row.id)] };
      k.n++;
      if (rta(d2) !== rta(d)) bad.push(`seed ${info.seed}: ${usd(X)} of ${row.id} on ${card.id}: Ready to assign ${usd(rta(d))} -> ${usd(rta(d2))}`);
      const c0 = B.coverageAll(d, M), c1 = B.coverageAll(d2, M), sum = c => budgetCards(d).reduce((t, a) => t + c[a.id].ready, 0);
      if (c1[card.id].ready - c0[card.id].ready === X) k.exact++;
      else if (c1[card.id].debt - c0[card.id].debt !== X) k.credit++;                 // the card was in credit: its balance rose by less
      else if (sum(c1) - sum(c0) === X) k.shift++;                                    // Card payoff's money moved to another card (debt plan order): total exact
      else {
        // Declared limits: Card payoff holds a shortfall that is no budget card's (cash spending filed there, a card deleted
        // or off budget, a negative assignment), or a payment is dated after this month. Anything else is a defect.
        const future = d.txs.some(t => isCard(d, t.account_id) && t.amount > 0 && t.date.slice(0, 7) > M);
        // (A categorized transfer out of a card too: what rolled for it is on no card's record, so it is such a shortfall.)
        if (info.cashInPay || info.gone || info.negPay || info.offBudget || info.advance || future) k.orphan++;
        else bad.push(`seed ${info.seed}: ${usd(X)} of ${row.id} on ${card.id}: Ready to pay ${usd(c0[card.id].ready)} -> ${usd(c1[card.id].ready)} with none of the declared limits`);
      }
    }
  }
  assert.ok(k.n > NB && k.exact > k.n * 0.7, JSON.stringify(k));
  none(bad);
});

test('G3. every page: conservation; 0 <= Ready to pay <= balance, Ready to pay + not covered = balance; the cards\' "to fund" never more than Card payoff\'s shortfall; tiles add up, cash + card = overspending', () => {
  const bad = []; let pages = 0;
  for (const { d, info } of cases) for (const m of PAGES) {
    pages++;
    const v = B.monthView(d, m), rs = rows(d, m), payoff = d.prefs.payoff_category_id || null;
    const later = d.months.filter(b => b.month > m).reduce((t, b) => t + b.assigned, 0);
    if (v.cash - rs.reduce((t, x) => t + x.available, 0) - later !== v.ready_to_assign) bad.push(`seed ${info.seed} ${m}: not conserved`);
    const cov = B.coverageAll(d, m); let toFund = 0;
    for (const a of d.accounts.filter(a => a.type === 'credit')) {
      const c = cov[a.id], debt = Math.max(0, -d.txs.filter(t => t.account_id === a.id).reduce((t, x) => t + x.amount, 0));
      if (c.debt !== debt || c.ready < 0 || c.ready > c.debt || c.ready + c.uncovered !== c.debt) bad.push(`seed ${info.seed} ${m} ${a.id}: ${JSON.stringify(c)} of ${debt}`);
      if (c.debt > 0 && (c.uncategorized || 0) + (c.overspent || 0) + (c.rolled || 0) < c.uncovered) bad.push(`seed ${info.seed} ${m} ${a.id}: the parts are less than what is not covered`);
      if (a.on_budget) toFund += c.rolled || 0; else if (c.rolled) bad.push(`seed ${info.seed} ${m} ${a.id}: an off-budget card with Card payoff debt`);
    }
    const prow = payoff ? rs.find(x => x.id === payoff) : null, deficit = prow && prow.available < 0 ? -prow.available : 0;
    if (toFund > deficit) bad.push(`seed ${info.seed} ${m}: the cards show ${usd(toFund)} to fund, Card payoff is short ${usd(deficit)}`);
    if (m < M) continue;
    const T = F.statusTiles(d, m);
    if ((T.payoffDebt?.amount || 0) !== deficit) bad.push(`seed ${info.seed} ${m}: On cards lists Card payoff at ${usd(T.payoffDebt?.amount || 0)}, it is short ${usd(deficit)}`);
    if (T.cashCats.reduce((t, x) => t + x.cash, 0) !== T.cash || T.cardCats.reduce((t, x) => t + x.card, 0) !== T.card) bad.push(`seed ${info.seed} ${m}: a tile is not the sum of its list`);
    for (const x of new Set([...T.cashCats, ...T.cardCats])) if (x.cash + x.card !== -x.r.available || x.paidTotal > x.cash) bad.push(`seed ${info.seed} ${m} ${x.r.id}: cash ${x.cash} + card ${x.card} of ${-x.r.available}`);
    if (T.cash + T.card !== rs.filter(x => x.id !== payoff && x.available < 0).reduce((t, x) => t - x.available, 0)) bad.push(`seed ${info.seed} ${m}: the two tiles are not all the overspending`);
  }
  assert.ok(pages === NB * 6);
  none(bad);
});

test('G4. paying a card exactly its Ready to pay, as the newest thing this month, leaves Ready to assign unchanged unless a purchase on that card is dated after the payment', () => {
  const bad = []; const k = { n: 0, moved: 0, zeroAfter: 0, stillReady: 0 };
  for (const { d, info } of cases) for (const card of budgetCards(d)) {
    const c0 = B.coverageAll(d, M)[card.id];
    if (!(c0.ready > 0)) continue;
    k.n++;
    const d2 = { ...d, txs: [...d.txs, ...pay(card.id, c0.ready, M + '-28')] };
    const laterBuy = d.txs.some(x => x.account_id === card.id && x.amount < 0 && x.date > M + '-28');
    if (rta(d2) !== rta(d)) { k.moved++; if (!laterBuy || rta(d2) > rta(d)) bad.push(`seed ${info.seed} ${card.id}: paid ${usd(c0.ready)}: Ready to assign ${usd(rta(d))} -> ${usd(rta(d2))}`); }
    // Not asserted (the model's order: a payment pays the card's purchases oldest first, funded or not): Ready to pay is
    // often not $0.00 afterwards, when the card had older purchases that were not Ready to pay.
    if (B.coverageAll(d2, M)[card.id].ready === 0) k.zeroAfter++; else k.stillReady++;
  }
  assert.ok(k.n > NB * 0.8 && k.moved <= k.n / 40, JSON.stringify(k));
  none(bad);
});

test('G5. Take back X on any page: Ready to assign +X there and this month, Card payoff -X, set aside -X, no balance and no other category changes, the effect line true, what leaves Ready to pay shows as to fund; funding X again restores this month\'s and later pages', () => {
  const bad = []; const k = { takes: 0, less: 0, lessOutside: 0, more: 0, pages: 0 };
  for (const { d, info } of cases) {
    if (!info.hasPayoff) { if (F.payoffTakeable(d, M).here !== 0 || F.payoffSetAside(d, M).total !== 0) bad.push(`seed ${info.seed}: something to take back without a payoff category`); continue; }
    const r = rng(info.seed + 4242), int = (a, b) => a + Math.floor(r() * (b - a + 1));
    for (const p of PAGES) {
      k.pages++;
      const tk = F.payoffTakeable(d, p, M), sa = F.payoffSetAside(d, p), cov = B.coverageAll(d, p);
      if (tk.total !== sa.total || tk.here > tk.total || sa.funded !== budgetCards(d).reduce((t, a) => t + cov[a.id].ready, 0) || sa.total !== sa.funded + sa.spare) bad.push(`seed ${info.seed} ${p}: set aside ${JSON.stringify(sa)} takeable ${JSON.stringify(tk)}`);
      if (p === M && tk.here < tk.total) {
        k.less++;
        // Declared: cash spending filed in Card payoff, a card deleted or off budget, something dated after this month.
        const ahead = d.txs.some(t => isCard(d, t.account_id) && t.date.slice(0, 7) > M) || d.months.some(b => b.category_id === 'pay' && b.month > M && b.assigned);
        if (!(info.cashInPay || info.gone || info.offBudget || info.negPay || ahead || info.advance)) { k.lessOutside++; bad.push(`seed ${info.seed}: this month offers ${usd(tk.here)} of ${usd(tk.total)} with none of the declared limits`); }
      }
      if (!(tk.here > 0)) continue;
      for (const X of new Set([tk.here, 1, int(1, tk.here)])) {
        k.takes++;
        const sh = F.payoffShift(d, p, -X, M), at = p < M ? M : p, say = m => bad.push(`seed ${info.seed}: take ${usd(X)} on ${p}: ${m}`);
        if (sh.delta !== -X) { say(`the sheet applies ${usd(-sh.delta)}`); continue; }
        if (sh.assigned < sumAsg(d, 'pay', p) - X) k.more++;
        const d2 = setAsg(d, 'pay', p, sh.assigned);
        if (rta(d2, p) - rta(d, p) !== X || rta(d2, M) - rta(d, M) !== X) say(`Ready to assign ${usd(rta(d2, p) - rta(d, p))} on that page, ${usd(rta(d2, M) - rta(d, M))} this month`);
        for (const q of PAGES) for (const c of CATS) if (avail(d, c, q) !== avail(d2, c, q)) say(`${c} changed on ${q}`);
        if (avail(d, 'pay', at) - avail(d2, 'pay', at) !== X) say(`Card payoff fell ${usd(avail(d, 'pay', at) - avail(d2, 'pay', at))}`);
        const s0 = F.payoffSetAside(d, at), s1 = F.payoffSetAside(d2, at), c0 = B.coverageAll(d, at), c1 = B.coverageAll(d2, at);
        if (s0.total - s1.total !== X) say(`set aside fell ${usd(s0.total - s1.total)}`);
        let left = 0, toFund = 0;
        for (const a of d.accounts.filter(a => a.type === 'credit')) {
          const b = c0[a.id], e = c1[a.id], line = sh.cards.find(z => z.id === a.id);
          if (b.debt !== e.debt || (b.uncategorized || 0) !== (e.uncategorized || 0) || (b.overspent || 0) !== (e.overspent || 0)) say(`${a.id}: balance or overspending changed`);
          if (b.ready !== e.ready ? !(line && line.before === b.ready && line.after === e.ready) : !!line) say(`${a.id}: the effect line is wrong`);
          left += b.ready - e.ready; toFund += (e.rolled || 0) - (b.rolled || 0);
        }
        if (left + (s0.spare - s1.spare) !== X || toFund !== left) say(`Ready to pay fell ${usd(left)}, spare ${usd(s0.spare - s1.spare)}, to fund rose ${usd(toFund)}`);
        if (sh.rtaAfter !== rta(d2, at) || sh.rta !== rta(d, at)) say('the sheet\'s Ready to assign is wrong');
        if (p !== M) continue;
        const d3 = addAsg(d2, 'pay', M, F.payoffAssignFor(d2, M, X));
        for (const q of [M, N, N2]) if (pageOf(d, q) !== pageOf(d3, q)) say(`funding it again does not restore ${q}`);
      }
    }
  }
  assert.ok(k.takes > NB * 4 && k.more > 0, JSON.stringify(k));
  none(bad);
});

test('G6. funding on this month\'s page stays exact: payoffAssignFor, each Payments to fund line, Fund all, Fill to targets', () => {
  const bad = []; const k = { assign: 0, lines: 0, fundAll: 0, fills: 0 };
  for (const { d, info } of cases) {
    if (!info.hasPayoff) continue;
    const r = rng(info.seed + 77), int = (a, b) => a + Math.floor(r() * (b - a + 1)), pick = a => a[int(0, a.length - 1)];
    const a0 = avail(d, 'pay'), deficit = Math.max(0, -a0);
    for (const x of new Set([1, 2500, deficit, int(1, 60000)])) {
      if (!(x > 0)) continue;
      k.assign++;
      const d2 = addAsg(d, 'pay', M, F.payoffAssignFor(d, M, x));
      if (avail(d2, 'pay') - a0 !== x || rta(d) - rta(d2) !== x) bad.push(`seed ${info.seed}: fund ${usd(x)}: Card payoff +${usd(avail(d2, 'pay') - a0)}, Ready to assign -${usd(rta(d) - rta(d2))}`);
    }
    const pf = F.paymentsToFund(d, M), c0 = B.coverageAll(d, M);
    for (const l of pf.lines) {
      k.lines++;
      if (l.ready !== c0[l.id].ready || l.short !== l.target - l.ready || l.short <= 0 || l.fund > pf.fundAll) bad.push(`seed ${info.seed} ${l.id}: line figures`);
      if (!(l.fund > 0)) continue;
      const d2 = addAsg(d, 'pay', M, F.payoffAssignFor(d, M, l.fund));
      if (B.coverageAll(d2, M)[l.id].ready !== l.target - l.left || rta(d) - rta(d2) !== l.fund) bad.push(`seed ${info.seed} ${l.id}: Fund ${usd(l.fund)} leaves Ready to pay ${usd(B.coverageAll(d2, M)[l.id].ready)} of ${usd(l.target - l.left)}`);
      if (l.fund > 1 && B.coverageAll(addAsg(d, 'pay', M, F.payoffAssignFor(d, M, l.fund - 1)), M)[l.id].ready >= l.target - l.left) bad.push(`seed ${info.seed} ${l.id}: a cent less would do`);
    }
    if (pf.fundAll > 0) {
      k.fundAll++;
      const d2 = addAsg(d, 'pay', M, F.payoffAssignFor(d, M, pf.fundAll)), c1 = B.coverageAll(d2, M);
      if (rta(d) - rta(d2) !== pf.fundAll || pf.fundAll > deficit || pf.lines.some(l => c1[l.id].ready < l.target - l.left) || F.paymentsToFund(d2, M).fundAll !== 0) bad.push(`seed ${info.seed}: Fund all ${usd(pf.fundAll)}`);
    }
    const tg = { ...d, categories: d.categories.map(c => ({ ...c, target: pick([0, 5000, 20000, int(100, 90000)]) })) };
    for (const p of PAGES) {
      const fills = F.fillToTargets(tg, p, M); if (!fills.length) continue;
      k.fills++;
      let d2 = tg, sum = 0; for (const f of fills) { d2 = setAsg(d2, f.id, p, f.assigned); sum += f.add; }
      const at = p < M ? M : p, fall = rta(tg, at) - rta(d2, at);
      if (p >= M ? fall !== sum : fall > sum) bad.push(`seed ${info.seed}: Fill to targets on ${p} says ${usd(sum)}, costs ${usd(fall)}`);
      if (p > M && fills.some(f => f.id === 'pay')) bad.push(`seed ${info.seed}: Fill to targets on ${p} includes Card payoff`);
    }
  }
  assert.ok(k.assign > NB && k.lines > NB / 8 && k.fundAll > NB / 20 && k.fills > NB * 3, JSON.stringify(k));
  none(bad);
});

test('G7. the first month-end roll of this month: Ready to assign unchanged on this page, the category left with exactly its cash part, a paid part recorded with the * mark, the record fits (budgets with a categorized transfer out of a card apart: declared, counted)', () => {
  const bad = []; const k = { rolls: 0, paid: 0, marked: 0, transfer: 0, transferMoved: 0, oldMismatch: 0 };
  for (const { d, info } of cases) {
    if (!info.rollOn) continue;
    const T0 = F.statusTiles(d, M), { plan, after } = F.planRoll(d, M, M, 'pay');
    if (!plan.length) continue;
    k.rolls++;
    if (info.advance) { k.transfer++; if (rta(after) !== rta(d)) k.transferMoved++; continue; }
    if (rta(after) !== rta(d)) bad.push(`seed ${info.seed}: the roll moved Ready to assign ${usd(rta(d))} -> ${usd(rta(after))}`);
    const by = JSON.parse(after.prefs['rolledby:' + M] || '{}'), rolled = JSON.parse(after.prefs['rolled:' + M] || '{}');
    for (const x of plan[0].moves) {
      const rec = by[x.id];
      if (!rec || !B.rollRecordFits(rec, rolled[x.id])) bad.push(`seed ${info.seed} ${x.id}: record ${JSON.stringify(rec)} for ${rolled[x.id]}`);
      if (x.paid) { k.paid++; if (!(rec && Object.hasOwn(rec, '*') && rec['*'] === 0)) bad.push(`seed ${info.seed} ${x.id}: a paid part left behind, no mark`); }
      if (rec && Object.hasOwn(rec, '*')) k.marked++;
      const cash = T0.cashCats.find(z => z.r.id === x.id)?.cash || 0;
      if (-avail(after, x.id) !== cash) bad.push(`seed ${info.seed} ${x.id}: left with ${usd(-avail(after, x.id))}, its cash part was ${usd(cash)}`);
    }
    // Cash to cover is the same after the roll. Counted apart, not failed: budgets whose earlier months were rolled twice
    // or lost a card, where the category's ledger and the cards' walk already disagree about which card an older roll
    // took (D1 below): there the roll can turn part of the cash left behind into "on cards" again (seed 724).
    if (F.statusTiles(after, M).cash !== T0.cash) { if (info.twice || info.gone) k.oldMismatch++; else bad.push(`seed ${info.seed}: Cash to cover ${usd(T0.cash)} -> ${usd(F.statusTiles(after, M).cash)}`); }
  }
  assert.ok(k.rolls > NB / 4 && k.paid > NB / 10 && k.marked >= k.paid && k.oldMismatch <= k.rolls / 50, JSON.stringify(k));
  none(bad);
});

// ---- through the real store ------------------------------------------------------------------------------------
const TABLE_OF = { accounts: 'accounts', groups: 'category_groups', categories: 'categories', months: 'budget_months', txs: 'transactions' };
async function seed(d) {
  for (const t of [...store.TABLES, 'history', 'outbox']) await db[t].clear();
  for (const [k, t] of Object.entries(TABLE_OF)) await db[t].bulkPut(d[k].map((r, i) => ({ deleted: 0, updated_at: 1, ...(k === 'months' ? { id: 'bm' + i } : {}), ...r })));
  await db.household_prefs.bulkPut(Object.entries(d.prefs).map(([id, value]) => ({ id, value, deleted: 0, updated_at: 1 })));
  return B.loadAll();
}
const blank = ({ roll = false, start = 0 } = {}) => ({
  accounts: [{ id: 'chk', name: 'Demo Checking', type: 'checking', on_budget: 1, sort: 0 }, { id: 'visa', name: 'Visa Demo', type: 'credit', on_budget: 1, sort: 1 }, { id: 'shop', name: 'Store card', type: 'credit', on_budget: 1, sort: 2 }],
  groups: [{ id: 'g', name: 'Everyday', sort: 0 }, { id: 'dg', name: 'Debt', sort: 1 }],
  categories: [['groc', 'Groceries', 'g'], ['fun', 'Hobbies', 'g'], ['gas', 'Fuel', 'g'], ['pay', 'Card payoff', 'dg']].map(([id, name, group_id], i) => ({ id, group_id, name, sort: i, target: 0, note: '' })),
  months: [], scheduled: [], rules: [],
  txs: [{ id: 's0', account_id: 'chk', amount: 100000, date: P3 + '-01', category_id: null, payee: 'Starting balance', created_at: 1 }, ...(start ? [{ id: 's1', account_id: 'visa', amount: -start, date: P3 + '-02', category_id: 'pay', payee: 'Starting balance', created_at: 2 }] : [])],
  prefs: { payoff_category_id: 'pay', roll_card_overspending: roll ? '1' : '0', ...(roll ? { rolled_through: P1 } : {}) },
});
const shows = (d, m = M) => [rta(d, m), avail(d, 'groc', m), avail(d, 'pay', m), B.coverageAll(d, m).visa.ready, B.coverageAll(d, m).visa.debt].map(usd).join(' / ');

test('S1. the owner\'s example through the store: Groceries $200.00, $100.00 on Visa Demo; take $50.00 back; Undo; Redo; pay $100.00', async () => {
  let d = await seed({ ...blank(), months: [{ category_id: 'groc', month: M, assigned: 20000, deleted: 0 }], txs: [...blank().txs, buy('visa', 10000, M + '-05', 'groc')] });
  // Ready to assign / Groceries / Card payoff / Visa Demo Ready to pay / Visa Demo balance
  assert.ok(shows(d) === '800.00 / 100.00 / 0.00 / 100.00 / 100.00', shows(d));
  assert.ok(F.payoffTakeable(d, M).here === 10000);
  const sh = F.payoffShift(d, M, -5000);
  assert.ok(F.payoffShiftLine(sh) === "Visa Demo's Ready to pay drops to $50.00." && sh.rtaAfter === 85000, F.payoffShiftLine(sh));
  assert.ok(await F.takeBackFromPayoff(d, M, 5000) === 5000);
  d = await B.loadAll();
  assert.ok(shows(d) === '850.00 / 100.00 / -50.00 / 50.00 / 100.00', shows(d));
  const c = B.coverageAll(d, M).visa;
  assert.ok(c.rolled === 5000 && c.uncovered === 5000 && c.ready === 5000, JSON.stringify(c));
  assert.ok(F.statusTiles(d, M).payoffDebt.amount === 5000 && F.statusTiles(d, M).cash === 0 && F.statusTiles(d, M).card === 0);
  for (const q of [N, N2]) assert.ok(shows(d, q) === '850.00 / 100.00 / -50.00 / 50.00 / 100.00', q + ' ' + shows(d, q));
  const [h] = await store.historyList();
  assert.ok(/Took \$50\.00 back from Card payoff to Ready to assign/.test(h.label), h.label);
  await store.undoBatch(h.batch); d = await B.loadAll();
  assert.ok(shows(d) === '800.00 / 100.00 / 0.00 / 100.00 / 100.00', 'Undo: ' + shows(d));
  assert.ok(await store.redo() > 0); d = await B.loadAll();
  assert.ok(shows(d) === '850.00 / 100.00 / -50.00 / 50.00 / 100.00', 'Redo: ' + shows(d));
  // Paying the card in full: the $50.00 no longer set aside comes out of Ready to assign.
  await store.transfer({ from_account_id: 'chk', to_account_id: 'visa', amount: 10000, date: M + '-09' }); d = await B.loadAll();
  assert.ok(shows(d) === '800.00 / 100.00 / 0.00 / 0.00 / 0.00', shows(d));
  // Taking back all of it instead, then paying only what is still Ready to pay ($0.00): nothing more to take.
  assert.ok(F.payoffTakeable(d, M).here === 0 && await F.takeBackFromPayoff(d, M, 100) === 0);
});

test('S2. the owner\'s example with rolling on, taken back, then the month ends: the roll moves nothing and Ready to assign stays', async () => {
  let d = await seed({ ...blank({ roll: true }), months: [{ category_id: 'groc', month: P1, assigned: 20000, deleted: 0 }], txs: [...blank().txs, buy('visa', 10000, P1 + '-05', 'groc')], prefs: { ...blank({ roll: true }).prefs, rolled_through: P2 } });
  assert.ok(await F.takeBackFromPayoff(d, P1, 5000, P1) === 5000);
  d = await B.loadAll();
  const before = shows(d);
  assert.ok(before === '850.00 / 100.00 / -50.00 / 50.00 / 100.00', before);
  const { plan, after } = F.planRoll(d, P1, P1, 'pay');
  assert.ok(plan.length === 0 && shows(after) === before, JSON.stringify(plan));
});

test('S3. paid card overspending through the store: Cash to cover, Cover all cash costs Ready to assign exactly its total, the cover log marks it paid, Undo restores; the month-end roll leaves it and records nothing for it', async () => {
  // $100.00 of Groceries on Visa Demo, nothing assigned; Visa Demo paid $100.00; $40.00 of Fuel on Store card, not paid.
  const mk = () => ({ ...blank({ roll: true, start: 50000 }), txs: [...blank({ start: 50000 }).txs, buy('visa', 10000, M + '-03', 'groc'), ...pay('visa', 10000, M + '-08'), buy('shop', 4000, M + '-10', 'gas')] });
  let d = await seed(mk());
  assert.ok(shows(d) === '1000.00 / -100.00 / -500.00 / 0.00 / 500.00', shows(d));
  const T = F.statusTiles(d, M);
  assert.ok(T.cash === 10000 && T.card === 4000 && T.cashCats.length === 1 && T.cashCats[0].paid.visa === 10000, JSON.stringify([T.cash, T.card]));
  const ids = T.cashCats.map(x => x.r.id), caps = Object.fromEntries(ids.map(id => [id, F.coverableLedger(d, M, id, avail(d, id)).cash]));
  assert.ok(await F.coverFrom(d, M, ids, 'rta', T.cash, 'Covered', caps) === 10000);
  d = await B.loadAll();
  assert.ok(shows(d) === '900.00 / 0.00 / -500.00 / 0.00 / 500.00', shows(d));
  const log = JSON.parse(d.prefs['covers:' + M]);
  assert.ok(log.length === 1 && log[0].part === 'card' && log[0].acct === 'visa' && log[0].paid === 1 && log[0].amount === 10000 && log[0].assignedAfter === 10000, JSON.stringify(log));
  assert.ok(F.statusTiles(d, M).cash === 0 && F.statusTiles(d, M).card === 4000);
  const [h] = await store.historyList();
  await store.undoBatch(h.batch); d = await B.loadAll();
  assert.ok(shows(d) === '1000.00 / -100.00 / -500.00 / 0.00 / 500.00' && !JSON.parse(d.prefs['covers:' + M] || '[]').length && F.statusTiles(d, M).cash === 10000, 'Undo: ' + shows(d));
  // The month ends uncovered: only Store card's $40.00 rolls; the paid $100.00 stays in Groceries as cash to cover.
  const { plan } = F.planRoll(d, M, M, 'pay');
  assert.ok(plan.length === 1 && plan[0].total === 4000 && plan[0].moves.length === 1 && plan[0].moves[0].id === 'gas', JSON.stringify(plan));
  const r0 = rta(d);
  await F.applyRoll(plan, 'pay', 'Card payoff'); d = await B.loadAll();
  assert.ok(rta(d) === r0 && avail(d, 'groc') === -10000 && avail(d, 'gas') === 0 && avail(d, 'pay') === -54000, shows(d));
  assert.ok(F.statusTiles(d, M).cash === 10000 && F.statusTiles(d, M).card === 0);
  const [hr] = await store.historyList();
  await store.undoBatch(hr.batch); d = await B.loadAll();
  assert.ok(rta(d) === r0 && avail(d, 'gas') === -4000 && avail(d, 'pay') === -50000 && !d.prefs['rolled:' + M], 'Undo of the roll: ' + shows(d));
});

test('S4. one category overspent on two cards, one of them paid: the roll takes the unpaid card\'s part, marks the record, and a later second purchase does not move the paid part', async () => {
  // Fuel: $60.00 on Visa Demo (paid in full since) and $40.00 on Store card, nothing assigned.
  let d = await seed({ ...blank({ roll: true }), txs: [...blank().txs, buy('visa', 6000, M + '-03', 'gas'), ...pay('visa', 6000, M + '-08'), buy('shop', 4000, M + '-10', 'gas')] });
  const T = F.statusTiles(d, M);
  assert.ok(T.cash === 6000 && T.card === 4000, JSON.stringify([T.cash, T.card]));
  const r0 = rta(d), { plan } = F.planRoll(d, M, M, 'pay');
  await F.applyRoll(plan, 'pay', 'Card payoff'); d = await B.loadAll();
  const rec = JSON.parse(d.prefs['rolledby:' + M]).gas;
  assert.ok(rec.shop === 4000 && rec['*'] === 0 && rec['='] === 4000 && !('visa' in rec), JSON.stringify(rec));
  assert.ok(rta(d) === r0 && avail(d, 'gas') === -6000 && avail(d, 'pay') === -4000 && B.coverageAll(d, M).shop.ready === 0 && F.statusTiles(d, M).cash === 6000 && F.statusTiles(d, M).card === 0);
});

// ---- defects found by the gate (kept visible as todo: each fails today) ----------------------------------------
test('D3. the owner\'s example after Take back $50.00: the card\'s coverage says the $50.00 was taken back (`back`), so Accounts does not call it "card overspending rolled into Card payoff"', () => {
  const d = { ...blank(), months: [{ category_id: 'groc', month: M, assigned: 20000, deleted: 0 }, { category_id: 'pay', month: M, assigned: -5000, deleted: 0 }], txs: [...blank().txs, buy('visa', 10000, M + '-05', 'groc')] };
  const c = B.coverageAll(d, M).visa;
  assert.ok(c.ready === 5000 && c.rolled === 5000, JSON.stringify(c));
  assert.ok(c.back === 5000, 'back: ' + c.back);
});

test('D1. a purchase entered late on ANOTHER card, in a month and category that already rolled: that card shows no Ready to pay for it, and the next month-end roll leaves Ready to assign alone', () => {
  let d = { ...blank({ roll: true }), txs: [...blank().txs, buy('visa', 10000, P2 + '-05', 'gas')], prefs: { ...blank({ roll: true }).prefs, rolled_through: P3 } };
  d = consolidate(F.planRoll(d, P2, P2, 'pay').after);
  d = { ...d, txs: [...d.txs, buy('shop', 10000, P2 + '-20', 'gas')] };
  assert.ok(rta(d, P1) === 100000, 'entered: Ready to assign ' + usd(rta(d, P1)));
  assert.ok(B.coverageAll(d, P1).shop.ready === 0, 'Store card Ready to pay ' + usd(B.coverageAll(d, P1).shop.ready) + ' for a purchase nothing was assigned for');
  const after = consolidate(F.planRoll(d, P1, P1, 'pay').after);
  assert.ok(rta(after, P1) === 100000 && avail(after, 'pay', P1) === -20000, `after the next roll: Ready to assign ${usd(rta(after, P1))}, Card payoff ${usd(avail(after, 'pay', P1))}`);
});

test('D2. the Take back sheet answers a keystroke in well under 100 ms on a large budget (payoffShift for a small amount after a payment this month used Card payoff\'s money)', () => {
  const r = rng(4711), int = (a, b) => a + Math.floor(r() * (b - a + 1)), pick = a => a[int(0, a.length - 1)];
  let n = 0; const tx = (acct, cents, date, cat, extra = {}) => ({ id: 'L' + (++n), account_id: acct, amount: cents, date, category_id: cat, payee: 'Demo Shop', created_at: n, ...extra });
  const cats = Array.from({ length: 14 }, (_, i) => 'k' + i), cards = ['c0', 'c1', 'c2', 'c3'];
  const txs = [tx('chk', 90000000, B.addMonths(M, -40) + '-01', null, { payee: 'Starting balance' }), tx('c4', -150000, B.addMonths(M, -40) + '-02', 'pay', { payee: 'Starting balance' })], months = [];
  for (let k = -40; k <= 0; k++) {
    const m = B.addMonths(M, k);
    for (const c of cats) months.push({ category_id: c, month: m, assigned: 300000, deleted: 0 });
    for (let i = 0; i < 400; i++) txs.push(tx(pick(cards), -int(200, 9000), m + '-' + String(int(1, 9)).padStart(2, '0'), pick(cats)));
  }
  months.push({ category_id: 'pay', month: M, assigned: 20000, deleted: 0 });   // all of it used by the payment below
  const id = 'LP'; txs.push(tx('chk', -20000, M + '-10', null, { transfer_id: id, payee: 'Transfer' }), tx('c4', 20000, M + '-10', null, { transfer_id: id, payee: 'Transfer' }));
  const d = { accounts: [{ id: 'chk', name: 'Demo Checking', type: 'checking', on_budget: 1, sort: 0 }, ...[...cards, 'c4'].map((c, i) => ({ id: c, name: 'Card ' + i, type: 'credit', on_budget: 1, sort: i + 1 }))], groups: [{ id: 'g', name: 'Everyday', sort: 0 }, { id: 'dg', name: 'Debt', sort: 1 }],
    categories: [...cats.map((c, i) => ({ id: c, group_id: 'g', name: 'Category ' + i, sort: i, target: 0, note: '' })), { id: 'pay', group_id: 'dg', name: 'Card payoff', sort: 99, target: 0, note: '' }], months, txs, scheduled: [], rules: [], prefs: { payoff_category_id: 'pay', roll_card_overspending: '0' } };
  assert.ok(d.txs.length > 15000 && F.payoffTakeable(d, M).here > 1000);
  const t0 = performance.now(); F.payoffShift(d, M, -1); F.payoffShift(d, M, -12);
  const ms = (performance.now() - t0) / 2;
  assert.ok(ms < 100, `${ms.toFixed(0)} ms per keystroke`);
});

// ---- round 2: the fixes for D1-D3, retested with QA's own cases ---------------------------------------------------
const three = d => ({ ...d, accounts: [...d.accounts, { id: 'gold', name: 'Gold Demo', type: 'credit', on_budget: 1, sort: 3 }] });
const rollOf = (d, m) => { const { after } = F.planRoll(d, m, m, 'pay'); return consolidate({ ...after, prefs: { ...after.prefs, ...(m < M ? { rolled_through: m } : {}) } }); };
// $100.00 of Fuel on Visa Demo two months ago, nothing assigned; that month and the next have rolled.
const rolledOnce = () => { let d = three({ ...blank({ roll: true }), txs: [...blank().txs, buy('visa', 10000, P2 + '-05', 'gas')], prefs: { ...blank({ roll: true }).prefs, rolled_through: P3 } }); d = rollOf(d, P2); return rollOf(d, P1); };
const everyPage = d => JSON.stringify(PAGES.map(m => pageOf(d, m)));
const tilesOf = d => { const T = F.statusTiles(d, M); return `cash ${usd(T.cash)} card ${usd(T.card)}`; };

test('R2-D1a. a purchase entered late in a rolled month (same card; two other cards; after a marked roll): Ready to assign stays on every page, no card gains Ready to pay, it shows as "on cards", and the next roll moves exactly it', () => {
  const d0 = rolledOnce();
  const run = (label, d1, late, total, tiles) => {
    const d = { ...d1, txs: [...d1.txs, ...late] };
    for (const m of PAGES) assert.ok(rta(d, m) === rta(d1, m), `${label} ${m}: Ready to assign ${usd(rta(d1, m))} -> ${usd(rta(d, m))}`);
    for (const a of budgetCards(d)) assert.ok(B.coverageAll(d, M)[a.id].ready === B.coverageAll(d1, M)[a.id].ready, `${label}: ${a.name} Ready to pay ${usd(B.coverageAll(d, M)[a.id].ready)}`);
    assert.ok(tilesOf(d) === tiles, `${label}: ${tilesOf(d)}`);
    const after = rollOf(d, M);
    assert.ok(rta(after) === rta(d) && avail(after, 'pay') - avail(d, 'pay') === -total, `${label}: the next roll: Ready to assign ${usd(rta(d))} -> ${usd(rta(after))}, Card payoff ${usd(avail(d, 'pay'))} -> ${usd(avail(after, 'pay'))}`);
    for (const t of late) assert.ok(B.coverageAll(after, M)[t.account_id].rolled >= -t.amount, `${label}: ${t.account_id} to fund ${usd(B.coverageAll(after, M)[t.account_id].rolled)}`);
  };
  run('same card', d0, [buy('visa', 10000, P2 + '-20', 'gas')], 10000, 'cash 0.00 card 100.00');
  run('two other cards', d0, [buy('shop', 6000, P2 + '-20', 'gas'), buy('gold', 4000, P2 + '-22', 'gas')], 10000, 'cash 0.00 card 100.00');
  // A marked record: $60.00 on Visa Demo paid before the roll, $40.00 on Store card rolled ({ shop, '*' }).
  let e = three({ ...blank({ roll: true }), txs: [...blank().txs, buy('visa', 6000, P2 + '-03', 'gas'), ...pay('visa', 6000, P2 + '-08'), buy('shop', 4000, P2 + '-10', 'gas')], prefs: { ...blank({ roll: true }).prefs, rolled_through: P3 } });
  e = rollOf(rollOf(e, P2), P1);
  assert.ok(Object.hasOwn(JSON.parse(e.prefs['rolledby:' + P2]).gas, '*'));
  run('after a marked roll', e, [buy('gold', 3000, P2 + '-25', 'gas')], 3000, 'cash 60.00 card 30.00');
});

test('R2-D1b. the late purchase paid, deleted again, and a late refund', () => {
  const d0 = rolledOnce();
  const late = buy('shop', 10000, P2 + '-20', 'gas'), d1 = { ...d0, txs: [...d0.txs, late] };
  // Store card paid $100.00 this month: the cash is gone, Fuel is still short: cash to cover; nothing left to roll.
  const paid = { ...d1, txs: [...d1.txs, ...pay('shop', 10000, M + '-03')] };
  assert.ok(rta(paid) === rta(d1) && tilesOf(paid) === 'cash 100.00 card 0.00' && F.planRoll(paid, M, M, 'pay').plan.length === 0, `${usd(rta(paid))} ${tilesOf(paid)}`);
  assert.ok(B.coverageAll(paid, M).visa.rolled === 10000, 'Visa Demo still owes what rolled for it');
  // Deleted again: every page as before it was entered.
  assert.ok(everyPage({ ...d1, txs: d1.txs.filter(t => t.id !== late.id) }) === everyPage(d0));
  // A $30.00 Fuel refund on Store card dated in the rolled month: Fuel has $30.00, the card is $30.00 in credit, nothing else moves.
  const refund = { ...d0, txs: [...d0.txs, { ...buy('shop', 3000, P2 + '-20', 'gas'), amount: 3000 }] };
  for (const m of [P2, P1, M, N]) assert.ok(rta(refund, m) === rta(d0, m) && avail(refund, 'gas', m) === 3000 && avail(refund, 'pay', m) === avail(d0, 'pay', m), `${m}: ${shows(refund, m)}`);
});

test('R2-D1c. writing the per-card record of a roll that has none (the backfill) changes no page; a second roll after a late purchase moves Ready to assign only where a categorized transfer out of a card is in the data', () => {
  const bad = []; const k = { stripped: 0, second: 0, transfer: 0, transferMoved: 0 };
  const strip = x => ({ ...x, prefs: Object.fromEntries(Object.entries(x.prefs).filter(([key]) => !key.startsWith('rolledby:'))) });
  const backfill = x => { const todo = {}; for (const [key, v] of Object.entries(x.prefs)) if (key.startsWith('rolled:')) todo[key.slice(7)] = JSON.parse(v); const prefs = { ...x.prefs }; for (const [m, byCat] of Object.entries(B.deriveRollSplit(x, M, todo))) prefs['rolledby:' + m] = JSON.stringify(Object.fromEntries(Object.entries(byCat).map(([c, s]) => [c, { ...s, '=': todo[m][c] }]))); return { ...x, prefs }; };
  for (const { d, info } of cases.slice(0, Math.min(NB, 600))) {
    if (Object.keys(d.prefs).some(key => key.startsWith('rolled:'))) { k.stripped++; const s = strip(d); if (everyPage(s) !== everyPage(backfill(s))) bad.push(`seed ${info.seed}: the backfill changes a page`); }
    if (!info.rollOn) continue;
    const r1 = F.planRoll(d, M, M, 'pay'); if (!r1.plan.length) continue;
    const r = rng(info.seed + 5150), int = (a, b) => a + Math.floor(r() * (b - a + 1)), pick = a => a[int(0, a.length - 1)];
    const cards = budgetCards(d); if (!cards.length) continue;
    const late = { ...consolidate(r1.after), txs: [...r1.after.txs, buy(pick(cards).id, pick([100, 2500, int(1, 30000)]), M + '-' + String(int(1, 28)).padStart(2, '0'), pick(CATS))] };
    const r2 = F.planRoll(late, M, M, 'pay'); if (!r2.plan.length) continue;
    k.second++;
    const transfer = d.txs.some(t => t.transfer_id && t.category_id && t.amount < 0 && isCard(d, t.account_id));
    if (transfer) { k.transfer++; if (rta(r2.after) !== rta(late)) k.transferMoved++; continue; }
    if (rta(r2.after) !== rta(late)) bad.push(`seed ${info.seed}: the second roll moved Ready to assign ${usd(rta(late))} -> ${usd(rta(r2.after))}`);
  }
  assert.ok(k.stripped > 100 && k.second > 50, JSON.stringify(k));
  none(bad);
});

test('R2-D2a. Take back writes the smallest lowering that returns exactly X (against trying every lowering from 1 cent up), and a replaced transactions array of the same length is never answered from the old one', () => {
  const bad = []; const k = { takes: 0, more: 0 };
  for (const { d, info } of cases.slice(0, Math.min(NB, 250))) {
    if (!info.hasPayoff) continue;
    const here = F.payoffTakeable(d, M).here; if (!(here > 0)) continue;
    const cur = sumAsg(d, 'pay', M), a0 = avail(d, 'pay');
    const fall = y => a0 - avail(setAsg(d, 'pay', M, cur - y), 'pay');
    for (const X of new Set([1, 7, Math.min(here, 250)])) {
      if (X > here) continue;
      const w = cur - F.payoffShift(d, M, -X).assigned;
      if (w > 60000) continue;   // bounded work
      k.takes++; if (w > X) k.more++;
      let first = null; for (let y = 1; y <= w && first === null; y++) if (fall(y) === X) first = y;
      if (first !== w) bad.push(`seed ${info.seed}: take ${usd(X)}: writes ${usd(w)}, the smallest is ${first === null ? 'none' : usd(first)}`);
    }
    // the same budget with one card transaction's amount changed, in a new array of the same length
    const i = d.txs.findIndex(t => isCard(d, t.account_id) && t.amount);
    if (i < 0) continue;
    const d2 = { ...d, txs: d.txs.map((t, j) => (j === i ? { ...t, amount: t.amount - 1234 } : t)) }, cold = JSON.parse(JSON.stringify(d2));
    const ask = x => JSON.stringify([pageOf(x, M), F.payoffTakeable(x, M), F.payoffShift(x, M, -1), B.payoffHeld(x, M)]);
    if (ask(d2) !== ask(cold)) bad.push(`seed ${info.seed}: a stale answer after the transactions changed`);
  }
  assert.ok(k.takes > 300 && k.more > 20, JSON.stringify(k));
  none(bad);
});

test('R2-D2b. the Take back search needs a handful of simulations per keystroke whatever the budget', { todo: 'low/medium, D2 only partly fixed: where a payment this month used Card payoff money (the write is more than the amount typed) a keystroke still takes 13-48 simulations (173 of 5,042 keystrokes over 3,000 generated budgets; seed 67: 46 for 1 cent). On a 16.7k-transaction budget with monthly rolls: ~93 ms a keystroke in node (v1.75.4-based tree before the fix: 320-390 ms; a budget without used money: ~5 ms), ~165-260 ms in the WebView on an emulator; "All" and larger amounts there got slower (20-57 ms before, ~95 ms now). The bracket from above starts where fall() no longer rises a cent per cent, so the search ends in a long bisection, and the 8 kept copies do not hold it. Right answer, slower sheet.' }, () => {
  // Counted without touching src: withPayoffDelta reads data.months.filter once for each new simulated copy.
  const { d } = gen(67, B, rollers);
  let n = 0; const months = [...d.months]; months.filter = function (...a) { n++; return Array.prototype.filter.apply(this, a); };
  const x = { ...d, months };
  assert.ok(F.payoffTakeable(x, M).here > 0);
  n = 0; F.payoffShift(x, M, -1);
  assert.ok(n <= 12, `${n} simulations for one keystroke`);
});

test('R2-D3. the three sentences, and that the label moves no number (the owner\'s example in v1.75.4\'s arithmetic: short $50.00, no card holds debt, room $100.00 -> $50.00 shown on Visa Demo)', () => {
  const says = c => F.payoffDebtLines(c, 'Card payoff').map(l => B.fmt(l.amount) + l.text).join('').trim();
  const own = { ...blank(), months: [{ category_id: 'groc', month: M, assigned: 20000, deleted: 0 }, { category_id: 'pay', month: M, assigned: -5000, deleted: 0 }], txs: [...blank().txs, buy('visa', 10000, M + '-05', 'groc')] };
  const c = B.coverageAll(own, M).visa;
  assert.ok(says(c) === "$50.00 isn't set aside because money for card payments was taken back to Ready to assign (one amount for all your cards): fund it on the Budget tab.", says(c));
  assert.ok(c.debt === 10000 && c.rolled === 5000 && c.uncovered === 5000 && c.ready === 5000 && c.back === 5000, JSON.stringify(c));
  const d0 = rolledOnce(), r = B.coverageAll(d0, M).visa;
  assert.ok(says(r) === '$100.00 is card overspending rolled into Card payoff: fund it on the Budget tab.' && !r.back, says(r));
  // Both: $100.00 rolled, then $80.00 of funded Groceries on Visa Demo this month and $50.00 of its Ready to pay taken back.
  let both = { ...d0, months: [...d0.months, { category_id: 'groc', month: M, assigned: 20000, deleted: 0 }], txs: [...d0.txs, buy('visa', 8000, M + '-05', 'groc')] };
  both = setAsg(both, 'pay', M, F.payoffShift(both, M, -5000).assigned);
  const b = B.coverageAll(both, M).visa;
  assert.ok(says(b) === "$100.00 is card overspending rolled into Card payoff: fund it on the Budget tab. $50.00 isn't set aside because money for card payments was taken back to Ready to assign (one amount for all your cards): fund it on the Budget tab.", says(b));
  assert.ok(b.debt === 18000 && b.ready === 3000 && b.rolled === 15000 && b.back === 5000, JSON.stringify(b));
});

test('R2-L1. a roll record written by v1.75.4 that credits one card with another card\'s late purchase (it fits the total): the first card\'s purchase with no category still shows as uncategorized', { todo: 'low, in the tree since the payment model (same in the round-1 build), not from the D1-D3 fixes: Demo Checking $1,000.00; two months ago Visa Demo $30.00 with no category and $116.00 Fuel, Store card $63.00 Fuel; record { Fuel: { Visa Demo: $179.00 } }. v1.75.4: Visa Demo uncategorized $30.00, to fund $116.00, Ready to assign $907.00. Now: uncategorized $0.00, to fund $146.00, Ready to assign $937.00 (the share beyond Visa Demo\'s Fuel takes its uncategorized purchase), and Store card keeps Ready to pay $63.00 nothing was set aside for (the D1 picture, for records already written). 14 of 1,542 generated budgets with no payment or refund differ from v1.75.4 this way, all with a month v1.75.4 rolled twice.' }, () => {
  let d = { ...blank({ roll: true }), txs: [...blank().txs, buy('visa', 3000, P2 + '-03', null), buy('visa', 11600, P2 + '-05', 'gas'), buy('shop', 6300, P2 + '-20', 'gas')],
    months: [{ category_id: 'gas', month: P2, assigned: 17900, deleted: 0 }, { category_id: 'pay', month: P2, assigned: -17900, deleted: 0 }] };
  d = { ...d, prefs: { ...d.prefs, rolled_through: P1, ['rolled:' + P2]: JSON.stringify({ gas: 17900 }), ['rolledby:' + P2]: JSON.stringify({ gas: { visa: 17900, '=': 17900 } }) } };
  const c = B.coverageAll(d, M);
  assert.ok(c.visa.uncategorized === 3000, 'Visa Demo uncategorized ' + usd(c.visa.uncategorized) + ', to fund ' + usd(c.visa.rolled) + '; Ready to assign ' + usd(rta(d)));
  assert.ok(c.shop.ready === 0, 'Store card Ready to pay ' + usd(c.shop.ready));
});
