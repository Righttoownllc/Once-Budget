// TRUST_PROXY=true believes forwarded headers from any peer. A private (home) forwarded address then
// skips the server-wide password cap only when the connection itself came from a private address
// (security.js fromHomeNetwork): someone reaching the port straight from the internet can't claim one.
// A proxy listed by address, or "private", is believed exactly as before.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { startServer, setupPassword } from './helpers.mjs';

const SECURITY = pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), '..', 'security.js')).href;

/** security.js reads TRUST_PROXY when it loads, so each setting gets its own process. cases: [peer, xff]. */
function decide(env, cases) {
  const dir = mkdtempSync(join(tmpdir(), 'budget-unit-'));
  try {
    const code = `
      const sec = await import(${JSON.stringify(SECURITY)});
      const out = JSON.parse(process.argv[1]).map(([peer, xff, cf]) => {
        const h = { 'x-forwarded-for': xff, 'cf-connecting-ip': cf };
        const c = { env: { incoming: { socket: { remoteAddress: peer } } }, req: { header: n => h[n] ?? undefined } };
        return [sec.clientIp(c), sec.fromHomeNetwork(c)];
      });
      console.log('RESULT' + JSON.stringify(out));`;
    const text = execFileSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', code, JSON.stringify(cases)],
      { env: { PATH: process.env.PATH, DATA_DIR: dir, ...env }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    return JSON.parse(text.split('RESULT')[1]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

describe('fromHomeNetwork (unit)', () => {
  test('TRUST_PROXY=true: a private forwarded address counts as home only from a private peer', () => {
    const r = decide({ TRUST_PROXY: 'true' }, [
      ['172.17.0.1', '192.168.1.5'],          // the proxy in Docker, a visitor at home
      ['127.0.0.1', '10.0.0.7'],              // a proxy on this machine
      ['::ffff:192.168.1.2', 'fd00::5'],      // a proxy on the LAN, IPv6 visitor at home
      ['172.17.0.1', '198.51.100.9'],         // the proxy, a visitor on the internet
      ['203.0.113.50', '192.168.1.5'],        // straight from the internet, claiming a home address
      ['203.0.113.50', '127.0.0.1'],
      ['2001:4860::1', '10.0.0.7'],
      ['203.0.113.50', undefined],            // straight from the internet, no header
      ['192.168.1.20', undefined],            // straight from the LAN, no header
    ]);
    assert.deepEqual(r, [
      ['192.168.1.5', true], ['10.0.0.7', true], ['fd00::5', true], ['198.51.100.9', false],
      ['192.168.1.5', false], ['127.0.0.1', false], ['10.0.0.7', false],
      ['203.0.113.50', false], ['192.168.1.20', true],
    ]);
  });

  test('TRUST_PROXY=true with cf-connecting-ip: the same rule', () => {
    const r = decide({ TRUST_PROXY: 'true', TRUST_PROXY_HEADER: 'cf-connecting-ip' }, [
      ['172.17.0.1', undefined, '192.168.1.5'], ['203.0.113.50', undefined, '192.168.1.5'], ['172.17.0.1', undefined, '198.51.100.9'],
    ]);
    assert.deepEqual(r.map(x => x[1]), [true, false, false]);
  });

  test('a proxy listed by address is believed as before, wherever it is', () => {
    const r = decide({ TRUST_PROXY: '203.0.113.50,172.17.0.1' }, [
      ['203.0.113.50', '192.168.1.5'],        // a listed proxy on a public address vouches for a private visitor
      ['172.17.0.1', '192.168.1.5'],
      ['203.0.113.51', '192.168.1.5'],        // not listed: its header is ignored, it is itself public
      ['192.168.1.20', '198.51.100.9'],       // not listed, private: home
    ]);
    assert.deepEqual(r, [['192.168.1.5', true], ['192.168.1.5', true], ['203.0.113.51', false], ['192.168.1.20', true]]);
  });

  test('TRUST_PROXY=private and unset: unchanged', () => {
    assert.deepEqual(decide({ TRUST_PROXY: 'private' }, [['172.17.0.1', '192.168.1.5'], ['203.0.113.50', '192.168.1.5'], ['172.17.0.1', '198.51.100.9']]),
      [['192.168.1.5', true], ['203.0.113.50', false], ['198.51.100.9', false]]);
    assert.deepEqual(decide({}, [['192.168.1.20', '198.51.100.9'], ['203.0.113.50', '192.168.1.5']]),
      [['192.168.1.20', true], ['203.0.113.50', false]]);
  });
});

describe('TRUST_PROXY=true behind a proxy on a private address: nothing changes', () => {
  let srv;
  const tryPw = (password, xff) => srv.req('POST', '/login', { form: { password }, headers: { 'x-forwarded-for': xff } });
  before(async () => { srv = await startServer({ AUTH_MODE: 'password', TRUST_PROXY: 'true' }); await setupPassword(srv); });
  after(() => srv.stop());

  test('home visitors through the proxy never count toward the server-wide cap; the startup warning is printed', async () => {
    // 25 wrong passwords from five home addresses (5 each, the per-address limit): more than the cap's 20.
    for (let n = 1; n <= 5; n++) for (let i = 0; i < 5; i++) assert.equal((await tryPw('nope', `192.168.1.${n}`)).status, 401);
    assert.equal((await tryPw('nope', '192.168.1.1')).status, 429, 'the per-address limit still applies at home');
    assert.equal((await tryPw('correct horse battery', '198.51.100.30')).status, 302, 'the internet is not held back by home typos');
    assert.match(srv.log, /\[proxy\] TRUST_PROXY=true believes forwarded headers from anyone who can reach this port/);
    assert.doesNotMatch(srv.log, /\[login\] 20 wrong passwords/);
  });
});
