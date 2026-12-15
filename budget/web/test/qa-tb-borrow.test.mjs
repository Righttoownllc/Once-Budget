// QA release gate (independent of the builders' tests) for Take back in a month that borrowed from a later one.
// Requirement: taking X back frees exactly X on that page (Ready to assign before borrows +X there and this month);
// what the page SHOWS rises by X less the borrows it no longer needs (`repays`); the cards' Ready to pay (and the spare
// in Card payoff) fall by X; no balance and no other category changes; every page stays conserved; the words say the
// model's numbers; funding X again restores this and later pages; budgets with no borrow behave as v1.75.5 does.
// Generator: qa-modelgen.mjs + qa-borrowgen.mjs. Budgets: QA_GATE_BUDGETS (default 600; the gate was run over 3,000).
// The comparison with v1.75.5 needs QA_BASE=<a checkout of 76000a9>/budget/web (with node_modules); skipped without.
// Run from budget/web:  node --no-warnings --test test/qa-tb-borrow.test.mjs
import 'fake-indexeddb/auto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { gen, rng, CATS, setAsg, addAsg, sumAsg } from './qa-modelgen.mjs';
import { withBorrows, BORROW, HOLD, KINDS } from './qa-borrowgen.mjs';
import { planRollOld } from './qa-oldroll.mjs';

globalThis.window = globalThis; globalThis.addEventListener ||= () => {}; globalThis.removeEventListener ||= () => {}; globalThis.dispatchEvent ||= () => {};
globalThis.__APP_VERSION__ = 'test'; globalThis.__CHANGELOG__ = [];
const si = globalThis.setInterval; globalThis.setInterval = (...a) => { const t = si(...a); t.unref?.(); return t; };
const st = globalThis.setTimeout; globalThis.setTimeout = (...a) => { const t = st(...a); t.unref?.(); return t; };
const B = await import('../src/budget.js');
const F = await import('../src/features.js');
const store = await import('../src/store.js');
const { db } = store;
const BASE = process.env.QA_BASE || '';
const F0 = BASE ? await import(pathToFileURL(BASE + '/src/features.js').href) : null;
const M = B.ym(), P1 = B.addMonths(M, -1), P2 = B.addMonths(M, -2), P3 = B.addMonths(M, -3), N = B.addMonths(M, 1), N2 = B.addMonths(M, 2);
const PAGES = [P3, P2, P1, M, N, N2];
const NB = +process.env.QA_GATE_BUDGETS || 600;
const mon = m => B.monthLabel(m).split(' ')[0];
const usd = c => (c / 100).toFixed(2);
const rows = (d, m = M) => B.monthView(d, m).groups.flatMap(g => g.rows);
const avail = (d, id, m = M) => rows(d, m).find(r => r.id === id)?.available;
const none = bad => assert.ok(bad.length === 0, `${bad.length} failing, e.g.\n  ${bad.slice(0, 10).join('\n  ')}`);

// ---- the model, from the requirement ---------------------------------------------------------------------------
// Ready to assign before borrows: the cash in budget accounts through the month, less what the categories hold, less
// everything assigned in later months (holds included, borrows not).
const rawOf = (d, m) => {
  const on = new Set(d.accounts.filter(a => a.on_budget).map(a => a.id));
  const cash = d.txs.reduce((t, x) => t + (x.date.slice(0, 7) <= m && on.has(x.account_id) ? x.amount : 0), 0);
  const later = d.months.reduce((t, b) => t + (b.month > m && b.category_id !== BORROW ? b.assigned : 0), 0);
  return cash - rows(d, m).reduce((t, x) => t + x.available, 0) - later;
};
const recorded = (d, m) => Math.max(0, -sumAsg(d, BORROW, m));
// A borrow recorded in month k covers month k-1, as far as that month is short. A page counts every such borrow after it.
const borrowsOf = (d, m) => { const out = {}; for (const k of new Set(d.months.filter(b => b.category_id === BORROW && b.month > m).map(b => b.month))) { const c = Math.min(recorded(d, k), Math.max(0, -rawOf(d, B.addMonths(k, -1)))); if (c > 0) out[k] = c; } return out; };
const lentOf = (d, m) => Object.values(borrowsOf(d, m)).reduce((t, x) => t + x, 0);
const shownOf = (d, m) => rawOf(d, m) + lentOf(d, m);
const pageOf = (d, m) => { const v = B.monthView(d, m); const o = { rta: v.ready_to_assign, raw: v.rta_raw, bfn: v.borrowed_from_next }; for (const r of rows(d, m)) o[r.id] = r.available; for (const [id, c] of Object.entries(B.coverageAll(d, m))) o['ready.' + id] = c.ready; return JSON.stringify(Object.keys(o).sort().map(k => [k, o[k]])); };
const amounts = s => [...s.matchAll(/-?\$[\d,]+\.\d\d/g)].map(x => Math.round(parseFloat(x[0].replace(/[$,]/g, '')) * 100));

const rollers = [F.planRoll, planRollOld(B, F)];
const cases = [];
for (let s = 1; s <= NB; s++) cases.push(withBorrows(gen(s, B, rollers), B));

test('B0. the generator reaches every kind: no borrow, a hold, borrowed from next month, next month borrowed from the one after, both; exact, short and stale borrows', () => {
  const k = {}, f = {};
  for (const { info } of cases) { k[info.kind] = (k[info.kind] || 0) + 1; for (const x of Object.values(info.fit)) f[x] = (f[x] || 0) + 1; }
  for (const x of KINDS) assert.ok(k[x] >= NB / 20, `${x}: ${k[x]} of ${NB}`);
  for (const x of ['exact', 'short', 'stale']) assert.ok(f[x] >= NB / 20, `${x}: ${f[x]} of ${NB}`);
});

test('B1. every page of every budget: monthView\'s Ready to assign before borrows and as shown are the model\'s; conserved', () => {
  const bad = [];
  for (const { d, info } of cases) for (const m of PAGES) {
    const v = B.monthView(d, m);
    if (v.rta_raw !== rawOf(d, m)) bad.push(`seed ${info.seed} ${m}: before borrows ${usd(v.rta_raw)}, model ${usd(rawOf(d, m))}`);
    if (v.ready_to_assign !== shownOf(d, m)) bad.push(`seed ${info.seed} ${m} (${info.kind}): shows ${usd(v.ready_to_assign)}, model ${usd(shownOf(d, m))}`);
    if (v.borrowed_from_next !== (borrowsOf(d, m)[B.addMonths(m, 1)] || 0)) bad.push(`seed ${info.seed} ${m}: borrowed from next`);
  }
  none(bad);
});

const budgetCards = d => d.accounts.filter(a => a.type === 'credit' && a.on_budget);
const K = { takes: 0, borrowedTakes: 0, repayAll: 0, repayPart: 0, repayNone: 0, fell: 0, later: 0, laterPay: 0, offeredBorrowed: 0, zeroBorrowed: 0, restoreEarlier: 0 };
const fellEg = [];

test('B2. Take back X on any page, borrows or not: frees exactly X there and this month; the shown figure, repays and repaysNext are the model\'s; set aside -X; no balance, no other category, no hold and no borrow row changes; the words carry the model\'s numbers; funding X again restores this and later pages', () => {
  const bad = [];
  for (const { d, info } of cases) {
    if (!info.hasPayoff) { if (F.payoffTakeable(d, M).here !== 0) bad.push(`seed ${info.seed}: something to take back without a payoff category`); continue; }
    const r = rng(info.seed + 4242), int = (a, b) => a + Math.floor(r() * (b - a + 1));
    for (const p of PAGES) {
      const tk = F.payoffTakeable(d, p, M), at = p < M ? M : p;
      const borrowedHere = lentOf(d, at) > 0;
      if (F.payoffBorrowed(d, p, M) !== lentOf(d, at)) bad.push(`seed ${info.seed} ${p}: payoffBorrowed ${usd(F.payoffBorrowed(d, p, M))}, model ${usd(lentOf(d, at))}`);
      if (p === M && borrowedHere) { if (tk.here > 0) K.offeredBorrowed++; else if (tk.total > 0) K.zeroBorrowed++; }
      if (!(tk.here > 0)) continue;
      for (const X of new Set([tk.here, 1, int(1, tk.here), Math.min(tk.here, 5000)])) {
        K.takes++; if (borrowedHere) K.borrowedTakes++;
        const sh = F.payoffShift(d, p, -X, M), say = m => bad.push(`seed ${info.seed} (${info.kind} ${JSON.stringify(info.fit)}): take ${usd(X)} on ${p}: ${m}`);
        if (sh.delta !== -X) { say(`the sheet applies ${usd(-sh.delta)}`); continue; }
        const d2 = setAsg(d, 'pay', p, sh.assigned);
        // frees exactly X
        if (rawOf(d2, p) - rawOf(d, p) !== X || rawOf(d2, M) - rawOf(d, M) !== X) say(`freed ${usd(rawOf(d2, p) - rawOf(d, p))} on that page, ${usd(rawOf(d2, M) - rawOf(d, M))} this month`);
        // every later page too (this month's take-back is this month's money, there on every later page)
        // (Declared since v1.75.5, counted: with a card payment dated after that page, the page it is dated in can rise by
        // less, the payment having used this money there.)
        for (const q of PAGES) if (q > at && rawOf(d2, q) - rawOf(d, q) !== X) { if (d.txs.some(t => t.amount > 0 && t.date.slice(0, 7) > at && d.accounts.find(a => a.id === t.account_id)?.type === 'credit')) K.laterPay++; else say(`${q} freed ${usd(rawOf(d2, q) - rawOf(d, q))}`); }
        // the shown figure and what it repays
        const b0 = borrowsOf(d, at), b1 = borrowsOf(d2, at), nx = B.addMonths(at, 1);
        const repays = lentOf(d, at) - lentOf(d2, at), repaysNext = (b0[nx] || 0) - (b1[nx] || 0);
        if (sh.rta !== shownOf(d, at) || sh.rtaAfter !== shownOf(d2, at)) say(`the sheet shows ${usd(sh.rta)} -> ${usd(sh.rtaAfter)}, model ${usd(shownOf(d, at))} -> ${usd(shownOf(d2, at))}`);
        if (sh.repays !== repays || sh.repaysNext !== repaysNext) say(`repays ${usd(sh.repays)} (next ${usd(sh.repaysNext)}), model ${usd(repays)} (next ${usd(repaysNext)})`);
        if (repays < 0) say('a borrow grew');
        if (sh.rtaAfter - sh.rta !== X - sh.repays) say('shown rise is not X less the repayment');
        const gain = X - repays;
        if (repays > 0 && gain === 0) K.repayAll++; else if (repays > 0 && gain > 0) K.repayPart++; else if (repays === 0) K.repayNone++;
        if (gain < 0) { K.fell++; if (fellEg.length < 3) fellEg.push(`seed ${info.seed} ${p}: take ${usd(X)}: shown ${usd(sh.rta)} -> ${usd(sh.rtaAfter)}; "${F.payoffRepayLine(sh)}"; toast "Took ${B.fmt(X)} back${F.takeBackWhere(sh)}"`); }
        if (repays > repaysNext) K.later++;
        // nothing else moves
        for (const q of PAGES) for (const c of CATS) if (avail(d, c, q) !== avail(d2, c, q)) say(`${c} changed on ${q}`);
        if (avail(d, 'pay', at) - avail(d2, 'pay', at) !== X) say(`Card payoff fell ${usd(avail(d, 'pay', at) - avail(d2, 'pay', at))}`);
        for (const c of [BORROW, HOLD]) for (const q of PAGES) if (sumAsg(d, c, q) !== sumAsg(d2, c, q)) say(`${c} row changed`);
        const s0 = F.payoffSetAside(d, at), s1 = F.payoffSetAside(d2, at), c0 = B.coverageAll(d, at), c1 = B.coverageAll(d2, at);
        let left = 0;
        for (const a of d.accounts.filter(a => a.type === 'credit')) {
          const b = c0[a.id], e = c1[a.id], line = sh.cards.find(z => z.id === a.id);
          if (b.debt !== e.debt || (b.overspent || 0) !== (e.overspent || 0) || (b.uncategorized || 0) !== (e.uncategorized || 0)) say(`${a.id}: balance or overspending changed`);
          if (b.ready !== e.ready ? !(line && line.before === b.ready && line.after === e.ready && line.name === a.name) : !!line) say(`${a.id}: the effect line is wrong`);
          if (a.on_budget) left += b.ready - e.ready;
        }
        if (left + (s0.spare - s1.spare) !== X) say(`Ready to pay fell ${usd(left)}, spare ${usd(s0.spare - s1.spare)}`);
        // conservation after, every page
        for (const q of PAGES) { const v = B.monthView(d2, q); if (v.rta_raw !== rawOf(d2, q) || v.ready_to_assign !== shownOf(d2, q)) say(`${q} not the model's after`); }
        // the words
        const line = F.payoffRepayLine(sh), where = F.takeBackWhere(sh), arrow = F.takeBackWhere(sh, '→');
        const who = repays === repaysNext ? `${mon(nx)}'s money that ${mon(at)} borrowed` : `later months' money that ${mon(at)} borrowed`;
        const wantLine = repays > 0 ? `${B.fmt(repays)} goes back to ${who}` : '';
        const wantWhere = t => (!(repays > 0) ? ` ${t} Ready to assign` : !(gain > 0) ? ` ${t} ${who}` : `: ${B.fmt(repays)} ${t} ${who}, ${B.fmt(gain)} ${t} Ready to assign`);
        if (line !== wantLine) say(`repay line "${line}", model "${wantLine}"`);
        if (where !== wantWhere('to') || arrow !== wantWhere('→')) say(`toast "${where}", model "${wantWhere('to')}"`);
        if (gain > 0 && repays > 0 && amounts(where).reduce((t, x) => t + x, 0) !== X) say('the toast\'s two amounts are not X');
        if (p !== M) continue;
        // funding it again
        const d3 = addAsg(d2, 'pay', M, F.payoffAssignFor(d2, M, X));
        for (const q of [M, N, N2]) if (pageOf(d, q) !== pageOf(d3, q)) say(`funding it again does not restore ${q}`);
        if ([P1, P2, P3].some(q => pageOf(d, q) !== pageOf(d3, q))) K.restoreEarlier++;
      }
    }
  }
  console.log('B2 counts ' + JSON.stringify(K)); for (const e of fellEg) console.log('B2 shown figure fell: ' + e);
  assert.ok(K.takes > NB * 3 && K.borrowedTakes > NB / 2 && K.repayAll > NB / 20 && K.repayPart > NB / 20, JSON.stringify(K));
  none(bad);
});

test('B3. a month that borrowed from next month offers what a month that did not would: the same budget without its borrow rows offers the same amount (v1.75.5 offered nothing where the whole need was borrowed)', () => {
  const bad = []; let n = 0, base0 = 0;
  for (const { d, info } of cases) {
    if (!info.hasPayoff || !d.months.some(b => b.category_id === BORROW)) continue;
    const bare = { ...d, months: d.months.filter(b => b.category_id !== BORROW) };
    for (const p of PAGES) {
      n++;
      const a = F.payoffTakeable(d, p, M), b = F.payoffTakeable(bare, p, M);
      if (a.here !== b.here || a.total !== b.total || a.earlier !== b.earlier || a.at !== b.at) bad.push(`seed ${info.seed} ${p} (${info.kind}): offers ${usd(a.here)} of ${usd(a.total)}, without the borrow rows ${usd(b.here)} of ${usd(b.total)}`);
      if (F0 && p === M && a.here > 0 && F0.payoffTakeable(d, p, M).here === 0) base0++;
    }
  }
  console.log(`B3: ${n} pages; v1.75.5 offered nothing on ${base0} of this month's pages that now offer something`);
  assert.ok(n > NB);
  none(bad);
});

test('B4. budgets with no borrow row (holds included): payoffTakeable and payoffShift are v1.75.5\'s on every page, the new fields are 0, and the words are the old ones', { skip: !F0 && 'set QA_BASE to a checkout of 76000a9 (budget/web)' }, () => {
  const bad = []; let n = 0, takes = 0, holds = 0;
  for (const { d, info } of cases) {
    if (d.months.some(b => b.category_id === BORROW)) continue;
    n++; if (d.months.some(b => b.category_id === HOLD)) holds++;
    const r = rng(info.seed + 77), int = (a, b) => a + Math.floor(r() * (b - a + 1));
    for (const p of PAGES) {
      const a = F.payoffTakeable(d, p, M), b = F0.payoffTakeable(d, p, M);
      if (JSON.stringify(a) !== JSON.stringify(b)) bad.push(`seed ${info.seed} ${p}: takeable ${JSON.stringify(a)} was ${JSON.stringify(b)}`);
      if (F.payoffBorrowed(d, p, M) !== 0) bad.push(`seed ${info.seed} ${p}: payoffBorrowed without a borrow`);
      for (const X of new Set([-a.here, -1, -int(1, Math.max(1, a.here)), -(a.here + 100), 0, 1, 2500, int(1, 40000)])) {
        takes++;
        const { repays, repaysNext, ...x } = F.payoffShift(d, p, X, M), y = F0.payoffShift(d, p, X, M);
        if (JSON.stringify(x) !== JSON.stringify(y)) bad.push(`seed ${info.seed} ${p} ${usd(X)}: shift ${JSON.stringify(x)} was ${JSON.stringify(y)}`);
        if (repays !== 0 || repaysNext !== 0) bad.push(`seed ${info.seed} ${p} ${usd(X)}: repays ${repays}/${repaysNext} without a borrow`);
        if (X < 0 && (F.takeBackWhere({ repays, repaysNext, ...x }) !== ' to Ready to assign' || F.payoffRepayLine({ repays, repaysNext, ...x }) !== '')) bad.push(`seed ${info.seed} ${p}: words changed`);
      }
    }
  }
  console.log(`B4: ${n} budgets (${holds} with a hold), ${takes} shifts compared with v1.75.5`);
  assert.ok(n > NB / 8 && holds > NB / 40);
  none(bad);
});

test('B5. funding is unchanged by the fix where there is no take-back: payoffShift for a positive amount in a borrowed month repays nothing and matches v1.75.5', { skip: !F0 && 'set QA_BASE to a checkout of 76000a9 (budget/web)' }, () => {
  const bad = []; let n = 0;
  for (const { d, info } of cases) {
    if (!info.hasPayoff || !d.months.some(b => b.category_id === BORROW)) continue;
    for (const X of [1, 2500, 100000]) {
      n++;
      const { repays, repaysNext, ...x } = F.payoffShift(d, M, X, M), y = F0.payoffShift(d, M, X, M);
      if (JSON.stringify(x) !== JSON.stringify(y) || repays || repaysNext) bad.push(`seed ${info.seed} fund ${usd(X)}`);
    }
  }
  assert.ok(n > NB / 2);
  none(bad);
});

// ---- the reported shape, through the real store ----------------------------------------------------------------
const TABLE_OF = { accounts: 'accounts', groups: 'category_groups', categories: 'categories', months: 'budget_months', txs: 'transactions' };
async function seed(d) {
  for (const t of [...store.TABLES, 'history', 'outbox']) await db[t].clear();
  for (const [k, t] of Object.entries(TABLE_OF)) await db[t].bulkPut(d[k].map((r, i) => ({ deleted: 0, updated_at: 1, ...(k === 'months' ? { id: 'bm' + i } : {}), ...r })));
  await db.household_prefs.bulkPut(Object.entries(d.prefs).map(([id, value]) => ({ id, value, deleted: 0, updated_at: 1 })));
  return B.loadAll();
}
/**
 * Rolling on. Store card: $1,964.73 of Hobbies overspending from last month, rolled into Card payoff (Available
 * -$1,964.73, nothing assigned this month). Visa Demo: $1,730.31 of Groceries this month, Groceries assigned $1,019.16
 * (Ready to pay $1,019.16, overspent $711.15). Demo Checking $8,695.04; Fuel holds $6,587.26; $1,250.00 assigned to
 * Fuel next month: Ready to assign before borrows -$161.38, a borrow of $161.38 recorded next month (shown $0.00).
 */
function shape({ borrow = 16138 } = {}) {
  const A = (c, m, a) => ({ category_id: c, month: m, assigned: a, deleted: 0 });
  let d = {
    accounts: [{ id: 'chk', name: 'Demo Checking', type: 'checking', on_budget: 1, sort: 0 }, { id: 'visa', name: 'Visa Demo', type: 'credit', on_budget: 1, sort: 1 }, { id: 'shop', name: 'Store card', type: 'credit', on_budget: 1, sort: 2 }],
    groups: [{ id: 'g', name: 'Everyday', sort: 0 }, { id: 'dg', name: 'Debt', sort: 1 }],
    categories: [['groc', 'Groceries', 'g'], ['fun', 'Hobbies', 'g'], ['gas', 'Fuel', 'g'], ['pay', 'Card payoff', 'dg']].map(([id, name, group_id], i) => ({ id, group_id, name, sort: i, target: 0, note: '' })),
    months: [A('gas', P1, 658726)], scheduled: [], rules: [],
    txs: [{ id: 's0', account_id: 'chk', amount: 869504, date: P3 + '-01', category_id: null, payee: 'Starting balance', created_at: 1 },
      { id: 't1', account_id: 'shop', amount: -196473, date: P1 + '-12', category_id: 'fun', payee: 'Demo Shop', created_at: 2 }],
    prefs: { payoff_category_id: 'pay', roll_card_overspending: '1' },
  };
  d = F.planRoll(d, P1, P1, 'pay').after;
  d = { ...d, prefs: { ...d.prefs, rolled_through: P1 } };
  d = { ...d, months: [...d.months, A('groc', M, 101916), A('gas', N, 125000)], txs: [...d.txs, { id: 't2', account_id: 'visa', amount: -173031, date: M + '-05', category_id: 'groc', payee: 'Demo Shop', created_at: 3 }] };
  if (borrow) d = { ...d, months: [...d.months, A(BORROW, N, -borrow)], prefs: { ...d.prefs, ['borrow:' + M]: JSON.stringify([{ cat: 'groc', amount: borrow, date: M + '-06' }]) } };
  return d;
}
const look = (d, m = M) => { const v = B.monthView(d, m), c = B.coverageAll(d, m); return [v.rta_raw, v.ready_to_assign, avail(d, 'pay', m), c.visa.ready, c.visa.debt, c.shop.ready, c.shop.debt, avail(d, 'groc', m), avail(d, 'gas', m)].map(usd).join(' / '); };

test('S1. the reported shape: v1.75.5 offers nothing; now $1,019.16; take $50.00 then the rest, Undo, Redo; the figures, History labels, next month\'s page, the "Owed to" row and the To check item at each step', async () => {
  let d = await seed(shape());
  // before borrows / shown / Card payoff / Visa Ready to pay / Visa balance / Store Ready to pay / Store balance / Groceries / Fuel
  assert.ok(look(d) === '-161.38 / 0.00 / -1964.73 / 1019.16 / 1730.31 / 0.00 / 1964.73 / -711.15 / 6587.26', look(d));
  assert.ok(B.monthView(d, M).borrowed_from_next === 16138 && F.borrowItems(d, M).owed === 16138 && !F.moneyCheck(d, M).staleBorrow);
  if (F0) assert.ok(F0.payoffTakeable(d, M).here === 0, 'v1.75.5 offered ' + F0.payoffTakeable(d, M).here);
  assert.ok(F.payoffTakeable(d, M).here === 101916 && F.payoffBorrowed(d, M) === 16138, String(F.payoffTakeable(d, M).here));
  const nextBefore = look(d, N), nextRaw = B.monthView(d, N).rta_raw;

  let sh = F.payoffShift(d, M, -5000);
  assert.ok(sh.repays === 5000 && sh.repaysNext === 5000 && sh.rta === 0 && sh.rtaAfter === 0, JSON.stringify(sh));
  assert.ok(F.payoffShiftLine(sh) === "Visa Demo's Ready to pay drops to $969.16." && F.payoffRepayLine(sh) === `$50.00 goes back to ${mon(N)}'s money that ${mon(M)} borrowed`, F.payoffShiftLine(sh) + ' ' + F.payoffRepayLine(sh));
  assert.ok(await F.takeBackFromPayoff(d, M, 5000) === 5000);
  d = await B.loadAll();
  assert.ok(look(d) === '-111.38 / 0.00 / -2014.73 / 969.16 / 1730.31 / 0.00 / 1964.73 / -711.15 / 6587.26', look(d));
  let [h] = await store.historyList();
  assert.ok(h.label === `Took $50.00 back from Card payoff to ${mon(N)}'s money that ${mon(M)} borrowed`, h.label);
  // the borrow row is not rewritten: the page counts $111.38 of the $161.38 recorded; the rest shows under To check
  assert.ok(sumAsg(d, BORROW, N) === -16138 && F.borrowItems(d, M).owed === 11138);
  let mc = F.moneyCheck(d, M).staleBorrow;
  assert.ok(mc && mc.recorded === 16138 && mc.used === 11138 && mc.extra === 5000, JSON.stringify(mc));
  assert.ok(F.statusTiles(d, M).check.staleBorrow === 1);
  // next month's page: all $50.00 arrives there
  assert.ok(B.monthView(d, N).rta_raw - nextRaw === 5000 && B.monthView(d, N).ready_to_assign - nextRaw === 5000, look(d, N) + ' was ' + nextBefore);

  sh = F.payoffShift(d, M, -96916);
  assert.ok(F.payoffTakeable(d, M).here === 96916 && sh.repays === 11138 && sh.rtaAfter === 85778, JSON.stringify(sh));
  assert.ok(await F.takeBackFromPayoff(d, M, 96916) === 96916);
  d = await B.loadAll();
  assert.ok(look(d) === '857.78 / 857.78 / -2983.89 / 0.00 / 1730.31 / 0.00 / 1964.73 / -711.15 / 6587.26', look(d));
  [h] = await store.historyList();
  assert.ok(h.label === `Took $969.16 back from Card payoff: $111.38 to ${mon(N)}'s money that ${mon(M)} borrowed, $857.78 to Ready to assign`, h.label);
  assert.ok(F.borrowItems(d, M).owed === 0 && F.moneyCheck(d, M).staleBorrow.extra === 16138);
  assert.ok(F.payoffTakeable(d, M).here === 0);

  await store.undoBatch(h.batch); d = await B.loadAll();
  assert.ok(look(d) === '-111.38 / 0.00 / -2014.73 / 969.16 / 1730.31 / 0.00 / 1964.73 / -711.15 / 6587.26', 'Undo: ' + look(d));
  const first = (await store.historyList()).find(x => /Took \$50\.00/.test(x.label));
  await store.undoBatch(first.batch); d = await B.loadAll();
  assert.ok(look(d) === '-161.38 / 0.00 / -1964.73 / 1019.16 / 1730.31 / 0.00 / 1964.73 / -711.15 / 6587.26', 'Undo 2: ' + look(d));
  assert.ok(look(d, N) === nextBefore && !F.moneyCheck(d, M).staleBorrow && F.borrowItems(d, M).owed === 16138, 'Undo 2 next: ' + look(d, N));
  assert.ok(await store.redo() > 0); d = await B.loadAll();
  assert.ok(look(d) === '-111.38 / 0.00 / -2014.73 / 969.16 / 1730.31 / 0.00 / 1964.73 / -711.15 / 6587.26', 'Redo: ' + look(d));
});

test('S2. the reported shape, all at once: $1,019.16 -> $161.38 repays, Ready to assign $857.78, Card payoff -$2,983.89; clearing the leftover changes no figure', async () => {
  let d = await seed(shape());
  const sh = F.payoffShift(d, M, -101916);
  assert.ok(sh.repays === 16138 && sh.repaysNext === 16138 && sh.rta === 0 && sh.rtaAfter === 85778 && sh.cards.length === 1 && sh.cards[0].after === 0, JSON.stringify(sh));
  assert.ok(`Took ${B.fmt(101916)} back${F.takeBackWhere(sh)}` === `Took $1,019.16 back: $161.38 to ${mon(N)}'s money that ${mon(M)} borrowed, $857.78 to Ready to assign`, F.takeBackWhere(sh));
  assert.ok(`Moved ${B.fmt(101916)}${F.takeBackWhere(sh, '→')}` === `Moved $1,019.16: $161.38 → ${mon(N)}'s money that ${mon(M)} borrowed, $857.78 → Ready to assign`, F.takeBackWhere(sh, '→'));
  await F.takeBackFromPayoff(d, M, 101916); d = await B.loadAll();
  assert.ok(look(d) === '857.78 / 857.78 / -2983.89 / 0.00 / 1730.31 / 0.00 / 1964.73 / -711.15 / 6587.26', look(d));
  const before = PAGES.map(q => look(d, q)).join('|');
  await F.clearStaleBorrow(F.moneyCheck(d, M).staleBorrow, d); d = await B.loadAll();
  assert.ok(PAGES.map(q => look(d, q)).join('|') === before && !F.moneyCheck(d, M).staleBorrow && sumAsg(d, BORROW, N) === 0);
});

test('S3. the same leftover appears when the borrow is repaid any other way the app already has (lowering a category by hand, income): the take-back follows the existing rule, it does not invent one', async () => {
  const d = shape();
  const lower = addAsg(d, 'gas', M, -5000);
  const income = { ...d, txs: [...d.txs, { id: 'inc', account_id: 'chk', amount: 5000, date: M + '-07', category_id: null, payee: 'Paycheck', created_at: 9 }] };
  const took = setAsg(d, 'pay', M, F.payoffShift(d, M, -5000).assigned);
  for (const [name, x] of [['lower Fuel', lower], ['income', income], ['take back', took]]) {
    const v = B.monthView(x, M), mc = F.moneyCheck(x, M).staleBorrow;
    assert.ok(v.rta_raw === -11138 && v.ready_to_assign === 0 && v.borrowed_from_next === 11138 && mc?.extra === 5000 && sumAsg(x, BORROW, N) === -16138, name + ' ' + JSON.stringify(mc));
  }
});

test('S4. both borrows, made the way the app makes them (this month covered $161.38 from next month; on next month\'s page $711.15 covered from the month after): what the owner is told, and what the page shows as money is taken back or income arrives', () => {
  let d = shape();
  // On next month's page: Groceries' $711.15 covered from the month after (the category gets it, a borrow is recorded).
  d = { ...addAsg(d, 'groc', N, 71115), months: [...addAsg(d, 'groc', N, 71115).months, { category_id: BORROW, month: N2, assigned: -71115, deleted: 0 }] };
  const v = B.monthView(d, M);
  assert.ok(v.rta_raw === -87253 && v.ready_to_assign === 0 && shownOf(d, M) === 0, `${usd(v.rta_raw)} ${usd(v.ready_to_assign)}`);
  const out = [];
  for (const X of [5000, 16138, 71115, 80000, 87253, 101916]) {
    const sh = F.payoffShift(d, M, -X), d2 = setAsg(d, 'pay', M, sh.assigned);
    const inc = { ...d, txs: [...d.txs, { id: 'inc', account_id: 'chk', amount: X, date: M + '-07', category_id: null, payee: 'Paycheck', created_at: 9 }] };
    out.push(`take ${usd(X)}: before borrows ${usd(rawOf(d2, M))}, page shows ${usd(sh.rtaAfter)}; "${F.payoffRepayLine(sh)}"; "Took ${B.fmt(X)} back${F.takeBackWhere(sh)}" | the same ${usd(X)} as income: page shows ${usd(B.monthView(inc, M).ready_to_assign)}`);
    assert.ok(sh.rtaAfter === shownOf(d2, M) && sh.rtaAfter === B.monthView(inc, M).ready_to_assign, 'the take-back and income of the same amount show the same Ready to assign');
  }
  console.log('S4:\n  ' + out.join('\n  '));
});

test('T1. after the chain of S4 is part repaid, a take-back never says more goes back than was taken, and the shown Ready to assign does not fall', { todo: 'low, narrow: needs borrows recorded both next month and the month after. monthView (unchanged since v1.75.5) counts each borrow up to the WHOLE need, so once the need is below both borrows every dollar freed drops two borrows by a dollar each. The shape of S4 after $711.15 was taken back (or came in as income: same page) shows Ready to assign $161.38 while it is $161.38 short before borrows; taking $100.00 more says "$200.00 goes back to later months\' money that December borrowed; Ready to assign becomes $61.38", toast "Took $100.00 back to later months\' money that December borrowed": the figure falls by $100.00 for a $100.00 take-back. The words are new, the arithmetic is the page\'s own.' }, () => {
  let d = shape();
  d = { ...addAsg(d, 'groc', N, 71115), months: [...addAsg(d, 'groc', N, 71115).months, { category_id: BORROW, month: N2, assigned: -71115, deleted: 0 }] };
  d = setAsg(d, 'pay', M, F.payoffShift(d, M, -71115).assigned);
  const sh = F.payoffShift(d, M, -10000);
  assert.ok(sh.delta === -10000 && sh.repays <= 10000 && sh.rtaAfter >= sh.rta, `repays ${usd(sh.repays)}, shown ${usd(sh.rta)} -> ${usd(sh.rtaAfter)}; "${F.payoffRepayLine(sh)}"; "Took $100.00 back${F.takeBackWhere(sh)}"`);
});
