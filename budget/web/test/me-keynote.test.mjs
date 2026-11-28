// QA: Settings › Sync & server froze ("Pairing…", no toast) when /api/me answered without a user,
// e.g. {"error":"unauthenticated","needsLogin":true} after re-pairing with a reset server, because the
// screen read me.user.email. And the screens-key note said "Your data still syncs" even when it didn't.
// Run from budget/web:  node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';

let n = 0;
async function load(answer) {
  globalThis.window = {
    BudgetNative: {
      bridgeVersion: () => '13',
      getMode: () => 'server',
      call: (id, method, json) => queueMicrotask(() => window.__nativeResolve(id, true, JSON.stringify(answer(method, JSON.parse(json))))),
    },
  };
  return import('../src/platform.js?me-' + ++n);
}

test('meFromBody: only a body with a user counts as signed in', async () => {
  const p = await load(() => ({}));
  const ok = { user: { email: 'a@b.c', is_admin: true }, auth: 'password', separate: true };
  assert.equal(p.meFromBody(ok), ok);
  for (const bad of [{ error: 'unauthenticated', needsLogin: true }, { error: 'forbidden' }, { user: null }, { user: 'x' }, null, undefined, 'oops', [], 42]) {
    assert.equal(p.meFromBody(bad), null, JSON.stringify(bad));
  }
});

test('meLabel never throws: email, else name, else empty', async () => {
  const p = await load(() => ({}));
  assert.equal(p.meLabel({ user: { email: 'a@b.c', name: 'A' } }), 'a@b.c');
  assert.equal(p.meLabel({ user: { name: 'A' } }), 'A');
  assert.equal(p.meLabel({ user: {} }), '');
  assert.equal(p.meLabel({ error: 'unauthenticated', needsLogin: true }), '');
  assert.equal(p.meLabel(null), '');
});

test('fetchMe: a needsLogin answer is signed out, not an object without user', async () => {
  const p = await load((method, args) => (method === 'http' && args.path === '/api/me' ? { needsLogin: true, status: 401 } : {}));
  assert.deepEqual(await p.fetchMe(), { me: null, signedOut: true, missing: false, status: 401 });
});

test('fetchMe: a 401 error body (or non-JSON) is signed out', async () => {
  let body = JSON.stringify({ error: 'unauthenticated' });
  const p = await load(() => ({ status: 401, body, contentType: 'application/json' }));
  assert.deepEqual(await p.fetchMe(), { me: null, signedOut: true, missing: false, status: 401 });
  body = '<html>bad gateway</html>';
  assert.deepEqual(await p.fetchMe(), { me: null, signedOut: true, missing: false, status: 401 });
});

test('fetchMe: a real user comes through', async () => {
  const me = { user: { email: 'a@b.c' }, auth: 'cloudflare' };
  const p = await load(() => ({ status: 200, body: JSON.stringify(me), contentType: 'application/json' }));
  assert.deepEqual(await p.fetchMe(), { me, signedOut: false, missing: false, status: 200 });
});

test('fetchMe: unreachable rejects (Settings keeps what it showed)', async () => {
  const p = await load(() => ({ status: 0, error: 'Server unreachable' }));
  await assert.rejects(p.fetchMe());
});

test('mismatch note: "Your data still syncs" only after a sync that worked', async () => {
  const p = await load(() => ({}));
  const base = "This server's screens key changed, so screen updates from it are paused.";
  const ok = p.mismatchNoteText({ lastSync: 1, lastError: null, needsLogin: false });
  assert.equal(ok, base + ' Your data still syncs.');
  assert.equal(p.mismatchNoteText({ lastSync: 1, lastError: 'Server unreachable', needsLogin: false }), base);
  assert.equal(p.mismatchNoteText({ lastSync: 1, lastError: 'Not signed in', needsLogin: true }), base);
  assert.equal(p.mismatchNoteText({ lastSync: 1, lastError: null, needsLogin: true }), base);
  assert.equal(p.mismatchNoteText({ lastSync: null, lastError: null, needsLogin: false }), base);
  assert.equal(p.mismatchNoteText(null), base);
});
