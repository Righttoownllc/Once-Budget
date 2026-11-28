// QA: AUTH_MODE=password, a paired phone downloads the server's UI files to update its screens
// (UiBundles.kt: GET /<path> with "Authorization: Bearer <device key>", redirects not followed,
// anything but 200 is a failure). Every file in /api/app/manifest must download with the phone's key.
import { test, before, after, describe } from 'node:test';
import { createServer } from 'node:http';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
import assert from 'node:assert/strict';
import { startServer, setupPassword, pairCode, pairPhone } from './helpers.mjs';

let srv, token;
before(async () => {
  srv = await startServer({ AUTH_MODE: 'password' });
  const cookie = await setupPassword(srv);
  token = await pairPhone(srv, (await pairCode(srv, cookie)).code);
});
after(() => srv.stop());

test('a paired phone can download every file of the UI manifest, index.html included', async () => {
  const m = await srv.req('GET', '/api/app/manifest', { token });
  assert.equal(m.status, 200);
  assert.ok(m.json.files.some(f => f.path === 'index.html'), 'manifest lists index.html');
  const bad = [];
  for (const f of m.json.files) {
    const r = await srv.req('GET', '/' + f.path, { token, headers: { accept: 'application/octet-stream' } });
    if (r.status !== 200) bad.push(`${f.path} -> ${r.status} ${r.headers.location || ''}`);
  }
  assert.deepEqual(bad, [], 'files a phone could not download');
});

// v1.71.0 fix checks: the key opens only what it should, and the other modes still serve the files.
test('password mode: no key or a wrong key still gets the sign-in redirect for index.html', async () => {
  for (const opts of [{}, { token: 'not-a-real-key' }]) {
    const r = await srv.req('GET', '/index.html', { ...opts, headers: { accept: 'application/octet-stream' } });
    assert.equal(r.status, 302);
    assert.equal(r.headers.location, '/login');
  }
  const k = await srv.req('GET', '/', { token });
  assert.equal(k.status, 200, 'the app shell opens with a key too');
});

async function downloadsAll(s, opts) {
  const m = await s.req('GET', '/api/app/manifest', opts);
  assert.equal(m.status, 200, m.text);
  const bad = [];
  for (const f of m.json.files) {
    const r = await s.req('GET', '/' + f.path, { ...opts, headers: { ...(opts.headers || {}), accept: 'application/octet-stream' } });
    if (r.status !== 200) bad.push(`${f.path} -> ${r.status}`);
  }
  return bad;
}
describe('the UI files download in the other modes too', () => {
  test('AUTH_MODE=open', async () => {
    const s = await startServer({ AUTH_MODE: 'open' });
    try { assert.deepEqual(await downloadsAll(s, {}), []); } finally { await s.stop(); }
  });
  test('AUTH_MODE=cloudflare (Access token)', async () => {
    const keys = await generateKeyPair('RS256');
    const jwk = { ...(await exportJWK(keys.publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
    const certs = createServer((q, res) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ keys: [jwk] })); });
    await new Promise(r => certs.listen(0, '127.0.0.1', r));
    const s = await startServer({ AUTH_MODE: 'cloudflare', CF_ACCESS_TEAM: 'testteam', CF_ACCESS_AUD: 'test-aud', CF_ACCESS_CERTS: `http://127.0.0.1:${certs.address().port}/certs` });
    try {
      const jwt = await new SignJWT({ email: 'owner@example.com' }).setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setIssuer('https://testteam.cloudflareaccess.com').setAudience('test-aud').setIssuedAt().setExpirationTime('1h').sign(keys.privateKey);
      assert.deepEqual(await downloadsAll(s, { headers: { 'cf-access-jwt-assertion': jwt } }), []);
    } finally { await s.stop(); await new Promise(r => certs.close(r)); }
  });
});
