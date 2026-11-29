// Import JSON (Settings › Backups & data, and "Restore from a backup file" on the first-run welcome):
// one copy of the checks and the import itself.
import { db, TABLES, put, putMany, beginBatch, endBatch } from './store.js';
import { freshIds } from './features.js';

/**
 * Imports a .json backup (the same shape as Export JSON and the server's /api/export) into the open
 * budget. data: loadAll()'s data for it; local: offline mode (the message says "syncing" otherwise).
 * Resolves { ok, msg, toast }: msg is the line to show; toast (on failure) the short version.
 */
export async function importBackupFile(file, data, local) {
  // A file that isn't a backup (not JSON, cut short, some other app's) says so instead of doing nothing.
  let json;
  try { json = JSON.parse(await file.text()); } catch { json = null; }
  if (!json || typeof json !== 'object' || !json.data || typeof json.data !== 'object' || !TABLES.some(t => Array.isArray(json.data[t]))) {
    const why = json ? "it doesn't hold a budget" : "it isn't a readable backup (it may be damaged or cut short)";
    return { ok: false, msg: `Couldn't import ${file.name}: ${why}. Nothing was changed. Choose a .json backup made with Export.`, toast: `Couldn't import ${file.name}` };
  }
  // A backup from another budget gets fresh ids, so it can never collide with (or, on a server,
  // be refused because of) the budget it came from. Restoring into the same budget keeps ids.
  const ids = TABLES.flatMap(t => (json.data?.[t] || []).map(r => r.id)).filter(Boolean);
  const overlap = ids.length && (await Promise.all(TABLES.map(t => db[t].bulkGet((json.data?.[t] || []).map(r => r.id))))).flat().some(Boolean);
  const copied = ids.length > 0 && !overlap;
  if (copied) json = { ...json, data: freshIds(json.data) };
  let n = 0, replaced = false;
  beginBatch(`Import ${file.name}`);
  try {
    // Restoring into an empty budget (fresh install or after Erase): the starter categories would
    // end up next to the backup's own, so retire them first. Same batch, so Undo brings them back.
    const empty = !data.accounts.length && !data.txs.length && !data.months.length;
    if (empty && json.data?.category_groups?.length) {
      for (const c of data.categories) await put('categories', { ...c, deleted: 1 });
      for (const g of data.groups) await put('category_groups', { ...g, deleted: 1 });
      replaced = data.groups.length > 0;
    }
    // One write per table (thousands of single writes took minutes on a phone).
    for (const t of TABLES) { const rows = json.data?.[t] || []; if (rows.length) { await putMany(t, rows); n += rows.length; } }
  }
  finally { endBatch(); }
  return { ok: true, n, msg: `Imported ${n} rows${copied ? ' as a copy' : ''}${replaced ? ' (replacing the starter categories)' : ''}${local ? '' : '; syncing'}. Undo is under History if needed.` };
}
