// QA release gate (independent of trust-proxy-home.test.mjs): the server-wide password cap and TRUST_PROXY.
// 1. The real server, every TRUST_PROXY setting, the tester's connection from loopback (as a reverse proxy on the
//    same machine connects): what counts toward the cap is what a normal reverse proxy set-up had before.
// 2. A connection from a public address cannot be made on a test machine, so the /login handler's own two calls
//    (tryPassword(clientIp(c), pw, fromHomeNetwork(c))) are made in a fresh process with a public peer:
//    with TRUST_PROXY=true, wrong passwords "from" a new private X-Forwarded-For each time are held back by the cap
//    (in v1.75.8, isPrivateIp(clientIp(c)): never). Fictional addresses (documentation ranges) only.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { startServer, setupPassword } from './helpers.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const url = f => pathToFileURL(join(here, '..', f)).href;
const PW = 'correct horse battery';

for (const [setting, env] of [['unset', {}], ['true', { TRUST_PROXY: 'true' }], ['private', { TRUST_PROXY: 'private' }], ['127.0.0.1', { TRUST_PROXY: '127.0.0.1' }]]) {
  describe(`live server, TRUST_PROXY ${setting}, peer on loopback`, () => {
    let srv;
    const tryPw = (password, xff) => srv.req('POST', '/login', { form: { password }, headers: xff ? { 'x-forwarded-for': xff } : {} });
    before(async () => { srv = await startServer({ AUTH_MODE: 'password', ...env }); await setupPassword(srv); });
    after(() => srv.stop());
    const trusted = setting !== 'unset';
    test('visitors from the internet through the proxy: per-address limit, then the server-wide cap', async () => {
      if (!trusted) {
        // No proxy trusted: the header is ignored, everything is the loopback peer (home): 5 tries, then limited.
        for (let i = 0; i < 5; i++) assert.equal((await tryPw('nope', `198.51.100.${i + 1}`)).status, 401);
        assert.equal((await tryPw('nope', '198.51.100.99')).status, 429, 'the header must not give a fresh address');
        assert.doesNotMatch(srv.log, /\[login\] 20 wrong passwords/);
        return;
      }
      // 20 wrong passwords from 20 public addresses (each under its own limit) reach the server-wide cap.
      for (let i = 0; i < 20; i++) assert.equal((await tryPw('nope', `198.51.100.${i + 1}`)).status, 401, 'try ' + i);
      assert.match(srv.log, /\[login\] 20 wrong passwords/);
      assert.equal((await tryPw(PW, '198.51.100.200')).status, 429, 'a public visitor now waits');
      // At home, through the same proxy: not held back by it, and the right password signs in.
      assert.equal((await tryPw('nope', '192.168.1.7')).status, 401);
      assert.equal((await tryPw(PW, '192.168.1.7')).status, 302);
    });
  });
}

describe('a connection straight from the internet (public peer), handler calls in a fresh process', () => {
  function run(env, peer, n) {
    const dir = mkdtempSync(join(tmpdir(), 'budget-qa-'));
    try {
      const code = `
        const sec = await import(${JSON.stringify(url('security.js'))});
        const pair = await import(${JSON.stringify(url('pairing.js'))});
        await pair.createPassword(${JSON.stringify(PW)});
        const out = [];
        for (let i = 0; i < ${n}; i++) {
          const h = { 'x-forwarded-for': '192.168.7.' + (i + 1) };
          const c = { env: { incoming: { socket: { remoteAddress: ${JSON.stringify(peer)} } } }, req: { header: k => h[k] ?? undefined } };
          out.push(await pair.tryPassword(sec.clientIp(c), 'nope', sec.fromHomeNetwork(c)));
        }
        console.log('RESULT' + JSON.stringify(out)); process.exit(0);`;
      const text = execFileSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', code], { env: { PATH: process.env.PATH, DATA_DIR: dir, AUTH_MODE: 'password', ...env }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      return JSON.parse(text.split('RESULT')[1]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
  test('TRUST_PROXY=true: 25 wrong passwords, each claiming a new home address: the cap holds them back after 20', () => {
    const r = run({ TRUST_PROXY: 'true' }, '203.0.113.50', 25);
    assert.ok(r.slice(0, 20).every(x => x === 'wrong'), JSON.stringify(r));
    assert.ok(r.slice(20).every(x => x === 'limited'), 'tries 21-25 follow at once, inside the 1 s wait: ' + JSON.stringify(r));
  });
  test('TRUST_PROXY=true, the proxy on a private address, visitors at home: never held back (as before)', () => {
    const r = run({ TRUST_PROXY: 'true' }, '172.17.0.1', 25);
    assert.ok(r.every(x => x === 'wrong'), JSON.stringify(r));
  });
  test('TRUST_PROXY unset or private: a public peer\'s header is not believed at all (5 tries for its own address)', () => {
    for (const env of [{}, { TRUST_PROXY: 'private' }, { TRUST_PROXY: '172.17.0.1' }]) {
      const r = run(env, '203.0.113.50', 8);
      assert.ok(r.slice(0, 5).every(x => x === 'wrong') && r.slice(5).every(x => x === 'limited'), JSON.stringify(env) + ' ' + JSON.stringify(r));
    }
  });
});
