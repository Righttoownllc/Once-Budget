// Sync retries back off while syncs fail or are held back (v1.73.6, syncretry.js). Before, store.js
// tried again every 1.5 s for as long as changes waited, forever: POST /api/sync every 1.5 s while the
// server was unreachable, GET /api/me every 1.5 s in the "main moved" state. Now: 1.5 s doubling up to
// 5 minutes; a sync that works, Sync now, coming online, the app coming back and new server settings
// start over; a change made here still goes up at once.
// Real platform.js, store.js and connect.js, with the app's shell and the server faked; the clock is
// node:test's mock Date. Run from budget/web:  node --test test/
import 'fake-indexeddb/auto';
import { test, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';   // ref'd (nodeGlobals unrefs setTimeout)
import { fakeServer, fakeShell, nodeGlobals, TABLES } from './fake-binding-server.mjs';
import { retryDelay, syncRetry, RETRY_FIRST, RETRY_MAX } from '../src/syncretry.js';

// The page's event listeners (online, budget:uiinfo) and document (visibilitychange), to fire them.
const listeners = {};
globalThis.addEventListener = (n, f) => { (listeners[n] ||= []).push(f); };
const fire = n => (listeners[n] || []).forEach(f => f(new Event(n)));
globalThis.document = { hidden: false, documentElement: { classList: { toggle() {}, add() {}, remove() {} }, style: {} }, body: { classList: { contains: () => false } }, addEventListener: (n, f) => { (listeners['doc:' + n] ||= []).push(f); } };
nodeGlobals();
let S, sh;
globalThis.BudgetNative = {
  bridgeVersion: () => '16',
  getMode: () => sh.native.getMode(), getBudget: () => 'main',
  call: (...a) => sh.native.call(...a),
};
await import('../src/platform.js');
const store = await import('../src/store.js');
const connect = await import('../src/connect.js');
const { missingBudgetText } = await import('../src/synccard.js');
const { mainMovedText } = await import('../src/binding.js');
const { db, syncState } = store;

const MIN = 60_000;
let editNo = 0;
async function edit() {
  const id = 'tx-wait-' + ++editNo;
  await db.transactions.put({ id, account_id: 'hh-home-a1', date: '2026-11-20', amount: -450, payee: 'Corner Bakery', deleted: 0, updated_at: Date.now() });
  await db.outbox.add({ tbl: 'transactions', row_id: id });
}
async function copyOf(id, bound) {
  const b = S.budgets.get(id);
  for (const t of TABLES) await db[t].bulkPut(JSON.parse(JSON.stringify(b.data[t])));
  await store.setMeta('cursor', b.seq);
  await store.setMeta('epoch', b.epoch);
  if (bound) { await store.setMeta('serverBudget', bound); sh.prefs.serverBudget = bound; }
}
const httpCalls = () => sh.calls.filter(([m]) => m === 'http').length;
/**
 * The page left open for `ms`: the 1.5 s timer after each sync and the minute's poll, as store.js
 * runs them (autoSync), on the mock clock. Returns the mock times at which requests went out.
 */
async function leaveOpen(ms) {
  const at = [];
  for (let t = 0; t < ms; t += RETRY_FIRST) {
    mock.timers.tick(RETRY_FIRST);
    const before = httpCalls();
    await store.autoSync();
    if ((t + RETRY_FIRST) % MIN === 0) await store.autoSync({ poll: true });
    if (httpCalls() > before) at.push(Date.now());
  }
  return at;
}

beforeEach(async () => {
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 10, 20, 9) });
  for (const t of [...TABLES, 'outbox', 'meta', 'history']) await db[t].clear();
  Object.assign(syncState, { lastError: null, needsLogin: false, unreachable: false, lastSync: null, busy: false });
  S = fakeServer().add('hh-home', 'Home').add('hh-trip', 'Beach Trip');
  sh = fakeShell(S);
  store.resetSyncBackoff();
});
afterEach(() => mock.timers.reset());

test('schedule: 1.5 s, doubling each failure in a row, never more than 5 minutes', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 30].map(retryDelay),
    [1500, 1500, 3000, 6000, 12000, 24000, 48000, 96000, 192000, 300000, 300000, 300000]);
  assert.equal(RETRY_MAX, 5 * MIN);
  let now = 1000;
  const r = syncRetry(() => now);
  assert.ok(r.due());
  r.failed(); assert.equal(r.wait(), 1500); assert.ok(!r.due());
  now += 1500; assert.ok(r.due());
  r.failed(); r.failed(); assert.equal(r.fails, 3); assert.equal(r.wait(), 6000);
  r.reset(); assert.equal(r.fails, 0); assert.ok(r.due()); assert.equal(r.wait(), 0);
});

test('a healthy server: each change still goes up at the first timer, nothing waits', async () => {
  await copyOf('hh-home', 'hh-home');
  await edit();
  await store.autoSync();
  assert.equal(syncState.lastError, null);
  assert.equal(await db.outbox.count(), 0);
  await edit();
  await store.autoSync();   // 1.5 s after the change, as before
  assert.equal(await db.outbox.count(), 0);
  assert.deepEqual(store.syncBackoff(), { fails: 0, wait: 0 });
  assert.equal(S.uploads().length, 2);
});

test('unreachable with a change waiting: about 9 tries in 10 minutes (was 400), each gap twice the last up to 5 min', async () => {
  await copyOf('hh-home', 'hh-home');
  await edit();
  sh.unreachable = true;
  const first = httpCalls();
  await store.autoSync();   // the change goes up as usual: one try
  assert.equal(httpCalls(), first + 1);
  assert.equal(syncState.lastError, 'Server unreachable');
  const at = await leaveOpen(10 * MIN);
  assert.ok(at.length >= 7 && at.length <= 10, `${at.length} tries`);
  const gaps = at.slice(1).map((x, i) => x - at[i]);
  for (let i = 1; i < gaps.length; i++) assert.ok(gaps[i] >= gaps[i - 1], 'gaps grow: ' + gaps);
  assert.ok(Math.max(...gaps) <= RETRY_MAX + RETRY_FIRST, 'never longer than 5 min: ' + gaps);
  const late = await leaveOpen(30 * MIN);   // left open for half an hour more: every 5 minutes
  assert.ok(late.length >= 5 && late.length <= 7, `${late.length} tries in 30 min`);
  assert.equal(await db.outbox.count(), 1, 'the change still waits');
});

test('main moved: GET /api/me backs off too, and nothing is sent to the new main', async () => {
  await copyOf('hh-home');   // no pin (from before v1.73.5)
  await edit();
  S.remove('hh-home');
  await store.sync();
  assert.equal(syncState.lastError, mainMovedText());
  S.log.length = 0;
  await leaveOpen(10 * MIN);
  const me = S.log.filter(l => l.path === '/api/me').length;
  assert.ok(me >= 6 && me <= 10, `${me} GET /api/me in 10 min (was 400)`);
  assert.equal(S.log.filter(l => l.path === '/api/sync').length, 0);
});

test('no such budget (404) and not signed in (401): backed off the same way', async () => {
  await copyOf('hh-home', 'hh-home');
  await edit();
  S.remove('hh-home');
  await store.sync();
  assert.equal(syncState.lastError, missingBudgetText(true));
  let at = await leaveOpen(10 * MIN);
  assert.ok(at.length <= 10, `404: ${at.length} tries`);
  // Signed out (401 on everything).
  for (const t of [...TABLES, 'outbox', 'meta', 'history']) await db[t].clear();
  S = fakeServer().add('hh-home', 'Home'); sh = fakeShell(S);
  const handle = S.handle; S.handle = (...a) => { handle(...a); return { status: 401, body: { error: 'sign in' } }; };
  await copyOf('hh-home', 'hh-home');
  await edit();
  await store.sync();
  assert.equal(syncState.needsLogin, true);
  at = await leaveOpen(10 * MIN);
  assert.ok(at.length <= 10, `401: ${at.length} tries`);
});

test('starts over: Sync now, a sync that works, new server settings, coming online, back on screen', async () => {
  await copyOf('hh-home', 'hh-home');
  await edit();
  sh.unreachable = true;
  await store.autoSync();
  await leaveOpen(2 * MIN);
  assert.ok(store.syncBackoff().fails >= 5);
  // Sync now: goes at once, and the schedule starts again from 1.5 s.
  const n = httpCalls();
  await store.sync();
  assert.equal(httpCalls(), n + 1);
  assert.deepEqual(store.syncBackoff(), { fails: 1, wait: 1500 });
  // New server settings.
  await leaveOpen(1 * MIN);
  assert.ok(store.syncBackoff().fails > 1);
  await connect.saveServerSettings({ home: sh.prefs.home, away: sh.prefs.away, cfClientId: sh.prefs.cfClientId });
  assert.deepEqual(store.syncBackoff(), { fails: 0, wait: 0 });
  // Settings' budget:uiinfo (pairing, a trusted key).
  await leaveOpen(1 * MIN);
  assert.ok(store.syncBackoff().fails > 1);
  fire('budget:uiinfo');
  assert.deepEqual(store.syncBackoff(), { fails: 0, wait: 0 });
  // Coming online: sync() at once.
  await leaveOpen(1 * MIN);
  fire('online');
  await wait(30);
  assert.equal(store.syncBackoff().fails, 1, 'reset, then that one try failed');
  // Back on the screen (visibilitychange): sync() at once.
  await leaveOpen(1 * MIN);
  assert.ok(store.syncBackoff().fails > 1);
  for (const f of listeners['doc:visibilitychange'] || []) f();
  await wait(30);
  assert.equal(store.syncBackoff().fails, 1);
  // The server answers again: the next try works and the schedule is back to normal.
  sh.unreachable = false;
  await leaveOpen(10_000);
  assert.equal(syncState.lastError, null);
  assert.equal(await db.outbox.count(), 0);
  assert.deepEqual(store.syncBackoff(), { fails: 0, wait: 0 });
});

test('a change made while backing off still goes up at the next timer', async () => {
  await copyOf('hh-home', 'hh-home');
  await edit();
  sh.unreachable = true;
  await store.autoSync();
  await leaveOpen(5 * MIN);
  assert.ok(store.syncBackoff().wait > 10_000);
  sh.unreachable = false;   // back in range, nothing else happened
  await edit();
  await store.autoSync();
  assert.equal(syncState.lastError, null);
  assert.equal(await db.outbox.count(), 0, 'both changes went up');
  assert.deepEqual(store.syncBackoff(), { fails: 0, wait: 0 });
});

test('dialog text: Disconnect says the changes wait and what each connect choice does with them', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../src/views/Settings.jsx', import.meta.url), 'utf8');
  assert.equal(connect.DISCONNECT_TEXT, "Stop syncing and go back to offline mode? Your budget stays on this phone. Changes you make on this phone wait here. When you connect again you choose: merge them into the server's budget (they're uploaded), or use the server's budget instead (they're kept in a safety copy on this phone and not uploaded).");
  assert.ok(!src.includes('uploaded the next time you connect'));
  assert.match(src, /const goOffline = async \(\) => \{\s*if \(!\(await ask\(DISCONNECT_TEXT, \{ title: 'Disconnect', ok: 'Disconnect' \}\)\)\) return;/);
  // The choices it names are the ones ServerCard offers when both sides hold data.
  assert.ok(src.includes(">Use the server's budget<br />") && src.includes('>Merge both<br />'));
  assert.ok(src.includes("A safety copy of this phone's budget is saved inside the app first, whichever you pick."));
});
