// QA (independent of the builder's card-payments.test.mjs): the money logic of v1.76's card payments.
// Property tests over generated fictional budgets (2-4 cards; minimums entered or estimated; cards left out
// of the debt plan; snowball, avalanche and your-own-order; debt rolled from several months, a month left
// unrolled ("Not now"); starting balances in the payoff category or uncategorized; overspent categories on
// cards; payments this month: none, the exact minimum, split in two, a cent short, beyond what was set aside;
// money assigned to the payoff category this month and earlier; an off-budget card; rolling off; no payoff
// category), then the same writes through the real store (coverFrom, takeBackFromPayoff, Undo), and
// hand-made cases for month boundaries. The four defects first found here (the Fund amount not the smallest,
// payoffAbsorb with a negative assignment, a take-back on a later month's page) are fixed: their tests are real now.
// Fictional data only. Run from budget/web:  node --test test/qa-card-payments.test.mjs   (about 5 s)
import 'fake-indexeddb/auto';
import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = globalThis; globalThis.addEventListener ||= () => {}; globalThis.removeEventListener ||= () => {}; globalThis.dispatchEvent ||= () => {};
globalThis.__APP_VERSION__ = 'test'; globalThis.__CHANGELOG__ = [];
// The store's timers must not keep the test process alive.
const si = globalThis.setInterval; globalThis.setInterval = (...a) => { const t = si(...a); t.unref?.(); return t; };
const st = globalThis.setTimeout; globalThis.setTimeout = (...a) => { const t = st(...a); t.unref?.(); return t; };
const B = await import('../src/budget.js');
const F = await import('../src/features.js');
const store = await import('../src/store.js');
const M = B.ym(), P1 = B.addMonths(M, -1), P2 = B.addMonths(M, -2), P3 = B.addMonths(M, -3), N = B.addMonths(M, 1);
const T0 = M + '-13';
const asg = (c, m, a) => ({ category_id: c, month: m, assigned: a, deleted: 0 });
const sumAsg = (d, c, m) => d.months.filter(b => b.category_id === c && b.month === m && !b.deleted).reduce((t, b) => t + b.assigned, 0);
const assignCat = (d, c, extra, m = M) => ({ ...d, months: [...d.months.filter(b => !(b.category_id === c && b.month === m)), asg(c, m, sumAsg(d, c, m) + extra)] });
const ready = (d, m = M) => Object.fromEntries(Object.entries(B.coverageAll(d, m)).map(([k, c]) => [k, c.ready]));
const rowOf = (d, id, m = M) => B.monthView(d, m).groups.flatMap(g => g.rows).find(r => r.id === id);
const rta = (d, m = M) => B.monthView(d, m).ready_to_assign;
// What anyone sees: Ready to assign (this month and next), cash, every category's Available, every card's Ready to pay.
const seen = d => JSON.stringify({ rta: rta(d), next: rta(d, N), cash: B.monthView(d, M).cash, avail: B.monthView(d, M).groups.flatMap(g => g.rows).map(r => [r.id, r.available]), ready: ready(d) });

// ---- Generated budgets ---------------------------------------------------------------------------------
const rng = seed => { let s = seed >>> 0; return () => { s |= 0; s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; };
function gen(seed) {
  const r = rng(seed), int = (a, b) => a + Math.floor(r() * (b - a + 1)), pick = a => a[int(0, a.length - 1)], chance = p => r() < p;
  const money = (a, b) => (chance(0.5) ? int(a, b) * 100 : int(a * 100, b * 100));   // whole dollars or odd cents
  let n = 0;
  const tx = (acct, cents, date, cat, extra = {}) => ({ id: 't' + (++n), account_id: acct, amount: cents, date, category_id: cat, payee: 'Demo Shop', created_at: n, ...extra });
  const pay = (card, cents, date) => { const id = 'p' + (++n); return [tx('chk', -cents, date, null, { transfer_id: id, payee: 'Transfer' }), tx(card, cents, date, null, { transfer_id: id, payee: 'Transfer' })]; };
  const names = ['Visa Demo', 'Store card', 'Gold Demo', 'Demo Rewards'];
  const nc = int(2, 4);
  const cards = names.slice(0, nc).map((name, i) => ({ id: 'c' + i, name, type: 'credit', on_budget: 1, sort: i + 1 }));
  const offBudget = chance(0.25);
  if (offBudget) cards[nc - 1].on_budget = 0;
  const accounts = [{ id: 'chk', name: 'Demo Checking', type: 'checking', on_budget: 1, sort: 0 }, ...cards];
  const groups = [{ id: 'g', name: 'Everyday', sort: 0 }, { id: 'd', name: 'Debt', sort: 1 }];
  const hasPayoff = !chance(0.07);
  const categories = [['groc', 'Groceries', 'g'], ['fun', 'Hobbies', 'g'], ['gas', 'Fuel', 'g'], ['pay', 'Card payoff', 'd']].map(([id, name, group_id], i) => ({ id, group_id, name, sort: i, target: 0, note: '' }));
  const cats = ['groc', 'fun', 'gas'];
  const rollOn = hasPayoff && !chance(0.15);
  const prefs = { ...(hasPayoff ? { payoff_category_id: 'pay' } : {}), roll_card_overspending: rollOn ? '1' : '0' };
  for (const c of cards) { if (chance(0.75)) prefs['debt:' + c.id] = JSON.stringify({ apr: int(9, 31), ...(chance(0.85) ? { min: pick([2500, 3500, 4000, 5000, 7500, 12000, 20000, 40000, int(1000, 30000)]) } : {}) }); }
  const excl = cards.filter(() => chance(0.15)).map(c => c.id);
  if (excl.length) prefs['debt:exclude'] = JSON.stringify(excl);
  if (chance(0.4)) prefs['debt:strategy'] = 'avalanche';
  if (chance(0.25)) { prefs.roll_fund_by_plan = '0'; prefs.roll_fund_order = JSON.stringify(cards.filter(() => chance(0.7)).map(c => c.id).sort(() => r() - 0.5)); }
  const txs = [tx('chk', int(3000, 9000) * 100, P3 + '-01', null, { payee: 'Paycheck' })];
  const months = [];
  for (const c of cards) {
    const k = r();
    if (k < 0.4 && hasPayoff && c.on_budget) txs.push(tx(c.id, -money(100, 900), P3 + '-02', 'pay', { payee: 'Starting balance' }));
    else if (k < 0.55) txs.push(tx(c.id, -money(100, 900), P3 + '-02', null, { payee: 'Starting balance' }));
  }
  for (const m of [P3, P2, P1, M]) {
    for (const cat of cats) if (chance(0.6)) months.push(asg(cat, m, money(20, 300)));
    for (const c of cards) for (let i = int(0, 2); i > 0; i--) txs.push(tx(c.id, -money(5, 250), m + '-' + String(int(3, 27)).padStart(2, '0'), !c.on_budget || chance(0.08) ? null : pick(cats)));
    if (chance(0.3)) txs.push(tx('chk', -money(5, 120), m + '-' + String(int(3, 27)).padStart(2, '0'), pick(cats)));   // cash spending too
    if (chance(0.5)) txs.push(tx('chk', int(500, 3000) * 100, m + '-15', null, { payee: 'Paycheck' }));
  }
  // payments in earlier months
  for (const m of [P2, P1]) for (const c of cards) if (chance(0.25)) txs.push(...pay(c.id, money(10, 400), m + '-' + String(int(5, 25)).padStart(2, '0')));
  let d = { accounts, groups, categories, months, txs, scheduled: [], rules: [], prefs };
  const consolidate = x => { const by = {}; for (const b of x.months) by[b.category_id + '|' + b.month] = (by[b.category_id + '|' + b.month] || 0) + b.assigned; return { ...x, months: Object.entries(by).map(([k, a]) => { const [c, m] = k.split('|'); return asg(c, m, a); }) }; };
  d = consolidate(d);
  // month-end rolls: all through P1, or P1 left unrolled ("Not now"), or P2 too
  let mode = 'none';
  if (rollOn) {
    mode = pick(['all', 'all', 'all', 'notnowP1', 'notnowP2', 'none']);
    const doRoll = (from, through) => { const { after } = F.planRoll(d, from, through, 'pay'); d = consolidate(after); };
    if (mode === 'all') doRoll(P3, P1);
    if (mode === 'notnowP1') doRoll(P3, P2);
    if (mode === 'notnowP2') { doRoll(P3, P3); doRoll(P1, P1); }
    d = { ...d, prefs: { ...d.prefs, rolled_through: P1 } };
  }
  const add = (c, m, a) => { d = { ...d, months: [...d.months.filter(b => !(b.category_id === c && b.month === m)), asg(c, m, sumAsg(d, c, m) + a)] }; };
  // money assigned to payoff earlier and this month
  if (hasPayoff) { if (chance(0.2)) add('pay', P2, money(10, 300)); if (chance(0.3)) add('pay', P1, money(10, 400)); if (chance(0.4)) add('pay', M, money(5, 400)); }
  // payments this month: none, small, exactly the minimum, split in two, bigger than set aside
  const extra = [];
  for (const c of cards) {
    const k = r(); const dl = B.debtList(d).find(x => x.id === c.id); const cov = B.coverageAll(d, M)[c.id];
    const day = () => M + '-' + String(int(1, 28)).padStart(2, '0');
    if (!dl) continue;
    if (k < 0.15) extra.push(...pay(c.id, dl.min, day()));
    else if (k < 0.25) { const a = Math.floor(dl.min / 2); extra.push(...pay(c.id, a, day()), ...pay(c.id, dl.min - a - (chance(0.5) ? 0 : 1), day())); }
    else if (k < 0.4) extra.push(...pay(c.id, Math.min(dl.balance, (cov?.ready || 0) + money(1, 300)), day()));   // beyond what was ready
    else if (k < 0.5) extra.push(...pay(c.id, Math.min(dl.balance, int(1, Math.max(1, dl.min - 1))), day()));
    else if (k < 0.55) extra.push(...pay(c.id, dl.balance, day()));
  }
  d = { ...d, txs: [...d.txs, ...extra] };
  return { d, info: { seed, nc, offBudget, hasPayoff, rollOn, mode, excl, byPlan: prefs.roll_fund_by_plan !== '0', strategy: prefs['debt:strategy'] || 'snowball' } };
}

const paidTo = (d, id) => d.txs.filter(t => t.account_id === id && !t.deleted && t.transfer_id && t.amount > 0 && t.date.slice(0, 7) === M).reduce((s, t) => s + t.amount, 0);
// The requirement, stated apart from the code: an open on-budget card with debt and a minimum is short when
// this month's payments are below the minimum and Ready to pay is below min(minimum - paid, debt).
function shortOf(d) {
  const cov = B.coverageAll(d, M), out = {};
  for (const x of B.debtList(d)) {
    const a = d.accounts.find(k => k.id === x.id); if (a.type !== 'credit' || !a.on_budget) continue;
    const paid = paidTo(d, x.id); if (!(x.min > 0) || paid >= x.min) continue;
    const target = Math.min(x.min - paid, cov[x.id].debt);
    if (cov[x.id].ready < target) out[x.id] = target - cov[x.id].ready;
  }
  return out;
}
// The smallest funding after which `ok` holds, by bisection (Ready to pay never falls as funding rises: checked below).
function smallest(hi, ok) { if (ok(0)) return 0; let lo = 0; while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (ok(mid)) hi = mid; else lo = mid; } return hi; }

const SEEDS = 400;
const cases = []; for (let s = 1; s <= SEEDS; s++) cases.push(gen(s));
const withPayoff = cases.filter(c => c.info.hasPayoff);
const problems = (check) => { const bad = []; for (const c of cases) { try { check(c, m => bad.push(`seed ${c.info.seed}: ${m}`)); } catch (e) { bad.push(`seed ${c.info.seed}: threw ${e.message}`); } } return bad; };
const none = bad => assert.equal(bad.length, 0, `${bad.length} failing, e.g.\n  ${bad.slice(0, 5).join('\n  ')}`);
const ctx = d => { const row = rowOf(d, 'pay'); const deficit = row && row.available < 0 ? -row.available : 0; const absorb = row ? F.payoffAbsorb(d, M) : 0; return { row, deficit, absorb, fund: x => assignCat(d, 'pay', absorb + x) }; };

test('the generator reaches the cases that matter', () => {
  const st = { lines: 0, fundable: 0, absorb: 0, aside: 0, more: 0, noPayoff: 0 };
  for (const { d, info } of cases) {
    const P = F.paymentsToFund(d, M, T0);
    if (P.lines.length) st.lines++; if (P.lines.some(l => l.fund > 0)) st.fundable++; if (P.lines.some(l => l.fund > l.short)) st.more++;
    if (!info.hasPayoff) st.noPayoff++; else { if (F.payoffAbsorb(d, M) > 0) st.absorb++; if (F.payoffSetAside(d, M).total > 0) st.aside++; }
  }
  for (const [k, min] of Object.entries({ lines: 100, fundable: 60, absorb: 80, aside: 120, more: 30, noPayoff: 15 })) assert.ok(st[k] >= min, `${k}: ${st[k]} of ${SEEDS}`);
});

test('A. the list is exactly the cards the rule calls short, with the same shortfall', () => none(problems(({ d }, bad) => {
  const P = F.paymentsToFund(d, M, T0), want = shortOf(d);
  if (P.lines.map(l => l.id).sort().join() !== Object.keys(want).sort().join()) bad(`listed ${P.lines.map(l => l.id)} but short are ${Object.keys(want)}`);
  for (const l of P.lines) if (l.short !== want[l.id]) bad(`${l.id}: short ${l.short}, rule says ${want[l.id]}`);
  if (!rowOf(d, 'pay') && (P.fundAll !== 0 || P.lines.some(l => l.fund))) bad('a Fund amount without a payoff category');
})));

test('funding never lowers a card\'s Ready to pay, never raises them by more than was funded, and costs Ready to assign exactly that', () => none(problems(({ d, info }, bad) => {
  if (!info.hasPayoff) return;
  const { row, deficit, fund } = ctx(d); if (!deficit) return;
  const r0 = ready(d); let prev = r0;
  for (const x of [1, Math.ceil(deficit / 7), Math.ceil(deficit / 3), deficit - 1, deficit].filter(x => x > 0).sort((a, b) => a - b)) {
    const a = fund(x), ra = ready(a); let rose = 0;
    for (const k in ra) { if (ra[k] < prev[k]) bad(`${k} fell at ${x}`); rose += ra[k] - r0[k]; }
    if (rose > x) bad(`funded ${x}, Ready to pay rose ${rose}`);
    if (rta(d) - rta(a) !== x || rta(d, N) - rta(a, N) !== x) bad(`funded ${x}: Ready to assign fell ${rta(d) - rta(a)} (next month ${rta(d, N) - rta(a, N)})`);
    if (rowOf(a, 'pay').available - row.available !== x) bad(`funded ${x}: the payoff category rose ${rowOf(a, 'pay').available - row.available}`);
    for (const r of B.monthView(d, M).groups.flatMap(g => g.rows)) if (r.id !== 'pay' && rowOf(a, r.id).available !== r.available) bad(`${r.id} changed`);
    prev = ra;
  }
})));

test('1. a line\'s Fund amount leaves that card no longer short, and makes no other card short', () => none(problems(({ d, info }, bad) => {
  if (!info.hasPayoff) return;
  const P = F.paymentsToFund(d, M, T0), { deficit, fund } = ctx(d), s0 = shortOf(d);
  const most = deficit ? ready(fund(deficit)) : ready(d);
  for (const l of P.lines) {
    const best = Math.min(l.target, Math.max(l.ready, most[l.id] || 0));
    if (l.left !== l.target - best) bad(`${l.id}: left ${l.left}, should be ${l.target - best}`);
    if ((l.fund > 0) !== (best > l.ready)) bad(`${l.id}: fund ${l.fund} but funding ${best > l.ready ? 'helps' : "can't help"}`);
    if (!l.fund) continue;
    if (l.fund > deficit) bad(`${l.id}: fund over the category's debt`);
    const a = fund(l.fund), sA = shortOf(a);
    if (ready(a)[l.id] < best) bad(`${l.id}: funding ${l.fund} is not enough`);
    if ((sA[l.id] || 0) !== l.left) bad(`${l.id}: ${sA[l.id] || 0} short after its Fund, the line said ${l.left}`);
    for (const k in sA) if (!(sA[k] <= s0[k])) bad(`${k} became short(er) after funding ${l.id}`);
    const again = F.paymentsToFund(a, M, T0).lines.find(z => z.id === l.id);
    if (again && again.fund > 0) bad(`${l.id}: still offers Fund ${again.fund} after its Fund`);
  }
})));

// Was a defect (computePaymentsToFund's `solve` stepped by the card's own gap, at most 200 times, then gave up
// and returned the whole payoff debt): a card a little short while other cards stand ahead of it in the share-out
// (their minimums, or all of their debt when it's left out of the plan or last in your own order) got "Fund <all
// the card debt>". Ready to pay never falls as funding rises, so a bisection finds the amount.
test('1. a line\'s Fund amount is the smallest that works (a cent less leaves the card short)', () => none(problems(({ d, info }, bad) => {
  if (!info.hasPayoff) return;
  const P = F.paymentsToFund(d, M, T0), { deficit, fund } = ctx(d);
  const most = deficit ? ready(fund(deficit)) : ready(d);
  for (const l of P.lines.filter(x => x.fund > 0)) {
    const best = Math.min(l.target, Math.max(l.ready, most[l.id] || 0));
    const least = smallest(deficit, x => ready(fund(x))[l.id] >= best);
    if (l.fund !== least) bad(`${l.id}: short ${l.short}, Fund says ${l.fund}, ${least} is enough`);
    if (l.fund > 1 && ready(fund(l.fund - 1))[l.id] >= best) bad(`${l.id}: a cent less than Fund ${l.fund} is enough too`);
    if (l.fund < l.short - l.left) bad(`${l.id}: Fund ${l.fund} is less than what funding adds to the card (${l.short - l.left})`);
    // Where the part beyond the card's own share goes: other cards, or the category's own shortfall.
    const a = fund(l.fund), ra = ready(a), r0 = ready(d);
    const others = Object.keys(ra).filter(k => k !== l.id).reduce((t, k) => t + ra[k] - r0[k], 0);
    if (l.first.cards !== others || l.first.other !== l.fund - (ra[l.id] - r0[l.id]) - others || l.first.other < 0) bad(`${l.id}: first ${JSON.stringify(l.first)}`);
  }
})));

test('5. Fund all (= the Budget tab\'s Fund minimums) leaves no fundable card short', () => none(problems(({ d, info }, bad) => {
  if (!info.hasPayoff) return;
  const P = F.paymentsToFund(d, M, T0), { deficit, fund } = ctx(d), can = P.lines.filter(l => l.fund > 0);
  if (!can.length) { if (P.fundAll) bad(`fundAll ${P.fundAll} with nothing fundable`); return; }
  if (P.fundAll > deficit) bad('over the category\'s debt');
  const a = fund(P.fundAll), PA = F.paymentsToFund(a, M, T0);
  if (PA.fundAll || PA.lines.some(l => l.fund > 0)) bad(`after Fund all ${P.fundAll}, still fundable: ${PA.fundAll}`);
  for (const l of can) if ((shortOf(a)[l.id] || 0) !== l.left) bad(`${l.id} short ${shortOf(a)[l.id]} after Fund all`);
  if (rta(d) - rta(a) !== P.fundAll) bad('Ready to assign fell by another amount');
})));

test('5. Fund all is the smallest amount that does it, and never less than a line\'s own Fund', () => none(problems(({ d, info }, bad) => {
  if (!info.hasPayoff) return;
  const P = F.paymentsToFund(d, M, T0), { deficit, fund } = ctx(d), can = P.lines.filter(l => l.fund > 0);
  if (!can.length) return;
  const most = ready(fund(deficit));
  const least = smallest(deficit, x => { const r = ready(fund(x)); return can.every(l => r[l.id] >= Math.min(l.target, Math.max(l.ready, most[l.id] || 0))); });
  if (P.fundAll !== least) bad(`Fund all says ${P.fundAll}, ${least} is enough`);
  for (const l of can) if (l.fund > P.fundAll) bad(`${l.id}: its Fund ${l.fund} is more than Fund all ${P.fundAll}`);
  if (P.fundAll !== Math.max(...can.map(l => l.fund))) bad(`Fund all ${P.fundAll} is not the biggest line's Fund (funding never lowers a card)`);
  // The Budget tab shows "Fund minimums" when it's less than the whole debt: it is whenever the whole debt
  // would do more for some card than the minimums need.
  if (P.fundAll === deficit && ready(fund(deficit - 1)) && can.every(l => ready(fund(deficit - 1))[l.id] >= Math.min(l.target, Math.max(l.ready, most[l.id] || 0)))) bad('Fund minimums hidden though a cent less than the whole debt does it');
})));

test('D. payoffAbsorb: assigning that much changes nothing anyone sees, and every cent after it counts', () => none(problems(({ d, info }, bad) => {
  if (!info.hasPayoff) return;
  const { absorb } = ctx(d); if (!absorb) return;
  const s0 = seen(d);
  for (const x of [1, absorb >> 1, absorb]) if (x > 0 && seen(assignCat(d, 'pay', x)) !== s0) bad(`assigning ${x} of absorb ${absorb} shows`);
  if (rta(d) - rta(assignCat(d, 'pay', absorb + 1)) !== 1) bad('the cent after absorb does not count');
  if (F.payoffAbsorb(assignCat(d, 'pay', absorb), M) !== 0) bad('absorb again after it was assigned');
})));

test('3. taking back T of the set-aside money: Ready to assign +T now and next month, set-aside -T, the cards as the sheet says; capped', () => none(problems(({ d, info }, bad) => {
  if (!info.hasPayoff) return;
  const A = F.payoffSetAside(d, M), row = rowOf(d, 'pay'), r0 = ready(d);
  if (A.funded !== A.cards.reduce((s, c) => s + c.amount, 0) || A.total !== A.funded + A.spare) bad('set-aside sums');
  const capped = F.payoffShift(d, M, -(A.total + 777)); if (capped.delta !== -A.total && !(A.total === 0 && capped.delta === 0)) bad(`cap: ${capped.delta} of ${A.total}`);
  for (const x of [...new Set([1, A.total >> 1, A.total])].filter(x => x > 0 && x <= A.total)) {
    const sh = F.payoffShift(d, M, -x), a = assignCat(d, 'pay', sh.assigned - row.assigned), ra = ready(a);
    if (sh.delta !== -x || sh.assigned !== row.assigned - x) bad(`shift ${x}`);
    if (rta(a) - rta(d) !== x || rta(a, N) - rta(d, N) !== x || sh.rtaAfter !== rta(a)) bad(`took ${x} of ${A.total}: Ready to assign rose ${rta(a) - rta(d)}, next month ${rta(a, N) - rta(d, N)}`);
    if (F.payoffSetAside(a, M).total !== A.total - x) bad(`took ${x}: set-aside ${A.total} -> ${F.payoffSetAside(a, M).total}`);
    for (const k in ra) { const c = sh.cards.find(z => z.id === k); if (ra[k] > r0[k]) bad(`${k} rose`); if (c ? (c.before !== r0[k] || c.after !== ra[k]) : ra[k] !== r0[k]) bad(`${k}: the effect line is wrong`); }
    for (const r of B.monthView(d, M).groups.flatMap(g => g.rows)) if (r.id !== 'pay' && rowOf(a, r.id).available !== r.available) bad(`${r.id} changed`);
  }
})));

test('4. fund X then take X back: every number anyone sees is where it started (absorb stays assigned)', () => none(problems(({ d, info }, bad) => {
  if (!info.hasPayoff) return;
  const { deficit, absorb, fund } = ctx(d); if (!deficit) return;
  const P = F.paymentsToFund(d, M, T0), A = F.payoffSetAside(d, M);
  for (const x of [...new Set([1, P.fundAll, deficit])].filter(Boolean)) {
    const a = fund(x);
    if (F.payoffSetAside(a, M).total !== A.total + x) bad(`funded ${x}: set-aside ${A.total} -> ${F.payoffSetAside(a, M).total}`);
    const sh = F.payoffShift(a, M, -x), b = assignCat(a, 'pay', sh.assigned - rowOf(a, 'pay').assigned);
    if (seen(b) !== seen(d)) bad(`fund ${x} then take back: not the start`);
    if (sumAsg(b, 'pay', M) !== sumAsg(d, 'pay', M) + absorb) bad('Assigned is not start + absorb');
  }
})));

test('6. the On cards tile\'s "to fund" is the payoff category\'s debt, and the tiles still sum their lists', () => none(problems(({ d, info }, bad) => {
  const T = F.statusTiles(d, M), row = rowOf(d, 'pay'), deficit = row && row.available < 0 ? -row.available : 0;
  if ((T.payoffDebt?.amount || 0) !== deficit) bad(`tile ${T.payoffDebt?.amount}, category ${deficit}`);
  if (T.cash !== T.cashCats.reduce((t, x) => t + x.cash, 0) || T.card !== T.cardCats.reduce((t, x) => t + x.card, 0)) bad('tile sums');
  const P = F.paymentsToFund(d, M, T0); if (P.fundAll > (T.payoffDebt?.amount || 0)) bad('Fund minimums over the tile\'s "to fund"');
})));

// ---- Through the real store ----------------------------------------------------------------------------
async function seed(d) {
  const { db } = store;
  for (const t of ['budget_months', 'household_prefs', 'history', 'outbox']) await db[t].clear();
  for (const b of d.months) await store.assign(b.category_id, b.month, b.assigned);
  for (const [k, v] of Object.entries(d.prefs)) await store.setPref(k, v);
  await db.history.clear(); await db.outbox.clear();
  return async () => ({ ...d, months: (await db.budget_months.toArray()).filter(r => !r.deleted).map(({ category_id, month, assigned }) => asg(category_id, month, assigned)), prefs: Object.fromEntries((await db.household_prefs.toArray()).filter(r => !r.deleted).map(r => [r.id, r.value])) });
}
const key = d => JSON.stringify([d.months.filter(b => b.assigned !== 0).map(b => [b.category_id, b.month, b.assigned]).sort(), Object.entries(d.prefs).sort()]);
const diff = (a, b) => { const m = d => Object.fromEntries(d.months.map(x => [x.category_id + '|' + x.month, x.assigned])); const x = m(a), y = m(b), out = {}; for (const k of [...new Set([...Object.keys(x), ...Object.keys(y)])].sort()) if ((x[k] || 0) !== (y[k] || 0)) out[k] = (y[k] || 0) - (x[k] || 0); return JSON.stringify(out); };
const prefDiff = (a, b) => [...new Set([...Object.keys(a.prefs), ...Object.keys(b.prefs)])].filter(k => a.prefs[k] !== b.prefs[k]).join();
const undone = new Set();
const undoLast = async () => { const h = (await store.historyList(50)).filter(x => !/^Undo: /.test(x.label || '') && !undone.has(x.batch)); undone.add(h[0].batch); await store.undoBatch(h[0].batch); return h[0]; };

test('2. the Fund write (coverFrom): from Ready to assign or a category it moves exactly X, writes only this month, once on a double tap, and Undo is exact', async () => {
  const bad = []; let n = 0, withAbsorb = 0, fromCat = 0;
  for (const { d: d0, info } of withPayoff.slice(0, 70)) {
    const say = m => bad.push(`seed ${info.seed}: ${m}`);
    const row = rowOf(d0, 'pay'); if (!(row.available < 0)) continue;
    const P = F.paymentsToFund(d0, M, T0), X = P.fundAll || Math.ceil(-row.available / 2), absorb = F.payoffAbsorb(d0, M);
    n++; if (absorb) withAbsorb++;
    let load = await seed(d0), d = await load(); const k0 = key(d);
    const used = await F.coverFrom(d, M, ['pay'], 'rta', X, 'Funded'); let d1 = await load();
    if (used !== X) say(`used ${used} of ${X}`);
    if (diff(d, d1) !== JSON.stringify({ ['pay|' + M]: absorb + X })) say(`wrote ${diff(d, d1)}, expected payoff this month +${absorb + X}`);
    if (prefDiff(d, d1) !== 'covers:' + M) say(`prefs changed: ${prefDiff(d, d1)}`);
    if (rta(d) - rta(d1) !== X || rta(d, N) - rta(d1, N) !== X) say(`Ready to assign fell ${rta(d) - rta(d1)}, not ${X}`);
    const got = F.coverNotes(d1, M, 'pay').got[0]; if (!got || got.amount !== X || got.other !== 'rta') say('the cover note');
    await F.coverFrom(d, M, ['pay'], 'rta', X, 'Funded');   // a second tap on the same screen
    if (seen(await load()) !== seen(d1)) say('a double tap funded twice');
    await undoLast();
    d1 = await load();
    if (await F.takeBackFromPayoff(d1, M, X) !== X) say('take back the same X');
    const d2 = await load();
    if (seen(d2) !== seen(d)) say('fund then take back is not the start');
    if (F.coverNotes(d2, M, 'pay').got.some(x => x.amount === X && x.other === 'rta')) say('the "Funded from" note stays after it was all taken back');
    await undoLast(); await undoLast();
    if (key(await load()) !== k0) say('Undo of the Fund did not restore everything');
    const src = B.monthView(d, M).groups.flatMap(g => g.rows).find(r => r.id !== 'pay' && r.available >= X);
    if (!src) continue;
    fromCat++; load = await seed(d0); d = await load();
    await F.coverFrom(d, M, ['pay'], src.id, X, 'Funded'); const d3 = await load();
    if (diff(d, d3) !== JSON.stringify(Object.fromEntries([['pay|' + M, absorb + X], [src.id + '|' + M, -X]].sort((a, b) => (a[0] < b[0] ? -1 : 1))))) say(`from ${src.id}: wrote ${diff(d, d3)}`);
    if (rta(d3) !== rta(d) || rta(d3, N) !== rta(d, N)) say(`from ${src.id}: Ready to assign moved`);
    if (rowOf(d3, src.id).available !== src.available - X || rowOf(d3, 'pay').available !== row.available + X) say(`from ${src.id}: not X out and X in`);
    // Taken back, it goes to Ready to assign (not back to the category it came from), and both notes go.
    await F.takeBackFromPayoff(d3, M, X); const d4 = await load();
    if (rta(d4) - rta(d) !== X || rowOf(d4, src.id).available !== src.available - X) say('take back of a cover from a category');
    if (F.coverNotes(d4, M, src.id).gave.length || F.coverNotes(d4, M, 'pay').got.length) say('cover notes stay after the take back');
    await undoLast(); await undoLast();
    if (key(await load()) !== k0) say('Undo (category source) did not restore everything');
  }
  assert.ok(n >= 25 && withAbsorb >= 8 && fromCat >= 10, `enough cases: ${n}, ${withAbsorb} with absorb, ${fromCat} from a category`);
  none(bad);
});

test('3. takeBackFromPayoff: one write, one history entry, capped, refused in a closed month, Undo exact', async () => {
  const bad = []; let n = 0;
  for (const { d: d0, info } of withPayoff.slice(0, 90)) {
    const say = m => bad.push(`seed ${info.seed}: ${m}`);
    const A = F.payoffSetAside(d0, M); if (!A.total) continue;
    n++;
    const load = await seed(d0), d = await load(), T = Math.max(1, A.total >> 1), sh = F.payoffShift(d, M, -T);
    const took = await F.takeBackFromPayoff(d, M, T), d1 = await load();
    if (took !== T || diff(d, d1) !== JSON.stringify({ ['pay|' + M]: -T }) || prefDiff(d, d1)) say(`wrote ${diff(d, d1)} ${prefDiff(d, d1)}`);
    if (rta(d1) - rta(d) !== T || rta(d1, N) - rta(d, N) !== T) say('Ready to assign');
    for (const c of sh.cards) if (ready(d1)[c.id] !== c.after) say(`${c.id}: not what the sheet said`);
    const h = await store.historyList(9);
    if (new Set(h.map(x => x.batch)).size !== 1 || !/^Took \$[\d,.]+ back from Card payoff to Ready to assign$/.test(h[0].label)) say('history');
    if (await F.takeBackFromPayoff(d1, M, A.total + 5000) !== A.total - T || F.payoffSetAside(await load(), M).total !== 0) say('over the cap');
    await undoLast(); await undoLast();
    if (key(await load()) !== key(d)) say('Undo');
    const closed = { ...d, prefs: { ...d.prefs, closed_through: M } };
    await assert.rejects(F.takeBackFromPayoff(closed, M, T), /is closed/);
    await assert.rejects(F.coverFrom(closed, M, ['pay'], 'rta', 100, 'x').then(u => { if (rowOf(d, 'pay').available >= 0 && u === 0) throw new Error('is closed'); }), /is closed/);
    if (key(await load()) !== key(d)) say('a closed month was written');
  }
  assert.ok(n >= 25, `enough cases: ${n}`);
  none(bad);
});

// ---- Hand-made: Visa Demo, Store card, Gold Demo ---------------------------------------------------------
const accounts = [
  { id: 'chk', name: 'Demo Checking', type: 'checking', on_budget: 1, sort: 0 }, { id: 'visa', name: 'Visa Demo', type: 'credit', on_budget: 1, sort: 1 },
  { id: 'store', name: 'Store card', type: 'credit', on_budget: 1, sort: 2 }, { id: 'gold', name: 'Gold Demo', type: 'credit', on_budget: 1, sort: 3 },
];
const groups = [{ id: 'g', name: 'Everyday', sort: 0 }, { id: 'd', name: 'Debt', sort: 1 }];
const categories = [['groc', 'Groceries', 'g'], ['fun', 'Hobbies', 'g'], ['gas', 'Fuel', 'g'], ['pay', 'Card payoff', 'd']].map(([id, name, group_id], i) => ({ id, group_id, name, sort: i, target: 0, note: '' }));
let tn = 0;
const tx = (acct, cents, date, cat, extra = {}) => ({ id: 'h' + (++tn), account_id: acct, amount: cents, date, category_id: cat, payee: 'Demo Shop', created_at: tn, ...extra });
const pay = (card, cents, date) => { const id = 'hp' + (++tn); return [tx('chk', -cents, date, null, { transfer_id: id, payee: 'Transfer' }), tx(card, cents, date, null, { transfer_id: id, payee: 'Transfer' })]; };
// Card payoff holds $850.00: Visa Demo $700.00 ($500.00 starting balance + $200.00 rolled), Store card $150.00
// (rolled). Visa Demo has $60.00 of groceries paid for this month. Gold Demo's $800.00 has no category.
// Minimums $50.00, $35.00, $40.00.
function base({ payAssign = 0, payMonth = M, extraTx = () => [], extraMonths = [], prefs = {}, scheduled = [] } = {}) {
  tn = 0;
  const txs = [tx('chk', 600000, P3 + '-01', null, { payee: 'Paycheck' }), tx('visa', -50000, P3 + '-02', 'pay', { payee: 'Starting balance' }), tx('gold', -80000, P3 + '-02', null, { payee: 'Starting balance' }),
    tx('visa', -30000, P2 + '-10', 'groc'), tx('store', -15000, P1 + '-12', 'fun'), tx('visa', -6000, M + '-03', 'groc'), ...extraTx()];
  let d = { accounts, groups, categories, months: [asg('groc', P2, 10000), asg('groc', M, 10000), ...extraMonths], txs, scheduled, rules: [],
    prefs: { payoff_category_id: 'pay', roll_card_overspending: '1', 'debt:visa': JSON.stringify({ apr: 24, min: 5000 }), 'debt:store': JSON.stringify({ apr: 29, min: 3500 }), 'debt:gold': JSON.stringify({ apr: 19, min: 4000 }), ...prefs } };
  const { after } = F.planRoll(d, P3, P1, 'pay'); const by = {};
  for (const b of after.months) by[b.category_id + '|' + b.month] = (by[b.category_id + '|' + b.month] || 0) + b.assigned;
  d = { ...after, months: Object.entries(by).map(([k, a]) => { const [c, m] = k.split('|'); return asg(c, m, a); }), prefs: { ...after.prefs, rolled_through: P1 } };
  return payAssign ? assignCat(d, 'pay', payAssign, payMonth) : d;
}
const line = (d, id, t0 = T0) => F.paymentsToFund(d, M, t0).lines.find(l => l.id === id);
const lastDay = B.addDays(N + '-01', -1);

test('7. payments count by the month they are dated in: the exact minimum, two halves, a cent short, last month, next month', () => {
  assert.equal(line(base(), 'store').short, 3500);
  assert.ok(!line(base({ extraTx: () => pay('store', 3500, M + '-01') }), 'store'), 'the exact minimum on the 1st');
  assert.ok(!line(base({ extraTx: () => pay('store', 3500, lastDay) }), 'store'), 'the exact minimum on the last day');
  assert.ok(!line(base({ extraTx: () => [...pay('store', 1700, M + '-02'), ...pay('store', 1800, M + '-20')] }), 'store'), 'two payments that add up');
  const cent = line(base({ extraTx: () => [...pay('store', 1700, M + '-02'), ...pay('store', 1799, M + '-20')] }), 'store');
  assert.deepEqual([cent.paid, cent.target, cent.short, cent.fund], [3499, 1, 1, 1], 'a cent short is a cent to fund');
  assert.equal(line(base({ extraTx: () => pay('store', 3500, B.addDays(M + '-01', -1)) }), 'store').paid, 0, "last month's last day is last month's");
  assert.equal(line(base({ extraTx: () => pay('store', 3500, N + '-01') }), 'store').paid, 0, "next month's payment is not this month's");
  // The whole card paid off: nothing owed, not listed.
  assert.ok(!line(base({ extraTx: () => pay('store', 15000, M + '-04') }), 'store'));
  // The same for every day of the month: the list doesn't depend on the day, only the due wording does.
  for (const t0 of [M + '-01', T0, lastDay]) assert.deepEqual(F.paymentsToFund(base(), M, t0).lines.map(l => [l.id, l.short, l.fund]), [['gold', 4000, 0], ['store', 3500, 3500]]);
});

test('7. due dates at the edges of the month: today is due soon, yesterday is overdue, a posted or skipped payment moves on', () => {
  const sch = (to, next_date) => [{ id: 's' + to, payee: 'Transfer', amount: -3500, frequency: 'monthly', next_date, account_id: 'chk', transfer_to: to, auto: 0 }];
  const at = (next, t0) => { const l = line(base({ scheduled: sch('store', next) }), 'store', t0); return [l.days, l.soon, l.overdue]; };
  assert.deepEqual(at(M + '-01', M + '-01'), [0, true, false], 'due today');
  assert.deepEqual(at(B.addDays(M + '-01', -1), M + '-01'), [-1, false, true], 'was due on the last day of last month');
  assert.deepEqual(at(N + '-03', lastDay), [3, true, false], 'due early next month, seen on the last day');
  assert.deepEqual(at(N + '-08', lastDay), [8, false, false]);
  assert.deepEqual(at(lastDay, M + '-01').slice(1), [false, false]);
  // Skipped: the schedule moves to next month and nothing was paid: still listed, no longer overdue.
  const skipped = line(base({ scheduled: sch('store', N + '-10') }), 'store');
  assert.deepEqual([skipped.short, skipped.overdue, skipped.due], [3500, false, N + '-10']);
  // Posted: the payment is in, the schedule moved on: not listed.
  assert.ok(!line(base({ scheduled: sch('store', N + '-10'), extraTx: () => pay('store', 3500, M + '-10') }), 'store'));
  // A deleted schedule, or one that pays another account, gives no date.
  assert.equal(line(base({ scheduled: [{ ...sch('store', M + '-20')[0], deleted: 1 }, ...sch('visa', M + '-02')] }), 'store').due, null);
});

test('D. after a payment beyond what was set aside: a Fund costs what it says; a typed assignment still vanishes first (Add and Move… in go through assignedAfterAdd: test 2 below)', async () => {
  // Visa Demo paid $300.00 with $160.00 ready: $140.00 of Card payoff's debt was paid from Ready to assign.
  const d = base({ extraTx: () => pay('visa', 30000, M + '-05') });
  assert.deepEqual([rta(d), rowOf(d, 'pay').available, rowOf(d, 'pay').paid_down, F.payoffAbsorb(d, M)], [486000, -71000, 14000, 14000]);
  // Typed into "Assigned this month": the first $140.00 show nowhere but in Assigned (the old quirk, still there).
  assert.equal(seen(assignCat(d, 'pay', 5000)), seen(d));
  // Moved in from Groceries by Move...: Groceries loses $35.00, Card payoff gains nothing, Ready to assign gains $35.00.
  const moved = assignCat(assignCat(d, 'groc', -3500), 'pay', 3500);
  assert.deepEqual([rowOf(moved, 'groc').available - rowOf(d, 'groc').available, rowOf(moved, 'pay').available - rowOf(d, 'pay').available, rta(moved) - rta(d)], [-3500, 0, 3500]);
  // Fund $35.00: Assigned becomes $175.00, Ready to assign falls $35.00, Store card has its minimum.
  const load = await seed(d), d0 = await load();
  await F.coverFromMany(d0, M, ['pay'], [{ src: 'rta', amount: 2000 }, { src: 'groc', amount: 1500 }], 'Funded');   // two sources: absorb is written once
  const d1 = await load();
  assert.deepEqual([sumAsg(d1, 'pay', M), rta(d0) - rta(d1), rowOf(d0, 'groc').available - rowOf(d1, 'groc').available, ready(d1).store], [17500, 2000, 1500, 3500]);
  // The data is then the same as "assigned $175.00, then paid $300.00": nothing made or lost, now or later.
  const same = base({ payAssign: 17500, extraTx: () => pay('visa', 30000, M + '-05') });
  assert.equal(rowOf(d1, 'pay').available, rowOf(same, 'pay').available);
  assert.equal(rta(d1) - 1500, rta(same), 'the same but for the $15.00 that came from Groceries, not Ready to assign');
  // From next month's money, with nothing left in Ready to assign (all of it given to Fuel): this month's Ready
  // to assign stays at $0.00, next month's falls $35.00, and Card payoff still gets all of it.
  const dry = assignCat(d, 'gas', rta(d));
  assert.deepEqual([rta(dry), F.payoffAbsorb(dry, M)], [0, 14000]);
  const load2 = await seed(dry), e0 = await load2();
  await F.coverFrom(e0, M, ['pay'], 'next', 3500, 'Funded');
  const e1 = await load2();
  assert.deepEqual([rta(e1), rta(e1, N) - rta(e0, N), rowOf(e1, 'pay').available - rowOf(e0, 'pay').available, ready(e1).store, sumAsg(e1, 'pay', M)], [0, -3500, 3500, 3500, 17500]);
});

// Was a defect (low): payoffAbsorb assumed the vanishing dollars come first. With a negative amount typed into
// Card payoff's Assigned this month and a payment beyond what was set aside, they come after the hole is
// refilled: the first $100.00 assigned count, the next $140.00 don't, the rest do. What a Fund writes is now
// found against the data (payoffAssignFor), so it costs what its button says wherever the unseen part lies.
test('D. with a negative assignment typed into Card payoff this month, a Fund still costs what its button says', async () => {
  const d = base({ payAssign: -10000, extraTx: () => pay('visa', 30000, M + '-05') });
  const P = F.paymentsToFund(d, M, T0), l = P.lines.find(x => x.id === 'store');
  assert.deepEqual([P.absorb, l.short, l.fund, l.first, P.fundAll], [0, 3500, 13500, { cards: 0, other: 10000 }, 13500], 'the $100.00 hole first, then Store card\'s $35.00');
  assert.deepEqual([5000, 10000, 10001, 13500, 86000].map(x => F.payoffAssignFor(d, M, x)), [5000, 10000, 24001, 27500, 100000]);
  for (const x of [1, 5000, 10000, 10001, l.fund, -rowOf(d, 'pay').available]) {
    const w = F.payoffAssignFor(d, M, x), after = assignCat(d, 'pay', w);
    assert.equal(rta(d) - rta(after), x, `funding ${x}: Ready to assign falls ${rta(d) - rta(after)}`);
    assert.equal(rowOf(after, 'pay').available - rowOf(d, 'pay').available, x);
    assert.ok(rowOf(assignCat(d, 'pay', w - 1), 'pay').available - rowOf(d, 'pay').available < x, 'and a cent less assigned is not enough');
  }
  assert.equal(ready(assignCat(d, 'pay', F.payoffAssignFor(d, M, l.fund))).store, 3500);
  assert.equal(ready(assignCat(d, 'pay', F.payoffAssignFor(d, M, l.fund - 1))).store, 3499);
  // The real Fund, through the store.
  const load = await seed(d), d0 = await load();
  assert.equal(await F.coverFrom(d0, M, ['pay'], 'rta', l.fund, 'Funded'), l.fund);
  const d1 = await load();
  assert.deepEqual([rta(d0) - rta(d1), sumAsg(d1, 'pay', M), ready(d1).store, F.paymentsToFund(d1, M, T0).fundAll], [13500, 17500, 3500, 0]);
});

// Property: with a negative amount typed into the payoff category this month (and whatever payments the
// generator made), funding x by payoffAssignFor costs exactly x and is the smallest assignment that does; the
// lines' Fund amounts are still the smallest; Fund all never under a line.
test('D. generated budgets with a negative assignment in the payoff category this month: every Fund costs what it says and is the smallest', () => {
  let n = 0, split = 0;
  none(problems(({ d: d0, info }, bad) => {
    if (!info.hasPayoff) return;
    const neg = -(1 + (info.seed * 7919) % 30000), d = assignCat(d0, 'pay', neg);
    const row = rowOf(d, 'pay'), deficit = row.available < 0 ? -row.available : 0; if (!deficit) return;
    n++;
    const absorb = F.payoffAbsorb(d, M);
    if (absorb && seen(assignCat(d, 'pay', absorb)) !== seen(d)) bad(`absorb ${absorb} shows`);
    if (rta(d) - rta(assignCat(d, 'pay', absorb + 1)) !== 1) bad('the cent after absorb does not count');
    const fund = x => assignCat(d, 'pay', F.payoffAssignFor(d, M, x));
    if (F.payoffAssignFor(d, M, deficit) !== absorb + deficit) split++;
    let prev = ready(d);
    for (const x of [...new Set([1, Math.ceil(deficit / 7), Math.ceil(deficit / 3), deficit - 1, deficit])].filter(x => x > 0).sort((a, b) => a - b)) {
      const w = F.payoffAssignFor(d, M, x), a = fund(x), ra = ready(a);
      if (rta(d) - rta(a) !== x || rta(d, N) - rta(a, N) !== x) bad(`funded ${x}: Ready to assign fell ${rta(d) - rta(a)}`);
      if (rowOf(a, 'pay').available - row.available !== x) bad(`funded ${x}: the payoff category rose ${rowOf(a, 'pay').available - row.available}`);
      if (w > x && rowOf(assignCat(d, 'pay', w - 1), 'pay').available - row.available >= x) bad(`funded ${x}: ${w - 1} assigned would do`);
      for (const k in ra) if (ra[k] < prev[k]) bad(`${k} fell at ${x}`);
      prev = ra;
    }
    const P = F.paymentsToFund(d, M, T0), most = ready(fund(deficit)), can = P.lines.filter(l => l.fund > 0);
    for (const l of can) {
      const best = Math.min(l.target, Math.max(l.ready, most[l.id] || 0));
      const least = smallest(deficit, x => ready(fund(x))[l.id] >= best);
      if (l.fund !== least) bad(`${l.id}: Fund says ${l.fund}, ${least} is enough`);
      if (l.fund > P.fundAll) bad(`${l.id}: over Fund all`);
    }
    if (can.length && P.fundAll !== smallest(deficit, x => { const r = ready(fund(x)); return can.every(l => r[l.id] >= Math.min(l.target, Math.max(l.ready, most[l.id] || 0))); })) bad(`Fund all ${P.fundAll} is not the smallest`);
    if (P.fundAll > deficit) bad('Fund all over the category\'s debt');
  }));
  assert.ok(n >= 150 && split >= 20, `enough cases: ${n}, ${split} where the unseen part is not at the front`);
});

// ---- Every write into the payoff category that names an amount delivers that amount ------------------------
test('2. Add, Move… in and Fill to targets write assignedAfterAdd: the amount named arrives, from Ready to assign or from the category it left', () => {
  let n = 0;
  none(problems(({ d, info }, bad) => {
    if (!info.hasPayoff) return;
    const row = rowOf(d, 'pay'), absorb = F.payoffAbsorb(d, M); if (!absorb) return;
    n++;
    for (const x of [1, 3500, absorb, absorb + 12345]) {
      // Add $x (and the Needs list's +$x): Assigned after = assignedAfterAdd.
      const w = F.assignedAfterAdd(d, M, row, x), a = assignCat(d, 'pay', w - row.assigned);
      if (w !== row.assigned + absorb + x) bad(`Add ${x}: writes ${w - row.assigned}, not absorb + x`);
      if (rowOf(a, 'pay').available - row.available !== x || rta(d) - rta(a) !== x) bad(`Add ${x}: Available rose ${rowOf(a, 'pay').available - row.available}, Ready to assign fell ${rta(d) - rta(a)}`);
      // Move $x in from another category: it loses x, the payoff category gains x, Ready to assign stays.
      const src = B.monthView(d, M).groups.flatMap(g => g.rows).find(r => r.id !== 'pay' && r.available >= x); if (!src) continue;
      const m = assignCat(assignCat(d, src.id, -x), 'pay', w - row.assigned);
      if (rowOf(m, src.id).available !== src.available - x || rowOf(m, 'pay').available !== row.available + x || rta(m) !== rta(d) || rta(m, N) !== rta(d, N)) bad(`Move ${x} in from ${src.id}`);
    }
    // Other categories are written as before.
    const g = rowOf(d, 'groc'); if (F.assignedAfterAdd(d, M, g, 777) !== g.assigned + 777) bad('another category');
    // Fill to targets: the payoff category's line says its debt; applied, the debt is gone and Ready to assign fell by the fills' total.
    const fills = F.fillToTargets(d, M), f = fills.find(z => z.id === 'pay');
    if (row.available < 0) {
      if (!f || f.add !== -row.available || f.assigned !== F.assignedAfterAdd(d, M, row, f.add)) bad(`fill: ${JSON.stringify(f)}`);
      let a = d; for (const z of fills) a = assignCat(a, z.id, z.assigned - rowOf(d, z.id).assigned);
      if (rowOf(a, 'pay').available !== 0 || rta(d) - rta(a) !== fills.reduce((t, z) => t + z.add, 0)) bad(`fill applied: Card payoff ${rowOf(a, 'pay').available}, Ready to assign fell ${rta(d) - rta(a)} of ${fills.reduce((t, z) => t + z.add, 0)}`);
    }
  }));
  assert.ok(n >= 60, `enough cases with a payment beyond what was set aside: ${n}`);
});

test('2. a typed Assigned is written as typed; payoffMatched says which part of it only matches payments already made, and Zero gives back exactly the rest', () => none(problems(({ d: d0, info }, bad) => {
  if (!info.hasPayoff) return;
  for (const extra of [0, 1, 5000, F.payoffAbsorb(d0, M), F.payoffAbsorb(d0, M) + 3500]) {
    const d = assignCat(d0, 'pay', extra), row = rowOf(d, 'pay'), m = F.payoffMatched(d, M);
    if (m.assigned !== row.assigned || m.matched < 0 || m.counts < 0 || (row.assigned > 0 ? m.matched + m.counts !== row.assigned : m.matched || m.counts)) bad(`sums: ${JSON.stringify(m)} of ${row.assigned}`);
    if (!(row.assigned > 0)) continue;
    const zero = assignCat(d, 'pay', -row.assigned);   // the Zero button: Assigned $0.00
    if (rta(zero) - rta(d) !== m.counts || row.available - rowOf(zero, 'pay').available !== m.counts) bad(`Zero: Ready to assign rose ${rta(zero) - rta(d)}, counts ${m.counts}`);
    if (!m.counts && seen(zero) !== seen(d)) bad('all of Assigned is matched, yet Zero shows somewhere');
  }
})));

// Was a defect (medium), the smallest repro of the solve() give-up: Store card has $34.80 of its $35.00 minimum
// ready, and Visa Demo's $50.00 minimum comes first (avalanche). $50.20 does it; the button said $850.00.
test('1. Store card 20 cents short behind Visa Demo\'s minimum: Fund $50.20, not the whole $850.00', () => {
  const d = base({ prefs: { 'debt:strategy': 'avalanche', 'debt:visa': JSON.stringify({ apr: 31, min: 5000 }) }, extraTx: () => [tx('store', -3480, M + '-04', 'gas')], extraMonths: [asg('gas', M, 3480)] });
  assert.equal(ready(assignCat(d, 'pay', 5020)).store, 3500, '$50.20 is enough');
  assert.equal(ready(assignCat(d, 'pay', 5019)).store, 3499);
  const P = F.paymentsToFund(d, M, T0);
  assert.deepEqual([line(d, 'store').short, line(d, 'store').fund, P.fundAll], [20, 5020, 5020]);
  assert.deepEqual(line(d, 'store').first, { cards: 5000, other: 0 }, 'the other $50.00 is Visa Demo\'s minimum');
  assert.ok(P.fundAll < -rowOf(d, 'pay').available, 'so the Budget tab shows Fund minimums');
});

// Was a defect (low, design): a take-back (or a Move out) on a later month's page wrote a negative assignment
// there, so this month still showed the money behind the cards while its Ready to assign rose. Now a later
// month's page gives back only what was assigned to the category in that month; the rest is taken back on the
// page of the month it sits in (payoffTakeable's `at`).
test('3. on a later month\'s page only what was assigned there comes back; the rest is taken back on this month\'s page; an earlier month\'s page gives back what is still set aside', async () => {
  // $85.00 set aside this month, seen from next month's page: nothing to take there, a pointer to this month.
  const d = base({ payAssign: 8500 });
  assert.deepEqual(F.payoffTakeable(d, N, M), { total: 8500, here: 0, earlier: 8500, at: M });
  assert.deepEqual(F.payoffTakeable(d, M, M), { total: 8500, here: 8500, earlier: 0, at: null });
  assert.equal(F.payoffShift(d, N, -8500, M).delta, 0);
  const load = await seed(d), d0 = await load();
  assert.equal(await F.takeBackFromPayoff(d0, N, 8500, M), 0, 'nothing is written on next month\'s page');
  assert.equal(key(await load()), key(d0));
  // $40.00 more assigned next month: that much comes back there, and this month is where it was.
  const e = assignCat(d, 'pay', 4000, N);
  assert.deepEqual(F.payoffTakeable(e, N, M), { total: 12500, here: 4000, earlier: 8500, at: M });
  assert.deepEqual(F.payoffTakeable(e, B.addMonths(N, 1), M), { total: 12500, here: 0, earlier: 12500, at: N }, 'two months on: the nearest month that has some of its own');
  const sh = F.payoffShift(e, N, -12500, M), a = assignCat(e, 'pay', sh.assigned - rowOf(e, 'pay', N).assigned, N);
  assert.deepEqual([sh.delta, sumAsg(a, 'pay', N), rta(a, N) - rta(e, N), rta(a) - rta(e), F.payoffSetAside(a, N).total, F.payoffSetAside(a, M).total, ready(a).store], [-4000, 0, 4000, 4000, 8500, 8500, 3500]);
  assert.equal(seen(assignCat(a, 'pay', 4000, N)), seen(e));
  // Set aside last month, $35.00 of it used by a payment this month; taken back on last month's page: only what's left.
  const p = base({ payAssign: 8500, payMonth: P1, extraTx: () => pay('store', 3500, M + '-06') });
  assert.equal(F.payoffSetAside(p, P1).total, 5000);
  const sp = F.payoffShift(p, P1, -8500, M), b = assignCat(p, 'pay', sp.assigned - rowOf(p, 'pay', P1).assigned, P1);
  assert.deepEqual([sp.delta, rta(b, P1) - rta(p, P1), rta(b) - rta(p), F.payoffSetAside(b, M).total], [-5000, 5000, 5000, 0]);
});

// Property: whatever is set aside through this month, and whatever is assigned (or paid) next month, a take-back
// on next month's page never leaves a negative assignment there, gives Ready to assign exactly that much in both
// months, takes exactly that much from next month's set-aside money, and leaves this month's picture alone.
test('4. generated budgets seen from next month: a take-back there is exact, never below what was assigned there, and never shows money twice', () => {
  let n = 0, some = 0, part = 0;
  none(problems(({ d: d0, info }, bad) => {
    if (!info.hasPayoff) return;
    const k = info.seed % 4, a = k === 0 ? 0 : 500 + (info.seed * 131) % 40000;
    let d = a ? assignCat(d0, 'pay', a, N) : d0;
    // Sometimes a payment next month too, to a card with debt.
    const card = info.seed % 3 === 0 ? B.debtList(d).find(x => x.balance > 5000 && d.accounts.find(z => z.id === x.id).on_budget) : null;
    if (card) { const id = 'np' + info.seed; d = { ...d, txs: [...d.txs, { id: id + 'a', account_id: 'chk', amount: -5000, date: N + '-04', category_id: null, payee: 'Transfer', transfer_id: id, created_at: 9e6 }, { id: id + 'b', account_id: card.id, amount: 5000, date: N + '-04', category_id: null, payee: 'Transfer', transfer_id: id, created_at: 9e6 + 1 }] }; }
    n++;
    const T = F.payoffTakeable(d, N, M), total = F.payoffSetAside(d, N).total, own = Math.max(0, sumAsg(d, 'pay', N));
    if (T.total !== total || T.here !== Math.min(total, own) || T.earlier !== total - T.here || (T.earlier > 0) !== (T.at !== null) || (T.at && T.at !== M)) bad(`takeable ${JSON.stringify(T)}, set aside ${total}, assigned there ${own}`);
    const here = F.payoffTakeable(d, M, M); if (here.here !== here.total || here.earlier || here.at) bad('this month: all of it');
    if (F.payoffShift(d, N, -(total + 999), M).delta !== -T.here) bad('the cap');
    if (!T.here) return;
    some++; if (T.earlier) part++;
    for (const x of [...new Set([1, T.here >> 1, T.here])].filter(x => x > 0)) {
      const sh = F.payoffShift(d, N, -x, M), b = assignCat(d, 'pay', sh.assigned - rowOf(d, 'pay', N).assigned, N);
      if (sh.delta !== -x || sumAsg(b, 'pay', N) < 0) bad(`took ${x}: assigned there ${sumAsg(b, 'pay', N)}`);
      if (rta(b, N) - rta(d, N) !== x || rta(b) - rta(d) !== x || sh.rtaAfter !== rta(b, N)) bad(`took ${x}: Ready to assign rose ${rta(b, N) - rta(d, N)} there, ${rta(b) - rta(d)} this month`);
      if (F.payoffSetAside(b, N).total !== total - x) bad(`took ${x}: set aside there ${total} -> ${F.payoffSetAside(b, N).total}`);
      if (F.payoffSetAside(b, M).total !== F.payoffSetAside(d, M).total || JSON.stringify(ready(b)) !== JSON.stringify(ready(d)) || rowOf(b, 'pay').available !== rowOf(d, 'pay').available) bad(`took ${x}: this month's cards or set-aside money changed`);
      const rN = ready(b, N); for (const c of sh.cards) if (rN[c.id] !== c.after) bad(`${c.id}: not what the sheet said`);
    }
  }));
  assert.ok(n >= 300 && some >= 150 && part >= 40, `enough cases: ${n}, ${some} with something to take there, ${part} with some of it earlier`);
});

test('money in the payoff category that is no card\'s debt (cash spending filed there) is funded first and is not counted as set aside', () => {
  const d = base({ extraTx: () => [tx('chk', -5000, M + '-04', 'pay')] });
  const l = line(d, 'store');
  assert.deepEqual([rowOf(d, 'pay').available, l.short, l.fund], [-90000, 3500, 8500], '$50.00 more than the card is short');
  const a = assignCat(d, 'pay', l.fund);
  assert.deepEqual([rta(d) - rta(a), ready(a).store, F.payoffSetAside(a, M).total], [8500, 3500, 3500], 'only $35.00 of the $85.00 can be taken back by the button');
  // The line's explanation: the $50.00 beyond Store card's own share goes to no card (not "other cards' minimums").
  assert.deepEqual(l.first, { cards: 0, other: 5000 });
  // With Visa Demo's minimum ahead of it too (avalanche): both.
  const both = base({ prefs: { 'debt:strategy': 'avalanche', 'debt:visa': JSON.stringify({ apr: 31, min: 20000 }) }, extraTx: () => [tx('chk', -5000, M + '-04', 'pay')] });
  const lb = line(both, 'store');
  assert.ok(lb.first.other === 5000 && lb.first.cards > 0 && lb.fund === lb.short + lb.first.other + lb.first.cards, JSON.stringify(lb.first));
});

test('5. after a Fund with a payment beyond what was set aside, then all of it taken back: Assigned is all matched, and Zero changes nothing anyone sees', async () => {
  const d = base({ extraTx: () => pay('visa', 30000, M + '-05') });
  const load = await seed(d), d0 = await load();
  await F.coverFrom(d0, M, ['pay'], 'rta', 3500, 'Funded');
  const d1 = await load();
  assert.deepEqual(F.payoffMatched(d1, M), { assigned: 17500, matched: 14000, counts: 3500 });
  assert.equal(await F.takeBackFromPayoff(d1, M, 3500), 3500);
  const d2 = await load();
  assert.deepEqual([sumAsg(d2, 'pay', M), F.payoffSetAside(d2, M).total, seen(d2) === seen(d0)], [14000, 0, true]);
  assert.deepEqual(F.payoffMatched(d2, M), { assigned: 14000, matched: 14000, counts: 0 }, 'the sheet says so, and hides Zero');
  // Zero there (typing 0.00 does the same): only Assigned changes.
  await store.assign('pay', M, 0);
  const d3 = await load();
  assert.equal(seen(d3), seen(d0));
  assert.deepEqual([F.payoffAbsorb(d3, M), F.paymentsToFund(d3, M, T0).lines.find(x => x.id === 'store').fund], [14000, 3500], 'and a Fund after it is the same again');
  // With part of it counting ($175.00 assigned, $35.00 set aside), Zero gives back exactly the $35.00.
  const z = assignCat(d1, 'pay', -17500);
  assert.deepEqual([rta(z) - rta(d1), F.payoffSetAside(z, M).total], [3500, 0]);
});

// ---- QA round 2 ------------------------------------------------------------------------------------------
// State: Hobbies has no money, $200.00 of Hobbies went on Visa Demo this month, and Visa Demo was paid $200.00.
// payoffHeld counts the part of the card's held debt that the overspending pushes out as a payment "in the month
// being looked at", so the unseen part of an assignment (payoffAssignFor) is a different month's in each view.
// Decisions: (A) on a later month's page nothing is added to the payoff category (payoffFundable), so every
// action that is offered there and names an amount costs this month exactly that; (C) an earlier month's page
// gives back only what is still set aside now; (B) is a known, accepted limitation (kept as a todo).
const capState = () => base({ extraTx: () => [tx('visa', -20000, M + '-07', 'fun'), ...pay('visa', 20000, M + '-10')] });
const N2 = B.addMonths(M, 2);
const withTargets = (d, t) => ({ ...d, categories: d.categories.map(c => (t[c.id] ? { ...c, target: t[c.id] } : c)) });
const applyFills = (d, fills, m) => fills.reduce((a, z) => assignCat(a, z.id, z.assigned - rowOf(d, z.id, m).assigned, m), d);

test('QA2-A. on a later month\'s page nothing is added to Card payoff (Add, Move… in, Fund, Fill to targets), and Fill to targets there costs this month exactly what it says', async () => {
  const d = withTargets(capState(), { groc: 40000, gas: 12500, pay: 30000 }), row = rowOf(d, 'pay', N);
  // The defect's numbers: the "deliver exactly" amount for $35.00 on next month's page is $75.00, which this month would pay in full.
  assert.equal(F.payoffAssignFor(d, N, 3500), 7500);
  assert.deepEqual([F.payoffFundable(N, M), F.payoffFundable(N2, M), F.payoffFundable(M, M), F.payoffFundable(P1, M)], [false, false, true, false]);
  // So it isn't used there (no screen offers Add, Move… in or Fund on that page; a write would be literal).
  assert.equal(F.assignedAfterAdd(d, N, row, 3500, M), row.assigned + 3500);
  // Fill to targets on a later month's page (and the month review's "Fill to targets"): without Card payoff, and
  // Ready to assign falls by the stated total on that page and on this month's.
  for (const m of [N, N2]) {
    const fills = F.fillToTargets(d, m, M), total = fills.reduce((t, z) => t + z.add, 0), f = applyFills(d, fills, m);
    assert.ok(fills.length >= 2 && !fills.some(z => z.id === 'pay'), 'Card payoff is left out');
    assert.deepEqual([rta(d) - rta(f), rta(d, m) - rta(f, m)], [total, total], 'Fill to targets, this month and that page');
  }
  // This month's page still fills Card payoff, and costs what it says.
  const here = F.fillToTargets(d, M, M), hf = applyFills(d, here, M);
  assert.ok(here.some(z => z.id === 'pay'));
  assert.equal(rta(d) - rta(hf), here.reduce((t, z) => t + z.add, 0));
  // The Fund write refuses too: nothing is written into Card payoff on a later month's page.
  const load = await seed(d), d0 = await load();
  await F.coverFrom(d0, N, ['pay'], 'rta', 3500, 'Funded');
  assert.equal(key(await load()), key(d0));
});

// Property: on the pages one and two months ahead, every action that is offered and names an amount (Fill to
// targets, Add and Move… on the other categories, Take back and Move… out of Card payoff) changes THIS month's
// Ready to assign by exactly that amount, and that page's by exactly that amount. Card payoff takes no money there.
// One exception on "that page's", which is older than this feature, is the same on this month's page, and is
// not a payoff-category write: money put into a category that is overspent on a card which was paid beyond what
// was set aside (payoffHeld's cap again: that page's Ready to assign falls by less; this month's is still exact).
// So that page's figure is asserted wherever the categories written to are not overspent there (`clean`), and
// this month's figure always.
test('QA2-A. generated budgets, pages one and two months ahead: every offered action that names an amount changes this month\'s Ready to assign, and that page\'s, by exactly that amount', () => {
  let n = 0, filled = 0, took = 0, unseen = 0, pages = 0;
  none(problems(({ d: d0, info }, bad) => {
    if (!info.hasPayoff) return;
    for (const m of [N, N2]) {
      // Sometimes money already assigned to Card payoff on that page, sometimes a payment dated next month; targets on three categories.
      const k = (info.seed + (m === N ? 0 : 1)) % 3, a = k === 0 ? 0 : 500 + (info.seed * 131) % 40000;
      let d = withTargets(a ? assignCat(d0, 'pay', a, m) : d0, { groc: 20000 + (info.seed * 37) % 30000, fun: 9900, pay: 25000 });
      const card = info.seed % 4 === 0 ? B.debtList(d).find(x => x.balance > 5000 && d.accounts.find(z => z.id === x.id).on_budget) : null;
      if (card) { const id = 'qp' + info.seed + m; d = { ...d, txs: [...d.txs, { id: id + 'a', account_id: 'chk', amount: -5000, date: N + '-04', category_id: null, payee: 'Transfer', transfer_id: id, created_at: 9e6 }, { id: id + 'b', account_id: card.id, amount: 5000, date: N + '-04', category_id: null, payee: 'Transfer', transfer_id: id, created_at: 9e6 + 1 }] }; }
      n++;
      const r0 = rta(d), rm = rta(d, m), row = rowOf(d, 'pay', m);
      const av = c => rowOf(d, c, m).available;
      const both = (b, x, what, clean = true) => {
        if (r0 - rta(b) !== x) bad(`${m} ${what}: stated ${x}, this month ${r0 - rta(b)}`);
        if (clean) { pages++; if (rm - rta(b, m) !== x) bad(`${m} ${what}: stated ${x}, that page ${rm - rta(b, m)}`); }
      };
      // The case the defect lived in: the "deliver exactly" amount there is not the amount named.
      if (F.payoffAssignFor(d, m, 3500) !== 3500) unseen++;
      if (F.payoffFundable(m, M)) bad('Card payoff is fundable on a later page');
      if (F.assignedAfterAdd(d, m, row, 3500, M) !== row.assigned + 3500) bad('not literal');
      // Fill to targets.
      const fills = F.fillToTargets(d, m, M);
      if (fills.some(z => z.id === 'pay')) bad('Fill to targets includes Card payoff');
      if (fills.length) { filled++; both(applyFills(d, fills, m), fills.reduce((t, z) => t + z.add, 0), 'Fill to targets', fills.every(z => av(z.id) >= 0)); }
      // Add (and the Needs list's "+") on another category; Move… between two others moves nothing in or out.
      for (const c of ['groc', 'fun', 'gas']) { const r = rowOf(d, c, m), x = 100 + (info.seed * 53) % 30000; both(assignCat(d, c, F.assignedAfterAdd(d, m, r, x, M) - r.assigned, m), x, `Add to ${c}`, r.available >= 0); }
      both(assignCat(assignCat(d, 'groc', -1234, m), 'gas', F.assignedAfterAdd(d, m, rowOf(d, 'gas', m), 1234, M) - rowOf(d, 'gas', m).assigned, m), 0, 'Move groc to gas', av('groc') >= 1234 && av('gas') >= 0);
      // Take back, and Move… out of Card payoff: at most what was assigned on that page.
      const T = F.payoffTakeable(d, m, M);
      if (T.here > Math.max(0, row.assigned)) bad(`takeable ${T.here} of ${row.assigned} assigned there`);
      if (!T.here) continue;
      took++;
      for (const x of [...new Set([1, T.here >> 1, T.here])].filter(x => x > 0)) {
        const sh = F.payoffShift(d, m, -x, M), b = assignCat(d, 'pay', sh.assigned - row.assigned, m);
        if (sh.delta !== -x) bad(`take back ${x}: ${sh.delta}`);
        both(b, -x, `Take back ${x}`);
        both(assignCat(b, 'fun', x, m), 0, `Move ${x} out to Hobbies`, av('fun') >= 0);
      }
    }
  }));
  assert.ok(n >= 600 && filled >= 600 && took >= 200 && unseen >= 40 && pages >= 3000, `enough cases: ${n} pages, ${filled} with fills, ${took} with a take-back, ${unseen} where an Add to Card payoff would not have been exact, ${pages} checks of that page's figure`);
});

// KNOWN, ACCEPTED LIMITATION (decided; not a regression, no money is lost): a Fund on THIS month's page is exact
// for this month (asserted first, and by every Fund test above), but seen from next month's page it can cost more
// than the amount named when next month already has a payoff assignment or a payment dated next month, because
// payoffHeld attributes the capped part of held debt to the month being viewed. Fixing it needs a change to that
// model. Nothing on screen states next month's number at the moment of funding (the Fund sheet, its note and its
// toast only speak of this month). Kept as a todo so the gap stays visible.
test('QA2-B. Fund $35.00 this month while $100.00 is already assigned to Card payoff next month: next month\'s Ready to assign falls $35.00 too', { todo: 'known, accepted limitation: this month falls $35.00 (exact), next month\'s page falls $75.00; needs a payoffHeld model change' }, () => {
  const d = assignCat(capState(), 'pay', 10000, N);
  const a = assignCat(d, 'pay', F.payoffAssignFor(d, M, 3500));
  assert.equal(rta(d) - rta(a), 3500, 'this month');
  assert.equal(rta(d, N) - rta(a, N), 3500, 'next month');
});

test('QA2-C. Take back on an earlier month\'s page offers only what is still set aside now, and this month\'s Ready to assign rises by what the sheet says', async () => {
  // $85.00 set aside last month; this month Store card was paid $35.00 and $35.00 of Groceries was bought on it.
  const d = base({ payAssign: 8500, payMonth: P1, extraTx: () => [...pay('store', 3500, M + '-06'), tx('store', -3500, M + '-08', 'groc')] });
  assert.deepEqual([F.payoffSetAside(d, P1).total, F.payoffSetAside(d, M).total], [8500, 5000], 'last month\'s page still shows $85.00; $50.00 is set aside now');
  const T = F.payoffTakeable(d, P1, M), sh = F.payoffShift(d, P1, -T.here, M);
  assert.deepEqual(T, { total: 8500, here: 5000, earlier: 0, at: null }, 'offers what is still set aside');
  assert.equal(F.payoffShift(d, P1, -8500, M).delta, -5000, 'capped');
  const a = assignCat(d, 'pay', sh.assigned - rowOf(d, 'pay', P1).assigned, P1);
  assert.equal(rta(a, P1) - rta(d, P1), -sh.delta, 'on that page');
  assert.equal(rta(a) - rta(d), -sh.delta, 'this month');
  // The sheet's line is this month's: Ready to assign, and the cards' Ready to pay.
  assert.deepEqual([sh.at, sh.rta, sh.rtaAfter], [M, rta(d), rta(a)]);
  const ra = ready(a); for (const c of sh.cards) assert.equal(ra[c.id], c.after, c.name);
  assert.equal(F.payoffSetAside(a, M).total, 0);
  // Through the store: one write, the amount taken is the capped one.
  const load = await seed(d), d0 = await load();
  assert.equal(await F.takeBackFromPayoff(d0, P1, 8500, M), 5000);
  const d1 = await load();
  assert.deepEqual([rta(d1) - rta(d0), sumAsg(d0, 'pay', P1) - sumAsg(d1, 'pay', P1)], [5000, 5000]);
  // Set aside two months ago and used up by a payment last month, then $50.00 set aside this month: nothing of
  // the older money is left (lowering it would only turn last month's payment into one beyond what was set aside).
  // (Visa Demo paid $200.00 last month: $100.00 for its groceries, $100.00 of its debt in Card payoff, the $35.00 first.)
  const u = base({ payAssign: 3500, payMonth: P2, extraTx: () => pay('visa', 20000, P1 + '-20') });
  const u2 = assignCat(u, 'pay', 5000);
  const Tu = F.payoffTakeable(u2, P2, M);
  assert.deepEqual([F.payoffSetAside(u2, M).total, Tu.here, rta(assignCat(u2, 'pay', -3500, P2)) - rta(u2)], [5000, 0, 0], 'this month has $50.00 set aside, none of it the older money: lowering that gives nothing back');
  assert.equal(F.payoffShift(u2, P2, -3500, M).delta, 0);
});

// Property: on the pages of the three months before this one, what Take back (and Move… out) offers is at most
// what that page shows and at most what is set aside now; any amount up to it raises this month's Ready to assign
// (and that page's, and next month's) by exactly that much, takes exactly that much from what is set aside now,
// and moves the cards' Ready to pay as the sheet says; and it is not stingy: a cent more would not come back in full.
test('QA2-C. generated budgets, the pages of earlier months: a take-back there gives this month exactly what the sheet says, and never offers money already used', () => {
  let n = 0, some = 0, part = 0, noneLeft = 0;
  none(problems(({ d: d0, info }, bad) => {
    if (!info.hasPayoff) return;
    // More money set aside in earlier months than the generator's own, by seed.
    let d = d0;
    if (info.seed % 2) d = assignCat(d, 'pay', 1000 + (info.seed * 211) % 30000, P2);
    if (info.seed % 3 === 0) d = assignCat(d, 'pay', 500 + (info.seed * 97) % 20000, P1);
    const now = F.payoffSetAside(d, M).total, r0 = rta(d), rN = rta(d, N), c0 = ready(d);
    for (const m of [P1, P2, P3]) {
      n++;
      const page = F.payoffSetAside(d, m).total, T = F.payoffTakeable(d, m, M), row = rowOf(d, 'pay', m), rm = rta(d, m);
      if (T.total !== page || T.here > page || T.here > now || T.here < 0 || T.earlier || T.at) bad(`${m}: takeable ${JSON.stringify(T)}, that page ${page}, now ${now}`);
      if (F.payoffShift(d, m, -(page + now + 999), M).delta !== -T.here) bad(`${m}: the cap`);
      if (page > 0 && !T.here) noneLeft++;
      if (T.here < page) part++;
      // Not stingy: a cent more would not come back in full (or is more than that page or this month has).
      if (T.here < Math.min(page, now)) {
        const x = T.here + 1, b = assignCat(d, 'pay', -x, m);
        if (rta(b) - r0 === x && rta(b, m) - rm === x && now - F.payoffSetAside(b, M).total === x) bad(`${m}: ${x} would have come back in full, only ${T.here} offered`);
      }
      if (!T.here) continue;
      some++;
      for (const x of [...new Set([1, T.here >> 1, T.here])].filter(x => x > 0)) {
        const sh = F.payoffShift(d, m, -x, M), b = assignCat(d, 'pay', sh.assigned - row.assigned, m);
        if (sh.delta !== -x || sh.at !== M) bad(`${m} took ${x}: delta ${sh.delta}, at ${sh.at}`);
        if (rta(b) - r0 !== x || rta(b, m) - rm !== x || rta(b, N) - rN !== x) bad(`${m} took ${x}: Ready to assign rose ${rta(b) - r0} this month, ${rta(b, m) - rm} on that page, ${rta(b, N) - rN} next month`);
        if (sh.rta !== r0 || sh.rtaAfter !== rta(b)) bad(`${m} took ${x}: the sheet says Ready to assign becomes ${sh.rtaAfter}, it is ${rta(b)}`);
        if (now - F.payoffSetAside(b, M).total !== x) bad(`${m} took ${x}: set aside now ${now} -> ${F.payoffSetAside(b, M).total}`);
        const c1 = ready(b), said = Object.fromEntries(sh.cards.map(c => [c.id, c]));
        for (const id of Object.keys(c1)) if (said[id] ? said[id].before !== c0[id] || said[id].after !== c1[id] : c0[id] !== c1[id]) bad(`${m} took ${x}: ${id} Ready to pay ${c0[id]} -> ${c1[id]}, not what the sheet said`);
        // Move… out to another category on that page: Ready to assign stays, this month too.
        const mv = assignCat(b, 'fun', x, m);
        if (rta(mv) !== r0 || rta(mv, m) !== rm) bad(`${m} moved ${x} out: Ready to assign changed`);
      }
    }
  }));
  assert.ok(n >= 900 && some >= 150 && part >= 30 && noneLeft >= 10, `enough cases: ${n} pages, ${some} with something to take, ${part} offering less than the page shows, ${noneLeft} with nothing left`);
});

// ---- QA round 3 ------------------------------------------------------------------------------------------
// QA3-A, the mirror image of QA2-A: payoffAssignFor's "deliver exactly" amount is exact as seen from the page it
// is written on only; this month pays all of what is written. So it was wrong on the pages of EARLIER months too
// (Add $35.00 on last month's page wrote $135.00: that page fell $35.00, this month $95.00; v1.75.2 wrote $35.00).
// Decision: the helper, and Add / Fund / Move… in for Card payoff, exist on THIS month's page only
// (payoffFundable = month === now). An earlier month's page does what a later one does (no Add, Fund or Move… in,
// Card payoff not in the other categories' Move sheets, a pointer to this month's page, the Fund write refuses,
// a typed Assigned is literal), with one difference: Fill to targets there still includes Card payoff, written
// literally as v1.75.2 did (never costs this month more than the amount named).
// Also (round 3, low): Move… OUT of Card payoff into a category is offered on this month's page only (on another
// page it could change this month's Ready to assign); elsewhere money leaves it to Ready to assign only (Take back).
test('QA3-A. on an earlier month\'s page nothing is added to Card payoff (Add, Fund, Move… in): the Fund write refuses, a typed Assigned is literal, Fill to targets writes it literally', async () => {
  // Visa Demo was paid $200.00 two months ago, beyond what was set aside.
  const d = withTargets(base({ extraTx: () => pay('visa', 20000, P2 + '-20') }), { gas: 12500 }), row = rowOf(d, 'pay', P1);
  assert.deepEqual([P3, P2, P1, M, N, N2].map(m => F.payoffFundable(m, M)), [false, false, false, true, false, false], 'this month\'s page only');
  // Through v1.75.3 this state showed the defect's numbers: the "deliver exactly" amount for $35.00 on last month's
  // page was $135.00, and this month paid $95.00 of it. Both came from the $200.00 being paid BEFORE that month's
  // roll (paid-before-roll.test.mjs): $100.00 of it paid Groceries' overspending, the roll then counted all $200.00
  // as debt held on the card ($700.00 held on a card owing $600.00), and the $100.00 too much was taken off "in the
  // month looked at" (last month's page: $100.00; this month's, where $60.00 of funded Groceries was eaten first:
  // $40.00, so $135.00 - $40.00 = $95.00). Now that $100.00 counts as paid in the roll's month (two months ago) on
  // every page, an assignment last month isn't matched against it, and the amounts are the ones named.
  assert.equal(F.payoffAssignFor(d, P1, 3500), 3500);
  assert.equal(rta(d) - rta(assignCat(d, 'pay', 13500, P1)), 13500);
  // So it isn't used there: a write is literal (what a typed Assigned does), and costs this month no more than it says.
  assert.equal(F.assignedAfterAdd(d, P1, row, 3500, M), row.assigned + 3500);
  const lit = assignCat(d, 'pay', 3500, P1);
  assert.ok(rta(d) - rta(lit) <= 3500 && rta(d) - rta(lit) >= 0, `a literal $35.00 costs this month ${rta(d) - rta(lit)}`);
  // Fill to targets on that page keeps Card payoff, written literally (as v1.75.2), and never costs this month more than its total.
  const fills = F.fillToTargets(d, P1, M), f = fills.find(z => z.id === 'pay'), total = fills.reduce((t, z) => t + z.add, 0), filled = applyFills(d, fills, P1);
  assert.ok(f && f.add === -row.available && f.assigned === row.assigned + f.add, 'Card payoff is in it, literal');
  assert.ok(fills.length >= 2 && rta(d) - rta(filled) <= total && rta(d) - rta(filled) >= 0, `Fill to targets ${total} costs this month ${rta(d) - rta(filled)}`);
  // The Fund write refuses: nothing is written into Card payoff on an earlier month's page.
  const load = await seed(d), d0 = await load();
  assert.equal(await F.coverFrom(d0, P1, ['pay'], 'rta', 3500, 'Funded'), 0);
  assert.equal(key(await load()), key(d0));
  // This month's page still funds, and costs what it says.
  await F.coverFrom(d0, M, ['pay'], 'rta', 3500, 'Funded');
  const d1 = await load();
  assert.deepEqual([rta(d0) - rta(d1), rowOf(d1, 'pay').available - rowOf(d0, 'pay').available], [3500, 3500]);
});

// Property, pages -3 … +2: every action that is OFFERED and names an amount changes THIS month's Ready to assign
// by exactly that amount.
//   Card payoff: Add / Fund / Move… in and Move… out into a category on this month's page only; Take back (and
//   Move… out to Ready to assign, the same write) on every page. All exact, on every page.
//   Fill to targets: exact on this month's page and later ones. On an earlier page it is the literal write of
//   v1.75.2, Card payoff's line included: that line can cost this month LESS than it names, never more (asserted:
//   a literal Add to Card payoff there, alone or on top of the other fills, costs this month 0 … the amount named).
//   Add on another category (not a Card payoff write; unchanged since v1.75.2): exact on this month's page and
//   later where the category isn't overspent; less, never more, where it is overspent on a card that was paid
//   beyond what was set aside (QA2-A's note).
// PRE-EXISTING, NOT FIXED HERE (same in v1.75.2; found while writing this test): on an EARLIER month's page an Add to
// an ordinary category whose card overspending later rolled to Card payoff can cost this month MORE than the amount
// named (generator seed 139: +$74.67 to Groceries three months back, that page falls $74.67, this month $127.76),
// so a Fill to targets there can too, through those categories. It is payoffHeld's by-month attribution again
// (the cause of fuzz seed 152's Move… out), not a payoff write, so it is counted below (`olderMore`), not asserted.
// KNOWN LOW (round 3, fuzz seed 12, left as it is): with card spending filed directly in Card payoff this month and
// no record of where the category's debt came from, a Fund raises that card's Ready to pay but Take back offers
// $0.00 for it: coverageAll's fromPayoff is 0 in that branch, so payoffSetAside doesn't count it. No money is
// lost (lowering Assigned by hand gives it back); counting it needs a change to coverageAll, not to this screen.
test('QA3. generated budgets, pages three months back to two ahead: every offered action that names an amount changes this month\'s Ready to assign by exactly that amount (earlier pages\' literal Fill and Add: never more)', () => {
  const PAGES = [P3, P2, P1, M, N, N2];
  let n = 0, adds = 0, unseen = 0, takes = 0, outs = 0, fillsEarlier = 0, fillsLess = 0, fillPay = 0, olderMore = 0;
  none(problems(({ d: d0, info }, bad) => {
    if (!info.hasPayoff) return;
    // By seed: money assigned to Card payoff in other months, a negative assignment this month, cash spending filed in it, targets.
    let d = d0; const v = info.seed % 9;
    if (v === 1 || v === 4) d = assignCat(d, 'pay', -(1 + (info.seed * 7919) % 30000));
    if (v === 2 || v === 4 || v === 5) d = assignCat(d, 'pay', 500 + (info.seed * 131) % 40000, N);
    if (v === 3) d = { ...d, txs: [...d.txs, { id: 'cs' + info.seed, account_id: 'chk', amount: -(500 + (info.seed * 17) % 9000), date: M + '-06', category_id: 'pay', payee: 'Demo Shop', created_at: 7e6 }] };
    if (v === 6 || v === 7) d = assignCat(d, 'pay', 1000 + (info.seed * 37) % 30000, P1);
    if (v === 7 || v === 8) d = assignCat(d, 'pay', 1000 + (info.seed * 211) % 30000, P2);
    if (v === 8) d = assignCat(d, 'pay', 800 + (info.seed * 97) % 25000, P3);
    d = withTargets(d, { groc: 20000 + (info.seed * 37) % 30000, fun: 9900, ...(info.seed % 2 ? { pay: 25000 } : {}) });
    const r0 = rta(d);
    const cost = b => r0 - rta(b);
    for (const m of PAGES) {
      n++;
      const row = rowOf(d, 'pay', m), here = m === M, def = row.available < 0 ? -row.available : 0;
      const exact = (b, x, what) => { if (cost(b) !== x) bad(`${m} ${what}: names ${x}, this month's Ready to assign fell ${cost(b)}`); };
      const noMore = (b, x, what) => { const c = cost(b); if (c > x || c < 0) bad(`${m} ${what}: names ${x}, this month's Ready to assign fell ${c}`); return c; };
      if (F.payoffFundable(m, M) !== here) bad(`${m}: payoffFundable`);
      // ---- Card payoff: Add, Fund, Move… in (this month's page only)
      if (here) {
        for (const x of [...new Set([1, 3500, def, Math.ceil(def / 3), def + 2500])].filter(x => x > 0)) {
          adds++;
          const w = F.assignedAfterAdd(d, m, row, x, M), b = assignCat(d, 'pay', w - row.assigned, m);
          exact(b, x, `Add ${x} to Card payoff`);
          if (rowOf(b, 'pay', m).available - row.available !== x) bad(`Add ${x} to Card payoff: Available rose ${rowOf(b, 'pay', m).available - row.available}`);
          const src = B.monthView(d, m).groups.flatMap(g => g.rows).find(r => r.id !== 'pay' && r.available >= x);
          if (src) exact(assignCat(b, src.id, -x, m), 0, `Move ${x} into Card payoff from ${src.id}`);
        }
      } else {
        // Not offered; what the defect would have written is not what a write there is (literal).
        if (F.payoffAssignFor(d, m, 3500) !== 3500) unseen++;
        if (F.assignedAfterAdd(d, m, row, 3500, M) !== row.assigned + 3500) bad(`${m}: assignedAfterAdd is not literal`);
      }
      // ---- Fill to targets
      const fills = F.fillToTargets(d, m, M), tot = fills.reduce((t, z) => t + z.add, 0), fp = fills.find(z => z.id === 'pay');
      if (m > M && fp) bad(`${m}: Fill to targets includes Card payoff on a later page`);
      if (m < M && fp && fp.assigned !== row.assigned + fp.add) bad(`${m}: Fill to targets does not write Card payoff literally`);
      if (m < M && def > 0 && !fp) bad(`${m}: Fill to targets left Card payoff out on an earlier page`);
      if (fills.length) {
        const b = applyFills(d, fills, m);
        if (m >= M) exact(b, tot, 'Fill to targets');
        else {
          fillsEarlier++;
          if (cost(b) < tot) fillsLess++;
          // Card payoff's line: on top of the other fills, and alone, it costs this month no more than it names.
          if (fp) { fillPay++; const rest = applyFills(d, fills.filter(z => z.id !== 'pay'), m), c = cost(b) - cost(rest); if (c > fp.add || c < 0) bad(`${m} Fill to targets: Card payoff's line names ${fp.add}, costs this month ${c}`); noMore(assignCat(d, 'pay', fp.add, m), fp.add, 'a literal Add to Card payoff'); }
        }
      }
      if (!here) noMore(assignCat(d, 'pay', 3500, m), 3500, 'a typed +3500 on Card payoff');
      // ---- Add on another category
      for (const c of ['groc', 'fun', 'gas']) {
        const r = rowOf(d, c, m), x = 100 + (info.seed * 53) % 30000, b = assignCat(d, c, F.assignedAfterAdd(d, m, r, x, M) - r.assigned, m);
        if (m >= M && r.available >= 0) exact(b, x, `Add ${x} to ${c}`); else if (m >= M) noMore(b, x, `Add ${x} to ${c} (overspent)`); else if (cost(b) > x) olderMore++;
      }
      // ---- Card payoff: Take back (every page); Move… out into a category (this month's page only)
      const T = F.payoffTakeable(d, m, M);
      if (!T.here) continue;
      takes++;
      for (const x of [...new Set([1, T.here >> 1, T.here])].filter(x => x > 0)) {
        const sh = F.payoffShift(d, m, -x, M), b = assignCat(d, 'pay', sh.assigned - row.assigned, m);
        if (sh.delta !== -x) { bad(`${m} take back ${x}: ${sh.delta}`); continue; }
        exact(b, -x, `Take back ${x}`);
        if (!here) continue;
        for (const c of ['groc', 'fun', 'gas']) {
          outs++;
          const to = rowOf(d, c, m), mv = assignCat(b, c, x, m);
          exact(mv, 0, `Move ${x} out of Card payoff to ${c}`);
          if (rta(mv, N) !== rta(d, N)) bad(`Move ${x} out to ${c}: next month's Ready to assign changed`);
          if (rowOf(mv, c, m).available - to.available !== x) bad(`Move ${x} out to ${c}: it got ${rowOf(mv, c, m).available - to.available}`);
          if (row.available - rowOf(mv, 'pay', m).available !== x) bad(`Move ${x} out to ${c}: Card payoff lost ${row.available - rowOf(mv, 'pay', m).available}`);
        }
      }
    }
  }));
  assert.ok(n >= 2000 && adds >= 600 && unseen >= 40 && takes >= 150 && outs >= 300 && fillsEarlier >= 400 && fillPay >= 200, `enough cases: ${n} pages, ${adds} adds, ${unseen} pages where the old write would not have been exact, ${takes} pages with a take-back, ${outs} moves out, ${fillsEarlier} fills on earlier pages (${fillPay} with Card payoff, ${fillsLess} costing less than named), ${olderMore} older-page Adds to another category costing more (pre-existing)`);
});

// ---- QA round 4 ------------------------------------------------------------------------------------------
// Round 4 found no regression against v1.75.2 (0793161): over 8,300 generated budgets, pages three months back to
// two ahead, no offered action costs this month more than it names unless v1.75.2's same write does, to the cent.
// What is pinned here: the Fund write off this month's page next to another overspent category (4-A), and two
// lows kept visible as todos (4-B new, function level only; 4-C the same in v1.75.2).
test('QA4-A. off this month\'s page a cover of an overspent category together with Card payoff covers the category in full and leaves Card payoff alone', async () => {
  // Fuel is $40.00 overspent in cash last month; Card payoff holds card debt there too.
  const d = base({ extraTx: () => [tx('chk', -4000, P1 + '-15', 'gas')] });
  assert.equal(rowOf(d, 'gas', P1).available, -4000);
  assert.ok(rowOf(d, 'pay', P1).available < 0);
  const load = await seed(d), d0 = await load();
  const used = await F.coverFrom(d0, P1, ['gas', 'pay'], 'rta', 4000 + 3500, 'Covered');
  const d1 = await load();
  assert.equal(used, 4000, 'only Fuel is covered');
  assert.equal(rowOf(d1, 'gas', P1).available, 0);
  assert.equal(sumAsg(d1, 'pay', P1), sumAsg(d0, 'pay', P1), 'Card payoff is not written on last month\'s page');
  assert.equal(rta(d0, P1) - rta(d1, P1), 4000);
  assert.equal((await store.historyList(10)).length, 1, 'one history entry');
});

// QA4-B (LOW, new in this change, not reachable from any screen today: every Fund button is hidden off this month's
// page). coverWrite skips Card payoff there but still runs the source's bookkeeping with nothing covered: from next
// month's money it rewrites the borrow record (the borrow assignment and borrow:<month>), from a category it rewrites
// that category's assignment unchanged, and both leave an empty "Funded …" entry in History. From Ready to assign
// nothing is written (QA3-A). Owner: android-ui (features.js coverWrite: return before the source writes when nothing was taken).
test('QA4-B. a refused Fund off this month\'s page writes nothing at all, whatever the source', { todo: 'low, function level only: from next month\'s money or from a category the refused Fund still writes the source\'s bookkeeping and an empty History entry' }, async () => {
  const d = base({ extraMonths: [asg('gas', P1, 9000)] });
  for (const src of ['next', 'gas']) {
    const load = await seed(d), d0 = await load();
    assert.equal(await F.coverFrom(d0, P1, ['pay'], src, 3500, 'Funded'), 0);
    assert.equal(key(await load()), key(d0), `from ${src}: nothing written`);
    assert.equal((await store.historyList(10)).length, 0, `from ${src}: no History entry`);
  }
});

// QA4-C (was in v1.75.2 too, not a Card payoff write): on an EARLIER month's page, an Add to an ordinary category, or
// a Move between two ordinary categories, could change THIS month's Ready to assign by another amount than the page
// shows, more included. Two causes in payoffHeld. (1) An old roll was divided between cards again from history on
// every draw, so a past-month edit moved rolled debt from one card to another: generator seed 139, +$74.67 to
// Groceries three months back cost this month $127.76. Fixed: a roll keeps each card's share ('rolledby:<month>',
// roll-split.test.mjs), and the Add half is a real test now. (2) The final cap in payoffHeld ("U": a payment made
// after an unfunded purchase is counted again when its category is funded later, in the month looked at): seed 17,
// Move $278.22 Hobbies → Fuel three months back, that page's Ready to assign stays, this month's falls $96.67. Open.
// Owner: android-ui (budget.js payoffHeld), a model change like QA2-B's.
test('QA4-C (Add). on an earlier month\'s page an Add to an ordinary category costs this month what it names (seed 139)', () => {
  const d139 = cases.find(c => c.info.seed === 139).d, add = assignCat(d139, 'groc', 7467, P3);
  assert.equal(rta(d139, P3) - rta(add, P3), 7467, 'that page');
  assert.equal(rta(d139) - rta(add), 7467, 'this month');
});
test('QA4-C (Move). on an earlier month\'s page a Move between two ordinary categories costs this month nothing (seed 17)', { todo: 'final cap in payoffHeld (U)' }, () => {
  const d17 = cases.find(c => c.info.seed === 17).d, mv = assignCat(assignCat(d17, 'fun', -27822, P3), 'gas', 27822, P3);
  assert.equal(rta(d17, P3) - rta(mv, P3), 0, 'that page');
  assert.equal(rta(d17) - rta(mv), 0, 'this month');
});
