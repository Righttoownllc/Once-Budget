// v1.73 signed screens: each server signs /api/app/manifest with its own ECDSA P-256 key (kept in
// server_settings); phones pin its keyId at pairing (/api/pair "keyId", the QR link's &k=) or first connect.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { rmSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import QRCode from 'qrcode';
import { startServer, setupPassword, pairCode, pairPhone, apkHeaders } from './helpers.mjs';

let srv, cookie, token, pairRes, pairPageRes;
before(async () => {
  srv = await startServer({ AUTH_MODE: 'password' });
  cookie = await setupPassword(srv);
  const pc = await pairCode(srv, cookie);
  pairPageRes = pc.res;
  pairRes = await srv.req('POST', '/api/pair', { json: { code: pc.code, name: 'Test phone' }, headers: { accept: 'application/json' } });
  token = pairRes.json?.token;
});
after(() => srv.stop());

const manifest = () => srv.req('GET', '/api/app/manifest', { token, headers: apkHeaders() });

test('the manifest is signed: sig verifies over "signed" with "key", keyId is sha256(SPKI), payload matches', async () => {
  const r = await manifest();
  assert.equal(r.status, 200);
  const m = r.json;
  for (const k of ['version', 'minBridge', 'files', 'signed', 'sig', 'key', 'keyId']) assert.ok(k in m, `manifest has ${k}`);
  const der = Buffer.from(m.key, 'base64');
  const pub = createPublicKey({ key: der, format: 'der', type: 'spki' });
  assert.equal(pub.asymmetricKeyDetails.namedCurve, 'prime256v1');
  assert.equal(m.keyId, createHash('sha256').update(der).digest('hex'));
  assert.match(m.keyId, /^[0-9a-f]{64}$/);
  const bytes = Buffer.from(m.signed, 'base64');
  assert.ok(verify('sha256', bytes, pub, Buffer.from(m.sig, 'base64')), 'signature verifies');
  // A changed byte must not verify.
  const bad = Buffer.from(bytes); bad[bad.length - 2] ^= 1;
  assert.equal(verify('sha256', bad, pub, Buffer.from(m.sig, 'base64')), false);
  const text = bytes.toString('utf8');
  const p = JSON.parse(text);
  assert.deepEqual(Object.keys(p), ['version', 'minBridge', 'keyId', 'files']);
  assert.equal(p.version, m.version); assert.equal(p.minBridge, m.minBridge); assert.equal(p.keyId, m.keyId);
  assert.deepEqual(p.files, m.files);
  for (const f of p.files) assert.deepEqual(Object.keys(f), ['path', 'size', 'sha256']);
  assert.ok(p.files.length > 0, 'web/dist is present, so files are listed');
  // Exactly JSON.stringify of that object (the phone may rebuild and compare).
  assert.equal(text, JSON.stringify({ version: m.version, minBridge: m.minBridge, keyId: m.keyId, files: m.files }));
  // Signed once and cached: a second request returns the identical signature.
  assert.equal((await manifest()).json.sig, m.sig);
});

test('/api/pair returns keyId; the pair page and /pair/open links carry the same k=', async () => {
  assert.equal(pairRes.status, 200);
  const { keyId } = (await manifest()).json;
  assert.equal(pairRes.json.keyId, keyId);
  for (const k of ['token', 'away', 'version']) assert.ok(k in pairRes.json, `still has ${k}`);
  // The QR is an SVG, so the link itself isn't in the HTML text: rebuild it from the page code as the QR does.
  const code = pairPageRes.text.match(/<div class="code">(\d{3}) (\d{3})<\/div>/).slice(1).join('');
  const open = await srv.req('GET', `/pair/open?u=${encodeURIComponent('http://127.0.0.1:' + srv.port)}&c=${code}`);
  assert.equal(open.status, 200);
  const href = open.text.match(/href="(intent:\/\/pair\?[^"]+)"/)[1].replace(/&amp;/g, '&');
  assert.equal(new URLSearchParams(href.slice(href.indexOf('?') + 1).split('#')[0]).get('k'), keyId);
  // A k= in the opened link is ignored: the page always gives this server's own keyId.
  const spoof = await srv.req('GET', `/pair/open?u=${encodeURIComponent('http://127.0.0.1:' + srv.port)}&c=${code}&k=${'0'.repeat(64)}`);
  assert.ok(spoof.text.includes(`k=${keyId}`) && !spoof.text.includes('0'.repeat(64)));
});

test('the pair page QR encodes the link with k=<keyId>', async () => {
  // The QR is an SVG, so render the expected link the same way and compare the drawings.
  const { keyId } = (await manifest()).json;
  const r = await srv.req('GET', '/pair', { cookie });
  const code = r.text.match(/<div class="code">(\d{3}) (\d{3})<\/div>/).slice(1).join('');
  const home = 'http://127.0.0.1:' + srv.port;
  const link = `${home}/pair/open?u=${encodeURIComponent(home)}&c=${code}&k=${keyId}`;
  const svg = await QRCode.toString(link, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
  assert.ok(r.text.includes(svg), 'the QR code is the link with k=');
  const without = await QRCode.toString(link.replace(/&k=.*/, ''), { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
  assert.ok(!r.text.includes(without));
});

// ---- pairing can't pin another server's key (v1.73 review) ----
const devCount = () => srv.query('SELECT COUNT(*) AS n FROM devices')[0].n;
const pair = body => srv.req('POST', '/api/pair', { json: body, headers: { accept: 'application/json' } });

test('/api/version and /api/pair-code include keyId', async () => {
  const { keyId } = (await manifest()).json;
  const v = await srv.req('GET', '/api/version');
  assert.equal(v.status, 200);
  assert.equal(v.json.keyId, keyId);
  for (const k of ['version', 'changelog']) assert.ok(k in v.json, `still has ${k}`);
  const pc = await srv.req('POST', '/api/pair-code', { token, headers: apkHeaders() });
  assert.equal(pc.status, 200);
  assert.equal(pc.json.keyId, keyId);
  assert.match(pc.json.code, /^\d{6}$/);
  // That code pairs with k from the same response (the home-address pairing).
  const before = devCount();
  const r = await pair({ code: pc.json.code, name: 'Home pairing', k: pc.json.keyId });
  assert.equal(r.status, 200);
  assert.equal(devCount(), before + 1);
});

test('/api/pair with a wrong k: 409, no code used, no device, not a failed try; the code still pairs', async () => {
  const { keyId } = (await manifest()).json;
  const { code } = await pairCode(srv, cookie);
  const before = devCount();
  // More than the 10 failed tries an address gets: none of these count as one.
  const wrongs = ['0'.repeat(64), keyId.slice(0, 63) + (keyId.at(-1) === 'a' ? 'b' : 'a'), keyId.slice(0, 20), '', 123, ...Array(8).fill('f'.repeat(64))];
  for (const k of wrongs) {
    const r = await pair({ code, name: 'Wrong server phone', k });
    assert.equal(r.status, 409, `k=${JSON.stringify(k)}`);
    assert.deepEqual(r.json, { error: "This pairing code is for a different server. Show a new code on the server you want, under Settings › Sync & server › Pair a phone (or /pair on that server).", keyId });
    assert.ok(!('token' in r.json));
  }
  assert.equal(devCount(), before, 'no device was created');
  assert.equal(srv.query('SELECT COUNT(*) AS n FROM pair_codes WHERE code = ?', code)[0].n, 1, 'the code is still there');
  // The same code still works (not used up, and the address isn't rate limited).
  const ok = await pair({ code, name: 'Right server phone', k: keyId.toUpperCase() });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.keyId, keyId);
  assert.ok(ok.json.token);
  assert.equal(devCount(), before + 1);
  // Pair a phone lists the phone that paired, and none from the refused tries. (Opening /pair
  // makes a new code, so it's looked at only now.)
  const page = await srv.req('GET', '/pair', { cookie });
  assert.ok(page.text.includes('Right server phone'));
  assert.ok(!page.text.includes('Wrong server phone'), 'no extra device listed');
  // ...once: it's used up now.
  assert.equal((await pair({ code, name: 'Again', k: keyId })).status, 401);
});

test('/api/pair with the right k and with no k pairs as before', async () => {
  const { keyId } = (await manifest()).json;
  for (const extra of [{ k: keyId }, {}, { k: null }]) {
    const { code } = await pairCode(srv, cookie);
    const before = devCount();
    const r = await pair({ code, name: 'Phone ' + JSON.stringify(extra), ...extra });
    assert.equal(r.status, 200, JSON.stringify(extra));
    for (const f of ['token', 'away', 'version', 'keyId']) assert.ok(f in r.json, `has ${f}`);
    assert.equal(r.json.keyId, keyId);
    assert.equal(devCount(), before + 1);
    const me = await srv.req('GET', '/api/me', { token: r.json.token, headers: apkHeaders() });
    assert.equal(me.status, 200, 'the new token works');
  }
  // A wrong code without k is still a 401, as before.
  assert.equal((await pair({ code: '000000', name: 'x' })).status, 401);
});

test('the Pair a phone page shows the screens key fingerprint of keyId', async () => {
  const { keyId } = (await manifest()).json;
  const fp = keyId.slice(0, 20).match(/.{4}/g).join(' ');
  assert.match(fp, /^[0-9a-f]{4}( [0-9a-f]{4}){4}$/);
  // The exported helper, loaded in this process on a temp DATA_DIR (never the repo's data/).
  const tmp = mkdtempSync(join(tmpdir(), 'budget-fp-'));
  const was = process.env.DATA_DIR; process.env.DATA_DIR = tmp;
  try {
    const { keyFingerprint } = await import('../pairing.js');
    assert.equal(keyFingerprint(keyId), fp);
    assert.equal(keyFingerprint(keyId.toUpperCase()), fp);
    assert.equal(keyFingerprint('0123456789abcdef0123456789'), '0123 4567 89ab cdef 0123');
  } finally { if (was === undefined) delete process.env.DATA_DIR; else process.env.DATA_DIR = was; rmSync(tmp, { recursive: true, force: true }); }
  const r = await srv.req('GET', '/pair', { cookie });
  assert.equal(r.status, 200);
  assert.ok(r.text.includes(`Screens key: <b>${fp}</b>`), 'fingerprint shown under the code');
  assert.ok(r.text.indexOf('<div class="code">') < r.text.indexOf('Screens key:'), 'under the code');
});

test('on startup the server logs one "Screens key:" line with keyFingerprint(keyId), on stdout', async () => {
  const { keyId } = (await manifest()).json;
  const fp = keyId.slice(0, 20).match(/.{4}/g).join(' ');
  const lines = srv.stdout.split('\n').filter(l => l.includes('Screens key'));
  assert.deepEqual(lines, [`Screens key: ${fp}`]);
  // The phone's 409 names the same key the owner reads in the log.
  const { code } = await pairCode(srv, cookie);
  const r = await pair({ code, name: 'Old key phone', k: '0'.repeat(64) });
  assert.equal(r.status, 409);
  assert.equal(r.json.keyId, keyId);
  assert.ok(srv.stdout.includes(`Screens key: ${r.json.keyId.slice(0, 20).match(/.{4}/g).join(' ')}`));
  // A restart on the same data prints the same line; a fresh data folder prints its new key's.
  const a = await startServer({}, { keep: true });
  const aLine = a.stdout.match(/^Screens key: .*$/gm);
  await a.stop();
  const b = await startServer({}, { dataDir: a.dataDir });
  const bLine = b.stdout.match(/^Screens key: .*$/gm);
  await b.stop();
  rmSync(a.dataDir, { recursive: true, force: true });
  assert.equal(aLine.length, 1);
  assert.match(aLine[0], /^Screens key: [0-9a-f]{4}( [0-9a-f]{4}){4}$/);
  assert.deepEqual(bLine, aLine);
  assert.notEqual(aLine[0], lines[0]);
});

test('the private key appears in no response', async () => {
  const pem = srv.query("SELECT value FROM server_settings WHERE key = 'ui_signing_key'")[0]?.value;
  assert.match(pem, /^-----BEGIN PRIVATE KEY-----/);
  const body = pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const der = Buffer.from(body, 'base64');
  const needles = [body.slice(0, 40), body.slice(-40), der.toString('hex').slice(-64), 'PRIVATE KEY', 'ui_signing_key'];
  const code = (await pairCode(srv, cookie)).code;
  const reqs = [
    ['GET', '/api/app/manifest', { token }],
    ['GET', '/pair', { cookie }],
    ['GET', `/pair/open?u=${encodeURIComponent('http://127.0.0.1:' + srv.port)}&c=${code}`, {}],
    ['POST', '/api/sync', { token, json: { since: 0, changes: {} }, headers: apkHeaders() }],
    ['GET', '/api/bootstrap', { token, headers: apkHeaders() }],
    ['GET', '/api/export', { token, headers: apkHeaders() }],
    ['POST', '/api/backup', { token, headers: apkHeaders() }],
    ['GET', '/api/backups', { token, headers: apkHeaders() }],
    ['GET', '/api/me', { token, headers: apkHeaders() }],
    ['GET', '/api/version', {}],
    ['GET', '/healthz', {}],
    ['GET', '/server-page.js', {}],
  ];
  const leaks = [];
  let checked = 0;
  for (const [method, path, opts] of reqs) {
    const r = await srv.req(method, path, opts);
    if (r.status < 400) checked++;
    const all = r.text + JSON.stringify(r.headers);
    for (const n of needles) if (all.includes(n)) leaks.push(`${method} ${path}: ${n.slice(0, 12)}...`);
  }
  // The pair response too (taken in before()).
  for (const n of needles) if (pairRes.text.includes(n)) leaks.push(`POST /api/pair: ${n.slice(0, 12)}...`);
  assert.deepEqual(leaks, []);
  assert.ok(checked >= 10, `most requests succeeded (${checked})`);
  assert.ok(!srv.log.includes(body.slice(0, 40)), 'not in the server log');
});

test('the key survives a restart on the same data dir, and a fresh data dir gets its own', async () => {
  const a = await startServer({}, { keep: true });
  const first = (await a.req('GET', '/api/app/manifest')).json;
  await a.stop();
  const t0 = Date.now();
  const b = await startServer({}, { dataDir: a.dataDir });
  const restartMs = Date.now() - t0;
  const again = (await b.req('GET', '/api/app/manifest')).json;
  await b.stop();
  rmSync(a.dataDir, { recursive: true, force: true });
  assert.equal(again.keyId, first.keyId);
  assert.equal(again.key, first.key);
  const c = await startServer();
  const other = (await c.req('GET', '/api/app/manifest')).json;
  await c.stop();
  assert.notEqual(other.keyId, first.keyId);
  assert.ok(restartMs < 5000, `restart took ${restartMs} ms`);
});

test('making the key adds almost nothing to start-up', async () => {
  const { generateKeyPairSync, createPrivateKey } = await import('node:crypto');
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < 10; i++) {
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    createPrivateKey(privateKey.export({ type: 'pkcs8', format: 'pem' }));
  }
  const ms = Number(process.hrtime.bigint() - t0) / 1e7;   // per key, in ms
  assert.ok(ms < 50, `one key takes ${ms.toFixed(2)} ms`);
});
