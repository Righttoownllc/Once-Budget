// A change that is rolled back (a throw inside store.atomically, an abort, a failed save, a sync answer
// that can't be applied) must leave the page's in-memory copy of the tables (store.liveRows, what every
// screen reads) equal to storage: the copy is written as each write happens, and used to keep the
// rolled-back rows until the app reloaded.
// Runs the real store.js on the real Dexie over an in-memory IndexedDB (fake-indexeddb). Fictional data only.
// Run from budget/web:  node --no-warnings --test test/store-rollback.test.mjs
import 'fake-indexeddb/auto';
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.__APP_VERSION__ = 'test'; globalThis.__CHANGELOG__ = [];
globalThis.window = globalThis;
globalThis.addEventListener ||= () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent ||= class { constructor(t, o) { this.type = t; Object.assign(this, o); } };
// Offline unless a test says otherwise (the sync cases).
const net = { onLine: false };
Object.defineProperty(globalThis, 'navigator', { value: net, configurable: true, writable: true });
const si = globalThis.setInterval; globalThis.setInterval = (...a) => { const t = si(...a); t.unref?.(); return t; };
// The store's own timed sync (1.5 s after a write) would redraw in the middle of a slow run: never started.
const st = globalThis.setTimeout; globalThis.setTimeout = (fn, ms, ...a) => { if (ms >= 1000) return 0; const t = st(fn, ms, ...a); t.unref?.(); return t; };
// The server's answer to the next request, set by the sync cases: (url) => body.
globalThis.__api = null;
const stubs = {
  'platform.js': `export const budgetId = () => 'main'; export const budgetDbName = () => 'budget-rollback-test';
    export const isLocal = () => false; export const isNative = false; export const haptic = () => {};
    export const apiFetch = async (url) => { if (!globalThis.__api) throw new Error('offline'); const body = await globalThis.__api(url); return { ok: true, status: 200, json: async () => body }; };
    export const webServerBudget = () => null; export const switchBudget = async () => {};`,
};
const hooks = `const stubs = ${JSON.stringify(stubs)};
export async function resolve(spec, ctx, next) {
  const f = spec.split('/').pop();
  if (spec.startsWith('.') && stubs[f] && ctx.parentURL?.includes('/src/')) return { url: 'data:text/javascript,' + encodeURIComponent(stubs[f]), shortCircuit: true };
  return next(spec, ctx);
}`;
register('data:text/javascript,' + encodeURIComponent(hooks));
const store = await import('../src/store.js');
const { default: Dexie } = await import('dexie');
const { db, put, putMany, setPref, assign, atomically, liveRows, TABLES } = store;

const is = (got, want, what) => assert.ok(got === want, `${what}: ${got}, expected ${want}`);
const M = '2026-11';
const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
/** A row with its columns in a fixed order (the copy in memory and storage may order them differently). */
const canon = r => Object.fromEntries(Object.entries(r).sort(([a], [b]) => (a < b ? -1 : 1)));
/** What storage holds: every budget table's live rows, as text per table. */
const stored = async () => { const o = {}; for (const t of TABLES) o[t] = JSON.stringify((await db[t].toArray()).filter(r => !r.deleted).sort(byId).map(canon)); return o; };
/** What the open page holds (the in-memory copy every screen reads), as text per table. */
const shown = async () => { const o = {}; for (const t of TABLES) o[t] = JSON.stringify((await liveRows(t)).map(canon)); return o; };
/** Two of the above are the same; says only which tables differ (never prints the rows). */
const same = (got, want, what) => { const diff = TABLES.filter(t => got[t] !== want[t]); assert.ok(!diff.length, `${what}: not what storage holds in ${diff.join(', ')}`); };
/** History, the outbox and what Undo/Redo would offer, as short text. */
const trail = async () => { const r = await store.redoable(); return [await db.history.count(), await db.outbox.count(), (await store.historyList()).map(h => h.label + (h.undone ? ' (undone)' : '') + ' x' + h.count).join(' | '), r ? r.label : 'no redo'].join(' ; '); };
/** A small budget. warm: the page's copy of every table is read (as an open page has); otherwise no table is. */
async function fresh({ warm = true } = {}) {
  for (const t of [...TABLES, 'history', 'outbox', 'meta']) await db[t].clear();
  await db.accounts.bulkPut([{ id: 'chk', name: 'Demo Checking', type: 'checking', on_budget: 1, deleted: 0, updated_at: 1 }, { id: 'visa', name: 'Visa Demo', type: 'credit', on_budget: 1, deleted: 0, updated_at: 1 }]);
  await db.category_groups.bulkPut([{ id: 'g', name: 'Everyday', sort: 0, deleted: 0, updated_at: 1 }]);
  await db.categories.bulkPut([{ id: 'groc', group_id: 'g', name: 'Groceries', deleted: 0, updated_at: 1 }, { id: 'fuel', group_id: 'g', name: 'Fuel', deleted: 0, updated_at: 1 }]);
  await db.budget_months.bulkPut([{ id: 'bm1', category_id: 'groc', month: M, assigned: 40000, deleted: 0, updated_at: 1 }]);
  await db.transactions.bulkPut([{ id: 't1', account_id: 'chk', date: M + '-03', amount: -1250, payee: 'Demo Shop', category_id: 'groc', cleared: 0, deleted: 0, updated_at: 1 }]);
  await db.household_prefs.bulkPut([{ id: 'demo:note', value: 'before', deleted: 0, updated_at: 1 }]);
  if (warm) same(await shown(), await stored(), 'the page at the start');
}
const assigned = async cat => (await liveRows('budget_months')).filter(b => b.category_id === cat && b.month === M).reduce((s, b) => s + b.assigned, 0);
const txs = async () => (await liveRows('transactions')).map(r => r.id + ':' + r.amount).join();
const tx = (id, amount, payee = 'Sample Cafe', more = {}) => ({ id, account_id: 'chk', date: M + '-05', amount, payee, category_id: 'groc', cleared: 0, ...more });
/**
 * Runs `run` (which must be rolled back). Each redraw reads the tables at once, as a screen does.
 * Checks: one redraw (`redraws`), what it read, the page afterwards, storage, and the trail are as before.
 */
async function rolledBack(what, run, rejects, { redraws = 1 } = {}) {
  const s0 = await stored(), t0 = await trail();
  const drawn = []; const un = store.subscribe(() => drawn.push(shown()));
  try { await assert.rejects(run(), rejects); } finally { un(); }
  is(drawn.length, redraws, what + ': redraws');
  same(await stored(), s0, what + ': storage itself');
  for (const d of drawn) same(await d, s0, what + ': what the redraw read');
  same(await shown(), s0, what + ': the open page');
  is(await trail(), t0, what + ': History, outbox, Undo and Redo');
}
const historyFull = function () { throw new Error('history full'); };
/** `run` with every History write failing (so a save fails after its row was written). */
async function withHistoryFull(run) { db.history.hook('creating', historyFull); try { return await run(); } finally { db.history.hook('creating').unsubscribe(historyFull); } }

test('abort after 1 of 2 writes: the page shows what storage holds, one redraw, nothing in History, the outbox, Undo or Redo', async () => {
  await fresh();
  await rolledBack('a throw between two assignments', () => atomically(async () => {
    await assign('groc', M, 30000);
    is(await assigned('groc'), 30000, 'inside the transaction the page already has the first write');
    throw Object.assign(new Error('refused'), { inexact: true });
    await assign('fuel', M, 10000);   // eslint-disable-line no-unreachable
  }), e => e.inexact === true);
  is(await assigned('groc'), 40000, 'Groceries assigned'); is(await assigned('fuel'), 0, 'Fuel assigned');
});

test('atomically that wrote two tables and then failed: both are as storage holds', async () => {
  await fresh();
  await rolledBack('two tables', () => atomically(async () => {
    await assign('groc', M, 12345);
    await put('transactions', tx('t2', -999));
    throw new Error('killed part way');
  }), /killed part way/);
  is(await txs(), 't1:-1250', 'transactions on the page'); is(await assigned('groc'), 40000, 'Groceries assigned');
});

test('abort after writes to four tables (an add, an edit, a delete, settings): all are as storage holds', async () => {
  await fresh();
  await rolledBack('four tables', () => atomically(async () => {
    await assign('groc', M, 12345);
    await put('transactions', tx('t2', -999, 'Sample Cafe', { account_id: 'visa', category_id: 'fuel' }));
    await put('transactions', tx('t1', -7777, 'Demo Shop'));
    await store.remove('categories', 'fuel');
    await setPref('demo:note', 'after');
    await setPref('demo:new', 'x');
    throw new Error('killed part way');
  }), /killed part way/);
  is(await txs(), 't1:-1250', 'transactions on the page');
  is((await liveRows('household_prefs')).map(r => r.id + '=' + r.value).join(), 'demo:note=before', 'settings on the page');
  is((await liveRows('categories')).length, 2, 'categories on the page');
});

test('a failing put (its History row cannot be written; a value storage cannot hold): the redraw shows what storage holds', async () => {
  await fresh();
  await withHistoryFull(() => rolledBack('put, edit', () => put('transactions', tx('t1', -9900, 'Demo Shop')), /history full/));
  await withHistoryFull(() => rolledBack('put, new row', () => put('transactions', tx('t7', -5)), /history full/));
  await rolledBack('put, a value storage refuses', () => put('transactions', tx('t1', -8800, 'Demo Shop', { memo: () => {} })), () => true);
  is(await txs(), 't1:-1250', 'transactions on the page');
  is(String(store.syncState.lastError).startsWith('Save failed'), true, 'the failure is reported');
  await put('transactions', tx('t1', -9900, 'Demo Shop'));
  same(await shown(), await stored(), 'the open page after the save that worked');
  is(await txs(), 't1:-9900', 'the amount');
});

test('a failing putMany (History; one row of the batch refused by storage): none of its rows stay on the page', async () => {
  await fresh();
  await withHistoryFull(() => rolledBack('putMany', () => putMany('transactions', [tx('t8', -1), tx('t9', -2), tx('t1', -3, 'Demo Shop')], 'Imported 3'), /history full/));
  await rolledBack('putMany, second row refused', () => putMany('transactions', [tx('t8', -1), tx('t9', -2, 'Sample Cafe', { memo: () => {} })], 'Imported 2'), () => true);
  await withHistoryFull(() => rolledBack('putMany, another table', () => putMany('categories', [{ id: 'c9', group_id: 'g', name: 'Demo extra' }], 'Imported 1'), /history full/));
  is(await txs(), 't1:-1250', 'transactions on the page');
  await putMany('transactions', [tx('t8', -1), tx('t9', -2)], 'Imported 2');
  same(await shown(), await stored(), 'the open page after the import that worked');
  is(await txs(), 't1:-1250,t8:-1,t9:-2', 'transactions on the page');
});

test('a failing assign (new row, changed row, and one that folds a duplicate): the page keeps the stored amounts', async () => {
  await fresh();
  await withHistoryFull(() => rolledBack('assign, changed row', () => assign('groc', M, 777), /history full/));
  await withHistoryFull(() => rolledBack('assign, new row', () => assign('fuel', M, 888), /history full/));
  is(await assigned('groc'), 40000, 'Groceries assigned'); is(await assigned('fuel'), 0, 'Fuel assigned');
  // Two live rows for one category and month: assign folds them (two writes), and fails on the second.
  await db.budget_months.bulkPut([{ id: 'bm2', category_id: 'groc', month: M, assigned: 100, deleted: 0, updated_at: 1 }]);
  same(await shown(), await stored(), 'the page with the duplicate');
  let n = 0; const second = function () { if (++n === 2) throw new Error('history full'); };
  db.history.hook('creating', second);
  try { await rolledBack('assign, folding a duplicate', () => assign('groc', M, 999), /history full/); } finally { db.history.hook('creating').unsubscribe(second); }
  is(n, 2, 'it failed on its second write');
  is(await assigned('groc'), 40100, 'Groceries assigned (both rows, as stored)');
});

test('a failure after earlier saves in the same session: what was saved before stays, on the page and in History', async () => {
  await fresh();
  await put('transactions', tx('tA', -100, 'Before'));
  await putMany('transactions', [tx('tB', -200), tx('tC', -300)], 'Imported 2');
  await assign('fuel', M, 2500);
  await setPref('demo:note', 'saved');
  const t0 = await trail();
  await rolledBack('atomically over the saved rows', () => atomically(async () => {
    await put('transactions', tx('tA', -111, 'Before'));
    await store.remove('transactions', 'tB');
    await assign('fuel', M, 1);
    await setPref('demo:note', 'lost');
    throw new Error('killed part way');
  }), /killed part way/);
  await withHistoryFull(() => rolledBack('put over a saved row', () => put('transactions', tx('tC', -333)), /history full/));
  await withHistoryFull(() => rolledBack('assign over a saved amount', () => assign('fuel', M, 2), /history full/));
  is(await txs(), 't1:-1250,tA:-100,tB:-200,tC:-300', 'transactions on the page');
  is(await assigned('fuel'), 2500, 'Fuel assigned');
  is((await liveRows('household_prefs')).find(r => r.id === 'demo:note').value, 'saved', 'the setting');
  is(await trail(), t0, 'History, outbox, Undo and Redo');
  is(await db.history.count(), 5, 'History rows'); is(await db.outbox.count(), 5, 'rows to send');
});

test('an abort leaves what other, committed changes wrote: one before it, one started while it ran (same table), one in another table', async () => {
  await fresh();
  await put('transactions', tx('tA', -100, 'Before'));
  const acct = (await liveRows('accounts')).find(a => a.id === 'chk');
  const failing = atomically(async () => {
    await put('transactions', tx('tX', -5000, 'Rolled back', { account_id: 'visa', category_id: 'fuel' }));
    await assign('groc', M, 1);
    throw new Error('killed part way');
  });
  // Started while the failing one is open: they wait for it in the database, and commit after its rollback.
  const other = put('transactions', tx('tB', -200, 'Meanwhile'));
  const otherPref = setPref('demo:note', 'meanwhile');
  await assert.rejects(failing, /killed part way/);
  await other; await otherPref;
  same(await shown(), await stored(), 'the open page');
  is(await txs(), 't1:-1250,tA:-100,tB:-200', 'transactions on the page');
  is((await liveRows('household_prefs')).find(r => r.id === 'demo:note').value, 'meanwhile', 'the setting saved meanwhile');
  is(await assigned('groc'), 40000, 'Groceries assigned');
  assert.ok((await liveRows('accounts')).find(a => a.id === 'chk') === acct, 'a table the rolled-back change did not write is not read again');
  is((await store.historyList()).map(h => h.label).sort().join(' | '), 'Added Before -$1.00 | Added Meanwhile -$2.00 | Changed setting demo:note', 'History');
});

test('a committed change made while the page re-reads after an abort is not lost', async () => {
  await fresh();
  await assert.rejects(atomically(async () => { await assign('groc', M, 2); throw new Error('killed part way'); }), /killed part way/);
  const reading = liveRows('budget_months');        // the redraw's read, under way
  const writing = assign('fuel', M, 600);           // and a save at the same moment
  await reading; await writing;
  same(await shown(), await stored(), 'the open page');
  is(await assigned('fuel'), 600, 'Fuel assigned'); is(await assigned('groc'), 40000, 'Groceries assigned');
});

test('a read of a table under way while a change to it is rolled back never keeps the rolled-back rows', async () => {
  // 1. The table has not been read yet; the read starts just before the change that fails.
  await fresh({ warm: false });
  let s0 = await stored();
  let reading = liveRows('transactions');
  await assert.rejects(atomically(async () => { await put('transactions', tx('tX', -5000)); await put('transactions', tx('t1', -1, 'Demo Shop')); throw new Error('killed part way'); }), /killed part way/);
  is((await reading).map(r => r.id + ':' + r.amount).join(), 't1:-1250', '1. what the read returned');
  same(await shown(), s0, '1. the open page'); same(await stored(), s0, '1. storage');
  // 2. Not read yet; the read starts inside the change, after its writes (it sees them), and the change then fails.
  await fresh({ warm: false });
  s0 = await stored();
  await assert.rejects(atomically(async () => {
    await put('transactions', tx('tX', -5000)); await assign('groc', M, 5);
    reading = Promise.all([liveRows('transactions'), liveRows('budget_months')]).catch(() => null);
    throw new Error('killed part way');
  }), /killed part way/);
  await reading;
  same(await shown(), s0, '2. the open page'); same(await stored(), s0, '2. storage');
  // 3. The same, with the read finished inside the change before it fails.
  await fresh({ warm: false });
  s0 = await stored();
  await assert.rejects(atomically(async () => {
    await put('transactions', tx('tX', -5000));
    is(await txs(), 't1:-1250,tX:-5000', '3. inside the change the read has its write');
    throw new Error('killed part way');
  }), /killed part way/);
  same(await shown(), s0, '3. the open page'); same(await stored(), s0, '3. storage');
  // 4. The re-read after one rollback is under way when a second change to the table is rolled back.
  await fresh();
  s0 = await stored();
  await assert.rejects(atomically(async () => { await put('transactions', tx('tX', -5000)); throw new Error('killed part way'); }), /killed part way/);
  reading = liveRows('transactions');
  const second = atomically(async () => { await put('transactions', tx('tY', -6000)); await put('transactions', tx('t1', -2, 'Demo Shop')); throw new Error('killed again'); });
  const third = put('transactions', tx('tZ', -7000, 'Sample Cafe', { memo: () => {} }));   // a value storage refuses
  await assert.rejects(second, /killed again/); await assert.rejects(third);
  is((await reading).map(r => r.id + ':' + r.amount).join(), 't1:-1250', '4. what the read returned');
  same(await shown(), s0, '4. the open page'); same(await stored(), s0, '4. storage');
  // 5. Many reads and failing saves at once.
  const jobs = [];
  for (let i = 0; i < 8; i++) {
    jobs.push(liveRows('transactions'), liveRows('budget_months'));
    jobs.push(atomically(async () => { await put('transactions', tx('tQ' + i, -i - 1)); await assign('fuel', M, i + 1); throw new Error('killed part way'); }).catch(() => null));
  }
  await Promise.all(jobs);
  same(await shown(), s0, '5. the open page'); same(await stored(), s0, '5. storage');
});

test('a second attempt after an abort succeeds and shows the right figures; Undo and Redo work on it', async () => {
  await fresh();
  const move = async (fail) => atomically(async () => {
    store.beginBatch('Moved $50.00 from Groceries to Fuel');
    try {
      await assign('groc', M, 35000);
      if (fail) throw new Error('killed part way');
      await assign('fuel', M, 5000);
    } finally { store.endBatch(); }
  });
  await rolledBack('first attempt', () => move(true), /killed part way/);
  let redraws = 0; const un = store.subscribe(() => redraws++);
  await move(false); un();
  is(redraws, 1, 'redraws for the attempt that worked');
  same(await shown(), await stored(), 'the open page after the second attempt');
  is(await assigned('groc'), 35000, 'Groceries assigned'); is(await assigned('fuel'), 5000, 'Fuel assigned');
  is(await db.history.count(), 2, 'History rows'); is(await db.outbox.count(), 2, 'rows to send');
  const [h] = await store.historyList();
  is(h.label, 'Moved $50.00 from Groceries to Fuel', 'History label'); is(h.count, 2, 'changes in it');
  await store.undoBatch(h.batch);
  is(await assigned('groc'), 40000, 'Groceries after Undo'); is(await assigned('fuel'), 0, 'Fuel after Undo');
  same(await shown(), await stored(), 'the open page after Undo');
  await store.redo();
  is(await assigned('groc'), 35000, 'Groceries after Redo'); is(await assigned('fuel'), 5000, 'Fuel after Redo');
  same(await shown(), await stored(), 'the open page after Redo');
});

test('an Undo, and a Redo, that fail part way: the page shows what storage holds (the part that was saved)', async () => {
  await fresh();
  store.beginBatch('Demo change of two');
  try { await put('transactions', tx('tA', -100)); await put('transactions', tx('tB', -200)); } finally { store.endBatch(); }
  const [h] = await store.historyList();
  // Undo saves row by row; its second save fails.
  let n = 0; const second = function () { if (++n === 2) throw new Error('history full'); };
  db.history.hook('creating', second);
  try { await assert.rejects(store.undoBatch(h.batch), /history full/); } finally { db.history.hook('creating').unsubscribe(second); }
  same(await shown(), await stored(), 'the open page after the Undo that failed');
  is(await txs(), 't1:-1250,tA:-100', 'transactions on the page (one of the two taken back, as stored)');
  await store.undoBatch(h.batch);
  same(await shown(), await stored(), 'the open page after the Undo that worked');
  is(await txs(), 't1:-1250', 'transactions on the page');
  await withHistoryFull(() => assert.rejects(store.redo(), /history full/));
  same(await shown(), await stored(), 'the open page after the Redo that failed');
  is(await txs(), 't1:-1250', 'transactions on the page');
});

test('nested atomically: a throw in the inner one, or in the outer one after the inner finished, rolls back both on the page', async () => {
  await fresh();
  await rolledBack('inner throws', () => atomically(async () => {
    await assign('groc', M, 111);
    await atomically(async () => { await setPref('demo:note', 'inner'); throw new Error('inner failed'); });
  }), /inner failed/);
  await rolledBack('outer throws after the inner finished', () => atomically(async () => {
    await atomically(async () => { await setPref('demo:note', 'inner'); await assign('fuel', M, 222); });
    await put('transactions', tx('t3', -300));
    throw new Error('outer failed');
  }), /outer failed/);
  // An inner failure the outer function catches still ends the whole transaction (Dexie): nothing is kept.
  await rolledBack('inner failure caught by the outer function', () => atomically(async () => {
    await assign('groc', M, 333);
    try { await atomically(async () => { await setPref('demo:note', 'inner'); throw new Error('inner failed'); }); } catch {}
  }), () => true);
  // The same with a single save failing inside, caught, and the function carrying on.
  await rolledBack('a failed save caught by the function, which then reads and writes on', () => atomically(async () => {
    await put('transactions', tx('t4', -400));
    try { await withHistoryFull(() => put('accounts', { id: 'chk', name: 'Demo Checking 2', type: 'checking', on_budget: 1 })); } catch {}
    try { await liveRows('transactions'); } catch {}
    try { await put('transactions', tx('t5', -500)); } catch {}
  }), () => true);
  is(await txs(), 't1:-1250', 'transactions on the page');
});

test('aborts that are not a throw: Dexie\'s abort(), and the database ending the transaction itself (as when storage is full)', async () => {
  await fresh();
  await rolledBack('Dexie abort()', () => atomically(async () => {
    await assign('groc', M, 444); await setPref('demo:new', 'x');
    Dexie.currentTransaction.abort();
  }), () => true);
  await rolledBack('the database aborts', () => atomically(async () => {
    await assign('groc', M, 555); await setPref('demo:new', 'x');
    Dexie.currentTransaction.idbtrans.abort();
    await assign('fuel', M, 1);
  }), () => true);
  await rolledBack('a row with no key (the database refuses it and ends the transaction)', () => atomically(async () => {
    await assign('groc', M, 666);
    await db.household_prefs.add({ value: 'no key' });
  }), () => true);
});

test('a change reported as failed that storage kept after all (the transaction ended early) is shown as stored', async () => {
  await fresh();
  // Waiting on a timer inside atomically() lets the database commit before the function is done.
  await assert.rejects(atomically(async () => { await put('transactions', tx('tP', -4200)); await new Promise(res => st(res, 20)); await put('transactions', tx('tQ', -1)); }));
  same(await shown(), await stored(), 'the open page');
  is(await txs(), 't1:-1250,tP:-4200', 'transactions on the page (what storage kept)');
});

test('a transaction run on the database directly (as a sync, a download or Merge do) that fails: a read started the moment it fails gets what storage holds', async () => {
  await fresh();
  const s0 = await stored();
  let atFailure;
  await db.transaction('rw', db.transactions, db.accounts, async () => {
    await db.transactions.put({ ...tx('t1', -9999, 'Demo Shop'), deleted: 0, updated_at: 2 });
    await db.transactions.bulkPut([{ ...tx('tS', -1), deleted: 0, updated_at: 2 }]);
    await db.accounts.delete('visa');
    throw new Error('killed part way');
  }).catch(() => { atFailure = shown(); });
  same(await atFailure, s0, 'the read started at the failure');
  same(await shown(), s0, 'the open page'); same(await stored(), s0, 'storage');
  // Tables emptied and filled again in one transaction that fails (a download that replaces the copy).
  await db.transaction('rw', TABLES.map(t => db[t]), async () => {
    for (const t of TABLES) await db[t].clear();
    await db.accounts.bulkPut([{ id: 'gold', name: 'Gold Demo', type: 'credit', on_budget: 1, deleted: 0, updated_at: 2 }]);
    throw new Error('killed part way');
  }).catch(() => { atFailure = shown(); });
  same(await atFailure, s0, 'emptied and refilled: the read started at the failure');
  same(await shown(), s0, 'emptied and refilled: the open page'); same(await stored(), s0, 'emptied and refilled: storage');
});

test('a sync whose answer cannot be applied (a row without an id) is rolled back whole: page, storage, History and the outbox as before', async () => {
  await fresh();
  await put('transactions', tx('tA', -100, 'Waiting to send'));
  const empty = () => Object.fromEntries(TABLES.map(t => [t, []]));
  const s0 = await stored(), t0 = await trail();
  let asked = 0;
  globalThis.__api = () => { asked++; return { cursor: 7, version: 'test', changes: { ...empty(),
    accounts: [{ id: 'chk', name: 'Demo Checking (server)', type: 'checking', on_budget: 1, deleted: 0, updated_at: 5 }, { id: 'store', name: 'Store card', type: 'credit', on_budget: 1, deleted: 0, updated_at: 5 }],
    transactions: [{ ...tx('t1', -4444, 'Demo Shop'), deleted: 0, updated_at: 5 }, { ...tx('tS', -50, 'From the server'), deleted: 0, updated_at: 5 }],
    household_prefs: [{ value: 'a row without an id', deleted: 0, updated_at: 5 }] } }; };
  const drawn = []; const un = store.subscribe(() => drawn.push(shown()));
  net.onLine = true;
  try { await store.sync(); } finally { net.onLine = false; globalThis.__api = null; un(); }
  is(asked, 1, 'requests made');
  assert.ok(store.syncState.lastError, 'the sync reports the failure');
  same(await stored(), s0, 'storage');
  assert.ok(drawn.length >= 1, 'the page was redrawn');
  same(await drawn[drawn.length - 1], s0, 'what the last redraw read');
  same(await shown(), s0, 'the open page');
  is(await trail(), t0, 'History, outbox, Undo and Redo');
  is(await db.outbox.count(), 1, 'the change still waits to be sent');
  is(await store.getMeta('cursor'), undefined, 'the sync position did not move');
  // The next sync, with an answer that can be applied, lands.
  globalThis.__api = () => ({ cursor: 8, version: 'test', changes: { ...empty(), transactions: [{ ...tx('tS', -50, 'From the server'), deleted: 0, updated_at: 5 }] } });
  net.onLine = true;
  try { await store.sync(); } finally { net.onLine = false; globalThis.__api = null; }
  is(store.syncState.lastError, null, 'the next sync');
  same(await shown(), await stored(), 'the open page after the sync that worked');
  is(await txs(), 't1:-1250,tA:-100,tS:-50', 'transactions on the page');
});

test('a sync told the server\'s copy was replaced, whose clearing of this copy fails: nothing is cleared, on the page or in storage', async () => {
  await fresh();
  await put('transactions', tx('tA', -100, 'Waiting to send'));
  await store.setMeta('epoch', 'e1');
  const s0 = await stored(), t0 = await trail();
  globalThis.__api = () => ({ cursor: 9, version: 'test', epoch: 'e2', changes: Object.fromEntries(TABLES.map(t => [t, []])) });
  const clear = db.history.clear; db.history.clear = () => Promise.reject(new Error('could not clear'));
  net.onLine = true;
  try { await store.sync(); } finally { net.onLine = false; globalThis.__api = null; db.history.clear = clear; }
  assert.ok(/could not clear/.test(store.syncState.lastError), 'the sync reports the failure');
  same(await stored(), s0, 'storage'); same(await shown(), s0, 'the open page');
  is(await trail(), t0, 'History, outbox, Undo and Redo');
  is(await store.getMeta('epoch'), 'e1', 'the replace marker did not move');
});

test('a first download that fails part way leaves the page and storage as they were', async () => {
  await fresh();
  const s0 = await stored();
  const data = Object.fromEntries(TABLES.map(t => [t, []]));
  data.accounts = [{ id: 'gold', name: 'Gold Demo', type: 'credit', on_budget: 1, deleted: 0, updated_at: 5 }, { id: 'chk', name: 'Demo Checking (server)', type: 'checking', on_budget: 1, deleted: 0, updated_at: 5 }];
  data.transactions = [{ ...tx('t1', -4444, 'Demo Shop'), deleted: 0, updated_at: 5 }];
  data.household_prefs = [{ value: 'a row without an id', deleted: 0, updated_at: 5 }];
  globalThis.__api = () => ({ cursor: 3, version: 'test', data });
  let atFailure;
  try { await assert.rejects(store.bootstrapIfEmpty().catch(e => { atFailure = shown(); throw e; })); } finally { globalThis.__api = null; }
  same(await atFailure, s0, 'the read started at the failure');
  same(await stored(), s0, 'storage'); same(await shown(), s0, 'the open page');
  is(await store.getMeta('cursor'), undefined, 'the sync position was not set');
});

test('a change that commits is on the page at once, with one redraw, and no table is read again', async () => {
  await fresh();
  const rows = {}; for (const t of TABLES) rows[t] = (await liveRows(t))[0];   // rows the change below does not write
  let redraws = 0; const un = store.subscribe(() => redraws++);
  await atomically(async () => { await assign('fuel', M, 800); await setPref('demo:new', 'y'); });
  un();
  is(redraws, 1, 'redraws');
  same(await shown(), await stored(), 'the open page');
  for (const t of TABLES) assert.ok(!rows[t] || (await liveRows(t)).includes(rows[t]), t + ': the same rows in memory (not read again)');
  await put('household_prefs', { id: 'demo:note', value: 'again' });
  same(await shown(), await stored(), 'the open page after a single save');
  for (const t of TABLES) rows[t] = (await liveRows(t))[0];
  await putMany('transactions', [tx('t8', -1), tx('t9', -2)], 'Imported 2');
  for (const t of TABLES) assert.ok(!rows[t] || (await liveRows(t)).includes(rows[t]), t + ': the same rows in memory after an import (not read again)');
  same(await shown(), await stored(), 'the open page after an import');
});
