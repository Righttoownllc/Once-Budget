// Client-side budget math, identical rules to server/budget.js so the app
// works fully offline. See that file for the credit-card reasoning.
import { liveRows } from './store.js';

export const HOLD = '__hold__';
// "Take from next month's money": a budget_months row with this id and month M holds a negative
// amount. It covers overspending in M-1 (that month's Ready to Assign doesn't change) and comes off
// M's Ready to Assign. Like HOLD it's never a spendable category.
export const BORROW = '__borrow__';
// A borrow only counts while it's needed: it can lift the month it covers up to $0 Ready to Assign,
// never above, so if what it covered goes away (purchases deleted, assignment lowered) it stops
// counting instead of leaving money that doesn't exist. See monthView.
export const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
export const ym = d => (d ? d.toISOString() : today()).slice(0, 7);
export const addMonths = (m, n) => {
  const [y, mo] = m.split('-').map(Number);
  const d = new Date(Date.UTC(y, mo - 1 + n, 1));
  return d.toISOString().slice(0, 7);
};
export const monthLabel = m => new Date(m + '-15').toLocaleString(undefined, { month: 'long', year: 'numeric' });

/** Money that was already yours when you added an account: not income, though it lands in Ready to Assign. */
export function startingIn(data, month) {
  const on = new Set(data.accounts.filter(a => a.on_budget).map(a => a.id));
  return data.txs.filter(t => t.payee === 'Starting balance' && t.amount > 0 && on.has(t.account_id) && t.date.slice(0, 7) === month && !t.deleted).reduce((s, t) => s + t.amount, 0);
}

export function balances(accounts, txs) {
  const bal = {}, clr = {}, tip = {};
  for (const t of txs) {
    const amt = safeCents(t.amount);
    bal[t.account_id] = (bal[t.account_id] || 0) + amt;
    if (t.cleared > 0) clr[t.account_id] = (clr[t.account_id] || 0) + amt;
    else if (t.tip_pending > 0) tip[t.account_id] = (tip[t.account_id] || 0) + t.tip_pending;
  }
  // tips_pending: tips already counted in the balance that the bank hasn't posted, so the bank shows
  // balance + tips_pending until they do.
  return accounts.map(a => ({ ...a, balance: bal[a.id] || 0, cleared_balance: clr[a.id] || 0, tips_pending: tip[a.id] || 0 }))
    .sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name));
}

export async function loadAll() {
  const [accounts, groups, categories, months, txs, scheduled, rules, prefRows] = await Promise.all(
    ['accounts', 'category_groups', 'categories', 'budget_months', 'transactions', 'scheduled', 'payee_rules', 'household_prefs'].map(liveRows));
  const prefs = Object.fromEntries(prefRows.map(r => [r.id, r.value]));
  // Accounts in the order you arranged them (the database returns them by id), so "first account"
  // defaults and every account list are predictable.
  accounts.sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0) || a.name.localeCompare(b.name));
  return { accounts, groups, categories: healMoney(categories, 'target', true), months: healMoney(months, 'assigned'), txs: healMoney(txs, 'amount'), scheduled: healMoney(scheduled, 'amount'), rules, prefs };
}
/**
 * Rows whose amount isn't a number (an older version could save "$NaN" from a box holding just "-"
 * or "."), shown and counted as $0, so one bad row can't turn every total it's part of into NaN.
 * Only those rows are copied; the stored data isn't changed. empty: null/undefined is fine (no target).
 */
export function healMoney(rows, col, empty = false) {
  if (rows.every(r => Number.isFinite(r[col]) || (empty && r[col] == null))) return rows;
  return rows.map(r => (Number.isFinite(r[col]) || (empty && r[col] == null) ? r : { ...r, [col]: 0 }));
}

// --- results cached by the data they were worked out from -------------------------
// Cached by the identity of the arrays (and prefs object) a function reads. That's safe because the
// loaded data is never changed in place: every write or sync makes loadAll build new arrays (store.js
// copies each row it changes), and anything that works on a changed copy (Quick add's preview of its
// toast, planRoll) passes new arrays, which are new keys. Each cache entry goes away with its arrays.
// keys: the arrays/objects read; a missing one (no prefs, say) shares one stand-in key. Returns the
// Map for the remaining plain keys (month, as-of date).
const NO_KEY = {};
export function dataMemo(root, keys) {
  let m = root;
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i] !== null && typeof keys[i] === 'object' ? keys[i] : NO_KEY;
    let n = m.get(k);
    if (!n) m.set(k, n = i === keys.length - 1 ? new Map() : new WeakMap());
    m = n;
  }
  return m;
}
const viewMemo = new WeakMap();
/**
 * The budget for one month. Cached (see dataMemo): a Budget screen asks for the same month several
 * times per redraw (money check, targets, plan check...) and gets one shared result. Treat it as
 * read-only.
 */
export function monthView(data, month, raw = false) {
  const memo = dataMemo(viewMemo, [data.txs, data.months, data.accounts, data.categories, data.groups, data.prefs]);
  const key = raw ? month + '|raw' : month;
  let v = memo.get(key);
  if (!v) memo.set(key, v = computeMonthView(data, month, raw));
  return v;
}
/**
 * Ready to assign as a month's page shows it. This month and later ones: the month's own. An earlier
 * month: TODAY's, the same figure this month's page shows, because only money you have now can be
 * assigned, whichever month you are looking at (assigning in an earlier month moves today's figure, since
 * the category's Available carries forward). An earlier month's own ready_to_assign from monthView is
 * bookkeeping only (it stops counting cash at that month's end but takes off everything assigned since,
 * so it is far below $0.00 in any budget that goes on); the borrow rules and the identities read it,
 * nothing shows it.
 * readyMonth: the month the figure is of; readyView: that month's view (its held and borrowed notes
 * belong to the figure); readyToAssign: the figure.
 */
export const readyMonth = (month, now = ym()) => (month < now ? now : month);
export const readyView = (data, month, now = ym()) => monthView(data, readyMonth(month, now));
export const readyToAssign = (data, month, now = ym()) => readyView(data, month, now).ready_to_assign;
function computeMonthView({ accounts, groups, categories, months, txs, prefs }, month, raw) {
  const onBudget = new Set(accounts.filter(a => a.on_budget).map(a => a.id));
  const assignedNow = {}, assignedThrough = {}, actNow = {}, actThrough = {};
  let assignedFuture = 0, cash = 0;

  // safeCents: a bad stored amount counts as $0 for that row, not NaN for the category's whole history.
  for (const b of months) {
    const a = safeCents(b.assigned);
    if (b.month === month) assignedNow[b.category_id] = (assignedNow[b.category_id] || 0) + a;
    if (b.month <= month) assignedThrough[b.category_id] = (assignedThrough[b.category_id] || 0) + a;
    else if (b.category_id !== BORROW) assignedFuture += a;   // borrows: below, as much as is needed
  }
  let incomeUncat = 0;
  for (const t of txs) {
    const m = t.date.slice(0, 7), amt = safeCents(t.amount);
    if (m <= month && onBudget.has(t.account_id)) cash += amt;
    if (!t.category_id) { if (m === month && amt > 0 && !t.transfer_id && onBudget.has(t.account_id)) incomeUncat += amt; continue; }
    if (m === month) actNow[t.category_id] = (actNow[t.category_id] || 0) + amt;
    if (m <= month) actThrough[t.category_id] = (actThrough[t.category_id] || 0) + amt;
  }

  const gmap = Object.fromEntries(groups.map(g => [g.id, g]));
  const incomeCatIds = new Set(categories.filter(c => gmap[c.group_id]?.is_income).map(c => c.id));
  const income = categories.filter(c => incomeCatIds.has(c.id)).map(c => ({ ...c, group_name: gmap[c.group_id].name, activity: actNow[c.id] || 0, total: actThrough[c.id] || 0 }));
  const rows = categories
    .filter(c => gmap[c.group_id] && !incomeCatIds.has(c.id))
    .map(c => ({
      ...c,
      group_name: gmap[c.group_id].name,
      group_sort: gmap[c.group_id].sort,
      assigned: assignedNow[c.id] || 0,
      activity: actNow[c.id] || 0,
      available: (assignedThrough[c.id] || 0) + (actThrough[c.id] || 0),
    }))
    .sort((a, b) => a.group_sort - b.group_sort || a.sort - b.sort || a.name.localeCompare(b.name));

  // The payoff category holds card debt (rolled overspending, starting balances). A card payment pays the
  // card's category purchases first, oldest first; what is beyond them pays that debt, from the money set
  // aside in the category and past that out of Ready to Assign (the cash is gone), so the category shows
  // only what's still held. See payoffHeld.
  const payoffRow = prefs?.payoff_category_id ? rows.find(r => r.id === prefs.payoff_category_id) : null;
  let paidDown = 0;
  if (payoffRow) {
    paidDown = payoffHeld({ accounts, txs, prefs, months }, month).paidDown;
    payoffRow.available += paidDown;
    payoffRow.paid_down = paidDown;
  }
  const totalAvailable = rows.reduce((s, r) => s + r.available, 0);
  const next = addMonths(month, 1);
  const heldForNext = months.filter(b => b.category_id === HOLD && b.month === next).reduce((s, b) => s + safeCents(b.assigned), 0);
  const heldFromPrev = months.filter(b => b.category_id === HOLD && b.month === month).reduce((s, b) => s + safeCents(b.assigned), 0);
  const sumAt = (id, m) => months.filter(b => b.category_id === id && b.month === m).reduce((s, b) => s + safeCents(b.assigned), 0);
  // Ready to Assign before any borrow from next month, then each borrow (a negative row in the month
  // after the one it covers) counted only as far as that month needs it to reach $0.
  const rtaRaw = cash - totalAvailable - assignedFuture;
  const recorded = m => Math.max(0, -sumAt(BORROW, m));
  const effective = m => { const r = recorded(m); if (!r) return 0; const before = addMonths(m, -1); return Math.min(r, Math.max(0, -(before === month ? rtaRaw : monthView({ accounts, groups, categories, months, txs, prefs }, before, true).rta_raw))); };
  let borrowedLater = 0;
  if (!raw) for (const m of new Set(months.filter(b => b.category_id === BORROW && b.month > next).map(b => b.month))) borrowedLater += effective(m);
  const fromNext = raw ? 0 : effective(next);
  const byGroup = [...groups].filter(g => !g.is_income).sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name))
    .map(g => ({ id: g.id, name: g.name, rows: [], assigned: 0, activity: 0, available: 0 }));
  for (const r of rows) {
    const g = byGroup.find(x => x.id === r.group_id);
    g.rows.push(r); g.assigned += r.assigned; g.activity += r.activity; g.available += r.available;
  }
  return {
    month,
    ready_to_assign: rtaRaw + fromNext + borrowedLater,
    rta_raw: rtaRaw,
    assigned_future: assignedFuture,
    held_for_next: heldForNext,
    held_from_prev: heldFromPrev,
    borrowed_from_next: fromNext,                                  // next month's money covering overspending here
    borrowed_by_prev: raw ? 0 : effective(month),                  // this month's money that covered last month's
    cash,
    income,                                   // income categories with this month's activity
    income_total: income.reduce((s, c) => s + c.activity, 0) + (incomeUncat || 0),
    income_uncategorized: incomeUncat || 0,   // inflows with no category this month
    groups: byGroup,
    totals: { assigned: rows.reduce((s, r) => s + r.assigned, 0), activity: rows.reduce((s, r) => s + r.activity, 0), available: totalAvailable },
  };
}

// --- card debt held in the payoff category -------------------------------------
const heldMemo = new WeakMap(), walkMemo = new WeakMap();
// Per payoffHeld result with something taken back: the data and month it is of (takenBackByDate walks
// them once more, its own way).
const openMemo = new WeakMap();
/**
 * Per on-budget credit card, through `month`: what went into the payoff category from it (purchases
 * categorized there, such as starting balances, plus its share of overspending rolled there) and how
 * much of that it still owes. Each card's purchases are kept as pieces in date order, and what a payment
 * pays is fixed by that order alone:
 *  - A payment (or an inflow with no category) pays the card's category purchases first, oldest first,
 *    whether their categories had the money or not (purchases with no category and cash advances count
 *    as category purchases here). Only what's beyond them pays the debt held in the payoff category,
 *    oldest first; what's beyond that leaves the card in credit, which its next purchases use up.
 *  - A refund with a category pays that category's own purchases first (newest first), then goes on as
 *    a payment does. One filed in the payoff category pays held debt first, and is money put into the
 *    category (its activity already raised the category's Available).
 *  - A roll, at the end of its month, turns the category's unpaid purchases on that card (newest first)
 *    into held debt. What payments had already paid of them isn't owed any more: that part of the roll
 *    counts as held debt paid down in the roll's month (the month it came into the payoff category).
 * So a payment made before later purchases pays what was there then, and those purchases stay Ready to
 * pay; and an overspent category whose purchase a payment has paid stays overspent (a hole to cover)
 * without that payment touching the held debt. Nothing here reads an ordinary category's assignments
 * or the month being viewed: the walk through an earlier month is the start of the walk through a
 * later one, so adding to, or moving between, ordinary categories never changes it.
 * Money in the payoff category: what's assigned to it (plus what was rolled there, since a roll is
 * recorded as a negative assignment), month by month, is set aside for these payments. A payment of held
 * debt uses it up first (what's been assigned that month or before and not used yet), and only what's
 * beyond it comes out of Ready to Assign: paidDown is that part. Assigned below $0.00 in all (Take back
 * of money set aside for purchases their categories paid for) is card balance no longer set aside:
 * takenBack. It stays the payoff category's shortfall while the cards still owe that much in category
 * purchases; a payment that leaves them owing less pays the difference, out of Ready to Assign too
 * (paidDown), like any payment beyond what's set aside.
 * { byCard: { id: { putIn, held, owing, uncat, byCat, paidByCat } }, paidDown, takenBack }: owing = the card's
 * category purchases still unpaid, uncat = the part of them with no category (both with purchases dated
 * after `month`, as the card's balance has them), byCat = { categoryId: cents } the unpaid ones through
 * `month` by category, paidByCat = the same for the ones paid (by a payment, a refund, or the card being
 * in credit) that no roll has since taken out of their category (overspendSplit reads both; neither
 * feeds any number here). Cached per data and month; read-only.
 * Without a payoff category there's no held debt and nothing set aside: the walk still says what each
 * card owes in category purchases.
 * `sh` (takenBackByDate only, so only while something is taken back and only when coverageAll asks): the
 * same walk once more, keeping a second count beside it that changes nothing above, and returning that
 * instead: per card, which of its purchases still have money set aside FOR PLACING THE TAKE-BACK, and how
 * much. The second count holds only money a category paid for (never a purchase with no category, nor
 * the part of an overspent category's purchases that `sh.over` says went unpaid on the card), and there a
 * payment counts against the card's NEWEST purchases first, among those dated on or before it, where the
 * walk pays the oldest. Each step takes off it exactly what that step took off the card's paid-for unpaid
 * purchases in all (what the walk paid of purchases with a category or a transfer, less what of that was
 * an overspent category's unpaid part: a payment of those leaves the card's paid-for money alone, as it
 * does in coverageAll). So a card's total is the same as coverageAll's and only its dates differ. It goes
 * on through the card's transactions dated after `month` (purchases are added, payments come off the
 * newest dated on or before them), so every month's page places the take-back alike.
 */
export function payoffHeld(data, month) {
  const memo = dataMemo(heldMemo, [data.txs, data.months || NONE, data.accounts, data.prefs]);
  let h = memo.get(month);
  if (!h) memo.set(month, h = computePayoffHeld(data, month));
  return h;
}
function computePayoffHeld({ accounts, txs, prefs, months = NONE }, month, sh = null) {
  const payoff = prefs?.payoff_category_id || null;
  const out = { byCard: {}, paidDown: 0, takenBack: 0 };
  // Per card: P, its purchases as pieces [{ cat, u (no category), left (category debt unpaid), h (held
  // debt unpaid), cap (what no roll has taken yet) }]; l, k: the first piece with left / h; credit (paid
  // beyond $0); put; held, owing, uncat: sums of h, left, and left of pieces with no category.
  // With `sh`, each piece also has s (money set aside for it and not used, when payments count against the
  // newest first) and o (the part its overspent category did not pay for, as far as still unpaid); the card
  // has S, the pieces that may still have s, oldest first, and oc, per overspent category on it { o: the
  // sum of its pieces' o, by: its pieces' left (as byCat below), rel: what of the unpaid part a payment has
  // paid (the category's next purchases on the card take it up, as coverageAll counts the smaller of the
  // unpaid part and what is left unpaid), q, qi: its pieces with o, oldest first }.
  const cards = new Map();
  for (const a of accounts) if (a.type === 'credit' && a.on_budget) cards.set(a.id, { P: [], l: 0, k: 0, credit: 0, put: 0, held: 0, owing: 0, uncat: 0, later: 0, laterUncat: 0, S: sh ? [] : NONE, oc: null });
  if (!cards.size) return sh ? new Map() : out;
  // Rolled overspending lands on each card at the end of its month: each card's share as the roll
  // recorded it ('rolledby:M'), or worked out from history for a roll with no record (rollSplits).
  const rollsIn = {}, fundIn = {}, shKey = [];
  if (payoff) {
    const backOn = {};   // negative rolled amounts: the part on budget cards, per month
    for (const [m, byCat] of Object.entries(rollSplits({ accounts, txs, prefs, months }, month))) for (const [cat, split] of Object.entries(byCat)) {
      for (const [id, x] of Object.entries(split)) if (cards.has(id) && Number.isFinite(x) && x) { (rollsIn[m] ||= []).push([cards.get(id), cat, x]); if (sh) shKey.push(m, id, cat, x); if (x < 0) backOn[m] = (backOn[m] || 0) + x; }
    }
    // Assigned in the payoff category = what you put in plus what was rolled there (a roll is recorded
    // as a negative assignment, so it's added back). A negative rolled amount (a merge or an old version
    // could leave one) is the other way round, money assigned INTO the category: the part of it on a
    // card takes that card's held debt back out (roll, below) and is no money set aside; the rest is.
    for (const b of months) if (b.category_id === payoff && !b.deleted && b.month <= month) fundIn[b.month] = (fundIn[b.month] || 0) + safeCents(b.assigned);
    for (const [k, val] of Object.entries(prefs || {})) {
      if (!k.startsWith('rolled:') || k.slice(7) > month) continue;
      let moved; try { moved = JSON.parse(val); } catch { continue; }
      for (const amt of Object.values(moved || {})) if (amt > 0) fundIn[k.slice(7)] = (fundIn[k.slice(7)] || 0) + amt;
    }
    for (const [m, x] of Object.entries(backOn)) fundIn[m] = (fundIn[m] || 0) + x;
  }
  // The cards' transactions through `month` in walk order, and their purchases dated after it: these
  // don't depend on what's assigned, so they're kept per (txs, accounts, prefs) and month. Simulations
  // on a changed assignment (features.js: payoffAssignFor, Take back) walk again without sorting again.
  const wm = dataMemo(walkMemo, [txs, accounts, prefs]);
  let w = wm.get(month);
  if (!w) {
    w = { list: [], later: new Map(), laterTx: new Map() };
    for (const t of txs) {
      if (!cards.has(t.account_id)) continue;
      if (t.date.slice(0, 7) <= month) w.list.push(t);
      else if (t.amount < 0) {
        const filed = payoff && t.category_id === payoff && !t.transfer_id;   // not owing, not held yet: no sum here
        if (!filed) { let l = w.later.get(t.account_id); if (!l) w.later.set(t.account_id, l = [0, 0]); l[0] -= t.amount; if (!t.transfer_id && !t.category_id) l[1] -= t.amount; }
      }
      // laterTx: each card's transactions dated after `month`, by date (the `sh` walk goes on through them).
      if (t.date.slice(0, 7) > month && t.amount) { let lt = w.laterTx.get(t.account_id); if (!lt) w.laterTx.set(t.account_id, lt = []); lt.push(t); }
    }
    const walkOrder = (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.created_at || 0) - (b.created_at || 0));
    w.list.sort(walkOrder);
    for (const lt of w.laterTx.values()) lt.sort(walkOrder);
    wm.set(month, w);
  }
  const list = w.list;
  // `sh`: un, what of each purchase its overspent category did not pay for. Per card and category, the amount
  // the category's ledger leaves unpaid on the card (sh.over: { cid, amount, lp: the ledger's pieces on it }),
  // counted on that month's purchases there, newest first; what's beyond them, on its newest ones.
  // The second count depends on the cards' transactions, the rolls and sh.over, not on what is assigned to
  // the payoff category: the last one is kept with the walk's list (w.sh), so a simulation on a changed
  // assignment (Take back, as you type) doesn't walk again for it.
  const un = new Map();
  if (sh) {
    for (const [id, arr] of sh.over) for (const x of arr) { shKey.push(id, x.cid, x.amount); for (const q of x.lp) shKey.push(q.month, q.amount); }
    sh.key = shKey.join('|');
    if (w.sh && w.sh.key === sh.key) return w.sh.open;
    for (const [id, arr] of sh.over) { const c = cards.get(id); if (c) { c.oc = new Map(); for (const x of arr) c.oc.set(x.cid, { o: 0, by: 0, rel: 0, q: [], qi: 0, buys: [], amount: x.amount, lp: x.lp }); } }
    for (const t of list) { if (t.amount >= 0 || t.transfer_id || !t.category_id) continue; const rec = cards.get(t.account_id).oc?.get(t.category_id); if (rec) rec.buys.push(t); }
    for (const c of cards.values()) if (c.oc) for (const rec of c.oc.values()) {
      const buys = rec.buys, lp = rec.lp;
      buys.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : ((a.created_at || 0) - (b.created_at || 0)) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)));
      let over = rec.amount;
      const take = (t, lim) => { const had = un.get(t) || 0, u = Math.min(over, lim, -safeCents(t.amount) - had); if (u > 0) { un.set(t, had + u); over -= u; return u; } return 0; };
      for (let k = lp.length - 1; k >= 0 && over > 0; k--) for (let i = buys.length - 1, m = lp[k].amount; i >= 0 && m > 0 && over > 0; i--) if (buys[i].date.slice(0, 7) === lp[k].month) m -= take(buys[i], m);
      for (let i = buys.length - 1; i >= 0 && over > 0; i--) take(buys[i], over);
      rec.buys = rec.lp = null;
    }
  }
  for (const [id, l] of w.later) { const c = cards.get(id); c.later = l[0]; c.laterUncat = l[1]; }
  // bank: money set aside in the payoff category and not used yet; below 0, card balance taken back.
  // owing: category purchases unpaid, all cards.
  let bank = 0, owing = 0, paidDown = 0;
  // Held debt paid: from the money set aside, then out of Ready to Assign.
  const paid = x => { if (x > 0) { const used = Math.min(x, Math.max(0, bank)); bank -= used; paidDown += x - used; } };
  const less = (c, p, u) => { p.left -= u; c.owing -= u; owing -= u; if (p.u) c.uncat -= u; if (c.oc) { const rec = c.oc.get(p.cat); if (rec) rec.by -= u; } };
  const buy = (c, t, x) => {
    const cr = Math.min(c.credit, x);   // a card in credit: the purchase is paid already as far as that goes
    c.credit -= cr;
    if (payoff && t.category_id === payoff && !t.transfer_id) {
      c.put += x; paid(cr);
      if (x > cr) { c.P.push({ cat: payoff, u: false, left: 0, h: x - cr, cap: 0, t: null, s: 0, o: 0 }); c.held += x - cr; }
    } else {
      const u = !t.transfer_id && !t.category_id, left = x - cr;
      c.P.push({ cat: t.transfer_id ? null : t.category_id || null, u, left, h: 0, cap: x, t, s: 0, o: 0 });
      if (sh && !u && left) shPut(c, t, left);
      c.owing += left; owing += left; if (u) c.uncat += left;
    }
  };
  // `sh` only. shPut: the piece just added, with x unpaid, joins the second count, less what its category did
  // not pay for (its own part, and what `rel` has waiting). shOff: the card's purchases with a category or
  // a transfer are d less unpaid than before this step; what of that was an overspent category's unpaid part (its pieces' `o` now more than is left unpaid
  // in the category: off its oldest) is no paid-for money gone, and the rest is returned. shPop takes that
  // off the second count (s): a refund's or a roll's category first, newest first, as the walk does; then
  // the card's newest pieces, where the walk takes its oldest. Where rows have the same date and entry
  // time (the walk then takes them in the order they arrive in), a payment or refund waits for the
  // purchases among them (shFlush) and ids decide the rest (shPush, shFlush, the sort of `buys` above), so
  // the order the rows arrive in decides nothing here.
  const shPush = (c, i) => {
    const S = c.S, P = c.P, t = P[i].t;
    let j = S.length;
    S.push(i);
    for (; j > 0; j--) { const q = P[S[j - 1]].t; if (q.date === t.date && (q.created_at || 0) === (t.created_at || 0) && q.id > t.id) { S[j] = S[j - 1]; S[j - 1] = i; } else break; }
  };
  const shPut = (c, t, x) => {
    const i = c.P.length - 1, p = c.P[i], rec = c.oc && c.oc.get(p.cat);
    let o = 0;
    if (rec) { const want = (un.get(t) || 0) + rec.rel; rec.by += x; o = Math.min(x, want); rec.rel = want - o; if (o) { p.o = o; rec.o += o; rec.q.push(i); } }
    p.s = x - o; if (p.s) shPush(c, i);
  };
  const shOff = (c, d) => {
    if (c.oc) for (const rec of c.oc.values()) if (rec.o > rec.by) {
      let e = rec.o - rec.by;
      rec.o -= e; rec.rel += e; d -= e;
      while (e > 0) { const p = c.P[rec.q[rec.qi]], u = Math.min(e, p.o); p.o -= u; e -= u; if (!p.o) rec.qi++; }
    }
    return d;
  };
  const shPop = (c, cat, d) => {
    const P = c.P, S = c.S;
    if (cat) for (let j = S.length - 1; j >= 0 && d > 0; j--) { const p = P[S[j]]; if (p.cat !== cat || !p.s) continue; const u = Math.min(d, p.s); p.s -= u; d -= u; }
    while (d > 0 && S.length) { const p = P[S[S.length - 1]], u = Math.min(d, p.s); p.s -= u; d -= u; if (!p.s) S.pop(); }
  };
  let day = '', dayAt = 0, waiting = [];
  const shFlush = () => {
    if (!waiting.length) return;
    if (waiting.length > 1) waiting.sort((a, b) => ((a.t.created_at || 0) - (b.t.created_at || 0)) || (a.t.id < b.t.id ? -1 : a.t.id > b.t.id ? 1 : 0));
    for (const x of waiting) shPop(x.c, x.cat, x.d);
    waiting = [];
  };
  const inflow = (c, t, x) => {
    const P = c.P, cat = t.transfer_id ? null : t.category_id || null;
    let rest = x, hp = 0;
    const before = owing, own = c.owing - c.uncat;
    if (cat && cat === payoff) {
      bank += x;
      for (let i = P.length - 1; i >= c.k && rest > 0; i--) { const u = Math.min(rest, P[i].h); if (u) { P[i].h -= u; rest -= u; hp += u; } }
    } else if (cat) {
      for (let i = P.length - 1; i >= c.l && rest > 0; i--) { const p = P[i]; if (p.cat !== cat || !p.left) continue; const u = Math.min(rest, p.left); less(c, p, u); rest -= u; }
    }
    while (rest > 0 && c.l < P.length) { const p = P[c.l], u = Math.min(rest, p.left); if (u) { less(c, p, u); rest -= u; } if (!p.left) c.l++; }
    while (rest > 0 && c.k < P.length) { const p = P[c.k], u = Math.min(rest, p.h); p.h -= u; rest -= u; hp += u; if (!p.h) c.k++; }
    c.held -= hp; c.credit += rest;
    if (sh) { const d = shOff(c, own - (c.owing - c.uncat)); if (d > 0) waiting.push({ c, cat: cat === payoff ? null : cat, d, t }); }
    paid(hp);
    // Card balance taken back (bank below 0) that the cards no longer owe in category purchases: paid.
    if (before > owing && bank < 0) { const gone = Math.min(before - owing, -bank - owing); if (gone > 0) { bank += gone; paidDown += gone; } }
  };
  let rollEnd = '';   // the month end of the roll being counted, as a date after every day of its month
  const roll = (c, cat, a) => {
    const P = c.P, own = c.owing - c.uncat;
    c.put += a;
    if (a > 0) {
      let rest = a, gone = 0;
      const hold = (i, u) => { const p = P[i]; less(c, p, u); p.h += u; p.cap -= Math.min(p.cap, u); c.held += u; rest -= u; if (i < c.k) c.k = i; };
      // The category's purchases on this card still unpaid, newest first: held debt now.
      for (let i = P.length - 1; i >= c.l && rest > 0; i--) if (P[i].cat === cat && P[i].left) hold(i, Math.min(rest, P[i].left));
      // Then those a payment has paid since: paid before the roll.
      for (let i = P.length - 1; i >= 0 && rest > 0; i--) { const p = P[i]; if (p.cat !== cat || !(p.cap > p.left)) continue; const u = Math.min(rest, p.cap - p.left); p.cap -= u; rest -= u; gone += u; }
      // More than the category's purchases on this card explain (the split was made on other history):
      // whatever else the card still owes in category purchases, newest first; the rest isn't owed.
      for (let i = P.length - 1; i >= c.l && rest > 0; i--) if (P[i].left) hold(i, Math.min(rest, P[i].left));
      paid(gone + rest);
      if (sh) shPop(c, cat, shOff(c, own - (c.owing - c.uncat)));
    } else {
      // A negative rolled amount (a merge or an old version could leave one): held debt back to its category.
      let rest = -a;
      for (let i = P.length - 1; i >= c.k && rest > 0; i--) { const u = Math.min(rest, P[i].h); if (u) { P[i].h -= u; rest -= u; } }
      const back = -a - rest;
      if (back > 0) { c.held -= back; c.owing += back; owing += back; P.push({ cat, u: false, left: back, h: 0, cap: back, t: { date: rollEnd, created_at: 0 }, s: 0, o: 0 }); if (sh) shPut(c, null, back); }
      bank += rest;   // no held debt to take back: that part is money in the category after all
    }
  };
  let i = 0;
  const ms = new Set([...Object.keys(fundIn), ...Object.keys(rollsIn)]);
  for (const t of list) ms.add(t.date.slice(0, 7));
  for (const m of [...ms].sort()) {
    bank += fundIn[m] || 0;
    for (; i < list.length && list[i].date.slice(0, 7) === m; i++) {
      const t = list[i], amt = safeCents(t.amount), c = cards.get(t.account_id);
      if (sh && (t.date !== day || (t.created_at || 0) !== dayAt)) { shFlush(); day = t.date; dayAt = t.created_at || 0; }
      if (amt < 0) buy(c, t, -amt); else if (amt > 0) inflow(c, t, amt);
    }
    if (sh) shFlush();
    if (rollsIn[m]) { rollEnd = m + '-99'; for (const [c, cat, a] of rollsIn[m]) roll(c, cat, a); }
  }
  if (sh) {
    // Per card { ts, left, sum }: the purchases that still have money set aside for placing a take-back,
    // oldest first (the transactions, and how much each has). The card's
    // transactions dated after `month` come in here: a purchase (less what a card in credit has paid of it
    // already; one with no category only uses that credit up) is one more piece, and a payment or refund
    // comes off the newest pieces as above (what is beyond them isn't followed further).
    const open = new Map();
    for (const [id, c] of cards) {
      const P = c.P;
      let credit = c.credit;
      day = '';
      for (const t of w.laterTx.get(id) || NONE) {
        const amt = safeCents(t.amount);
        if (t.date !== day || (t.created_at || 0) !== dayAt) { shFlush(); day = t.date; dayAt = t.created_at || 0; }
        if (amt > 0) { waiting.push({ c, cat: t.transfer_id || t.category_id === payoff ? null : t.category_id || null, d: amt, t }); continue; }
        const cr = Math.min(credit, -amt); credit -= cr;
        if (-amt > cr && (t.transfer_id || t.category_id)) { P.push({ cat: t.transfer_id ? null : t.category_id, s: -amt - cr, o: 0, t }); shPush(c, P.length - 1); }
      }
      shFlush();
      const ts = [], left = [];
      let sum = 0;
      for (let j = 0; j < P.length; j++) { const p = P[j]; if (p.s) { ts.push(p.t); left.push(p.s); sum += p.s; } }
      if (ts.length) open.set(id, { ts, left, sum });
    }
    w.sh = { key: sh.key, open };
    return open;
  }
  // owing, uncat: with purchases dated after `month` too, as a card's debt counts them (coverageAll).
  for (const [id, c] of cards) {
    const byCat = {}, paidByCat = {};
    for (let j = 0; j < c.P.length; j++) {
      const p = c.P[j];
      if (!p.cat) continue;
      if (p.left) byCat[p.cat] = (byCat[p.cat] || 0) + p.left;
      if (p.cap > p.left) paidByCat[p.cat] = (paidByCat[p.cat] || 0) + p.cap - p.left;
    }
    out.byCard[id] = { putIn: c.put, held: Math.max(0, c.held), owing: c.owing + c.later, uncat: c.uncat + c.laterUncat, byCat, paidByCat };
  }
  if (bank < 0) openMemo.set(out, { data: { accounts, txs, prefs, months }, month });
  out.paidDown = paidDown;
  out.takenBack = Math.max(0, -bank);
  return out;
}

// --- where a category's overspending landed --------------------------------------
// A per-month ledger per category (overspendLedger). Indexes are built once per array/object and
// cached by identity: the loaded data is never mutated in place (planRoll copies what it changes).
const EMPTY = {}, NONE = [];
const byOldest = (a, b) => a.date.localeCompare(b.date) || stamp(a) - stamp(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
// Category transactions (every one monthView counts, transfers with a category too), oldest first:
// by date, then when they were entered, then id so same-moment rows always come out in the same order.
const txIndex = new WeakMap();
function txsByCat(txs) {
  let idx = txIndex.get(txs);
  if (!idx) {
    idx = new Map();
    for (const t of txs) if (t.category_id) { let l = idx.get(t.category_id); if (!l) idx.set(t.category_id, l = []); l.push(t); }
    for (const l of idx.values()) l.sort(byOldest);
    txIndex.set(txs, idx);
  }
  return idx;
}
// Assigned per category per month: Map cat -> Map month -> cents.
const monthIndex = new WeakMap();
function assignedByCat(months) {
  let idx = monthIndex.get(months);
  if (!idx) {
    idx = new Map();
    for (const b of months) { let m = idx.get(b.category_id); if (!m) idx.set(b.category_id, m = new Map()); m.set(b.month, (m.get(b.month) || 0) + safeCents(b.assigned)); }
    monthIndex.set(months, idx);
  }
  return idx;
}
// From household_prefs, per category: what the month-end roll assigned into it ('rolled:M', { cat:
// cents }) and the part covers ('covers:M' entries with part 'cash', part 'here', or part 'card' with
// the card's acct, as coverFrom writes them, from any source including next month's money; never the 'borrow:M'
// log, which only tracks what's still owed and shrinks as later income repays it). Entries without
// `part` (ordinary covers, and every cover logged before `part` existed) are just assigned money:
// nothing to look up.
/** A 'covers:M' entry the ledger counts as a part cover (coverNotes lists them by the same rule). */
export const isPartCover = x => !!(x && x.to && (x.part === 'cash' || x.part === 'here' || (x.part === 'card' && x.acct)) && x.amount > 0);
const prefIndex = new WeakMap();
function ledgerPrefs(prefs) {
  let idx = prefIndex.get(prefs);
  if (!idx) {
    idx = { rolled: new Map(), partCovers: new Map(), recorded: new Map() };
    const add = (map, cid, m, x) => { let c = map.get(cid); if (!c) map.set(cid, c = new Map()); c.set(m, x(c.get(m))); };
    // Rolls with a per-card record ('rolledby:M', with the ROLL_EXACT mark or without): the cards the roll
    // is counted on everywhere else (rollSplits, payoffHeld), so the ledger takes it off the same cards.
    // Only a record that is the one for what 'rolled:M' holds (rollRecordFits).
    for (const [k, val] of Object.entries(prefs)) {
      if (!k.startsWith('rolledby:')) continue;
      const m = k.slice(9), rec = jsonObj(val), moved = rec && jsonObj(prefs['rolled:' + m]);
      for (const [cid, split] of Object.entries(moved ? rec : {})) if (split && moved[cid] > 0 && rollRecordFits(split, moved[cid])) add(idx.recorded, cid, m, () => rollShares(split));
    }
    for (const [k, val] of Object.entries(prefs)) {
      try {
        if (k.startsWith('rolled:')) { for (const [cid, amt] of Object.entries(JSON.parse(val))) if (amt > 0) add(idx.rolled, cid, k.slice(7), p => (p || 0) + amt); }
        else if (k.startsWith('covers:')) {
          for (const x of JSON.parse(val)) {
            if (isPartCover(x)) add(idx.partCovers, x.to, k.slice(7), p => [...(p || []), x]);
          }
        }
      } catch {}
    }
    prefIndex.set(prefs, idx);
  }
  return idx;
}
/**
 * How much of each cover into one category in one month (a 'covers:M' log, oldest first) is still in
 * place, given the category's assigned in M now: [cents] by log index. Each cover with assignedAfter put
 * its money in the band (assignedAfter - amount, assignedAfter] of M's assigned. Newest first, a cover
 * counts the part of its band that's still under the assigned and not claimed by a newer one, then
 * claims its band: so after the assigned was lowered by hand and a part covered again, the covers never
 * count more than the increase actually in place. One without assignedAfter counts in full.
 */
export function coverBands(log, assigned) {
  const amts = [], claimed = [];
  for (let k = log.length - 1; k >= 0; k--) {
    const x = log[k];
    if (x.assignedAfter == null) { amts[k] = x.amount; continue; }
    const lo = x.assignedAfter - x.amount, hi = Math.min(x.assignedAfter, assigned);
    let a = Math.max(0, hi - lo), at = lo;
    if (a > 0) for (const [cl, ch] of claimed) { if (ch <= at) continue; if (cl >= hi) break; a -= Math.min(hi, ch) - Math.max(at, cl); at = ch; }
    amts[k] = Math.max(0, a);
    claimed.push([lo, x.assignedAfter]);
    claimed.sort((p, q) => p[0] - q[0]);
    for (let j = claimed.length - 1; j > 0; j--) if (claimed[j][0] <= claimed[j - 1][1]) { claimed[j - 1][1] = Math.max(claimed[j - 1][1], claimed[j][1]); claimed.splice(j, 1); }
  }
  return amts;
}

// Memo: (txs, months, prefs, accounts) -> Map cat -> history ({ ms: [month], st: [state at its end] }).
const histMemo = new WeakMap();
const memoFor = (...keys) => { let m = histMemo; for (const k of keys.slice(0, -1)) { let n = m.get(k); if (!n) m.set(k, n = new WeakMap()); m = n; } let last = m.get(keys[keys.length - 1]); if (!last) m.set(keys[keys.length - 1], last = new Map()); return last; };

/**
 * The whole history of one category as a ledger, month by month. The shortfall is kept as labelled
 * debt: card pieces (on-budget credit cards) and cash pieces (checking, savings, cash, off-budget
 * cards, and shortfall no purchase explains, acct null). Each piece: { acct, amt, month, seq }.
 * For each month M:
 *  1. Generic funding G = M's assigned minus the roll and cash-cover amounts below, plus refunds and
 *     inflows in M, plus any surplus carried in. Ordinary covers (Cover sheet "All", from any source,
 *     next month's money too) are just assigned money, so they're part of G. A negative G (money moved
 *     out) is unexplained cash shortfall.
 *  2. G pays M's purchases oldest first; the ones left unpaid (the newest) become debt on their own
 *     account. What's left of G then pays carried debt: CASH FIRST (oldest first), then card (oldest
 *     first). This month's funding never turns a carried cash hole into card money (QA-3), and
 *     funding beyond this month's purchases fixes money that's really gone before card debt, which the
 *     roll can still move to the payoff category.
 *  3. Part covers logged in M, in the order they were made, counted only as far as they're still in
 *     place: each one's band of M's assigned, (assignedAfter - amount, assignedAfter], counts as far as
     it's below M's assigned now and not claimed by a newer cover's band (so lowering the assignment
     takes covers back, newest first, and covering again after that doesn't count twice). A cash-part
 *     cover (part 'cash') pays cash debt, oldest first; anything over (the cash debt went away) pays
 *     card debt, then is surplus. A card-part cover (part 'card', acct) pays that card's pieces first,
 *     newest first, then other card debt, then cash, then is surplus. A capped whole-category cover
 *     (part 'here': a later month with rolling on, where card debt from before M rolls before M ends)
 *     pays cash debt, oldest first, then card pieces from M itself, newest first, then other card
 *     debt, then is surplus: it covers what can be covered in M and leaves older card debt for its roll.
 *  4. The roll ('rolled:M') pays card debt only; anything over pays cash, then surplus. A roll with a
 *     record of the cards it's counted on ('rolledby:M' that fits, marked ROLL_EXACT or not) pays each
 *     card's share off that card's pieces first, newest first, and only what's left of it (a share
 *     bigger than that card's pieces) off the other card debt, newest first. So the ledger and the
 *     cards' walk (payoffHeld, which reads the same record) agree on whose purchases a roll took: a
 *     purchase entered later on another card in that month stays unrolled card overspending on its
 *     own card, and a paid purchase left behind stays the paid one. With every card piece taken (a
 *     roll takes all the card debt there is, so any roll nothing was entered behind) the order makes
 *     no difference. A roll with no record (an older version's, not backfilled yet) or one that
 *     doesn't fit is counted on the cards history gives (historySplit, the split deriveRollSplit
 *     works out for the walk and backfillRollSplits then records), so writing that record changes
 *     nothing; what that split doesn't place goes newest first as it always did.
 *  5. What's left carries into M+1, as available carries negatives.
 * By construction surplus - debt equals monthView's available at the end of every month.
 */
function categoryHistory(data, catId) {
  const prefs = data.prefs || EMPTY;
  const memo = memoFor(data.txs, data.months || NONE, prefs, data.accounts);
  let h = memo.get(catId);
  if (h) return h;
  const payoff = prefs.payoff_category_id || null;
  const isCard = new Map(data.accounts.map(a => [a.id, a.type === 'credit' && !!a.on_budget]));
  const txs = txsByCat(data.txs).get(catId) || [];
  const asg = assignedByCat(data.months || NONE).get(catId) || new Map();
  const { rolled, partCovers, recorded } = ledgerPrefs(prefs);
  const rolls = rolled.get(catId) || new Map(), cc = partCovers.get(catId) || new Map(), onCards = recorded.get(catId);
  const ms = [...new Set([...asg.keys(), ...rolls.keys(), ...cc.keys(), ...txs.map(t => t.date.slice(0, 7))])].sort();
  h = { ms, st: [] };
  let surplus = 0, card = [], cash = [], i = 0, seq = 0;
  const sum = l => l.reduce((s, p) => s + p.amt, 0);
  // Pays `amt` off a list of pieces (from the oldest, or the newest), returning what's left over.
  const pay = (list, amt, newest = false) => {
    while (amt > 0 && list.length) {
      const p = newest ? list[list.length - 1] : list[0];
      const x = Math.min(amt, p.amt);
      p.amt -= x; amt -= x;
      if (!p.amt) newest ? list.pop() : list.shift();
    }
    return amt;
  };
  // Pays `amt` off one account's pieces in a list, newest first (as the roll does: a card cover in a
  // later month pays that month's purchases, not debt carried from a month that rolls before it),
  // returning what's left over.
  const payAcct = (list, acct, amt) => {
    for (let k = list.length - 1; amt > 0 && k >= 0; k--) {
      const p = list[k];
      if (p.acct !== acct) continue;
      const x = Math.min(amt, p.amt);
      p.amt -= x; amt -= x;
      if (!p.amt) list.splice(k, 1);
    }
    return amt;
  };
  // Pays `amt` off the card pieces from month `m`, newest first, returning what's left over.
  const payMonth = (list, m, amt) => {
    for (let k = list.length - 1; amt > 0 && k >= 0; k--) {
      const p = list[k];
      if (p.month !== m) continue;
      const x = Math.min(amt, p.amt);
      p.amt -= x; amt -= x;
      if (!p.amt) list.splice(k, 1);
    }
    return amt;
  };
  for (const m of ms) {
    const assigned = asg.get(m) || 0;
    const roll = rolls.get(m) || 0;
    const log = cc.get(m) || [], amts = coverBands(log, assigned);
    let covered = 0;
    const parts = log.map((x, k) => { covered += amts[k]; return [x, amts[k]]; });
    let g = surplus + assigned - roll - covered;
    surplus = 0;
    const buys = [];
    for (; i < txs.length && txs[i].date.slice(0, 7) === m; i++) { const t = txs[i]; if (t.amount >= 0) g += t.amount; else buys.push(t); }
    if (g < 0) { cash.push({ acct: null, amt: -g, month: m, seq: seq++ }); g = 0; }
    for (const t of buys) {
      const x = Math.min(g, -t.amount); g -= x;
      if (-t.amount > x) (isCard.get(t.account_id) ? card : cash).push({ acct: t.account_id, amt: -t.amount - x, month: m, seq: seq++ });
    }
    g = pay(card, pay(cash, g));
    let left = 0;
    for (const [x, a] of parts) {
      left += x.part === 'card' ? pay(cash, pay(card, payAcct(card, x.acct, a)))
        : x.part === 'here' ? pay(card, payMonth(card, m, pay(cash, a)))
          : pay(card, pay(cash, a));
    }
    // The roll: off the cards it's counted on, then newest first.
    // rollOlder: what the roll takes, newest first, from card debt carried from before M, per card (such
    // debt was left unrolled, as Settings' "Not now" leaves it, and isn't among M's purchases). It's the
    // start of the split history gives a roll with no record (deriveRollSplit), so it's counted before
    // anything is paid and doesn't depend on that split.
    let rollOlder = null, shares = roll ? onCards?.get(m) : null;
    if (roll) {
      let took = null;
      for (let k = card.length - 1, rest = roll; k >= 0 && rest > 0; k--) { const p = card[k], x = Math.min(rest, p.amt); rest -= x; if (p.month < m) (took ||= new Map()).set(p.acct, (took.get(p.acct) || 0) + x); }
      if (took) for (const p of card) if (took.has(p.acct) && !(rollOlder && p.acct in rollOlder)) (rollOlder ||= {})[p.acct] = took.get(p.acct);   // cards in the order of their oldest debt
    }
    if (roll && !shares) {
      const by = {};
      if (catId !== payoff) for (const t of buys) if (isCard.get(t.account_id) && !t.transfer_id) by[t.account_id] = (by[t.account_id] || 0) - t.amount;
      shares = historySplit(roll, rollOlder, by, cardOrder(data));
    }
    let rollRest = roll;
    for (const [id, c] of Object.entries(shares || EMPTY)) { const u = Math.min(c, rollRest); if (u > 0) rollRest -= u - payAcct(card, id, u); }
    left += pay(cash, pay(card, rollRest, true));
    surplus = g + left;
    h.st.push({ surplus, card: card.map(p => ({ ...p })), cash: cash.map(p => ({ ...p })), total: sum(card) + sum(cash), rollOlder });
  }
  memo.set(catId, h);
  return h;
}

/**
 * A category's overspending at the end of `month` (available < 0), as the labelled debt left by its
 * ledger (see categoryHistory): { card, cash, byCard: { acctId: cents }, byAcct: { acctId: cents },
 * pieces: [{ acct, amount, month, card }], gap }. card = the part on on-budget credit cards; cash = the
 * rest (checking, savings, cash, off-budget cards, unexplained shortfall). byAcct also lists off-budget
 * accounts. card + cash always equals -available: if the ledger doesn't come to the same (an
 * `available` worked out some other way), the difference (gap = -available - ledger) is cash.
 */
export function overspendLedger(data, month, catId, available) {
  const out = { card: 0, cash: 0, byCard: {}, byAcct: {}, pieces: [], gap: 0 };
  const over = -available;
  if (!(over > 0)) return out;
  const h = categoryHistory(data, catId);
  let lo = 0, hi = h.ms.length;   // the last month with anything in it, on or before `month`
  while (lo < hi) { const mid = (lo + hi) >> 1; if (h.ms[mid] <= month) lo = mid + 1; else hi = mid; }
  const st = lo ? h.st[lo - 1] : { card: [], cash: [], total: 0 };
  const card = st.card.map(p => ({ ...p })), cash = st.cash.map(p => ({ ...p }));
  // Reconcile with what was asked: extra debt is unexplained cash; too much comes off cash, then the
  // oldest card pieces.
  let diff = out.gap = over - st.total;
  if (diff > 0) cash.unshift({ acct: null, amt: diff, month, seq: -1 });
  else if (diff < 0) { diff = -diff; for (const l of [cash, card]) for (const p of l) { const x = Math.min(diff, p.amt); p.amt -= x; diff -= x; } }
  for (const [list, isCard] of [[card, true], [cash, false]]) for (const p of list) {
    if (!p.amt) continue;
    out.pieces.push({ acct: p.acct, amount: p.amt, month: p.month, card: isCard });
    if (isCard) { out.card += p.amt; out.byCard[p.acct] = (out.byCard[p.acct] || 0) + p.amt; } else out.cash += p.amt;
    if (p.acct) out.byAcct[p.acct] = (out.byAcct[p.acct] || 0) + p.amt;
  }
  return out;
}

/** What `month`'s roll moved out of a category from card debt carried from earlier months: { acctId: cents } or null. */
function rollOlderOf(data, month, catId) {
  const h = categoryHistory(data, catId);
  const i = h.ms.indexOf(month);
  return i < 0 ? null : h.st[i].rollOlder;
}

// --- which card each rolled dollar belongs to --------------------------------------
/**
 * household_prefs 'rolledby:<month>': { categoryId: { cardAccountId: cents, '=': cents } }, each card's
 * share of what 'rolled:<month>' moved out of a category, and under '=' (ROLL_OF, never an account id)
 * the 'rolled:<month>' amount those shares were written for. A category nothing is on any card for is
 * { '=': amount }.
 */
export const rollByKey = month => 'rolledby:' + month;
export const ROLL_OF = '=';
/**
 * Under '*' (ROLL_EXACT, never an account id; always 0, so it's no share) a category's record says its
 * shares are the cards whose unpaid purchases the roll took, not history's split: a roll that left part
 * of the card overspending behind because the card had been paid for it (overspendSplit), or whose
 * split from history would have put more on a card than it still owed. The category's ledger takes
 * every recorded roll off the cards its record names, marked or not (categoryHistory, step 4); the mark
 * only says where the shares came from.
 */
export const ROLL_EXACT = '*';
/** A category's card shares from 'rolledby:<month>', without the total they were written for or the ROLL_EXACT mark: { cardAccountId: cents }. */
export const rollShares = split => { const { [ROLL_OF]: _of, [ROLL_EXACT]: _exact, ...by } = split || {}; return by; };
const jsonObj = v => { try { const o = JSON.parse(v); return o && typeof o === 'object' && !Array.isArray(o) ? o : null; } catch { return null; } };
/**
 * Whether a category's record in 'rolledby:<month>' is the split of `all`, what 'rolled:<month>'
 * says moved out of it: it was written for exactly that amount ('=' equals `all`), every share is a
 * number, and together they're no more than what moved (between 0 and `all`, whichever sign `all`
 * has; a roll of 0 or less has nothing on any card). Less is fine: the split leaves out what no card
 * purchase explains, down to no share at all. Another '=' (or none) means the record belongs to
 * another roll of that month (one undone since, whose record was written outside History by the
 * backfill; a roll made since by a device on a version that doesn't write shares; one a merge
 * changed), so it's not used: rollSplits works the split out instead and backfillRollSplits
 * (features.js) writes it again.
 */
export function rollRecordFits(split, all) {
  if (!split || typeof split !== 'object' || Array.isArray(split) || !Number.isFinite(all) || split[ROLL_OF] !== all) return false;
  let sum = 0;
  for (const [id, x] of Object.entries(split)) { if (id === ROLL_OF) continue; if (!Number.isFinite(x)) return false; sum += x; }
  return all > 0 ? sum >= 0 && sum <= all : sum <= 0 && sum >= all;
}
/**
 * Each card's share of rolled overspending, worked out from history as it is now: for `rolled`
 * ({ month: { categoryId: cents } }), { month: { categoryId: { cardId: cents } } }. Card debt carried
 * from an earlier month that was left unrolled (Settings' "Not now") and moved by this roll is on the
 * card it's on (categoryHistory's rollOlder); the rest is split by that month's card purchases in the
 * category, the last card taking the rounding. What no card purchase explains is left out. `view`: the
 * month page it's worked out for, which only decides which card is last (cards in the order of their
 * first transaction dated up to `view`).
 * This moves when a past month is edited, so a roll keeps its own copy (rollByKey) and this is only
 * for rolls that have none yet: rollSplits reads, planRoll and backfillRollSplits (features.js) write.
 */
/**
 * The split of `all` (what a roll moved out of one category) history gives: { cardId: cents }. `older`:
 * the part taken from card debt carried from earlier months, per card (on the card it's on); the rest is
 * divided by `by`, the month's card purchases in the category per card, in `order`'s order (an object
 * keyed by card id; cards it doesn't have come after), the last card taking the rounding. What no card
 * purchase explains is left out. deriveRollSplit and the category's ledger (categoryHistory) both use it.
 */
function historySplit(all, older, by, order) {
  const split = {};
  let amt = all;
  for (const [id, x] of Object.entries(older || EMPTY)) { split[id] = (split[id] || 0) + x; amt -= x; }
  const ids = [...Object.keys(order).filter(id => id in by), ...Object.keys(by).filter(id => !(id in order))];
  const tot = ids.reduce((s, id) => s + by[id], 0);
  if (!tot || amt <= 0) return split;
  let rest = amt;
  ids.forEach((id, i) => { const share = i === ids.length - 1 ? rest : Math.round(amt * by[id] / tot); split[id] = (split[id] || 0) + share; rest -= share; });
  return split;
}
// Budget cards in the order of their first transaction in the data: the order the ledger divides a roll
// with no record in (deriveRollSplit's for any page from the cards' first transactions on).
const orderMemo = new WeakMap();
function cardOrder(data) {
  let o = orderMemo.get(data.txs);
  if (!o || o.accounts !== data.accounts) {
    const cards = new Set(data.accounts.filter(a => a.type === 'credit' && a.on_budget).map(a => a.id));
    o = { accounts: data.accounts, order: {} };
    for (const t of data.txs) if (cards.has(t.account_id)) o.order[t.account_id] = 1;
    orderMemo.set(data.txs, o);
  }
  return o.order;
}
export function deriveRollSplit(data, view, rolled) {
  const payoff = data.prefs?.payoff_category_id;
  const cards = new Set(data.accounts.filter(a => a.type === 'credit' && a.on_budget).map(a => a.id));
  const order = {}, inMonth = {};
  for (const t of data.txs) {
    if (!cards.has(t.account_id)) continue;
    const m = t.date.slice(0, 7);
    if (m <= view) order[t.account_id] = 1;
    if (t.transfer_id || t.amount >= 0 || !t.category_id || t.category_id === payoff || !rolled[m]?.[t.category_id]) continue;
    const by = ((inMonth[m] ||= {})[t.category_id] ||= {});
    by[t.account_id] = (by[t.account_id] || 0) - t.amount;
  }
  const out = {};
  for (const [m, moved] of Object.entries(rolled)) for (const [cid, all] of Object.entries(moved)) {
    const older = all > 0 ? rollOlderOf(data, m, cid) : null;
    (out[m] ||= {})[cid] = historySplit(all, older && Object.fromEntries(Object.entries(older).filter(([id]) => cards.has(id))), inMonth[m]?.[cid] || {}, order);
  }
  return out;
}
const splitMemo = new WeakMap();
/**
 * Each card's share of every roll recorded through `month`: { rollMonth: { categoryId: { cardId:
 * cents } } }. The one place that answers it (payoffHeld, and through it monthView and coverageAll):
 * a category's own record in 'rolledby:<rollMonth>' when it has one that fits what rolled
 * (rollRecordFits), so editing a past month can't move rolled debt from one card to another; for a
 * roll with no record (made by an older version, not yet filled in by backfillRollSplits) or one that
 * doesn't fit, deriveRollSplit as before. Only categories 'rolled:<rollMonth>' has are read: a record
 * left behind by a roll undone since counts for nothing. Card shares only: the record's '=' (the
 * total it was written for) is checked here and never handed on. A record may name a card that's gone
 * or off budget now: readers skip ids they don't know. Cached per data and month; read-only.
 */
export function rollSplits(data, month) {
  const prefs = data.prefs || EMPTY;
  const memo = dataMemo(splitMemo, [data.txs, data.months || NONE, data.accounts, prefs]);
  let out = memo.get(month);
  if (out) return out;
  out = {};
  const derive = {};
  for (const [k, val] of Object.entries(prefs)) {
    if (!k.startsWith('rolled:') || k.slice(7) > month) continue;
    const m = k.slice(7), moved = jsonObj(val);
    if (!moved) continue;
    const rec = jsonObj(prefs[rollByKey(m)]);
    for (const [cid, all] of Object.entries(moved)) {
      const split = rec?.[cid];
      if (rollRecordFits(split, all)) (out[m] ||= {})[cid] = rollShares(split); else (derive[m] ||= {})[cid] = all;
    }
  }
  if (Object.keys(derive).length) for (const [m, byCat] of Object.entries(deriveRollSplit(data, month, derive))) Object.assign((out[m] ||= {}), byCat);
  memo.set(month, out);
  return out;
}

/** overspendLedger without the pieces: { card, cash, byCard, byAcct }. */
export function overspendByAccount(data, month, catId, available) {
  const { card, cash, byCard, byAcct } = overspendLedger(data, month, catId, available);
  return { card, cash, byCard, byAcct };
}

/**
 * overspendLedger with each card's part split by whether that card still owes it. The ledger labels a
 * purchase by the account it was made on; but a card purchase the card has been paid for since is no
 * card debt any more: the cash has left the bank. So each card's part is split by what that card still
 * owes of the category's purchases through `month` (payoffHeld's byCat: payments pay a card's purchases
 * oldest first). What it still owes stays the card part (card, byCard, pieces with card: true): it can
 * wait on the card, and rolls at month end. The rest, as far as the card was paid for purchases in this
 * category (paidByCat; anything else is the ledger and the walk placing a roll on different cards, and
 * stays card debt as it was), counts as cash (in cash; its pieces,
 * oldest first, become { card: false, paid: true } and keep their acct) and is listed in paid: { acctId:
 * cents }, paidTotal its sum: it's covered now like any cash overspending and never rolls. With nothing
 * paid there's no paid or paidTotal: the ledger exactly as overspendLedger gives it. byAcct is left as
 * spent (where the purchases were made). card + cash is still -available.
 * This is the one place that split is made: the status tiles, the Cover sheet, the category sheet and
 * the month-end roll (rollMoves, features.js) all read it here, so they can't disagree (coverageAll
 * makes the same cut per card, from the same walk, for what a card shows as overspent). The payoff
 * category itself is never split (it holds card debt). Nothing here feeds Ready to Assign or any
 * Available.
 */
export function overspendSplit(data, month, catId, available) {
  const out = overspendLedger(data, month, catId, available);
  if (!out.card || catId === (data.prefs?.payoff_category_id || null)) return out;
  const walk = payoffHeld(data, month).byCard;
  for (const [id, on] of Object.entries(out.byCard)) {
    const w = walk[id];
    if (!w) continue;
    let gone = Math.min(on - Math.min(on, w.byCat[catId] || 0), w.paidByCat[catId] || 0);
    if (!(gone > 0)) continue;
    (out.paid ||= {})[id] = gone; out.paidTotal = (out.paidTotal || 0) + gone; out.card -= gone; out.cash += gone;
    if (on > gone) out.byCard[id] = on - gone; else delete out.byCard[id];
    const pieces = [];
    for (const p of out.pieces) {
      if (!gone || !p.card || p.acct !== id) { pieces.push(p); continue; }
      const u = Math.min(gone, p.amount);
      gone -= u;
      pieces.push({ ...p, amount: u, card: false, paid: true });
      if (p.amount > u) pieces.push({ ...p, amount: p.amount - u });
    }
    out.pieces = pieces;
  }
  return out;
}

// --- credit card coverage ----------------------------------------------------
/**
 * How much of a card's debt is already backed by money sitting in categories.
 * Debt is uncovered when it came from (a) uncategorized outflows on the card
 * (starting balance, forgotten category) or (b) spending in a category that is
 * now overspent (the category didn't have the money when you swiped).
 * ready_to_pay = debt - uncovered. Paying that amount leaves the budget whole.
 */
export function cardCoverage(acct, data, month) {
  return coverageAll(data, month)[acct.id] || { debt: 0, uncovered: 0, ready: 0, uncategorized: 0, overspent: 0, rolled: 0 };
}

const coverMemo = new WeakMap();
/**
 * Coverage for every credit card. Debt is uncovered when it came from (a) uncategorized outflows,
 * (b) the card's share of spending in categories now overspent, or (c) the payoff category's
 * shortfall: card overspending rolled there at month end (and starting balances put there), counted
 * on the card it came from and paid off in debt plan order (see below). Each card: { debt, uncovered,
 * ready, uncategorized, overspent, rolled, fromPayoff, back? }; back, when there is some, is the part of
 * `rolled` that isn't rolled debt but card balance that was set aside and taken back to Ready to Assign:
 * one amount for all cards, counted on the cards whose purchases with money set aside are the oldest (takenBackByDate;
 * only the split between cards depends on that, no total). Cached per data and month
 * like monthView (Accounts asks once per card); treat it as read-only.
 */
export function coverageAll(data, month) {
  const memo = dataMemo(coverMemo, [data.txs, data.months, data.accounts, data.categories, data.groups, data.prefs]);
  let c = memo.get(month);
  if (!c) memo.set(month, c = computeCoverage(data, month));
  return c;
}
const asOfMemo = new WeakMap();
/**
 * coverageAll as it stood at the end of `month`: the same sums over the budget with everything after
 * that month left out (transactions dated after its last day, and what is assigned in later months).
 * coverageAll(data, month) itself reads a card's whole balance, so in an earlier month it counts
 * purchases and payments made since; this is for a statement about the month's end (the Bank check of
 * an earlier month). What that leaves in and out:
 *  - a card's debt is its balance at the month's end: a payment dated later has not been made yet, a
 *    purchase dated later is not owed yet;
 *  - money put into, or taken back out of, the payoff category in a later month is not counted (a
 *    take-back is an assignment in the month it was made in);
 *  - a roll counts with the month it rolled ('rolled:M' and its assignments are in M, whenever the roll
 *    was run), and a cover counts in the month it was written in, as that month's page shows them: later
 *    months' rolls and covers are not read for `month` by anything here.
 * With nothing after `month` it is coverageAll(data, month), the same object. Cached; read-only.
 */
export function coverageAsOf(data, month) {
  const memo = dataMemo(asOfMemo, [data.txs, data.months, data.accounts, data.categories, data.groups, data.prefs]);
  let c = memo.get(month);
  if (!c) {
    const txs = data.txs.filter(t => t.date.slice(0, 7) <= month), months = data.months.filter(b => b.month <= month);
    memo.set(month, c = coverageAll(txs.length === data.txs.length && months.length === data.months.length ? data : { ...data, txs, months }, month));
  }
  return c;
}
function computeCoverage(data, month) {
  const v = monthView(data, month);
  const availByCat = {};
  for (const g of v.groups) for (const r of g.rows) availByCat[r.id] = r.available;
  const payoff = data.prefs?.payoff_category_id || null;
  // (b) The card share of each overspent category, per account (overspendByAccount). Card spending
  // already rolled into the payoff category (household_prefs 'rolled:YYYY-MM') is left out there: it's
  // counted in (c), not again in (b).
  const splits = [];
  for (const [cid, avail] of Object.entries(availByCat)) if (avail < 0 && cid !== payoff) splits.push({ cid, ...overspendByAccount(data, month, cid, avail) });
  // Each overspent category's ledger pieces (which month's purchases, on which account), for takenBackByDate.
  const ledger = cid => overspendLedger(data, month, cid, availByCat[cid]).pieces;
  // What each card still owes in category purchases and in the payoff category, counted in date order.
  const ph = payoffHeld(data, month), held = ph.byCard;
  const out = {};
  for (const acct of data.accounts.filter(a => a.type === 'credit')) {
    const txs = data.txs.filter(t => t.account_id === acct.id);
    const debt = Math.max(0, -txs.reduce((s, t) => s + safeCents(t.amount), 0));
    if (debt === 0) { out[acct.id] = { debt: 0, uncovered: 0, ready: 0, uncategorized: 0, overspent: 0, rolled: 0 }; continue; }
    // paid: payments to the card dated in `month` (paymentsToFund counts the same ones): what they have
    // met of its minimum isn't reserved again in (c).
    let uncategorized = 0, paid = 0;
    for (const t of txs) {
      if (!t.transfer_id && !t.category_id && t.amount < 0) uncategorized += -t.amount;
      if (t.transfer_id && t.amount > 0 && !t.deleted && t.date.slice(0, 7) === month) paid += t.amount;
    }
    // A budget card: only what it still owes of its uncategorized purchases, and of each overspent
    // category's purchases, counts (payments pay a card's purchases oldest first, whether their
    // categories had the money or not: payoffHeld; overspendSplit makes the same cut for the screens). So a
    // purchase already paid doesn't squeeze out the debt held in the payoff category, or a later
    // purchase its category paid for. This limits what's SHOWN on the card only: the category stays
    // overspent in the budget until it's covered (as cash: the paid part), and nothing here feeds
    // Ready to Assign.
    const w = held[acct.id];
    if (w) uncategorized = Math.min(uncategorized, w.uncat);
    let overspent = 0;
    for (const s of splits) overspent += w ? Math.min(s.byAcct[acct.id] || 0, w.byCat[s.cid] || 0) : s.byAcct[acct.id] || 0;
    const base = Math.min(debt, uncategorized + overspent);
    out[acct.id] = { debt, base, uncategorized, overspent, rolled: 0, onBudget: !!acct.on_budget, paid };
  }
  // (c) The payoff category's debt: card overspending rolled there, plus card purchases categorized to
  // it (starting balances), each counted on the card it was on. Money assigned to the payoff category
  // pays them off in your debt plan's order (minimums first, then snowball or avalanche), or, with
  // that switched off, in proportion to what came from each card. A minimum counts as far as it's still
  // to pay in `month`: a card paid at least its minimum this month has none reserved, and takes its turn
  // with the rest (so no other card waits behind a minimum that's been paid). Only which card shows the
  // money changes with that, never how much is set aside in all.
  const deficit = payoff && (availByCat[payoff] ?? 0) < 0 ? -availByCat[payoff] : 0;
  const cards = Object.entries(out).filter(([, c]) => c.onBudget && c.debt > c.base);
  // The category shows what's still held (payments already taken off), so what's assigned to it,
  // up to what the cards still owe there, is money set aside for the next payment.
  for (const [id, c] of cards) c.owed = Math.min(held[id]?.held || 0, c.debt - c.base);
  const totalOwed = cards.reduce((s, [, c]) => s + c.owed, 0);
  if (totalOwed > 0) {
    let funded = Math.max(0, totalOwed - deficit);
    const fund = {};
    if (data.prefs?.roll_fund_by_plan !== '0') {
      const plan = Object.fromEntries(debtList(data).map(d => [d.id, d]));
      const strategy = data.prefs?.['debt:strategy'] || 'snowball';
      const list = cards.map(([id, c]) => ({ id, c, d: plan[id] || { balance: c.debt, apr: 0, min: 0, excluded: false } }));
      list.sort((a, b) => (a.d.excluded - b.d.excluded) || (strategy === 'avalanche' ? b.d.apr - a.d.apr || a.d.balance - b.d.balance : a.d.balance - b.d.balance || b.d.apr - a.d.apr));
      for (const x of list) { const p = Math.min(funded, x.d.excluded ? 0 : Math.max(0, x.d.min - x.c.paid), x.c.owed); fund[x.id] = p; funded -= p; }
      for (const x of list) { const p = Math.min(funded, x.c.owed - fund[x.id]); fund[x.id] += p; funded -= p; }
    } else {
      // Your own order (Budget rules › Credit card overspending): the first card gets it all until it's
      // covered, then the next. Cards you haven't placed come after, biggest debt first.
      let pick = []; try { pick = JSON.parse(data.prefs?.roll_fund_order || '[]'); } catch {}
      const rank = id => { const i = pick.indexOf(id); return i < 0 ? 1e9 : i; };
      const list = [...cards].sort(([a, x], [b, y]) => rank(a) - rank(b) || y.owed - x.owed);
      for (const [id, c] of list) { const p = Math.min(funded, c.owed); fund[id] = p; funded -= p; }
    }
    for (const [id, c] of cards) { c.rolled = c.owed - (fund[id] || 0); c.fromPayoff = fund[id] || 0; }
    // Card balance taken back (payoffHeld's takenBack: the payoff category assigned below what was put
    // in, beyond the debt held there): no longer set aside, so it comes off the cards' Ready to pay, as
    // far as they have any beyond the held debt. By purchase date, over all the cards at once: the
    // oldest purchases that still have money set aside give it up first, the newest keep theirs, and a
    // card's payments count against its newest (takenBackByDate). `back` names that part of `rolled`
    // (Accounts says "taken back" for it, "rolled"
    // for the rest).
    const back = Math.min(ph.takenBack, Math.max(0, deficit - totalOwed));
    if (back > 0) {
      const gave = takenBackByDate(ph, cards, splits, ledger, back, c => c.debt - c.base - c.owed);
      for (const [id, c] of cards) { const x = gave[id] || 0; if (x > 0) { c.rolled += x; c.back = x; } }
    }
  } else {
    // Older data with no record of where the debt came from: split by what each card can still take.
    const room = cards.reduce((s, [, c]) => s + c.debt - c.base, 0);
    let left = Math.min(deficit, room);
    cards.forEach(([, c], i) => {
      const share = i === cards.length - 1 ? left : Math.min(left, Math.round(deficit * (c.debt - c.base) / room));
      c.rolled = Math.min(share, c.debt - c.base); left -= c.rolled;
      c.fromPayoff = 0;
    });
    // No card has debt held in the payoff category, so what the cards show of its shortfall is, as far as
    // takenBack goes, card balance that was set aside and taken back (the plain case: Take back of money
    // the purchases' categories paid for); only what's beyond it is some other shortfall of the category.
    // That part goes by purchase date, as above: the oldest purchases that still have money set aside
    // give it up first (takenBackByDate). The other shortfall is shared as before, in proportion to what
    // each card can take, and counted on each card's oldest purchases, so the take-back comes off the
    // next oldest. Both together are what the cards showed before (`shown`): only the split between
    // cards differs. Where the category is short by no more than the take-back (no other shortfall:
    // `other` is 0), `back` is exactly what putting the taken-back money back gives each card. Where it
    // is short beyond the take-back, `back` is only approximately that: the other shortfall is shared
    // again over the cards once money is put back, so a card can get somewhat less or more than its
    // `back` (seen in testing: a page saying $486.71 where refilling gave the card $479.00).
    const shown = cards.reduce((s, [, c]) => s + c.rolled, 0);
    const back = Math.min(ph.takenBack, shown);
    if (back > 0) {
      const other = shown - back;
      let rest = other;
      cards.forEach(([, c], i) => {
        const share = i === cards.length - 1 ? rest : Math.min(rest, Math.round(other * (c.debt - c.base) / room));
        c.rolled = Math.min(share, c.debt - c.base); rest -= c.rolled;
      });
      // A cent the rounding left over: to the first card that can still take it.
      for (const [, c] of cards) { if (!(rest > 0)) break; const x = Math.min(rest, c.debt - c.base - c.rolled); c.rolled += x; rest -= x; }
      const gave = takenBackByDate(ph, cards, splits, ledger, back, c => c.debt - c.base - c.rolled);
      for (const [id, c] of cards) { const x = gave[id] || 0; if (x > 0) { c.rolled += x; c.back = x; } }
    }
  }
  for (const c of Object.values(out)) {
    if (c.base === undefined) continue;
    c.uncovered = Math.min(c.debt, c.base + c.rolled);
    c.ready = c.debt - c.uncovered;
    delete c.base; delete c.onBudget; delete c.owed; delete c.paid;
  }
  return out;
}

/**
 * Which cards' purchases gave up `amount` of money taken back to Ready to Assign: { cardId: cents }.
 * The take-back is one amount for all cards (payoffHeld's takenBack). It comes off by purchase date, over
 * all the cards at once: the oldest purchases that still have money set aside give it up first, and the
 * newest keep theirs. So what a category pays for after a take-back stays Ready to pay on the card that
 * purchase was on.
 * Which of a card's purchases still have money: for this (and only this: every category figure keeps the
 * walk's oldest-first attribution) a card's payments count against its NEWEST purchases first, among those
 * dated on or before the payment (computePayoffHeld's `sh`, which see: the walk once more, with what each
 * overspent category left unpaid on each card, by the category's ledger, kept out). So the money a card
 * still shows, its newest purchases', is what a payment to it uses up: paying a card what it shows leaves
 * the purchases that gave up as they were, and no other card's figure moves. (A payment dated before
 * some of the card's purchases can't use those; one of more than the card shows uses purchases that
 * gave up, and the take-back then comes off the next oldest, on whichever card.)
 * Together a card's pieces come to room(c), the card's Ready to pay before any take-back, the same figure
 * coverageAll works with: where they come to more (a later payment that went on to held debt, a roll
 * record that doesn't fit the purchases), the oldest are left out; should they come to less, the
 * difference has no purchase date and gives up last.
 * Order: by date, then by when it was entered (created_at, as the walk orders a day's transactions), then
 * by card id, so two cards' purchases entered at the same moment always come out the same way, whatever
 * order the rows arrived in. Nothing here reads today's date.
 */
/** What piece i of a card (takenBackByDate's h) still has to give up. */
const pieceLeft = (h, i) => (i < h.len ? h.left[i] : h.last);
function takenBackByDate(ph, cards, splits, ledger, amount, room) {
  const src = openMemo.get(ph), out = {}, heads = [];
  if (!src) return out;
  // What each overspent category's ledger leaves unpaid on each card, and in which months' purchases.
  const over = new Map(), pieces = new Map();
  for (const [id] of cards) for (const s of splits) {
    if (!(s.byAcct[id] > 0)) continue;
    let lp = pieces.get(s.cid);
    if (!lp) pieces.set(s.cid, lp = ledger(s.cid));
    let arr = over.get(id); if (!arr) over.set(id, arr = []);
    arr.push({ cid: s.cid, amount: s.byAcct[id], lp: lp.filter(x => x.card && x.acct === id) });
  }
  // The same walk with payments counted against each card's newest purchases (computePayoffHeld's `sh`).
  const open = computePayoffHeld(src.data, src.month, { over });
  for (const [id, c] of cards) {
    const cap = room(c);
    if (!(cap > 0)) continue;
    // op: the card's pieces (their transactions), oldest first; left: what each still has to give up (a
    // copy where it has to change: the lists are kept); at `len`, the part with no date (last).
    const o = open.get(id), op = o ? o.ts : NONE, len = op.length;
    let left = o ? o.left : NONE, sum = o ? o.sum : 0;
    if (sum > cap) left = left.slice();
    const h = { id, op, left, len, last: 0, i: 0, d: null, a: 0 };
    for (let i = 0; i < len && sum > cap; i++) { const u = Math.min(sum - cap, left[i]); if (u > 0) { left[i] -= u; sum -= u; } }
    h.last = Math.max(0, cap - sum);
    heads.push(h);
  }
  // The oldest piece over all the cards, one at a time, until the amount is placed (each card's are in order
  // already). h.d, h.a: the date and entry time of the card's oldest piece that still has something to give.
  const next = h => {
    while (h.i <= h.len && !(pieceLeft(h, h.i) > 0)) h.i++;
    if (h.i > h.len) { h.d = null; return; }
    if (h.i === h.len) { h.d = '\uffff'; h.a = 0; return; }
    const t = h.op[h.i];
    h.d = t.date; h.a = t.created_at || 0;
  };
  for (const h of heads) next(h);
  let rest = amount;
  while (rest > 0) {
    let best = null;
    for (const h of heads) if (h.d !== null && (!best || h.d < best.d || (h.d === best.d && (h.a < best.a || (h.a === best.a && h.id < best.id))))) best = h;
    if (!best) break;
    const u = Math.min(rest, pieceLeft(best, best.i));
    out[best.id] = (out[best.id] || 0) + u; rest -= u; best.i++;
    next(best);
  }
  return out;
}

// --- goals -----------------------------------------------------------------
/**
 * How much this category still needs to be assigned this month to stay on its goal.
 * c needs target, available and assigned (this month), as monthView rows have.
 * - Monthly target: funded once this month's assignment reaches the target, or the category
 *   already holds that much (carried over). Spending what you assigned doesn't make it "need" more.
 * - Save by a date: this month's share of what was still missing at the start of the month,
 *   less what's been assigned this month.
 */
export function goalNeed(c, month) {
  if (!c.target) return 0;
  const assigned = Math.max(0, c.assigned || 0);
  if (c.goal_type === 'by_date' && c.goal_date) {
    const target = c.goal_date.slice(0, 7);
    if (month > target || c.available >= c.target) return 0;
    const [y1, m1] = month.split('-').map(Number), [y2, m2] = target.split('-').map(Number);
    const monthsLeft = (y2 - y1) * 12 + (m2 - m1) + 1;           // including this month
    const missingAtStart = Math.max(0, c.target - (c.available - assigned));
    return Math.max(0, Math.ceil(missingAtStart / monthsLeft) - assigned);
  }
  return Math.max(0, c.target - Math.max(assigned, c.available));
}
/** Share of the goal covered, 0..1 (for progress bars). */
export function goalProgress(c, month) {
  if (!c.target) return 0;
  const need = goalNeed(c, month);
  if (c.goal_type === 'by_date') return Math.max(0, Math.min(1, c.available / c.target));
  return Math.max(0, Math.min(1, 1 - need / c.target));
}
export const monthsUntil = (month, dateIso) => { const [y1, m1] = month.split('-').map(Number), [y2, m2] = dateIso.slice(0, 7).split('-').map(Number); return (y2 - y1) * 12 + (m2 - m1); };

// --- quick-add helpers -----------------------------------------------------
/** For each payee: the category used most often with it, and the last amount. */
export function payeeMemory(txs) {
  const m = {};
  for (const t of txs) {
    if (!t.payee || t.transfer_id) continue;
    const k = t.payee.trim().toLowerCase();
    const e = m[k] || (m[k] = { payee: t.payee, cats: {}, last: 0, lastDate: '' });
    if (t.category_id) e.cats[t.category_id] = (e.cats[t.category_id] || 0) + 1;
    if (t.date >= e.lastDate) { e.lastDate = t.date; e.last = t.amount; }
  }
  for (const e of Object.values(m)) {
    e.category_id = Object.entries(e.cats).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
  }
  return m;
}
/** Category ids ordered by how often they were used in the last ~90 days. */
export function frequentCategories(txs, n = 6) {
  const cutoff = addDays(today(), -90);
  const c = {};
  for (const t of txs) if (t.category_id && t.date >= cutoff) c[t.category_id] = (c[t.category_id] || 0) + 1;
  return Object.entries(c).sort((a, b) => b[1] - a[1]).slice(0, n).map(([id]) => id);
}
export const addDays = (iso, n) => { const d = new Date(iso + 'T00:00:00'); d.setDate(d.getDate() + n); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
export const dayLabel = iso => {
  const t = today();
  if (iso === t) return 'Today';
  if (iso === addDays(t, -1)) return 'Yesterday';
  return new Date(iso + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
};

// --- money formatting ----------------------------------------------------
export const fmt = c => (c < 0 ? '-' : '') + '$' + (Math.abs(c) / 100).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/**
 * What was typed in a money box, in cents: 0 for an empty box, null for anything that isn't an amount
 * ("-", ".", "-.", "--5", a number too big to count exactly). Boxes that change saved money use this
 * and leave things as they were on null.
 */
export const readMoney = s => {
  const t = String(s ?? '').replace(/[^0-9.-]/g, '');
  if (!t) return 0;
  const n = Math.round(parseFloat(t) * 100);
  return Number.isSafeInteger(n) ? (n || 0) : null;   // (n || 0): never -0
};
/**
 * What was typed in a percent box (an interest rate), as a number: 0 for an empty box, null for
 * anything that isn't a rate of 0 or more ("-5", "--5", "-", ".", "1.2.3", "abc", "n/a"). Like readMoney, the box
 * keeps what it had on null.
 */
export const readRate = s => {
  if (!String(s ?? '').trim()) return 0;                 // a blank box
  const t = String(s).replace(/[^0-9.-]/g, '');
  if (!t) return null;                                    // letters only ("abc", "n/a"): not a rate
  if (!/^(\d+\.?\d*|\.\d+)$/.test(t)) return null;   // a minus sign anywhere: a negative rate, refused
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};
/** readMoney, with anything that isn't an amount as 0. Never NaN. */
export const parseMoney = s => readMoney(s) ?? 0;
/** A stored amount, or 0 if it isn't a number (a bad value saved by an older version counts as $0, that row only). */
export const safeCents = x => (Number.isFinite(x) ? x : 0);

/** When a transaction was entered (ms): its entry time, or for old rows their last change. */
export const stamp = t => t.created_at || t.updated_at || 0;
/** Newest first: by date, then by entry time within a day. */
export const newestFirst = (a, b) => b.date.localeCompare(a.date) || stamp(b) - stamp(a);
/** "Nov 7, 8:42 PM": when a transaction was entered. */
export const stampLabel = t => new Date(stamp(t)).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

// --- debts (cards and loans) ----------------------------------------------------
/** Cards and loans you owe on, with APR and minimum (entered in the debt planner, or estimated). */
export function debtList(data) {
  const bal = {};
  for (const t of data.txs) bal[t.account_id] = (bal[t.account_id] || 0) + safeCents(t.amount);
  let out_ = new Set(); try { out_ = new Set(JSON.parse(data.prefs?.['debt:exclude'] || '[]')); } catch {}
  return data.accounts.filter(a => !a.closed && (a.type === 'credit' || a.type === 'loan') && (bal[a.id] || 0) < 0).map(a => {
    const owed = -bal[a.id];
    let saved = {}; try { saved = JSON.parse(data.prefs?.['debt:' + a.id] || '{}'); } catch {}
    const apr = saved.apr ?? (a.type === 'credit' ? 21 : 6);
    // Typical minimums when none entered: cards ~1% + interest (at least $25); loans paid off in 5 years.
    const r = apr / 1200;
    const est = a.type === 'credit' ? Math.max(2500, Math.round(owed * 0.01 + owed * r)) : Math.round(r ? owed * r / (1 - Math.pow(1 + r, -60)) : owed / 60);
    return { id: a.id, name: a.name, type: a.type, balance: owed, apr, min: Math.min(owed, saved.min ?? est), aprSet: saved.apr != null, minSet: saved.min != null, excluded: out_.has(a.id) };
  });
}

