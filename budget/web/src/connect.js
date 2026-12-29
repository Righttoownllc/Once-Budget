// Connecting the Android app to the user's own server (opt-in), and back to offline mode.
//
// First connect: the phone's offline budget and the server's may both hold data. Before anything
// changes, a safety copy of the phone's data is saved inside the app. Then either
//   useServer — the phone takes the server's budget (its own is replaced), or
//   merge     — the phone's rows are added to the server's. Groups, categories (by group and name)
//               and accounts with the same name are matched up, so there's one "Everyday/Groceries",
//               not two. ("Upload", when the server budget is empty, is the same.) Rows the server
//               budget doesn't have go up with fresh ids (idsForTarget), so a copy that came from
//               another server budget isn't refused there; rows it has (the copy came from it) go up
//               when the phone changed or deleted them last (planMerge).
import { db, TABLES, setMeta, now, sync, resetSyncBackoff, uuid, syncState } from './store.js';
import { remapPref } from './features.js';
import { rollRecordFits, ROLL_OF } from './budget.js';
import { apiFetch, callNative, hasServerBudgets, currentServerBudget, pinServerBudget, pinnedServerBudget, clearServerBudgetPin, isLocal, setPendingAction, budgetId, pairServer, serverBudgets } from './platform.js';
import { ask, tell } from './dialog.js';
import { BOUND_META, MOVED_META, pinMismatchText, mainMovedText } from './binding.js';
import { missingBudgetText } from './synccard.js';

export const serverSettings = () => callNative('server.get');
/** New addresses (or pin) can answer where the old ones couldn't: the sync retry schedule starts over. */
export const saveServerSettings = s => callNative('server.set', s).then(r => { resetSyncBackoff(); return r; });
export const testServer = () => callNative('server.test');
export const signIn = () => callNative('server.login');
/** Sign-in through the phone's browser (works with Google); see CloudflareLogin.kt. */
export const browserSignIn = () => callNative('server.browserLogin');

// ---- shared by Settings › Sync & server (ServerCard) and the first-run screens (Onboarding.jsx) ----
/**
 * One Cloudflare sign-in at a time, for the whole app: the "sign in again" banner (reSignIn), Settings ›
 * Sync & server and the first run (signInWith) share it. The browser one can stay out for minutes (the
 * shell waits for the phone's browser, up to 10); a second one would open a second tab and make a second
 * key. It lives here, not in a screen, so a screen that is drawn again still knows one is out; it is
 * always cleared when the call settles (or throws).
 *   how: 'browser' | 'app' | null (not known yet);  phase: 'waiting' (the sign-in itself) | 'checking'
 *   (signed in; the banner's check and sync).
 */
let flight = null;
const flightSubs = new Set();
const flightChanged = () => flightSubs.forEach(fn => { try { fn(); } catch {} });
const land = f => { if (flight === f) { flight = null; flightChanged(); } };
/** The sign-in that is out now: { how, phase }, or null. */
export const signInPending = () => (flight ? { how: flight.how, phase: flight.phase } : null);
/** Told whenever signInPending() changes. Returns the unsubscribe. */
export const onSignInPending = fn => { flightSubs.add(fn); return () => flightSubs.delete(fn); };
/** The shell's sign-in for flight f: never rejects, {ok, email?, message?}. */
function nativeSignIn(f, how) {
  f.how = how; flightChanged();
  let p;
  try { p = Promise.resolve(how === 'browser' ? browserSignIn() : signIn()); } catch (e) { p = Promise.reject(e); }
  return (f.native = p.catch(e => ({ ok: false, message: e?.message })));
}
/**
 * Cloudflare sign-in, 'browser' (the phone's browser, works with Google) or 'app' (in-app page): never rejects, {ok, email?, message?}.
 * While one is out no second one starts: the caller gets the answer of the one that is out (screens
 * check signInPending() first and ignore the tap).
 */
export const signInWith = how => {
  if (flight) return flight.native || Promise.resolve({ ok: false });
  const f = flight = { how, phase: 'waiting', native: null };
  return nativeSignIn(f, how).finally(() => land(f));
};
/** server.test's answer: at least one address let this phone in. */
export const reachable = t => !!t && ['home', 'away'].some(k => t[k]?.status === 200);
/** One address of server.test's answer, as Settings shows it ("OK · v1.73.6", "Needs sign-in", "Refused", …). */
export const statusText = r => (r.status === 200 ? `OK · v${r.version || '?'}${r.user ? ' · ' + r.user : ''}` : r.needsLogin ? 'Needs sign-in' : r.status === 401 || r.status === 403 ? 'Refused' : r.status ? `Error ${r.status}` : (r.error || 'Unreachable'));
/** Its dot colour. */
export const statusDot = r => (r.status === 200 ? 'green' : r.needsLogin ? 'amber' : 'red');
/** A typed or linked pairing: an address and a 6-digit code (spaces and dashes allowed). */
export const validPair = (url, code) => !!url && /\d{6}/.test((code || '').replace(/\D/g, ''));
/**
 * Pair with the server's one-time code (server.pair). Resolves the shell's answer ({home, away, otherServers}), rejects with its message.
 * Its callers (Onboarding and Settings doPair) track their attempts (pairAttempt / pairTracker), so it's
 * sent cancellable: a newer try makes the app reject this one at once.
 */
export const pairWithCode = async (url, code, away, k) => (await pairServer(url.trim(), code.replace(/\D/g, ''), away, k, true)) || {};
/**
 * One pairing of a screen where another may start before it answers (Settings doPair: a pairing link can
 * arrive while a typed one is out). P: onboarding.js pairTracker; pair(): the server.pair call. Shows
 * `busy` from the start. A replaced attempt (the app cancelled it, or an older app answered it after the
 * newer one began, which then saves over it) resolves null and touches nothing: busy and any message
 * belong to the newest. Else { r } (busy left on: the caller carries on) or { error } (busy cleared).
 */
export async function pairAttempt(P, code, pair, setBusy, busyText = 'Pairing…') {
  setBusy(busyText);
  const mine = P.begin(code);
  try {
    const r = await pair();
    if (mine.replaced || !P.isNewest(mine)) { await P.settle(mine, 'dropped'); return null; }
    await P.settle(mine, 'took');
    return { r };
  } catch (error) {
    await P.settle(mine, 'failed');
    if (mine.replaced || !P.isNewest(mine)) return null;
    setBusy('');
    return { error };
  }
}
/** The server's budgets ({main, list}), or null when it can't say. */
export const loadServerBudgets = () => serverBudgets().catch(() => null);
/** Ask which server budget to use: there's more than one, or this phone budget isn't the main one. */
export const asksForBudget = sb => !!sb && (sb.list.length > 1 || budgetId() !== 'main');
/**
 * First connect, after the budget is chosen (pick, already pinned by the caller; none: your main one, which
 * bindNewLink pins by its id): both sides' data. { bound, boot, phone, phoneReal, serverReal }.
 */
export async function connectData(pick) {
  const bound = await bindNewLink(pick);
  const boot = await serverData();
  const phone = await localData();
  return { bound, boot, phone, phoneReal: hasRealData(phone), serverReal: hasRealData(boot.data) };
}

/**
 * First run, "Which budget should this phone use?": this new phone takes server budget `id` (none: your
 * main one), pinned by its id first (as Settings' save(pick) does), then bound and downloaded as Settings'
 * connect does. A phone that has data of its own after all is left alone: { phoneReal: true } (Settings
 * then asks merge or replace). Otherwise { bound }, connected (mode server; the page reloads next).
 */
export async function takeServerBudget(id) {
  await forgetOldPin();
  if (id) await pinServerBudget(id);
  const { bound, boot, phoneReal } = await connectData(id || undefined);
  if (phoneReal) return { phoneReal: true };
  await useServer(boot, bound);
  return { bound };
}

/**
 * Sign in again the way the user did last time (banner when the session expired). Resolves true when
 * signed in and the server lets this phone in. One at a time (see flight above): while a sign-in is out
 * it starts nothing and resolves false. Pending from the tap until `after` (the sync that makes the
 * banner go) has ended; a failure clears it before its message is shown.
 *   onSignedIn(email): signed in and the server answers ('' when the shell gave no email).
 */
export async function reSignIn({ onSignedIn, after = sync } = {}) {
  if (flight) return false;
  const f = flight = { how: null, phase: 'waiting', native: null };
  flightChanged();
  try {
    const s = await serverSettings();
    const r = await nativeSignIn(f, s.loginMethod === 'browser' ? 'browser' : 'app');
    if (!r.ok) {
      land(f);
      if (r.message) await tell(r.message, { title: 'Sign in' });
      return false;
    }
    f.phase = 'checking'; flightChanged();
    // Signed in, but is the server actually letting us in now? If it still refuses, say why instead of
    // bouncing back to the same banner.
    const t = await testServer().catch(() => null);
    const ok = reachable(t);
    if (!ok) {
      land(f);
      await tell(t?.away?.needsLogin ? 'Cloudflare still asks for a sign-in. Try "Sign in with browser" under Settings › Sync & server.'
        : 'Signed in, but your server still refuses the connection. Open Settings › Sync & server and tap Save & test for details.');
      return false;
    }
    try { onSignedIn?.(r.email || ''); } catch {}
    try { await after(); } catch {}   // a sync that fails says so itself (the status dot, Settings); this was the sign-in
    return true;
  } catch (e) {
    land(f);
    if (e?.message) await tell(e.message, { title: 'Sign in' });
    return false;
  } finally { land(f); }
}
const setMode = mode => callNative('mode.set', { mode });

const live = rows => (rows || []).filter(r => !r.deleted);
/** Anything a person entered, beyond the starter categories. */
export const hasRealData = d => ['accounts', 'transactions', 'budget_months', 'scheduled'].some(t => live(d[t]).length > 0);

export async function localData() {
  const d = {};
  for (const t of TABLES) d[t] = await db[t].toArray();
  return d;
}

export async function serverData() {
  const r = await apiFetch('/api/bootstrap');
  if (r.status === 401) throw new Error('Not signed in to the server');
  if (!r.ok) throw new Error('Server answered ' + r.status);
  return r.json();   // { cursor, data, version }
}

/** Safety copy of everything on the phone, kept inside the app (last 5). */
export async function snapshotPhone(reason) {
  const data = await localData();
  const text = JSON.stringify({ version: 1, exported_at: now(), reason, data: Object.fromEntries(TABLES.map(t => [t, live(data[t])])) });
  return callNative('backup.save', { name: `before-${reason}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`, text });
}

const key = s => (s || '').trim().toLowerCase();

/**
 * The phone's rows as they may go into one server budget (server: its bootstrap data). Ids are global
 * on a server and a row never moves from one budget to another: one whose id lives in another budget
 * (this copy came from there, then Disconnect or "Connect to another budget") is refused as a conflict
 * and nothing of it is stored. So every row the target doesn't have gets a fresh id, with everything
 * that points at it re-pointed (categories, accounts, scheduled items, settings: freshIds' rules), and a
 * transfer or split the target doesn't know gets a fresh pair id. Rows the target has (it's the budget
 * the copy came from) keep their ids, so they update in place there as before, with no duplicates.
 * Rows that were never on a server lose nothing by a new id. Pure, for testing.
 */
export function idsForTarget(phone, server) {
  const rowTables = TABLES.filter(t => t !== 'household_prefs');   // per-budget keys, never a conflict
  const have = new Set(), pairs = new Set();
  for (const t of rowTables) for (const r of server[t] || []) have.add(String(r.id));
  for (const r of server.transactions || []) for (const k of ['transfer_id', 'split_id']) if (r[k]) pairs.add(String(r[k]));
  const map = {}, pairMap = {};
  for (const t of rowTables) for (const r of phone[t] || []) if (r.id != null && !have.has(String(r.id))) map[r.id] = uuid();
  const nid = id => (id != null && map[id]) || id;
  const pid = g => (g && !pairs.has(String(g)) ? (pairMap[g] ||= uuid()) : g);
  const out = {};
  for (const t of rowTables) out[t] = (phone[t] || []).map(r => {
    const c = { ...r, id: nid(r.id) };
    for (const k of ['group_id', 'category_id', 'account_id', 'transfer_to']) if (c[k]) c[k] = nid(c[k]);
    for (const k of ['transfer_id', 'split_id']) if (c[k]) c[k] = pid(c[k]);
    return c;
  });
  out.household_prefs = (phone.household_prefs || []).map(r => remapPref(r, nid));
  return out;
}

/** A category's target and goal (they go together), and its note: what a merge may carry over. */
const GOAL_FIELDS = ['target', 'goal_type', 'goal_date'];
const hasGoal = c => Number(c?.target) > 0;
const cents = x => (Number.isFinite(x) ? x : 0);   // as budget.js safeCents: a bad stored amount counts as $0

/**
 * Merging into another budget adds both budgets' transactions, so assignments add too: for each
 * category and month (HOLD and BORROW rows included) the server's row keeps its id and takes server +
 * phone, and no second row goes up for that slot (the server keeps one per category per month and
 * would retire its own). Slots only the phone has go up as they are (several phone rows for one slot,
 * two categories matched to one, as one row with their sum). phoneRows: live, re-pointed to the
 * server's categories. Pure.
 */
function addAssignments(phoneRows, serverRows) {
  const slot = b => b.category_id + '|' + b.month;
  const theirs = new Map();
  for (const s of live(serverRows)) {
    const had = theirs.get(slot(s));
    if (had) had.sum += cents(s.assigned); else theirs.set(slot(s), { row: s, sum: cents(s.assigned) });
  }
  const mineBy = new Map();
  for (const b of phoneRows) {
    const had = mineBy.get(slot(b));
    if (had) had.sum += cents(b.assigned); else mineBy.set(slot(b), { row: b, sum: cents(b.assigned) });
  }
  const out = [];
  for (const [k, m] of mineBy) {
    const s = theirs.get(k);
    if (!s) out.push({ ...m.row, assigned: m.sum });
    else if (m.sum) out.push({ ...s.row, assigned: s.sum + m.sum });   // nothing to add: the server's row stays
  }
  return out;
}

/**
 * Merging into another budget, a setting both have that records money per month (it goes with the
 * assignments added above): the server's row with the phone's added, or null to keep the server's.
 *   rolled:M         what the month-end roll moved out of each category: summed per category.
 *                    (rolledby:M, each card's share of it, is summed with it: addRolledBy.)
 *   covers:M, borrow:M  logs of covers and of money taken from next month: both kept, one list.
 *   rolled_through   the earlier of the two months, so the roll looks again at the months only one side
 *                    had rolled: on the merged budget it moves only card overspending still left there
 *                    and adds to rolled:M (mergeRolled), so nothing either side rolled is rolled twice.
 *                    ("Either rolled", the later month, would leave the other side's overspending in
 *                    those months unrolled for good: a month is never rolled again once passed.)
 * Other keys (closed_through, card:, payoff_category_id …) are choices, not amounts: the server's stays.
 */
function addPref(p, s) {
  const json = v => { try { return JSON.parse(v || 'null'); } catch { return undefined; } };
  const k = p.id;
  if (k === 'rolled_through') return p.value && s.value && p.value < s.value ? { ...s, value: p.value } : null;
  if (k.startsWith('rolled:')) {
    const a = json(s.value), b = json(p.value);
    const obj = v => v && typeof v === 'object' && !Array.isArray(v);
    if (!obj(a) || !obj(b) || !Object.keys(b).length) return null;
    const sum = { ...a };
    for (const [cid, amt] of Object.entries(b)) sum[cid] = cents(sum[cid]) + cents(amt);
    return { ...s, value: JSON.stringify(sum) };
  }
  if (k.startsWith('covers:') || k.startsWith('borrow:')) {
    const a = json(s.value), b = json(p.value);
    if (!Array.isArray(a) || !Array.isArray(b) || !b.length) return null;
    return { ...s, value: JSON.stringify([...a, ...b]) };
  }
  return null;
}

/**
 * Merging into another budget, each card's share of the month-end rolls ('rolledby:M', which goes with
 * 'rolled:M' as addPref sums it): for every month both budgets rolled, the row to send up (or none), with each
 * category's shares summed per card. A category keeps a record only when every side that rolled it has
 * one for it; otherwise it's left out, so its split is worked out from the merged history (rollSplits
 * in budget.js) until the next backfill records it, instead of a record that covers one side's part
 * only. "Has one" is a record written for exactly what that side rolled (its '=', rollRecordFits in
 * budget.js): shares left over from a roll undone since don't count, and a sum that doesn't fit the
 * summed roll isn't sent. The merged '=' is the two sides' added, which is the merged 'rolled:M' amount.
 * Months only one budget rolled follow the ordinary rule (the phone's row goes up when the server has
 * none), with two exceptions. A record of the phone's for a month the phone has no roll for is left
 * over, never sent. And a record the server holds for a month it has no roll for is left over too (no
 * record at all): the phone's roll of that month takes its place with the phone's own record, those
 * of its categories that fit, so the server's old shares are never read for the phone's roll.
 * map: re-points the phone's ids. Returns [[key, row or null]].
 */
function addRolledBy(phonePrefs, serverPrefs, map) {
  const obj = v => { try { const o = JSON.parse(v || 'null'); return o && typeof o === 'object' && !Array.isArray(o) ? o : null; } catch { return null; } };
  const liveBy = rows => new Map(rows.filter(r => !r.deleted).map(r => [r.id, r]));
  const mine = liveBy(phonePrefs.map(r => remapPref(r, map))), theirs = liveBy(serverPrefs);
  const out = [];
  for (const k of mine.keys()) if (k.startsWith('rolledby:') && !mine.has('rolled:' + k.slice(9))) out.push([k, null]);
  const has = (by, cid, rolled) => rollRecordFits(by[cid], rolled[cid]);
  for (const [k, p] of mine) {
    if (!k.startsWith('rolled:')) continue;
    const key = 'rolledby:' + k.slice(7);
    const sRow = theirs.get(key), pRow = mine.get(key);
    const sBy = obj(sRow?.value) || {}, pBy = obj(pRow?.value) || {};
    const b = obj(p.value);
    if (!theirs.has(k)) {
      // Only the phone rolled this month. A record the server still holds for it is left over.
      if (!sRow || !b) continue;
      const own = {};
      for (const cid of Object.keys(b)) if (has(pBy, cid, b)) own[cid] = pBy[cid];
      const value = JSON.stringify(own);
      if (sRow.value !== value) out.push([key, { ...sRow, id: key, value, deleted: 0 }]);
      continue;
    }
    const a = obj(theirs.get(k).value);
    if (!a || !b || !Object.keys(b).length) continue;   // as addPref: the server's record stays as it is
    const rec = {};
    for (const cid of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if ((cid in a && !has(sBy, cid, a)) || (cid in b && !has(pBy, cid, b))) continue;
      const sum = {};
      for (const by of [cid in a ? sBy[cid] : null, cid in b ? pBy[cid] : null]) for (const [id, x] of Object.entries(by || {})) if (id !== ROLL_OF) sum[id] = cents(sum[id]) + cents(x);
      sum[ROLL_OF] = cents(a[cid]) + cents(b[cid]);   // each side's '=' is its own rolled amount (has): their sum
      if (!rollRecordFits(sum, sum[ROLL_OF])) continue;   // e.g. one side's amount below 0
      rec[cid] = sum;
    }
    const value = JSON.stringify(rec);
    // null: nothing goes up for this key (the server's row is right as it is, or neither side's is wanted).
    out.push([key, (sRow ? sRow.value !== value : Object.keys(rec).length) ? { ...(sRow || pRow), id: key, value, deleted: 0 } : null]);
  }
  return out;
}

/**
 * What the phone sends up when it connects: its rows (idsForTarget's output, deleted ones included)
 * set against the server budget's (bootstrap data, deleted ones included). Pure, for testing.
 *
 * Rows the server has under the same id came from this budget (reconnecting to the budget the copy came
 * from). They follow the outbox's rule, newest change wins (as the server's upsert does): the phone's
 * row goes up when it changed after the server's (an edit or a delete made while offline), else the
 * server's stays. One the server deleted that's live on the phone goes up as well, so nothing on the
 * phone is lost (Upload back into an emptied budget, as before).
 *
 * Other rows are new to this budget. Deleted ones don't apply (they were never there). Groups match by
 * name, categories by group and name (so "Household Essentials/Groceries" stays apart from
 * "Everyday/Groceries"), accounts by name and type, each only with a server row the phone doesn't have
 * itself. A matched row keeps the server's version, with the phone's target and goal (or note) carried
 * over when the server's category has none; everything pointing at it, settings too (PREF_IDS), is
 * re-pointed. Unmatched rows go up. Assignments both budgets have for one category and month add up
 * (addAssignments); reconnecting to the same budget they follow newest wins like every other row.
 *
 * Settings (keyed per budget): reconnecting to the same budget, newest wins as above; merging into
 * another budget, the server's setting stays and the phone's goes up only for a key the server has none
 * for, except the per-month money records, which combine (addPref).
 */
export function planMerge(phone, server) {
  const rowTables = TABLES.filter(t => t !== 'household_prefs');
  const byId = {};
  for (const t of TABLES) byId[t] = new Map((server[t] || []).map(r => [String(r.id), r]));
  const theirs = (t, r) => byId[t].get(String(r.id));
  const mine = new Set();
  for (const t of rowTables) for (const r of phone[t] || []) mine.add(t + ':' + r.id);
  const sameOrigin = rowTables.some(t => (phone[t] || []).some(r => theirs(t, r)));
  /** Server rows a phone row may be matched with by name: live, and not the phone's own under another name. */
  const free = t => live(server[t]).filter(s => !mine.has(t + ':' + s.id));
  const at = r => Number(r?.updated_at) || 0;
  /** A row of the same origin goes up when the phone changed it last, or the server deleted what the phone still has. */
  const goesUp = (t, r) => {
    const s = theirs(t, r);
    if (!s) return !r.deleted;
    return (!r.deleted && !!s.deleted) || at(r) > at(s);
  };
  const groupMap = {}, catMap = {}, acctMap = {};
  const shared = { groups: 0, categories: 0, accounts: 0 };
  const pairs = (t, n) => { for (const r of live(phone[t])) { const s = theirs(t, r); if (s && !s.deleted) shared[n]++; } };
  pairs('category_groups', 'groups'); pairs('categories', 'categories'); pairs('accounts', 'accounts');

  const sGroups = free('category_groups');
  for (const g of live(phone.category_groups)) {
    if (theirs('category_groups', g)) continue;
    const m = sGroups.find(s => key(s.name) === key(g.name));
    if (m) groupMap[g.id] = m.id;
  }
  const grp = id => (id && groupMap[id]) || id;
  const sCats = free('categories');
  const carried = new Map();   // server category id -> its row with what the phone carries over
  for (const c of live(phone.categories)) {
    if (theirs('categories', c)) continue;
    const m = sCats.find(s => s.group_id === grp(c.group_id) && key(s.name) === key(c.name));
    if (!m) continue;
    catMap[c.id] = m.id;
    const row = carried.get(m.id) || { ...m };
    let changed = carried.has(m.id);
    if (!hasGoal(row) && hasGoal(c)) { for (const f of GOAL_FIELDS) if (f in c) row[f] = c[f]; changed = true; }
    if (!(row.note || '').trim() && (c.note || '').trim()) { row.note = c.note; changed = true; }
    if (changed) carried.set(m.id, row);
  }
  const sAccts = free('accounts');
  for (const a of live(phone.accounts)) {
    if (theirs('accounts', a)) continue;
    const m = sAccts.find(s => key(s.name) === key(a.name) && s.type === a.type);
    if (m) acctMap[a.id] = m.id;
  }
  const cat = id => (id && catMap[id]) || id;
  const acct = id => (id && acctMap[id]) || id;
  const anyId = id => (id && (catMap[id] || acctMap[id] || groupMap[id])) || id;
  const rows = t => (phone[t] || []).filter(r => goesUp(t, r));
  const out = {};
  out.category_groups = rows('category_groups').filter(g => !groupMap[g.id]);
  out.categories = rows('categories').filter(c => !catMap[c.id]).map(c => ({ ...c, group_id: grp(c.group_id) }))
    .concat([...carried.values()]);
  out.accounts = rows('accounts').filter(a => !acctMap[a.id]);
  out.transactions = rows('transactions').map(t => ({ ...t, category_id: cat(t.category_id), account_id: acct(t.account_id) }));
  out.budget_months = rows('budget_months').map(b => ({ ...b, category_id: cat(b.category_id) }));
  if (!sameOrigin) out.budget_months = addAssignments(out.budget_months, server.budget_months);
  out.scheduled = rows('scheduled').map(s => ({ ...s, category_id: cat(s.category_id), account_id: acct(s.account_id), ...(s.transfer_to ? { transfer_to: acct(s.transfer_to) } : {}) }));
  out.payee_rules = rows('payee_rules').map(r => ({ ...r, category_id: cat(r.category_id) }));
  // Settings name rows by id (icon:<category>, debt:<account>, card:… -> account, …): re-pointed like
  // Import JSON's, then the server's same key decides.
  const settings = new Map();
  for (const p of (phone.household_prefs || []).map(r => remapPref(r, anyId))) {
    const s = theirs('household_prefs', p);
    const up = sameOrigin ? (s ? at(p) > at(s) : !p.deleted) : !p.deleted && (!s || !!s.deleted);
    const had = settings.get(p.id);   // two settings re-pointed to one key: the newer one
    if (up && (!had || at(p) > at(had))) settings.set(p.id, p);
    else if (!sameOrigin && !p.deleted && s && !s.deleted) { const sum = addPref(p, had || s); if (sum) settings.set(p.id, sum); }
  }
  if (!sameOrigin) for (const [k, row] of addRolledBy(phone.household_prefs || [], server.household_prefs || [], anyId)) { if (row) settings.set(k, row); else settings.delete(k); }
  out.household_prefs = [...settings.values()];
  const n = o => Object.keys(o).length;
  return { rows: out, matched: { groups: n(groupMap) + shared.groups, categories: n(catMap) + shared.categories, accounts: n(acctMap) + shared.accounts } };
}

/**
 * Before the first download: pin this phone budget to one server budget (v1.73.5). pick: the id chosen
 * on the "Which budget…" list or just created there; without one, the budget the server answers for now
 * (your main one), by its id, so the phone never follows "whatever is main" later. Resolves the id, or
 * null on apps before bridge 5 (they only know your main budget).
 */
export async function bindNewLink(pick) {
  if (!hasServerBudgets()) return null;
  if (pick) return pick;   // Settings' save(pick) already pinned it
  // A pin left from an earlier connection (perhaps to a budget deleted since) would answer for that one.
  if (await pinnedServerBudget()) await clearServerBudgetPin();
  const cur = await currentServerBudget();
  if (!cur.id) throw new Error(cur.status === 401 ? 'Not signed in to the server' : cur.status ? 'Server answered ' + cur.status : 'Server unreachable');
  await pinServerBudget(cur.id);
  return cur.id;
}

/** serverBudget: the server budget id boot came from (bindNewLink), remembered with the copy. */
async function replaceWithServer(boot, extraRows = null, serverBudget = null) {
  const ts = now();
  await db.transaction('rw', TABLES.map(t => db[t]).concat(db.outbox, db.meta), async () => {
    for (const t of TABLES) await db[t].clear();
    await db.outbox.clear();
    await db.meta.clear();
    for (const t of TABLES) await db[t].bulkPut(boot.data[t] || []);
    if (extraRows) {
      for (const t of TABLES) {
        const rows = (extraRows[t] || []).map(r => ({ ...r, updated_at: ts }));
        await db[t].bulkPut(rows);
        await db.outbox.bulkAdd(rows.map(r => ({ tbl: t, row_id: r.id })));
      }
    }
    await setMeta('cursor', boot.cursor);
    // The server budget's replace marker, as a first download keeps it (store.js bootstrapIfEmpty).
    // Without it the first sync took this copy for one the server had since replaced, cleared it and
    // downloaded the budget again: anything the server didn't take from it was gone from the phone.
    if (boot.epoch != null) await setMeta('epoch', boot.epoch);
    await setMeta('seeded', ts);
    if (serverBudget) await setMeta(BOUND_META, serverBudget);
  });
  syncState.conflicts = 0;   // the copy is made again (its meta, with the count, went above)
}

/** The phone takes the server's budget. */
export async function useServer(boot, serverBudget = null) {
  await snapshotPhone('use-server');
  await replaceWithServer(boot, null, serverBudget);
  await setMode('server');
}

/**
 * The phone's budget is added to the server's; the next sync uploads it. Also "Upload" (the server
 * budget is empty). Rows go up under ids the target can take (idsForTarget).
 */
export async function merge(boot, phone, serverBudget = null) {
  await snapshotPhone('merge');
  const plan = planMerge(idsForTarget(phone, boot.data), boot.data);
  await replaceWithServer(boot, plan.rows, serverBudget);
  await setMode('server');
  return plan.matched;
}

/**
 * Offline and about to connect (Test, Connect, pairing, Put on your server): forget a pin left from an
 * earlier connection. The shell sends it with every request, so a budget deleted on the server since
 * answers 404 to all of them and the list of budgets is never reached. The budget picked next is pinned
 * again (save(pick) or bindNewLink). Never while connected: there the pin keeps syncing in its budget.
 */
export async function forgetOldPin() {
  if (isLocal() && (await pinnedServerBudget())) await clearServerBudgetPin();
}

/**
 * Back to offline mode. The data stays on the phone, its unsynced changes too; reconnecting later goes
 * through the first-connect choice again (use the server's budget, upload or merge), to whichever server
 * budget is picked then. So the old pin and what the copy remembers about it go (v1.73.5): kept, a
 * budget deleted on the server would answer 404 to the reconnect.
 */
export async function disconnect() {
  await setMode('local');
  await sync().catch(() => {});   // a sync under way ends with the old pin; none starts now (offline)
  await db.meta.delete('cursor');
  await db.meta.delete(BOUND_META);
  await db.meta.delete(MOVED_META);
  await forgetOldPin();
}

/**
 * Sync card: reasons a connected phone budget can't sync until it's tied to another server budget (its
 * own was deleted or unshared, main moved, pin and copy disagree). Those get "Connect to another budget on
 * this server" (Settings: disconnect(), then Connect with the saved addresses).
 */
export const canRelink = err => !!err && [missingBudgetText(true), mainMovedText(), pinMismatchText()].includes(err);

/**
 * The Sync card's way to another server budget, by the app's bridge. Bridge 16+ apps ship screens whose
 * ServerCard carries out the pending 'connect' action (budget list at once). Older apps serve their own
 * bundled screens once a budget is offline (UiFiles.kt: downloaded screens only while connected), and
 * those ignore it, so there: disconnect only, and say what to tap next ("Set up by address instead…",
 * "Set up a server…" before pairing, bridge 12), with no pending action left behind.
 */
export function relinkSteps(bridge) {
  if (bridge >= 16) return {
    button: 'Connect to another budget on this server', title: 'Connect to another budget', ok: 'Continue', pending: true, after: null,
    confirm: "Choose another budget on your server for this one to sync with. Until you do, it's offline. Everything on this phone stays, and you choose what happens to it when it connects.",
  };
  const setUp = bridge >= 12 ? 'Set up by address instead…' : 'Set up a server…';
  return {
    button: 'Disconnect and choose another budget', title: 'Disconnect and choose another budget', ok: 'Disconnect', pending: false,
    confirm: `This disconnects this budget from your server first, so it's offline until you choose another one. Everything on this phone stays, including changes that haven't been sent. Then, on the Sync & server page, tap "${setUp}" (your server's addresses are kept), tap Connect, and pick the budget. You choose what happens to this phone's changes when it connects.`,
    after: `Disconnected. This budget is offline now. Next, tap "${setUp}" (your server's addresses are already filled in), then Connect, and pick the budget to sync with.`,
  };
}

/**
 * The Sync card button: ask (relinkSteps' text), disconnect, then on bridge 16+ leave ServerCard the
 * 'connect' action, else say what to tap next. true when it disconnected (Settings then reopens Sync &
 * server). dialogs: { ask, tell } (dialog.js; tests pass their own).
 */
export async function relinkBudget(bridge, dialogs = { ask, tell }) {
  const how = relinkSteps(bridge);
  if (!(await dialogs.ask(how.confirm, { title: how.title, ok: how.ok }))) return false;
  await disconnect();
  if (how.pending) setPendingAction(budgetId(), 'connect');
  if (how.after) await dialogs.tell(how.after, { title: how.title }).catch(() => {});
  return true;
}

/** Settings' Disconnect: what happens to changes made on this phone (ServerCard's connect choice). */
export const DISCONNECT_TEXT = "Stop syncing and go back to offline mode? Your budget stays on this phone. Changes you make on this phone wait here. When you connect again you choose: merge them into the server's budget (they're uploaded), or use the server's budget instead (they're kept in a safety copy on this phone and not uploaded).";
