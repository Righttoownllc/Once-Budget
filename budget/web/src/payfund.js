// Payday funding: "what does this paycheck have to cover?" A reading of the budget, never a change to it:
// monthView, goalNeed, Ready to assign and Fill to targets are untouched. Pure functions over the loaded
// data, the month and "today" (no clock is read here); only fundPayday writes, through assign().
//
//  - Before payday (the Budget tab's fourth status tile): scheduled bills in a budget category that are due
//    from today through the next payday (a bill due on payday counts, as in the cover-from-cash flow's
//    'before' bucket) and whose category holds less than those bills. A bill is what coverSources
//    (features.js) calls one: every scheduled outflow that carries a category, a loan payment (a transfer
//    saved with the category it is paid from) included. Transfers without a category (card payments) and
//    income are not bills. A posted bill has moved its schedule on, so it is not counted again.
//  - What a row asks for is what one assignment has to add for the row to stop asking (it is funded with
//    Assigned + amount). For a target that is goalNeed's figure, except while Assigned is below $0.00:
//    goalNeed counts max(0, Assigned), so more is needed, and the rest is the row's `beyond`.
//  - A share each paycheck (household pref 'pay:split', off unless '1'): a monthly target in a category
//    with no scheduled bill asks for one share per payday of the month instead of the whole month at once.
//
// "The next payday" here is the first one after today: a paycheck that arrives today is this paycheck.
// (nextPayday in features.js, used while covering overspending, counts today's payday as still to come:
// there the pay has not been budgeted yet. On any other day the two agree.)
import { monthView, goalNeed, dataMemo, addDays, addMonths, fmt, monthLabel, HOLD } from './budget.js';
import { paydaysBetween, paySchedules, payShort } from './paydays.js';
import { advance, isClosedMonth } from './features.js';
import { assign, beginBatch, endBatch } from './store.js';

export const SPLIT_KEY = 'pay:split';
/** '1' once the "You're ahead" offer was answered; cleared when the switch is turned on again. */
export const AHEAD_KEY = 'pay:ahead';
/** How far ahead a next payday is looked for (days), as nextPayday does. */
export const PAY_LOOKAHEAD = 62;
export const splitOn = data => data.prefs?.[SPLIT_KEY] === '1';

/** `total` cents in `n` equal shares, to the cent: the cents that don't divide go on the earliest shares. */
export function payShares(total, n) {
  if (!(n > 0)) return [];
  const t = Math.max(0, Math.round(total)), base = Math.floor(t / n), extra = t - base * n;
  return Array.from({ length: n }, (_, i) => base + (i < extra ? 1 : 0));
}
/** "half", "a third", "a quarter", "1/5": one share of n, in words. */
export const shareWord = n => (n === 2 ? 'half' : n === 3 ? 'a third' : n === 4 ? 'a quarter' : `1/${n}`);

const monthEnd = month => { const [y, m] = month.split('-').map(Number); return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`; };
const sum = (l, f) => l.reduce((s, x) => s + f(x), 0);
const planMemo = new WeakMap();
/** goalNeed once `x` more is assigned: Assigned and Available both rise by x. */
const needAfter = (r, month, x) => goalNeed({ ...r, assigned: (r.assigned || 0) + x, available: r.available + x }, month);
/**
 * The smallest assignment after which `ask` (what is still asked for once x more is assigned) is $0.00.
 * `ask` never falls by more than what is added, so adding what it still asks for never goes past that
 * amount, and reaches it: at once while Assigned is not below $0.00, in a few steps otherwise.
 */
function toQuiet(ask) {
  let x = 0;
  for (let i = 0; i < 5000; i++) { const more = ask(x); if (!(more > 0)) break; x += more; }
  return x;
}

/**
 * What needs money before the next payday, for `month`'s page on the day `t0` (YYYY-MM-DD). Cached per
 * data, month and day (see dataMemo); read-only.
 *
 * state: 'hidden' (not the month we are in: the page says nothing about paychecks), 'noschedule' (no pay
 *   schedule: nothing is guessed), 'nopayday' (a schedule with no payday in the next PAY_LOOKAHEAD days),
 *   'short' or 'ok'.
 * payday: the next payday after today { date, label }; payday2: the one after it; last: the latest payday
 *   on or before today (null before the first one). isPayday: today is a payday (last.date is today), so
 *   `payday` is the one after today's.
 * paydays: the month's payday dates (every schedule; two on one day count once); n: how many; k: how many
 *   have arrived (on or before today), at least 1: before the month's first payday the first share is asked
 *   (early: true then). shareDay: the payday share k belongs to (paydays[k - 1]).
 * on: the share-per-paycheck switch is on and applies to this page.
 * now: what this paycheck has to cover, bills first by due date, then (switch on) this check's part of the
 *   targets, largest first: [{ id, name, kind, amount, toTarget, beyond, need, available, assigned, target,
 *   ...}]. kind 'bill': bills [{ date, amount, payee, was (an overdue bill counts as due today: the date it was
 *   due) }] due in the window, billTotal, dueWas (`due`'s bill is overdue: since when), due (the date of the
 *   first bill the category can't pay yet), billsShort (how many from that one on); amount = billTotal less Available. kind 'share': no (the share's
 *   number, k), of (n), asked (the first k shares), have (max(assigned, Available), as goalNeed counts),
 *   share (share k). kind 'whole' (a monthly target in a month with fewer than two paydays) and 'goal'
 *   (save by a date: already spread by month): the whole month's need.
 *   amount is always what one Fund has to assign for the row to go: a share's is asked less
 *   max(Assigned, Available) (Assigned as it is, also below $0.00); a whole or goal row's is the smallest
 *   assignment after which goalNeed is $0.00.
 *   toTarget: the part of amount that goalNeed counts too (goalNeed now less goalNeed once amount is
 *   assigned); beyond: the rest (a bill bigger than what its category's target still asks for, or with no
 *   target, or a bill's category that is overspent: see payBeyondParts; on a target row, only while
 *   Assigned is below $0.00).
 * later (switch on): what goalNeed still asks for this month once `now` is funded, which can wait: [{ id,
 *   name, kind, amount, need, parts: [{ date, amount, no }] (kind 'share': the later paydays' shares),
 *   nextBill (kind 'bill': the next unpaid bill after payday, or null), allUp (kind 'bill': all of it is
 *   needed by a bill due on or before the payday after next, so the whole row moves up at the next payday) }],
 *   largest first.
 * total, laterTotal, beyond: the lists' sums. monthNeed: the Needs view's whole-month "Below target" total
 *   (every category's goalNeed, the payoff category left out). With the switch on, to the cent:
 *   total + laterTotal = monthNeed + beyond, and for each category now + later = need + beyond; funding
 *   `now` in full leaves `later` as it is.
 * waits: bills due after payday, through the payday after it, that their category can't pay yet (not
 *   listed, they can wait for that paycheck): [{ id, name, amount, due, last, count, bills, over }].
 *   amount: what the category will ask for at the next payday for them if nothing else changes (more than
 *   what is listed now): bills (what the bills are short) + over (what the category is overspent, while no
 *   bill of its is due in the window: a row listed now asks for its overspending itself). due, last: the
 *   first and the last of the bills that are short; count: how many.
 * byId: { categoryId: { now, later, need, kind, no, of } } for the category rows (switch on).
 * billCount: scheduled bills in a budget category due in the window, short or not. window: those bills by
 *   category { id: [{ date, amount, payee, sid }] }.
 * unchecked: scheduled outflows due in the window that the list does not look at: { nocat: { n, total }
 *   (not in a budget category: no category, one that no longer exists, or an income category; transfers without a category are not bills and not
 *   counted), payoff: { n, total, name } (in the card payoff category, which is never listed) }.
 */
export function payFunding(data, month, t0) {
  const memo = dataMemo(planMemo, [data.txs, data.months, data.accounts, data.categories, data.groups, data.prefs, data.scheduled || NONE]);
  const key = month + '|' + t0;
  let p = memo.get(key);
  if (!p) memo.set(key, p = compute(data, month, t0));
  return p;
}
const NONE = [];

function compute(data, month, t0) {
  const current = month === t0.slice(0, 7);
  const hasSchedule = paySchedules(data).length > 0;
  const v = monthView(data, month);
  const payoffId = data.prefs?.payoff_category_id || null;
  const rows = v.groups.flatMap(g => g.rows).filter(r => r.id !== payoffId && r.id !== HOLD);
  const monthNeed = sum(rows, r => goalNeed(r, month));
  const out = {
    state: !current ? 'hidden' : !hasSchedule ? 'noschedule' : 'nopayday', current, hasSchedule, on: false, switchOn: splitOn(data),
    payday: null, payday2: null, last: null, isPayday: false, paydays: [], n: 0, k: 0, early: false, shareDay: null, schedules: paySchedules(data).length,
    now: [], later: [], waits: [], byId: {}, total: 0, laterTotal: 0, beyond: 0, monthNeed, billCount: 0, rta: v.ready_to_assign,
    window: {}, unchecked: { nocat: { n: 0, total: 0 }, payoff: { n: 0, total: 0, name: '' } },
  };
  if (!current || !hasSchedule) return out;
  out.paydays = paydaysBetween(data, month + '-01', monthEnd(month)).map(p => p.date);
  out.n = out.paydays.length;
  out.k = out.n ? Math.max(1, out.paydays.filter(d => d <= t0).length) : 0;
  out.early = out.n > 0 && out.paydays[0] > t0;
  out.shareDay = out.n ? out.paydays[out.k - 1] : null;
  out.last = paydaysBetween(data, addDays(t0, -PAY_LOOKAHEAD), t0).pop() || null;
  out.isPayday = !!out.last && out.last.date === t0;
  const ahead = paydaysBetween(data, addDays(t0, 1), addDays(t0, PAY_LOOKAHEAD * 2));
  const payday = ahead[0] && ahead[0].date <= addDays(t0, PAY_LOOKAHEAD) ? ahead[0] : null;
  if (!payday) return out;
  const payday2 = ahead[1] || null;
  out.payday = payday; out.payday2 = payday2;
  const on = out.on = out.switchOn;

  // Unpaid occurrences of every scheduled bill in a budget category, through the payday after next (an overdue
  // one counts as today, as scheduleOccurrences has it). hasBill: the category has a scheduled bill at all.
  // A bill is any scheduled outflow with a category, as coverSources has it: a loan payment (transfer_to
  // and the category it is paid from) is one. Outflows this list can't check (no category, or the payoff
  // category's) are counted apart while they are due in the window.
  const end = (payday2 || payday).date;
  const bills = {}, hasBill = new Set(), nextAfter = {};
  const rowIds = new Set(rows.map(r => r.id));
  for (const s of data.scheduled || []) {
    if (s.deleted || !(s.amount < 0) || !s.next_date) continue;
    if (!s.category_id || !rowIds.has(s.category_id)) {
      if (!s.category_id && s.transfer_to) continue;   // a card payment or a plain transfer: not a bill
      const u = s.category_id && s.category_id === payoffId ? out.unchecked.payoff : out.unchecked.nocat;
      if (u === out.unchecked.payoff) u.name = data.categories.find(c => c.id === payoffId)?.name || '';
      let cur = s.next_date, i = 0;
      while (cur <= payday.date && i++ < 400) { u.n++; u.total += Math.round(-s.amount); const nx = advance(cur, s.frequency); if (!(nx > cur)) break; cur = nx; }
      continue;
    }
    hasBill.add(s.category_id);
    let cur = s.next_date, i = 0;
    while (cur <= end && i++ < 400) {
      (bills[s.category_id] ||= []).push({ date: cur < t0 ? t0 : cur, amount: Math.round(-s.amount), payee: s.payee || '', sid: s.id, ...(cur < t0 ? { was: cur } : {}) });
      const nx = advance(cur, s.frequency);
      if (!(nx > cur)) { cur = null; break; }
      cur = nx;
    }
    if (cur && (!nextAfter[s.category_id] || cur < nextAfter[s.category_id])) nextAfter[s.category_id] = cur;
  }

  const billRows = [], targetRows = [], later = [];
  const cum = l => { let t = 0; return l.map(x => (t += x)); };
  for (const r of rows) {
    const need = goalNeed(r, month);
    const base = { id: r.id, name: r.name, need, available: r.available, assigned: r.assigned || 0, target: r.target || 0 };
    if (hasBill.has(r.id)) {
      const list = (bills[r.id] || []).sort((a, b) => a.date.localeCompare(b.date) || b.amount - a.amount);
      const win = list.filter(b => b.date <= payday.date), aft = list.filter(b => b.date > payday.date);
      const billTotal = sum(win, b => b.amount);
      out.billCount += win.length;
      if (win.length) out.window[r.id] = win;
      const amount = billTotal > 0 ? Math.max(0, billTotal - r.available) : 0;
      // What funding the bills does for the target: goalNeed before less goalNeed after (min(amount, need)
      // unless Assigned is below $0.00). The rest of what the target asks for can wait.
      const rest = amount > 0 ? needAfter(r, month, amount) : need;
      const toTarget = need - rest;
      if (amount > 0) {
        let left = Math.max(0, r.available), due = win[0].date, dueWas = win[0].was || null;
        let paid = 0;
        for (const b of win) { if (left >= b.amount) { left -= b.amount; paid++; } else { due = b.date; dueWas = b.was || null; break; } }
        billRows.push({ ...base, kind: 'bill', amount, toTarget, beyond: amount - toTarget, bills: win, billTotal, due, dueWas, billsShort: win.length - paid });
      }
      const nextBill = aft[0]?.date || nextAfter[r.id] || null;
      // allUp: at the next payday the window runs to the payday after it; is all of `rest` asked for then?
      let allUp = false;
      if (rest > 0 && payday2) {
        // As `amount` above: with no bill through that payday nothing is asked for then, whatever Available is.
        const bills2 = billTotal + sum(aft.filter(b => b.date <= payday2.date), b => b.amount);
        const short2 = bills2 > 0 ? Math.max(0, bills2 - (r.available + amount)) : 0;
        allUp = short2 > 0 && needAfter(r, month, amount + short2) === 0;
      }
      if (rest > 0) later.push({ ...base, kind: 'bill', amount: rest, nextBill, allUp, parts: [] });
      if (on) out.byId[r.id] = { kind: 'bill', now: amount, later: rest, need };
      // Due after payday, through the payday after it: what this category will ask for at the next payday
      // for those bills if nothing else changes. That is what `amount` is on that day (the window's bills
      // less Available, a negative Available included), less what is listed now. So with no bill in the
      // window an overspent category's note counts its overspending too (`over`): on payday it is asked for.
      // With a bill in the window the row listed now already asks for the overspending.
      if (payday2 && aft.length) {
        const over = billTotal > 0 ? 0 : Math.max(0, -r.available);
        let left = Math.max(0, r.available - billTotal), short = 0, due = null, last = null, count = 0;
        for (const b of aft) { const use = Math.min(left, b.amount); left -= use; if (use < b.amount) { short += b.amount - use; due ||= b.date; last = b.date; count++; } }
        if (short > 0) out.waits.push({ id: r.id, name: r.name, amount: short + over, due, last, count, bills: short, over });
      }
      continue;
    }
    if (!on || !(need > 0)) continue;
    const monthly = r.target > 0 && !(r.goal_type === 'by_date' && r.goal_date);
    if (monthly && out.n >= 2) {
      const shares = payShares(r.target, out.n), asked = cum(shares);
      const have = Math.max(Math.max(0, r.assigned || 0), r.available);
      // One assignment brings the larger of Assigned and Available up to what is asked: Assigned as it
      // is, so below $0.00 it takes more than goalNeed counts (that part is `beyond`).
      const amount = Math.max(0, asked[out.k - 1] - Math.max(r.assigned || 0, r.available));
      const rest = amount > 0 ? needAfter(r, month, amount) : need;
      const toTarget = need - rest;
      const held = Math.max(have, asked[out.k - 1]), parts = [];
      for (let j = out.k; j < out.n; j++) { const a = Math.max(0, asked[j] - Math.max(asked[j - 1], held)); if (a > 0) parts.push({ date: out.paydays[j], amount: a, no: j + 1 }); }
      const info = { kind: 'share', no: out.k, of: out.n, asked: asked[out.k - 1], share: shares[out.k - 1], have };
      if (amount > 0) targetRows.push({ ...base, ...info, amount, toTarget, beyond: amount - toTarget });
      if (rest > 0) later.push({ ...base, ...info, amount: rest, parts, nextBill: null });
      out.byId[r.id] = { kind: 'share', now: amount, later: rest, need, no: out.k, of: out.n };
    } else {
      const kind = monthly ? 'whole' : 'goal';
      const amount = toQuiet(x => needAfter(r, month, x));
      const rest = needAfter(r, month, amount);   // $0.00
      targetRows.push({ ...base, kind, amount, toTarget: need - rest, beyond: amount - (need - rest) });
      if (rest > 0) later.push({ ...base, kind, amount: rest, parts: [], nextBill: null });
      out.byId[r.id] = { kind, now: amount, later: rest, need };
    }
  }
  const byName = (a, b) => a.name.localeCompare(b.name);
  billRows.sort((a, b) => a.due.localeCompare(b.due) || b.amount - a.amount || byName(a, b));
  targetRows.sort((a, b) => b.amount - a.amount || byName(a, b));
  out.now = [...billRows, ...targetRows];
  out.later = on ? later.sort((a, b) => b.amount - a.amount || byName(a, b)) : [];
  out.waits.sort((a, b) => a.due.localeCompare(b.due) || byName(a, b));
  out.total = sum(out.now, x => x.amount);
  out.laterTotal = sum(out.later, x => x.amount);
  out.beyond = sum(out.now, x => x.beyond);
  out.state = out.total > 0 ? 'short' : 'ok';
  return out;
}

/**
 * Funding `rows` (payFunding's now, or one of them) from Ready to assign, in the order given, as far as
 * it goes and never below $0.00: { parts: [{ id, name, amount, give, left }], total, give, left, rta, after }.
 */
export function payFundPlan(rows, rta) {
  let free = Math.max(0, rta);
  const parts = rows.map(r => { const give = Math.min(r.amount, free); free -= give; return { id: r.id, name: r.name, amount: r.amount, give, left: r.amount - give }; });
  const total = sum(parts, p => p.amount), give = sum(parts, p => p.give);
  return { parts, total, give, left: total - give, rta, after: rta - give };
}
/**
 * Ready to assign once a plan's amounts are assigned, worked out on a copy of the data (as the page will
 * show it): with money borrowed from two or more months ahead it does not always fall cent for cent.
 */
export function payFundAfter(data, month, plan) {
  const adds = plan.parts.filter(p => p.give > 0).map(p => ({ category_id: p.id, month, assigned: p.give }));
  return adds.length ? monthView({ ...data, months: [...data.months, ...adds] }, month).ready_to_assign : plan.rta;
}
const listed = (l, f, max = 6) => l.slice(0, max).map(f).concat(l.length > max ? [`${l.length - max} more (${fmt(sum(l.slice(max), x => x.cents))})`] : []).join(', ');
/** "Electric $45.00, Car insurance $105.00 of $112.00" / "Car insurance $7.00, Phone $55.00": what a plan funds and leaves. */
export function payFundLists(plan) {
  const got = plan.parts.filter(p => p.give > 0).map(p => ({ ...p, cents: p.give }));
  const not = plan.parts.filter(p => p.left > 0).map(p => ({ ...p, cents: p.left }));
  return {
    funded: listed(got, p => `${p.name} ${fmt(p.give)}${p.left > 0 ? ` of ${fmt(p.amount)}` : ''}`),
    unfunded: listed(not, p => `${p.name} ${fmt(p.left)}`),
  };
}
/** The toast after Fund all: exactly what was funded, and what was not. */
export function payFundToast(plan) {
  const l = payFundLists(plan);
  if (plan.closed) return `Nothing funded: ${plan.closed} is closed`;
  if (!(plan.give > 0)) return 'Nothing funded: Ready to assign has no money';
  if (!(plan.left > 0)) return `Funded ${fmt(plan.give)} before payday: ${l.funded}`;
  return `Funded ${fmt(plan.give)} of ${fmt(plan.total)}: ${l.funded}. Not funded: ${l.unfunded}`;
}
/** Before Fund all, when Ready to assign can't pay for all of it: what the button will and won't fund. */
export function payFundNote(plan) {
  const l = payFundLists(plan);
  return `Ready to assign has ${fmt(Math.max(0, plan.rta))}, ${fmt(plan.left)} less than these need. It funds, in this order: ${l.funded}. Not funded: ${l.unfunded}.`;
}

/**
 * Assigns a plan's amounts from Ready to assign as one change (one Undo): each category's Assigned in
 * `month` rises by its part's give. Returns the plan carried out (payFundPlan over `rows` and the month's
 * Ready to assign as `data` has it). A closed month's assignments are locked: nothing is written, and the
 * plan comes back with give 0 and closed (the month's name).
 */
export async function fundPayday(data, month, rows, label) {
  const v = monthView(data, month);
  if (isClosedMonth(data, month)) return { ...payFundPlan(rows, 0), rta: v.ready_to_assign, after: v.ready_to_assign, closed: monthLabel(month) };
  const plan = payFundPlan(rows, v.ready_to_assign);
  if (!(plan.give > 0)) return plan;
  const assigned = Object.fromEntries(v.groups.flatMap(g => g.rows).map(r => [r.id, r.assigned || 0]));
  beginBatch(label || `Funded ${fmt(plan.give)} before payday`);
  try { for (const p of plan.parts) if (p.give > 0) await assign(p.id, month, (assigned[p.id] || 0) + p.give); } finally { endBatch(); }
  return plan;
}

/**
 * The "You're ahead" moment (switch on): every target of the month is funded, nothing is short before
 * payday or by the payday after it, no category is overspent (the payoff category included: card debt
 * still to fund is not "ahead"), Ready to assign is not below $0.00, and a payday of this month is still
 * to come. null otherwise, or once it was answered.
 * { payday, next (the month after), nextNeed (what next month's targets ask for, the payoff category left out) }.
 */
export function payAhead(data, month, t0) {
  const p = payFunding(data, month, t0);
  if (!p.on || p.n < 2 || p.monthNeed > 0 || p.total > 0 || p.state !== 'ok' || p.waits.length > 0 || data.prefs?.[AHEAD_KEY] === '1') return null;
  if (!p.payday || p.payday.date.slice(0, 7) !== month) return null;
  const v = monthView(data, month);
  if (v.ready_to_assign < 0 || v.groups.some(g => g.rows.some(r => r.available < 0))) return null;
  const payoffId = data.prefs?.payoff_category_id || null;
  const rows = v.groups.flatMap(g => g.rows).filter(r => r.id !== payoffId);
  if (!rows.some(r => r.target > 0)) return null;
  const next = addMonths(month, 1);
  const nextNeed = sum(monthView(data, next).groups.flatMap(g => g.rows).filter(r => r.id !== payoffId), r => goalNeed(r, next));
  return { payday: p.payday, next, nextNeed };
}

/** "Fri, Jan 1 and Fri, Jan 15" / "Jan 1, Jan 8 and Jan 15" (more than three: without weekdays). */
export function payDatesText(dates) {
  const md = iso => new Date(iso + 'T00:00:00Z').toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const l = dates.map(dates.length > 3 ? md : payShort);
  return l.length < 2 ? l.join('') : l.slice(0, -1).join(', ') + ' and ' + l[l.length - 1];
}
/**
 * When a row's bills are due: "Tue, Jan 12" / "overdue since Tue, Jan 12" / "overdue since Tue, Jan 12, and
 * Fri, Jan 22". More than one overdue date: the oldest first, the others named after it, and the bills
 * still to come kept apart: "overdue since Mon, Dec 28 (also Mon, Jan 4 and Mon, Jan 11), then due Mon, Jan 18".
 */
export function payBillDates(bills) {
  const uniq = l => [...new Set(l)].sort();
  const od = uniq(bills.filter(b => b.was).map(b => b.was)), due = payDatesText(uniq(bills.filter(b => !b.was).map(b => b.date)));
  if (!od.length) return due;
  if (od.length === 1) return `overdue since ${payShort(od[0])}${due ? `, and ${due}` : ''}`;
  return `overdue since ${payShort(od[0])} (also ${payDatesText(od.slice(1))})${due ? `, then due ${due}` : ''}`;
}
/** "Jan 15": a payday or a bill date without its weekday. */
export const payShortDay = iso => new Date(iso + 'T00:00:00Z').toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });

/** "by Wed, Jan 20" (one bill, or all on one day) / "for 3 bills from Mon, Jan 18 to Mon, Feb 1": when a waiting amount is due. */
const waitWhen = w => (w.count > 1 && w.last !== w.due ? `for ${w.count} bills from ${payShort(w.due)} to ${payShort(w.last)}` : `by ${payShort(w.due)}`);
/**
 * The "Not listed: ..." note under the Before payday list (payFunding's `waits`), '' when nothing waits.
 * Each amount is what that category will ask for at the next payday if nothing else changes; a total of
 * several bills is dated by all of them, and overspending that is part of it is named.
 */
export function payWaitsText(p) {
  if (!p.waits.length || !p.payday) return '';
  const pday = `the ${payShort(p.payday.date)} payday`;
  if (p.waits.length === 1) {
    const w = p.waits[0];
    const parts = w.over > 0 ? `: ${w.count === 1 ? `its ${fmt(w.bills)} bill` : `${fmt(w.bills)} for its bills`} and the ${fmt(w.over)} it is overspent` : '';
    return `Not listed: ${w.name} needs ${fmt(w.amount)} more ${waitWhen(w)}${parts}. That is after ${pday}, so it can wait for that paycheck.`;
  }
  return `Not listed, because they are due after ${pday} and can wait for that paycheck: ${p.waits.map(w => `${w.name} ${fmt(w.amount)} ${waitWhen(w)}${w.over > 0 ? ` (with the ${fmt(w.over)} it is overspent)` : ''}`).join(' · ')}.`;
}

/**
 * A row's `beyond` by reason: { bill (a bill bigger than what the category's target still asks for, or with
 * no target), over (overspending in a bill's category: what the row asks for on top of its bills because
 * Available is below $0.00, as far as the target doesn't count it), neg (a target row whose Assigned is
 * below $0.00) }. bill + over + neg = beyond. Without the overspending the row's beyond would be `bill`.
 */
export function payBeyondParts(x) {
  if (x.kind !== 'bill') return { bill: 0, over: 0, neg: x.beyond };
  const over = Math.min(x.beyond, Math.max(0, -x.available));
  return { bill: x.beyond - over, over, neg: 0 };
}
/** Why the sum line's total is more than Below target, in words: which of the three reasons `now` has. */
export function payBeyondWhy(now) {
  const parts = now.filter(x => x.beyond > 0).map(payBeyondParts);
  const bill = parts.some(q => q.bill > 0), neg = parts.some(q => q.neg > 0), overN = parts.filter(q => q.over > 0).length;
  const cat = overN === 1 ? 'a bill\'s category' : 'bills\' categories';
  if (!neg) return bill && overN ? 'for bills and overspending that targets don\'t cover' : overN ? `for overspending in ${cat} that targets don\'t cover` : 'for bills that targets don\'t cover';
  if (bill && overN) return 'that Below target doesn\'t count: bills and overspending that targets don\'t cover, and Assigned below zero';
  if (overN) return `that Below target doesn\'t count: overspending in ${cat}, and Assigned below zero`;
  if (bill) return 'that Below target doesn\'t count: bills that targets don\'t cover, and Assigned below zero';
  return 'that Below target doesn\'t count, because Assigned is below zero';
}
