// Which card each rolled dollar belongs to is recorded when the roll is written ('rolledby:<month>' =
// { categoryId: { cardAccountId: cents, '=': the rolled: amount they're the split of } }, next to 'rolled:<month>') and read from that record
// (budget.js rollSplits), instead of being worked out again from history on every draw. Before, editing a
// past month (an assignment, a move, a purchase) re-divided an old roll between cards, and if the card
// that gained debt had been paid, this month's Ready to assign changed by an amount nobody named.
// Real store.js on an in-memory IndexedDB (fake-indexeddb) for the writes (applyRoll, Undo, the backfill).
// Fictional data only. Run from budget/web:  node --test test/roll-split.test.mjs
import 'fake-indexeddb/auto';
import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.__APP_VERSION__ = 'test'; globalThis.__CHANGELOG__ = [];
globalThis.window = globalThis;
globalThis.addEventListener ||= () => {}; globalThis.removeEventListener ||= () => {}; globalThis.dispatchEvent ||= () => {};
const si = globalThis.setInterval; globalThis.setInterval = (...a) => { const t = si(...a); t.unref?.(); return t; };
const st = globalThis.setTimeout; globalThis.setTimeout = (...a) => { const t = st(...a); t.unref?.(); return t; };
const store = await import('../src/store.js');
const B = await import('../src/budget.js');
const F = await import('../src/features.js');
// The generated budgets roll as v1.75.4 and earlier did (qa-oldroll.mjs: the whole card part, split as history gives it): such rolls are
// on record in real budgets and must keep reading as they did. A roll made now leaves what a payment has paid in its
// category and records the cards that still owe what moved, so its record is no longer history's split when a card was
// paid before it (paid-overspend.test.mjs).
const rollOld = (await import('./qa-oldroll.mjs')).planRollOld(B, F);

const M = B.ym(), P1 = B.addMonths(M, -1), P2 = B.addMonths(M, -2), P3 = B.addMonths(M, -3), N = B.addMonths(M, 1);
const PAGES = [P3, P2, P1, M, N];
const asg = (c, m, a) => ({ id: `b-${c}-${m}`, category_id: c, month: m, assigned: a, deleted: 0 });
const sumAsg = (d, c, m) => d.months.filter(b => b.category_id === c && b.month === m && !b.deleted).reduce((t, b) => t + b.assigned, 0);
const assignCat = (d, c, extra, m) => ({ ...d, months: [...d.months.filter(b => !(b.category_id === c && b.month === m)), asg(c, m, sumAsg(d, c, m) + extra)] });
const consolidate = d => { const by = {}; for (const b of d.months) by[b.category_id + '|' + b.month] = (by[b.category_id + '|' + b.month] || 0) + b.assigned; return { ...d, months: Object.entries(by).map(([k, a]) => asg(...k.split('|'), a)) }; };
const rta = (d, m = M) => B.monthView(d, m).ready_to_assign;
const rows = (d, m) => B.monthView(d, m).groups.flatMap(g => g.rows);
const availOf = (d, m = M) => Object.fromEntries(rows(d, m).map(r => [r.id, r.available]));
const putIn = (d, m = M) => JSON.stringify(Object.entries(B.payoffHeld(d, m, availOf(d, m)).byCard).map(([id, c]) => [id, c.putIn]).sort());
// What anyone sees, on every month page: Ready to assign, every Available, every card's Ready to pay (and its parts).
const seen = d => JSON.stringify(PAGES.map(m => [rta(d, m), rows(d, m).map(r => [r.id, r.available]), Object.entries(B.coverageAll(d, m)).map(([id, c]) => [id, c.ready, c.rolled, c.uncovered])]));
const json = v => JSON.parse(v);
const byKeys = d => Object.keys(d.prefs).filter(k => k.startsWith('rolledby:')).sort();
/** The same budget as 1.75.3 left it: the rolls, without their per-card records. */
const stripped = d => ({ ...d, prefs: Object.fromEntries(Object.entries(d.prefs).filter(([k]) => !k.startsWith('rolledby:'))) });
/** Each roll's record sums, per category, to what 'rolled:<month>' says moved. */
const sumsMatch = prefs => {
  for (const [k, v] of Object.entries(prefs)) {
    if (!k.startsWith('rolled:')) continue;
    const by = json(prefs['rolledby:' + k.slice(7)] || '{}');
    for (const [cid, amt] of Object.entries(json(v))) {
      const got = Object.values(B.rollShares(by[cid])).reduce((s, x) => s + x, 0);
      if (got !== amt || by[cid]?.['='] !== amt) return `${k} ${cid}: recorded ${got} of ${amt}, written for ${by[cid]?.['=']}`;
    }
  }
  return null;
};

const ACCOUNTS = [
  { id: 'chk', name: 'Demo Checking', type: 'checking', on_budget: 1, sort: 0 },
  { id: 'visa', name: 'Visa Demo', type: 'credit', on_budget: 1, sort: 1 },
  { id: 'shop', name: 'Store card', type: 'credit', on_budget: 1, sort: 2 },
];
const GROUPS = [{ id: 'g', name: 'Everyday', sort: 0, is_income: 0 }, { id: 'd', name: 'Debt', sort: 1, is_income: 0 }];
const CATS = [['groc', 'Groceries', 'g'], ['fun', 'Hobbies', 'g'], ['gas', 'Fuel', 'g'], ['pay', 'Card payoff', 'd']].map(([id, name, group_id], i) => ({ id, group_id, name, sort: i, target: 0, note: '' }));
let seq = 0;
const tx = (acct, cents, date, cat, extra = {}) => ({ id: 't' + String(++seq).padStart(5, '0'), account_id: acct, amount: cents, date, category_id: cat, payee: 'Demo Shop', created_at: seq, cleared: 0, ...extra });
const pay = (card, cents, date) => { const id = 'p' + (++seq); return [tx('chk', -cents, date, null, { transfer_id: id, payee: 'Transfer' }), tx(card, cents, date, null, { transfer_id: id, payee: 'Transfer' })]; };

/**
 * Groceries: $100.00 on Visa Demo two months back, a month left unrolled (Settings' "Not now"), and $50.00
 * on Store card last month. Last month's roll moves all $150.00: $100.00 is Visa Demo's (carried), $50.00
 * Store card's. Store card was then paid $100.00 this month ($30.00 of Fuel it paid for, and its $50.00
 * of rolled debt). Hobbies holds $200.00 it never spent.
 */
function fixture() {
  let d = {
    accounts: ACCOUNTS, groups: GROUPS, categories: CATS, scheduled: [], rules: [],
    months: [asg('fun', P2, 20000), asg('gas', P1, 3000)],
    txs: [
      tx('chk', 500000, P3 + '-01', null, { payee: 'Paycheck' }),
      tx('visa', -10000, P2 + '-10', 'groc'),
      tx('shop', -5000, P1 + '-10', 'groc'),
      tx('shop', -3000, P1 + '-12', 'gas'),
      ...pay('shop', 10000, M + '-05'),
    ],
    prefs: { payoff_category_id: 'pay', roll_card_overspending: '1' },
  };
  const { plan, after } = F.planRoll(d, P1, P1, 'pay');
  d = { ...consolidate(after), prefs: { ...after.prefs, rolled_through: P1 } };
  return { d, plan };
}

// ---- (1) a past-month edit no longer re-divides a roll ---------------------------------------------------
test('the roll records each card\'s share next to what it moved', () => {
  const { d, plan } = fixture();
  assert.equal(plan.length, 1);
  assert.deepEqual(json(d.prefs['rolled:' + P1]), { groc: 15000 });
  assert.deepEqual(json(d.prefs['rolledby:' + P1]), { groc: { visa: 10000, shop: 5000, '=': 15000 } });
  assert.deepEqual(plan[0].moves[0].splitAll, { visa: 10000, shop: 5000 });
  assert.equal(sumsMatch(d.prefs), null);
});

test('adding to a past month costs this month exactly the amount; a Move between two ordinary categories there costs it nothing', () => {
  const { d } = fixture();
  const add = assignCat(d, 'groc', 4000, P2);
  assert.equal(rta(d, P2) - rta(add, P2), 4000, 'Add: that page');
  assert.equal(rta(d) - rta(add), 4000, 'Add: this month');
  assert.equal(rta(d, N) - rta(add, N), 4000, 'Add: next month');
  assert.equal(putIn(add), putIn(d), 'Add: each card holds what the roll gave it');
  const mv = assignCat(assignCat(d, 'fun', -4000, P2), 'groc', 4000, P2);
  assert.equal(rta(d, P2) - rta(mv, P2), 0, 'Move: that page');
  assert.equal(rta(d) - rta(mv), 0, 'Move: this month');
  assert.equal(rta(d, N) - rta(mv, N), 0, 'Move: next month');
  assert.equal(putIn(mv), putIn(d), 'Move: each card holds what the roll gave it');
  // Editing or re-dating a purchase in the past month doesn't move the rolled debt between cards either.
  const smaller = { ...d, txs: d.txs.map(t => (t.account_id === 'visa' && t.category_id === 'groc' ? { ...t, amount: -6000 } : t)) };
  assert.equal(putIn(smaller), putIn(d), 'a purchase made smaller');
  const redated = { ...d, txs: d.txs.map(t => (t.account_id === 'visa' && t.category_id === 'groc' ? { ...t, date: P1 + '-03' } : t)) };
  assert.equal(putIn(redated), putIn(d), 'a purchase moved to another month');
});

test('the fixture is the defect: without the record (as 1.75.3 had it) the same edits re-divide the roll and cost this month more', () => {
  const d = stripped(fixture().d);
  assert.equal(seen(d), seen(fixture().d), 'unedited, the record and the derivation agree');
  const add = assignCat(d, 'groc', 4000, P2);
  assert.equal(rta(d, P2) - rta(add, P2), 4000, 'that page');
  assert.equal(rta(d) - rta(add), 8000, 'this month paid twice');
  assert.notEqual(putIn(add), putIn(d));
  const mv = assignCat(assignCat(d, 'fun', -4000, P2), 'groc', 4000, P2);
  assert.equal(rta(d, P2) - rta(mv, P2), 0, 'that page');
  assert.equal(rta(d) - rta(mv), 4000, 'a Move cost this month');
});

// ---- (2) nothing edited: every number as before ------------------------------------------------------------
const rng = seed => { let s = seed >>> 0; return () => { s |= 0; s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; };
/** A generated budget: 2-3 cards, card and cash spending over four months, starting balances, payments, rolls (all, or a month left unrolled). */
function gen(seed) {
  const r = rng(seed), int = (a, b) => a + Math.floor(r() * (b - a + 1)), pick = a => a[int(0, a.length - 1)], chance = p => r() < p;
  const money = (a, b) => (chance(0.5) ? int(a, b) * 100 : int(a * 100, b * 100));
  const day = m => m + '-' + String(int(3, 27)).padStart(2, '0');
  const cards = [...ACCOUNTS.slice(1), { id: 'gold', name: 'Gold Demo', type: 'credit', on_budget: 1, sort: 3 }].slice(0, int(2, 3));
  const cats = ['groc', 'fun', 'gas'];
  const txs = [tx('chk', int(3000, 9000) * 100, P3 + '-01', null, { payee: 'Paycheck' })], months = [];
  for (const c of cards) if (chance(0.4)) txs.push(tx(c.id, -money(100, 900), P3 + '-02', chance(0.7) ? 'pay' : null, { payee: 'Starting balance' }));
  for (const m of [P3, P2, P1, M]) {
    for (const cat of cats) if (chance(0.6)) months.push(asg(cat, m, money(20, 300)));
    for (const c of cards) for (let i = int(0, 3); i > 0; i--) txs.push(tx(c.id, -money(5, 250), day(m), chance(0.08) ? null : pick(cats)));
    if (chance(0.3)) txs.push(tx('chk', -money(5, 120), day(m), pick(cats)));
  }
  for (const m of [P2, P1, M]) for (const c of cards) if (chance(0.35)) txs.push(...pay(c.id, money(10, 500), day(m)));
  // Storage hands transactions back by id, not by date: shuffle, so "the last card takes the rounding" is exercised.
  for (let i = txs.length - 1; i > 0; i--) { const j = int(0, i); [txs[i], txs[j]] = [txs[j], txs[i]]; }
  let d = consolidate({ accounts: [ACCOUNTS[0], ...cards], groups: GROUPS, categories: CATS, months, txs, scheduled: [], rules: [], prefs: { payoff_category_id: 'pay', roll_card_overspending: '1' } });
  const roll = (from, through) => { d = consolidate(rollOld(d, from, through, 'pay').after); };
  const mode = pick(['all', 'all', 'notnowP1', 'notnowP2']);
  if (mode === 'all') roll(P3, P1); else if (mode === 'notnowP1') roll(P3, P2); else { roll(P3, P3); roll(P1, P1); }
  if (chance(0.4)) d = assignCat(d, 'pay', money(5, 400), pick([P1, M]));
  return { ...d, prefs: { ...d.prefs, rolled_through: P1 } };
}
const SEEDS = 150;
const budgets = []; for (let s = 1; s <= SEEDS; s++) budgets.push(gen(s));
/** As backfillRollSplits freezes a budget that has no records: the split history gives now, as this month's page counts it. */
const backfilled = d => {
  const rolled = {};
  for (const [k, v] of Object.entries(d.prefs)) if (k.startsWith('rolled:')) rolled[k.slice(7)] = json(v);
  return { ...d, prefs: { ...d.prefs, ...Object.fromEntries(Object.entries(B.deriveRollSplit(d, M, rolled)).map(([m, x]) => ['rolledby:' + m, JSON.stringify(Object.fromEntries(Object.entries(x).map(([c, s]) => [c, { ...s, '=': rolled[m][c] }])))])) } };
};

const page = (d, m) => JSON.stringify([rta(d, m), rows(d, m).map(r => [r.id, r.available]), Object.entries(B.coverageAll(d, m)).map(([id, c]) => [id, c.ready, c.rolled, c.uncovered])]);
/** The rolls through `m` as `at`'s page divides them with no record. */
const splitThrough = (d, m, at) => JSON.stringify(Object.entries(B.rollSplits(d, at)).filter(([k]) => k <= m).sort().map(([k, byCat]) => [k, Object.entries(byCat).sort().map(([c, s]) => [c, Object.entries(s).sort()])]));

test('generated budgets, nothing edited: this month and later show the same with no record (1.75.3\'s derivation), after the backfill, and with the records the rolls wrote; so does every past page that 1.75.3 divided as this month\'s page did', () => {
  let rolls = 0, twoCards = 0, cent = 0;
  const bad = [];
  for (let i = 0; i < budgets.length; i++) {
    const d = budgets[i], old = stripped(d), filled = backfilled(old);
    rolls += byKeys(d).length;
    if (byKeys(d).some(k => Object.values(json(d.prefs[k])).some(s => Object.keys(B.rollShares(s)).length > 1))) twoCards++;
    if (byKeys(old).length) bad.push(`seed ${i + 1}: not stripped`);
    for (const m of PAGES) {
      // 1.75.3 gave the rounding cent of a roll split between cards to "the last card", which could be a
      // different card on an earlier page (cards in the order of their first transaction up to that
      // page). One record can't be both; it's this month's. Only such a page may differ, by that cent.
      const own = splitThrough(old, m, m), now = splitThrough(old, m, M);
      if (m >= M && own !== now) bad.push(`seed ${i + 1} ${m}: this month's page and a later one divide a roll differently`);
      if (own !== now) { cent++; if (splitThrough(filled, m, m) !== now) bad.push(`seed ${i + 1} ${m}: the record isn't this month's split`); continue; }
      const was = page(old, m);
      if (page(filled, m) !== was) bad.push(`seed ${i + 1} ${m}: the backfill changed a number`);
      if (page(d, m) !== was) bad.push(`seed ${i + 1} ${m}: the roll's own record changed a number`);
    }
    if (splitThrough(filled, N, N) !== splitThrough(d, N, N)) bad.push(`seed ${i + 1}: the backfill and the roll recorded different splits`);
    const e = sumsMatch(d.prefs); if (e) bad.push(`seed ${i + 1}: ${e}`);
  }
  assert.ok(rolls > 150 && twoCards > 40, `the generator rolls enough (${rolls} rolls, ${twoCards} budgets with a category split between cards)`);
  assert.ok(cent <= 6, `past pages where 1.75.3 itself put a rounding cent on another card: ${cent} of ${budgets.length * PAGES.length}`);
  assert.equal(bad.length, 0, `${bad.length} failing, e.g.\n  ${bad.slice(0, 5).join('\n  ')}`);
});

test('generated budgets: with the records, no past-month Add, Move or purchase edit moves rolled debt between cards, and an Add never costs this month more than it names', () => {
  const bad = [];
  let moved = 0, n = 0;
  for (let i = 0; i < budgets.length; i++) {
    const d = budgets[i], old = stripped(d), base = putIn(d), r0 = rta(d);
    const buy = d.txs.find(t => t.date.slice(0, 7) === P2 && t.category_id && t.amount < 0 && t.account_id !== 'chk');
    for (const pg of [P3, P2, P1]) for (const c of ['groc', 'fun', 'gas']) {
      const edits = [['add', x => assignCat(x, c, 7467, pg), 7467], ['move', x => assignCat(assignCat(x, c, -2500, pg), c === 'gas' ? 'groc' : 'gas', 2500, pg), null]];
      if (buy && pg === P2 && c === 'groc') edits.push(['purchase', x => ({ ...x, txs: x.txs.map(t => (t.id === buy.id ? { ...t, amount: t.amount - 1234 } : t)) }), null]);
      for (const [what, edit, amt] of edits) {
        const e = edit(d); n++;
        if (putIn(e) !== base) bad.push(`seed ${i + 1}: ${what} ${c} ${pg} re-divided a roll`);
        if (amt != null && r0 - rta(e) > amt) bad.push(`seed ${i + 1}: ${what} ${c} ${pg} cost this month ${r0 - rta(e)}, not ${amt}`);
        if (putIn(edit(old)) !== putIn(old)) moved++;
      }
    }
  }
  assert.ok(moved > 20, `without the records these edits do re-divide rolls (${moved} of ${n})`);
  assert.equal(bad.length, 0, `${bad.length} failing, e.g.\n  ${bad.slice(0, 5).join('\n  ')}`);
});

// ---- (3) (4) the writes, through the real store ----------------------------------------------------------
const { db } = store;
const TABLE_OF = { accounts: 'accounts', groups: 'category_groups', categories: 'categories', months: 'budget_months', txs: 'transactions' };
async function seed(d) {
  for (const t of [...store.TABLES, 'history', 'outbox']) await db[t].clear();
  for (const [k, t] of Object.entries(TABLE_OF)) await db[t].bulkPut(d[k].map(r => ({ deleted: 0, updated_at: 1, ...r })));
  await db.household_prefs.bulkPut(Object.entries(d.prefs).map(([id, value]) => ({ id, value, deleted: 0, updated_at: 1 })));
  return B.loadAll();
}
const prefRow = id => db.household_prefs.get(id);
/** Before any roll: the fixture's budget with last month's roll still to run. */
const unrolled = () => { const d = stripped(fixture().d); const prefs = { ...d.prefs }; delete prefs['rolled:' + P1]; delete prefs.rolled_through; return { ...d, prefs, months: [asg('fun', P2, 20000), asg('gas', P1, 3000)] }; };

test('applyRoll writes the record in the roll\'s batch, and Undo removes it with the roll', async () => {
  let d = await seed(unrolled());
  const { plan, after } = F.planRoll(d, P1, P1, 'pay');
  await F.applyRoll(plan, 'pay', 'Card payoff');
  d = await B.loadAll();
  assert.equal(d.prefs['rolled:' + P1], after.prefs['rolled:' + P1]);
  assert.deepEqual(json(d.prefs['rolledby:' + P1]), { groc: { visa: 10000, shop: 5000, '=': 15000 } });
  assert.equal(d.prefs['rolledby:' + P1], after.prefs['rolledby:' + P1], 'planRoll\'s after data holds the same record');
  assert.equal(seen(d), seen(consolidate(after)), 'and shows the same numbers');
  assert.ok((await db.outbox.toArray()).some(o => o.row_id === 'rolledby:' + P1), 'it syncs like any setting');
  const [roll] = await store.historyList();
  assert.match(roll.label, /^Rolled \$150\.00 overspending/);
  await store.undoBatch(roll.batch);
  assert.equal((await prefRow('rolledby:' + P1)).deleted, 1);
  assert.equal((await prefRow('rolled:' + P1)).deleted, 1);
  d = await B.loadAll();
  assert.equal(d.prefs['rolledby:' + P1], undefined);
  assert.equal(seen(d), seen(unrolled()), 'back to before the roll');
});

test('a second roll of the same month adds to the record; undoing it brings the first record back', async () => {
  let d = await seed(unrolled());
  await F.applyRoll(F.planRoll(d, P1, P1, 'pay').plan, 'pay', 'Card payoff');
  const first = (await prefRow('rolledby:' + P1)).value;
  // A Store card purchase from last month entered late: Fuel ends that month $45.00 overspent on the card.
  await store.put('transactions', tx('shop', -4500, P1 + '-20', 'gas'));
  // And one more for Groceries, on Visa Demo, which the first roll had already emptied.
  await store.put('transactions', tx('visa', -2000, P1 + '-21', 'groc'));
  d = await B.loadAll();
  const { plan } = F.planRoll(d, P1, P1, 'pay');
  assert.deepEqual(plan[0].moves.map(x => [x.id, x.amount]).sort(), [['gas', 4500], ['groc', 2000]]);
  await F.applyRoll(plan, 'pay', 'Card payoff');
  d = await B.loadAll();
  assert.deepEqual(json(d.prefs['rolled:' + P1]), { groc: 17000, gas: 4500 });
  // Fuel's first roll that month: its split. Groceries had rolled: the $20.00 more, on the card it's on, is added.
  assert.deepEqual(json(d.prefs['rolledby:' + P1]), { groc: { visa: 12000, shop: 5000, '=': 17000 }, gas: { shop: 4500, '=': 4500 } });
  assert.equal(sumsMatch(d.prefs), null);
  const [roll] = await store.historyList();
  await store.undoBatch(roll.batch);
  assert.equal((await prefRow('rolledby:' + P1)).value, first);
  assert.equal((await prefRow('rolledby:' + P1)).deleted, 0);
  assert.deepEqual(json((await prefRow('rolled:' + P1)).value), { groc: 15000 });
});

test('a plan whose moves carry no split (not made by planRoll) writes no record, and the roll is worked out from history', async () => {
  await seed(unrolled());
  await F.applyRoll([{ month: P1, moves: [{ id: 'groc', amount: 15000, assigned: 0 }], total: 15000, payoffAssigned: -15000 }], 'pay', 'Card payoff');
  assert.equal(await prefRow('rolledby:' + P1), undefined);
  assert.equal(F.mergeRolledBy(null, [{ id: 'groc', amount: 1 }]), null);
  assert.equal(seen(await B.loadAll()), seen(stripped(fixture().d)));
});

test('the backfill freezes rolls that have no record: same numbers, once, not in History, and past-month edits stop re-dividing them', async () => {
  const old = stripped(fixture().d);
  let d = await seed(old);
  const was = seen(d);
  assert.equal(rta(d) - rta(assignCat(d, 'groc', 4000, P2)), 8000, 'before: the defect');
  assert.equal(await F.backfillRollSplits(d), 1);
  d = await B.loadAll();
  assert.deepEqual(json(d.prefs['rolledby:' + P1]), { groc: { visa: 10000, shop: 5000, '=': 15000 } });
  assert.equal(seen(d), was, 'no number changed');
  assert.equal(rta(d) - rta(assignCat(d, 'groc', 4000, P2)), 4000, 'after: the Add costs what it names');
  assert.equal((await store.historyList()).length, 0, 'nothing to undo');
  assert.ok((await db.outbox.toArray()).some(o => o.row_id === 'rolledby:' + P1), 'it syncs');
  // Again, with the fresh data and with the stale data another device (or this one, mid-redraw) still holds.
  const stamp = (await prefRow('rolledby:' + P1)).updated_at, value = (await prefRow('rolledby:' + P1)).value;
  assert.equal(await F.backfillRollSplits(d), 0);
  assert.equal(await F.backfillRollSplits(old), 0, 'stale data: storage already has the record');
  assert.equal((await prefRow('rolledby:' + P1)).updated_at, stamp);
  assert.equal((await prefRow('rolledby:' + P1)).value, value);
});

test('the backfill fills in only the categories a record lacks, and leaves a month alone when its roll changed since the data was read', async () => {
  // Fuel rolled too, by a device on an older version after this one recorded Groceries (as it was then: all Visa Demo's).
  const base = stripped(fixture().d);
  const d0 = { ...base, months: [...base.months.filter(b => !(b.category_id === 'pay' && b.month === P1)), asg('pay', P1, -15700)], txs: [...base.txs, tx('shop', -700, P1 + '-22', 'gas')],
    prefs: { ...base.prefs, ['rolled:' + P1]: JSON.stringify({ groc: 15000, gas: 700 }), ['rolledby:' + P1]: JSON.stringify({ groc: { visa: 15000, '=': 15000 } }) } };
  let d = await seed(d0);
  assert.equal(await F.backfillRollSplits(d), 1);
  assert.deepEqual(json((await prefRow('rolledby:' + P1)).value), { groc: { visa: 15000, '=': 15000 }, gas: { shop: 700, '=': 700 } });
  // The roll was undone on this device after `stale` was loaded: nothing is written for it.
  const stale = await seed(stripped(d0));
  await store.put('household_prefs', { id: 'rolled:' + P1, value: '{}', deleted: 1 });
  assert.equal(await F.backfillRollSplits(stale), 0);
  assert.equal(await prefRow('rolledby:' + P1), undefined);
});

test('autoRoll runs the backfill, also with rolling switched off since', async () => {
  const old = stripped(fixture().d);
  let d = await seed({ ...old, prefs: { ...old.prefs, roll_card_overspending: '0' } });
  const r = await F.autoRoll(d);
  assert.equal(r.rolled, 0);
  assert.deepEqual(json((await prefRow('rolledby:' + P1)).value), { groc: { visa: 10000, shop: 5000, '=': 15000 } });
});

// ---- (5) import, copy, merge ----------------------------------------------------------------------------
const C = await import('../src/connect.js');
const exported = d => ({
  accounts: d.accounts, category_groups: d.groups, categories: d.categories, budget_months: d.months, transactions: d.txs, scheduled: [], payee_rules: [],
  household_prefs: Object.entries(d.prefs).map(([id, value]) => ({ id, value, deleted: 0, updated_at: 5 })),
});
const loaded = x => ({ accounts: x.accounts, groups: x.category_groups, categories: x.categories, months: x.budget_months, txs: x.transactions, scheduled: [], rules: [], prefs: Object.fromEntries(x.household_prefs.filter(r => !r.deleted).map(r => [r.id, r.value])) });

test('the record has a PREF_IDS rule: category ids and card ids both follow a re-pointing', () => {
  assert.equal(F.prefRule('rolledby:2026-10').prefix, 'rolledby:');
  assert.equal(F.prefRule('rolled:2026-10').prefix, 'rolled:');
  const map = id => ({ groc: 'G2', visa: 'V2', shop: 'S2' })[id] || id;
  const row = F.remapPref({ id: 'rolledby:2026-10', value: JSON.stringify({ groc: { visa: 100, shop: 50 }, gas: { shop: 7 } }) }, map);
  assert.equal(row.id, 'rolledby:2026-10');
  assert.deepEqual(json(row.value), { G2: { V2: 100, S2: 50 }, gas: { S2: 7 } });
  // Values that aren't a record are left as they are.
  for (const value of ['{not json', '', '[1,2]', '{"groc":5}', 'null']) assert.doesNotThrow(() => F.remapPref({ id: 'rolledby:2026-10', value }, map));
  assert.deepEqual(json(F.remapPref({ id: 'rolledby:2026-10', value: '{"groc":5}' }, map).value), { G2: 5 });
});

test('export, then import as a copy (fresh ids): the record comes across re-pointed and every number is the same', () => {
  const d = fixture().d;
  const raw = JSON.parse(JSON.stringify(exported(d)));
  const same = loaded(raw);
  assert.equal(seen(same), seen(d), 'a plain round trip');
  const copy = F.freshIds(raw);
  const back = loaded(copy);
  const id = (t, old) => copy[t][raw[t].findIndex(r => r.id === old)].id;
  assert.notEqual(id('accounts', 'visa'), 'visa');
  assert.deepEqual(json(back.prefs['rolledby:' + P1]), { [id('categories', 'groc')]: { [id('accounts', 'visa')]: 10000, [id('accounts', 'shop')]: 5000, '=': 15000 } });
  const strip = s => s.replace(/"[^"]*"/g, '""');   // the numbers, without the ids
  assert.equal(strip(seen(back)), strip(seen(d)));
  const add = assignCat(back, id('categories', 'groc'), 4000, P2);
  assert.equal(rta(back) - rta(add), 4000, 'the copy keeps the frozen split');
});

/** Another budget with the same names, its own ids: Groceries rolled $30.00 last month, all on its Visa Demo. */
const serverBudget = (withRecord = true) => ({
  accounts: [{ id: 's-chk', name: 'Demo Checking', type: 'checking', on_budget: 1, sort: 0 }, { id: 's-visa', name: 'Visa Demo', type: 'credit', on_budget: 1, sort: 1 }],
  category_groups: [{ id: 's-g', name: 'Everyday', sort: 0, is_income: 0 }, { id: 's-d', name: 'Debt', sort: 1, is_income: 0 }],
  categories: [{ id: 's-groc', group_id: 's-g', name: 'Groceries', sort: 0 }, { id: 's-pay', group_id: 's-d', name: 'Card payoff', sort: 1 }],
  budget_months: [{ id: 's-b1', category_id: 's-groc', month: P1, assigned: 3000, deleted: 0 }, { id: 's-b2', category_id: 's-pay', month: P1, assigned: -3000, deleted: 0 }],
  transactions: [{ id: 's-t1', account_id: 's-visa', amount: -3000, date: P1 + '-08', category_id: 's-groc', payee: 'Demo Shop' }],
  scheduled: [], payee_rules: [],
  household_prefs: [
    { id: 'payoff_category_id', value: 's-pay', updated_at: 9 }, { id: 'roll_card_overspending', value: '1', updated_at: 9 }, { id: 'rolled_through', value: P1, updated_at: 9 },
    { id: 'rolled:' + P1, value: JSON.stringify({ 's-groc': 3000 }), updated_at: 9 },
    ...(withRecord ? [{ id: 'rolledby:' + P1, value: JSON.stringify({ 's-groc': { 's-visa': 3000, '=': 3000 } }), updated_at: 9 }] : []),
  ],
});
const sent = (plan, id) => plan.rows.household_prefs.find(r => r.id === id);

test('joining another budget: the records add per category per card, as rolled: adds per category', () => {
  const phone = exported(fixture().d), server = serverBudget();
  const plan = C.planMerge(C.idsForTarget(phone, server), server);
  assert.deepEqual(json(sent(plan, 'rolled:' + P1).value), { 's-groc': 18000 });
  const by = json(sent(plan, 'rolledby:' + P1).value);
  const shop = plan.rows.accounts.find(a => a.name === 'Store card').id;
  assert.deepEqual(by, { 's-groc': { 's-visa': 13000, [shop]: 5000, '=': 18000 } });
});

test('joining another budget: a category only one side has a record for gets none (worked out from the merged history until the backfill), never half a record', () => {
  // The server's roll has no record (made by an older version).
  let server = serverBudget(false), phone = exported(fixture().d);
  let plan = C.planMerge(C.idsForTarget(phone, server), server);
  assert.deepEqual(json(sent(plan, 'rolled:' + P1).value), { 's-groc': 18000 });
  assert.equal(sent(plan, 'rolledby:' + P1), undefined, 'the phone\'s record alone would cover $150.00 of $180.00');
  // The phone's has none: the server's record no longer covers the sum, so it's emptied for that category.
  server = serverBudget(); phone = exported(stripped(fixture().d));
  plan = C.planMerge(C.idsForTarget(phone, server), server);
  assert.deepEqual(json(sent(plan, 'rolledby:' + P1).value), {});
  // A category only the phone rolled keeps its record next to it.
  server = serverBudget();
  server.categories.push({ id: 's-fuel', group_id: 's-g', name: 'Fuel', sort: 2 });
  const d = fixture().d;
  phone = exported({ ...d, prefs: { ...d.prefs, ['rolled:' + P1]: JSON.stringify({ groc: 15000, gas: 700 }), ['rolledby:' + P1]: JSON.stringify({ groc: { visa: 10000, shop: 5000, '=': 15000 }, gas: { shop: 700, '=': 700 } }) } });
  plan = C.planMerge(C.idsForTarget(phone, server), server);
  const shop = plan.rows.accounts.find(a => a.name === 'Store card').id;
  assert.deepEqual(json(sent(plan, 'rolledby:' + P1).value), { 's-groc': { 's-visa': 13000, [shop]: 5000, '=': 18000 }, 's-fuel': { [shop]: 700, '=': 700 } });
});

test('reconnecting to the same budget (and an ordinary sync) never adds a record to itself: the newest write of the key stands', () => {
  const d = fixture().d, phone = exported(d), server = JSON.parse(JSON.stringify(phone));
  // Both sides backfilled the same roll; the phone a little later.
  phone.household_prefs = phone.household_prefs.map(r => (r.id === 'rolledby:' + P1 ? { ...r, updated_at: 8 } : r));
  const plan = C.planMerge(C.idsForTarget(phone, server), server);
  const up = sent(plan, 'rolledby:' + P1);
  assert.deepEqual(json(up.value), { groc: { visa: 10000, shop: 5000, '=': 15000 } }, 'as it was, not doubled');
  assert.equal(sent(plan, 'rolled:' + P1), undefined, 'unchanged rows don\'t go up');
  const same = C.planMerge(C.idsForTarget(exported(d), server), server);
  assert.equal(sent(same, 'rolledby:' + P1), undefined);
});

// ---- (6) a record that names something gone -------------------------------------------------------------
test('a record naming a deleted card, an off-budget card or a deleted category doesn\'t break any page; those shares are skipped', () => {
  const d = fixture().d;
  const noShop = { ...d, accounts: d.accounts.filter(a => a.id !== 'shop'), txs: d.txs.filter(t => t.account_id !== 'shop') };
  assert.doesNotThrow(() => seen(noShop));
  assert.deepEqual(JSON.parse(putIn(noShop)), [['visa', 10000]]);
  const offBudget = { ...d, accounts: d.accounts.map(a => (a.id === 'shop' ? { ...a, on_budget: 0 } : a)) };
  assert.doesNotThrow(() => seen(offBudget));
  assert.deepEqual(JSON.parse(putIn(offBudget)), [['visa', 10000]]);
  const noCat = { ...d, categories: d.categories.filter(c => c.id !== 'groc') };
  assert.doesNotThrow(() => seen(noCat));
  // Records that aren't what they should be: read as far as they make sense, else worked out from history.
  for (const value of ['{not json', '', 'null', '[]', '7', JSON.stringify({ groc: 5 }), JSON.stringify({ groc: null }), JSON.stringify({ groc: { visa: 'x', nobody: 12, shop: null } }), JSON.stringify({ other: { visa: 1 } })]) {
    const odd = { ...d, prefs: { ...d.prefs, ['rolledby:' + P1]: value } };
    assert.doesNotThrow(() => seen(odd), value);
    assert.ok(Number.isFinite(rta(odd)), value);
  }
  assert.equal(seen({ ...d, prefs: { ...d.prefs, ['rolledby:' + P1]: '{not json' } }), seen(d), 'an unreadable record falls back to the derivation');
  assert.equal(seen({ ...d, prefs: { ...d.prefs, ['rolledby:' + P1]: JSON.stringify({ other: { visa: 1 } }) } }), seen(d), 'so does a category missing from it');
});

// ---- (7) a record that outlived its roll -----------------------------------------------------------------
// The backfill writes a record outside History, so Undo of a roll made by an older version removes
// 'rolled:<month>' and leaves 'rolledby:<month>'. Whether a category had rolled is read from 'rolled:' only.
const oldPlan = plan => plan.map(p => ({ ...p, moves: p.moves.map(({ split, splitAll, splitOf, ...x }) => x) }));   // as 1.75.3 rolled: no shares
const WHOLE = JSON.stringify({ groc: { visa: 10000, shop: 5000, '=': 15000 } });

test('a record left by a roll undone since is replaced, not added to, when the month rolls again; Undo and Redo of that roll keep the numbers', async () => {
  let d = await seed(unrolled());
  const never = seen(d);
  await F.applyRoll(oldPlan(F.planRoll(d, P1, P1, 'pay').plan), 'pay', 'Card payoff');
  d = await B.loadAll();
  const once = seen(d);
  assert.equal(await F.backfillRollSplits(d), 1);
  let [roll] = await store.historyList();
  await store.undoBatch(roll.batch);
  d = await B.loadAll();
  assert.equal(d.prefs['rolled:' + P1], undefined);
  assert.equal(d.prefs['rolledby:' + P1], WHOLE, 'the record is still there');
  assert.ok(seen(d) === never, 'undone and not rolled again: as if it never rolled');
  // planRoll's own picture of the budget after the roll starts the record fresh too.
  const { plan, after } = F.planRoll(d, P1, P1, 'pay');
  assert.equal(after.prefs['rolledby:' + P1], WHOLE);
  await F.applyRoll(plan, 'pay', 'Card payoff');
  d = await B.loadAll();
  assert.equal(d.prefs['rolled:' + P1], JSON.stringify({ groc: 15000 }));
  assert.equal(d.prefs['rolledby:' + P1], WHOLE, 'not $300.00 on record for $150.00 rolled');
  assert.equal(sumsMatch(d.prefs), null);
  assert.ok(seen(d) === once, 'the same numbers as the one roll');
  [roll] = await store.historyList();
  await store.undoBatch(roll.batch);
  d = await B.loadAll();
  assert.ok(d.prefs['rolled:' + P1] === undefined && seen(d) === never, 'Undo: as if it never rolled');
  await store.redo();
  d = await B.loadAll();
  assert.equal(d.prefs['rolledby:' + P1], WHOLE);
  assert.ok(seen(d) === once, 'Redo: the one roll again');
});

test('mergeRolledBy: only rolled: says a category had rolled; shares for one it doesn\'t have are replaced or dropped', () => {
  const stale = JSON.stringify({ groc: { visa: 10000, shop: 5000, '=': 15000 }, fun: { visa: 700, '=': 700 } });
  const first = [{ id: 'groc', amount: 15000, split: { visa: 10000, shop: 5000 }, splitAll: { visa: 10000, shop: 5000 }, splitOf: 15000 }];
  // No rolled: record at all (absent or deleted): the record starts fresh.
  assert.equal(F.mergeRolledBy(stale, first, null), WHOLE);
  assert.equal(F.mergeRolledBy(stale, first), WHOLE);
  // rolled: has other categories only, or this one at 0: its old shares are replaced; Hobbies' (not in rolled:) go.
  assert.equal(F.mergeRolledBy(stale, first, { gas: 700 }), WHOLE);
  assert.equal(F.mergeRolledBy(stale, first, { groc: 0 }), WHOLE);
  // rolled: has it, but less than the shares on record sum to: they can't be its split, replaced by the split of everything.
  const more = [{ id: 'groc', amount: 2000, split: { visa: 2000 }, splitAll: { visa: 3000, shop: 5000 }, splitOf: 8000 }];
  assert.equal(F.mergeRolledBy(stale, more, { groc: 6000 }), JSON.stringify({ groc: { visa: 3000, shop: 5000, '=': 8000 } }));
  // The roll changed between plan and write (the plan divided another total): left out, to be worked out from history.
  assert.equal(F.mergeRolledBy(stale, more, { groc: 4000 }), '{}');
  assert.equal(F.mergeRolledBy(null, more, null), '{}');
  // A plan without shares (an older version's) takes out the shares it makes wrong, and writes nothing otherwise.
  assert.equal(F.mergeRolledBy(WHOLE, [{ id: 'groc', amount: 2000 }], { groc: 15000 }), '{}');
  assert.equal(F.mergeRolledBy(WHOLE, [{ id: 'gas', amount: 2000 }], { groc: 15000 }), null);
});

test('a second roll of a month whose rolled: record is live still adds to the shares on record', () => {
  const second = [{ id: 'groc', amount: 2000, split: { visa: 2000 }, splitAll: { visa: 12000, shop: 5000 }, splitOf: 17000 }, { id: 'gas', amount: 4500, split: { shop: 4500 }, splitAll: { shop: 4500 }, splitOf: 4500 }];
  assert.equal(F.mergeRolledBy(WHOLE, second, { groc: 15000 }), JSON.stringify({ groc: { visa: 12000, shop: 5000, '=': 17000 }, gas: { shop: 4500, '=': 4500 } }));
  // A partial record (part of the roll on no card) is added to as well, and stays partial.
  assert.equal(F.mergeRolledBy(JSON.stringify({ groc: { shop: 5000, '=': 15000 } }), second.slice(0, 1), { groc: 15000 }), JSON.stringify({ groc: { shop: 5000, visa: 2000, '=': 17000 } }));
  assert.equal(F.mergeRolledBy(JSON.stringify({ groc: { '=': 15000 } }), second.slice(0, 1), { groc: 15000 }), JSON.stringify({ groc: { visa: 2000, '=': 17000 } }));
  // Through planRoll, on a budget that rolled the month once: a late $20.00 of Groceries on Visa Demo.
  const d = fixture().d;
  const { after } = F.planRoll({ ...d, txs: [...d.txs, tx('visa', -2000, P1 + '-21', 'groc')] }, P1, P1, 'pay');
  assert.equal(after.prefs['rolled:' + P1], JSON.stringify({ groc: 17000 }));
  assert.equal(after.prefs['rolledby:' + P1], JSON.stringify({ groc: { visa: 12000, shop: 5000, '=': 17000 } }));
});

test('a record that sums to more than rolled is not used (the roll is worked out from history), and the backfill writes it again', async () => {
  const good = fixture().d, derived = seen(stripped(good));
  assert.ok(seen(good) === derived, 'the fixture: record and derivation agree');
  for (const bad of [{ groc: { visa: 20000, shop: 10000, '=': 15000 } }, { groc: { visa: 15001, '=': 15000 } }, { groc: { visa: 20000, shop: -6000, nobody: 1001, '=': 15000 } }, { groc: { visa: -1, '=': 15000 } }]) {
    const d0 = { ...good, prefs: { ...good.prefs, ['rolledby:' + P1]: JSON.stringify(bad) } };
    assert.ok(seen(d0) === derived, JSON.stringify(bad));
    assert.equal(JSON.stringify(B.rollSplits(d0, M)[P1].groc), JSON.stringify({ visa: 10000, shop: 5000 }));
    let d = await seed(d0);
    assert.equal(await F.backfillRollSplits(d), 1, JSON.stringify(bad));
    d = await B.loadAll();
    assert.equal(d.prefs['rolledby:' + P1], WHOLE);
    assert.ok(seen(d) === derived, 'no number changed');
    assert.equal(await F.backfillRollSplits(d), 0);
    assert.equal((await store.historyList()).length, 0, 'not in History');
  }
  // Stale data (read before another device repaired it): the record in storage fits, so it's left alone.
  const d0 = { ...good, prefs: { ...good.prefs, ['rolledby:' + P1]: JSON.stringify({ groc: { visa: 30000, '=': 15000 } }) } };
  await seed({ ...good, prefs: { ...good.prefs, ['rolledby:' + P1]: JSON.stringify({ groc: { visa: 15000, '=': 15000 } }) } });
  assert.equal(await F.backfillRollSplits(d0), 0);
  assert.equal((await prefRow('rolledby:' + P1)).value, JSON.stringify({ groc: { visa: 15000, '=': 15000 } }));
});

test('a record that sums to less than rolled, or holds nothing, is still the record: used as it is and left alone by the backfill', async () => {
  const good = fixture().d;
  for (const part of [{ groc: { shop: 5000, '=': 15000 } }, { groc: { visa: 4000, shop: 1, '=': 15000 } }, { groc: { '=': 15000 } }, { groc: { visa: 15000, '=': 15000 } }]) {
    const value = JSON.stringify(part), d0 = { ...good, prefs: { ...good.prefs, ['rolledby:' + P1]: value } };
    assert.equal(JSON.stringify(B.rollSplits(d0, M)[P1].groc), JSON.stringify(B.rollShares(part.groc)), value);
    assert.equal(JSON.stringify(JSON.parse(putIn(d0, M)).filter(([, c]) => c)), JSON.stringify(Object.entries(B.rollShares(part.groc)).sort()), value);
    const d = await seed(d0);
    assert.equal(await F.backfillRollSplits(d), 0, value);
    assert.equal((await prefRow('rolledby:' + P1)).value, value);
  }
});

test('rollRecordFits: between nothing and what rolled, whichever sign that has', () => {
  const fits = [[{ visa: 100 }, 100], [{ visa: 60, shop: 39 }, 100], [{}, 100], [{ visa: 101, shop: -1 }, 100], [{}, 0], [{}, -500], [{ visa: -200 }, -500], [{ visa: -500 }, -500]];
  const not = [[{ visa: 101 }, 100], [{ visa: -1 }, 100], [{ visa: 1 }, 0], [{ visa: 1 }, -500], [{ visa: -501 }, -500], [{ visa: 'x' }, 100], [{ visa: null }, 100], [null, 100], [5, 100], [[], 100], [{ visa: 1 }, undefined], [{}, 'x']];
  // Each written for `all` ('='), so it's the shares that decide here.
  const forAll = (s, all) => (s && typeof s === 'object' && !Array.isArray(s) ? { ...s, '=': all } : s);
  for (const [s, all] of fits) assert.ok(B.rollRecordFits(forAll(s, all), all) === true, JSON.stringify([s, all]));
  for (const [s, all] of not) assert.ok(B.rollRecordFits(forAll(s, all), all) === false, JSON.stringify([s, all]));
});

test('joining another budget: a record the phone kept for a month it has no roll for is not sent; one that can\'t be its side\'s split counts as none', () => {
  // The phone undid its roll (the record stayed); the server rolled that month with an older version (no record).
  const d = fixture().d, noRoll = { ...d.prefs }; delete noRoll['rolled:' + P1];
  let server = serverBudget(false), phone = exported({ ...d, prefs: noRoll });
  let plan = C.planMerge(C.idsForTarget(phone, server), server);
  assert.equal(sent(plan, 'rolledby:' + P1), undefined, 'it would have become the record of the server\'s $30.00');
  assert.equal(sent(plan, 'rolled:' + P1), undefined);
  // The phone's record sums to twice what it rolled: no summed record, the split comes from the merged history.
  server = serverBudget(); phone = exported({ ...d, prefs: { ...d.prefs, ['rolledby:' + P1]: JSON.stringify({ groc: { visa: 20000, shop: 10000, '=': 15000 } }) } });
  plan = C.planMerge(C.idsForTarget(phone, server), server);
  assert.equal(sent(plan, 'rolled:' + P1).value, JSON.stringify({ 's-groc': 18000 }));
  assert.equal(sent(plan, 'rolledby:' + P1).value, '{}');
});

// ---- (8) the total a record was written for ('=') ---------------------------------------------------------
// Each category's record names the 'rolled:<month>' amount its shares divide. The reader uses it only for
// exactly that amount, so shares left by another roll of the month can't pass for this one's, whatever they sum to.
const recOf = d => json(d.prefs['rolledby:' + P1]).groc;

test('a record written for another total is not used, even when its shares would fit; the backfill repairs it once', async () => {
  const good = fixture().d, derived = seen(stripped(good));
  // $150.00 rolled. Shares that sum to less (a smaller roll's, undone since), to exactly it, and none: all "fit" by sum.
  for (const wrong of [{ shop: 9000, '=': 9000 }, { shop: 15000, '=': 14999 }, { shop: 15000, '=': 15001 }, { '=': 0 }, { shop: 5000, '=': '15000' }, { shop: 5000, '=': null }]) {
    const d0 = { ...good, prefs: { ...good.prefs, ['rolledby:' + P1]: JSON.stringify({ groc: wrong }) } };
    assert.ok(B.rollRecordFits(wrong, 15000) === false, JSON.stringify(wrong));
    assert.equal(JSON.stringify(B.rollSplits(d0, M)[P1].groc), JSON.stringify({ visa: 10000, shop: 5000 }), JSON.stringify(wrong));
    assert.ok(seen(d0) === derived, 'the pages read the derivation: ' + JSON.stringify(wrong));
    let d = await seed(d0);
    assert.equal(await F.backfillRollSplits(d), 1, JSON.stringify(wrong));
    d = await B.loadAll();
    assert.equal(d.prefs['rolledby:' + P1], WHOLE);
    assert.ok(seen(d) === derived, 'no number changed');
    assert.equal(await F.backfillRollSplits(d), 0, 'once');
    assert.equal((await store.historyList()).length, 0, 'not in History');
  }
});

test('a record with no total (no \'=\') is not used: worked out from history, then written again with it', async () => {
  const good = fixture().d, derived = seen(stripped(good));
  // The same shares the roll wrote, and others that would re-divide it: neither is read.
  for (const bare of [{ visa: 10000, shop: 5000 }, { shop: 15000 }, {}]) {
    const d0 = { ...good, prefs: { ...good.prefs, ['rolledby:' + P1]: JSON.stringify({ groc: bare }) } };
    assert.equal(JSON.stringify(B.rollSplits(d0, M)[P1].groc), JSON.stringify({ visa: 10000, shop: 5000 }), JSON.stringify(bare));
    assert.ok(seen(d0) === derived, JSON.stringify(bare));
    let d = await seed(d0);
    assert.equal(await F.backfillRollSplits(d), 1);
    d = await B.loadAll();
    assert.equal(d.prefs['rolledby:' + P1], WHOLE);
    assert.equal(await F.backfillRollSplits(d), 0);
  }
});

test('\'=\' is never a card: no share, no card and no page number comes from it', () => {
  const d = fixture().d;
  assert.equal(recOf(d)['='], 15000);
  assert.equal(JSON.stringify(B.rollSplits(d, M)[P1].groc), JSON.stringify({ visa: 10000, shop: 5000 }));
  assert.equal(JSON.stringify(B.rollShares(recOf(d))), JSON.stringify({ visa: 10000, shop: 5000 }));
  assert.equal(putIn(d), JSON.stringify([['shop', 5000], ['visa', 10000]]));
  // An account that somehow had that id would still get nothing from the key.
  const odd = { ...d, accounts: [...d.accounts, { id: '=', name: 'Gold Demo', type: 'credit', on_budget: 1, sort: 9 }] };
  assert.ok(!('=' in B.payoffHeld(odd, M, availOf(odd, M)).byCard) || B.payoffHeld(odd, M, availOf(odd, M)).byCard['='].putIn === 0);
  assert.ok(rta(odd) === rta(d));
  // Generated budgets, nothing edited: with the records (each with its '=') every page from this month on is the derivation's.
  const bad = [];
  let cats = 0;
  for (let i = 0; i < budgets.length; i++) {
    const g = budgets[i], old = stripped(g);
    for (const k of byKeys(g)) for (const [cid, by] of Object.entries(json(g.prefs[k]))) { cats++; if (by['='] !== json(g.prefs['rolled:' + k.slice(9)])[cid]) bad.push(`seed ${i + 1} ${k} ${cid}: written for ${by['=']}`); }
    for (const m of [M, N]) {
      if (page(g, m) !== page(old, m)) bad.push(`seed ${i + 1} ${m}: a number differs from the derivation`);
      for (const byCat of Object.values(B.rollSplits(g, m))) for (const s of Object.values(byCat)) if ('=' in s) bad.push(`seed ${i + 1} ${m}: '=' handed on as a share`);
      if ('=' in B.payoffHeld(g, m, availOf(g, m)).byCard || '=' in B.coverageAll(g, m)) bad.push(`seed ${i + 1} ${m}: '=' counted as a card`);
    }
  }
  assert.ok(cats > 200, 'categories on record: ' + cats);
  assert.equal(bad.length, 0, `${bad.length} failing, e.g.\n  ${bad.slice(0, 5).join('\n  ')}`);
});

test('re-pointing ids keeps \'=\' as it is: remapPref, a copy with fresh ids, and the ids a phone takes to another budget', () => {
  const every = id => 'x-' + id;   // a map that renames whatever it's given
  const row = F.remapPref({ id: 'rolledby:2026-10', value: JSON.stringify({ groc: { visa: 100, shop: 50, '=': 150 }, gas: { '=': 7 } }) }, every);
  assert.equal(row.value, JSON.stringify({ 'x-groc': { 'x-visa': 100, 'x-shop': 50, '=': 150 }, 'x-gas': { '=': 7 } }));
  // Export JSON, import as a copy, export that and import it again: the record is still the one the pages read.
  const d = fixture().d;
  let x = JSON.parse(JSON.stringify(exported(d)));
  for (let i = 0; i < 2; i++) {
    x = JSON.parse(JSON.stringify(F.freshIds(x)));
    const back = loaded(x), key = 'rolledby:' + P1;
    const [cid] = Object.keys(json(back.prefs[key])), by = json(back.prefs[key])[cid];
    assert.equal(by['='], 15000, 'round ' + i);
    assert.ok(B.rollRecordFits(by, json(back.prefs['rolled:' + P1])[cid]), 'round ' + i);
    assert.equal(Object.values(B.rollSplits(back, M)[P1][cid]).sort((a, b) => a - b).join(), '5000,10000');
    assert.equal(rta(back), rta(d));
    assert.equal(rta(back) - rta(assignCat(back, cid, 4000, P2)), 4000, 'the copy keeps the frozen split');
  }
  const sentUp = C.idsForTarget(exported(d), serverBudget()).household_prefs.find(r => r.id === 'rolledby:' + P1);
  assert.equal(Object.values(json(sentUp.value))[0]['='], 15000);
});

test('a second roll of the month adds what it moved to \'=\', so the record stays the one for rolled:', async () => {
  let d = await seed(unrolled());
  await F.applyRoll(F.planRoll(d, P1, P1, 'pay').plan, 'pay', 'Card payoff');
  assert.equal((await prefRow('rolledby:' + P1)).value, WHOLE);
  await store.put('transactions', tx('visa', -2000, P1 + '-21', 'groc'));
  d = await B.loadAll();
  const { plan, after } = F.planRoll(d, P1, P1, 'pay');
  await F.applyRoll(plan, 'pay', 'Card payoff');
  d = await B.loadAll();
  assert.equal(d.prefs['rolled:' + P1], JSON.stringify({ groc: 17000 }));
  assert.equal(d.prefs['rolledby:' + P1], JSON.stringify({ groc: { visa: 12000, shop: 5000, '=': 17000 } }));
  assert.equal(after.prefs['rolledby:' + P1], d.prefs['rolledby:' + P1]);
  assert.ok(B.rollRecordFits(recOf(d), 17000) && seen(d) === seen(stripped(d)), 'used, and the same as the derivation');
  assert.equal(await F.backfillRollSplits(d), 0);
  // A device on a version that writes no shares rolls the month a third time: rolled: grows, the record doesn't.
  await store.put('transactions', tx('shop', -1000, P1 + '-23', 'groc'));
  d = await B.loadAll();
  await F.applyRoll(oldPlan(F.planRoll(d, P1, P1, 'pay').plan), 'pay', 'Card payoff');
  await store.setPref('rolledby:' + P1, JSON.stringify({ groc: { visa: 12000, shop: 5000, '=': 17000 } }));   // that version leaves the key as it found it
  d = await B.loadAll();
  assert.equal(d.prefs['rolled:' + P1], JSON.stringify({ groc: 18000 }));
  assert.ok(seen(d) === seen(stripped(d)), 'the $170.00 record is not read for $180.00');
  assert.equal(await F.backfillRollSplits(d), 1);
  d = await B.loadAll();
  assert.equal(recOf(d)['='], 18000);
  assert.ok(seen(d) === seen(stripped(d)));
});

test('joining a budget that holds a record for a month it never rolled (left over): the phone\'s roll goes up with the phone\'s own record', () => {
  const d = fixture().d;
  const join = (left, phonePrefs = d.prefs) => {
    const server = serverBudget(false);
    server.household_prefs = server.household_prefs.filter(r => r.id !== 'rolled:' + P1);
    if (left) server.household_prefs.push({ id: 'rolledby:' + P1, value: left, updated_at: 9 });
    const plan = C.planMerge(C.idsForTarget(exported({ ...d, prefs: phonePrefs }), server), server);
    return { plan, shop: plan.rows.accounts.find(a => a.name === 'Store card').id };
  };
  const clean = join(null);
  const want = JSON.stringify({ 's-groc': { 's-visa': 10000, [clean.shop]: 5000, '=': 15000 } });
  assert.equal(sent(clean.plan, 'rolledby:' + P1).value.replace(clean.shop, 'S'), want.replace(clean.shop, 'S'));
  // Left over in every form: shares that would fit, shares that wouldn't, written for the very amount the phone rolled, unreadable.
  for (const left of ['{"s-groc":{"s-visa":3000}}', '{"s-groc":{"s-visa":3000,"=":3000}}', '{"s-groc":{"s-visa":99000,"=":99000}}', '{"s-groc":{"s-visa":15000,"=":15000}}', '{}', '{not json']) {
    const { plan, shop } = join(left);
    assert.equal(sent(plan, 'rolled:' + P1).value, JSON.stringify({ 's-groc': 15000 }), left);
    const up = sent(plan, 'rolledby:' + P1);
    assert.ok(up && !up.deleted, 'nothing went up for ' + left);
    assert.equal(up.value.replace(shop, 'S'), want.replace(clean.shop, 'S'), left);
  }
  // The phone has no record of its own for that roll (or one for another total): the left-over is emptied, never kept.
  for (const mine of [null, JSON.stringify({ groc: { visa: 10000, shop: 5000 } }), JSON.stringify({ groc: { visa: 9000, '=': 9000 } })]) {
    const prefs = { ...d.prefs }; if (mine) prefs['rolledby:' + P1] = mine; else delete prefs['rolledby:' + P1];
    const { plan } = join('{"s-groc":{"s-visa":15000,"=":15000}}', prefs);
    assert.equal(sent(plan, 'rolledby:' + P1).value, '{}', String(mine));
  }
});
