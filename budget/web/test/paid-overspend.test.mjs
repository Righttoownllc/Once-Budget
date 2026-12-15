// A card purchase its category had no money for, on a card that has been PAID since, is no card debt any more: the cash
// has left the bank. So that part of the category's overspending is cash to cover now (overspendSplit, budget.js):
//   - the status tiles count it under Cash to cover, never under On cards; "Cover all cash" covers it;
//   - the Cover sheet offers it as the cash part; a cash-part cover takes it off the purchases on the card that was paid;
//   - the month-end roll leaves it in its category (cash overspending never rolls) and moves only what the cards still
//     owe, recorded on the cards that owe it, so a roll never changes Ready to assign by itself;
//   - what a card shows (Ready to pay, not covered) and Ready to assign and every Available are untouched by the split.
// Rolls recorded by v1.75.4 and earlier, which moved the paid part too, read as they did (qa-oldroll.mjs makes them here).
// Fictional data only. Run from budget/web:  node --test test/paid-overspend.test.mjs
// Never assert.equal / deepEqual on big objects here: assert.ok(a === b, message).
import 'fake-indexeddb/auto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gen as rollGen } from './qa-rollgen.mjs';
import { gen as payGen } from './qa-paygen.mjs';
import { planRollOld } from './qa-oldroll.mjs';

globalThis.window = globalThis; globalThis.addEventListener ||= () => {}; globalThis.removeEventListener ||= () => {}; globalThis.dispatchEvent ||= () => {};
globalThis.__APP_VERSION__ = 'test'; globalThis.__CHANGELOG__ = [];
const si = globalThis.setInterval; globalThis.setInterval = (...a) => { const t = si(...a); t.unref?.(); return t; };
const st = globalThis.setTimeout; globalThis.setTimeout = (...a) => { const t = st(...a); t.unref?.(); return t; };
const B = await import('../src/budget.js');
const F = await import('../src/features.js');
const store = await import('../src/store.js');
const { db } = store;
const rollOld = planRollOld(B, F);
const M = B.ym(), P1 = B.addMonths(M, -1), P2 = B.addMonths(M, -2), P3 = B.addMonths(M, -3), N = B.addMonths(M, 1), N2 = B.addMonths(M, 2);
const PAGES = [P3, P2, P1, M, N, N2];
const rowsOf = (d, m = M) => B.monthView(d, m).groups.flatMap(g => g.rows);
const avail = (d, id, m = M) => rowsOf(d, m).find(r => r.id === id).available;
const rta = (d, m = M) => B.monthView(d, m).ready_to_assign;
const ready = (d, id, m = M) => B.coverageAll(d, m)[id].ready;
const tiles = (d, m = M) => F.statusTiles(d, m);
const usd = c => (c / 100).toFixed(2);
const fail = bad => { assert.ok(bad.length === 0, `${bad.length} failing, e.g.\n  ${bad.slice(0, 8).join('\n  ')}`); };
/** Ready to assign / Groceries / Card payoff / Visa Demo Ready to pay, in dollars. */
const page = (d, m = M) => [rta(d, m), avail(d, 'groc', m), avail(d, 'pay', m), ready(d, 'visa', m)].map(usd).join(' / ');
/** Cash to cover / On cards, with the lists: "100.00 [groc 100.00] / 0.00 []". */
const tile = (d, m = M) => { const T = tiles(d, m); return `${usd(T.cash)} [${T.cashCats.map(x => `${x.r.id} ${usd(x.cash)}`).join(', ')}] / ${usd(T.card)} [${T.cardCats.flatMap(x => x.cards.map(k => `${x.r.id} ${k.id} ${usd(k.amount)}`)).join(', ')}]`; };

let seq = 0;
const tx = (acct, cents, date, cat, extra = {}) => ({ id: 'o' + String(++seq).padStart(5, '0'), account_id: acct, amount: cents, date, category_id: cat, payee: 'Demo Shop', created_at: seq, cleared: 0, ...extra });
const pay = (card, cents, date) => { const id = 'op' + (++seq); return [tx('chk', -cents, date, null, { transfer_id: id, payee: 'Transfer' }), tx(card, cents, date, null, { transfer_id: id, payee: 'Transfer' })]; };
const asg = (c, m, a) => ({ id: `b-${c}-${m}`, category_id: c, month: m, assigned: a, deleted: 0 });
const consolidate = x => { const by = {}; for (const b of x.months) by[b.category_id + '|' + b.month] = (by[b.category_id + '|' + b.month] || 0) + b.assigned; return { ...x, months: Object.entries(by).map(([k, a]) => { const [c, m] = k.split('|'); return asg(c, m, a); }) }; };
/**
 * Demo Checking $1,000.00; Visa Demo with a $500.00 starting balance filed in Card payoff; Store card. `txs`: the rest.
 * in: the month it all happens in (this month, or last month for the roll at its end).
 */
const budget = (txs, { months = [], into = M, start = true } = {}) => ({
  accounts: [{ id: 'chk', name: 'Demo Checking', type: 'checking', on_budget: 1, sort: 0 }, { id: 'visa', name: 'Visa Demo', type: 'credit', on_budget: 1, sort: 1 }, { id: 'shop', name: 'Store card', type: 'credit', on_budget: 1, sort: 2 }],
  groups: [{ id: 'g', name: 'Everyday', sort: 0, is_income: 0 }, { id: 'dg', name: 'Debt', sort: 1, is_income: 0 }],
  categories: [['groc', 'Groceries', 'g'], ['fun', 'Hobbies', 'g'], ['pay', 'Card payoff', 'dg']].map(([id, name, group_id], i) => ({ id, group_id, name, sort: i, target: 0, note: '' })),
  months, scheduled: [], rules: [],
  txs: [tx('chk', 100000, B.addMonths(into, -1) + '-01', null, { payee: 'Starting balance' }), ...(start ? [tx('visa', -50000, B.addMonths(into, -1) + '-02', 'pay', { payee: 'Starting balance' })] : []), ...txs],
  prefs: { payoff_category_id: 'pay', roll_card_overspending: '1', rolled_through: B.addMonths(into, -1) },
});
/** The example: $100.00 at Demo Shop on Visa Demo in Groceries on the 3rd, nothing assigned; Visa Demo paid `paid` on the 8th. */
const example = (paid = 10000, into = M) => budget([tx('visa', -10000, into + '-03', 'groc'), ...(paid ? pay('visa', paid, into + '-08') : [])], { into });

const TABLE_OF = { accounts: 'accounts', groups: 'category_groups', categories: 'categories', months: 'budget_months', txs: 'transactions' };
async function seed(d) {
  for (const t of [...store.TABLES, 'history', 'outbox']) await db[t].clear();
  for (const [k, t] of Object.entries(TABLE_OF)) await db[t].bulkPut(d[k].map(r => ({ deleted: 0, updated_at: 1, ...r })));
  await db.household_prefs.bulkPut(Object.entries(d.prefs).map(([id, value]) => ({ id, value, deleted: 0, updated_at: 1 })));
  return B.loadAll();
}
/** The Cover sheet's cash-part cover (part 'cash', and "Cover all cash"): each category capped at its cash part, from Ready to assign. */
async function coverCash(d, m = M) {
  const T = tiles(d, m), ids = T.cashCats.map(x => x.r.id);
  const caps = Object.fromEntries(ids.map(id => [id, F.coverableLedger(d, m, id, avail(d, id, m)).cash]));
  const total = Object.values(caps).reduce((s, x) => s + x, 0);
  assert.ok(total === T.cash, `Cover all cash offers ${usd(total)}, the tile says ${usd(T.cash)}`);
  const used = await F.coverFrom(d, m, ids, 'rta', total, 'Covered', caps);
  assert.ok(used === total, `covered ${usd(used)} of ${usd(total)}`);
  return B.loadAll();
}

// ---- the example --------------------------------------------------------------------------------------------------
test('the example: $100.00 of unfunded Groceries on Visa Demo, Visa Demo paid $100.00: Cash to cover $100.00, On cards $0.00; covered from Ready to assign: 900 / 0 / -500 / 0', async () => {
  let d = await seed(example());
  assert.ok(page(d) === '1000.00 / -100.00 / -500.00 / 0.00', 'the page: ' + page(d));
  assert.ok(tile(d) === '100.00 [groc 100.00] / 0.00 []', 'the tiles: ' + tile(d));
  const T = tiles(d);
  assert.ok(T.payoffDebt && T.payoffDebt.amount === 50000, 'Card payoff keeps its own $500.00 to fund');
  // Every reader agrees: nothing of Groceries is on the card, nothing would roll, the Cover sheet has no card part.
  const o = B.overspendSplit(d, M, 'groc', -10000);
  assert.ok(o.cash === 10000 && o.card === 0 && o.paidTotal === 10000 && o.paid.visa === 10000 && Object.keys(o.byCard).length === 0, 'overspendSplit: ' + JSON.stringify([o.cash, o.card, o.paid, o.byCard]));
  assert.ok(o.pieces.length === 1 && o.pieces[0].paid === true && o.pieces[0].card === false && o.pieces[0].acct === 'visa' && o.pieces[0].amount === 10000, 'its piece is a paid one');
  assert.ok(F.cardPartOfOverspend(d, M, rowsOf(d).find(r => r.id === 'groc')) === 0, 'the Cover sheet\'s card part');
  assert.ok(F.rollMoves(d, M, 'pay').length === 0, 'nothing to roll at the end of the month');
  const parts = F.overspendParts(d, M, rowsOf(d).find(r => r.id === 'groc'));
  assert.ok(parts.cash === 10000 && parts.card === 0 && parts.cards.length === 0 && parts.paidTotal === 10000 && parts.paid.visa === 10000, 'overspendParts');
  assert.ok(B.coverageAll(d, M).visa.overspent === 0 && B.coverageAll(d, M).visa.uncovered === 50000, 'the card shows no Groceries debt, only the $500.00 held in Card payoff');
  // The ledger itself still says where it was spent.
  const raw = B.overspendLedger(d, M, 'groc', -10000);
  assert.ok(raw.card === 10000 && raw.cash === 0 && raw.byCard.visa === 10000 && raw.paid === undefined, 'overspendLedger is as it was');
  d = await coverCash(d);
  assert.ok(page(d) === '900.00 / 0.00 / -500.00 / 0.00', 'after Cover from Ready to assign: ' + page(d));
  assert.ok(tile(d) === '0.00 [] / 0.00 []', 'the tiles after: ' + tile(d));
  // The cover is on record as the paid Visa Demo part, shown as a cash-part cover.
  const log = JSON.parse(d.prefs['covers:' + M]);
  assert.ok(log.length === 1 && log[0].part === 'card' && log[0].acct === 'visa' && log[0].paid === 1 && log[0].amount === 10000 && log[0].assignedAfter === 10000, 'the cover log: ' + d.prefs['covers:' + M]);
  // Undo puts it all back.
  const [h] = await store.historyList();
  await store.undoBatch(h.batch);
  d = await B.loadAll();
  assert.ok(page(d) === '1000.00 / -100.00 / -500.00 / 0.00' && tile(d) === '100.00 [groc 100.00] / 0.00 []', 'after Undo: ' + page(d) + ' · ' + tile(d));
});

test('the example at month end: nothing rolls for Groceries and Ready to assign does not change by itself (v1.75.4\'s roll moved the $100.00 and Ready to assign fell to $900.00)', () => {
  const d = example(10000, P1);
  assert.ok(page(d, P1) === '1000.00 / -100.00 / -500.00 / 0.00' && page(d) === '1000.00 / -100.00 / -500.00 / 0.00', `before the roll: ${page(d, P1)} · ${page(d)}`);
  const { plan, after } = F.planRoll(d, P1, P1, 'pay');
  assert.ok(plan.length === 0, 'the roll moves nothing');
  for (const m of PAGES) assert.ok(page(after, m) === page(d, m) && tile(after, m) === tile(d, m), `${m}: ${page(after, m)}`);
  assert.ok(tile(d) === '100.00 [groc 100.00] / 0.00 []', 'this month it is still cash to cover: ' + tile(d));
  assert.ok(tiles(d, P1).cash === 10000 && tiles(d, P1).card === 0, 'and on last month\'s page');
  // Before: the roll as v1.75.4 made it.
  const was = consolidate(rollOld(d, P1, P1, 'pay').after);
  assert.ok(page(was) === '900.00 / 0.00 / -500.00 / 0.00', 'v1.75.4: ' + page(was));
  // Covering it now costs the same $100.00, but when the owner says so.
  const covered = { ...d, months: [asg('groc', M, 10000)] };
  assert.ok(page(covered) === '900.00 / 0.00 / -500.00 / 0.00' && tile(covered) === '0.00 [] / 0.00 []', 'covered: ' + page(covered));
});

// ---- part paid ----------------------------------------------------------------------------------------------------
test('part paid: $100.00 unfunded, the card paid $60.00: $60.00 cash to cover now, $40.00 still on the card; the roll moves the $40.00 and leaves the $60.00', async () => {
  let d = await seed(example(6000));
  assert.ok(page(d) === '1000.00 / -100.00 / -500.00 / 0.00', 'the page: ' + page(d));
  assert.ok(tile(d) === '60.00 [groc 60.00] / 40.00 [groc visa 40.00]', 'the tiles: ' + tile(d));
  assert.ok(tiles(d).when === M && tiles(d).cardCats[0].cards[0].here === 4000, 'the $40.00 can wait: it moves at the end of the month');
  assert.ok(B.coverageAll(d, M).visa.overspent === 4000, 'the card shows $40.00 in an overspent category');
  d = await coverCash(d);
  assert.ok(page(d) === '940.00 / -40.00 / -500.00 / 0.00' && tile(d) === '0.00 [] / 40.00 [groc visa 40.00]', `the cash part covered: ${page(d)} · ${tile(d)}`);
  // The same budget a month earlier, at its month end.
  const e = example(6000, P1);
  const { plan, after } = F.planRoll(e, P1, P1, 'pay');
  assert.ok(plan.length === 1 && plan[0].moves.length === 1 && plan[0].moves[0].id === 'groc' && plan[0].moves[0].amount === 4000 && plan[0].moves[0].byCard.visa === 4000, 'the roll moves $40.00, Visa Demo\'s');
  assert.ok(after.prefs['rolledby:' + P1] === JSON.stringify({ groc: { visa: 4000, '*': 0, '=': 4000 } }), 'its record: ' + after.prefs['rolledby:' + P1]);
  const r = consolidate(after);
  // Card payoff: -$500.00 - $40.00 rolled in. Groceries keeps the $60.00.
  assert.ok(page(e) === '1000.00 / -100.00 / -500.00 / 0.00' && page(r) === '1000.00 / -60.00 / -540.00 / 0.00', `before ${page(e)}, after ${page(r)}`);
  for (const m of PAGES) assert.ok(rta(r, m) === rta(e, m), `Ready to assign on ${m}: ${rta(r, m)}, was ${rta(e, m)}`);
  assert.ok(tile(r) === '60.00 [groc 60.00] / 0.00 []', 'after the roll: ' + tile(r));
  // v1.75.4 rolled all $100.00: Ready to assign fell by the $60.00 already paid.
  const was = consolidate(rollOld(e, P1, P1, 'pay').after);
  assert.ok(page(was) === '940.00 / 0.00 / -540.00 / 0.00', 'v1.75.4: ' + page(was));
});

// ---- two cards ----------------------------------------------------------------------------------------------------
const twoCards = (visaDay, shopDay, into = M) => budget([tx('visa', -10000, `${into}-${visaDay}`, 'groc'), tx('shop', -10000, `${into}-${shopDay}`, 'groc'), ...pay('visa', 10000, into + '-20')], { into });
test('two cards: Visa Demo paid, Store card not: $100.00 cash to cover, $100.00 on Store card; covering the cash leaves Store card\'s part, whichever was bought first', async () => {
  for (const [v, s] of [['05', '10'], ['10', '05']]) {
    let d = await seed(twoCards(v, s));
    assert.ok(page(d) === '1000.00 / -200.00 / -500.00 / 0.00', `${v}/${s} the page: ${page(d)}`);
    assert.ok(tile(d) === '100.00 [groc 100.00] / 100.00 [groc shop 100.00]', `${v}/${s} the tiles: ${tile(d)}`);
    assert.ok(F.overspendParts(d, M, rowsOf(d).find(r => r.id === 'groc')).paid.visa === 10000, 'the paid part is Visa Demo\'s');
    d = await coverCash(d);
    assert.ok(page(d) === '900.00 / -100.00 / -500.00 / 0.00', `${v}/${s} after covering the cash: ${page(d)}`);
    assert.ok(tile(d) === '0.00 [] / 100.00 [groc shop 100.00]', `${v}/${s} the tiles after: ${tile(d)}`);
    assert.ok(B.coverageAll(d, M).shop.overspent === 10000 && B.coverageAll(d, M).visa.overspent === 0, 'what the cards show');
  }
});

test('two cards at month end: only Store card\'s $100.00 rolls, on Store card, and Ready to assign stays (history\'s split would put $50.00 on the paid card, which costs Ready to assign $50.00)', () => {
  for (const [v, s] of [['05', '10'], ['10', '05']]) {
    const d = twoCards(v, s, P1);
    const { plan, after } = F.planRoll(d, P1, P1, 'pay');
    assert.ok(plan.length === 1 && plan[0].total === 10000 && plan[0].moves[0].byCard.shop === 10000 && !plan[0].moves[0].byCard.visa, `${v}/${s} the roll: ${JSON.stringify(plan[0]?.moves.map(x => [x.id, x.amount, x.byCard]))}`);
    assert.ok(after.prefs['rolledby:' + P1] === JSON.stringify({ groc: { shop: 10000, '*': 0, '=': 10000 } }), `${v}/${s} the record: ${after.prefs['rolledby:' + P1]}`);
    const r = consolidate(after);
    for (const m of PAGES) assert.ok(rta(r, m) === rta(d, m), `${v}/${s} Ready to assign on ${m}: ${rta(r, m)}, was ${rta(d, m)}`);
    assert.ok(page(r) === '1000.00 / -100.00 / -600.00 / 0.00', `${v}/${s} after: ${page(r)}`);
    assert.ok(tile(r) === '100.00 [groc 100.00] / 0.00 []', `${v}/${s} the tiles after: ${tile(r)}`);
    assert.ok(B.payoffHeld(r, M).byCard.shop.held === 10000 && B.payoffHeld(r, M).byCard.visa.held === 50000, 'held debt: Store card $100.00, Visa Demo its $500.00');
    // The same $100.00 roll recorded with history's split (as a device on an older version would leave it).
    const derived = B.deriveRollSplit(r, M, { [P1]: { groc: 10000 } })[P1].groc;
    assert.ok(derived.visa === 5000 && derived.shop === 5000, 'history\'s split: ' + JSON.stringify(derived));
    const asDerived = { ...r, prefs: { ...r.prefs, ['rolledby:' + P1]: JSON.stringify({ groc: { ...derived, '=': 10000 } }) } };
    assert.ok(rta(asDerived) === rta(d) - 5000, `with history's split Ready to assign is ${usd(rta(asDerived))}`);
  }
});

// ---- a refund instead of a payment ------------------------------------------------------------------------------------
test('a refund instead of a payment: one with no category pays the purchase like a payment (cash to cover); one in Groceries is Groceries\' own money back (nothing to cover)', () => {
  // $100.00 back on Visa Demo with no category: income (Ready to assign +$100.00), and the card's oldest purchase is paid.
  const a = budget([tx('visa', -10000, M + '-03', 'groc'), tx('visa', 10000, M + '-08', null, { payee: 'Demo Shop refund' })]);
  assert.ok(page(a) === '1100.00 / -100.00 / -500.00 / 0.00' && tile(a) === '100.00 [groc 100.00] / 0.00 []', `no category: ${page(a)} · ${tile(a)}`);
  // In Hobbies: Hobbies has the $100.00, Groceries' purchase is paid.
  const b = budget([tx('visa', -10000, M + '-03', 'groc'), tx('visa', 10000, M + '-08', 'fun', { payee: 'Demo Shop refund' })]);
  assert.ok(page(b) === '1000.00 / -100.00 / -500.00 / 0.00' && avail(b, 'fun') === 10000 && tile(b) === '100.00 [groc 100.00] / 0.00 []', `in Hobbies: ${page(b)} · ${tile(b)}`);
  // In Groceries: the category isn't overspent any more.
  const c = budget([tx('visa', -10000, M + '-03', 'groc'), tx('visa', 10000, M + '-08', 'groc', { payee: 'Demo Shop refund' })]);
  assert.ok(page(c) === '1000.00 / 0.00 / -500.00 / 0.00' && tile(c) === '0.00 [] / 0.00 []', `in Groceries: ${page(c)} · ${tile(c)}`);
  // $30.00 back in Groceries: $70.00 still overspent, all of it still on the card.
  const e = budget([tx('visa', -10000, M + '-03', 'groc'), tx('visa', 3000, M + '-08', 'groc', { payee: 'Demo Shop refund' })]);
  assert.ok(page(e) === '1000.00 / -70.00 / -500.00 / 0.00' && tile(e) === '0.00 [] / 70.00 [groc visa 70.00]', `$30.00 back: ${page(e)} · ${tile(e)}`);
});

// ---- paid, then covered -------------------------------------------------------------------------------------------
test('a purchase paid, then its category covered: the tiles go to zero; covered in part, the rest stays cash', () => {
  const d = example();
  const all = { ...d, months: [asg('groc', M, 10000)] };
  assert.ok(page(all) === '900.00 / 0.00 / -500.00 / 0.00' && tile(all) === '0.00 [] / 0.00 []', `covered: ${page(all)} · ${tile(all)}`);
  const some = { ...d, months: [asg('groc', M, 3500)] };
  assert.ok(page(some) === '965.00 / -65.00 / -500.00 / 0.00' && tile(some) === '65.00 [groc 65.00] / 0.00 []', `$35.00 assigned: ${page(some)} · ${tile(some)}`);
  // Money the category had before: a $150.00 purchase with $50.00 assigned, the card paid $150.00.
  const f = budget([tx('visa', -15000, M + '-03', 'groc'), ...pay('visa', 15000, M + '-08')], { months: [asg('groc', M, 5000)] });
  assert.ok(page(f) === '950.00 / -100.00 / -500.00 / 0.00' && tile(f) === '100.00 [groc 100.00] / 0.00 []', `funded in part: ${page(f)} · ${tile(f)}`);
  // A purchase the category paid for, paid off; then an unfunded one, not paid: that one is on the card.
  const g = budget([tx('visa', -5000, M + '-03', 'groc'), ...pay('visa', 5000, M + '-08'), tx('visa', -10000, M + '-12', 'groc')], { months: [asg('groc', M, 5000)] });
  assert.ok(page(g) === '950.00 / -100.00 / -500.00 / 0.00' && tile(g) === '0.00 [] / 100.00 [groc visa 100.00]', `a later purchase: ${page(g)} · ${tile(g)}`);
});

// ---- cash and paid together: Cover all cash -----------------------------------------------------------------------
test('Cover all cash = every cash part, the paid parts with them: debit, a paid card purchase and an unpaid one over two categories', async () => {
  // Groceries: $30.00 by debit, $100.00 on Visa Demo (paid), $40.00 on Store card (not paid). Hobbies: $25.00 on Visa Demo (paid).
  let d = await seed(budget([tx('chk', -3000, M + '-02', 'groc'), tx('visa', -10000, M + '-03', 'groc'), tx('visa', -2500, M + '-04', 'fun'), tx('shop', -4000, M + '-05', 'groc'), ...pay('visa', 12500, M + '-08')]));
  assert.ok(tile(d) === '155.00 [groc 130.00, fun 25.00] / 40.00 [groc shop 40.00]', 'the tiles: ' + tile(d));
  const T = tiles(d);
  assert.ok(T.cash === T.cashCats.reduce((s, x) => s + x.cash, 0) && T.cash === 3000 + 10000 + 2500, 'Cover all cash: $30.00 + $100.00 + $25.00');
  const before = rta(d);
  d = await coverCash(d);
  assert.ok(rta(d) === before - 15500 && avail(d, 'groc') === -4000 && avail(d, 'fun') === 0, `after: Ready to assign ${usd(rta(d))}, Groceries ${usd(avail(d, 'groc'))}, Hobbies ${usd(avail(d, 'fun'))}`);
  assert.ok(tile(d) === '0.00 [] / 40.00 [groc shop 40.00]', 'the tiles after: ' + tile(d));
  const log = JSON.parse(d.prefs['covers:' + M]).map(x => `${x.to} ${x.part}${x.acct ? ' ' + x.acct : ''}${x.paid ? ' paid' : ''} ${x.amount} @${x.assignedAfter}`).join(', ');
  assert.ok(log === 'groc cash 3000 @3000, groc card visa paid 10000 @13000, fun card visa paid 2500 @2500', 'the cover log: ' + log);
  // Lowering Groceries' assignment by hand takes the newest of it back first: the paid part.
  const lowered = { ...d, months: d.months.map(b => (b.category_id === 'groc' && b.month === M ? { ...b, assigned: 3000 } : b)) };
  assert.ok(tile(lowered) === '100.00 [groc 100.00] / 40.00 [groc shop 40.00]', 'assignment lowered to $30.00: ' + tile(lowered));
});

// ---- a roll recorded before: history ------------------------------------------------------------------------------
test('a roll v1.75.4 recorded, paid part and all, reads as it did: the category is not overspent, nothing is cash to cover, no number moves', () => {
  const d = example(10000, P1);
  const was = consolidate(rollOld(d, P1, P1, 'pay').after);
  assert.ok(was.prefs['rolled:' + P1] === JSON.stringify({ groc: 10000 }), 'the old roll moved $100.00');
  assert.ok(page(was) === '900.00 / 0.00 / -500.00 / 0.00' && tile(was) === '0.00 [] / 0.00 []', `${page(was)} · ${tile(was)}`);
  assert.ok(F.planRoll(was, P1, P1, 'pay').plan.length === 0, 'and nothing rolls again');
});

// ---- generated budgets --------------------------------------------------------------------------------------------
const cases = [];
for (let s = 1; s <= 1000; s++) { const { d, info } = rollGen(s, B, F); cases.push({ d, tag: 'roll ' + s, info }); }
for (let s = 1; s <= 700; s++) { const { d, info } = payGen(s, B, F); cases.push({ d, tag: 'pay ' + s, info }); }
const budgetCards = d => d.accounts.filter(a => a.type === 'credit' && a.on_budget);
/** What a card owes at the end of month `m`. */
const owed = (d, id, m) => Math.max(0, -d.txs.filter(t => t.account_id === id && t.date.slice(0, 7) <= m).reduce((s, t) => s + t.amount, 0));

test('1,700 generated budgets, every page: per category cash part + card parts = its overspending; the paid part is in the cash part and on no card; per card the unpaid parts are no more than it owes; the tiles are the sum of their lists', () => {
  const bad = []; const k = { cats: 0, paid: 0, paidBudgets: 0, mixed: 0 };
  for (const { d, tag } of cases) {
    let any = false;
    for (const m of PAGES) {
      const payoff = d.prefs.payoff_category_id || null, held = B.payoffHeld(d, m).byCard;
      const onCard = {};
      for (const r of rowsOf(d, m)) {
        if (!(r.available < 0) || r.id === payoff) continue;
        k.cats++;
        const raw = B.overspendLedger(d, m, r.id, r.available), o = B.overspendSplit(d, m, r.id, r.available);
        const paid = o.paidTotal || 0;
        if (paid) { k.paid++; any = true; if (o.card) k.mixed++; }
        if (o.card + o.cash !== -r.available) bad.push(`${tag} ${m} ${r.id}: card ${o.card} + cash ${o.cash} is not ${-r.available}`);
        if (o.cash !== raw.cash + paid || o.card !== raw.card - paid) bad.push(`${tag} ${m} ${r.id}: the paid part ${paid} isn't what moved from card to cash`);
        if (Object.values(o.byCard).reduce((s, x) => s + x, 0) !== o.card || Object.values(o.byCard).some(x => !(x > 0))) bad.push(`${tag} ${m} ${r.id}: byCard doesn't add up to card`);
        if (Object.values(o.paid || {}).reduce((s, x) => s + x, 0) !== paid) bad.push(`${tag} ${m} ${r.id}: paid doesn't add up`);
        const pc = o.pieces.filter(p => p.card).reduce((s, p) => s + p.amount, 0), pp = o.pieces.filter(p => p.paid).reduce((s, p) => s + p.amount, 0), pa = o.pieces.reduce((s, p) => s + p.amount, 0);
        if (pc !== o.card || pp !== paid || pa !== -r.available || o.pieces.some(p => p.paid && p.card)) bad.push(`${tag} ${m} ${r.id}: pieces card ${pc}/${o.card}, paid ${pp}/${paid}, all ${pa}`);
        for (const [id, x] of Object.entries(o.paid || {})) {
          // paid: only what the ledger has on that card beyond what the card still owes of the category, and only as far as the card was paid for it
          if (x > (raw.byCard[id] || 0) - Math.min(raw.byCard[id] || 0, held[id]?.byCat[r.id] || 0) || x > (held[id]?.paidByCat[r.id] || 0)) bad.push(`${tag} ${m} ${r.id} ${id}: paid ${x} is more than was paid`);
          if ((o.byCard[id] || 0) + x !== raw.byCard[id]) bad.push(`${tag} ${m} ${r.id} ${id}: unpaid ${o.byCard[id] || 0} + paid ${x} is not the ledger's ${raw.byCard[id]}`);
        }
        for (const [id, x] of Object.entries(o.byCard)) onCard[id] = (onCard[id] || 0) + x;
        // The screens' parts (overspendParts: with card debt that rolls before this page) come to the same.
        const p = F.overspendParts(d, m, r);
        if (p.cash + p.card !== -r.available || p.cards.reduce((s, c) => s + c.amount, 0) !== p.card || p.paidTotal > p.cash) bad.push(`${tag} ${m} ${r.id}: overspendParts cash ${p.cash} + card ${p.card} is not ${-r.available}`);
      }
      for (const c of budgetCards(d)) if ((onCard[c.id] || 0) > owed(d, c.id, m)) bad.push(`${tag} ${m} ${c.id}: ${onCard[c.id]} unpaid in overspent categories, the card owes ${owed(d, c.id, m)}`);
      const T = tiles(d, m);
      if (T.cash !== T.cashCats.reduce((s, x) => s + x.cash, 0) || T.card !== T.cardCats.reduce((s, x) => s + x.cards.reduce((t, c) => t + c.amount, 0), 0)) bad.push(`${tag} ${m}: a tile isn't the sum of its list`);
      const mc = F.moneyCheck(d, m);
      if (T.cash + T.card !== mc.overspent.reduce((s, r) => s - r.available, 0)) bad.push(`${tag} ${m}: Cash to cover ${T.cash} + On cards ${T.card} is not all the overspending`);
    }
    if (any) k.paidBudgets++;
  }
  assert.ok(k.cats >= 5000 && k.paid >= 300 && k.paidBudgets >= 150 && k.mixed >= 50, JSON.stringify(k));
  fail(bad);
});

test('1,700 generated budgets: this month\'s roll moves only what the cards still owe, records it on cards that owe it, leaves the paid parts as cash, and changes Ready to assign on no page', () => {
  const bad = []; const k = { rolls: 0, withPaid: 0, notDerived: 0, exact: 0 };
  for (const { d, tag } of cases) {
    const payoff = d.prefs.payoff_category_id;
    if (d.prefs.roll_card_overspending !== '1' || !payoff) continue;
    const { plan, after } = F.planRoll(d, M, M, payoff);
    const owes = B.payoffHeld(d, M).byCard;
    const paidBefore = {};
    for (const r of rowsOf(d)) if (r.available < 0 && r.id !== payoff) { const o = B.overspendSplit(d, M, r.id, r.available); if (o.paidTotal) paidBefore[r.id] = o.paidTotal; }
    if (!plan.length) { if (Object.keys(paidBefore).length) k.withPaid++; continue; }
    k.rolls++;
    if (Object.keys(paidBefore).length) k.withPaid++;
    const rec = JSON.parse(after.prefs['rolledby:' + M] || '{}'), had = JSON.parse(d.prefs['rolled:' + M] || '{}');
    for (const x of plan[0].moves) {
      const o = B.overspendSplit(d, M, x.id, rowsOf(d).find(r => r.id === x.id).available);
      if (x.amount !== o.card) bad.push(`${tag} ${x.id}: rolls ${x.amount}, the cards still owe ${o.card}`);
      const { '=': of, '*': exact, ...shares } = rec[x.id] || {};
      // A roll that leaves a paid part behind is recorded on the cards that still owe what moved, never on the paid part.
      if (x.paid && !had[x.id]) { if (exact !== 0 || JSON.stringify(Object.entries(shares).sort()) !== JSON.stringify(Object.entries(o.byCard).sort())) bad.push(`${tag} ${x.id}: recorded ${JSON.stringify(rec[x.id])}, the cards still owe ${JSON.stringify(o.byCard)}`); k.exact++; }
      const derived = B.deriveRollSplit(after, M, { [M]: { [x.id]: of } })[M][x.id];
      if (JSON.stringify(Object.entries(derived).sort()) !== JSON.stringify(Object.entries(shares).sort())) k.notDerived++;
    }
    const r = { ...after, months: after.months };
    for (const m of PAGES) if (rta(r, m) !== rta(d, m)) { bad.push(`${tag} ${m}: the roll changed Ready to assign from ${rta(d, m)} to ${rta(r, m)}`); break; }
    // The paid parts are still there, still cash, on next month's page.
    for (const [cid, x] of Object.entries(paidBefore)) {
      const row = rowsOf(r, N).find(q => q.id === cid);
      const carried = row.available - (row.assigned + row.activity);   // what Groceries brought into next month
      if (carried > -x) bad.push(`${tag} ${cid}: ${x} paid and not covered, but only ${-carried} carried into next month`);
    }
  }
  assert.ok(k.rolls >= 600 && k.withPaid >= 100 && k.notDerived >= 20 && k.exact >= 50, JSON.stringify(k));
  fail(bad);
});

test('generated budgets with no card payment or refund: nothing is ever a paid part, and the roll is the one v1.75.4 made, record and all', () => {
  const bad = []; let n = 0;
  for (const { d, tag } of cases) {
    const cards = new Set(d.accounts.filter(a => a.type === 'credit').map(a => a.id));
    if (d.txs.some(t => cards.has(t.account_id) && t.amount > 0)) continue;
    n++;
    for (const m of PAGES) for (const r of rowsOf(d, m)) if (r.available < 0 && B.overspendSplit(d, m, r.id, r.available).paidTotal) bad.push(`${tag} ${m} ${r.id}: a paid part with no payment`);
    const payoff = d.prefs.payoff_category_id;
    if (d.prefs.roll_card_overspending !== '1' || !payoff) continue;
    const a = F.planRoll(d, M, M, payoff).after, b = rollOld(d, M, M, payoff).after;
    if (JSON.stringify(a.prefs) !== JSON.stringify(b.prefs) || JSON.stringify(consolidate(a).months) !== JSON.stringify(consolidate(b).months)) bad.push(`${tag}: the roll differs from v1.75.4's`);
  }
  assert.ok(n >= 25, 'enough budgets with no payment (' + n + ')');
  fail(bad);
});

test('1,700 generated budgets: covering every cash part (as Cover all cash does) leaves no cash to cover and every card part as it was', () => {
  // The cover writes, without the store: each category's assigned up by its cash part, logged as coverWrite logs it.
  const bad = []; let n = 0;
  for (const { d, tag } of cases) {
    const T = tiles(d);
    if (!T.cash || !T.cashCats.some(x => x.paidTotal > 0)) continue;
    n++;
    let x = d; const log = [];
    for (const c of T.cashCats) {
      const o = F.coverableLedger(d, M, c.r.id, c.r.available);
      let at = c.r.assigned;
      const real = o.cash - (o.paidTotal || 0);
      if (real > 0) { at += real; log.push({ to: c.r.id, from: 'rta', amount: real, part: 'cash', assignedAfter: at }); }
      for (const [acct, amt] of Object.entries(o.paid || {})) { at += amt; log.push({ to: c.r.id, from: 'rta', amount: amt, part: 'card', acct, paid: 1, assignedAfter: at }); }
      x = { ...x, months: [...x.months.filter(b => !(b.category_id === c.r.id && b.month === M)), { category_id: c.r.id, month: M, assigned: at, deleted: 0 }] };
    }
    let old = []; try { old = JSON.parse(d.prefs['covers:' + M] || '[]'); } catch {}
    x = { ...x, prefs: { ...x.prefs, ['covers:' + M]: JSON.stringify([...old, ...log]) } };
    const U = tiles(x);
    if (U.cash !== 0) bad.push(`${tag}: ${U.cash} cash still to cover after covering ${T.cash}`);
    if (U.card !== T.card) bad.push(`${tag}: On cards went from ${T.card} to ${U.card}`);
    if (rta(x) !== rta(d) - T.cash) bad.push(`${tag}: Ready to assign fell by ${rta(d) - rta(x)}, not ${T.cash}`);
  }
  assert.ok(n >= 100, 'enough budgets with a paid part to cover (' + n + ')');
  fail(bad);
});
