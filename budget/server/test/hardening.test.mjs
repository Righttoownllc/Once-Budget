// Second security review: forwarded-host rebinding, host guard in local mode and before the password
// exists, push endpoints that spell a local address in IPv6, which header names the visitor behind a
// proxy, the server-wide password cap, spender deletes, far-future dates, fixed-value columns, and
// the size of shared tap-to-pay purchases.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { createServer } from 'node:net';
import { request as httpsRequest } from 'node:https';
import { DatabaseSync } from 'node:sqlite';
import { startServer, setupPassword, login, pairCode, pairPhone, addPerson, apkHeaders } from './helpers.mjs';

const KEYS = { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' };
const T = Date.now();

describe('X-Forwarded-Host never stands in for Host (DNS rebinding through a broad TRUST_PROXY)', () => {
  for (const TRUST_PROXY of ['private', 'true']) {
    describe(`TRUST_PROXY=${TRUST_PROXY}`, () => {
      let srv;
      before(async () => { srv = await startServer({ AUTH_MODE: 'open', TRUST_PROXY, ALLOWED_HOSTS: 'budget.example.org' }); });
      after(() => srv.stop());

      test('a rebinding page that adds X-Forwarded-Host: <LAN IP> is refused, reading and writing', async () => {
        const evil = 'evil.example.com:8085';
        const r = await srv.req('GET', '/api/bootstrap', { headers: { host: evil, 'x-forwarded-host': '192.168.1.10:8085' } });
        assert.equal(r.status, 403);
        assert.equal(r.json.code, 'host_not_allowed');
        const w = await srv.req('POST', '/api/budgets', { json: { name: 'pwn' }, headers: { host: evil, origin: `http://${evil}`, 'sec-fetch-site': 'same-origin', 'x-forwarded-host': '192.168.1.10:8085' } });
        assert.equal(w.status, 403);
        assert.equal(srv.query("SELECT COUNT(*) n FROM households WHERE name = 'pwn'")[0].n, 0);
      });

      test('a known Host with an unknown forwarded host is refused too', async () => {
        const r = await srv.req('GET', '/api/bootstrap', { headers: { host: '192.168.1.10:8085', 'x-forwarded-host': 'evil.example.com' } });
        assert.equal(r.status, 403);
        assert.match(r.json.error, /ALLOWED_HOSTS=evil\.example\.com/);
      });

      test('a proxy that rewrites Host and forwards an allowed name still works', async () => {
        const r = await srv.req('GET', '/api/bootstrap', { headers: { host: 'budget:8080', 'x-forwarded-host': 'budget.example.org' } });
        assert.equal(r.status, 200);
        const lan = await srv.req('GET', '/api/bootstrap', { headers: { host: '192.168.1.10:8085' } });
        assert.equal(lan.status, 200);
      });
    });
  }
});

describe('open mode: local names and the 403 message', () => {
  let srv;
  before(async () => { srv = await startServer({ AUTH_MODE: 'open' }); });
  after(() => srv.stop());

  test('names under reserved / private-use suffixes are answered', async () => {
    for (const h of ['nas.lan', 'NAS.LAN', 'nas.lan:8085', 'pi.home.arpa', 'budget.internal', 'tower.localdomain', 'nas.home', 'box.intranet', 'srv.corp', 'nas.private', 'tower.local']) {
      const r = await srv.req('GET', '/api/me', { headers: { host: h } });
      assert.equal(r.status, 200, h);
    }
  });

  test('public names are refused, Tailscale ts.net included, and the message names the setting to add', async () => {
    for (const h of ['evil.example.com', 'nas.tail1234.ts.net', 'lan.evil.com', 'nas.lan.evil.com', 'home.arpa.evil.com']) {
      const r = await srv.req('GET', '/api/me', { headers: { host: h } });
      assert.equal(r.status, 403, h);
      assert.ok(r.json.error.includes(`ALLOWED_HOSTS=${h}`), r.json.error);
    }
    const page = await srv.req('GET', '/', { headers: { host: 'evil.example.com' } });
    assert.equal(page.status, 403);
    assert.match(page.text, /add ALLOWED_HOSTS=evil\.example\.com/);
  });
});

describe('AUTH_MODE=local is host-guarded', () => {
  let srv;
  before(async () => { srv = await startServer({ AUTH_MODE: 'local' }); });
  after(() => srv.stop());
  test('a rebinding page is refused; the LAN address works', async () => {
    assert.equal((await srv.req('GET', '/api/bootstrap', { headers: { host: 'evil.example.com' } })).status, 403);
    const w = await srv.req('POST', '/api/budgets', { json: { name: 'pwn' }, headers: { host: 'evil.example.com', origin: 'http://evil.example.com' } });
    assert.equal(w.status, 403);
    assert.equal((await srv.req('GET', '/api/bootstrap', { headers: { host: '192.168.1.10:8085' } })).status, 200);
    assert.equal((await srv.req('GET', '/api/bootstrap', { headers: apkHeaders() })).status, 200, 'the app (Host 127.0.0.1) is fine');
  });
});

describe('push endpoints that are IP addresses, in any spelling', () => {
  let srv;
  before(async () => { srv = await startServer({ AUTH_MODE: 'open' }); });
  after(() => srv.stop());
  test('are refused', async () => {
    for (const e of ['https://[::ffff:127.0.0.1]:9/x', 'https://[::ffff:7f00:1]/x', 'https://[::ffff:c0a8:101]/x', 'https://[64:ff9b::7f00:1]/x', 'https://[2002:7f00:1::]/x',
      'https://[fec0::1]/x', 'https://[fe80::1]/x', 'https://[::]/x', 'https://[::7f00:1]/x', 'https://224.0.0.1/x', 'https://255.255.255.255/x', 'https://127.1:9/x',
      'https://0x7f000001/x', 'https://8.8.8.8/x', 'https://[2606:4700::1111]/x', 'https://router.home.arpa/x', 'https://nas.localdomain/x']) {
      const r = await srv.req('POST', '/api/push/subscribe', { json: { endpoint: e, keys: KEYS } });
      assert.equal(r.status, 400, e);
      assert.equal(r.json.code, 'bad_endpoint');
    }
    assert.equal(srv.query('SELECT COUNT(*) n FROM push_subs')[0].n, 0);
  });
});

describe('push: address checks (unit)', () => {
  let mod, sec, dir;
  before(async () => {
    dir = process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'budget-unit-'));
    mod = await import('../push.js');
    sec = await import('../security.js');
  });
  after(() => rmSync(dir, { recursive: true, force: true }));

  test('isNonPublicIp: mapped, NAT64, 6to4, site-local, multicast, broadcast, reserved', () => {
    for (const ip of ['::ffff:7f00:1', '::ffff:c0a8:101', '::ffff:127.0.0.1', '64:ff9b::7f00:1', '64:ff9b::a00:1', '2002:7f00:1::', '2002:c0a8:101::1', 'fec0::1', 'fe80::1', 'fd00::1', 'ff02::1',
      '::', '::1', '::7f00:1', '224.0.0.1', '239.255.255.250', '255.255.255.255', '0.0.0.0', '0.1.2.3', '100.64.0.1', '192.0.2.1', '198.18.0.1', '240.0.0.1', '2001:db8::1', 'not an ip'])
      assert.equal(sec.isNonPublicIp(ip), true, ip);
    for (const ip of ['8.8.8.8', '142.250.72.10', '2606:4700::1111', '2a00:1450:4001::200e', '64:ff9b::808:808', '2002:808:808::1', '::ffff:8.8.8.8'])
      assert.equal(sec.isNonPublicIp(ip), false, ip);
  });

  test('the push agent drops a connection that reached a local address before anything is sent', async () => {
    let bytes = 0;
    const l = createServer(s => s.on('data', d => { bytes += d.length; }));
    await new Promise(r => l.listen(0, '127.0.0.1', r));
    try {
      const err = await new Promise(resolve => {
        const req = httpsRequest({ host: '127.0.0.1', port: l.address().port, path: '/x', method: 'POST', agent: mod.agent }, () => resolve(null));
        let first = null;
        req.on('error', e => { first ||= e; setTimeout(() => resolve(first), 100); });
        req.end('secret');
      });
      assert.ok(err, 'the request failed');
      assert.equal(bytes, 0, 'not even a TLS hello reached the local listener');
    } finally { l.close(); }
  });
});

describe('TRUST_PROXY_HEADER', () => {
  const wrong = (srv, headers) => login(srv, 'wrong password', headers);

  describe('default (x-forwarded-for): its last entry is the visitor, CF-Connecting-IP is ignored', () => {
    let srv;
    before(async () => { srv = await startServer({ AUTH_MODE: 'password', TRUST_PROXY: '127.0.0.1' }); await setupPassword(srv); });
    after(() => srv.stop());
    test('', async () => {
      for (let i = 0; i < 5; i++) assert.equal((await wrong(srv, { 'x-forwarded-for': `203.0.113.${i}, 198.51.100.1`, 'cf-connecting-ip': `192.0.2.${i}` })).status, 401);
      // A different CF-Connecting-IP (or first XFF entry) doesn't help: the last XFF entry is still 198.51.100.1.
      assert.equal((await login(srv, 'correct horse battery', { 'x-forwarded-for': '203.0.113.99, 198.51.100.1', 'cf-connecting-ip': '192.0.2.99' })).status, 429);
      assert.equal((await login(srv, 'correct horse battery', { 'x-forwarded-for': '198.51.100.2' })).status, 302);
    });
  });

  describe('cf-connecting-ip: only that header is read', () => {
    let srv;
    before(async () => { srv = await startServer({ AUTH_MODE: 'password', TRUST_PROXY: '127.0.0.1', TRUST_PROXY_HEADER: 'cf-connecting-ip' }); await setupPassword(srv); });
    after(() => srv.stop());
    test('', async () => {
      for (let i = 0; i < 5; i++) assert.equal((await wrong(srv, { 'cf-connecting-ip': '198.51.100.7', 'x-forwarded-for': `203.0.113.${i}` })).status, 401);
      assert.equal((await login(srv, 'correct horse battery', { 'cf-connecting-ip': '198.51.100.7', 'x-forwarded-for': '203.0.113.50' })).status, 429);
      assert.equal((await login(srv, 'correct horse battery', { 'cf-connecting-ip': '198.51.100.8' })).status, 302);
    });
  });
});

describe('server-wide password cap', () => {
  // Requests come from 127.0.0.x; TRUST_PROXY lets a test say they're forwarded for a public address.
  let srv;
  const pub = n => ({ 'x-forwarded-for': `198.51.100.${n}` });
  const tryPw = (password, headers = {}, localAddress = '127.0.0.1') => srv.req('POST', '/login', { form: { password }, headers, localAddress });
  // The server's clock is stopped (clockshim-qa.mjs, "=<ms>") and only moves when a test moves it, so
  // the growing delay is checked to the millisecond however slowly the machine runs.
  const clockDir = mkdtempSync(join(tmpdir(), 'budget-clock-')), clockFile = join(clockDir, 'now');
  const advance = ms => writeFileSync(clockFile, '=' + (Number(readFileSync(clockFile, 'utf8').slice(1)) + ms));
  before(async () => {
    writeFileSync(clockFile, '=' + Date.now());
    const shim = pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), 'clockshim-qa.mjs')).href;
    srv = await startServer({ AUTH_MODE: 'password', TRUST_PROXY: '127.0.0.0/8', CLOCK_FILE: clockFile, NODE_OPTIONS: `--import=${shim}` });
    await setupPassword(srv);
  });
  after(async () => { await srv.stop(); rmSync(clockDir, { recursive: true, force: true }); });

  test('wrong passwords sent all at once from one address still count (at most 5 are checked)', async () => {
    const rs = await Promise.all(Array.from({ length: 12 }, () => srv.req('POST', '/login', { form: { password: 'nope' }, localAddress: '127.0.0.20' })));
    assert.equal(rs.filter(r => r.status === 401).length, 5);
    assert.equal(rs.filter(r => r.status === 429).length, 7);
  });

  test('after 20 wrong passwords from the internet, every public address waits, for a growing delay; home addresses never do', async () => {
    // The 5 above came from a home (private) address: they don't count. 20 public ones, 5 per address.
    for (const n of [21, 22, 23, 24]) for (let i = 0; i < 5; i++) assert.equal((await tryPw('nope', pub(n))).status, 401);
    const blocked = await tryPw('correct horse battery', pub(30));
    assert.equal(blocked.status, 429, 'a fresh public address with the right password waits too');
    const home = await tryPw('correct horse battery', {}, '127.0.0.30');
    assert.equal(home.status, 302, 'the owner at home signs in at once');
    advance(999);   // 20 failures: 1 s
    assert.equal((await tryPw('correct horse battery', pub(30))).status, 429, 'still waiting 1 ms before the delay ends');
    advance(1);
    const ok = await tryPw('correct horse battery', pub(30));
    assert.equal(ok.status, 302, 'after the delay the right password works');
    assert.equal((await tryPw('nope', pub(31))).status, 401);
    assert.equal((await tryPw('nope', pub(31))).status, 429, '21 failures: the next one waits 2 s');
    // A paired phone is unaffected (no password involved).
    assert.equal((await srv.req('GET', '/healthz')).status, 200);
  });

  test('a sustained attack from the internet never locks out the owner at home', async () => {
    // The attacker never stops. Each round the clock moves past the longest delay (60 s), the attacker's
    // next guess is checked (401) and closes the gate again, and a few more of its guesses are turned
    // away (429); then the owner signs in at home in the middle of it. The clock doesn't move again
    // before the final check, so the gate is shut then. Waits are for events, not for time.
    let stop = false, attacks = 0, checked = 0;
    const attacker = (async () => { for (let n = 40; !stop; n = n < 250 ? n + 1 : 40) { if ((await tryPw('guess' + n, pub(n))).status === 401) checked++; attacks++; } })();
    const until = async (ok, what) => { for (const end = Date.now() + 60_000; !ok();) { if (Date.now() > end) throw new Error('timed out waiting for ' + what); await new Promise(r => setTimeout(r, 2)); } };
    try {
      for (let i = 0; i < 6; i++) {
        const c0 = checked;
        advance(61_000);
        await until(() => checked > c0, `attacker guess ${i + 1} to be checked`);
        const a0 = attacks;
        await until(() => attacks >= a0 + 3, 'more attacker guesses');
        assert.equal(checked, c0 + 1, 'one guess per opening of the gate');
        // A different home address each time (each has its own 5-try limit), plus a typo first.
        const at = `127.0.1.${i + 1}`;
        assert.equal((await tryPw('typo', {}, at)).status, 401, 'a home typo is checked, not held back');
        assert.equal((await tryPw('correct horse battery', {}, at)).status, 302, `owner sign-in ${i + 1} during the attack`);
      }
      assert.equal((await tryPw('correct horse battery', pub(251))).status, 429, 'the internet is still held back');
    } finally { stop = true; await attacker; }
    assert.ok(attacks > 20, `the attack kept going (${attacks} tries)`);
    assert.equal(checked, 6, 'only one guess got through each time the delay ran out');
    // The per-address limit still applies at home: 5 wrong, then refused.
    for (let i = 0; i < 5; i++) assert.equal((await tryPw('nope', {}, '127.0.2.1')).status, 401);
    assert.equal((await tryPw('correct horse battery', {}, '127.0.2.1')).status, 429);
  });

  test('forwarded addresses with a port or brackets are recognised', async () => {
    // Home addresses (no server-wide cap), all through one proxy peer. If a spelling weren't
    // recognised, the proxy's own address would be limited instead.
    const via = (xff, password = 'nope') => srv.req('POST', '/login', { form: { password }, headers: xff ? { 'x-forwarded-for': xff } : {}, localAddress: '127.0.0.99' });
    for (let i = 0; i < 5; i++) assert.equal((await via(`10.9.9.9:${1000 + i}`)).status, 401);
    assert.equal((await via('[::ffff:10.9.9.9]:443', 'correct horse battery')).status, 429, 'same visitor, other spelling');
    assert.equal((await via('10.9.9.9')).status, 429);
    for (let i = 0; i < 5; i++) assert.equal((await via('[fd00::5]:443')).status, 401);
    assert.equal((await via('fd00::5', 'correct horse battery')).status, 429, 'bracketed IPv6 with a port is that address');
    assert.equal((await via('', 'correct horse battery')).status, 302, "the proxy's own address was never limited");
  });
});

describe('rows: spender deletes, far-future dates, fixed values, shared purchases', () => {
  let srv, admin, hh, spender, actor;
  const sync = (who, changes) => srv.req('POST', '/api/sync', { ...(who.cookie ? { cookie: who.cookie } : { token: who.token }), json: { cursor: 0, changes }, headers: apkHeaders(hh) });
  const tx = (id, extra = {}) => ({ id, account_id: 'acc-1', date: '2026-11-20', payee: 'Shop', amount: -1250, cleared: 0, updated_at: T, ...extra });
  const write = (sql, ...args) => { const d = new DatabaseSync(join(srv.dataDir, 'budget.db')); try { d.prepare(sql).run(...args); } finally { d.close(); } };

  before(async () => {
    srv = await startServer({ AUTH_MODE: 'password' });
    admin = { cookie: await setupPassword(srv) };
    hh = (await srv.req('GET', '/api/budgets', { cookie: admin.cookie })).json.main;
    assert.equal((await sync(admin, { accounts: [{ id: 'acc-1', name: 'Checking', type: 'checking', updated_at: T }] })).json.applied.accounts, 1);
    const sid = await addPerson(srv, admin.cookie, 'Sam', hh, 'spender');
    spender = { token: await pairPhone(srv, (await pairCode(srv, admin.cookie, sid)).code) };
    actor = 'person:' + sid;
  });
  after(() => srv.stop());

  test('a spender deleting their purchase changes nothing else on it', async () => {
    assert.equal((await sync(spender, { transactions: [tx('t-del')] })).json.applied.transactions, 1);
    const r = await sync(spender, { transactions: [{ id: 't-del', deleted: 1, amount: 9999999, transfer_id: 'xfer', payee: 'Changed', created_by: 'someone@else.com', updated_at: T + 1 }] });
    assert.equal(r.json.applied.transactions, 1);
    const row = srv.query("SELECT amount, transfer_id, payee, created_by, deleted FROM transactions WHERE id = 't-del'")[0];
    assert.deepEqual({ ...row }, { amount: -1250, transfer_id: null, payee: 'Shop', created_by: actor, deleted: 1 });
    // Brought back, it's still a purchase (and theirs)
    const u = await sync(spender, { transactions: [{ id: 't-del', deleted: 0, updated_at: T + 2 }] });
    assert.equal(u.json.applied.transactions, 1);
    assert.equal(srv.query("SELECT amount FROM transactions WHERE id = 't-del'")[0].amount, -1250);
    // REST: the same
    const p = await srv.req('PUT', '/api/transactions/t-del', { token: spender.token, headers: apkHeaders(hh), json: { deleted: 1, amount: 50000, payee: 'X' } });
    assert.equal(p.status, 200, p.text);
    assert.deepEqual({ ...srv.query("SELECT amount, payee, deleted FROM transactions WHERE id = 't-del'")[0] }, { amount: -1250, payee: 'Shop', deleted: 1 });
  });

  test('a spender cannot create a transfer or income that arrives already deleted', async () => {
    const r = await sync(spender, { transactions: [tx('t-new-del', { amount: 50000, deleted: 1 })] });
    assert.deepEqual(r.json.refused.transactions, ['t-new-del']);
  });

  test('a far-future updated_at is clamped, and the admin can still delete the row', async () => {
    const r = await sync(spender, { transactions: [tx('t-future', { updated_at: Number.MAX_SAFE_INTEGER })] });
    assert.equal(r.json.applied.transactions, 1);
    const at = srv.query("SELECT updated_at FROM transactions WHERE id = 't-future'")[0].updated_at;
    assert.ok(at <= Date.now() + 5 * 60_000 + 1000, `clamped: ${at}`);
    const d = await srv.req('DELETE', '/api/transactions/t-future', { cookie: admin.cookie, headers: { 'x-budget': hh } });
    assert.equal(d.status, 200, d.text);
    assert.equal(srv.query("SELECT deleted FROM transactions WHERE id = 't-future'")[0].deleted, 1);
  });

  test('a row an older version left dated far in the future can be changed again (REST and sync)', async () => {
    assert.equal((await sync(admin, { transactions: [tx('t-stuck')] })).json.applied.transactions, 1);
    write("UPDATE transactions SET updated_at = ? WHERE id = 't-stuck'", Number.MAX_SAFE_INTEGER);
    const p = await srv.req('PUT', '/api/transactions/t-stuck', { cookie: admin.cookie, headers: { 'x-budget': hh }, json: tx('t-stuck', { payee: 'Fixed' }) });
    assert.equal(p.status, 200, p.text);
    assert.equal(srv.query("SELECT payee FROM transactions WHERE id = 't-stuck'")[0].payee, 'Fixed');
    const s = await sync(admin, { transactions: [{ id: 't-stuck', deleted: 1, updated_at: Date.now() }] });
    assert.equal(s.json.applied.transactions, 1);
    const row = srv.query("SELECT deleted, updated_at FROM transactions WHERE id = 't-stuck'")[0];
    assert.equal(row.deleted, 1);
    assert.equal(row.updated_at, Number.MAX_SAFE_INTEGER, 'keeps the date devices already hold, so they take the change');
  });

  test('accounts.type and scheduled.frequency take only their values (case and spaces forgiven)', async () => {
    const r = await sync(admin, {
      accounts: [{ id: 'acc-x', name: 'X', type: 'investment', updated_at: T }, { id: 'acc-y', name: 'Y', type: ' Savings ', updated_at: T }],
      scheduled: [{ id: 's-x', payee: 'Rent', amount: -1000, account_id: 'acc-1', next_date: '2026-12-01', frequency: 'daily', updated_at: T },
        { id: 's-y', payee: 'Pay', amount: 1000, account_id: 'acc-1', next_date: '2026-12-01', frequency: 'yearly', updated_at: T }],
    });
    assert.deepEqual(r.json.refused.accounts, ['acc-x']);
    assert.match(r.json.invalid.accounts[0].error, /type must be one of checking, savings, cash, credit, loan/);
    assert.deepEqual(r.json.refused.scheduled, ['s-x']);
    assert.match(r.json.invalid.scheduled[0].error, /frequency must be one of weekly, biweekly, monthly, yearly/);
    assert.equal(srv.query("SELECT type FROM accounts WHERE id = 'acc-y'")[0].type, 'savings');
    const rest = await srv.req('POST', '/api/accounts', { cookie: admin.cookie, headers: { 'x-budget': hh }, json: { name: 'Z', type: 'bogus' } });
    assert.equal(rest.status, 400);
    assert.equal(rest.json.code, 'invalid_row');
  });

  test('a row that already holds another value may keep it (sent back unchanged)', async () => {
    write("INSERT INTO accounts (id, household_id, name, type, updated_at) VALUES ('acc-old', ?, 'Old', 'tracking', ?)", hh, T);
    const r = await sync(admin, { accounts: [{ id: 'acc-old', name: 'Old renamed', type: 'tracking', updated_at: T + 1 }] });
    assert.equal(r.json.applied.accounts, 1, JSON.stringify(r.json.invalid));
    assert.equal(srv.query("SELECT name FROM accounts WHERE id = 'acc-old'")[0].name, 'Old renamed');
  });

  test('a spender\'s shared purchases: 16 KB each at most', async () => {
    const cap = (id, extra = '') => ({ id: 'capture:' + id, value: JSON.stringify({ id, amount: 500, merchant: 'Cafe', by: actor, pad: extra }), updated_at: T });
    const r = await sync(spender, { household_prefs: [cap('small'), cap('big', 'x'.repeat(17 * 1024))] });
    assert.equal(r.json.applied.household_prefs, 1);
    assert.deepEqual(r.json.refused.household_prefs, ['capture:big']);
    const rest = await srv.req('POST', '/api/household_prefs', { token: spender.token, headers: apkHeaders(hh), json: cap('big2', 'x'.repeat(900_000)) });
    assert.equal(rest.status, 403);
  });

  test('a spender has at most 500 shared purchases waiting', async () => {
    const rows = Array.from({ length: 500 }, (_, i) => ({ id: 'capture:n' + i, value: JSON.stringify({ id: 'n' + i, amount: 1, by: actor }), updated_at: T }));
    const r = await sync(spender, { household_prefs: rows });
    assert.equal(r.json.applied.household_prefs, 499, 'one was already waiting');
    assert.deepEqual(r.json.refused.household_prefs, ['capture:n499']);
    // Clearing one makes room again, and the owner isn't limited.
    assert.equal((await sync(spender, { household_prefs: [{ id: 'capture:n0', deleted: 1, updated_at: T + 1 }] })).json.applied.household_prefs, 1);
    assert.equal((await sync(spender, { household_prefs: [rows[499]] })).json.applied.household_prefs, 1);
    assert.equal((await sync(admin, { household_prefs: [{ id: 'capture:owner', value: JSON.stringify({ id: 'owner', by: 'x' }), updated_at: T }] })).json.applied.household_prefs, 1);
  });
});
