// QA: after re-pairing with a server that no longer has this budget (e.g. it was reset), Settings › Sync &
// server said "Not signed in" beside "Your server doesn't have this budget for you any more…". The phone IS
// signed in: /api/me answers 404 {"error":"no such budget"} (auth.js pick()) because the request names this
// budget. Only 401/403 mean signed out (auth.js, security.js hostGuard).
// Run from budget/web:  node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';

let n = 0;
// The app's shell answers every http call with `reply` (status 0 = unreachable).
async function app(reply) {
  globalThis.window = {
    BudgetNative: {
      bridgeVersion: () => '13', getMode: () => 'server', getBudget: () => 'main',
      call: (id, method, json) => queueMicrotask(() => window.__nativeResolve(id, true, JSON.stringify(method === 'http' && JSON.parse(json).path === '/api/me' ? reply : {}))),
    },
  };
  return import('../src/platform.js?me-missing-' + ++n);
}
const json = (status, body) => ({ status, body: JSON.stringify(body), contentType: 'application/json' });
const ME = { user: { email: 'a@b.c', is_admin: true }, auth: 'password', budget: 'hh1', role: 'owner', separate: true };

test('fetchMe 200 with a user: signed in', async () => {
  const p = await app(json(200, ME));
  const r = await p.fetchMe();
  assert.deepEqual(r, { me: ME, signedOut: false, missing: false, status: 200 });
});

test('fetchMe 401 (no device key / no session / bad token): signed out', async () => {
  for (const body of [{ error: 'unauthenticated', needsLogin: true }, { error: 'unauthenticated' }, { error: 'invalid token' }, { error: 'setup', message: 'Open this server…' }]) {
    const p = await app(json(401, body));
    assert.deepEqual(await p.fetchMe(), { me: null, signedOut: true, missing: false, status: 401 }, JSON.stringify(body));
  }
});

test("fetchMe: the shell's own needs-sign-in (Cloudflare) is signed out", async () => {
  const p = await app({ status: 401, needsLogin: true });
  assert.equal((await p.fetchMe()).signedOut, true);
});

test('fetchMe 403 (refused by name, host_not_allowed): signed out', async () => {
  const p = await app(json(403, { error: 'host_not_allowed', message: "This server doesn't answer to…" }));
  assert.deepEqual(await p.fetchMe(), { me: null, signedOut: true, missing: false, status: 403 });
});

test("fetchMe 404 no such budget: signed in, the budget is missing (not signed out)", async () => {
  const p = await app(json(404, { error: 'no such budget', budget: 'hh-gone' }));
  assert.deepEqual(await p.fetchMe(), { me: null, signedOut: false, missing: true, status: 404 });
});

test("fetchMe 404 that isn't the server's own (a proxy, an HTML page): neither", async () => {
  const p = await app({ status: 404, body: '<html>Not Found</html>', contentType: 'text/html' });
  assert.deepEqual(await p.fetchMe(), { me: null, signedOut: false, missing: false, status: 404 });
});

test('fetchMe 500: not signed out', async () => {
  const p = await app({ status: 500, body: 'Internal Server Error', contentType: 'text/plain' });
  assert.deepEqual(await p.fetchMe(), { me: null, signedOut: false, missing: false, status: 500 });
});

test('fetchMe unreachable: rejects (Settings keeps what it showed)', async () => {
  const p = await app({ status: 0, error: 'Server unreachable' });
  await assert.rejects(p.fetchMe());
});

test("browser: a 404 for the picked budget is missing too", async () => {
  delete globalThis.window;
  const mem = { 'budget.serverBudget': 'hh-gone' };
  globalThis.localStorage = { getItem: k => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: k => { delete mem[k]; } };
  let sent;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (path, opts) => { sent = opts?.headers?.['x-budget']; return new Response(JSON.stringify({ error: 'no such budget', budget: 'hh-gone' }), { status: 404, headers: { 'content-type': 'application/json' } }); };
  try {
    globalThis.window = { addEventListener() {}, dispatchEvent() {} };
    const p = await import('../src/platform.js?me-missing-web-' + ++n);
    assert.equal(p.isNative, false);
    assert.deepEqual(await p.fetchMe(), { me: null, signedOut: false, missing: true, status: 404 });
    assert.equal(sent, 'hh-gone');
    globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
    await assert.rejects(p.fetchMe());
  } finally { globalThis.fetch = realFetch; delete globalThis.localStorage; }
});

test('the Sync card line: true for each answer', async () => {
  const p = await app(json(200, ME));
  const L = p.meStateLabel;
  assert.equal(L({ me: null, signedOut: true, missing: false, status: 401 }), 'Not signed in');
  assert.equal(L({ me: null, signedOut: true, missing: false, status: 403 }), 'Not signed in');
  assert.equal(L({ me: null, signedOut: false, missing: true, status: 404 }), 'Connected', 'the reset-server case');
  assert.equal(L({ me: null, signedOut: false, missing: true, status: 404 }, false), 'Connected');
  assert.equal(L({ me: null, signedOut: false, missing: false, status: 500 }), 'Server error 500');
  assert.equal(L({ me: null, signedOut: false, missing: false, status: 500 }, true), 'Not signed in', 'sync was refused sign-in');
  assert.equal(L(null), 'Not connected to server', 'unreachable before any answer');
  assert.equal(L(null, true), 'Not signed in', 'unreachable now, but sync said needs sign-in');
  for (const r of [
    { status: 401, body: { error: 'unauthenticated', needsLogin: true } },
    { status: 404, body: { error: 'no such budget', budget: 'x' } },
  ]) {
    const q = await app(json(r.status, r.body));
    assert.notEqual(L(await q.fetchMe(), false), 'Not connected to server');
  }
  const q = await app(json(404, { error: 'no such budget', budget: 'x' }));
  assert.notEqual(L(await q.fetchMe(), false), 'Not signed in');
});
