// QA (independent tester): payday funding against an oracle written from the feature's rules, not from
// src/payfund.js. Own seeded generator (fictional data), own share / window / need arithmetic; monthView,
// goalNeed and paydaysBetween (unchanged since the previous release) are taken as given.
// Not part of `node --test` (name has no .test.): run from budget/web
//   node --no-warnings test/qa-payfund-oracle.mjs [seeds=3000] [PF_BASE=<previous release's src/>] [PF_R1=<the src/ round 1 tested>]
// Prints counts and the first examples of every kind of disagreement. Exit code 1 when a hard check fails.
// Round 2 rule (stated by the lead, derived here on its own): a row's amount is what ONE assignment has to add
// for the row to stop asking. Bill: bills in the window less Available. Share: asked so far less
// max(Assigned, Available), Assigned as it is. Whole month / goal: the smallest x after which goalNeed is $0.00
// (closed form below, checked against a cent-by-cent scan). Later: what goalNeed asks for once `now` is assigned,
// read from monthView over the changed budget. A scheduled outflow with a category is a bill, loan payments
// (transfer_to and a category) included.
import { register } from 'node:module';
import { pathToFileURL } from 'node:url';

globalThis.__assigns = [];
const stubs = {
  'store.js': `export const liveRows = async () => []; export const put = async () => {}; export const uuid = () => 'id';
    export const assign = async (c, m, a) => { globalThis.__assigns.push([c, m, a]); }; export const beginBatch = l => { (globalThis.__batches ||= []).push(l); }; export const endBatch = () => {};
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
const PD = await import('../src/paydays.js');
const BASE = process.env.PF_BASE ? pathToFileURL(process.env.PF_BASE.replace(/\/?$/, '/')).href : null;
const base = BASE ? { B: await import(BASE + 'budget.js'), F: await import(BASE + 'features.js') } : null;
const R1 = process.env.PF_R1 ? await import(pathToFileURL(process.env.PF_R1.replace(/\/?$/, '/')).href + 'payfund.js') : null;
const { monthView, goalNeed } = B;
const SEEDS = Number(process.argv[2] || 3000);
const $ = c => B.fmt(c);

// ---- dates (own) -----------------------------------------------------------------------------------------
const D = iso => new Date(iso + 'T00:00:00Z');
const iso = d => d.toISOString().slice(0, 10);
const plus = (s, n) => iso(new Date(D(s).getTime() + n * 864e5));
const lastOf = month => { const [y, m] = month.split('-').map(Number); return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`; };
const addMonth = (month, n) => { const [y, m] = month.split('-').map(Number); return iso(new Date(Date.UTC(y, m - 1 + n, 1))).slice(0, 7); };
/** A scheduled item's next occurrence (own: weekly 7, biweekly 14, yearly same day next year, else the same day next month, clamped). */
function step(date, freq) {
  if (freq === 'weekly') return plus(date, 7);
  if (freq === 'biweekly') return plus(date, 14);
  const [y, m, d] = date.split('-').map(Number);
  if (freq === 'yearly') { const x = new Date(Date.UTC(y + 1, m - 1, d)); return iso(x); }   // Feb 29 -> Mar 1, as JS setFullYear does
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return iso(new Date(Date.UTC(y, m, Math.min(d, last))));
}

// ---- the oracle ------------------------------------------------------------------------------------------
function shares(total, n) { const out = []; let left = total; for (let i = 0; i < n; i++) { const s = Math.ceil(left / (n - i)); out.push(s); left -= s; } return out; }   // equal to the cent, extra cents first
/** The smallest x >= 0 after which goalNeed is $0.00 when Assigned and Available both rise by x (own algebra, not a search). */
function quietAmount(r, month) {
  const T = r.target, a = r.assigned || 0, av = r.available;
  if (!T) return 0;
  if (r.goal_type === 'by_date' && r.goal_date) {
    const gm = r.goal_date.slice(0, 7);
    if (month > gm) return 0;
    const [y1, m1] = month.split('-').map(Number), [y2, m2] = gm.split('-').map(Number), L = (y2 - y1) * 12 + (m2 - m1) + 1;
    // Available reaching the target ends it; so does Assigned reaching this month's part of what was missing at the
    // month's start (Available less Assigned, which an assignment does not move once Assigned is above $0.00).
    return Math.max(0, Math.min(T - av, Math.ceil(Math.max(0, T - av + a) / L) - a));
  }
  return Math.max(0, T - Math.max(a, av));
}
/** The same by brute force, a cent at a time (small amounts only): the check on quietAmount. */
function quietScan(r, month, cap = 200000) { for (let x = 0; x <= cap; x++) if (goalNeed({ ...r, assigned: (r.assigned || 0) + x, available: r.available + x }, month) === 0) return x; return null; }
const withAdd = (d, adds, month) => ({ ...d, months: [...d.months, ...Object.entries(adds).filter(([, x]) => x > 0).map(([category_id, assigned]) => ({ category_id, month, assigned }))] });
function oracle(data, month, t0) {
  const scheds = PD.paySchedules(data);
  const current = month === t0.slice(0, 7);
  const v = monthView(data, month);
  const payoff = data.prefs.payoff_category_id || null;
  const rows = v.groups.flatMap(g => g.rows).filter(r => r.id !== payoff);
  const need = Object.fromEntries(rows.map(r => [r.id, goalNeed(r, month)]));
  const monthNeed = Object.values(need).reduce((a, b) => a + b, 0);
  const out = { state: !current ? 'hidden' : !scheds.length ? 'noschedule' : 'nopayday', now: {}, later: {}, need, monthNeed, total: 0, laterTotal: 0, rta: v.ready_to_assign, split: false, rows, allRows: v.groups.flatMap(g => g.rows),
    nocat: { n: 0, total: 0 }, payoffBills: { n: 0, total: 0 } };
  if (!current || !scheds.length) return out;
  const payday = PD.paydaysBetween(data, plus(t0, 1), plus(t0, 62))[0]?.date;   // the first payday AFTER today
  if (!payday) return out;
  out.payday = payday;
  out.payday2 = PD.paydaysBetween(data, plus(payday, 1), plus(t0, 124))[0]?.date || null;
  out.isPayday = PD.paydaysBetween(data, t0, t0).length > 0;
  out.anyBefore = PD.paydaysBetween(data, plus(t0, -62), t0).length > 0;
  const mdays = PD.paydaysBetween(data, month + '-01', lastOf(month)).map(p => p.date);
  const n = mdays.length, k = n ? Math.max(1, mdays.filter(d => d <= t0).length) : 0;
  out.n = n; out.k = k; out.mdays = mdays; out.early = n > 0 && mdays[0] > t0;
  const on = out.split = data.prefs['pay:split'] === '1';
  const billCats = new Set(), due = {}, rowId = new Set(rows.map(r => r.id));
  for (const s of data.scheduled) {
    if (s.deleted || !(s.amount < 0) || !s.next_date) continue;
    if (!s.category_id && s.transfer_to) continue;                 // a card payment / plain transfer: not a bill
    const occ = [];
    for (let cur = s.next_date, i = 0; i < 500 && cur <= payday; i++) { occ.push(cur); cur = step(cur, s.frequency); }
    if (!s.category_id || !rowId.has(s.category_id)) {             // nothing the list can check
      const u = s.category_id === payoff ? out.payoffBills : out.nocat;
      u.n += occ.length; u.total += occ.length * -s.amount;
      continue;
    }
    billCats.add(s.category_id);
    for (const cur of occ) (due[s.category_id] ||= []).push({ date: cur < t0 ? t0 : cur, amount: -s.amount, was: cur < t0 ? cur : null });   // overdue: due today
  }
  out.billCount = 0;
  for (const r of rows) {
    if (billCats.has(r.id)) {
      const bt = (due[r.id] || []).reduce((a, b) => a + b.amount, 0);
      out.billCount += (due[r.id] || []).length;
      const short = bt > 0 ? Math.max(0, bt - r.available) : 0;
      if (short > 0) out.now[r.id] = { amount: short, kind: 'bill', billTotal: bt, bills: due[r.id] };
      continue;
    }
    if (!on || !(need[r.id] > 0)) continue;
    const monthly = r.target > 0 && !(r.goal_type === 'by_date' && r.goal_date);
    if (monthly && n >= 2) {
      const sh = shares(r.target, n), asked = sh.slice(0, k).reduce((a, b) => a + b, 0);
      const now = Math.max(0, asked - Math.max(r.assigned || 0, r.available));
      if (now > 0) out.now[r.id] = { amount: now, kind: 'share', asked };
    } else out.now[r.id] = { amount: quietAmount(r, month), kind: monthly ? 'whole' : 'goal' };
  }
  out.total = Object.values(out.now).reduce((a, x) => a + x.amount, 0);
  // Later: what "Below target" still asks for once everything in `now` is assigned (switch on).
  if (on) {
    const after = monthView(withAdd(data, Object.fromEntries(Object.entries(out.now).map(([id, x]) => [id, x.amount])), month), month).groups.flatMap(g => g.rows);
    for (const r of after) { if (r.id === payoff) continue; const rest = goalNeed(r, month); if (rest > 0) out.later[r.id] = rest; }
  }
  out.laterTotal = Object.values(out.later).reduce((a, b) => a + b, 0);
  out.state = out.total > 0 ? 'short' : 'ok';
  return out;
}

// ---- the generator ---------------------------------------------------------------------------------------
const rng = seed => { let s = (seed * 2654435761) >>> 0; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; };
const NAMES = ['Rent', 'Electric', 'Internet', 'Phone', 'Car insurance', 'Groceries', 'Fuel', 'Fun money', 'Misc'];
const SPECIAL = ['2027-01-01', '2027-01-31', '2027-02-28', '2028-02-29', '2028-02-28', '2028-03-01', '2027-12-31', '2028-01-01', '2027-03-31', '2027-07-04', '2027-10-30'];
function generate(seed, o = {}) {
  const r = rng(seed), int = (a, b) => a + Math.floor(r() * (b - a + 1)), pick = l => l[int(0, l.length - 1)], chance = p => r() < p;
  let t = chance(0.3) ? pick(SPECIAL) : plus('2027-01-01', int(0, 729));
  const one = id => { const f = pick(['weekly', 'biweekly', 'semimonthly', 'semimonthly', 'monthly']); const weekend = pick(['before', 'after', 'same']);
    return f === 'semimonthly' ? { id, name: id === 'a' ? '' : 'Side job', freq: f, days: pick([[1, 15], [15, 31], [int(1, 14), int(15, 31)], [5, 20]]), weekend } : { id, name: id === 'a' ? '' : 'Side job', freq: f, start: plus(t, int(-60, 60)), weekend }; };
  const pay = [];
  if (!chance(0.06)) { pay.push(one('a')); if (chance(0.3)) pay.push(one('b')); }
  if (chance(0.03)) pay.splice(0, 9, { id: 'far', name: '', freq: 'monthly', start: plus(t, 200), weekend: 'same' });
  // Move "today" onto an interesting day of the schedule sometimes: a payday, the day before, the day after the month's last.
  const data0 = { prefs: { 'pay:schedule': JSON.stringify(pay) } };
  const mode = r();
  if (pay.length && mode < 0.45) {
    const m0 = t.slice(0, 7), days = PD.paydaysBetween(data0, m0 + '-01', lastOf(m0)).map(p => p.date);
    if (days.length) { const d = pick(days); t = mode < 0.2 ? d : mode < 0.28 ? (plus(d, -1).slice(0, 7) === m0 ? plus(d, -1) : d) : mode < 0.36 ? (plus(days[days.length - 1], 1).slice(0, 7) === m0 ? plus(days[days.length - 1], 1) : d) : (days[0] > m0 + '-01' ? plus(days[0], -1) : d); }
  }
  const m = t.slice(0, 7), prev = addMonth(m, -1), next = addMonth(m, 1);
  const groups = [{ id: 'g0', name: 'Bills', sort: 0 }, { id: 'g1', name: 'Everyday', sort: 1 }, { id: 'g2', name: 'Cards', sort: 2 }, { id: 'gi', name: 'Income', sort: 3, is_income: 1 }];
  const categories = NAMES.map((name, i) => {
    const kind = r(), target = kind < 0.2 ? 0 : chance(0.5) ? int(1, 400) * 100 : int(1, 40000);
    const c = { id: 'c' + i, group_id: i < 5 ? 'g0' : 'g1', name, sort: i, target, goal_type: 'monthly', goal_date: null, note: '' };
    if (target && kind > 0.88) { c.goal_type = 'by_date'; c.goal_date = chance(0.15) ? null : `${plus(t, int(-60, 400))}`; }
    if (chance(0.05)) c.hidden = 1;
    return c;
  });
  categories.push({ id: 'pay', group_id: 'g2', name: 'Card payoff', sort: 20, target: chance(0.2) ? 5000 : 0, goal_type: 'monthly', note: '' });
  categories.push({ id: 'inc', group_id: 'gi', name: 'Paycheck', sort: 21, target: 0, note: '' });
  const accounts = [{ id: 'chk', name: 'Demo Checking', type: 'checking', on_budget: 1, sort: 0 }, { id: 'visa', name: 'Visa Demo', type: 'credit', on_budget: 1, sort: 1 }, { id: 'sav', name: 'Demo Savings', type: 'savings', on_budget: 0, sort: 2 }, { id: 'loan', name: 'Demo Car Loan', type: 'loan', on_budget: 0, sort: 3 }];
  const scheduled = [];
  const bill = (id, category_id, amount, next_date, frequency, extra = {}) => ({ id, account_id: 'chk', payee: 'Demo ' + id, category_id, amount: -amount, next_date, frequency, ...extra });
  for (const c of categories.slice(0, 9)) {
    const nb = chance(0.45) ? pick([1, 1, 1, 2, 3]) : 0;
    for (let i = 0; i < nb; i++) scheduled.push(bill(`s-${c.id}-${i}`, c.id, chance(0.5) ? int(5, 900) * 100 : int(100, 90000), plus(t, chance(0.12) ? int(-70, -1) : int(0, 50)), pick(['monthly', 'monthly', 'monthly', 'weekly', 'biweekly', 'yearly'])));
  }
  if (chance(0.3)) scheduled.push({ id: 'xfer', account_id: 'chk', transfer_to: 'visa', payee: 'Card payment', category_id: null, amount: -int(10, 300) * 100, next_date: plus(t, int(0, 20)), frequency: 'monthly' });
  if (chance(0.3)) scheduled.push({ id: 'income', account_id: 'chk', payee: 'Paycheck', category_id: chance(0.5) ? 'inc' : null, amount: int(500, 2000) * 100, next_date: plus(t, int(0, 14)), frequency: 'biweekly' });
  if (chance(0.12)) scheduled.push(bill('s-nocat', null, 4200, plus(t, int(-3, 20)), pick(['monthly', 'weekly'])));
  if (chance(0.04)) scheduled.push(bill('s-nocat2', null, int(100, 9000), plus(t, int(0, 9)), 'monthly'));
  if (chance(0.1)) scheduled.push(bill('s-payoff', 'pay', 9900, plus(t, int(-2, 12)), pick(['monthly', 'weekly'])));
  // A loan payment: a transfer to the loan account, paid from a category (a bill, as the cover-from-cash flow has it).
  if (chance(0.25)) scheduled.push(bill('s-loan', pick(['c0', 'c4', 'c7', 'c8']), int(50, 600) * 100, plus(t, chance(0.1) ? int(-20, -1) : int(0, 40)), 'monthly', { transfer_to: 'loan', payee: 'Demo Car Loan' }));
  if (chance(0.04)) scheduled.push(bill('s-loan-pay', 'pay', 15000, plus(t, int(0, 9)), 'monthly', { transfer_to: 'loan' }));
  if (chance(0.08)) scheduled.push(bill('s-gone', 'c-deleted', 7700, plus(t, 1), 'monthly'));
  if (chance(0.08)) scheduled.push(bill('s-del', 'c0', 123400, plus(t, 1), 'monthly', { deleted: 1 }));
  if (chance(0.08)) scheduled.push({ ...bill('s-refund', 'c5', 0, plus(t, 1), 'monthly'), amount: 2500 });
  const months = [], txs = [{ id: 'in', account_id: 'chk', amount: int(0, 6000) * 100, date: m + '-01', category_id: chance(0.3) ? 'inc' : null, payee: 'Paycheck' }];
  if (chance(0.5)) txs.push({ id: 'in0', account_id: 'chk', amount: int(0, 3000) * 100, date: prev + '-15', category_id: null, payee: 'Paycheck' });
  let n = 0;
  for (const c of categories.slice(0, 9)) {
    if (chance(0.65)) months.push({ category_id: c.id, month: m, assigned: chance(0.25) ? c.target : chance(0.18) && !process.env.NONEG ? -int(1, 20000) : int(0, 50000) });
    if (chance(0.3)) months.push({ category_id: c.id, month: prev, assigned: int(-50, 300) * 100 });
    if (chance(0.12)) months.push({ category_id: c.id, month: next, assigned: int(1, 300) * 100 });
    if (chance(0.5)) txs.push({ id: 't' + n++, account_id: chance(0.8) ? 'chk' : 'visa', amount: -int(100, 30000), date: `${m}-${String(int(1, Number(t.slice(8)))).padStart(2, '0')}`, category_id: c.id, payee: 'Corner Shop' });
    if (chance(0.1)) txs.push({ id: 't' + n++, account_id: 'chk', amount: -int(100, 20000), date: plus(t, int(1, 40)), category_id: c.id, payee: 'Booked Ahead' });   // future-dated
    if (chance(0.1)) txs.push({ id: 't' + n++, account_id: 'visa', amount: -int(100, 20000), date: prev + '-20', category_id: c.id, payee: 'Corner Shop' });
  }
  if (chance(0.15)) months.push({ category_id: B.HOLD, month: next, assigned: int(1, 500) * 100 });
  if (chance(0.15)) months.push({ category_id: B.BORROW, month: next, assigned: -int(1, 500) * 100 });
  if (chance(0.08)) months.push({ category_id: B.BORROW, month: addMonth(m, 2), assigned: -int(1, 500) * 100 });
  if (chance(0.05)) months.push({ category_id: B.BORROW, month: addMonth(m, 3), assigned: -int(1, 500) * 100 });
  const prefs = { payoff_category_id: 'pay', ...(pay.length ? { 'pay:schedule': JSON.stringify(pay) } : {}), 'pay:split': (o.split ?? chance(0.7)) ? '1' : '0' };
  if (chance(0.05)) prefs.closed_through = chance(0.5) ? prev : m;
  return { d: { accounts, groups, categories, months, txs, scheduled, rules: [], prefs }, t, m };
}

// ---- checks ----------------------------------------------------------------------------------------------
const C = {}, EX = {};
const count = (k, n = 1) => { C[k] = (C[k] || 0) + n; };
let hard = 0;
const bad = (k, msg, isHard = true) => { count('FAIL ' + k); if (isHard) hard++; (EX[k] ||= []).length < 4 && EX[k].push(msg); };
const note = (k, msg) => { count('note ' + k); (EX[k] ||= []).length < 4 && EX[k].push(msg); };
const applied = (d, writes) => ({ ...d, months: [...d.months.filter(b => !writes.some(([c, mm]) => b.category_id === c && b.month === mm)), ...writes.map(([category_id, month, assigned]) => ({ category_id, month, assigned }))] });
const viewKey = v => [v.ready_to_assign, v.rta_raw, v.cash, v.assigned_future, v.totals.assigned, v.totals.activity, v.totals.available, v.income_total,
  v.groups.map(g => `${g.id}:${g.assigned}/${g.activity}/${g.available}:` + g.rows.map(r => `${r.id}=${r.assigned}/${r.activity}/${r.available}`).join(',')).join(';')].join('|');
const name = (d, id) => d.categories.find(c => c.id === id)?.name || id;

const rowKey = x => !x ? '-' : [x.kind, x.amount, x.toTarget, x.beyond, x.billTotal ?? '', x.due ?? '', x.billsShort ?? '', x.asked ?? '', x.have ?? '', x.share ?? '', x.no ?? '', x.of ?? '', (x.bills || []).map(b => b.date + ':' + b.amount).join('+')].join('|');
const laterKey = x => !x ? '-' : [x.kind, x.amount, x.nextBill ?? '', (x.parts || []).map(y => y.date + ':' + y.amount).join('+')].join('|');

function compare(d, m, t, tag) {
  const p = P.payFunding(d, m, t), o = oracle(d, m, t);
  if (p.state !== o.state) bad('state', `${tag} state ${p.state} vs oracle ${o.state}`);
  count('state ' + o.state);
  // Lists: the same categories and amounts.
  const nowIds = new Set([...p.now.map(x => x.id), ...Object.keys(o.now)]);
  const seen = new Set();
  for (const x of p.now) { if (seen.has(x.id)) bad('dup', `${tag} ${x.name} listed twice`); seen.add(x.id); if (!(x.amount > 0) || !Number.isInteger(x.amount)) bad('empty-row', `${tag} ${x.name} ${x.amount}`); }
  for (const id of nowIds) {
    const a = p.now.find(x => x.id === id)?.amount || 0, b = o.now[id]?.amount || 0;
    if (a !== b) bad('now-amount', `${tag} ${name(d, id)} (${o.now[id]?.kind || p.now.find(x => x.id === id)?.kind}): app ${$(a)} oracle ${$(b)}`);
  }
  if (p.total !== p.now.reduce((a, x) => a + x.amount, 0)) bad('total', `${tag} total ${p.total}`);
  if (p.total !== o.total) bad('total-oracle', `${tag} total ${$(p.total)} oracle ${$(o.total)}`);
  if (p.monthNeed !== o.monthNeed) bad('monthNeed', `${tag} ${p.monthNeed} vs ${o.monthNeed}`);
  if (o.state === 'short' || o.state === 'ok') {
    if (p.payday?.date !== o.payday) bad('payday', `${tag} payday ${p.payday?.date} vs ${o.payday}`);
    if ((p.payday2?.date || null) !== o.payday2) bad('payday2', `${tag} ${p.payday2?.date} vs ${o.payday2}`);
    if (p.n !== o.n || p.k !== o.k) bad('n-k', `${tag} n ${p.n}/${o.n} k ${p.k}/${o.k}`);
    if (p.billCount !== o.billCount) bad('billCount', `${tag} ${p.billCount} vs ${o.billCount}`);
    // The words' inputs: today is a payday; before the month's first payday; which payday the share is for; a payday has arrived.
    if (p.isPayday !== o.isPayday) bad('isPayday', `${tag} app ${p.isPayday} oracle ${o.isPayday}`);
    if (p.early !== o.early) bad('early', `${tag} app ${p.early} oracle ${o.early}`);
    if (o.n && p.shareDay !== o.mdays[o.k - 1]) bad('shareDay', `${tag} ${p.shareDay} vs ${o.mdays[o.k - 1]}`);
    if (!!p.last !== o.anyBefore) bad('last', `${tag} app last ${p.last?.date} oracle any payday in the last 62 days ${o.anyBefore}`);
    if (o.isPayday) count('today is payday'); if (o.early) count('before the month\'s first payday'); if (!o.anyBefore) count('no payday has arrived yet');
    if (o.n && !o.early && o.mdays[o.k - 1] > t) bad('share-day-future', `${tag} share ${o.k} said to be for ${o.mdays[o.k - 1]}, which is after today, without "ahead of"`);
    // Bills the list does not check.
    for (const [k, a, b] of [['nocat', p.unchecked.nocat, o.nocat], ['payoff', p.unchecked.payoff, o.payoffBills]]) { if (a.n !== b.n || a.total !== b.total) bad('unchecked-' + k, `${tag} app ${a.n} (${$(a.total)}) oracle ${b.n} (${$(b.total)})`); if (b.n) count(`unchecked ${k} ${b.n === 1 ? 'one' : 'several'}`); }
    // Bill rows: the row's own words must add up (bills listed = billTotal; billTotal - available = amount).
    for (const x of p.now.filter(x => x.kind === 'bill')) {
      const bt = x.bills.reduce((a, b) => a + b.amount, 0), ob = o.now[x.id];
      if (bt !== x.billTotal || x.billTotal !== ob?.billTotal) bad('billTotal', `${tag} ${x.name} bills ${bt} total ${x.billTotal} oracle ${ob?.billTotal}`);
      if (x.amount !== x.billTotal - x.available) bad('bill-words', `${tag} ${x.name}: ${$(x.billTotal)} bills, ${$(x.available)} there, needs ${$(x.amount)}`);
      if (x.bills.some(b => b.date < t || b.date > o.payday)) bad('bill-window', `${tag} ${x.name} bill outside today..payday`);
      if (!(x.billsShort >= 1 && x.billsShort <= x.bills.length)) bad('billsShort', `${tag} ${x.name} ${x.billsShort}/${x.bills.length}`);
      // "Overdue since": the dates the overdue bills were really due.
      const wasA = x.bills.map(b => b.was || '').sort().join(), wasO = (ob?.bills || []).map(b => b.was || '').sort().join();
      if (wasA !== wasO) bad('overdue-since', `${tag} ${x.name}: app ${wasA} oracle ${wasO}`);
      if (wasO.replace(/,/g, '')) count('row with an overdue bill');
      if (x.dueWas && !(x.dueWas < t && x.due === t)) bad('dueWas', `${tag} ${x.name} ${x.dueWas} ${x.due}`);
      if (d.scheduled.some(s => s.category_id === x.id && s.transfer_to && !s.deleted)) count('bill row with a loan payment');
    }
    for (const x of p.now.filter(x => x.kind === 'share')) {
      const sh = shares(x.target, o.n);
      if (sh.reduce((a, b) => a + b, 0) !== x.target) bad('shares-sum', `${tag} ${x.name}`);
      if (x.share !== sh[o.k - 1] || x.asked !== sh.slice(0, o.k).reduce((a, b) => a + b, 0) || x.no !== o.k || x.of !== o.n) bad('share-words', `${tag} ${x.name}: share ${x.share}/${sh[o.k - 1]} asked ${x.asked}`);
      // The row: "Share k of n: H of A · needs N", and with a negative Assigned "B of it because Assigned is ...": N = A - H + B.
      if (x.amount !== x.asked - x.have + x.beyond) bad('share-row-words', `${tag} ${x.name}: ${$(x.have)} of ${$(x.asked)} needs ${$(x.amount)}, ${$(x.beyond)} of it because Assigned is ${$(x.assigned)}`);
    }
    for (const x of p.now) if (x.kind !== 'bill') {
      const r = o.rows.find(y => y.id === x.id);
      if (x.assigned !== (r.assigned || 0) || x.available !== r.available || x.target !== r.target) bad('row-figures', `${tag} ${x.name}`);
      if (x.beyond > 0) { count(`${x.kind} row with "because Assigned is below zero"`); if (!(r.assigned < 0)) bad('beyond-without-negative-assigned', `${tag} ${x.name}: ${$(x.beyond)} beyond with Assigned ${$(r.assigned)}`); if (x.beyond > -r.assigned && x.kind !== 'goal') bad('beyond-more-than-negative', `${tag} ${x.name}: ${$(x.beyond)} "because Assigned is ${$(r.assigned)}"`); if (x.beyond !== -r.assigned) note(`neg-note-differs-${x.kind}`, `${tag} ${x.name}: "needs ${$(x.amount)}, ${$(x.beyond)} of it because Assigned is ${$(r.assigned)}" (Available ${$(r.available)}, target ${$(r.target)}, below target ${$(x.need)})`); }
      if (x.amount > o.need[x.id] && !(r.assigned < 0)) bad('above-goalNeed', `${tag} ${x.name} ${x.amount} > ${o.need[x.id]} with Assigned ${$(r.assigned)}`);
      if (x.amount < o.need[x.id] && x.kind !== 'share') bad('below-goalNeed', `${tag} ${x.name} ${x.amount} < ${o.need[x.id]}`);
      if (x.kind !== 'share' && Math.abs(r.target) < 150000) { const sc = quietScan(r, m); if (sc !== null && sc !== o.now[x.id]?.amount) bad('ORACLE closed form vs scan', `${tag} ${x.name}: form ${o.now[x.id]?.amount} scan ${sc}`); count('closed form checked by scan'); }
      // The whole-month row reads "A assigned of T · needs N": does a reader's T - A give N?
      if (x.kind === 'whole') { const shown = x.beyond > 0 ? r.assigned : Math.max(0, r.assigned || 0); if (r.target - shown !== x.amount) note(x.beyond > 0 ? 'whole-row-neg-does-not-subtract' : 'whole-row-does-not-subtract (as round 1)', `${tag} ${x.name}: "${$(shown)} assigned of ${$(r.target)} · needs ${$(x.amount)}"${x.beyond > 0 ? ` "${$(x.beyond)} of it because Assigned is ${$(r.assigned)}"` : ''} (Available ${$(r.available)})`); }
    }
  }
  if (o.split) {
    count('split-on');
    const laterIds = new Set([...p.later.map(x => x.id), ...Object.keys(o.later)]);
    for (const id of laterIds) { const a = p.later.filter(x => x.id === id).reduce((s, x) => s + x.amount, 0), b = o.later[id] || 0; if (a !== b) bad('later-amount', `${tag} ${name(d, id)} later app ${$(a)} oracle ${$(b)}`); }
    if (p.laterTotal !== o.laterTotal) bad('laterTotal', `${tag} ${p.laterTotal} vs ${o.laterTotal}`);
    if (p.laterTotal !== p.later.reduce((a, x) => a + x.amount, 0)) bad('later-sum', tag);
    // The identity, per category and in total; what Below target does not count (beyond) worked out here.
    let beyond = 0, bBill = 0, bNeg = 0;
    for (const r of o.rows) {
      const now = o.now[r.id]?.amount || 0, later = o.later[r.id] || 0, need = o.need[r.id];
      const b = now + later - need;
      if (b < 0) bad('identity-cat', `${tag} ${r.name}: now ${$(now)} + later ${$(later)} < below target ${$(need)}`);
      const px = p.now.find(x => x.id === r.id), pb = px?.beyond || 0;
      if (pb !== b) bad('beyond-cat', `${tag} ${r.name}: beyond app ${$(pb)} oracle ${$(b)}`);
      if (px && px.toTarget + px.beyond !== px.amount) bad('toTarget+beyond', `${tag} ${r.name}`);
      if (px && (px.toTarget < 0 || px.beyond < 0)) bad('negative-part', `${tag} ${r.name} toTarget ${px.toTarget} beyond ${px.beyond}`);
      if (b > 0) o.now[r.id]?.kind === 'bill' ? bBill++ : bNeg++;
      if (b > 0 && o.now[r.id]?.kind === 'bill' && r.assigned < 0 && need > 0) count('bill beyond with a negative Assigned and a target');
      beyond += b;
    }
    if (p.total + p.laterTotal !== p.monthNeed + p.beyond || p.beyond !== beyond) bad('identity-total', `${tag} ${p.total}+${p.laterTotal} vs ${p.monthNeed}+${p.beyond} (oracle beyond ${beyond})`);
    if (beyond > 0) count(`identity line: ${bBill && !bNeg ? 'bills that targets don\'t cover' : bBill ? 'bills and Assigned below zero' : 'Assigned below zero'}`);
    for (const x of p.later) if (x.kind === 'share') { const s = x.parts.reduce((a, y) => a + y.amount, 0); if (s !== x.amount) bad('later-parts', `${tag} ${x.name}: parts ${$(s)} vs ${$(x.amount)}`); if (x.parts.some(y => y.date <= t)) bad('later-part-past', `${tag} ${x.name}: a later part dated ${x.parts.map(y => y.date)} on ${t}`);
      const sh = shares(x.target, o.n); for (const y of x.parts) { if (y.date !== o.mdays[y.no - 1]) bad('later-part-day', `${tag} ${x.name}: share ${y.no} dated ${y.date}`); if (y.amount > sh[y.no - 1]) bad('later-part-above-share', `${tag} ${x.name}: share ${y.no} ${$(y.amount)} > ${$(sh[y.no - 1])}`); } }
    for (const x of p.later) if (x.kind !== 'share' && x.kind !== 'bill') note('later-row-of-kind-' + x.kind, `${tag} ${x.name} ${$(x.amount)} reads "later this month"`);
    for (const x of p.now) if (x.beyond > 0 && x.need > 0 && x.toTarget > 0 && x.kind === 'bill') count('beyond-partly-target');
  } else {
    if (p.later.length || p.now.some(x => x.kind !== 'bill') || Object.keys(p.byId).length) bad('off-not-bills-only', `${tag}`);
  }
  return { p, o };
}

/** Round 1's build over the same budget: every row whose Assigned is not below $0.00 and that has no loan payment reads the same. */
function sameAsRound1(d, m, t, tag, p) {
  const q = R1.payFunding(d, m, t);
  const loanCats = new Set(d.scheduled.filter(s => s.transfer_to && s.category_id && !s.deleted).map(s => s.category_id));
  const rows = monthView(d, m).groups.flatMap(g => g.rows);
  const skip = id => loanCats.has(id) || (rows.find(r => r.id === id)?.assigned || 0) < 0;
  count('round-1 budgets compared');
  for (const r of rows) {
    if (skip(r.id)) { count('round-1 rows left out (loan payment or negative Assigned)'); continue; }
    count('round-1 rows compared');
    const a = rowKey(p.now.find(x => x.id === r.id)), b = rowKey(q.now.find(x => x.id === r.id));
    if (a !== b) bad('round1-now-row', `${tag} ${r.name}: now ${a} / round 1 ${b}`);
    const la = laterKey(p.later.find(x => x.id === r.id)), lb = laterKey(q.later.find(x => x.id === r.id));
    if (la !== lb) bad('round1-later-row', `${tag} ${r.name}: later ${la} / round 1 ${lb}`);
    const ba = JSON.stringify(p.byId[r.id] || null), bb = JSON.stringify(q.byId[r.id] || null);
    if (ba !== bb) bad('round1-byId', `${tag} ${r.name}: ${ba} / ${bb}`);
    const wa = JSON.stringify(p.waits.find(x => x.id === r.id) || null), wb = JSON.stringify(q.waits.find(x => x.id === r.id) || null);
    if (wa !== wb) bad('round1-waits', `${tag} ${r.name}: ${wa} / ${wb}`);
  }
  if (!rows.some(r => skip(r.id))) {
    count('round-1 budgets with no loan payment and no negative Assigned');
    const key = x => [x.state, x.total, x.laterTotal, x.beyond, x.monthNeed, x.billCount, x.n, x.k, x.payday?.date, x.payday2?.date, x.last?.date, x.rta, x.now.map(y => y.id).join(), x.later.map(y => y.id).join(), x.waits.map(y => y.id + y.amount + y.due).join()].join('|');
    if (key(p) !== key(q)) bad('round1-totals', `${tag} ${key(p)} / ${key(q)}`);
    for (const rta of [p.rta, 0, Math.floor(p.total / 2)]) { const pa = P.payFundPlan(p.now, rta), pb = R1.payFundPlan(q.now, rta); if (P.payFundToast(pa) !== R1.payFundToast(pb) || (pa.left > 0 && P.payFundNote(pa) !== R1.payFundNote(pb))) bad('round1-toast', `${tag} ${P.payFundToast(pa)} / ${R1.payFundToast(pb)}`); }
    if (JSON.stringify(P.payAhead(d, m, t)) !== JSON.stringify(R1.payAhead(d, m, t))) note('round1-ahead-differs (B3: fewer offers expected)', `${tag} now ${JSON.stringify(P.payAhead(d, m, t))} round 1 ${JSON.stringify(R1.payAhead(d, m, t))}`);
  }
}

if (!process.env.QA_LIB) {
const T0 = Date.now();
if (process.env.DBG) { for (const sd of process.env.DBG.split(',').map(Number)) { const { d, t, m } = generate(sd); const p = P.payFunding(d, m, t); const v = monthView(d, m); const rows = v.groups.flatMap(g => g.rows);
  console.log('seed', sd, t, 'rta', $(v.ready_to_assign), 'payday', p.payday?.date, 'n', p.n, 'k', p.k, 'on', p.on, 'borrows', d.months.filter(b => b.category_id === B.BORROW).map(b => b.month + ':' + b.assigned).join());
  for (const x of p.now) { const r = rows.find(y => y.id === x.id); console.log('  now', x.name, x.kind, $(x.amount), 'beyond', $(x.beyond), 'assigned', $(r.assigned), 'avail', $(r.available), 'target', $(r.target), r.goal_type, r.goal_date || '', 'need', $(x.need), x.kind === 'bill' ? 'bills ' + x.bills.map(b => b.date + ' ' + $(b.amount)).join(';') : '', x.asked != null ? 'asked ' + $(x.asked) + ' have ' + $(x.have) : ''); }
  for (const x of p.later) console.log('  later', x.name, x.kind, $(x.amount), x.allUp ?? '', (x.parts || []).map(y => y.date + ' ' + $(y.amount)).join(';')); } process.exit(0); }
for (let seed = 1; seed <= SEEDS; seed++) {
  const { d, t, m } = generate(seed), tag = `seed ${seed} ${t}:`;
  const { p, o } = compare(d, m, t, tag);
  if (R1) sameAsRound1(d, m, t, tag, p);
  // Other months: nothing about checks.
  for (const mm of [addMonth(m, -1), addMonth(m, 1)]) { const q = P.payFunding(d, mm, t); if (q.state !== 'hidden' || q.now.length || q.later.length || Object.keys(q.byId).length || q.on) bad('other-month', `${tag} ${mm} ${q.state}`); }
  // The switch changes no figure of the books; bills do not depend on it.
  const flip = { ...d, prefs: { ...d.prefs, 'pay:split': o.split ? '0' : '1' } };
  if (viewKey(monthView(d, m)) !== viewKey(monthView(flip, m))) bad('switch-changes-books', tag);
  const off = P.payFunding({ ...d, prefs: { ...d.prefs, 'pay:split': '0' } }, m, t);
  if (off.now.map(x => x.id + x.amount).join() !== p.now.filter(x => x.kind === 'bill').map(x => x.id + x.amount).join()) bad('bills-depend-on-switch', tag);
  if (base) for (const split of ['0', '1']) {
    const x = { ...d, prefs: { ...d.prefs, 'pay:split': split } };
    for (const mm of [addMonth(m, -1), m, addMonth(m, 1)]) {
      if (viewKey(monthView(x, mm)) !== viewKey(base.B.monthView(x, mm))) bad('base-monthView', `${tag} ${mm}`);
      const a = monthView(x, mm).groups.flatMap(g => g.rows).map(r => goalNeed(r, mm)).join(), b = base.B.monthView(x, mm).groups.flatMap(g => g.rows).map(r => base.B.goalNeed(r, mm)).join();
      if (a !== b) bad('base-goalNeed', `${tag} ${mm}`);
      const fa = F.fillToTargets(x, mm, m).map(f => `${f.id}:${f.add}:${f.assigned}`).join(), fb = base.F.fillToTargets(x, mm, m).map(f => `${f.id}:${f.add}:${f.assigned}`).join();
      if (fa !== fb) bad('base-fill', `${tag} ${mm}`);
      count('base-compared');
    }
  }
  const v = monthView(d, m), rta = v.ready_to_assign, r1 = v.groups.flatMap(g => g.rows);
  const closed = F.isClosedMonth(d, m);
  // ---- "You're ahead" (B3): never while something is overspent, short, waiting, or Ready to assign is below $0.00 ----
  if (o.state === 'short' || o.state === 'ok') {
    const ah = P.payAhead(d, m, t);
    if (ah) {
      count('ahead card offered');
      const why = [!o.split && 'switch off', o.n < 2 && 'fewer than two paydays', o.monthNeed > 0 && 'below target', o.total > 0 && 'something to fund', p.waits.length > 0 && 'a bill waits', rta < 0 && 'Ready to assign below zero',
        o.allRows.some(r => r.available < 0) && 'a category below zero', !(o.payday.slice(0, 7) === m) && 'no payday left this month', !o.rows.some(r => r.target > 0) && 'no target'].filter(Boolean);
      if (why.length) bad('ahead-untrue', `${tag} "You're ahead" with ${why.join(', ')}`);
      const nx = addMonth(m, 1), nn = monthView(d, nx).groups.flatMap(g => g.rows).filter(r => r.id !== 'pay').reduce((a, r) => a + goalNeed(r, nx), 0);
      if (ah.next !== nx || ah.nextNeed !== nn || ah.payday.date !== o.payday) bad('ahead-figures', `${tag} ${ah.next} ${ah.nextNeed} vs ${nx} ${nn}`);
    }
  }
  // ---- Each row on its own: Fund once and it is gone; a cent less and it asks for one cent; nothing else moves ----
  if (o.state === 'short' && !closed) for (const x of p.now) {
    const cur = r1.find(r => r.id === x.id).assigned || 0;
    const a1 = applied(d, [[x.id, m, cur + x.amount]]), q1 = P.payFunding(a1, m, t);
    count('row funded alone');
    if (q1.now.some(y => y.id === x.id)) bad('fund-row-not-gone', `${tag} ${x.name} (${x.kind}) funded ${$(x.amount)}: still asks ${$(q1.now.find(y => y.id === x.id).amount)}`);
    if (q1.total !== p.total - x.amount) bad('fund-row-total', `${tag} ${x.name}: total ${$(p.total)} -> ${$(q1.total)} after ${$(x.amount)}`);
    for (const y of p.now) if (y.id !== x.id && rowKey(q1.now.find(z => z.id === y.id)) !== rowKey(y)) bad('fund-row-moves-another', `${tag} funding ${x.name} changed ${y.name}`);
    if (o.split) { if (q1.laterTotal !== p.laterTotal || p.later.some(y => laterKey(q1.later.find(z => z.id === y.id)) !== laterKey(y)) || q1.later.length !== p.later.length) bad('fund-row-later-moved', `${tag} funding ${x.name} ${$(x.amount)}: later ${$(p.laterTotal)} -> ${$(q1.laterTotal)}`); }
    if (x.amount > 1) { const a0 = applied(d, [[x.id, m, cur + x.amount - 1]]), q0 = P.payFunding(a0, m, t), left = q0.now.find(y => y.id === x.id)?.amount || 0;
      if (left !== 1) bad('cent-less', `${tag} ${x.name} (${x.kind}) needs ${$(x.amount)}; after a cent less it asks ${$(left)}`);
      if (o.split && q0.laterTotal !== p.laterTotal) bad('cent-less-later-moved', `${tag} ${x.name}: later ${$(p.laterTotal)} -> ${$(q0.laterTotal)}`); }
    if (rta - monthView(a1, m).ready_to_assign !== x.amount) (d.months.some(b => b.category_id === B.BORROW) ? note : bad)('fund-row-rta', `${tag} ${x.name} ${$(x.amount)}: Ready to assign fell ${$(rta - monthView(a1, m).ready_to_assign)}`);
  }
  // ---- "On <payday> this list moves up" (L2): on that payday, with this check funded, is all of it asked for? ----
  if (o.split && (o.state === 'short' || o.state === 'ok') && p.later.length && !closed) {
    const sameMonth = o.payday.slice(0, 7) === m;
    const says = sameMonth && p.later.every(x => (x.kind === 'bill' ? x.allUp : x.parts.length === 1 && x.parts[0].date === o.payday));
    const funded = applied(d, p.now.map(x => [x.id, m, (r1.find(r => r.id === x.id).assigned || 0) + x.amount]));
    const then = sameMonth ? P.payFunding(funded, m, o.payday) : null;
    const moved = !!then && p.later.every(x => (then.now.find(y => y.id === x.id)?.amount || 0) >= x.amount && !then.later.some(y => y.id === x.id));
    if (says) { count('says "this list moves up"'); if (!moved) bad('moves-up-untrue', `${tag} says all of ${$(p.laterTotal)} moves up on ${o.payday}; then: ${p.later.map(x => `${x.name} later ${$(x.amount)} -> now ${$(then.now.find(y => y.id === x.id)?.amount || 0)}, later ${$(then.later.find(y => y.id === x.id)?.amount || 0)}`).join('; ')}`); }
    else if (moved) note('moves-up-not-said', `${tag} everything does move up on ${o.payday} but the card does not say so`);
    // Each later share part: on its payday (this check and the parts before it funded) that much is asked.
    for (const x of p.later) if (x.kind === 'share') { let add = (r1.find(r => r.id === x.id).assigned || 0) + (p.now.find(y => y.id === x.id)?.amount || 0); for (const y of x.parts) { const dd = applied(d, [[x.id, m, add]]), qq = P.payFunding(dd, m, y.date), got = qq.now.find(z => z.id === x.id)?.amount || 0; count('later share part checked on its payday'); if (got !== y.amount) bad('later-part-on-its-day', `${tag} ${x.name}: "${y.date} (share ${y.no}) ${$(y.amount)}", on that day it asks ${$(got)}`); add += y.amount; } }
  }
  if (o.state !== 'short') continue;
  // ---- Fund all --------------------------------------------------------------------------------------------
  const borrows = d.months.some(b => b.category_id === B.BORROW);
  const farBorrow = d.months.some(b => b.category_id === B.BORROW && b.month > addMonth(m, 1));
  const plan = P.payFundPlan(p.now, rta);
  const want = Math.min(o.total, Math.max(0, rta));
  if (plan.give !== want || plan.total !== o.total || plan.left !== o.total - want) bad('plan', `${tag} give ${plan.give} want ${want}`);
  // due-date order, as far as it goes
  { let free = Math.max(0, rta); for (const part of plan.parts) { const g = Math.min(part.amount, free); if (part.give !== g) bad('plan-order', tag); free -= g; } }
  { const billRows = p.now.filter(x => x.kind === 'bill'); for (let i = 1; i < billRows.length; i++) if (billRows[i - 1].due > billRows[i].due) bad('due-order', `${tag} ${billRows[i - 1].due} before ${billRows[i].due}`); const firstTarget = p.now.findIndex(x => x.kind !== 'bill'); if (firstTarget >= 0 && p.now.slice(firstTarget).some(x => x.kind === 'bill')) bad('bills-first', tag); }
  globalThis.__assigns = []; globalThis.__batches = [];
  const done = await P.fundPayday(d, m, p.now);
  const writes = globalThis.__assigns;
  if (closed) {
    count('closed month: Fund all');
    if (writes.length || globalThis.__batches.length) bad('closed-writes', `${tag} ${writes.length} writes in a closed month`);
    if (done.give !== 0 || done.left !== o.total || !/^Nothing funded: \w+ \d{4} is closed$/.test(P.payFundToast(done))) bad('closed-toast', `${tag} ${P.payFundToast(done)}`);
    continue;
  }
  if (plan.give > 0 && globalThis.__batches.length !== 1) bad('one-batch', `${tag} ${globalThis.__batches.length}`);
  if (plan.give <= 0 && writes.length) bad('writes-with-nothing', tag);
  const after = applied(d, writes), v2 = monthView(after, m);
  count('fund-all');
  if (plan.left > 0) count('fund-all partial');
  const fell = rta - v2.ready_to_assign;
  if (fell !== plan.give) note(farBorrow ? 'rta-fall-far-borrow' : borrows ? 'rta-fall-borrow' : 'rta-fall', `${tag} Ready to assign ${$(rta)}, funds ${$(plan.give)}, it became ${$(v2.ready_to_assign)}`);
  if (fell !== plan.give && !borrows) bad('rta-fall-without-borrow', tag);
  // L1: "after funding these $X" is what the page then shows.
  { const says = P.payFundAfter(d, m, plan); if (says !== v2.ready_to_assign) bad('after-funding-these', `${tag} says ${$(says)}, became ${$(v2.ready_to_assign)}`); else if (fell !== plan.give) count('after-funding-these exact where it does not fall cent for cent'); }
  if (rta >= 0 && v2.ready_to_assign < 0) bad('below-zero', `${tag} ${$(rta)} -> ${$(v2.ready_to_assign)} after funding ${$(plan.give)}`);
  const r2 = v2.groups.flatMap(g => g.rows);
  for (const r of r1) { const x = r2.find(y => y.id === r.id), give = done.parts.find(z => z.id === r.id)?.give || 0; if (x.assigned !== r.assigned + give || x.available !== r.available + give || x.activity !== r.activity) bad('other-rows-moved', `${tag} ${r.name}`); }
  for (const mm of [addMonth(m, -1), addMonth(m, 1)]) { const a = monthView(d, mm).groups.flatMap(g => g.rows), b = monthView(after, mm).groups.flatMap(g => g.rows); if (a.map(r => r.assigned).join() !== b.map(r => r.assigned).join()) bad('other-month-assigned', `${tag} ${mm}`); }
  const { p: q } = compare(after, m, t, tag + ' after Fund all:');
  if (plan.left === 0) { if (q.state !== 'ok' || q.total !== 0) bad('not-quiet-after', `${tag} after funding all ${$(plan.give)}: tile still ${$(q.total)} (${q.now.map(x => `${x.name} ${$(x.amount)} ${x.kind}`).join(', ')})`); if (o.split && q.laterTotal !== p.laterTotal) bad('fund-all-later-moved', `${tag} later ${$(p.laterTotal)} -> ${$(q.laterTotal)}`); }
  else if (q.total !== plan.left) bad('left-after', `${tag} tile ${$(q.total)} vs not funded ${$(plan.left)}`);
  // each funded row gone / reduced by its give
  for (const part of done.parts) { const nowAmt = q.now.find(x => x.id === part.id)?.amount || 0; if (nowAmt !== part.left) bad('row-after', `${tag} ${part.name}: funded ${$(part.give)} of ${$(part.amount)}, row now ${$(nowAmt)}`); }
  // Undo: restoring the written rows gives the first state back.
  const undone = applied(after, writes.map(([c, mm]) => [c, mm, r1.find(x => x.id === c).assigned]));
  if (viewKey(monthView(undone, m)) !== viewKey(v)) bad('undo', tag);
  // The toast and the note are exact.
  const toast = P.payFundToast(done);
  const moneyIn = s => [...s.matchAll(/\$([\d,]+\.\d\d)/g)].map(x => Math.round(Number(x[1].replace(/,/g, '')) * 100));
  if (done.give > 0 && done.left === 0) { const [tot, ...parts] = moneyIn(toast); if (tot !== done.give) bad('toast-total', `${tag} ${toast}`); if (parts.reduce((a, b) => a + b, 0) !== tot) bad('toast-sum', `${tag} ${toast}`); if (done.parts.length > 6) count('toast with "more"'); }
  if (done.give > 0 && done.left > 0) {
    const [fundedPart, notPart] = toast.split('. Not funded: ');
    const f = moneyIn(fundedPart), nf = moneyIn(notPart || '');
    if (f[0] !== done.give || f[1] !== done.total) bad('toast-partial-head', `${tag} ${toast}`);
    if (nf.reduce((a, b) => a + b, 0) !== done.left) bad('toast-partial-left', `${tag} ${toast}`);
    const note2 = P.payFundNote(plan), [h] = note2.split('. It funds, in this order: '), hm = moneyIn(h);
    if (hm[0] !== Math.max(0, rta) || hm[1] !== plan.left) bad('note-head', `${tag} ${note2}`);
    if (plan.left !== plan.total - Math.max(0, rta)) bad('note-less-than', `${tag} ${note2}`);
  }
  if (o.split) {
    // Fill this check (the UI's writes: Assigned + the row's amount), then the whole month instead.
    const w = p.now.map(x => [x.id, m, (r1.find(r => r.id === x.id).assigned || 0) + x.amount]);
    const a2 = applied(d, w), q2 = P.payFunding(a2, m, t), vv = monthView(a2, m);
    count('fill-this-check');
    if (q2.total !== 0) bad('fill-check-leaves', `${tag} after Fill this check ${$(p.total)}: still ${$(q2.total)} from this paycheck (${q2.now.map(x => `${x.name} ${$(x.amount)} ${x.kind}`).join(', ')})`);
    if (rta - vv.ready_to_assign !== p.total) (borrows ? note : bad)('fill-check-rta', `${tag} button says ${$(p.total)}, Ready to assign fell ${$(rta - vv.ready_to_assign)}`);
    if (q2.laterTotal !== p.laterTotal) bad('fill-check-later-moved', `${tag} later ${$(p.laterTotal)} -> ${$(q2.laterTotal)}`);
    const fills = F.fillToTargets(d, m, m), a3 = applied(d, fills.map(f => [f.id, m, f.assigned])), q3 = P.payFunding(a3, m, t);
    const leftT = q3.now.filter(x => x.kind !== 'bill'), neg = id => (r1.find(r => r.id === id).assigned || 0) < 0;
    if (leftT.length + q3.later.length) (([...leftT, ...q3.later].every(x => neg(x.id))) ? note : bad)('whole-month-leaves' + ([...leftT, ...q3.later].every(x => neg(x.id)) ? ' (negative Assigned only; the same Fill as 1.75.13)' : ''), `${tag} after Whole month instead (${$(fills.reduce((a, f) => a + f.add, 0))}): ${leftT.map(x => `${x.name} ${$(x.amount)}`).join(', ')} / later ${q3.later.map(x => `${x.name} ${$(x.amount)}`).join(', ')}`);
    if (q3.now.some(x => x.kind === 'bill')) count('whole-month-leaves-bills-short');
  }
}
console.log(`seeds ${SEEDS}, ${((Date.now() - T0) / 1000).toFixed(1)}s`);
for (const k of Object.keys(C).sort()) console.log(String(C[k]).padStart(7), k);
for (const [k, l] of Object.entries(EX)) { console.log('--- ' + k); for (const x of l) console.log('   ' + x); }
console.log(hard ? `HARD FAILURES: ${hard}` : 'no hard failure');
process.exit(hard ? 1 : 0);
}
export { generate, oracle, shares, quietAmount, plus, addMonth, lastOf, P, B, F, PD };
