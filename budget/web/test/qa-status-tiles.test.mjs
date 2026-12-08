// QA (independent) for the v1.76 status tiles: the money behind "Cash to cover" and "On cards".
// Oracle: the category sheet's Overspent block (coverableLedger cash, coverableLedger byCard per card,
// rollsBefore per card) and the real cover writes (coverFromMany with caps, as the Cover sheet sends
// them for part 'cash'). Seeded random budgets with cash, two on-budget cards and an off-budget card,
// over last month .. two months ahead, rolling on and off, rolled_through unset/old/current.
// Fictional data only. Run from budget/web:  node --test test/qa-status-tiles.test.mjs
import 'fake-indexeddb/auto';
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.__APP_VERSION__ = 'test'; globalThis.__CHANGELOG__ = [];
globalThis.window = globalThis;
globalThis.addEventListener ||= () => {};
const si = globalThis.setInterval; globalThis.setInterval = (...a) => { const t = si(...a); t.unref?.(); return t; };
const st = globalThis.setTimeout; globalThis.setTimeout = (...a) => { const t = st(...a); t.unref?.(); return t; };
const stubs = {
  'platform.js': `export const budgetId = () => 'main'; export const budgetDbName = () => 'budget-qa-status-tiles';
    export const isLocal = () => false; export const isNative = false; export const haptic = () => {};
    export const apiFetch = async () => { throw new Error('offline'); }; export const webServerBudget = () => null; export const switchBudget = async () => {};`,
  'main.jsx': 'export const useModal = () => {}; export const nav = () => {};',
  'Info.jsx': 'export const Help = () => null;',
};
const hooks = `const stubs = ${JSON.stringify(stubs)};
export async function resolve(spec, ctx, next) {
  const f = spec.split('/').pop();
  if (spec.startsWith('.') && stubs[f] && ctx.parentURL?.includes('/src/')) return { url: 'data:text/javascript,' + encodeURIComponent(stubs[f]), shortCircuit: true };
  return next(spec, ctx);
}`;
register('data:text/javascript,' + encodeURIComponent(hooks));
const store = await import('../src/store.js');
const { ym, monthView, addMonths } = await import('../src/budget.js');
const F = await import('../src/features.js');

const M = ym(), P2 = addMonths(M, -2), P = addMonths(M, -1), N1 = addMonths(M, 1), N2 = addMonths(M, 2);
const CATS = ['groc', 'fun', 'gas', 'home'];
let TXS = [];
async function reset({ txs, assigns = [], prefs = {}, roll = true }) {
  const { db } = store;
  TXS = txs;
  for (const t of ['budget_months', 'household_prefs', 'history', 'outbox']) await db[t].clear();
  for (const [c, m, v] of assigns) await store.assign(c, m, v);
  await store.setPref('payoff_category_id', 'pay');
  if (roll) await store.setPref('roll_card_overspending', '1');
  for (const [k, v] of Object.entries(prefs)) await store.setPref(k, v);
  await db.history.clear(); await db.outbox.clear();
  return load();
}
async function load() {
  const { db } = store;
  return {
    accounts: [
      { id: 'chk', name: 'Demo Checking', type: 'checking', on_budget: 1, sort: 0 },
      { id: 'visa', name: 'Visa Demo', type: 'credit', on_budget: 1, sort: 1 },
      { id: 'store', name: 'Store Card Demo', type: 'credit', on_budget: 1, sort: 2 },
      { id: 'offc', name: 'Off Card Demo', type: 'credit', on_budget: 0, sort: 3 },
    ],
    groups: [{ id: 'g', name: 'Everyday', sort: 0 }],
    categories: [['groc', 'Fictional Grocer'], ['fun', 'Hobbies'], ['gas', 'Fuel'], ['home', 'Household'], ['pay', 'Card payoff']]
      .map(([id, name], i) => ({ id, group_id: 'g', name, sort: i, target: 0 })),
    months: (await db.budget_months.toArray()).filter(r => !r.deleted),
    txs: [{ id: 'inc', account_id: 'chk', amount: 5000000, date: P2 + '-01', category_id: null }, ...TXS],
    scheduled: [], rules: [],
    prefs: Object.fromEntries((await db.household_prefs.toArray()).filter(r => !r.deleted).map(r => [r.id, r.value])),
  };
}
const rowIn = (d, m, id) => monthView(d, m).groups.flatMap(g => g.rows).find(r => r.id === id);
const tx = (id, acct, cents, m, day, cat) => ({ id, account_id: acct, amount: -cents, date: `${m}-${String(day).padStart(2, '0')}`, category_id: cat });
function rng(seed) { return () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }; }
function scenario(seed) {
  const R = rng(seed), pick = a => a[Math.floor(R() * a.length)];
  const txs = [], assigns = [];
  let k = 0;
  for (const m of [P2, P, M, N1, N2]) for (const c of CATS) {
    const n = Math.floor(R() * 4);
    for (let i = 0; i < n; i++) txs.push(tx(`x${seed}-${k++}`, pick(['chk', 'visa', 'store', 'visa', 'offc', 'chk']), (1 + Math.floor(R() * 12)) * 500 + Math.floor(R() * 100), m, 1 + Math.floor(R() * 27), c));
    if (R() < 0.5) assigns.push([c, m, Math.floor(R() * 8) * 500]);
  }
  const through = pick([null, P2, P, P]);
  return { txs, assigns, prefs: through ? { rolled_through: through } : {}, roll: R() < 0.7 };
}

// What the category sheet's Overspent block shows (Budget.jsx Overspent): cash, per card here + before.
function block(d, T, r) {
  const o = F.coverableLedger(d, T, r.id, r.available);
  const e = F.rollsBefore(d, T, r.id, null, r.available);
  const cards = {};
  for (const [id, x] of Object.entries(o.byCard)) cards[id] = (cards[id] || 0) + x;
  for (const [id, w] of Object.entries(e.whenByCard)) for (const x of Object.values(w)) cards[id] = (cards[id] || 0) + x;
  return { cash: o.cash, cards: Object.fromEntries(Object.entries(cards).filter(([, x]) => x > 0)) };
}
const cardsOf = x => Object.fromEntries(x.cards.map(k => [k.id, k.amount]));

test('fuzz: tile sums equal the Overspent blocks, parts add up to the overspending, payoff excluded', async () => {
  const bad = [];
  for (let seed = 1; seed <= 120; seed++) {
    const sc = scenario(seed);
    const d = await reset(sc);
    for (const T of [P, M, N1, N2]) {
      const Tl = F.statusTiles(d, T);
      let cash = 0, card = 0;
      for (const r of F.moneyCheck(d, T).overspent) {
        const b = block(d, T, r);
        const x = F.overspendParts(d, T, r);
        cash += b.cash; card += Object.values(b.cards).reduce((s, y) => s + y, 0);
        const sumParts = x.cash + x.card;
        if (x.cash !== b.cash || JSON.stringify(Object.entries(cardsOf(x)).sort()) !== JSON.stringify(Object.entries(b.cards).sort()) || sumParts !== -r.available)
          bad.push({ seed, T, id: r.id, avail: r.available, cash: x.cash, card: x.card, blockCash: b.cash, blockCards: b.cards });
        if (Object.keys(cardsOf(x)).includes('offc')) bad.push({ seed, T, id: r.id, why: 'off-budget card listed under On cards' });
      }
      if (Tl.cash !== cash || Tl.card !== card) bad.push({ seed, T, why: 'tile totals', tile: [Tl.cash, Tl.card], blocks: [cash, card] });
      if (Tl.cashCats.concat(Tl.cardCats).some(x => x.r.id === 'pay')) bad.push({ seed, T, why: 'payoff listed' });
      // Ordering: most first.
      for (let i = 1; i < Tl.cashCats.length; i++) if (Tl.cashCats[i - 1].cash < Tl.cashCats[i].cash) bad.push({ seed, T, why: 'cash order' });
    }
  }
  assert.deepEqual(bad.slice(0, 8), [], `${bad.length} mismatches`);
});

// Cover all cash, as the Cover sheet sends it (only = 'cash': caps = coverableLedger cash per category),
// from Ready to assign. Then: no cash part left in T, card parts unchanged, RTA(T) down by exactly the
// Cash to cover total, other months' Ready to assign not moved more than that, and a second identical
// send on the same stale data covers nothing more (double tap: the writes are absolute, so the second
// one rewrites the same values; its return value still reports the amount, which nothing shows).
test('fuzz: Cover all cash covers exactly the cash parts, once', async () => {
  const bad = [];
  let n = 0, mixed = 0;
  for (let seed = 300; seed <= 400; seed++) for (const T of [P, M, N1, N2]) {
    let d = await reset(scenario(seed));
    if (F.isClosedMonth(d, T)) continue;
    const T0 = F.statusTiles(d, T);
    if (!T0.cash) continue;
    const ids = T0.cashCats.map(x => x.r.id);
    const caps = Object.fromEntries(T0.cashCats.map(x => [x.r.id, x.cash]));
    const rta0 = monthView(d, T).ready_to_assign;
    const rtaM0 = monthView(d, M).ready_to_assign;
    if (rta0 < T0.cash) continue;   // the fixture has plenty, but be safe
    const stale = d;
    const used = await F.coverFromMany(d, T, ids, [{ src: 'rta', amount: T0.cash }], 'QA cover all cash', caps);
    const again = await F.coverFromMany(stale, T, ids, [{ src: 'rta', amount: T0.cash }], 'QA cover all cash (double tap)', caps);
    d = await load();
    const T1 = F.statusTiles(d, T);
    const rta1 = monthView(d, T).ready_to_assign;
    const cardBefore = Object.fromEntries(T0.cardCats.map(x => [x.r.id, cardsOf(x)]));
    const cardAfter = Object.fromEntries(T1.cardCats.map(x => [x.r.id, cardsOf(x)]));
    const problems = [];
    if (used !== T0.cash) problems.push(`used ${used} != cash ${T0.cash}`);
    if (T1.cash !== 0) problems.push(`cash left ${T1.cash}`);
    if (rta1 !== rta0 - T0.cash) problems.push(`rta ${rta0}->${rta1}, expected -${T0.cash}`);
    if (JSON.stringify(cardBefore) !== JSON.stringify(cardAfter)) problems.push(`cards ${JSON.stringify(cardBefore)} -> ${JSON.stringify(cardAfter)}`);
    if (T1.card !== T0.card) problems.push(`card total ${T0.card}->${T1.card}`);
    // (Assigning in a later month lowers this month's Ready to assign too: money held for the future.)
    if (T > M && monthView(d, M).ready_to_assign < rtaM0 - T0.cash) problems.push('this month RTA moved more than the cover');
    if (problems.length) bad.push({ seed, T, again, problems });
    n++; if (T0.card > 0) mixed++;
  }
  assert.ok(n > 100 && mixed > 50, `exercised ${n} covers, ${mixed} with card parts`);
  assert.deepEqual(bad.slice(0, 8), [], `${bad.length} mismatches`);
});

test('Hide balances does not change the sums', async () => {
  const d = await reset(scenario(7));
  const hidden = { ...d, prefs: { ...d.prefs, hide_balances: '1' } };
  for (const T of [M, N1]) {
    const a = F.statusTiles(d, T), b = F.statusTiles(hidden, T);
    assert.deepEqual([a.cash, a.card, a.check.count], [b.cash, b.card, b.check.count]);
  }
});

test('an off-budget card purchase is cash to cover, never On cards', async () => {
  const d = await reset({ txs: [tx('o', 'offc', 4000, M, 3, 'fun'), tx('v', 'visa', 1500, M, 4, 'fun')] });
  const T = F.statusTiles(d, M);
  assert.equal(T.cash, 4000);
  assert.equal(T.card, 1500);
  assert.equal(T.cashCats[0].offCard, true);
});

test('closed past month: tiles still add up and statusTiles does not throw', async () => {
  const d = await reset({ txs: [tx('a', 'chk', 3000, P, 3, 'fun'), tx('b', 'visa', 2000, P, 4, 'fun')], prefs: { closed_through: P, rolled_through: P2 } });
  const T = F.statusTiles(d, P);
  assert.equal(T.cash + T.card, 5000);
});
