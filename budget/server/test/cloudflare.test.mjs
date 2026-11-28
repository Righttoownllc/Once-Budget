// Finding 7 (an invited person still gets their own main budget) and the open-mode Host allowlist
// behind a Cloudflare Tunnel + Access (the owner's own hostname keeps working), with a stand-in
// Cloudflare key server (CF_ACCESS_CERTS).
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
import { startServer } from './helpers.mjs';

const TEAM = 'testteam', AUD = 'test-aud';
let keys, certs, certsUrl;
before(async () => {
  keys = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(keys.publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
  certs = createServer((req, res) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ keys: [jwk] })); });
  await new Promise(r => certs.listen(0, '127.0.0.1', r));
  certsUrl = `http://127.0.0.1:${certs.address().port}/certs`;
});
after(() => new Promise(r => certs.close(r)));
const jwt = (claims = {}) => new SignJWT(claims).setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setIssuer(`https://${TEAM}.cloudflareaccess.com`).setAudience(AUD).setIssuedAt().setExpirationTime('1h').sign(keys.privateKey);
const cf = async email => ({ 'cf-access-jwt-assertion': await jwt({ email }) });

describe('AUTH_MODE=cloudflare: sharing with someone before they sign in', () => {
  let srv;
  before(async () => { srv = await startServer({ AUTH_MODE: 'cloudflare', CF_ACCESS_TEAM: TEAM, CF_ACCESS_AUD: AUD, CF_ACCESS_CERTS: certsUrl }); });
  after(() => srv.stop());

  test('the email check accepts ordinary addresses only', async () => {
    const alice = await cf('alice@example.com');
    const main = (await srv.req('GET', '/api/budgets', { headers: alice })).json.main;
    for (const email of ['bob@example.com<script>', 'person:x@example.com', '"bob"@example.com', 'bob@localhost', 'bob@@example.com', 'bob@exa mple.com', '.bob@example.com', 'bob..x@example.com', 'bob@example.c0m', 'a'.repeat(65) + '@example.com']) {
      const r = await srv.req('POST', `/api/budgets/${main}/members`, { headers: alice, json: { email, role: 'member' } });
      assert.equal(r.status, 400, email);
    }
    const ok = await srv.req('POST', `/api/budgets/${main}/members`, { headers: alice, json: { email: "o'brien+budget@mail.example.co.uk", role: 'viewer' } });
    assert.equal(ok.status, 200, ok.text);
  });

  test('an invited person gets their own main budget at first sign-in; the shared one is added to their list', async () => {
    const alice = await cf('alice@example.com');
    const aliceMain = (await srv.req('GET', '/api/budgets', { headers: alice })).json.main;
    const inv = await srv.req('POST', `/api/budgets/${aliceMain}/members`, { headers: alice, json: { email: 'Bob@Example.com', role: 'member' } });
    assert.equal(inv.status, 200, inv.text);
    const bob = await cf('bob@example.com');
    const me = await srv.req('GET', '/api/me', { headers: bob });
    assert.equal(me.status, 200);
    assert.notEqual(me.json.budget, aliceMain, "bob's main budget is not the one he was invited to");
    assert.equal(me.json.role, 'owner');
    const list = (await srv.req('GET', '/api/budgets', { headers: bob })).json;
    assert.equal(list.main, me.json.budget);
    const roles = Object.fromEntries(list.list.map(b => [b.id, b.role]));
    assert.equal(roles[aliceMain], 'member', 'still shared with him');
    assert.equal(roles[me.json.budget], 'owner');
    // a second sign-in doesn't make yet another budget
    assert.equal((await srv.req('GET', '/api/me', { headers: await cf('bob@example.com') })).json.budget, me.json.budget);
    // and his changes go to his own budget unless he picks the shared one
    const s = await srv.req('POST', '/api/sync', { headers: bob, json: { cursor: 0, changes: { accounts: [{ id: 'bob-acc', name: 'Bob checking', type: 'checking', updated_at: Date.now() }] } } });
    assert.equal(s.status, 200);
    assert.equal(srv.query("SELECT household_id FROM accounts WHERE id = 'bob-acc'")[0].household_id, me.json.budget);
  });
});

describe('AUTH_MODE=open behind Cloudflare Access: the Host allowlist', () => {
  let srv;
  before(async () => { srv = await startServer({ AUTH_MODE: 'open', CF_ACCESS_TEAM: TEAM, CF_ACCESS_AUD: AUD, CF_ACCESS_CERTS: certsUrl }); });
  after(() => srv.stop());

  test('the public hostname is answered when Cloudflare Access vouches for the request', async () => {
    const host = { host: 'budget.example.com' };
    assert.equal((await srv.req('GET', '/api/me', { headers: host })).status, 403, 'not through Cloudflare: refused');
    assert.equal((await srv.req('GET', '/api/me', { headers: { ...host, 'cf-access-jwt-assertion': 'forged.token.here' } })).status, 403);
    const r = await srv.req('GET', '/api/me', { headers: { ...host, ...(await cf('alice@example.com')) } });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.user.email, 'alice@example.com');
    const service = await srv.req('GET', '/', { headers: { ...host, 'cf-access-jwt-assertion': await jwt({ common_name: 'svc.access' }) } });   // service token: no email
    assert.equal(service.status, 200);
    const write = await srv.req('POST', '/api/sync', { headers: { ...host, ...(await cf('alice@example.com')), origin: 'https://budget.example.com', 'sec-fetch-site': 'same-origin' }, json: { cursor: 0, changes: {} } });
    assert.equal(write.status, 200, 'the browser through Cloudflare (Origin = its Host) can write');
  });

  test('the home address (an IP) needs no token', async () => {
    assert.equal((await srv.req('GET', '/api/me', { headers: { host: '192.168.1.10:8085' } })).status, 200);
  });
});
