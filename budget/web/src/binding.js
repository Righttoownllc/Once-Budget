// Which budget on the server a copy on this device belongs to (v1.73.5). No imports: store.js uses it,
// and tests load it on its own.
//
// Every copy (one IndexedDB per budget) remembers the id of the server budget it was downloaded from and
// syncs with, in meta "serverBudget". The app pins that id in the shell (server.set serverBudget, sent as
// X-Budget); the browser sends it as x-budget. Then a deleted server budget answers 404 ("no such
// budget") instead of the server quietly answering for whichever budget is your main one next.
//
// Copies from before v1.73.5 don't know their id. For those, sameBudget() compares the copy's row ids
// with the budget the server answers for now, once, before the copy is bound to it.

/** IndexedDB meta (not a budget setting): the server budget id this copy belongs to. */
export const BOUND_META = 'serverBudget';
/** IndexedDB meta, app: the main budget a copy from before v1.73.5 was found not to come from (store.js). */
export const MOVED_META = 'serverBudgetMoved';

// Tables whose ids tell budgets apart: random ids, never shared between budgets. (household_prefs ids
// such as "setup:done" are the same in every budget; budget_months are left out to keep it to rows
// people made.)
const ID_TABLES = ['accounts', 'category_groups', 'categories', 'transactions', 'scheduled', 'payee_rules'];
/** Fewer rows than this already on the server says nothing either way. */
const MIN_ROWS = 3;

/**
 * Whether the rows of this copy came from server budget `boot` (its /api/bootstrap answer, which also
 * lists rows deleted there): 'same' | 'different' | 'unknown'.
 *   local:   { table: rows } of this copy
 *   pending: Set of "table:id" still waiting in the outbox (new here, not on any server yet)
 *   epoch:   this copy's meta epoch
 * A budget on the server only loses rows outright when it's restored or erased, and then its epoch
 * changes: so with the same epoch, rows this copy already synced are all still there (a few refused as
 * belonging to another budget aside). If fewer than half are, the copy came from another budget.
 * A different or unknown epoch, or too few synced rows, proves nothing: 'unknown'.
 */
export function sameBudget(local, pending, epoch, boot) {
  if (!boot || !boot.data) return 'unknown';
  if (epoch === undefined || epoch === null || boot.epoch === undefined || boot.epoch === null || Number(epoch) !== Number(boot.epoch)) return 'unknown';
  let mine = 0, found = 0;
  for (const t of ID_TABLES) {
    const there = new Set((boot.data[t] || []).map(r => String(r.id)));
    for (const r of local?.[t] || []) {
      if (r?.id == null || pending?.has(t + ':' + r.id)) continue;
      mine++;
      if (there.has(String(r.id))) found++;
    }
  }
  if (mine < MIN_ROWS) return 'unknown';
  return found * 2 >= mine ? 'same' : 'different';
}

/**
 * App: this budget is set to sync with one server budget, but its data came from another one (meta and
 * pin disagree). Nothing is sent until it's connected again.
 */
export const pinMismatchText = () =>
  "This budget's data came from a different budget on your server than the one it's set to sync with, so nothing was sent. " +
  'Everything stays on this phone. To choose again, Disconnect under Settings › Sync & server and connect again.';

/**
 * App, a copy from before v1.73.5: your main budget on the server isn't the one this phone's data came
 * from any more (it was deleted or unshared, and the server moved you to another one).
 */
export const mainMovedText = () =>
  "Your server's main budget is no longer the one this phone was syncing with: it was deleted, or its owner stopped sharing it. " +
  "Nothing was sent to the other budget, and everything stays on this phone. To use the server's budget instead, Disconnect under Settings › Sync & server and connect again.";

/**
 * Browser: the main budget its copy came from is gone and it now shows your main budget as it is now.
 * dropped: changes made in this browser that hadn't synced (they belonged to the old budget). name: the
 * budget it shows now, if known.
 */
export const browserMovedText = (dropped = 0, name = '') =>
  'Your main budget on the server is gone (deleted, or no longer shared with you), so this browser now shows ' +
  (name ? `your main budget, ${name}.` : 'your main budget as it is now.') +
  (dropped === 1 ? " 1 change made in this browser that hadn't synced yet belonged to the old budget and wasn't copied into it." :
    dropped > 1 ? ` ${dropped} changes made in this browser that hadn't synced yet belonged to the old budget and weren't copied into it.` : '');

/**
 * App, Choose a budget: the server budgets already on this phone. list: budgets.list (mode, serverBudget);
 * main: the server's main budget id for the open budget's connection. A connected budget is pinned to an
 * id (v1.73.5, also when it's your main one); one connected before that and never synced since has no id
 * yet and still follows your main budget.
 */
export const linkedServerBudgets = (list, main) =>
  new Set((list || []).filter(b => b.mode === 'server').map(b => b.serverBudget || main).filter(Boolean));
