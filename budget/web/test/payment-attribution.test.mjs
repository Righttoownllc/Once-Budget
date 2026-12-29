// What a card payment pays (payoffHeld, budget.js), and Take back of money set aside for card payments.
// The rule: a card's purchases are pieces in date order. A payment (or a refund with no category) pays the card's
// category purchases first, oldest first, whether their categories had the money or not; only what is beyond them
// pays the debt held in Card payoff (starting balances filed there, rolled overspending). A refund with a category
// pays that category's purchases first. Nothing in that walk reads an ordinary category's assignments or the month
// being viewed, so:
//   P1  Add $X to an ordinary category on any page: Ready to assign falls by exactly X there and on every later page.
//   P2  Move between two ordinary categories: Ready to assign unchanged on every page.
//   P3  A card purchase its category's Available covers: Ready to assign unchanged, that card's Ready to pay up by it.
//   P4  Conservation on every page; per card Ready to pay + not covered = balance.
//   P5  Paying a card exactly its Ready to pay leaves Ready to assign unchanged.
//   P6  Fund / take back / Undo stay exact (more in qa-card-payments.test.mjs and card-payments.test.mjs).
//   P7  A budget with no card payment or refund shows what v1.75.4 (5af2f45) showed, on every page.
// Over 2,200 generated fictional budgets (qa-rollgen.mjs and qa-paygen.mjs), pages three months back to two ahead,
// then hand cases. Fictional data only. Run from budget/web:  node --test test/payment-attribution.test.mjs
import 'fake-indexeddb/auto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gen as rollGen, asg, sumAsg, assignCat } from './qa-rollgen.mjs';
import { gen as payGen } from './qa-paygen.mjs';

globalThis.window = globalThis; globalThis.addEventListener ||= () => {}; globalThis.removeEventListener ||= () => {}; globalThis.dispatchEvent ||= () => {};
globalThis.__APP_VERSION__ = 'test'; globalThis.__CHANGELOG__ = [];
const si = globalThis.setInterval; globalThis.setInterval = (...a) => { const t = si(...a); t.unref?.(); return t; };
const st = globalThis.setTimeout; globalThis.setTimeout = (...a) => { const t = st(...a); t.unref?.(); return t; };
const B = await import('../src/budget.js');
const F = await import('../src/features.js');
const store = await import('../src/store.js');
const M = B.ym(), P1 = B.addMonths(M, -1), P2 = B.addMonths(M, -2), P3 = B.addMonths(M, -3), N = B.addMonths(M, 1), N2 = B.addMonths(M, 2);
const PAGES = [P3, P2, P1, M, N, N2];
const rowsOf = (d, m = M) => B.monthView(d, m).groups.flatMap(g => g.rows);
const rowOf = (d, id, m = M) => rowsOf(d, m).find(r => r.id === id);
const rta = (d, m = M) => B.monthView(d, m).ready_to_assign;
const cov = (d, m = M) => B.coverageAll(d, m);
const budgetCards = d => d.accounts.filter(a => a.type === 'credit' && a.on_budget);
const bal = (d, id) => d.txs.filter(t => t.account_id === id).reduce((s, t) => s + t.amount, 0);
const withTx = (d, ...t) => ({ ...d, txs: [...d.txs, ...t] });
let un = 0;
const buyOn = (card, cents, date, cat) => ({ id: 'pa' + (++un), account_id: card, amount: -cents, date, category_id: cat, payee: 'Demo Shop', created_at: 2e9 + un });
const payTo = (card, cents, date, from = 'chk') => { const id = 'pap' + (++un); return [{ id: id + 'a', account_id: from, amount: -cents, date, category_id: null, payee: 'Transfer', transfer_id: id, created_at: 2e9 + un }, { id: id + 'b', account_id: card, amount: cents, date, category_id: null, payee: 'Transfer', transfer_id: id, created_at: 2e9 + un }]; };
const fail = bad => { assert.ok(bad.length === 0, `${bad.length} failing, e.g.\n  ${bad.slice(0, 8).join('\n  ')}`); };
const usd = c => (c / 100).toFixed(2);

// ---- The budgets ------------------------------------------------------------------------------------------
const cases = [];
// (QA, release gate: 1,400 roll seeds, was 1,300. Since pass 2 a month-end roll leaves paid card overspending in its
// category, so fewer generated budgets end with Card payoff assigned below what was put in: 39 where the coverage check
// below wants 40. More seeds, the bar as it was.)
for (let s = 1; s <= 1400; s++) { const { d, info } = rollGen(s, B, F); cases.push({ d, tag: 'roll ' + s, info }); }
for (let s = 1; s <= 800; s++) { const { d, info } = payGen(s, B, F); cases.push({ d, tag: 'pay ' + s, info }); }
const CATS = ['groc', 'fun', 'gas'];
/** A card got money (a payment or a refund), dated any time. */
const anyInflow = d => { const ids = new Set(d.accounts.filter(a => a.type === 'credit').map(a => a.id)); return d.txs.some(t => ids.has(t.account_id) && t.amount > 0); };
/** Card payoff's shortfall that is not debt held there for a card: balance taken back, or the category assigned below what was put in. */
const loose = (d, m = M) => { const p = d.prefs.payoff_category_id; if (!p) return 0; const row = rowOf(d, p, m); const held = Object.values(B.payoffHeld(d, m).byCard).reduce((t, c) => t + c.held, 0); return Math.max(0, -row.available - held); };

test('the budgets: enough of them, and of every kind that matters', () => {
  const k = { n: cases.length, paid: 0, noInflow: 0, held: 0, loose: 0, hole: 0, multi: 0, refunds: 0, rolled: 0 };
  for (const { d } of cases) {
    if (anyInflow(d)) k.paid++; else k.noInflow++;
    const h = B.payoffHeld(d, M);
    if (Object.values(h.byCard).some(c => c.held > 0)) k.held++;
    if (h.takenBack > 0) k.loose++;
    if (budgetCards(d).length > 1) k.multi++;
    if (Object.keys(d.prefs).some(x => x.startsWith('rolled:'))) k.rolled++;
    // an overspent category with a card purchase a payment has already paid
    const c = cov(d);
    if (rowsOf(d).some(r => r.available < 0 && r.id !== d.prefs.payoff_category_id && Object.entries(B.overspendByAccount(d, M, r.id, r.available).byCard).some(([id, x]) => x > (B.payoffHeld(d, M).byCard[id]?.byCat[r.id] || 0) && c[id]))) k.hole++;
  }
  assert.ok(k.n >= 2000 && k.paid >= 1500 && k.noInflow >= 30 && k.held >= 600 && k.loose >= 40 && k.hole >= 100 && k.multi >= 1200 && k.rolled >= 1200, JSON.stringify(k));
});

// ---- P4 ---------------------------------------------------------------------------------------------------
test('P4. conservation on every page: cash - every Available - assigned later = Ready to assign; per card Ready to pay + not covered = its balance', () => {
  const bad = []; let n = 0, cards = 0;
  for (const { d, tag } of cases) for (const m of PAGES) {
    n++;
    const v = B.monthView(d, m);
    const later = d.months.filter(b => b.month > m).reduce((t, b) => t + b.assigned, 0);
    if (v.cash - rowsOf(d, m).reduce((t, r) => t + r.available, 0) - later !== v.ready_to_assign) bad.push(`${tag} ${m}: not conserved`);
    for (const [id, c] of Object.entries(cov(d, m))) {
      cards++;
      if (c.debt !== Math.max(0, -bal(d, id))) bad.push(`${tag} ${m} ${id}: balance ${c.debt}`);
      if (c.ready + c.uncovered !== c.debt || c.ready < 0 || c.ready > c.debt) bad.push(`${tag} ${m} ${id}: ready ${c.ready} + not covered ${c.uncovered} of ${c.debt}`);
      // what the card's line says is not covered adds up to it
      if (c.debt > 0 && (c.uncategorized || 0) + (c.overspent || 0) + (c.rolled || 0) < c.uncovered) bad.push(`${tag} ${m} ${id}: the parts (${c.uncategorized} + ${c.overspent} + ${c.rolled}) are less than ${c.uncovered}`);
    }
  }
  assert.ok(n === cases.length * 6 && cards > 20000, `${n} pages, ${cards} cards`);
  fail(bad);
});

// ---- P1, P2 -----------------------------------------------------------------------------------------------
test('P1. Add $X to an ordinary category on any page: Ready to assign falls by exactly X on that page and on every later one (this month\'s too for a later page)', () => {
  const bad = []; let n = 0;
  cases.forEach(({ d, tag }, i) => {
    const r0 = PAGES.map(m => rta(d, m));
    PAGES.forEach((m, k) => {
      const c = CATS[(i + k) % 3], X = 1234 + i * 7;
      const a = assignCat(d, c, X, m);
      n++;
      PAGES.forEach((q, j) => {
        // an earlier page than the one written on carries it as "assigned later": it falls too
        const fell = r0[j] - rta(a, q);
        if (fell !== X) bad.push(`${tag}: +${X} to ${c} on ${m}: ${q} fell ${fell}`);
      });
    });
  });
  assert.ok(n >= 12000, `${n} adds`);
  fail(bad);
});

test('P2. Move between two ordinary categories on any page: Ready to assign unchanged on every page', () => {
  const bad = []; let n = 0;
  cases.forEach(({ d, tag }, i) => {
    const r0 = PAGES.map(m => rta(d, m));
    PAGES.forEach((m, k) => {
      const from = CATS[(i + k) % 3], to = CATS[(i + k + 1) % 3], X = 987 + i * 11;
      const a = assignCat(assignCat(d, from, -X, m), to, X, m);
      n++;
      PAGES.forEach((q, j) => { if (rta(a, q) !== r0[j]) bad.push(`${tag}: ${X} from ${from} to ${to} on ${m}: ${q} moved ${rta(a, q) - r0[j]}`); });
    });
  });
  assert.ok(n >= 12000, `${n} moves`);
  fail(bad);
});

// ---- P3 ---------------------------------------------------------------------------------------------------
// Sound form: the purchase raises the card's balance by D (the amount, less any credit the card was in). Ready to
// assign must not move, and the cards' Ready to pay together rise by exactly D: always. And card by card, every
// card's "not covered" stays as it was (so this card's Ready to pay rises by exactly D, no other card's changes),
// but for two classes where money that is shared between cards is shared out again; the total never moves:
//  (plan)  Card payoff holds money, and two or more cards have debt held there: that money goes to the cards in
//          debt plan order (minimums first, then smallest balance or highest rate), and the purchase changed a
//          balance, so the order or an estimated minimum.
//  (loose) Card payoff has a shortfall that is no card's held debt (balance taken back, or the category assigned
//          below what was put in) and there are two or more budget cards: it is shared out by what each card has
//          set aside, which the purchase changed.
// And one class where the total rises by less than D:
//  (over)  that loose shortfall is bigger than everything the cards have set aside (it can only come from an
//          Assigned typed below $0.00 or from categories emptied after a take-back; Take back never takes more
//          than is set aside): the part of it no card could show lands on the new purchase, whose Ready to pay
//          rises by D less exactly that part. Card payoff's shortfall, which already had it, does not change.
const unshown = (d, c) => { const p = d.prefs.payoff_category_id, row = p ? rowOf(d, p) : null; return Math.max(0, (row && row.available < 0 ? -row.available : 0) - budgetCards(d).reduce((t, x) => t + (c[x.id].rolled || 0), 0)); };
test('P3. a card purchase its category\'s Available covers: Ready to assign unchanged, that card\'s Ready to pay up by the amount (by what its balance rose), no other card\'s changes', () => {
  const bad = []; let n = 0, plan = 0, shared = 0, over = 0, credit = 0, one = 0;
  for (const { d, tag } of cases) {
    const r0 = rta(d), rN = rta(d, N), c0 = cov(d), lo = loose(d), cards = budgetCards(d), u0 = unshown(d, c0);
    const heldCards = Object.values(B.payoffHeld(d, M).byCard).filter(c => c.held > 0).length;
    const fromPayoff = c => cards.reduce((t, x) => t + (c[x.id].fromPayoff || 0), 0);
    const sum = (c, k) => cards.reduce((t, x) => t + (c[x.id][k] || 0), 0);
    for (const a of cards) for (const r of rowsOf(d)) {
      if (r.id === d.prefs.payoff_category_id || !(r.available > 0)) continue;
      const amt = Math.ceil(r.available / 2);
      const b = withTx(d, buyOn(a.id, amt, M + '-28', r.id));
      n++; if (cards.length === 1) one++;
      const what = `${tag}: ${amt} of ${r.id} on ${a.id}`;
      if (rta(b) !== r0 || rta(b, N) !== rN) bad.push(`${what}: Ready to assign moved ${rta(b) - r0} (next month ${rta(b, N) - rN})`);
      for (const x of rowsOf(d)) if (x.id !== r.id && rowOf(b, x.id).available !== x.available) bad.push(`${what}: ${x.id} changed`);
      const c1 = cov(b), D = c1[a.id].debt - c0[a.id].debt;
      if (D !== Math.max(0, amt - Math.max(0, bal(d, a.id)))) bad.push(`${what}: balance rose ${D}`);
      if (D < amt) credit++;
      // The cards together: up by D, less only what a shortfall no card could show now lands on (over).
      const eaten = sum(c1, 'uncovered') - sum(c0, 'uncovered');
      if (sum(c1, 'ready') - sum(c0, 'ready') !== D - eaten || eaten < 0 || eaten !== u0 - unshown(b, c1)) bad.push(`${what}: the cards' Ready to pay rose ${sum(c1, 'ready') - sum(c0, 'ready')} of ${D}; shortfall on no card ${u0} -> ${unshown(b, c1)}`);
      const moved = Object.keys(c1).filter(id => c1[id].uncovered !== c0[id].uncovered);
      if (!moved.length) continue;
      if (eaten > 0) over++;
      else if (lo > 0 && cards.length > 1) shared++;
      else if (heldCards > 1 && fromPayoff(c0) > 0 && fromPayoff(c1) === fromPayoff(c0)) plan++;
      else bad.push(`${what}: ${moved.map(id => `${id} not covered ${c0[id].uncovered} -> ${c1[id].uncovered}`).join(', ')}`);
    }
  }
  assert.ok(n >= 6000 && credit >= 20 && one >= 500, `${n} purchases (${one} in one-card budgets), ${credit} on a card in credit; shared out again: ${plan} (plan), ${shared} (loose), ${over} (over)`);
  assert.ok(plan + shared + over <= n * 0.05, `the shared-out classes stay small: ${plan} + ${shared} + ${over} of ${n}`);
  console.log(`# P3: ${n} purchases; card by card exact but for ${plan} (plan), ${shared} (loose), ${over} (over)`);
  fail(bad);
});

// ---- P5 ---------------------------------------------------------------------------------------------------
// The payment pays the card's oldest unpaid purchases, which are not always the ones its categories paid for: so
// after it the card may show some Ready to pay again, and that much less not covered (an older purchase whose
// category was short, or with no category, is paid now; its category stays overspent until it is covered). What
// never happens: Ready to assign moving, or anything not covered growing.
test('P5. paying a card exactly its Ready to pay: Ready to assign unchanged, on every page from this month on; no category changes; nothing more is not covered', () => {
  const bad = []; let n = 0, again = 0, plan = 0, early = 0;
  for (const { d, tag } of cases) {
    const r0 = [M, N, N2].map(m => rta(d, m)), c0 = cov(d), cards = budgetCards(d), lo = loose(d);
    const heldCards = Object.values(B.payoffHeld(d, M).byCard).filter(c => c.held > 0).length;
    const sum = (c, k) => cards.reduce((t, x) => t + (c[x.id][k] || 0), 0);
    for (const a of cards) {
      const x = c0[a.id]?.ready || 0;
      if (!(x > 0)) continue;
      const b = withTx(d, ...payTo(a.id, x, M + '-28'));
      n++;
      // The one exception: the card's Ready to pay counts a purchase dated after the payment (the balance has
      // it already). A payment pays what the card owes on its date, so as far as it reaches past that, it pays
      // debt held in Card payoff, out of Ready to assign; the later purchase is still Ready to pay afterwards.
      const ahead = d.txs.filter(t => t.account_id === a.id && t.amount < 0 && t.date > M + '-28').reduce((t, k) => t - k.amount, 0);
      const fell = r0[0] - rta(b);
      const isEarly = fell > 0 && ahead > 0 && fell <= Math.min(x, ahead) && cov(b)[a.id].ready >= fell && rowOf(b, d.prefs.payoff_category_id).available - rowOf(d, d.prefs.payoff_category_id).available === fell;
      if (isEarly) early++;
      else [M, N, N2].forEach((m, i) => { if (rta(b, m) !== r0[i]) bad.push(`${tag}: paid ${a.id} its ${x}: ${m} Ready to assign moved ${rta(b, m) - r0[i]}`); });
      const c1 = cov(b);
      if (c1[a.id].debt !== c0[a.id].debt - x) bad.push(`${tag}: ${a.id} balance`);
      if (c1[a.id].ready > 0) again++;
      if (sum(c1, 'uncovered') > sum(c0, 'uncovered')) bad.push(`${tag}: paid ${a.id} its ${x}: not covered, all cards ${sum(c0, 'uncovered')} -> ${sum(c1, 'uncovered')}`);
      // Card by card it grows only where shared money is shared out again (P3's plan and loose classes).
      const grew = Object.keys(c1).filter(id => c1[id].uncovered > c0[id].uncovered);
      if (grew.length) { if ((heldCards > 1 && sum(c0, 'fromPayoff') > 0) || (lo > 0 && cards.length > 1)) plan++; else bad.push(`${tag}: paid ${a.id} its ${x}: ${grew.map(id => `${id} not covered ${c0[id].uncovered} -> ${c1[id].uncovered}`).join(', ')}`); }
      for (const r of rowsOf(d)) if (rowOf(b, r.id).available !== r.available && !(isEarly && r.id === d.prefs.payoff_category_id)) bad.push(`${tag}: paid ${a.id} its ${x}: ${r.id} changed`);
    }
  }
  assert.ok(n >= 2000 && early <= n * 0.03, `${n} payments, ${early} early`);
  console.log(`# P5: ${n} payments; Ready to assign moved in ${early} (a purchase dated after the payment was in Ready to pay); ${again} leave the card some Ready to pay again; ${plan} move shared money to another card`);
  fail(bad);
});

// ---- P7 ---------------------------------------------------------------------------------------------------
// v1.75.4's two functions, as they were at 5af2f45 (payoffHeld with its final cap, and computeCoverage), kept here
// only as the reference: what that version showed for the same data. Its page: the payoff category's Available is
// the raw one plus ITS paidDown, and Ready to assign differs by the same amount the other way.
function oldHeld({ accounts, txs, prefs, months = [] }, month, availByCat) {
  const payoff = prefs?.payoff_category_id;
  const out = { byCard: {}, paidDown: 0 };
  if (!payoff) return out;
  const cards = new Set(accounts.filter(a => a.type === 'credit' && a.on_budget).map(a => a.id));
  if (!cards.size) return out;
  const rolled = {};
  for (const [k, val] of Object.entries(prefs || {})) {
    if (!k.startsWith('rolled:') || k.slice(7) > month) continue;
    try { rolled[k.slice(7)] = JSON.parse(val); } catch {}
  }
  // One pass in date order per card. Debt from categories (purchases they paid for, overspending,
  // uncategorized) and debt held in the payoff category are tracked apart; a payment or refund pays
  // the category debt that exists at that moment first, then the held debt. So a payment made before
  // later purchases pays the held debt, and those purchases stay Ready to pay.
  const byCard = {};
  for (const t of txs) if (cards.has(t.account_id) && t.date.slice(0, 7) <= month) (byCard[t.account_id] ||= []).push(t);
  const bal = {}, uncat = {};
  for (const [id, list] of Object.entries(byCard)) for (const t of list) {
    bal[id] = (bal[id] || 0) + B.safeCents(t.amount);
    if (!t.transfer_id && t.amount < 0 && !t.category_id) uncat[id] = (uncat[id] || 0) - t.amount;
  }
  // Rolled overspending lands on each card at the end of its month: each card's share as the roll
  // recorded it ('rolledby:M'), or worked out from history for a roll with no record (rollSplits).
  const rollAt = {};
  for (const [m, byCat] of Object.entries(B.rollSplits({ accounts, txs, prefs, months }, month))) for (const split of Object.values(byCat)) {
    for (const [id, x] of Object.entries(split)) if (cards.has(id) && Number.isFinite(x)) ((rollAt[id] ||= {})[m] = (rollAt[id][m] || 0) + x);
  }
  // Each overspent category's card share, per card (rolled amounts are already left out).
  const splits = [];
  for (const [cid, a] of Object.entries(availByCat)) if (a < 0 && cid !== payoff) splits.push(B.overspendByAccount({ accounts, txs, prefs, months }, month, cid, a));
  const paidIn = {};   // payoff-held debt paid down, by the month of the payment
  for (const id of cards) {
    const list = (byCard[id] || []).slice().sort((a, b) => a.date.localeCompare(b.date) || (a.created_at || 0) - (b.created_at || 0));
    const ends = Object.keys(rollAt[id] || {}).sort();
    let held = 0, other = 0, put = 0, e = 0;
    // A roll turns category debt into held debt. What payments made before it had already paid of that
    // category debt isn't owed any more: only the part still owed becomes held, and the rest counts as
    // held debt paid down in the roll's month (the month it came into the payoff category).
    const roll = upTo => { while (e < ends.length && ends[e] < upTo) {
      const m = ends[e++], a = rollAt[id][m], h = a > 0 ? Math.min(a, other) : a;
      held += h; other = Math.max(0, other - h); put += a;
      if (a > h) paidIn[m] = (paidIn[m] || 0) + a - h;
    } };
    for (const t of list) {
      roll(t.date.slice(0, 7));
      if (t.amount < 0) {
        if (t.category_id === payoff && !t.transfer_id) { held -= t.amount; put -= t.amount; } else other -= t.amount;
      } else {
        const toOther = Math.min(t.amount, Math.max(0, other));
        other -= toOther;
        const was = held; held = Math.max(0, held - (t.amount - toOther));
        if (was > held) { const m = t.date.slice(0, 7); paidIn[m] = (paidIn[m] || 0) + was - held; }
      }
    }
    roll('9999-99');
    const debt = Math.max(0, -(bal[id] || 0));
    let over = 0;
    for (const s of splits) over += s.byCard[id] || 0;
    const base = Math.min(debt, (uncat[id] || 0) + over);
    const capped = Math.min(held, Math.max(0, debt - base));
    if (held > capped) paidIn[month] = (paidIn[month] || 0) + held - capped;
    held = capped;
    out.byCard[id] = { putIn: put, held };
  }
  // Money assigned to the payoff category is set aside for these payments: a payment uses it up first
  // (what's been assigned that month or before and not used yet), and only what's beyond it comes out
  // of Ready to Assign. paidDown = that part. (Assigned in the payoff category = what you put in plus
  // what was rolled there, since a roll is recorded as a negative assignment.)
  const fundIn = {};
  for (const b of months) if (b.category_id === payoff && !b.deleted && b.month <= month) fundIn[b.month] = (fundIn[b.month] || 0) + B.safeCents(b.assigned);
  for (const [m, moved] of Object.entries(rolled)) for (const amt of Object.values(moved)) fundIn[m] = (fundIn[m] || 0) + amt;
  let bank = 0;
  for (const m of [...new Set([...Object.keys(fundIn), ...Object.keys(paidIn)])].sort()) {
    bank = Math.max(0, bank + (fundIn[m] || 0));
    const p = paidIn[m] || 0, used = Math.min(p, bank);
    bank -= used;
    out.paidDown += p - used;
  }
  return out;
}
function oldCoverage(data, month, availByCat) {
  const payoff = data.prefs?.payoff_category_id || null;
  // (b) The card share of each overspent category, per account (overspendByAccount). Card spending
  // already rolled into the payoff category (household_prefs 'rolled:YYYY-MM') is left out there: it's
  // counted in (c), not again in (b).
  const splits = [];
  for (const [cid, avail] of Object.entries(availByCat)) if (avail < 0 && cid !== payoff) splits.push(B.overspendByAccount(data, month, cid, avail));
  const out = {};
  for (const acct of data.accounts.filter(a => a.type === 'credit')) {
    const txs = data.txs.filter(t => t.account_id === acct.id);
    const debt = Math.max(0, -txs.reduce((s, t) => s + B.safeCents(t.amount), 0));
    if (debt === 0) { out[acct.id] = { debt: 0, uncovered: 0, ready: 0, uncategorized: 0, overspent: 0, rolled: 0 }; continue; }
    let uncategorized = 0;
    for (const t of txs) if (!t.transfer_id && !t.category_id && t.amount < 0) uncategorized += -t.amount;
    let overspent = 0;
    for (const s of splits) overspent += s.byAcct[acct.id] || 0;
    const base = Math.min(debt, uncategorized + overspent);
    out[acct.id] = { debt, base, uncategorized, overspent, rolled: 0, onBudget: !!acct.on_budget };
  }
  // (c) The payoff category's debt: card overspending rolled there, plus card purchases categorized to
  // it (starting balances), each counted on the card it was on. Money assigned to the payoff category
  // pays them off in your debt plan's order (minimums first, then snowball or avalanche), or, with
  // that switched off, in proportion to what came from each card.
  const deficit = payoff && (availByCat[payoff] ?? 0) < 0 ? -availByCat[payoff] : 0;
  const cards = Object.entries(out).filter(([, c]) => c.onBudget && c.debt > c.base);
  // What each card still owes in the payoff category, counted in date order (payoffHeld).
  const held = oldHeld(data, month, availByCat).byCard;
  // The category shows what's still held (payments already taken off), so what's assigned to it,
  // up to what the cards still owe there, is money set aside for the next payment.
  for (const [id, c] of cards) c.owed = Math.min(held[id]?.held || 0, c.debt - c.base);
  const totalOwed = cards.reduce((s, [, c]) => s + c.owed, 0);
  if (totalOwed > 0) {
    let funded = Math.max(0, totalOwed - deficit);
    const fund = {};
    if (data.prefs?.roll_fund_by_plan !== '0') {
      const plan = Object.fromEntries(B.debtList(data).map(d => [d.id, d]));
      const strategy = data.prefs?.['debt:strategy'] || 'snowball';
      const list = cards.map(([id, c]) => ({ id, c, d: plan[id] || { balance: c.debt, apr: 0, min: 0, excluded: false } }));
      list.sort((a, b) => (a.d.excluded - b.d.excluded) || (strategy === 'avalanche' ? b.d.apr - a.d.apr || a.d.balance - b.d.balance : a.d.balance - b.d.balance || b.d.apr - a.d.apr));
      for (const x of list) { const p = Math.min(funded, x.d.excluded ? 0 : x.d.min, x.c.owed); fund[x.id] = p; funded -= p; }
      for (const x of list) { const p = Math.min(funded, x.c.owed - fund[x.id]); fund[x.id] += p; funded -= p; }
    } else {
      // Your own order (Budget rules › Credit card overspending): the first card gets it all until it's
      // covered, then the next. Cards you haven't placed come after, biggest debt first.
      let pick = []; try { pick = JSON.parse(data.prefs?.roll_fund_order || '[]'); } catch {}
      const rank = id => { const i = pick.indexOf(id); return i < 0 ? 1e9 : i; };
      const list = [...cards].sort(([a, x], [b, y]) => rank(a) - rank(b) || y.owed - x.owed);
      for (const [id, c] of list) { const p = Math.min(funded, c.owed); fund[id] = p; funded -= p; }
    }
    for (const [id, c] of cards) { c.rolled = c.owed - (fund[id] || 0); c.fromPayoff = fund[id] || 0; }
  } else {
    // Older data with no record of where the debt came from: split by what each card can still take.
    const room = cards.reduce((s, [, c]) => s + c.debt - c.base, 0);
    let left = Math.min(deficit, room);
    cards.forEach(([, c], i) => {
      const share = i === cards.length - 1 ? left : Math.min(left, Math.round(deficit * (c.debt - c.base) / room));
      c.rolled = Math.min(share, c.debt - c.base); left -= c.rolled;
      c.fromPayoff = 0;
    });
  }
  for (const c of Object.values(out)) {
    if (c.base === undefined) continue;
    c.uncovered = Math.min(c.debt, c.base + c.rolled);
    c.ready = c.debt - c.uncovered;
    delete c.base; delete c.onBudget; delete c.owed;
  }
  return out;
}

function oldPage(d, m) {
  const v = B.monthView(d, m), p = d.prefs.payoff_category_id;
  const avail = Object.fromEntries(rowsOf(d, m).map(r => [r.id, r.available - (r.id === p ? r.paid_down || 0 : 0)]));
  const paid = p && p in avail ? oldHeld(d, m, avail).paidDown : 0;
  if (p && p in avail) avail[p] += paid;
  const newPaid = p ? rowOf(d, p, m)?.paid_down || 0 : 0;
  return { rta: v.ready_to_assign + newPaid - paid, avail, cov: oldCoverage(d, m, avail) };
}
test('P7. a budget with no card payment or refund: every page is what v1.75.4 showed (Ready to assign, every Available, every card\'s Ready to pay and what is not covered, part by part)', () => {
  const bad = []; let n = 0, pages = 0, heldB = 0, looseB = 0, backs = 0, splitByDate = 0;
  // More such budgets than the 2,100 hold: the first 900 again with every card payment and refund left out, and
  // their month-end rolls made again on that history (a roll's record belongs to the history it was made on).
  const quiet = [];
  for (const c of cases) if (!anyInflow(c.d)) quiet.push(c);
  for (const { d: d0, tag } of cases.slice(0, 900)) {
    if (!anyInflow(d0)) continue;
    const cards = new Set(d0.accounts.filter(a => a.type === 'credit').map(a => a.id));
    const tr = new Set(d0.txs.filter(t => cards.has(t.account_id) && t.amount > 0 && t.transfer_id).map(t => t.transfer_id));
    let d = { ...d0, txs: d0.txs.filter(t => !(t.transfer_id && tr.has(t.transfer_id)) && !(cards.has(t.account_id) && t.amount > 0)) };
    const rolledMonths = [];
    for (const [k, v] of Object.entries(d.prefs)) if (k.startsWith('rolled:')) { rolledMonths.push(k.slice(7)); for (const [c, x] of Object.entries(JSON.parse(v))) d = assignCat(assignCat(d, c, -x, k.slice(7)), 'pay', x, k.slice(7)); }
    d = { ...d, prefs: Object.fromEntries(Object.entries(d.prefs).filter(([k]) => !k.startsWith('rolled:') && !k.startsWith('rolledby:'))) };
    for (const m of rolledMonths.sort()) { const { after } = F.planRoll(d, m, m, 'pay'); d = { ...after }; }
    const by = {}; for (const x of d.months) by[x.category_id + '|' + x.month] = (by[x.category_id + '|' + x.month] || 0) + x.assigned;
    d = { ...d, months: Object.entries(by).map(([k, x]) => asg(k.split('|')[0], k.split('|')[1], x)) };
    quiet.push({ d, tag: tag + ' (payments left out)' });
  }
  for (const { d, tag } of quiet) {
    n++;
    if (Object.values(B.payoffHeld(d, M).byCard).some(c => c.held > 0)) heldB++;
    if (loose(d) > 0) looseB++;
    for (const m of PAGES) {
      pages++;
      const o = oldPage(d, m), c = cov(d, m);
      if (o.rta !== rta(d, m)) bad.push(`${tag} ${m}: Ready to assign ${rta(d, m)}, v1.75.4 ${o.rta}`);
      for (const r of rowsOf(d, m)) if (o.avail[r.id] !== r.available) bad.push(`${tag} ${m}: ${r.id} ${r.available}, v1.75.4 ${o.avail[r.id]}`);
      // The one intended difference (Take back, below): Card payoff assigned below what was put in, beyond
      // the debt held there. v1.75.4 showed that shortfall on no card when any card had held debt (and shared
      // it out when none had); now it always comes off the cards' Ready to pay (`back`, part of `rolled`).
      // Where no card shows held debt, v1.75.4's sharing-out is still the number in all: there `back` only names
      // the part of that same `rolled` that was taken back (QA gate D3), so nothing is added to v1.75.4's figures.
      // Which card shows the taken-back part goes by purchase date now (the oldest unpaid purchases give it up
      // first: takeback-by-date.test.mjs), no longer in proportion: on such a page the cards' Ready to pay, not
      // covered and `rolled` are v1.75.4's summed over the cards, and the rest card by card as before.
      const ph = B.payoffHeld(d, m).byCard;
      const heldShown = d.accounts.some(a => a.type === 'credit' && a.on_budget && c[a.id]?.debt > 0 && Math.min(ph[a.id]?.held || 0, c[a.id].debt - Math.min(c[a.id].debt, (c[a.id].uncategorized || 0) + (c[a.id].overspent || 0))) > 0);
      const byDate = !heldShown && Object.keys(o.cov).some(id => c[id]?.back > 0), sums = { ready: 0, uncovered: 0, rolled: 0 };
      for (const id of Object.keys(o.cov)) {
        const named = c[id]?.back || 0, back = heldShown ? named : 0;
        if (named) { backs++; if (!(B.payoffHeld(d, m).takenBack >= named)) bad.push(`${tag} ${m} ${id}: back ${named} without a loose shortfall`); }
        for (const k of ['debt', 'ready', 'uncovered', 'uncategorized', 'overspent', 'rolled', 'fromPayoff']) {
          if (byDate && k in sums) { sums[k] += (c[id]?.[k] || 0) - (o.cov[id][k] || 0); continue; }
          const was = (o.cov[id][k] || 0) + (k === 'uncovered' || k === 'rolled' ? back : k === 'ready' ? -back : 0);
          if (was !== (c[id]?.[k] || 0)) bad.push(`${tag} ${m} ${id}: ${k} ${c[id]?.[k]}, v1.75.4 ${o.cov[id][k]}${back ? ` (back ${back})` : ''}`);
        }
        if (byDate && !(c[id].ready >= 0 && c[id].ready + c[id].uncovered === c[id].debt && named <= c[id].rolled)) bad.push(`${tag} ${m} ${id}: bounds`);
      }
      if (byDate) { splitByDate++; for (const [k, x] of Object.entries(sums)) if (x) bad.push(`${tag} ${m}: the cards' ${k} in all is ${x} off v1.75.4's`); }
    }
  }
  assert.ok(n >= 900 && heldB >= 300 && looseB >= 20, `${n} budgets (${pages} pages), ${heldB} with debt held in Card payoff, ${looseB} with a loose shortfall`);
  console.log(`# P7: ${n} budgets with no card payment or refund, ${pages} pages; ${backs} card-pages where a loose shortfall now comes off Ready to pay; ${splitByDate} pages with no held debt shown where the taken-back part goes by purchase date (sums as v1.75.4's)`);
  fail(bad);
});

// ---- P6. Take back, and Fund, to the cent ----------------------------------------------------------------
/** Everything anyone sees on the pages from this month on. */
const seenAll = d => JSON.stringify([M, N, N2].map(m => [rta(d, m), rowsOf(d, m).map(r => r.available), Object.values(cov(d, m)).map(c => [c.debt, c.ready, c.uncovered])]));
/**
 * Card payoff holds a shortfall that is no budget card's: spending filed there on an account that is not a budget
 * card, or rolled overspending whose card has left the budget (deleted, or taken off budget) or was never recorded
 * on one. Money assigned to the category covers that first, and such money is behind no card's Ready to pay.
 */
function noCardDebt(d) {
  const p = d.prefs.payoff_category_id, ids = new Set(budgetCards(d).map(a => a.id));
  if (d.txs.some(t => t.category_id === p && !t.transfer_id && !ids.has(t.account_id))) return true;
  for (const [k, v] of Object.entries(d.prefs)) {
    if (!k.startsWith('rolled:')) continue;
    const by = JSON.parse(d.prefs['rolledby:' + k.slice(7)] || '{}');
    for (const [cat, amt] of Object.entries(JSON.parse(v))) {
      const split = by[cat]; if (!split) return true;
      let on = 0; for (const [id, x] of Object.entries(split)) if (id !== '=' && ids.has(id)) on += x;
      if (on !== amt) return true;
    }
  }
  return false;
}
const futureInflow = d => { const ids = new Set(budgetCards(d).map(a => a.id)); return d.txs.some(t => ids.has(t.account_id) && t.amount > 0 && t.date.slice(0, 7) > M); };

test('P6. Take back $X of what is set aside for card payments (every card\'s Ready to pay, and what Card payoff holds that no card needs): Ready to assign +X on this page and every later one, Ready to pay -X, Card payoff -X, no balance and no other category changes; funding X again is the start', () => {
  const bad = []; let n = 0, some = 0, takes = 0, beyond = 0, past = 0, lessNoCard = 0, lessFuture = 0, noCard = 0;
  for (const { d, tag } of cases) {
    const p = d.prefs.payoff_category_id; if (!p) { if (F.payoffSetAside(d, M).total || F.payoffTakeable(d, M, M).here) bad.push(`${tag}: something to take back with no payoff category`); continue; }
    n++;
    const A = F.payoffSetAside(d, M), T = F.payoffTakeable(d, M, M), c0 = cov(d), row = rowOf(d, p);
    const readySum = budgetCards(d).reduce((t, a) => t + c0[a.id].ready, 0);
    if (A.funded !== readySum || A.spare !== Math.max(0, row.available) || A.total !== A.funded + A.spare) bad.push(`${tag}: set aside ${A.total} is not Ready to pay ${readySum} + spare ${Math.max(0, row.available)}`);
    if (T.total !== A.total || T.here > A.total) bad.push(`${tag}: takeable ${T.here} of ${A.total}`);
    const nc = noCardDebt(d), fut = futureInflow(d); if (nc) noCard++;
    // All of it can be taken back, except in two kinds of budget (each diagnosed in the report):
    if (T.here !== A.total) { if (nc) lessNoCard++; else if (fut) lessFuture++; else bad.push(`${tag}: only ${T.here} of ${A.total} can be taken back`); }
    if (!T.here) continue;
    some++;
    const s0 = seenAll(d), r0 = [M, N, N2].map(m => rta(d, m)), tiles = F.statusTiles(d, M).payoffDebt?.amount || 0;
    for (const x of [...new Set([1, T.here >> 1, T.here])].filter(x => x > 0)) {
      takes++;
      const sh = F.payoffShift(d, M, -x, M), a = assignCat(d, p, sh.assigned - row.assigned, M), c1 = cov(a), ra = rowOf(a, p);
      if (sh.delta !== -x) { bad.push(`${tag} take ${x}: delta ${sh.delta}`); continue; }
      if (x > A.inPayoff) beyond++;
      if (sh.assigned < row.assigned - x) past++;
      [M, N, N2].forEach((m, i) => { if (rta(a, m) - r0[i] !== x) bad.push(`${tag} take ${x}: Ready to assign on ${m} rose ${rta(a, m) - r0[i]}`); });
      if (sh.rtaAfter !== rta(a)) bad.push(`${tag} take ${x}: the sheet says Ready to assign becomes ${sh.rtaAfter}`);
      if (row.available - ra.available !== x) bad.push(`${tag} take ${x}: Card payoff fell ${row.available - ra.available}`);
      for (const r of rowsOf(d)) if (r.id !== p && rowOf(a, r.id).available !== r.available) bad.push(`${tag} take ${x}: ${r.id} changed`);
      let fell = 0;
      for (const id of Object.keys(c0)) {
        if (c1[id].debt !== c0[id].debt) bad.push(`${tag} take ${x}: ${id}'s balance changed`);
        if (c1[id].ready > c0[id].ready) bad.push(`${tag} take ${x}: ${id}'s Ready to pay rose`);
        if (c1[id].ready + c1[id].uncovered !== c1[id].debt) bad.push(`${tag} take ${x}: ${id} does not add up`);
        fell += c0[id].ready - c1[id].ready;
        const said = sh.cards.find(z => z.id === id);
        if (said ? said.before !== c0[id].ready || said.after !== c1[id].ready : c0[id].ready !== c1[id].ready) bad.push(`${tag} take ${x}: ${id} is not what the sheet says`);
      }
      const A1 = F.payoffSetAside(a, M);
      if (A.total - A1.total !== x || fell + (A.spare - A1.spare) !== x) bad.push(`${tag} take ${x}: set aside ${A.total} -> ${A1.total}, Ready to pay fell ${fell}`);
      // What was taken shows as card debt to fund: the category's shortfall, which is the On cards tile's "+ $X to fund".
      const short0 = Math.max(0, -row.available), short1 = Math.max(0, -ra.available);
      if ((F.statusTiles(a, M).payoffDebt?.amount || 0) !== short1 || short1 - short0 !== x - Math.min(x, A.spare) || tiles !== short0) bad.push(`${tag} take ${x}: to fund ${short0} -> ${F.statusTiles(a, M).payoffDebt?.amount}`);
      // Funding it again (the Fund's own amount) is the start, on every page.
      const back = assignCat(a, p, F.payoffAssignFor(a, M, x), M);
      if (seenAll(back) !== s0) bad.push(`${tag} take ${x} then fund ${x}: not the start`);
    }
  }
  console.log(`# P6: ${n} budgets with a payoff category, ${some} with something to take back, ${takes} take-backs (${beyond} beyond Card payoff's own money, ${past} written past a payment); not all of it offered in ${lessNoCard} of the ${noCard} budgets where Card payoff holds a shortfall that is no budget card's, and in ${lessFuture} with a payment dated after this month`);
  assert.ok(n >= 1900 && some >= 1500 && takes >= 4000 && beyond >= 2000 && past >= 50, `${n} budgets, ${some} with something to take, ${takes} take-backs, ${beyond} beyond Card payoff's own money, ${past} written past a payment`);
  assert.ok(lessNoCard + lessFuture <= n / 40, `take-back limited in ${lessNoCard} + ${lessFuture} of ${n}`);
  fail(bad);
});

test('P6. Fund $X into Card payoff on this month\'s page (payoffAssignFor): Ready to assign -X on this page and every later one, Card payoff +X, the cards\' Ready to pay up by X in all, no balance and no other category changes', () => {
  const bad = []; let n = 0, funds = 0, absorbs = 0, searched = 0;
  for (const { d, tag } of cases) {
    const p = d.prefs.payoff_category_id; if (!p) continue;
    const row = rowOf(d, p), deficit = Math.max(0, -row.available); if (!deficit) continue;
    n++;
    const c0 = cov(d), r0 = [M, N, N2].map(m => rta(d, m)), absorb = F.payoffAbsorb(d, M); if (absorb) absorbs++;
    for (const x of [...new Set([1, deficit >> 1, deficit])].filter(x => x > 0)) {
      funds++;
      const y = F.payoffAssignFor(d, M, x), a = assignCat(d, p, y, M), c1 = cov(a);
      // What is written: x, plus what only re-labels a payment already made beyond the set-aside money (payoffAbsorb;
      // in a few budgets more, found by payoffAssignFor's search: a payment that paid off balance taken back earlier).
      if (y < x) bad.push(`${tag} fund ${x}: writes ${y}`); else if (y !== absorb + x) searched++;
      [M, N, N2].forEach((m, i) => { if (r0[i] - rta(a, m) !== x) bad.push(`${tag} fund ${x}: Ready to assign on ${m} fell ${r0[i] - rta(a, m)}`); });
      if (rowOf(a, p).available - row.available !== x) bad.push(`${tag} fund ${x}: Card payoff rose ${rowOf(a, p).available - row.available}`);
      for (const r of rowsOf(d)) if (r.id !== p && rowOf(a, r.id).available !== r.available) bad.push(`${tag} fund ${x}: ${r.id} changed`);
      let rose = 0;
      for (const id of Object.keys(c0)) { if (c1[id].debt !== c0[id].debt) bad.push(`${tag} fund ${x}: ${id}'s balance changed`); rose += c1[id].ready - c0[id].ready; }
      if (rose > x || rose < 0) bad.push(`${tag} fund ${x}: Ready to pay rose ${rose}`);
    }
  }
  console.log(`# P6: ${n} budgets with card debt to fund, ${funds} Funds, ${absorbs} budgets where a payment beyond the set-aside money is re-labelled first, ${searched} Funds whose write was found by search`);
  assert.ok(n >= 1200 && funds >= 3000 && absorbs >= 150, `${n} budgets, ${funds} funds, ${absorbs} with absorb`);
  fail(bad);
});

// ---- Hand cases: Demo Checking $1,000.00, Visa Demo with a $500.00 starting balance filed in Card payoff ----
// Shown as Ready to assign / Groceries / Card payoff / Visa Demo's Ready to pay (cents). Rolling off unless said.
const hAccounts = [{ id: 'chk', name: 'Demo Checking', type: 'checking', on_budget: 1, sort: 0 }, { id: 'visa', name: 'Visa Demo', type: 'credit', on_budget: 1, sort: 1 }, { id: 'store', name: 'Store card', type: 'credit', on_budget: 1, sort: 2 }];
const hGroups = [{ id: 'g', name: 'Everyday', sort: 0 }, { id: 'd', name: 'Debt', sort: 1 }];
const hCats = [['groc', 'Groceries', 'g'], ['fun', 'Hobbies', 'g'], ['gas', 'Fuel', 'g'], ['pay', 'Card payoff', 'd']].map(([id, name, group_id], i) => ({ id, group_id, name, sort: i, target: 0, note: '' }));
let hn = 0;
const htx = (acct, cents, date, cat, extra = {}) => ({ id: 'h' + (++hn), account_id: acct, amount: cents, date, category_id: cat, payee: 'Demo Shop', created_at: ++hn, ...extra });
const hpay = (card, cents, date) => { const id = 'hp' + (++hn); return [htx('chk', -cents, date, null, { transfer_id: id, payee: 'Transfer' }), htx(card, cents, date, null, { transfer_id: id, payee: 'Transfer' })]; };
const hand = (txs = [], months = [], prefs = {}) => ({ accounts: hAccounts, groups: hGroups, categories: hCats, months, scheduled: [], rules: [],
  txs: [htx('chk', 100000, P1 + '-01', null, { payee: 'Starting balance' }), htx('visa', -50000, P1 + '-02', 'pay', { payee: 'Starting balance' }), ...txs],
  prefs: { payoff_category_id: 'pay', roll_card_overspending: '0', ...prefs } });
const shows = (d, m = M) => `${rta(d, m)} / ${rowOf(d, 'groc', m).available} / ${rowOf(d, 'pay', m).available} / ${cov(d, m).visa.ready}`;
const is = (d, want, what, m = M) => assert.ok(shows(d, m) === want, `${what}: ${shows(d, m)}, expected ${want}`);

test('hand: the reference numbers. A funded purchase is set aside for the card and a payment uses it; an unfunded purchase that is paid leaves its category overspent until money is added, and never touches Card payoff', () => {
  // Assign $100.00 to Groceries, buy $100.00 on Visa Demo: 900 / 0 / -500 / 100. Then pay $100.00: 900 / 0 / -500 / 0.
  const buy = hand([htx('visa', -10000, M + '-03', 'groc')], [asg('groc', M, 10000)]);
  is(buy, '90000 / 0 / -50000 / 10000', 'funded purchase');
  const paid = withTx(buy, ...hpay('visa', 10000, M + '-10'));
  is(paid, '90000 / 0 / -50000 / 0', 'then paid');
  assert.ok(rowOf(paid, 'pay').paid_down === 0 && cov(paid).visa.debt === 50000, 'the payment paid the purchase, none of the debt held in Card payoff');
  // Buy $100.00 with nothing assigned, pay $100.00: 1,000 / -100 / -500 / 0. Then Add $100.00 to Groceries: 900 / 0 / -500 / 0.
  const hole = hand([htx('visa', -10000, M + '-03', 'groc'), ...hpay('visa', 10000, M + '-10')]);
  is(hole, '100000 / -10000 / -50000 / 0', 'unfunded purchase, paid');
  is(assignCat(hole, 'groc', 10000, M), '90000 / 0 / -50000 / 0', 'then $100.00 added to Groceries');
  // The same page whichever came first, the money or the payment, and on next month's page.
  is(withTx(hand([htx('visa', -10000, M + '-03', 'groc')]), ...hpay('visa', 10000, M + '-10')), '100000 / -10000 / -50000 / 0', 'entered in another order');
  is(assignCat(hole, 'groc', 10000, M), '90000 / 0 / -50000 / 0', 'next month', N);
  // The owner's rule: Groceries has $200.00, the card is used for $100.00: Groceries $100.00, Ready to pay $100.00.
  const rule = hand([htx('visa', -10000, M + '-03', 'groc')], [asg('groc', M, 20000)]);
  is(rule, '80000 / 10000 / -50000 / 10000', 'the rule');
});

test('hand: a payment pays the card\'s purchases oldest first, so a later purchase its category paid for keeps its Ready to pay; only what is beyond the purchases pays debt held in Card payoff', () => {
  // $100.00 of Groceries with nothing assigned (the 3rd), paid $100.00 (the 10th), then $50.00 of Hobbies that Hobbies paid for (the 12th).
  const d = hand([htx('visa', -10000, M + '-03', 'groc'), ...hpay('visa', 10000, M + '-10'), htx('visa', -5000, M + '-12', 'fun')], [asg('fun', M, 5000)]);
  is(d, '95000 / -10000 / -50000 / 5000', 'the later purchase is Ready to pay');
  const c = cov(d).visa;
  assert.ok(c.debt === 55000 && c.overspent === 0 && c.rolled === 50000 && c.uncovered === 50000, `Groceries' purchase is paid: nothing of it is shown on the card (${c.overspent} overspent, ${c.rolled} in Card payoff)`);
  // Paying exactly that Ready to pay changes nothing but the card.
  is(withTx(d, ...hpay('visa', 5000, M + '-20')), '95000 / -10000 / -50000 / 0', 'paid exactly its Ready to pay');
  // $300.00 paid where $100.00 was owed in purchases: $200.00 pays the debt in Card payoff, out of Ready to assign.
  const over = hand([htx('visa', -10000, M + '-03', 'groc'), ...hpay('visa', 30000, M + '-10')], [asg('groc', M, 10000)]);
  is(over, '70000 / 0 / -30000 / 0', 'paid beyond the purchases');
  assert.ok(rowOf(over, 'pay').paid_down === 20000 && F.payoffAbsorb(over, M) === 20000, 'paid down $200.00');
  // With $200.00 set aside in Card payoff last month, the same payment uses that instead: the same Ready to assign.
  is(hand([htx('visa', -10000, M + '-03', 'groc'), ...hpay('visa', 30000, M + '-10')], [asg('groc', M, 10000), asg('pay', P1, 20000)]), '70000 / 0 / -30000 / 0', 'from money set aside');
  // A refund with a category pays that category's purchase first: Hobbies' purchase is refunded, Groceries' is still owed.
  const ref = hand([htx('visa', -10000, M + '-03', 'groc'), htx('visa', -10000, M + '-04', 'fun'), htx('visa', 10000, M + '-09', 'fun')], [asg('fun', M, 10000)]);
  is(ref, '90000 / -10000 / -50000 / 0', 'refund to Hobbies');
  assert.ok(cov(ref).visa.overspent === 10000 && rowOf(ref, 'fun').available === 10000, 'Groceries\' $100.00 is still on the card, overspent');
});

test('hand: Take back. Groceries had $200.00, $100.00 went on Visa Demo: taking the $100.00 Ready to pay back raises Ready to assign $100.00, leaves the balance and Groceries alone, and shows in Card payoff as card debt to fund', () => {
  const d = hand([htx('visa', -10000, M + '-03', 'groc')], [asg('groc', M, 20000)]);
  is(d, '80000 / 10000 / -50000 / 10000', 'before');
  const A = F.payoffSetAside(d, M);
  assert.ok(A.total === 10000 && A.inPayoff === 0 && F.payoffTakeable(d, M, M).here === 10000, 'all $100.00 can be taken back, none of it Card payoff\'s own money');
  const sh = F.payoffShift(d, M, -10000, M);
  assert.ok(sh.delta === -10000 && sh.assigned === -10000 && sh.rtaAfter === 90000 && F.payoffShiftLine(sh) === "Visa Demo's Ready to pay drops to $0.00.", `the sheet: ${JSON.stringify([sh.delta, sh.assigned, sh.rtaAfter])} ${F.payoffShiftLine(sh)}`);
  const a = assignCat(d, 'pay', sh.assigned, M);
  is(a, '90000 / 10000 / -60000 / 0', 'after');
  is(a, '90000 / 10000 / -60000 / 0', 'next month', N);
  assert.ok(cov(a).visa.debt === 60000 && cov(d).visa.debt === 60000, 'the balance is $600.00 before and after');
  assert.ok(cov(a).visa.back === 10000 && cov(a).visa.uncovered === 60000, 'the $100.00 is part of what the budget does not cover');
  assert.ok(F.statusTiles(a, M).payoffDebt.amount === 60000 && F.statusTiles(d, M).payoffDebt.amount === 50000, 'On cards: + $600.00 to fund, was $500.00');
  assert.ok(F.payoffSetAside(a, M).total === 0 && F.payoffTakeable(a, M, M).here === 0, 'nothing left to take back');
  // Half of it; then funding $50.00 again is where it started.
  const half = assignCat(d, 'pay', F.payoffShift(d, M, -5000, M).assigned, M);
  is(half, '85000 / 10000 / -55000 / 5000', 'half taken back');
  is(assignCat(half, 'pay', F.payoffAssignFor(half, M, 5000), M), '80000 / 10000 / -50000 / 10000', 'funded again');
  // Paying the card $100.00 after all of it was taken back: the purchase is paid, the taken-back $100.00 with it,
  // out of Ready to assign (like any payment beyond what is set aside). 900 - 100 = 800, Card payoff back to -500.
  is(withTx(a, ...hpay('visa', 10000, M + '-20')), '80000 / 10000 / -50000 / 0', 'paid after the take-back');
  // With money in Card payoff too ($80.00 assigned, all behind Visa Demo): $180.00 set aside, all of it comes back.
  const both = assignCat(d, 'pay', 8000, M);
  is(both, '72000 / 10000 / -42000 / 18000', 'with $80.00 funded');
  assert.ok(F.payoffSetAside(both, M).total === 18000 && F.payoffSetAside(both, M).inPayoff === 8000 && F.payoffTakeable(both, M, M).here === 18000, 'all $180.00');
  const sb = F.payoffShift(both, M, -18000, M);
  is(assignCat(both, 'pay', sb.assigned - 8000, M), '90000 / 10000 / -60000 / 0', 'all taken back');
});

test('hand: two cards. Taking back comes off the card funded last first; no balance changes; a purchase made after it is set aside again as usual', () => {
  // Visa Demo: $100.00 of Groceries, paid for. Store card: $60.00 of Hobbies, paid for. Nothing in Card payoff but Visa Demo's $500.00.
  const d = hand([htx('visa', -10000, M + '-03', 'groc'), htx('store', -6000, M + '-04', 'fun')], [asg('groc', M, 10000), asg('fun', M, 6000)]);
  const r = x => `${cov(x).visa.ready} + ${cov(x).store.ready}`;
  assert.ok(rta(d) === 84000 && r(d) === '10000 + 6000' && F.payoffSetAside(d, M).total === 16000, `before: ${rta(d)}, ${r(d)}`);
  const a = assignCat(d, 'pay', F.payoffShift(d, M, -7000, M).assigned, M);
  assert.ok(rta(a) === 91000 && cov(a).visa.ready + cov(a).store.ready === 9000 && rowOf(a, 'pay').available === -57000, `after $70.00: ${rta(a)}, ${r(a)}, Card payoff ${rowOf(a, 'pay').available}`);
  assert.ok(cov(a).visa.debt === 60000 && cov(a).store.debt === 6000, 'balances as they were');
  // A new funded purchase after the take-back: Ready to assign unchanged, Ready to pay up by it.
  const b = withTx(assignCat(a, 'gas', 2500, M), htx('store', -2500, M + '-15', 'gas'));
  assert.ok(rta(b) === 91000 - 2500 && cov(b).visa.ready + cov(b).store.ready === 11500 && cov(b).store.ready - cov(a).store.ready === 2500, `a purchase after: ${rta(b)}, ${r(b)}`);
});
