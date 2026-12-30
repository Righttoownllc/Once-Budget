// Payday funding (src/payfund.js): the "Before payday" tile's list and the "a share each paycheck" switch.
// Pure functions over data, the month and "today"; store.js is a stub that records what assign() is given,
// so Fund all can be carried out on a copy of the data and the budget looked at again.
// The fictional budget is the design mockups': Wednesday January 6, 2027, paid twice a month on the 1st and
// 15th (last payday Fri, Jan 1; next Fri, Jan 15), Ready to assign $310.00.
// Run from budget/web:  node --test test/payday-funding.test.mjs
// With PF_BASE=<a copy of the previous release's src/> the generated budgets are also compared with it.
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';

globalThis.__assigns = [];
const stubs = {
  'store.js': `export const liveRows = async () => []; export const put = async () => {}; export const uuid = () => 'id';
    export const assign = async (c, m, a) => { globalThis.__assigns.push([c, m, a]); }; export const beginBatch = l => { globalThis.__batch = l; }; export const endBatch = () => {};
    export const setPref = async () => {}; export const canChangeAll = () => true; export const atomically = async fn => fn();
    export const db = {};`,
  'platform.js': `export const budgetId = () => 'main';`,
};
const hooks = `const stubs = ${JSON.stringify(stubs)};
export async function resolve(spec, ctx, next) {
  const f = spec.split('/').pop();
  if (spec.startsWith('.') && stubs[f] && ctx.parentURL?.includes('/src/')) return { url: 'data:text/javascript,' + encodeURIComponent(stubs[f]), shortCircuit: true };
  return next(spec, ctx);
}`;
register('data:text/javascript,' + encodeURIComponent(hooks));
const B = await import('../src/budget.js');
const F = await import('../src/features.js');
const P = await import('../src/payfund.js');
const { monthView, goalNeed, addDays } = B;
const { payFunding, payShares, payFundPlan, payFundAfter, payFundToast, payFundNote, fundPayday, payAhead } = P;

const $ = c => B.fmt(c);
const T = '2027-01-06', M = '2027-01';
const SEMI = [{ id: 'p', name: '', freq: 'semimonthly', days: [1, 15], weekend: 'before' }];
const CATS = [
  ['rent', 'Rent', 'Bills', 110000], ['elec', 'Electric', 'Bills', 9500], ['net', 'Internet', 'Bills', 6000], ['phone', 'Phone', 'Bills', 5500], ['car', 'Car insurance', 'Bills', 11200],
  ['groc', 'Groceries', 'Everyday', 40000], ['fuel', 'Fuel', 'Everyday', 12000], ['fun', 'Fun money', 'Everyday', 8000], ['misc', 'Misc', 'Everyday', 5000], ['pay', 'Card payoff', 'Cards', 0],
];
const GROUPS = ['Bills', 'Everyday', 'Cards'];
const bill = (id, category_id, amount, next_date, frequency = 'monthly') => ({ id, account_id: 'chk', payee: id, category_id, amount: -amount, next_date, frequency });
const BILLS = [bill('s-rent', 'rent', 110000, '2027-02-01'), bill('s-elec', 'elec', 9500, '2027-01-12'), bill('s-net', 'net', 6000, '2027-01-22'), bill('s-phone', 'phone', 5500, '2027-01-14'), bill('s-car', 'car', 11200, '2027-01-13')];
const ASSIGNED = { rent: 60000, elec: 5000, net: 6000, groc: 20000, fuel: 4000, misc: 5000 };
const EVERYDAY = CATS.slice(5), EV_ASSIGNED = { groc: 20000, fuel: 4000, misc: 5000 };
/** The mockups' budget. o: split (the switch), pay (schedules, null for none), assigned, scheduled, cats, txs, prefs. */
const budget = (o = {}) => ({
  accounts: [{ id: 'chk', name: 'Demo Checking', type: 'checking', on_budget: 1, sort: 0 }, { id: 'visa', name: 'Visa Demo', type: 'credit', on_budget: 1, sort: 1 }, { id: 'loan', name: 'Demo Car Loan', type: 'loan', on_budget: 0, sort: 2 }],
  groups: GROUPS.map((name, i) => ({ id: 'g' + i, name, sort: i })),
  categories: (o.cats || CATS).map(([id, name, g, target, extra], i) => ({ id, group_id: 'g' + GROUPS.indexOf(g), name, sort: i, target, goal_type: 'monthly', note: '', ...(extra || {}) })),
  months: Object.entries(o.assigned || ASSIGNED).map(([category_id, assigned]) => ({ category_id, month: o.month || M, assigned })),
  txs: o.txs || [
    { id: 'in', account_id: 'chk', amount: 131000, date: '2027-01-01', category_id: null, payee: 'Paycheck' },
    { id: 't1', account_id: 'chk', amount: -6138, date: '2027-01-04', category_id: 'groc', payee: 'Green Basket Market' },
    { id: 't2', account_id: 'chk', amount: -2310, date: '2027-01-05', category_id: 'fuel', payee: 'Fuel Stop' },
  ],
  scheduled: o.scheduled || BILLS, rules: [],
  prefs: { payoff_category_id: 'pay', ...(o.pay === null ? {} : { 'pay:schedule': JSON.stringify(o.pay || SEMI) }), ...(o.split ? { 'pay:split': '1' } : {}), ...(o.prefs || {}) },
});
const rowsOf = (d, m = M) => monthView(d, m).groups.flatMap(g => g.rows);
const needs = (d, m = M) => Object.fromEntries(rowsOf(d, m).filter(r => r.id !== d.prefs.payoff_category_id).map(r => [r.id, goalNeed(r, m)]));
const brief = l => l.map(x => `${x.name} ${$(x.amount)}`).join(' | ');
/** `data` after what assign() was given (the recorded writes), as the app's reload would show it. */
const applied = (d, writes) => ({ ...d, months: [...d.months.filter(b => !writes.some(([c, m]) => b.category_id === c && b.month === m)), ...writes.map(([category_id, month, assigned]) => ({ category_id, month, assigned }))] });
const fundAll = async (d, m, t, rows) => { globalThis.__assigns = []; const plan = await fundPayday(d, m, rows || payFunding(d, m, t).now); return { plan, after: applied(d, globalThis.__assigns), writes: globalThis.__assigns.length }; };
/** The identities every screen relies on, for one budget and day. */
function checkPlan(d, m, t, tag = '') {
  const p = payFunding(d, m, t), need = needs(d, m);
  const s = l => l.reduce((x, y) => x + y.amount, 0);
  assert.ok(p.total === s(p.now), tag + 'the tile total is the sum of its rows');
  assert.ok(p.laterTotal === s(p.later), tag + 'the later total is the sum of its rows');
  assert.ok(p.now.every(x => x.amount > 0 && Number.isInteger(x.amount)) && p.later.every(x => x.amount > 0), tag + 'no empty row');
  assert.ok(new Set(p.now.map(x => x.id)).size === p.now.length, tag + 'one row per category');
  assert.ok(p.monthNeed === Object.values(need).reduce((a, b) => a + b, 0), tag + "monthNeed is the Needs view's whole-month total");
  assert.ok(p.beyond === p.now.reduce((a, x) => a + x.beyond, 0) && p.now.every(x => x.toTarget + x.beyond === x.amount && x.toTarget <= x.need));
  if (p.on) {
    const by = {};
    for (const x of p.now) (by[x.id] ||= { now: 0, later: 0, beyond: 0 }).now += x.amount, by[x.id].beyond += x.beyond;
    for (const x of p.later) (by[x.id] ||= { now: 0, later: 0, beyond: 0 }).later += x.amount;
    for (const [id, n] of Object.entries(need)) { const b = by[id] || { now: 0, later: 0, beyond: 0 }; assert.ok(b.now + b.later === n + b.beyond, `${tag}${id}: this check ${b.now} + later ${b.later} = need ${n} + beyond ${b.beyond}`); }
    assert.ok(p.total + p.laterTotal === p.monthNeed + p.beyond, tag + 'this check + later = whole month + bills beyond targets');
    for (const x of p.later) if (x.kind === 'share') assert.ok(x.parts.reduce((a, y) => a + y.amount, 0) === x.amount, tag + x.name + ": a later row's parts add up to it");
    // A target row asks for more than Below target counts only while Assigned is below $0.00.
    const asg = Object.fromEntries(rowsOf(d, m).map(r => [r.id, r.assigned || 0]));
    for (const x of p.now) if (x.kind !== 'bill') assert.ok(x.toTarget <= need[x.id] && (x.beyond === 0 || asg[x.id] < 0), tag + x.name + ': beyond only with a negative Assigned');
    for (const x of p.now) assert.ok(x.beyond >= 0 && x.toTarget >= 0, tag + x.name + ': no negative part');
  } else assert.ok(p.later.length === 0 && p.now.every(x => x.kind === 'bill'), tag + 'switch off: bills only');
  return p;
}

// ---- The mockups' figures ---------------------------------------------------------------------------------
test('the mockup budget: Ready to assign $310.00, whole month $1,072.00 below target', () => {
  const d = budget();
  assert.ok(monthView(d, M).ready_to_assign === 31000);
  const n = needs(d);
  assert.ok([n.rent, n.elec, n.net, n.phone, n.car, n.groc, n.fuel, n.fun, n.misc].join() === '50000,4500,0,5500,11200,20000,8000,8000,0');
  assert.ok(checkPlan(d, M, T).monthNeed === 107200);
});

test('switch off: $212.00 before payday in 3 bills, earliest first; Fund all leaves $98.00; then the tile is quiet', async () => {
  const d = budget();
  const p = checkPlan(d, M, T);
  assert.ok(p.state === 'short' && p.on === false && p.payday.date === '2027-01-15' && p.last.date === '2027-01-01' && p.payday2.date === '2027-02-01');
  assert.ok(brief(p.now) === 'Electric $45.00 | Car insurance $112.00 | Phone $55.00', brief(p.now));
  assert.ok(p.now.map(x => x.due).join() === '2027-01-12,2027-01-13,2027-01-14' && p.total === 21200 && p.billCount === 3);
  // Rent ($500.00 short for its Feb 1 bill) is after payday: not listed, it can wait. Internet has its $60.00.
  assert.ok(p.waits.map(w => `${w.name} ${$(w.amount)} ${w.due}`).join() === 'Rent $500.00 2027-02-01');
  const plan = payFundPlan(p.now, p.rta);
  assert.ok(plan.give === 21200 && plan.left === 0 && plan.after === 9800);
  assert.ok(payFundToast(plan) === 'Funded $212.00 before payday: Electric $45.00, Car insurance $112.00, Phone $55.00', payFundToast(plan));
  const { after, writes } = await fundAll(d, M, T);
  assert.ok(writes === 3 && globalThis.__batch === 'Funded $212.00 before payday');
  assert.ok(monthView(after, M).ready_to_assign === 9800, 'Ready to assign $98.00');
  const q = checkPlan(after, M, T);
  assert.ok(q.state === 'ok' && q.total === 0 && q.now.length === 0);
  // Nothing else moved: every other category's Assigned and Available are as they were.
  const a = rowsOf(d), b = rowsOf(after);
  for (const r of a) { const x = b.find(y => y.id === r.id), give = plan.parts.find(z => z.id === r.id)?.give || 0; assert.ok(x.assigned === r.assigned + give && x.available === r.available + give && x.activity === r.activity, r.name); }
});

test('switch on: $272.00 from this paycheck, $800.00 can wait, together $1,072.00; Fund all leaves $38.00', async () => {
  const d = budget({ split: true });
  const p = checkPlan(d, M, T);
  assert.ok(p.on && p.n === 2 && p.k === 1 && p.paydays.join() === '2027-01-01,2027-01-15');
  assert.ok(brief(p.now) === 'Electric $45.00 | Car insurance $112.00 | Phone $55.00 | Fun money $40.00 | Fuel $20.00', brief(p.now));
  assert.ok(p.total === 27200 && p.laterTotal === 80000 && p.monthNeed === 107200 && p.beyond === 0);
  assert.ok(brief(p.later) === 'Rent $500.00 | Groceries $200.00 | Fuel $60.00 | Fun money $40.00', brief(p.later));
  const fuel = p.now.find(x => x.id === 'fuel');
  assert.ok(fuel.kind === 'share' && fuel.no === 1 && fuel.of === 2 && fuel.asked === 6000 && fuel.have === 4000 && fuel.share === 6000);
  // Groceries has check 1's $200.00 (assigned counts, though $61.38 is spent): nothing now, $200.00 on Jan 15.
  const g = p.later.find(x => x.id === 'groc');
  assert.ok(!p.now.some(x => x.id === 'groc') && g.parts.length === 1 && g.parts[0].date === '2027-01-15' && g.parts[0].no === 2 && g.parts[0].amount === 20000);
  assert.ok(p.later.find(x => x.id === 'rent').nextBill === '2027-02-01');
  assert.ok(p.byId.fuel.now === 2000 && p.byId.fuel.need === 8000 && p.byId.groc.now === 0 && p.byId.groc.need === 20000);
  const { after, plan } = await fundAll(d, M, T);
  assert.ok(plan.give === 27200 && monthView(after, M).ready_to_assign === 3800, 'Ready to assign $38.00');
  const q = checkPlan(after, M, T);
  assert.ok(q.state === 'ok' && q.total === 0 && q.laterTotal === 80000 && q.monthNeed === 80000, 'only what can wait is left');
});

test('the switch changes no figure of the budget: monthView, goalNeed and Fill to targets are the same on and off', () => {
  const a = budget(), b = budget({ split: true });
  const va = monthView(a, M), vb = monthView(b, M);
  assert.ok(va.ready_to_assign === vb.ready_to_assign && va.totals.available === vb.totals.available && va.totals.assigned === vb.totals.assigned);
  assert.ok(JSON.stringify(needs(a)) === JSON.stringify(needs(b)));
  const fa = F.fillToTargets(a, M, M), fb = F.fillToTargets(b, M, M);
  assert.ok(fa.map(f => f.id + f.add + '/' + f.assigned).join() === fb.map(f => f.id + f.add + '/' + f.assigned).join() && fa.reduce((s, f) => s + f.add, 0) === 107200);
});

// ---- Shares --------------------------------------------------------------------------------------------
test('shares are equal to the cent, the cents that do not divide on the earliest checks', () => {
  assert.ok(payShares(40000, 3).join() === '13334,13333,13333');
  assert.ok(payShares(40000, 2).join() === '20000,20000' && payShares(8000, 3).join() === '2667,2667,2666' && payShares(12000, 3).join() === '4000,4000,4000');
  assert.ok(payShares(100, 7).join() === '15,15,14,14,14,14,14' && payShares(5, 1).join() === '5' && payShares(5, 0).length === 0);
  for (const [t, n] of [[1, 5], [99999, 5], [8000, 4], [12345, 6]]) { const s = payShares(t, n); assert.ok(s.reduce((a, b) => a + b, 0) === t && s[0] - s[n - 1] <= 1 && s.every((x, i) => !i || x <= s[i - 1])); }
});

test('three paydays (every other Friday: Jan 1, 15, 29): thirds, and what each later check brings', () => {
  const pay = [{ id: 'p', name: '', freq: 'biweekly', start: '2027-01-01', weekend: 'before' }];
  const d = budget({ split: true, pay, scheduled: [], cats: EVERYDAY, assigned: EV_ASSIGNED });   // the everyday categories only
  const p = checkPlan(d, M, T);
  assert.ok(p.n === 3 && p.k === 1 && p.paydays.join() === '2027-01-01,2027-01-15,2027-01-29');
  const fun = p.now.find(x => x.id === 'fun');
  assert.ok(fun.amount === 2667 && fun.asked === 2667, 'Fun money: $26.67 this check');
  assert.ok(!p.now.some(x => x.id === 'groc' || x.id === 'fuel'), 'Groceries ($200.00 of $133.34) and Fuel ($40.00 of $40.00) have this check');
  const parts = id => p.later.find(x => x.id === id).parts.map(y => `${y.date.slice(5)} ${$(y.amount)}`).join(' · ');
  assert.ok(parts('groc') === '01-15 $66.67 · 01-29 $133.33', parts('groc'));
  assert.ok(parts('fuel') === '01-15 $40.00 · 01-29 $40.00' && parts('fun') === '01-15 $26.67 · 01-29 $26.66', parts('fun'));
  // The Jan 15 check: $133.34 in all; the Jan 29 check: $199.99.
  const on = dt => p.later.flatMap(x => x.parts).filter(y => y.date === dt).reduce((a, y) => a + y.amount, 0);
  assert.ok(on('2027-01-15') === 13334 && on('2027-01-29') === 19999);
  // On the second payday the second third is asked: Groceries $66.67, Fuel $40.00, Fun money $53.34.
  const p2 = checkPlan(d, M, '2027-01-15');
  assert.ok(p2.k === 2 && brief(p2.now.filter(x => x.kind === 'share')) === 'Groceries $66.67 | Fun money $53.34 | Fuel $40.00', brief(p2.now));
});

test('a weekly and a monthly paycheck: every payday counts once (two on one day are one payday), 5 in January', () => {
  const pay = [{ id: 'a', name: 'Paycheck', freq: 'monthly', start: '2027-01-01', weekend: 'before' }, { id: 'b', name: 'Side job', freq: 'weekly', start: '2027-01-01', weekend: 'same' }];
  const d = budget({ split: true, pay, scheduled: [], cats: EVERYDAY, assigned: EV_ASSIGNED });
  const p = checkPlan(d, M, T);
  assert.ok(p.n === 5 && p.k === 1 && p.schedules === 2 && p.paydays.join() === '2027-01-01,2027-01-08,2027-01-15,2027-01-22,2027-01-29');
  assert.ok(p.payday.date === '2027-01-08');
  assert.ok(brief(p.now) === 'Fun money $16.00', brief(p.now));   // $80.00 / 5
  assert.ok(p.later.find(x => x.id === 'groc').parts.map(y => y.amount).join() === '4000,8000,8000', 'Groceries: funded through Jan 8, $40.00 toward Jan 15');
});

test('before the month\'s first payday the first share is already asked for (k is at least 1)', () => {
  const pay = [{ id: 'p', name: '', freq: 'biweekly', start: '2026-12-25', weekend: 'before' }];   // Dec 25, Jan 8, Jan 22
  const d = budget({ split: true, pay, scheduled: [], assigned: {} });
  const p = checkPlan(d, M, T);
  assert.ok(p.paydays.join() === '2027-01-08,2027-01-22' && p.n === 2 && p.k === 1 && p.last.date === '2026-12-25' && p.payday.date === '2027-01-08');
  assert.ok(p.now.find(x => x.id === 'groc').amount === 20000, 'half of Groceries now');
  // On Jan 8 it is still check 1: the first payday asks for nothing new.
  assert.ok(checkPlan(d, M, '2027-01-08').k === 1 && checkPlan(d, M, '2027-01-22').k === 2);
  // The later half is not "the next paycheck's" (that one is Jan 8): it is check 2, on Jan 22.
  assert.ok(p.later.find(x => x.id === 'groc').parts[0].date === '2027-01-22');
});

test('one payday in the month, or none: targets ask for the whole month, as with the switch off', () => {
  const one = budget({ split: true, pay: [{ id: 'p', name: '', freq: 'monthly', start: '2027-01-15', weekend: 'same' }], scheduled: [] });
  let p = checkPlan(one, M, T);
  assert.ok(p.n === 1 && p.k === 1 && p.on && p.now.every(x => x.kind === 'whole') && p.total === p.monthNeed && p.laterTotal === 0);
  const none = budget({ split: true, pay: [{ id: 'p', name: '', freq: 'monthly', start: '2027-02-05', weekend: 'same' }], scheduled: [] });
  p = checkPlan(none, M, T);
  assert.ok(p.n === 0 && p.k === 0 && p.payday.date === '2027-02-05' && p.last === null && p.now.every(x => x.kind === 'whole') && p.total === p.monthNeed);
});

test('a save-by-date goal and the card payoff category are never split; a bill category is never split', () => {
  const cats = [...CATS.slice(0, 9), ['trip', 'Trip', 'Everyday', 60000, { goal_type: 'by_date', goal_date: '2027-06-30' }], ['pay', 'Card payoff', 'Cards', 30000]];
  const d = budget({ split: true, cats });
  const p = checkPlan(d, M, T);
  const trip = p.now.find(x => x.id === 'trip');
  assert.ok(trip.kind === 'goal' && trip.amount === 10000 && trip.amount === needs(d).trip, "the goal's month, as goalNeed has it");
  assert.ok(![...p.now, ...p.later].some(x => x.id === 'pay'), 'the payoff category is in neither list');
  // Rent (a bill on Feb 1, after payday): nothing now, all $500.00 later, not a half.
  assert.ok(!p.now.some(x => x.id === 'rent') && p.later.find(x => x.id === 'rent').amount === 50000 && p.byId.rent.kind === 'bill');
});

// ---- Bills ---------------------------------------------------------------------------------------------
test('a bill due on payday itself counts as before payday; the day after does not', () => {
  const on = budget({ scheduled: [bill('s', 'phone', 5500, '2027-01-15')] });
  let p = checkPlan(on, M, T);
  assert.ok(brief(p.now) === 'Phone $55.00' && p.now[0].due === '2027-01-15');
  p = checkPlan(budget({ scheduled: [bill('s', 'phone', 5500, '2027-01-16')] }), M, T);
  assert.ok(p.state === 'ok' && p.now.length === 0 && p.waits.map(w => w.name + w.amount).join() === 'Phone5500');
});

test('on a payday, the paycheck has arrived: the window runs to the payday after it', () => {
  const p = checkPlan(budget(), M, '2027-01-15');
  assert.ok(p.payday.date === '2027-02-01' && p.last.date === '2027-01-15' && p.k === 2);
  // Internet (Jan 22) is funded; Rent's Feb 1 bill is now before payday, $500.00 short. Electric, Car insurance and Phone are
  // overdue: they count as due today (as the forecast has them), largest first.
  assert.ok(brief(p.now) === 'Car insurance $112.00 | Phone $55.00 | Electric $45.00 | Rent $500.00', brief(p.now));
  assert.ok(p.now.map(x => `${x.due}/${x.dueWas}/${x.bills[0].was || ''}`).join() === '2027-01-15/2027-01-13/2027-01-13,2027-01-15/2027-01-14/2027-01-14,2027-01-15/2027-01-12/2027-01-12,2027-02-01/null/', 'an overdue bill keeps the date it was due');
  assert.ok(P.payBillDates(p.now[0].bills) === 'overdue since Wed, Jan 13' && P.payBillDates(p.now[3].bills) === 'Mon, Feb 1' && P.payBillDates([...p.now[0].bills, ...p.now[3].bills]) === 'overdue since Wed, Jan 13, and Mon, Feb 1');
});

test('two bills from one category before payday are added up; the row is dated by the first one it cannot pay', () => {
  const d = budget({ scheduled: [bill('a', 'phone', 5500, '2027-01-08'), bill('b', 'phone', 2000, '2027-01-14'), bill('c', 'elec', 9500, '2027-01-12')], assigned: { ...ASSIGNED, phone: 6000 } });
  const p = checkPlan(d, M, T);
  const ph = p.now.find(x => x.id === 'phone');
  assert.ok(ph.billTotal === 7500 && ph.bills.length === 2 && ph.amount === 1500 && ph.due === '2027-01-14' && ph.billsShort === 1, 'Phone: $75.00 of bills, $60.00 there, $15.00 short for the Jan 14 one');
  assert.ok(brief(p.now) === 'Electric $45.00 | Phone $15.00', 'in due-date order of what is short');
  // A weekly bill: Jan 8 and Jan 15 (payday) are both in the window.
  const w = checkPlan(budget({ scheduled: [bill('w', 'misc', 3000, '2027-01-08', 'weekly')] }), M, T);
  assert.ok(w.now[0].billTotal === 6000 && w.now[0].amount === 1000 && w.now[0].bills.map(b => b.date).join() === '2027-01-08,2027-01-15');
});

test('a bill already paid is not counted: posting moves its schedule on', () => {
  // Electric's Jan 12 bill was posted early (Jan 5): a $95.00 transaction, and the schedule now points at Feb 12.
  const paid = budget({ assigned: { ...ASSIGNED, elec: 9500 }, scheduled: [...BILLS.filter(b => b.id !== 's-elec'), bill('s-elec', 'elec', 9500, '2027-02-12')],
    txs: [...budget().txs, { id: 'sch-s-elec-2027-01-12', account_id: 'chk', amount: -9500, date: '2027-01-05', category_id: 'elec', payee: 'Electric' }] });
  const p = checkPlan(paid, M, T);
  assert.ok(!p.now.some(x => x.id === 'elec') && brief(p.now) === 'Car insurance $112.00 | Phone $55.00', brief(p.now));
  // Not posted, the same category ($95.00 assigned and spent on something else) is $95.00 short.
  const unpaid = budget({ assigned: { ...ASSIGNED, elec: 9500 }, txs: [...budget().txs, { id: 'x', account_id: 'chk', amount: -9500, date: '2027-01-05', category_id: 'elec', payee: 'Power Co' }] });
  assert.ok(checkPlan(unpaid, M, T).now.find(x => x.id === 'elec').amount === 9500);
});

test('card payments and transfers without a category, and income, are not bills; a bill with no category is counted apart, not checked', () => {
  const d = budget({ scheduled: [
    { id: 'x1', account_id: 'chk', transfer_to: 'visa', payee: 'Transfer', category_id: null, amount: -20000, next_date: '2027-01-10', frequency: 'monthly' },
    { id: 'x3', account_id: 'chk', payee: 'Paycheck', category_id: 'misc', amount: 150000, next_date: '2027-01-08', frequency: 'biweekly' },
    { id: 'x4', account_id: 'chk', payee: 'Gym', category_id: null, amount: -3000, next_date: '2027-01-09', frequency: 'weekly' },
    { id: 'x5', account_id: 'chk', payee: 'Old club', category_id: 'gone', amount: -1000, next_date: '2027-01-16', frequency: 'monthly' },
    { id: 'x6', account_id: 'chk', payee: 'Card fee', category_id: 'pay', amount: -9900, next_date: '2027-01-07', frequency: 'monthly' },
  ] });
  const p = checkPlan(d, M, T);
  assert.ok(p.state === 'ok' && p.billCount === 0 && p.now.length === 0);
  // Gym on Jan 9 only (Jan 16 is after payday): $30.00. The payoff category's bill is named apart.
  assert.ok(p.unchecked.nocat.n === 1 && p.unchecked.nocat.total === 3000 && p.unchecked.payoff.n === 1 && p.unchecked.payoff.total === 9900 && p.unchecked.payoff.name === 'Card payoff');
  const none = checkPlan(budget(), M, T).unchecked;
  assert.ok(none.nocat.n === 0 && none.nocat.total === 0 && none.payoff.n === 0);
});

test('B1: a scheduled loan payment paid from a category is a bill (as the cover-from-cash flow has it); its category is not split', async () => {
  // Car loan $300.00 due Jan 10 (a transfer to the loan account, saved with its category, which holds $0.00);
  // Gym $42.00 due Jan 9 with no category; Electric $95.00 due Jan 12, funded. Today Jan 6, payday Jan 15.
  const cats = [...CATS.slice(0, 9), ['carloan', 'Car loan', 'Bills', 30000], CATS[9]];
  const scheduled = [
    { id: 's-loan', account_id: 'chk', transfer_to: 'loan', payee: 'Transfer', category_id: 'carloan', amount: -30000, next_date: '2027-01-10', frequency: 'monthly' },
    { id: 's-gym', account_id: 'chk', payee: 'Gym', category_id: null, amount: -4200, next_date: '2027-01-09', frequency: 'monthly' },
    bill('s-elec', 'elec', 9500, '2027-01-12'),
  ];
  for (const split of [false, true]) {
    const d = budget({ split, cats, scheduled, assigned: { ...ASSIGNED, elec: 9500, rent: 50000 } });   // Ready to assign $365.00
    const p = checkPlan(d, M, T);
    const loan = p.now.find(x => x.id === 'carloan');
    assert.ok(p.state === 'short' && loan && loan.kind === 'bill' && loan.amount === 30000 && loan.due === '2027-01-10' && p.billCount === 2, brief(p.now));
    assert.ok(p.now.filter(x => x.kind === 'bill').length === 1 && p.unchecked.nocat.n === 1 && p.unchecked.nocat.total === 4200);
    if (split) assert.ok(p.byId.carloan.kind === 'bill' && !p.later.some(x => x.id === 'carloan' && x.kind === 'share'), 'a bill category: in full, not a share');
    // The cover-from-cash flow calls the same things bills: every dated item it keeps money for by payday is in this window.
    const src = F.coverSources(d, M, monthView(d, M), { t0: T });
    assert.ok(src.payday.date === p.payday.date);
    for (const it of src.items.filter(x => x.kind === 'bill' && x.due <= p.payday.date)) assert.ok((p.window[it.id] || []).some(b => b.sid === it.sid && b.date === it.due && b.amount === it.bill), it.name + ' is a bill on both screens');
    const { after } = await fundAll(d, M, T, [loan]);
    const q = checkPlan(after, M, T);
    assert.ok(!q.now.some(x => x.id === 'carloan') && q.billCount === 2 && q.unchecked.nocat.n === 1, `funded: gone, and the Gym bill is still named as not checked (${brief(q.now)} / ${q.billCount} / ${q.unchecked.nocat.n})`);
    const src2 = F.coverSources(after, M, monthView(after, M), { t0: T });
    assert.ok(src2.before.some(x => x.id === 'carloan' && x.kind === 'bill' && x.amount === 30000 && x.due === '2027-01-10'), 'cover-from-cash keeps the $300.00 for the loan payment, before payday');
  }
});

test('an overspent category with a bill needs its bill and its overspending; after Fund it holds the bill', async () => {
  const d = budget({ txs: [...budget().txs, { id: 'o', account_id: 'chk', amount: -7000, date: '2027-01-03', category_id: 'elec', payee: 'Power Co' }] });   // Electric: $50.00 assigned, $70.00 spent
  const p = checkPlan(d, M, T);
  const e = p.now.find(x => x.id === 'elec');
  assert.ok(e.available === -2000 && e.amount === 11500, 'Electric: -$20.00, a $95.00 bill: $115.00');
  const { after } = await fundAll(d, M, T, [e]);
  assert.ok(rowsOf(after).find(r => r.id === 'elec').available === 9500 && !checkPlan(after, M, T).now.some(x => x.id === 'elec'));
});

// ---- Where "this check + later" is more than the month's Below target ---------------------------------
test('a bill bigger than what its target still asks for: the difference is shown apart (beyond), so the sum still holds', () => {
  // Phone has a $55.00 bill and NO target: Below target does not count it. Electric: target met ($95.00
  // assigned) but $95.00 was spent on something else, so its bill is $95.00 short while goalNeed is $0.00.
  const cats = CATS.map(c => (c[0] === 'phone' ? [c[0], c[1], c[2], 0] : c));
  const d = budget({ split: true, cats, assigned: { ...ASSIGNED, elec: 9500 }, txs: [...budget().txs, { id: 'x', account_id: 'chk', amount: -9500, date: '2027-01-05', category_id: 'elec', payee: 'Power Co' }] });
  const p = checkPlan(d, M, T);
  assert.ok(needs(d).phone === 0 && needs(d).elec === 0);
  assert.ok(p.now.find(x => x.id === 'phone').beyond === 5500 && p.now.find(x => x.id === 'elec').beyond === 9500 && p.beyond === 15000);
  // $322.00 now ($95.00 + $112.00 + $55.00 + $40.00 + $20.00) + $800.00 later = $972.00 below target + $150.00 beyond.
  assert.ok(p.total === 32200 && p.laterTotal === 80000 && p.monthNeed === 97200 && p.total + p.laterTotal === p.monthNeed + p.beyond);
});

// ---- Not enough in Ready to assign ---------------------------------------------------------------------
test('not enough in Ready to assign: funded in due-date order as far as it goes, said exactly, never below $0.00', async () => {
  // $160.00 less income: Ready to assign $150.00 for $212.00 of bills.
  const d = budget({ txs: [{ id: 'in', account_id: 'chk', amount: 115000, date: '2027-01-01', category_id: null, payee: 'Paycheck' }, ...budget().txs.slice(1)] });
  assert.ok(monthView(d, M).ready_to_assign === 15000);
  const p = checkPlan(d, M, T), plan = payFundPlan(p.now, p.rta);
  assert.ok(plan.parts.map(x => `${x.name} ${x.give}/${x.left}`).join() === 'Electric 4500/0,Car insurance 10500/700,Phone 0/5500');
  assert.ok(plan.give === 15000 && plan.left === 6200 && plan.after === 0);
  assert.ok(payFundNote(plan) === 'Ready to assign has $150.00, $62.00 less than these need. It funds, in this order: Electric $45.00, Car insurance $105.00 of $112.00. Not funded: Car insurance $7.00, Phone $55.00.', payFundNote(plan));
  assert.ok(payFundToast(plan) === 'Funded $150.00 of $212.00: Electric $45.00, Car insurance $105.00 of $112.00. Not funded: Car insurance $7.00, Phone $55.00', payFundToast(plan));
  const { after, writes } = await fundAll(d, M, T);
  assert.ok(writes === 2 && monthView(after, M).ready_to_assign === 0);
  assert.ok(brief(checkPlan(after, M, T).now) === 'Car insurance $7.00 | Phone $55.00', 'the tile then shows exactly what was not funded');
  // Nothing, or less than nothing, in Ready to assign: nothing is written.
  const broke = budget({ txs: [{ id: 'in', account_id: 'chk', amount: 99000, date: '2027-01-01', category_id: null, payee: 'Paycheck' }, ...budget().txs.slice(1)] });
  assert.ok(monthView(broke, M).ready_to_assign === -1000);
  const r = await fundAll(broke, M, T);
  assert.ok(r.writes === 0 && r.plan.give === 0 && r.plan.after === -1000 && payFundToast(r.plan) === 'Nothing funded: Ready to assign has no money');
});

// ---- No schedule, other months, no payday ---------------------------------------------------------------
test('no pay schedule: nothing is guessed, switch or not; other months say nothing about paychecks', () => {
  for (const split of [false, true]) {
    const p = checkPlan(budget({ pay: null, split }), M, T);
    assert.ok(p.state === 'noschedule' && p.on === false && p.now.length === 0 && p.total === 0 && p.payday === null && Object.keys(p.byId).length === 0);
    for (const m of ['2026-12', '2027-02']) { const o = checkPlan(budget({ split }), m, T); assert.ok(o.state === 'hidden' && o.on === false && o.now.length === 0 && Object.keys(o.byId).length === 0); }
  }
  assert.ok(payAhead(budget({ pay: null, split: true }), M, T) === null);
});

test('a schedule with no payday in the next two months says so, and nothing is split', () => {
  const p = checkPlan(budget({ split: true, pay: [{ id: 'p', name: '', freq: 'monthly', start: '2027-06-15', weekend: 'same' }] }), M, T);
  assert.ok(p.state === 'nopayday' && p.on === false && p.payday === null && p.now.length === 0);
});

// ---- You're ahead ----------------------------------------------------------------------------------------
test('"You\'re ahead": every target funded with a payday of the month still to come; offered until answered', () => {
  const full = Object.fromEntries(CATS.filter(c => c[3]).map(c => [c[0], c[3]]));
  const d = budget({ split: true, assigned: full, txs: [{ id: 'in', account_id: 'chk', amount: 207200, date: '2027-01-01', category_id: null, payee: 'Paycheck' }] });
  const a = payAhead(d, M, T);
  assert.ok(a && a.payday.date === '2027-01-15' && a.next === '2027-02', 'offered');
  // February's targets: everything but what carries over. Bills hold their money ($1,422.00) and so do the others: nothing is spent.
  assert.ok(a.nextNeed === Object.values(needs(d, '2027-02')).reduce((x, y) => x + y, 0));
  assert.ok(payAhead({ ...d, prefs: { ...d.prefs, 'pay:ahead': '1' } }, M, T) === null, 'once answered, not again');
  assert.ok(payAhead({ ...d, prefs: { ...d.prefs, 'pay:split': '0' } }, M, T) === null, 'not with the switch off');
  assert.ok(payAhead(d, M, '2027-01-15') === null, 'not once the last payday of the month has come');
  assert.ok(payAhead(budget({ split: true }), M, T) === null, 'not while something is below target');
});

test('B3: "You\'re ahead" is not offered while a category is overspent, Ready to assign is below $0.00, or anything is short', async () => {
  const full = Object.fromEntries(CATS.filter(c => c[3]).map(c => [c[0], c[3]]));
  const income = { id: 'in', account_id: 'chk', amount: 207200, date: '2027-01-01', category_id: null, payee: 'Paycheck' };
  const ok = budget({ split: true, assigned: full, txs: [income] });
  assert.ok(payAhead(ok, M, T), 'the plain case is offered');
  // Repro A: every target assigned, Groceries ($400.00) overspent by $599.00.
  const a = budget({ split: true, assigned: full, txs: [income, { id: 'big', account_id: 'chk', amount: -99900, date: '2027-01-05', category_id: 'groc', payee: 'Green Basket Market' }] });
  assert.ok(rowsOf(a).find(r => r.id === 'groc').available === -59900 && payFunding(a, M, T).monthNeed === 0 && payFunding(a, M, T).total === 0, 'targets count as funded and nothing is listed');
  assert.ok(payAhead(a, M, T) === null, 'not ahead: Groceries is overspent by $599.00');
  // Repro B: every target assigned with $795.00 less income than that: Ready to assign -$795.00.
  const b = budget({ split: true, assigned: full, txs: [{ ...income, amount: 207200 - 79500 }] });
  assert.ok(monthView(b, M).ready_to_assign === -79500 && payFunding(b, M, T).monthNeed === 0);
  assert.ok(payAhead(b, M, T) === null, 'not ahead: Ready to assign is -$795.00');
  // Card debt still to fund (the payoff category below $0.00) is not ahead either.
  const c = budget({ split: true, assigned: full, txs: [income, { id: 'cc', account_id: 'visa', amount: -5000, date: '2027-01-05', category_id: 'pay', payee: 'Starting balance' }] });
  assert.ok(rowsOf(c).find(r => r.id === 'pay').available < 0 && payAhead(c, M, T) === null);
  // A bill with no target, due after payday and before the one after, that its category can't pay ("Not listed: ... can wait").
  const cats = [...CATS.slice(0, 9), ['club', 'Club', 'Bills', 0], CATS[9]];
  const w = budget({ split: true, cats, assigned: full, txs: [income], scheduled: [...BILLS, bill('s-club', 'club', 4000, '2027-01-20')] });
  assert.ok(payFunding(w, M, T).waits.length === 1 && payFunding(w, M, T).total === 0 && payAhead(w, M, T) === null, 'not ahead: a bill by Jan 20 is still short');
  // This paycheck's shares funded, the later ones not: nothing is listed now, but the month is not funded.
  const later = budget({ split: true, scheduled: [], cats: EVERYDAY, assigned: { groc: 20000, fuel: 6000, fun: 4000, misc: 5000 }, txs: [income] });
  const p = checkPlan(later, M, T);
  assert.ok(p.total === 0 && p.laterTotal === 20000 + 6000 + 4000 && payAhead(later, M, T) === null, 'not ahead while later shares are unfunded: ' + brief(p.later));
});

// ---- M1: Assigned below $0.00 ---------------------------------------------------------------------------
const setAssigned = (d, id, a, m = M) => ({ ...d, months: [...d.months.filter(b => !(b.category_id === id && b.month === m)), { category_id: id, month: m, assigned: a }] });
const rowNow = (d, id, t = T) => payFunding(d, M, t).now.find(x => x.id === id) || null;
/** Fund one row as its button does; the data after. */
const fundRow = async (d, x) => (await fundAll(d, M, T, [x])).after;

test('M1: a share with Assigned and Available below $0.00 asks for what one Fund has to add; after it the row is gone and "later" has not moved', async () => {
  // Fun money: $80.00 a month, two paydays, share 1 = $40.00. Assigned -$50.00 and $30.00 spent: Available -$80.00.
  let d = budget({ split: true, scheduled: [], cats: EVERYDAY, assigned: { ...EV_ASSIGNED, fun: -5000 }, txs: [...budget().txs, { id: 'f', account_id: 'chk', amount: -3000, date: '2027-01-05', category_id: 'fun', payee: 'Cinema' }] });
  const r = rowsOf(d).find(x => x.id === 'fun');
  assert.ok(r.assigned === -5000 && r.available === -8000 && goalNeed(r, M) === 8000);
  const p = checkPlan(d, M, T), x = p.now.find(y => y.id === 'fun');
  // $40.00 would leave Assigned at -$10.00 and the share unfunded: it takes $90.00, $50.00 of it because Assigned is -$50.00.
  assert.ok(x.kind === 'share' && x.asked === 4000 && x.have === 0 && x.amount === 9000 && x.toTarget === 4000 && x.beyond === 5000, `${x.amount}/${x.toTarget}/${x.beyond}`);
  assert.ok(p.later.find(y => y.id === 'fun').amount === 4000 && p.byId.fun.now === 9000 && p.byId.fun.later === 4000);
  assert.ok(p.total + p.laterTotal === p.monthNeed + p.beyond && p.beyond === 5000);
  const after = await fundRow(d, x);
  const q = checkPlan(after, M, T);
  assert.ok(!q.now.some(y => y.id === 'fun') && q.total === p.total - 9000 && q.laterTotal === p.laterTotal && q.later.find(y => y.id === 'fun').amount === 4000, 'one Fund: gone, later as it was');
  assert.ok(rowsOf(after).find(y => y.id === 'fun').assigned === 4000);
  // One cent less leaves one cent asked: the amount is the smallest that does it.
  assert.ok(rowNow(setAssigned(d, 'fun', -5000 + 8999), 'fun').amount === 1);
  // Assigned -$80.00, Available -$50.00 ($30.00 carried in): the larger of the two comes up to the share. $90.00 again.
  d = budget({ split: true, scheduled: [], cats: EVERYDAY, assigned: { ...EV_ASSIGNED, fun: -8000 }, txs: [...budget().txs, { id: 'r', account_id: 'chk', amount: 3000, date: '2027-01-05', category_id: 'fun', payee: 'Cinema refund' }] });
  const y = checkPlan(d, M, T).now.find(z => z.id === 'fun');
  assert.ok(rowsOf(d).find(z => z.id === 'fun').available === -5000 && y.amount === 9000 && y.beyond === 5000);
  assert.ok(rowNow(await fundRow(d, y), 'fun') === null);
  // Assigned below $0.00 but Available not: goalNeed's figure does it, nothing extra.
  d = budget({ split: true, scheduled: [], cats: EVERYDAY, assigned: { ...EV_ASSIGNED, fun: -1000 }, txs: [...budget().txs, { id: 'r', account_id: 'chk', amount: 2500, date: '2027-01-05', category_id: 'fun', payee: 'Cinema refund' }] });
  const z = checkPlan(d, M, T).now.find(w => w.id === 'fun');
  assert.ok(z.have === 1500 && z.amount === 2500 && z.beyond === 0 && rowNow(await fundRow(d, z), 'fun') === null);
});

test('M1: a whole-month target and a save-by-date goal with Assigned below $0.00: one Fund, and the row is gone', async () => {
  const one = [{ id: 'p', name: '', freq: 'monthly', start: '2027-01-15', weekend: 'same' }];   // one payday: targets ask for the whole month
  const cats = [...EVERYDAY.slice(0, 4), ['trip', 'Trip', 'Everyday', 60000, { goal_type: 'by_date', goal_date: '2027-06-30' }], EVERYDAY[4]];
  const d = budget({ split: true, pay: one, scheduled: [], cats, assigned: { fun: -5000, trip: -5000 }, txs: [budget().txs[0]] });
  const p = checkPlan(d, M, T);
  const fun = p.now.find(x => x.id === 'fun'), trip = p.now.find(x => x.id === 'trip');
  // Fun money: target $80.00, Assigned and Available -$50.00: $130.00, of which Below target counts $80.00.
  assert.ok(fun.kind === 'whole' && fun.amount === 13000 && fun.toTarget === 8000 && fun.beyond === 5000);
  // Trip: $600.00 by June (6 months). goalNeed says $108.34 (a sixth of $650.00); assigning that leaves $41.66 asked.
  // $150.00 does it: Assigned $100.00, a sixth of the $600.00 then missing.
  assert.ok(needs(d).trip === 10834 && trip.kind === 'goal' && trip.amount === 15000 && trip.toTarget === 10834 && trip.beyond === 4166, `${trip.amount}/${trip.toTarget}`);
  assert.ok(needs(setAssigned(d, 'trip', -5000 + 10834)).trip === 4166, 'what the old amount left');
  for (const x of [fun, trip]) {
    const after = await fundRow(d, x);
    assert.ok(rowNow(after, x.id) === null && needs(after)[x.id] === 0, x.name + ' gone after one Fund');
    assert.ok(rowNow(setAssigned(d, x.id, -5000 + x.amount - 1), x.id).amount === 1, x.name + ': one cent less leaves one cent');
  }
  const { after, plan } = await fundAll(d, M, T);
  assert.ok(plan.left === 0 && checkPlan(after, M, T).state === 'ok', 'Fund all: the tile is quiet');
});

test('M1: a bill in a category with Assigned and Available below $0.00: what its target still asks for afterwards is "later" before and after', async () => {
  // Car insurance: target $150.00, a $112.00 bill on Jan 13, Assigned and Available -$20.00. The bill takes $132.00;
  // then Assigned is $112.00 and the target asks for $38.00 more: that is what waits, now and after funding.
  const cats = CATS.map(c => (c[0] === 'car' ? [c[0], c[1], c[2], 15000] : c));
  const d = budget({ split: true, cats, assigned: { ...ASSIGNED, car: -2000 } });
  const p = checkPlan(d, M, T), x = p.now.find(y => y.id === 'car');
  assert.ok(x.amount === 13200 && x.toTarget === 11200 && x.beyond === 2000 && p.later.find(y => y.id === 'car').amount === 3800, `${x.amount}/${x.toTarget}/${x.beyond}`);
  const { after, plan } = await fundAll(d, M, T, [x]);
  const q = checkPlan(after, M, T);
  assert.ok(plan.left === 0 && !q.now.some(y => y.id === 'car') && q.later.find(y => y.id === 'car').amount === 3800 && q.laterTotal === p.laterTotal);
});

// ---- M2 / M3: which share, which payday ------------------------------------------------------------------
test('M2: before the month\'s first payday share 1 is asked early; from that payday on the share belongs to a payday of the month', () => {
  const pay = [{ id: 'p', name: '', freq: 'biweekly', start: '2026-12-25', weekend: 'before' }];   // Dec 25, Jan 8, Jan 22
  const d = budget({ split: true, pay, scheduled: [], assigned: {} });
  const at = t => checkPlan(d, M, t);
  let p = at('2027-01-03');
  assert.ok(p.k === 1 && p.early === true && p.shareDay === '2027-01-08' && p.last.date === '2026-12-25' && p.payday.date === '2027-01-08' && p.isPayday === false);
  assert.ok(p.later.find(x => x.id === 'groc').parts.map(y => `${y.no}:${y.date}`).join() === '2:2027-01-22');
  p = at('2027-01-08');
  assert.ok(p.k === 1 && p.early === false && p.shareDay === '2027-01-08' && p.last.date === '2027-01-08' && p.isPayday === true && p.payday.date === '2027-01-22');
  p = at('2027-01-10');
  assert.ok(p.k === 1 && p.early === false && p.shareDay === '2027-01-08' && p.isPayday === false);
  p = at('2027-01-22');
  assert.ok(p.k === 2 && p.early === false && p.shareDay === '2027-01-22' && p.isPayday === true && p.payday.date === '2027-02-05' && p.later.length === 0);
});

test('M3: on a payday the window runs to the payday after it, and the plan says that today is one', () => {
  const p = checkPlan(budget({ split: true }), M, '2027-01-15');
  assert.ok(p.isPayday === true && p.last.date === '2027-01-15' && p.payday.date === '2027-02-01' && p.k === 2 && p.shareDay === '2027-01-15' && p.early === false);
  assert.ok(F.nextPayday(budget(), '2027-01-15').date === '2027-01-15', 'the cover-from-cash flow still counts today\'s payday as the next one');
  assert.ok(checkPlan(budget(), M, T).isPayday === false);
});

// ---- L2: what moves up at the next payday -----------------------------------------------------------------
test('L2: a bill\'s waiting money is marked allUp only when a bill due by the payday after next needs all of it', () => {
  // Rent: $500.00 waits, and the Feb 1 bill ($1,100.00, $600.00 there) needs exactly that at the Jan 15 payday.
  // Its bill is dated in February, so from Jan 15 it is checked against February's money and what it needs is
  // assigned there: January's $500.00 keeps waiting, and is not said to move up. (With the bill on Jan 31 it is.)
  let p = checkPlan(budget({ split: true }), M, T);
  assert.ok(p.later.find(x => x.id === 'rent').allUp === false);
  let jan15 = checkPlan(budget({ split: true }), M, '2027-01-15').now.find(x => x.id === 'rent');
  assert.ok(jan15.amount === 50000 && jan15.ahead === 50000 && jan15.toTarget === 0 && jan15.months.length === 1 && jan15.months[0].month === '2027-02' && jan15.months[0].have === 60000);
  p = checkPlan(budget({ split: true, pay: [{ id: 'p', name: '', freq: 'semimonthly', days: [1, 15], weekend: 'same' }], scheduled: [...BILLS.filter(b => b.id !== 's-rent'), bill('s-rent', 'rent', 110000, '2027-01-31')] }), M, T);
  assert.ok(p.payday2.date === '2027-02-01' && p.later.find(x => x.id === 'rent').allUp === true);
  // Internet: target $60.00, nothing assigned, its bill is $25.00 on Jan 22: only $25.00 of the $60.00 moves up on Jan 15.
  p = checkPlan(budget({ split: true, assigned: { ...ASSIGNED, net: 0 }, scheduled: [...BILLS.filter(b => b.id !== 's-net'), bill('s-net', 'net', 2500, '2027-01-22')] }), M, T);
  const net = p.later.find(x => x.id === 'net');
  assert.ok(net.amount === 6000 && net.allUp === false && net.nextBill === '2027-01-22');
  // A bill after the payday after next: nothing moves up at the next payday.
  p = checkPlan(budget({ split: true, assigned: { ...ASSIGNED, net: 0 }, scheduled: [...BILLS.filter(b => b.id !== 's-net'), bill('s-net', 'net', 6000, '2027-02-10')] }), M, T);
  assert.ok(p.later.find(x => x.id === 'net').allUp === false);
});

// ---- Closed month, and Ready to assign after Fund all -------------------------------------------------------
test('a closed month: assignments are locked, so Fund and Fund all write nothing and say so', async () => {
  const d = budget({ prefs: { closed_through: M } });
  const p = checkPlan(d, M, T);
  assert.ok(p.state === 'short' && p.total === 21200, 'the list still says what is short');
  const { plan, writes, after } = await fundAll(d, M, T);
  assert.ok(writes === 0 && plan.give === 0 && plan.left === 21200 && plan.closed === 'January 2027' && plan.after === 31000 && monthView(after, M).ready_to_assign === 31000);
  assert.ok(payFundToast(plan) === 'Nothing funded: January 2027 is closed', payFundToast(plan));
  const open = await fundAll(budget({ prefs: { closed_through: '2026-12' } }), M, T);
  assert.ok(open.writes === 3 && !open.plan.closed, 'last month closed: this month is funded as usual');
});

test('L1: "after funding these" is worked out on a copy: money borrowed from two months ahead, Ready to assign does not fall cent for cent', async () => {
  // $360.00 less income: $50.00 short before borrowing. $100.00 borrowed from February and $200.00 from March.
  const far = budget({ txs: [{ id: 'in', account_id: 'chk', amount: 95000, date: '2027-01-01', category_id: null, payee: 'Paycheck' }, ...budget().txs.slice(1)] });
  far.months.push({ category_id: B.BORROW, month: '2027-02', assigned: -10000 }, { category_id: B.BORROW, month: '2027-03', assigned: -20000 });
  let off = 0;
  for (const d of [budget(), far, budget({ split: true })]) {
    const p = payFunding(d, M, T), plan = payFundPlan(p.now, p.rta);
    const { after } = await fundAll(d, M, T);
    const now = monthView(after, M).ready_to_assign;
    assert.ok(payFundAfter(d, M, plan) === now, 'the figure shown is the figure the page then has');
    if (plan.give > 0 && now !== p.rta - plan.give) off++;
  }
  assert.ok(off === 1, 'the far borrow is a case where Ready to assign less what was funded would have been wrong');
  assert.ok(payFundAfter(budget(), M, payFundPlan([], 31000)) === 31000, 'nothing to fund: as it is');
});

// ---- Generated budgets -----------------------------------------------------------------------------------
const rng = seed => () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const NAMES = ['Rent', 'Electric', 'Internet', 'Phone', 'Car insurance', 'Groceries', 'Fuel', 'Fun money', 'Misc'];
function generated(seed) {
  const r = rng(seed), int = (a, b) => a + Math.floor(r() * (b - a + 1)), pick = l => l[int(0, l.length - 1)], chance = p => r() < p;
  const t = `2027-0${int(1, 3)}-${String(int(1, 28)).padStart(2, '0')}`, m = t.slice(0, 7);
  const pay = [];
  const one = id => { const f = pick(['weekly', 'biweekly', 'semimonthly', 'monthly']); return f === 'semimonthly' ? { id, name: id, freq: f, days: [int(1, 14), int(15, 31)], weekend: pick(['before', 'after', 'same']) } : { id, name: id, freq: f, start: addDays(t, int(-40, 40)), weekend: pick(['before', 'after', 'same']) }; };
  if (!chance(0.08)) { pay.push(one('a')); if (chance(0.3)) pay.push(one('b')); }
  const cats = NAMES.map((name, i) => { const kind = r(); return ['c' + i, name, i < 5 ? 'Bills' : 'Everyday', kind < 0.2 ? 0 : int(1, 400) * (chance(0.5) ? 100 : 37), kind > 0.9 ? { goal_type: 'by_date', goal_date: `2027-${String(int(1, 12)).padStart(2, '0')}-15` } : {}]; });
  cats.push(['pay', 'Card payoff', 'Cards', chance(0.2) ? 5000 : 0]);
  const scheduled = [];
  for (const c of cats.slice(0, 9)) { const n = chance(0.45) ? (chance(0.2) ? 2 : 1) : 0; for (let i = 0; i < n; i++) scheduled.push(bill(`s-${c[0]}-${i}`, c[0], int(5, 900) * 100 + int(0, 99), addDays(t, int(-3, 45)), pick(['monthly', 'monthly', 'weekly', 'biweekly', 'yearly']))); }
  if (chance(0.3)) scheduled.push({ id: 'xfer', account_id: 'chk', transfer_to: 'visa', payee: 'Transfer', category_id: null, amount: -int(10, 300) * 100, next_date: addDays(t, int(0, 20)), frequency: 'monthly' });
  if (chance(0.3)) scheduled.push({ id: 'inc', account_id: 'chk', payee: 'Paycheck', category_id: null, amount: int(500, 2000) * 100, next_date: addDays(t, int(0, 14)), frequency: 'biweekly' });
  const months = [], txs = [{ id: 'in', account_id: 'chk', amount: int(0, 6000) * 100, date: m + '-01', category_id: null, payee: 'Paycheck' }];
  const prev = B.addMonths(m, -1);
  for (const c of cats.slice(0, 9)) {
    if (chance(0.6)) months.push({ category_id: c[0], month: m, assigned: chance(0.25) ? c[3] : chance(0.12) ? -int(1, 200) * 100 : int(0, 500) * 100 + int(0, 99) });
    if (chance(0.25)) months.push({ category_id: c[0], month: prev, assigned: int(0, 300) * 100 });   // carried in
    if (chance(0.5)) txs.push({ id: 't' + c[0], account_id: chance(0.8) ? 'chk' : 'visa', amount: -(int(1, 300) * 100 + int(0, 99)), date: `${m}-${String(int(1, Number(t.slice(8)))).padStart(2, '0')}`, category_id: c[0], payee: 'Corner Shop' });
  }
  const d = budget({ pay: pay.length ? pay : null, split: chance(0.7), cats, scheduled, txs, assigned: {} });
  d.months = months;
  // Loan payments paid from a category (bills), and money borrowed from later months.
  if (chance(0.2)) d.scheduled.push({ id: 'loanpay', account_id: 'chk', transfer_to: 'loan', payee: 'Transfer', category_id: 'c' + int(0, 8), amount: -int(50, 400) * 100, next_date: addDays(t, int(0, 30)), frequency: 'monthly' });
  if (chance(0.1)) d.scheduled.push(bill('s-nocat', null, 4200, addDays(t, int(0, 20))));
  const far = chance(0.12);
  if (far) months.push({ category_id: B.BORROW, month: B.addMonths(m, 2), assigned: -int(1, 500) * 100 }, { category_id: B.BORROW, month: B.addMonths(m, 1), assigned: -int(1, 500) * 100 });
  else if (chance(0.1)) months.push({ category_id: B.BORROW, month: B.addMonths(m, 1), assigned: -int(1, 500) * 100 });
  return { d, t, m, far };
}

const BASE = process.env.PF_BASE ? pathToFileURL(process.env.PF_BASE.replace(/\/?$/, '/')).href : null;
const base = BASE ? { B: await import(BASE + 'budget.js'), F: await import(BASE + 'features.js') } : null;
const viewKey = v => [v.ready_to_assign, v.rta_raw, v.cash, v.assigned_future, v.totals.assigned, v.totals.activity, v.totals.available, v.income_total,
  v.groups.map(g => `${g.id}:${g.assigned}/${g.activity}/${g.available}:` + g.rows.map(r => `${r.id}=${r.assigned}/${r.activity}/${r.available}`).join(',')).join(';')].join('|');

test('400 generated budgets: the lists add up, this check + later is the whole month, Fund all does what it says', async () => {
  let short = 0, onN = 0, partial = 0, beyondN = 0, negN = 0, loanN = 0, farOff = 0, aheadN = 0, states = {};
  for (let seed = 1; seed <= 400; seed++) {
    const { d, t, m, far } = generated(seed), tag = `seed ${seed}: `;
    const p = checkPlan(d, m, t, tag);
    states[p.state] = (states[p.state] || 0) + 1;
    if (p.on) onN++;
    if (p.beyond > 0) beyondN++;
    // The switch changes no figure of the books, whatever it is set to.
    const flip = { ...d, prefs: { ...d.prefs, 'pay:split': p.switchOn ? '0' : '1' } };
    assert.ok(viewKey(monthView(d, m)) === viewKey(monthView(flip, m)) && JSON.stringify(needs(d, m)) === JSON.stringify(needs(flip, m)), tag + 'the switch changes no monthView figure or need');
    // Switch off: the tile is the short bills only, and they are the same bills with it on.
    const off = payFunding({ ...d, prefs: { ...d.prefs, 'pay:split': '0' } }, m, t);
    assert.ok(off.now.every(x => x.kind === 'bill') && brief(off.now) === brief(p.now.filter(x => x.kind === 'bill')), tag + 'the bills do not depend on the switch');
    if (p.state !== 'short') { assert.ok(p.total === 0, tag + 'quiet means nothing listed'); continue; }
    short++;
    const v = monthView(d, m), rta = v.ready_to_assign;
    const plan = payFundPlan(p.now, rta);
    assert.ok(plan.total === p.total && plan.give === Math.min(p.total, Math.max(0, rta)) && plan.give + plan.left === plan.total, tag + 'the plan funds what Ready to assign has, no more');
    const { after, plan: done } = await fundAll(d, m, t);
    const v2 = monthView(after, m);
    // Ready to assign falls by exactly what was funded, unless money is borrowed from two or more months ahead; the
    // figure the list shows ("after funding these") is the page's own in every case.
    assert.ok(done.give === plan.give && (far || v2.ready_to_assign === rta - plan.give), `${tag}Ready to assign falls by exactly what was funded (${rta} - ${plan.give} = ${v2.ready_to_assign})`);
    assert.ok(payFundAfter(d, m, plan) === v2.ready_to_assign, tag + 'the "after funding these" figure is what the page then shows');
    if (v2.ready_to_assign !== rta - plan.give) farOff++;
    assert.ok(rta < 0 || v2.ready_to_assign >= 0, tag + 'never below $0.00');
    if (p.now.some(x => x.kind !== 'bill' && x.beyond > 0)) negN++;
    if (p.now.some(x => x.bills?.some(b => b.sid === 'loanpay'))) loanN++;
    // Every row: its own Fund (Assigned + amount) makes it go and takes exactly its amount off the tile; one cent
    // less leaves one cent. What can wait does not move.
    const asg = Object.fromEntries(rowsOf(d, m).map(r => [r.id, r.assigned || 0]));
    for (const x of p.now) {
      // Its own Fund: this month's part into this month, a later month's bills' part into that month.
      const writes = (P.payPart(x, x.amount).by || [{ month: m, give: x.amount }]).map(w => [x.id, w.month, (rowsOf(d, w.month).find(r => r.id === x.id).assigned || 0) + w.give]);
      assert.ok(writes.reduce((a, w) => a + w[2] - (rowsOf(d, w[1]).find(r => r.id === x.id).assigned || 0), 0) === x.amount && (x.ahead || 0) === writes.filter(w => w[1] !== m).reduce((a, w) => a + w[2] - (rowsOf(d, w[1]).find(r => r.id === x.id).assigned || 0), 0), tag + x.name + ': the parts by month are the amount');
      if (x.ahead > 0) aheadN++;
      const q1 = payFunding(applied(d, writes), m, t);
      assert.ok(!q1.now.some(y => y.id === x.id) && q1.total === p.total - x.amount, `${tag}${x.name}: one Fund of ${x.amount} and the row is gone`);
      assert.ok(q1.laterTotal === p.laterTotal, `${tag}${x.name}: funding it leaves what can wait as it was (${p.laterTotal} -> ${q1.laterTotal})`);
      const q0 = payFunding(applied(d, writes.map((w, i) => (i === writes.length - 1 ? [w[0], w[1], w[2] - 1] : w))), m, t);
      assert.ok(q0.now.find(y => y.id === x.id)?.amount === 1, `${tag}${x.name}: one cent less leaves one cent`);
    }
    // Nothing else changed: every category's figures moved by its own part, the others not at all.
    const before = rowsOf(d, m), now = rowsOf(after, m);
    const hereGive = z => (z ? (z.by ? z.by.filter(w => w.here).reduce((a, w) => a + w.give, 0) : z.give) : 0);
    for (const mm of [B.addMonths(m, 1), B.addMonths(m, 2)]) for (const r of rowsOf(d, mm)) {
      const z = done.parts.find(y => y.id === r.id), g = (z?.by || []).filter(w => w.month === mm).reduce((a, w) => a + w.give, 0);
      assert.ok(rowsOf(after, mm).find(y => y.id === r.id).assigned === (r.assigned || 0) + g, `${tag}${r.name}: ${mm} Assigned rose by its part for that month's bills only`);
    }
    for (const r of before) { const x = now.find(y => y.id === r.id), give = hereGive(done.parts.find(z => z.id === r.id)); assert.ok(x.assigned === r.assigned + give && x.available === r.available + give && x.activity === r.activity, tag + r.name + ' moved by its own part only'); }
    const q = checkPlan(after, m, t, tag + 'after Fund all: ');
    if (plan.left === 0) assert.ok(q.state === 'ok' && q.total === 0, tag + 'funded in full, the tile is quiet');
    else { partial++; assert.ok(q.total === plan.left, `${tag}what is left on the tile is exactly what was not funded (${q.total} / ${plan.left})`); }
    // What waits is untouched by funding this check.
    if (p.on && plan.left === 0) assert.ok(q.laterTotal === p.laterTotal && q.monthNeed === p.laterTotal, tag + 'what can wait is what is still below target');
  }
  assert.ok(short >= 150 && onN >= 150 && partial >= 20 && beyondN >= 20 && negN >= 10 && loanN >= 10 && aheadN >= 10 && states.noschedule >= 10 && states.ok >= 20, `coverage: ${short} short, ${aheadN} rows with money for a later month, ${onN} on, ${partial} partial, ${beyondN} beyond, ${negN} with a negative Assigned, ${loanN} loan payments, ${farOff} far borrows, ${JSON.stringify(states)}`);
});

test('400 generated budgets, switch off: every monthView figure, need and Fill to targets line equals the previous release\'s', { skip: !base && 'set PF_BASE to a copy of the previous release\'s src/ to compare' }, () => {
  for (let seed = 1; seed <= 400; seed++) {
    const { d, m } = generated(seed), tag = `seed ${seed}: `;
    for (const split of ['0', '1']) {
      const x = { ...d, prefs: { ...d.prefs, 'pay:split': split } };
      for (const mm of [B.addMonths(m, -1), m, B.addMonths(m, 1)]) {
        assert.ok(viewKey(monthView(x, mm)) === viewKey(base.B.monthView(x, mm)), tag + mm + ' monthView');
        const a = rowsOf(x, mm).map(r => goalNeed(r, mm)).join(), b = base.B.monthView(x, mm).groups.flatMap(g => g.rows).map(r => base.B.goalNeed(r, mm)).join();
        assert.ok(a === b, tag + mm + ' goalNeed');
        const fa = F.fillToTargets(x, mm, m).map(f => `${f.id}:${f.add}:${f.assigned}`).join(), fb = base.F.fillToTargets(x, mm, m).map(f => `${f.id}:${f.add}:${f.assigned}`).join();
        assert.ok(fa === fb, tag + mm + ' Fill to targets');
      }
    }
  }
});

// ---- QA round 2 -------------------------------------------------------------------------------------------
test('N1: allUp needs a bill by the payday after next; a negative Available alone never makes it true', () => {
  // Electric: target $90.00, nothing assigned, $100.00 spent (Available -$100.00). Today Jan 6, paydays Jan 15 and Feb 1.
  const cats = [['elec', 'Electric', 'Bills', 9000], ['pay', 'Card payoff', 'Cards', 0]];
  const txs = [{ id: 'in', account_id: 'chk', amount: 131000, date: '2027-01-01', category_id: null, payee: 'Paycheck' }, { id: 'o', account_id: 'chk', amount: -10000, date: '2027-01-03', category_id: 'elec', payee: 'Power Co' }];
  const at = (due, t = T) => payFunding(budget({ split: true, cats, assigned: {}, txs, scheduled: [bill('s-elec', 'elec', 9000, due)] }), M, t);
  // Its only bill is due Mar 1: nothing is asked for now or on Jan 15, so the $90.00 that waits does not move up.
  let p = at('2027-03-01');
  assert.ok(rowsOf(budget({ split: true, cats, assigned: {}, txs, scheduled: [] }))[0].available === -10000);
  assert.ok(p.now.length === 0 && p.later.length === 1 && p.later[0].amount === 9000 && p.later[0].allUp === false && p.later[0].nextBill === '2027-03-01', `${brief(p.later)} ${p.later[0].allUp}`);
  let then = at('2027-03-01', '2027-01-15');
  assert.ok(then.now.length === 0 && then.later[0].amount === 9000, 'on Jan 15: still waiting');
  // Due Feb 2, the day after the payday after next: the same.
  assert.ok(at('2027-02-02').later[0].allUp === false && at('2027-02-02', '2027-01-15').now.length === 0);
  // Due Feb 1 (on that payday) or Jan 20: on Jan 15 the bill is in the window and asks for all of it and more.
  for (const due of ['2027-02-01', '2027-01-20']) {
    p = at(due); then = at(due, '2027-01-15');
    // Due Jan 20: January's bill, January's money, so all that waits moves up. Due Feb 1: checked against
    // February's money (the overspending carries into it). January's overspending is covered first, in
    // January ($100.00, which fills January's $90.00 target too, so nothing waits then), and the bill's
    // $90.00 is assigned in February. (Before 1.75.17 all $190.00 went into February and January's $90.00 kept waiting.)
    const feb = due > '2027-01-31';
    assert.ok(p.now.length === 0 && p.later[0].amount === 9000 && p.later[0].allUp === !feb, due);
    assert.ok(then.later.length === 0 && then.now.length === 1 && then.now[0].amount === 19000 && (then.now[0].ahead || 0) === (feb ? 9000 : 0) && (then.now[0].cover || 0) === (feb ? 10000 : 0), `${due}: on Jan 15 ${brief(then.now)}`);
  }
  // No amount is changed by this: the lists still add up.
  assert.ok(p.total + p.laterTotal === p.monthNeed + p.beyond);
});

test('N3: overdue dates come oldest first, with the bills still to come kept apart', () => {
  const b = (date, was, amount = 1000) => ({ date, amount, ...(was ? { was } : {}) });
  const D = '2027-01-15';
  // One overdue date reads as before.
  assert.ok(P.payBillDates([b(D, '2027-01-12')]) === 'overdue since Tue, Jan 12');
  assert.ok(P.payBillDates([b(D, '2027-01-12'), b('2027-01-22')]) === 'overdue since Tue, Jan 12, and Fri, Jan 22');
  assert.ok(P.payBillDates([b(D, '2027-01-12'), b(D, '2027-01-12'), b('2027-01-22')]) === 'overdue since Tue, Jan 12, and Fri, Jan 22', 'two bills of one day');
  assert.ok(P.payBillDates([b('2027-01-22'), b('2027-01-18')]) === 'Mon, Jan 18 and Fri, Jan 22');
  // Several, given largest first as a row's bills are: oldest first, the others after it.
  const od = [b(D, '2027-01-12', 5000), b(D, '2026-12-28'), b(D, '2027-01-04'), b(D, '2027-01-11')];
  assert.ok(P.payBillDates(od) === 'overdue since Mon, Dec 28 (also Mon, Jan 4, Mon, Jan 11 and Tue, Jan 12)', P.payBillDates(od));
  const all = P.payBillDates([...od, b('2027-01-18'), b('2027-01-25'), b('2027-02-01')]);
  assert.ok(all === 'overdue since Mon, Dec 28 (also Mon, Jan 4, Mon, Jan 11 and Tue, Jan 12), then due Mon, Jan 18, Mon, Jan 25 and Mon, Feb 1', all);
  assert.ok(P.payBillDates([b(D, '2027-01-12'), b(D, '2027-01-05')]) === 'overdue since Tue, Jan 5 (also Tue, Jan 12)');
  const five = P.payBillDates([b(D, '2027-01-12'), b(D, '2027-01-05'), b(D, '2026-12-29'), b(D, '2026-12-22'), b(D, '2026-12-15')]);
  assert.ok(five === 'overdue since Tue, Dec 15 (also Dec 22, Dec 29, Jan 5 and Jan 12)', five);
});

test('N5: a bill in a deleted category or in an income category is counted with the ones that have none', () => {
  const d = budget({ scheduled: [bill('Gym', null, 3000, '2027-01-09'), bill('Old club', 'gone', 1000, '2027-01-10'), bill('Union dues', 'wages', 2000, '2027-01-11')] });
  d.groups.push({ id: 'inc', name: 'Income', sort: 9, is_income: 1 });
  d.categories.push({ id: 'wages', group_id: 'inc', name: 'Wages', sort: 99, target: 0, goal_type: 'monthly', note: '' });
  const p = payFunding(d, M, T);
  // None of the three is in a budget category (a row of the month's page), which is what the note says of them.
  assert.ok(!rowsOf(d).some(r => r.id === 'wages' || r.id === 'gone'));
  assert.ok(p.unchecked.nocat.n === 3 && p.unchecked.nocat.total === 6000 && p.billCount === 0 && p.now.length === 0);
});

// ---- Fix pass 3: the "Not listed" note and the sum line's reason, with an overspent bill category -----------
const { payWaitsText, payBeyondWhy, payBeyondParts } = P;
const PAYIN = { id: 'in', account_id: 'chk', amount: 131000, date: '2027-01-01', category_id: null, payee: 'Paycheck' };
const spent = (cat, amount, id = 'sp-' + cat) => ({ id, account_id: 'chk', amount: -amount, date: '2027-01-03', category_id: cat, payee: 'Corner Shop' });
/** One bill category (Electric) and one plain target; o: target, assigned, spend (in Electric), bills. */
const elecBudget = ({ target = 9000, assigned = 0, spend = 10000, bills = [bill('s-elec', 'elec', 9000, '2027-01-20')], more = {} } = {}) => budget({
  split: true, cats: [['elec', 'Electric', 'Bills', target], ['groc', 'Groceries', 'Everyday', 40000], ['pay', 'Card payoff', 'Cards', 0]],
  assigned: { ...(assigned ? { elec: assigned } : {}), groc: 20000 }, txs: [PAYIN, ...(spend ? [spent('elec', spend)] : [])], scheduled: bills, ...more });
const T15 = '2027-01-15';
/** What the note says on Jan 6 is what the row asks for on Jan 15 (the same data), on top of what is listed on Jan 6. */
function noteIsPaydaysAsk(d, tag) {
  const p = checkPlan(d, M, T, tag), q = checkPlan(d, M, T15, tag);
  for (const w of p.waits) {
    const nowAsk = p.now.find(x => x.id === w.id)?.amount || 0, then = q.now.find(x => x.id === w.id)?.amount || 0;
    assert.ok(w.amount + nowAsk === then, `${tag}${w.name}: the note's ${$(w.amount)} + listed ${$(nowAsk)} = ${$(then)} asked on Jan 15`);
    assert.ok(w.bills + w.over === w.amount && w.count >= 1 && w.due <= w.last, tag + 'the parts of a waiting amount');
  }
  return { p, q };
}

test('D1: the "Not listed" amount of an overspent bill category is what the app asks for at the next payday', () => {
  // Electric: target $90.00, nothing assigned, $100.00 overspent, one $90.00 bill on Jan 20 (after the Jan 15 payday).
  const d = elecBudget();
  assert.ok(rowsOf(d).find(r => r.id === 'elec').available === -10000);
  const { p, q } = noteIsPaydaysAsk(d, 'repro ');
  assert.ok(p.now.every(x => x.id !== 'elec') && p.waits.length === 1);
  const w = p.waits[0];
  assert.ok(w.amount === 19000 && w.bills === 9000 && w.over === 10000 && w.due === '2027-01-20' && w.last === '2027-01-20' && w.count === 1, JSON.stringify(w));
  assert.ok(q.now.find(x => x.id === 'elec').amount === 19000);
  assert.ok(payWaitsText(p) === 'Not listed: Electric needs $190.00 more by Wed, Jan 20: its $90.00 bill and the $100.00 it is overspent. That is after the Fri, Jan 15 payday, so it can wait for that paycheck.', payWaitsText(p));
  // Not overspent: the sentence is as it was.
  const plain = noteIsPaydaysAsk(elecBudget({ spend: 0 }), 'plain ').p;
  assert.ok(payWaitsText(plain) === 'Not listed: Electric needs $90.00 more by Wed, Jan 20. That is after the Fri, Jan 15 payday, so it can wait for that paycheck.', payWaitsText(plain));
  // Part of the bill is there already ($30.00 of $90.00).
  const part = noteIsPaydaysAsk(elecBudget({ spend: 0, assigned: 3000 }), 'part ').p;
  assert.ok(part.waits[0].amount === 6000 && part.waits[0].over === 0 && payWaitsText(part).startsWith('Not listed: Electric needs $60.00 more by Wed, Jan 20. That is'));
  // Variants: other targets, Assigned, overspending, with and without a bill before payday, weekly bills.
  let seen = 0;
  for (const target of [0, 5000, 9000, 30000]) for (const assigned of [0, 4000, 12000]) for (const spend of [0, 2500, 10000, 25000])
    for (const bills of [[bill('a', 'elec', 9000, '2027-01-20')], [bill('a', 'elec', 9000, '2027-01-20'), bill('b', 'elec', 3100, '2027-01-28')], [bill('a', 'elec', 2500, '2027-01-18', 'weekly')],
      [bill('a', 'elec', 2500, '2027-01-11', 'weekly')], [bill('a', 'elec', 4000, '2027-01-12'), bill('b', 'elec', 9000, '2027-01-20')]]) {
      const { p: v } = noteIsPaydaysAsk(elecBudget({ target, assigned, spend, bills }), `t${target} a${assigned} s${spend} ${bills.map(b => b.next_date + b.frequency).join()} `);
      seen += v.waits.length;
      // A category with a bill before payday is listed with its overspending: the note does not count it again.
      for (const w of v.waits) if (v.now.some(x => x.id === w.id)) assert.ok(w.over === 0);
    }
  assert.ok(seen > 100, 'the variants have notes: ' + seen);
  // Two notes: the overspending is named in the list too.
  const two = elecBudget({ more: { cats: [['elec', 'Electric', 'Bills', 9000], ['rent', 'Rent', 'Bills', 110000], ['pay', 'Card payoff', 'Cards', 0]], assigned: { rent: 60000 } }, bills: [bill('s-elec', 'elec', 9000, '2027-01-20'), bill('s-rent', 'rent', 110000, '2027-02-01')] });
  const t2 = noteIsPaydaysAsk(two, 'two ').p;
  assert.ok(payWaitsText(t2) === 'Not listed, because they are due after the Fri, Jan 15 payday and can wait for that paycheck: Electric $190.00 by Wed, Jan 20 (with the $100.00 it is overspent) · Rent $500.00 by Mon, Feb 1.', payWaitsText(t2));
});

test('D2: a waiting total of several bills is dated by all of them, not by the first', () => {
  // $25.00 every week from Jan 18: three bills through the Feb 1 payday, $75.00 in all; only $25.00 is due Jan 18.
  const weekly = [bill('s-elec', 'elec', 2500, '2027-01-18', 'weekly')];
  const p = noteIsPaydaysAsk(elecBudget({ spend: 0, bills: weekly }), 'weekly ').p;
  const w = p.waits[0];
  assert.ok(w.amount === 7500 && w.count === 3 && w.due === '2027-01-18' && w.last === '2027-02-01', JSON.stringify(w));
  assert.ok(payWaitsText(p) === 'Not listed: Electric needs $75.00 more for 3 bills from Mon, Jan 18 to Mon, Feb 1. That is after the Fri, Jan 15 payday, so it can wait for that paycheck.', payWaitsText(p));
  // $30.00 is there: the first bill is paid for, $5.00 goes to the second, so 2 bills are short, from Jan 25.
  const some = noteIsPaydaysAsk(elecBudget({ spend: 0, assigned: 3000, bills: weekly }), 'some ').p;
  assert.ok(payWaitsText(some).startsWith('Not listed: Electric needs $45.00 more for 2 bills from Mon, Jan 25 to Mon, Feb 1. That is'), payWaitsText(some));
  // $55.00 is there: only the last bill is short, and it has one date.
  const last = noteIsPaydaysAsk(elecBudget({ spend: 0, assigned: 5500, bills: weekly }), 'last ').p;
  assert.ok(payWaitsText(last).startsWith('Not listed: Electric needs $20.00 more by Mon, Feb 1. That is'), payWaitsText(last));
  // Overspent as well: the bills' part and the overspending are told apart.
  const over = noteIsPaydaysAsk(elecBudget({ bills: weekly }), 'weekly over ').p;
  assert.ok(payWaitsText(over).startsWith('Not listed: Electric needs $175.00 more for 3 bills from Mon, Jan 18 to Mon, Feb 1: $75.00 for its bills and the $100.00 it is overspent. That is'), payWaitsText(over));
  // Two bills on one day: one date, so "by".
  const same = noteIsPaydaysAsk(elecBudget({ spend: 0, bills: [bill('a', 'elec', 9000, '2027-01-20'), bill('b', 'elec', 1000, '2027-01-20')] }), 'same day ').p;
  assert.ok(same.waits[0].count === 2 && payWaitsText(same).startsWith('Not listed: Electric needs $100.00 more by Wed, Jan 20. That is'), payWaitsText(same));
  // In a list of two: each with its own dates.
  const two = elecBudget({ spend: 0, more: { cats: [['elec', 'Electric', 'Bills', 9000], ['rent', 'Rent', 'Bills', 110000], ['pay', 'Card payoff', 'Cards', 0]], assigned: { rent: 60000 } }, bills: [...weekly, bill('s-rent', 'rent', 110000, '2027-02-01')] });
  assert.ok(payWaitsText(payFunding(two, M, T)).endsWith('paycheck: Electric $75.00 for 3 bills from Mon, Jan 18 to Mon, Feb 1 · Rent $500.00 by Mon, Feb 1.'), payWaitsText(payFunding(two, M, T)));
});

test('D3: the sum line names overspending in a bill\'s category as that, apart from a bill bigger than its target', () => {
  const why = d => { const p = checkPlan(d, M, T15); return { p, why: payBeyondWhy(p.now), e: p.now.find(x => x.id === 'elec') }; };
  // The repro on Jan 15: target $90.00 covers the $90.00 bill; the other $100.00 is the overspending.
  let r = why(elecBudget());
  assert.ok(r.e.amount === 19000 && r.e.toTarget === 9000 && r.e.beyond === 10000 && JSON.stringify(payBeyondParts(r.e)) === '{"bill":0,"over":10000,"neg":0}');
  assert.ok(r.why === "for overspending in a bill's category that targets don't cover", r.why);
  // Not overspent, a bill bigger than the target ($50.00): as before.
  r = why(elecBudget({ target: 5000, spend: 0 }));
  assert.ok(r.e.beyond === 4000 && JSON.stringify(payBeyondParts(r.e)) === '{"bill":4000,"over":0,"neg":0}' && r.why === "for bills that targets don't cover", r.why);
  // Both: target $50.00, bill $90.00, $100.00 overspent: $40.00 is the bill's, $100.00 the overspending.
  r = why(elecBudget({ target: 5000 }));
  assert.ok(r.e.amount === 19000 && r.e.beyond === 14000 && JSON.stringify(payBeyondParts(r.e)) === '{"bill":4000,"over":10000,"neg":0}');
  assert.ok(r.why === "for bills and overspending that targets don't cover", r.why);
  // A target bigger than the bill counts part of the overspending: only the rest is beyond, and all of it is overspending.
  r = why(elecBudget({ target: 15000 }));
  assert.ok(r.e.amount === 19000 && r.e.toTarget === 15000 && JSON.stringify(payBeyondParts(r.e)) === '{"bill":0,"over":4000,"neg":0}' && r.why === "for overspending in a bill's category that targets don't cover", r.why);
  // The split is what the overspending adds: with the same category spent down to $0.00 and no further, the
  // row's beyond is the bill part. Monthly targets, Assigned not below $0.00.
  for (const target of [0, 3000, 9000, 15000, 30000]) for (const assigned of [0, 4000, 12000]) for (const spend of [assigned + 100, assigned + 10000]) {
    const a = why(elecBudget({ target, assigned, spend })).e, parts = payBeyondParts(a);
    // The same category with Available at $0.00: everything assigned was spent, no more.
    const b = why(elecBudget({ target, assigned, spend: assigned })).e;
    assert.ok(a.available < 0 && b.available === 0 && parts.bill + parts.over === a.beyond && parts.bill === b.beyond, `t${target} a${assigned} s${spend}: ${JSON.stringify(parts)} / not overspent ${b.beyond}`);
  }
  // With a target row whose Assigned is below zero: the three wordings that name it.
  const neg = (target, spend) => budget({ split: true, cats: [['elec', 'Electric', 'Bills', target], ['fun', 'Fun money', 'Everyday', 8000], ['pay', 'Card payoff', 'Cards', 0]],
    assigned: { fun: -5000 }, txs: [PAYIN, ...(spend ? [spent('elec', spend)] : [])], scheduled: [bill('s-elec', 'elec', 9000, '2027-01-20')] });
  const w = (t, s) => payBeyondWhy(checkPlan(neg(t, s), M, T15).now);
  assert.ok(w(9000, 10000) === "that Below target doesn't count: overspending in a bill's category, and Assigned below zero", w(9000, 10000));
  assert.ok(w(5000, 0) === "that Below target doesn't count: bills that targets don't cover, and Assigned below zero", w(5000, 0));
  assert.ok(w(5000, 10000) === "that Below target doesn't count: bills and overspending that targets don't cover, and Assigned below zero", w(5000, 10000));
  assert.ok(w(9000, 0) === "that Below target doesn't count, because Assigned is below zero", w(9000, 0));
  // Two overspent bill categories.
  const two = budget({ split: true, cats: [['elec', 'Electric', 'Bills', 9000], ['net', 'Internet', 'Bills', 6000], ['pay', 'Card payoff', 'Cards', 0]], assigned: {}, txs: [PAYIN, spent('elec', 10000), spent('net', 700)],
    scheduled: [bill('s-elec', 'elec', 9000, '2027-01-20'), bill('s-net', 'net', 6000, '2027-01-22')] });
  assert.ok(payBeyondWhy(checkPlan(two, M, T15).now) === "for overspending in bills' categories that targets don't cover");
});

// ---- A bill dated in next month is checked against next month's money (1.75.15) -------------------------------
// The owner's case: paid every other Friday (Dec 25, Jan 8), today Tuesday December 29, 2026, the page is December.
// Rent $2,200.00 is due Jan 1 and Car loan $400.00 Jan 5; December's bills are paid (Available $0.00), and
// January is already budgeted.
const DEC = '2026-12', JAN = '2027-01', D29 = '2026-12-29';
const BIWEEKLY = [{ id: 'p', name: '', freq: 'biweekly', start: '2026-12-25', weekend: 'before' }];
const AHEADCATS = [['rent', 'Rent', 'Bills', 220000], ['car', 'Car loan', 'Bills', 40000], ['elec', 'Electric', 'Bills', 0], ['groc', 'Groceries', 'Everyday', 40000], ['pay', 'Card payoff', 'Cards', 0]];
/** o.jan: January's Assigned by category; o.dec: December's; o.txs: more transactions; o.scheduled; o.income. */
function decBudget(o = {}) {
  const d = budget({ pay: BIWEEKLY, split: o.split, cats: o.cats || AHEADCATS, assigned: {}, prefs: o.prefs,
    txs: [{ id: 'in', account_id: 'chk', amount: o.income ?? 900000, date: '2026-12-01', category_id: null, payee: 'Paycheck' },
      { id: 'r', account_id: 'chk', amount: -220000, date: '2026-12-01', category_id: 'rent', payee: 'Maple Court' }, { id: 'c', account_id: 'chk', amount: -40000, date: '2026-12-05', category_id: 'car', payee: 'Demo Auto Finance' }, ...(o.txs || [])],
    scheduled: o.scheduled || [bill('s-rent', 'rent', 220000, '2027-01-01'), bill('s-car', 'car', 40000, '2027-01-05')] });
  d.months = [...Object.entries({ rent: 220000, car: 40000, groc: 40000, ...(o.dec || {}) }).map(([category_id, assigned]) => ({ category_id, month: DEC, assigned })),
    ...Object.entries(o.jan || {}).map(([category_id, assigned]) => ({ category_id, month: JAN, assigned }))];
  return d;
}
const avail = (d, m, id) => rowsOf(d, m).find(r => r.id === id).available;
const asgIn = (d, m, id) => rowsOf(d, m).find(r => r.id === id).assigned || 0;
const fundDec = async (d, rows, label) => { globalThis.__assigns = []; globalThis.__batch = null; const plan = await fundPayday(d, DEC, rows || payFunding(d, DEC, D29).now, label); return { plan, writes: globalThis.__assigns.map(w => w.join(' ')), after: applied(d, globalThis.__assigns), label: globalThis.__batch }; };
// PF_OLD=<a copy of release 1.75.14's src/> (the release this rule replaced): its lists are compared with the new ones.
const OLD = process.env.PF_OLD ? pathToFileURL(process.env.PF_OLD.replace(/\/?$/, '/')).href : null;
const oldP = OLD ? await import(OLD + 'payfund.js') : null;

test('next month: the owner\'s case. Rent and Car loan are due in January and January has their money: nothing is listed', () => {
  const d = decBudget({ jan: { rent: 220000, car: 70000 } });
  assert.ok(avail(d, DEC, 'rent') === 0 && avail(d, DEC, 'car') === 0 && avail(d, JAN, 'rent') === 220000 && avail(d, JAN, 'car') === 70000);
  const p = checkPlan(d, DEC, D29);
  assert.ok(p.payday.date === '2027-01-08' && p.last.date === '2026-12-25' && p.billCount === 2 && p.reach.join() === JAN);
  assert.ok(p.state === 'ok' && p.now.length === 0 && p.total === 0 && p.ahead === 0 && p.waits.length === 0, brief(p.now));
  // The previous release compared both with December's Available and asked for all of it.
  if (oldP) assert.ok(brief(oldP.payFunding(d, DEC, D29).now) === 'Rent $2,200.00 | Car loan $400.00', 'the defect, as reported');
  // With the switch on nothing is asked for them either, and December's targets (funded) are not touched.
  const on = checkPlan(decBudget({ split: true, jan: { rent: 220000, car: 70000 } }), DEC, D29);
  assert.ok(on.now.every(x => x.kind !== 'bill') && on.ahead === 0 && on.beyond === 0);
  // Budgeted exactly, to the cent; one cent short is one cent.
  assert.ok(payFunding(decBudget({ jan: { rent: 220000, car: 40000 } }), DEC, D29).state === 'ok');
  const cent = payFunding(decBudget({ jan: { rent: 220000, car: 39999 } }), DEC, D29);
  assert.ok(brief(cent.now) === 'Car loan $0.01' && cent.ahead === 1);
});

test('next month: January has $150.00 of the $400.00: the row asks for $250.00, Fund assigns it in January, Ready to assign falls by it, and the tile is quiet', async () => {
  const d = decBudget({ jan: { rent: 220000, car: 15000 } });
  const p = checkPlan(d, DEC, D29), rta = monthView(d, DEC).ready_to_assign;
  assert.ok(brief(p.now) === 'Car loan $250.00' && p.total === 25000 && p.ahead === 25000 && JSON.stringify(p.aheadBy) === '{"2027-01":25000}');
  const x = p.now[0], q = x.months[0];
  assert.ok(x.kind === 'bill' && x.ahead === 25000 && x.toTarget === 0 && x.beyond === 25000 && x.due === '2027-01-05' && x.billsShort === 1 && x.billTotal === 40000 && x.available === 0);
  assert.ok(x.months.length === 1 && q.month === JAN && q.here === false && q.have === 15000 && q.billTotal === 40000 && q.amount === 25000 && q.before === 0 && q.credit === 0);
  assert.ok(JSON.stringify(P.payBeyondParts(x)) === '{"bill":0,"over":0,"neg":0}' && P.payAheadWhy(p.aheadBy) === "for bills due in January that January's money doesn't cover");
  // The plan, the words and the write.
  const plan = payFundPlan(p.now, rta, DEC);
  assert.ok(plan.give === 25000 && plan.ahead === 25000 && P.payWhere(plan.parts[0].by) === ' in January' && P.payWhere(plan.by) === ' in January');
  assert.ok(payFundToast(plan) === 'Funded $250.00 before payday: Car loan $250.00 in January', payFundToast(plan));
  assert.ok(payFundAfter(d, DEC, plan) === rta - 25000);
  const { writes, after, label } = await fundDec(d);
  assert.ok(writes.join() === 'car 2027-01 40000' && label === 'Funded $250.00 before payday in January', writes.join() + ' / ' + label);
  assert.ok(asgIn(after, DEC, 'car') === 40000 && avail(after, DEC, 'car') === 0 && asgIn(after, JAN, 'car') === 40000 && avail(after, JAN, 'car') === 40000, 'December is untouched; January holds the bill');
  assert.ok(monthView(after, DEC).ready_to_assign === rta - 25000 && monthView(after, JAN).ready_to_assign === monthView(d, JAN).ready_to_assign - 25000, 'Ready to assign falls by $250.00 on both pages');
  const again = checkPlan(after, DEC, D29);
  assert.ok(again.state === 'ok' && again.now.length === 0 && again.waits.length === 0);
  // On Jan 8, January's page: both bills (not posted, so overdue) are still paid for.
  const jan8 = payFunding(after, JAN, '2027-01-08');
  assert.ok(!jan8.now.some(y => y.id === 'car' || y.id === 'rent'), brief(jan8.now));
  // Not enough in Ready to assign: it funds what there is, in January, and says what is left.
  const poor = decBudget({ jan: { rent: 220000, car: 15000 }, income: 545000 });   // Ready to assign $100.00: $5,450.00 less December's $3,000.00 and January's $2,350.00
  assert.ok(monthView(poor, DEC).ready_to_assign === 10000, String(monthView(poor, DEC).ready_to_assign));
  const part = await fundDec(poor);
  assert.ok(part.writes.join() === 'car 2027-01 25000' && payFundToast(part.plan) === 'Funded $100.00 of $250.00: Car loan $100.00 of $250.00 in January. Not funded: Car loan $150.00', payFundToast(part.plan));
  assert.ok(brief(payFunding(part.after, DEC, D29).now) === 'Car loan $150.00');
});

test('next month: a bill this month and one next month in one category are not counted twice; each part is assigned in its own month', async () => {
  // Electric: $100.00 due Dec 30 and $400.00 due Jan 5. December holds $20.00, January has $150.00 assigned.
  const sched2 = [bill('e1', 'elec', 10000, '2026-12-30'), bill('e2', 'elec', 40000, '2027-01-05')];
  const d = decBudget({ scheduled: sched2, dec: { elec: 2000 }, jan: { elec: 15000 } });
  assert.ok(avail(d, DEC, 'elec') === 2000 && avail(d, JAN, 'elec') === 17000);
  const p = checkPlan(d, DEC, D29), x = p.now[0];
  // December: $100.00 less $20.00. January: $170.00 + the $80.00 asked for December - the $100.00 bill paid = $150.00 of $400.00.
  assert.ok(brief(p.now) === 'Electric $330.00' && x.ahead === 25000 && x.billTotal === 50000 && x.bills.length === 2 && x.due === '2026-12-30' && x.billsShort === 2);
  assert.ok(x.months.map(q => `${q.month} ${q.here} have ${q.have} of ${q.billTotal} needs ${q.amount} before ${q.before}`).join(' | ') === '2026-12 true have 2000 of 10000 needs 8000 before 0 | 2027-01 false have 15000 of 40000 needs 25000 before 10000');
  if (oldP) assert.ok(brief(oldP.payFunding(d, DEC, D29).now) === 'Electric $480.00', 'the previous release: all of it from December');
  const rta = monthView(d, DEC).ready_to_assign;
  const plan = payFundPlan(p.now, rta, DEC);
  assert.ok(P.payWhere(plan.parts[0].by) === ' ($80.00 in December, $250.00 in January)' && plan.ahead === 25000 && P.payWhere(plan.by) === ' ($80.00 in December, $250.00 in January)');
  assert.ok(payFundToast(plan) === 'Funded $330.00 before payday: Electric $330.00 ($80.00 in December, $250.00 in January)', payFundToast(plan));
  const { writes, after, label } = await fundDec(d);
  assert.ok(writes.join() === 'elec 2026-12 10000,elec 2027-01 40000' && label === 'Funded $330.00 before payday ($80.00 in December, $250.00 in January)', writes.join() + ' / ' + label);
  assert.ok(monthView(after, DEC).ready_to_assign === rta - 33000 && avail(after, DEC, 'elec') === 10000 && avail(after, JAN, 'elec') === 50000);
  assert.ok(checkPlan(after, DEC, D29).state === 'ok');
  // Ready to assign has $100.00: December's bill first ($80.00), then $20.00 of January's.
  const poor = decBudget({ scheduled: sched2, dec: { elec: 2000 }, jan: { elec: 15000 }, income: 327000 });
  assert.ok(monthView(poor, DEC).ready_to_assign === 10000);
  const part = await fundDec(poor);
  assert.ok(part.writes.join() === 'elec 2026-12 10000,elec 2027-01 17000' && payFundToast(part.plan) === 'Funded $100.00 of $330.00: Electric $100.00 of $330.00 ($80.00 in December, $20.00 in January). Not funded: Electric $230.00', payFundToast(part.plan));
  const left = checkPlan(part.after, DEC, D29);
  assert.ok(brief(left.now) === 'Electric $230.00' && left.now[0].months.length === 1 && left.now[0].months[0].have === 17000 && left.now[0].months[0].before === 10000);
  // December covers its own bill exactly: only January's is asked for, and what January holds is counted after December's bill.
  const exact = checkPlan(decBudget({ scheduled: sched2, dec: { elec: 10000 }, jan: { elec: 15000 } }), DEC, D29);
  assert.ok(brief(exact.now) === 'Electric $250.00' && exact.now[0].ahead === 25000 && exact.now[0].bills.length === 1 && exact.now[0].due === '2027-01-05');
  // December's leftover pays part of January's bill: $180.00 there, $100.00 bill, the other $80.00 carries.
  const carry = checkPlan(decBudget({ scheduled: sched2, dec: { elec: 18000 } }), DEC, D29);
  assert.ok(brief(carry.now) === 'Electric $320.00' && carry.now[0].months[0].have === 8000);
  // January has all of it: only December's own bill is listed, and the row is the plain kind (no months).
  const dec = checkPlan(decBudget({ scheduled: sched2, dec: { elec: 2000 }, jan: { elec: 40000 } }), DEC, D29);
  assert.ok(brief(dec.now) === 'Electric $80.00' && !dec.now[0].months && !dec.now[0].ahead && dec.now[0].billTotal === 10000 && dec.now[0].bills.length === 1);
});

test('next month: overspending carries into the bill\'s month as it is; card overspending that rolls at month end is left out', async () => {
  const jan5 = [bill('e2', 'elec', 40000, '2027-01-05')];
  // Cash: Electric is $80.00 overspent in December (debit), its $400.00 bill is due Jan 5, nothing assigned in January.
  const cash = decBudget({ scheduled: jan5, txs: [{ id: 'o', account_id: 'chk', amount: -8000, date: '2026-12-20', category_id: 'elec', payee: 'Corner Shop' }] });
  assert.ok(avail(cash, DEC, 'elec') === -8000 && avail(cash, JAN, 'elec') === -8000, 'monthView carries the negative Available into January');
  let p = checkPlan(cash, DEC, D29), q = p.now[0].months[0];
  // The row reads as before ($80.00 overspent in January, needs $480.00); the overspending is covered first, in December.
  assert.ok(brief(p.now) === 'Electric $480.00' && q.have === -8000 && q.credit === 0 && p.ahead === 40000 && p.now[0].cover === 8000 && p.now[0].put.map(x => `${x.month} ${x.amount}`).join() === '2026-12 8000,2027-01 40000');
  let f = await fundDec(cash);
  assert.ok(f.writes.join() === 'elec 2026-12 8000,elec 2027-01 40000' && avail(f.after, JAN, 'elec') === 40000 && avail(f.after, DEC, 'elec') === 0 && checkPlan(f.after, DEC, D29).state === 'ok');
  // Overspent with a bill this month too: December's row asks for the overspending (as before), January's bill for itself.
  const both = decBudget({ scheduled: [bill('e1', 'elec', 10000, '2026-12-30'), ...jan5], txs: [{ id: 'o', account_id: 'chk', amount: -8000, date: '2026-12-20', category_id: 'elec', payee: 'Corner Shop' }] });
  p = checkPlan(both, DEC, D29);
  assert.ok(brief(p.now) === 'Electric $580.00' && p.now[0].months.map(m => `${m.amount}/${m.have}`).join() === '18000/-8000,40000/0' && JSON.stringify(P.payBeyondParts(p.now[0])) === '{"bill":10000,"over":8000,"neg":0}');
  f = await fundDec(both);
  assert.ok(f.writes.join() === 'elec 2026-12 18000,elec 2027-01 40000' && checkPlan(f.after, DEC, D29).state === 'ok');
  // On a card, with "roll card overspending" on: the $80.00 moves to Card payoff when December ends, so it is not
  // there on Jan 5. The bill needs its $400.00, not $480.00.
  const cardTx = [{ id: 'o', account_id: 'visa', amount: -8000, date: '2026-12-20', category_id: 'elec', payee: 'Corner Shop' }];
  const rollPrefs = { roll_card_overspending: '1', rolled_through: '2026-11' };
  const card = decBudget({ scheduled: jan5, txs: cardTx, prefs: rollPrefs });
  assert.ok(avail(card, JAN, 'elec') === -8000 && F.planRoll(card, DEC, DEC, 'pay').plan[0].moves.map(m => `${m.id} ${m.amount}`).join() === 'elec 8000');
  p = checkPlan(card, DEC, D29); q = p.now[0].months[0];
  assert.ok(brief(p.now) === 'Electric $400.00' && q.have === 0 && q.credit === 8000, `${brief(p.now)} ${q.have} ${q.credit}`);
  f = await fundDec(card);
  assert.ok(f.writes.join() === 'elec 2027-01 40000' && checkPlan(f.after, DEC, D29).state === 'ok');
  // The roll runs (as autoRoll will): on Jan 5 January holds exactly the bill.
  const rolled = F.planRoll(f.after, DEC, DEC, 'pay').after;
  assert.ok(avail(rolled, JAN, 'elec') === 40000 && !payFunding({ ...rolled, prefs: { ...rolled.prefs, rolled_through: DEC } }, JAN, '2027-01-05').now.some(x => x.id === 'elec'));
  // The same card purchase with rolling off stays in the category: asked for, as cash is.
  const noRoll = checkPlan(decBudget({ scheduled: jan5, txs: cardTx }), DEC, D29);
  assert.ok(brief(noRoll.now) === 'Electric $480.00' && noRoll.now[0].months[0].credit === 0);
  // With a December bill in the window the row asks for December's overspending itself, so nothing is left to roll.
  const cardBoth = checkPlan(decBudget({ scheduled: [bill('e1', 'elec', 10000, '2026-12-30'), ...jan5], txs: cardTx, prefs: rollPrefs }), DEC, D29);
  assert.ok(brief(cardBoth.now) === 'Electric $580.00' && cardBoth.now[0].months.every(m => m.credit === 0));
  f = await fundDec(decBudget({ scheduled: [bill('e1', 'elec', 10000, '2026-12-30'), ...jan5], txs: cardTx, prefs: rollPrefs }));
  assert.ok(F.planRoll(f.after, DEC, DEC, 'pay').plan.length === 0 && checkPlan(f.after, DEC, D29).state === 'ok');
});

test('next month: the Needs sum has a third term for money assigned in January; the "Not listed" note and "You\'re ahead" follow the same rule', () => {
  // Switch on. Car loan: January has $150.00 of its $400.00. Groceries: $400.00 target, $200.00 assigned; December has
  // one payday (Dec 25), so it asks for the whole month's other $200.00.
  const d = decBudget({ split: true, dec: { groc: 20000 }, jan: { rent: 220000, car: 15000 } });
  const p = checkPlan(d, DEC, D29);
  assert.ok(p.n === 1 && brief(p.now) === 'Car loan $250.00 | Groceries $200.00', `${p.n} ${brief(p.now)}`);
  // $450.00 + $0.00 later = the $200.00 below target this month + $250.00 for January's bill.
  assert.ok(p.total === 45000 && p.laterTotal === 0 && p.monthNeed === 20000 && p.beyond === 25000 && p.ahead === 25000 && p.total + p.laterTotal === p.monthNeed + (p.beyond - p.ahead) + p.ahead);
  assert.ok(P.payBeyondWhy(p.now) === "for bills that targets don't cover", 'not used on screen while only the January term is there (beyond - ahead is $0.00)');
  // The note: a bill after the Jan 8 payday, due Jan 20, with January's money counted. Electric $90.00, January has $30.00.
  const sched3 = [bill('s-rent', 'rent', 220000, '2027-01-01'), bill('s-car', 'car', 40000, '2027-01-05'), bill('e3', 'elec', 9000, '2027-01-20')];
  let w = checkPlan(decBudget({ scheduled: sched3, jan: { rent: 220000, car: 40000, elec: 3000 } }), DEC, D29);
  assert.ok(w.state === 'ok' && w.waits.length === 1 && w.waits[0].amount === 6000 && w.waits[0].over === 0 && w.waits[0].due === '2027-01-20');
  assert.ok(P.payWaitsText(w) === 'Not listed: Electric needs $60.00 more by Wed, Jan 20. That is after the Fri, Jan 8 payday, so it can wait for that paycheck.', P.payWaitsText(w));
  // January has the $90.00: no note (the previous release noted $90.00, from December's $0.00).
  w = checkPlan(decBudget({ scheduled: sched3, jan: { rent: 220000, car: 40000, elec: 9000 } }), DEC, D29);
  assert.ok(w.waits.length === 0);
  if (oldP) assert.ok(oldP.payFunding(decBudget({ scheduled: sched3, jan: { rent: 220000, car: 40000, elec: 9000 } }), DEC, D29).waits.length === 1);
  // "You're ahead" (payday still to come this month): a bill of next month that next month covers does not stop it; one it does not cover does.
  const mk = jan => { const x = decBudget({ split: true, jan, scheduled: [bill('s-car', 'car', 40000, '2027-01-02')] }); x.prefs = { ...x.prefs, 'pay:schedule': JSON.stringify([{ id: 'p', name: '', freq: 'semimonthly', days: [15, 31], weekend: 'same' }]) }; return x; };
  const t30 = '2026-12-30';   // paydays Dec 15 and Dec 31, then Jan 15: Car loan's Jan 2 bill is after the Dec 31 payday (a note), not in the window
  assert.ok(payFunding(mk({ car: 40000 }), DEC, t30).payday.date === '2026-12-31' && payFunding(mk({ car: 40000 }), DEC, t30).waits.length === 0 && payAhead(mk({ car: 40000 }), DEC, t30) !== null);
  assert.ok(payFunding(mk({ car: 15000 }), DEC, t30).waits[0].amount === 25000 && payAhead(mk({ car: 15000 }), DEC, t30) === null);
  if (oldP) assert.ok(oldP.payAhead(mk({ car: 40000 }), DEC, t30) === null, 'the previous release: not ahead, for a bill January pays');
});

test('next month: viewing January on Dec 29 still says nothing about paychecks; December\'s share 2 of 2 still asks for December\'s targets', () => {
  const d = decBudget({ split: true, dec: { groc: 10000 }, jan: { rent: 220000, car: 70000 } });
  d.prefs = { ...d.prefs, 'pay:schedule': JSON.stringify([{ id: 'p', name: '', freq: 'biweekly', start: '2026-12-11', weekend: 'before' }]) };   // Dec 11, Dec 25, Jan 8
  assert.ok(payFunding(d, JAN, D29).state === 'hidden' && payFunding(d, JAN, D29).now.length === 0);
  const p = checkPlan(d, DEC, D29), g = p.now.find(x => x.id === 'groc');
  assert.ok(p.n === 2 && p.k === 2 && g.kind === 'share' && g.no === 2 && g.of === 2 && g.amount === 30000 && p.now.length === 1);
});

/** Scheduled occurrences from `t` through `end` dated after `month` (in a budget category): does the window leave the month? */
const leavesMonth = (d, m, t, end) => { const last = B.addMonths(m, 1) + '-01'; return d.scheduled.some(s => { if (!(s.amount < 0) || !s.category_id) return false; let cur = s.next_date < t ? t : s.next_date, raw = s.next_date, i = 0; while (raw <= end && i++ < 400) { if ((raw < t ? t : raw) >= last) return true; const nx = F.advance(raw, s.frequency); if (!(nx > raw)) break; raw = nx; } return false; }); };

test('600 generated budgets: while no bill of the window is dated after the month, every list equals the previous release\'s', { skip: !oldP && 'set PF_OLD to a copy of release 1.75.14\'s src/ to compare' }, tt => {
  let same = 0, sameAll = 0, crossed = 0, differ = 0;
  const strip = p => JSON.stringify({ ...p, ahead: undefined, aheadBy: undefined, reach: undefined });
  for (let seed = 1; seed <= 600; seed++) {
    const { d, t, m } = generated(seed), tag = `seed ${seed}: `;
    // Half of them budget ahead: next month's Assigned for some categories.
    if (seed % 2) d.months = [...d.months, ...d.categories.filter((c, i) => (seed + i) % 3 === 0).map(c => ({ category_id: c.id, month: B.addMonths(m, 1), assigned: ((seed * 37 + c.sort * 1300) % 900) * 100 }))];
    const p = payFunding(d, m, t), o = oldP.payFunding(d, m, t);
    if (!p.payday) { assert.ok(strip(p) === JSON.stringify(o), tag + 'no payday: as before'); continue; }
    const far = (p.payday2 || p.payday).date;
    if (!leavesMonth(d, m, t, p.payday.date)) {
      // Rows, totals, the tile: the same object, key for key.
      assert.ok(p.reach.length === 0 && p.ahead === 0 && JSON.stringify(p.now) === JSON.stringify(o.now) && p.total === o.total && p.beyond === o.beyond && p.state === o.state && JSON.stringify(p.byId) === JSON.stringify(o.byId), tag + 'the window stays in the month: rows as before');
      same++;
      if (!leavesMonth(d, m, t, far)) { assert.ok(strip(p) === JSON.stringify(o), tag + 'no bill through the payday after next leaves the month: everything as before'); sameAll++; }
    } else {
      crossed++;
      if (JSON.stringify(p.now) !== JSON.stringify(o.now)) differ++;
      // Share, whole-month and goal rows never depend on it.
      assert.ok(JSON.stringify(p.now.filter(x => x.kind !== 'bill')) === JSON.stringify(o.now.filter(x => x.kind !== 'bill')), tag + 'target rows as before');
      checkPlan(d, m, t, tag);
    }
  }
  tt.diagnostic(`${same} with the window in the month (${sameAll} through the payday after next), ${crossed} crossing, ${differ} of them differ`);
  assert.ok(same >= 150 && sameAll >= 80 && crossed >= 80 && differ >= 20, `coverage: ${same} with the window in the month (${sameAll} through the payday after next), ${crossed} crossing, ${differ} of them differ`);
});

test('a grid of budgets that are budgeted ahead: Fund all leaves nothing to fund, every cent lands in its bill\'s month, and at the next payday those bills are still paid for', async tt => {
  let n = 0, aheadRuns = 0, mixed = 0, paydayChecks = 0, janRows = 0;
  for (let seed = 1; seed <= 500; seed++) {
    const g = generated(seed), { t, m } = g, tag = `seed ${seed}: `;
    const r = rng(seed * 7919), next = B.addMonths(m, 1);
    // Plenty of money, and next month partly budgeted (never below $0.00, so a later month never holds less than this one).
    const d = { ...g.d, txs: [...g.d.txs, { id: 'rich', account_id: 'chk', amount: 90000000, date: m + '-01', category_id: null, payee: 'Paycheck' }],
      months: [...g.d.months.filter(b => b.category_id !== B.BORROW), ...g.d.categories.filter(() => r() < 0.6).map(c => ({ category_id: c.id, month: next, assigned: Math.floor(r() * 900) * 100 + (r() < 0.3 ? 37 : 0) }))] };
    const p = checkPlan(d, m, t, tag);
    if (p.state !== 'short' && p.state !== 'ok') continue;
    n++;
    const rta = monthView(d, m).ready_to_assign;
    assert.ok(rta >= p.total, tag + 'enough Ready to assign');
    globalThis.__assigns = [];
    const plan = p.total > 0 ? await fundPayday(d, m, p.now) : payFundPlan([], rta, m);
    const writes = globalThis.__assigns.slice(), after = applied(d, writes);
    // What was written is what was shown, month by month.
    const rose = writes.reduce((a, [c, mm, v]) => a + v - asgIn(d, mm, c), 0);
    const roseLater = writes.filter(w => w[1] !== m).reduce((a, [c, mm, v]) => a + v - asgIn(d, mm, c), 0);
    assert.ok(rose === p.total && plan.give === p.total && roseLater === p.ahead && plan.ahead === p.ahead, `${tag}assigned ${rose} of ${p.total}, ${roseLater} of ${p.ahead} in later months`);
    for (const [c, mm, v] of writes) { const x = p.now.find(y => y.id === c); assert.ok(mm === m ? v - asgIn(d, mm, c) === x.amount - (x.ahead || 0) : (x.put || x.months).find(q => q.month === mm).amount === v - asgIn(d, mm, c), tag + x.name + ': each part in its month'); }
    for (const [mm, c] of Object.entries(p.aheadBy)) assert.ok(writes.filter(w => w[1] === mm).reduce((a, [id, , v]) => a + v - asgIn(d, mm, id), 0) === c, tag + mm + ' gets what the list said');
    assert.ok(monthView(after, m).ready_to_assign === rta - p.total, tag + 'Ready to assign falls by the total, whichever month the money went into');
    if (p.ahead > 0) { aheadRuns++; janRows += p.now.filter(x => x.ahead > 0).length; if (p.now.some(x => x.ahead > 0 && x.ahead < x.amount)) mixed++; }
    const q = checkPlan(after, m, t, tag + 'after Fund all: ');
    assert.ok(q.state === 'ok' && q.total === 0 && q.now.length === 0, tag + 'nothing left to fund: ' + brief(q.now));
    assert.ok(JSON.stringify(q.waits) === JSON.stringify(payFunding(after, m, t).waits));
    // Today is the next payday, the same books: a bill category asks for exactly what the "Not listed" note said
    // it would, so nothing that was in today's window is short again. (On the page of the month that payday is in.)
    const t2 = p.payday.date, m2 = t2.slice(0, 7), at = payFunding(after, m2, t2);
    for (const c of d.categories) {
      const then = at.now.find(x => x.id === c.id && x.kind === 'bill')?.amount || 0, said = q.waits.find(w => w.id === c.id)?.amount || 0;
      if (at.window[c.id] || said) { paydayChecks++; assert.ok(then === said, `${tag}${c.name}: on ${t2} it asks for ${then}; the note said ${said}`); }
    }
  }
  tt.diagnostic(`${n} budgets, ${aheadRuns} with money for a later month (${janRows} rows, ${mixed} budgets with a row in two months), ${paydayChecks} categories checked at the next payday`);
  assert.ok(n >= 400 && aheadRuns >= 60 && mixed >= 5 && paydayChecks >= 300, `coverage: ${n} budgets, ${aheadRuns} with money for a later month (${janRows} rows, ${mixed} budgets with a row in two months), ${paydayChecks} categories checked at the next payday`);
});

test('next month: more rows than a toast names: where the money went is said once for all of it', () => {
  const names = ['Rent', 'Car loan', 'Electric', 'Internet', 'Phone', 'Water', 'Gym', 'Car insurance'];
  const cats = [...names.map((n, i) => ['k' + i, n, 'Bills', 0]), ['pay', 'Card payoff', 'Cards', 0]];
  const d = decBudget({ cats, scheduled: names.map((n, i) => bill('s' + i, 'k' + i, 1000 * (i + 1), i < 2 ? '2026-12-30' : '2027-01-0' + i)) });
  d.months = []; d.txs = d.txs.filter(x => x.id === 'in');
  const p = checkPlan(d, DEC, D29), plan = payFundPlan(p.now, monthView(d, DEC).ready_to_assign, DEC);
  assert.ok(p.now.length === 8 && p.total === 36000 && p.ahead === 33000 && plan.ahead === 33000);
  assert.ok(payFundToast(plan) === 'Funded $360.00 before payday: Car loan $20.00, Rent $10.00, Electric $30.00 in January, Internet $40.00 in January, Phone $50.00 in January, Water $60.00 in January, 2 more ($150.00); $330.00 of the $360.00 in January', payFundToast(plan));
});

test('a closed month: money for January\'s bill is not written either, and the plan says which month is closed', async () => {
  const d = decBudget({ jan: { rent: 220000, car: 15000 }, prefs: { closed_through: DEC } });
  const f = await fundDec(d);
  assert.ok(f.writes.length === 0 && f.plan.give === 0 && f.plan.closed === B.monthLabel(DEC) && payFundToast(f.plan) === `Nothing funded: ${B.monthLabel(DEC)} is closed`);
});

// ---- QA round on the next-month rule: words around it, and the holes a mutation run found ---------------------
const cardSpend = (amount, date, id = 'o') => ({ id, account_id: 'visa', amount: -amount, date, category_id: 'elec', payee: 'Corner Shop' });
const cashSpend = (amount, date, id = 'o') => ({ id, account_id: 'chk', amount: -amount, date, category_id: 'elec', payee: 'Corner Shop' });
const ROLL = { roll_card_overspending: '1', rolled_through: '2026-11' };
const RENTCAR = [bill('s-rent', 'rent', 220000, '2027-01-01'), bill('s-car', 'car', 40000, '2027-01-05')], RENTCARJAN = { rent: 220000, car: 40000 };

test('hole #10: card overspending dated in the bill\'s own month is not counted as rolled out before the bill', () => {
  const jan5 = [bill('e2', 'elec', 40000, '2027-01-05')];
  // Rolling on. A card purchase dated Jan 2 (already entered) overspends January: January's roll runs when January ends, after the Jan 5 bill.
  const own = decBudget({ scheduled: jan5, txs: [cardSpend(8000, '2027-01-02')], prefs: ROLL });
  assert.ok(F.planRoll(own, DEC, JAN, 'pay').plan.map(x => `${x.month} ${x.moves.map(m => m.amount)}`).join() === '2027-01 8000', 'the engine would roll it at the end of January');
  let p = checkPlan(own, DEC, D29), q = p.now[0].months[0];
  assert.ok(brief(p.now) === 'Electric $480.00' && q.have === -8000 && q.credit === 0, `${brief(p.now)} have ${q.have} credit ${q.credit}`);
  // December's $80.00 rolls before the bill, January's $30.00 does not.
  const both = decBudget({ scheduled: jan5, txs: [cardSpend(8000, '2026-12-20'), cardSpend(3000, '2027-01-02', 'o2')], prefs: ROLL });
  p = checkPlan(both, DEC, D29); q = p.now[0].months[0];
  assert.ok(brief(p.now) === 'Electric $430.00' && q.have === -3000 && q.credit === 8000, `${brief(p.now)} have ${q.have} credit ${q.credit}`);
  // The same for a bill that waits for the next paycheck (the note's amount).
  const waits = checkPlan(decBudget({ scheduled: [...RENTCAR, bill('e3', 'elec', 40000, '2027-01-20')], jan: RENTCARJAN, txs: [cardSpend(8000, '2026-12-20'), cardSpend(3000, '2027-01-02', 'o2')], prefs: ROLL }), DEC, D29);
  assert.ok(waits.waits[0].amount === 43000 && waits.waits[0].over === 3000 && waits.waits[0].why.credit === 8000 && waits.waits[0].why.have === -3000);
});

test('hole #21: "after funding these" is the page\'s Ready to assign once each part is assigned in its own month, borrows included', async tt => {
  let n = 0, aheadN = 0, borrowed = 0, off = 0;
  for (let seed = 1; seed <= 400; seed++) {
    const g = generated(seed), { t, m } = g, r = rng(seed * 104729), next = B.addMonths(m, 1);
    // Next month partly budgeted, and (every third) money borrowed from the two months after this one.
    const d = { ...g.d, months: [...g.d.months, ...g.d.categories.filter(() => r() < 0.5).map(c => ({ category_id: c.id, month: next, assigned: Math.floor(r() * 600) * 100 })),
      ...(seed % 3 === 0 && !g.far ? [{ category_id: B.BORROW, month: next, assigned: -20000 }, { category_id: B.BORROW, month: B.addMonths(m, 2), assigned: -30000 }] : [])] };
    const p = payFunding(d, m, t);
    if (p.state !== 'short') continue;
    const rta = monthView(d, m).ready_to_assign, plan = payFundPlan(p.now, rta, m);
    if (!(plan.give > 0)) continue;
    n++;
    globalThis.__assigns = [];
    await fundPayday(d, m, p.now);
    const writes = globalThis.__assigns.slice(), after = applied(d, writes);
    // Each write is in the month the plan names for it, and the figure shown before is the figure the page has after.
    const want = plan.parts.flatMap(q => (q.by || [{ month: m, give: q.give }]).filter(b => b.give > 0).map(b => `${q.id} ${b.month || m} ${asgIn(d, b.month || m, q.id) + b.give}`));
    assert.ok(writes.map(w => w.join(' ')).join() === want.join(), `seed ${seed}: writes ${writes.map(w => w.join(' ')).join()} / plan ${want.join()}`);
    assert.ok(payFundAfter(d, m, plan) === monthView(after, m).ready_to_assign, `seed ${seed}: shown ${payFundAfter(d, m, plan)}, the page then has ${monthView(after, m).ready_to_assign}`);
    if (plan.ahead > 0) { aheadN++; if (d.months.some(b => b.category_id === B.BORROW)) borrowed++; if (monthView(after, m).ready_to_assign !== rta - plan.give) off++; }
  }
  tt.diagnostic(`${n} plans, ${aheadN} with money for a later month, ${borrowed} of them with borrowed money, ${off} where Ready to assign does not fall cent for cent`);
  assert.ok(n >= 150 && aheadN >= 25 && borrowed >= 5, `coverage: ${n} plans, ${aheadN} ahead, ${borrowed} with borrows`);
});

// ---- The "Not listed" note says what an amount beyond the bills is (QA D3) ------------------------------------
const noteOf = o => { const p = checkPlan(decBudget({ scheduled: [...RENTCAR, ...(o.scheduled || [bill('e3', 'elec', o.bill ?? 5702, '2027-01-20')])], ...o, jan: { ...RENTCARJAN, ...(o.jan || {}) } }), DEC, o.t || D29); return { p, w: p.waits[0], text: P.payWaitsText(p) }; };
const TAIL = ' That is after the Fri, Jan 8 payday, so it can wait for that paycheck.';
test('D3: an amount beyond the waiting bill is named as the overspending this page shows only when it is that', () => {
  // Nothing overspent in December, January's Assigned is -$236.75: the page shows no overspending, and none is named.
  let x = noteOf({ bill: 71800, jan: { elec: -23675 } });
  assert.ok(avail(decBudget({ jan: { elec: -23675 } }), DEC, 'elec') === 0 && x.w.amount === 95475 && x.w.over === 23675);
  assert.ok(x.text === 'Not listed: Electric needs $954.75 more by Wed, Jan 20: its $718.00 bill and the $236.75 its Available in January is below $0.00.' + TAIL, x.text);
  // $94.11 overspent in December (cash), January has the bill's $57.02 assigned: January's Available is -$37.09.
  x = noteOf({ txs: [cashSpend(9411, '2026-12-20')], jan: { elec: 5702 } });
  assert.ok(x.w.amount === 9411 && x.w.over === 3709 && x.w.why.now === 9411);
  assert.ok(x.text === 'Not listed: Electric needs $94.11 more by Wed, Jan 20: its $57.02 bill and the $37.09 its Available in January is below $0.00, which counts the $94.11 it is overspent now.' + TAIL, x.text);
  // January has $100.00 assigned: Available $5.89 there. Less than the bill is asked for, and the overspending is in it.
  x = noteOf({ txs: [cashSpend(9411, '2026-12-20')], jan: { elec: 10000 } });
  assert.ok(x.w.amount === 5113 && x.w.over === 0);
  assert.ok(x.text === 'Not listed: Electric needs $51.13 more by Wed, Jan 20: its $57.02 bill, less its Available in January, $5.89, which counts the $94.11 it is overspent now.' + TAIL, x.text);
  // Nothing in January: its Available there is December's, so the overspending is the one on this page (as in 1.75.14).
  x = noteOf({ txs: [cashSpend(9411, '2026-12-20')] });
  assert.ok(!x.w.why && x.text === 'Not listed: Electric needs $151.13 more by Wed, Jan 20: its $57.02 bill and the $94.11 it is overspent.' + TAIL, x.text);
  // Not overspent, partly budgeted: the plain note.
  x = noteOf({ jan: { elec: 2000 } });
  assert.ok(!x.w.why && x.text === 'Not listed: Electric needs $37.02 more by Wed, Jan 20.' + TAIL, x.text);
  // On a card with rolling on: the $80.00 leaves the category when December ends. January's Assigned is -$30.00, or $50.00.
  x = noteOf({ bill: 40000, txs: [cardSpend(8000, '2026-12-20')], prefs: ROLL, jan: { elec: -3000 } });
  assert.ok(x.text === 'Not listed: Electric needs $430.00 more by Wed, Jan 20: its $400.00 bill and the $30.00 its Available in January is below $0.00 once $80.00 of card overspending has moved to Card payoff.' + TAIL, x.text);
  x = noteOf({ bill: 40000, txs: [cardSpend(8000, '2026-12-20')], prefs: ROLL, jan: { elec: 5000 } });
  assert.ok(x.text === 'Not listed: Electric needs $350.00 more by Wed, Jan 20: its $400.00 bill, less its Available in January, $50.00 once $80.00 of card overspending has moved to Card payoff.' + TAIL, x.text);
  // A bill in the window too (Dec 30, listed now): what January is short before the waiting bill, once December's is funded and paid.
  x = noteOf({ scheduled: [bill('e1', 'elec', 10000, '2026-12-30'), bill('e3', 'elec', 10000, '2027-01-20')], dec: { elec: 2000 }, jan: { elec: -5000 } });
  assert.ok(brief(x.p.now) === 'Electric $80.00' && x.w.amount === 15000 && x.w.over === 5000 && x.w.why.kind === 'short');
  assert.ok(x.text === 'Not listed: Electric needs $150.00 more by Wed, Jan 20: its $100.00 bill and $50.00 more that the category is short before that bill.' + TAIL, x.text);
  // Two notes: the same words in brackets.
  x = noteOf({ scheduled: [bill('e3', 'elec', 5702, '2027-01-20'), bill('g3', 'groc', 3000, '2027-01-21')], txs: [cashSpend(9411, '2026-12-20')], jan: { elec: 5702, groc: -45000 } });   // Groceries: December holds $400.00, January's Assigned is -$450.00
  assert.ok(x.text === 'Not listed, because they are due after the Fri, Jan 8 payday and can wait for that paycheck: Electric $94.11 by Wed, Jan 20 (its $57.02 bill and the $37.09 its Available in January is below $0.00, which counts the $94.11 it is overspent now) · Groceries $80.00 by Thu, Jan 21 (its $30.00 bill and the $50.00 its Available in January is below $0.00).', x.text);
  // Waiting bills in two months (today Dec 20: payday Dec 25, then Jan 8), the category $50.00 overspent, January has the rest.
  const two = decBudget({ scheduled: [...RENTCAR, bill('e1', 'elec', 10000, '2026-12-28'), bill('e2', 'elec', 10000, '2027-01-07')], jan: { ...RENTCARJAN, elec: 20000 }, txs: [cashSpend(5000, '2026-12-10')] });
  const p2 = checkPlan(two, DEC, '2026-12-20');
  assert.ok(p2.payday.date === '2026-12-25' && p2.waits[0].amount === 15000 && p2.waits[0].over === 0 && p2.waits[0].why.kind === 'counted');
  assert.ok(P.payWaitsText(p2) === 'Not listed: Electric needs $150.00 more by Mon, Dec 28, counting the $50.00 it is overspent now. That is after the Fri, Dec 25 payday, so it can wait for that paycheck.', P.payWaitsText(p2));
});

test('N2: waiting bills in two months, the later one covered by its own month: the note names only the bill that is short and the overspending the page shows', () => {
  // Today Dec 20 (payday Dec 25, then Jan 8). Phone is $253.58 overspent; $61.50 bills on Dec 28 and Jan 7; January has its bill's $61.50.
  const cats = AHEADCATS.map(c => (c[0] === 'elec' ? ['elec', 'Phone', 'Bills', 0] : c));
  const mk = jan => decBudget({ cats, scheduled: [...RENTCAR, bill('e1', 'elec', 6150, '2026-12-28'), bill('e2', 'elec', 6150, '2027-01-07')], jan: { ...RENTCARJAN, elec: jan }, txs: [cashSpend(25358, '2026-12-10')] });
  const TAIL25 = ' That is after the Fri, Dec 25 payday, so it can wait for that paycheck.';
  let d = mk(6150), p = checkPlan(d, DEC, '2026-12-20'), w = p.waits[0];
  assert.ok(avail(d, DEC, 'elec') === -25358 && avail(d, JAN, 'elec') === -25358 + 6150 && p.waits.length === 1);
  assert.ok(w.amount === 31508 && w.bills === 6150 && w.over === 25358 && w.count === 1 && w.due === '2026-12-28' && w.last === '2026-12-28' && !w.why, JSON.stringify(w));
  assert.ok(P.payWaitsText(p) === 'Not listed: Phone needs $315.08 more by Mon, Dec 28: its $61.50 bill and the $253.58 it is overspent.' + TAIL25, P.payWaitsText(p));
  // In a list of several: the same figure.
  assert.ok(P.payWaitsText({ ...p, waits: [w, { ...w, name: 'Zzz' }] }).includes('Phone $315.08 by Mon, Dec 28 (with the $253.58 it is overspent)'));
  // Carried out: with $315.08 assigned in December and the Dec 28 bill paid, January's bill is covered by January's money.
  const paid = { ...d, months: [...d.months.filter(b => !(b.category_id === 'elec' && b.month === DEC)), { category_id: 'elec', month: DEC, assigned: 31508 }], txs: [...d.txs, cashSpend(6150, '2026-12-28', 'paid')] };
  assert.ok(avail(paid, DEC, 'elec') === 0 && avail(paid, JAN, 'elec') === 6150);
  // January has only $20.00 of its bill: both bills are short, the second by $41.50, so no two parts make the
  // amount ($61.50 + $41.50 + $253.58). The note states no split, only that the overspending is counted.
  d = mk(2000); p = checkPlan(d, DEC, '2026-12-20'); w = p.waits[0];
  assert.ok(w.amount === 35658 && w.bills + w.over === w.amount && w.count === 2 && w.why.kind === 'counted', JSON.stringify(w));
  assert.ok(P.payWaitsText(p) === 'Not listed: Phone needs $356.58 more for 2 bills from Mon, Dec 28 to Thu, Jan 7, counting the $253.58 it is overspent now.' + TAIL25, P.payWaitsText(p));
  // January has nothing: every bill is short in full, and the note is as before.
  d = mk(0); p = checkPlan(d, DEC, '2026-12-20');
  assert.ok(P.payWaitsText(p) === 'Not listed: Phone needs $376.58 more for 2 bills from Mon, Dec 28 to Thu, Jan 7: $123.00 for its bills and the $253.58 it is overspent.' + TAIL25, P.payWaitsText(p));
});

/** The scheduled bills of a category dated after `from` through `to` (an overdue one counts as today, never here). */
const billsBetween = (d, id, from, to) => { let total = 0, n = 0; for (const s of d.scheduled) { if (s.category_id !== id || !(s.amount < 0) || s.transfer_to && !s.category_id) continue; let cur = s.next_date, i = 0; while (cur <= to && i++ < 400) { if (cur > from) { total += -s.amount; n++; } const nx = F.advance(cur, s.frequency); if (!(nx > cur)) break; cur = nx; } } return { total, n }; };
test('D3 over generated budgets: every note beyond its bills says why; "it is overspent" is only ever this page\'s overspending', tt => {
  const C = { notes: 0, page: 0, month: 0, short: 0, counted: 0, notCounted: 0, plain: 0, credit: 0 };
  for (let seed = 1; seed <= 1500; seed++) {
    const g = generated(seed), { t, m } = g, r = rng(seed * 31337), next = B.addMonths(m, 1);
    const d = { ...g.d, prefs: { ...g.d.prefs, ...(seed % 4 === 0 ? { roll_card_overspending: '1', rolled_through: B.addMonths(m, -1) } : {}) },
      months: [...g.d.months, ...g.d.categories.filter(() => r() < 0.6).map(c => ({ category_id: c.id, month: next, assigned: r() < 0.25 ? -Math.floor(r() * 300) * 100 - 25 : Math.floor(r() * 700) * 100 + (r() < 0.3 ? 37 : 0) }))] };
    const p = payFunding(d, m, t);
    for (const w of p.waits) {
      C.notes++;
      const tag = `seed ${seed} ${w.name}: `, text = P.payWaitsText({ ...p, waits: [w] }), a0 = avail(d, m, w.id), win = p.window[w.id] || [];
      const aft = billsBetween(d, w.id, p.payday.date, p.payday2.date), y = w.why;
      assert.ok(w.bills + w.over === w.amount && w.bills > 0 && w.over >= 0, tag + 'parts');
      const names = / it is overspent\./.test(text), says = names || /its Available in |more that the category is short|counting the /.test(text);
      // "the $X it is overspent" (no "now"): X is exactly what this page shows.
      if (names) { C.page++; assert.ok(!y && a0 < 0 && w.over === -a0 && text.includes(`and the ${$(-a0)} it is overspent.`), tag + text); }
      // More than the bills, or an overspent category with nothing listed now: the note says why.
      // (Not when the overspending is no bigger than card overspending that moves out before the bill without being that very amount: no true words for it.)
      if (w.amount > aft.total || (a0 < 0 && !win.length && !(y?.kind === 'counted' && y.credit >= y.now && y.moved !== y.now))) assert.ok(says, tag + 'no reason given: ' + text);
      if (!says) { C.plain++; assert.ok(w.over === 0 && w.amount <= aft.total, tag + text); }
      if (!y) continue;
      assert.ok(y.n === aft.n, tag + 'the waiting bills are counted');
      if (y.kind === 'month') {
        C.month++; if (y.credit > 0) C.credit++;
        // Every figure of the sentence, from the engine: that month's Available (what a roll moves out before then added), the bills, the sum.
        assert.ok(!win.length && y.month > m && y.have === avail(d, y.month, w.id) + y.credit && y.billTotal === aft.total && y.now === Math.max(0, -a0), tag + 'figures');
        assert.ok(w.amount === y.billTotal - y.have && w.over === Math.max(0, -y.have), tag + 'adds up');
        if (y.credit > 0) assert.ok(d.prefs.roll_card_overspending === '1' && text.includes(`once ${$(y.credit)} of card overspending has moved to Card payoff`), tag + text);
        else if (y.now > 0) {
          // "which counts the $X it is overspent now": that month's Available is this month's plus what is assigned and spent in between.
          const between = d.months.filter(b => b.category_id === w.id && b.month > m && b.month <= y.month).reduce((s, b) => s + b.assigned, 0) + d.txs.filter(x => x.category_id === w.id && x.date.slice(0, 7) > m && x.date.slice(0, 7) <= y.month).reduce((s, x) => s + x.amount, 0);
          assert.ok(y.have === a0 + between && text.includes(`, which counts the ${$(y.now)} it is overspent now`), tag + text);
        }
        assert.ok(text.includes(y.have < 0 ? `and the ${$(-y.have)} its Available in ${B.monthLabel(y.month).split(' ')[0]} is below $0.00` : `, less its Available in ${B.monthLabel(y.month).split(' ')[0]}, ${$(y.have)}`), tag + text);
      } else if (y.kind === 'short') { C.short++; assert.ok(w.over > 0 && w.bills === aft.total && text.includes(`and ${$(w.over)} more that the category is short before`), tag + text); }
      else if (y.credit >= y.now) { C.counted++; C.notCounted++; assert.ok(w.over === 0 && a0 < 0 && !win.length && (y.moved === y.now ? text.includes(`, not counting the ${$(-a0)} it is overspent now, which is on a card and moves to Card payoff before then. That is after`) : !says), tag + text); }
      else { C.counted++; assert.ok(w.over === 0 && a0 < 0 && !win.length && text.includes(`, counting the ${$(-a0)} it is overspent now`), tag + text); }
    }
  }
  tt.diagnostic(JSON.stringify(C));
  assert.ok(C.notes >= 300 && C.page >= 20 && C.month >= 40 && C.short >= 3 && C.plain >= 100 && C.credit >= 1, 'coverage: ' + JSON.stringify(C));
});

// ---- A monthly target and a next-month bill in one category (QA D5) -------------------------------------------
test('D5: a waiting target that would cover the category\'s next-month bill says so only when it would', async tt => {
  // Car loan: target $400.00, December Assigned $0.00 (nothing spent), January Assigned $150.00, bill $400.00 Jan 5.
  const mk = (jan, dec = 0, sched = [bill('s-rent', 'rent', 220000, '2027-01-01'), bill('s-car', 'car', 40000, '2027-01-05')]) => { const d = decBudget({ split: true, jan: { rent: 220000, car: jan }, dec: { car: dec }, scheduled: sched }); d.txs = d.txs.filter(x => x.id !== 'c'); return d; };
  let d = mk(15000), p = checkPlan(d, DEC, D29);
  const lat = () => p.later.find(x => x.id === 'car'), now = () => p.now.find(x => x.id === 'car');
  assert.ok(now().amount === 25000 && now().ahead === 25000 && lat().amount === 40000 && lat().covers === true && p.total + p.laterTotal === 65000);
  // Assigning December's $400.00 alone: the row for January's bill is gone.
  assert.ok(!payFunding(setAssigned(d, 'car', 40000, DEC), DEC, D29).now.some(x => x.id === 'car'));
  // December already has $300.00 of the target and January is $150.00 overspent by a negative Assigned: the other $100.00 would not cover the $250.00.
  d = mk(-15000, 30000); p = checkPlan(d, DEC, D29);
  assert.ok(now().amount === 25000 && lat().amount === 10000 && !('covers' in lat()));
  assert.ok(payFunding(setAssigned(d, 'car', 40000, DEC), DEC, D29).now.find(x => x.id === 'car').amount === 15000);
  // Generated budgets: `covers` is exactly "this amount assigned in this month alone, and the category's row above is gone".
  let yes = 0, no = 0, rolled = 0;
  for (let seed = 1; seed <= 2500; seed++) {
    const g = generated(seed), { t, m } = g, r = rng(seed * 2741), next = B.addMonths(m, 1);
    const g2 = { ...g.d, prefs: { ...g.d.prefs, 'pay:split': '1', ...(seed % 3 === 0 ? { roll_card_overspending: '1', rolled_through: B.addMonths(m, -1) } : {}) },
      txs: [...g.d.txs, { id: 'rich', account_id: 'chk', amount: 90000000, date: m + '-01', category_id: null, payee: 'Paycheck' }],
      months: [...g.d.months, ...g.d.categories.filter(() => r() < 0.6).map(c => ({ category_id: c.id, month: next, assigned: r() < 0.15 ? -Math.floor(r() * 200) * 100 : Math.floor(r() * 700) * 100 }))] };
    const q = payFunding(g2, m, t);
    for (const x of q.later) {
      const row = q.now.find(y => y.id === x.id && y.ahead > 0);
      if (!row) { assert.ok(!x.covers, `seed ${seed} ${x.name}: covers without a row for a later month`); continue; }
      const after = payFunding(setAssigned(g2, x.id, asgIn(g2, m, x.id) + x.amount, m), m, t), still = after.now.find(y => y.id === x.id && y.kind === 'bill');
      if (x.covers) { yes++; if (g2.prefs.roll_card_overspending) rolled++; assert.ok(!still, `seed ${seed} ${x.name}: said to cover, and ${$(still?.amount)} is still asked`); }
      else { no++; if (!row.months.some(k => k.credit > 0)) assert.ok(still, `seed ${seed} ${x.name}: not said to cover, and the row is gone`); }
    }
  }
  tt.diagnostic(`${yes} waiting targets that would cover their later bills (${rolled} with rolling on), ${no} that would not`);
  assert.ok(yes >= 15 && no >= 15 && rolled >= 2, `coverage: ${yes} cover, ${no} do not, ${rolled} with rolling on`);
});

// ---- This month's overspending is covered first (the owner's decision) -------------------------------------------
// PF_PREV=<a copy of commit fe5c980's src/, the rule before it>: totals and rows are compared with that rule's.
const PREV = process.env.PF_PREV ? pathToFileURL(process.env.PF_PREV.replace(/\/?$/, '/')).href : null;
const prevP = PREV ? await import(PREV + 'payfund.js') : null;
const RENT1200 = [bill('s-rent', 'rent', 120000, '2027-01-01'), bill('s-car', 'car', 40000, '2027-01-05')];
const OVER50 = [{ id: 'o', account_id: 'chk', amount: -5000, date: '2026-12-20', category_id: 'rent', payee: 'Corner Shop' }];
const putOf = x => (x.put || []).map(q => `${q.month} ${q.amount}${q.cover ? ' cover' : ''}`).join();

test('cover first: Rent is $50.00 overspent in December, its $1,200.00 bill is due in January and January holds $650.00: $50.00 into December, $500.00 into January', async () => {
  const d = decBudget({ scheduled: RENT1200, txs: OVER50, jan: { rent: 70000, car: 40000 } });
  assert.ok(avail(d, DEC, 'rent') === -5000 && avail(d, JAN, 'rent') === 65000 && asgIn(d, JAN, 'rent') === 70000);
  const p = checkPlan(d, DEC, D29), x = p.now[0], rta = monthView(d, DEC).ready_to_assign;
  assert.ok(brief(p.now) === 'Rent $550.00' && x.cover === 5000 && x.coverOf === 5000 && x.ahead === 50000 && putOf(x) === '2026-12 5000 cover,2027-01 50000', `${brief(p.now)} ${putOf(x)}`);
  // The row still reads as January's page has it: $650.00 set aside, $550.00 missing for the $1,200.00 bill.
  assert.ok(x.months.length === 1 && x.months[0].month === JAN && x.months[0].have === 65000 && x.months[0].amount === 55000 && x.billTotal === 120000 && x.due === '2027-01-01');
  assert.ok(p.total === 55000 && p.ahead === 50000 && JSON.stringify(p.aheadBy) === '{"2027-01":50000}');
  // Rent's target is met, so none of it is Below target: $50.00 is overspending, $500.00 is for January's bill.
  assert.ok(x.toTarget === 0 && x.beyond === 55000 && JSON.stringify(P.payBeyondParts(x)) === '{"bill":0,"over":5000,"neg":0}');
  if (prevP) { const o = prevP.payFunding(d, DEC, D29); assert.ok(o.total === 55000 && o.now[0].ahead === 55000 && JSON.stringify(o.now[0].months) === JSON.stringify(x.months), 'the rule before: the same $550.00, all of it into January'); }
  // Where a smaller give goes: December's overspending first.
  const part = (give) => P.payPart(x, give).by.map(q => `${q.month} ${q.give}${q.cover ? ' cover' : ''}${q.here ? ' here' : ''}`).join();
  assert.ok(part(3000) === '2026-12 3000 cover here' && P.payWhere(P.payPart(x, 3000).by) === '' && part(20000) === '2026-12 5000 cover here,2027-01 15000' && P.payWhere(P.payPart(x, 20000).by) === ' ($50.00 in December, $150.00 in January)');
  const f = await fundDec(d);
  assert.ok(f.writes.join() === 'rent 2026-12 225000,rent 2027-01 120000', f.writes.join());
  assert.ok(f.label === 'Funded $550.00 before payday ($50.00 in December, $500.00 in January)' && payFundToast(f.plan) === 'Funded $550.00 before payday: Rent $550.00 ($50.00 in December, $500.00 in January)', `${f.label} / ${payFundToast(f.plan)}`);
  // December is no longer overspent, January holds exactly the bill, Ready to assign fell by exactly the amount, nothing is left to fund.
  assert.ok(avail(f.after, DEC, 'rent') === 0 && avail(f.after, JAN, 'rent') === 120000 && monthView(f.after, DEC).ready_to_assign === rta - 55000 && payFundAfter(d, DEC, f.plan) === rta - 55000);
  const q = checkPlan(f.after, DEC, D29);
  assert.ok(q.state === 'ok' && q.total === 0 && q.waits.length === 0);
  // $30.00 funded only: all of it into December; the row then asks for the other $20.00 there and January's $500.00.
  globalThis.__assigns = [];
  await P.payAssign(d, DEC, [P.payPart(x, 3000)]);
  const some = applied(d, globalThis.__assigns), y = checkPlan(some, DEC, D29).now[0];
  assert.ok(globalThis.__assigns.map(w => w.join(' ')).join() === 'rent 2026-12 223000' && y.amount === 52000 && y.cover === 2000 && y.coverOf === 2000 && putOf(y) === '2026-12 2000 cover,2027-01 50000');
});

test('cover first: January covers the bill ($1,200.00 Available there): nothing is asked, the overspending alone is not a Before payday item', () => {
  const d = decBudget({ scheduled: RENT1200, txs: OVER50, jan: { rent: 125000, car: 40000 } });
  assert.ok(avail(d, DEC, 'rent') === -5000 && avail(d, JAN, 'rent') === 120000);
  const p = checkPlan(d, DEC, D29);
  assert.ok(p.state === 'ok' && p.now.length === 0 && p.total === 0 && p.billCount === 2);
});

test('cover first: January is $30.00 short and December $50.00 overspent: the $30.00 goes into December, where it covers part of the overspending and carries over', async () => {
  const d = decBudget({ scheduled: RENT1200, txs: OVER50, jan: { rent: 122000, car: 40000 } });
  const p = checkPlan(d, DEC, D29), x = p.now[0];
  assert.ok(brief(p.now) === 'Rent $30.00' && x.cover === 3000 && x.coverOf === 5000 && !x.ahead && putOf(x) === '2026-12 3000 cover' && p.ahead === 0 && JSON.stringify(p.aheadBy) === '{}');
  assert.ok(x.months.length === 1 && x.months[0].have === 117000 && x.months[0].amount === 3000, 'the row reads as January has it: $1,170.00 set aside, $30.00 missing');
  const f = await fundDec(d);
  assert.ok(f.writes.join() === 'rent 2026-12 223000' && f.label === 'Funded $30.00 before payday' && payFundToast(f.plan) === 'Funded $30.00 before payday: Rent $30.00', `${f.writes.join()} ${f.label}`);
  assert.ok(avail(f.after, DEC, 'rent') === -2000 && avail(f.after, JAN, 'rent') === 120000 && checkPlan(f.after, DEC, D29).state === 'ok');
});

test('cover first: the part assigned in this month counts toward this month\'s target; now + later = need + beyond, and funding leaves later as it is', async () => {
  // Rent's target is $2,300.00 with $2,200.00 assigned ($100.00 below target), $50.00 overspent, January $550.00 short.
  const cats = [['rent', 'Rent', 'Bills', 230000], ...AHEADCATS.slice(1)];
  const d = decBudget({ split: true, cats, scheduled: RENT1200, txs: OVER50, jan: { rent: 70000, car: 40000 } });
  const p = checkPlan(d, DEC, D29), x = p.now.find(y => y.id === 'rent'), l = p.later.find(y => y.id === 'rent');
  assert.ok(x.need === 10000 && x.amount === 55000 && x.cover === 5000 && x.toTarget === 5000 && x.beyond === 50000 && x.ahead === 50000 && l.amount === 5000 && !l.covers, `${x.toTarget} ${x.beyond} ${l?.amount}`);
  assert.ok(JSON.stringify(P.payBeyondParts(x)) === '{"bill":0,"over":0,"neg":0}' && JSON.stringify(p.byId.rent) === '{"kind":"bill","now":55000,"later":5000,"need":10000,"ahead":50000,"cover":5000}', JSON.stringify(p.byId.rent));
  if (prevP) { const o = prevP.payFunding(d, DEC, D29), ox = o.now.find(y => y.id === 'rent'); assert.ok(ox.amount === 55000 && ox.toTarget === 0 && ox.beyond === 55000 && o.later.find(y => y.id === 'rent').amount === 10000 && o.total + o.laterTotal - o.beyond === p.total + p.laterTotal - p.beyond, 'before: $0.00 of it counted toward the target, $100.00 waited'); }
  const f = await fundDec(d, [x]);
  const q = checkPlan(f.after, DEC, D29);
  assert.ok(!q.now.some(y => y.id === 'rent') && q.later.find(y => y.id === 'rent').amount === 5000 && q.laterTotal === p.laterTotal, 'the $50.00 that waits is still what waits');
  // A target bigger than everything asked: the waiting $1,950.00, assigned in December instead, would cover the bill too.
  const big = checkPlan(decBudget({ split: true, cats: [['rent', 'Rent', 'Bills', 420000], ...AHEADCATS.slice(1)], scheduled: RENT1200, txs: OVER50, jan: { rent: 70000, car: 40000 } }), DEC, D29);
  const bl = big.later.find(y => y.id === 'rent');
  assert.ok(bl.amount === 195000 && bl.covers === true && big.now.find(y => y.id === 'rent').toTarget === 5000);
});

test('cover first: not while a month-end roll moves card overspending out of the category, and not with a bill in this month', async () => {
  // On a card with rolling on: the $50.00 moves to Card payoff when December ends. Nothing is covered here; January is asked $500.00.
  const cardTx = [{ id: 'o', account_id: 'visa', amount: -5000, date: '2026-12-20', category_id: 'rent', payee: 'Corner Shop' }];
  const card = decBudget({ scheduled: RENT1200, txs: cardTx, jan: { rent: 70000, car: 40000 }, prefs: { roll_card_overspending: '1', rolled_through: '2026-11' } });
  let p = checkPlan(card, DEC, D29), x = p.now[0];
  assert.ok(brief(p.now) === 'Rent $500.00' && !x.cover && !x.put && x.ahead === 50000 && x.months[0].credit === 5000);
  let f = await fundDec(card);
  assert.ok(f.writes.join() === 'rent 2027-01 120000');
  // The same card purchase with rolling off stays in the category: covered first, as cash is.
  p = checkPlan(decBudget({ scheduled: RENT1200, txs: cardTx, jan: { rent: 70000, car: 40000 } }), DEC, D29);
  assert.ok(brief(p.now) === 'Rent $550.00' && p.now[0].cover === 5000 && putOf(p.now[0]) === '2026-12 5000 cover,2027-01 50000');
  // A December bill in the window: the row asks for December's overspending with that bill, as before (no cover part).
  const both = decBudget({ scheduled: [bill('r0', 'rent', 10000, '2026-12-30'), ...RENT1200], txs: OVER50, jan: { rent: 70000, car: 40000 } });
  p = checkPlan(both, DEC, D29); x = p.now[0];
  assert.ok(brief(p.now) === 'Rent $650.00' && !x.cover && !x.put && x.months.map(q => `${q.month} ${q.amount}`).join() === '2026-12 15000,2027-01 50000');
});

test('cover first: over generated budgets the amounts are those of the rule before, to the cent; only where they are assigned differs', { skip: !prevP && 'PF_PREV (a copy of fe5c980\'s src/) is not set' }, async tt => {
  let covers = 0, all = 0, rest = 0, rowsSame = 0, funded = 0;
  const PLACED = ['toTarget', 'beyond', 'ahead', 'cover', 'coverOf', 'put'];   // what depends on where the money is assigned
  const loose = x => JSON.stringify(Object.keys(x).filter(k => !PLACED.includes(k)).sort().map(k => [k, x[k]]));
  for (let seed = 1; seed <= 900; seed++) {
    const g = generated(seed), { t, m } = g, tag = `seed ${seed}: `;
    const d = seed % 2 ? { ...g.d, months: [...g.d.months, ...g.d.categories.filter((c, i) => (seed + i) % 3 === 0).map(c => ({ category_id: c.id, month: B.addMonths(m, 1), assigned: ((seed * 37 + c.sort * 1300) % 900) * 100 }))] } : g.d;
    const p = checkPlan(d, m, t, tag), o = prevP.payFunding(d, m, t);
    assert.ok(p.total === o.total && p.state === o.state && p.monthNeed === o.monthNeed && p.now.length === o.now.length && p.reach.join() === o.reach.join(), `${tag}total ${p.total} was ${o.total}`);
    assert.ok(p.waits.map(w => [w.id, w.amount, w.due, w.last, w.count, w.bills, w.over].join(' ')).join() === o.waits.map(w => [w.id, w.amount, w.due, w.last, w.count, w.bills, w.over].join(' ')).join(), tag + 'what waits');
    for (let i = 0; i < p.now.length; i++) {
      const x = p.now[i], y = o.now[i];
      if (!x.cover) { assert.ok(JSON.stringify(x) === JSON.stringify(y), `${tag}${x.name}: a row with nothing to cover is as before`); rowsSame++; continue; }
      covers++; if (x.ahead > 0) rest++; else all++;
      // Same amount, same bills, same lines; the placement adds up to it, this month's part first and never more than the overspending.
      assert.ok(loose(x) === loose(y) && x.amount === y.amount, `${tag}${x.name}: ${x.amount} was ${y.amount}`);
      assert.ok(x.put.reduce((a, q) => a + q.amount, 0) === x.amount && x.put[0].month === m && x.put[0].amount === x.cover && x.cover === Math.min(-x.available, x.amount) && x.coverOf === -x.available && x.put.slice(1).every(q => q.month > m && q.amount > 0) && (x.ahead || 0) === x.amount - x.cover, `${tag}${x.name}: ${putOf(x)}`);
      assert.ok(y.ahead === y.amount && y.toTarget === 0, tag + 'before: all of it in later months');
    }
    // Funded in full: nothing is left, by the new placement as by the old one, and the same total left Ready to assign.
    if (p.now.some(x => x.cover) && !F.isClosedMonth(d, m) && !d.months.some(b => b.category_id === B.BORROW)) {
      const rich = { ...d, txs: [...d.txs, { id: 'rich', account_id: 'chk', amount: 90000000, date: m + '-01', category_id: null, payee: 'Paycheck' }] };
      const rows = payFunding(rich, m, t).now, before = monthView(rich, m).ready_to_assign;
      globalThis.__assigns = [];
      const plan = await fundPayday(rich, m, rows);
      const after = applied(rich, globalThis.__assigns.slice());
      const q = checkPlan(after, m, t, tag + 'after Fund all: ');
      assert.ok(plan.give === p.total && q.total === 0 && monthView(after, m).ready_to_assign === before - p.total, `${tag}funded ${plan.give} of ${p.total}, left ${q.total}`);
      for (const x of rows.filter(y => y.cover)) assert.ok(rowsOf(after, m).find(r => r.id === x.id).available === x.available + x.cover, tag + x.name + ': this month\'s Available rises by the cover');
      funded++;
    }
  }
  tt.diagnostic(`${covers} rows cover this month's overspending first (${rest} with the rest in a later month, ${all} with all of it in this month); ${rowsSame} other rows identical; ${funded} budgets funded`);
  assert.ok(covers >= 60 && rest >= 50 && all >= 1 && rowsSame >= 1500 && funded >= 40, `coverage: ${covers} ${rest} ${all} ${rowsSame} ${funded}`);
});

// ---- The "Not listed" note: parts that are true, or none ----------------------------------------------------------
const JAN3 = [{ id: 'p', name: '', freq: 'monthly', start: '2027-01-03', weekend: 'same' }];   // paydays Sun Jan 3, Wed Feb 3
const D19 = '2026-12-19', FEB = '2027-02';
const NOTECATS = [['phone', 'Phone', 'Bills', 0], ['rent', 'Rent', 'Bills', 0], ['net', 'Internet', 'Bills', 0], ['pay', 'Card payoff', 'Cards', 0]];
/** o.months: [[category, month, assigned]]. */
function noteBudget(o) {
  const d = budget({ pay: JAN3, cats: NOTECATS, assigned: {}, scheduled: o.scheduled, txs: [{ id: 'in', account_id: 'chk', amount: 900000, date: '2026-12-01', category_id: null, payee: 'Paycheck' }, ...(o.txs || [])] });
  d.months = o.months.map(([category_id, month, assigned]) => ({ category_id, month, assigned }));
  return d;
}
const posted = (d, list) => ({ ...d, txs: [...d.txs, ...list.map(([category_id, date, amount], i) => ({ id: 'post' + i, account_id: 'chk', amount: -amount, date, category_id, payee: 'Posted bill' }))] });

test('note: a later month\'s money covers part of a waiting bill: the three figures that add up are stated (was two parts that were not true)', () => {
  // Phone: $100.00 in December, a $300.00 bill Dec 30 (listed: $200.00). January's Assigned is -$200.00, February's $150.00.
  // Waiting: $250.00 on Jan 26 and on Feb 2.
  const d = noteBudget({ scheduled: [bill('p-year', 'phone', 30000, '2026-12-30', 'yearly'), bill('p-week', 'phone', 25000, '2027-01-26', 'weekly')], months: [['phone', DEC, 10000], ['phone', JAN, -20000], ['phone', FEB, 15000]] });
  const p = checkPlan(d, DEC, D19), w = p.waits[0];
  assert.ok(p.payday.date === '2027-01-03' && p.payday2.date === '2027-02-03' && brief(p.now) === 'Phone $200.00');
  assert.ok(w.amount === 55000 && w.count === 2 && w.why.kind === 'net' && w.why.short === 20000 && w.why.held === 15000 && w.bills === 50000, JSON.stringify(w.why));
  assert.ok(P.payWaitsText(p) === 'Not listed: Phone needs $550.00 more for 2 bills from Tue, Jan 26 to Tue, Feb 2: $500.00 for its bills and $200.00 more that the category is short before those bills, less $150.00 already set aside in a later month. That is after the Sun, Jan 3 payday, so it can wait for that paycheck.', P.payWaitsText(p));
  if (prevP) assert.ok(prevP.payWaitsText(prevP.payFunding(d, DEC, D19)).includes('$500.00 for its bills and $50.00 more that the category is short before those bills'), 'before: $50.00, which is no figure of the budget');
  // The engine, step by step: the listed $200.00 funded and the Dec 30 bill paid, January is $200.00 below $0.00 before its bill;
  // with that and its $250.00 given, and that bill paid, February holds $150.00 for its $250.00 bill and needs $100.00.
  let b = posted({ ...d, months: [...d.months, { category_id: 'phone', month: DEC, assigned: 30000 }].filter(x => !(x.category_id === 'phone' && x.month === DEC && x.assigned === 10000)) }, [['phone', '2026-12-30', 30000]]);
  assert.ok(avail(b, DEC, 'phone') === 0 && avail(b, JAN, 'phone') === -20000, 'short before the waiting bills: $200.00');
  b = posted({ ...b, months: [...b.months.filter(x => !(x.category_id === 'phone' && x.month === JAN)), { category_id: 'phone', month: JAN, assigned: -20000 + 45000 }] }, [['phone', '2027-01-26', 25000]]);
  assert.ok(avail(b, JAN, 'phone') === 0 && avail(b, FEB, 'phone') === 15000, 'February already holds $150.00');
  assert.ok(50000 + 20000 - 15000 === w.amount);
  // The list form carries the same words.
  assert.ok(P.payWaitsText({ ...p, waits: [w, { ...w, id: 'x', name: 'Internet' }] }).includes('Phone $550.00 for 2 bills from Tue, Jan 26 to Tue, Feb 2 ($500.00 for its bills and $200.00 more that the category is short before those bills, less $150.00 already set aside in a later month) · '));
});

test('note: overspending bigger than the amount is not said to be counted in it', () => {
  // Rent: $105.35 overspent in December, no bill before the Jan 3 payday. January has $1,014.52 assigned; four $251.00
  // bills wait (Jan 13, 20, 27, Feb 3). January's money pays three and leaves $156.17 for the fourth: $94.83 is needed.
  const txs = [{ id: 'o', account_id: 'chk', amount: -10535, date: '2026-12-10', category_id: 'rent', payee: 'Corner Shop' }];
  const weekly = [bill('r-week', 'rent', 25100, '2027-01-13', 'weekly')];
  let d = noteBudget({ scheduled: weekly, txs, months: [['rent', JAN, 101452]] });
  let p = checkPlan(d, DEC, D19), w = p.waits[0];
  assert.ok(avail(d, DEC, 'rent') === -10535 && avail(d, JAN, 'rent') === 90917 && p.now.length === 0 && w.amount === 9483 && w.due === '2027-02-03' && w.count === 1 && w.why.kind === 'counted' && w.why.now === 10535);
  assert.ok(P.payWaitsText(p) === 'Not listed: Rent needs $94.83 more by Wed, Feb 3, counting the part of the $105.35 it is overspent now that money set aside in later months does not already cover. That is after the Sun, Jan 3 payday, so it can wait for that paycheck.', P.payWaitsText(p));
  if (prevP) assert.ok(prevP.payWaitsText(prevP.payFunding(d, DEC, D19)).includes('needs $94.83 more by Wed, Feb 3, counting the $105.35 it is overspent now.'), 'before');
  // Without the overspending nothing would be needed: all of the $94.83 is overspending that January's money does not cover.
  assert.ok(checkPlan({ ...d, txs: d.txs.filter(x => x.id !== 'o') }, DEC, D19).waits.length === 0);
  assert.ok(P.payWaitsText({ ...p, waits: [w, { ...w, id: 'x', name: 'Internet' }] }).includes('Rent $94.83 by Wed, Feb 3 (counting the part of the $105.35 it is overspent now that money set aside in later months does not already cover) · '));
  // An amount bigger than the overspending keeps its words.
  d = noteBudget({ scheduled: weekly, txs, months: [['rent', JAN, 50000]] });
  p = checkPlan(d, DEC, D19);
  assert.ok(p.waits[0].amount === 60935 && P.payWaitsText(p) === 'Not listed: Rent needs $609.35 more for 3 bills from Wed, Jan 20 to Wed, Feb 3, counting the $105.35 it is overspent now. That is after the Sun, Jan 3 payday, so it can wait for that paycheck.', P.payWaitsText(p));
});

test('note: card overspending that all moves to the payoff category before the bill is not said to be counted', () => {
  // Rent: $295.10 overspent in December, all of it on the card, rolling on: it moves to Card payoff at month end. Four
  // $79.03 bills wait (Jan 13, 20, 27, Feb 3); January has $237.09 assigned, which pays three: $79.03 is needed, the bill alone.
  const weekly = [bill('r-week', 'rent', 7903, '2027-01-13', 'weekly')];
  const onCard = amount => ({ id: 'k', account_id: 'visa', amount: -amount, date: '2026-12-10', category_id: 'rent', payee: 'Corner Shop' });
  const TAIL = ' That is after the Sun, Jan 3 payday, so it can wait for that paycheck.';
  let d = noteBudget({ scheduled: weekly, txs: [onCard(29510)], months: [['rent', JAN, 23709]] });
  d.prefs = { ...d.prefs, ...ROLL };
  let p = checkPlan(d, DEC, D19), w = p.waits[0];
  assert.ok(avail(d, DEC, 'rent') === -29510 && p.now.length === 0 && w.amount === 7903 && w.due === '2027-02-03' && w.count === 1 && w.why.kind === 'counted' && w.why.now === 29510 && w.why.credit === 29510, `${w.amount} ${w.why?.kind} ${w.why?.now} ${w.why?.credit}`);
  assert.ok(w.why.moved === 29510, 'all of it leaves at the end of December');
  assert.ok(P.payWaitsText(p) === 'Not listed: Rent needs $79.03 more by Wed, Feb 3, not counting the $295.10 it is overspent now, which is on a card and moves to Card payoff before then.' + TAIL, P.payWaitsText(p));
  assert.ok(P.payWaitsText({ ...p, waits: [w, { ...w, id: 'x', name: 'Internet' }] }).includes(': Rent $79.03 by Wed, Feb 3 (not counting the $295.10 it is overspent now, which is on a card and moves to Card payoff before then) · '), 'the list form says the same');
  assert.ok(!/(?<!not )counting|less the/.test(P.payWaitsText(p)), 'nothing is said to be counted');
  // The overspending shown now is not what leaves at month end (figures that only happen to match): no words, the plain note.
  const odd = { ...w, why: { ...w.why, moved: 20000 } };
  assert.ok(P.payWaitsText({ ...p, waits: [odd] }) === 'Not listed: Rent needs $79.03 more by Wed, Feb 3.' + TAIL && P.payWaitsText({ ...p, waits: [odd, { ...odd, id: 'x', name: 'Internet' }] }).includes(': Rent $79.03 by Wed, Feb 3 · Internet $79.03 by Wed, Feb 3.'));
  // Without the card purchase the same $79.03 is needed: none of the overspending is in it.
  assert.ok(checkPlan({ ...d, txs: d.txs.filter(x => x.id !== 'k') }, DEC, D19).waits[0].amount === 7903);
  // $200.00 on the card and $95.10 debit: the $95.10 stays and is counted, so the words that say so stay.
  d = noteBudget({ scheduled: weekly, txs: [onCard(20000), { id: 'o', account_id: 'chk', amount: -9510, date: '2026-12-12', category_id: 'rent', payee: 'Corner Shop' }], months: [['rent', JAN, 23709]] });
  d.prefs = { ...d.prefs, ...ROLL };
  p = checkPlan(d, DEC, D19); w = p.waits[0];
  assert.ok(w.amount === 7903 + 9510 && w.why.kind === 'counted' && w.why.now === 29510 && w.why.credit === 20000, `${w.amount} ${w.why?.now} ${w.why?.credit}`);
  assert.ok(P.payWaitsText(p) === 'Not listed: Rent needs $174.13 more for 3 bills from Wed, Jan 20 to Wed, Feb 3, counting what it is overspent now, less the $200.00 of card overspending that moves to Card payoff before then.' + TAIL, P.payWaitsText(p));
});

test('note: a waiting amount is what is asked at the next payday once the window\'s bills are posted; a window bill still unposted then is asked for against that month\'s money', async () => {
  // Internet: its $891.00 bill is due Dec 25 (before the Jan 3 payday) and nothing is set aside. January's Assigned is -$151.17.
  const d = noteBudget({ scheduled: [bill('i-year', 'net', 89100, '2026-12-25', 'yearly')], months: [['net', JAN, -15117]] });
  const p = checkPlan(d, DEC, D19);
  assert.ok(brief(p.now) === 'Internet $891.00' && !p.now[0].months && p.waits.length === 0 && P.payWaitsText(p) === '', 'no bill waits, so the note says nothing about Internet');
  globalThis.__assigns = [];
  await fundPayday(d, DEC, p.now);
  const after = applied(d, globalThis.__assigns.slice());
  assert.ok(avail(after, DEC, 'net') === 89100 && avail(after, JAN, 'net') === 73983 && checkPlan(after, DEC, D19).state === 'ok');
  // Jan 3, the bill posted on its date and its schedule moved on: nothing is listed (January's -$151.17 is overspending, on the Cash to cover tile).
  const paid = posted({ ...after, scheduled: [bill('i-year', 'net', 89100, '2027-12-25', 'yearly')] }, [['net', '2026-12-25', 89100]]);
  let q = checkPlan(paid, JAN, '2027-01-03');
  assert.ok(q.state === 'ok' && q.now.length === 0 && avail(paid, JAN, 'net') === -15117);
  // Jan 3, the bill still not posted: it is overdue, counts as due that day, and January holds $739.83 of its $891.00. Every figure of that row is true.
  q = checkPlan(after, JAN, '2027-01-03');
  const x = q.now[0];
  assert.ok(brief(q.now) === 'Internet $151.17' && x.available === 73983 && x.billTotal === 89100 && x.dueWas === '2026-12-25' && x.amount === x.billTotal - x.available && !x.months);
});
