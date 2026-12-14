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

  // The payoff category holds card debt (rolled overspending, starting balances). Paying a card down
  // beyond its Ready to pay pays that debt, so the category shows only what's still held, and the
  // payment comes out of Ready to Assign (the cash is gone). See payoffHeld.
  const payoffRow = prefs?.payoff_category_id ? rows.find(r => r.id === prefs.payoff_category_id) : null;
  let paidDown = 0;
  if (payoffRow) {
    const availByCat = Object.fromEntries(rows.map(r => [r.id, r.available]));
    paidDown = payoffHeld({ accounts, txs, prefs, months }, month, availByCat).paidDown;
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
/**
 * Per on-budget credit card, through `month`: what went into the payoff category from it (purchases
 * categorized there, such as starting balances, plus its share of overspending rolled there) and how
 * much of that it still owes. A payment first uses the card's Ready to pay (purchases its categories
 * paid for), then pays this debt; it never pays down debt from overspent categories or uncategorized
 * purchases first. availByCat: each category's available this month, before this adjustment.
 * { byCard: { id: { putIn, held } }, paidDown }
 */
export function payoffHeld({ accounts, txs, prefs, months = [] }, month, availByCat) {
  const payoff = prefs?.payoff_category_id;
  const out = { byCard: {}, paidDown: 0 };
  if (!payoff) return out;
  const cards = new Set(accounts.filter(a => a.type === 'credit' && a.on_budget).map(a => a.id));
  if (!cards.size) return out;
  const rolled = {};
  for (const [k, val] of Object.entries(prefs || {})) {
    if (!k.startsWith('rolled:') || k.slice(7) > month) continue;
    try { rolled[k.slice(7)] = JSON.parse(val); } catch {}
  }
  // One pass in date order per card. Debt from categories (purchases they paid for, overspending,
  // uncategorized) and debt held in the payoff category are tracked apart; a payment or refund pays
  // the category debt that exists at that moment first, then the held debt. So a payment made before
  // later purchases pays the held debt, and those purchases stay Ready to pay.
  const byCard = {};
  for (const t of txs) if (cards.has(t.account_id) && t.date.slice(0, 7) <= month) (byCard[t.account_id] ||= []).push(t);
  const bal = {}, uncat = {};
  for (const [id, list] of Object.entries(byCard)) for (const t of list) {
    bal[id] = (bal[id] || 0) + safeCents(t.amount);
    if (!t.transfer_id && t.amount < 0 && !t.category_id) uncat[id] = (uncat[id] || 0) - t.amount;
  }
  // Rolled overspending lands on each card at the end of its month: each card's share as the roll
  // recorded it ('rolledby:M'), or worked out from history for a roll with no record (rollSplits).
  const rollAt = {};
  for (const [m, byCat] of Object.entries(rollSplits({ accounts, txs, prefs, months }, month))) for (const split of Object.values(byCat)) {
    for (const [id, x] of Object.entries(split)) if (cards.has(id) && Number.isFinite(x)) ((rollAt[id] ||= {})[m] = (rollAt[id][m] || 0) + x);
  }
  // Each overspent category's card share, per card (rolled amounts are already left out).
  const splits = [];
  for (const [cid, a] of Object.entries(availByCat)) if (a < 0 && cid !== payoff) splits.push(overspendByAccount({ accounts, txs, prefs, months }, month, cid, a));
  const paidIn = {};   // payoff-held debt paid down, by the month of the payment
  for (const id of cards) {
    const list = (byCard[id] || []).slice().sort((a, b) => a.date.localeCompare(b.date) || (a.created_at || 0) - (b.created_at || 0));
    const ends = Object.keys(rollAt[id] || {}).sort();
    let held = 0, other = 0, put = 0, e = 0;
    // A roll turns category debt into held debt. What payments made before it had already paid of that
    // category debt isn't owed any more: only the part still owed becomes held, and the rest counts as
    // held debt paid down in the roll's month (the month it came into the payoff category).
    const roll = upTo => { while (e < ends.length && ends[e] < upTo) {
      const m = ends[e++], a = rollAt[id][m], h = a > 0 ? Math.min(a, other) : a;
      held += h; other = Math.max(0, other - h); put += a;
      if (a > h) paidIn[m] = (paidIn[m] || 0) + a - h;
    } };
    for (const t of list) {
      roll(t.date.slice(0, 7));
      if (t.amount < 0) {
        if (t.category_id === payoff && !t.transfer_id) { held -= t.amount; put -= t.amount; } else other -= t.amount;
      } else {
        const toOther = Math.min(t.amount, Math.max(0, other));
        other -= toOther;
        const was = held; held = Math.max(0, held - (t.amount - toOther));
        if (was > held) { const m = t.date.slice(0, 7); paidIn[m] = (paidIn[m] || 0) + was - held; }
      }
    }
    roll('9999-99');
    const debt = Math.max(0, -(bal[id] || 0));
    let over = 0;
    for (const s of splits) over += s.byCard[id] || 0;
    const base = Math.min(debt, (uncat[id] || 0) + over);
    const capped = Math.min(held, Math.max(0, debt - base));
    if (held > capped) paidIn[month] = (paidIn[month] || 0) + held - capped;
    held = capped;
    out.byCard[id] = { putIn: put, held };
  }
  // Money assigned to the payoff category is set aside for these payments: a payment uses it up first
  // (what's been assigned that month or before and not used yet), and only what's beyond it comes out
  // of Ready to Assign. paidDown = that part. (Assigned in the payoff category = what you put in plus
  // what was rolled there, since a roll is recorded as a negative assignment.)
  const fundIn = {};
  for (const b of months) if (b.category_id === payoff && !b.deleted && b.month <= month) fundIn[b.month] = (fundIn[b.month] || 0) + safeCents(b.assigned);
  for (const [m, moved] of Object.entries(rolled)) for (const amt of Object.values(moved)) fundIn[m] = (fundIn[m] || 0) + amt;
  let bank = 0;
  for (const m of [...new Set([...Object.keys(fundIn), ...Object.keys(paidIn)])].sort()) {
    bank = Math.max(0, bank + (fundIn[m] || 0));
    const p = paidIn[m] || 0, used = Math.min(p, bank);
    bank -= used;
    out.paidDown += p - used;
  }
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
    idx = { rolled: new Map(), partCovers: new Map() };
    const add = (map, cid, m, x) => { let c = map.get(cid); if (!c) map.set(cid, c = new Map()); c.set(m, x(c.get(m))); };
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
 *  4. The roll ('rolled:M') pays card debt only, newest first; anything over pays cash, then surplus.
 *  5. What's left carries into M+1, as available carries negatives.
 * By construction surplus - debt equals monthView's available at the end of every month.
 */
function categoryHistory(data, catId) {
  const prefs = data.prefs || EMPTY;
  const memo = memoFor(data.txs, data.months || NONE, prefs, data.accounts);
  let h = memo.get(catId);
  if (h) return h;
  const isCard = new Map(data.accounts.map(a => [a.id, a.type === 'credit' && !!a.on_budget]));
  const txs = txsByCat(data.txs).get(catId) || [];
  const asg = assignedByCat(data.months || NONE).get(catId) || new Map();
  const { rolled, partCovers } = ledgerPrefs(prefs);
  const rolls = rolled.get(catId) || new Map(), cc = partCovers.get(catId) || new Map();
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
    // What the roll took from card debt carried from before M, per card (payoffHeld: such debt was left
    // unrolled, as Settings' "Not now" leaves it, and isn't among M's purchases).
    const older = () => { const o = {}; for (const p of card) if (p.month < m) o[p.acct] = (o[p.acct] || 0) + p.amt; return o; };
    const olderBefore = roll ? older() : null;
    left += pay(cash, pay(card, roll, true));
    let rollOlder = null;
    if (olderBefore) { const now = older(); for (const [a, x] of Object.entries(olderBefore)) if (x > (now[a] || 0)) (rollOlder ||= {})[a] = x - (now[a] || 0); }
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
/** A category's card shares from 'rolledby:<month>', without the total they were written for: { cardAccountId: cents }. */
export const rollShares = split => { const { [ROLL_OF]: _of, ...by } = split || {}; return by; };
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
    const split = ((out[m] ||= {})[cid] = {});
    const older = all > 0 ? rollOlderOf(data, m, cid) : null;
    let amt = all;
    for (const [id, x] of Object.entries(older || {})) if (cards.has(id)) { split[id] = (split[id] || 0) + x; amt -= x; }
    const by = inMonth[m]?.[cid] || {};
    const ids = [...Object.keys(order).filter(id => id in by), ...Object.keys(by).filter(id => !(id in order))];
    const tot = ids.reduce((s, id) => s + by[id], 0);
    if (!tot || amt <= 0) continue;
    let rest = amt;
    ids.forEach((id, i) => { const share = i === ids.length - 1 ? rest : Math.round(amt * by[id] / tot); split[id] = (split[id] || 0) + share; rest -= share; });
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
 * on the card it came from and paid off in debt plan order (see below). Cached per data and month
 * like monthView (Accounts asks once per card); treat it as read-only.
 */
export function coverageAll(data, month) {
  const memo = dataMemo(coverMemo, [data.txs, data.months, data.accounts, data.categories, data.groups, data.prefs]);
  let c = memo.get(month);
  if (!c) memo.set(month, c = computeCoverage(data, month));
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
  for (const [cid, avail] of Object.entries(availByCat)) if (avail < 0 && cid !== payoff) splits.push(overspendByAccount(data, month, cid, avail));
  const out = {};
  for (const acct of data.accounts.filter(a => a.type === 'credit')) {
    const txs = data.txs.filter(t => t.account_id === acct.id);
    const debt = Math.max(0, -txs.reduce((s, t) => s + safeCents(t.amount), 0));
    if (debt === 0) { out[acct.id] = { debt: 0, uncovered: 0, ready: 0, uncategorized: 0, overspent: 0, rolled: 0 }; continue; }
    let uncategorized = 0;
    for (const t of txs) if (!t.transfer_id && !t.category_id && t.amount < 0) uncategorized += -t.amount;
    let overspent = 0;
    for (const s of splits) overspent += s.byAcct[acct.id] || 0;
    const base = Math.min(debt, uncategorized + overspent);
    out[acct.id] = { debt, base, uncategorized, overspent, rolled: 0, onBudget: !!acct.on_budget };
  }
  // (c) The payoff category's debt: card overspending rolled there, plus card purchases categorized to
  // it (starting balances), each counted on the card it was on. Money assigned to the payoff category
  // pays them off in your debt plan's order (minimums first, then snowball or avalanche), or, with
  // that switched off, in proportion to what came from each card.
  const deficit = payoff && (availByCat[payoff] ?? 0) < 0 ? -availByCat[payoff] : 0;
  const cards = Object.entries(out).filter(([, c]) => c.onBudget && c.debt > c.base);
  // What each card still owes in the payoff category, counted in date order (payoffHeld).
  const held = payoffHeld(data, month, availByCat).byCard;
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
      for (const x of list) { const p = Math.min(funded, x.d.excluded ? 0 : x.d.min, x.c.owed); fund[x.id] = p; funded -= p; }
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
  } else {
    // Older data with no record of where the debt came from: split by what each card can still take.
    const room = cards.reduce((s, [, c]) => s + c.debt - c.base, 0);
    let left = Math.min(deficit, room);
    cards.forEach(([, c], i) => {
      const share = i === cards.length - 1 ? left : Math.min(left, Math.round(deficit * (c.debt - c.base) / room));
      c.rolled = Math.min(share, c.debt - c.base); left -= c.rolled;
      c.fromPayoff = 0;
    });
  }
  for (const c of Object.values(out)) {
    if (c.base === undefined) continue;
    c.uncovered = Math.min(c.debt, c.base + c.rolled);
    c.ready = c.debt - c.uncovered;
    delete c.base; delete c.onBudget; delete c.owed;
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

