// Payday funding: "what does this paycheck have to cover?" A reading of the budget, never a change to it:
// monthView, goalNeed, Ready to assign and Fill to targets are untouched. Pure functions over the loaded
// data, the month and "today" (no clock is read here); only fundPayday writes, through assign().
//
//  - Before payday (the Budget tab's fourth status tile): scheduled bills in a budget category that are due
//    from today through the next payday (a bill due on payday counts, as in the cover-from-cash flow's
//    'before' bucket) and whose category holds less than those bills, in the bill's own month (below). A bill is what coverSources
//    (features.js) calls one: every scheduled outflow that carries a category, a loan payment (a transfer
//    saved with the category it is paid from) included. Transfers without a category (card payments) and
//    income are not bills. A posted bill has moved its schedule on, so it is not counted again.
//  - What a row asks for is what one assignment has to add for the row to stop asking (it is funded with
//    Assigned + amount). For a target that is goalNeed's figure, except while Assigned is below $0.00:
//    goalNeed counts max(0, Assigned), so more is needed, and the rest is the row's `beyond`.
//  - A share each paycheck (household pref 'pay:split', off unless '1'): a monthly target in a category
//    with no scheduled bill asks for one share per payday of the month instead of the whole month at once.
//
//  - A bill is checked against the money its category has in the month the bill is dated in. The window
//    (today through the next payday) often reaches into next month, and an owner who budgets ahead has that
//    bill's money in next month's Assigned. Per category, with the window's bills grouped by month (m0 the
//    month we are in, then m1, ...), B(j) the bills dated in month j, A(j) the category's Available in month
//    j as monthView has it (it adds up everything assigned and spent through that month, so A(j) already
//    holds what carries over from the months before it, a negative Available included), and ask(j) what is
//    asked for month j:
//        have(j) = A(j) + credit + ask(0..j-1) - B(0..j-1)      ask(j) = B(j) > 0 ? max(0, B(j) - have(j)) : 0
//    have(j) is what month j holds for its own bills once the window's earlier bills are funded and paid
//    (they are paid out of the same running Available, and what is asked for them is assigned in their own
//    month, which raises every later month's Available too). For m0 that is max(0, B(0) - A(0)), as before.
//    ask(j) is assigned in month j: Ready to assign falls by it all the same (monthView counts what is
//    assigned in later months against it).
//    Overspending: monthView carries a negative Available into the next month as it is, cash or card. With
//    "roll card overspending" on, the card part leaves the category at the end of its month (the roll is an
//    assignment in that month), so it is not there when a later month's bill is due. credit is that part:
//    what the month-end rolls still to run before the category's first window bill move out of it
//    (planRoll, as autoRoll will run it), counted only while that first bill is dated after m0. (With a bill
//    in m0 the row asks for m0's overspending itself, as before, and then nothing is left to roll.)
//    This month's overspending is covered first. While the first window bill is dated after m0, A(m0) is
//    below $0.00 and credit is $0.00, the part of what is asked that is there because of that overspending
//    is assigned in m0, where it covers it, and only the rest in the months the bills are in:
//        cover = min(-A(m0), ask(1) + ask(2) + ...)
//    and the later months are asked again with cover assigned in m0 (it raises every later month's Available
//    by that much): ask'(j) as above with have(j) + cover. cover + ask'(1) + ... is the same total to the
//    cent (the asks are a running maximum, so what is given earlier comes off them and nothing else moves);
//    only where it is assigned changes. With credit above $0.00 nothing is covered in m0 and every part
//    stays in its bill's month, as before: an assignment in m0 changes what the month-end roll finds to move
//    (overspendSplit decides the card share from the Available it sees), so the bill's month would end up
//    short or over. The row's `months` still read as the rule above has them (each later month against the
//    money it holds today, which is what its page shows); `put` is where the money goes.
//    cover is assigned in m0, so this month's target counts it: toTarget is goalNeed before less goalNeed
//    once cover is assigned, the rest of cover is beyond (overspending the target does not count), and
//    `later` is what the target still asks for after it. now + later = need + beyond as before.
//
// "The next payday" here is the first one after today: a paycheck that arrives today is this paycheck.
// (nextPayday in features.js, used while covering overspending, counts today's payday as still to come:
// there the pay has not been budgeted yet. On any other day the two agree.)
import { monthView, goalNeed, dataMemo, addDays, addMonths, fmt, monthLabel, HOLD } from './budget.js';
import { paydaysBetween, paySchedules, payShort } from './paydays.js';
import { advance, isClosedMonth, rollSettings, planRoll } from './features.js';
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

const monthName = m => monthLabel(m).split(' ')[0];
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
 *   first bill the category can't pay yet), billsShort (how many from that one on); amount = billTotal less Available.
 *   A bill dated in a later month than this one is checked against that month's money (the rule at the top
 *   of this file). While one of them is short the row also has ahead (the part of amount that is for later
 *   months' bills and is assigned there) and months: the row month by month, each month that asks for
 *   something [{ month, here (it is this page's month), amount, bills, billTotal, have (what the month holds
 *   for these bills once the window's earlier bills are funded and paid; below $0.00: overspent), before
 *   (those earlier bills), credit (card overspending counted in have that a month-end roll moves out before
 *   then), due, dueWas, billsShort }]; bills and billTotal are then the bills of those months, and
 *   available stays this month's. Without ahead (and without cover) a row is about this month's bills only.
 *   A row whose first bill is dated in a later month while this month's Available is below $0.00 covers
 *   that overspending first (not while a month-end roll still moves card overspending out of it): cover
 *   (the part of amount assigned in this month for it), coverOf (the overspending it is taken from, what
 *   this page shows: cover is all of it, or, when less is asked, a part),
 *   put: where amount is assigned [{ month, here, cover?, amount }], this month's cover first,
 *   then each later month's part (they add up to amount). ahead is then amount less cover (absent when
 *   cover is all of it), and months still has every later month as it reads today, their amounts adding up
 *   to amount: what is missing for the bills, whichever month it is assigned in. kind 'share': no (the share's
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
 *   needed by a bill due on or before the payday after next, so the whole row moves up at the next payday),
 *   covers (kind 'bill', only when true: the category is also in `now` for a later month's bills, and this
 *   amount assigned in this month would carry over and cover them: that `now` row would be gone) }],
 *   largest first.
 * ahead: the part of total that is for later months' bills (assigned in those months; it is part of beyond,
 *   since this month's Below target does not count it); aheadBy: { month: cents } of it.
 * reach: the later months the window's bills are dated in (['2027-01'], mostly none).
 * total, laterTotal, beyond: the lists' sums. monthNeed: the Needs view's whole-month "Below target" total
 *   (every category's goalNeed, the payoff category left out). With the switch on, to the cent:
 *   total + laterTotal = monthNeed + beyond, and for each category now + later = need + beyond; funding
 *   `now` in full leaves `later` as it is.
 * waits: bills due after payday, through the payday after it, that their category can't pay yet (not
 *   listed, they can wait for that paycheck): [{ id, name, amount, due, last, count, bills, over }].
 *   amount: what the category will ask for at the next payday for them if what is listed now is funded, the
 *   window's bills have been posted by then and nothing else changes (more than what is listed now). A
 *   window bill still unposted on that payday is overdue then: it counts as due that day, in that day's
 *   month, and is checked against that month's money, so when the payday is in a later month whose own
 *   Assigned or spending takes money out of the category, the list asks for that too. No amount can be
 *   right for both, and the note's words claim neither: they are about the bills due after the payday.
 *   The parts: bills (what the bills are short) + over (what the category is overspent, while no
 *   bill of its is due in the window: a row listed now asks for its overspending itself). due, last: the
 *   first and the last of the bills that are short; count: how many.
 *   over is this page's overspending only while the waiting bills are all dated in this month, or in one
 *   later month whose Available is this month's. Otherwise the entry has why, for the note's words:
 *   { kind 'month' (no bill in the window, the waiting bills all in one later month: month, have (that
 *   month's Available, plus credit), billTotal (those bills), now (what this page shows overspent), credit
 *   (card overspending a month-end roll moves out before then), payoff (that category's name)), 'short'
 *   (anything else with over: over is what the category is below $0.00 before the waiting bills, once the
 *   window's are funded and paid; when some waiting bills are covered by a later month's own money, bills
 *   is the total of the bills that are short, the ones due, last and count date, and n, from, to are those) or 'counted' (this page shows overspending, no bill in the window, over
 *   is $0.00: the amount counts it; also when a later month's money covers part of a waiting bill, so that
 *   the amount is not the bills plus the overspending) or 'net' (a bill in the window, or overspending that
 *   is not this page's, and a later month's money covers part of a waiting bill: amount = bills + short (what
 *   the category is below $0.00 before the waiting bills) - held (what a later month already holds for them)),
 *   n, from, to (the waiting bills, covered or not) }.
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
    now: [], later: [], waits: [], byId: {}, total: 0, laterTotal: 0, beyond: 0, ahead: 0, aheadBy: {}, reach: [], monthNeed, billCount: 0, rta: v.ready_to_assign,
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

  // A later month's Available by category, from that month's own view: worked out once per month the
  // window reaches (monthView keeps it for the month's page too), never per row.
  const views = new Map();
  const availIn = (m, id) => {
    let a = views.get(m);
    if (!a) views.set(m, a = Object.fromEntries(monthView(data, m).groups.flatMap(g => g.rows).map(x => [x.id, x.available])));
    return a[id] || 0;
  };
  // Card overspending that the month-end rolls still to run before month `m` move out of each category
  // (rolling on): planned as autoRoll will run them, once per month asked about.
  const roll = rollSettings(data), rollOn = roll.on && !!roll.payoff && data.categories.some(c => c.id === roll.payoff && !c.deleted);
  const rolls = new Map();
  const rolledBefore = (id, m) => {
    if (!rollOn) return 0;
    let by = rolls.get(m);
    if (!by) {
      rolls.set(m, by = {});
      const from = roll.through ? addMonths(roll.through, 1) : addMonths(month, -1), through = addMonths(m, -1);
      if (from <= through) for (const p of planRoll(data, from, through, roll.payoff).plan) for (const x of p.moves) by[x.id] = (by[x.id] || 0) + x.amount;
    }
    return by[id] || 0;
  };
  /**
   * What a category's bills `list` (by date) ask for, month by month (the rule at the top of this file):
   * [{ month, here, bills, billTotal, have, amount, before, credit }], a month with no bill left out.
   * extra: as if that much more were assigned in this page's month (it carries into every later month).
   */
  const askFor = (r, list, extra = 0) => {
    const parts = [];
    if (!list.length) return parts;
    const first = list[0].date.slice(0, 7), credit = first > month ? rolledBefore(r.id, first) : 0;
    let before = 0, asked = 0;
    for (let i = 0; i < list.length;) {
      const m = list[i].date.slice(0, 7), bs = [];
      while (i < list.length && list[i].date.slice(0, 7) === m) bs.push(list[i++]);
      const billTotal = sum(bs, b => b.amount);
      const have = (m === month ? r.available : availIn(m, r.id) + credit) + extra + asked - before;
      const amount = billTotal > 0 ? Math.max(0, billTotal - have) : 0;
      parts.push({ month: m, here: m === month, bills: bs, billTotal, have, amount, before, credit: m === month ? 0 : credit });
      before += billTotal; asked += amount;
    }
    return parts;
  };
  // Why a waiting amount is not simply its bills' total, for the note's words (see `waits` above): nothing
  // when the note's plain words are exact.
  const payoffName = rollOn ? data.categories.find(c => c.id === roll.payoff)?.name || '' : '';
  // What the category is below $0.00 before its waiting bills `aft`, with the window's bills `win` funded and
  // paid and no waiting bill counted: month by month over the months the waiting bills are dated in, what an
  // earlier month has to be given carried on.
  const shortBefore = (r, win, aft) => {
    const first = (win[0] || aft[0]).date.slice(0, 7), credit = first > month ? rolledBefore(r.id, first) : 0;
    const base = sum(askFor(r, win), q => q.amount) - sum(win, b => b.amount);
    let given = 0;
    for (const j of new Set(aft.map(b => b.date.slice(0, 7)))) given += Math.max(0, -((j === month ? r.available : availIn(j, r.id) + credit) + base + given));
    return given;
  };
  const waitWhy = (r, win, aft, over, more, counted) => {
    const ms = [...new Set(aft.map(b => b.date.slice(0, 7)))], j = ms[0], n = aft.length, now = Math.max(0, -r.available);
    const span = { n, from: aft[0].date, to: aft[n - 1].date };
    const credit = !win.length && j > month ? rolledBefore(r.id, j) : 0;
    if (!win.length && ms.length === 1) {
      if (j === month) return {};   // over is this page's overspending
      const have = availIn(j, r.id) + credit;
      if (!credit && (have === r.available || (have >= 0 && !now))) return {};
      return { why: { kind: 'month', month: j, have, billTotal: sum(aft, b => b.amount), now, credit, payoff: payoffName, ...span } };
    }
    // Some of the waiting bills are covered by a later month's own money (they add nothing to the amount), so
    // the amount is not "all the bills and the rest": it is the bills that are short (the ones the note
    // dates) and what the category is below $0.00 before them. Said so when those two are the amount. When
    // they are not (a later month's money covers part of a bill) and that shortfall is this page's
    // overspending, the note says only that the amount counts it ('counted'): no split is stated.
    const sb = over > 0 ? shortBefore(r, win, aft) : 0, cTotal = sum(counted, b => b.amount);
    if (over > 0 && sb !== over) {
      const page = !win.length && !credit && sb === now && (j === month || availIn(j, r.id) === r.available);   // sb is this page's overspending
      if (more - sb === cTotal) {
        const parts = { bills: cTotal, over: sb };
        return page ? parts : { ...parts, why: { kind: 'short', n: counted.length, from: counted[0].date, to: counted[counted.length - 1].date } };
      }
      if (page) return { bills: more, over: 0, why: { kind: 'counted', now, credit: 0, payoff: payoffName, ...span } };
    }
    // Bills in more than one month, the first of them against this page's Available: over is still this page's overspending.
    if (!win.length && !credit && over > 0 && over === now && (j === month || availIn(j, r.id) === r.available)) return {};
    // The amount is not the bills and what the category is short before them (a later month's own money covers
    // part of a waiting bill): the three figures that do add up are stated, amount = bills + short - held.
    if (over > 0) return sb !== over ? { why: { kind: 'net', short: sb, held: sb - over, ...span } } : { why: { kind: 'short', ...span } };
    // moved (only when the credit is at least the overspending shown now): what the rolls through this page's
    // month move out. Equal to `now`, all of that overspending is card overspending that leaves at month end.
    if (now > 0 && !win.length) return { why: { kind: 'counted', now, credit, ...(credit >= now ? { moved: rolledBefore(r.id, addMonths(month, 1)) } : {}), payoff: payoffName, ...span } };
    return {};
  };
  const billRows = [], targetRows = [], later = [], reach = new Set();
  const cum = l => { let t = 0; return l.map(x => (t += x)); };
  for (const r of rows) {
    const need = goalNeed(r, month);
    const base = { id: r.id, name: r.name, need, available: r.available, assigned: r.assigned || 0, target: r.target || 0 };
    if (hasBill.has(r.id)) {
      const list = (bills[r.id] || []).sort((a, b) => a.date.localeCompare(b.date) || b.amount - a.amount);
      const win = list.filter(b => b.date <= payday.date), aft = list.filter(b => b.date > payday.date);
      out.billCount += win.length;
      if (win.length) out.window[r.id] = win;
      for (const b of win) if (b.date.slice(0, 7) !== month) reach.add(b.date.slice(0, 7));
      // Month by month: this month's bills against this month's Available (as before), a later month's
      // against that month's. `here` is assigned in this month, `ahead` in the months its bills are in.
      const parts = askFor(r, win), asking = parts.filter(q => q.amount > 0);
      const amount = sum(asking, q => q.amount);
      // This month's overspending is covered first (the rule at the top of this file): the part of what is
      // asked that this month's negative Available accounts for goes into this month, and the later months
      // are asked again with that much more carried into them. The amount is the same either way.
      const first = win.length ? win[0].date.slice(0, 7) : month;
      const coverOf = amount > 0 && first > month && r.available < 0 && !rolledBefore(r.id, first) ? -r.available : 0;
      const cover = Math.min(coverOf, amount);
      const put = cover > 0 ? [{ month, here: true, cover: true, amount: cover }, ...askFor(r, win, cover).filter(q => q.amount > 0).map(q => ({ month: q.month, here: false, amount: q.amount }))] : null;
      const here = cover > 0 ? cover : parts.find(q => q.here)?.amount || 0;
      const ahead = amount - here;
      // What funding this month's bills does for the target: goalNeed before less goalNeed after (min(here,
      // need) unless Assigned is below $0.00). The rest of what the target asks for can wait. Money assigned
      // in a later month does nothing for this month's target.
      const rest = here > 0 ? needAfter(r, month, here) : need;
      const toTarget = need - rest;
      if (amount > 0) {
        for (const q of asking) {
          let left = Math.max(0, q.have), paid = 0;
          q.due = q.bills[0].date; q.dueWas = q.bills[0].was || null;
          for (const b of q.bills) { if (left >= b.amount) { left -= b.amount; paid++; } else { q.due = b.date; q.dueWas = b.was || null; break; } }
          q.billsShort = q.bills.length - paid;
        }
        const shown = asking.flatMap(q => q.bills);
        billRows.push({ ...base, kind: 'bill', amount, toTarget, beyond: amount - toTarget, bills: shown, billTotal: sum(shown, b => b.amount), due: asking[0].due, dueWas: asking[0].dueWas,
          billsShort: sum(asking, q => q.billsShort), ...(ahead > 0 ? { ahead } : {}), ...(ahead > 0 || cover > 0 ? { months: asking } : {}),
          ...(cover > 0 ? { cover, coverOf, put } : {}) });
        for (const q of put || asking) if (!q.here) out.aheadBy[q.month] = (out.aheadBy[q.month] || 0) + q.amount;
      }
      const nextBill = aft[0]?.date || nextAfter[r.id] || null;
      // allUp: at the next payday the window runs to the payday after it; is all of `rest` asked for then?
      // Only this month's bills ask for this month's money.
      let allUp = false;
      if (rest > 0 && payday2) {
        // As `here` above: with no bill of this month through that payday nothing is asked for then, whatever Available is.
        const bills2 = sum(list.filter(b => b.date <= payday2.date && b.date.slice(0, 7) === month), b => b.amount);
        const short2 = bills2 > 0 ? Math.max(0, bills2 - (r.available + here)) : 0;
        allUp = short2 > 0 && needAfter(r, month, here + short2) === 0;
      }
      // covers: `rest` assigned in this month would carry into the later months and leave nothing asked for the window's bills.
      const covers = ahead > 0 && rest > 0 && !parts.some(q => q.credit > 0) && sum(askFor(r, win, rest), q => q.amount) === 0;
      if (rest > 0) later.push({ ...base, kind: 'bill', amount: rest, nextBill, allUp, parts: [], ...(covers ? { covers } : {}) });
      if (on) out.byId[r.id] = { kind: 'bill', now: amount, later: rest, need, ...(ahead > 0 ? { ahead } : {}), ...(cover > 0 ? { cover } : {}) };
      // Due after payday, through the payday after it: what this category will ask for at the next payday
      // for those bills if nothing else changes. That is what the row's amount is with the window run to
      // that payday (each bill against its own month's money, a negative Available included), less what is
      // listed now. So with no bill in the window an overspent category's note counts its overspending too
      // (`over`: what is asked for beyond the waiting bills themselves): on payday it is asked for. With a
      // bill in the window the row listed now already asks for the overspending. A bill counts as short
      // when it adds to what is asked.
      if (payday2 && aft.length) {
        let was = amount, due = null, last = null, count = 0;
        const counted = [];
        for (let i = 0; i < aft.length; i++) {
          const t = sum(askFor(r, [...win, ...aft.slice(0, i + 1)]), q => q.amount);
          if (t > was) { due ||= aft[i].date; last = aft[i].date; count++; counted.push(aft[i]); }
          was = t;
        }
        const more = was - amount, over = Math.max(0, more - sum(aft, b => b.amount));
        if (more - over > 0) out.waits.push({ id: r.id, name: r.name, amount: more, due, last, count, bills: more - over, over, ...waitWhy(r, win, aft, over, more, counted) });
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
  out.ahead = sum(out.now, x => x.ahead || 0);
  out.reach = [...reach].sort();
  out.state = out.total > 0 ? 'short' : 'ok';
  return out;
}

/**
 * One row funded with `give`: { id, name, amount, give, left }, and for a row with money for later months'
 * bills (months), by: [{ month, here, give }], the give month by month, the earliest month's bills first.
 * A row that covers this month's overspending first (put): that part comes first, in the page's month
 * ({ month, here: true, cover: true, give }), then the later months' parts.
 * Without by all of give is assigned in the page's month.
 */
export function payPart(x, give) {
  const part = { id: x.id, name: x.name, amount: x.amount, give, left: x.amount - give };
  const list = x.put || x.months;
  if (!list) return part;
  let free = give;
  part.by = list.map(q => { const g = Math.min(q.amount, free); free -= g; return { month: q.month, here: q.here, give: g, ...(q.cover ? { cover: true } : {}) }; }).filter(q => q.give > 0);
  return part;
}
/**
 * Where an amount is assigned when not all of it goes into the page's month: " in January" (all of it in
 * one later month), " ($80.00 in December, $250.00 in January)" (in more than one), '' (all of it in the
 * page's month, as ever). by: a part's by (payPart) or a plan's (payFundPlan).
 */
export function payWhere(by) {
  const l = (by || []).filter(q => q.give > 0);
  if (!l.some(q => !q.here)) return '';
  return l.length === 1 ? ` in ${monthName(l[0].month)}` : ` (${l.map(q => `${fmt(q.give)} in ${q.month ? monthName(q.month) : 'this month'}`).join(', ')})`;
}
/** "January" / "January and February": the later months in `by` ({ month: cents } or a list of months). */
export const payMonthNames = months => { const l = (Array.isArray(months) ? months : Object.keys(months)).slice().sort().map(monthName); return l.length < 2 ? l.join('') : l.slice(0, -1).join(', ') + ' and ' + l[l.length - 1]; };
/**
 * Funding `rows` (payFunding's now, or one of them) from Ready to assign, in the order given, as far as
 * it goes and never below $0.00: { parts: [{ id, name, amount, give, left, by? }], total, give, left, rta,
 * after, ahead (the part of give that is assigned in later months), by: [{ month, here, give }] (give by
 * month, only when some of it is assigned in a later month; `month`, the page's, names the rest) }.
 */
export function payFundPlan(rows, rta, month = null) {
  let free = Math.max(0, rta);
  const parts = rows.map(r => { const give = Math.min(r.amount, free); free -= give; return payPart(r, give); });
  const total = sum(parts, p => p.amount), give = sum(parts, p => p.give);
  const later = {};
  for (const p of parts) for (const q of p.by || []) if (!q.here) later[q.month] = (later[q.month] || 0) + q.give;
  const ahead = sum(Object.values(later), x => x);
  const plan = { parts, total, give, left: total - give, rta, after: rta - give, ahead };
  if (ahead > 0) plan.by = [...(give - ahead > 0 ? [{ month, here: true, give: give - ahead }] : []), ...Object.keys(later).sort().map(month => ({ month, here: false, give: later[month] }))];
  return plan;
}
/** A plan's assignments: [{ category_id, month, give }], each part in the month it is assigned in. */
const planAdds = (plan, month) => plan.parts.flatMap(p => (p.by || [{ month, give: p.give }]).filter(q => q.give > 0).map(q => ({ category_id: p.id, month: q.month, give: q.give })));
/**
 * Ready to assign once a plan's amounts are assigned, worked out on a copy of the data (as the page will
 * show it): with money borrowed from two or more months ahead it does not always fall cent for cent.
 */
export function payFundAfter(data, month, plan) {
  const adds = planAdds(plan, month).map(a => ({ category_id: a.category_id, month: a.month, assigned: a.give }));
  return adds.length ? monthView({ ...data, months: [...data.months, ...adds] }, month).ready_to_assign : plan.rta;
}
const listed = (l, f, max = 6) => l.slice(0, max).map(f).concat(l.length > max ? [`${l.length - max} more (${fmt(sum(l.slice(max), x => x.cents))})`] : []).join(', ');
/** "Electric $45.00, Car insurance $105.00 of $112.00, Car loan $250.00 in January" / "Car insurance $7.00, Phone $55.00": what a plan funds and leaves. */
export function payFundLists(plan) {
  const got = plan.parts.filter(p => p.give > 0).map(p => ({ ...p, cents: p.give }));
  const not = plan.parts.filter(p => p.left > 0).map(p => ({ ...p, cents: p.left }));
  // More rows than are named: where the money went is said once for all of it.
  const all = got.length > 6 && plan.ahead > 0 ? `; ${fmt(plan.ahead)} of the ${fmt(plan.give)} in ${payMonthNames(plan.by.filter(q => !q.here).map(q => q.month))}` : '';
  return {
    funded: listed(got, p => `${p.name} ${fmt(p.give)}${p.left > 0 ? ` of ${fmt(p.amount)}` : ''}${payWhere(p.by)}`) + all,
    unfunded: listed(not, p => `${p.name} ${fmt(p.left)}`),
  };
}
/** The toast after Fund all: exactly what was funded (and in which month, when not this one), and what was not. */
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
 * Writes parts' gives (payPart, payFundPlan's parts): each category's Assigned rises by its give, in the
 * page's `month`, or month by month for a part with by (money for a later month's bills is assigned in
 * that month). No batch of its own: the caller names the change.
 */
export async function payAssign(data, month, parts) {
  const views = {};
  const assignedIn = m => (views[m] ||= Object.fromEntries(monthView(data, m).groups.flatMap(g => g.rows).map(r => [r.id, r.assigned || 0])));
  for (const p of parts) for (const q of p.by || [{ month, give: p.give }]) if (q.give > 0) await assign(p.id, q.month || month, (assignedIn(q.month || month)[p.id] || 0) + q.give);
}
/**
 * Assigns a plan's amounts from Ready to assign as one change (one Undo): each category's Assigned rises by
 * its part's give, in `month`, or for a later month's bills in that month (payAssign). Returns the plan
 * carried out (payFundPlan over `rows` and the month's Ready to assign as `data` has it). A closed month's
 * assignments are locked: when the page's month, or a month some of the money would go into, is closed,
 * nothing is written, and the plan comes back with give 0 and closed (that month's name).
 * label: the change's name in Undo and History, or a function of the plan; without one, "Funded $X before
 * payday" and where it went when not all of it went into `month`.
 */
export async function fundPayday(data, month, rows, label) {
  const v = monthView(data, month);
  const shut = [month, ...rows.flatMap(r => (r.months || []).map(q => q.month))].find(m => isClosedMonth(data, m));
  if (shut) return { ...payFundPlan(rows, 0, month), rta: v.ready_to_assign, after: v.ready_to_assign, closed: monthLabel(shut) };
  const plan = payFundPlan(rows, v.ready_to_assign, month);
  if (!(plan.give > 0)) return plan;
  beginBatch((typeof label === 'function' ? label(plan) : label) || `Funded ${fmt(plan.give)} before payday${payWhere(plan.by)}`);
  try { await payAssign(data, month, plan.parts); } finally { endBatch(); }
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
 * A waiting amount that is not simply its bills' total (a wait's `why`), in figures the reader can check:
 * "its $57.02 bill and the $37.09 its Available in January is below $0.00, which counts the $94.11 it is
 * overspent now" / "its $57.02 bill, less its Available in January, $5.89, which counts the $94.11 it is
 * overspent now" / "... once $80.00 of card overspending has moved to Card payoff" (kind 'month');
 * "its $100.00 bill and $50.00 more that the category is short before that bill" ('short');
 * "$512.00 for its bills and $207.63 more that the category is short before those bills, less $206.00
 * already set aside in a later month" ('net');
 * "counting the $94.11 it is overspent now" ('counted'), or, when the amount is smaller than that
 * overspending, "counting the part of the $105.35 it is overspent now that money set aside in later months
 * does not already cover". With card overspending that moves out before the bill (credit): "counting what
 * it is overspent now, less the $20.00 of card overspending that moves to Card payoff before then", only
 * while some overspending is left once that has moved; when none is, "not counting the $295.10 it is
 * overspent now, which is on a card and moves to Card payoff before then" (waitWhyOf: or no words at all).
 */
function waitWhyText(w) {
  const y = w.why, payoff = y.payoff || 'your card payoff category';
  const bills = t => (y.n === 1 ? `its ${fmt(t)} bill` : w.count === y.n ? `${fmt(t)} for its bills` : `${fmt(t)} for its ${y.n} bills${y.from === y.to ? ` on ${payShort(y.from)}` : ` from ${payShort(y.from)} to ${payShort(y.to)}`}`);
  if (y.kind === 'month') {
    const tail = y.credit > 0 ? ` once ${fmt(y.credit)} of card overspending has moved to ${payoff}` : y.now > 0 ? `, which counts the ${fmt(y.now)} it is overspent now` : '';
    return y.have < 0 ? `${bills(y.billTotal)} and the ${fmt(-y.have)} its Available in ${monthName(y.month)} is below ${fmt(0)}${tail}` : `${bills(y.billTotal)}, less its Available in ${monthName(y.month)}, ${fmt(y.have)}${tail}`;
  }
  if (y.kind === 'short') return `${bills(w.bills)} and ${fmt(w.over)} more that the category is short before ${y.n === 1 ? 'that bill' : 'those bills'}`;
  if (y.kind === 'net') return `${bills(w.bills)} and ${fmt(y.short)} more that the category is short before ${y.n === 1 ? 'that bill' : 'those bills'}, less ${fmt(y.held)} already set aside in a later month`;
  // All of the overspending is card overspending that leaves the category before the bill: none of it is in the amount.
  if (y.credit > 0 && y.now <= y.credit) return `not counting the ${fmt(y.now)} it is overspent now, which is on a card and moves to ${payoff} before then`;
  // The overspending is more than the amount: later months' money already covers the rest of it, so the
  // amount cannot be said to count all of it.
  if (y.now > w.amount) return y.credit > 0 ? `counting what it is overspent now, less the ${fmt(y.credit)} of card overspending that moves to ${payoff} before then` : `counting the part of the ${fmt(y.now)} it is overspent now that money set aside in later months does not already cover`;
  return `counting the ${fmt(y.now)} it is overspent now${y.credit > 0 ? ` and the ${fmt(y.credit)} of card overspending that moves to ${payoff} before then` : ''}`;
}
/**
 * A wait's `why` as far as the note has words for it. 'counted' with card overspending that moves out
 * before the bill (credit) at least as big as the overspending shown now: none of that overspending is in
 * the amount, so nothing is said to be counted. The note says that it is not ("not counting the $295.10 it
 * is overspent now, which is on a card and moves to Card payoff before then") when all of it is card
 * overspending that leaves at the end of this month (why.moved), and is the plain one otherwise.
 */
const waitWhyOf = w => (w.why && !(w.why.kind === 'counted' && w.why.credit > 0 && w.why.now <= w.why.credit && w.why.moved !== w.why.now) ? w.why : null);
/**
 * The "Not listed: ..." note under the Before payday list (payFunding's `waits`), '' when nothing waits.
 * Each amount is what that category will ask for at the next payday if nothing else changes; a total of
 * several bills is dated by all of them, and overspending that is part of it is named: as "the $X it is
 * overspent" only when X is the overspending this page shows, otherwise by what it is (waitWhyText).
 */
export function payWaitsText(p) {
  if (!p.waits.length || !p.payday) return '';
  const pday = `the ${payShort(p.payday.date)} payday`;
  if (p.waits.length === 1) {
    const w = p.waits[0];
    const why = waitWhyOf(w);
    const parts = why ? `${why.kind === 'counted' ? ', ' : ': '}${waitWhyText(w)}` : w.over > 0 ? `: ${w.count === 1 ? `its ${fmt(w.bills)} bill` : `${fmt(w.bills)} for its bills`} and the ${fmt(w.over)} it is overspent` : '';
    return `Not listed: ${w.name} needs ${fmt(w.amount)} more ${waitWhen(w)}${parts}. That is after ${pday}, so it can wait for that paycheck.`;
  }
  return `Not listed, because they are due after ${pday} and can wait for that paycheck: ${p.waits.map(w => `${w.name} ${fmt(w.amount)} ${waitWhen(w)}${waitWhyOf(w) ? ` (${waitWhyText(w)})` : w.over > 0 ? ` (with the ${fmt(w.over)} it is overspent)` : ''}`).join(' · ')}.`;
}

/**
 * A row's `beyond` by reason: { bill (a bill bigger than what the category's target still asks for, or with
 * no target), over (overspending in a bill's category: what the row asks for on top of its bills because
 * Available is below $0.00, as far as the target doesn't count it), neg (a target row whose Assigned is
 * below $0.00) }. bill + over + neg = beyond, less the row's ahead: money for a later month's bills, assigned in
 * that month, is beyond this month's Below target for a reason of its own (payAheadWhy). Without the
 * overspending the row's beyond would be `bill` (plus ahead).
 */
export function payBeyondParts(x) {
  if (x.kind !== 'bill') return { bill: 0, over: 0, neg: x.beyond };
  const mine = x.beyond - (x.ahead || 0), over = Math.min(mine, Math.max(0, -x.available));
  return { bill: mine - over, over, neg: 0 };
}
/** Why the sum line's total is more than Below target, in words: which of the three reasons `now` has. */
export function payBeyondWhy(now) {
  const parts = now.filter(x => x.beyond - (x.ahead || 0) > 0).map(payBeyondParts);
  const bill = parts.some(q => q.bill > 0), neg = parts.some(q => q.neg > 0), overN = parts.filter(q => q.over > 0).length;
  const cat = overN === 1 ? 'a bill\'s category' : 'bills\' categories';
  if (!neg) return bill && overN ? 'for bills and overspending that targets don\'t cover' : overN ? `for overspending in ${cat} that targets don\'t cover` : 'for bills that targets don\'t cover';
  if (bill && overN) return 'that Below target doesn\'t count: bills and overspending that targets don\'t cover, and Assigned below zero';
  if (overN) return `that Below target doesn\'t count: overspending in ${cat}, and Assigned below zero`;
  if (bill) return 'that Below target doesn\'t count: bills that targets don\'t cover, and Assigned below zero';
  return 'that Below target doesn\'t count, because Assigned is below zero';
}
/**
 * The sum line's other reason: money for bills dated in a later month that that month's money doesn't cover.
 * It is assigned in that month, so this month's Below target never counts it. "for bills due in January
 * that January's money doesn't cover" / "for bills due in January and February that those months' money
 * doesn't cover".
 */
export function payAheadWhy(aheadBy) {
  const months = Object.keys(aheadBy);
  return `for bills due in ${payMonthNames(months)} that ${months.length === 1 ? `${monthName(months[0])}'s` : 'those months\''} money doesn't cover`;
}
