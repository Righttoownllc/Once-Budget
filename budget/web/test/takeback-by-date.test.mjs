// Money taken back to Ready to assign comes off the cards by purchase date (budget.js coverageAll, takenBackByDate).
// "Take back to Ready to assign" is ONE amount for all cards (payoffHeld's takenBack). Which cards show it (each
// card's `back`, inside its `rolled`) used to follow the funding order: the card funded last gave it up first. Now,
// over all the cards at once, the OLDEST purchases that still have money set aside give it up first and the newest
// keep theirs, so what a category pays for after a take-back is Ready to pay on the card that purchase was on.
// Which of a card's purchases still have money: for this, and only for this, a payment to a card counts against
// that card's NEWEST purchases first, among those dated on or before the payment (every category figure keeps the
// walk's oldest-first attribution). So what a card shows, its newest purchases' money, is what paying it uses up:
// paying a card what it shows leaves every other card's figure alone.
// Same day: the purchase entered first (created_at, as the walk in payoffHeld orders a day), then by card id.
// A purchase dated later (this month or a later one) is simply a newer purchase. Nothing reads today's date.
// No total changes: Ready to assign, every category, takenBack, paidDown and the cards' sums are as before; only
// the split between cards differs, and only while a take-back is outstanding.
// "Before" is the source at 4add68a (v1.75.11), by git archive. Fictional data only.
// Run from budget/web:  node --no-warnings --test test/takeback-by-date.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { B, F, M, P1, P2, N, N2, T0, gen, fundWith, takeBack, addPay, payRow, rta, sumAsg, setAsg, asg, rng, Views, show, unmount, text, root } from './qa-payfund-lib.mjs';

// ---- v1.75.11 beside it ----------------------------------------------------------------------------------------
const { execSync } = await import('node:child_process');
const fs = await import('node:fs'), os = await import('node:os'), path = await import('node:path');
let B1 = null, F1 = null, noBase = false;
try {
  const web = path.dirname(path.dirname(new URL(import.meta.url).pathname));
  const top = execSync('git rev-parse --show-toplevel', { cwd: web, encoding: 'utf8' }).trim();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tb-date-base-'));
  process.on('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });
  execSync(`git archive 4add68a budget/web/src | tar -x -C "${dir}"`, { cwd: top, stdio: 'pipe', shell: '/bin/bash' });
  fs.symlinkSync(fs.realpathSync(path.join(web, 'node_modules')), path.join(dir, 'budget/web/node_modules'));
  B1 = await import(path.join(dir, 'budget/web/src/budget.js'));
  F1 = await import(path.join(dir, 'budget/web/src/features.js'));
} catch (e) { noBase = 'no copy of v1.75.11 (git archive 4add68a): ' + String(e.message).split('\n')[0]; }

// ---- A small budget, written by hand -----------------------------------------------------------------------------
const ACCOUNTS = [
  { id: 'chk', name: 'Demo Checking', type: 'checking', on_budget: 1, sort: 0 },
  { id: 'visa', name: 'Visa Demo', type: 'credit', on_budget: 1, sort: 1 },
  { id: 'gold', name: 'Gold Demo', type: 'credit', on_budget: 1, sort: 2 },
  { id: 'store', name: 'Store card', type: 'credit', on_budget: 1, sort: 3 },
];
const GROUPS = [{ id: 'g', name: 'Everyday', sort: 0 }, { id: 'd', name: 'Debt', sort: 1 }];
const CATS = [['groc', 'Groceries', 'g'], ['gas', 'Fuel', 'g'], ['misc', 'Misc', 'g'], ['pay', 'Card payoff', 'd']].map(([id, name, group_id], i) => ({ id, group_id, name, sort: i, target: 0, note: '' }));
let seq = 0;
/** A transaction; `at` is when it was entered (created_at), by default in the order written. */
const tx = (acct, amount, date, cat, extra = {}) => ({ id: 't' + (++seq), account_id: acct, amount, date, category_id: cat, payee: 'Demo Shop', created_at: 1000 + seq, deleted: 0, ...extra });
/** A budget: the paycheck, the given transactions, and each category purchase paid for by its category in its month. */
function budget(txs, { prefs = {}, fund = true, months = [] } = {}) {
  const all = [tx('chk', 2000000, P2 + '-01', null, { payee: 'Paycheck' }), ...txs];
  const by = {};
  if (fund) for (const t of txs) if (t.amount < 0 && t.category_id && t.category_id !== 'pay') { const m = t.date.slice(0, 7) > M ? M : t.date.slice(0, 7), k = t.category_id + '|' + m; by[k] = (by[k] || 0) - t.amount; }
  return { accounts: ACCOUNTS, groups: GROUPS, categories: CATS, scheduled: [], rules: [],
    months: [...Object.entries(by).map(([k, a]) => asg(k.split('|')[0], k.split('|')[1], a)), ...months],
    txs: all, prefs: { payoff_category_id: 'pay', roll_card_overspending: '0', ...prefs } };
}
const cov = (d, m = M, Bx = B) => Bx.coverageAll(d, m);
/** "gold 4100/0, store 0/0, visa 0/42000": each card's Ready to pay / taken-back part, in cents. */
const split = (d, m = M, Bx = B) => { const c = cov(d, m, Bx); return Object.keys(c).sort().map(k => `${k} ${c[k].ready}/${c[k].back || 0}`).join(', '); };
const take = (d, x) => { const t = takeBack(F, d, x); assert.equal(t.took, x, 'took ' + x); return t.d; };
const shuffled = (a, r) => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const reordered = (d, seed) => { const r = rng(seed); return { ...d, txs: shuffled(d.txs, r), months: shuffled(d.months, r) }; };

// Everything that is a total, or a per-card figure the split can't move (no `back`, `rolled`, `ready` per card).
const ALLM = [P2, P1, M, N, N2];
function totals(Bx, Fx, d) {
  const out = [];
  for (const m of ALLM) {
    const v = Bx.monthView(d, m);
    out.push(m, v.ready_to_assign, v.rta_raw, v.cash ?? 0, v.assigned_future ?? 0, v.held_for_next ?? 0, v.borrowed_from_next ?? 0);
    for (const g of v.groups) for (const r of g.rows) out.push(r.assigned, r.activity, r.available, r.paid_down || 0);
    const c = Bx.coverageAll(d, m);
    let rdy = 0, unc = 0, rolled = 0, from = 0, back = 0;
    for (const k of Object.keys(c).sort()) { rdy += c[k].ready; unc += c[k].uncovered; rolled += c[k].rolled; from += c[k].fromPayoff || 0; back += c[k].back || 0; out.push(k, c[k].debt, c[k].uncategorized, c[k].overspent, c[k].ready + c[k].uncovered); }
    out.push('S', rdy, unc, rolled, from, back);
    const h = Bx.payoffHeld(d, m); out.push(h.paidDown, h.takenBack);
    for (const k of Object.keys(h.byCard || {}).sort()) out.push(h.byCard[k].held || 0, h.byCard[k].uncat || 0, h.byCard[k].owing || 0);
  }
  if (d.prefs.payoff_category_id) {
    for (const m of [P1, M, N]) { const s = Fx.payoffSetAside(d, m), t = Fx.payoffTakeable(d, m, M); out.push('T', s.total, s.funded, s.spare, s.inPayoff, t.total, t.here, t.earlier, t.at || '-'); }
    const mm = Fx.payoffMatched(d, M);
    out.push(Fx.payoffAbsorb(d, M), mm.assigned, mm.matched, mm.counts, Fx.payoffBorrowed(d, M));
  }
  const T = Fx.statusTiles(d, M);
  out.push('ST', T.cash ?? 0, T.card ?? 0, T.payoffDebt ? T.payoffDebt.amount : 0);
  return out.join(',');
}
const whole = (Bx, d, m) => { const c = Bx.coverageAll(d, m); return Object.keys(c).sort().map(k => k + ':' + ['debt', 'uncovered', 'ready', 'uncategorized', 'overspent', 'rolled', 'fromPayoff', 'back'].map(f => c[k][f] ?? '-').join('/')).join(' '); };
/** Requirements on one budget: totals as v1.75.11's, per-card bounds, nothing at all different without a take-back. '' when all hold. */
function broken(d) {
  const a = totals(B, F, d), b = totals(B1, F1, d);
  if (a !== b) { const aa = a.split(','), bb = b.split(','), i = aa.findIndex((v, j) => v !== bb[j]); return `a total differs: field ${i}, ${aa[i]} was ${bb[i]} (${aa.slice(Math.max(0, i - 4), i + 1).join(',')})`; }
  for (const m of ALLM) {
    const tb = B.payoffHeld(d, m).takenBack, c = B.coverageAll(d, m);
    if (!tb && whole(B, d, m) !== whole(B1, d, m)) return `${m}: differs with nothing taken back`;
    for (const [k, x] of Object.entries(c)) {
      const bk = x.back || 0;
      if (bk < 0 || x.ready < 0 || x.uncovered < 0 || x.ready + x.uncovered !== x.debt || bk > x.rolled) return `${m} ${k}: bounds (ready ${x.ready}, uncovered ${x.uncovered}, debt ${x.debt}, back ${bk}, rolled ${x.rolled})`;
      // back is at most the card's unpaid purchases their categories paid for: its balance less what is
      // uncategorized, overspent, or debt held in Card payoff (the rest of `rolled`).
      if (bk > x.debt - Math.min(x.debt, x.uncategorized + x.overspent) - (x.rolled - bk)) return `${m} ${k}: back ${bk} is more than its paid-for purchases`;
    }
  }
  return '';
}

// ---- 1. The reported case -------------------------------------------------------------------------------------
// Visa Demo: $300.00 Groceries and $120.00 Fuel, paid for by their categories. Gold Demo: a $900.00 starting balance
// held in Card payoff. All $420.00 is taken back, Gold Demo is paid $200.00 instead, then $41.00 is spent on Gold
// Demo and Misc pays for it.
function reported() {
  let d = budget([tx('gold', -90000, P2 + '-02', 'pay', { payee: 'Starting balance' }), tx('visa', -30000, M + '-03', 'groc'), tx('visa', -12000, M + '-05', 'gas')]);
  const steps = [d];
  steps.push(d = take(d, 42000));
  steps.push(d = addPay(d, 'gold', 20000, M + '-10'));
  d = { ...d, txs: [...d.txs, tx('gold', -4100, M + '-12', 'misc', { created_at: 9e6 })] };
  steps.push(d = setAsg(d, 'misc', M, 4100));
  return steps;
}
test('the reported case: purchases on Visa Demo, all of it taken back, Gold Demo paid instead, then $41.00 on Gold Demo that Misc pays for: the $41.00 Ready to pay is on Gold Demo', { skip: noBase }, () => {
  const [d0, d1, d2, d3] = reported();
  assert.equal(split(d0), 'gold 0/0, store 0/0, visa 42000/0');
  assert.equal(split(d1), 'gold 0/0, store 0/0, visa 0/42000');
  assert.equal(split(d2), 'gold 0/0, store 0/0, visa 0/42000');
  assert.equal(B.payoffHeld(d3, M).takenBack, 42000);
  // Before: Gold Demo, funded last in the plan's order (the larger balance), gave up its $41.00 and Visa Demo showed it.
  assert.equal(split(d3, M, B1), 'gold 0/4100, store 0/0, visa 4100/37900');
  // Now: the $420.00 comes off Visa Demo's purchases of the 3rd and the 5th; the purchase of the 12th keeps its money.
  assert.equal(split(d3), 'gold 4100/0, store 0/0, visa 0/42000');
  assert.equal(cov(d3).gold.uncovered, 70000);   // what is left of the starting balance, held in Card payoff
  for (const d of [d0, d1, d2, d3]) assert.equal(broken(d), '');
  // Paying Gold Demo the $41.00 it shows leaves nothing set aside, on either card.
  assert.equal(split(addPay(d3, 'gold', 4100, T0)), 'gold 0/0, store 0/0, visa 0/42000');
});
test('the reported case on screen: the line says what the take-back comes off; Gold Demo lists Misc; Visa Demo has nothing ready', async () => {
  const d = reported()[3];
  await show(Views.Accounts, d);
  const t = text(root);
  await unmount();
  assert.match(t, /\$420\.00 was taken back to Ready to assign and isn't refilled yet\. It's one amount for all your cards: it comes off the oldest purchases that still have money set aside, whichever card they are on, so your newest purchases keep their money\./);
  assert.match(t, /Ready to pay ?\$41\.00/);
  assert.match(t, /Gold Demo ?▴ ?\$41\.00 of \$741\.00 covered · \$700\.00 not yet/);
  assert.match(t, /Where the \$41\.00 comes from ?Misc ?· this month's purchases ?\$41\.00/);
  assert.doesNotMatch(t, /What's left after the take-back/);
  await show(Views.AccountDetail, d, { id: 'visa' });
  const v = text(root);
  await unmount();
  assert.match(v, /\$420\.00 not covered by the budget\. \$420\.00 isn't set aside because money for card payments was taken back to Ready to assign \(one amount for all your cards\): fund it on the Budget tab\./);
});

// ---- 2. Oldest first across three cards, in both branches -----------------------------------------------------------
// Visa Demo $100.00 (10th of last month), Gold Demo $80.00 (20th of last month), Store card $60.00 (the 2nd), Visa
// Demo $50.00 (the 4th): $290.00 Ready to pay.
const THREE = () => [tx('visa', -10000, P1 + '-10', 'groc'), tx('gold', -8000, P1 + '-20', 'gas'), tx('store', -6000, M + '-02', 'misc'), tx('visa', -5000, M + '-04', 'gas')];
test('oldest first across three cards (no debt held in Card payoff): $120.00 taken back is Visa Demo\'s oldest $100.00 and $20.00 of Gold Demo\'s; $200.00 is those two purchases and $20.00 of Store card\'s', { skip: noBase }, () => {
  const d = budget(THREE());
  assert.equal(split(d), 'gold 8000/0, store 6000/0, visa 15000/0');
  const a = take(d, 12000);
  assert.equal(split(a), 'gold 6000/2000, store 6000/0, visa 5000/10000');
  const b = take(a, 8000);   // $200.00 in all: cuts through Store card's $60.00
  assert.equal(B.payoffHeld(b, M).takenBack, 20000);
  assert.equal(split(b), 'gold 0/8000, store 4000/2000, visa 5000/10000');
  const c = take(b, 9000);   // all of it
  assert.equal(split(c), 'gold 0/8000, store 0/6000, visa 0/15000');
  // Putting $50.00 back gives it to the newest purchases that had given up: Visa Demo's of the 4th.
  assert.equal(split(fundWith(F, c, 5000)), 'gold 0/8000, store 0/6000, visa 5000/10000');
  for (const x of [d, a, b, c]) assert.equal(broken(x), '');
});
test('oldest first across three cards with debt held in Card payoff (a starting balance on Store card): the same purchases give up, the held debt stays apart', { skip: noBase }, () => {
  const d = budget([tx('store', -40000, P2 + '-02', 'pay', { payee: 'Starting balance' }), ...THREE()]);
  assert.equal(split(d), 'gold 8000/0, store 6000/0, visa 15000/0');
  const a = take(d, 12000);
  assert.equal(split(a), 'gold 6000/2000, store 6000/0, visa 5000/10000');
  assert.equal(cov(a).store.rolled, 40000);
  const b = take(a, 8000);
  assert.equal(split(b), 'gold 0/8000, store 4000/2000, visa 5000/10000');
  assert.equal(cov(b).store.rolled, 42000);
  // The plan's order no longer decides it: avalanche, with any rates, gives the same split.
  for (const plan of [{ 'debt:strategy': 'avalanche', 'debt:visa': JSON.stringify({ apr: 29 }) }, { 'debt:strategy': 'avalanche', 'debt:gold': JSON.stringify({ apr: 29, min: 2500 }) }, { roll_fund_by_plan: '0', roll_fund_order: JSON.stringify(['store', 'gold', 'visa']) }, { roll_fund_by_plan: '0', roll_fund_order: JSON.stringify(['visa']) }]) {
    assert.equal(split({ ...b, prefs: { ...b.prefs, ...plan } }), 'gold 0/8000, store 4000/2000, visa 5000/10000', JSON.stringify(plan));
  }
  for (const x of [d, a, b]) assert.equal(broken(x), '');
});

// ---- 3. Ties ------------------------------------------------------------------------------------------------------------
test('same day: the purchase entered first gives up first; entered at the same moment, by card id; the order the rows arrive in changes nothing', () => {
  const day = M + '-06';
  // Entered: Store card's, then Visa Demo's, then Gold Demo's.
  const d = budget([tx('gold', -5000, day, 'groc', { created_at: 3000 }), tx('visa', -5000, day, 'gas', { created_at: 2000 }), tx('store', -5000, day, 'misc', { created_at: 1500 })]);
  assert.equal(split(take(d, 5000)), 'gold 5000/0, store 0/5000, visa 5000/0');
  assert.equal(split(take(d, 7500)), 'gold 5000/0, store 0/5000, visa 2500/2500');
  assert.equal(split(take(d, 12000)), 'gold 3000/2000, store 0/5000, visa 0/5000');
  // No entry time at all (old rows) or the same one: gold before store before visa.
  for (const at of [undefined, 0, 4000]) {
    const e = budget([tx('visa', -5000, day, 'gas', { created_at: at }), tx('store', -5000, day, 'misc', { created_at: at }), tx('gold', -5000, day, 'groc', { created_at: at })]);
    const s = take(e, 7500);
    assert.equal(split(s), 'gold 0/5000, store 2500/2500, visa 5000/0', 'created_at ' + at);
    for (let i = 1; i <= 6; i++) assert.equal(split(reordered(s, i)), 'gold 0/5000, store 2500/2500, visa 5000/0', 'rows reordered');
  }
  // A date decides before an entry time: entered last but dated earlier gives up first.
  const f = budget([tx('visa', -5000, M + '-07', 'gas', { created_at: 100 }), tx('gold', -5000, M + '-06', 'groc', { created_at: 9000 })]);
  assert.equal(split(take(f, 5000)), 'gold 0/5000, store 0/0, visa 5000/0');
});

// ---- 4. Payments: against the card's newest purchases, so paying a card what it shows moves no other card --------------
// Visa Demo: $100.00 two months ago and $41.00 on the 5th. Gold Demo: $50.00 last month. $100.00 taken back: it is
// Visa Demo's oldest purchase. Visa Demo shows $41.00, Gold Demo $50.00.
const AB = () => [tx('visa', -10000, P2 + '-10', 'groc'), tx('gold', -5000, P1 + '-15', 'gas'), tx('visa', -4100, M + '-05', 'misc')];
for (const [name, extra] of [['no debt held in Card payoff', []], ['debt held in Card payoff (a starting balance on Store card)', [tx('store', -40000, P2 + '-02', 'pay', { payee: 'Starting balance' })]]]) {
  test(`pay a card what it shows (${name}): Visa Demo shows $41.00 and Gold Demo $50.00; paying Visa Demo $41.00 leaves it $0.00 and Gold Demo $50.00; paying it $20.00 leaves $21.00; paying Gold Demo $50.00 leaves Visa Demo $41.00`, { skip: noBase }, () => {
    const d = take(budget([...extra, ...AB()]), 10000);
    assert.equal(split(d), 'gold 5000/0, store 0/0, visa 4100/10000');
    // The payment counts against the purchase of the 5th, the one that still had its money. (Counted against the
    // oldest, as the walk pays, what's left would be $59.00 from two months ago, $50.00 and $41.00: the oldest
    // $100.00 of that takes $41.00 of Gold Demo's, and Visa Demo would still show $41.00, Gold Demo $9.00.)
    const paid = addPay(d, 'visa', 4100, T0);
    assert.equal(split(paid), 'gold 5000/0, store 0/0, visa 0/10000');
    assert.equal(split(addPay(d, 'visa', 2000, T0)), 'gold 5000/0, store 0/0, visa 2100/10000');
    assert.equal(split(addPay(d, 'gold', 5000, T0)), 'gold 0/0, store 0/0, visa 4100/10000');
    assert.equal(split(addPay(paid, 'gold', 5000, T0)), 'gold 0/0, store 0/0, visa 0/10000');
    // Next month's page says the same of each.
    for (const x of [d, paid, addPay(d, 'visa', 2000, T0)]) assert.equal(split(x, N), split(x));
    for (const x of [d, paid, addPay(d, 'visa', 2000, T0), addPay(d, 'gold', 5000, T0)]) assert.equal(broken(x), '');
    // The category figures are the walk's own, oldest first, as before: the $41.00 paid the Groceries purchase.
    assert.equal(JSON.stringify(B.payoffHeld(paid, M).byCard.visa.byCat), JSON.stringify(B1.payoffHeld(paid, M).byCard.visa.byCat));
    assert.equal(B.payoffHeld(paid, M).byCard.visa.byCat.groc, 5900);
  });
  test(`pay a card MORE than it shows (${name}): the rest uses purchases that gave up, so the take-back comes off the next oldest, on Gold Demo; no rule can avoid it, the cards' total is fixed`, { skip: noBase }, () => {
    const d = take(budget([...extra, ...AB()]), 10000);
    // $91.00: $41.00 it shows and $50.00 more. Left: $50.00 of Visa Demo's oldest and Gold Demo's $50.00, and $100.00
    // is still taken back: both give up. Before the payment the cards showed $91.00 together, after it $0.00.
    const more = addPay(d, 'visa', 9100, T0);
    assert.equal(B.payoffHeld(more, M).takenBack, 10000);
    assert.equal(split(more), 'gold 0/5000, store 0/0, visa 0/5000');
    // All $141.00: the cards owe $50.00 in purchases, so $50.00 of the take-back is paid (out of Ready to assign,
    // as on v1.75.11) and $50.00 is still out: Gold Demo's.
    const all = addPay(d, 'visa', 14100, T0);
    assert.equal(B.payoffHeld(all, M).takenBack, 5000);
    assert.equal(split(all), 'gold 0/5000, store 0/0, visa 0/0');
    for (const x of [more, all]) assert.equal(broken(x), '');
  });
}
test('a payment counts against the newest purchases dated on or before it: one made before any take-back leaves the card\'s oldest purchases, which then give up first; a part payment and a refund likewise', { skip: noBase }, () => {
  // Visa Demo: $100.00 (10th of last month) and $50.00 (the 4th); Gold Demo: $80.00 (20th of last month).
  const base = budget([tx('visa', -10000, P1 + '-10', 'groc'), tx('gold', -8000, P1 + '-20', 'gas'), tx('visa', -5000, M + '-04', 'gas')]);
  // Not paid: Visa Demo's of the 10th is the oldest.
  assert.equal(split(take(base, 8000)), 'gold 8000/0, store 0/0, visa 7000/8000');
  // Visa Demo paid $100.00 on the 5th: against its purchase of the 4th, then $50.00 of the one of the 10th. $50.00
  // of that one is left, and it is the oldest of all: a take-back of $80.00 is that and $30.00 of Gold Demo's.
  const paid = addPay(base, 'visa', 10000, M + '-05');
  assert.equal(split(paid), 'gold 8000/0, store 0/0, visa 5000/0');
  assert.equal(split(take(paid, 8000)), 'gold 5000/3000, store 0/0, visa 0/5000');
  // A $30.00 Fuel refund on Gold Demo comes off its Fuel purchase (a refund's own category first, as in the walk).
  const refunded = { ...paid, txs: [...paid.txs, tx('gold', 3000, M + '-06', 'gas', { payee: 'Demo Shop refund' })] };
  assert.equal(split(refunded), 'gold 5000/0, store 0/0, visa 5000/0');
  const t = take(refunded, 6000);
  assert.equal(split(t), 'gold 4000/1000, store 0/0, visa 0/5000');
  // A refund on Visa Demo in a category it has TWO purchases of: Fuel's newest first, not the card's newest.
  const two = budget([tx('visa', -10000, P1 + '-10', 'gas'), tx('gold', -8000, P1 + '-20', 'groc'), tx('visa', -5000, M + '-04', 'misc'), tx('visa', 4000, M + '-06', 'gas', { payee: 'Demo Shop refund' })], { fund: false, months: [asg('gas', P1, 10000), asg('groc', P1, 8000), asg('misc', M, 5000)] });
  assert.equal(split(take(two, 7000)), 'gold 7000/1000, store 0/0, visa 5000/6000');
  // A part payment of $40.00: against the purchase of the 4th; the one of the 10th is whole, and the oldest.
  const part = addPay(base, 'visa', 4000, M + '-05');
  assert.equal(split(take(part, 8000)), 'gold 8000/0, store 0/0, visa 3000/8000');
  for (const x of [take(base, 8000), take(paid, 8000), t, take(two, 7000), take(part, 8000)]) assert.equal(broken(x), '');
});
test('a purchase entered later but dated before a payment counts as dated: the payment counts against it first; the order the rows arrive in changes nothing', { skip: noBase }, () => {
  // Visa Demo $100.00 (10th of last month), paid $60.00 on the 10th; Gold Demo $50.00 (20th of last month).
  const base = addPay(budget([tx('visa', -10000, P1 + '-10', 'groc'), tx('gold', -5000, P1 + '-20', 'gas')]), 'visa', 6000, M + '-10');
  assert.equal(split(take(base, 4000)), 'gold 5000/0, store 0/0, visa 0/4000');
  // Entered afterwards: $30.00 on Visa Demo dated the 5th, before the payment. The payment now counts against it
  // ($30.00) and $30.00 of the older purchase: $70.00 of that is left, the oldest of all.
  let d = { ...base, txs: [...base.txs, tx('visa', -3000, M + '-05', 'misc', { created_at: 9e6 })] };
  d = setAsg(d, 'misc', M, 3000);
  assert.equal(split(d), 'gold 5000/0, store 0/0, visa 7000/0');
  const t = take(d, 7000);
  assert.equal(split(t), 'gold 5000/0, store 0/0, visa 0/7000');
  // Dated the 12th instead, after the payment: it is untouched, and newest; the older purchase has $40.00 left.
  let e = { ...base, txs: [...base.txs, tx('visa', -3000, M + '-12', 'misc', { created_at: 9e6 })] };
  e = take(setAsg(e, 'misc', M, 3000), 7000);
  assert.equal(split(e), 'gold 2000/3000, store 0/0, visa 3000/4000');
  for (const x of [t, e]) { assert.equal(broken(x), ''); for (let i = 1; i <= 5; i++) assert.equal(split(reordered(x, i)), split(x), 'rows reordered'); }
});
test('the stated exception: a payment dated BEFORE one of the card\'s purchases cannot use that purchase\'s money, so paying such a card what it shows uses a purchase that gave up, and the take-back moves on to Gold Demo', { skip: noBase }, () => {
  // Visa Demo: $100.00 two months ago and $41.00 dated the 3rd of NEXT month. Gold Demo: $50.00 last month.
  const d = take(budget([tx('visa', -10000, P2 + '-10', 'groc'), tx('gold', -5000, P1 + '-15', 'gas'), tx('visa', -4100, N + '-03', 'misc')]), 10000);
  assert.equal(split(d), 'gold 5000/0, store 0/0, visa 4100/10000');
  // Paid $41.00 on the 28th: the only purchase dated by then is the old one, $59.00 of it is left. The oldest
  // $100.00 is that and $41.00 of Gold Demo's.
  const paid = addPay(d, 'visa', 4100, T0);
  assert.equal(split(paid), 'gold 900/4100, store 0/0, visa 4100/5900');
  assert.equal(split(paid, N), split(paid));
  // Paid on the 3rd of next month, after the purchase: its money is what the payment uses.
  const late = addPay(d, 'visa', 4100, N + '-03');
  assert.equal(split(late), 'gold 5000/0, store 0/0, visa 0/10000');
  assert.equal(split(late, N), split(late));
  for (const x of [d, paid, late]) assert.equal(broken(x), '');
});
test('a card in credit: the credit pays its next purchase as far as it goes, and only the rest of that purchase has money to give up', { skip: noBase }, () => {
  // Visa Demo $100.00 (10th of last month), paid $150.00 on the 12th: $50.00 in credit. $80.00 on the 4th: $30.00 owed.
  const d = addPay(budget([tx('visa', -10000, P1 + '-10', 'groc'), tx('gold', -5000, P1 + '-20', 'gas'), tx('visa', -8000, M + '-04', 'misc')]), 'visa', 15000, P1 + '-12');
  assert.equal(split(d), 'gold 5000/0, store 0/0, visa 3000/0');
  const t = take(d, 6000);
  assert.equal(split(t), 'gold 0/5000, store 0/0, visa 2000/1000');
  assert.equal(split(addPay(t, 'visa', 2000, T0)), 'gold 0/5000, store 0/0, visa 0/1000');
  assert.equal(broken(t), '');
});
test('an older purchase its category did not pay for: the payment pays it (oldest first, as on v1.75.11), so the card still shows its money; no other card moves', { skip: noBase }, () => {
  // Visa Demo: $50.00 Fuel last month with nothing assigned (overspent), $100.00 Groceries last month, $41.00 Misc on
  // the 5th. Gold Demo: $50.00 Misc on the 20th of last month. $100.00 taken back: Visa Demo's Groceries.
  const d0 = budget([tx('visa', -5000, P1 + '-05', 'gas'), tx('visa', -10000, P1 + '-10', 'groc'), tx('gold', -5000, P1 + '-20', 'misc'), tx('visa', -4100, M + '-05', 'misc')], { fund: false, months: [asg('groc', P1, 10000), asg('misc', P1, 5000), asg('misc', M, 4100)] });
  assert.equal(split(d0), 'gold 5000/0, store 0/0, visa 14100/0');
  const d = take(d0, 10000);
  assert.equal(split(d), 'gold 5000/0, store 0/0, visa 4100/10000');
  assert.equal(cov(d).visa.overspent, 5000);
  // $41.00 paid: it pays $41.00 of the Fuel purchase, which had no money. Visa Demo owes $9.00 of it and still has
  // $141.00 of paid-for purchases, $100.00 of them given up: it shows $41.00, as v1.75.11's total says it must.
  const paid = addPay(d, 'visa', 4100, T0);
  assert.equal(cov(paid).visa.overspent, 900);
  assert.equal(split(paid), 'gold 5000/0, store 0/0, visa 4100/10000');
  // $91.00 paid: the Fuel purchase and $41.00 more, which is the purchase of the 5th.
  assert.equal(split(addPay(d, 'visa', 9100, T0)), 'gold 5000/0, store 0/0, visa 0/10000');
  for (const x of [d, paid, addPay(d, 'visa', 9100, T0)]) assert.equal(broken(x), '');
});

// ---- 5. Future-dated purchases, and today's date ---------------------------------------------------------------------
test('a purchase dated later this month, or next month, is a newer purchase: it keeps its money; the split is the same whatever today is, and on next month\'s page', { skip: noBase }, () => {
  // Visa Demo $100.00 (the 3rd); Gold Demo $70.00 dated the 28th; Store card $60.00 dated the 3rd of NEXT month,
  // entered first of all.
  const d = budget([tx('store', -6000, N + '-03', 'misc', { created_at: 5 }), tx('visa', -10000, M + '-03', 'groc'), tx('gold', -7000, M + '-28', 'gas')]);
  assert.equal(split(d), 'gold 7000/0, store 6000/0, visa 10000/0');
  const a = take(d, 12000);
  assert.equal(split(a), 'gold 5000/2000, store 6000/0, visa 0/10000');
  const b = take(a, 8000);   // $200.00: all of Visa Demo's and Gold Demo's, $30.00 of the purchase dated next month
  assert.equal(split(b), 'gold 0/7000, store 3000/3000, visa 0/10000');
  // Next month's page (the purchase is walked there, not ahead of the page): the same split.
  assert.equal(split(a, N), split(a));
  assert.equal(split(b, N), split(b));
  for (const x of [d, a, b]) assert.equal(broken(x), '');
  // Another clock: fresh copies of the same books (nothing cached), read on the 1st, the last day, and years later.
  const RealDate = Date, fresh = x => ({ ...x, txs: x.txs.map(t => ({ ...t })), months: x.months.map(m => ({ ...m })), prefs: { ...x.prefs } });
  try {
    for (const now of [M + '-01T00:10:00', M + '-28T23:50:00', N + '-15T12:00:00', '2031-07-04T12:00:00', '2019-01-01T12:00:00']) {
      const at = new RealDate(now).getTime();
      globalThis.Date = class extends RealDate { constructor(...args) { if (args.length) super(...args); else super(at); } static now() { return at; } };
      assert.equal(split(fresh(a)), 'gold 5000/2000, store 6000/0, visa 0/10000', now);
      assert.equal(split(fresh(b)), 'gold 0/7000, store 3000/3000, visa 0/10000', now);
    }
  } finally { globalThis.Date = RealDate; }
});
test('a payment dated next month counts against the newest purchases dated before it, as it will when that month is walked: this month\'s page and next month\'s agree', { skip: noBase }, () => {
  const base = budget([tx('visa', -10000, P1 + '-10', 'groc'), tx('gold', -8000, P1 + '-20', 'gas'), tx('visa', -5000, M + '-04', 'gas')]);
  // $100.00 to Visa Demo on the 1st of next month: its $50.00 of the 4th, then $50.00 of the older purchase.
  const d = take(addPay(base, 'visa', 10000, N + '-01'), 8000);
  assert.equal(split(d), 'gold 5000/3000, store 0/0, visa 0/5000');
  assert.equal(split(d, N), split(d));
  assert.equal(broken(d), '');
});

// ---- 6. No debt held in Card payoff, with a shortfall of the category's own ---------------------------------------------
test('no debt held, and Card payoff $30.00 overspent by cash spending filed there: that part is shared as before (in proportion), the take-back comes off the oldest purchases after it, and putting the take-back back gives each card exactly its part', { skip: noBase }, () => {
  const d = budget([...THREE(), tx('chk', -3000, M + '-02', 'pay')]);
  // Before any take-back, exactly as v1.75.11: $30.00 over $150.00 / $80.00 / $60.00 of room.
  assert.equal(whole(B, d, M), whole(B1, d, M));
  assert.equal(split(d), 'gold 7172/0, store 5380/0, visa 13448/0');
  const a = take(d, 12000);
  assert.equal(B.payoffHeld(a, M).takenBack, 12000);
  // The $30.00 sits on each card's oldest purchases ($15.52 / $8.28 / $6.20); the $120.00 comes off the oldest after
  // it: $84.48 of Visa Demo's $100.00, then $35.52 of Gold Demo's $80.00.
  const c = cov(a);
  assert.equal(split(a), 'gold 3620/3552, store 5380/0, visa 5000/8448');
  assert.equal([c.visa.rolled, c.gold.rolled, c.store.rolled].join(), '10000,4380,620');
  assert.equal(broken(a), '');
  // The Fund of all that was taken back raises each card by exactly its `back`, and leaves the $30.00 as it was.
  const f = fundWith(F, a, 12000), c1 = cov(f);
  assert.equal(B.payoffHeld(f, M).takenBack, 0);
  for (const k of ['visa', 'gold', 'store']) assert.equal(c1[k].ready - c[k].ready, c[k].back || 0, k);
  assert.equal(split(f), split(d));
});

// ---- 7. Purchases their categories did not pay for are not counted ---------------------------------------------------
test('an overspent category\'s unpaid purchase and an uncategorized one have no money to give up: the take-back passes them by', { skip: noBase }, () => {
  // Visa Demo $100.00 Groceries (paid for). Gold Demo: $60.00 with no category (the 1st of last month) and $90.00 Fuel
  // on the 2nd with only $50.00 assigned: $40.00 of it is overspent. Store card $30.00 Misc on the 9th.
  const d = budget([tx('gold', -6000, P1 + '-01', null), tx('visa', -10000, P1 + '-10', 'groc'), tx('gold', -9000, M + '-02', 'gas'), tx('store', -3000, M + '-09', 'misc')], { fund: false, months: [asg('groc', P1, 10000), asg('gas', M, 5000), asg('misc', M, 3000)] });
  assert.equal(split(d), 'gold 5000/0, store 3000/0, visa 10000/0');
  const c0 = cov(d).gold;
  assert.equal([c0.uncategorized, c0.overspent].join(), '6000,4000');
  const a = take(d, 12000);
  assert.equal(split(a), 'gold 3000/2000, store 3000/0, visa 0/10000');
  const b = take(a, 4000);   // $160.00: Gold Demo's $50.00 is all it can give; then Store card's
  assert.equal(split(b), 'gold 0/5000, store 2000/1000, visa 0/10000');
  for (const x of [d, a, b]) assert.equal(broken(x), '');
});

// ---- 8. What a category pays for after a take-back stays on its card ---------------------------------------------------
test('after a take-back, a new purchase its category pays for raises its own card\'s Ready to pay by the purchase and no other card\'s figure, on any card and in any plan order', { skip: noBase }, () => {
  const start = take(budget([tx('store', -40000, P2 + '-02', 'pay', { payee: 'Starting balance' }), ...THREE()]), 20000);
  for (const plan of [{}, { 'debt:strategy': 'avalanche', 'debt:visa': JSON.stringify({ apr: 29 }) }, { roll_fund_by_plan: '0', roll_fund_order: JSON.stringify(['gold', 'visa', 'store']) }]) for (const id of ['visa', 'gold', 'store']) {
    const d = { ...start, prefs: { ...start.prefs, ...plan } };
    let e = { ...d, txs: [...d.txs, tx(id, -4100, T0, 'misc', { created_at: 9e6 })] };
    e = setAsg(e, 'misc', M, sumAsg(e, 'misc', M) + 4100);
    const c0 = cov(d), c1 = cov(e);
    for (const k of ['visa', 'gold', 'store']) {
      assert.equal(c1[k].ready - c0[k].ready, k === id ? 4100 : 0, `${id} ${k} ready ${JSON.stringify(plan)}`);
      assert.equal((c1[k].back || 0) - (c0[k].back || 0), 0, `${id} ${k} back`);
    }
    assert.equal(broken(e), '');
  }
});

// ---- 9. Generated budgets ----------------------------------------------------------------------------------------------
// More of them by hand: TB_OWN=5000 TB_THEIRS=3000 node --no-warnings --test test/takeback-by-date.test.mjs
const OWN = +(process.env.TB_OWN || 240), THEIRS = +(process.env.TB_THEIRS || 200);
/** A generated budget of this file's own: both branches, purchases dated ahead, same-moment entries, cash spending filed in Card payoff. */
function mine(seed) {
  const r = rng(seed * 7919 + 3), int = (a, b) => a + Math.floor(r() * (b - a + 1)), pick = a => a[int(0, a.length - 1)], chance = p => r() < p;
  const day = (m, a = 1, b = 28) => m + '-' + String(int(a, b)).padStart(2, '0');
  const cards = ['visa', 'gold', 'store'], cats = ['groc', 'gas', 'misc'];
  const txs = [], held = chance(0.5);
  let n = 0;
  const t = (acct, amount, date, cat, extra = {}) => ({ id: 'm' + seed + '_' + (++n), account_id: acct, amount, date, category_id: cat, payee: 'Demo Shop', created_at: chance(0.15) ? 0 : chance(0.2) ? 500 : 1000 + n, deleted: 0, ...extra });
  if (held) for (const c of cards) if (chance(0.5)) txs.push(t(c, -int(50, 900) * 100, P2 + '-02', 'pay', { payee: 'Starting balance' }));
  for (const m of [P1, M]) for (const c of cards) for (let i = int(0, 3); i > 0; i--) txs.push(t(c, -int(300, 30000), day(m), chance(0.06) ? null : pick(cats)));
  if (chance(0.5)) txs.push(t(pick(cards), -int(300, 20000), day(N, 1, 20), pick(cats)));
  if (chance(0.2)) txs.push(t(pick(cards), -int(300, 20000), day(N2, 1, 20), pick(cats)));
  if (chance(0.3)) txs.push(t(pick(cards), int(300, 5000), day(M), pick(cats), { payee: 'Demo Shop refund' }));
  if (chance(0.3)) txs.push(t('chk', -int(300, 6000), day(M), 'pay'));
  let d = budget(txs, { fund: false });
  // Most categories pay for their purchases; some fall short.
  const spent = {};
  for (const x of txs) if (x.amount < 0 && x.category_id && x.category_id !== 'pay') { const m = x.date.slice(0, 7) > M ? M : x.date.slice(0, 7), k = x.category_id + '|' + m; spent[k] = (spent[k] || 0) - x.amount; }
  d = { ...d, months: Object.entries(spent).map(([k, a]) => asg(k.split('|')[0], k.split('|')[1], chance(0.2) ? Math.floor(a * r()) : a)) };
  for (const c of cards) { if (chance(0.3)) d = addPay(d, c, int(300, 20000), day(M, 2, 27)); if (chance(0.15)) d = addPay(d, c, int(300, 20000), N + '-01'); }
  if (chance(0.3)) d = { ...d, prefs: { ...d.prefs, 'debt:strategy': 'avalanche' } };
  if (chance(0.2)) d = { ...d, prefs: { ...d.prefs, roll_fund_by_plan: '0', roll_fund_order: JSON.stringify(shuffled(cards, r).slice(0, int(1, 3))) } };
  if (held && chance(0.5)) d = fundWith(F, d, int(500, 40000));
  const states = [d], here = F.payoffTakeable(d, M, M).here;
  if (here > 1) {
    const a = takeBack(F, d, 1 + Math.floor(r() * (here - 1))).d;
    states.push(a);
    const h2 = F.payoffTakeable(a, M, M).here;
    if (h2 > 0 && chance(0.6)) states.push(takeBack(F, a, h2).d);
    // After the take-back: a payment, or a new purchase its category pays for.
    const c = pick(cards);
    if (chance(0.5)) states.push(addPay(a, c, int(300, 20000), T0));
    else { const cat = pick(cats), amt = int(300, 9000); states.push(setAsg({ ...a, txs: [...a.txs, t(c, -amt, T0, cat, { created_at: 9e6 })] }, cat, M, sumAsg(a, cat, M) + amt)); }
  }
  return states;
}
test('generated budgets (this file\'s own, 240: both branches, purchases dated ahead, same-moment entries): every total as v1.75.11\'s, per-card bounds, nothing different without a take-back, the same split whatever order the rows are in', { skip: noBase }, () => {
  let states = 0, withBack = 0, moved = 0, noHeld = 0, walkTies = 0;
  for (let seed = 1; seed <= OWN; seed++) for (const d of mine(seed)) {
    states++;
    assert.equal(broken(d), '', 'seed ' + seed);
    if (!(B.payoffHeld(d, M).takenBack > 0)) continue;
    withBack++;
    if (!Object.values(B.payoffHeld(d, M).byCard).some(c => c.held > 0)) noHeld++;
    if (split(d) !== split(d, M, B1)) moved++;
    // Rows in another order. (Where v1.75.11 itself reads the rows' order, the walk's own tie between a card's
    // transactions of one day with one entry time, that is not this change: counted, not compared.)
    for (const m of [M, N]) {
      const other = reordered(d, seed);
      if (whole(B1, other, m) !== whole(B1, d, m)) { walkTies++; continue; }
      assert.equal(whole(B, other, m), whole(B, d, m), `seed ${seed} ${m}: rows reordered`);
    }
  }
  console.log(`own generator: ${states} states, ${withBack} with a take-back outstanding (${noHeld} with no debt held in Card payoff), the split differs from v1.75.11's in ${moved}; ${walkTies} pages where v1.75.11 already depends on the rows' order`);
  assert.ok(withBack >= 250 && noHeld >= 60 && moved >= 60, `${withBack}, ${noHeld}, ${moved}`);
});
test('generated budgets (the tester\'s generator, 200, as generated and after taking half and all back): every total as v1.75.11\'s, per-card bounds, nothing different without a take-back', { skip: noBase }, () => {
  let states = 0, withBack = 0;
  for (let seed = 1; seed <= THEIRS; seed++) {
    const { d, info } = gen(seed);
    const all = [d];
    if (info.hasPayoff) {
      const here = F.payoffTakeable(d, M, M).here;
      if (here > 1) { const a = takeBack(F, d, Math.ceil(here / 2)).d; all.push(a); const h2 = F.payoffTakeable(a, M, M).here; if (h2 > 0) all.push(takeBack(F, a, h2).d); }
      const row = payRow(d);
      if (row && row.available < 0) all.push(fundWith(F, d, Math.ceil(-row.available / 3)));
    }
    for (const x of all) { states++; if (B.payoffHeld(x, M).takenBack > 0) withBack++; assert.equal(broken(x), '', 'seed ' + seed); }
  }
  console.log(`tester's generator: ${states} states, ${withBack} with a take-back outstanding`);
  assert.ok(withBack >= 150, String(withBack));
});
// What paying a card, or a new purchase on it, does to the OTHER cards while a take-back is outstanding.
// Exceptions, each exact:
//  - dated: the payment is dated before a purchase on that card, or on its day and entered before it (section
//    4); the new purchase is dated before a payment or refund on its card, or before a purchase on any card (it
//    is then not the newest, and the newest keep their money). Here a payment is dated on its card's latest
//    date and entered last, and a new purchase is dated the day after every card's latest.
//  - shared: no card counts debt held in Card payoff and the category is short by more than the take-back (cash
//    spending filed there): that other part is shared over the cards in proportion to what they can take, as on
//    v1.75.11, so any change to one card's balance moves the others' shares.
//  - paid off: the payment itself paid off part of the take-back (the cards then owed less in purchases than was
//    taken back; out of Ready to assign, as on v1.75.11). Less is taken back, so other cards can RISE; none drops.
const noMoney = c => c.uncategorized + c.overspent;
/** A payment entered after everything else. */
const payLast = (d, id, amt, date) => { const p = addPay(d, id, amt, date), n = p.txs.length; return { ...p, txs: p.txs.map((t, i) => (i >= n - 2 ? { ...t, created_at: 9.5e6 } : t)) }; };
const latest = (d, id) => d.txs.reduce((m, t) => (t.account_id === id && t.date > m ? t.date : m), T0);
const shared = d => { const h = B.payoffHeld(d, M).byCard, c = cov(d); return !Object.keys(h).some(k => c[k] && Math.min(h[k].held, c[k].debt - Math.min(c[k].debt, noMoney(c[k]))) > 0) && Object.values(c).some(x => x.rolled - (x.back || 0) > 0); };
const moved = (c0, c1, id) => Object.keys(c0).filter(k => k !== id && (c0[k].ready !== c1[k].ready || (c0[k].back || 0) !== (c1[k].back || 0)));
const sumReady = (Bx, x) => Object.values(Bx.coverageAll(x, M)).reduce((t, c) => t + c.ready, 0);
const lastDate = d => d.txs.reduce((m, t) => (t.account_id !== 'chk' && t.date > m ? t.date : m), T0);
function eachState(fn) {
  for (let seed = 1; seed <= OWN; seed++) for (const d of mine(seed)) fn(d, 'own ' + seed, ['visa', 'gold', 'store'], rng(seed + 17));
  for (let seed = 1; seed <= THEIRS; seed++) {
    const { d, info } = gen(seed);
    if (!info.hasPayoff) continue;
    const here = F.payoffTakeable(d, M, M).here, all = [d];
    if (here > 1) { const a = takeBack(F, d, Math.ceil(here / 2)).d; all.push(a); const h2 = F.payoffTakeable(a, M, M).here; if (h2 > 0) all.push(takeBack(F, a, h2).d); }
    for (const x of all) fn(x, 'tester ' + seed, info.budgetCards, rng(seed + 17));
  }
}
test('generated budgets, take-back outstanding: paying a card exactly what it shows, or part of it, moves no other card\'s Ready to pay or taken-back part; the paid card drops by what the cards\' total drops on v1.75.11 (the payment, less what of it paid something that had no money set aside)', { skip: noBase }, () => {
  let pays = 0, zero = 0, notZero = 0, sharedCases = 0, noMoneyPaid = 0, paidOff = 0, sharedDrop = 0;
  eachState((d, tag, ids) => {
    if (!(B.payoffHeld(d, M).takenBack > 0)) return;
    const c0 = cov(d);
    for (const id of ids) {
      const shows = c0[id]?.ready || 0;
      if (!(shows > 0)) continue;
      for (const amt of shows > 1 ? [shows, Math.floor(shows / 2)] : [shows]) {
        const p = payLast(d, id, amt, latest(d, id)), c1 = cov(p);
        if (shared(d) || shared(p)) { sharedCases++; if (Object.keys(c0).some(k => k !== id && c1[k].ready < c0[k].ready)) sharedDrop++; continue; }
        pays++;
        const off = B.payoffHeld(p, M).takenBack < B.payoffHeld(d, M).takenBack;
        if (off) { paidOff++; for (const k of Object.keys(c0)) if (k !== id) assert.ok(c1[k].ready >= c0[k].ready, `${tag}: paying ${id} ${amt} lowers ${k} (${split(d)} -> ${split(p)})`); }
        else assert.equal(moved(c0, c1, id).join(), '', `${tag}: paying ${id} ${amt} of ${shows} moves another card (${split(d)} -> ${split(p)})`);
        // The paid card drops by what all the cards together drop on v1.75.11: the payment, less what it paid
        // that was no money set aside for purchases (the walk's own attribution, oldest first: a purchase with
        // no category or an overspent one, or the take-back itself once the cards owe less than was taken back).
        const fell = noMoney(c0[id]) - noMoney(c1[id]);
        if (!off) assert.equal(shows - c1[id].ready, sumReady(B1, d) - sumReady(B1, p), `${tag}: ${id} paid ${amt} of ${shows} (${split(d)} -> ${split(p)})`);
        assert.ok(c1[id].ready <= shows && shows - c1[id].ready <= amt, `${tag}: ${id} drops by more than the payment`);
        if (amt === shows && c1[id].ready !== 0 && fell > 0) noMoneyPaid++;
        if (amt === shows) { if (c1[id].ready === 0) zero++; else notZero++; }
        assert.equal(broken(p), '', tag);
      }
    }
  });
  console.log(`payments checked: ${pays} (${sharedCases} left out: Card payoff short by more than the take-back with no debt held, where another card dropped in ${sharedDrop}; in ${paidOff} the payment paid off part of the take-back and no other card dropped); paid exactly what it shows: ${zero} end at $0.00, ${notZero} above it (${noMoneyPaid} of them: the payment paid an older purchase with no category or an overspent one), as the cards' total on v1.75.11`);
  assert.ok(pays >= 400 && zero >= 150, `${pays}, ${zero}`);
});
test('generated budgets, take-back outstanding: a new purchase its category pays for, dated the day after everything on the cards, changes no other card\'s Ready to pay or taken-back part, and its own card by what all the cards together change on v1.75.11', { skip: noBase }, () => {
  let buys = 0, exact = 0, sharedCases = 0, sharedMoved = 0;
  eachState((d, tag, ids, r) => {
    if (!(B.payoffHeld(d, M).takenBack > 0)) return;
    const c0 = cov(d), sum = sumReady;
    for (const id of ids) {
      const cat = ['groc', 'gas', 'misc'][Math.floor(r() * 3)], amt = 100 + Math.floor(r() * 20000);
      let e = { ...d, txs: [...d.txs, { id: 'new' + tag, account_id: id, amount: -amt, date: B.addDays(lastDate(d), 1), category_id: cat, payee: 'Demo Shop', created_at: 9e6, deleted: 0 }] };
      e = setAsg(e, cat, M, sumAsg(e, cat, M) + amt);
      const av = x => B.monthView(x, M).groups.flatMap(g => g.rows).find(q => q.id === cat).available;
      if (!(av(d) >= 0 && av(e) >= 0)) continue;   // a category overspent anyway doesn't pay for it
      const c1 = cov(e);
      if (shared(d) || shared(e)) { sharedCases++; if (moved(c0, c1, id).length) sharedMoved++; continue; }
      buys++;
      assert.equal(moved(c0, c1, id).join(), '', `${tag}: ${amt} on ${id} moves another card (${split(d)} -> ${split(e)})`);
      assert.equal(c1[id].ready - c0[id].ready, sum(B1, e) - sum(B1, d), `${tag}: ${id}`);
      if (c1[id].ready - c0[id].ready === amt) exact++;
    }
  });
  console.log(`new purchases checked: ${buys} (${sharedCases} left out as above, where another card moved in ${sharedMoved}); the card rose by exactly the purchase in ${exact} (in the others the cards' total, as on v1.75.11, rose by less: more is taken back than the cards have set aside, or the card was in credit)`);
  assert.ok(buys >= 400 && exact >= 300, `${buys}, ${exact}`);
});
test('generated budgets: a Fund amount in Payments to fund costs Ready to assign exactly that, leaves its card as short as the row said and a cent less does not; the Fund sheet\'s card figures are what happens', () => {
  let rows = 0, withBack = 0;
  for (let seed = 1; seed <= 180; seed++) {
    const { d, info } = gen(seed);
    if (!info.hasPayoff) continue;
    const P = F.paymentsToFund(d, M, T0), c0 = B.coverageAll(d, M), names = Object.fromEntries(d.accounts.map(a => [a.name, a.id]));
    const short = x => Object.fromEntries(F.paymentsToFund(x, M, T0).lines.map(l => [l.id, l.short]));
    const sheets = P.lines.filter(l => l.fund > 0).map(l => [l.fund, [l.name], [l]]);
    if (sheets.length > 1) sheets.push([P.fundAll, sheets.map(s => s[1][0]), P.lines]);
    for (const [x, who, lines] of sheets) {
      rows++;
      if (B.payoffHeld(d, M).takenBack > 0) withBack++;
      const a = fundWith(F, d, x), c1 = B.coverageAll(a, M);
      assert.equal(rta(d) - rta(a), x, `seed ${seed}: costs what it says`);
      for (const l of lines) assert.equal(short(a)[l.id] || 0, l.left, `seed ${seed} ${l.id}: short after`);
      if (x > 1 && lines.length === 1) assert.ok((short(fundWith(F, d, x - 1))[lines[0].id] || 0) > lines[0].left, `seed ${seed} ${lines[0].id}: a cent less is not enough`);
      const note = F.fundNote(d, M, x, who), said = {};
      for (const m of note.matchAll(/([A-Z][A-Za-z ]+?)'s (?:Ready to pay (?:rises|drops) )?to (\$[\d,]+\.\d\d)/g)) said[names[m[1].trim()]] = Math.round(parseFloat(m[2].replace(/[$,]/g, '')) * 100);
      for (const id of Object.keys(c1)) {
        if (c1[id].ready !== c0[id].ready) assert.equal(said[id], c1[id].ready, `seed ${seed} fund ${x}: ${id} in "${note}"`);
        else assert.ok(!(id in said), `seed ${seed}: ${id} named and unchanged`);
      }
      const rm = note.match(/(\$[\d,]+\.\d\d) of the amount puts back money you took back to Ready to assign/);
      if (rm) assert.equal(Math.round(parseFloat(rm[1].replace(/[$,]/g, '')) * 100), B.payoffHeld(d, M).takenBack - B.payoffHeld(a, M).takenBack, `seed ${seed}: refill figure`);
    }
  }
  console.log(`Fund amounts checked: ${rows}, ${withBack} with a take-back outstanding`);
  assert.ok(rows >= 80 && withBack >= 40, `${rows}, ${withBack}`);
});
