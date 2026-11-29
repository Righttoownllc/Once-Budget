// What Settings › Sync & server says about the last sync. No imports: store.js and Settings use it, and
// tests load it on its own.

/**
 * The server accepted this device but doesn't have the budget it asked for (deleted on the server, or
 * its owner stopped sharing it). native: the Android app ("this phone"), else a browser.
 */
export const missingBudgetText = (native = true) =>
  "Your server doesn't have this budget for you any more: it was deleted, or its owner stopped sharing it. Everything stays on " +
  (native ? 'this phone.' : 'this browser.');

/**
 * The Sync card's reason line, or null. sync: store.js syncState; me: fetchMe's last answer (platform.js).
 * The last sync's own error comes first. Without one, a /api/me answer of "no such budget" still explains
 * why nothing syncs, for example right after the app starts, before its first sync has come back.
 */
export function syncCardError(sync, me, native = true) {
  if (sync?.lastError) return sync.lastError;
  if (me?.missing) return missingBudgetText(native);
  return null;
}

/**
 * The part of syncState the Sync card shows, as one comparable value: Settings redraws (and asks the
 * server who's signed in again) whenever it changes, not only when it is next drawn for other reasons.
 */
export const syncCardKey = s => JSON.stringify([s?.lastSync ?? null, s?.lastError ?? null, !!s?.needsLogin, s?.conflicts || 0, !!s?.unreachable]);

/**
 * A sync where the server refused n rows because their ids belong to another budget on it (it never
 * moves a row across budgets). The rows stay on this device; what to do to send them as new copies.
 * native: the Android app (Disconnect, connect again and Merge gives them fresh ids, connect.js), else a
 * browser (a browser copy holds one server budget's rows, so this is rare there).
 */
export const conflictsText = (n, native = true) =>
  `${n === 1 ? "1 change wasn't" : `${n} changes weren't`} uploaded because the same items belong to another budget on your server. ` +
  (native
    ? "They're still on this phone, but not in this budget on the server. To add them as new copies: Settings › Sync & server › Disconnect, then connect again, pick this budget, and choose Merge both (or Upload)."
    : "They're still in this browser, but not in this budget on the server. Export JSON keeps a copy of them; importing that file into a new budget gives them their own copies.");
