// Findings 4, 5, 6 and the /logout part of 9: the server's own pages.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer, setupPassword, pairCode, addPerson, cookieOf } from './helpers.mjs';

describe('Pair a phone page', () => {
  let srv, cookie, personId;
  const EVIL = `x');alert(1);//<img src=x onerror=1>`;
  before(async () => {
    srv = await startServer({ AUTH_MODE: 'password' });
    cookie = await setupPassword(srv);
  });
  after(() => srv.stop());

  // The admin works from a public name first, so nothing has set the home address yet.
  const PUBLIC = { host: 'budget.example.org' };

  test('the home address is not taken from X-Forwarded-Host / -Proto without TRUST_PROXY', async () => {
    const { res } = await pairCode(srv, cookie, null, { host: '192.168.1.60:8085', 'x-forwarded-host': 'evil.example.com', 'x-forwarded-proto': 'https' });
    assert.doesNotMatch(res.text, /evil\.example\.com/);
    const me = await srv.req('GET', '/api/me', { cookie });
    assert.equal(me.json.password.home, 'http://192.168.1.60:8085', 'the admin on a private address sets it, from the real Host');
  });

  test('someone who is not the admin never sets the home address', async () => {
    await srv.req('POST', '/pair/home', { cookie, form: { home: '' }, headers: PUBLIC });   // admin clears it
    personId = await addPerson(srv, cookie, EVIL, 'new', 'spender');
    const { code } = await pairCode(srv, cookie, personId, PUBLIC);
    const r = await srv.req('POST', '/login/code', { form: { code } });
    const theirs = cookieOf(r);
    assert.ok(theirs, r.text);
    const page = await pairCode(srv, theirs, null, { host: '10.9.9.9:8085' });
    assert.equal(page.res.status, 200);
    assert.equal((await srv.req('GET', '/api/me', { cookie })).json.password.home, null);
  });

  test('a person\'s name is inert: no inline handlers, escaped data attribute, strict CSP', async () => {
    const { res } = await pairCode(srv, cookie, null, PUBLIC);
    assert.doesNotMatch(res.text, /\sonclick=/i);
    assert.doesNotMatch(res.text, /<img src=x/);
    assert.match(res.text, /data-confirm="Remove x&#39;\);alert\(1\);\/\/&lt;img src=x onerror=1&gt;\?/);
    assert.match(res.text, /<script src="\/server-page.js" defer><\/script>/);
    assert.doesNotMatch(res.text.replace(/<script src="\/server-page.js" defer><\/script>/, ''), /<script/i, 'no other script on the page');
    const csp = res.headers['content-security-policy'];
    assert.match(csp, /script-src 'self'(;|$)/);
    assert.doesNotMatch(csp, /script-src[^;]*unsafe-inline/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.equal(res.headers['x-frame-options'], 'DENY');
    assert.equal(res.headers['x-content-type-options'], 'nosniff');
    const js = await srv.req('GET', '/server-page.js');
    assert.equal(js.status, 200);
    assert.match(js.headers['content-type'], /javascript/);
    assert.match(js.text, /data-confirm/);
  });

  test('/pair/open offers only this server\'s own addresses', async () => {
    await srv.req('POST', '/pair/home', { cookie, form: { home: 'http://192.168.1.60:8085' }, headers: PUBLIC });
    await srv.req('POST', '/pair/away', { cookie, form: { away: 'https://budget.example.org' }, headers: PUBLIC });
    const open = q => srv.req('GET', '/pair/open?' + new URLSearchParams(q));
    assert.equal((await open({ u: 'http://evil.example.com', c: '123456' })).status, 400);
    assert.equal((await open({ u: 'http://192.168.1.60:8085.evil.com', c: '123456' })).status, 400);
    const ok = await open({ u: 'http://192.168.1.60:8085', a: 'https://evil.example.com', c: '123456' });
    assert.equal(ok.status, 200);
    assert.doesNotMatch(ok.text, /evil/);
    const both = await open({ u: 'http://192.168.1.60:8085/', a: 'https://budget.example.org', c: '123456' });
    assert.match(both.text, /a=https%3A%2F%2Fbudget\.example\.org/);
    const self = await open({ u: `http://127.0.0.1:${srv.port}`, c: '123456' });   // the address the link was opened on
    assert.equal(self.status, 200);
    assert.match(self.text, /data-go="300"/);
    assert.doesNotMatch(self.text, /<script>/);
  });
});

describe('/logout', () => {
  let srv;
  before(async () => { srv = await startServer({ AUTH_MODE: 'password' }); await setupPassword(srv); });
  after(() => srv.stop());
  const fresh = async () => cookieOf(await srv.req('POST', '/login', { form: { password: 'correct horse battery' } }));
  const signedIn = async cookie => (await srv.req('GET', '/api/me', { cookie })).status === 200;

  test('a link from elsewhere asks first instead of signing out', async () => {
    const cookie = await fresh();
    for (const site of [undefined, 'cross-site', 'none', 'same-site']) {
      const r = await srv.req('GET', '/logout', { cookie, headers: site ? { 'sec-fetch-site': site } : {} });
      assert.equal(r.status, 200, String(site));
      assert.match(r.text, /<form class="card" method="post" action="\/logout">/);
      assert.ok(await signedIn(cookie), `still signed in after ${site}`);
    }
  });
  test('the app\'s own Sign out link (same origin) still signs out at once', async () => {
    const cookie = await fresh();
    const r = await srv.req('GET', '/logout', { cookie, headers: { 'sec-fetch-site': 'same-origin' } });
    assert.equal(r.status, 302);
    assert.equal(r.headers.location, '/login');
    assert.ok(!(await signedIn(cookie)));
  });
  test('the confirm button posts; a cross-site post is refused', async () => {
    const cookie = await fresh();
    assert.equal((await srv.req('POST', '/logout', { cookie, headers: { origin: 'http://evil.example.com' } })).status, 403);
    assert.ok(await signedIn(cookie));
    const r = await srv.req('POST', '/logout', { cookie, headers: { origin: `http://127.0.0.1:${srv.port}`, 'sec-fetch-site': 'same-origin' } });
    assert.equal(r.status, 302);
    assert.ok(!(await signedIn(cookie)));
  });
});

describe('isPrivate and host rules (unit)', () => {
  let isPrivate, hostIsKnown;
  after(() => rmSync(process.env.DATA_DIR, { recursive: true, force: true }));
  before(async () => {
    process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'budget-unit-'));
    ({ isPrivate } = await import('../pairing.js'));
    ({ hostIsKnown } = await import('../security.js'));
  });
  test('isPrivate is anchored to the end of the host', () => {
    for (const u of ['http://192.168.1.10:8085', 'http://10.0.0.1', 'http://172.20.1.1', 'http://127.0.0.1:8080', 'http://localhost:8085', 'http://tower.local', 'http://tower.local:8085/'])
      assert.ok(isPrivate(u), u);
    for (const u of ['http://x.local.evil.com', 'http://localhost.evil.com', 'http://10.0.0.1.evil.com', 'http://192.168.1.1.nip.io', 'https://budget.example.com', 'http://172.32.0.1', 'ftp://192.168.1.1', 'not a url', ''])
      assert.ok(!isPrivate(u), u);
  });
  test('hostIsKnown', () => {
    assert.ok(hostIsKnown('192.168.1.2:8085'));
    assert.ok(hostIsKnown('nas'));
    assert.ok(!hostIsKnown('nas.local.evil.com'));
    assert.ok(!hostIsKnown(''));
  });
});
