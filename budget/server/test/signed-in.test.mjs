// GET /api/app/signed-in: where the phone's browser lands after a Cloudflare sign-in the Android
// app started. Public, the same fixed words for everyone, and the only /api path that is.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, setupPassword } from './helpers.mjs';

const PATH = '/api/app/signed-in';
const LINK = '<a class="btn" href="budget://signed-in">Open Once Budget</a>';

/** The whole contract for one answer: status, headers, words, and nothing that runs by itself. */
function assertLanding(r, why = '') {
  assert.equal(r.status, 200, why + ' ' + r.text.slice(0, 200));
  assert.equal(r.headers['content-type'].toLowerCase(), 'text/html; charset=utf-8', why);
  assert.equal(r.headers['cache-control'], 'no-store', why);
  assert.equal(r.headers.location, undefined, why);
  assert.equal(r.headers['set-cookie'], undefined, why);
  assert.match(r.text, /<title>Back to the app · Once Budget<\/title>/);
  assert.match(r.text, /<h1[^>]*>Go back to Once Budget<\/h1>/);
  assert.match(r.text, /<p[^>]*>If you just signed in from the Once Budget app, go back to it to finish\.<\/p>/);
  // Anyone can open this address, so it never claims the reader is signed in.
  assert.doesNotMatch(r.text, /You're signed in|You(&#39;|&apos;|’)re signed in|>Signed in</i);
  assert.ok(r.text.includes(LINK), 'the link back to the app');
  assert.equal(r.text.match(/<a\b/g).length, 1, 'one link only');
  assert.match(r.text, /If nothing happens, switch back to the app yourself\. You can close this tab\./);
  // Works without JavaScript: no inline code, no handlers, no refresh; the pages' strict policy.
  assert.doesNotMatch(r.text.replace('<script src="/server-page.js" defer></script>', ''), /<script/i);
  assert.doesNotMatch(r.text, /\son[a-z]+=/i);
  assert.doesNotMatch(r.text, /http-equiv/i);
  const csp = r.headers['content-security-policy'];
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /script-src 'self'(;|$)/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.equal(r.headers['x-frame-options'], 'DENY');
  assert.equal(r.headers['x-content-type-options'], 'nosniff');
}

describe('signed-in landing page: password mode, no password yet', () => {
  let srv;
  before(async () => { srv = await startServer({ AUTH_MODE: 'password' }); });
  after(() => srv.stop());

  test('200 with the page, not a redirect to /setup', async () => {
    assertLanding(await srv.req('GET', PATH));
    assert.equal((await srv.req('GET', '/')).headers.location, '/setup', 'other pages still go to /setup');
  });
  test('a sibling path is still refused', async () => {
    const r = await srv.req('GET', '/api/app/other');
    assert.equal(r.status, 401);
    assert.equal(r.json.error, 'setup');
    assert.equal((await srv.req('GET', '/api/app/manifest')).status, 401);
  });
});

describe('signed-in landing page: password mode, password set', () => {
  let srv, cookie, plain;
  before(async () => {
    srv = await startServer({ AUTH_MODE: 'password' });
    cookie = await setupPassword(srv);
    plain = await srv.req('GET', PATH);
  });
  after(() => srv.stop());

  test('200 with the page and its headers without any session', async () => {
    assertLanding(plain);
    assert.equal((await srv.req('GET', '/')).headers.location, '/login', 'other pages still go to /login');
  });
  test('the same page with a session, a phone key that is not valid, or a browser\'s navigation headers', async () => {
    for (const [why, opts] of [
      ['signed in', { cookie }],
      ['bad key', { token: 'not-a-real-key' }],
      ['navigation', { headers: { accept: 'text/html,application/xhtml+xml', 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document', referer: 'https://team.cloudflareaccess.example/' } }],
      ['asks for JSON', { headers: { accept: 'application/json' } }],
      ['a Cloudflare cookie that is not valid', { cookie: 'CF_Authorization=not.a.token' }],
    ]) {
      const r = await srv.req('GET', PATH, opts);
      assertLanding(r, why);
      assert.equal(r.text, plain.text, why);
    }
  });
  test('a query string is ignored and never echoed', async () => {
    for (const q of ['?token=<script>alert(1)</script>&aud=x', '?token=%3Cscript%3Ealert(1)%3C%2Fscript%3E&aud=x', '?token=eyJhbGciOi.fictional.value&aud=4f1c9a', '?next=https://evil.example.com', '?']) {
      const r = await srv.req('GET', PATH + q);
      assertLanding(r, q);
      assert.equal(r.text, plain.text, q);
      assert.doesNotMatch(r.text, /alert|eyJ|4f1c9a|evil|token|aud=/, q);
    }
  });
  test('HEAD answers like GET, without a body', async () => {
    const r = await srv.req('HEAD', PATH);
    assert.equal(r.status, 200);
    assert.equal(r.headers['content-type'].toLowerCase(), 'text/html; charset=utf-8');
    assert.equal(r.headers['cache-control'], 'no-store');
    assert.equal(r.text, '');
  });
  test('POST (and other methods) are not the page', async () => {
    for (const m of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const r = await srv.req(m, PATH);
      assert.equal(r.status, 401, m);
      assert.deepEqual(r.json, { error: 'unauthenticated', needsLogin: true }, m);
      assert.doesNotMatch(r.text, /signed in/i, m);
    }
    const signed = await srv.req('POST', PATH, { cookie });   // signed in: no such thing to post to
    assert.equal(signed.status, 404);
    assert.doesNotMatch(signed.text, /signed in/i);
    const cross = await srv.req('POST', PATH, { headers: { origin: 'http://evil.example.com' } });
    assert.equal(cross.status, 403);
    assert.equal(cross.json.code, 'cross_site');
  });
  test('the exemption is this path only: siblings and look-alikes are refused as before', async () => {
    for (const p of ['/api/app/other', '/api/app/manifest', '/api/app', '/api/app/', '/api/app/signed-in/x', '/api/app/signed-inx', '/api/app/signed-in.html', '/api/app/Signed-In', '/api/app/signed-in%2Fx', '/api/app/signed-in/../../me', '/api/me']) {
      const r = await srv.req('GET', p);
      assert.equal(r.status, 401, p);
      assert.deepEqual(r.json, { error: 'unauthenticated', needsLogin: true }, p);
    }
    // Signed in, an unknown path is what it always was (404, or the web app's index.html when the
    // web build is there), never this page.
    const other = await srv.req('GET', '/api/app/other', { cookie });
    assert.ok(!other.text.includes('budget://signed-in') && other.headers['cache-control'] !== 'no-store', 'signed in: not the landing page');
    assert.equal((await srv.req('GET', '/api/app/manifest', { cookie })).status, 200);
    // The same words outside /api are an ordinary page address: sign in first.
    const page = await srv.req('GET', '/app/signed-in');
    assert.equal(page.status, 302);
    assert.equal(page.headers.location, '/login');
  });
});

describe('signed-in landing page: the other modes', () => {
  test('AUTH_MODE=cloudflare: the page without a token; siblings still need one', async () => {
    const srv = await startServer({ AUTH_MODE: 'cloudflare', CF_ACCESS_TEAM: 'fictional-team', CF_ACCESS_AUD: 'fictional-aud' });
    try {
      assertLanding(await srv.req('GET', PATH));
      assert.equal((await srv.req('GET', '/api/app/other')).status, 401);
      assert.equal((await srv.req('GET', '/api/app/manifest')).status, 401);
      assert.equal((await srv.req('POST', PATH)).status, 401);
    } finally { await srv.stop(); }
  });
  test('AUTH_MODE=open and local: the page; the Host check still applies to it', async () => {
    for (const mode of ['open', 'local']) {
      const srv = await startServer({ AUTH_MODE: mode });
      try {
        assertLanding(await srv.req('GET', PATH), mode);
        const other = await srv.req('GET', '/api/app/other');   // 404, or the web app's index.html when it's built
        assert.ok(!other.text.includes('budget://signed-in') && other.headers['cache-control'] !== 'no-store', mode);
        assert.equal((await srv.req('POST', PATH)).status, 404, mode);
        const rebound = await srv.req('GET', PATH, { headers: { host: 'evil.example.com' } });
        assert.equal(rebound.status, 403, mode);
        assert.equal(rebound.json.code, 'host_not_allowed', mode);
      } finally { await srv.stop(); }
    }
  });
});
