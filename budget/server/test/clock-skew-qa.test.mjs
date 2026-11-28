// QA: a device whose clock runs 10 minutes fast, syncing with a device whose clock is right.
// The devices below follow the web client's merge rule exactly (store.js doSync: a pulled row
// replaces the local one when local.updated_at <= row.updated_at, and since v1.71.0 a row listed in
// `adjusted` replaces it unless it was edited again since). The server's clock is moved
// with clockshim-qa.mjs instead of waiting. Synthetic data only.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { startServer } from './helpers.mjs';

const MIN = 60_000;
const clockFile = join(mkdtempSync(join(tmpdir(), 'qa-clock-')), 'offset');
let serverOffset = 0;
const setServerTime = ms => { serverOffset = ms; writeFileSync(clockFile, String(ms)); };
const realNow = () => Date.now() + serverOffset;

function device(srv, skew) {
  const rows = new Map(), outbox = new Set();
  let cursor = 0;
  return {
    rows,
    put(row) { const full = { deleted: 0, ...rows.get(row.id), ...row, updated_at: realNow() + skew }; rows.set(row.id, full); outbox.add(row.id); },
    async sync() {
      const changes = { accounts: [...outbox].map(id => rows.get(id)) };
      outbox.clear();
      const r = await srv.req('POST', '/api/sync', { json: { cursor, changes } });
      assert.equal(r.status, 200, r.text);
      for (const row of r.json.changes.accounts) {
        const local = rows.get(row.id);
        if (!local || local.updated_at <= row.updated_at) rows.set(row.id, row);
      }
      // v1.71.0 client rule (store.js doSync): rows the server stored differently from how this
      // device sent them come back in `adjusted` and are taken as they are, unless edited again here
      // since (still in the outbox).
      for (const row of r.json.adjusted?.accounts || []) if (!outbox.has(row.id)) rows.set(row.id, row);
      for (const id of r.json.refused?.accounts || []) {
        const cur = (r.json.current?.accounts || []).find(x => x.id === id);
        if (cur) rows.set(id, cur); else rows.delete(id);
      }
      cursor = r.json.cursor;
      return r.json;
    },
  };
}

describe('device clock 10 minutes fast (updated_at clamp)', () => {
  let srv;
  before(async () => {
    setServerTime(0);
    const shim = pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), 'clockshim-qa.mjs')).href;
    srv = await startServer({ AUTH_MODE: 'open', CLOCK_FILE: clockFile, NODE_OPTIONS: `--import=${shim}` });
  });
  after(() => srv.stop());

  test('the fast device\'s own edits reach the server, dated at most 5 minutes ahead, and nothing loops', async () => {
    const fast = device(srv, 10 * MIN);
    fast.put({ id: 'acc-skew-1', name: 'Fast 1', type: 'checking' });
    const r = await fast.sync();
    assert.equal(r.applied.accounts, 1);
    const [row] = srv.query("SELECT name, updated_at FROM accounts WHERE id = 'acc-skew-1'");
    assert.equal(row.name, 'Fast 1');
    assert.ok(row.updated_at <= realNow() + 5 * MIN + 1000, 'clamped to now + 5 min');
    // Syncing again sends nothing (no ping-pong).
    const again = await fast.sync();
    assert.equal(again.applied.accounts, 0);
    assert.equal((await fast.sync()).applied.accounts, 0);
  });

  test('an edit from a correct-clock device made after the clamp window reaches the fast device too', async () => {
    setServerTime(0);
    const fast = device(srv, 10 * MIN), right = device(srv, 0);
    fast.put({ id: 'acc-skew-2', name: 'Fast edit', type: 'checking' });
    await fast.sync();
    await right.sync();
    assert.equal(right.rows.get('acc-skew-2').name, 'Fast edit');

    setServerTime(7 * MIN);   // 7 real minutes later: past the server's 5-minute cap, before the fast clock's 10
    right.put({ id: 'acc-skew-2', name: 'Right edit' });
    await right.sync();
    assert.equal(srv.query("SELECT name FROM accounts WHERE id = 'acc-skew-2'")[0].name, 'Right edit', 'server took the later edit');
    await fast.sync();
    // Before v1.71.0 the fast device kept its own row dated now+10 min (the server's clamped copy was
    // ignored on the way back), so the later edit never showed on it. `adjusted` hands it the
    // clamped copy, so the later edit is newer and arrives.
    assert.equal(fast.rows.get('acc-skew-2').name, 'Right edit', 'fast device should show the later edit');
  });

  test('the server says which pushed rows it stored differently (adjusted), and only those', async () => {
    setServerTime(0);
    const fast = device(srv, 10 * MIN), right = device(srv, 0);
    fast.put({ id: 'acc-skew-3', name: 'Fast', type: 'checking' });
    const a = await fast.sync();
    assert.deepEqual(a.adjusted.accounts.map(x => x.id), ['acc-skew-3'], 'clamped row is adjusted');
    assert.ok(a.adjusted.accounts[0].updated_at <= realNow() + 5 * MIN + 1000);
    assert.deepEqual(a.refused, {}, 'an adjusted row is not a refusal');
    assert.equal(fast.rows.get('acc-skew-3').updated_at, a.adjusted.accounts[0].updated_at, 'device took the server copy');
    right.put({ id: 'acc-skew-4', name: 'Right', type: 'Checking ' });   // normalised to "checking"
    const b = await right.sync();
    assert.deepEqual(b.adjusted.accounts.map(x => [x.id, x.type]), [['acc-skew-4', 'checking']]);
    right.put({ id: 'acc-skew-5', name: 'Plain', type: 'checking' });
    assert.equal((await right.sync()).adjusted.accounts, undefined, 'a row stored as sent is not listed');
    // An older copy sent after the server has a newer one: skipped, and the server's row comes back.
    const stale = { ...right.rows.get('acc-skew-5'), name: 'Stale', updated_at: right.rows.get('acc-skew-5').updated_at - MIN };
    const r = await srv.req('POST', '/api/sync', { json: { cursor: 0, changes: { accounts: [stale] } } });
    assert.deepEqual(r.json.adjusted.accounts.map(x => [x.id, x.name]), [['acc-skew-5', 'Plain']]);
    assert.equal(srv.query("SELECT name FROM accounts WHERE id = 'acc-skew-5'")[0].name, 'Plain');
  });

  test('REST writes return the stored row and whether it was adjusted', async () => {
    setServerTime(0);
    const r = await srv.req('POST', '/api/accounts', { json: { id: 'acc-skew-6', name: 'Rest', type: 'checking', updated_at: realNow() + 10 * MIN } });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.id, 'acc-skew-6');
    assert.equal(r.json.adjusted, true);
    assert.ok(r.json.row.updated_at <= realNow() + 5 * MIN + 1000);
    const p = await srv.req('PUT', '/api/accounts/acc-skew-6', { json: { name: 'Rest 2' } });
    assert.equal(p.json.row.name, 'Rest 2');
    assert.equal(p.json.adjusted, false);
  });
});
