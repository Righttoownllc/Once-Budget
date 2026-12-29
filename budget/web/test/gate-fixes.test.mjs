// Fixes for the defects QA's release gate found (qa-model-gate.test.mjs D1, D2, D3), beside QA's own tests.
// D1: a roll with a per-card record is taken off the cards the record names by the category's ledger too, so a purchase
//     entered late in a month and category that already rolled stays unrolled card overspending on its own card.
// D2: the Take back sheet's search (payoffUnassignFor) is a handful of simulations whatever amount is typed.
// D3: a card's coverage names taken-back money as taken back (`back`), rolled debt as rolled, a mix as both.
// Fictional data only. Never assert.equal/deepEqual on big objects: compare numbers and strings with assert.ok.
// Budgets: GATE_FIX_BUDGETS (default 400). Run from budget/web:  node --no-warnings --test test/gate-fixes.test.mjs
import 'fake-indexeddb/auto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gen, rng, CATS, setAsg, sumAsg, consolidate } from './qa-modelgen.mjs';
import { planRollOld } from './qa-oldroll.mjs';

globalThis.window = globalThis; globalThis.addEventListener ||= () => {}; globalThis.removeEventListener ||= () => {}; globalThis.dispatchEvent ||= () => {};
globalThis.__APP_VERSION__ = 'test'; globalThis.__CHANGELOG__ = [];
const si = globalThis.setInterval; globalThis.setInterval = (...a) => { const t = si(...a); t.unref?.(); return t; };
const st = globalThis.setTimeout; globalThis.setTimeout = (...a) => { const t = st(...a); t.unref?.(); return t; };
const B = await import('../src/budget.js');
const F = await import('../src/features.js');
const M = B.ym(), P1 = B.addMonths(M, -1), P2 = B.addMonths(M, -2), P3 = B.addMonths(M, -3), N = B.addMonths(M, 1), N2 = B.addMonths(M, 2);
const PAGES = [P3, P2, P1, M, N, N2];
const NB = +process.env.GATE_FIX_BUDGETS || 400;
const OLD = planRollOld(B, F);
const rta = (d, m = M) => B.monthView(d, m).ready_to_assign;
const rows = (d, m = M) => B.monthView(d, m).groups.flatMap(g => g.rows);
const avail = (d, id, m = M) => rows(d, m).find(r => r.id === id)?.available;
const cov = (d, id, m = M) => B.coverageAll(d, m)[id];
const usd = c => (c / 100).toFixed(2);
const none = bad => assert.ok(bad.length === 0, `${bad.length} failing, e.g.\n  ${bad.slice(0, 8).join('\n  ')}`);
const J = v => JSON.parse(v);
const strip = d => ({ ...d, prefs: Object.fromEntries(Object.entries(d.prefs).filter(([k]) => !k.startsWith('rolledby:'))) });
/** Every number a page shows: Ready to assign, each category's Available, each card's coverage, and (from this month on) the two tiles. */
const pageOf = (d, m) => {
  const o = [rta(d, m), rows(d, m).map(r => [r.id, r.available]), Object.entries(B.coverageAll(d, m)).map(([id, c]) => [id, c.debt, c.ready, c.uncovered, c.overspent, c.rolled])];
  if (m >= M) { const T = F.statusTiles(d, m); o.push(T.cash, T.card); }
  return JSON.stringify(o);
};
const seen = d => PAGES.map(m => pageOf(d, m)).join('\n');
let un = 0;
const buy = (card, cents, date, cat) => ({ id: 'fb' + (++un), account_id: card, amount: -cents, date, category_id: cat, payee: 'Demo Shop', created_at: 5e9 + un });
const pay = (card, cents, date) => { const id = 'fp' + (++un); return [{ id: id + 'a', account_id: 'chk', amount: -cents, date, category_id: null, payee: 'Transfer', transfer_id: id, created_at: 5e9 + un }, { id: id + 'b', account_id: card, amount: cents, date, category_id: null, payee: 'Transfer', transfer_id: id, created_at: 5e9 + un }]; };
/** Demo Checking $1,000.00, Visa Demo, Store card; Groceries, Hobbies, Fuel, Card payoff; rolling on, nothing rolled yet. */
const blank = (txs = [], months = []) => ({
  accounts: [{ id: 'chk', name: 'Demo Checking', type: 'checking', on_budget: 1, sort: 0 }, { id: 'visa', name: 'Visa Demo', type: 'credit', on_budget: 1, sort: 1 }, { id: 'shop', name: 'Store card', type: 'credit', on_budget: 1, sort: 2 }],
  groups: [{ id: 'g', name: 'Everyday', sort: 0 }, { id: 'dg', name: 'Debt', sort: 1 }],
  categories: [['groc', 'Groceries', 'g'], ['fun', 'Hobbies', 'g'], ['gas', 'Fuel', 'g'], ['pay', 'Card payoff', 'dg']].map(([id, name, group_id], i) => ({ id, group_id, name, sort: i, target: 0, note: '' })),
  months, scheduled: [], rules: [],
  txs: [{ id: 's0', account_id: 'chk', amount: 100000, date: P3 + '-01', category_id: null, payee: 'Starting balance', created_at: 1 }, ...txs],
  prefs: { payoff_category_id: 'pay', roll_card_overspending: '1', rolled_through: P3 },
});
const rollWith = (planRoll, d, m) => consolidate(planRoll(d, m, m, 'pay').after);
const roll = (d, m) => rollWith(F.planRoll, d, m);
const add = (d, ...txs) => ({ ...d, txs: [...d.txs, ...txs] });
/** $100.00 of Fuel on Visa Demo two months ago, nothing assigned, and that month rolled: Card payoff -$100.00 on Visa Demo. */
const rolledFuel = (planRoll = F.planRoll) => rollWith(planRoll, blank([buy('visa', 10000, P2 + '-05', 'gas')]), P2);
const tiles = (d, m = P1) => { const T = F.statusTiles(d, m); return `${usd(T.cash)}/${usd(T.card)}`; };

// ---- D1 ---------------------------------------------------------------------------------------------------------
test('D1-a. the roll\'s record: unmarked, Visa Demo $100.00; before anything is entered late the numbers are the plain ones', () => {
  const d = rolledFuel();
  assert.ok(d.prefs['rolledby:' + P2] === JSON.stringify({ gas: { visa: 10000, '=': 10000 } }), d.prefs['rolledby:' + P2]);
  assert.ok(rta(d, P1) === 100000 && avail(d, 'gas', P1) === 0 && avail(d, 'pay', P1) === -10000 && cov(d, 'visa', P1).rolled === 10000 && cov(d, 'visa', P1).ready === 0);
});

test('D1-b. late purchase on the SAME card: it is card overspending on Visa Demo (not Ready to pay), and the next roll moves it without touching Ready to assign', () => {
  // Fuel: -$100.00 (rolled) and the late -$60.00. Visa Demo owes $160.00: $100.00 in Card payoff, $60.00 in Fuel.
  const d = add(rolledFuel(), buy('visa', 6000, P2 + '-20', 'gas'));
  const c = cov(d, 'visa', P1);
  assert.ok(rta(d, P1) === 100000 && avail(d, 'gas', P1) === -6000 && avail(d, 'pay', P1) === -10000, `${usd(rta(d, P1))} ${usd(avail(d, 'gas', P1))} ${usd(avail(d, 'pay', P1))}`);
  assert.ok(c.debt === 16000 && c.ready === 0 && c.overspent === 6000 && c.rolled === 10000, JSON.stringify(c));
  assert.ok(tiles(d) === '0.00/60.00', tiles(d));
  const after = roll(d, P1);
  assert.ok(rta(after, P1) === 100000 && avail(after, 'gas', P1) === 0 && avail(after, 'pay', P1) === -16000 && cov(after, 'visa', P1).rolled === 16000, `${usd(rta(after, P1))} ${usd(avail(after, 'pay', P1))}`);
});

test('D1-c. two late purchases, one on each card: each is card overspending on its own card; the next roll takes both, Ready to assign stays $1,000.00', () => {
  const d = add(rolledFuel(), buy('shop', 10000, P2 + '-20', 'gas'), buy('visa', 2500, P2 + '-22', 'gas'));
  const v = cov(d, 'visa', P1), s = cov(d, 'shop', P1);
  assert.ok(rta(d, P1) === 100000 && avail(d, 'gas', P1) === -12500 && avail(d, 'pay', P1) === -10000);
  assert.ok(s.ready === 0 && s.overspent === 10000 && (s.rolled || 0) === 0, 'Store card ' + JSON.stringify(s));
  assert.ok(v.ready === 0 && v.overspent === 2500 && v.rolled === 10000, 'Visa Demo ' + JSON.stringify(v));
  const L = B.overspendLedger(d, P1, 'gas', -12500);
  assert.ok(L.card === 12500 && L.byCard.shop === 10000 && L.byCard.visa === 2500, JSON.stringify(L.byCard));
  const after = roll(d, P1), rec = J(after.prefs['rolledby:' + P1]).gas;
  assert.ok(rta(after, P1) === 100000 && avail(after, 'pay', P1) === -22500 && avail(after, 'gas', P1) === 0, `${usd(rta(after, P1))} ${usd(avail(after, 'pay', P1))}`);
  assert.ok(rec.shop === 10000 && rec.visa === 2500 && rec['='] === 12500, JSON.stringify(rec));
  assert.ok(cov(after, 'shop', P1).rolled === 10000 && cov(after, 'visa', P1).rolled === 12500);
});

test('D1-d. late purchase on another card, then that card is paid: the purchase is paid card overspending (Cash to cover, never rolls); Card payoff still holds Visa Demo\'s $100.00', () => {
  let d = add(rolledFuel(), buy('shop', 10000, P2 + '-20', 'gas'));
  const r0 = rta(d, P1);
  d = add(d, ...pay('shop', 10000, P1 + '-08'));
  // The payment moves cash from Demo Checking to Store card: the budget's cash is the same, so is Ready to assign.
  assert.ok(r0 === 100000 && rta(d, P1) === 100000, usd(rta(d, P1)));
  assert.ok(cov(d, 'shop', P1).debt === 0 && cov(d, 'visa', P1).rolled === 10000 && cov(d, 'visa', P1).ready === 0);
  assert.ok(avail(d, 'gas', P1) === -10000 && tiles(d) === '100.00/0.00', tiles(d));
  const { plan, after } = F.planRoll(d, P1, P1, 'pay');
  assert.ok(plan.length === 0 && rta(after, P1) === 100000 && avail(after, 'pay', P1) === -10000, JSON.stringify(plan.map(p => p.total)));
});

test('D1-e. a MARKED record (the roll left a paid part behind), then a late purchase on the paid card: the paid part stays cash, the late one is card overspending on its card, the next roll takes only that', () => {
  // Fuel two months ago: $60.00 on Visa Demo (paid in full that month) and $40.00 on Store card; nothing assigned.
  let d = roll(blank([buy('visa', 6000, P2 + '-03', 'gas'), ...pay('visa', 6000, P2 + '-08'), buy('shop', 4000, P2 + '-10', 'gas')]), P2);
  const rec = J(d.prefs['rolledby:' + P2]).gas;
  assert.ok(rec.shop === 4000 && rec['*'] === 0 && rec['='] === 4000 && !('visa' in rec), JSON.stringify(rec));
  assert.ok(avail(d, 'gas', P1) === -6000 && avail(d, 'pay', P1) === -4000 && tiles(d) === '60.00/0.00', tiles(d));
  const r0 = rta(d, P1);
  d = add(d, buy('visa', 3000, P2 + '-25', 'gas'));
  assert.ok(rta(d, P1) === r0 && avail(d, 'gas', P1) === -9000 && tiles(d) === '60.00/30.00', `${usd(rta(d, P1))} ${tiles(d)}`);
  assert.ok(cov(d, 'visa', P1).ready === 0 && cov(d, 'visa', P1).overspent === 3000 && cov(d, 'shop', P1).ready === 0 && cov(d, 'shop', P1).rolled === 4000, JSON.stringify(B.coverageAll(d, P1)));
  const { plan, after } = F.planRoll(d, P1, P1, 'pay');
  assert.ok(plan.length === 1 && plan[0].total === 3000 && rta(after, P1) === r0 && avail(after, 'pay', P1) === -7000 && avail(after, 'gas', P1) === -6000, JSON.stringify(plan.map(p => p.total)));
});

test('D1-f. a roll with NO record (an older version\'s, not backfilled yet), then the late purchase on another card: the ledger and the cards agree on history\'s split, writing that record changes no page, and the next roll leaves Ready to assign alone', () => {
  const d = add(strip(rolledFuel(OLD)), buy('shop', 10000, P2 + '-20', 'gas'));
  assert.ok(!d.prefs['rolledby:' + P2]);
  // History's split of the $100.00 that rolled, with $100.00 of Fuel on each card now: $50.00 each.
  const split = B.deriveRollSplit(d, M, { [P2]: { gas: 10000 } })[P2].gas;
  assert.ok(split.visa === 5000 && split.shop === 5000, JSON.stringify(split));
  const v = cov(d, 'visa', P1), s = cov(d, 'shop', P1), L = B.overspendLedger(d, P1, 'gas', -10000);
  assert.ok(rta(d, P1) === 100000 && avail(d, 'gas', P1) === -10000 && avail(d, 'pay', P1) === -10000);
  assert.ok(L.byCard.visa === 5000 && L.byCard.shop === 5000, JSON.stringify(L.byCard));
  assert.ok(v.ready === 0 && s.ready === 0 && v.overspent === 5000 && s.overspent === 5000 && v.rolled === 5000 && s.rolled === 5000, JSON.stringify([v, s]));
  const filled = { ...d, prefs: { ...d.prefs, ['rolledby:' + P2]: JSON.stringify({ gas: { ...split, '=': 10000 } }) } };
  assert.ok(seen(filled) === seen(d), 'the record changes a page');
  const after = roll(d, P1);
  assert.ok(rta(after, P1) === 100000 && avail(after, 'pay', P1) === -20000 && avail(after, 'gas', P1) === 0, `${usd(rta(after, P1))} ${usd(avail(after, 'pay', P1))}`);
});

test('D1-g. one category on two cards with part of it funded: a recorded roll that takes all the card debt leaves the same numbers whichever cards its shares name', () => {
  // Fuel last-but-one month: $50.00 assigned; $100.00 on Visa Demo, then $100.00 on Store card. $150.00 rolls.
  const d = roll(blank([buy('visa', 10000, P2 + '-05', 'gas'), buy('shop', 10000, P2 + '-12', 'gas')], [{ category_id: 'gas', month: P2, assigned: 5000, deleted: 0 }]), P2);
  const rec = J(d.prefs['rolledby:' + P2]).gas;
  assert.ok(rec['='] === 15000 && rec.visa + rec.shop === 15000, JSON.stringify(rec));
  assert.ok(rta(d, P1) === 95000 && avail(d, 'gas', P1) === 0 && avail(d, 'pay', P1) === -15000 && tiles(d) === '0.00/0.00');
  // The same roll with no record (history's split), and with the shares the other way round: the ledger is the same.
  for (const prefs of [strip(d).prefs, { ...d.prefs, ['rolledby:' + P2]: JSON.stringify({ gas: { visa: rec.shop, shop: rec.visa, '=': 15000 } }) }]) {
    const x = { ...d, prefs };
    assert.ok(avail(x, 'gas', P1) === 0 && tiles(x) === '0.00/0.00' && rta(x, P1) === 95000 && B.overspendLedger(x, P2, 'gas', 0).card === 0);
  }
});

const cases = [];
for (let s = 1; s <= NB; s++) cases.push(gen(s, B, [F.planRoll, OLD]));
const lateIn = info => info.mode.includes('twice');   // the generator entered a purchase in a month that had rolled

test('D1-h. generated budgets rolled as v1.75.4 did, nothing entered after a roll, no card removed since: every page reads the same with the records as with history\'s split (the order a full roll is taken in changes nothing)', () => {
  const bad = []; let n = 0;
  for (let s = 1; s <= NB; s++) {
    const { d, info } = gen(s, B, [OLD]);
    // A card deleted or taken off budget since: history's split no longer has it, the record still does (as before the fix).
    if (!info.rolls || lateIn(info) || info.gone) continue;
    n++;
    const bare = strip(d);
    for (const m of PAGES) if (pageOf(d, m) !== pageOf(bare, m)) bad.push(`seed ${s} ${m}: the record and history's split read differently`);
  }
  assert.ok(n > NB / 4, 'budgets: ' + n);
  none(bad);
});

test('D1-i. generated budgets, old rolls and new: every overspent category\'s card part is on cards that still owe it or were paid for it (the ledger and the cards\' walk name the same cards), categorized transfers out of a card apart', () => {
  const bad = []; let n = 0, cats = 0;
  for (const { d, info } of cases) {
    if (info.advance || info.gone || info.offBudget || !info.hasPayoff) continue;
    n++;
    for (const m of [P1, M]) {
      const walk = B.payoffHeld(d, m).byCard;
      for (const r of rows(d, m)) {
        if (r.id === 'pay' || !(r.available < 0)) continue;
        cats++;
        const L = B.overspendLedger(d, m, r.id, r.available);
        for (const [id, on] of Object.entries(L.byCard)) {
          const w = walk[id], has = (w?.byCat[r.id] || 0) + (w?.paidByCat[r.id] || 0);
          if (on > has) bad.push(`seed ${info.seed} ${m} ${r.id} on ${id}: the ledger has ${usd(on)} of card overspending there, the card owes or was paid ${usd(has)} of it`);
        }
      }
    }
  }
  assert.ok(n > NB / 2 && cats > NB / 2, `${n} budgets, ${cats} overspent categories`);
  none(bad);
});

test('D1-j. generated budgets: this month rolls, a purchase is entered late in it on any card, it rolls again: Ready to assign does not move by itself (categorized transfers out of a card apart, counted)', () => {
  const bad = []; const k = { first: 0, second: 0, transfer: 0 };
  for (const { d, info } of cases) {
    if (!info.rollOn) continue;
    const r1 = F.planRoll(d, M, M, 'pay');
    if (!r1.plan.length) continue;
    k.first++;
    const cards = d.accounts.filter(a => a.type === 'credit' && a.on_budget);
    if (!cards.length) continue;
    const r = rng(info.seed * 31 + 5), int = (a, b) => a + Math.floor(r() * (b - a + 1)), pick = a => a[int(0, a.length - 1)];
    for (const n of [1, 2]) {
      let d2 = consolidate(r1.after);
      for (let i = 0; i < n; i++) d2 = add(d2, buy(pick(cards).id, int(500, 20000), M + '-' + String(int(1, 28)).padStart(2, '0'), pick(CATS)));
      const r2 = F.planRoll(d2, M, M, 'pay');
      if (!r2.plan.length) continue;
      k.second++;
      if (rta(r2.after) === rta(d2)) continue;
      if (info.advance) k.transfer++; else bad.push(`seed ${info.seed}: after ${n} late purchase(s) the second roll moved Ready to assign ${usd(rta(d2))} -> ${usd(rta(r2.after))}`);
    }
  }
  assert.ok(k.first > NB / 4 && k.second > NB / 3 && k.transfer <= k.second / 50, JSON.stringify(k));
  none(bad);
});

// ---- D2 ---------------------------------------------------------------------------------------------------------
/** The search as it was before the fix (stepping up by what's still missing, then doubling and bisecting), on public functions. */
function unassignBefore(d, x) {
  const as0 = sumAsg(d, 'pay', M), a0 = avail(d, 'pay');
  const fall = y => a0 - avail(setAsg(d, 'pay', M, as0 - y), 'pay');
  let y = x, f = fall(y);
  for (let i = 0; i < 24 && f < x; i++) { y += x - f; f = fall(y); }
  if (f === x) return y;
  let lo = x, hi = x * 2 + 1;
  for (let i = 0; i < 40 && fall(hi) < x; i++) { lo = hi; hi *= 2; }
  if (fall(hi) < x) return null;
  while (hi - lo > 1) { const mid = lo + Math.floor((hi - lo) / 2); if (fall(mid) >= x) hi = mid; else lo = mid; }
  return fall(hi) === x ? hi : null;
}

test('D2-a. generated budgets: on this month\'s page Take back writes exactly what the search before the fix wrote, to the cent, for small, odd and whole amounts', () => {
  const bad = []; const k = { takes: 0, past: 0 };
  for (const { d, info } of cases) {
    if (!info.hasPayoff) continue;
    const here = F.payoffTakeable(d, M, M).here;
    if (!(here > 0)) continue;
    const r = rng(info.seed + 17), int = (a, b) => a + Math.floor(r() * (b - a + 1));
    for (const X of new Set([here, 1, 2, 12, 123, int(1, here), Math.ceil(here / 2), here - 1].filter(x => x > 0 && x <= here))) {
      k.takes++;
      const sh = F.payoffShift(d, M, -X, M), was = unassignBefore(d, X);
      const wrote = sumAsg(d, 'pay', M) - sh.assigned;
      if (wrote > X) k.past++;
      if (sh.delta !== -X || wrote !== (was ?? X)) bad.push(`seed ${info.seed}: take ${usd(X)}: lowers Assigned by ${usd(wrote)}, before the fix ${was === null ? 'none exact' : usd(was)}`);
      // The smallest write: a cent less gives less than X back.
      if (wrote > X && avail(d, 'pay') - avail(setAsg(d, 'pay', M, sh.assigned + 1), 'pay') >= X) bad.push(`seed ${info.seed}: take ${usd(X)}: a write one cent smaller gives it back too`);
    }
  }
  assert.ok(k.takes > NB * 2 && k.past > NB / 20, JSON.stringify(k));
  none(bad);
});

test('D2-b. money set aside and used by a payment this month: taking $0.01 lowers Assigned past all of it, and that is the smallest write that gives a cent back', () => {
  // Card payoff: Visa Demo's $500.00 starting balance; $200.00 assigned this month; Visa Demo paid $200.00 this month
  // (all of it from that money). Groceries $300.00, $80.00 of it on Store card: Store card Ready to pay $80.00.
  const d = { ...blank([{ id: 'sb', account_id: 'visa', amount: -50000, date: P3 + '-02', category_id: 'pay', payee: 'Starting balance', created_at: 2 }, ...pay('visa', 20000, M + '-06'), buy('shop', 8000, M + '-07', 'groc')],
    [{ category_id: 'pay', month: M, assigned: 20000, deleted: 0 }, { category_id: 'groc', month: M, assigned: 30000, deleted: 0 }]), prefs: { payoff_category_id: 'pay', roll_card_overspending: '0' } };
  assert.ok(rta(d) === 50000 && avail(d, 'pay') === -30000 && cov(d, 'shop').ready === 8000 && F.payoffTakeable(d, M, M).here === 8000, `${usd(rta(d))} ${usd(avail(d, 'pay'))}`);
  // Lowering Assigned by up to $200.00 gives nothing back: the payment then comes out of Ready to assign instead.
  for (const y of [1, 5000, 20000]) { const x = setAsg(d, 'pay', M, 20000 - y); assert.ok(rta(x) === 50000 && avail(x, 'pay') === -30000, `lowered by ${usd(y)}: ${usd(rta(x))}`); }
  const sh = F.payoffShift(d, M, -1, M);
  assert.ok(sh.delta === -1 && sh.assigned === -1 && sh.rtaAfter === 50001, JSON.stringify([sh.delta, sh.assigned, sh.rtaAfter]));   // 200.00 - 200.01
  const x = setAsg(d, 'pay', M, sh.assigned);
  assert.ok(rta(x) === 50001 && avail(x, 'pay') === -30001 && cov(x, 'shop').ready === 7999);
  assert.ok(F.payoffShift(d, M, -8000, M).assigned === -8000);
});

test('D2-c. a large budget (over 15,000 transactions, a payment this month that used Card payoff\'s money): the Take back sheet answers each keystroke quickly, whatever the amount typed', () => {
  const r = rng(4711), int = (a, b) => a + Math.floor(r() * (b - a + 1)), pick = a => a[int(0, a.length - 1)];
  let n = 0; const tx = (acct, cents, date, cat, extra = {}) => ({ id: 'L' + (++n), account_id: acct, amount: cents, date, category_id: cat, payee: 'Demo Shop', created_at: n, ...extra });
  const cats = Array.from({ length: 14 }, (_, i) => 'k' + i), cards = ['c0', 'c1', 'c2', 'c3'];
  const txs = [tx('chk', 90000000, B.addMonths(M, -40) + '-01', null, { payee: 'Starting balance' }), tx('c4', -150000, B.addMonths(M, -40) + '-02', 'pay', { payee: 'Starting balance' })], months = [];
  for (let k = -40; k <= 0; k++) {
    const m = B.addMonths(M, k);
    for (const c of cats) months.push({ category_id: c, month: m, assigned: 300000, deleted: 0 });
    for (let i = 0; i < 400; i++) txs.push(tx(pick(cards), -int(200, 9000), m + '-' + String(int(1, 9)).padStart(2, '0'), pick(cats)));
  }
  months.push({ category_id: 'pay', month: M, assigned: 20000, deleted: 0 });
  txs.push(tx('chk', -20000, M + '-10', null, { transfer_id: 'LP', payee: 'Transfer' }), tx('c4', 20000, M + '-10', null, { transfer_id: 'LP', payee: 'Transfer' }));
  const d = { accounts: [{ id: 'chk', name: 'Demo Checking', type: 'checking', on_budget: 1, sort: 0 }, ...[...cards, 'c4'].map((c, i) => ({ id: c, name: 'Card ' + i, type: 'credit', on_budget: 1, sort: i + 1 }))], groups: [{ id: 'g', name: 'Everyday', sort: 0 }, { id: 'dg', name: 'Debt', sort: 1 }],
    categories: [...cats.map((c, i) => ({ id: c, group_id: 'g', name: 'Category ' + i, sort: i, target: 0, note: '' })), { id: 'pay', group_id: 'dg', name: 'Card payoff', sort: 99, target: 0, note: '' }], months, txs, scheduled: [], rules: [], prefs: { payoff_category_id: 'pay', roll_card_overspending: '0' } };
  assert.ok(d.txs.length > 15000);
  const here = F.payoffTakeable(d, M, M).here;   // the sheet has this before the first keystroke
  assert.ok(here > 1000);
  const times = [];
  for (const X of [1, 12, 123, 1234, 7, 70, 700, 999]) {
    const t0 = performance.now(), sh = F.payoffShift(d, M, -X, M);
    times.push(performance.now() - t0);
    // $200.00 of Assigned was used by the payment: X comes back from a write of $200.00 + X.
    assert.ok(sh.delta === -X && sh.assigned === -X && sh.rtaAfter - sh.rta === X, `take ${X}: ${JSON.stringify([sh.delta, sh.assigned])}`);
  }
  times.sort((a, b) => a - b);
  const median = times[times.length >> 1];
  // About 15 ms on a desktop CPU (350 ms before the fix for the smallest amounts); the bound leaves room for a busy CI machine.
  assert.ok(median < 120, `median ${median.toFixed(0)} ms per keystroke (slowest ${times[times.length - 1].toFixed(0)} ms)`);
});

// ---- D3 ---------------------------------------------------------------------------------------------------------
const says = (c, name = 'Card payoff') => F.payoffDebtLines(c, name).map(l => B.fmt(l.amount) + l.text).join('').trim();

test('D3-a. taken back only (the owner\'s example: Groceries $200.00, $100.00 on Visa Demo, Take back $50.00): Accounts says it was taken back, not rolled', () => {
  const d = { ...blank([buy('visa', 10000, M + '-05', 'groc')], [{ category_id: 'groc', month: M, assigned: 20000, deleted: 0 }, { category_id: 'pay', month: M, assigned: -5000, deleted: 0 }]), prefs: { payoff_category_id: 'pay', roll_card_overspending: '0' } };
  const c = cov(d, 'visa');
  assert.ok(c.debt === 10000 && c.ready === 5000 && c.uncovered === 5000 && c.rolled === 5000 && c.back === 5000, JSON.stringify(c));
  assert.ok(says(c) === "$50.00 isn't set aside because money for card payments was taken back to Ready to assign (one amount for all your cards): fund it on the Budget tab.", says(c));
  assert.ok(cov(d, 'shop').back === undefined);
});

test('D3-b. rolled only: card overspending rolled into Card payoff is named as rolled, with no "taken back"', () => {
  const d = rolledFuel();
  const c = cov(d, 'visa', P1);
  assert.ok(c.rolled === 10000 && !c.back, JSON.stringify(c));
  assert.ok(says(c) === '$100.00 is card overspending rolled into Card payoff: fund it on the Budget tab.', says(c));
  assert.ok(F.payoffDebtLines(c, null)[0].text.includes('rolled into your payoff category'));
});

test('D3-c. both on one card ($100.00 rolled, then $50.00 of a funded purchase\'s Ready to pay taken back): both amounts, each with its own words; the numbers are the same with or without the label', () => {
  // Visa Demo: $100.00 of Fuel rolled two months ago; this month Groceries $200.00 with $80.00 of it on Visa Demo; $50.00 taken back.
  const base = { ...add(rolledFuel(), buy('visa', 8000, M + '-05', 'groc')), months: [...rolledFuel().months, { category_id: 'groc', month: M, assigned: 20000, deleted: 0 }] };
  const c0 = cov(base, 'visa');
  assert.ok(c0.debt === 18000 && c0.ready === 8000 && c0.rolled === 10000 && !c0.back, JSON.stringify(c0));
  const d = setAsg(base, 'pay', M, F.payoffShift(base, M, -5000, M).assigned);
  const c = cov(d, 'visa');
  assert.ok(rta(d) - rta(base) === 5000 && c.debt === 18000 && c.ready === 3000 && c.uncovered === 15000 && c.rolled === 15000 && c.back === 5000, JSON.stringify(c));
  assert.ok(says(c) === "$100.00 is card overspending rolled into Card payoff: fund it on the Budget tab. $50.00 isn't set aside because money for card payments was taken back to Ready to assign (one amount for all your cards): fund it on the Budget tab.", says(c));
});

test('D3-d. taken back from two cards with no debt held in Card payoff: the share is named on the card whose purchase is older (by purchase date; it was in proportion, $46.67 / $23.33), the shares add up to what was taken, and no card\'s `back` is more than its `rolled`', () => {
  const d = { ...blank([buy('visa', 10000, M + '-05', 'groc'), buy('shop', 5001, M + '-06', 'groc')], [{ category_id: 'groc', month: M, assigned: 30000, deleted: 0 }, { category_id: 'pay', month: M, assigned: -7000, deleted: 0 }]), prefs: { payoff_category_id: 'pay', roll_card_overspending: '0' } };
  const v = cov(d, 'visa'), s = cov(d, 'shop');
  assert.ok(v.rolled + s.rolled === 7000 && (v.back || 0) === v.rolled && (s.back || 0) === s.rolled, JSON.stringify([v, s]));
  assert.ok(v.ready + s.ready === 15001 - 7000);
  // Visa Demo's $100.00 of the 5th is older than the other card's $50.01 of the 6th: all $70.00 comes off it.
  assert.ok(v.back === 7000 && v.ready === 3000 && s.back === undefined && s.ready === 5001, JSON.stringify([v, s]));
});

test('D3-e. generated budgets: `back` is only a label: never more than `rolled`, never more in all than what was taken back, and always there when a card shows Card payoff\'s shortfall while no card has debt held in it and money was taken back', () => {
  const bad = []; let withBack = 0, plain = 0;
  for (const { d, info } of cases) for (const m of PAGES) {
    const C = B.coverageAll(d, m), ph = B.payoffHeld(d, m);
    let back = 0, rolled = 0;
    for (const [id, c] of Object.entries(C)) {
      if (c.back !== undefined && !(c.back > 0 && c.back <= c.rolled)) bad.push(`seed ${info.seed} ${m} ${id}: back ${c.back} of rolled ${c.rolled}`);
      back += c.back || 0; rolled += c.rolled || 0;
      if (F.payoffDebtLines(c, 'Card payoff').reduce((t, l) => t + l.amount, 0) !== (c.rolled || 0)) bad.push(`seed ${info.seed} ${m} ${id}: the sentences do not add up to rolled`);
    }
    if (back > ph.takenBack) bad.push(`seed ${info.seed} ${m}: ${usd(back)} named as taken back, ${usd(ph.takenBack)} was`);
    if (back) withBack++;
    const held = Object.values(ph.byCard).reduce((t, c) => t + c.held, 0);
    if (!held && ph.takenBack > 0 && rolled > 0) { plain++; if (back !== Math.min(ph.takenBack, rolled)) bad.push(`seed ${info.seed} ${m}: no held debt, ${usd(ph.takenBack)} taken back, ${usd(rolled)} shown, ${usd(back)} named`); }
  }
  assert.ok(withBack > 0, `pages with a taken-back part: ${withBack}, of them with no held debt: ${plain}`);
  none(bad);
});
