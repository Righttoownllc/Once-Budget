// Connecting the Android app to the user's own server (opt-in), and back to offline mode.
//
// First connect: the phone's offline budget and the server's may both hold data. Before anything
// changes, a safety copy of the phone's data is saved inside the app. Then either
//   useServer — the phone takes the server's budget (its own is replaced), or
//   merge     — the phone's rows are added to the server's. Starter categories, groups and
//               accounts with the same name are matched up, so there's one "Groceries", not two.
//               ("Upload", when the server budget is empty, is the same.) Rows the server budget
//               doesn't have go up with fresh ids (idsForTarget), so a copy that came from another
//               server budget isn't refused there.
import { db, TABLES, setMeta, now, sync, resetSyncBackoff, uuid } from './store.js';
import { remapPref } from './features.js';
import { apiFetch, callNative, hasServerBudgets, currentServerBudget, pinServerBudget, pinnedServerBudget, clearServerBudgetPin, isLocal, setPendingAction, budgetId } from './platform.js';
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
/** Sign in again the way the user did last time (banner when the session expired). */
export async function reSignIn() {
  const s = await serverSettings();
  const r = await (s.loginMethod === 'browser' ? browserSignIn() : signIn()).catch(e => ({ ok: false, message: e.message }));
  if (!r.ok && r.message) await tell(r.message, { title: 'Sign in' });
  if (!r.ok) return false;
  // Signed in, but is the server actually letting us in now? If it still refuses, say why instead of
  // bouncing back to the same banner.
  const t = await testServer().catch(() => null);
  const ok = t && ['home', 'away'].some(k => t[k]?.status === 200);
  if (!ok) {
    await tell(t?.away?.needsLogin ? 'Cloudflare still asks for a sign-in. Try "Sign in with browser" under Settings › Sync & server.'
      : 'Signed in, but your server still refuses the connection. Open Settings › Sync & server and tap Save & test for details.');
    return false;
  }
  return true;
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

/** Phone rows rewritten to point at the server's matching groups/categories/accounts. Pure, for testing. */
export function planMerge(phone, server) {
  const sGroups = live(server.category_groups), sCats = live(server.categories), sAccts = live(server.accounts);
  const groupMap = {}, catMap = {}, acctMap = {};
  for (const g of live(phone.category_groups)) {
    const m = sGroups.find(s => key(s.name) === key(g.name));
    if (m) groupMap[g.id] = m.id;
  }
  for (const c of live(phone.categories)) {
    const inGroup = groupMap[c.group_id];
    const same = sCats.filter(s => key(s.name) === key(c.name));
    const m = same.find(s => s.group_id === inGroup) || (same.length === 1 ? same[0] : null);
    if (m) catMap[c.id] = m.id;
  }
  for (const a of live(phone.accounts)) {
    const m = sAccts.find(s => key(s.name) === key(a.name) && s.type === a.type);
    if (m) acctMap[a.id] = m.id;
  }
  const cat = id => (id && catMap[id]) || id;
  const acct = id => (id && acctMap[id]) || id;
  const out = {};
  out.category_groups = live(phone.category_groups).filter(g => !groupMap[g.id]);
  out.categories = live(phone.categories).filter(c => !catMap[c.id]).map(c => ({ ...c, group_id: groupMap[c.group_id] || c.group_id }));
  out.accounts = live(phone.accounts).filter(a => !acctMap[a.id]);
  out.transactions = live(phone.transactions).map(t => ({ ...t, category_id: cat(t.category_id), account_id: acct(t.account_id) }));
  out.budget_months = live(phone.budget_months).map(b => ({ ...b, category_id: cat(b.category_id) }));
  out.scheduled = live(phone.scheduled).map(s => ({ ...s, category_id: cat(s.category_id), account_id: acct(s.account_id), ...(s.transfer_to ? { transfer_to: acct(s.transfer_to) } : {}) }));
  out.payee_rules = live(phone.payee_rules).map(r => ({ ...r, category_id: cat(r.category_id) }));
  out.household_prefs = live(phone.household_prefs).map(p => (p.id.startsWith('card:') ? { ...p, value: acct(p.value) } : p));
  return { rows: out, matched: { groups: Object.keys(groupMap).length, categories: Object.keys(catMap).length, accounts: Object.keys(acctMap).length } };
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
