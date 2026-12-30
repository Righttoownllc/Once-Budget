// Helpers for the v0.4.0 features. Pure functions over the loaded data.
import { paydaysBetween, paySchedules } from './paydays.js';
import { monthView, addMonths, addDays, today, ym, HOLD, BORROW, goalNeed, newestFirst, overspendByAccount, overspendLedger, overspendSplit, payoffHeld, dataMemo, coverBands, isPartCover, rollByKey, deriveRollSplit, rollRecordFits, ROLL_OF, ROLL_EXACT } from './budget.js';
import { put, uuid, assign, beginBatch, endBatch, setPref, canChangeAll, db, atomically } from './store.js';
import { fmt, monthLabel, coverageAll, debtList, safeCents } from './budget.js';
import { budgetId } from './platform.js';
/** localStorage key for something that belongs to one budget (account ids, months seen). */
export const perBudget = k => (budgetId() === 'main' ? k : `${k}.${budgetId()}`);

// ---- 5. Money check --------------------------------------------------------
export function moneyCheck(data, month) {
  const v = monthView(data, month);
  const inCats = v.totals.available;
  const held = v.assigned_future;
  const unaccounted = v.cash - inCats - held - v.ready_to_assign;   // always 0 by construction
  // The payoff category's shortfall is card debt to fund, not overspending (see Card payoff below).
  const payoffId = data.prefs?.payoff_category_id || null;
  const overspent = [];
  let payoffDebt = null;
  for (const g of v.groups) for (const r of g.rows) {
    if (r.id === payoffId) { if (r.available < 0) payoffDebt = { cat: r, amount: -r.available }; continue; }
    if (r.available < 0) overspent.push(r);
  }
  const onBudget = new Set(data.accounts.filter(a => a.on_budget).map(a => a.id));
  const isStart = t => t.payee === 'Starting balance';
  // Only on-budget, non-transfer outflows with no category. Starting balances on cards are
  // tracked by the card's own "not covered" figure, not here.
  const uncategorized = data.txs.filter(t => onBudget.has(t.account_id) && !t.transfer_id && !t.category_id && t.amount < 0 && !isStart(t) && t.date.slice(0, 7) <= month)
    .sort(newestFirst);
  const cardDebt = data.accounts.filter(a => a.on_budget && a.type === 'credit' && !a.closed)
    .map(a => ({ a, uncovered: data.txs.filter(t => t.account_id === a.id && !t.transfer_id && !t.category_id && t.amount < 0 && isStart(t)).reduce((s, t) => s + t.amount, 0) }))
    .filter(x => x.uncovered < 0);
  // Possible duplicates: same account, same amount, same day or the next, newest 60 days. Not the two
  // legs of one transfer, and not a pair marked "Not a duplicate" (household_prefs notdup:<id>:<id>).
  const since = addDays(today(), -60);
  const prefs = data.prefs || {};
  const recent = data.txs.filter(t => t.date >= since && !t.deleted && t.payee !== 'Starting balance').sort((a, b) => a.date.localeCompare(b.date));
  const dups = [];
  for (let i = 0; i < recent.length; i++) {
    const a = recent[i], dayAfter = addDays(a.date, 1);
    for (let j = i + 1; j < recent.length; j++) {
      const b = recent[j];
      if (b.date > dayAfter) break;
      if (a.account_id === b.account_id && a.amount === b.amount && !(a.transfer_id && a.transfer_id === b.transfer_id) && !prefs[notDupKey(a.id, b.id)]) dups.push([a, b]);
    }
  }
  // Leftovers that no longer count: a "take from next month" bigger than what it still covers (its
  // overspending was deleted or covered another way). Ignored by the math; listed so it can be cleared.
  const next = addMonths(month, 1);
  const recordedBorrow = -data.months.filter(b => b.category_id === BORROW && b.month === next && !b.deleted).reduce((s, b) => s + b.assigned, 0);
  const staleBorrow = recordedBorrow > v.borrowed_from_next ? { month: next, recorded: recordedBorrow, used: v.borrowed_from_next, extra: recordedBorrow - v.borrowed_from_next } : null;
  return { cash: v.cash, inCats, held, rta: v.ready_to_assign, unaccounted, overspent, payoffDebt, uncategorized, cardDebt, dups, staleBorrow, view: v };
}

/** household_prefs key marking two transactions as "Not a duplicate" (smaller id first). */
export const notDupKey = (a, b) => 'notdup:' + (a < b ? a + ':' + b : b + ':' + a);

// ---- 6. Spending pace ------------------------------------------------------
export function pace(row, month) {
  const t = today();
  if (t.slice(0, 7) !== month) return null;
  const [y, m] = month.split('-').map(Number);
  const daysInMonth = new Date(y, m, 0).getDate();
  const day = Number(t.slice(8, 10));
  const left = daysInMonth - day + 1;
  if (row.available <= 0) return null;
  return { daysLeft: left, perDay: Math.floor(row.available / left) };
}

// ---- 2. Targets ------------------------------------------------------------
/**
 * Assignments needed to bring every category with a target up to it: { id, name, add (what it needs),
 * assigned (its Assigned after: what to write; for the payoff category assignedAfterAdd's, so `add` is
 * what arrives) }. In a month after `now` the payoff category is left out (payoffFundable: with a payment
 * dated in that month, an assignment there can cost this month more than that page shows), so the sum of
 * `add` is what Ready to Assign falls by, this month's too. In a month before `now` it stays in, written as it always was there (its Assigned plus
 * `add`, not assignedAfterAdd's amount): this month's Ready to Assign then never falls by more than `add`.
 */
export function fillToTargets(data, month, now = ym()) {
  const v = monthView(data, month);
  const out = [];
  const payoffId = data.prefs?.payoff_category_id || null;
  for (const g of v.groups) for (const r of g.rows) {
    if (r.id === payoffId && month > now) continue;
    // Card payoff: at least enough to clear the rolled card debt, target or not.
    const need = r.id === payoffId ? Math.max(goalNeed(r, month), -r.available) : goalNeed(r, month);
    if (need > 0) out.push({ id: r.id, name: r.name, add: need, assigned: assignedAfterAdd(data, month, r, need, now) });
  }
  return out;
}
/** Copy last month's assigned amounts into this month (only where this month is 0). */
export function assignLikeLastMonth(data, month) {
  const prev = addMonths(month, -1);
  const out = [];
  const thisMonth = {};
  for (const b of data.months) if (b.month === month) thisMonth[b.category_id] = b.assigned;
  for (const b of data.months) if (b.month === prev && b.assigned && b.category_id !== HOLD && b.category_id !== BORROW && !thisMonth[b.category_id])
    out.push({ id: b.category_id, assigned: b.assigned });
  return out;
}

// ---- 7. Net worth by month -------------------------------------------------
/**
 * The accounts net worth counts: those in it (household_prefs networth:<id> != '0'), and with
 * `all`, also the open ones left out (hiddenFromNetWorth, exactly what the note counts; closed
 * hidden accounts stay out). netWorthSeries and the recaps' starting-balance correction both use
 * this, so the series and what's taken out of it always agree.
 */
export const netWorthAccounts = (data, { all = false } = {}) => new Set(data.accounts.filter(a => inNetWorth(data, a.id) || (all && !a.closed && !a.deleted)).map(a => a.id));
/** Open accounts left out of net worth (the "N accounts hidden from net worth" note). */
export const hiddenFromNetWorth = data => data.accounts.filter(a => !a.closed && !a.deleted && !inNetWorth(data, a.id));

/** Payees that are bookkeeping, not purchases: opening balances and reconcile adjustments (recap purchase stats skip them). */
export const NOT_PURCHASE = new Set(['Starting balance', 'Reconciliation adjustment']);

/**
 * Debt paid down in a period: what went onto every card and loan account (payments in, minus new
 * spending on them), whether or not the account counts in net worth. Debts are negative, so a
 * positive sum means less owed. Opening balances aren't payments; transactions left behind by a
 * deleted account aren't counted; nothing dated after today counts ("so far" means so far).
 * Used by the monthly and year recaps.
 */
export function debtPaidDown(data, inPeriod) {
  const debt = new Set(data.accounts.filter(x => x.type === 'credit' || x.type === 'loan').map(x => x.id));
  const now = today();
  return data.txs.reduce((s, t) => (debt.has(t.account_id) && t.payee !== 'Starting balance' && t.date <= now && inPeriod(t) ? s + t.amount : s), 0);
}

/** Net worth at the end of each month. `all` also counts the open accounts left out of net worth. */
export function netWorthSeries(data, monthsBack = 12, { all = false } = {}) {
  const end = ym();
  const months = [];
  for (let i = monthsBack - 1; i >= 0; i--) months.push(addMonths(end, -i));
  const closedAt = {};
  const sorted = [...data.txs].sort((a, b) => a.date.localeCompare(b.date));
  let i = 0; let cash = 0, debt = 0;
  const isDebt = Object.fromEntries(data.accounts.map(a => [a.id, a.type === 'credit' || a.type === 'loan']));
  const counted = netWorthAccounts(data, { all });   // accounts left out of net worth don't count (unless `all`)
  return months.map(m => {
    while (i < sorted.length && sorted[i].date.slice(0, 7) <= m) {
      const t = sorted[i++];
      if (!counted.has(t.account_id)) continue;
      if (isDebt[t.account_id]) debt += t.amount; else cash += t.amount;
    }
    return { month: m, cash, debt, net: cash + debt };
  });
}

// ---- 10. Month rollover ----------------------------------------------------
const ROLL_KEY = perBudget('budget.lastSeenMonth');
export function rolloverCheck(data) {
  let seen = null;
  try { seen = localStorage.getItem(ROLL_KEY); localStorage.setItem(ROLL_KEY, ym()); } catch {}
  if (!seen || seen === ym()) return null;
  const v = monthView(data, seen);
  const payoffId = data.prefs?.payoff_category_id || null;
  const over = [];
  for (const g of v.groups) for (const r of g.rows) if (r.available < 0 && r.id !== payoffId) over.push(r);
  if (!over.length) return null;
  return { month: seen, over, total: over.reduce((s, r) => s + r.available, 0) };
}

// ---- 1. Scheduled transactions --------------------------------------------
export function advance(date, freq) {
  const d = new Date(date + 'T00:00:00');
  if (freq === 'weekly') d.setDate(d.getDate() + 7);
  else if (freq === 'biweekly') d.setDate(d.getDate() + 14);
  else if (freq === 'yearly') d.setFullYear(d.getFullYear() + 1);
  else { const day = d.getDate(); d.setDate(1); d.setMonth(d.getMonth() + 1); d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate())); }
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}
export const dueScheduled = (data, within = 3) => {
  const limit = addDays(today(), within);
  return data.scheduled.filter(s => s.next_date <= limit).sort((a, b) => a.next_date.localeCompare(b.next_date));
};
/**
 * Post one scheduled item as a real transaction (or transfer) and move its next_date forward, as one
 * change: Undo takes back both. Each occurrence has a fixed id ("sch-<schedule>-<date>"), so posting
 * it twice is still one transaction, and an automatic post you undid isn't posted again by itself.
 */
export const occurrenceId = (s, date = s.next_date) => `sch-${s.id}-${date}`;
/**
 * Posted early (bills often come out a day or two before a holiday), it's dated today: that's when
 * the money moved. On or after the due date it keeps the due date. Either way the occurrence id is
 * the due date's, so Undo, "taken back" and "never the same occurrence twice" still hold.
 */
export const postDate = s => (s.next_date > today() ? today() : s.next_date);
export async function postScheduled(s, date = postDate(s), auto = false) {
  // "Add purchases" can't change schedules: refuse up front rather than write the transaction and
  // then have the schedule write refused (half applied). autoPostDue already skips them.
  if (!auto && !canChangeAll()) return null;
  const oid = occurrenceId(s, s.next_date);
  const own = beginBatch(`${auto ? 'Auto-posted' : 'Posted'} ${s.payee && s.payee !== 'Transfer' ? s.payee : 'scheduled transfer'} ${fmt(Math.abs(s.amount))}`);
  try {
    if (s.transfer_to) {
      const transfer_id = uuid(); const a = Math.round(Math.abs(s.amount));   // rounded once, so both legs match (an old 0.5 cent would round -1000 / +1001)
      // category_id on a transfer = loan payment from a category (outflow leg carries it)
      await put('transactions', { id: oid + '-a', account_id: s.account_id, date, amount: -a, memo: s.memo, transfer_id, payee: 'Transfer', category_id: s.category_id || null, cleared: 0, deleted: 0 });
      await put('transactions', { id: oid + '-b', account_id: s.transfer_to, date, amount: a, memo: s.memo, transfer_id, payee: 'Transfer', category_id: null, cleared: 0, deleted: 0 });
    } else {
      await put('transactions', { id: oid, account_id: s.account_id, date, payee: s.payee, category_id: s.category_id || null, memo: s.memo, amount: s.amount, cleared: 0, deleted: 0 });
    }
    await put('scheduled', { ...s, next_date: advance(s.next_date, s.frequency) });
  } finally { endBatch(); }
  return own;
}
export const skipScheduled = s => put('scheduled', { ...s, next_date: advance(s.next_date, s.frequency) });
/**
 * A bill entered by hand (Quick add) that looks like a scheduled one coming due: same sign, its due
 * date within 3 days either side of the transaction's date, and the payee matches (ruleKey equal, or
 * the shorter one, at least 3 letters, is whole words of the longer, in order: "Amazon" matches
 * "Amazon Prime", "Amaz" or "co" don't) or the amount is exactly the same. Transfers aren't bills.
 * Closest due date wins.
 */
const keyWords = k => k.split(/[^a-z0-9]+/).filter(Boolean);
function payeeMatch(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (short.length < 3) return false;
  const sw = keyWords(short), lw = keyWords(long);
  if (!sw.length) return false;
  let i = 0;
  for (const w of lw) if (w === sw[i]) i++;
  return i === sw.length;
}
export function matchScheduled(data, tx, within = 3) {
  if (!tx || !tx.amount || !tx.date) return null;
  const key = ruleKey(tx.payee);
  let best = null, bestGap = Infinity;
  for (const s of data.scheduled || []) {
    if (s.deleted || s.transfer_to || !s.amount || !s.next_date) continue;
    if (Math.sign(s.amount) !== Math.sign(tx.amount)) continue;
    const gap = Math.abs(daysFrom(s.next_date, tx.date));
    if (gap > within) continue;
    const sk = ruleKey(s.payee);
    const payeeHit = payeeMatch(key, sk);
    if (!payeeHit && s.amount !== tx.amount) continue;
    if (gap < bestGap || (gap === bestGap && s.next_date < best.next_date)) { best = s; bestGap = gap; }
  }
  return best;
}
/**
 * "That's the bill": save the transaction as entered and move the schedule past this occurrence, as
 * one change (one Undo). It's saved with the occurrence id postScheduled uses (unless it already has
 * one, e.g. a tap-to-pay capture's), so another device that hasn't synced yet and auto-posts the same
 * occurrence makes the same row, not a second one. Undo then counts as "taken back": it stays in the
 * Due list on its due date instead of being posted by itself (as Undo of an early Post does).
 * Someone with a limited level in a shared budget ("Add purchases") can't change schedules, and a refused write inside a batch would leave the transaction saved without the schedule
 * moved: for them this only saves the transaction (Quick add doesn't ask them the question at all).
 */
export async function saveAsBill(row, s) {
  if (!canChangeAll()) return put('transactions', row);
  beginBatch(`Paid ${s.payee || 'bill'} ${fmt(Math.abs(row.amount))} (scheduled bill)`);
  try {
    const saved = await put('transactions', { ...row, id: row.id || occurrenceId(s) });
    await skipScheduled(s);
    return saved;
  } finally { endBatch(); }
}
/** True when this occurrence was posted and then taken back (Undo or delete): don't post it by itself again. */
async function takenBack(s) {
  const oid = occurrenceId(s);
  const row = (await db.transactions.get(oid)) || (await db.transactions.get(oid + '-a'));
  return !!row && !!row.deleted;
}
export async function autoPostDue(data) {
  if (!canChangeAll()) return 0;   // someone with a limited level in a shared budget: owners' devices post these
  let n = 0;
  for (const s of data.scheduled.filter(s => s.auto && s.next_date <= today())) {
    // Post each due occurrence (months may have been missed). One you took back stays due, in the
    // Due list, to post or skip by hand.
    let cur = s;
    while (cur.next_date <= today()) {
      if (await takenBack(cur)) break;
      await postScheduled(cur, cur.next_date, true); cur = { ...cur, next_date: advance(cur.next_date, cur.frequency) }; n++; if (n > 50) break;
    }
  }
  return n;
}

// ---- 3. Payee rules --------------------------------------------------------
/** Normalize a payee into a rule match key: lowercase, drop store numbers, '#1234', '*', extra spaces. */
export const ruleKey = p => (p || '').toLowerCase().replace(/#\s*\d+/g, '').replace(/\b\d{3,}\b/g, '').replace(/\*\s*[a-z0-9]*\d[a-z0-9]*\b/g, ' ').replace(/[*]/g, ' ').replace(/\s+/g, ' ').trim();
/** Add a rule unless an equivalent one exists. */
export async function learnRule(rules, payee, category_id, display) {
  const match = ruleKey(payee); if (!match) return null;
  if (rules.some(r => r.match.toLowerCase() === match)) return null;
  return put('payee_rules', { match, payee: display || prettyPayee(payee), category_id: category_id || null });
}
export const prettyPayee = p => ruleKey(p).replace(/\b\w/g, c => c.toUpperCase()).trim();
export function applyRules(rules, rawPayee) {
  const p = (rawPayee || '').trim();
  const lower = p.toLowerCase();
  for (const r of rules) if (r.match && lower.includes(r.match.toLowerCase())) return { payee: r.payee, category_id: r.category_id || null, rule: r };
  return { payee: p, category_id: null, rule: null };
}

// ---- 11. Reconcile ----------------------------------------------------------
/**
 * The transaction "Add adjustment" writes when reconciling. On an account with nothing in it yet the
 * difference is where the account started, so it's recorded as its Starting balance (reports treat
 * that as an opening balance, not income). Both are uncategorized, so the budget is the same either way.
 * `txs` are the account's live (not deleted) transactions.
 */
export function reconcileAdjustment(account, txs, amount, date) {
  const payee = txs.some(t => t.account_id === account.id && !t.deleted) ? 'Reconciliation adjustment' : 'Starting balance';
  return { account_id: account.id, date, payee, category_id: null, memo: '', amount, cleared: 1 };
}

export function reconcileAge(acct) {
  if (!acct.reconciled_at) return null;
  return Math.floor((Date.now() - acct.reconciled_at) / 86400000);
}

// ---- 18. CSV import --------------------------------------------------------
export function parseCSV(text) {
  const rows = []; let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; } else field += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(field); rows.push(row); row = []; field = ''; }
    else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  const clean = rows.filter(r => r.some(x => x.trim()));
  // Some banks put a sentence or two above the real header. The header is the
  // first row with 3+ cells whose width matches the following row.
  let start = 0;
  for (let i = 0; i < clean.length - 1; i++) {
    if (clean[i].length >= 3 && clean[i].length === clean[i + 1].length) { start = i; break; }
  }
  return clean.slice(start).map(r => r.map(x => x.trim()));
}
const norm = s => s.toLowerCase().replace(/[^a-z]/g, '');
/** Guess which columns hold date / payee / amount / debit / credit from the header row. */
export function guessColumns(header) {
  const h = header.map(norm);
  // Some credit card exports list charges as positive numbers; flag so the UI can suggest flipping.
  const looksLikeCardExport = h.some(x => x === 'card' || x.startsWith('card')) && h.some(x => x.includes('item'));
  const find = (...names) => { for (const n of names) { const i = h.findIndex(x => x.includes(n)); if (i >= 0) return i; } return -1; };
  // A signed amount column wins; separate debit/credit columns are only for exports without one
  // (and never a "CREDIT/DEBIT" column, which holds the words, not amounts). "Original amount" is a
  // foreign-currency column, not the amount.
  const amount = h.findIndex(x => x.includes('amount') && !x.includes('original'));
  const both = x => x.includes('credit') && x.includes('debit');
  const findMoney = (...names) => (amount >= 0 ? -1 : h.findIndex(x => !both(x) && names.some(n => x.includes(n))));
  return {
    date: find('transactiondate', 'dateposted', 'postingdate', 'postdate', 'date'),
    payee: find('description', 'payee', 'merchant', 'name', 'memo'),
    amount,
    debit: findMoney('debit', 'withdrawal'),
    credit: findMoney('credit', 'deposit'),
    suggestInvert: looksLikeCardExport,
  };
}
export function parseDate(s) {
  s = (s || '').trim();
  let m;
  if ((m = s.match(/^(\d{4})(\d{2})(\d{2})$/))) return `${m[1]}-${m[2]}-${m[3]}`;
  if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  if ((m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/))) { const y = m[3].length === 2 ? '20' + m[3] : m[3]; return `${y}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`; }
  const d = new Date(s); return isNaN(d) ? null : d.toISOString().slice(0, 10);
}
export function parseAmount(s) {
  if (s == null) return null;
  s = String(s).trim(); if (!s) return null;
  const neg = /^\(.*\)$/.test(s) || s.startsWith('-') || /\bDR\b/i.test(s);
  const n = parseFloat(s.replace(/[^0-9.]/g, ''));
  if (isNaN(n)) return null;
  return Math.round(n * 100) * (neg ? -1 : 1);
}
/** Turn CSV rows into transaction drafts; dedupes against existing by date+amount+payee. */
/**
 * Rows of a bank CSV as draft transactions, with duplicate checks against what's already in the
 * account (payee is ignored on purpose: rules and edits change it, the bank's date and amount don't):
 *  - dup:  same date and amount as an existing transaction. Matched one-for-one, so two genuine
 *          identical charges on one day still import if the file has more of them than the app.
 *  - near: same amount within NEAR_DAYS of an existing transaction not matched above (typically a
 *          purchase logged by hand or by tap-to-pay that the bank posted a day or two later).
 * Both start unticked; `match` describes the existing transaction.
 */
const NEAR_DAYS = 3;
export function draftsFromCSV(rows, cols, { account_id, invert = false, rules = [], existing = [] }) {
  const mine = existing.filter(t => t.account_id === account_id && !t.deleted).map(t => ({ t, used: false }));
  const days = (a, b) => Math.abs((new Date(a + 'T00:00:00') - new Date(b + 'T00:00:00')) / 864e5);
  const describe = t => `${t.payee || 'transaction'}, ${t.date}`;
  const out = [];
  for (const r of rows.slice(1)) {
    const date = parseDate(r[cols.date]); if (!date) continue;
    let amount = null;
    if (cols.amount >= 0) amount = parseAmount(r[cols.amount]);
    else { const d = parseAmount(r[cols.debit]), c = parseAmount(r[cols.credit]); amount = (c || 0) - Math.abs(d || 0); }
    if (amount == null) continue;
    if (invert) amount = -amount;
    const raw = r[cols.payee] || '';
    const ruled = applyRules(rules, raw);
    const bank_ref = cols.ref >= 0 ? (r[cols.ref] || '').trim() || null : null;
    out.push({ date, amount, payee: ruled.payee, raw, bank_ref, category_id: ruled.category_id, ruleHit: !!ruled.rule, dup: false, near: false, include: true, match: null });
  }
  // The bank's reference, when both sides have one, is exact: same ref = already in app; a different
  // ref = a different bank transaction, so rows with a reference never take part in date/amount
  // matching below (two identical purchases on one day stay two).
  const byRef = new Map(mine.filter(x => x.t.bank_ref).map(x => [x.t.bank_ref, x]));
  const seenRefs = new Set();
  for (const d of out) {
    if (!d.bank_ref) continue;
    const m = byRef.get(d.bank_ref);
    if (m) { m.used = true; Object.assign(d, { dup: true, include: false, match: describe(m.t) }); }
    else if (seenRefs.has(d.bank_ref)) Object.assign(d, { dup: true, include: false, match: 'repeated in this file' });
    seenRefs.add(d.bank_ref);
  }
  for (const x of mine) if (x.t.bank_ref) x.used = true;

  // Exact matches first, so a near match never takes an existing row an exact one needs.
  for (const d of out) {
    if (d.dup) continue;
    const m = mine.find(x => !x.used && x.t.date === d.date && x.t.amount === d.amount);
    if (m) { m.used = true; Object.assign(d, { dup: true, include: false, match: describe(m.t) }); }
  }
  for (const d of out) {
    if (d.dup) continue;
    const m = mine.filter(x => !x.used && x.t.amount === d.amount && days(x.t.date, d.date) <= NEAR_DAYS)
      .sort((a, b) => days(a.t.date, d.date) - days(b.t.date, d.date))[0];
    if (m) { m.used = true; Object.assign(d, { near: true, include: false, match: describe(m.t) }); }
  }
  return out;
}

/**
 * The bank's own transaction id column, if the file has a usable one: a header that sounds like a
 * reference, with values that are filled in and unique on nearly every row. Banks name and fill
 * these differently (some leave theirs empty), so emptiness and uniqueness decide, not the name.
 */
export function guessRefColumn(rows) {
  if (!rows || rows.length < 2) return -1;
  const h = rows[0].map(norm), data = rows.slice(1);
  const named = h.map((x, i) => [x, i]).filter(([x]) => /reference|refno|transactionid|txnid|fitid|confirmation|uniqueid|^id$/.test(x) && !/check|cheque/.test(x));
  let best = -1, bestScore = 0;
  for (const [, i] of named) {
    const vals = data.map(r => (r[i] || '').trim()).filter(Boolean);
    const filled = vals.length / data.length, unique = new Set(vals).size / Math.max(1, vals.length);
    const score = filled * unique;
    if (filled >= 0.9 && unique >= 0.98 && score > bestScore) { best = i; bestScore = score; }
  }
  return best;
}

/** Short fingerprint of a file's text (the same bank export imported twice gives the same value). */
export function fileFingerprint(text) {
  let h1 = 0x811c9dc5, h2 = 0;
  const s = text.replace(/\r\n?/g, '\n').trim();
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 16777619) >>> 0; h2 = (h2 * 31 + c) >>> 0; }
  return h1.toString(36) + h2.toString(36) + s.length.toString(36);
}

// ---- recurring charge detection (used by CSV import) ------------------------
const keyOf = p => (p || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\b\d+\b/g, '').trim();
/**
 * Find payees that recur on a steady rhythm with a steady amount.
 * rows: [{date, amount, payee}] from the import plus existing account transactions.
 */
export function detectRecurring(rows, existingScheduled = []) {
  const groups = {};
  for (const r of rows) { if (!r.payee || r.amount === 0) continue; (groups[keyOf(r.payee)] ||= []).push(r); }
  const already = new Set(existingScheduled.map(s => keyOf(s.payee)));
  const out = [];
  for (const [k, list] of Object.entries(groups)) {
    if (list.length < 2 || already.has(k)) continue;
    const byDate = [...list].sort((a, b) => a.date.localeCompare(b.date));
    const days = [];
    for (let i = 1; i < byDate.length; i++) days.push((new Date(byDate[i].date) - new Date(byDate[i - 1].date)) / 86400000);
    const med = median(days);
    let frequency = null;
    if (med >= 6 && med <= 8) frequency = 'weekly';
    else if (med >= 12 && med <= 16) frequency = 'biweekly';
    else if (med >= 26 && med <= 35) frequency = 'monthly';
    else if (med >= 350 && med <= 380) frequency = 'yearly';
    if (!frequency) continue;
    const amts = byDate.map(r => Math.abs(r.amount));
    const medAmt = median(amts);
    const steady = amts.every(a => Math.abs(a - medAmt) <= Math.max(200, medAmt * 0.15));
    const last = byDate[byDate.length - 1];
    out.push({
      key: k, payee: last.payee, count: byDate.length, frequency,
      amount: Math.sign(last.amount) * medAmt, steady,
      next_date: advance(last.date, frequency),
      category_id: byDate.map(r => r.category_id).filter(Boolean).pop() || null,
      include: steady,
    });
  }
  return out.sort((a, b) => b.count - a.count);
}
function median(xs) { const s = [...xs].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }

// ---- default account (per device) -------------------------------------------
const DEF_KEY = perBudget('budget.defaultAccount');
export const getDefaultAccount = () => { try { return localStorage.getItem(DEF_KEY); } catch { return null; } };
export const setDefaultAccount = id => { try { id ? localStorage.setItem(DEF_KEY, id) : localStorage.removeItem(DEF_KEY); } catch {} };

// ---- Age of money ------------------------------------------------------------
/**
 * FIFO: every on-budget outflow spends the oldest unspent inflow dollars. The age of a
 * purchase is how long those dollars sat in your accounts. We report the average age of
 * the last 10 purchases (YNAB's definition). Returns null until there's enough history.
 * Cached per (transactions, accounts, as-of date): Budget, Reports, the recaps, milestones and badges
 * all ask for it as the data changes, and share one result (see dataMemo). Treat it as read-only.
 */
const aomMemo = new WeakMap();
export function ageOfMoney(data, asOf = today()) {
  const memo = dataMemo(aomMemo, [data.txs, data.accounts]);
  if (!memo.has(asOf)) memo.set(asOf, computeAgeOfMoney(data, asOf));
  return memo.get(asOf);
}
function computeAgeOfMoney(data, asOf) {
  const onBudget = new Set(data.accounts.filter(a => a.on_budget).map(a => a.id));
  // A starting balance that's a debt (what a card already owed when you added it) isn't spending:
  // counting it would use up your oldest money on paper and make real purchases look brand new.
  const txs = data.txs.filter(t => onBudget.has(t.account_id) && !t.transfer_id && t.date <= asOf && !(t.amount < 0 && t.payee === 'Starting balance'))
    .sort((a, b) => a.date.localeCompare(b.date) || a.updated_at - b.updated_at);
  // Transfers to off-budget accounts (loan payments) are real outflows from the budget's view: an
  // on-budget leg whose transfer has another leg off budget (legs looked up once, not per transfer).
  const offLegs = transferLegsOffBudget(data.txs, onBudget);
  const loanPays = data.txs.filter(t => onBudget.has(t.account_id) && t.transfer_id && t.amount < 0 && t.date <= asOf &&
    (offLegs.get(t.transfer_id) || []).some(id => id !== t.id));
  const all = txs.concat(loanPays).sort((a, b) => a.date.localeCompare(b.date));
  const inflows = [];   // queue of { date, left }
  const ages = [];      // age in days of each outflow, in order
  const day = dayStamps();
  let qi = 0;
  for (const t of all) {
    if (t.amount > 0) { inflows.push({ date: t.date, left: t.amount }); continue; }
    let need = -t.amount, weighted = 0, used = 0;
    const spent = day(t.date);
    while (need > 0 && qi < inflows.length) {
      const inf = inflows[qi]; const take = Math.min(need, inf.left);
      weighted += take * daysApart(day(inf.date), spent); used += take; need -= take; inf.left -= take;
      if (inf.left === 0) qi++;
    }
    if (used > 0) ages.push(weighted / used);
  }
  if (ages.length < 3) return null;
  const last = ages.slice(-10);
  return { days: Math.round(last.reduce((s, a) => s + a, 0) / last.length), samples: last.length };
}
// transfer_id -> ids of its legs in off-budget accounts, built once per transactions array and set of
// on-budget accounts (a Reports visit asks for six as-of dates).
const offLegMemo = new WeakMap();
function transferLegsOffBudget(txs, onBudget) {
  const key = [...onBudget].sort().join(',');
  let byKey = offLegMemo.get(txs);
  if (!byKey) offLegMemo.set(txs, byKey = new Map());
  let legs = byKey.get(key);
  if (!legs) {
    legs = new Map();
    for (const x of txs) if (x.transfer_id && !onBudget.has(x.account_id)) { let l = legs.get(x.transfer_id); if (!l) legs.set(x.transfer_id, l = []); l.push(x.id); }
    byKey.set(key, legs);
  }
  return legs;
}
// Local midnight of each date as a timestamp, worked out once per date (not twice per slice of money
// spent). daysApart is the old daysBetween on those: whole days, rounded across a clock change.
const dayStamps = () => { const seen = new Map(); return d => { let v = seen.get(d); if (v === undefined) seen.set(d, v = new Date(d + 'T00:00:00').getTime()); return v; }; };
const daysApart = (a, b) => Math.max(0, Math.round((b - a) / 86400000));
/** Age of money at the end of each of the last n months, for a trend. */
export function ageOfMoneySeries(data, n = 6) {
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const m = addMonths(ym(), -i);
    const [y, mo] = m.split('-').map(Number);
    const end = i === 0 ? today() : `${m}-${String(new Date(y, mo, 0).getDate()).padStart(2, '0')}`;
    out.push({ month: m, age: ageOfMoney(data, end) });
  }
  return out;
}

// ---- closed months -----------------------------------------------------------
export const closedThrough = data => data.prefs?.closed_through || null;
export const isClosedMonth = (data, month) => { const c = closedThrough(data); return !!c && month <= c; };
export const isClosedDate = (data, date) => isClosedMonth(data, (date || '').slice(0, 7));

// ---- Settings that hold ids -----------------------------------------------------------------
// Every household_prefs key the app uses, and where account, category and scheduled ids sit in it, so
// a copied budget (freshIds) re-points every one. A setting not listed here is copied unchanged, so a
// new one that holds ids must be added (test/freshids.test.mjs checks every key used in src/ is here).
//   key: the part after the prefix is an id ('id'), an account id then ':' and more ('id:rest'), or
//        two ids joined by ':' ('pair', kept smaller first).
//   value: 'id' (an id), 'ids' (JSON list of ids), 'catMap' (JSON object keyed by category id),
//          'catAcctMap' (JSON object keyed by category id, of objects keyed by account id; the key
//          '=' in those, ROLL_OF in budget.js, is an amount's name, not an id, and stays as it is;
//          so does its mark '*', ROLL_EXACT),
//          or { fields: [...] } (JSON list of objects with ids in those fields; a field ending in [] is
//          a list of ids). None of these: the setting holds no ids.
const LIST = f => ({ fields: f });
export const PREF_IDS = [
  // Fixed keys.
  { id: 'payoff_category_id', value: 'id' },
  { id: 'debt:exclude', value: 'ids' },          // accounts left out of the debt plan
  { id: 'reports:hide', value: 'ids' },          // accounts left out of Reports
  { id: 'reports:piehide', value: 'ids' },       // categories left out of the spending chart
  { id: 'roll_fund_order', value: 'ids' },       // cards, in the order the payoff money covers them
  { id: 'refills', value: LIST(['cat', 'sid', 'to[]']) },   // refill reminders: category, scheduled bill, covered categories
  { id: 'debt:extra' }, { id: 'debt:strategy' }, { id: 'debt:rollover' },
  { id: 'setup:done' }, { id: 'closed_through' }, { id: 'rolled_through' }, { id: 'roll_card_overspending' },
  { id: 'roll_fund_by_plan' }, { id: 'pay:schedule' }, { id: 'badges:init' },
  { id: 'pay:split' }, { id: 'pay:ahead' },   // a share each paycheck (payfund.js): the switch, and its "You're ahead" offer answered
  { id: 'cards:seeded' },   // learned cards: the first-run pass from account names is done (captures.js)
  // Prefixes (after the fixed keys: 'debt:extra' and the like are matched above).
  { prefix: 'debt:', key: 'id' },               // a card or loan's rate and minimum
  { prefix: 'networth:', key: 'id' },
  { prefix: 'loanpay:', key: 'id' },
  { prefix: 'loankind:', key: 'id' },
  { prefix: 'icon:', key: 'id' },               // a category's icon
  { prefix: 'csv:', key: 'id:rest' },           // csv:<account>:<file fingerprint>, a file already imported
  { prefix: 'card:', value: 'id' },             // card:<last 4 digits> -> its account
  { prefix: 'rolled:', value: 'catMap' },       // rolled:<month>, what the month-end roll moved per category
  { prefix: 'rolledby:', value: 'catAcctMap' }, // rolledby:<month>, each card's share of what rolled:<month> moved per category
  { prefix: 'covers:', value: LIST(['to', 'from']) },   // covers:<month>; from may also be 'rta' or 'next'
  { prefix: 'borrow:', value: LIST(['cat']) },  // borrow:<month>
  { prefix: 'notdup:', key: 'pair' },           // notdup:<tx id>:<tx id>, two transactions marked "Not a duplicate"
  { prefix: 'capture:' },                       // a tap-to-pay purchase waiting to be logged (no ids)
  { prefix: 'badge:' },                         // badges earned
];
/** The PREF_IDS entry for a key, or undefined if the key isn't known. */
export const prefRule = k => PREF_IDS.find(r => r.id === k) || PREF_IDS.find(r => r.prefix && k.startsWith(r.prefix));

/** A household_prefs row with every id in its key and value passed through `map` (see PREF_IDS). */
export function remapPref(row, map) {
  const rule = prefRule(row.id);
  if (!rule) return { ...row };
  let id = row.id, value = row.value;
  if (rule.key) {
    const rest = id.slice(rule.prefix.length);
    if (rule.key === 'id') id = rule.prefix + map(rest);
    else if (rule.key === 'pair') { const i = rest.indexOf(':'); id = i < 0 ? row.id : notDupKey(map(rest.slice(0, i)), map(rest.slice(i + 1))); }
    else { const i = rest.indexOf(':'); id = i < 0 ? rule.prefix + map(rest) : rule.prefix + map(rest.slice(0, i)) + rest.slice(i); }
  }
  const json = fn => { try { const v = JSON.parse(value || 'null'); return v == null ? value : JSON.stringify(fn(v)); } catch { return value; } };
  if (rule.value === 'id') value = value && map(value);
  else if (rule.value === 'ids') value = json(v => (Array.isArray(v) ? v.map(map) : v));
  else if (rule.value === 'catMap') value = json(v => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [map(k), x])) : v));
  else if (rule.value === 'catAcctMap') { const keys = (v, keep) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [keep && (k === keep || k === ROLL_EXACT) ? k : map(k), x])) : v); value = json(v => { const o = keys(v); return o === v ? v : Object.fromEntries(Object.entries(o).map(([k, x]) => [k, keys(x, ROLL_OF)])); }); }
  else if (rule.value?.fields) value = json(v => (Array.isArray(v) ? v.map(x => {
    if (!x || typeof x !== 'object') return x;
    const o = { ...x };
    for (const f of rule.value.fields) {
      const list = f.endsWith('[]'), k = list ? f.slice(0, -2) : f;
      if (o[k] == null) continue;
      o[k] = list ? (Array.isArray(o[k]) ? o[k].map(map) : o[k]) : map(o[k]);
    }
    return o;
  }) : v));
  return { ...row, id, value };
}

/**
 * A copy of exported data with every id replaced and every reference re-pointed: groups,
 * categories, accounts, transfers and splits, scheduled items, rules, and every setting that names an
 * account, category or scheduled item (PREF_IDS). Used when importing a backup into a different
 * budget, so the copy is independent of the original.
 */
export function freshIds(data) {
  const map = {};
  const nid = old => (old && old !== HOLD && old !== BORROW ? (map[old] ||= uuid()) : old);
  // Settings re-point only ids of rows in the backup (so 'rta', 'next' and the like stay as they are).
  const rowIds = new Set();
  for (const [t, rows] of Object.entries(data || {})) if (t !== 'household_prefs') for (const r of rows || []) if (r.id) rowIds.add(r.id);
  const pid = old => (typeof old === 'string' && rowIds.has(old) ? nid(old) : old);
  const out = {};
  for (const [t, rows] of Object.entries(data || {})) {
    if (t === 'household_prefs') continue;
    out[t] = (rows || []).map(r => {
      const c = { ...r, id: nid(r.id) };
      for (const k of ['group_id', 'category_id', 'account_id', 'transfer_id', 'split_id', 'transfer_to']) if (c[k]) c[k] = nid(c[k]);
      return c;
    });
  }
  if (data && 'household_prefs' in data) out.household_prefs = (data.household_prefs || []).map(r => remapPref(r, pid));
  return out;
}

// ---- Roll card overspending into a payoff category (source/roll-overspending-spec.md) -----------------
// At month end, a category that ended negative because of credit-card spending hands that shortfall to
// the payoff category, so it opens the next month clean and the card debt sits in one place. Only the
// card share rolls: overspending paid by cash or debit is money that's truly gone, so it stays red in
// its category. So does a card purchase the card has been paid for by the end of the month: that cash
// is gone too, so it's cash overspending (overspendSplit's paid part), not card debt. Done with assignments in the old month (Ready to Assign doesn't change), one undoable
// batch per month, and never twice for the same month (household_prefs.rolled_through).
export const rollSettings = data => ({
  on: data.prefs?.roll_card_overspending === '1',
  payoff: data.prefs?.payoff_category_id || null,
  through: data.prefs?.rolled_through || null,
});

/**
 * What would roll for one month: [{ id, name, amount, assigned, byCard, paid? }] (amount = card share of the
 * shortfall; byCard: { acctId: cents } of it; paid: the part left behind as cash, when there is one). Only what the cards still owe at the end of `month`: the
 * part of a card purchase a payment has paid by then is cash overspending and stays (overspendSplit).
 */
export function rollMoves(data, month, payoffId) {
  const v = monthView(data, month);
  const moves = [];
  for (const g of v.groups) for (const r of g.rows) {
    if (r.id === payoffId || r.id === HOLD || r.available >= 0) continue;   // income categories aren't in v.groups
    const { card: amount, byCard, paidTotal } = overspendSplit(data, month, r.id, r.available);   // card debt left in its ledger, still unpaid
    if (amount > 0) moves.push({ id: r.id, name: r.name, amount, assigned: r.assigned, byCard, ...(paidTotal ? { paid: paidTotal } : {}) });
  }
  return moves;
}

/** Months from..through, each computed on the result of the previous ones: [{ month, moves, total, payoffAssigned }]. */
export function planRoll(data, from, through, payoffId) {
  const d = { ...data };
  const plan = [];
  for (let m = from; m && m <= through; m = addMonths(m, 1)) {
    const moves = rollMoves(d, m, payoffId);
    if (!moves.length) continue;
    const owes = payoffHeld(d, m).byCard;   // before this roll: what each card still owes, by category
    const total = moves.reduce((s, x) => s + x.amount, 0);
    const pay = monthView(d, m).groups.flatMap(g => g.rows).find(r => r.id === payoffId);
    plan.push({ month: m, moves, total, payoffAssigned: (pay?.assigned || 0) - total });
    // New arrays and objects each month, never changed in place: overspendLedger caches by identity.
    d.months = [...d.months, ...moves.map(x => ({ category_id: x.id, month: m, assigned: x.amount, deleted: 0 })), { category_id: payoffId, month: m, assigned: -total, deleted: 0 }];
    const had = jsonObject(d.prefs?.[rollKey(m)]) || {};
    d.prefs = { ...d.prefs, [rollKey(m)]: mergeRolled(d.prefs?.[rollKey(m)], moves) };   // as applyRoll records it
    // Each card's share of what moved, frozen now (rollByKey). A category's first roll that month:
    // the split history gives once the roll is in (splitAll; deriveRollSplit, as it was always counted).
    // One that had rolled that month already: this roll adds the card debt it took, on the cards the
    // ledger has it on (split), to the shares on record; splitAll is for when there's no record yet.
    // Whether it had rolled is read from 'rolled:<month>' only, never from the shares on record: those
    // can be left over from a roll undone since (mergeRolledBy). splitOf: the total splitAll divides.
    const split = deriveRollSplit(d, ym(), { [m]: Object.fromEntries(moves.map(x => [x.id, had[x.id] ? had[x.id] + x.amount : x.amount])) })[m];
    // A first roll that leaves a paid part behind (x.paid), or whose split from history would put more
    // on a card than that card still owes of the category's purchases (it has been paid since, so that
    // share would count as paid out of Ready to Assign the moment the roll ran): the cards the unpaid
    // debt is on (byCard) instead, marked ROLL_EXACT so the ledger takes it off those cards' purchases.
    for (const x of moves) {
      x.splitAll = split[x.id] || {};
      const over = by => Object.entries(by).some(([id, c]) => c > (owes[id]?.byCat[x.id] || 0));
      if (!had[x.id] && (x.paid || (over(x.splitAll) && !over(x.byCard)))) x.splitAll = { ...x.byCard, [ROLL_EXACT]: 0 };
      x.split = had[x.id] ? x.byCard : x.splitAll; x.splitOf = had[x.id] ? had[x.id] + x.amount : x.amount;
    }
    const by = mergeRolledBy(d.prefs?.[rollByKey(m)], moves, had);
    const prefs = { ...d.prefs };
    if (by) prefs[rollByKey(m)] = by; else delete prefs[rollByKey(m)];
    d.prefs = prefs;
  }
  return { plan, after: d };
}

export const rollLabel = (total, payoffName, month) => `Rolled ${fmt(total)} overspending → ${payoffName} (${month})`;

/** household_prefs 'rolled:<month>': { categoryId: cents } that month's roll moved out of each category. */
export const rollKey = month => 'rolled:' + month;
/** A month's roll record with more moves added to it (a second roll of the same month adds, never replaces). */
export function mergeRolled(prev, moves) {
  let rec = {}; try { rec = JSON.parse(prev || '{}') || {}; } catch {}
  for (const x of moves) rec[x.id] = (rec[x.id] || 0) + x.amount;
  return JSON.stringify(rec);
}

const jsonObject = v => { try { const o = JSON.parse(v); return o && typeof o === 'object' && !Array.isArray(o) ? o : null; } catch { return null; } };
/**
 * A month's per-card roll record ('rolledby:<month>', see rollByKey in budget.js) with more moves
 * added to it. `rolled`: that month's 'rolled:<month>' record as it was before these moves ({ categoryId:
 * cents }, null when there's none), read with `prev` (applyRoll: in the same transaction). It alone
 * says whether a category had rolled that month already; the shares on record never do, because a
 * record can outlive its roll (the backfill writes it outside History, so Undo of a roll made by an
 * older version leaves it behind).
 *   - A category `rolled` has, with a record written for that amount (rollRecordFits): a second roll
 *     of the same month, each move's `split` is added on top (like mergeRolled).
 *   - Any other category that moves: its shares are `splitAll`, the split of everything rolled out of
 *     it that month, replacing whatever the record held for it. Only when the plan divided the same
 *     total as is rolled now (`splitOf`); if the roll changed between plan and write, the category is
 *     left out, so it's worked out from history (rollSplits) until the backfill records it.
 *   - A category `rolled` doesn't have (or has at 0) and that doesn't move: dropped, it's left over.
 * Every category written carries, under '=' (ROLL_OF), what 'rolled:<month>' holds for it once these
 * moves are in: the reader uses a record only for the total it was written for.
 * Moves without a split (a plan not made by planRoll) are left out the same way. Returns null when no
 * move has a split and the record holds nothing these moves or `rolled` make wrong (nothing to write).
 */
export function mergeRolledBy(prev, moves, rolled) {
  const was = jsonObject(prev) || {}, rec = {};
  const amt = cid => (rolled && Number.isFinite(rolled[cid]) ? rolled[cid] : 0);
  for (const [cid, by] of Object.entries(was)) if (amt(cid) && rollRecordFits(by, amt(cid))) rec[cid] = by;
  for (const x of moves) {
    const had = rec[x.id];
    delete rec[x.id];
    if (!x.splitAll) continue;
    const all = amt(x.id) + x.amount;   // what rolled: holds for it after this roll
    if (had) { const { [ROLL_OF]: _of, ...sum } = had; for (const [id, c] of Object.entries(x.split || {})) sum[id] = (sum[id] || 0) + c; rec[x.id] = { ...sum, [ROLL_OF]: all }; }
    else if (x.splitOf === undefined || x.splitOf === all) rec[x.id] = { ...x.splitAll, [ROLL_OF]: all };
  }
  // No move has a split: written only to take out shares these moves made wrong, never to start a record.
  if (!moves.some(x => x.splitAll) && Object.keys(rec).length === Object.keys(was).length) return null;
  return JSON.stringify(rec);
}

/**
 * Freezes the rolls made before 'rolledby:<month>' existed (or by a device on an older version): for
 * every category in a 'rolled:<month>' record with no per-card record (or one that isn't its split,
 * rollRecordFits: written for another amount, so left over from another roll of that month, or with
 * no amount at all), writes the split history gives right now with the amount it's for ('=') (deriveRollSplit, as this month's page counts it), so later edits to past months can't
 * re-divide it. Until then rollSplits works the same split out on every draw, so no number changes
 * when this runs. Only for someone who can change everything; nothing to do once every roll has its
 * record; not in History (nothing a person did). Two devices doing it write the same record from the
 * same synced data, and the newest write of the key wins as for any setting. Returns the months written.
 */
export async function backfillRollSplits(data) {
  if (!canChangeAll()) return 0;
  const prefs = data.prefs || {}, todo = {};
  for (const [k, val] of Object.entries(prefs)) {
    if (!k.startsWith('rolled:')) continue;
    const m = k.slice(7), moved = jsonObject(val), rec = jsonObject(prefs[rollByKey(m)]);
    for (const [cid, all] of Object.entries(moved || {})) if (!rollRecordFits(rec?.[cid], all)) (todo[m] ||= {})[cid] = all;
  }
  if (!Object.keys(todo).length) return 0;
  const split = deriveRollSplit(data, ym(), todo);
  let n = 0;
  // One transaction, reading storage as it is this moment: a roll (or its Undo) since `data` was read
  // is left alone. Outside any batch, so store.js keeps it out of History.
  await atomically(async () => {
    const live = async key => { const r = await db.household_prefs.get(key); return r && !r.deleted ? r.value : null; };
    for (const [m, byCat] of Object.entries(split)) {
      if (await live(rollKey(m)) !== prefs[rollKey(m)]) continue;
      const rec = jsonObject(await live(rollByKey(m))) || {};
      let add = 0;
      for (const [cid, s] of Object.entries(byCat)) if (!rollRecordFits(rec[cid], todo[m][cid])) { rec[cid] = { ...s, [ROLL_OF]: todo[m][cid] }; add++; }
      if (add) { await setPref(rollByKey(m), JSON.stringify(rec)); n++; }
    }
  });
  return n;
}

/**
 * Applies a plan: one history batch per month. Allowed in closed months (it's a system adjustment).
 * Each month is all or nothing: one database transaction (atomically) holds rolled_through, the roll
 * record and every assignment, with their history and outbox rows, so a reload or app kill part way
 * leaves that month either fully rolled or not rolled at all. rolled_through is outside the batch
 * (undoing a roll doesn't make it run again); the roll record and each card's share of it (rollByKey),
 * both merged with any earlier one for that month, read fresh from the database, are in it, so Undo
 * removes them with the assignments.
 */
export async function applyRoll(plan, payoffId, payoffName) {
  for (const p of plan) {
    await atomically(async () => {
      await setPref('rolled_through', p.month);
      beginBatch(rollLabel(p.total, payoffName, p.month));
      try {
        const prev = await db.household_prefs.get(rollKey(p.month));
        // What left each category, for the ledger and card coverage.
        await setPref(rollKey(p.month), mergeRolled(prev && !prev.deleted ? prev.value : null, p.moves));
        // Whether a category had rolled this month is what `prev` says, read just above in this transaction.
        const prevBy = await db.household_prefs.get(rollByKey(p.month));
        const by = mergeRolledBy(prevBy && !prevBy.deleted ? prevBy.value : null, p.moves, prev && !prev.deleted ? jsonObject(prev.value) : null);
        if (by) await setPref(rollByKey(p.month), by);
        for (const x of p.moves) await assign(x.id, p.month, x.assigned + x.amount);
        await assign(payoffId, p.month, p.payoffAssigned);
      } finally { endBatch(); }
    });
  }
}

/** Earliest month with card spending (start of "roll existing overspending now"). */
export function firstCardMonth(data) {
  const cards = new Set(data.accounts.filter(a => a.type === 'credit').map(a => a.id));
  return data.txs.filter(t => cards.has(t.account_id)).map(t => t.date.slice(0, 7)).sort()[0] || null;
}

/**
 * Runs any rolls that are due: every ended month after rolled_through (or up to a closed month).
 * Returns { rolled, notice, after } where after is the data as it will be once the writes land.
 */
// One roll at a time on this page, and never again for months a roll here already did (the data a
// later caller passes may not show the new rolled_through yet).
let rolling = null, rolledHere = null;
export function autoRoll(data) {
  if (!rolling) rolling = runAutoRoll(data).finally(() => { rolling = null; });
  return rolling;
}
async function runAutoRoll(data) {
  if (!canChangeAll()) return { rolled: 0, after: data };
  // Rolls recorded before each card's share was kept get it now (also with rolling switched off since).
  await backfillRollSplits(data).catch(() => {});
  const s = rollSettings(data);
  if (!s.on) return { rolled: 0, after: data };
  const payoff = data.categories.find(c => c.id === s.payoff && !c.deleted);
  if (!payoff) {
    await setPref('roll_card_overspending', '0');
    return { rolled: 0, after: data, notice: 'Your card payoff category was deleted, so rolling card overspending is off. Pick a category under Settings to turn it back on.' };
  }
  const closed = data.prefs?.closed_through || null;
  let through = addMonths(ym(), -1);
  if (closed && closed > through && closed <= ym()) through = closed;
  const done = [s.through, rolledHere].filter(Boolean).sort().pop() || null;
  if (done && done >= through) return { rolled: 0, after: data };
  const from = done ? addMonths(done, 1) : through;
  const { plan, after } = planRoll(data, from, through, s.payoff);
  await applyRoll(plan, s.payoff, payoff.name);
  await setPref('rolled_through', through);   // outside the batches: undoing a roll doesn't make it run again
  rolledHere = through;
  return { rolled: plan.reduce((t, p) => t + p.total, 0), after, plan };
}

// ---- Payday forecast ----------------------------------------------------------
/**
 * Projected balance of each spending account (checking, savings, cash; on budget) for the next
 * `days` days: today's balance, then future-dated transactions and every scheduled occurrence
 * (overdue ones count as today). Same-day outflows come before income, to stay on the safe side.
 * For each account: the next payday (first scheduled income into it), the lowest point before then
 * (or in the whole window without a payday), and the first day it would go below zero.
 */
export function cashForecast(data, days = 35) {
  const t0 = today(), end = addDays(t0, days);
  const accts = data.accounts.filter(a => !a.closed && a.on_budget !== 0 && a.type !== 'credit' && a.type !== 'loan');
  const byId = Object.fromEntries(accts.map(a => [a.id, { a, start: 0, events: [] }]));
  const name = Object.fromEntries(data.accounts.map(a => [a.id, a.name]));
  for (const t of data.txs) {
    const f = byId[t.account_id]; if (!f) continue;
    if (t.date <= t0) f.start += t.amount;
    else if (t.date <= end) f.events.push({ date: t.date, amount: t.amount, label: t.payee || 'Transaction', entered: true });
  }
  for (const s of data.scheduled) {
    let cur = s.next_date, n = 0;
    while (cur <= end && n++ < 120) {
      const date = cur < t0 ? t0 : cur;
      if (s.transfer_to) {
        const a = Math.abs(s.amount);
        byId[s.account_id]?.events.push({ date, amount: -a, label: `Transfer to ${name[s.transfer_to] || 'account'}`, sid: s.id });
        byId[s.transfer_to]?.events.push({ date, amount: a, label: `Transfer from ${name[s.account_id] || 'account'}`, sid: s.id });
      } else byId[s.account_id]?.events.push({ date, amount: s.amount, label: s.payee || 'Scheduled', sid: s.id, income: s.amount > 0 });
      cur = advance(cur, s.frequency);
    }
  }
  // Your pay schedule (when you get paid, no amount) decides payday when it's set; otherwise the
  // first scheduled income into the account does.
  const paydays = paydaysBetween(data, t0, end);
  return Object.values(byId).map(f => {
    f.events.sort((x, y) => x.date.localeCompare(y.date) || x.amount - y.amount);
    let bal = f.start;
    for (const e of f.events) { bal += e.amount; e.balance = bal; }
    const payday = paydays.length ? { ...paydays[0], fromSchedule: true } : f.events.find(e => e.income) || null;
    f.paydays = paydays;
    const before = payday ? f.events.filter(e => e.date < payday.date || (e.date === payday.date && e.amount < 0)) : f.events;
    let low = { date: t0, balance: f.start };
    for (const e of before) if (e.balance < low.balance) low = { date: e.date, balance: e.balance, label: e.label };
    const short = f.start < 0 ? { date: t0, balance: f.start } : before.find(e => e.balance < 0) || null;
    return { ...f, end: bal, payday, low, short, scheduled: f.events.some(e => e.sid) };
  }).sort((x, y) => (y.scheduled - x.scheduled) || (x.a.sort - y.a.sort));
}

// ---- Debt payoff planner --------------------------------------------------------
/** Debts = credit cards and loans that are owed. APR and minimum payment live in prefs (debt:<id>). */
export { debtList } from './budget.js';   // lives with the card math, which funds cards in plan order

/**
 * Month-by-month payoff. Every month: interest is added, each debt gets its minimum, and the extra
 * (plus minimums freed by debts already paid off, when rollover) goes to the first unpaid debt in
 * order: snowball = smallest balance first, avalanche = highest APR first.
 * Returns { months, never, interest, totals: [owed after each month], paidOff: {id: month}, first: {id: payment} }.
 */
export function planPayoff(debts, extra = 0, strategy = 'snowball', rollover = true) {
  const ds = debts.filter(d => d.balance > 0).map(d => ({ ...d, bal: d.balance }));
  const order = [...ds].sort(strategy === 'avalanche' ? (a, b) => b.apr - a.apr || a.bal - b.bal : (a, b) => a.bal - b.bal || b.apr - a.apr);
  const monthly = ds.reduce((s, d) => s + d.min, 0) + extra;
  const totals = [ds.reduce((s, d) => s + d.bal, 0)], paidOff = {}, first = {};
  let interest = 0, m = 0, never = false;
  while (ds.some(d => d.bal > 0)) {
    if (++m > 600) { never = true; break; }
    for (const d of ds) if (d.bal > 0) { const i = Math.round(d.bal * d.apr / 1200); d.bal += i; interest += i; }
    let pool = rollover ? monthly : extra;
    const pay = {};
    for (const d of ds) if (d.bal > 0) { const p = Math.min(d.min, d.bal); d.bal -= p; pay[d.id] = p; if (rollover) pool -= p; }
    for (const d of order) if (d.bal > 0 && pool > 0) { const p = Math.min(pool, d.bal); d.bal -= p; pool -= p; pay[d.id] = (pay[d.id] || 0) + p; }
    for (const d of ds) if (d.bal <= 0 && paidOff[d.id] == null) paidOff[d.id] = m;
    if (m === 1) Object.assign(first, pay);
    const owed = ds.reduce((s, d) => s + Math.max(0, d.bal), 0);
    if (m === 1 && owed >= totals[0]) { never = true; totals.push(owed); break; }   // payments don't cover the interest
    totals.push(owed);
  }
  return { months: never ? null : m, never, interest, totals, paidOff, first, order: order.map(d => d.id), monthly };
}

/** Every scheduled occurrence from today to `end` (overdue ones count as today), all accounts. */
export function scheduleOccurrences(data, end) {
  const t0 = today(), out = [];
  for (const s of data.scheduled) {
    let cur = s.next_date, n = 0;
    while (cur <= end && n++ < 400) { out.push({ date: cur < t0 ? t0 : cur, s, next: n === 1 }); cur = advance(cur, s.frequency); }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

// ---- Plan check: spending above plan, and scheduled charges that cost more than scheduled --------
const words = s => (s || '').toLowerCase().replace(/#\s*\d+/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
/** Spent above a monthly target this month (cents), or 0. Covered or not; targets by a date don't count. */
export const overPlan = c => (c.target > 0 && c.goal_type !== 'by_date' ? Math.max(0, -Math.min(0, c.activity) - c.target) : 0);

export function planCheck(data, month) {
  const v = monthView(data, month);
  const cats = v.groups.flatMap(g => g.rows).filter(c => overPlan(c) > 0).map(c => ({ c, spent: -Math.min(0, c.activity), over: overPlan(c) })).sort((a, b) => b.over - a.over);
  // A scheduled bill whose latest real charge (matched by payee, last 45 days) is higher than scheduled.
  const since = addDays(today(), -45);
  const charges = [];
  for (const s of data.scheduled) {
    if (s.transfer_to || !(s.amount < 0)) continue;
    const key = words(s.payee); if (key.length < 3) continue;
    const hits = data.txs.filter(t => t.amount < 0 && !t.transfer_id && t.date >= since && t.payee && t.payee !== 'Starting balance' && (words(t.payee).includes(key) || (words(t.payee).length >= 3 && key.includes(words(t.payee)))))
      .sort(newestFirst);
    const t = hits[0];
    if (t && -t.amount > -s.amount + 50) charges.push({ s, t, planned: -s.amount, charged: -t.amount });
  }
  return { cats, charges };
}

// ---- Covering overspending ---------------------------------------------------
const DAY_MS = 864e5;
/** Whole days from a to b (YYYY-MM-DD). */
export const daysFrom = (a, b) => Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / DAY_MS);
/** The next payday from today, within about two months: { date, label } or null. */
export function nextPayday(data, t0 = today()) {
  return paydaysBetween(data, t0, addDays(t0, 62))[0] || null;
}

/**
 * Where money to cover overspending in `month` can come from. Every category with money available
 * (not the payoff category, HOLD, or the ones in `exclude`) is split into:
 *  - free: what's above the money it keeps, if any;
 *  - set-aside items: the money it keeps, each with what it's for and when it's needed. Scheduled bills
 *    from today through the end of next month, earliest first, capped at what's available; a monthly
 *    target with no bill keeps its unspent target, used day to day until the next payday;
 *  - savings goals (a target by a date): all of their money, listed last.
 * With paydays set, a set-aside item needed by the next payday is 'before' (day-to-day money always
 * is), anything later 'after' (it can be refilled from the pay first). Without paydays, bucket is null.
 * Returns { current, payday, hasPaydays, free, items, before, after, goals }; current: month is this month
 * (otherwise payday is null, hasPaydays false and every bucket null).
 *   free:  [{ id, name, amount, available, split }]: categories with nothing kept first, then the free
 *          part of split ones; each largest first.
 *   items: [{ id, name, kind: 'bill'|'daytoday', amount, available, bill, due, payee, sid, occ, keptBefore,
 *          free, bucket }]: by due date (day-to-day last without paydays); ties larger first.
 *   goals: [{ id, name, amount, target, goal_date }], largest first.
 */
export function coverSources(data, month, v = monthView(data, month), { exclude = [], t0 = today() } = {}) {
  const payoffId = data.prefs?.payoff_category_id || null;
  // Paydays only mean something for the month we're in: for any other month (a past one from its
  // review, say) the list is the plain dated one, and the "Set your paydays" hint stays away too.
  const current = month === t0.slice(0, 7);
  const hasPaydays = current && paySchedules(data).length > 0;
  const payday = current ? nextPayday(data, t0) : null;
  const end = addMonths(t0.slice(0, 7), 1) + '-31';
  const bills = {};
  for (const o of scheduleOccurrences(data, end)) {
    if (o.date < t0 || !o.s.category_id || !(o.s.amount < 0)) continue;
    // occ: the occurrence's own date (an overdue one counts as today), to know when it has posted.
    (bills[o.s.category_id] ||= []).push({ due: o.date, bill: -o.s.amount, payee: o.s.payee || '', sid: o.s.id, occ: o.next ? o.s.next_date : o.date });
  }
  const free = [], items = [], goals = [];
  for (const g of v.groups) for (const r of g.rows) {
    if (r.available <= 0 || r.id === payoffId || r.id === HOLD || exclude.includes(r.id)) continue;
    if (r.target > 0 && r.goal_type === 'by_date') { goals.push({ id: r.id, name: r.name, amount: r.available, target: r.target, goal_date: r.goal_date || null }); continue; }
    let left = r.available, kept = 0;
    const mine = [];
    const list = (bills[r.id] || []).sort((a, b) => a.due.localeCompare(b.due) || b.bill - a.bill);
    if (list.length) {
      for (const b of list) {
        if (left <= 0) break;
        const amount = Math.min(left, b.bill);
        mine.push({ id: r.id, name: r.name, kind: 'bill', amount, available: r.available, keptBefore: kept, ...b });
        left -= amount; kept += amount;
      }
    } else if (r.target > 0) {
      const plan = Math.max(0, r.target + Math.min(0, r.activity));   // the target not yet spent this month
      const amount = Math.min(left, plan);
      if (amount > 0) { mine.push({ id: r.id, name: r.name, kind: 'daytoday', amount, available: r.available, keptBefore: 0, bill: plan, due: payday ? payday.date : null }); left -= amount; kept += amount; }
    }
    for (const x of mine) items.push({ ...x, free: left, bucket: !payday ? null : x.kind === 'daytoday' || x.due <= payday.date ? 'before' : 'after' });
    if (left > 0) free.push({ id: r.id, name: r.name, amount: left, available: r.available, split: kept > 0 });
  }
  free.sort((a, b) => a.split - b.split || b.amount - a.amount);
  const byDue = (a, b) => (a.due && b.due ? a.due.localeCompare(b.due) : a.due ? -1 : b.due ? 1 : 0) || b.amount - a.amount;
  items.sort(byDue);
  goals.sort((a, b) => b.amount - a.amount);
  return { current, payday, hasPaydays, free, items, before: items.filter(x => x.bucket === 'before'), after: items.filter(x => x.bucket === 'after'), goals };
}

/**
 * coverSources for an EARLIER month's page (month < this month). Money taken from a category in an earlier
 * month comes off its Available in that month and in every month since, so a category can only give what
 * it has kept the whole time: `cap`, the least its Available has been at the end of any month from `month`
 * through this one (never more than it has today, never more than it had then; nothing if it was at or
 * below $0.00 at any of those month ends). Taking up to `cap` leaves no month from `month` to this one
 * below $0.00 in that category.
 * The list itself is TODAY's (coverSources of this month: what is free, kept for a bill or saved now, with
 * today's paydays), because it is today's money that moves; each entry's `available` is today's. Then, per
 * category: the free part is cut to `cap` (`only`: true, `had`: what it was); money kept for a bill or for
 * day-to-day spending is offered only when all of it, together with the category's free part, fits in `cap`
 * (else that entry is left out: its figures are about the whole kept amount); a savings goal is cut to `cap`
 * (`only`, `had`). Categories with nothing to give are dropped. Same shape as coverSources, plus `past`:
 * true and `caps`: { categoryId: cap }.
 */
export function coverSourcesPast(data, month, { exclude = [], t0 = today() } = {}) {
  const now = t0.slice(0, 7);
  const src = coverSources(data, now, monthView(data, now), { exclude, t0 });
  const caps = {};
  for (let m = month; m <= now; m = addMonths(m, 1)) {
    for (const g of monthView(data, m).groups) for (const r of g.rows) caps[r.id] = Math.min(caps[r.id] ?? Infinity, r.available);
  }
  const cap = id => Math.max(0, caps[id] ?? 0);
  const cut = x => (x.amount > cap(x.id) ? { ...x, had: x.amount, amount: cap(x.id), only: true } : x);
  const free = src.free.map(cut).filter(x => x.amount > 0);
  // An item's `free` is its category's free part: a suggested mix can take both, so both must fit.
  const items = src.items.filter(x => Math.max(0, x.free) + x.amount <= cap(x.id));
  const goals = src.goals.map(cut).filter(x => x.amount > 0);
  return { ...src, free, items, before: items.filter(x => x.bucket === 'before'), after: items.filter(x => x.bucket === 'after'), goals, past: true, caps: Object.fromEntries(Object.keys(caps).map(id => [id, cap(id)])) };
}

/**
 * The suggested way to cover `left`: free money first (Ready to Assign, then the free list as given),
 * each taken whole, the last one partly. If that's not enough, all of it plus the after-payday bill
 * with the latest due date. Otherwise null.
 * Returns { parts: [{ src, name, amount, free?: true, item? }], total, item (the set-aside item used, or null) }.
 */
export function suggestCover(src, left, rta = 0) {
  if (!(left > 0)) return null;
  const pool = [...(rta > 0 ? [{ src: 'rta', name: 'Ready to assign', have: rta, free: true }] : []),
    ...src.free.map(f => ({ src: f.id, name: f.name, have: f.amount, free: true, split: f.split }))];
  const take = list => {
    const parts = []; let need = left;
    for (const p of list) { if (need <= 0) break; const amount = Math.min(p.have, need); if (amount > 0) { const { have, ...rest } = p; parts.push({ ...rest, amount }); need -= amount; } }
    return { parts, total: left - need, need };
  };
  const a = take(pool);
  if (a.need <= 0) return { parts: a.parts, total: a.total, item: null };
  const late = [...src.after].sort((x, y) => y.due.localeCompare(x.due) || y.amount - x.amount)[0];
  if (!late) return null;
  const b = take([...pool, { src: late.id, name: late.name, have: late.amount, item: late }]);
  return b.need <= 0 ? { parts: b.parts, total: b.total, item: late } : null;
}

/**
 * How short a set-aside item's bill (or day-to-day money) is after taking `take` from its category:
 * the category's money goes to its earlier bills first.
 */
export function shortAfter(item, take) {
  const after = item.available - take;
  return Math.max(0, item.bill - Math.max(0, Math.min(item.bill, after - item.keptBefore)));
}

/**
 * What a confirm step for taking set-aside money from `item`'s category shows, given the parts of the
 * cover (a suggested mix, or just the item): catTake = all that leaves the category (its free part
 * too: the title and the box use this), freePart and keptPart (the money kept for the bill), others =
 * the other sources (all free), covered = the whole cover.
 */
export function confirmTakes(item, parts) {
  const mine = parts.filter(p => p.src === item.id);
  const catTake = mine.reduce((s, p) => s + p.amount, 0);
  const keptPart = mine.filter(p => p.item || !p.free).reduce((s, p) => s + p.amount, 0);
  const freePart = catTake - keptPart;
  const others = parts.filter(p => p.src !== item.id);
  return { catTake, keptPart, freePart, others, covered: parts.reduce((s, p) => s + p.amount, 0) };
}

/**
 * The toast after a cover: "Covered Groceries from Dining out, Fun money and Car insurance." Up to three
 * sources by name, more as "from 4 places". `then`: a sentence to add (the refill reminder).
 */
export function coverToast(what, names, then = '') {
  const u = names.filter((n, i, a) => n && a.indexOf(n) === i);
  const from = !u.length ? '' : u.length > 3 ? ` from ${u.length} places` : ` from ${u.length < 2 ? u[0] : `${u.slice(0, -1).join(', ')} and ${u[u.length - 1]}`}`;
  return `Covered ${what}${from}.${then ? ' ' + then : ''}`;
}

/** Next month's money already used to cover this month's overspending (cents, positive). */
export const borrowedFromNext = (data, month) => monthView(data, month).borrowed_from_next;   // only what still counts (a stale borrow is dropped)

// A copy of data with one assignment or pref changed, as it will be once the write lands.
const withAssign = (d, category_id, month, assigned) => ({ ...d, months: [...d.months.filter(b => !(b.category_id === category_id && b.month === month)), { category_id, month, assigned, deleted: 0 }] });
const withPref = (d, k, v) => ({ ...d, prefs: { ...d.prefs, [k]: String(v) } });

/**
 * The writes of one cover, with no history batch of its own. Returns { used, took, data } where data
 * is `data` as it will be after the writes (so a following cover reads the right amounts).
 */
async function coverWrite(data, month, ids, src, amount, caps, card = null) {
  // A closed month's assignments are locked: covering never writes into one (the month-end roll of card
  // overspending is separate, autoRoll, and allowed there by design).
  if (isClosedMonth(data, month)) throw new Error(`${monthLabel(month)} is closed`);
  let d = data;
  const A = async (cat, m, val) => { await assign(cat, m, val); d = withAssign(d, cat, m, val); };
  const S = async (k, val) => { await setPref(k, val); d = withPref(d, k, val); };
  const v = monthView(data, month);
  const rows = v.groups.flatMap(g => g.rows);
  let left = amount;
  const took = [];
  for (const id of ids) {
    const r = rows.find(x => x.id === id);
    if (!r || r.available >= 0 || left <= 0) continue;
    // Without caps (a whole-category cover), card debt that rolls before `month` is left out
    // (rollsBefore): when there is some, the cover is capped and marked part 'here', so the ledger
    // pays what can be covered in `month` (cash, then `month`'s own card pieces) and leaves the older
    // card debt for its roll. Otherwise it's an ordinary cover (no part), as before.
    const early = caps ? 0 : rollsBefore(data, month, r.id, null, r.available).total;
    const take = Math.min(left, -r.available, caps ? caps[r.id] ?? 0 : -r.available - early);
    if (take <= 0) continue;
    // On another month's page the payoff category isn't funded (payoffFundable; no screen offers it).
    if (r.id === rollSettings(data).payoff && !payoffFundable(month)) continue;
    // The payoff category, after a card payment this month that went beyond what was set aside: part
    // of anything assigned to it only re-labels that payment (nothing visible changes, Ready to Assign
    // neither), so that part is assigned on top and the cover counts in full (assignedAfterAdd).
    const assignedAfter = assignedAfterAdd(data, month, r, take);
    await A(r.id, month, assignedAfter);
    // A part cover (caps, or a capped whole cover) is marked so the ledger knows what it paid: the cash
    // part, one card's part (card = its account id), or what's coverable here ('here'); with the
    // category's assigned right after it, so lowering the assignment later takes it back (overspendLedger).
    // An ordinary cover (no part) gets assignedAfter too, so its note goes when the assignment is
    // lowered by hand (coverNotes); the ledger, older versions' included, reads it only with a part.
    const part = caps ? (card ? 'card' : 'cash') : early > 0 ? 'here' : null;
    // A cash-part cover that reaches into card purchases paid since (overspendSplit's paid part, which
    // counts as cash): after the real cash part, the rest is logged per card as that card's part, marked
    // paid (shown as cash), each with its own band of the assigned, so the ledger takes it off the
    // purchases on the card that was paid and not off another card's, which can still wait.
    let bits = null;
    if (part === 'cash') {
      const o = coverableLedger(data, month, r.id, r.available);
      let rest = o.paidTotal ? take - Math.min(take, o.cash - o.paidTotal) : 0, at = assignedAfter - rest;
      if (rest > 0) {
        bits = take > rest ? [{ amount: take - rest, part, assignedAfter: at }] : [];
        for (const [acct, c] of Object.entries(o.paid)) { const u = Math.min(rest, c); if (u > 0) { rest -= u; at += u; bits.push({ amount: u, part: 'card', acct, paid: 1, assignedAfter: at }); } }
        if (rest > 0) bits = null;   // never: the cash part is the real cash plus the paid parts
      }
    }
    took.push({ cat: r.id, amount: take, ...(part ? { part, ...(card && caps ? { acct: card } : {}) } : {}), assignedAfter, ...(bits ? { bits } : {}) });
    left -= take;
  }
  const used = amount - left;
  if (src === 'next') {
    // The borrow itself (what the math uses), and what it covered (so it can be shown until repaid).
    const kept = borrowItems(data, month).items.filter(x => x.owed > 0).map(keepBorrow);
    await A(BORROW, addMonths(month, 1), -(borrowedFromNext(data, month) + used));
    // The borrow log tracks only what's owed to next month (it shrinks as later income repays it).
    await S(borrowKey(month), JSON.stringify([...kept, ...took.map(t => ({ cat: t.cat, amount: t.amount, date: today() }))]));
  }
  else if (src !== 'rta') { const s = rows.find(x => x.id === src); await A(src, month, s.assigned - used); }
  if (took.length) {
    // Where each cover came from ('next' too), so both categories can say so and link to each other.
    // The ledger reads cash-part covers from here only: a repaid borrow still covered what it covered.
    let log = []; try { log = JSON.parse(data.prefs?.[coverKey(month)] || '[]'); } catch {}
    await S(coverKey(month), JSON.stringify([...log, ...took.flatMap(({ cat, bits, ...t }) => (bits || [t]).map(b => ({ to: cat, from: src, ...b, date: today() })))].slice(-60)));
  }
  return { used, took, data: d };
}

/**
 * Covers `amount` of the overspending in categories `ids` (in order), paid from `src`: 'rta' (Ready to
 * Assign), 'next' (next month's money) or a category id; caps ({ id: cents }) limits each category,
 * for covering only the cash part, or with `card` (an account id) only that card's part. Without caps,
 * each category is covered up to coverableOverspend (in a later month with rolling on, not the card
 * debt that rolls before it): logged as part 'here' when that left something out, else as an ordinary
 * cover (no part). One history
 * batch, so Undo puts it back.
 */
export async function coverFrom(data, month, ids, src, amount, label, caps = null, card = null) {
  beginBatch(label);
  try { return (await coverWrite(data, month, ids, src, amount, caps, card)).used; } finally { endBatch(); }
}

/**
 * Covers from several sources in turn (parts: [{ src, amount }], in order), as one change: one history
 * batch (one Undo) in one database transaction (all of it lands or none). Each part writes what
 * coverFrom would, on the amounts left by the parts before it; caps are shared across the parts.
 * refills: reminder entries to add to the 'refills' pref in the same change (Undo removes them too);
 * card: with caps, the covers are one card's part (as for coverFrom).
 * Returns the total covered.
 */
export async function coverFromMany(data, month, ids, parts, label, caps = null, { refills = [], card = null } = {}) {
  return atomically(async () => {
    beginBatch(label);
    try {
      let d = data, used = 0;
      const capLeft = caps ? { ...caps } : null;
      for (const p of parts) {
        if (!(p.amount > 0)) continue;
        const r = await coverWrite(d, month, ids, p.src, p.amount, capLeft, card);
        d = r.data; used += r.used;
        if (capLeft) for (const t of r.took) capLeft[t.cat] -= t.amount;
      }
      if (refills.length) {
        let list = liveRefills(d).map(storedRefill);
        for (const e of refills) list = mergeRefill(list, e);
        await setPref(REFILL_KEY, JSON.stringify(list));
      }
      return used;
    } finally { endBatch(); }
  });
}

// ---- Refill reminders ---------------------------------------------------------------
/**
 * household_prefs 'refills': [{ id, cat, amount, by (the bill's date), payday, created, bill (the bill's
 * amount), sid, occ (the scheduled bill and its occurrence), to: [categories it covered], covered? (what was
 * first taken, once a partial refill has made amount smaller) }]: money taken
 * from a bill that's due after payday, to put back on payday. One entry per category and bill date.
 */
export const REFILL_KEY = 'refills';
export function readRefills(data) {
  try { const l = JSON.parse(data.prefs?.[REFILL_KEY] || '[]'); return Array.isArray(l) ? l.filter(e => e && e.cat && e.amount > 0) : []; } catch { return []; }
}
/** Adds an entry: one with the same category and bill date grows instead. */
export function mergeRefill(list, e) {
  const same = list.find(x => x.cat === e.cat && x.by === e.by);
  if (!same) return [...list, e];
  return list.map(x => (x === same ? { ...x, amount: x.amount + e.amount, covered: (x.covered ?? x.amount) + (e.covered ?? e.amount), created: e.created || x.created, payday: [x.payday, e.payday].filter(Boolean).sort()[0] || null, to: [...new Set([...(x.to || []), ...(e.to || [])])] } : x));
}
/**
 * The entries that still matter, each with need (what's still to put back today): an entry goes once
 * its bill date has passed, the bill has posted (or was skipped), or the category has enough for the
 * bill again. need = the entry's amount, or less if the category was partly refilled some other way.
 */
const refillCache = new WeakMap();
export function liveRefills(data, t0 = today()) {
  if (!data.prefs?.[REFILL_KEY]) return [];
  const hit = refillCache.get(data);
  if (hit && hit.t0 === t0 && hit.raw === data.prefs[REFILL_KEY]) return hit.out;
  const out = refillsNow(data, t0);
  refillCache.set(data, { t0, raw: data.prefs[REFILL_KEY], out });
  return out;
}
function refillsNow(data, t0) {
  const m = t0.slice(0, 7);
  const rows = monthView(data, m).groups.flatMap(g => g.rows);
  const out = [];
  for (const e of readRefills(data)) {
    if (e.by && e.by < t0) continue;
    const r = rows.find(x => x.id === e.cat); if (!r) continue;
    if (e.sid) { const s = data.scheduled.find(x => x.id === e.sid); if (!s || (e.occ && s.next_date > e.occ)) continue; }
    const need = e.bill > 0 ? Math.min(e.amount, e.bill - r.available) : e.amount;
    if (need <= 0) continue;
    out.push({ ...e, need, name: r.name, available: r.available });
  }
  return out;
}
const storedRefill = ({ need, name, available, ...e }) => e;
/**
 * Puts a reminder's money back from Ready to Assign (this month), as much as there is: one change.
 * The entry shrinks by what went in, or goes. Returns { gave, missing }.
 */
export async function refillFrom(data, entry, t0 = today()) {
  const m = t0.slice(0, 7);
  const v = monthView(data, m);
  const r = v.groups.flatMap(g => g.rows).find(x => x.id === entry.cat);
  const live = liveRefills(data, t0);
  const e = live.find(x => x.id === entry.id) || entry;
  const gave = Math.max(0, Math.min(e.need ?? e.amount, v.ready_to_assign));
  if (!r || gave <= 0) return { gave: 0, missing: e.need ?? e.amount };
  const rest = live.map(x => (x.id === e.id ? { ...x, amount: x.need - gave, covered: x.covered ?? x.amount } : x)).filter(x => x.amount > 0).map(storedRefill);
  await atomically(async () => {
    beginBatch(`Refilled ${fmt(gave)} into ${r.name}`);
    try {
      await assign(r.id, m, r.assigned + gave);
      await setPref(REFILL_KEY, JSON.stringify(rest));
    } finally { endBatch(); }
  });
  return { gave, missing: (e.need ?? e.amount) - gave };
}

/**
 * What a category spent this month, by how it was paid: { spent, card, cash, cards: [{ id, name, amount }], offCard }
 * (cents, positive). card = on-budget credit cards; cash = everything else (checking, savings, cash, and
 * off-budget credit cards, as the Overspent block counts them: offCard says some of it was on one).
 */
export function spendSplit(data, month, catId) {
  const acct = Object.fromEntries(data.accounts.map(a => [a.id, a]));
  const by = {};
  for (const t of data.txs) if (t.category_id === catId && !t.transfer_id && t.date.slice(0, 7) === month) by[t.account_id] = (by[t.account_id] || 0) - t.amount;
  const out = { spent: 0, card: 0, cash: 0, cards: [], offCard: false };
  for (const [id, amt] of Object.entries(by)) {
    if (amt <= 0) continue;
    const a = acct[id];
    out.spent += amt;
    if (a && a.type === 'credit' && a.on_budget) { out.card += amt; out.cards.push({ id, name: a.name, amount: amt }); }
    else { out.cash += amt; if (a && a.type === 'credit') out.offCard = true; }
  }
  out.cards.sort((x, y) => y.amount - x.amount);
  return out;
}

/**
 * The card part of a category's overspending this month (what would roll to the payoff category at
 * month end: the card debt left in its ledger, see overspendLedger in budget.js), or 0 when
 * rolling is off, the month has ended, or it's the payoff category itself.
 */
export function cardPartOfOverspend(data, month, row) {
  const s = rollSettings(data);
  if (!s.on || !s.payoff || row.id === s.payoff || row.available >= 0 || month < ym()) return 0;
  return overspendSplit(data, month, row.id, row.available).card;
}

// The rolls still to run before `month` (this month or a later one, rolling on), worked out with planRoll
// from the first month not rolled yet (as autoRoll picks it) through the month before `month`: { after
// (the data once they've run), moves: Map catId -> [{ month, amount, byCard }], rolled: Map catId ->
// cents }, or null. This month has some only while last month's roll (or an older one) hasn't run yet.
// Cached per data, month and this month (the first month not rolled depends on today).
const aheadMemo = new WeakMap();
function rollsAhead(data, month) {
  const s = rollSettings(data), now = ym();
  if (!s.on || !s.payoff || month < now || !data.categories.some(c => c.id === s.payoff)) return null;
  const memo = dataMemo(aheadMemo, [data.txs, data.months, data.accounts, data.categories, data.groups, data.prefs]);
  const key = month + '|' + now;
  let r = memo.get(key);
  if (!r) {
    const { plan, after } = planRoll(data, s.through ? addMonths(s.through, 1) : addMonths(now, -1), addMonths(month, -1), s.payoff);
    const moves = new Map(), rolled = new Map();
    for (const p of plan) for (const x of p.moves) {
      if (!moves.has(x.id)) moves.set(x.id, []);
      moves.get(x.id).push({ month: p.month, amount: x.amount, byCard: x.byCard });
      rolled.set(x.id, (rolled.get(x.id) || 0) + x.amount);
    }
    memo.set(key, r = { after, moves, rolled });
  }
  return r;
}

/**
 * Card debt in a category's overspending in `month` that rolls to the payoff category at the end of an
 * EARLIER month, so it can't be covered in `month` (covering it there would only be surplus once that
 * roll has moved it). Only with rolling on, for a month after this one, or this month while last month's
 * roll (or an older one) hasn't run yet: what the rolls still to run before
 * `month` move out of the category (rollsAhead: each month's roll on the result of the ones before it,
 * so money assigned in a month in between, which those rolls free, counts), at most its overspending.
 * A roll due for a month that has ended moves when autoRoll runs; this month's and later ones at their end.
 * available: the category's available in `month`; left out, it's read from monthView (never taken as $0).
 * ledger: with an available of $0 or more, the overspending to use instead (its card + cash).
 * Returns { total, byCard: { acctId: { rollMonth: cents } }, byMonth: { rollMonth: cents } }, and for
 * display, the same by when it moves (byWhen, whenByCard: keys as byMonth, or 'pending' for debt from
 * an ended month whose roll hasn't run yet: autoRoll moves it when the Budget screen opens). rollMonth
 * is this month for a pending roll.
 */
export function rollsBefore(data, month, catId, ledger = null, available) {
  const out = { total: 0, byCard: {}, byMonth: {}, byWhen: {}, whenByCard: {} };
  const s = rollSettings(data), now = ym();
  const ahead = catId === s.payoff || catId === HOLD ? null : rollsAhead(data, month);
  if (!ahead) return out;
  // No silent $0: without an available, the category's own (as monthView has it in `month`).
  if (!Number.isFinite(available)) available = monthView(data, month).groups.flatMap(g => g.rows).find(r => r.id === catId)?.available ?? 0;
  let left = available < 0 ? -available : ledger ? ledger.card + ledger.cash : 0;
  for (const mv of ahead.moves.get(catId) || []) for (const [acct, cents] of Object.entries(mv.byCard)) {
    const x = Math.min(cents, left);
    if (x <= 0) continue;
    left -= x;
    const at = mv.month < now ? now : mv.month, when = mv.month < now ? 'pending' : at;
    const k = (out.byCard[acct] ||= {});
    k[at] = (k[at] || 0) + x;
    out.byMonth[at] = (out.byMonth[at] || 0) + x;
    out.total += x;
    const w = (out.whenByCard[acct] ||= {});
    w[when] = (w[when] || 0) + x;
    out.byWhen[when] = (out.byWhen[when] || 0) + x;
  }
  return out;
}

/**
 * The part of a category's overspending in `month` that can be covered there, as an overspendLedger
 * (cash, card, byCard, pieces): its ledger once the rolls before `month` have run (rollsAhead), so
 * with rollsBefore it makes up the whole overspending. This month, a past one, or rolling off:
 * overspendLedger itself.
 */
export function coverableLedger(data, month, catId, available) {
  const s = rollSettings(data);
  const ahead = catId === s.payoff || catId === HOLD ? null : rollsAhead(data, month);
  const r = ahead?.rolled.get(catId) || 0;
  return r ? overspendSplit(ahead.after, month, catId, available + r) : overspendSplit(data, month, catId, available);
}

/** What of a category's overspending (a monthView row) can be covered in `month`: all of it, less rollsBefore. */
export function coverableOverspend(data, month, row) {
  if (!(row.available < 0)) return 0;
  return -row.available - rollsBefore(data, month, row.id, null, row.available).total;
}

// What of a category's available in `month` the rolls still to run before it leave over (rollsAhead):
// its available after them less max(0, its available now), or 0. Carried into later months with it.
function leftoverIn(data, month, catId) {
  const ahead = rollsAhead(data, month);
  if (!ahead?.moves.get(catId)?.length) return 0;
  const row = (d) => monthView(d, month).groups.flatMap(g => g.rows).find(r => r.id === catId);
  const now = row(data), after = row(ahead.after);
  return now && after ? Math.max(0, after.available - Math.max(0, now.available)) : 0;
}
/**
 * Money assigned in `month` (this month or a later one, rolling on) that will be left over once the
 * rolls still to run before it have moved card debt it was meant to pay (assigned by hand to pay off
 * card debt the roll moves to the payoff category anyway): { leftover, lead, when, tail } or null.
 * leftover = what's left over in `month` (leftoverIn) less what was already left over in the month
 * before (when that's this month or later: said there, and carried here with the rest of the
 * available), when that's more than $0. The sentence is lead + the payoff category + when + tail:
 * "December's $60.00 left on Visa moves to" 💳 Card payoff "on Dec 31" ", so $40.00 assigned here
 * will be left over."
 */
export function rollLeftover(data, month, catId) {
  const s = rollSettings(data), cur = ym();
  if (month < cur || catId === s.payoff || catId === HOLD) return null;
  const mv = rollsAhead(data, month)?.moves.get(catId);
  if (!mv?.length) return null;
  const prev = addMonths(month, -1);
  const leftover = leftoverIn(data, month, catId) - (prev >= cur ? leftoverIn(data, prev, catId) : 0);
  if (!(leftover > 0)) return null;
  const card = id => data.accounts.find(a => a.id === id)?.name || 'a card';
  const mon = m => new Date(m + '-15').toLocaleString(undefined, { month: 'long' });
  const what = [], byWhen = {};
  for (const x of mv) {
    const w = x.month < cur ? 'pending' : x.month;
    for (const [id, c] of Object.entries(x.byCard)) if (c > 0) { what.push(`${mon(x.month)}'s ${fmt(c)} left on ${card(id)}`); byWhen[w] = (byWhen[w] || 0) + c; }
  }
  if (!what.length) return null;
  const list = what.length < 2 ? what[0] : `${what.slice(0, -1).join(', ')} and ${what[what.length - 1]}`;
  return { leftover, lead: `${list} ${what.length < 2 ? 'moves' : 'move'} to`, when: rollWhenPhrase(byWhen), tail: `, so ${fmt(leftover)} assigned here will be left over.` };
}

/** A rollsBefore byWhen-style map as [when, cents] pairs, in the order they move ('pending' first). */
export const rollWhens = byWhen => Object.entries(byWhen || {}).sort(([a], [b]) => (a === 'pending' ? -1 : b === 'pending' ? 1 : a.localeCompare(b)));

/**
 * When card debt moves to the payoff category, for a sentence: "shortly" (its roll is due) or "on Dec 31".
 * A due roll runs only for someone who can change everything (autoRoll), so for "Add purchases" and
 * "View only" people it says who has to open the budget instead of "shortly" (which could be days).
 */
export const PENDING_LIMITED = 'when someone who can change everything opens the budget';
export function rollWhenText(when) {
  if (when === 'pending') return canChangeAll() ? 'shortly' : PENDING_LIMITED;
  const [y, mo] = when.split('-').map(Number);
  return 'on ' + new Date(Date.UTC(y, mo, 0)).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' }).replace(' ', '\u00a0');
}

/**
 * When card debt (a rollsBefore byWhen map) moves to the payoff category, for a sentence: "on Dec 31",
 * "shortly", or with more than one, "($30.00 shortly and $35.00 on Dec 31)".
 */
export function rollWhenPhrase(byWhen) {
  const ms = rollWhens(byWhen);
  if (ms.length === 1) return rollWhenText(ms[0][0]);
  const l = ms.map(([w, x]) => `${fmt(x)} ${rollWhenText(w)}`);
  return `(${l.slice(0, -1).join(', ')} and ${l[l.length - 1]})`;
}

/**
 * Money check's overspent categories (moneyCheck().overspent) split by what can be covered in `month`
 * (coverableOverspend): fix, [{ r, amount, early }] with something to cover (amount: coverable cents;
 * early: rollsBefore, the rest, shown as a note); total, the coverable sum; rolling, [{ r, early }]
 * whose overspending is all card debt that moves to the payoff category before `month` (nothing to fix
 * here), with rolls, { total, byWhen } of theirs. This month, a past one, or rolling off: all in fix, at
 * the full amount.
 */
export function overspentToFix(data, month, overspent) {
  const fix = [], rolling = [], rolls = { total: 0, byWhen: {} };
  let total = 0;
  for (const r of overspent) {
    const early = rollsBefore(data, month, r.id, null, r.available);
    const amount = -r.available - early.total;
    if (amount > 0) { fix.push({ r, amount, early }); total += amount; continue; }
    rolling.push({ r, early });
    rolls.total += early.total;
    for (const [w, x] of Object.entries(early.byWhen)) rolls.byWhen[w] = (rolls.byWhen[w] || 0) + x;
  }
  return { fix, total, rolling, rolls };
}

/**
 * When card debt left in a category in `month` moves to the payoff category, for rollWhenText: `month`
 * (at its end) for this month or a later one, 'pending' for an ended month whose roll hasn't run yet
 * (autoRoll runs it when the Budget screen opens), or null when it won't move: rolling off, no payoff
 * category, or a month whose roll has already run (what's left there stays until it's covered).
 */
export function cardRollWhen(data, month) {
  const s = rollSettings(data), now = ym();
  if (!s.on || !s.payoff || !data.categories.some(c => c.id === s.payoff && !c.deleted)) return null;
  if (month >= now) return month;
  const from = s.through ? addMonths(s.through, 1) : addMonths(now, -1);
  return month >= from ? 'pending' : null;
}

/**
 * One overspent category's overspending in `month` by how it was paid, as the category sheet's
 * Overspent block splits it: cash (cash, debit or an off-budget card, and card purchases the card has
 * been paid for since, paid: { acctId: cents }, paidTotal: coverableLedger's cash part, the one to cover
 * now) and cards [{ id, name, amount, here, before }] (one per on-budget card, most first:
 * here = what can be covered in `month`, before = [[when, cents]] card debt that moves to the payoff
 * category before `month`, rollsBefore). card = all of the cards' amounts. offCard: some of the cash
 * part was on an off-budget card.
 */
export function overspendParts(data, month, row) {
  const o = coverableLedger(data, month, row.id, row.available);
  const early = rollsBefore(data, month, row.id, null, row.available);
  const acct = id => data.accounts.find(a => a.id === id);
  const cards = [...new Set([...Object.keys(o.byCard), ...Object.keys(early.whenByCard)])]
    .map(id => {
      const before = rollWhens(early.whenByCard[id]), here = o.byCard[id] || 0;
      return { id, name: acct(id)?.name || 'Credit card', here, before, amount: here + before.reduce((t, [, x]) => t + x, 0) };
    })
    .filter(k => k.amount > 0)
    .sort((x, y) => y.amount - x.amount || x.name.localeCompare(y.name));
  const offCard = o.pieces.some(p => !p.card && p.acct && acct(p.acct)?.type === 'credit' && !acct(p.acct)?.on_budget);
  return { cash: o.cash, cards, card: cards.reduce((t, k) => t + k.amount, 0), early: early.total, offCard, paid: o.paid || {}, paidTotal: o.paidTotal || 0 };
}

/**
 * The Cover beside an overspent row's pills in the Budget list (cover: cash versus card, variant A), from
 * its overspendParts `p`. null: nothing to cover here (no parts, or only card debt that moves to the
 * payoff category before `month`). Otherwise { kind, amount, switch, why, on, open }:
 * - kind 'cash': a cash part to cover now, amount = that part: the filled "Cover $40.00".
 * - kind 'card': all on cards (amount = what of it can be covered here): the quiet outline "Cover…",
 *   with why = 'can stay on the card' / 'can stay on the cards' while it moves to the payoff category by
 *   itself, or 'stays overspent until you cover it' when it doesn't (rolling off, or an ended month).
 * - switch: the Cover sheet shows its "Cash part / All" choice for this category (its card part waits for
 *   a roll: the same test as the sheet's). open is what to open: { start: 'cash' } = the sheet with the
 *   cash part picked (an all-card row: "Leave it on the card" picked, nothing to cover until All is);
 *   { part: 'cash' } = the cash part alone, where the sheet has no choice to show (so the button's amount
 *   is the sheet's amount); {} = all of it.
 * - on: for an all-card row, the card's name (or 'cards'), for the button's name: the row draws the names,
 *   "Cover $40.00 cash for Groceries" and "Cover Dining out: $48.50 on Visa Demo" (masked by Hide balances).
 */
export function rowCover(data, month, row, p) {
  if (!p || !(row.available < 0)) return null;
  const here = p.cards.reduce((t, k) => t + k.here, 0);
  const sw = here > 0 && (cardPartOfOverspend(data, month, row) > 0 || p.early > 0);
  if (p.cash > 0) return { kind: 'cash', amount: p.cash, switch: sw, why: '', on: '', open: sw ? { start: 'cash' } : here > 0 ? { part: 'cash' } : {} };
  if (!(here > 0)) return null;
  const n = p.cards.filter(k => k.here > 0).length;
  return { kind: 'card', amount: here, switch: sw, why: sw ? `can stay on the card${n > 1 ? 's' : ''}` : 'stays overspent until you cover it',
    on: n > 1 ? 'cards' : p.cards.find(k => k.here > 0).name, open: sw ? { start: 'cash' } : {} };
}

/**
 * The Budget header's three status tiles for `month`, and the lists they filter to:
 * cash: the cash or debit part of every overspent category, with card purchases the card has been paid
 * for since (overspendSplit's paid part: that cash is gone too) (what has to be covered now; card debt never
 * counts, nor card debt that already rolls to the payoff category before `month`); cashCats [{ r, ...parts }]
 * with a cash part, most cash first. card: everything overspent on budget cards and still owed there (the coverable card
 * parts and card debt that rolls before `month`); cardCats, those with any, most first. payoffDebt: the
 * payoff category's shortfall (moneyCheck), listed under On cards, not counted in either total.
 * check: Money check's bookkeeping items (no overspending, no payoff debt): { uncategorized, dups,
 * cardDebt, staleBorrow, count }. when: cardRollWhen (null: the card parts don't move by themselves).
 * Category order ties break by name, so the list doesn't jump.
 */
export function statusTiles(data, month, mc = moneyCheck(data, month)) {
  const cats = mc.overspent.map(r => ({ r, ...overspendParts(data, month, r) }));
  const byName = (a, b) => a.r.name.localeCompare(b.r.name);
  const cashCats = cats.filter(x => x.cash > 0).sort((a, b) => b.cash - a.cash || byName(a, b));
  const cardCats = cats.filter(x => x.card > 0).sort((a, b) => b.card - a.card || byName(a, b));
  const check = { uncategorized: mc.uncategorized.length, dups: mc.dups.length, cardDebt: mc.cardDebt.length, staleBorrow: mc.staleBorrow ? 1 : 0 };
  check.count = check.uncategorized + check.dups + check.cardDebt + check.staleBorrow;
  return {
    cash: cashCats.reduce((t, x) => t + x.cash, 0), card: cardCats.reduce((t, x) => t + x.card, 0),
    cashCats, cardCats, payoffDebt: mc.payoffDebt, check, when: cardRollWhen(data, month),
  };
}

// ---- Card payments: minimums to fund, and money set aside in the payoff category ------------------
// Everything here is worked out by simulation on a changed copy of the data (withAssign), with the same
// math the screens use (monthView, coverageAll), so what a button says is what its write then does.
// Nothing is written and no new prefs are read.

/** The payoff category's row in `month` (monthView), or null without one. */
function payoffRowOf(data, month) {
  const id = rollSettings(data).payoff;
  return id ? monthView(data, month).groups.flatMap(g => g.rows).find(r => r.id === id) || null : null;
}
/** `data` with `delta` more (or, negative, less) assigned to the payoff category in `month`. */
function withPayoffDelta(data, month, delta) {
  if (!delta) return data;
  // The last few copies are kept per data: a search (payoffUnassignFor) and the sheet that then shows its
  // answer (payoffShift) ask for the same one, and the screens' math is cached by the copy's identity.
  let kept = deltaMemo.get(data);
  if (!kept) deltaMemo.set(data, kept = new Map());
  const key = month + '|' + delta;
  let d = kept.get(key);
  if (d) return d;
  const id = rollSettings(data).payoff;
  const now = data.months.filter(b => b.category_id === id && b.month === month && !b.deleted).reduce((t, b) => t + safeCents(b.assigned), 0);
  d = withAssign(data, id, month, now + delta);
  if (kept.size >= 8) kept.delete(kept.keys().next().value);
  kept.set(key, d);
  return d;
}
const deltaMemo = new WeakMap();

/**
 * What to add to the payoff category's Assigned in `month` so that `x` more counts there: its Available
 * rises by exactly x, and Ready to Assign falls by exactly x. Almost always x itself. After a card payment
 * in `month` that went beyond what was set aside, that payment came out of Ready to Assign, and the math
 * (payoffHeld) counts money assigned in the same month as used by it first: that part of an assignment
 * changes nothing anyone sees (not the category's Available, not Ready to Assign, not a card's Ready to
 * pay), so it's assigned on top. Found against the data as it is (the smallest assignment whose Available
 * rises by x), not by assuming where the unseen part lies: it's at the front normally, but behind the
 * hole a negative assignment in `month` leaves. Every write INTO the payoff category that names an amount
 * goes through this (assignedAfterAdd), so the amount the screen states is the amount that moves.
 * That holds as seen from `month`. Money assigned in a month is there for that month's payments and every
 * later one (payoffHeld walks in date order), so the unseen part is a matter of where the assignment is
 * written: it's used on this month's page only (payoffFundable). Written on an earlier month's page it
 * would also re-label payments made since; on a later one, this month carries it in full.
 */
export function payoffAssignFor(data, month, x) {
  if (!(x > 0)) return 0;
  const row = payoffRowOf(data, month);
  if (!row || !(row.paid_down > 0)) return x;
  const rise = y => payoffRowOf(withPayoffDelta(data, month, y), month).available - row.available;
  if (rise(x) >= x) return x;
  // rise(y) never falls, and grows by 0 or 1 per cent, staying at most paid_down behind y.
  let lo = x, hi = x + row.paid_down;
  for (let i = 0; i < 40 && rise(hi) < x; i++) { lo = hi; hi += Math.max(row.paid_down, x); }
  while (hi - lo > 1) { const mid = lo + Math.floor((hi - lo) / 2); if (rise(mid) >= x) hi = mid; else lo = mid; }
  return hi;
}
/**
 * Whether money can be put INTO the payoff category on `month`'s page (Add, Move… in, Fund, Fill to
 * targets): on this month's (`now`) only. On another month's page, later or earlier, no assignment costs
 * that month and this one the same amount (see payoffAssignFor), so those actions aren't offered there: the
 * page points to this month's instead. (A typed Assigned is still written as typed. fillToTargets still
 * lists the category for an earlier month, written literally; the screens that fill an earlier month, the
 * Budget page's chip and Review's "Fill to targets", leave it out, as they do from "Assign like".)
 */
export const payoffFundable = (month, now = ym()) => month === now;
/**
 * A category's Assigned in `month` after `cents` more is added to it for real: for the payoff category,
 * payoffAssignFor's amount (on this month's page; on another month's, where adding to it isn't offered, just `cents`).
 */
export function assignedAfterAdd(data, month, row, cents, now = ym()) {
  return row.assigned + (row.id === rollSettings(data).payoff && payoffFundable(month, now) ? payoffAssignFor(data, month, cents) : cents);
}

/**
 * Money that can be assigned to the payoff category in `month` without changing anything anyone sees
 * (see payoffAssignFor): the most that does. Every cent after it counts. 0 most of the time, and 0 when
 * the unseen part isn't at the front (a negative assignment in `month`).
 */
export function payoffAbsorb(data, month) {
  const row = payoffRowOf(data, month);
  if (!row || !(row.paid_down > 0)) return 0;
  return payoffAssignFor(data, month, 1) - 1;
}

/**
 * The payoff category's Assigned in `month`, split as `month`'s page shows it: { assigned, matched,
 * counts }. matched is the part of a positive Assigned that only matches card payments beyond what was set
 * aside (payoffAssignFor's unseen part: on that page it's in Assigned and nowhere else); counts is the
 * rest, which is in the category's Available. Payments use what's assigned first, so lowering Assigned
 * takes from counts first: Zero gives back exactly counts, and with counts 0 lowering it changes nothing
 * on that page. (This month's Ready to Assign always carries a later month's Assigned in full.)
 */
export function payoffMatched(data, month) {
  const row = payoffRowOf(data, month);
  if (!row || !(row.assigned > 0)) return { assigned: row ? row.assigned : 0, matched: 0, counts: 0 };
  const counts = Math.max(0, Math.min(row.assigned, row.available - payoffRowOf(withPayoffDelta(data, month, -row.assigned), month).available));
  return { assigned: row.assigned, matched: row.assigned - counts, counts };
}

const fundMemo = new WeakMap();
/**
 * Card payments that don't have their minimum behind them yet (Accounts' "Payments to fund"), for
 * `month` (this month) as of `t0`. A card is listed when it has debt, a minimum (the debt plan's:
 * entered, or estimated), less paid to it in `month` than that minimum, and Ready to pay below
 * target = min(minimum - paid this month, debt).
 * { payoff (the payoff category, or null), noPayoff, absorb (payoffAbsorb), fundAll, lines }, each line:
 *   id, name, min, minSet (false: estimated), debt, ready, paid (payments to it in `month`), target,
 *   short (target - ready), due (its next scheduled payment's date, or null), overdue (that date has
 *   passed), soon (due within 7 days), days (until due),
 *   fund: the smallest amount to fund into the payoff category after which this card is no longer short,
 *     or as near as funding gets it (0: funding can't help), to the cent, found by bisection over a
 *     simulation (Ready to pay never falls as funding rises), because money in the payoff category is
 *     shared minimums-first across every card: it can be more than `short`;
 *   first: where the part of `fund` beyond this card's own share goes: { other (to the category's
 *     shortfall that is no card's debt: cash spending filed there, or a negative assignment; it's filled
 *     before any card), cards (to other cards' Ready to pay) };
 *   refill: the part of `first` that is money taken back to Ready to Assign being put back (the payoff
 *     category assigned below $0.00: payoffHeld's takenBack; new money refills it before it reaches any
 *     card's minimum): { cards (of first.cards: other cards' Ready to pay that had come off for it), other
 *     (of first.other: the part no card showed) };
 *   mins: whether the rest of first.cards (first.cards - refill.cards) is other cards' minimum payments
 *     still to pay this month and nothing else (false in your own card order, or for a card left out of
 *     the debt plan (planOut): other cards' debt comes first there, not only their minimums);
 *   aheadOut: whether some of that rest reaches a card that isn't in the debt plan (for a planOut card:
 *     another left-out card is ahead of it, so "the cards in your debt plan" wouldn't be all of it);
 *   left: what stays short however much is funded (its debt isn't held in the payoff category), with
 *     uncat (its uncategorized purchases: { n, amount }) and overspent (cents of it in overspent
 *     categories) saying where that debt is.
 * fundAll: the smallest amount after which every line is as funded as funding gets it. Every line's fund
 * is at most fundAll, and fundAll at most the category's debt. refill: the part of fundAll that is
 * taken-back money being put back and reaches none of the fundable lines (cents).
 * A minimum met by payments this month is in no amount: the share-out (coverageAll) reserves a card's
 * minimum only as far as it's still to pay.
 * To fund x: assign payoffAssignFor(data, month, x) more to the payoff category (= absorb + x but for a
 * negative assignment in `month`); the Cover sheet's writes do (coverWrite).
 * Cached per data, month and day; treat it as read-only.
 */
export function paymentsToFund(data, month, t0 = today()) {
  const memo = dataMemo(fundMemo, [data.txs, data.months, data.accounts, data.categories, data.groups, data.prefs, data.scheduled]);
  const key = month + '|' + t0;
  let r = memo.get(key);
  if (!r) memo.set(key, r = computePaymentsToFund(data, month, t0));
  return r;
}
function computePaymentsToFund(data, month, t0) {
  const s = rollSettings(data);
  const payoff = s.payoff ? data.categories.find(c => c.id === s.payoff && !c.deleted) || null : null;
  const cov = coverageAll(data, month);
  const plan = Object.fromEntries(debtList(data).map(d => [d.id, d]));
  const lines = [];
  for (const a of data.accounts) {
    if (a.type !== 'credit' || !a.on_budget || a.closed || a.deleted) continue;
    const c = cov[a.id], d = plan[a.id];
    if (!c || !d || !(c.debt > 0) || !(d.min > 0)) continue;
    let paid = 0, n = 0, amount = 0;
    for (const t of data.txs) {
      if (t.account_id !== a.id || t.deleted) continue;
      if (t.transfer_id && t.amount > 0 && t.date.slice(0, 7) === month) paid += t.amount;
      if (!t.transfer_id && !t.category_id && t.amount < 0) { n++; amount -= t.amount; }
    }
    if (paid >= d.min) continue;
    const target = Math.min(d.min - paid, c.debt);
    if (c.ready >= target) continue;
    const next = (data.scheduled || []).filter(x => !x.deleted && x.transfer_to === a.id && x.next_date).map(x => x.next_date).sort()[0] || null;
    const days = next ? daysFrom(t0, next) : null;
    lines.push({
      id: a.id, name: a.name, min: d.min, minSet: d.minSet, debt: c.debt, ready: c.ready, paid, target, short: target - c.ready,
      due: next, days, overdue: next !== null && days < 0, soon: next !== null && days >= 0 && days <= 7,
      fund: 0, first: { other: 0, cards: 0 }, refill: { cards: 0, other: 0 }, mins: false, aheadOut: false, planOut: !!d.excluded, left: target - c.ready, uncat: { n, amount }, overspent: c.overspent || 0,
    });
  }
  // Overdue first, then by due date (cards with none last), then by name.
  lines.sort((x, y) => (x.due || '9999').localeCompare(y.due || '9999') || x.name.localeCompare(y.name));
  const out = { payoff, noPayoff: !payoff, absorb: 0, fundAll: 0, refill: 0, lines };
  const row = payoff ? payoffRowOf(data, month) : null;
  const deficit = row && row.available < 0 ? -row.available : 0;
  if (!lines.length || !deficit) return out;
  out.absorb = payoffAbsorb(data, month);
  // The simulation runs on what's assigned (y more in the payoff category); an amount to fund is what
  // that does to the category's Available (the part of y that counts: payoffAssignFor's other direction).
  const sims = new Map();
  const sim = y => {
    let r = sims.get(y);
    if (!r) { const d = withPayoffDelta(data, month, y); sims.set(y, r = { cov: coverageAll(d, month), counts: payoffRowOf(d, month).available - row.available, takenBack: payoffHeld(d, month).takenBack }); }
    return r;
  };
  const readyAt = (y, id) => sim(y).cov[id]?.ready || 0;
  // The most funding can do: the payoff category brought to $0.00 (more than that sets nothing more aside).
  const top = payoffAssignFor(data, month, deficit);
  const best = {};
  for (const l of lines) { best[l.id] = Math.min(l.target, Math.max(l.ready, readyAt(top, l.id))); l.left = l.target - best[l.id]; }
  // The smallest assignment with every card in `ls` at its best, by bisection: a card's Ready to pay
  // never falls as more is assigned, 0 isn't enough (each of `ls` is below its best) and `top` is. The
  // last cent of the smallest one raised a Ready to pay, so it counts, and what counts of it is the
  // smallest amount to fund.
  const solve = ls => {
    const ok = y => ls.every(l => readyAt(y, l.id) >= best[l.id]);
    let lo = 0, hi = top;
    while (hi - lo > 1) { const mid = lo + Math.floor((hi - lo) / 2); if (ok(mid)) hi = mid; else lo = mid; }
    return hi;
  };
  const can = lines.filter(l => best[l.id] > l.ready);
  const cards = data.accounts.filter(a => a.type === 'credit');
  // Where the part of an amount beyond the cards it's for (`own`) goes: other cards' Ready to pay, or
  // (what's left) the category's own shortfall; and how much of each is taken-back money put back (a
  // card's `back` in coverageAll falling), which comes before any card's minimum.
  const tb0 = payoffHeld(data, month).takenBack, byPlan = data.prefs?.roll_fund_by_plan !== '0';
  const paidIn = {};
  for (const t of data.txs) if (t.transfer_id && t.amount > 0 && !t.deleted && t.date.slice(0, 7) === month) paidIn[t.account_id] = (paidIn[t.account_id] || 0) + t.amount;
  const where = (y, own, fund) => {
    const s = sim(y);
    let mine = 0, mineBack = 0, others = 0, othersBack = 0, mins = byPlan, aheadOut = false;
    for (const a of cards) {
      const c0 = cov[a.id], c1 = s.cov[a.id];
      if (!c0 || !c1) continue;
      const up = Math.max(0, c1.ready - c0.ready), ref = Math.min(up, Math.max(0, (c0.back || 0) - (c1.back || 0)));
      if (own.has(a.id)) { mine += c1.ready - c0.ready; mineBack += ref; continue; }
      others += up; othersBack += ref;
      // Money of the category's own that reached this card: only its minimum still to pay, or more?
      const d = plan[a.id];
      if (up > ref && !(d && !d.excluded)) aheadOut = true;
      if (up > ref && (c1.fromPayoff || 0) > (d && !d.excluded ? Math.max(0, d.min - (paidIn[a.id] || 0)) : 0)) mins = false;
    }
    const other = Math.max(0, fund - mine - others);
    return { first: { cards: others, other }, refill: { cards: othersBack, other: Math.min(other, Math.max(0, tb0 - s.takenBack - mineBack - othersBack)) }, mins: mins && others > othersBack, aheadOut };
  };
  for (const l of can) {
    const y = solve([l]);
    l.fund = sim(y).counts;
    Object.assign(l, where(y, new Set([l.id]), l.fund));
  }
  if (can.length === 1) { out.fundAll = can[0].fund; out.refill = can[0].refill.cards + can[0].refill.other; }
  else if (can.length) { const y = solve(can), w = where(y, new Set(can.map(l => l.id)), out.fundAll = sim(y).counts); out.refill = w.refill.cards + w.refill.other; }
  return out;
}

/**
 * Money set aside for card payments in `month`: every budget card's Ready to pay (what its purchases'
 * categories paid for, and what the payoff category's money gives it), plus what the payoff category
 * holds that no card needs. { total, funded, spare, inPayoff, cards: [{ id, name, amount, ready, fromPayoff }] }:
 * amount = that card's Ready to pay (fromPayoff: the part of it from the payoff category's money,
 * coverageAll), funded = their sum, spare = the category's Available above $0.00, inPayoff = the part of
 * the total that is the payoff category's own money (the cards' fromPayoff and spare: what was assigned
 * or covered into it and not used by a payment yet). total is what can be taken back to Ready to Assign
 * (payoffTakeable).
 */
export function payoffSetAside(data, month) {
  const row = payoffRowOf(data, month);
  const out = { total: 0, funded: 0, spare: 0, inPayoff: 0, cards: [] };
  if (!row) return out;
  const cov = coverageAll(data, month);
  for (const a of data.accounts) {
    const c = cov[a.id];
    if (a.type !== 'credit' || !a.on_budget || !(c?.ready > 0)) continue;
    out.cards.push({ id: a.id, name: a.name, amount: c.ready, ready: c.ready, fromPayoff: c.fromPayoff || 0 });
    out.funded += c.ready;
    out.inPayoff += c.fromPayoff || 0;
  }
  out.spare = Math.max(0, row.available);
  out.inPayoff += out.spare;
  out.total = out.funded + out.spare;
  return out;
}

/**
 * How much to lower the payoff category's Assigned in `month` (this month) so that `x` leaves it: its
 * Available falls by exactly x, and Ready to Assign rises by exactly x. Almost always x itself. The mirror
 * of payoffAssignFor: money assigned this month that a payment made this month has used isn't there to take
 * (lowering Assigned by it only turns that payment into one beyond what was set aside, which changes
 * nothing anyone sees), so the assignment is lowered past it. Found against the data as it is (the
 * smallest lowering whose fall is x); null when no lowering gives exactly x.
 * fall(y), what lowering by y takes off the category's Available, never falls as y grows and grows by 0
 * or 1 per cent: fall(y) = y less what payments made in `month` had used of the money set aside and now
 * take out of Ready to Assign instead (payoffHeld's paidDown). That part is never more than the cards'
 * transactions in `month` and what rolled in it come to, so x plus that much is always far enough; from
 * there, coming down by what fall is over x never undershoots (a cent less lowers fall by a cent at
 * most) and lands on a lowering that gives exactly x in a step or two, whatever the amount typed. It's
 * the smallest one when a cent less gives less; otherwise (fall stands still at x for a stretch) the
 * smallest is found by bisection below it. A handful of simulations for any amount, where stepping up
 * from x by what's still missing took one per `x` cents of used money (QA D2).
 */
function payoffUnassignFor(data, month, x) {
  if (!(x > 0)) return 0;
  const row = payoffRowOf(data, month);
  if (!row) return null;
  const fall = y => row.available - payoffRowOf(withPayoffDelta(data, month, -y), month).available;
  let lo = x, f = fall(x);   // lo: the biggest lowering known to give less than x
  if (f === x) return x;
  if (f > x) return null;
  let hi = x + payoffUsedBound(data, month), fh = fall(hi);
  for (let i = 0; i < 40 && fh < x; i++) { lo = hi; hi *= 2; fh = fall(hi); }
  if (fh < x) return null;
  for (let i = 0; i < 4 && fh > x && hi - (fh - x) > lo; i++) { hi -= fh - x; fh = fall(hi); }
  // The usual end: exactly x here, and less a cent below.
  if (fh === x && hi - lo > 1) { const below = fall(hi - 1); if (below < x) lo = hi - 1; else { hi -= 1; fh = below; } }
  while (hi - lo > 1) { const mid = lo + Math.floor((hi - lo) / 2), fm = fall(mid); if (fm >= x) { hi = mid; fh = fm; } else lo = mid; }
  return fh === x ? hi : null;
}
/**
 * No more than this much of the money set aside can have been used in `month`: every transaction on a
 * budget card in `month`, whichever way it goes (payments and refunds use it; a purchase on a card in
 * credit can), plus what rolled in `month` (a roll counts what a payment had already paid as used).
 */
function payoffUsedBound(data, month) {
  const cards = new Set(data.accounts.filter(a => a.type === 'credit' && a.on_budget).map(a => a.id));
  let sum = 0;
  for (const t of data.txs) if (cards.has(t.account_id) && t.date.slice(0, 7) === month) sum += Math.abs(safeCents(t.amount));
  for (const x of Object.values(jsonObject(data.prefs?.[rollKey(month)]) || {})) if (x > 0) sum += safeCents(x);
  return sum;
}
/** What a take-back of `x` on `month`'s page lowers the payoff category's Assigned by there: x, or on this month's page payoffUnassignFor's amount (null: can't be taken exactly). */
const takeWrite = (data, month, x, now) => (month === now ? payoffUnassignFor(data, month, x) : x);

/**
 * The most, up to `cap`, that taking back on `month`'s page gives back in full: Ready to Assign (before
 * borrows) rises by exactly that much on that month's page and on this month's (`now`), and the set-aside money falls by it
 * (this month's; on a later month's page, that page's). Money set aside in an earlier month and used by a payment
 * since doesn't come back (lowering that assignment only turns the payment into one beyond what was set
 * aside), so it's found by simulation: the first cents come back in full, and past the last one that
 * does, none.
 */
function payoffStillThere(data, month, cap, now) {
  if (!(cap > 0)) return 0;
  const at = month < now ? now : month;   // where the money is seen to leave: this month, or the later page itself
  // Measured before borrows (rta_raw): in a month that has borrowed from a later one, the first cents taken
  // back repay that borrow, so the Ready to Assign shown rises by less (payoffShift's repays says by how much).
  const r0 = monthView(data, month).rta_raw, n0 = monthView(data, now).rta_raw, s0 = payoffSetAside(data, at).total;
  const ok = x => {
    const y = takeWrite(data, month, x, now);
    if (y === null) return false;
    const d = withPayoffDelta(data, month, -y);
    return monthView(d, month).rta_raw - r0 === x && monthView(d, now).rta_raw - n0 === x && s0 - payoffSetAside(d, at).total === x;
  };
  if (ok(cap)) return cap;
  if (!ok(1)) return 0;
  let lo = 1, hi = cap;
  while (hi - lo > 1) { const mid = lo + Math.floor((hi - lo) / 2); if (ok(mid)) lo = mid; else hi = mid; }
  return lo;
}

const takeMemo = new WeakMap();
/**
 * How much of the money set aside for card payments can be taken back to Ready to Assign on `month`'s
 * page: { total (payoffSetAside's), here, earlier, at }.
 * This month (`now`) it's all of it: the cards' Ready to pay, whether it comes from their purchases'
 * categories or from the payoff category's money, and what the category holds that no card needs. (Less
 * only where it can't be taken to the cent: payoffStillThere.)
 * In a later month it's only what was assigned to the payoff category in that month itself and is still
 * its own money there (inPayoff): taking more would leave a negative assignment there, and this month
 * would still show that money behind the cards while its Ready to Assign rose (the same money shown
 * twice). The rest (earlier = total - here) sits in
 * an earlier month: `at` is the page to take it back on (the nearest earlier month that has some of its
 * own, else this month); null when there's none.
 * In an earlier month it's what is still set aside now: at most that page's amount and this month's, and
 * no more than comes back in full (payoffStillThere). total - here of that page's money has been used by a
 * payment or taken back since (earlier is 0, at null: this month's page shows what's set aside now).
 * Cached per data, month and `now`; read-only.
 */
export function payoffTakeable(data, month, now = ym()) {
  const memo = dataMemo(takeMemo, [data.txs, data.months, data.accounts, data.categories, data.groups, data.prefs]);
  const key = month + '|' + now;
  let r = memo.get(key);
  if (!r) memo.set(key, r = computeTakeable(data, month, now));
  return r;
}
function computeTakeable(data, month, now) {
  const page = payoffSetAside(data, month), total = page.total;
  if (month === now) return { total, here: payoffStillThere(data, month, total, now), earlier: 0, at: null };
  if (month < now) return { total, here: payoffStillThere(data, month, Math.min(total, payoffSetAside(data, now).total), now), earlier: 0, at: null };
  const own = m => Math.max(0, payoffRowOf(data, m)?.assigned || 0);
  const mine = m => Math.min(payoffSetAside(data, m).inPayoff, own(m));
  const here = payoffStillThere(data, month, mine(month), now);
  let at = null;
  if (total > here) { at = addMonths(month, -1); while (at > now && !(mine(at) > 0)) at = addMonths(at, -1); }
  return { total, here, earlier: total - here, at };
}

/**
 * What changing the money set aside for card payments in `month` by `delta` does, by simulation: delta > 0
 * funds that much more into the payoff category (payoffAssignFor's assignment, as a Fund writes), delta < 0
 * takes that much back to Ready to Assign (at most payoffTakeable's `here`: this month all that's set
 * aside, in a month after `now` what was assigned in that month, in a month before it what's still set
 * aside now). A take-back is a lower assignment in the payoff category, below $0.00 when it takes more
 * than the category's own money: the cards' balances and every other category stay as they are, and the
 * part of a balance no longer set aside is the payoff category's shortfall, to fund like any card debt.
 * { delta (as applied), assigned (the category's Assigned in `month` after it: what to write), at, rta,
 * rtaAfter, repays, repaysNext, cards: [{ id, name, before, after }] } with the cards whose Ready to pay
 * changes, in account order. rta, rtaAfter and the cards are `at`'s: `month`'s own, or for an earlier month
 * this month's (`now`), which is what the change does to the budget as it stands.
 * rta and rtaAfter are Ready to Assign as shown. A take-back always frees -delta (Ready to Assign before
 * borrows rises by it), but where `at` has borrowed from a later month the first of it repays that:
 * repays is that part (repaysNext of it to the month after `at`), and rtaAfter - rta = -delta - repays.
 */
export function payoffShift(data, month, delta, now = ym()) {
  const row = payoffRowOf(data, month);
  const at = month < now ? now : month;
  const v = monthView(data, at);
  if (!row) return { delta: 0, assigned: 0, at, rta: v.ready_to_assign, rtaAfter: v.ready_to_assign, repays: 0, repaysNext: 0, cards: [] };
  if (delta < 0) delta = -Math.min(-delta, payoffTakeable(data, month, now).here) || 0;
  const extra = delta > 0 ? payoffAssignFor(data, month, delta) : delta < 0 ? -(takeWrite(data, month, -delta, now) ?? -delta) : 0;
  const after = withPayoffDelta(data, month, extra);
  const c0 = coverageAll(data, at), c1 = coverageAll(after, at);
  const cards = [];
  for (const a of data.accounts) {
    if (a.type !== 'credit') continue;
    const before = c0[a.id]?.ready || 0, then = c1[a.id]?.ready || 0;
    if (before !== then) cards.push({ id: a.id, name: a.name, before, after: then });
  }
  // A take-back in a month that has borrowed from a later one repays that first: the borrows counted in
  // `at`'s Ready to Assign (monthView: as much as the month needs to reach $0.00) shrink as it needs less.
  const v1 = monthView(after, at), lent = x => x.ready_to_assign - x.rta_raw;
  const repays = delta < 0 ? Math.max(0, lent(v) - lent(v1)) : 0;
  const repaysNext = repays ? Math.max(0, Math.min(repays, v.borrowed_from_next - v1.borrowed_from_next)) : 0;
  return { delta, assigned: row.assigned + extra, at, rta: v.ready_to_assign, rtaAfter: v1.ready_to_assign, repays, repaysNext, cards };
}

/** What `month`'s Ready to Assign counts of money borrowed from later months (monthView): a take-back there repays it first. */
export const payoffBorrowed = (data, month, now = ym()) => { const v = monthView(data, month < now ? now : month); return Math.max(0, v.ready_to_assign - v.rta_raw); };

/** Whose money a take-back repays (payoffShift's repays): "January's money that December borrowed". */
const repaidWho = sh => (sh.repaysNext === sh.repays
  ? `${monthLabel(addMonths(sh.at, 1)).split(' ')[0]}'s money that ${monthLabel(sh.at).split(' ')[0]} borrowed`
  : `later months' money that ${monthLabel(sh.at).split(' ')[0]} borrowed`);
/**
 * A take-back's (payoffShift, delta < 0) repayment in words, for the sheets' effect line: "$50.00 goes back to
 * January's money that December borrowed" ('' when it repays nothing).
 */
export const payoffRepayLine = sh => (sh.repays > 0 ? `${fmt(sh.repays)} goes back to ${repaidWho(sh)}` : '');
/**
 * Where a take-back's (payoffShift, delta < 0) money goes, for a toast or a history label, `to` being the
 * word or arrow before each place: "to Ready to assign"; all of it repaying a borrow, "to January's money
 * that December borrowed"; part of it, ": $161.38 to January's money that December borrowed, $857.78 to
 * Ready to assign".
 */
export function takeBackWhere(sh, to = 'to') {
  const gain = sh.rtaAfter - sh.rta;
  if (!(sh.repays > 0)) return ` ${to} Ready to assign`;
  if (!(gain > 0)) return ` ${to} ${repaidWho(sh)}`;
  return `: ${fmt(sh.repays)} ${to} ${repaidWho(sh)}, ${fmt(gain)} ${to} Ready to assign`;
}

/**
 * What a card's coverage (coverageAll) shows of the payoff category's shortfall, in words, for Accounts'
 * "not covered by the budget" line: [{ amount, text }], the sentence being fmt(amount) + text. Card
 * overspending rolled there is named as rolled; the card's share of the money taken back to Ready to
 * Assign (the coverage's `back`, a part of its `rolled`) as not set aside because of the take-back; a card
 * with both gets both. The take-back is one amount for all cards, taken off the oldest purchases with money set aside first
 * (coverageAll), so the share can sit on a card no take-back lowered: the words never say it was this card's money.
 */
export function payoffDebtLines(c, payoffName) {
  const name = payoffName || 'your payoff category', back = Math.max(0, Math.min(c?.back || 0, c?.rolled || 0)), rolled = (c?.rolled || 0) - back;
  const out = [];
  if (rolled > 0) out.push({ amount: rolled, text: ` is card overspending rolled into ${name}: fund it on the Budget tab. ` });
  if (back > 0) out.push({ amount: back, text: " isn't set aside because money for card payments was taken back to Ready to assign (one amount for all your cards): fund it on the Budget tab. " });
  return out;
}

/** payoffShift's cards as a sentence: "Visa Demo's Ready to pay drops to $160.00; Store card's to $0.00." ('' when none changes). */
export function payoffShiftLine(sh) {
  if (!sh.cards.length) return '';
  const word = sh.delta < 0 ? 'drops' : 'rises';
  return sh.cards.map((c, i) => (i ? `${c.name}'s to ${fmt(c.after)}` : `${c.name}'s Ready to pay ${word} to ${fmt(c.after)}`)).join('; ') + '.';
}

/** "$1,050.00 you took back to Ready to assign is refilled first": the words on a Payments to fund row for the part of a Fund amount that puts taken-back money back (paymentsToFund's refill). The Fund sheet says it its own way (refillPartWords). */
export const refillWords = cents => `${fmt(cents)} you took back to Ready to assign is refilled first`;
/**
 * The Fund sheet's words for the taken-back money a Fund amount puts back (`back`), `shown` of it being in the
 * rises of the `cards` cards whose figures follow in the same line. The amount is part of those figures, not
 * something before them, and the words say so, in one of three shapes:
 * all of it in the figures: "$405.28 of the amount puts back money you took back to Ready to assign: it is part of the
 * cards' figures that follow, not on top of them";
 * part of it: "$163.49 of the amount puts back money you took back to Ready to assign: $25.22 of it is in the cards'
 * figures that follow, the rest shows on no card";
 * none of it (or no card listed): "$50.00 of the amount puts back money you took back to Ready to assign and shows on
 * no card". With one card listed it's "the card's figure that follows".
 */
export function refillPartWords(back, shown, cards) {
  const lead = `${fmt(back)} of the amount puts back money you took back to Ready to assign`;
  const inCards = cards > 0 ? Math.max(0, Math.min(shown, back)) : 0;
  if (!(inCards > 0)) return `${lead} and shows on no card`;
  const figures = cards === 1 ? "the card's figure that follows" : "the cards' figures that follow";
  if (inCards === back) return `${lead}: it is part of ${figures}, not on top of ${cards === 1 ? 'it' : 'them'}`;
  return `${lead}: ${fmt(inCards)} of it is in ${figures}, the rest shows on no card`;
}
/** "Card payoff is $50.00 overspent apart from its card debt, and that's filled first": the words for the part of a Fund amount that fills the payoff category's own shortfall (cash spending filed there, or a negative assignment: no card's debt). */
export const payoffOwnWords = (cents, name) => `${name || 'Your payoff category'} is ${fmt(cents)} overspent apart from its card debt, and that's filled first`;
/**
 * The Fund sheet's line for funding `amount` toward these cards' minimums: whose minimum it is, and where
 * all of the amount goes: the payoff category's own shortfall (no card's debt), filled before any card; all
 * the taken-back money this amount puts back, with how much of it is in the cards' figures that follow
 * (refillPartWords: it is part of them, not an amount on top); and each card's Ready to pay after it. Each
 * sentence only when its amount isn't $0.00. They account for the whole amount: it is the cards' rises, the
 * own shortfall, and the part of the taken-back money said to show on no card.
 */
export function fundNote(data, month, amount, names) {
  const who = names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  const after = withPayoffDelta(data, month, payoffAssignFor(data, month, amount));
  const back = Math.max(0, payoffHeld(data, month).takenBack - payoffHeld(after, month).takenBack);
  // As paymentsToFund's `where`: what reaches no card is taken-back money no card showed, then the category's own shortfall.
  const c0 = coverageAll(data, month), c1 = coverageAll(after, month);
  let rises = 0, shown = 0;
  for (const id of Object.keys(c1)) { const up = Math.max(0, c1[id].ready - (c0[id]?.ready || 0)); rises += up; shown += Math.min(up, Math.max(0, (c0[id]?.back || 0) - (c1[id].back || 0))); }
  const none = Math.max(0, amount - rises), own = none - Math.min(none, Math.max(0, back - shown));
  const s = rollSettings(data), payoff = s.payoff ? data.categories.find(c => c.id === s.payoff && !c.deleted) : null;
  // The figures that follow are payoffShift's cards: what of the taken-back money put back is in their rises.
  const sh = payoffShift(data, month, amount);
  let listed = 0;
  for (const c of sh.cards) listed += Math.min(Math.max(0, c.after - c.before), Math.max(0, (c0[c.id]?.back || 0) - (c1[c.id]?.back || 0)));
  return `For ${who}'s minimum payment${names.length === 1 ? '' : 's'}. ${own > 0 ? payoffOwnWords(own, payoff?.name) + '. ' : ''}${back > 0 ? refillPartWords(back, listed, sh.cards.length) + '. ' : ''}${payoffShiftLine(sh)}`.trim();
}

/**
 * Takes `amount` of the money set aside for card payments back to Ready to Assign: a lower assignment in
 * the payoff category in `month` (payoffShift's), one history batch (Undo puts it back). At most
 * payoffTakeable's `here` (in a month after `now`, only what was assigned in that month; in a month before
 * it, only what's still set aside now). Returns the amount taken.
 */
export async function takeBackFromPayoff(data, month, amount, now = ym()) {
  if (isClosedMonth(data, month)) throw new Error(`${monthLabel(month)} is closed`);
  const row = payoffRowOf(data, month);
  const sh = payoffShift(data, month, -Math.max(0, amount), now);
  if (!row || !(sh.delta < 0)) return 0;
  beginBatch(`Took ${fmt(-sh.delta)} back from ${row.name}${takeBackWhere(sh)}`);
  try { await assign(row.id, month, sh.assigned); } finally { endBatch(); }
  return -sh.delta;
}

// A one-shot request for the Budget tab to open on one of its status tiles' lists (from another screen).
let wantTile = null;
/** Opens the Budget tab's list for a status tile ('cash', 'card' or 'check'): call it, then go to #/budget. */
export const goTile = k => { wantTile = k; try { dispatchEvent(new CustomEvent('budget:gotile', { detail: k })); } catch {} };
/** The tile asked for by goTile, once (null when none). */
export const takeTile = () => { const k = wantTile; wantTile = null; return k; };

/** Clears the part of a "take from next month" that no longer covers anything. */
export async function clearStaleBorrow(sb, data) {
  const month = addMonths(sb.month, -1);
  beginBatch(`Cleared a leftover ${fmt(sb.extra)} taken from next month`);
  try {
    await assign(BORROW, sb.month, -sb.used);
    if (data) await setPref(borrowKey(month), JSON.stringify(borrowItems(data, month).items.filter(x => x.owed > 0).map(keepBorrow)));
  } finally { endBatch(); }
}

// ---- Money borrowed from next month ------------------------------------------
/** The record of what a month's borrows from the next month covered: household_prefs "borrow:<month>". */
export const borrowKey = month => 'borrow:' + month;
/** A borrow item as it's written back to the log: what's still owed. */
const keepBorrow = x => ({ cat: x.cat, amount: x.owed, date: x.date });
/**
 * What `month` borrowed from the next month, and what for: { owed, items: [{ cat, name, date, amount,
 * owed }] }. owed is what still counts (money that came in later has paid the oldest back first). Borrows
 * from before this was recorded show as one item with no category.
 */
export function borrowItems(data, month) {
  const owed = monthView(data, month).borrowed_from_next;
  let log = []; try { log = JSON.parse(data.prefs?.[borrowKey(month)] || '[]'); } catch {}
  const name = id => data.categories.find(c => c.id === id)?.name || 'A deleted category';
  const total = log.reduce((s, x) => s + x.amount, 0);
  let repaid = Math.max(0, total - owed);
  const items = log.map(x => { const r = Math.min(repaid, x.amount); repaid -= r; return { ...x, name: name(x.cat), owed: x.amount - r }; });
  if (owed > total) items.push({ cat: null, name: 'Overspending', date: null, amount: owed - total, owed: owed - total });
  return { owed, items };
}

/** Undoes one borrow item: the category gives back what's still owed (it's overspent again), and the borrow shrinks. */
export async function undoBorrow(data, month, item) {
  const v = monthView(data, month);
  const row = v.groups.flatMap(g => g.rows).find(r => r.id === item.cat);
  const { items } = borrowItems(data, month);
  beginBatch(`Undid ${fmt(item.owed)} from ${new Date(addMonths(month, 1) + '-15').toLocaleString(undefined, { month: 'long' })}'s money${row ? ' for ' + row.name : ''}`);
  try {
    if (row) await assign(row.id, month, row.assigned - item.owed);
    await assign(BORROW, addMonths(month, 1), -(v.borrowed_from_next - item.owed));
    await setPref(borrowKey(month), JSON.stringify(items.filter(x => x !== items.find(y => y.cat === item.cat && y.date === item.date)).filter(x => x.owed > 0 && x.cat).map(keepBorrow)));
  } finally { endBatch(); }
}

// ---- Where covers came from ------------------------------------------------------
/**
 * household_prefs "covers:<month>": [{ to, from ('rta', 'next' or a category id), amount, date, part?, acct?, assignedAfter? }],
 * newest last; assignedAfter is `to`'s assigned right after the cover (ordinary covers logged before
 * 1.75.0 have none). part 'cash' marks a cover of only the cash part;
 * part 'card' with acct (a credit card's account id) a cover of only that card's part (with paid: 1, of
 * purchases on that card paid since, which were covered as part of the cash part); part 'here' a
 * whole-category cover in a later month with rolling on, capped to leave out card debt that rolls
 * before it (it pays cash, then that month's card pieces).
 */
export const coverKey = month => 'covers:' + month;
/**
 * This month's covers into and out of a category that are still in effect: { got: [...], gave: [...] }
 * (newest first). A cover the user took back by lowering the receiving category's assignment by hand
 * isn't listed: one with assignedAfter as far as its band is still there (coverBands, as the ledger
 * counts part covers); one without (an ordinary cover), newest first, as far as the category's assigned
 * in `month` still holds it. A part cover is listed exactly when the ledger counts it (its band among the
 * month's part covers alone, as ledgerPrefs reads them). Covers from next month's money are always listed (BorrowNote shows what of
 * them is still owed).
 */
export function coverNotes(data, month, catId) {
  let log = []; try { log = JSON.parse(data.prefs?.[coverKey(month)] || '[]'); } catch {}
  if (!Array.isArray(log)) log = [];
  const inEffect = new Set();
  for (const to of new Set(log.map(x => x.to))) {
    const mine = log.filter(x => x.to === to && x.from !== 'next');
    const assigned = data.months.filter(b => b.category_id === to && b.month === month && !b.deleted).reduce((t, b) => t + (Number(b.assigned) || 0), 0);
    const amts = coverBands(mine, assigned);
    // Part covers as the ledger counts them: banded among the part covers alone (from any source), so
    // a later ordinary cover over the same band doesn't hide one the ledger still counts.
    const parts = log.filter(x => x.to === to && isPartCover(x)), partAmts = coverBands(parts, assigned);
    const partAmt = new Map(parts.map((x, k) => [x, partAmts[k]]));
    let room = Math.max(0, assigned);
    for (let k = mine.length - 1; k >= 0; k--) {
      const a = partAmt.has(mine[k]) ? partAmt.get(mine[k]) : mine[k].assignedAfter == null ? Math.min(amts[k], room) : amts[k];
      room = Math.max(0, room - a);
      if (a > 0) inEffect.add(mine[k]);
    }
  }
  log = log.filter(x => x.from === 'next' || inEffect.has(x));
  const name = id => (id === 'rta' ? 'Ready to assign'
    : id === 'next' ? new Date(addMonths(month, 1) + '-15').toLocaleString(undefined, { month: 'long' }) + "'s money"
      : data.categories.find(c => c.id === id)?.name || 'a deleted category');
  const got = log.filter(x => x.to === catId).map(x => ({ ...x, other: x.from, otherName: name(x.from) })).reverse();
  const gave = log.filter(x => x.from === catId).map(x => ({ ...x, other: x.to, otherName: name(x.to) })).reverse();
  return { got, gave };
}
/** Opens a category on the Budget tab (in `month`), from anywhere on it. */
export const goCat = (id, month) => dispatchEvent(new CustomEvent('budget:gocat', { detail: { id, month } }));

// ---- Loan kinds and net worth -------------------------------------------------------
/** What kind of loan an account is (household_prefs loankind:<id>), guessed from its name until set. */
export const LOAN_KINDS = [['car', 'Car', '🚗'], ['mortgage', 'Mortgage', '🏠'], ['student', 'Student', '🎓'], ['personal', 'Personal', '💵'], ['other', 'Other', '🏦']];
export function loanKind(data, a) {
  const set = data.prefs?.['loankind:' + a.id];
  if (set && LOAN_KINDS.some(k => k[0] === set)) return set;
  const n = (a.name || '').toLowerCase();
  return /mortgage|home|house|condo/.test(n) ? 'mortgage' : /car|auto|truck|van|vehicle|bolt|prius|civic|camry|ford|honda|toyota|tesla/.test(n) ? 'car' : /student|school|college/.test(n) ? 'student' : 'other';
}
export const loanIcon = (data, a) => (LOAN_KINDS.find(k => k[0] === loanKind(data, a)) || LOAN_KINDS[4])[2];
/** Whether an account counts in net worth (household_prefs networth:<id> = 0 leaves it out). */
export const inNetWorth = (data, id) => data.prefs?.['networth:' + id] !== '0';
