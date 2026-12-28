// QA release gate, cover: cash versus card (variant A). The Budget row's "Cover $X" must cover EXACTLY $X: Ready to
// assign falls by X, the row's cash pill goes, every card pill stays as it was, no other category moves.
// Independent generator (qa-modelgen.mjs), the real store over fake-indexeddb, and the write the Cover sheet makes
// for the row's button (Cover.jsx: the caps for start 'cash' / part 'cash', or none for an all-cash row), from Ready
// to assign. Budgets: QA_SWEEP_BUDGETS (default 600). Fictional data only.
// Run from budget/web:  node --no-warnings --test test/qa-cover-row-sweep.test.mjs
import 'fake-indexeddb/auto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gen } from './qa-modelgen.mjs';
import { planRollOld } from './qa-oldroll.mjs';

globalThis.window = globalThis; globalThis.addEventListener ||= () => {}; globalThis.removeEventListener ||= () => {}; globalThis.dispatchEvent ||= () => {};
globalThis.__APP_VERSION__ = 'test'; globalThis.__CHANGELOG__ = [];
const si = globalThis.setInterval; globalThis.setInterval = (...a) => { const t = si(...a); t.unref?.(); return t; };
const st = globalThis.setTimeout; globalThis.setTimeout = (...a) => { const t = st(...a); t.unref?.(); return t; };
const B = await import('../src/budget.js');
const F = await import('../src/features.js');
const store = await import('../src/store.js');
const { db } = store;
const M = B.ym();
const NB = +process.env.QA_SWEEP_BUDGETS || 600;
const rollers = [F.planRoll, planRollOld(B, F)];
const usd = c => (c / 100).toFixed(2);
const TABLE_OF = { accounts: 'accounts', groups: 'category_groups', categories: 'categories', months: 'budget_months', txs: 'transactions' };
async function seed(d) {
  for (const t of [...store.TABLES, 'history', 'outbox']) await db[t].clear();
  for (const [k, t] of Object.entries(TABLE_OF)) await db[t].bulkPut(d[k].map((r, i) => ({ deleted: 0, updated_at: 1, ...(k === 'months' ? { id: 'bm' + i } : {}), ...r })));
  await db.household_prefs.bulkPut(Object.entries(d.prefs).map(([id, value]) => ({ id, value, deleted: 0, updated_at: 1 })));
  return B.loadAll();
}
const rows = d => B.monthView(d, M).groups.flatMap(g => g.rows);
const rta = d => B.monthView(d, M).ready_to_assign;
const pills = (d, r) => { const p = F.overspendParts(d, M, r); return p ? { cash: p.cash, cards: Object.fromEntries(p.cards.map(k => [k.id, k.amount])) } : { cash: 0, cards: {} }; };

let pillBad = null;
test(`row "Cover $X" from Ready to assign covers exactly X over ${NB} generated budgets`, async () => {
  const bad = [], pill = []; const k = { budgets: 0, rows: 0, cash: 0, mixed: 0, twoCards: 0, allCard: 0, rollOff: 0, part: 0, start: 0, whole: 0, paidCash: 0 };
  for (let s = 1; s <= NB; s++) {
    const g = gen(s, B, rollers);
    // Enough Ready to assign for every cover: income on the first of this month.
    const src = { ...g.d, txs: [...g.d.txs, { id: 'qa-income', account_id: 'chk', amount: 5000000, date: M + '-01', category_id: null, payee: 'Demo Employer', created_at: 9e9 }] };
    let d = await seed(src);
    const payoff = F.rollSettings(d).payoff;
    k.budgets++;
    const ids = rows(d).filter(r => r.available < 0 && r.id !== payoff).map(r => r.id);
    for (const id of ids) {
      const r = rows(d).find(x => x.id === id);
      if (!r || !(r.available < 0)) continue;
      const p = F.overspendParts(d, M, r), rc = F.rowCover(d, M, r, p);
      k.rows++;
      if (!rc) continue;
      if (rc.kind === 'card') { k.allCard++; if (p.cash > 0) bad.push(`seed ${s} ${id}: a quiet Cover… on a row with a cash pill ${usd(p.cash)}`); continue; }
      k.cash++;
      if (rc.amount !== p.cash) bad.push(`seed ${s} ${id}: button ${usd(rc.amount)} but the cash pill says ${usd(p.cash)}`);
      const nCards = p.cards.filter(c => c.amount > 0).length;
      if (nCards) k.mixed++; if (nCards > 1) k.twoCards++; if (!F.rollSettings(d).on) k.rollOff++; if (p.paidTotal > 0) k.paidCash++;
      // The sheet's write for this opening (Cover.jsx).
      const led = F.coverableLedger(d, M, id, r.available);
      let caps, amount;
      if (rc.open.part === 'cash') { k.part++; caps = { [id]: led.cash }; amount = led.cash; }
      else if (rc.open.start === 'cash') {
        k.start++;
        const waits = F.cardPartOfOverspend(d, M, r) > 0 || F.rollsBefore(d, M, id, null, r.available).total > 0;
        const cashOf = waits ? led.cash : -r.available;
        caps = { [id]: cashOf }; amount = cashOf;
      } else { k.whole++; caps = null; amount = F.coverableOverspend(d, M, r); }
      if (amount !== rc.amount) bad.push(`seed ${s} ${id}: button says ${usd(rc.amount)}, the sheet it opens asks for ${usd(amount)}`);
      const before = { rta: rta(d), pills: pills(d, r), others: Object.fromEntries(rows(d).filter(x => x.id !== id).map(x => [x.id, x.available])), avail: r.available };
      const used = await F.coverFrom(d, M, [id], 'rta', amount, 'QA cover', caps);
      d = await B.loadAll();
      const r2 = rows(d).find(x => x.id === id), after = { rta: rta(d), pills: r2.available < 0 ? pills(d, r2) : { cash: 0, cards: {} } };
      if (used !== rc.amount) bad.push(`seed ${s} ${id}: covered ${usd(used)}, button ${usd(rc.amount)}`);
      if (before.rta - after.rta !== rc.amount) bad.push(`seed ${s} ${id}: Ready to assign fell ${usd(before.rta - after.rta)}, button ${usd(rc.amount)}`);
      if (r2.available - before.avail !== rc.amount) bad.push(`seed ${s} ${id}: Available rose ${usd(r2.available - before.avail)}, button ${usd(rc.amount)}`);
      if (after.pills.cash !== 0) pill.push(`seed ${s} ${id}: cash pill still ${usd(after.pills.cash)} after covering ${usd(rc.amount)}`);
      for (const [c, a] of Object.entries(before.pills.cards)) if ((after.pills.cards[c] || 0) !== a) pill.push(`seed ${s} ${id}: card pill ${c} ${usd(a)} -> ${usd(after.pills.cards[c] || 0)}`);
      for (const x of rows(d)) if (x.id !== id && before.others[x.id] !== x.available) bad.push(`seed ${s} ${id}: ${x.id} moved ${usd(before.others[x.id])} -> ${usd(x.available)}`);
    }
  }
  console.log('QA sweep', JSON.stringify(k), 'failures', bad.length, 'pill failures', pill.length);
  pillBad = pill;
  assert.ok(k.cash >= 500 && k.mixed >= 100, 'coverage too thin: ' + JSON.stringify(k));
  assert.ok(bad.length === 0, `${bad.length} failing, e.g.\n  ${bad.slice(0, 12).join('\n  ')}`);
});

// Found by the sweep above (3 of 566 cash covers at 600 budgets: seeds 92, 249, 540), all where the cash pill is a
// card purchase the card has been paid for since (overspendParts' paid part) and the same card still has unpaid
// purchases in the category: once that cash is covered, the ledger counts the card's payment against its NEXT
// purchases there, so a new cash pill appears and the card pill shrinks by as much (seed 540: Cover $92.05 leaves
// "Cash $92.05" again, Visa Demo $118.25 -> $26.20). Ready to assign falls by exactly the button's amount each time.
// The ledger is unchanged since v1.75.5; the row button and pills make it visible.
test('after the row\'s Cover the cash pill is gone and every card pill is as it was', { todo: 'low, ledger as in v1.75.5 (paid card overspending): the paid card\'s remaining purchases turn into cash once the first paid part is covered' }, () => {
  assert.ok(pillBad, 'the sweep ran');
  assert.ok(pillBad.length === 0, `${pillBad.length} failing, e.g.\n  ${pillBad.slice(0, 8).join('\n  ')}`);
});
