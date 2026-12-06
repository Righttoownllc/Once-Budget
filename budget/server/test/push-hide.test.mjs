// Browser push reminders respect Hide balances: the optional hideAmounts flag on /api/push/subscribe,
// kept inside push_subs.sub, and remindDue's masked lines. Also the TRUST_PROXY=true startup warning.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer, setupPassword, pairCode, pairPhone, addPerson, apkHeaders } from './helpers.mjs';

const KEYS = { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' };

describe('POST /api/push/subscribe hideAmounts', () => {
  let srv, cookie, other;
  before(async () => {
    srv = await startServer({ AUTH_MODE: 'password' });
    cookie = await setupPassword(srv);
    // Someone in a different budget, to check one household can't change another's subscription.
    other = await pairPhone(srv, (await pairCode(srv, cookie, await addPerson(srv, cookie, 'Robin', 'new', 'owner'))).code);
  });
  after(() => srv.stop());
  const sub = (endpoint, extra = {}, auth = { cookie }) => srv.req('POST', '/api/push/subscribe', { ...auth, json: { endpoint, expirationTime: null, keys: KEYS, ...extra } });
  const stored = endpoint => srv.query('SELECT household_id, sub FROM push_subs').map(r => ({ hh: r.household_id, ...JSON.parse(r.sub) })).filter(s => s.endpoint === endpoint);
  const flagOf = endpoint => { const s = stored(endpoint); assert.equal(s.length, 1, endpoint); return s[0].hideAmounts === true; };

  test('an old-client body (no field) works as before and stores no flag', async () => {
    const r = await sub('https://push.example.com/send/old');
    assert.equal(r.status, 200);
    assert.deepEqual(Object.keys(r.json), ['id']);
    assert.deepEqual(Object.keys(stored('https://push.example.com/send/old')[0]).sort(), ['endpoint', 'expirationTime', 'hh', 'keys']);
  });

  test('a new subscription stores hideAmounts only when it is exactly true', async () => {
    assert.equal((await sub('https://push.example.com/send/t', { hideAmounts: true })).status, 200);
    assert.equal(flagOf('https://push.example.com/send/t'), true);
    assert.equal((await sub('https://push.example.com/send/f', { hideAmounts: false })).status, 200);
    assert.equal(flagOf('https://push.example.com/send/f'), false);
    for (const [i, v] of ['true', 1, 'yes', null, {}].entries()) {
      const e = `https://push.example.com/send/odd${i}`;
      assert.equal((await sub(e, { hideAmounts: v })).status, 200, String(v));
      assert.equal(flagOf(e), false, JSON.stringify(v));
    }
  });

  test('re-subscribing toggles the flag, keeps the id, and adds no second row', async () => {
    const e = 'https://push.example.com/send/toggle';
    const { id } = (await sub(e)).json;
    assert.equal(flagOf(e), false);
    let r = await sub(e, { hideAmounts: true });
    assert.deepEqual(r.json, { id });
    assert.equal(flagOf(e), true);
    r = await sub(e, { hideAmounts: false });
    assert.deepEqual(r.json, { id });
    assert.equal(flagOf(e), false);
  });

  test('re-subscribing without the field (or with a non-boolean) leaves the stored flag alone', async () => {
    const e = 'https://push.example.com/send/keep';
    await sub(e, { hideAmounts: true });
    await sub(e);
    assert.equal(flagOf(e), true);
    await sub(e, { hideAmounts: 'false' });
    assert.equal(flagOf(e), true);
    await sub(e, { hideAmounts: false });
    await sub(e);
    assert.equal(flagOf(e), false);
  });

  test('another household subscribing the same endpoint gets its own row and does not change this one', async () => {
    const e = 'https://push.example.com/send/shared';
    await sub(e, { hideAmounts: true });
    const r = await sub(e, { hideAmounts: false }, { token: other, headers: apkHeaders() });
    assert.equal(r.status, 200);
    const main = (await srv.req('GET', '/api/budgets', { cookie })).json.main;
    const rows = stored(e);
    assert.equal(rows.length, 2);
    assert.equal(rows.find(x => x.hh === main).hideAmounts, true, 'the first household keeps its flag');
    assert.equal(rows.find(x => x.hh !== main).hideAmounts, undefined);
  });

  test('updateOnly with no row for this endpoint inserts nothing and returns { id: null }', async () => {
    const e = 'https://push.example.com/send/uo-none';
    const before = srv.query('SELECT COUNT(*) AS n FROM push_subs')[0].n;
    const r = await sub(e, { updateOnly: true, hideAmounts: true });
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, { id: null });
    assert.equal(stored(e).length, 0);
    assert.equal(srv.query('SELECT COUNT(*) AS n FROM push_subs')[0].n, before);
  });

  test('updateOnly with an existing row updates the flag, keeps the id, and stores no updateOnly field', async () => {
    const e = 'https://push.example.com/send/uo-row';
    const { id } = (await sub(e)).json;
    let r = await sub(e, { updateOnly: true, hideAmounts: true });
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, { id });
    assert.equal(flagOf(e), true);
    r = await sub(e, { updateOnly: true });
    assert.deepEqual(r.json, { id });
    assert.equal(flagOf(e), true, 'absent hideAmounts leaves the flag');
    r = await sub(e, { updateOnly: true, hideAmounts: false });
    assert.deepEqual(r.json, { id });
    assert.equal(flagOf(e), false);
    assert.equal(stored(e).length, 1);
    assert.equal('updateOnly' in stored(e)[0], false);
  });

  test('updateOnly from another household creates no row there and leaves the first household alone', async () => {
    const e = 'https://push.example.com/send/uo-shared';
    const { id } = (await sub(e, { hideAmounts: true })).json;
    const r = await sub(e, { updateOnly: true, hideAmounts: false }, { token: other, headers: apkHeaders() });
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, { id: null });
    const main = (await srv.req('GET', '/api/budgets', { cookie })).json.main;
    const rows = stored(e);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].hh, main);
    assert.equal(rows[0].hideAmounts, true);
    assert.equal(srv.query('SELECT id FROM push_subs WHERE household_id = ?', main).some(x => x.id === id), true);
  });

  test('updateOnly values other than true behave as a normal subscribe', async () => {
    for (const [i, v] of [false, 'true', 1, null, {}].entries()) {
      const e = `https://push.example.com/send/uo-odd${i}`;
      const r = await sub(e, { updateOnly: v, hideAmounts: true });
      assert.equal(r.status, 200, JSON.stringify(v));
      assert.equal(typeof r.json.id, 'string', JSON.stringify(v));
      assert.equal(flagOf(e), true, JSON.stringify(v));
      assert.equal('updateOnly' in stored(e)[0], false);
    }
  });

  test('updateOnly keeps the same validation errors', async () => {
    const r = await sub('http://push.example.com/uo', { updateOnly: true });
    assert.equal(r.status, 400);
    assert.equal(r.json.code, 'bad_endpoint');
    assert.equal(r.json.error, 'Push endpoints must use https.');
    const k = await srv.req('POST', '/api/push/subscribe', { cookie, json: { endpoint: 'https://push.example.com/uo-nokeys', updateOnly: true } });
    assert.equal(k.status, 400);
    assert.equal(k.json.error, 'The push subscription has no keys.');
  });

  test('validation errors are unchanged', async () => {
    const r = await sub('http://push.example.com/x', { hideAmounts: true });
    assert.equal(r.status, 400);
    assert.equal(r.json.code, 'bad_endpoint');
    assert.equal(r.json.error, 'Push endpoints must use https.');
    const k = await srv.req('POST', '/api/push/subscribe', { cookie, json: { endpoint: 'https://push.example.com/nokeys', hideAmounts: true } });
    assert.equal(k.status, 400);
    assert.equal(k.json.error, 'The push subscription has no keys.');
  });

  test('unauthenticated requests are refused', async () => {
    const r = await srv.req('POST', '/api/push/subscribe', { headers: { accept: 'application/json' }, json: { endpoint: 'https://push.example.com/anon', keys: KEYS, hideAmounts: true } });
    assert.equal(r.status, 401);
    assert.equal(stored('https://push.example.com/anon').length, 0);
  });
});

describe('remindDue masks amounts for hideAmounts subscriptions', () => {
  let push, db, webpush, dir;
  const sent = [];
  before(async () => {
    dir = mkdtempSync(join(tmpdir(), 'budget-unit-'));
    process.env.DATA_DIR = dir;
    ({ db } = await import('../db.js'));
    push = await import('../push.js');
    webpush = (await import('web-push')).default;
    webpush.sendNotification = async (sub, payload, opts) => { sent.push({ sub, payload: JSON.parse(payload), opts }); return { statusCode: 201 }; };
  });
  after(() => { try { db.close(); } catch {} rmSync(dir, { recursive: true, force: true }); });

  const addSched = (hh, payee, amount, transferTo = null) => db.prepare('INSERT INTO scheduled (id, household_id, account_id, transfer_to, payee, amount, next_date, auto, updated_at) VALUES (?,?,?,?,?,?,?,0,0)')
    .run(`${hh}-${payee}-${amount}`, hh, 'acct-1', transferTo, payee, amount, '2026-03-01');

  test('flagged browsers get "$••••" lines; others get amounts; payload object has only the subscription fields', async () => {
    const hh = 'hh-test-1';
    addSched(hh, 'Riverside Power', -12345);
    addSched(hh, 'Maple Water', -4200);
    addSched(hh, 'Savings move', -50000, 'acct-2');
    assert.ok(!push.subscribe(hh, 'a@example.com', { endpoint: 'https://push.example.com/plain', expirationTime: null, keys: KEYS }).error);
    assert.ok(!push.subscribe(hh, 'a@example.com', { endpoint: 'https://push.example.com/hidden', expirationTime: null, keys: KEYS, hideAmounts: true }).error);
    sent.length = 0;
    assert.equal(await push.remindDue('2026-03-01'), 2);
    const by = Object.fromEntries(sent.map(s => [s.sub.endpoint, s]));
    for (const s of sent) assert.deepEqual(Object.keys(s.sub).sort(), ['endpoint', 'expirationTime', 'keys'], 'no extra fields reach web-push');
    assert.deepEqual(by['https://push.example.com/plain'].payload, { title: '3 bills due today', body: 'Riverside Power -$123.45\nMaple Water -$42.00\nTransfer -$500.00', url: '/#/budget', tag: 'due-2026-03-01' });
    assert.deepEqual(by['https://push.example.com/hidden'].payload, { title: '3 bills due today', body: 'Riverside Power $••••\nMaple Water $••••\nTransfer $••••', url: '/#/budget', tag: 'due-2026-03-01' });
  });

  test('the "…and N more" line and the single-bill title are unchanged when masked', async () => {
    const hh = 'hh-test-2';
    for (const [i, p] of ['Alpha Gym', 'Beta Phone', 'Gamma Net', 'Delta Rent', 'Echo Cloud', 'Foxtrot Mag'].entries()) addSched(hh, p, -(i + 1) * 100);
    push.subscribe(hh, 'b@example.com', { endpoint: 'https://push.example.com/many', keys: KEYS, hideAmounts: true });
    const hh3 = 'hh-test-3';
    addSched(hh3, 'Solo Insurance', -999);
    push.subscribe(hh3, 'c@example.com', { endpoint: 'https://push.example.com/one', keys: KEYS, hideAmounts: true });
    sent.length = 0;
    await push.remindDue('2026-03-01');
    const by = Object.fromEntries(sent.map(s => [s.sub.endpoint, s.payload]));
    assert.equal(by['https://push.example.com/many'].title, '6 bills due today');
    assert.equal(by['https://push.example.com/many'].body, 'Alpha Gym $••••\nBeta Phone $••••\nGamma Net $••••\nDelta Rent $••••\n…and 2 more');
    assert.equal(by['https://push.example.com/one'].title, 'Bill due today');
    assert.equal(by['https://push.example.com/one'].body, 'Solo Insurance $••••');
  });

  test('sendToHousehold with a plain payload (the test push) is unchanged for flagged browsers', async () => {
    sent.length = 0;
    const payload = { title: 'Budget reminders are on', body: 'x', url: '/#/budget', tag: 'test' };
    assert.equal(await push.sendToHousehold('hh-test-3', payload), 1);
    assert.deepEqual(sent[0].payload, payload);
    assert.deepEqual(Object.keys(sent[0].sub).sort(), ['endpoint', 'expirationTime', 'keys']);
  });
});

describe('TRUST_PROXY startup warning', () => {
  test('trust-all warns once at startup; a listed proxy does not', async () => {
    const all = await startServer({ AUTH_MODE: 'password', TRUST_PROXY: 'true' });
    const list = await startServer({ AUTH_MODE: 'password', TRUST_PROXY: '172.17.0.1' });
    try {
      assert.equal(all.log.split('[proxy] TRUST_PROXY=true').length - 1, 1, all.log);
      assert.match(all.log, /isn't published directly/);
      assert.doesNotMatch(list.log, /\[proxy\] TRUST_PROXY=/);
    } finally { await all.stop(); await list.stop(); }
  });
});
