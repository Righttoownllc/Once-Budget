// Local-first data layer. Every table lives in IndexedDB (Dexie); writes go
// local first and into an outbox, then sync() pushes the outbox and pulls
// anything newer from the server. The UI never waits on the network.
import Dexie from 'dexie';
import { apiFetch, isLocal, isNative, haptic as deviceHaptic, budgetDbName, webServerBudget, switchBudget } from './platform.js';
import * as P from './platform.js';   // the server-budget binding below (v1.73.5)
import { missingBudgetText, conflictsText } from './synccard.js';
import { BOUND_META, MOVED_META, sameBudget, pinMismatchText, mainMovedText, browserMovedText } from './binding.js';
import { syncRetry, RETRY_FIRST } from './syncretry.js';

/**
 * Reload the app on purpose (after a restore, reset, budget switch…). Skips the browser's own
 * "Leave site?" box, which is only for really closing the tab with unsynced changes.
 */
export function reloadApp() { window.__appReloading = true; location.reload(); }
export const TABLES = ['accounts', 'category_groups', 'categories', 'budget_months', 'transactions', 'scheduled', 'payee_rules', 'household_prefs'];

export const db = new Dexie(budgetDbName());   // one database per budget on this phone
/** True if the open budget changed under this page (it must reload before touching data). */
export const budgetChanged = () => budgetDbName() !== db.name;
db.version(1).stores({
  accounts: 'id, name, type',
  category_groups: 'id, sort',
  categories: 'id, group_id',
  budget_months: 'id, [category_id+month], month',
  transactions: 'id, account_id, date, category_id, transfer_id',
  outbox: '++seq, tbl, row_id',
  meta: 'key',
});
db.version(2).stores({
  scheduled: 'id, next_date, account_id',
  payee_rules: 'id',
});
db.version(3).stores({
  history: '++seq, batch, ts',
});
db.version(4).stores({
  household_prefs: 'id',
});
export const getPref = async (key, dflt = null) => { const r = await db.household_prefs.get(key); return r && !r.deleted ? r.value : dflt; };
export const setPref = (key, value) => put('household_prefs', { id: key, value: String(value) });

// crypto.randomUUID is only available in secure contexts (https / localhost);
// on a plain LAN http:// address we fall back to a manual v4.
/** Short vibration: native haptics in the app, navigator.vibrate in a browser. */
export const haptic = deviceHaptic;

export const uuid = () => (crypto.randomUUID ? crypto.randomUUID()
  : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, c => (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16)));
export const now = () => Date.now();

// --- subscriptions so views re-render after any local write or sync ----
const listeners = new Set();
export const subscribe = fn => { listeners.add(fn); return () => listeners.delete(fn); };
// Inside atomically() the redraw waits for the commit: views read the database as they redraw, and a
// read started inside the transaction would join it (or fail, for a table outside it).
let quietDepth = 0;
const notify = () => { if (!quietDepth) listeners.forEach(fn => fn()); };
// Goes up whenever the budget's data (or its history) is written, by anything: views reload their
// data only then, not on every sync-status change (a sync with nothing new used to re-read every
// table and redraw the whole app, a stutter once a minute).
let dataVer = 1;
export const dataVersion = () => dataVer;
const bump = () => { dataVer++; };
// An in-memory copy of each budget table, kept current from every committed write, so a change
// doesn't mean re-reading thousands of transactions from storage (most of a save's time on a phone).
const mirror = {};   // table -> Map(id -> row), once read
// Applied as each write happens (so it's current before the save finishes and the screen redraws);
// if the write is then rolled back, the copy of every table that transaction wrote is dropped and read
// again from storage (rolledBack). Storage is the truth, so nothing a rolled-back change wrote can stay
// on the page, and whatever another, committed change wrote is read back with the rest. Kept per
// outermost transaction: a put() inside atomically() runs in a transaction nested in it, which gets
// no 'abort' of its own when the whole is rolled back (so the copy used to keep the rolled-back rows
// until the page reloaded).
const touched = new WeakMap();   // outermost transaction -> Set(tables it has written)
const stale = {};                // table -> goes up when its copy is dropped, or written while not read yet
const drop = t => { delete mirror[t]; stale[t] = (stale[t] || 0) + 1; };
const rootOf = tx => { while (tx?.parent) tx = tx.parent; return tx; };
/**
 * The transaction under `root` was rolled back: forget the copies of the tables it wrote. Called by
 * whoever ran it as soon as it fails (before views are told to redraw), and for everything else (a
 * sync, a first download, an abort the database made itself) from the transaction's own 'error', which
 * comes as it fails, before whoever awaits it hears of it, and 'abort', which comes a moment later; a
 * later call finds nothing left to do. Wrongly called for a change that was saved after all, it only
 * costs a read: the tables are read again from storage. The redraw is the caller's, as for any write.
 */
function rolledBack(root) {
  const set = root && touched.get(root);
  if (!set?.size) return;
  for (const t of set) drop(t);
  set.clear();
  bump();
}
const after = (tx, fn, t) => {
  fn(); bump();
  if (!mirror[t]) stale[t] = (stale[t] || 0) + 1;   // a read of the table under way may miss this write: it reads again
  const root = rootOf(tx);
  if (!root?.on) return;
  let set = touched.get(root);
  if (!set) { touched.set(root, set = new Set()); const gone = () => rolledBack(root); root.on('error', gone); root.on('abort', gone); }
  set.add(t);
};
/** Inside a transaction's function: the outermost transaction it runs in (for rolledBack). */
const currentRoot = () => rootOf(Dexie.currentTransaction);
for (const t of [...TABLES, 'history']) {
  const keep = TABLES.includes(t);
  db[t].hook('creating', function (key, obj, tx) { const row = { ...obj }; if (key != null && row.id == null) row.id = key; after(tx, () => keep && mirror[t]?.set(row.id, row), t); });
  db[t].hook('updating', function (mods, key, obj, tx) {
    const row = { ...obj };
    for (const [k, v] of Object.entries(mods)) { if (v === undefined) delete row[k]; else row[k] = v; }
    after(tx, () => keep && mirror[t]?.set(key, row), t);
  });
  db[t].hook('deleting', function (key, obj, tx) { after(tx, () => keep && mirror[t]?.delete(key), t); });
  const clear = db[t].clear.bind(db[t]); db[t].clear = () => { drop(t); bump(); return clear(); };
}
/** A table's rows that aren't deleted: from the in-memory copy, reading storage only the first time. */
export async function liveRows(t) {
  while (!mirror[t]) {
    const at = stale[t];
    const all = await db[t].toArray();
    // Dropped (a rollback, a clear) or written while this read was under way: what it read may be old.
    if (!mirror[t] && at === stale[t]) mirror[t] = new Map(all.map(r => [r.id, r]));
  }
  const out = [];
  for (const r of mirror[t].values()) if (!r.deleted) out.push(r);
  return out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));   // storage's order (by id), as before
}

// ---- history / undo -----------------------------------------------------------
// Every local write records {batch, ts, label, tbl, row_id, before, after}. Writes made
// inside beginBatch()/endBatch() share one batch id so a whole import or batch edit
// undoes as one step. Undo = re-put the `before` snapshots (or soft-delete if none).
let batchId = null, batchLabel = null, batchCount = 0;
export function beginBatch(label) { batchId = uuid(); batchLabel = label; batchCount = 0; return batchId; }
export function endBatch() { const id = batchId; batchId = null; batchLabel = null; return id; }
const HISTORY_MAX = 1000;
export function labelFor(tbl, row, before) {
  const verb = !before ? 'Added' : row.deleted && !before.deleted ? 'Deleted' : 'Edited';
  const money = c => (c < 0 ? '-' : '') + '$' + (Math.abs(c) / 100).toFixed(2);
  switch (tbl) {
    case 'transactions': return `${verb} ${row.payee || 'transaction'} ${money(row.amount)}`;
    case 'budget_months': return `Assigned ${money(row.assigned)} (${row.month})`;
    case 'categories': return `${verb} category ${row.name}`;
    case 'category_groups': return `${verb} group ${row.name}`;
    case 'accounts': return `${verb} account ${row.name}`;
    case 'scheduled': return `${verb} scheduled ${row.payee}`;
    case 'payee_rules': return `${verb} rule ${row.match}`;
    case 'household_prefs': {
      if (row.id.startsWith('card:')) {
        // Forget in Settings › Cards deletes the setting; Change points it at another account.
        const l4 = row.id.slice(5);
        if (row.deleted) return `Forgot card ••${l4}`;
        const to = before && !before.deleted && before.value !== row.value && mirror.accounts?.get(row.value)?.name;
        return to ? `Card ••${l4} now logs to ${to}` : `Remembered card ••${l4}`;
      }
      if (row.id.startsWith('icon:')) return 'Changed a category icon';
      if (row.id === 'setup:done') return 'Finished setup';
      if (row.id === 'debt:exclude') return 'Debt plan: debts included';
      if (row.id === 'reports:hide') return 'Reports: accounts shown';
      if (row.id === 'pay:schedule') return 'Changed when you get paid';
      if (row.id === 'reports:piehide') return 'Reports: categories in the spending chart';
      if (row.id === 'debt:strategy') return `Debt plan: ${row.value === 'avalanche' ? 'avalanche' : 'snowball'}`;
      if (row.id === 'debt:extra') return `Debt plan: extra $${((Number(row.value) || 0) / 100).toFixed(2)} a month`;
      if (row.id.startsWith('debt:')) return 'Debt plan: rate or minimum';
      if (row.id === 'closed_through') return row.value ? `Closed months through ${new Date(row.value + '-15').toLocaleString(undefined, { month: 'short', year: 'numeric' })}` : 'Reopened all months';
      return `Changed setting ${row.id.replace(/_/g, ' ')}`;
    }
    default: return `${verb} ${tbl}`;
  }
}
// Bookkeeping the app writes for itself (badges earned) isn't something you'd want Undo to reverse.
// Nor is a roll's per-card record written by itself (features.js backfillRollSplits: worked out from
// the budget, nothing a person did); written with a roll, inside its batch, it's undone with the roll.
const quiet = (tbl, row) => tbl === 'household_prefs' && (/^(badges?|capture|cards):/.test(row.id || '') || (!batchId && (row.id || '').startsWith('rolledby:')));
async function record(tbl, before, after) {
  if (quiet(tbl, after)) return;
  const label = batchLabel ? (batchCount++ === 0 ? batchLabel : null) : labelFor(tbl, after, before);
  await db.history.add({ batch: batchId || uuid(), ts: now(), label, tbl, row_id: after.id, before: before || null, after });
  const n = await db.history.count();
  if (n > HISTORY_MAX) { const old = await db.history.orderBy('seq').limit(n - HISTORY_MAX).primaryKeys(); await db.history.bulkDelete(old); }
}
/** Recent batches, newest first: [{batch, ts, label, count, tbls}] */
export async function historyList(limit = 60) {
  const rows = await db.history.orderBy('seq').reverse().limit(2000).toArray();
  const out = []; const idx = {};
  for (const r of rows) {
    let b = idx[r.batch];
    if (!b) { b = idx[r.batch] = { batch: r.batch, ts: r.ts, label: r.label, count: 0, undone: false }; out.push(b); }
    b.count++; if (r.label && !b.label) b.label = r.label; if (r.undone) b.undone = true;
    if (out.length > limit) break;
  }
  return out.slice(0, limit);
}
/** Reverse every change in a batch, newest first. Recorded as its own batch. */
export async function undoBatch(batch, label = null) {
  const rows = await db.history.where('batch').equals(batch).reverse().sortBy('seq');
  if (!rows.length) return 0;
  const was = rows.find(r => r.label)?.label || 'change';
  beginBatch(label || 'Undo: ' + was);
  try {
    for (const r of rows) {
      // fixMoney: an older version may have saved this copy with an amount that isn't a number
      // (NaN), which put() refuses; it goes back as $0 rather than stopping the Undo half way.
      if (r.before) await put(r.tbl, fixMoney(r.tbl, r.before));
      else await put(r.tbl, { ...r.after, deleted: 1 });
    }
  } finally { endBatch(); }
  for (const r of rows) await db.history.update(r.seq, { undone: true });
  return rows.length;
}
/**
 * The undo that Redo would reverse: the newest change, when it's an Undo that hasn't been redone.
 * { batch, label } (label: what it undid) or null.
 */
export async function redoable() {
  const l = await historyList(5);
  const top = l[0];
  return top && !top.undone && (top.label || '').startsWith('Undo: ') ? { batch: top.batch, label: top.label.slice(6) } : null;
}
/** Puts back what the last Undo took back (by undoing the undo), as one change. */
export async function redo() {
  const r = await redoable();
  return r ? undoBatch(r.batch, 'Redo: ' + r.label) : 0;
}

// ---- what you may change in a shared budget -----------------------------------------------
// The server says your level in this budget (role) and who you are to it (actor, what your
// transactions record as created_by). Offline budgets, and servers that don't tell people apart,
// have no limits. The server enforces the same rules; this keeps the app from making changes that
// would only be refused.
export const access = { role: null, actor: null };
/** Who you are in this budget (the server's name for you), or null offline. */
export function actorName() { return access.actor || null; }
export function setAccess(role, actor) {
  if (!role || (role === access.role && actor === access.actor)) return;
  access.role = role; access.actor = actor || null;
  setMeta('access', { role: access.role, actor: access.actor }).catch(() => {});
  notify();
}
/** You can change everything in this budget (owners, members, offline). */
export const canChangeAll = () => isLocal() || !access.role || access.role === 'owner' || access.role === 'member';
/** You can add purchases (everyone but view-only). */
export const canAddPurchases = () => canChangeAll() || access.role === 'spender';
export const LIMIT_MSG = () => (access.role === 'viewer' ? 'You can view this budget but not change it.' : 'You can add purchases and change the ones you added. Ask an owner for anything else.');
let lastLimitNote = 0;
function refuse() {
  if (Date.now() - lastLimitNote > 4000) { lastLimitNote = Date.now(); dispatchEvent(new CustomEvent('budget:limited', { detail: LIMIT_MSG() })); }
  const e = new Error(LIMIT_MSG()); e.limited = true; throw e;
}
/** null when allowed; 'quiet' for settings that simply aren't saved; otherwise refuses. */
function check(tbl, row, before) {
  if (canChangeAll()) return null;
  // "Add purchases" people share the tap-to-pay purchases they catch (capture:<id>), their own only.
  if (access.role === 'spender' && tbl === 'household_prefs' && String(row.id || '').startsWith('capture:')) {
    let by = null; try { by = JSON.parse((before || row).value || '{}').by; } catch {}
    if (!by || by === access.actor) return null;
  }
  if (tbl === 'household_prefs') return 'quiet';   // conveniences (remembered cards, badges): just not saved
  // "Add purchases": their own purchases only (money out, not a transfer), like the server.
  const purchase = r => !r || r.deleted || (!r.transfer_id && Number(r.amount) <= 0);
  if (access.role === 'spender' && tbl === 'transactions' && (!before || before.created_by === access.actor) && purchase(row) && purchase(before)) return null;
  refuse();
}

// ---- money columns: whole cents only ---------------------------------------------------------
// Every amount is stored as whole cents. A NaN saved once (a box holding just "-" or ".") used to
// zero a category's whole assignment history in the math, so nothing that isn't a number is ever
// written. A number that is just off whole cents (a fraction of a cent, or "-500" as text, as older
// data may hold, e.g. a scheduled bill) is rounded and saved, as the server does (db.js checkRow):
// refusing it would make that bill fail every time it's posted. optional: the column may also be
// empty (null: no target).
export const MONEY_COLUMNS = {
  budget_months: { assigned: false },
  transactions: { amount: false, tip_pending: true },
  scheduled: { amount: false },
  categories: { target: true },
};
export const BAD_AMOUNT_MSG = "That amount isn't a number, so it wasn't saved.";
/** `v` as whole cents (rounded; a numeric string read as a number), or undefined if it isn't a finite number. Same rules as the server's toInt. */
export function toCents(v) {
  let n;
  if (typeof v === 'number') n = v;
  else if (typeof v === 'string' && /^\s*-?\d+(\.\d+)?\s*$/.test(v)) n = Number(v);
  else return undefined;
  if (!Number.isFinite(n) || Math.abs(n) > Number.MAX_SAFE_INTEGER) return undefined;
  return Math.round(n) || 0;   // never -0
}
/** The first money column in `row` that isn't a number at all (so can't be saved), or null. Deleted rows aren't checked (so a bad one can still be removed). */
export function badMoney(tbl, row) {
  const cols = MONEY_COLUMNS[tbl];
  if (!cols || !row || row.deleted) return null;
  for (const [col, optional] of Object.entries(cols)) {
    if (!(col in row)) continue;
    const v = row[col];
    if (optional && v == null) continue;
    if (toCents(v) === undefined) return col;
  }
  return null;
}
/** `row` with its money columns as whole cents (rounded, numeric strings read), the same row if they already are. Columns that aren't numbers are left as they are (badMoney finds them). */
function roundMoney(tbl, row) {
  const cols = MONEY_COLUMNS[tbl];
  if (!cols || !row) return row;
  let out = row;
  for (const [c, optional] of Object.entries(cols)) {
    if (!(c in row) || (optional && row[c] == null) || Number.isSafeInteger(row[c]) && !Object.is(row[c], -0)) continue;
    const n = toCents(row[c]);
    if (n === undefined) continue;
    if (out === row) out = { ...row };
    out[c] = n;
  }
  return out;
}
/**
 * `row` with its money columns made whole cents: anything that isn't a number becomes 0 (a required
 * column) or null (an optional one), a fraction is rounded. For restores and imports (putMany), so a
 * backup holding a bad value (saved by an older version) still restores, with that one amount $0.
 */
export function fixMoney(tbl, row) {
  const cols = MONEY_COLUMNS[tbl];
  if (!cols || !row) return row;
  const out = roundMoney(tbl, row);
  if (!badMoney(tbl, { ...out, deleted: 0 })) return out;
  const fixed = out === row ? { ...row } : out;
  for (const [c, optional] of Object.entries(cols)) {
    if (!(c in fixed) || (optional && fixed[c] == null) || toCents(fixed[c]) !== undefined) continue;
    fixed[c] = optional ? null : 0;
  }
  return fixed;
}
let lastBadNote = 0;
function refuseBadMoney(tbl, row, col) {
  if (Date.now() - lastBadNote > 4000) { lastBadNote = Date.now(); dispatchEvent(new CustomEvent('budget:limited', { detail: BAD_AMOUNT_MSG })); }
  const e = new Error(`${BAD_AMOUNT_MSG} (${tbl}.${col} = ${row[col]})`); e.limited = true; e.badAmount = true; throw e;
}

export async function put(tbl, row) {
  if (budgetChanged()) { reloadApp(); throw new Error('Switching budgets'); }
  const bad = badMoney(tbl, row);
  if (bad) refuseBadMoney(tbl, row, bad);
  if (!row.deleted) row = roundMoney(tbl, row);
  const full = { deleted: 0, ...row, id: row.id || uuid(), updated_at: now() };
  const limited = access.role && !isLocal();
  if (limited || tbl === 'transactions') {
    const prior = await db[tbl].get(full.id);
    if (limited && check(tbl, full, prior) === 'quiet') return full;
    if (limited && tbl === 'transactions' && !prior && !full.created_by && access.actor) full.created_by = access.actor;
    // When it was entered: set once (a tap-to-pay purchase brings the payment's time), never changed,
    // so editing or clearing it doesn't move it. Older rows keep their last-changed time as theirs.
    if (tbl === 'transactions') full.created_at = prior?.created_at || full.created_at || prior?.updated_at || full.updated_at;
  }
  let root;
  try {
    await db.transaction('rw', db[tbl], db.outbox, db.history, async () => {
      root = currentRoot();
      const before = await db[tbl].get(full.id);
      await db[tbl].put(full);
      // Offline mode has no server to push to; connecting later uploads everything at once.
      if (!isLocal()) await db.outbox.put({ tbl, row_id: full.id });
      await record(tbl, before, full);
    });
  } catch (e) {
    rolledBack(root);
    syncState.lastError = 'Save failed: ' + e.message;
    notify();
    throw e;
  }
  if (tbl === 'transactions') lastLocalTx = Date.now();
  notify();
  return full;
}
/**
 * Runs `fn` (which writes with put/assign/setPref and reads through db) as ONE database transaction
 * over every budget table, the outbox and history: all of its writes land, with their history and
 * outbox rows, or none do (a reload or app kill part way leaves nothing half done). Only database
 * work may be awaited inside `fn`: no fetch, timers or native calls, which would end the transaction
 * early. Views redraw once, after it commits (or rolls back).
 */
export async function atomically(fn) {
  if (budgetChanged()) { reloadApp(); throw new Error('Switching budgets'); }
  quietDepth++;
  let root;
  try {
    return await db.transaction('rw', [...TABLES.map(t => db[t]), db.outbox, db.history], async () => { root = currentRoot(); return fn(); });
  } catch (e) {
    rolledBack(root);   // before the redraw below: the page shows what storage holds, not what was rolled back
    throw e;
  } finally {
    if (--quietDepth === 0) notify();
  }
}
/** When a transaction was last changed on this device (ms), so a change it makes can be shown. */
export let lastLocalTx = 0;
/**
 * Many rows of one table in a single database transaction, one history batch (one Undo) and one
 * redraw. For imports: hundreds of separate put()s each count the history and re-render the app,
 * which takes tens of seconds on a phone.
 */
export async function putMany(tbl, rows, label) {
  if (budgetChanged()) { reloadApp(); throw new Error('Switching budgets'); }
  const ts = now(), batch = batchId || uuid();   // inside beginBatch(): part of that one Undo
  const full = rows.map(r => ({ deleted: 0, ...fixMoney(tbl, r), id: r.id || uuid(), updated_at: ts }));
  if ((access.role && !isLocal()) || tbl === 'transactions') {
    const prior = await db[tbl].bulkGet(full.map(r => r.id));
    if (access.role && !isLocal()) for (let i = 0; i < full.length; i++) if (check(tbl, full[i], prior[i]) === 'quiet') return full;
    // Imported in one go: keep the file's order within a day (a millisecond apart, in sequence).
    if (tbl === 'transactions') full.forEach((r, i) => { r.created_at = prior[i]?.created_at || r.created_at || prior[i]?.updated_at || ts - full.length + i; });
  }
  let root;
  try {
    await db.transaction('rw', db[tbl], db.outbox, db.history, async () => {
      root = currentRoot();
      const before = await db[tbl].bulkGet(full.map(r => r.id));
      await db[tbl].bulkPut(full);
      if (!isLocal()) await db.outbox.bulkPut(full.map(r => ({ tbl, row_id: r.id })));
      await db.history.bulkAdd(full.map((r, i) => ({ batch, ts, label: i === 0 ? (batchId ? (batchCount++ === 0 ? batchLabel : null) : label) : null, tbl, row_id: r.id, before: before[i] || null, after: r })));
      const n = await db.history.count();
      if (n > HISTORY_MAX) { const old = await db.history.orderBy('seq').limit(n - HISTORY_MAX).primaryKeys(); await db.history.bulkDelete(old); }
    });
  } catch (e) {
    rolledBack(root);
    syncState.lastError = 'Save failed: ' + e.message;
    notify();
    throw e;
  }
  notify();
  return full;
}

export const remove = (tbl, id) => db[tbl].get(id).then(r => r && put(tbl, { ...r, deleted: 1 }));
export const restore = (tbl, id) => db[tbl].get(id).then(r => r && put(tbl, { ...r, deleted: 0 }));

/** Move money between accounts. `category_id` (optional) makes the outflow leg a budgeted
 *  expense — used for paying off-budget loans from a category (mortgage, car loan). */
/**
 * Both sides of a transfer (a card or loan payment too), saved as one change: Undo takes back both.
 * category_id: a payment to an off-budget loan comes out of that category in the same change.
 */
export async function transfer({ from_account_id, to_account_id, amount, date, memo = '', category_id = null, label = 'Transfer' }) {
  const transfer_id = uuid();
  const a = Math.round(Math.abs(amount));   // rounded once, so both legs match (put would round -1000.5 and 1000.5 apart)
  const own = !batchId;
  if (own) beginBatch(label);
  try {
    await put('transactions', { account_id: from_account_id, date, amount: -a, memo, transfer_id, payee: 'Transfer', category_id: category_id || null, cleared: 0 });
    await put('transactions', { account_id: to_account_id, date, amount: a, memo, transfer_id, payee: 'Transfer', category_id: null, cleared: 0 });
  } finally { if (own) endBatch(); }
  return transfer_id;
}

export async function assign(category_id, month, assigned) {
  const cents = toCents(assigned);
  if (cents === undefined) refuseBadMoney('budget_months', { assigned }, 'assigned');
  assigned = cents;
  // Look up and write in one transaction: two assigns for the same category/month at once (two covers
  // tapped together) then run one after the other, so the second finds the first's row instead of
  // inserting a second one (which would count the money twice). Inside atomically() it joins that one.
  // The redraw waits for the commit, as in atomically(): a listener's reads would otherwise join this
  // transaction and fail on tables outside it.
  quietDepth++;
  let root;
  try {
    return await db.transaction('rw', db.budget_months, db.outbox, db.history, async () => {
      root = currentRoot();
      // Reuse the live row for this category/month; fall back to reviving a soft-deleted one.
      const rows = await db.budget_months.where('[category_id+month]').equals([category_id, month]).toArray();
      const live = rows.filter(r => !r.deleted);
      const existing = live[0] || rows[0];
      // If duplicates somehow exist, fold them into one so the view and the server agree.
      for (const extra of live.slice(1)) await put('budget_months', { ...extra, deleted: 1 });
      return put('budget_months', { ...(existing || {}), category_id, month, assigned, deleted: 0 });
    });
  } catch (e) {
    rolledBack(root);
    throw e;
  } finally {
    if (--quietDepth === 0) notify();
  }
}

// --- reads (filter soft-deleted) ---------------------------------------
export const live = tbl => db[tbl].filter(r => !r.deleted).toArray();
export const getMeta = (k, d) => db.meta.get(k).then(r => (r ? r.value : d));
export const setMeta = (k, value) => db.meta.put({ key: k, value });
getMeta('access').then(v => { if (v) { Object.assign(access, v); notify(); } }).catch(() => {});   // your level, remembered for offline

// --- sync -------------------------------------------------------------------
export const APP_VERSION = __APP_VERSION__;
export const CHANGELOG = __CHANGELOG__;
export const syncState = { busy: false, lastError: null, lastSync: null, online: navigator.onLine, pending: 0, serverVersion: null, unreachable: false, needsLogin: false };
/** meta key: changes the server refused because their ids belong to another of its budgets (Sync card). */
export const CONFLICTS_META = 'conflicts';
/** At start: the count a sync before the app last closed left (the Sync card says it until the copy is made again). */
export const loadConflicts = () => getMeta(CONFLICTS_META).then(n => { if (n > 0) { syncState.conflicts = n; notify(); } }).catch(() => {});
loadConflicts();
const newer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };
// In a browser any difference means the server was redeployed. The app only ever moves forward:
// its own bundled screens may be newer than the server's.
export const updateAvailable = () => !!syncState.serverVersion && (isNative ? newer(syncState.serverVersion, APP_VERSION) : syncState.serverVersion !== APP_VERSION);
window.addEventListener('online', () => { syncState.online = true; sync(); notify(); });
window.addEventListener('offline', () => { syncState.online = false; notify(); });

// Offline mode: the starter categories the server would otherwise create for a new household.
const DEFAULT_GROUPS = [
  ['Bills', ['Rent / Mortgage', 'Electric', 'Water', 'Internet', 'Phone', 'Insurance']],
  ['Everyday', ['Groceries', 'Gas', 'Dining Out', 'Household']],
  ['Debt', ['Loan Payments']],
  ['Savings Goals', ['Emergency Fund', 'Vacation']],
];
async function seedLocalIfNew() {
  if (await getMeta('seeded')) return;
  const ts = now();
  await db.transaction('rw', db.category_groups, db.categories, db.meta, async () => {
    if (!(await db.category_groups.count())) {
      for (const [gs, [gname, cats]] of DEFAULT_GROUPS.entries()) {
        const gid = uuid();
        await db.category_groups.put({ id: gid, name: gname, sort: gs, is_income: 0, deleted: 0, updated_at: ts });
        for (const [cs, name] of cats.entries()) await db.categories.put({ id: uuid(), group_id: gid, name, sort: cs, deleted: 0, updated_at: ts });
      }
    }
    await setMeta('seeded', ts);
  });
  notify();
}

export async function bootstrapIfEmpty() {
  if (isLocal()) return seedLocalIfNew();
  const cursor = await getMeta('cursor');
  if (cursor !== undefined) return sync();
  if (!(await bindServerBudget())) { notify(); return; }   // download from exactly the budget this copy is bound to
  const r = await apiFetch('/api/bootstrap');
  if (r.status === 404 && webServerBudget()) return switchBudget('main');   // that budget was deleted on the server
  if (r.status === 404 && P.webBoundBudget?.()) { await followMain(); notify(); return; }
  if (r.status === 401) { syncState.needsLogin = true; syncState.lastError = 'Not signed in'; notify(); return; }
  if (r.status === 404) { syncState.needsLogin = false; syncState.lastError = missingBudgetText(isNative); notify(); return; }
  if (!r.ok) throw new Error('bootstrap failed: ' + r.status);
  syncState.needsLogin = false;
  const { cursor: c, data, version, role, actor, epoch } = await r.json();
  syncState.serverVersion = version;
  setAccess(role, actor);
  if (epoch != null) await setMeta('epoch', epoch);
  await db.transaction('rw', TABLES.map(t => db[t]).concat(db.meta), async () => {
    for (const t of TABLES) await db[t].bulkPut(data[t]);
    await setMeta('cursor', c);
  });
  syncState.lastSync = now();
  notify();
}

// --- which server budget this copy belongs to (v1.73.5) ----------------------
// A request without a budget header is answered for the person's main budget as it is *now*; if that
// one is deleted (or unshared) the server moves them to another and would take this copy's changes
// into it. So before anything is sent or downloaded, this copy is bound to one server budget id
// (meta BOUND_META): the app pins it in the shell (X-Budget), the browser sends it itself. A deleted
// budget then answers 404, and nothing goes anywhere else. (Looked up through the module object: a
// platform without these, such as an older stand-in, just skips the binding.)
const canBind = () => typeof P.currentServerBudget === 'function';
/** The id couldn't be learned (status from /api/me): the same reasons a sync gives. Always false. */
function cantBind(status) {
  if (status === 401) { syncState.needsLogin = true; syncState.lastError = 'Not signed in'; }
  else if (status === 0) { syncState.unreachable = true; syncState.lastError = 'Server unreachable'; }
  else if (status === 404) { syncState.needsLogin = false; syncState.lastError = missingBudgetText(isNative); }
  else syncState.lastError = 'Server answered ' + status;
  return false;
}
/**
 * For a copy that doesn't know its server budget yet (from before v1.73.5): did it come from the budget
 * the server answers for now? {verdict: 'same'|'different'|'unknown', boot} or {status} when the server
 * didn't answer. Downloads that budget once (only these copies, only once).
 */
async function evidence() {
  let r;
  try { r = await apiFetch('/api/bootstrap', { anyBudget: true }); } catch { return { status: 0 }; }
  if (!r.ok) return { status: r.status };
  const boot = await r.json();
  const local = {};
  for (const t of TABLES) local[t] = await db[t].toArray();
  const pending = new Set((await db.outbox.toArray()).map(o => o.tbl + ':' + o.row_id));
  return { verdict: sameBudget(local, pending, await getMeta('epoch'), boot), boot };
}
// MOVED_META (binding.js), app: the main budget a copy was found not to come from (not checked again)
/** Resolves true when this sync may go ahead; false when it mustn't (syncState says why). */
async function bindServerBudget() {
  if (!canBind()) return true;
  const stored = await getMeta(BOUND_META);
  if (isNative) {
    if (!P.hasServerBudgets()) return true;   // bridge 4 and older: the app only knows your main budget
    const pinned = await P.pinnedServerBudget();
    if (pinned) {
      if (stored && stored !== pinned) { syncState.lastError = pinMismatchText(); return false; }
      if (!stored) await setMeta(BOUND_META, pinned);   // the shell has always sent it: the copy came from it
      return true;
    }
    // Following your main budget (connected before v1.73.5, or to your main one): pin it now.
    const cur = await P.currentServerBudget();
    if (!cur.id) return cantBind(cur.status);
    let target = stored;   // learned at an earlier sync: stay with it, even if your main one is another now
    if (!target && (await getMeta('cursor')) !== undefined) {
      if ((await getMeta(MOVED_META)) === cur.id) { syncState.lastError = mainMovedText(); return false; }
      const ev = await evidence();
      if (!ev.verdict) return cantBind(ev.status);
      if (ev.verdict === 'different') { await setMeta(MOVED_META, cur.id); syncState.lastError = mainMovedText(); return false; }
    }
    target ||= cur.id;
    try { await P.pinServerBudget(target); } catch {
      // Couldn't save the pin: syncing on is safe only while your main budget is that one (checked just now).
      if (target !== cur.id) { syncState.needsLogin = false; syncState.lastError = missingBudgetText(true); return false; }
    }
    if (target !== stored) await setMeta(BOUND_META, target);
    return true;
  }
  // Browser. A budget picked by id has a database of its own, and every request names it.
  const pick = P.webServerBudget();
  if (pick) { if (stored !== pick) await setMeta(BOUND_META, pick); return true; }
  if (stored) { P.setWebBound(stored); return true; }
  const cur = await P.currentServerBudget();
  if (!cur.id) return cantBind(cur.status);
  if ((await getMeta('cursor')) !== undefined) {
    const ev = await evidence();
    if (!ev.verdict) return cantBind(ev.status);
    if (ev.verdict === 'different') { await replaceCopy(cur.id); return false; }
  }
  P.setWebBound(cur.id);
  await setMeta(BOUND_META, cur.id);
  return true;
}
/**
 * Browser: the server budget this copy is bound to answered 404. The browser follows your main budget
 * (it is the server's own page), so take the one the server answers for now, but as a fresh download:
 * never by sending the old copy's changes into it.
 */
async function followMain() {
  const was = P.webBoundBudget();
  const stored = await getMeta(BOUND_META);
  if (stored && stored !== was) { P.setWebBound(stored); return; }   // another tab already moved this copy
  const cur = await P.currentServerBudget();
  if (!cur.id) return cantBind(cur.status);
  if (cur.id === was) { syncState.needsLogin = false; syncState.lastError = missingBudgetText(false); return; }
  await replaceCopy(cur.id);
}
/** Browser: drop this copy (and its unsynced changes) and download server budget `id` instead. */
async function replaceCopy(id) {
  const dropped = new Set((await db.outbox.toArray()).map(o => o.tbl + ':' + o.row_id)).size;
  await db.transaction('rw', TABLES.map(t => db[t]).concat(db.outbox, db.meta, db.history), async () => {
    for (const t of TABLES) await db[t].clear();
    await db.outbox.clear();
    await db.history.clear();   // Undo can't refer to rows from the old copy
    for (const k of ['cursor', 'epoch', MOVED_META]) await db.meta.delete(k);
    await setMeta(BOUND_META, id);
  });
  P.setWebBound(id);
  const name = await apiFetch('/api/budgets').then(r => (r.ok ? r.json() : null)).then(j => j?.list?.find(b => b.id === id)?.name || '').catch(() => '');
  await bootstrapIfEmpty();
  dispatchEvent(new CustomEvent('budget:moved', { detail: browserMovedText(dropped, name) }));
}

let syncPromise = null;
// Automatic syncs back off while they fail (syncretry.js). triedSeq: the newest outbox entry when the
// last sync started, so a change made since then still goes up quickly.
const retry = syncRetry();
let triedSeq = null;
const lastOutboxSeq = () => db.outbox.orderBy('seq').last().then(o => o?.seq ?? 0).catch(() => 0);
/** Automatic retries start over (new server settings; Sync now and coming online do it through sync()). */
export function resetSyncBackoff() { retry.reset(); }
/** For tests and the Sync card: failures in a row, and ms until the next automatic sync may go. */
export const syncBackoff = () => ({ fails: retry.fails, wait: retry.wait() });
/** Sync now (a tap, coming online, after signing in or connecting): goes at once, and retries start over. */
export function sync() {
  retry.reset();
  return runSync();
}
function runSync() {
  if (syncPromise) return syncPromise;
  syncPromise = (async () => {
    const running = doSync();   // started at once, as before (Disconnect relies on a sync under way keeping its pin)
    const seq = lastOutboxSeq();
    await running;
    triedSeq = await seq;
    if (isLocal() || !navigator.onLine) return;   // nothing was tried
    if (syncState.lastError) retry.failed(); else retry.reset();
  })().finally(() => { syncPromise = null; notify(); });
  return syncPromise;
}
let retryTimer;
/**
 * The timed syncs: 1.5 s after a change (or a sync) while changes wait, and every minute (poll). A
 * change made since the last try goes up then, as before; otherwise, while syncs fail, they wait for
 * the retry schedule instead of trying again every 1.5 s.
 */
export async function autoSync({ poll = false } = {}) {
  if (syncPromise) return;
  if (!poll) {
    const n = await db.outbox.count();
    syncState.pending = n;
    if (!n) return;
    if ((await lastOutboxSeq()) !== triedSeq) return runSync();
  }
  if (retry.due()) return runSync();
  if (poll) return;   // the minute's poll just skips a turn
  clearTimeout(retryTimer);
  retryTimer = setTimeout(() => autoSync().catch(() => {}), retry.wait());
}

async function doSync() {
  if (isLocal() || !navigator.onLine) return;
  syncState.busy = true; notify();
  try {
    if (!(await bindServerBudget())) return;   // before anything is sent: see bindServerBudget
    const out = await db.outbox.toArray();
    const changes = Object.fromEntries(TABLES.map(t => [t, []]));
    const seen = new Set();
    for (const o of out) {
      const key = o.tbl + ':' + o.row_id;
      if (seen.has(key)) continue;
      seen.add(key);
      const row = await db[o.tbl].get(o.row_id);
      // Older versions saved a removed target's goal type as null, which the server can't store.
      if (row && o.tbl === 'categories' && row.goal_type == null) row.goal_type = 'monthly';
      if (row) changes[o.tbl].push(row);
    }
    const cursor = await getMeta('cursor', 0);
    let r;
    try {
      r = await apiFetch('/api/sync', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cursor, changes }) });
    } catch (e) { syncState.unreachable = true; syncState.lastError = 'Server unreachable'; return; }
    syncState.unreachable = false;
    if (r.status === 401) { syncState.lastError = 'Not signed in'; syncState.needsLogin = true; return; }
    syncState.needsLogin = false;   // anything but 401 (a 404 too) means the server accepted this device
    if (r.status === 404 && webServerBudget()) { switchBudget('main'); return; }
    if (r.status === 404 && P.webBoundBudget?.()) { await followMain(); return; }   // browser: your main budget was deleted
    if (r.status === 404) { syncState.lastError = missingBudgetText(isNative); return; }
    if (r.status === 503) { try { const j = await r.json(); syncState.lastError = j.message || 'Server setup incomplete'; } catch { syncState.lastError = 'Server setup incomplete'; } return; }
    if (!r.ok) throw new Error('sync ' + r.status);
    const res = await r.json();
    syncState.serverVersion = res.version || syncState.serverVersion;
    // The server's copy was replaced wholesale (a backup restored, or erased), or this device's copy
    // predates such markers: rows deleted that way never reach a device as changes, so download the
    // budget again rather than keep what the server no longer has. (This device's changes went up
    // in this same request, so nothing is lost.)
    // Not when the server refused some of what was just sent (ids that belong to another of its
    // budgets): downloading again would take those rows off this device with no trace. Then the copy
    // stays as it is, takes the server's marker, and the conflicts are explained below.
    if (res.epoch != null) {
      const mine = await getMeta('epoch');
      if (mine !== res.epoch && res.conflicts > 0) await setMeta('epoch', res.epoch);
      else if (mine !== res.epoch) {
        const sent = out.length ? out[out.length - 1].seq : 0;
        await db.transaction('rw', TABLES.map(t => db[t]).concat(db.outbox, db.meta, db.history), async () => {
          for (const t of TABLES) await db[t].clear();
          await db.outbox.where('seq').belowOrEqual(sent).delete();
          await db.history.clear();   // Undo can't refer to rows from the old copy
          await db.meta.delete('cursor');
          await db.meta.delete(CONFLICTS_META);   // the rows it was about aren't on this device any more
        });
        syncState.conflicts = 0;
        await bootstrapIfEmpty();
        if (mine !== undefined) dispatchEvent(new CustomEvent('budget:limited', { detail: "Your server's copy of this budget was restored or erased, so this device downloaded it again." }));
        return;
      }
    }
    // Rows the server refused because their id belongs to another budget on it (never moved across).
    // They stay on this device (their outbox entries go: sent again they'd be refused again), and the
    // person is told what happened and how to send them as new copies (synccard.js conflictsText).
    // The count is kept with the copy (meta), so the Sync card still says so after the app restarts. It
    // goes when the copy is made again: Merge or Upload (connect.js replaceWithServer), Use the server's
    // budget, or a download after a replace marker. A sync that just has nothing refused doesn't clear it:
    // the refused rows still aren't in this budget on the server.
    if (res.conflicts) {
      syncState.conflicts = (syncState.conflicts || 0) + res.conflicts;
      await setMeta(CONFLICTS_META, syncState.conflicts);
      dispatchEvent(new CustomEvent('budget:conflicts', { detail: conflictsText(res.conflicts, isNative) }));
    }
    setAccess(res.role, res.actor);
    const refused = Object.entries(res.refused || {}).filter(([, ids]) => ids.length);
    await db.transaction('rw', TABLES.map(t => db[t]).concat(db.outbox, db.meta), async () => {
      // Only clear outbox entries we actually sent.
      const sent = out.length ? out[out.length - 1].seq : 0;
      await db.outbox.where('seq').belowOrEqual(sent).delete();
      for (const t of TABLES) {
        for (const row of res.changes?.[t] || []) {
          const local = await db[t].get(row.id);
          if (!local || local.updated_at <= row.updated_at) await db[t].put(row);
        }
      }
      // Rows this device just sent that the server stored differently (its clock time instead of a
      // fast phone clock's, its newer copy kept, a value normalised): take the server's row as it is,
      // whatever its updated_at, so this device matches what everyone else sees. Not when the row was
      // changed again here since (still waiting in the outbox): that newer edit goes up next sync.
      const adjusted = res.adjusted && typeof res.adjusted === 'object' ? res.adjusted : {};
      for (const [t, rows] of Object.entries(adjusted)) {
        if (!TABLES.includes(t) || !Array.isArray(rows)) continue;
        for (const row of rows) {
          if (!row || row.id == null) continue;
          if (await db.outbox.where('row_id').equals(row.id).filter(o => o.tbl === t && o.seq > sent).count()) continue;
          await db[t].put(row);
        }
      }
      // Changes your level in this budget doesn't allow: put the server's version back (or drop a
      // row the server never had), so this device shows what everyone else sees.
      for (const [t, ids] of refused) for (const id of ids) {
        if (!db[t]) continue;
        const cur = (res.current?.[t] || []).find(x => x.id === id);
        if (cur) await db[t].put(cur); else await db[t].delete(id);
      }
      await setMeta('cursor', res.cursor);
    });
    if (refused.length) dispatchEvent(new CustomEvent('budget:limited', { detail: LIMIT_MSG() + ' Changes that weren\'t allowed were undone.' }));
    syncState.lastError = null;
    syncState.lastSync = now();
    if (res.more) return doSync();
  } catch (e) {
    syncState.lastError = e.message;
  } finally {
    syncState.busy = false;
    syncState.pending = await db.outbox.count();
  }
}

// Push shortly after each local write, and poll while open (both wait while syncs fail: autoSync).
let t;
const soon = () => { clearTimeout(t); t = setTimeout(() => autoSync().catch(() => {}), RETRY_FIRST); };
subscribe(soon);
db.outbox.count().then(n => { syncState.pending = n; });
setInterval(() => autoSync({ poll: true }).catch(() => {}), 60_000);
// Back on the screen, or the server's addresses, pairing or key changed (Settings sends budget:uiinfo):
// whatever held syncs back may be fixed, so start over.
addEventListener('budget:uiinfo', () => { if (retry.fails) { retry.reset(); soon(); } });
if (typeof document !== 'undefined') document.addEventListener?.('visibilitychange', () => { if (!document.hidden && retry.fails) sync(); });
