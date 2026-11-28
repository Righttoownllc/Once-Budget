// Finding 2: AUTH_MODE=open refuses changes another website makes a browser send, and answers only
// to names nobody else's DNS can point at it (DNS rebinding). The app and the web UI keep working.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, apkHeaders, setupPassword } from './helpers.mjs';

describe('open mode: cross-site requests', () => {
  let srv, host;
  before(async () => { srv = await startServer({ AUTH_MODE: 'open', ALLOWED_HOSTS: 'budget.example.org, *.home.example.net' }); host = `127.0.0.1:${srv.port}`; });
  after(() => srv.stop());

  test('Sec-Fetch-Site: cross-site is refused', async () => {
    const r = await srv.req('POST', '/api/budgets', { json: { name: 'x' }, headers: { 'sec-fetch-site': 'cross-site' } });
    assert.equal(r.status, 403);
    assert.equal(r.json.code, 'cross_site');
  });

  test('an Origin that is not this server is refused, "null" too', async () => {
    for (const origin of ['http://evil.example.com', 'null', `http://127.0.0.1:${srv.port + 1}`]) {
      const r = await srv.req('POST', '/api/sync', { json: { cursor: 0, changes: {} }, headers: { origin } });
      assert.equal(r.status, 403, origin);
    }
  });

  test('text/plain, form and multipart bodies are refused on /api (what a form or no-cors fetch can send)', async () => {
    const body = JSON.stringify({ name: 'csrf' });
    for (const ct of ['text/plain', 'text/plain;charset=UTF-8', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x']) {
      const r = await srv.req('POST', '/api/budgets', { body, headers: { 'content-type': ct } });
      assert.equal(r.status, 415, ct);
      assert.equal(r.json.code, 'json_required');
    }
    const r = await srv.req('POST', '/api/budgets', { body });   // no Content-Type at all, with a body
    assert.equal(r.status, 415);
    assert.equal(srv.query("SELECT COUNT(*) n FROM households WHERE name = 'csrf'")[0].n, 0);
  });

  test('the web UI (same origin, JSON) passes', async () => {
    const r = await srv.req('POST', '/api/budgets', { json: { name: 'From the browser' }, headers: { origin: `http://${host}`, 'sec-fetch-site': 'same-origin', 'x-budget': '' } });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.name, 'From the browser');
    const del = await srv.req('DELETE', `/api/budgets/${r.json.id}`, { json: { confirm: 'YES' }, headers: { origin: `http://${host}`, 'sec-fetch-site': 'same-origin' } });
    assert.equal(del.status, 200, del.text);
  });

  test('the Android app (native: JSON, no Origin, no Sec-Fetch-*) passes, body-less POSTs too', async () => {
    const boot = await srv.req('GET', '/api/bootstrap', { headers: apkHeaders() });
    assert.equal(boot.status, 200);
    const sync = await srv.req('POST', '/api/sync', { json: { cursor: 0, changes: { accounts: [{ id: 'acc-apk', name: 'Checking', type: 'checking', updated_at: Date.now() }] } }, headers: apkHeaders() });
    assert.equal(sync.status, 200, sync.text);
    assert.equal(sync.json.applied.accounts, 1);
    const run = await srv.req('POST', '/api/integrity/run', { headers: apkHeaders() });   // ServerClient sends no Content-Type without a body
    assert.equal(run.status, 200, run.text);
    const backup = await srv.req('POST', '/api/backup', { headers: { origin: `http://${host}`, 'sec-fetch-site': 'same-origin' } });
    assert.equal(backup.status, 200, backup.text);
  });

  test('reading is unaffected by Origin (GET is not a change)', async () => {
    const r = await srv.req('GET', '/api/me', { headers: { origin: 'http://evil.example.com', 'sec-fetch-site': 'cross-site' } });
    assert.equal(r.status, 200);
  });
});

describe('open mode: DNS rebinding (Host allowlist)', () => {
  let srv;
  before(async () => { srv = await startServer({ AUTH_MODE: 'open', ALLOWED_HOSTS: 'budget.example.org, *.home.example.net' }); });
  after(() => srv.stop());

  const get = (host, path = '/api/bootstrap') => srv.req('GET', path, { headers: { host } });

  test('a public name the owner never configured is refused, for the API and the app', async () => {
    for (const h of ['evil.example.com', 'evil.example.com:8085', 'nas.local.evil.com', 'localhost.evil.com', '192.168.1.5.nip.io']) {
      const r = await get(h);
      assert.equal(r.status, 403, h);
      assert.equal(r.json.code, 'host_not_allowed');
    }
    assert.equal((await get('evil.example.com', '/')).status, 403);
  });

  test('IP addresses, localhost, single-label and .local names, and ALLOWED_HOSTS are answered', async () => {
    for (const h of ['192.168.1.5:8085', '10.0.0.2', '100.64.1.2:8085', '[::1]:8080', 'localhost:8085', 'nas', 'nas:8085', 'tower.local', 'Tower.Local.', 'budget.example.org', 'budget.example.org:443', 'pi.home.example.net']) {
      const r = await get(h);
      assert.equal(r.status, 200, h);
    }
  });

  test('/healthz answers any name (container health checks)', async () => {
    assert.equal((await get('evil.example.com', '/healthz')).status, 200);
  });
});

describe('password mode: Host-restricted only until the password exists', () => {
  let srv;
  before(async () => { srv = await startServer({ AUTH_MODE: 'password' }); });
  after(() => srv.stop());
  test('before the password: an unknown name is refused (a rebinding page can\'t create it)', async () => {
    for (const [m, p, opts] of [['GET', '/login', {}], ['GET', '/setup', {}], ['POST', '/setup', { form: { password: 'attacker-pass', again: 'attacker-pass' }, headers: { origin: 'http://budget.example.com', 'sec-fetch-site': 'same-origin' } }], ['POST', '/api/server-password', { json: { password: 'attacker-pass' } }]]) {
      const r = await srv.req(m, p, { ...opts, headers: { host: 'budget.example.com', ...(opts.headers || {}) } });
      assert.equal(r.status, 403, `${m} ${p}`);
      assert.match(r.text, /ALLOWED_HOSTS=budget\.example\.com/);
    }
    assert.equal(srv.query("SELECT COUNT(*) n FROM server_settings WHERE key = 'password'")[0].n, 0);
    const ok = await srv.req('GET', '/login', { headers: { host: '192.168.1.10:8085' } });
    assert.equal(ok.status, 302);   // to /setup: no password yet
  });
  test('cross-site form posts to the server pages are refused too', async () => {
    const r = await srv.req('POST', '/setup', { form: { password: 'attacker-pass', again: 'attacker-pass' }, headers: { origin: 'http://evil.example.com', 'sec-fetch-site': 'cross-site' } });
    assert.equal(r.status, 403);
    assert.equal(srv.query("SELECT COUNT(*) n FROM server_settings WHERE key = 'password'")[0].n, 0);
  });
  test('once the password exists, any Host reaches the sign-in page (it has its own sign-in)', async () => {
    await setupPassword(srv);
    const r = await srv.req('GET', '/login', { headers: { host: 'budget.example.com' } });
    assert.equal(r.status, 200);
  });
});

describe('security headers', () => {
  let srv;
  before(async () => { srv = await startServer({ AUTH_MODE: 'open' }); });
  after(() => srv.stop());
  test('the web app gets a CSP, no framing, nosniff, a referrer policy', async () => {
    const r = await srv.req('GET', '/');
    assert.equal(r.status, 200);
    assert.match(r.headers['content-security-policy'], /script-src 'self'(;|$)/);
    assert.match(r.headers['content-security-policy'], /frame-ancestors 'none'/);
    assert.equal(r.headers['x-frame-options'], 'DENY');
    assert.equal(r.headers['x-content-type-options'], 'nosniff');
    assert.equal(r.headers['referrer-policy'], 'same-origin');
  });
  test('the service worker gets no CSP of its own (it would bind the worker)', async () => {
    const r = await srv.req('GET', '/sw.js');
    if (r.status === 404) return;   // no web build
    assert.equal(r.headers['content-security-policy'], undefined);
    assert.equal(r.headers['x-content-type-options'], 'nosniff');
  });
});
