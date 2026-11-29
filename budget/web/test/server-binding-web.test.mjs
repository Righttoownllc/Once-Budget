// v1.73.5, browser: the browser follows your main budget by design (it is the server's own page), but its
// cached copy belongs to one server budget. It now sends that budget's id with every request; when that
// budget is gone (404) it downloads your main budget as it is now instead of syncing the old copy's
// waiting changes into it, and says so. Also the pure parts: sameBudget, the Budgets list's linked set.
// Real platform.js and store.js; the server is faked (fake-binding-server.mjs).
// Run from budget/web:  node --test test/
import 'fake-indexeddb/auto';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { fakeServer, nodeGlobals, TABLES } from './fake-binding-server.mjs';

nodeGlobals();
let S;
const ls = new Map();
globalThis.localStorage = { getItem: k => (ls.has(k) ? ls.get(k) : null), setItem: (k, v) => ls.set(k, String(v)), removeItem: k => ls.delete(k) };
globalThis.fetch = async (path, opts = {}) => {
  const r = S.handle(opts.method || 'GET', path, opts.body, opts.headers?.['x-budget'] || null);
  return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'content-type': 'application/json' } });
};
const P = await import('../src/platform.js');
const store = await import('../src/store.js');
const B = await import('../src/binding.js');
const { db, syncState } = store;

async function copyOf(id, { bound = null } = {}) {
  const b = S.budgets.get(id);
  for (const t of TABLES) await db[t].bulkPut(JSON.parse(JSON.stringify(b.data[t])));
  await store.setMeta('cursor', b.seq);
  await store.setMeta('epoch', b.epoch);
  if (bound) await store.setMeta('serverBudget', bound);
}
async function offlineEdit(id = 'tx-browser') {
  await db.transactions.put({ id, account_id: 'a', date: '2026-11-21', amount: -899, payee: 'Book Nook', deleted: 0, updated_at: Date.now() });
  await db.outbox.add({ tbl: 'transactions', row_id: id });
}
const moved = () => globalThis.events.filter(e => e.type === 'budget:moved').map(e => e.detail);

beforeEach(async () => {
  for (const t of [...TABLES, 'outbox', 'meta', 'history']) await db[t].clear();
  Object.assign(syncState, { lastError: null, needsLogin: false, unreachable: false, lastSync: null });
  P.setWebBound(null); ls.clear(); globalThis.events = [];
  S = fakeServer().add('hh-home', 'Home').add('hh-trip', 'Beach Trip');
});

test('a fresh browser binds to your main budget by id and downloads it with the header', async () => {
  await store.bootstrapIfEmpty();
  assert.equal(await store.getMeta('serverBudget'), 'hh-home');
  assert.equal(P.webBoundBudget(), 'hh-home');
  assert.deepEqual(S.log.filter(l => l.path === '/api/bootstrap').map(l => l.budget), ['hh-home']);
  await offlineEdit();
  await store.sync();
  assert.deepEqual(S.uploads(), [{ budget: 'hh-home', sent: 1 }]);
});

test('main budget deleted: the copy is dropped and the new main downloaded, the waiting change is not sent, and it says so', async () => {
  await copyOf('hh-home', { bound: 'hh-home' });
  await offlineEdit();
  S.remove('hh-home');
  await store.sync();
  assert.deepEqual(S.uploads(), [], 'nothing uploaded anywhere');
  assert.ok(!S.has('hh-trip', 'transactions', 'tx-browser'));
  assert.equal(await db.outbox.count(), 0, 'the old copy\'s changes are gone with it');
  assert.equal(await db.transactions.get('tx-browser'), undefined);
  assert.equal(await db.accounts.get('hh-home-a1'), undefined, 'no rows of the old budget left');
  assert.ok(await db.accounts.get('hh-trip-a1'), 'the new main budget is shown');
  assert.equal(await store.getMeta('serverBudget'), 'hh-trip');
  assert.equal(P.webBoundBudget(), 'hh-trip');
  assert.deepEqual(moved(), [B.browserMovedText(1, 'Beach Trip')]);
  assert.match(moved()[0], /1 change made in this browser that hadn't synced yet belonged to the old budget and wasn't copied/);
  assert.match(B.browserMovedText(3, 'X'), /3 changes .* weren't copied/);
  assert.doesNotMatch(B.browserMovedText(0, 'X'), /change/);
  // From now on it syncs with Beach Trip by id.
  await offlineEdit('tx-next');
  await store.sync();
  assert.deepEqual(S.uploads(), [{ budget: 'hh-trip', sent: 1 }]);
});

test('a cache from before the fix whose main budget already moved: dropped and downloaded again, nothing merged', async () => {
  await copyOf('hh-home');   // no serverBudget in meta
  await offlineEdit();
  S.remove('hh-home');
  await store.sync();
  assert.deepEqual(S.uploads(), []);
  assert.ok(!S.has('hh-trip', 'transactions', 'tx-browser'));
  assert.ok(await db.accounts.get('hh-trip-a1'));
  assert.equal(await db.accounts.get('hh-home-a1'), undefined);
  assert.equal(await store.getMeta('serverBudget'), 'hh-trip');
  assert.equal(moved().length, 1);
});

test('a cache from before the fix that still matches your main budget: bound to it, its change goes up there', async () => {
  await copyOf('hh-home');
  await offlineEdit();
  await store.sync();
  assert.equal(await store.getMeta('serverBudget'), 'hh-home');
  assert.deepEqual(S.uploads(), [{ budget: 'hh-home', sent: 1 }]);
  assert.deepEqual(moved(), []);
});

test('another tab already moved the copy: this tab takes the new id without dropping anything', async () => {
  await copyOf('hh-trip', { bound: 'hh-trip' });
  P.setWebBound('hh-home');   // this tab still remembers the old one
  await offlineEdit();
  S.remove('hh-home');
  await store.sync();   // the id stored with the copy is read again before every sync
  assert.equal(P.webBoundBudget(), 'hh-trip');
  assert.deepEqual(S.uploads(), [{ budget: 'hh-trip', sent: 1 }]);
  assert.ok(await db.transactions.get('tx-browser'), 'nothing dropped');
  assert.deepEqual(moved(), []);
});

test('a budget opened by id (Choose a budget) keeps its own header and just remembers it', async () => {
  ls.set('budget.serverBudget', 'hh-trip');
  await copyOf('hh-trip');
  await offlineEdit();
  await store.sync();
  assert.equal(await store.getMeta('serverBudget'), 'hh-trip');
  assert.deepEqual(S.uploads(), [{ budget: 'hh-trip', sent: 1 }]);
  assert.equal(S.log.filter(l => l.path === '/api/me').length, 0);
});

test('currentServerBudget asks without the header (your main one as it is now)', async () => {
  P.setWebBound('hh-trip');
  assert.deepEqual(await P.currentServerBudget(), { id: 'hh-home', status: 200 });
  assert.equal(S.log.at(-1).budget, null);
});

// ---- pure parts ----
const rows = (p, n) => Array.from({ length: n }, (_, i) => ({ id: `${p}-${i}` }));
const boot = (data, epoch = 0) => ({ epoch, data });

test('sameBudget: same ids is same, none is different, little or another epoch is unknown', () => {
  const mine = { accounts: rows('a', 2), categories: rows('c', 4), transactions: rows('t', 10) };
  assert.equal(B.sameBudget(mine, new Set(), 0, boot(mine)), 'same');
  assert.equal(B.sameBudget(mine, new Set(), 0, boot({ accounts: rows('x', 2), categories: rows('y', 4) })), 'different');
  assert.equal(B.sameBudget(mine, new Set(), 5, boot(mine, 6)), 'unknown', 'restored or erased since');
  assert.equal(B.sameBudget(mine, new Set(), undefined, boot(mine)), 'unknown', 'copy never saw an epoch');
  assert.equal(B.sameBudget({ accounts: rows('a', 2) }, new Set(), 0, boot({})), 'unknown', 'too few rows');
  assert.equal(B.sameBudget(mine, new Set(), 0, null), 'unknown');
});

test('sameBudget: rows still in the outbox are not counted; a handful already merged into the other budget is still different', () => {
  const mine = { transactions: rows('t', 10) };
  const pending = new Set(rows('t', 10).map(r => 'transactions:' + r.id));
  assert.equal(B.sameBudget(mine, pending, 0, boot({})), 'unknown', 'all new here');
  assert.equal(B.sameBudget(mine, new Set(), 0, boot({ transactions: rows('t', 2) })), 'different', '2 of 10 is a few synced into the wrong one');
  assert.equal(B.sameBudget(mine, new Set(), 0, boot({ transactions: rows('t', 9) })), 'same', 'one refused as a conflict');
  assert.equal(B.sameBudget({ household_prefs: [{ id: 'setup:done' }, { id: 'refills' }, { id: 'closed_through' }] }, new Set(), 0, boot({})), 'unknown', 'settings ids repeat in every budget');
});

test('Budgets list: a phone budget pinned to the id that is main counts as linked; an unpinned one still follows main', () => {
  const list = [
    { id: 'main', mode: 'server', serverBudget: 'hh-home' },
    { id: 'b1', mode: 'server', serverBudget: 'hh-trip' },
    { id: 'b2', mode: 'local' },
  ];
  assert.deepEqual([...B.linkedServerBudgets(list, 'hh-home')].sort(), ['hh-home', 'hh-trip']);
  assert.deepEqual([...B.linkedServerBudgets([{ id: 'main', mode: 'server' }], 'hh-home')], ['hh-home']);
  assert.deepEqual([...B.linkedServerBudgets([{ id: 'main', mode: 'server', serverBudget: 'hh-gone' }], 'hh-home')], ['hh-gone'], 'the new main can be added');
  assert.deepEqual([...B.linkedServerBudgets([{ id: 'main', mode: 'server' }], undefined)], [], 'server list not loaded yet');
});
