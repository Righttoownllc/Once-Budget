// QA (independent): covering overspending in a month AFTER this one with "Roll card overspending" on.
// The oracle: once every roll still to run before month T has run (planRoll from the first unrolled
// month through T-1, as autoRoll/applyRoll will do), T's category must end at exactly $0 after covering
// what the app asks for, and Ready to assign must drop only by what was covered. Seeded random
// scenarios plus hand-written edge cases, all on the real store.js over fake-indexeddb. Fictional data.
// Run from budget/web:  node --test test/qa-rolls-ahead.test.mjs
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
  'platform.js': `export const budgetId = () => 'main'; export const budgetDbName = () => 'budget-qa-rolls-ahead';
    export const isLocal = () => false; export const isNative = false; export const haptic = () => {};
    export const apiFetch = async () => { throw new Error('offline'); }; export const webServerBudget = () => null; export const switchBudget = async () => {};`,
  'main.jsx': 'export const useModal = () => {}; export const nav = () => {};',
  'Info.jsx': 'export const Help = () => null;',
};
const esbuild = new URL('../node_modules/esbuild/lib/main.js', import.meta.url).href;
const hooks = `const stubs = ${JSON.stringify(stubs)};
export async function resolve(spec, ctx, next) {
  const f = spec.split('/').pop();
  if (spec.startsWith('.') && stubs[f] && ctx.parentURL?.includes('/src/')) return { url: 'data:text/javascript,' + encodeURIComponent(stubs[f]), shortCircuit: true };
  return next(spec, ctx);
}
export async function load(url, ctx, next) {
  if (url.startsWith('file:') && url.endsWith('.jsx')) {
    const { transformSync } = (await import(${JSON.stringify(esbuild)})).default;
    const { readFileSync } = await import('node:fs');
    const code = transformSync(readFileSync(new URL(url), 'utf8'), { loader: 'jsx', jsx: 'automatic', jsxImportSource: 'preact', format: 'esm' }).code;
    return { format: 'module', source: code, shortCircuit: true };
  }
  return next(url, ctx);
}`;
register('data:text/javascript,' + encodeURIComponent(hooks));
const store = await import('../src/store.js');
const { ym, monthView, addMonths, overspendLedger } = await import('../src/budget.js');
const F = await import('../src/features.js');

const M = ym(), P = addMonths(M, -1), N1 = addMonths(M, 1), N2 = addMonths(M, 2), N3 = addMonths(M, 3), N4 = addMonths(M, 4);
const CATS = ['groc', 'fun'];
let TXS = [];
let CATLIST = [['groc', 'Fictional Grocer'], ['fun', 'Hobbies'], ['pay', 'Card payoff']];

async function reset({ txs, assigns = [], prefs = {}, roll = true, cats = null }) {
  const { db } = store;
  TXS = txs;
  CATLIST = cats || [['groc', 'Fictional Grocer'], ['fun', 'Hobbies'], ['pay', 'Card payoff']];
  for (const t of ['budget_months', 'household_prefs', 'history', 'outbox']) await db[t].clear();
  for (const [c, m, v] of assigns) await store.assign(c, m, v);
  if (roll) { await store.setPref('roll_card_overspending', '1'); await store.setPref('payoff_category_id', 'pay'); }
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
    ],
    groups: [{ id: 'g', name: 'Everyday', sort: 0 }],
    categories: CATLIST.map(([id, name], i) => ({ id, group_id: 'g', name, sort: i, target: 0 })),
    months: (await db.budget_months.toArray()).filter(r => !r.deleted),
    txs: [{ id: 'inc', account_id: 'chk', amount: 1000000, date: P + '-01', category_id: null }, ...TXS],
    scheduled: [], rules: [],
    prefs: Object.fromEntries((await db.household_prefs.toArray()).filter(r => !r.deleted).map(r => [r.id, r.value])),
  };
}
const rowIn = (d, m, id) => monthView(d, m).groups.flatMap(g => g.rows).find(r => r.id === id);
const s = F.rollSettings;
const firstUnrolled = d => (s(d).through ? addMonths(s(d).through, 1) : addMonths(M, -1));
// Ground truth: T's available once every roll before T has run.
const afterRolls = (d, T) => F.planRoll(d, firstUnrolled(d), addMonths(T, -1), 'pay').after;
const truthNeed = (d, T, id) => Math.max(0, -rowIn(afterRolls(d, T), T, id).available);
// What each screen asks for.
const moneyCheckAsk = (d, T, id) => { const x = F.overspentToFix(d, T, F.moneyCheck(d, T).overspent); return x.fix.find(y => y.r.id === id)?.amount || 0; };
function blockParts(d, T, id) {
  const r = rowIn(d, T, id);
  const o = F.coverableLedger(d, T, id, r.available);
  const e = F.rollsBefore(d, T, id, null, r.available);
  return { o, e, total: -r.available };
}
const tx = (id, acct, cents, m, day, cat) => ({ id, account_id: acct, amount: -cents, date: `${m}-${String(day).padStart(2, '0')}`, category_id: cat });
// Applies the rolls through T-1 the way autoRoll would (same planRoll, real applyRoll writes).
async function runRolls(d, T) {
  const { plan } = F.planRoll(d, firstUnrolled(d), addMonths(T, -1), 'pay');
  await F.applyRoll(plan, 'pay', 'Card payoff');
  return load();
}

// ---- Fuzz: random spending on cash and two cards over last month .. four months ahead ------------
function rng(seed) { return () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }; }
function scenario(seed, clean = true) {
  const R = rng(seed), pick = a => a[Math.floor(R() * a.length)];
  const months = [P, M, N1, N2, N3];
  const txs = [], assigns = [];
  let k = 0;
  for (const m of months) for (const c of CATS) {
    const n = Math.floor(R() * 3);
    for (let i = 0; i < n; i++) txs.push(tx(`x${seed}-${k++}`, pick(['chk', 'visa', 'store', 'visa']), (1 + Math.floor(R() * 12)) * 500, m, 1 + Math.floor(R() * 27), c));
    if (R() < 0.5) assigns.push([c, m, Math.floor(R() * 8) * 500]);
  }
  const through = pick([null, addMonths(M, -2), P, P]);
  // clean: no card spending in months already marked rolled (as if their rolls really ran). Not clean:
  // card overspending left in months up to rolled_through, as Settings' "Not now" leaves it.
  const keep = clean && through ? txs.filter(t => t.account_id === 'chk' || t.date.slice(0, 7) > through) : txs;
  return { txs: keep, assigns, prefs: through ? { rolled_through: through } : {} };
}

test('fuzz: for every later month, invariants hold and the app asks exactly what the rolls leave', async () => {
  const bad = [];
  for (let seed = 1; seed <= 150; seed++) for (const clean of [true, false]) {
    const d = await reset(scenario(seed, clean));
    // This month too: while last month's roll hasn't run, it's treated as later months are.
    for (const T of [M, N1, N2, N3, N4]) for (const id of CATS) {
      const r = rowIn(d, T, id);
      if (!(r.available < 0)) continue;
      const ask = F.coverableOverspend(d, T, r);
      const truth = truthNeed(d, T, id);
      const { o, e, total } = blockParts(d, T, id);
      const parts = o.cash + o.card + e.total;
      const mc = moneyCheckAsk(d, T, id);
      if (ask !== truth || parts !== total || o.cash + o.card !== ask || mc !== ask || e.total < 0 || ask < 0)
        bad.push({ seed, T, id, avail: r.available, ask, truth, cash: o.cash, card: o.card, early: e.total, mc });
    }
  }
  assert.deepEqual(bad.slice(0, 8), [], `${bad.length} mismatches`);
});

async function fuzzCover(clean) {
  const bad = [];
  for (let seed = 200; seed <= 290; seed++) {
    for (const T of [M, N1, N2, N3]) for (const mode of ['all', 'parts']) {
      let d = await reset(scenario(seed, clean));
      const id = CATS[seed % 2];
      const r = rowIn(d, T, id);
      if (!(r.available < 0)) continue;
      const rta0 = monthView(d, T).ready_to_assign;
      // Ready to assign once the rolls have run with no cover: the rolls alone never move it (no user
      // action), and a cover must lower it by exactly its amount.
      const rtaRolledNoCover = monthView(afterRolls(d, T), T).ready_to_assign;
      let covered = 0;
      if (mode === 'parts') {
        // Each card's Cover (as the Overspent block passes it), then the cash Cover, then Cover all.
        const { o } = blockParts(d, T, id);
        for (const [acct, cap] of Object.entries(o.byCard)) {
          if (!(cap > 0)) continue;
          d = await load();
          const l = F.coverableLedger(d, T, id, rowIn(d, T, id).available);
          const c = Math.min(l.byCard[acct] || 0, cap);
          if (c > 0) covered += await F.coverFromMany(d, T, [id], [{ src: 'rta', amount: c }], 'Covered a part', { [id]: c }, { card: acct });
        }
        d = await load();
        const l = F.coverableLedger(d, T, id, rowIn(d, T, id).available);
        if (l.cash > 0) covered += await F.coverFromMany(d, T, [id], [{ src: 'rta', amount: l.cash }], 'Covered cash', { [id]: l.cash });
        d = await load();
      }
      const rr = rowIn(d, T, id);
      if (rr.available < 0) covered += await F.coverFrom(d, T, [id], 'rta', -rr.available, 'Covered all', null);
      d = await load();
      const askAfter = rowIn(d, T, id).available < 0 ? F.coverableOverspend(d, T, rowIn(d, T, id)) : 0;
      const rtaCovered = monthView(d, T).ready_to_assign;
      d = await runRolls(d, T);
      const end = rowIn(d, T, id).available, rta1 = monthView(d, T).ready_to_assign;
      if (end !== 0 && !(end > 0 && covered === 0) || askAfter !== 0 || rta1 !== rtaRolledNoCover - covered || rtaCovered !== rta0 - covered || rtaRolledNoCover !== rta0)
        bad.push({ seed, T, id, mode, covered, end, askAfter, rta0, rtaRolledNoCover, rta1 });
    }
  }
  assert.deepEqual(bad.slice(0, 8), [], `${bad.length} mismatches`);
}
test('fuzz: cover what is asked (Cover all, or card parts then Cover all), run the rolls: $0, RTA down once', () => fuzzCover(true));
// Card overspending left unrolled in a month up to rolled_through (Settings' "Not now"): a later roll
// moves it, and payoffHeld must put it on the card it's on (it used to split it by that month's
// purchases only, so Card payoff showed money paid down with no card payment, seeds 209/240/276).
test('fuzz, unrolled older card debt: same, Ready to assign moves only by the cover', () => fuzzCover(false));

// ---- Hand-written edge cases ----------------------------------------------------------------------
test('three months ahead, two cards, covers in an in-between month: March is $0 after the rolls', async () => {
  // Dec: $40 Visa Demo + $25 Store Card Demo in Fictional Grocer ($0 assigned). Jan: $50 assigned, $10 Visa.
  // Feb: $20 debit, and the $20 cash covered in Feb by hand (Cover all there). Mar: $30 debit + $15 Store.
  let d = await reset({ txs: [tx('a', 'visa', 4000, M, 3, 'groc'), tx('b', 'store', 2500, M, 4, 'groc'), tx('c', 'visa', 1000, N1, 3, 'groc'),
    tx('e', 'chk', 2000, N2, 3, 'groc'), tx('f', 'chk', 3000, N3, 3, 'groc'), tx('g', 'store', 1500, N3, 4, 'groc')], assigns: [['groc', N1, 5000]] });
  const feb = rowIn(d, N2, 'groc');
  const askFeb = F.coverableOverspend(d, N2, feb);
  assert.equal(askFeb, truthNeed(d, N2, 'groc'));
  await F.coverFrom(d, N2, ['groc'], 'rta', -feb.available, 'Covered all', null);
  d = await load();
  const mar = rowIn(d, N3, 'groc');
  const ask = F.coverableOverspend(d, N3, mar);
  assert.equal(ask, truthNeed(d, N3, 'groc'));
  // December's $65 on cards rolls; January's $50 less its $10 Visa leaves $40, February's $20 debit
  // leaves $20 (so February asks $0), which pays $20 of March's $45: $25 to cover.
  assert.equal(askFeb, 0);
  assert.equal(ask, 2500);
  const rta0 = monthView(d, N3).ready_to_assign;
  assert.equal(await F.coverFrom(d, N3, ['groc'], 'rta', -mar.available, 'Covered all', null), 2500);
  d = await load();
  d = await runRolls(d, N3);
  assert.deepEqual([N1, N2, N3].map(m => rowIn(d, m, 'groc').available >= 0), [true, true, true]);
  assert.equal(rowIn(d, N3, 'groc').available, 0);
  assert.equal(monthView(d, N3).ready_to_assign, rta0 - 2500);
});

test('rolled_through unset / pending / current: the rolls start where autoRoll starts, and "shortly" only for ended months', async () => {
  const txs = [tx('p', 'visa', 1500, P, 10, 'fun'), tx('q', 'visa', 2000, M, 10, 'fun'), tx('r', 'chk', 1000, N2, 4, 'fun')];
  for (const through of [null, addMonths(M, -3), P, M]) {
    const d = await reset({ txs, assigns: [['fun', N1, 1500]], prefs: through ? { rolled_through: through } : {} });
    const r = rowIn(d, N2, 'fun');
    const e = F.rollsBefore(d, N2, 'fun', null, r.available);
    assert.equal(F.coverableOverspend(d, N2, r), truthNeed(d, N2, 'fun'), `through ${through}`);
    const pendingExpected = through !== P && through !== M;
    assert.equal('pending' in e.byWhen, pendingExpected && e.total > 0 && !!e.byMonth[M], `through ${through}: ${JSON.stringify(e.byWhen)}`);
    for (const w of Object.keys(e.byWhen)) assert.ok(w === 'pending' || w >= M, w);
  }
});

test('payoff category deleted (gone from data): nothing is left out, all of it is asked', async () => {
  let d = await reset({ txs: [tx('a', 'visa', 6000, M, 3, 'fun'), tx('b', 'chk', 6000, N2, 3, 'fun')], assigns: [['fun', N1, 3000]],
    cats: [['groc', 'Fictional Grocer'], ['fun', 'Hobbies']] });
  const r = rowIn(d, N2, 'fun');
  assert.equal(F.rollsBefore(d, N2, 'fun', null, r.available).total, 0);
  assert.equal(F.coverableOverspend(d, N2, r), -r.available);
  assert.deepEqual(F.coverableLedger(d, N2, 'fun', r.available), overspendLedger(d, N2, 'fun', r.available));
});

test('the payoff category itself, two months ahead: never trimmed', async () => {
  const d = await reset({ txs: [tx('a', 'visa', 6000, M, 3, 'pay'), tx('b', 'visa', 6000, M, 3, 'fun')], assigns: [['fun', N1, 3000]] });
  const r = rowIn(d, N2, 'pay');
  assert.ok(r.available < 0);
  assert.equal(F.rollsBefore(d, N2, 'pay', null, r.available).total, 0);
  assert.deepEqual(F.coverableLedger(d, N2, 'pay', r.available), overspendLedger(d, N2, 'pay', r.available));
});

test('the rolls make the category positive later (more assigned in between than the debt): asks $0, not negative', async () => {
  const d = await reset({ txs: [tx('a', 'visa', 6000, M, 3, 'fun'), tx('b', 'chk', 1000, N2, 3, 'fun')], assigns: [['fun', N1, 6500]] });
  const r = rowIn(d, N2, 'fun');
  assert.ok(r.available < 0, String(r.available));
  const e = F.rollsBefore(d, N2, 'fun', null, r.available);
  assert.equal(e.total, -r.available, 'capped at the overspending');
  assert.equal(F.coverableOverspend(d, N2, r), 0);
  const o = F.coverableLedger(d, N2, 'fun', r.available);
  assert.equal(o.cash + o.card, 0);
});

test('rolling off and the current month: rollsBefore 0 and coverableLedger === overspendLedger', async () => {
  const txs = [tx('a', 'visa', 6000, M, 3, 'fun'), tx('b', 'chk', 6000, N2, 3, 'fun')];
  for (const roll of [false, true]) {
    const d = await reset({ txs, assigns: [['fun', N1, 3000]], roll });
    for (const m of roll ? [P, M] : [P, M, N1, N2, N3]) {
      const r = rowIn(d, m, 'fun');
      if (!(r.available < 0)) continue;
      assert.equal(F.rollsBefore(d, m, 'fun', null, r.available).total, 0);
      assert.deepEqual(F.coverableLedger(d, m, 'fun', r.available), overspendLedger(d, m, 'fun', r.available));
    }
  }
});

test('double tap: the same whole-category cover sent twice in a row on the same (stale) data sets the money aside once', async () => {
  let d = await reset({ txs: [tx('a', 'visa', 6000, M, 2, 'fun'), tx('b', 'chk', 2000, N1, 4, 'fun'), tx('c', 'chk', 5000, N2, 4, 'fun')], assigns: [['fun', N1, 6000]] });
  const r = rowIn(d, N2, 'fun');
  assert.equal(F.coverableOverspend(d, N2, r), 1000, 'the second example: $10');
  const rta0 = monthView(d, N2).ready_to_assign;
  await F.coverFrom(d, N2, ['fun'], 'rta', 7000, 'Covered all', null);
  await F.coverFrom(d, N2, ['fun'], 'rta', 7000, 'Covered all', null);
  d = await load();
  assert.equal(monthView(d, N2).ready_to_assign, rta0 - 1000);
  assert.equal(F.coverableOverspend(d, N2, rowIn(d, N2, 'fun')), 0);
  d = await runRolls(d, N2);
  assert.equal(rowIn(d, N2, 'fun').available, 0);
  assert.equal(rowIn(d, N1, 'fun').available, 4000);
  assert.equal(monthView(d, N2).ready_to_assign, rta0 - 1000);
});

// store.assign used to look up the category/month row and then insert, so two covers running at once
// (both found no row) inserted two rows and the money counted twice. Now the lookup and the write are one
// transaction.
test('double tap at once: two covers running together set the money aside once', async () => {
  let d = await reset({ txs: [tx('a', 'visa', 6000, M, 2, 'fun'), tx('b', 'chk', 2000, N1, 4, 'fun'), tx('c', 'chk', 5000, N2, 4, 'fun')], assigns: [['fun', N1, 6000]] });
  const r = rowIn(d, N2, 'fun');
  assert.equal(F.coverableOverspend(d, N2, r), 1000, 'the second example: $10');
  const rta0 = monthView(d, N2).ready_to_assign;
  await Promise.all([F.coverFrom(d, N2, ['fun'], 'rta', 7000, 'Covered all', null), F.coverFrom(d, N2, ['fun'], 'rta', 7000, 'Covered all', null)]);
  d = await load();
  assert.equal(monthView(d, N2).ready_to_assign, rta0 - 1000);
  assert.equal(F.coverableOverspend(d, N2, rowIn(d, N2, 'fun')), 0);
  d = await runRolls(d, N2);
  assert.equal(rowIn(d, N2, 'fun').available, 0);
  assert.equal(rowIn(d, N1, 'fun').available, 4000);
  assert.equal(monthView(d, N2).ready_to_assign, rta0 - 1000);
});

test('the cache follows the data: after a January assignment changes, February is worked out again', async () => {
  let d = await reset({ txs: [tx('a', 'visa', 6000, M, 2, 'fun'), tx('c', 'chk', 6000, N2, 4, 'fun')], assigns: [['fun', N1, 3000]] });
  assert.equal(F.coverableOverspend(d, N2, rowIn(d, N2, 'fun')), 3000);
  await store.assign('fun', N1, 5000);
  d = await load();
  assert.equal(F.coverableOverspend(d, N2, rowIn(d, N2, 'fun')), 1000);
  // A copy with only prefs changed (rolling turned off) is a new key too.
  const off = { ...d, prefs: { ...d.prefs, roll_card_overspending: '0' } };
  assert.equal(F.coverableOverspend(off, N2, rowIn(off, N2, 'fun')), -rowIn(off, N2, 'fun').available);
});
