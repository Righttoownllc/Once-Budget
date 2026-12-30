// QA (independent tester): payday funding against an oracle written from the feature's rules and from the budget
// engine itself, not from src/payfund.js. Round 4: a bill dated in a later month is checked against, and funded
// in, that month.
// Not part of `node --test` (name has no .test.): run from budget/web
//   [PF_OLD=<release 1.75.14's src/>] node --no-warnings test/qa-payfund-oracle.mjs [seeds=3000] [first=1]
// Prints counts and the first examples of every kind of disagreement. Exit code 1 when a hard check fails.
//
// GROUND TRUTH for "is this bill covered" (the criterion, stated): take the budget, post every bill of the window
// as a cash transaction in its category on its date (an overdue one today), let the month-end rolls run that
// autoRoll will have run by the bill's month (the engine's own planRoll, on the posted budget), and read the
// category's Available from monthView for the month the bill is dated in. The bills of month j are covered when
// that Available is not below $0.00. What a category has to be given for month j is exactly the amount that
// Available is below $0.00 (worked out month by month, the earlier months' amounts assigned first, each in its
// own month). So: one cent less in a month leaves that month one cent short, and nothing more than needed is
// asked. monthView has no dates inside a month, so a transaction dated later in the bill's month counts against
// the bill, exactly as it does for a bill of the current month in every release so far.
// monthView, goalNeed, paydaysBetween and planRoll are taken as given (they did not change in this round).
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
const OLD = process.env.PF_OLD ? await import(pathToFileURL(process.env.PF_OLD.replace(/\/?$/, '/')).href + 'payfund.js') : null;
const { monthView, goalNeed } = B;
const SEEDS = Number(process.argv[2] || 3000), FIRST = Number(process.argv[3] || 1);
const $ = c => B.fmt(c);

// ---- dates (own) -----------------------------------------------------------------------------------------
const D = iso => new Date(iso + 'T00:00:00Z');
const iso = d => d.toISOString().slice(0, 10);
const plus = (s, n) => iso(new Date(D(s).getTime() + n * 864e5));
const lastOf = month => { const [y, m] = month.split('-').map(Number); return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`; };
const addMonth = (month, n) => { const [y, m] = month.split('-').map(Number); return iso(new Date(Date.UTC(y, m - 1 + n, 1))).slice(0, 7); };
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const mname = m => MONTHS[Number(m.slice(5, 7)) - 1];
function step(date, freq) {
  if (freq === 'weekly') return plus(date, 7);
  if (freq === 'biweekly') return plus(date, 14);
  const [y, m, d] = date.split('-').map(Number);
  if (freq === 'yearly') return iso(new Date(Date.UTC(y + 1, m - 1, d)));
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return iso(new Date(Date.UTC(y, m, Math.min(d, last))));
}
const sum = (l, f = x => x) => l.reduce((a, x) => a + f(x), 0);

// ---- the engine as the judge -----------------------------------------------------------------------------
const rollOn = d => d.prefs.roll_card_overspending === '1' && !!d.prefs.payoff_category_id && d.categories.some(c => c.id === d.prefs.payoff_category_id && !c.deleted);
/** The month-end rolls autoRoll will have run once the calendar is in month `j` (it runs at every start of the app). */
function rolled(d, m0, j) {
  if (!rollOn(d)) return d;
  const done = d.prefs.rolled_through || null, from = done ? addMonth(done, 1) : addMonth(m0, -1), through = addMonth(j, -1);
  if (from > through) return d;
  const a = F.planRoll(d, from, through, d.prefs.payoff_category_id).after;
  return { ...a, prefs: { ...a.prefs, rolled_through: through } };
}
/** `d` with amounts added to Assigned ([[cat, month, cents]]) and bills posted as cash transactions. */
function world(d, adds = [], posts = []) {
  return { ...d, months: adds.length ? [...d.months, ...adds.filter(a => a[2]).map(([category_id, month, assigned]) => ({ category_id, month, assigned }))] : d.months,
    txs: posts.length ? [...d.txs, ...posts.map((b, i) => ({ id: `post-${b.cat}-${b.date}-${i}`, account_id: 'chk', amount: -b.amount, date: b.date, category_id: b.cat, payee: 'Posted bill' }))] : d.txs };
}
const availOf = (d, month, id) => monthView(d, month).groups.flatMap(g => g.rows).find(r => r.id === id)?.available ?? 0;
const assignedOf = (d, month, id) => monthView(d, month).groups.flatMap(g => g.rows).find(r => r.id === id)?.assigned || 0;
/** What category `id` has to be given, month by month, for its bills `list` (by date): { month: cents }. */
function truthAsk(d, m0, id, list) {
  const asks = {}, months = [...new Set(list.map(b => b.date.slice(0, 7)))].sort();
  for (const j of months) {
    const posts = list.filter(b => b.date.slice(0, 7) <= j).map(b => ({ ...b, cat: id }));
    let w = world(d, Object.entries(asks).map(([mm, c]) => [id, mm, c]), posts);
    if (j > m0) w = rolled(w, m0, j);
    const a = availOf(w, j, id), Bj = sum(list.filter(b => b.date.slice(0, 7) === j), b => b.amount);
    asks[j] = Bj > 0 ? Math.max(0, -a) : 0;
  }
  return asks;
}
/**
 * (payday-cover, owner's decision) WHERE what truthAsk asks is assigned: { month: cents }. "The money goes into the bill's
 * month if the current month was funded; if it is overspent, that is covered first and the rest goes into the bill's month."
 * While the first bill is dated after m0 and m0's Available is below $0.00, min(that overspending, the total asked) is
 * assigned in m0, and the later months are judged again by the engine with that amount assigned in m0 (truthAsk on that
 * budget). Not while a month-end roll still to run moves card overspending out of the category before that bill (the
 * engine's own roll changes that month's Available): then every part stays in its bill's month, as before.
 * The total must come out the same (checked: 'cover-total').
 */
function truthPut(d, m0, id, list, asks, avail0) {
  const total = sum(Object.values(asks));
  if (!list.length || !(total > 0) || !(avail0 < 0)) return asks;
  const first = list[0].date.slice(0, 7);
  if (!(first > m0) || availOf(rolled(d, m0, first), first, id) !== availOf(d, first, id)) return asks;
  const cover = Math.min(-avail0, total);
  return { [m0]: cover, ...truthAsk(world(d, [[id, m0, cover]]), m0, id, list) };
}

// ---- the oracle ------------------------------------------------------------------------------------------
function shares(total, n) { const out = []; let left = total; for (let i = 0; i < n; i++) { const s = Math.ceil(left / (n - i)); out.push(s); left -= s; } return out; }
function quietAmount(r, month) {
  const T = r.target, a = r.assigned || 0, av = r.available;
  if (!T) return 0;
  if (r.goal_type === 'by_date' && r.goal_date) {
    const gm = r.goal_date.slice(0, 7);
    if (month > gm) return 0;
    const [y1, m1] = month.split('-').map(Number), [y2, m2] = gm.split('-').map(Number), L = (y2 - y1) * 12 + (m2 - m1) + 1;
    return Math.max(0, Math.min(T - av, Math.ceil(Math.max(0, T - av + a) / L) - a));
  }
  return Math.max(0, T - Math.max(a, av));
}
/** Unpaid occurrences of the scheduled bills through `end`, by category (overdue: today), and what the list can't check. */
function windowBills(d, t0, end, rowId, payoff) {
  const out = { by: {}, cats: new Set(), nocat: { n: 0, total: 0 }, payoffBills: { n: 0, total: 0 } };
  for (const s of d.scheduled) {
    if (s.deleted || !(s.amount < 0) || !s.next_date) continue;
    if (!s.category_id && s.transfer_to) continue;
    const occ = [];
    for (let cur = s.next_date, i = 0; i < 500 && cur <= end; i++) { occ.push(cur); cur = step(cur, s.frequency); }
    if (!s.category_id || !rowId.has(s.category_id)) { const u = s.category_id === payoff ? out.payoffBills : out.nocat; u.n += occ.length; u.total += occ.length * -s.amount; continue; }
    out.cats.add(s.category_id);
    for (const cur of occ) (out.by[s.category_id] ||= []).push({ date: cur < t0 ? t0 : cur, amount: -s.amount, was: cur < t0 ? cur : null, sid: s.id });
  }
  for (const l of Object.values(out.by)) l.sort((a, b) => a.date.localeCompare(b.date) || b.amount - a.amount);
  return out;
}
function oracle(data, month, t0) {
  const scheds = PD.paySchedules(data);
  const current = month === t0.slice(0, 7);
  const v = monthView(data, month);
  const payoff = data.prefs.payoff_category_id || null;
  const rows = v.groups.flatMap(g => g.rows).filter(r => r.id !== payoff && r.id !== B.HOLD);
  const need = Object.fromEntries(rows.map(r => [r.id, goalNeed(r, month)]));
  const monthNeed = sum(Object.values(need));
  const out = { state: !current ? 'hidden' : !scheds.length ? 'noschedule' : 'nopayday', now: {}, later: {}, waits: {}, need, monthNeed, total: 0, laterTotal: 0, ahead: 0, aheadBy: {}, reach: [], rta: v.ready_to_assign, split: false, rows,
    allRows: v.groups.flatMap(g => g.rows), nocat: { n: 0, total: 0 }, payoffBills: { n: 0, total: 0 }, W: { by: {} }, W2: { by: {} } };
  if (!current || !scheds.length) return out;
  const payday = PD.paydaysBetween(data, plus(t0, 1), plus(t0, 62))[0]?.date;
  if (!payday) return out;
  out.payday = payday;
  out.payday2 = PD.paydaysBetween(data, plus(payday, 1), plus(t0, 124))[0]?.date || null;
  out.isPayday = PD.paydaysBetween(data, t0, t0).length > 0;
  out.anyBefore = PD.paydaysBetween(data, plus(t0, -62), t0).length > 0;
  const mdays = PD.paydaysBetween(data, month + '-01', lastOf(month)).map(p => p.date);
  const n = mdays.length, k = n ? Math.max(1, mdays.filter(d => d <= t0).length) : 0;
  out.n = n; out.k = k; out.mdays = mdays; out.early = n > 0 && mdays[0] > t0;
  const on = out.split = data.prefs['pay:split'] === '1';
  const rowId = new Set(rows.map(r => r.id));
  const W = out.W = windowBills(data, t0, payday, rowId, payoff), W2 = out.W2 = out.payday2 ? windowBills(data, t0, out.payday2, rowId, payoff) : W;
  out.nocat = W.nocat; out.payoffBills = W.payoffBills;
  out.billCount = sum(Object.values(W.by), l => l.length);
  out.reach = [...new Set(Object.values(W.by).flat().map(b => b.date.slice(0, 7)).filter(mm => mm > month))].sort();
  out.crosses = out.reach.length > 0;
  out.crosses2 = Object.values(W2.by).flat().some(b => b.date.slice(0, 7) > month);
  const hereAdd = [];
  for (const r of rows) {
    if (W2.cats.has(r.id)) {
      // (payday-cover) lines: what each month's bills are short as its page reads today (truthAsk, unchanged); asks: where the amount is assigned (truthPut).
      const list = W.by[r.id] || [], lines = truthAsk(data, month, r.id, list), amount = sum(Object.values(lines)), asks = truthPut(data, month, r.id, list, lines, r.available), here = asks[month] || 0;
      if (amount > 0) { out.now[r.id] = { amount, kind: 'bill', here, ahead: amount - here, asks, lines, bills: list }; hereAdd.push([r.id, month, here]); for (const [mm, c] of Object.entries(asks)) if (mm !== month && c > 0) out.aheadBy[mm] = (out.aheadBy[mm] || 0) + c; }
      if (out.payday2 && (W2.by[r.id] || []).length > list.length) { const more = sum(Object.values(truthAsk(data, month, r.id, W2.by[r.id]))) - amount; if (more > 0) out.waits[r.id] = more; }
      continue;
    }
    if (!on || !(need[r.id] > 0)) continue;
    const monthly = r.target > 0 && !(r.goal_type === 'by_date' && r.goal_date);
    if (monthly && n >= 2) {
      const sh = shares(r.target, n), asked = sum(sh.slice(0, k));
      const now = Math.max(0, asked - Math.max(r.assigned || 0, r.available));
      if (now > 0) { out.now[r.id] = { amount: now, kind: 'share', asked, here: now, ahead: 0 }; hereAdd.push([r.id, month, now]); }
    } else { const a = quietAmount(r, month); out.now[r.id] = { amount: a, kind: monthly ? 'whole' : 'goal', here: a, ahead: 0 }; hereAdd.push([r.id, month, a]); }
  }
  out.total = sum(Object.values(out.now), x => x.amount);
  out.ahead = sum(Object.values(out.now), x => x.ahead);
  // Later: what this month's "Below target" still asks for once this month's part of `now` is assigned in it.
  if (on) for (const r of monthView(world(data, hereAdd), month).groups.flatMap(g => g.rows)) { if (r.id === payoff || r.id === B.HOLD) continue; const rest = goalNeed(r, month); if (rest > 0) out.later[r.id] = rest; }
  out.laterTotal = sum(Object.values(out.later));
  out.state = out.total > 0 ? 'short' : 'ok';
  return out;
}

// ---- the generator ---------------------------------------------------------------------------------------
const rng = seed => { let s = (seed * 2654435761) >>> 0; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; };
const NAMES = ['Rent', 'Electric', 'Internet', 'Phone', 'Car loan', 'Groceries', 'Fuel', 'Fun money'];
const SPECIAL = ['2026-12-29', '2026-12-31', '2027-12-31', '2027-01-31', '2027-02-28', '2028-02-29', '2027-08-31', '2027-09-30', '2028-01-01', '2027-03-01', '2027-12-25'];
/** o.split, o.noBorrow, o.lag (leave pending rolls unrun). Returns { d, t, m, info }. */
function generate(seed, o = {}) {
  const r = rng(seed), int = (a, b) => a + Math.floor(r() * (b - a + 1)), pick = l => l[int(0, l.length - 1)], chance = p => r() < p;
  const tm = r();
  let t = tm < 0.12 ? pick(SPECIAL) : tm < 0.6 ? plus(lastOf(addMonth('2026-11', int(0, 26))), -int(0, 8)) : tm < 0.7 ? `${pick(['2026', '2027'])}-12-${int(18, 31)}` : plus('2026-11-01', int(0, 800));
  const one = id => { const f = pick(['weekly', 'biweekly', 'biweekly', 'semimonthly', 'semimonthly', 'monthly']); const weekend = pick(['before', 'after', 'same']);
    return f === 'semimonthly' ? { id, name: id === 'a' ? '' : 'Side job', freq: f, days: pick([[1, 15], [15, 31], [int(1, 14), int(15, 31)], [5, 20]]), weekend } : { id, name: id === 'a' ? '' : 'Side job', freq: f, start: plus(t, int(-60, 60)), weekend }; };
  const pay = [];
  if (!chance(0.04)) { pay.push(one('a')); if (chance(0.25)) pay.push(one('b')); }
  if (chance(0.03)) pay.splice(0, 9, { id: 'far', name: '', freq: 'monthly', start: plus(t, 200), weekend: 'same' });
  if (chance(0.04)) pay.splice(0, 9, { id: 'first', name: '', freq: pick(['monthly', 'biweekly']), start: plus(t, int(20, 61)), weekend: 'same' });   // before the first payday, a long window
  const data0 = { prefs: { 'pay:schedule': JSON.stringify(pay) } };
  const mode = r();
  if (pay.length && mode < 0.3) {
    const m0 = t.slice(0, 7), days = PD.paydaysBetween(data0, m0 + '-01', lastOf(m0)).map(p => p.date);
    if (days.length) { const d = pick(days), last = days[days.length - 1]; t = mode < 0.14 ? (chance(0.6) ? last : d) : mode < 0.2 ? (plus(d, -1).slice(0, 7) === m0 ? plus(d, -1) : d) : mode < 0.26 ? (plus(last, 1).slice(0, 7) === m0 ? plus(last, 1) : d) : (days[0] > m0 + '-01' ? plus(days[0], -1) : d); }
  }
  const m = t.slice(0, 7), prev = addMonth(m, -1), next = addMonth(m, 1), end = lastOf(m);
  const groups = [{ id: 'g0', name: 'Bills', sort: 0 }, { id: 'g1', name: 'Everyday', sort: 1 }, { id: 'g2', name: 'Cards', sort: 2 }, { id: 'gi', name: 'Income', sort: 3, is_income: 1 }];
  const categories = NAMES.map((name, i) => {
    const kind = r(), target = kind < 0.25 ? 0 : chance(0.5) ? int(1, 400) * 100 : int(1, 40000);
    const c = { id: 'c' + i, group_id: i < 5 ? 'g0' : 'g1', name, sort: i, target, goal_type: 'monthly', goal_date: null, note: '' };
    if (target && kind > 0.88) { c.goal_type = 'by_date'; c.goal_date = chance(0.15) ? null : `${plus(t, int(-60, 400))}`; }
    if (chance(0.04)) c.hidden = 1;
    return c;
  });
  const payoffGone = chance(0.02);
  categories.push({ id: 'pay', group_id: 'g2', name: 'Card payoff', sort: 20, target: chance(0.2) ? 5000 : 0, goal_type: 'monthly', note: '', ...(payoffGone ? { deleted: 1 } : {}) });
  categories.push({ id: 'inc', group_id: 'gi', name: 'Paycheck', sort: 21, target: 0, note: '' });
  const accounts = [{ id: 'chk', name: 'Demo Checking', type: 'checking', on_budget: 1, sort: 0 }, { id: 'visa', name: 'Visa Demo', type: 'credit', on_budget: 1, sort: 1 }, { id: 'mc', name: 'Demo Mastercard', type: 'credit', on_budget: 1, sort: 2 }, { id: 'sav', name: 'Demo Savings', type: 'savings', on_budget: 0, sort: 3 }, { id: 'loan', name: 'Demo Car Loan', type: 'loan', on_budget: 0, sort: 4 }];
  const scheduled = [];
  const bill = (id, category_id, amount, next_date, frequency, extra = {}) => ({ id, account_id: 'chk', payee: 'Demo ' + id, category_id, amount: -amount, next_date, frequency, ...extra });
  const nearNext = () => plus(next + '-01', int(-3, 12));
  for (const c of categories.slice(0, 8)) {
    const nb = chance(0.55) ? pick([1, 1, 1, 2, 2, 3]) : 0;
    for (let i = 0; i < nb; i++) { const w = r(); scheduled.push(bill(`s-${c.id}-${i}`, c.id, chance(0.5) ? int(5, 900) * 100 : int(100, 90000), w < 0.45 ? nearNext() : w < 0.57 ? plus(t, int(-70, -1)) : w < 0.67 ? plus(t, int(0, 3)) : plus(t, int(0, 50)), pick(['monthly', 'monthly', 'monthly', 'weekly', 'biweekly', 'yearly']))); }
  }
  if (chance(0.25)) scheduled.push({ id: 'xfer', account_id: 'chk', transfer_to: 'visa', payee: 'Card payment', category_id: null, amount: -int(10, 300) * 100, next_date: plus(t, int(0, 20)), frequency: 'monthly' });
  if (chance(0.25)) scheduled.push({ id: 'income', account_id: 'chk', payee: 'Paycheck', category_id: chance(0.5) ? 'inc' : null, amount: int(500, 2000) * 100, next_date: plus(t, int(0, 14)), frequency: 'biweekly' });
  if (chance(0.1)) scheduled.push(bill('s-nocat', null, 4200, plus(t, int(-3, 20)), pick(['monthly', 'weekly'])));
  if (chance(0.08)) scheduled.push(bill('s-payoff', 'pay', 9900, plus(t, int(-2, 12)), pick(['monthly', 'weekly'])));
  if (chance(0.25)) scheduled.push(bill('s-loan', pick(['c0', 'c4', 'c7']), int(50, 600) * 100, chance(0.5) ? nearNext() : plus(t, chance(0.1) ? int(-20, -1) : int(0, 40)), 'monthly', { transfer_to: 'loan', payee: 'Demo Car Loan' }));
  if (chance(0.05)) scheduled.push(bill('s-gone', 'c-deleted', 7700, plus(t, 1), 'monthly'));
  if (chance(0.05)) scheduled.push(bill('s-del', 'c0', 123400, plus(t, 1), 'monthly', { deleted: 1 }));
  if (chance(0.05)) scheduled.push({ ...bill('s-refund', 'c5', 0, plus(t, 1), 'monthly'), amount: 2500 });
  // What each category's bills come to in the next month within reach (for "budgeted ahead" amounts).
  const nextBills = {};
  for (const s of scheduled) { if (!(s.amount < 0) || s.deleted || !s.category_id) continue; for (let cur = s.next_date, i = 0; i < 60 && cur <= plus(t, 70); i++, cur = step(cur, s.frequency)) if (cur.slice(0, 7) === next) nextBills[s.category_id] = (nextBills[s.category_id] || 0) + -s.amount; }
  const months = [], txs = [{ id: 'in', account_id: 'chk', amount: int(0, 9000) * 100, date: m + '-01', category_id: chance(0.3) ? 'inc' : null, payee: 'Paycheck' }];
  if (chance(0.5)) txs.push({ id: 'in0', account_id: 'chk', amount: int(0, 3000) * 100, date: prev + '-15', category_id: null, payee: 'Paycheck' });
  let n = 0;
  const tx = (account_id, amount, date, category_id, payee = 'Corner Shop', extra = {}) => txs.push({ id: 't' + n++, account_id, amount, date, category_id, payee, ...extra });
  const dayIn = (mm, a, b) => `${mm}-${String(int(a, b)).padStart(2, '0')}`;
  const today = Number(t.slice(8)), lastDay = Number(end.slice(8)), card = () => pick(['visa', 'visa', 'mc']);
  const info = { ahead: {} };
  for (const c of categories.slice(0, 8)) {
    const am = r();
    if (am < 0.7) months.push({ category_id: c.id, month: m, assigned: am < 0.15 ? c.target : am < 0.25 && !o.noNeg ? -int(1, 20000) : am < 0.35 ? 0 : int(0, 50000) });
    if (chance(0.3)) months.push({ category_id: c.id, month: prev, assigned: int(-50, 300) * 100 });
    // Next month: budgeted ahead with nothing, a part, exactly the bills, more, or below $0.00.
    const nb = nextBills[c.id] || 0, nm = r();
    const kind = nm < 0.3 ? 'none' : nm < 0.5 ? 'part' : nm < 0.68 ? 'exact' : nm < 0.83 ? 'more' : nm < 0.9 ? 'neg' : nm < 0.95 ? 'cent' : 'other';
    info.ahead[c.id] = kind;
    const a = kind === 'none' ? null : kind === 'part' ? (nb ? int(1, Math.max(1, nb - 1)) : int(1, 300) * 100) : kind === 'exact' ? (nb || int(1, 300) * 100) : kind === 'more' ? nb + int(1, 30000) : kind === 'neg' ? -int(1, 30000) : kind === 'cent' ? Math.max(0, nb - 1) : int(0, 40000);
    if (a !== null) months.push({ category_id: c.id, month: next, assigned: a });
    if (chance(0.05)) months.push({ category_id: c.id, month: addMonth(m, 2), assigned: int(-50, 300) * 100 });
    if (chance(0.45)) tx('chk', -int(100, 30000), dayIn(m, 1, today), c.id);
    if (chance(0.3)) tx(card(), -int(100, 30000), dayIn(m, 1, today), c.id);
    if (chance(0.06) && today < lastDay) tx(chance(0.5) ? 'chk' : card(), -int(100, 20000), dayIn(m, today + 1, lastDay), c.id, 'Booked Ahead');   // later this month
    if (chance(0.12)) tx(chance(0.5) ? 'chk' : card(), -int(100, 20000), dayIn(next, 1, 28), c.id, 'Booked Ahead');                               // next month
    if (chance(0.1)) tx(card(), -int(100, 20000), dayIn(prev, 1, 28), c.id);
    if (chance(0.04)) tx(chance(0.5) ? 'chk' : card(), int(100, 9000), dayIn(m, 1, today), c.id, 'Refund');
  }
  // Card payments: earlier this month, later this month (before the month ends), last month.
  const payCard = (c, cents, date) => { const id = 'p' + n++; txs.push({ id: id + 'a', account_id: 'chk', amount: -cents, date, category_id: null, transfer_id: id, payee: 'Transfer' }, { id: id + 'b', account_id: c, amount: cents, date, category_id: null, transfer_id: id, payee: 'Transfer' }); };
  if (chance(0.25)) payCard(card(), int(10, 400) * 100, dayIn(m, 1, today));
  if (chance(0.1) && today < lastDay) payCard(card(), int(10, 400) * 100, dayIn(m, today + 1, lastDay));
  if (chance(0.1)) payCard(card(), int(10, 300) * 100, dayIn(prev, 1, 28));
  if (chance(0.05)) tx(card(), -int(100, 20000), dayIn(m, 1, today), null, 'No category');
  if (!o.noBorrow && chance(0.06)) months.push({ category_id: B.HOLD, month: next, assigned: int(1, 500) * 100 });
  if (!o.noBorrow && chance(0.06)) months.push({ category_id: B.BORROW, month: next, assigned: -int(1, 500) * 100 });
  if (!o.noBorrow && chance(0.03)) months.push({ category_id: B.BORROW, month: addMonth(m, 2), assigned: -int(1, 500) * 100 });
  const prefs = { payoff_category_id: 'pay', ...(pay.length ? { 'pay:schedule': JSON.stringify(pay) } : {}), 'pay:split': (o.split ?? chance(0.6)) ? '1' : '0' };
  if (chance(0.05)) prefs.closed_through = chance(0.5) ? prev : m;
  let d = { accounts, groups, categories, months, txs, scheduled, rules: [], prefs };
  info.roll = chance(0.55);
  if (info.roll) {
    prefs.roll_card_overspending = '1';
    const rt = r();
    prefs.rolled_through = rt < 0.8 ? addMonth(prev, -1) : rt < 0.9 ? addMonth(prev, -2) : null;
    if (!prefs.rolled_through) delete prefs.rolled_through;
    info.lag = !!o.lag || chance(0.04);
    // The app runs pending rolls at every start: the books as the screen has them hold last month's roll.
    if (!info.lag && rollOn(d)) { d = rolled(d, m, m); if (!d.prefs.rolled_through) d = { ...d, prefs: { ...d.prefs, rolled_through: prev } }; else if (d.prefs.rolled_through < prev) d = { ...d, prefs: { ...d.prefs, rolled_through: prev } }; }
  }
  return { d, t, m, info };
}

// ---- checks ----------------------------------------------------------------------------------------------
const C = {}, EX = {};
const count = (k, n = 1) => { C[k] = (C[k] || 0) + n; };
let hard = 0;
const bad = (k, msg, isHard = true) => { count((isHard ? 'FAIL ' : 'soft ') + k); if (isHard) hard++; (EX[k] ||= []).length < 5 && EX[k].push(msg); };
const note = (k, msg) => { count('note ' + k); (EX[k] ||= []).length < 4 && EX[k].push(msg); };
const applied = (d, writes) => ({ ...d, months: [...d.months.filter(b => !writes.some(([c, mm]) => b.category_id === c && b.month === mm)), ...writes.map(([category_id, month, assigned]) => ({ category_id, month, assigned }))] });
const viewKey = v => [v.ready_to_assign, v.rta_raw, v.cash, v.assigned_future, v.totals.assigned, v.totals.activity, v.totals.available, v.income_total,
  v.groups.map(g => `${g.id}:` + g.rows.map(r => `${r.id}=${r.assigned}/${r.activity}/${r.available}`).join(',')).join(';')].join('|');
const name = (d, id) => d.categories.find(c => c.id === id)?.name || id;
const rowKey = x => !x ? '-' : [x.kind, x.amount, x.toTarget, x.beyond, x.ahead || 0, x.billTotal ?? '', x.due ?? '', x.billsShort ?? '', x.asked ?? '', x.have ?? '', x.share ?? '', x.no ?? '', x.of ?? '', (x.bills || []).map(b => b.date + ':' + b.amount).join('+'), (x.months || []).map(q => `${q.month}:${q.amount}:${q.have}:${q.before}:${q.credit}`).join('+')].join('|');
const laterKey = x => !x ? '-' : [x.kind, x.amount, x.nextBill ?? '', (x.parts || []).map(y => y.date + ':' + y.amount).join('+')].join('|');
const moneyIn = s => [...s.matchAll(/(-?)\$([\d,]+\.\d\d)/g)].map(x => (x[1] ? -1 : 1) * Math.round(Number(x[2].replace(/,/g, '')) * 100));
/** A short description of a category for a repro line. */
const brief = (d, m, id) => { const next = addMonth(m, 1); return `${name(d, id)} [${mname(m)} Assigned ${$(assignedOf(d, m, id))} Available ${$(availOf(d, m, id))}; ${mname(next)} Assigned ${$(assignedOf(d, next, id))} Available ${$(availOf(d, next, id))}; bills ${d.scheduled.filter(s => s.category_id === id && !s.deleted && s.amount < 0).map(s => `${$(-s.amount)} ${s.next_date} ${s.frequency}`).join(', ')}]`; };

function compare(d, m, t, tag, opt = {}) {
  const p = P.payFunding(d, m, t), o = oracle(d, m, t);
  if (p.state !== o.state) bad('state', `${tag} state ${p.state} vs oracle ${o.state} (app total ${$(p.total)}, oracle ${$(o.total)})`);
  if (!opt.quiet) count('state ' + o.state);
  const seen = new Set();
  for (const x of p.now) { if (seen.has(x.id)) bad('dup', `${tag} ${x.name} listed twice`); seen.add(x.id); if (!(x.amount > 0) || !Number.isInteger(x.amount)) bad('empty-row', `${tag} ${x.name} ${x.amount}`); }
  for (const id of new Set([...p.now.map(x => x.id), ...Object.keys(o.now)])) {
    const x = p.now.find(y => y.id === id), a = x?.amount || 0, b = o.now[id]?.amount || 0, kind = o.now[id]?.kind || x?.kind;
    if (a !== b) bad(`now-amount-${kind}${kind === 'bill' ? (a > b ? '-asks-too-much' : '-asks-too-little') : ''}${rollOn(d) ? '' : ''}`, `${tag} ${brief(d, m, id)}: app ${$(a)} ${(x?.months || []).map(q => `${q.month} ${$(q.amount)} have ${$(q.have)} credit ${$(q.credit)}`).join(' / ')}; engine says ${$(b)} ${JSON.stringify(o.now[id]?.asks || {})} roll ${rollOn(d) ? 'on, through ' + d.prefs.rolled_through : 'off'}`);
    else if (kind === 'bill' && x) {
      // Month by month: each part is assigned in the month the engine needs it in.
      const by = x.put ? Object.fromEntries(x.put.map(q => [q.month, q.amount])) : x.months ? Object.fromEntries(x.months.map(q => [q.month, q.amount])) : { [m]: x.amount };   // (payday-cover) put: where it is assigned
      const want = Object.fromEntries(Object.entries(o.now[id].asks).filter(([, c]) => c > 0));
      if (sum(Object.values(want)) !== b) bad('cover-total', `${tag} ${brief(d, m, id)}: placed ${JSON.stringify(want)}, asked ${$(b)}`);
      if ((x.cover || 0) !== (o.now[id].asks !== o.now[id].lines ? o.now[id].asks[m] : 0) || (x.cover > 0 && (x.coverOf !== -availOf(d, m, id) || !x.put[0].here || !x.put[0].cover || x.put.slice(1).some(q => q.here || !(q.month > m))))) bad('cover', `${tag} ${brief(d, m, id)}: app covers ${$(x.cover || 0)} of ${$(x.coverOf || 0)}; engine ${JSON.stringify(o.now[id].asks)}`);
      if (x.cover > 0 && !opt.quiet) count(x.ahead > 0 ? 'bill row: covers this month\'s overspending, the rest in a later month' : 'bill row: covers this month\'s overspending only (all of it in this month)');
      if (JSON.stringify(Object.entries(by).sort()) !== JSON.stringify(Object.entries(want).sort())) bad('now-month-split', `${tag} ${brief(d, m, id)}: app ${JSON.stringify(by)} engine ${JSON.stringify(want)}`);
      if ((x.ahead || 0) !== o.now[id].ahead) bad('row-ahead', `${tag} ${x.name} ahead ${x.ahead} vs ${o.now[id].ahead}`);
    }
  }
  if (p.total !== sum(p.now, x => x.amount)) bad('total', `${tag} total ${p.total}`);
  if (p.total !== o.total) bad('total-oracle', `${tag} total ${$(p.total)} oracle ${$(o.total)}`);
  if (p.monthNeed !== o.monthNeed) bad('monthNeed', `${tag} ${p.monthNeed} vs ${o.monthNeed}`);
  if (p.ahead !== o.ahead || p.ahead !== sum(p.now, x => x.ahead || 0)) bad('ahead-total', `${tag} ahead ${p.ahead} oracle ${o.ahead}`);
  if (JSON.stringify(Object.entries(p.aheadBy).sort()) !== JSON.stringify(Object.entries(o.aheadBy).sort())) bad('aheadBy', `${tag} ${JSON.stringify(p.aheadBy)} vs ${JSON.stringify(o.aheadBy)}`);
  if (o.state === 'short' || o.state === 'ok') {
    if (p.reach.join() !== o.reach.join()) bad('reach', `${tag} app ${p.reach} oracle ${o.reach}`);
    if (p.payday?.date !== o.payday) bad('payday', `${tag} payday ${p.payday?.date} vs ${o.payday}`);
    if ((p.payday2?.date || null) !== o.payday2) bad('payday2', `${tag} ${p.payday2?.date} vs ${o.payday2}`);
    if (p.n !== o.n || p.k !== o.k) bad('n-k', `${tag} n ${p.n}/${o.n} k ${p.k}/${o.k}`);
    if (p.billCount !== o.billCount) bad('billCount', `${tag} ${p.billCount} vs ${o.billCount}`);
    if (p.isPayday !== o.isPayday) bad('isPayday', `${tag} app ${p.isPayday} oracle ${o.isPayday}`);
    if (p.early !== o.early) bad('early', `${tag} app ${p.early} oracle ${o.early}`);
    if (o.n && p.shareDay !== o.mdays[o.k - 1]) bad('shareDay', `${tag} ${p.shareDay} vs ${o.mdays[o.k - 1]}`);
    if (!!p.last !== o.anyBefore) bad('last', `${tag} app last ${p.last?.date} oracle ${o.anyBefore}`);
    for (const [k, a, b] of [['nocat', p.unchecked.nocat, o.nocat], ['payoff', p.unchecked.payoff, o.payoffBills]]) if (a.n !== b.n || a.total !== b.total) bad('unchecked-' + k, `${tag} app ${a.n} (${$(a.total)}) oracle ${b.n} (${$(b.total)})`);
    // The "Not listed ... can wait" amounts as the definition has them (the test at the next payday is below).
    for (const id of new Set([...p.waits.map(w => w.id), ...Object.keys(o.waits)])) { const a = p.waits.find(w => w.id === id)?.amount || 0, b = o.waits[id] || 0; if (a !== b) bad('waits-amount', `${tag} ${brief(d, m, id)}: note ${$(a)}, engine ${$(b)} (payday ${o.payday}, after it ${o.payday2})`); }
    // Bill rows: every figure of the row's own words.
    for (const x of p.now.filter(x => x.kind === 'bill')) {
      const ob = o.now[x.id]; if (!ob) continue;
      if (!opt.quiet) { count('bill row'); if (x.months) count(x.months.length > 1 ? 'bill row: two or more months ask' : x.months[0].here ? 'bill row: months, here only' : 'bill row: a later month only'); }
      if (sum(x.bills, b => b.amount) !== x.billTotal) bad('billTotal', `${tag} ${x.name}`);
      if (x.bills.some(b => b.date < t || b.date > o.payday)) bad('bill-window', `${tag} ${x.name} bill outside today..payday`);
      if (!x.months) {
        if (x.bills.some(b => b.date.slice(0, 7) !== m)) bad('plain-row-with-later-bill', `${tag} ${x.name}`);
        if (x.amount !== x.billTotal - x.available) bad('bill-words', `${tag} ${x.name}: ${$(x.billTotal)} bills, ${$(x.available)} there, needs ${$(x.amount)}`);
        if (x.billTotal !== sum(ob.bills.filter(b => b.date.slice(0, 7) === m), b => b.amount)) bad('plain-row-bills', `${tag} ${x.name}: row ${$(x.billTotal)} vs the month's window bills`);
      } else {
        let asked = 0;
        if (sum(x.months, q => q.amount) !== x.amount) bad('months-sum', `${tag} ${x.name}`);
        if (sum(x.months, q => q.billTotal) !== x.billTotal) bad('months-bills-sum', `${tag} ${x.name}`);
        const first = ob.bills[0].date.slice(0, 7);
        for (const q of x.months) {
          const mine = ob.bills.filter(b => b.date.slice(0, 7) === q.month), bt = sum(mine, b => b.amount), before = sum(ob.bills.filter(b => b.date.slice(0, 7) < q.month), b => b.amount);
          if (q.billTotal !== bt || q.bills.length !== mine.length) bad('month-bills', `${tag} ${x.name} ${q.month}: ${$(q.billTotal)} vs ${$(bt)}`);
          if (q.here !== (q.month === m)) bad('month-here', `${tag} ${x.name}`);
          if (q.before !== before) bad('month-before', `${tag} ${x.name} ${q.month}: before ${$(q.before)} vs ${$(before)}`);
          // "$H set aside in January [after its earlier bills] (counting $C ...)": H is January's Available as its page has it, plus what
          // the earlier months of this row are given, less the earlier bills, plus C. And "needs N": N = bills - H.
          const earlier = sum(Object.entries(ob.lines).filter(([mm]) => mm < q.month), ([, c]) => c);   // (payday-cover) the row's lines read as truthAsk has them
          if (q.have !== availOf(d, q.month, x.id) + q.credit + earlier - before) bad('month-have', `${tag} ${x.name} ${q.month}: says ${$(q.have)}; ${mname(q.month)}'s page has ${$(availOf(d, q.month, x.id))}, credit ${$(q.credit)}, earlier asks ${$(earlier)}, earlier bills ${$(before)}`);
          if (q.amount !== q.billTotal - q.have) bad('month-words', `${tag} ${x.name} ${q.month}: ${$(q.have)} of ${$(q.billTotal)} needs ${$(q.amount)}`);
          // The credit: exactly what the rolls to come raise that month's Available by, as the engine plans them today.
          const cr = q.here ? 0 : availOf(rolled(d, m, first), q.month, x.id) - availOf(d, q.month, x.id);
          if (q.credit !== (first > m ? cr : 0)) bad('month-credit', `${tag} ${brief(d, m, x.id)} ${q.month}: says ${$(q.credit)} moves to Card payoff; the engine's roll moves ${$(cr)}`);
          if (q.credit > 0 && !opt.quiet) count('bill row with card overspending counted (credit)');
          if (q.credit < 0) bad('credit-negative', `${tag} ${x.name}`);
          if (!q.here && q.have < 0 && !opt.quiet) count('later month reads "overspent in <month>"');
          if (!q.here && q.before > 0 && !opt.quiet) count('later month reads "after its earlier bills"');
          // due / billsShort: the first bill of the month its money does not reach.
          let left = Math.max(0, q.have), paid = 0, due = mine[0];
          for (const b of mine) { if (left >= b.amount) { left -= b.amount; paid++; } else { due = b; break; } }
          if (q.due !== due.date || q.billsShort !== mine.length - paid || (q.dueWas || null) !== (due.was || null)) bad('month-due', `${tag} ${x.name} ${q.month}: due ${q.due} short ${q.billsShort}`);
          asked += q.amount;
        }
        if (x.due !== x.months[0].due || x.billsShort !== sum(x.months, q => q.billsShort)) bad('row-due', `${tag} ${x.name}`);
        if (!(x.ahead > 0) && !(x.cover > 0)) bad('months-without-ahead', `${tag} ${x.name}`);   // (payday-cover) a row that covers this month's overspending with all it asks has months and no ahead
      }
      const wasA = x.bills.map(b => b.was || '').sort().join(), wasO = ob.bills.filter(b => x.bills.some(y => y.date === b.date && y.sid === b.sid)).map(b => b.was || '').sort().join();
      if (wasA !== wasO) bad('overdue-since', `${tag} ${x.name}: app ${wasA} oracle ${wasO}`);
      if (x.dueWas && !(x.dueWas < t && x.due === t)) bad('dueWas', `${tag} ${x.name} ${x.dueWas} ${x.due}`);
    }
    for (const x of p.now.filter(x => x.kind === 'share')) {
      const sh = shares(x.target, o.n);
      if (x.share !== sh[o.k - 1] || x.asked !== sum(sh.slice(0, o.k)) || x.no !== o.k || x.of !== o.n) bad('share-words', `${tag} ${x.name}`);
      if (x.amount !== x.asked - x.have + x.beyond) bad('share-row-words', `${tag} ${x.name}`);
    }
    for (const x of p.now) if (x.kind !== 'bill') {
      const r = o.rows.find(y => y.id === x.id);
      if (x.assigned !== (r.assigned || 0) || x.available !== r.available || x.target !== r.target) bad('row-figures', `${tag} ${x.name}`);
      if (x.ahead || x.months) bad('target-row-ahead', `${tag} ${x.name}`);
      if (x.beyond > 0 && !(r.assigned < 0)) bad('beyond-without-negative-assigned', `${tag} ${x.name}`);
    }
  }
  if (o.split) {
    for (const id of new Set([...p.later.map(x => x.id), ...Object.keys(o.later)])) { const a = sum(p.later.filter(x => x.id === id), x => x.amount), b = o.later[id] || 0; if (a !== b) bad('later-amount', `${tag} ${name(d, id)} later app ${$(a)} oracle ${$(b)}`); }
    if (p.laterTotal !== o.laterTotal || p.laterTotal !== sum(p.later, x => x.amount)) bad('laterTotal', `${tag} ${p.laterTotal} vs ${o.laterTotal}`);
    // The sum line: total + later = below target + own beyond + ahead, per category and in all.
    let own = 0;
    for (const r of o.rows) {
      const here = o.now[r.id]?.here || 0, ahead = o.now[r.id]?.ahead || 0, later = o.later[r.id] || 0, need = o.need[r.id], b = here + later - need;
      if (b < 0) bad('identity-cat', `${tag} ${r.name}: here ${$(here)} + later ${$(later)} < below target ${$(need)}`);
      const px = p.now.find(x => x.id === r.id), pb = px?.beyond || 0;
      if (pb !== b + ahead) bad('beyond-cat', `${tag} ${r.name}: beyond app ${$(pb)} oracle ${$(b)} + ahead ${$(ahead)}`);
      if (px && (px.toTarget + px.beyond !== px.amount || px.toTarget < 0 || px.beyond < 0)) bad('toTarget+beyond', `${tag} ${r.name}`);
      if (px) { const bp = P.payBeyondParts(px); if (bp.bill + bp.over + bp.neg !== px.beyond - (px.ahead || 0) || bp.bill < 0 || bp.over < 0 || bp.neg < 0) bad('beyond-parts', `${tag} ${r.name} ${JSON.stringify(bp)} beyond ${px.beyond} ahead ${px.ahead}`); }
      own += b;
    }
    if (p.total + p.laterTotal !== p.monthNeed + p.beyond || p.beyond !== own + o.ahead) bad('identity-total', `${tag} ${p.total}+${p.laterTotal} vs ${p.monthNeed}+${p.beyond} (oracle own ${own} ahead ${o.ahead})`);
    if (!opt.quiet && p.ahead > 0) count(p.beyond - p.ahead > 0 ? 'sum line with both extra terms' : 'sum line with the next-month term only');
    for (const x of p.later) if (x.kind === 'share') { if (sum(x.parts, y => y.amount) !== x.amount) bad('later-parts', `${tag} ${x.name}`); if (x.parts.some(y => y.date <= t)) bad('later-part-past', `${tag} ${x.name}`); }
    // A waiting bill row that reads "<Month>'s target, not needed for a bill: what its bills still need is assigned in <next>":
    // counted, with whether the category has a bill of this month in the window that IS funded by this row.
    for (const x of p.later) if (x.kind === 'bill') { const y = p.now.find(z => z.id === x.id && z.ahead > 0); if (y && !opt.quiet) { count('later bill row reads "target, not needed for a bill ... assigned in <next month>"'); if (y.months.some(q => q.here)) count('  ... while the same row above asks for money this month too'); } }
  } else if (p.later.length || p.now.some(x => x.kind !== 'bill') || Object.keys(p.byId).length) bad('off-not-bills-only', `${tag}`);
  return { p, o };
}

/** The books at the next payday: this window's bills posted on their dates and their schedules moved on. */
function postedThrough(d, o, cutoff) {
  const posts = Object.entries(o.W.by).flatMap(([cat, l]) => l.filter(b => b.date <= cutoff).map(b => ({ ...b, cat })));
  const scheduled = d.scheduled.map(s => { if (s.deleted || !(s.amount < 0) || !s.next_date || !s.category_id) return s; let cur = s.next_date, i = 0; while (cur <= cutoff && i++ < 500) cur = step(cur, s.frequency); return { ...s, next_date: cur }; });
  return { ...world(d, [], posts), scheduled };
}
const billAsk = (q, id) => q.now.find(x => x.id === id && x.kind === 'bill')?.amount || 0;

/** Fund through the app's own fundPayday; returns { plan, writes, after, labels }. */
async function fund(d, m, rows, label) { globalThis.__assigns = []; globalThis.__batches = []; const plan = await P.fundPayday(d, m, rows, label); const writes = globalThis.__assigns.slice(); return { plan, writes, after: applied(d, writes), labels: globalThis.__batches.slice() }; }
const withRta = (d0, m, want) => { const d = d0.months.some(b => b.category_id === B.BORROW) ? { ...d0, months: d0.months.filter(b => b.category_id !== B.BORROW) } : d0; const have = monthView(d, m).ready_to_assign; return want === have ? d : { ...d, txs: [...d.txs, { id: 'adj' + want, account_id: 'chk', amount: want - have, date: m + '-01', category_id: null, payee: want > have ? 'Paycheck' : 'Withdrawal' }] }; };

async function runSeed(seed) {
  const { d, t, m, info } = generate(seed), tag = `seed ${seed} ${t}:`;
  if (info.lag) { count('budgets with a pending roll not yet run (compared, mismatches are notes)'); }
  const hardBefore = hard, cBefore = { ...C }, exBefore = JSON.stringify(EX);
  const { p, o } = compare(d, m, t, tag);
  if (info.lag && hard !== hardBefore) { // a state the app leaves at once (autoRoll runs at start): counted apart, not as failures
    hard = hardBefore; for (const k of Object.keys(C)) if (k.startsWith('FAIL ') && C[k] !== (cBefore[k] || 0)) { count('note lagging-roll: ' + k.slice(5), C[k] - (cBefore[k] || 0)); C[k] = cBefore[k] || 0; if (!C[k]) delete C[k]; }
    return;
  }
  if (info.lag) return;
  const live = o.state === 'short' || o.state === 'ok';
  if (live) { count(o.crosses ? 'window crosses a month end' : o.crosses2 ? 'only the payday after next is past the month end' : 'window and the payday after next inside the month'); if (o.crosses && m.endsWith('-12')) count('window crosses a year end'); if (o.reach.length > 1) count('window reaches two later months'); if (o.isPayday) count('today is payday'); if (t === lastOf(m)) count('today is the last day of the month'); if (!o.anyBefore) count('before the first payday'); if (rollOn(d)) count('rolling on'); }
  for (const mm of [addMonth(m, -1), addMonth(m, 1)]) { const q = P.payFunding(d, mm, t); if (q.state !== 'hidden' || q.now.length || q.later.length || Object.keys(q.byId).length || q.on) bad('other-month', `${tag} ${mm} ${q.state}`); }
  const off = P.payFunding({ ...d, prefs: { ...d.prefs, 'pay:split': '0' } }, m, t);
  if (off.now.map(x => x.id + x.amount).join() !== p.now.filter(x => x.kind === 'bill').map(x => x.id + x.amount).join()) bad('bills-depend-on-switch', tag);

  // ---- 2. The previous release (1.75.14) --------------------------------------------------------------------
  if (OLD && live) {
    const q = OLD.payFunding(d, m, t);
    const strip = x => JSON.stringify({ ...x, ahead: undefined, aheadBy: undefined, reach: undefined });
    if (!o.crosses2) { count('v14: compared whole (window and payday after next inside the month)'); if (strip(p) !== JSON.stringify(q)) bad('v14-whole-differs', `${tag} now ${p.now.map(x => x.id + ':' + x.amount)} / ${q.now.map(x => x.id + ':' + x.amount)} waits ${p.waits.map(x => x.id + ':' + x.amount)} / ${q.waits.map(x => x.id + ':' + x.amount)}`); }
    else if (!o.crosses) { count('v14: rows compared (window inside the month)'); if (JSON.stringify(p.now) !== JSON.stringify(q.now) || p.total !== q.total || p.beyond !== q.beyond || p.state !== q.state || JSON.stringify(p.byId) !== JSON.stringify(q.byId) || JSON.stringify(p.later.map(x => ({ ...x, allUp: 0 }))) !== JSON.stringify(q.later.map(x => ({ ...x, allUp: 0 })))) bad('v14-rows-differ', `${tag}`);
      if (JSON.stringify(p.waits) !== JSON.stringify(q.waits)) count('v14: ... of them, the "Not listed" note differs'); if (JSON.stringify(p.later) !== JSON.stringify(q.later)) count('v14: ... of them, "moves up" (allUp) differs'); }
    else { count('v14: window crosses');
      if (JSON.stringify(p.now.filter(x => x.kind !== 'bill')) !== JSON.stringify(q.now.filter(x => x.kind !== 'bill'))) bad('v14-target-rows-differ', tag);
      if (p.total !== q.total) { count(p.total < q.total ? 'v14: crossing, the list now asks for less' : 'v14: crossing, the list now asks for MORE'); if (p.total > q.total) note('asks-more-than-1.75.14', `${tag} now ${$(p.total)}, 1.75.14 ${$(q.total)}: ${p.now.filter(x => x.amount !== (q.now.find(y => y.id === x.id)?.amount || 0)).map(x => brief(d, m, x.id) + ` now ${$(x.amount)} was ${$(q.now.find(y => y.id === x.id)?.amount || 0)}`).join(' | ')}`); }
      else count('v14: crossing, same total'); }
  }
  if (!live) return;
  const closed = F.isClosedMonth(d, m), borrows = d.months.some(b => b.category_id === B.BORROW);
  const v = monthView(d, m), rta = v.ready_to_assign, r1 = v.groups.flatMap(g => g.rows);

  // ---- "You're ahead" ---------------------------------------------------------------------------------------
  { const ah = P.payAhead(d, m, t); if (ah) { count('ahead card offered'); const why = [!o.split && 'switch off', o.n < 2 && 'fewer than two paydays', o.monthNeed > 0 && 'below target', o.total > 0 && 'something to fund', Object.keys(o.waits).length > 0 && 'a bill waits', rta < 0 && 'Ready to assign below zero', o.allRows.some(r => r.available < 0) && 'a category below zero', !(o.payday.slice(0, 7) === m) && 'no payday left this month'].filter(Boolean); if (why.length) bad('ahead-untrue', `${tag} "You're ahead" with ${why.join(', ')}`); } }

  // ---- 3. "Not listed ... can wait": at the next payday each category asks exactly what the note said --------------
  if (o.payday2 && !closed) {
    const t2 = o.payday, m2 = t2.slice(0, 7);
    const turn = m2 > m, rollTurn = turn && rollOn(d);
    // (QA, payday-cover, item 3) A window bill left unposted is overdue at the next payday: it is then dated that day, and when that
    // day is in a later month it is checked against THAT month's money (its own Assigned and spending included). The note never spoke
    // about that case (it is about the bills due after the payday, with the window's bills posted: checked hard below, 'funded, bills
    // posted'), and the quiet tile's "has its money set aside" is about the bill in the month it is dated in. So for a category
    // with unposted window bills and the payday in a later month the expectation is not the note: it is what the engine itself needs
    // on that day (this file's oracle on the books of that day). Reproduced end to end in test/qa-cover-unposted.browser.mjs.
    const unposted = (kind, books) => (kind === 'funded, not posted' && turn ? oracle(books, m2, t2) : null);
    const check = (kind, books, said, plusNow, isHard = true) => { const at = P.payFunding(books, m2, t2), o2 = unposted(kind, books); for (const id of Object.keys(o.W2.by)) { const then = billAsk(at, id), want = (said.find(w => w.id === id)?.amount || 0) + (plusNow ? billAsk(p, id) : 0); count(`waits checked at the next payday (${kind}${turn ? ', payday next month' : ''})`);
      if (o2 && (o.W.by[id] || []).length) { const truth = o2.now[id]?.kind === 'bill' ? o2.now[id].amount : 0; count('unposted window bills at a payday in a later month: the list then, against the engine on that day');
        if (then !== truth) bad('unposted-at-payday: the list is not what the engine needs on that day', `${tag} ${brief(d, m, id)}: on ${t2} the list asks ${$(then)}, the engine needs ${$(truth)}`);
        else if (then !== want) count('  ... of them asking another amount than the note (that month\'s own Assigned or spending; no sentence claimed otherwise)');
        continue; }
      if (then !== want) { const nx = addMonth(m, 1), why = [assignedOf(d, nx, id) < 0 && 'next month Assigned below zero', d.txs.some(x => x.category_id === id && x.date > t) && 'future-dated spending', availOf(d, m, id) < 0 && 'overspent now', (o.W.by[id] || []).some(b => b.was) && 'an overdue bill', (o.W.by[id] || []).some(b => b.date.slice(0, 7) === m) && turn && 'a bill of this month in the window'].filter(Boolean).join(' + ') || 'none of these';
        bad(`waits-at-payday (${kind})${turn ? ', payday next month' : ''} [${why}]`, `${tag} ${brief(d, m, id)}: note said ${$(said.find(w => w.id === id)?.amount || 0)}${plusNow ? ` + listed ${$(billAsk(p, id))}` : ''}; on ${t2} (payday; the one after ${o.payday2}) it asks ${$(then)}; txs ${d.txs.filter(x => x.category_id === id).map(x => `${x.date} ${x.account_id} ${$(x.amount)}`).join(', ')}`, isHard); } } };
    check('nothing changed', rollTurn ? rolled(d, m, m2) : d, p.waits, true, !turn);
    const rich = withRta(d, m, Math.max(rta, p.total) + 100000);
    const f = p.total > 0 ? await fund(rich, m, P.payFunding(rich, m, t).now) : { after: rich };
    const q = P.payFunding(f.after, m, t);
    const post = postedThrough(f.after, o, plus(t2, -1));
    check('funded, not posted', rollTurn ? rolled(f.after, m, m2) : f.after, q.waits, false);
    check('funded, bills posted', rollTurn ? rolled(post, m, m2) : post, q.waits, false);
    // The note's dates and its parts.
    for (const w of p.waits) {
      const aft = (o.W2.by[w.id] || []).filter(b => b.date > o.payday), win = o.W.by[w.id] || [];
      let was = billAsk(p, w.id), due = null, last = null, cnt = 0;
      for (let i = 0; i < aft.length; i++) { const tt = sum(Object.values(truthAsk(d, m, w.id, [...win, ...aft.slice(0, i + 1)]))); if (tt > was) { due ||= aft[i].date; last = aft[i].date; cnt++; } was = tt; }
      if (w.due !== due || w.last !== last || w.count !== cnt) bad('waits-dates', `${tag} ${brief(d, m, w.id)}: note ${w.due}..${w.last} (${w.count}); engine ${due}..${last} (${cnt})`);
      if (w.bills + w.over !== w.amount || w.over < 0 || w.bills <= 0) bad('waits-parts', `${tag} ${w.name}`);
      if (w.over > 0) { count('note names overspending'); const a0 = availOf(d, m, w.id); if (w.over !== Math.max(0, -a0)) note(`note's "the $X it is overspent" is not ${mname(m)}'s overspending`, `${tag} ${brief(d, m, w.id)}: note "${P.payWaitsText({ ...p, waits: [w] })}"`); }
      if (w.over === 0 && availOf(d, m, w.id) < 0 && !win.length) note('note for an overspent category that does not name the overspending', `${tag} ${brief(d, m, w.id)}: "${P.payWaitsText({ ...p, waits: [w] })}"`);
    }
  }

  // ---- "This list moves up" -----------------------------------------------------------------------------------
  if (o.split && p.later.length && !closed) {
    const sameMonth = o.payday.slice(0, 7) === m;
    const says = sameMonth && p.later.every(x => (x.kind === 'bill' ? x.allUp : x.parts.length === 1 && x.parts[0].date === o.payday));
    if (says) {
      count('says "this list moves up"');
      const rich = withRta(d, m, Math.max(rta, p.total) + 100000), f = p.total > 0 ? await fund(rich, m, P.payFunding(rich, m, t).now) : { after: rich };
      for (const [kind, books] of [['not posted', f.after], ['bills posted', postedThrough(f.after, o, plus(o.payday, -1))]]) {
        const then = P.payFunding(books, m, o.payday);
        const moved = p.later.every(x => (then.now.find(y => y.id === x.id)?.amount || 0) >= x.amount && !then.later.some(y => y.id === x.id));
        // "moves up" = it is asked for from that paycheck, in THIS month's money: a row that then asks for next month's money instead does not count.
        const inMonth = p.later.every(x => { const y = then.now.find(z => z.id === x.id); return y && y.amount - (y.ahead || 0) >= x.amount; });
        if (!moved || !inMonth) bad(`moves-up-untrue (${kind})`, `${tag} says all of ${$(p.laterTotal)} moves up on ${o.payday}; then: ${p.later.map(x => `${x.name} later ${$(x.amount)} -> now ${$(then.now.find(y => y.id === x.id)?.amount || 0)} (ahead ${$(then.now.find(y => y.id === x.id)?.ahead || 0)}), later ${$(then.later.find(y => y.id === x.id)?.amount || 0)}`).join('; ')}`);
      }
    }
  }
  if (o.state !== 'short') return;

  // ---- 1. Funding ----------------------------------------------------------------------------------------------
  if (closed) {
    const f = await fund(d, m, p.now);
    count('closed month: Fund all');
    if (f.writes.length || f.labels.length || f.plan.give !== 0 || !/^Nothing funded: \w+ \d{4} is closed$/.test(P.payFundToast(f.plan))) bad('closed-writes', `${tag} ${f.writes.length} writes, toast ${P.payFundToast(f.plan)}`);
    return;
  }
  // (a) Enough money: Fund all leaves the tile quiet; every cent in the month the engine needs it; the engine agrees every bill is paid.
  const rich = withRta(d, m, p.total + 12345), pr = P.payFunding(rich, m, t), rta0 = monthView(rich, m).ready_to_assign;
  if (pr.total !== p.total) bad('income-changes-list', tag);
  const fa = await fund(rich, m, pr.now);
  count('fund all (enough money)'); if (p.ahead > 0) count('fund all with money for a later month');
  const delta = fa.writes.map(([c, mm, a]) => [c, mm, a - assignedOf(rich, mm, c)]);
  if (fa.plan.give !== p.total || fa.plan.left !== 0 || sum(delta, x => x[2]) !== p.total) bad('fund-all-total', `${tag} give ${fa.plan.give} of ${p.total}`);
  if (fa.labels.length !== 1) bad('one-batch', `${tag} ${fa.labels.length}`);
  for (const [c, mm, x] of delta) { const want = o.now[c]?.kind === 'bill' ? (o.now[c].asks[mm] || 0) : mm === m ? o.now[c]?.amount || 0 : 0; if (x !== want) bad('write-in-wrong-month', `${tag} ${name(d, c)}: wrote ${$(x)} in ${mm}; the engine needs ${$(want)} there`); }
  if (sum(delta.filter(x => x[1] !== m), x => x[2]) !== p.ahead || fa.plan.ahead !== p.ahead) bad('ahead-written', `${tag} ${p.ahead}`);
  if (new Set(fa.writes.map(w => w[0] + w[1])).size !== fa.writes.length) bad('write-twice', tag);
  { const fell = rta0 - monthView(fa.after, m).ready_to_assign; if (fell !== p.total) (borrows ? note : bad)('rta-fall' + (borrows ? ' (with a borrow from a later month)' : ''), `${tag} funded ${$(p.total)} (${$(p.ahead)} in later months), Ready to assign fell ${$(fell)}`);
    if (P.payFundAfter(rich, m, fa.plan) !== monthView(fa.after, m).ready_to_assign) bad('after-funding-these', `${tag}`);
    // Other pages: next month's Ready to assign falls by the same; this month's rows move by this month's part only.
    const r2 = monthView(fa.after, m).groups.flatMap(g => g.rows);
    for (const r of monthView(rich, m).groups.flatMap(g => g.rows)) { const x = r2.find(y => y.id === r.id), here = o.now[r.id]?.here || 0; if (x.assigned !== r.assigned + here || x.available !== r.available + here || x.activity !== r.activity) bad('this-month-rows-moved', `${tag} ${r.name}: Assigned ${$(r.assigned)} -> ${$(x.assigned)}, expected +${$(here)}`); } }
  const { p: qa } = compare(fa.after, m, t, tag + ' after Fund all:', { quiet: true });
  if (qa.state !== 'ok' || qa.total !== 0) bad('not-quiet-after-fund-all', `${tag} after funding ${$(p.total)}: still ${qa.now.map(x => `${x.name} ${$(x.amount)}`).join(', ')}`);
  if (o.split && qa.laterTotal !== p.laterTotal) bad('fund-all-later-moved', `${tag} later ${$(p.laterTotal)} -> ${$(qa.laterTotal)}`);
  // The engine's verdict, all categories at once: bills posted, rolls run, every month with a bill at $0.00 or above; exactly $0.00 where money was asked.
  { const posts = Object.entries(o.W.by).flatMap(([cat, l]) => l.map(b => ({ ...b, cat }))), w0 = world(fa.after, [], posts);
    for (const [cat, l] of Object.entries(o.W.by)) for (const j of new Set(l.map(b => b.date.slice(0, 7)))) {
      const a = availOf(j > m ? rolled(w0, m, j) : w0, j, cat), asked = o.now[cat]?.asks?.[j] || 0;
      count('engine verdict: category-month with bills, after Fund all');
      if (a < 0) bad('engine: bill NOT covered after Fund all', `${tag} ${brief(d, m, cat)}: ${j} is ${$(a)} after its bills`);
      else if (asked > 0 && a !== 0) bad('engine: more than needed was funded', `${tag} ${brief(d, m, cat)}: ${j} holds ${$(a)} after its bills, ${$(asked)} was asked`);
    } }
  // Undo: the written rows back as they were.
  { const undone = applied(fa.after, fa.writes.map(([c, mm]) => [c, mm, assignedOf(rich, mm, c)])); if (viewKey(monthView(undone, m)) !== viewKey(monthView(rich, m)) || viewKey(monthView(undone, addMonth(m, 1))) !== viewKey(monthView(rich, addMonth(m, 1)))) bad('undo', tag); }
  // The toast and the History label: every amount, month by month.
  { const toast = P.payFundToast(fa.plan), ms = moneyIn(toast.split(';')[0]);
    if (ms[0] !== p.total) bad('toast-total', `${tag} ${toast}`);
    if (fa.plan.parts.length <= 6) { for (const part of fa.plan.parts) { const where = P.payWhere(part.by), wr = delta.filter(x => x[0] === part.id), later = wr.filter(x => x[1] !== m);
        const want = !later.length ? '' : wr.length === 1 ? ` in ${mname(wr[0][1])}` : ` (${wr.sort((a, b) => a[1].localeCompare(b[1])).map(x => `${$(x[2])} in ${mname(x[1])}`).join(', ')})`;
        if (where !== want) bad('toast-where', `${tag} ${part.name}: says "${where}", wrote "${want}"`); if (!toast.includes(`${part.name} ${$(part.give)}${want}`)) bad('toast-part', `${tag} ${toast}`); } }
    else { count('toast with "more"'); if (p.ahead > 0 && !toast.endsWith(`; ${$(p.ahead)} of the ${$(p.total)} in ${Object.keys(o.aheadBy).sort().map(mname).join(', ').replace(/, ([^,]*)$/, ' and $1')}`)) bad('toast-more-ahead', `${tag} ${toast}`); }
    const byM = {}; for (const x of delta) byM[x[1]] = (byM[x[1]] || 0) + x[2];
    const wantL = `Funded ${$(p.total)} before payday` + (!p.ahead ? '' : Object.keys(byM).length === 1 ? ` in ${mname(Object.keys(byM)[0])}` : ` (${Object.keys(byM).sort().map(k => `${$(byM[k])} in ${mname(k)}`).join(', ')})`);
    if (fa.labels[0] !== wantL) bad('history-label', `${tag} "${fa.labels[0]}" vs "${wantL}"`); }
  // (b) Each row funded alone clears only itself; a cent less leaves exactly a cent, in the month it was held back from.
  for (const x of pr.now) {
    const f1 = await fund(rich, m, [x]), q1 = P.payFunding(f1.after, m, t);
    count('row funded alone');
    if (q1.now.some(y => y.id === x.id)) bad('fund-row-not-gone', `${tag} ${brief(d, m, x.id)} funded ${$(x.amount)}: still asks ${$(billAsk(q1, x.id))}`);
    if (q1.total !== pr.total - x.amount) bad('fund-row-total', `${tag} ${x.name}: total ${$(pr.total)} -> ${$(q1.total)} after ${$(x.amount)}`);
    for (const y of pr.now) if (y.id !== x.id && rowKey(q1.now.find(z => z.id === y.id)) !== rowKey(y)) bad('fund-row-moves-another', `${tag} funding ${x.name} changed ${y.name}`);
    if (o.split && (q1.laterTotal !== pr.laterTotal || pr.later.some(y => laterKey(q1.later.find(z => z.id === y.id)) !== laterKey(y)))) bad('fund-row-later-moved', `${tag} funding ${x.name} ${$(x.amount)}: later ${$(pr.laterTotal)} -> ${$(q1.laterTotal)}`);
    if (rta0 - monthView(f1.after, m).ready_to_assign !== x.amount) (borrows ? note : bad)('fund-row-rta', `${tag} ${x.name} ${$(x.amount)}: Ready to assign fell ${$(rta0 - monthView(f1.after, m).ready_to_assign)}`);
    const label1 = `Funded ${x.name} before payday${P.payWhere(f1.plan.parts[0].by)}`;
    for (let i = 0; i < f1.writes.length; i++) {
      const less = applied(rich, f1.writes.map((w, k) => (k === i ? [w[0], w[1], w[2] - 1] : w))), q0 = P.payFunding(less, m, t), y = q0.now.find(z => z.id === x.id), left = y?.amount || 0;
      count('cent less');
      if (left !== 1) bad('cent-less', `${tag} ${brief(d, m, x.id)} needs ${$(x.amount)}; a cent less in ${f1.writes[i][1]} and it asks ${$(left)}`);
      else { const where = y.put ? y.put.map(q => q.month).join() : y.months ? y.months.map(q => q.month).join() : m; if (where !== f1.writes[i][1]) bad('cent-less-month', `${tag} ${x.name}: a cent held back in ${f1.writes[i][1]} is asked for in ${where}`); }
    }
    void label1;
  }
  // (c) Not enough money: exactly what was not funded is still asked, part by part, earliest month first.
  for (const frac of [0.5, 0.15]) {
    if (borrows) break;
    const want = Math.floor(p.total * frac); if (!(want > 0)) continue;
    const poor = withRta(d, m, want), pp = P.payFunding(poor, m, t), fp = await fund(poor, m, pp.now);
    count('fund all (not enough money)');
    if (fp.plan.give !== want || fp.plan.left !== p.total - want) bad('partial-plan', `${tag} give ${fp.plan.give} want ${want}`);
    let free = want;
    for (const part of fp.plan.parts) { const g = Math.min(part.amount, free); free -= g; if (part.give !== g) bad('partial-order', tag);
      const x = pp.now.find(y => y.id === part.id), wr = fp.writes.filter(w => w[0] === part.id).map(([c, mm, a]) => [mm, a - assignedOf(poor, mm, c)]).sort();
      // earliest month's bills first
      const ms = x.put ? x.put.map(q => [q.month, q.amount]) : x.months ? x.months.map(q => [q.month, q.amount]) : [[m, x.amount]]; /* (payday-cover) put: this month's cover first */ let g2 = g; const exp = []; for (const [mm, c] of ms) { const u = Math.min(c, g2); g2 -= u; if (u > 0) exp.push([mm, u]); }
      if (JSON.stringify(wr) !== JSON.stringify(exp.sort())) bad('partial-months', `${tag} ${part.name}: wrote ${JSON.stringify(wr)} expected ${JSON.stringify(exp)}`); }
    const { p: q } = compare(fp.after, m, t, tag + ` after a partial Fund all (${$(want)} of ${$(p.total)}):`, { quiet: true });
    if (q.total !== fp.plan.left) bad('partial-left', `${tag} tile ${$(q.total)} vs not funded ${$(fp.plan.left)}`);
    for (const part of fp.plan.parts) { const nowAmt = q.now.find(x => x.id === part.id)?.amount || 0; if (nowAmt !== part.left) bad('partial-row-after', `${tag} ${part.name}: funded ${$(part.give)} of ${$(part.amount)}, row now ${$(nowAmt)}`); }
    if (monthView(fp.after, m).ready_to_assign !== 0) bad('partial-rta', `${tag} Ready to assign ${$(monthView(fp.after, m).ready_to_assign)} after funding all there was`);
    const toast = P.payFundToast(fp.plan), [fundedPart, notPart] = toast.split('. Not funded: ');
    if (moneyIn(fundedPart)[0] !== want || moneyIn(fundedPart)[1] !== p.total || (fp.plan.parts.length <= 6 && sum(moneyIn(notPart || '')) !== fp.plan.left)) bad('partial-toast', `${tag} ${toast}`);
    const nt = P.payFundNote(P.payFundPlan(pp.now, want, m)); if (moneyIn(nt)[0] !== want || moneyIn(nt)[1] !== p.total - want) bad('partial-note', `${tag} ${nt}`);
  }
  // Ready to assign at or below $0.00: nothing is written.
  { const none = withRta(d, m, -500), f0 = await fund(none, m, P.payFunding(none, m, t).now); if (!borrows && (f0.writes.length || f0.plan.give !== 0)) bad('writes-with-nothing', tag); }

  // ---- 4. Card overspending counted as moving to Card payoff ("credit") -------------------------------------------
  for (const x of pr.now) for (const q of x.months || []) if (q.credit > 0 && q === x.months.find(z => !z.here)) {
    const first = q.month, billsThrough = (o.W.by[x.id] || []).filter(b => b.date.slice(0, 7) <= first).map(b => ({ ...b, cat: x.id }));
    const holds = books => availOf(rolled(world(books, [], billsThrough), m, first), first, x.id);
    count('credit: funded, the month rolled by the engine');
    const h0 = holds(fa.after); if (h0 !== 0) bad('credit: after the real roll the category does not hold exactly its bills', `${tag} ${brief(d, m, x.id)}: counted ${$(q.credit)}; after the roll and the bills ${mname(first)} is ${$(h0)}`);
    // Things that can happen between today and the month end. Does the bill stay paid? If not, does the list say so the moment it happens?
    const cards = Object.keys(B.overspendSplit(rich, m, x.id, availOf(rich, m, x.id)).byCard || {}), cardId = cards[0] || 'visa';
    const debt = -sum(rich.txs.filter(z => z.account_id === cardId), z => z.amount);
    const eve = lastOf(m);
    const cases = {
      'the card is paid in full before the month ends': b => ({ ...b, txs: [...b.txs, { id: 'cp-a', account_id: 'chk', amount: -Math.max(debt, q.credit), date: eve, category_id: null, transfer_id: 'cp', payee: 'Transfer' }, { id: 'cp-b', account_id: cardId, amount: Math.max(debt, q.credit), date: eve, category_id: null, transfer_id: 'cp', payee: 'Transfer' }] }),
      'rolling is switched off before the month ends': b => ({ ...b, prefs: { ...b.prefs, roll_card_overspending: '0' } }),
      'a refund arrives on the card': b => ({ ...b, txs: [...b.txs, { id: 'rf', account_id: cardId, amount: Math.min(q.credit, 1500), date: eve, category_id: x.id, payee: 'Refund' }] }),
      'more is spent on the card in the category': b => ({ ...b, txs: [...b.txs, { id: 'more', account_id: cardId, amount: -2300, date: eve, category_id: x.id, payee: 'Corner Shop' }] }),
      'more is spent in cash in the category': b => ({ ...b, txs: [...b.txs, { id: 'morec', account_id: 'chk', amount: -2300, date: eve, category_id: x.id, payee: 'Corner Shop' }] }),
      'the category is covered by hand this month (Assigned raised by the overspending)': b => world(b, [[x.id, m, q.credit]]),
    };
    for (const [what, change] of Object.entries(cases)) {
      const after = change(fa.after), h = holds(after), again = billAsk(P.payFunding(after, m, t), x.id);
      count(`credit, then ${what}: ${h < 0 ? 'the bill ends up SHORT at its date' : h > 0 ? 'the category ends up with more than the bill' : 'still exactly the bill'}${h < 0 ? (again === -h ? ' (the list asks for exactly that as soon as it happens)' : again > 0 ? ' (the list asks, another amount)' : ' (the list stays QUIET)') : ''}`);
      if (h < 0 && again !== -h) note(`credit: ${what}, short and the list does not ask for it`, `${tag} ${brief(d, m, x.id)}: short ${$(-h)}, list asks ${$(again)}`);
    }
  }
}

if (!process.env.QA_LIB) {
  const T0 = Date.now();
  if (process.env.DBG) { for (const sd of process.env.DBG.split(',').map(Number)) { const { d, t, m, info } = generate(sd); const p = P.payFunding(d, m, t), o = oracle(d, m, t);
    console.log('seed', sd, t, 'payday', p.payday?.date, p.payday2?.date, 'roll', rollOn(d), d.prefs.rolled_through, 'lag', info.lag, 'closed', d.prefs.closed_through || '-', 'rta', $(monthView(d, m).ready_to_assign));
    for (const c of d.categories.slice(0, 8)) if (o.W2.by[c.id]) console.log('  ', brief(d, m, c.id), '\n      app', $(billAsk(p, c.id)), (p.now.find(x => x.id === c.id)?.months || []).map(q => `${q.month} ${$(q.amount)} have ${$(q.have)} before ${$(q.before)} credit ${$(q.credit)}`).join(' / '), '| engine', JSON.stringify(o.now[c.id]?.asks || {}), '| waits app', $(p.waits.find(w => w.id === c.id)?.amount || 0), 'engine', $(o.waits[c.id] || 0), '| txs', d.txs.filter(x => x.category_id === c.id).map(x => `${x.date} ${x.account_id} ${$(x.amount)}`).join(', '));
    console.log('   card payments', d.txs.filter(x => x.transfer_id && x.amount > 0).map(x => `${x.date} ${x.account_id} ${$(x.amount)}`).join(', ') || '-', '| rolled', Object.entries(d.prefs).filter(([k]) => k.startsWith('rolled:')).map(([k, v2]) => k + v2).join(' ') || '-'); } process.exit(0); }
  for (let seed = FIRST; seed < FIRST + SEEDS; seed++) { try { await runSeed(seed); } catch (e) { bad('CRASH', `seed ${seed}: ${String(e?.stack || e).slice(0, 400)}`); } }
  console.log(`seeds ${FIRST}..${FIRST + SEEDS - 1}, ${((Date.now() - T0) / 1000).toFixed(1)}s`);
  if (process.env.JSON_OUT) { const fs = await import('node:fs'); fs.writeFileSync(process.env.JSON_OUT, JSON.stringify({ C, EX, hard })); }
  for (const k of Object.keys(C).sort()) console.log(String(C[k]).padStart(8), k);
  for (const [k, l] of Object.entries(EX)) { console.log('--- ' + k); for (const x of l) console.log('   ' + x); }
  console.log(hard ? `HARD FAILURES: ${hard}` : 'no hard failure');
  process.exit(hard ? 1 : 0);
}
export { generate, oracle, truthAsk, world, rolled, availOf, assignedOf, windowBills, shares, quietAmount, plus, addMonth, lastOf, step, mname, P, B, F, PD, rollOn };
