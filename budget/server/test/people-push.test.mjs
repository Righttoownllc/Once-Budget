// Findings 8 and 9: push subscriptions, /api/people scoping, and a new server password signing
// every other device out.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer, setupPassword, pairCode, pairPhone, addPerson, login, cookieOf, apkHeaders } from './helpers.mjs';

const KEYS = { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' };

describe('push subscriptions', () => {
  let srv, cookie, hh, viewer, spender;
  before(async () => {
    srv = await startServer({ AUTH_MODE: 'password' });
    cookie = await setupPassword(srv);
    hh = (await srv.req('GET', '/api/budgets', { cookie })).json.main;
    viewer = await pairPhone(srv, (await pairCode(srv, cookie, await addPerson(srv, cookie, 'Vic', hh, 'viewer'))).code);
    spender = await pairPhone(srv, (await pairCode(srv, cookie, await addPerson(srv, cookie, 'Sam', hh, 'spender'))).code);
  });
  after(() => srv.stop());
  const sub = endpoint => srv.req('POST', '/api/push/subscribe', { cookie, json: { endpoint, keys: KEYS } });
  const count = async () => (await srv.req('GET', '/api/push/key', { cookie })).json.subscribed;

  test('endpoints must be https and not on this network', async () => {
    for (const e of ['http://fcm.googleapis.com/fcm/send/a', 'https://127.0.0.1/x', 'https://localhost:8443/x', 'https://192.168.1.1/x', 'https://10.0.0.5/x', 'https://169.254.169.254/latest', 'https://[::1]/x', 'https://[fd00::1]/x', 'https://router.lan/x', 'https://nas/x', 'https://tower.local/x', 'https://user:pw@push.example.com/x', 'file:///etc/passwd', 'not a url', '']) {
      const r = await sub(e);
      assert.equal(r.status, 400, e);
      assert.equal(r.json.code, 'bad_endpoint');
    }
    assert.equal((await srv.req('POST', '/api/push/subscribe', { cookie, json: { endpoint: 'https://push.example.com/a' } })).status, 400, 'keys are required');
    assert.equal(await count(), 0);
  });

  test('unsubscribe removes exactly that endpoint (no pattern matching)', async () => {
    assert.equal((await sub('https://push.example.com/send/abc')).status, 200);
    assert.equal((await sub('https://push.example.com/send/abcdef')).status, 200);
    assert.equal((await sub('https://push.example.com/send/abc')).status, 200, 'the same one again is not a second subscription');
    assert.equal(await count(), 2);
    for (const endpoint of ['%', 'https://push.example.com/send/', 'abc', 'https://push.example.com/send/ab_']) {
      await srv.req('POST', '/api/push/unsubscribe', { cookie, json: { endpoint } });
      assert.equal(await count(), 2, endpoint);
    }
    await srv.req('POST', '/api/push/unsubscribe', { cookie, json: { endpoint: 'https://push.example.com/send/abc' } });
    assert.equal(await count(), 1);
    const left = srv.query('SELECT sub FROM push_subs').map(r => JSON.parse(r.sub).endpoint);
    assert.deepEqual(left, ['https://push.example.com/send/abcdef']);
    await srv.req('POST', '/api/push/unsubscribe', { cookie, json: { endpoint: 'https://push.example.com/send/abcdef' } });
    assert.equal(await count(), 0);
  });

  test('/api/push/test is for owners and members only', async () => {
    for (const token of [viewer, spender]) {
      const r = await srv.req('POST', '/api/push/test', { token, headers: apkHeaders(hh) });
      assert.equal(r.status, 403);
    }
    const r = await srv.req('POST', '/api/push/test', { cookie });
    assert.equal(r.status, 200);
    assert.equal(r.json.sent, 0);
  });

  test('badEndpoint accepts the real push services', async () => {
    process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'budget-unit-'));
    const { badEndpoint } = await import('../push.js');
    rmSync(process.env.DATA_DIR, { recursive: true, force: true });
    for (const e of ['https://fcm.googleapis.com/fcm/send/abc:def', 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://web.push.apple.com/QH', 'https://wns2-par02p.notify.windows.com/w/?token=x'])
      assert.equal(badEndpoint(e), null, e);
  });
});

describe('/api/people and a new server password', () => {
  let srv, admin, hh, a, b, c;
  before(async () => {
    srv = await startServer({ AUTH_MODE: 'password' });
    admin = await setupPassword(srv);
    hh = (await srv.req('GET', '/api/budgets', { cookie: admin })).json.main;
    const ids = { a: await addPerson(srv, admin, 'Alex'), b: await addPerson(srv, admin, 'Blair'), c: await addPerson(srv, admin, 'Casey', hh, 'spender') };
    a = { id: ids.a, token: await pairPhone(srv, (await pairCode(srv, admin, ids.a)).code) };
    b = { id: ids.b, token: await pairPhone(srv, (await pairCode(srv, admin, ids.b)).code) };
    c = { id: ids.c, token: await pairPhone(srv, (await pairCode(srv, admin, ids.c)).code) };
  });
  after(() => srv.stop());
  const names = async (opts) => (await srv.req('GET', '/api/people', opts)).json.map(p => p.name).sort();

  test('someone sees only people they share a budget with', async () => {
    assert.deepEqual(await names({ token: a.token }), ['Alex']);
    assert.deepEqual(await names({ token: b.token }), ['Blair']);
    assert.deepEqual(await names({ token: c.token }), ['You (admin)', 'Casey'].sort());
    const m = await srv.req('GET', `/api/budgets/${hh}/members`, { token: c.token, headers: apkHeaders(hh) });
    assert.deepEqual(m.json.people.map(p => p.name).sort(), ['You (admin)', 'Casey'].sort());
  });

  test('the admin still sees everyone (they add people and share with them)', async () => {
    assert.deepEqual(await names({ cookie: admin }), ['You (admin)', 'Alex', 'Blair', 'Casey'].sort());
  });

  test('changing the password signs out every other browser and phone, not this one', async () => {
    const other = cookieOf(await login(srv));
    const phone = await pairPhone(srv, (await pairCode(srv, admin)).code);
    for (const opts of [{ cookie: other }, { token: phone }, { token: a.token }, { token: c.token }]) assert.equal((await srv.req('GET', '/api/me', opts)).status, 200);
    const r = await srv.req('POST', '/api/server-password', { cookie: admin, json: { password: 'a brand new password', current: 'correct horse battery' } });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.changed, true);
    assert.ok(r.json.signedOut >= 5);
    for (const opts of [{ cookie: other }, { token: phone }, { token: a.token }, { token: c.token }]) assert.equal((await srv.req('GET', '/api/me', opts)).status, 401);
    assert.equal((await srv.req('GET', '/api/me', { cookie: admin })).status, 200, 'the device that changed it stays signed in');
    assert.equal((await login(srv, 'correct horse battery')).status, 401);
    assert.equal((await login(srv, 'a brand new password')).status, 302);
  });

  test('a wrong current password changes nothing and signs nobody out', async () => {
    const other = cookieOf(await login(srv, 'a brand new password'));
    const r = await srv.req('POST', '/api/server-password', { cookie: admin, json: { password: 'yet another one', current: 'wrong' } });
    assert.equal(r.status, 403);
    assert.equal((await srv.req('GET', '/api/me', { cookie: other })).status, 200);
  });
});
