// QA (independent of the builders' roll-split.test.mjs and paid-before-roll.test.mjs): the per-card roll record
// ('rolledby:<month>') through the real store, export/import, joining another budget, and the card paid before its
// month-end roll. Fictional data only. Run from budget/web:  node --no-warnings --test test/qa-roll-records.test.mjs
// Never assert.equal/deepEqual on big objects here: compare strings/numbers with assert.ok(a === b, msg).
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
// QA-R1 to R6 and QA-S5 roll as v1.75.4 and earlier did (qa-oldroll.mjs: the whole card part, split as history gives it): such rolls are
// on record in real budgets and must keep reading as they did. A roll made now leaves what a payment has paid in its
// category and records the cards that still owe what moved, so its record is no longer history's split when a card was
// paid before it (paid-overspend.test.mjs).
const FOLD = (await import('./qa-oldroll.mjs')).withOldRoll(B, F);
const C = await import('../src/connect.js');
const { gen, strip, consolidate, asg } = await import('./qa-rollgen.mjs');
const { db } = store;

const M = B.ym(), P1 = B.addMonths(M, -1), P2 = B.addMonths(M, -2), P3 = B.addMonths(M, -3), N = B.addMonths(M, 1), N2 = B.addMonths(M, 2);
const PAGES = [P3, P2, P1, M, N, N2];
const rows = (d, m) => B.monthView(d, m).groups.flatMap(g => g.rows);
const rta = (d, m = M) => B.monthView(d, m).ready_to_assign;
const page = (d, m) => JSON.stringify([rta(d, m), rows(d, m).map(r => [r.name, r.available]), Object.values(B.coverageAll(d, m)).map(c => [c.debt, c.ready, c.rolled])]);
const seen = (d, pages = PAGES) => pages.map(m => page(d, m)).join('\n');
const J = v => JSON.parse(v);
/** Every category of every 'rolled:M' that has a record: the record's shares sum to what rolled. Returns the first mismatch. */
const sumsOff = prefs => {
  for (const [k, v] of Object.entries(prefs)) {
    if (!k.startsWith('rolled:')) continue;
    let by = {}; try { by = J(prefs['rolledby:' + k.slice(7)] || '{}') || {}; } catch {}
    for (const [cid, amt] of Object.entries(J(v))) if (by[cid] && typeof by[cid] === 'object') { const got = Object.values(B.rollShares(by[cid])).reduce((s, x) => s + x, 0); if (got !== amt) return `${k} ${cid}: the record holds ${got}, ${amt} rolled`; }
  }
  return null;
};
const TABLE_OF = { accounts: 'accounts', groups: 'category_groups', categories: 'categories', months: 'budget_months', txs: 'transactions' };
let bm = 0;
async function seed(d) {
  for (const t of [...store.TABLES, 'history', 'outbox']) await db[t].clear();
  for (const [k, t] of Object.entries(TABLE_OF)) await db[t].bulkPut(d[k].map(r => ({ deleted: 0, updated_at: 1, ...(k === 'months' ? { id: 'bm' + (++bm) } : {}), ...r })));
  await db.household_prefs.bulkPut(Object.entries(d.prefs).map(([id, value]) => ({ id, value, deleted: 0, updated_at: 1 })));
  return B.loadAll();
}
const pref = async id => { const r = await db.household_prefs.get(id); return r && !r.deleted ? r.value : null; };
const counts = async () => [await db.history.count(), await db.outbox.count()].join('/');

// ---- hand-made: Demo Checking, Visa Demo, Store card ------------------------------------------------------
let k = 0;
const tx = (acct, cents, date, cat, extra = {}) => ({ id: 'q' + String(++k).padStart(4, '0'), account_id: acct, amount: cents, date, category_id: cat, payee: 'Demo Shop', created_at: k, cleared: 0, ...extra });
const pay = (card, cents, date) => { const id = 'qp' + (++k); return [tx('chk', -cents, date, null, { transfer_id: id, payee: 'Transfer' }), tx(card, cents, date, null, { transfer_id: id, payee: 'Transfer' })]; };
const blank = (txs, months = []) => ({
  accounts: [{ id: 'chk', name: 'Demo Checking', type: 'checking', on_budget: 1, sort: 0 }, { id: 'visa', name: 'Visa Demo', type: 'credit', on_budget: 1, sort: 1 }, { id: 'shop', name: 'Store card', type: 'credit', on_budget: 1, sort: 2 }],
  groups: [{ id: 'g', name: 'Everyday', sort: 0, is_income: 0 }, { id: 'dg', name: 'Debt', sort: 1, is_income: 0 }],
  categories: [['groc', 'Groceries', 'g'], ['fun', 'Hobbies', 'g'], ['pay', 'Card payoff', 'dg']].map(([id, name, group_id], i) => ({ id, group_id, name, sort: i, target: 0, note: '' })),
  months, txs: [tx('chk', 100000, P2 + '-01', null, { payee: 'Paycheck' }), ...txs], scheduled: [], rules: [], prefs: { payoff_category_id: 'pay', roll_card_overspending: '1' },
});
/** Last month rolled on the data as it stood at its end, then everything dated later added. */
const rolledP1 = d => {
  const then = { ...d, txs: d.txs.filter(t => t.date.slice(0, 7) <= P1), months: d.months.filter(b => b.month <= P1) };
  const { after } = FOLD.planRoll(then, P1, P1, 'pay');
  return consolidate({ ...d, months: [...after.months, ...d.months.filter(b => b.month > P1)], prefs: { ...after.prefs, rolled_through: P1 } });
};
const lastDayP1 = B.addDays(M + '-01', -1);
const shows = d => { const c = B.coverageAll(d, M); return [rta(d), rows(d, M).find(r => r.id === 'pay').available, c.visa.ready].join(' / '); };

// ---- Fix 2: a card paid before the month-end roll ---------------------------------------------------------
test('QA-R1. $100.00 of Groceries on Visa Demo paid off on the 20th, rolled at month end; this month $50.00 of funded Hobbies: Ready to assign $850.00, Card payoff $0.00, Ready to pay $50.00', () => {
  const d = rolledP1(blank([tx('visa', -10000, P1 + '-03', 'groc'), ...pay('visa', 10000, P1 + '-20'), tx('visa', -5000, M + '-05', 'fun')], [asg('fun', M, 5000)]));
  assert.ok(J(d.prefs['rolled:' + P1]).groc === 10000, 'the roll moved $100.00');
  assert.ok(shows(d) === '85000 / 0 / 5000', shows(d));
  // Without the purchase: $1,000.00 in, $100.00 gone on groceries nobody budgeted, $50.00 in Hobbies.
  const before = { ...d, txs: d.txs.filter(t => t.date < M) };
  assert.ok(rta(before) === 85000 && rta(d) === rta(before), 'the funded purchase leaves Ready to assign alone');
});
test('QA-R2. the payment on the last day of the month or on the 1st of the next gives the same page; so do a part payment ($60.00) and an overpayment ($130.00)', () => {
  for (const [amt, want] of [[10000, '85000 / 0 / 5000'], [6000, '89000 / -4000 / 5000'], [13000, '85000 / 0 / 2000']]) {
    const mk = day => rolledP1(blank([tx('visa', -10000, P1 + '-03', 'groc'), ...pay('visa', amt, day), tx('visa', -5000, M + '-05', 'fun')], [asg('fun', M, 5000)]));
    for (const day of [P1 + '-20', lastDayP1, M + '-01']) assert.ok(shows(mk(day)) === want, `${amt} on ${day}: ${shows(mk(day))}, expected ${want}`);
    assert.ok(page(mk(lastDayP1), M) === page(mk(M + '-01'), M), 'the day before and the day after the roll');
  }
});
test('QA-R3. a refund before the roll, and two cards of which one was paid', () => {
  // The purchase itself refunded: nothing rolls. A refund of a Hobbies purchase Hobbies had paid for: Groceries' $100.00 still rolls and is still owed.
  const a = rolledP1(blank([tx('visa', -10000, P1 + '-03', 'groc'), tx('visa', 10000, P1 + '-12', 'groc'), tx('visa', -5000, M + '-05', 'fun')], [asg('fun', M, 5000)]));
  assert.ok(a.prefs['rolled:' + P1] === undefined && shows(a) === '95000 / 0 / 5000', shows(a));
  const b = rolledP1(blank([tx('visa', -10000, P1 + '-03', 'groc'), tx('visa', -8000, P1 + '-05', 'fun'), tx('visa', 8000, P1 + '-12', 'fun')], [asg('fun', P1, 8000)]));
  assert.ok(shows(b) === '92000 / -10000 / 0', shows(b));
  const c = rolledP1(blank([tx('visa', -10000, P1 + '-03', 'groc'), tx('shop', -6000, P1 + '-04', 'groc'), ...pay('visa', 10000, P1 + '-20'), tx('visa', -5000, M + '-05', 'fun')], [asg('fun', M, 5000)]));
  assert.ok(shows(c) === '85000 / -6000 / 5000' && B.coverageAll(c, M).shop.ready === 0, shows(c));
});
test('QA-R4. money assigned to Card payoff: in the roll\'s month the payment uses it; assigned a month later it stays set aside, and can be taken back', () => {
  const mk = (m, day = P1 + '-20') => rolledP1(blank([tx('visa', -10000, P1 + '-03', 'groc'), ...pay('visa', 10000, day), tx('visa', -5000, M + '-05', 'fun')], [asg('fun', M, 5000), asg('pay', m, 10000)]));
  assert.ok(shows(mk(P1)) === '85000 / 0 / 5000', shows(mk(P1)));
  // $1,000.00 in; $50.00 in Hobbies; $100.00 assigned to Card payoff this month; $100.00 of unbudgeted groceries paid in cash last month.
  assert.ok(shows(mk(M)) === '75000 / 10000 / 5000', shows(mk(M)));
  // All of it can go back to Ready to assign. That was the $100.00 in Card payoff; since the payment-attribution
  // change what the cards' categories set aside can be taken back too, here Visa Demo's $50.00 from Hobbies: $150.00.
  assert.ok(F.payoffSetAside(mk(M), M).inPayoff === 10000 && F.payoffSetAside(mk(M), M).spare === 10000, 'the $100.00 in Card payoff, no card needing it');
  assert.ok(F.payoffTakeable(mk(M), M).here === 15000, 'all of it can go back to Ready to assign: ' + F.payoffTakeable(mk(M), M).here);
});

// Defects left by Fix 2 (the same in v1.75.3; owner android-ui, budget.js payoffHeld): the roll takes "what the card
// still owes in categories" as one pool, so a funded purchase made after the payment, or a payment made before
// the purchase (card in credit), still turns paid debt into held debt.
// (Both pass since the payment-attribution change: each purchase is its own piece, paid in date order, and a roll
// only holds what its category's purchases still owe. v1.75.3 and v1.75.4 showed $500.00 / -$100.00 / $400.00 for
// R5's purchase on the 25th, and $900.00 / -$50.00 / $0.00 for R6.)
test('QA-R5. paid on the 20th, then a FUNDED $500.00 Hobbies purchase on the 25th of the same month: the same page as that purchase made on the 1st of the next month', () => {
  const mk = (day, m) => rolledP1(blank([tx('visa', -10000, P1 + '-03', 'groc'), ...pay('visa', 10000, P1 + '-20'), tx('visa', -50000, day, 'fun')], [asg('fun', m, 50000)]));
  assert.ok(shows(mk(M + '-01', M)) === '40000 / 0 / 50000', shows(mk(M + '-01', M)));
  assert.ok(shows(mk(P1 + '-25', P1)) === '40000 / 0 / 50000', shows(mk(P1 + '-25', P1)));
});
test('QA-R6. the card paid $100.00 on the 1st (in credit), $100.00 of Groceries bought on the 3rd, rolled: nothing is owed, so nothing is held', () => {
  const d = rolledP1(blank([...pay('visa', 10000, P1 + '-01'), tx('visa', -10000, P1 + '-03', 'groc'), tx('visa', -5000, M + '-05', 'fun')], [asg('fun', M, 5000)]));
  assert.ok(shows(d) === '85000 / 0 / 5000', shows(d));
});

// ---- Fix 1: the record, through the store -----------------------------------------------------------------
/** Groceries $90.00 on Visa Demo and $45.01 on Store card last month, nothing assigned; Store card paid $20.00 this month. */
const twoCards = () => blank([tx('visa', -9000, P1 + '-06', 'groc'), tx('shop', -4501, P1 + '-09', 'groc'), ...pay('shop', 2000, M + '-04')]);
const failOn = n => { let i = 0; const h = function () { if (++i === n) throw new Error('killed part way'); }; db.budget_months.hook('creating', h); return () => db.budget_months.hook('creating').unsubscribe(h); };

test('QA-S1. a roll writes rolled: and rolledby: together or not at all (killed at its 2nd assignment), with Undo and Redo both', async () => {
  let d = await seed(twoCards());
  const { plan } = F.planRoll(d, P1, P1, 'pay');
  const off = failOn(2);
  await assert.rejects(F.applyRoll(plan, 'pay', 'Card payoff'), /killed part way/);
  off();
  assert.ok(await pref('rolled:' + P1) === null && await pref('rolledby:' + P1) === null && await pref('rolled_through') === null, 'nothing of the roll is left');
  assert.ok(await counts() === '0/0', 'no history, nothing to send: ' + await counts());
  assert.ok((await db.budget_months.count()) === 0, 'no assignment of it is stored');
  d = await seed(twoCards());   // a fresh page (see QA-S1b)
  await F.applyRoll(plan, 'pay', 'Card payoff');
  const by = await pref('rolledby:' + P1);
  assert.ok(by === JSON.stringify({ groc: { visa: 9000, shop: 4501, '=': 13501 } }), by);
  assert.ok(sumsOff((await B.loadAll()).prefs) === null);
  const rolledSeen = seen(await B.loadAll());
  const [roll] = await store.historyList();
  await store.undoBatch(roll.batch);
  assert.ok(await pref('rolled:' + P1) === null && await pref('rolledby:' + P1) === null, 'Undo takes both away');
  assert.ok(seen(await B.loadAll()) === seen(d), 'Undo: as before the roll');
  await store.redo();
  assert.ok(await pref('rolledby:' + P1) === by && seen(await B.loadAll()) === rolledSeen, 'Redo brings both back');
});

// Seen while testing, the same in v1.75.3 (owner android-local, store.js `after`): a roll that fails part way is
// rolled back in storage, but the page's in-memory copy of the tables keeps its rows until the app reloads.
test('QA-S1b. after a roll that failed part way, the open page shows what storage holds', { todo: 'same in v1.75.3: the in-memory copy keeps the rolled-back assignments and rolled:/rolledby: until a reload' }, async () => {
  const d = await seed(twoCards());
  const off = failOn(2);
  await assert.rejects(F.applyRoll(F.planRoll(d, P1, P1, 'pay').plan, 'pay', 'Card payoff'), /killed part way/);
  off();
  const e = await B.loadAll();
  assert.ok(e.months.length === 0 && e.prefs['rolled:' + P1] === undefined && e.prefs['rolledby:' + P1] === undefined, `the page holds ${e.months.length} assignments, rolled: ${e.prefs['rolled:' + P1]}`);
});

test('QA-S2. the backfill: same numbers on every page, once, nothing in History, sent to the server; not for a viewer or a spender', async () => {
  const withRec = rolledP1(twoCards()), old = strip(withRec);
  for (const role of ['viewer', 'spender']) {
    const d = await seed(old); store.setAccess(role, 'Demo Person');
    assert.ok(store.canChangeAll() === false, role);
    assert.ok(await F.backfillRollSplits(d) === 0 && await pref('rolledby:' + P1) === null && await counts() === '0/0', role + ' wrote something');
    await F.autoRoll(d);
    assert.ok(await pref('rolledby:' + P1) === null && await counts() === '0/0', role + ': autoRoll wrote something');
  }
  store.setAccess('member', 'Demo Person');
  let d = await seed(old); const was = seen(d);
  assert.ok(await F.backfillRollSplits(d) === 1);
  assert.ok(await pref('rolledby:' + P1) === withRec.prefs['rolledby:' + P1], 'the record the roll itself would have written');
  assert.ok((await db.history.count()) === 0 && (await db.outbox.count()) === 1, await counts());
  d = await B.loadAll();
  assert.ok(seen(d) === was, 'a number changed');
  const stamp = (await db.household_prefs.get('rolledby:' + P1)).updated_at;
  assert.ok(await F.backfillRollSplits(d) === 0 && await F.backfillRollSplits(old) === 0, 'ran again');
  assert.ok((await db.household_prefs.get('rolledby:' + P1)).updated_at === stamp && (await db.outbox.count()) === 1, 'wrote again');
  store.setAccess(null, null);
});

test('QA-S3. the backfill on stale data: a roll undone since, or a record written since, is left alone', async () => {
  const withRec = rolledP1(twoCards()), old = strip(withRec);
  // The record arrived (sync) after `old` was read, with another split: it stays.
  await seed({ ...old, prefs: { ...old.prefs, ['rolledby:' + P1]: JSON.stringify({ groc: { visa: 13501, '=': 13501 } }) } });
  assert.ok(await F.backfillRollSplits(old) === 0 && await pref('rolledby:' + P1) === JSON.stringify({ groc: { visa: 13501, '=': 13501 } }));
  // The roll changed since (a second roll on another device): nothing is written from the stale amounts.
  await seed({ ...old, prefs: { ...old.prefs, ['rolled:' + P1]: JSON.stringify({ groc: 15000 }) } });
  assert.ok(await F.backfillRollSplits(old) === 0 && await pref('rolledby:' + P1) === null);
});

// Defect (new with rolledby:; owner android-ui, features.js mergeRolledBy/planRoll): a roll made by v1.75.3 gets its
// record from the backfill, outside History. Undo of that roll (History) removes 'rolled:M' but leaves the record. If
// the month is rolled again (Settings › Credit card overspending › turn rolling on again › "Roll it", which rolls
// every month from the first card purchase while rolled_through is behind), the new shares are ADDED to the stale
// record: $135.01 rolled, $270.02 on record.
test('QA-S4. a v1.75.3 roll, backfilled, undone from History and rolled again: the record still sums to what rolled', async () => {
  const fresh0 = twoCards();
  let d = await seed(fresh0);
  const { plan } = F.planRoll(d, P1, P1, 'pay');
  const asOld = plan.map(p => ({ ...p, moves: p.moves.map(({ split, splitAll, ...x }) => x) }));   // v1.75.3 wrote no record
  await F.applyRoll(asOld, 'pay', 'Card payoff');
  assert.ok(await pref('rolledby:' + P1) === null);
  d = await B.loadAll();
  const rolledSeen = seen(d);
  assert.ok(await F.backfillRollSplits(d) === 1);
  const [roll] = await store.historyList();
  assert.ok(/^Rolled \$135\.01/.test(roll.label), roll.label);
  await store.undoBatch(roll.batch);
  d = await B.loadAll();
  assert.ok(d.prefs['rolled:' + P1] === undefined && seen(d) === seen(fresh0), 'Undo: as before the roll');
  const again = F.planRoll(d, P1, P1, 'pay');
  await F.applyRoll(again.plan, 'pay', 'Card payoff');
  d = await B.loadAll();
  assert.ok(d.prefs['rolled:' + P1] === JSON.stringify({ groc: 13501 }), d.prefs['rolled:' + P1]);
  assert.ok(sumsOff(d.prefs) === null, sumsOff(d.prefs) + ' ' + d.prefs['rolledby:' + P1]);
  assert.ok(seen(d) === rolledSeen, 'the same roll again shows the same budget');
});

test('QA-S5. generated budgets through the store: backfill leaves this month\'s and later pages as they were, is idempotent, and its records sum to what rolled', async () => {
  let n = 0, cent = 0; const bad = [];
  for (let s = 1; n < 60 && s < 400; s++) {
    const { d: g, info } = gen(s, B, FOLD, { post: false, twice: false });
    if (!info.rolls) continue;
    n++;
    const old = strip(g);
    let d = await seed(old);
    const was = PAGES.map(m => page(d, m));
    const wrote = await F.backfillRollSplits(d);
    if (!wrote) bad.push(`seed ${s}: nothing written`);
    d = await B.loadAll();
    const now = PAGES.map(m => page(d, m));
    for (let i = 3; i < 6; i++) if (now[i] !== was[i]) bad.push(`seed ${s}: ${PAGES[i]} changed`);
    for (let i = 0; i < 3; i++) if (now[i] !== was[i]) cent++;
    if (sumsOff(d.prefs)) bad.push(`seed ${s}: ${sumsOff(d.prefs)}`);
    // The same record the roll wrote, but for the rounding cent (which card is last follows the order rows are read in).
    for (const key of Object.keys(g.prefs).filter(x => x.startsWith('rolledby:'))) { const a = J(g.prefs[key]), b = J(d.prefs[key] || '{}'); for (const cid of Object.keys(a)) for (const id of new Set([...Object.keys(a[cid]), ...Object.keys(b[cid] || {})])) if (Math.abs((a[cid][id] || 0) - (b[cid]?.[id] || 0)) > 1) bad.push(`seed ${s}: ${key} ${cid} ${id}: backfilled ${b[cid]?.[id]}, the roll wrote ${a[cid][id]}`); }
    if (await F.backfillRollSplits(d) !== 0 || (await db.history.count()) !== 0) bad.push(`seed ${s}: not once, or in History`);
  }
  assert.ok(n === 60, 'budgets: ' + n);
  assert.ok(bad.length === 0, `${bad.length} failing, e.g.\n  ${bad.slice(0, 6).join('\n  ')}`);
  console.log(`# QA-S5: ${n} budgets, ${cent} earlier pages differ after the backfill`);
});

// ---- export / import, joining another budget --------------------------------------------------------------
const exported = d => ({ accounts: d.accounts, category_groups: d.groups, categories: d.categories, budget_months: d.months.map((b, i) => ({ id: 'm' + i, ...b })), transactions: d.txs, scheduled: [], payee_rules: [],
  household_prefs: Object.entries(d.prefs).map(([id, value]) => ({ id, value, deleted: 0, updated_at: 5 })) });
const loaded = x => ({ accounts: x.accounts, groups: x.category_groups, categories: x.categories, months: x.budget_months, txs: x.transactions, scheduled: [], rules: [], prefs: Object.fromEntries(x.household_prefs.filter(r => !r.deleted).map(r => [r.id, r.value])) });

test('QA-X1. Export JSON, then import as a copy (every id new): 150 generated budgets show the same numbers on every page and keep their records, re-pointed', () => {
  const bad = []; let recs = 0, gone = 0;
  for (let s = 1; s <= 150; s++) {
    const { d, info } = gen(s, B, F);
    const raw = JSON.parse(JSON.stringify(exported(d)));
    const back = loaded(F.freshIds(raw));
    if (seen(back) !== seen(d)) bad.push(`seed ${s}: a page differs`);
    const keys = Object.keys(d.prefs).filter(x => x.startsWith('rolledby:'));
    recs += keys.length; if (info.gone) gone++;
    const ids = new Set([...back.accounts, ...back.categories].map(r => r.id));
    for (const key of keys) {
      if (!back.prefs[key]) { bad.push(`seed ${s}: ${key} lost`); continue; }
      const a = J(d.prefs[key]), b = J(back.prefs[key]);
      const flat = o => Object.values(o).flatMap(x => Object.values(x)).sort((p, q) => p - q).join();
      if (flat(a) !== flat(b)) bad.push(`seed ${s}: ${key} amounts`);
      for (const [cid, by] of Object.entries(b)) { if (!ids.has(cid)) bad.push(`seed ${s}: ${key} category not re-pointed`); for (const id of Object.keys(B.rollShares(by))) if (!ids.has(id) && !/^del:/.test(info.gone || '')) bad.push(`seed ${s}: ${key} card not re-pointed`); }
    }
  }
  assert.ok(recs > 150, 'records: ' + recs);
  assert.ok(bad.length === 0, `${bad.length} failing, e.g.\n  ${bad.slice(0, 6).join('\n  ')}`);
});

/** Budget `d` as another server budget: the same names, its own ids. */
const asServer = d => {
  const re = id => (id && id !== B.HOLD && id !== B.BORROW ? 's-' + id : id);
  const x = exported(d);
  const out = {};
  for (const t of ['accounts', 'category_groups', 'categories', 'budget_months', 'transactions']) out[t] = x[t].map(r => { const c = { ...r, id: re(r.id) }; for (const f of ['group_id', 'category_id', 'account_id', 'transfer_id']) if (c[f]) c[f] = re(c[f]); return c; });
  out.scheduled = []; out.payee_rules = [];
  out.household_prefs = x.household_prefs.map(r => F.remapPref(r, re));
  return out;
};
const mergedData = (server, plan) => {
  const out = {};
  for (const t of store.TABLES) { const by = new Map((server[t] || []).map(r => [r.id, r])); for (const r of plan.rows[t] || []) by.set(r.id, r); out[t] = [...by.values()].filter(r => !r.deleted); }
  return loaded(out);
};
test('QA-X2. joining another budget (120 pairs of generated budgets): a merged record sums to the merged roll, per category; with one side on v1.75.3 no half record is left', () => {
  const bad = []; let both = 0, summed = 0, dropped = 0;
  for (let s = 1; s <= 120; s++) {
    const a = gen(s, B, F, { post: false }), b = gen(s + 1000, B, F, { post: false });
    if (!a.info.rollOn || !b.info.rollOn) continue;
    for (const mode of ['both', 'phoneOld', 'serverOld']) {
      const phone = exported(mode === 'phoneOld' ? strip(a.d) : a.d), server = asServer(mode === 'serverOld' ? strip(b.d) : b.d);
      let plan; try { plan = C.planMerge(C.idsForTarget(phone, server), server); } catch (e) { bad.push(`seed ${s} ${mode}: threw ${e.message}`); continue; }
      const m = mergedData(server, plan);
      const off = sumsOff(m.prefs);
      if (off) bad.push(`seed ${s} ${mode}: ${off}`);
      for (const pg of PAGES) if (!Number.isFinite(rta(m, pg))) bad.push(`seed ${s} ${mode}: ${pg} not a number`);
      // every month both rolled: rolled: is the sum of both sides
      for (const [key, v] of Object.entries(m.prefs)) {
        if (!key.startsWith('rolled:')) continue;
        const mine = a.d.prefs[key], theirs = b.d.prefs[key];
        if (mine && theirs) {
          if (mode === 'both') both++;
          const tot = o => Object.values(J(o)).reduce((x, y) => x + y, 0);
          if (tot(v) !== tot(mine) + tot(theirs)) bad.push(`seed ${s} ${mode}: ${key} is ${tot(v)}, not ${tot(mine)} + ${tot(theirs)}`);
          const rec = J(m.prefs['rolledby:' + key.slice(7)] || '{}');
          if (mode === 'both') summed += Object.keys(rec).length; else dropped += Object.keys(J(v)).length - Object.keys(rec).length;
        }
      }
    }
  }
  assert.ok(both > 40 && summed > 40 && dropped > 40, `months both rolled ${both}, categories with a summed record ${summed}, left to the derivation ${dropped}`);
  assert.ok(bad.length === 0, `${bad.length} failing, e.g.\n  ${bad.slice(0, 6).join('\n  ')}`);
});

test('QA-X3. reconnecting a phone to the budget it came from (same ids), both sides having backfilled: the record is not added to itself', () => {
  for (let s = 1; s <= 40; s++) {
    const { d, info } = gen(s, B, F, { post: false }); if (!info.rolls) continue;
    const phone = exported(d), server = JSON.parse(JSON.stringify(phone));
    phone.household_prefs = phone.household_prefs.map(r => (r.id.startsWith('rolledby:') ? { ...r, updated_at: 8 } : r));
    const plan = C.planMerge(C.idsForTarget(phone, server), server);
    const m = mergedData(server, plan);
    for (const key of Object.keys(d.prefs).filter(x => x.startsWith('rolled'))) assert.ok(m.prefs[key] === d.prefs[key], `seed ${s}: ${key} changed`);
  }
});

// =============================================================================================================
// Retest of N1 (QA-S4) and of the guards added for it: rollRecordFits (budget.js), mergeRolledBy's `rolled` and
// `splitOf` (features.js), addRolledBy's "fits" (connect.js).
// =============================================================================================================
const WHOLE = JSON.stringify({ groc: { visa: 9000, shop: 4501, '=': 13501 } });
const oldPlan = plan => plan.map(p => ({ ...p, moves: p.moves.map(({ split, splitAll, splitOf, ...x }) => x) }));   // as v1.75.3 rolled: no shares
const sumOf = o => Object.values(o).reduce((s, x) => s + x, 0);
const histOf = async re => (await store.historyList()).find(h => re.test(h.label || ''));
/** v1.75.3 rolled last month (no record), this version backfilled it, the roll was undone in History: the record is left. */
async function staleAfterUndo(d0) {
  let d = await seed(d0);
  await F.applyRoll(oldPlan(F.planRoll(d, P1, P1, 'pay').plan), 'pay', 'Card payoff');
  d = await B.loadAll();
  assert.ok(await pref('rolledby:' + P1) === null && await F.backfillRollSplits(d) === 1, 'the backfill wrote the record');
  const stale = await pref('rolledby:' + P1);
  await store.undoBatch((await histOf(/^Rolled /)).batch);
  d = await B.loadAll();
  assert.ok(d.prefs['rolled:' + P1] === undefined && d.prefs['rolledby:' + P1] === stale, 'undone: the record outlives the roll');
  return d;
}
/** The same budget rolled once by this version, never anything else. */
async function cleanRoll(d0) {
  const d = await seed(d0);
  await F.applyRoll(F.planRoll(d, P1, P1, 'pay').plan, 'pay', 'Card payoff');
  const e = await B.loadAll();
  return { seen: seen(e), by: e.prefs['rolledby:' + P1], rolled: e.prefs['rolled:' + P1], rta: rta(e) };
}

test('QA-N1a. N1 by the Settings route (rolled_through undone too, "Roll it" from the first card month): Ready to assign $980.00, record $90.00 + $45.01, as one clean roll; Undo and Redo of it; the backfill has nothing left to do', async () => {
  const clean = await cleanRoll(twoCards());
  assert.ok(clean.rta === 98000 && clean.by === WHOLE && clean.rolled === JSON.stringify({ groc: 13501 }), `${clean.rta} ${clean.by}`);
  const never = seen(await seed(twoCards()));
  let d = await staleAfterUndo(twoCards());
  assert.ok(seen(d) === never, 'undone, record left: as if it never rolled');
  await store.undoBatch((await histOf(/rolled through/)).batch);
  d = await B.loadAll();
  assert.ok(d.prefs.rolled_through === undefined, 'rolled_through: ' + d.prefs.rolled_through);
  // Settings.jsx enable(): from the first month with card spending through last month.
  const start = F.firstCardMonth(d);
  const { plan } = F.planRoll({ ...d, prefs: { ...d.prefs, payoff_category_id: 'pay' } }, start, P1, 'pay');
  assert.ok(plan.length === 1 && plan[0].total === 13501, 'the plan: ' + plan.map(p => p.total));
  await F.applyRoll(plan, 'pay', 'Card payoff');
  await store.setPref('rolled_through', P1);
  d = await B.loadAll();
  assert.ok(d.prefs['rolled:' + P1] === clean.rolled, d.prefs['rolled:' + P1]);
  assert.ok(d.prefs['rolledby:' + P1] === WHOLE, 'the record: ' + d.prefs['rolledby:' + P1]);
  assert.ok(rta(d) === 98000, 'Ready to assign ' + rta(d));
  assert.ok(seen(d) === clean.seen && sumsOff(d.prefs) === null, 'not the clean roll\'s pages');
  assert.ok(await F.backfillRollSplits(d) === 0, 'the backfill wrote again');
  await store.undoBatch((await histOf(/^Rolled /)).batch);
  d = await B.loadAll();
  assert.ok(d.prefs['rolled:' + P1] === undefined && seen(d) === never, 'Undo of the second roll: as if it never rolled');
  await store.redo();
  d = await B.loadAll();
  assert.ok(d.prefs['rolledby:' + P1] === WHOLE && d.prefs['rolled:' + P1] === clean.rolled && seen(d) === clean.seen && rta(d) === 98000, 'Redo: the clean roll again');
});

test('QA-N1b. N1 by autoRoll (the roll and the "rolled through" entry both undone in History, then the budget is opened): the same', async () => {
  const F2 = await import('../src/features.js?qa-n1b');   // its own "rolled here already" memory, the same store
  const clean = await cleanRoll(twoCards());
  const never = seen(await seed(twoCards()));
  let d = await staleAfterUndo(twoCards());
  await store.undoBatch((await histOf(/rolled through/)).batch);
  d = await B.loadAll();
  const r = await F2.autoRoll(d);
  assert.ok(r.rolled === 13501, 'autoRoll rolled ' + r.rolled);
  d = await B.loadAll();
  assert.ok(d.prefs['rolled:' + P1] === clean.rolled && d.prefs['rolledby:' + P1] === WHOLE, `${d.prefs['rolled:' + P1]} ${d.prefs['rolledby:' + P1]}`);
  assert.ok(rta(d) === 98000 && seen(d) === clean.seen, 'Ready to assign ' + rta(d));
  assert.ok(r.after.prefs['rolledby:' + P1] === WHOLE, 'the picture autoRoll hands the page: ' + r.after.prefs['rolledby:' + P1]);
  await store.undoBatch((await histOf(/^Rolled /)).batch);
  assert.ok(seen(await B.loadAll()) === never, 'Undo');
  await store.redo();
  d = await B.loadAll();
  assert.ok(d.prefs['rolledby:' + P1] === WHOLE && seen(d) === clean.seen, 'Redo');
});

test('QA-N1c. N1 with two categories of which one rolls again (the other was funded meanwhile), and with the category rolling a different amount: the record is the clean roll\'s', async () => {
  const two = () => blank([tx('visa', -9000, P1 + '-06', 'groc'), tx('shop', -4501, P1 + '-09', 'groc'), tx('visa', -2500, P1 + '-11', 'fun'), ...pay('shop', 2000, M + '-04')]);
  // (a) Hobbies gets its $25.00 before the month rolls again.
  let d = await staleAfterUndo(two());
  assert.ok(d.prefs['rolledby:' + P1] === JSON.stringify({ groc: { visa: 9000, shop: 4501, '=': 13501 }, fun: { visa: 2500, '=': 2500 } }), d.prefs['rolledby:' + P1]);
  await store.put('budget_months', { category_id: 'fun', month: P1, assigned: 2500 });
  d = await B.loadAll();
  let plan = F.planRoll(d, P1, P1, 'pay');
  assert.ok(plan.plan[0].moves.length === 1 && plan.plan[0].moves[0].id === 'groc', 'only Groceries moves');
  assert.ok(plan.after.prefs['rolledby:' + P1] === WHOLE, 'planRoll\'s picture: ' + plan.after.prefs['rolledby:' + P1]);
  await F.applyRoll(plan.plan, 'pay', 'Card payoff');
  d = await B.loadAll();
  assert.ok(d.prefs['rolled:' + P1] === JSON.stringify({ groc: 13501 }) && d.prefs['rolledby:' + P1] === WHOLE, 'Hobbies\' left-over shares are gone: ' + d.prefs['rolledby:' + P1]);
  const got = seen(d);
  const ref = two(); ref.months = [asg('fun', P1, 2500)];
  const clean = await cleanRoll(ref);
  assert.ok(clean.by === WHOLE && got === clean.seen, 'not the pages of the clean roll');
  // (b) The Store card purchase is corrected to $30.00 before the month rolls again: $120.00 + $25.00 roll.
  const base = two(); const fix = base.txs.find(t => t.account_id === 'shop' && t.category_id === 'groc');
  d = await staleAfterUndo(base);
  await store.put('transactions', { ...(await db.transactions.get(fix.id)), amount: -3000 });
  d = await B.loadAll();
  plan = F.planRoll(d, P1, P1, 'pay');
  await F.applyRoll(plan.plan, 'pay', 'Card payoff');
  d = await B.loadAll();
  const want = JSON.stringify({ groc: { visa: 9000, shop: 3000, '=': 12000 }, fun: { visa: 2500, '=': 2500 } });
  assert.ok(d.prefs['rolled:' + P1] === JSON.stringify({ groc: 12000, fun: 2500 }) && d.prefs['rolledby:' + P1] === want, `${d.prefs['rolled:' + P1]} ${d.prefs['rolledby:' + P1]}`);
  assert.ok(sumsOff(d.prefs) === null && seen(d) === seen(strip(d)), 'record and derivation disagree');
});

test('QA-N1d. after N1\'s second roll, a late $20.00 purchase and a third roll of the month add to the record (rolled: is live): $110.00 + $45.01 = $155.01; Undo brings the $135.01 record back', async () => {
  let d = await staleAfterUndo(twoCards());
  await F.applyRoll(F.planRoll(d, P1, P1, 'pay').plan, 'pay', 'Card payoff');
  await store.put('transactions', tx('visa', -2000, P1 + '-21', 'groc'));
  d = await B.loadAll();
  const { plan } = F.planRoll(d, P1, P1, 'pay');
  assert.ok(plan[0].moves[0].amount === 2000 && plan[0].moves[0].splitOf === 15501, JSON.stringify(plan[0].moves[0].splitOf));
  await F.applyRoll(plan, 'pay', 'Card payoff');
  d = await B.loadAll();
  assert.ok(d.prefs['rolled:' + P1] === JSON.stringify({ groc: 15501 }), d.prefs['rolled:' + P1]);
  assert.ok(d.prefs['rolledby:' + P1] === JSON.stringify({ groc: { visa: 11000, shop: 4501, '=': 15501 } }), d.prefs['rolledby:' + P1]);
  assert.ok(seen(d) === seen(strip(d)), 'record and derivation disagree');
  await store.undoBatch((await histOf(/^Rolled \$20\.00/)).batch);
  d = await B.loadAll();
  assert.ok(d.prefs['rolled:' + P1] === JSON.stringify({ groc: 13501 }) && d.prefs['rolledby:' + P1] === WHOLE, d.prefs['rolledby:' + P1]);
});

test('QA-G1. 400 generated budgets (months rolled twice, left unrolled, cards gone, negative rolls): every category a roll moves gets shares that sum to what rolled, fit, and are the ones the pages read; the splitOf guard drops none', () => {
  const c = { rolls: 0, moves: 0, second: 0, dropped: 0, unfit: 0, off: 0, unused: 0, other: 0 }; const bad = [];
  for (let s = 1; s <= 400; s++) {
    const FF = { ...F, planRoll: (d, from, through, payId) => {
      const out = F.planRoll(d, from, through, payId);
      for (const p of out.plan) {
        c.rolls++;
        const m = p.month, rolled = J(out.after.prefs['rolled:' + m]), rec = J(out.after.prefs['rolledby:' + m] || '{}'), before = J(d.prefs['rolled:' + m] || '{}'), prevBy = J(d.prefs['rolledby:' + m] || '{}');
        const used = B.rollSplits(out.after, M)[m] || {};
        for (const x of p.moves) {
          c.moves++; if (before[x.id]) c.second++;
          if (!rec[x.id]) { c.dropped++; bad.push(`seed ${s} ${m} ${x.id}: no shares written`); continue; }
          if (!B.rollRecordFits(rec[x.id], rolled[x.id])) { c.unfit++; bad.push(`seed ${s} ${m} ${x.id}: ${JSON.stringify(rec[x.id])} doesn't fit ${rolled[x.id]}`); }
          if (sumOf(B.rollShares(rec[x.id])) !== rolled[x.id]) { c.off++; bad.push(`seed ${s} ${m} ${x.id}: ${JSON.stringify(rec[x.id])} of ${rolled[x.id]}`); }
          if (JSON.stringify(used[x.id]) !== JSON.stringify(B.rollShares(rec[x.id]))) { c.unused++; bad.push(`seed ${s} ${m} ${x.id}: the pages read ${JSON.stringify(used[x.id])}, not the record`); }
        }
        for (const cid of Object.keys(before)) if (!p.moves.some(x => x.id === cid) && JSON.stringify(prevBy[cid]) !== JSON.stringify(rec[cid])) { c.other++; bad.push(`seed ${s} ${m} ${cid}: shares of a category that didn't move changed`); }
      }
      return out;
    } };
    gen(s, B, FF);
  }
  assert.ok(c.rolls > 500 && c.second > 40, JSON.stringify(c));
  assert.ok(bad.length === 0, `${bad.length} failing (${JSON.stringify(c)}), e.g.\n  ${bad.slice(0, 6).join('\n  ')}`);
});

test('QA-G2. the splitOf guard through the store: a second roll planned on $135.01 already rolled, written after that roll was undone elsewhere, records nothing for the category; pages read the derivation and the backfill records it', async () => {
  let d = await seed(twoCards());
  await F.applyRoll(F.planRoll(d, P1, P1, 'pay').plan, 'pay', 'Card payoff');
  await store.put('transactions', tx('visa', -2000, P1 + '-21', 'groc'));
  d = await B.loadAll();
  const { plan } = F.planRoll(d, P1, P1, 'pay');   // divides $155.01
  await store.undoBatch((await histOf(/^Rolled \$135\.01/)).batch);   // the first roll goes before this one is written
  await F.applyRoll(plan, 'pay', 'Card payoff');
  d = await B.loadAll();
  assert.ok(d.prefs['rolled:' + P1] === JSON.stringify({ groc: 2000 }), d.prefs['rolled:' + P1]);
  assert.ok(d.prefs['rolledby:' + P1] === '{}' || d.prefs['rolledby:' + P1] === undefined, 'a record for another total was written: ' + d.prefs['rolledby:' + P1]);
  const was = seen(d);
  assert.ok(was === seen(strip(d)));
  assert.ok(await F.backfillRollSplits(d) === 1);
  d = await B.loadAll();
  const by = J(d.prefs['rolledby:' + P1]).groc;
  assert.ok(sumOf(B.rollShares(by)) === 2000 && B.rollRecordFits(by, 2000) && seen(d) === was, JSON.stringify(by));
  assert.ok(await F.backfillRollSplits(d) === 0);
});

// ---- joining another budget -------------------------------------------------------------------------------
test('QA-M1. joining another budget (100 generated pairs): every merged record fits the merged roll and is the sum of both sides\' shares (never doubled, never half); a phone record left over from an undone roll, or one doubled, never goes into it', () => {
  const bad = []; const c = { months: 0, summed: 0, stale: 0, doubled: 0, carried: 0 };
  const double = v => JSON.stringify(Object.fromEntries(Object.entries(J(v)).map(([cid, by]) => [cid, Object.fromEntries(Object.entries(by).map(([id, x]) => [id, id === '=' ? x : 2 * x]))])));
  for (let s = 1; s <= 100; s++) {
    const a = gen(s, B, F, { post: false }), b = gen(s + 2000, B, F, { post: false });
    if (!a.info.rolls || !b.info.rolls) continue;
    for (const mode of ['both', 'phoneStale', 'phoneDoubled']) {
      const pd = { ...a.d, prefs: { ...a.d.prefs } };
      const dropped = [];
      for (const key of Object.keys(pd.prefs)) {
        if (!key.startsWith('rolledby:')) continue;
        if (mode === 'phoneStale') { delete pd.prefs['rolled:' + key.slice(9)]; dropped.push(key.slice(9)); }   // the roll undone, its record left
        if (mode === 'phoneDoubled') pd.prefs[key] = double(pd.prefs[key]);
      }
      const phone = exported(pd), server = asServer(b.d);
      const sPrefs = Object.fromEntries(server.household_prefs.map(r => [r.id, r.value]));
      let plan; try { plan = C.planMerge(C.idsForTarget(phone, server), server); } catch (e) { bad.push(`seed ${s} ${mode}: threw ${e.message}`); continue; }
      const m = mergedData(server, plan);
      // the phone's records as the merge re-points them
      const map = {}; for (const t of ['accounts', 'categories']) for (const r of phone[t]) { const hit = server[t].find(x => x.name === r.name && (t !== 'accounts' || x.type === r.type)); if (hit) map[r.id] = hit.id; }
      for (const [key, v] of Object.entries(m.prefs)) {
        if (!key.startsWith('rolled:')) continue;
        const mo = key.slice(7), rolled = J(v), rec = J(m.prefs['rolledby:' + mo] || '{}');
        c.months++;
        for (const [cid, by] of Object.entries(rec)) {
          if (!(cid in rolled)) continue;
          if (B.rollRecordFits(by, rolled[cid])) continue;
          // Only a month the server never rolled may carry a record that doesn't fit: the phone's own, as it was (no page reads it).
          if (mode === 'phoneDoubled' && !sPrefs[key]) c.carried++; else bad.push(`seed ${s} ${mode} ${mo} ${cid}: ${JSON.stringify(by)} doesn't fit ${rolled[cid]}`);
        }
        if (dropped.includes(mo) && (m.prefs['rolledby:' + mo] || null) !== (sPrefs['rolledby:' + mo] || null)) bad.push(`seed ${s} ${mode} ${mo}: the phone's left-over record went up`);
        if (dropped.includes(mo)) c.stale++;
        const mine = pd.prefs[key], theirs = sPrefs[key];
        if (!mine || !theirs) continue;
        const sBy = J(sPrefs['rolledby:' + mo] || '{}'), pBy = F.remapPref({ id: 'rolledby:' + mo, value: a.d.prefs['rolledby:' + mo] || '{}' }, id => map[id] || id);
        const pRolled = J(F.remapPref({ id: key, value: mine }, id => map[id] || id).value), sRolled = J(theirs), pRec = J(pBy.value);
        for (const cid of Object.keys(rolled)) {
          const inS = cid in sRolled, inP = cid in pRolled;
          if (mode === 'phoneDoubled' && inP && sumOf(B.rollShares(pRec[cid])) > 0) { c.doubled++; if (rec[cid]) bad.push(`seed ${s} ${mode} ${mo} ${cid}: a record though the phone's can't be its split: ${JSON.stringify(rec[cid])}`); continue; }
          if (mode !== 'both' || !rec[cid]) continue;
          c.summed++;
          const want = {}; for (const by of [inS ? sBy[cid] : null, inP ? pRec[cid] : null]) for (const [id, x] of Object.entries(by || {})) want[id] = (want[id] || 0) + x;
          // (a phone card the server has no namesake for goes up under a new id: compare the shares, not the ids)
          const flat = o => Object.values(o).filter(x => x).sort((x, y) => x - y).join();
          if (flat(want) !== flat(rec[cid])) bad.push(`seed ${s} ${mode} ${mo} ${cid}: ${JSON.stringify(rec[cid])}, the two sides have ${JSON.stringify(want)}`);
          if (sumOf(B.rollShares(rec[cid])) !== rolled[cid]) bad.push(`seed ${s} ${mode} ${mo} ${cid}: holds ${sumOf(rec[cid])} of ${rolled[cid]}`);
        }
      }
      for (const pg of PAGES) if (!Number.isFinite(rta(m, pg))) bad.push(`seed ${s} ${mode}: ${pg} not a number`);
    }
  }
  assert.ok(c.summed > 60 && c.stale > 60 && c.doubled > 60, JSON.stringify(c));
  assert.ok(bad.length === 0, `${bad.length} failing (${JSON.stringify(c)}), e.g.\n  ${bad.slice(0, 6).join('\n  ')}`);
});

test('QA-M2. joining a budget whose roll went negative on one side (a merge or an old version left -$30.00), and reconnecting with a record that can\'t be the split: no record that doesn\'t fit comes out', () => {
  const rolledPhone = (() => { const { after } = F.planRoll(twoCards(), P1, P1, 'pay'); return consolidate({ ...after, prefs: { ...after.prefs, rolled_through: P1 } }); })();
  const sv = blank([tx('visa', -3000, P1 + '-08', 'groc')]);
  for (const sRec of [null, '{"groc":{}}', '{"groc":{"visa":-3000}}', '{"groc":{"=":-3000}}', '{"groc":{"visa":-3000,"=":-3000}}']) {
    const server = asServer({ ...sv, prefs: { ...sv.prefs, ['rolled:' + P1]: JSON.stringify({ groc: -3000 }), ...(sRec ? { ['rolledby:' + P1]: sRec } : {}) } });
    const m = mergedData(server, C.planMerge(C.idsForTarget(exported(rolledPhone), server), server));
    assert.ok(m.prefs['rolled:' + P1] === JSON.stringify({ 's-groc': 10501 }), m.prefs['rolled:' + P1]);
    const by = J(m.prefs['rolledby:' + P1] || '{}')['s-groc'];
    assert.ok(by === undefined || B.rollRecordFits(by, 10501), `${sRec}: ${JSON.stringify(by)}`);
    assert.ok(Number.isFinite(rta(m)));
  }
});

// Defect (new with rolledby:, the mirror of N1 on the server's side; owner android-ui, connect.js addRolledBy/planMerge):
// the fix never sends a phone record whose roll is gone, but a SERVER record whose roll is gone (an older version's
// roll there, backfilled, then undone) stays, and because the server "has" that key the phone's own record for the
// month doesn't go up. The merged roll ($135.01, all the phone's) is then read with the server's left-over shares
// ($30.00 on Visa Demo "fits" $135.01 as a part record): Ready to assign $2,000.00 instead of $1,980.00.
test('QA-M3. joining a budget that holds a record left over from an undone roll (no rolled: for that month): the phone\'s roll keeps the phone\'s shares', () => {
  const rolledPhone = (() => { const { after } = F.planRoll(twoCards(), P1, P1, 'pay'); return consolidate({ ...after, prefs: { ...after.prefs, rolled_through: P1 } }); })();
  const sv = blank([tx('visa', -3000, P1 + '-08', 'groc')]);
  const join = prefs => { const server = asServer({ ...sv, prefs: { ...sv.prefs, ...prefs } }); return mergedData(server, C.planMerge(C.idsForTarget(exported(rolledPhone), server), server)); };
  const clean = join({}), m = join({ ['rolledby:' + P1]: JSON.stringify({ groc: { visa: 3000 } }) });
  assert.ok(clean.prefs['rolledby:' + P1] === JSON.stringify({ 's-groc': { 's-visa': 9000, 's-shop': 4501, '=': 13501 } }) && rta(clean) === 198000, 'the join without the left-over record');
  assert.ok(m.prefs['rolled:' + P1] === clean.prefs['rolled:' + P1]);
  assert.ok(m.prefs['rolledby:' + P1] === clean.prefs['rolledby:' + P1], 'merged record: ' + m.prefs['rolledby:' + P1]);
  assert.ok(rta(m) === 198000 && seen(m) === seen(clean), 'Ready to assign ' + rta(m));
});

// ---- the backfill and rollRecordFits ------------------------------------------------------------------------
test('QA-B1. generated budgets whose records were doubled (can\'t be the split): the pages read the derivation, the backfill repairs each once, outside History; halved or emptied records are left as they are', async () => {
  const scale = (v, f) => JSON.stringify(Object.fromEntries(Object.entries(J(v)).map(([cid, by]) => [cid, Object.fromEntries(Object.entries(by).map(([id, x]) => [id, id === '=' ? x : Math.trunc(x * f)]))])));
  let n = 0; const bad = [];
  for (let s = 1; n < 40 && s < 400; s++) {
    const { d: g, info } = gen(s, B, F, { post: false, twice: false });
    const keys = Object.keys(g.prefs).filter(x => x.startsWith('rolledby:'));
    if (!info.rolls || !keys.some(key => Object.values(J(g.prefs[key])).some(by => sumOf(B.rollShares(by)) > 0))) continue;
    n++;
    const doubled = { ...g, prefs: { ...g.prefs, ...Object.fromEntries(keys.map(key => [key, scale(g.prefs[key], 2)])) } };
    const bare = await seed(strip(g));   // read back from storage: which card takes a rounding cent follows the order rows come in
    const derived = PAGES.map(m => page(bare, m));
    let d = await seed(doubled);
    for (let i = 3; i < 6; i++) if (page(d, PAGES[i]) !== derived[i]) bad.push(`seed ${s}: ${PAGES[i]} read a doubled record`);
    const wrote = await F.backfillRollSplits(d);
    if (!wrote) bad.push(`seed ${s}: nothing repaired`);
    d = await B.loadAll();
    for (let i = 3; i < 6; i++) if (page(d, PAGES[i]) !== derived[i]) bad.push(`seed ${s}: ${PAGES[i]} changed with the repair`);
    if (sumsOff(d.prefs)) bad.push(`seed ${s}: ${sumsOff(d.prefs)}`);
    if (await F.backfillRollSplits(d) !== 0 || (await db.history.count()) !== 0) bad.push(`seed ${s}: not once, or in History`);
    for (const f of [0.5, 0]) {
      const part = { ...g, prefs: { ...g.prefs, ...Object.fromEntries(keys.map(key => [key, scale(g.prefs[key], f)])) } };
      d = await seed(part);
      if (await F.backfillRollSplits(d) !== 0 || (await db.outbox.count()) !== 0) bad.push(`seed ${s}: a record at x${f} was rewritten`);
      for (const key of keys) if (await pref(key) !== part.prefs[key]) bad.push(`seed ${s}: ${key} at x${f} changed`);
    }
  }
  assert.ok(n === 40, 'budgets: ' + n);
  assert.ok(bad.length === 0, `${bad.length} failing, e.g.\n  ${bad.slice(0, 6).join('\n  ')}`);
});

test('QA-F1. rollRecordFits: a rounding share below zero in a record the roll itself wrote still fits; anything that isn\'t whole cents within what rolled doesn\'t', () => {
  // Four cards, $1.00 of Groceries each, $3.98 assigned: 2 cents roll, divided 1 + 1 + 1 - 1 (the last card takes the rounding, as in v1.75.3).
  const more = [{ id: 'gold', name: 'Gold Demo', type: 'credit', on_budget: 1, sort: 3 }, { id: 'rew', name: 'Demo Rewards', type: 'credit', on_budget: 1, sort: 4 }];
  const four = blank([tx('visa', -100, P1 + '-06', 'groc'), tx('shop', -100, P1 + '-07', 'groc'), tx('gold', -100, P1 + '-08', 'groc'), tx('rew', -100, P1 + '-09', 'groc')], [asg('groc', P1, 398)]);
  four.accounts = [...four.accounts, ...more];
  const { after } = F.planRoll(four, P1, P1, 'pay');
  const by = J(after.prefs['rolledby:' + P1]).groc;
  assert.ok(after.prefs['rolled:' + P1] === JSON.stringify({ groc: 2 }) && sumOf(B.rollShares(by)) === 2 && by['='] === 2, JSON.stringify(by));
  assert.ok(B.rollRecordFits(by, 2) && JSON.stringify(B.rollSplits(after, M)[P1].groc) === JSON.stringify(B.rollShares(by)), 'the roll\'s own record isn\'t used');
  assert.ok(seen(after) === seen(strip(after)), 'record and derivation disagree');
  const no = [[{ visa: 0.1, shop: 0.2 }, 0.3], [{ visa: '100' }, 100], [{ visa: 100 }, '100'], [{ visa: 1e21 }, 100], [{ visa: 50, shop: -51 }, 100], [{ visa: 100, shop: 1 }, 100], [{ visa: {} }, 100], [{ visa: [5] }, 100], [{ visa: true }, 100], [{ visa: -1 }, 0], [{ visa: 1 }, -1], [{ visa: -60, shop: -41 }, -100], ['{"visa":1}', 100], [{ visa: 5 }, null], [{ visa: 5 }, NaN], [{ visa: 5 }, Infinity]];
  // Each written for `all` ('='), so it's the shares (or `all` itself) that decide here.
  const forAll = (s, all) => (s && typeof s === 'object' && !Array.isArray(s) ? { ...s, '=': all } : s);
  for (const [s, all] of no) assert.ok(B.rollRecordFits(forAll(s, all), all) === false, JSON.stringify([s, all]) + ' fits');
  const yes = [[{ visa: 1, shop: 1, gold: 1, rew: -1 }, 2], [{ visa: 0 }, 0], [{ visa: 100, shop: 0 }, 100], [{ visa: 9007199254740000 }, 9007199254740991], [{ visa: -100 }, -100], [{ visa: 40, shop: -40 }, -5]];
  for (const [s, all] of yes) assert.ok(B.rollRecordFits(forAll(s, all), all) === true, JSON.stringify([s, all]) + ' doesn\'t fit');
});

test('QA-F2. a month whose rolled amount was below zero (-$20.00, with an empty record) rolls $30.00 of card overspending: the pages show what the derivation shows, and one backfill leaves a record that fits', async () => {
  const base = blank([tx('visa', -3000, P1 + '-06', 'groc')]);
  const d0 = { ...base, months: [asg('groc', P1, -2000), asg('pay', P1, 2000)], prefs: { ...base.prefs, ['rolled:' + P1]: JSON.stringify({ groc: -2000 }), ['rolledby:' + P1]: '{"groc":{"=":-2000}}' } };
  let d = await seed(d0);
  const { plan } = F.planRoll(d, P1, P1, 'pay');
  await F.applyRoll(plan, 'pay', 'Card payoff');
  d = await B.loadAll();
  const rolled = J(d.prefs['rolled:' + P1]).groc;
  assert.ok(rolled === -2000 + plan[0].moves[0].amount, 'rolled ' + rolled);
  assert.ok(seen(d) === seen(strip(d)), 'the pages read a record that isn\'t the split');
  await F.backfillRollSplits(d);
  d = await B.loadAll();
  assert.ok(B.rollRecordFits(J(d.prefs['rolledby:' + P1]).groc, rolled) && seen(d) === seen(strip(d)), d.prefs['rolledby:' + P1]);
  assert.ok(await F.backfillRollSplits(d) === 0, 'the backfill keeps writing');
  assert.ok((await store.historyList()).every(h => !/rolledby/i.test(h.label || '')) && (await store.historyList()).length === 2, 'History: ' + (await store.historyList()).map(h => h.label).join(' | '));
});

// Left over after the fix (low; mixed versions only; owner android-ui, budget.js rollRecordFits/rollSplits): "fits" is
// "sums to no more than what rolled", so shares left by an undone roll still pass for a LARGER later roll that wrote
// no shares of its own, i.e. one made by a device still on v1.75.3. The backfill leaves it (it fits), so it stays.
test('QA-N1e. N1 where a device still on v1.75.3 rolls the month again after $64.99 more was bought on Visa Demo: all $200.00 is on a card', async () => {
  let d = await staleAfterUndo(twoCards());
  await store.put('transactions', tx('visa', -6499, P1 + '-22', 'groc'));
  d = await B.loadAll();
  await F.applyRoll(oldPlan(F.planRoll(d, P1, P1, 'pay').plan), 'pay', 'Card payoff');
  // v1.75.3 doesn't know rolledby: its roll leaves the key as it found it (this version's applyRoll would empty it).
  await store.setPref('rolledby:' + P1, WHOLE);
  d = await B.loadAll();
  assert.ok(d.prefs['rolled:' + P1] === JSON.stringify({ groc: 20000 }) && rta(d) === 98000, d.prefs['rolled:' + P1]);
  await F.backfillRollSplits(d);
  d = await B.loadAll();
  const c = B.coverageAll(d, M).visa;
  assert.ok(c.rolled === 15499 && c.ready === 0, `Visa Demo: rolled ${c.rolled}, Ready to pay ${c.ready}`);
});
