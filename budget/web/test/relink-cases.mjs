// The Sync card's "another budget" button on one bridge (relink-bridge15/16.test.mjs; not a test file).
// Real platform.js, store.js and connect.js, with the app's shell and the server faked. A bridge's
// version is read once when platform.js loads, so each bridge runs in its own test file (process).
import 'fake-indexeddb/auto';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fakeServer, fakeShell, nodeGlobals, TABLES } from './fake-binding-server.mjs';

export async function relinkCases(bridge) {
  nodeGlobals();
  const ls = new Map();
  globalThis.localStorage = { getItem: k => (ls.has(k) ? ls.get(k) : null), setItem: (k, v) => ls.set(k, String(v)), removeItem: k => ls.delete(k) };
  let S, sh;
  globalThis.BudgetNative = {
    bridgeVersion: () => String(bridge),
    getMode: () => sh.native.getMode(), getBudget: () => 'main',
    call: (...a) => sh.native.call(...a),
  };
  const P = await import('../src/platform.js');
  const store = await import('../src/store.js');
  const connect = await import('../src/connect.js');
  const { mainMovedText } = await import('../src/binding.js');
  const { db, syncState } = store;
  const settingsSrc = readFileSync(new URL('../src/views/Settings.jsx', import.meta.url), 'utf8');

  /** Linked to main Home from before pins (no pin), an edit waiting, then main moves to Beach Trip. */
  async function mainMoved() {
    const b = S.budgets.get('hh-home');
    for (const t of TABLES) await db[t].bulkPut(JSON.parse(JSON.stringify(b.data[t])));
    await store.setMeta('cursor', b.seq);
    await store.setMeta('epoch', b.epoch);
    await db.transactions.put({ id: 'tx-offline', account_id: 'hh-home-a1', date: '2026-11-20', amount: -1234, payee: 'Corner Bakery', deleted: 0, updated_at: Date.now() });
    await db.outbox.add({ tbl: 'transactions', row_id: 'tx-offline' });
    S.remove('hh-home');
    await store.sync();
    assert.equal(syncState.lastError, mainMovedText());
    assert.ok(connect.canRelink(syncState.lastError));
  }
  const dialogs = (answer = true) => {
    const d = { asked: [], told: [] };
    d.ask = async (m, o) => { d.asked.push({ m, ...o }); return answer; };
    d.tell = async (m, o) => { d.told.push({ m, ...o }); };
    return d;
  };

  beforeEach(async () => {
    for (const t of [...TABLES, 'outbox', 'meta', 'history']) await db[t].clear();
    Object.assign(syncState, { lastError: null, needsLogin: false, unreachable: false, lastSync: null });
    ls.clear();
    S = fakeServer().add('hh-home', 'Home').add('hh-trip', 'Beach Trip').add('hh-gifts', 'Gift Fund');
    sh = fakeShell(S, { bridge });
  });

  test(`bridge ${bridge}: Cancel at the question changes nothing`, async () => {
    await mainMoved();
    const d = dialogs(false);
    assert.equal(await connect.relinkBudget(P.BRIDGE_VERSION, d), false);
    assert.equal(sh.prefs.mode, 'server');
    assert.equal(P.peekPendingAction(), null);
    assert.equal(await db.outbox.count(), 1);
    assert.equal(d.told.length, 0);
  });

  test(`bridge ${bridge}: the button disconnects safely; the edit waits; then Set up by address › Connect › pick works`, async () => {
    await mainMoved();
    const d = dialogs(true);
    assert.equal(await connect.relinkBudget(P.BRIDGE_VERSION, d), true);
    assert.equal(sh.prefs.mode, 'local');
    assert.equal(sh.prefs.serverBudget, '');
    assert.ok(sh.prefs.home && sh.prefs.away, 'the addresses are kept for Set up by address');
    assert.equal(await db.outbox.count(), 1);
    assert.equal(await db.transactions.get('tx-offline').then(r => r?.payee), 'Corner Bakery');
    assert.equal(d.asked.length, 1);
    // What the person then does by hand on 1.73.3's own screens (or what the 'connect' action does).
    await connect.saveServerSettings({ home: sh.prefs.home, away: sh.prefs.away, cfClientId: sh.prefs.cfClientId, serverBudget: '' });
    assert.equal((await connect.testServer()).home.status, 200);
    assert.ok((await P.serverBudgets()).list.some(b => b.id === 'hh-gifts'));
    await connect.saveServerSettings({ home: sh.prefs.home, away: sh.prefs.away, cfClientId: sh.prefs.cfClientId, serverBudget: 'hh-gifts' });
    const bound = await connect.bindNewLink('hh-gifts');
    await connect.merge(await connect.serverData(), await connect.localData(), bound);
    Object.assign(syncState, { lastError: null, needsLogin: false, unreachable: false });   // the reloaded page
    await store.sync();
    assert.equal(syncState.lastError, null);
    // Under a fresh id (connect.js idsForTarget): the copy's ids came from Home.
    assert.deepEqual(S.withPayee('Corner Bakery'), ['hh-gifts'], 'only into the budget picked, not the new main');
  });

  return { P, connect, dialogs, mainMoved, settingsSrc, sh: () => sh };
}
