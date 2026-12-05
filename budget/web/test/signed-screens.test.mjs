// Signed screens (v1.73.0, bridge 13): the web side of pairing and the screens key.
// - A pairing link's k (the server's screens-key fingerprint) goes to server.pair; a typed code sends none.
// - Apps older than bridge 13 never get k, and are never asked for ui.info.
// - screensKeyState reads ui.info.keyState; screensKeyInfo also keyId / seenKeyId.
// - pairHomeServer sends the pair-code keyId as k; trusting a new key sends exactly seenKeyId.
// - Follow-up: trusting on a code-paired budget means pairing again; seenVia "http" changes the wording;
//   server.pair's otherServers and ui.update's confirmNewServer are explained / asked about first;
//   a pairing link warns when its home OR away address is new; addresses compare like the app's.
// Run from budget/web:  node --test test/
//
// platform.js reads window.BudgetNative when it loads, so each case imports a fresh copy of it with a
// fake bridge that records calls and answers them through window.__nativeResolve, like the app does.
import { test } from 'node:test';
import assert from 'node:assert/strict';

let n = 0;
async function withBridge(version, answer = () => ({ ok: true })) {
  const calls = [];
  globalThis.window = {
    BudgetNative: {
      bridgeVersion: () => String(version),
      getMode: () => 'server',
      call: (id, method, json) => {
        const args = JSON.parse(json);
        calls.push({ method, args });
        queueMicrotask(() => window.__nativeResolve(id, true, JSON.stringify(answer(method, args))));
      },
    },
  };
  const p = await import('../src/platform.js?bridge' + version + '-' + ++n);
  return { p, calls };
}

test('pairArgs: k only when the link carried one', async () => {
  const { p } = await withBridge(13);
  assert.deepEqual(p.pairArgs('http://h:8085', '123456', 'https://a', 'ab12cd'), { url: 'http://h:8085', code: '123456', away: 'https://a', k: 'ab12cd' });
  assert.deepEqual(p.pairArgs('http://h:8085', '123456'), { url: 'http://h:8085', code: '123456', away: '' });
  assert.deepEqual(p.pairArgs('http://h:8085', '123456', '', ''), { url: 'http://h:8085', code: '123456', away: '' });
  assert.ok(!('k' in p.pairArgs('u', '123456', 'a', undefined)));
});

test('bridge 13: pairServer passes a link\'s k to server.pair; a typed code sends none', async () => {
  const { p, calls } = await withBridge(13, () => ({ home: 'http://h:8085', away: '' }));
  await p.pairServer('http://h:8085', '123456', '', 'ab12cd');
  await p.pairServer('http://h:8085', '654321');
  assert.deepEqual(calls.map(c => c.method), ['server.pair', 'server.pair']);
  assert.equal(calls[0].args.k, 'ab12cd');
  assert.ok(!('k' in calls[1].args));
});

test('bridge 12: no k, and no ui.info (older apps see nothing new)', async () => {
  const { p, calls } = await withBridge(12, () => ({ home: 'h', away: '' }));
  assert.equal(p.hasSignedScreens(), false);
  await p.pairServer('http://h:8085', '123456', '', 'ab12cd');
  assert.ok(!('k' in calls[0].args));
  assert.equal(await p.screensKeyState(), null);
  assert.deepEqual(calls.map(c => c.method), ['server.pair']);
});

test('bridge 13: screensKeyState reads ui.info.keyState', async () => {
  for (const ks of ['pinned', 'unpinned', 'mismatch', 'unsigned']) {
    const { p, calls } = await withBridge(13, m => (m === 'ui.info' ? { current: '1.73.0', bundled: '1.73.0', keyState: ks } : null));
    assert.equal(p.hasSignedScreens(), true);
    assert.equal(await p.screensKeyState(), ks);
    assert.equal(calls[0].method, 'ui.info');
  }
});

test('bridge 13: trustNewScreensKey passes the password-mode refusal through', async () => {
  const msg = "Pair this phone again from your server's Pair a phone page.";
  const { p, calls } = await withBridge(13, () => ({ ok: false, message: msg }));
  assert.deepEqual(await p.trustNewScreensKey('cd'.repeat(32)), { ok: false, message: msg });
  assert.deepEqual(calls[0], { method: 'ui.trustNewKey', args: { keyId: 'cd'.repeat(32) } });
});

test('browser: no bridge, no screens key state', async () => {
  globalThis.window = {};
  const p = await import('../src/platform.js?browser-' + ++n);
  assert.equal(p.hasSignedScreens(), false);
  assert.equal(await p.screensKeyState(), null);
});

// ---- follow-up: fingerprints, pairing the home address, trusting a new key, moving a budget -------
const KEY = 'ab12cd34ef560789abcd' + '0'.repeat(44);   // 64 hex, like the server's keyId
const KEY2 = 'ffee' + '1'.repeat(60);

test('keyFingerprint: first 20 hex, lowercase, groups of 4; nothing for a non-key', async () => {
  const { p } = await withBridge(13);
  assert.equal(p.keyFingerprint(KEY), 'ab12 cd34 ef56 0789 abcd');
  assert.equal(p.keyFingerprint(KEY.toUpperCase()), 'ab12 cd34 ef56 0789 abcd');
  assert.equal(p.keyFingerprint(' ' + KEY + ' '), 'ab12 cd34 ef56 0789 abcd');
  assert.equal(p.keyFingerprint('ab12cd34ef560789abcd'), 'ab12 cd34 ef56 0789 abcd');   // exactly 20 is enough
  for (const bad of [null, undefined, '', 'ab12', 'xyz' + KEY, 42, {}]) assert.equal(p.keyFingerprint(bad), '', String(bad));
});

// The bridge answers "http" like the shell: {status, body, contentType}.
const pairCode = j => (m, a) => (m === 'http'
  ? (assert.equal(a.path, '/api/pair-code'), assert.equal(a.method, 'POST'), { status: 200, body: JSON.stringify(j), contentType: 'application/json' })
  : { home: 'http://h:8085', away: 'https://a' });

test('bridge 13: pairHomeServer passes the pair-code keyId to server.pair as k', async () => {
  const { p, calls } = await withBridge(13, pairCode({ code: '123456', keyId: KEY }));
  assert.deepEqual(await p.pairHomeServer('http://h:8085', 'https://a'), { home: 'http://h:8085', away: 'https://a' });
  assert.deepEqual(calls.map(c => c.method), ['http', 'server.pair']);
  assert.deepEqual(calls[1].args, { url: 'http://h:8085', code: '123456', away: 'https://a', k: KEY });
});

test('bridge 12: pairHomeServer pairs as before, without k', async () => {
  const { p, calls } = await withBridge(12, pairCode({ code: '123456', keyId: KEY }));
  await p.pairHomeServer('http://h:8085', 'https://a');
  assert.deepEqual(calls[1].args, { url: 'http://h:8085', code: '123456', away: 'https://a' });
});

test('pairHomeServer: an older server (no keyId) sends no k; no code means no pairing', async () => {
  const { p, calls } = await withBridge(13, pairCode({ code: '123456' }));
  await p.pairHomeServer('http://h:8085', '');
  assert.ok(!('k' in calls[1].args));
  const b = await withBridge(13, pairCode({}));
  assert.equal(await b.p.pairHomeServer('http://h:8085', ''), null);
  assert.deepEqual(b.calls.map(c => c.method), ['http']);
});

test('bridge 13: screensKeyInfo reads keyId and seenKeyId', async () => {
  const { p } = await withBridge(13, () => ({ current: '1.73.0', keyState: 'mismatch', keyId: KEY, seenKeyId: KEY2.toUpperCase() }));
  assert.deepEqual(await p.screensKeyInfo(), { keyState: 'mismatch', keyId: KEY, seenKeyId: KEY2, seenVia: null });
  const old = await withBridge(13, () => ({ current: '1.73.0', keyState: 'pinned' }));   // app without the new fields
  assert.deepEqual(await old.p.screensKeyInfo(), { keyState: 'pinned', keyId: null, seenKeyId: null, seenVia: null });
  for (const v of ['http', 'https']) {
    const b = await withBridge(13, () => ({ keyState: 'mismatch', keyId: KEY, seenKeyId: KEY2, seenVia: v }));
    assert.equal((await b.p.screensKeyInfo()).seenVia, v);
  }
  const odd = await withBridge(13, () => ({ keyState: 'mismatch', keyId: KEY, seenKeyId: KEY2, seenVia: 'ftp' }));
  assert.equal((await odd.p.screensKeyInfo()).seenVia, null);
  const b12 = await withBridge(12);
  assert.equal(await b12.p.screensKeyInfo(), null);
  assert.equal(b12.calls.length, 0);
});

test('trust flow: offered only for a mismatch with a seenKeyId, and sends exactly that key', async () => {
  const { p, calls } = await withBridge(13, () => ({ ok: true }));
  assert.equal(p.canTrustNewKey({ keyState: 'mismatch', keyId: KEY, seenKeyId: KEY2 }), true);
  assert.equal(p.canTrustNewKey({ keyState: 'mismatch', keyId: KEY, seenKeyId: null }), false);
  assert.equal(p.canTrustNewKey({ keyState: 'mismatch', keyId: KEY }), false);
  assert.equal(p.canTrustNewKey({ keyState: 'pinned', keyId: KEY, seenKeyId: KEY2 }), false);
  assert.equal(p.canTrustNewKey(null), false);
  assert.deepEqual(await p.trustNewScreensKey(KEY2), { ok: true });
  assert.deepEqual(calls, [{ method: 'ui.trustNewKey', args: { keyId: KEY2 } }]);
  // Without a key the app isn't asked at all (it would have nothing to check against).
  const r = await p.trustNewScreensKey(undefined);
  assert.equal(r.ok, false);
  assert.ok(r.message);
  assert.equal(calls.length, 1);
});

test('trustKeyMessage shows both fingerprints and where to check', async () => {
  const { p } = await withBridge(13);
  const m = p.trustKeyMessage(KEY, KEY2);
  assert.match(m, /Key this budget trusts: ab12 cd34 ef56 0789 abcd\n/);
  assert.match(m, /Key your server sent now: ffee 1111 1111 1111 1111\n/);
  assert.match(m, /Compare it with the key on your server's https \(away\) address in a browser \(Settings › Sync & server or Pair a phone\)/);
  assert.match(m, /or in the server's log \("Screens key: …"\)/);
  assert.match(m, /Only continue if it shows the new key\.$/);
  assert.doesNotMatch(m, /plain http/);
  assert.equal(p.trustKeyMessage(KEY, KEY2, 'https'), m);
});

test('trustKeyMessage: a key that came over plain http says to check it on https or in the log', async () => {
  const { p } = await withBridge(13);
  const m = p.trustKeyMessage(KEY, KEY2, 'http');
  assert.ok(m.startsWith(p.trustKeyMessage(KEY, KEY2)));   // both fingerprints and the check stay
  assert.ok(m.endsWith('\n\nThis new key reached the phone over plain http on your network, so check it on your https address or in the server log, not over http.'));
});

test('movePairWarning: only for a budget with saved addresses and a link to neither of them', async () => {
  const { p } = await withBridge(13);
  const cur = { linked: true, home: '192.168.1.10:8085', away: 'https://budget.example.com' };
  assert.equal(p.movePairWarning(cur, 'http://192.168.1.10:8085'), null);   // same server, scheme added by the app
  assert.equal(p.movePairWarning(cur, 'http://192.168.1.10:8085/'), null);
  assert.equal(p.movePairWarning(cur, 'https://BUDGET.example.com'), null);
  assert.equal(p.movePairWarning(cur, 'https://budget.example.com:443'), null);
  assert.equal(p.movePairWarning({ linked: false, home: '', away: '' }, 'http://10.0.0.9:8085'), null);   // offline, no server saved
  assert.equal(p.movePairWarning({ linked: true, home: '', away: '' }, 'http://10.0.0.9:8085'), null);
  assert.equal(p.movePairWarning(cur, 'http://10.0.0.9:8085'),
    'This budget is linked to 192.168.1.10:8085 · https://budget.example.com. This link is for a different server (http://10.0.0.9:8085). Only continue if you meant to move this budget.');
  assert.ok(p.movePairWarning(cur, 'http://192.168.1.10:9999'));   // another port is another server
  assert.ok(p.movePairWarning(cur, 'https://192.168.1.10:8085'));   // another scheme too
});

// ---- follow-up 2: pair again after trusting, http-delivered keys, other servers, new-server updates --
const fakeUi = (answers = []) => {
  const log = [];
  return {
    log,
    ask: async (msg, opts) => { log.push(['ask', msg, opts]); return answers.shift() ?? false; },
    tell: async (msg, opts) => { log.push(['tell', msg, opts]); },
    update: async () => { log.push(['update']); },
    pairAgain: () => { log.push(['pairAgain']); },
  };
};
const MISMATCH = { keyState: 'mismatch', keyId: KEY, seenKeyId: KEY2, seenVia: null };

test('trust flow, budget paired with a code: {ok, pairAgain} says pair again and opens the pairing form, no update', async () => {
  const { p, calls } = await withBridge(13, () => ({ ok: true, pairAgain: true }));
  const ui = fakeUi([true]);
  assert.equal(await p.trustNewKeyFlow(MISMATCH, ui), 'pairAgain');
  assert.deepEqual(calls, [{ method: 'ui.trustNewKey', args: { keyId: KEY2 } }]);
  assert.deepEqual(ui.log.map(l => l[0]), ['ask', 'tell', 'pairAgain']);
  assert.equal(ui.log[0][2].safe, true);   // Cancel is the default answer
  assert.equal(ui.log[1][1], "Key approved. Now pair this phone again: in your server's browser page open Settings › Sync & server › Pair a phone, then scan the code or type it here.");
  assert.equal(ui.log[1][1], p.PAIR_AGAIN_MESSAGE);
});

test('trust flow, open/Cloudflare budget: {ok} installs the screens; Cancel sends nothing; a refusal is shown', async () => {
  const ok = await withBridge(13, () => ({ ok: true }));
  const ui = fakeUi([true]);
  assert.equal(await ok.p.trustNewKeyFlow(MISMATCH, ui), 'trusted');
  assert.deepEqual(ui.log.map(l => l[0]), ['ask', 'update']);
  const no = await withBridge(13, () => ({ ok: true }));
  const ui2 = fakeUi([false]);
  assert.equal(await no.p.trustNewKeyFlow(MISMATCH, ui2), 'cancelled');
  assert.equal(no.calls.length, 0);
  const bad = await withBridge(13, () => ({ ok: false, message: 'Nope.' }));
  const ui3 = fakeUi([true]);
  assert.equal(await bad.p.trustNewKeyFlow(MISMATCH, ui3), 'refused');
  assert.deepEqual(ui3.log.map(l => [l[0], l[1]]).slice(1), [['tell', 'Nope.']]);
  const none = await withBridge(13);
  assert.equal(await none.p.trustNewKeyFlow({ ...MISMATCH, seenKeyId: null }, fakeUi([true])), 'refused');
  assert.equal(none.calls.length, 0);
});

test('trust flow: seenVia http adds the plain-http warning to the question', async () => {
  const { p } = await withBridge(13, () => ({ ok: true, pairAgain: true }));
  const ui = fakeUi([false]);
  await p.trustNewKeyFlow({ ...MISMATCH, seenVia: 'http' }, ui);
  assert.match(ui.log[0][1], /reached the phone over plain http on your network, so check it on your https address or in the server log, not over http\.$/);
  assert.match(ui.log[0][1], /Key this budget trusts: ab12 cd34 ef56 0789 abcd\n/);
  assert.match(ui.log[0][1], /Key your server sent now: ffee 1111 1111 1111 1111\n/);
  const https = fakeUi([false]);
  await p.trustNewKeyFlow({ ...MISMATCH, seenVia: 'https' }, https);
  assert.doesNotMatch(https.log[0][1], /plain http/);
});

test('otherServersNotice: only when server.pair says otherServers, naming the address', async () => {
  const { p } = await withBridge(13);
  assert.equal(p.otherServersNotice({ home: 'http://10.0.0.9:8085', away: '' }, 'http://10.0.0.9:8085'), null);
  assert.equal(p.otherServersNotice(null, 'x'), null);
  assert.equal(p.otherServersNotice({ home: 'http://10.0.0.9:8085', away: '', otherServers: true }, 'http://10.0.0.9:8085'),
    "This budget now uses screens from http://10.0.0.9:8085. Screens from a server can see every budget on this phone, so only link servers you trust. Disconnect this budget if you don't trust it.");
  assert.match(p.otherServersNotice({ home: 'http://h:8085', away: 'https://a.example', otherServers: true }), /^This budget now uses screens from http:\/\/h:8085 · https:\/\/a\.example\. /);
  assert.match(p.otherServersNotice({ otherServers: true }, ' http://typed:8085 '), /screens from http:\/\/typed:8085\./);
});

test('runScreensUpdate: confirmNewServer asks first; the second ui.update only after yes', async () => {
  const answers = [{ ok: false, confirmNewServer: true, keyId: KEY }, { ok: true }];
  const yes = await withBridge(13, () => answers.shift());
  const asked = [];
  const r = await yes.p.runScreensUpdate(async q => { asked.push(q); assert.equal(yes.calls.length, 1); return true; });
  assert.deepEqual(r, { ok: true });
  assert.deepEqual(asked, ["Install screens from this server? Its screens can see every budget on this phone, not just this one. Only continue if you trust this server.\n\n" +
    "Server's screens key: ab12 cd34 ef56 0789 abcd (compare it with your server's log or its https page)."]);
  assert.deepEqual(yes.calls, [{ method: 'ui.update', args: {} }, { method: 'ui.update', args: { confirmNewServer: true, keyId: KEY } }]);

  const no = await withBridge(13, () => ({ ok: false, confirmNewServer: true, keyId: KEY }));
  assert.deepEqual(await no.p.runScreensUpdate(async () => false), { ok: false, cancelled: true });
  assert.deepEqual(no.calls.map(c => c.args), [{}]);   // never confirmed

  const plain = await withBridge(13, () => ({ ok: false, message: 'Update the server.' }));
  let q = 0;
  assert.deepEqual(await plain.p.runScreensUpdate(async () => (q++, true)), { ok: false, message: 'Update the server.' });
  assert.equal(q, 0);
  assert.equal(plain.calls.length, 1);
});

test('update banner: hidden for the server version a refused update was for, back for a newer one', async () => {
  const mem = {};
  globalThis.localStorage = { getItem: k => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: k => { delete mem[k]; } };
  try {
    const { p } = await withBridge(13);
    assert.equal(p.blocksUpdate('unsigned'), true);
    assert.equal(p.blocksUpdate('mismatch'), true);
    for (const s of ['pinned', 'unpinned', null]) assert.equal(p.blocksUpdate(s), false);
    assert.equal(p.updateBannerHidden('1.73.0'), false);
    p.hideUpdateBanner('1.73.0');
    assert.equal(p.updateBannerHidden('1.73.0'), true);
    assert.equal(p.updateBannerHidden('1.74.0'), false);
    assert.equal(p.updateBannerHidden(null), false);
    p.hideUpdateBanner(null);   // after pairing or trusting: shown again
    assert.equal(p.updateBannerHidden('1.73.0'), false);
  } finally { delete globalThis.localStorage; }
});

test('movePairWarning: a link whose away address is new warns even when its home address is known', async () => {
  const { p } = await withBridge(13);
  const cur = { linked: true, home: 'http://192.168.1.10:8085', away: 'https://budget.example.com' };
  assert.equal(p.movePairWarning(cur, 'http://192.168.1.10:8085', 'https://budget.example.com'), null);
  assert.equal(p.movePairWarning(cur, 'http://192.168.1.10:8085', ''), null);
  assert.equal(p.movePairWarning(cur, 'http://192.168.1.10:8085', 'https://evil.example'),
    'This budget is linked to http://192.168.1.10:8085 · https://budget.example.com. This link is for a different server (https://evil.example). Only continue if you meant to move this budget.');
  assert.match(p.movePairWarning(cur, 'http://10.0.0.9:8085', 'https://evil.example'), /different server \(http:\/\/10\.0\.0\.9:8085 · https:\/\/evil\.example\)/);
  // A budget with only a home address: any away address in the link is new.
  assert.ok(p.movePairWarning({ linked: true, home: 'http://192.168.1.10:8085', away: '' }, 'http://192.168.1.10:8085', 'https://budget.example.com'));
  // The link's away address may be the budget's home and the other way round: both known, no warning.
  assert.equal(p.movePairWarning(cur, 'https://budget.example.com', 'http://192.168.1.10:8085'), null);
});

test('addressKey: compared like the app (scheme/host lowercased, default ports dropped, trailing slash ignored)', async () => {
  const { p } = await withBridge(13);
  const same = [
    ['HTTP://Budget.Example.com', 'http://budget.example.com'],
    ['https://budget.example.com:443', 'https://budget.example.com'],
    ['http://192.168.1.10:80', 'http://192.168.1.10'],
    ['192.168.1.10', 'http://192.168.1.10:80/'],
    ['http://h:8085///', 'http://h:8085'],
    ['  http://h:8085/  ', 'http://h:8085'],
    ['http://[FE80::1]:8085', 'http://[fe80::1]:8085'],
  ];
  for (const [a, b] of same) assert.equal(p.addressKey(a), p.addressKey(b), a + ' = ' + b);
  const differ = [
    ['http://h:8085', 'http://h:8086'],   // another port
    ['https://h:80', 'http://h'],         // 80 is only http's default
    ['http://h:443', 'https://h'],        // and 443 only https's
    ['http://h', 'https://h'],            // another scheme
    ['http://h:8085', 'http://h2:8085'],
    ['https://h.example/a', 'https://h.example'],   // a path is part of the address
  ];
  for (const [a, b] of differ) assert.notEqual(p.addressKey(a), p.addressKey(b), a + ' ≠ ' + b);
  assert.equal(p.addressKey(''), '');
  assert.equal(p.addressKey(null), '');
  assert.equal(p.addressKey('https://budget.example.com:443/'), 'https://budget.example.com');
});

test('bridge 13: budgets.linkServer passes a cancel through quietly (no throw)', async () => {
  const { p, calls } = await withBridge(13, () => ({ ok: false, cancelled: true }));
  assert.deepEqual(await p.linkServer('b1', 'b0'), { ok: false, cancelled: true });
  assert.deepEqual(calls, [{ method: 'budgets.linkServer', args: { id: 'b1', from: 'b0' } }]);
});

// ---- follow-up 3: the confirmed update names its key; disconnected budgets still warn on a move ------
test('runScreensUpdate: the confirmed call carries the exact keyId the question showed', async () => {
  const answers = [{ ok: false, confirmNewServer: true, keyId: ' ' + KEY.toUpperCase() + ' ' }, { ok: true }];
  const { p, calls } = await withBridge(13, () => answers.shift());
  const asked = [];
  assert.deepEqual(await p.runScreensUpdate(async q => (asked.push(q), true)), { ok: true });
  assert.equal(asked.length, 1);
  assert.ok(asked[0].startsWith(p.CONFIRM_NEW_SERVER_MESSAGE));
  assert.ok(asked[0].endsWith("Server's screens key: ab12 cd34 ef56 0789 abcd (compare it with your server's log or its https page)."));
  assert.deepEqual(calls[1].args, { confirmNewServer: true, keyId: KEY });   // normalised like the app's keyIds
});

test('runScreensUpdate: the key changed after yes: asks again with the new key, never confirms unasked', async () => {
  const answers = [{ ok: false, confirmNewServer: true, keyId: KEY }, { ok: false, confirmNewServer: true, keyId: KEY2 }, { ok: true }];
  const yes = await withBridge(13, () => answers.shift());
  const asked = [];
  const r = await yes.p.runScreensUpdate(async q => { asked.push(q); assert.equal(yes.calls.length, asked.length); return true; });
  assert.deepEqual(r, { ok: true });
  assert.equal(asked.length, 2);
  assert.match(asked[0], /screens key: ab12 cd34 ef56 0789 abcd /);
  assert.match(asked[1], /screens key: ffee 1111 1111 1111 1111 /);
  assert.deepEqual(yes.calls.map(c => c.args), [{}, { confirmNewServer: true, keyId: KEY }, { confirmNewServer: true, keyId: KEY2 }]);

  // Declining the second question stops there.
  const again = [{ ok: false, confirmNewServer: true, keyId: KEY }, { ok: false, confirmNewServer: true, keyId: KEY2 }];
  const no = await withBridge(13, () => again.shift());
  let n2 = 0;
  assert.deepEqual(await no.p.runScreensUpdate(async () => ++n2 === 1), { ok: false, cancelled: true });
  assert.equal(n2, 2);
  assert.equal(no.calls.length, 2);

  // A key that keeps changing gives up after a few questions, with a message.
  const spin = await withBridge(13, () => ({ ok: false, confirmNewServer: true, keyId: KEY }));
  let n3 = 0;
  const s = await spin.p.runScreensUpdate(async () => (n3++, true));
  assert.equal(s.ok, false); assert.ok(s.message);
  assert.equal(n3, 3);
  assert.equal(spin.calls.length, 4);
});

test('runScreensUpdate: confirmNewServer without a usable keyId asks nothing and installs nothing', async () => {
  for (const keyId of [undefined, '', 'ab12']) {
    const { p, calls } = await withBridge(13, () => ({ ok: false, confirmNewServer: true, keyId }));
    let q = 0;
    const r = await p.runScreensUpdate(async () => (q++, true));
    assert.equal(r.ok, false); assert.ok(r.message);
    assert.equal(q, 0);
    assert.equal(calls.length, 1);
  }
});

test('movePairWarning: a disconnected budget with saved addresses warns about a link to another server', async () => {
  const { p } = await withBridge(13);
  const off = { linked: false, home: 'http://192.168.1.10:8085', away: 'https://budget.example.com' };
  assert.equal(p.movePairWarning(off, 'http://10.0.0.9:8085'),
    'This budget is disconnected, but its saved server is http://192.168.1.10:8085 · https://budget.example.com. This link is for a different server (http://10.0.0.9:8085). Only continue if you meant to move this budget.');
  assert.ok(p.movePairWarning({ linked: false, home: '', away: 'https://budget.example.com' }, 'http://10.0.0.9:8085'));   // away only
  assert.ok(p.movePairWarning({ linked: false, home: 'http://192.168.1.10:8085', away: '' }, 'http://192.168.1.10:8085', 'https://evil.example'));
  assert.equal(p.movePairWarning(off, 'http://192.168.1.10:8085', 'https://budget.example.com'), null);   // its own server: no warning
  assert.equal(p.movePairWarning({ linked: false }, 'http://10.0.0.9:8085'), null);   // never had a server
  assert.equal(p.movePairWarning({ linked: false, home: '  ', away: null }, 'http://10.0.0.9:8085'), null);
});
