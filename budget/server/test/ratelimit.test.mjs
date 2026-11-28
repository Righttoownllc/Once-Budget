// Finding 1: rate limits use the real peer address; pairing codes: one live code per person, and a
// server-wide cap on wrong codes.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, setupPassword, login, pairCode, pairPhone } from './helpers.mjs';

describe('password sign-in rate limit', () => {
  let srv;
  before(async () => { srv = await startServer({ AUTH_MODE: 'password' }); await setupPassword(srv); });
  after(() => srv.stop());

  test('a spoofed X-Forwarded-For / CF-Connecting-IP does not reset the limit', async () => {
    for (let i = 0; i < 5; i++) {
      const r = await login(srv, 'wrong password', { 'x-forwarded-for': `203.0.113.${i}`, 'cf-connecting-ip': `198.51.100.${i}` });
      assert.equal(r.status, 401);
    }
    // Even the right password, from a "new" forwarded address, is refused: the limit is per socket peer.
    const r = await login(srv, 'correct horse battery', { 'x-forwarded-for': '203.0.113.99', 'cf-connecting-ip': '198.51.100.99' });
    assert.equal(r.status, 429);
  });

  test('another real address is not affected', async () => {
    const r = await srv.req('POST', '/login', { form: { password: 'correct horse battery' }, localAddress: '127.0.0.9' });
    assert.equal(r.status, 302);
  });
});

describe('TRUST_PROXY with TRUST_PROXY_HEADER=cf-connecting-ip', () => {
  let srv;
  before(async () => { srv = await startServer({ AUTH_MODE: 'password', TRUST_PROXY: '127.0.0.1', TRUST_PROXY_HEADER: 'cf-connecting-ip' }); await setupPassword(srv); });
  after(() => srv.stop());

  test('a trusted proxy\'s forwarded address is the one limited', async () => {
    for (let i = 0; i < 5; i++) assert.equal((await login(srv, 'nope', { 'cf-connecting-ip': '198.51.100.7' })).status, 401);
    assert.equal((await login(srv, 'correct horse battery', { 'cf-connecting-ip': '198.51.100.7' })).status, 429);
    assert.equal((await login(srv, 'correct horse battery', { 'cf-connecting-ip': '198.51.100.8' })).status, 302);
  });

  test('forwarded headers from a peer that is not the proxy are ignored', async () => {
    for (let i = 0; i < 5; i++) assert.equal((await srv.req('POST', '/login', { form: { password: 'x' }, headers: { 'cf-connecting-ip': `198.51.100.${20 + i}` }, localAddress: '127.0.0.5' })).status, 401);
    assert.equal((await srv.req('POST', '/login', { form: { password: 'correct horse battery' }, headers: { 'cf-connecting-ip': '198.51.100.99' }, localAddress: '127.0.0.5' })).status, 429);
  });
});

describe('pairing codes', () => {
  let srv, cookie;
  before(async () => { srv = await startServer({ AUTH_MODE: 'password' }); cookie = await setupPassword(srv); });
  after(() => srv.stop());

  test('a new code for someone cancels their earlier unused one', async () => {
    const a = (await pairCode(srv, cookie)).code;
    const b = (await pairCode(srv, cookie)).code;
    assert.equal(await pairPhone(srv, a), null, 'the older code no longer works');
    assert.ok(await pairPhone(srv, b), 'the newest code works');
    assert.equal(await pairPhone(srv, b), null, 'and only once');
  });
});

describe('server-wide cap on wrong codes', () => {
  let srv, cookie;
  before(async () => { srv = await startServer({ AUTH_MODE: 'password' }); cookie = await setupPassword(srv); });
  after(() => srv.stop());

  test('wrong codes from many addresses hit a server-wide cap that cancels every code', async () => {
    const valid = (await pairCode(srv, cookie)).code;
    const wrong = valid === '000000' ? '000001' : '000000';
    let n = 0;
    // 10 per address is the per-address limit; 3 addresses x 10 = the 30-a-window cap.
    for (const ip of ['127.0.0.2', '127.0.0.3', '127.0.0.4']) {
      for (let i = 0; i < 10; i++) {
        const r = await srv.req('POST', '/api/pair', { json: { code: wrong }, localAddress: ip });
        assert.equal(r.status, 401, `attempt ${n} from ${ip}`); n++;
      }
    }
    assert.equal(srv.query('SELECT COUNT(*) n FROM pair_codes')[0].n, 0, 'every outstanding code was cancelled');
    // From a fresh address the valid code is refused (and the browser sign-in with a code too).
    assert.equal((await srv.req('POST', '/api/pair', { json: { code: valid }, localAddress: '127.0.0.6' })).status, 429);
    const fresh = (await pairCode(srv, cookie)).code;   // showing codes still works...
    assert.equal((await srv.req('POST', '/api/pair', { json: { code: fresh }, localAddress: '127.0.0.7' })).status, 429, '...but none is accepted for the rest of the window');
    assert.equal((await srv.req('POST', '/login/code', { form: { code: fresh }, localAddress: '127.0.0.8' })).status, 429);
  });
});
