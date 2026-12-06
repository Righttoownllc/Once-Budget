// Pairing again after Back while a slow pairing is still out (onboarding.js pairTracker, droppedPairAction,
// pairFailKind; views/Onboarding.jsx doPair). The new attempt starts at once; the dropped one can never undo
// or overwrite the new pairing, with the app that cancels it (PairAttempts.kt) or one that doesn't (1.75.0).
// Fictional addresses only. Run from budget/web:  node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const ls = new Map();
globalThis.localStorage = { getItem: k => (ls.has(k) ? ls.get(k) : null), setItem: (k, v) => ls.set(k, String(v)), removeItem: k => ls.delete(k), key: i => [...ls.keys()][i] ?? null, get length() { return ls.size; } };
const OB = await import('../src/onboarding.js');
const src = p => readFileSync(new URL('../src/' + p, import.meta.url), 'utf8');

const START = { home: '', away: '' };
const tick = () => new Promise(r => setTimeout(r, 0));

/**
 * The phone's saved addresses and its server.pair, as the app does it. cancels: the new app (a newer
 * server.pair cancels one still out, which then never saves); without it, an older app (calls run in
 * order on one thread: the older finishes and saves, then the newer runs and saves over it).
 */
function fakeApp({ cancels }) {
  const saved = { ...START, token: '' };
  let latest = 0, chain = Promise.resolve();
  const out = [];   // { n, release(answer) }
  const call = (code, url) => {
    const n = ++latest;
    if (cancels) for (const o of out) if (o.n < n && !o.done) o.cancel();
    const run = () => new Promise((resolve, reject) => {
      const o = { n, done: false };
      o.cancel = () => { o.done = true; reject(new Error('Pairing was stopped: a newer try replaced it.')); };
      o.release = ok => {
        if (o.done) return;
        o.done = true;
        if (!ok) return reject(new Error("That code isn't valid. Codes work once, for 10 minutes."));
        if (cancels && n !== latest) return reject(new Error('Pairing was stopped: a newer try replaced it.'));
        Object.assign(saved, { home: url, token: 'device-' + code });
        resolve({ ok: true, home: url, away: '' });
      };
      out.push(o);
    });
    const p = cancels ? run() : (chain = chain.then(run, run));
    return p;
  };
  return { saved, call, out, set: patch => Object.assign(saved, patch) };
}

/**
 * doPair's bookkeeping with the screen reduced to `onScreen` (still(at)): a pairing whose answer comes while
 * its screen is still showing takes; one after Back is dropped. Mirrors views/Onboarding.jsx doPair.
 */
function page(app) {
  let screen = 0, undoQ = Promise.resolve();
  const putBacks = [];
  const P = OB.pairTracker(start => (undoQ = undoQ.then(() => { putBacks.push(start); app.set({ home: start.home, away: start.away }); })));
  const shown = { err: null, took: null };
  const pair = async (code, url = 'http://192.168.1.20:8085') => {
    const at = ++screen;
    const mine = P.begin(code, { at });
    await undoQ;
    if (screen !== at) return P.settle(mine, 'failed');
    let r;
    try { r = await app.call(code, url); }
    catch (e) {
      if (mine.replaced) return P.settle(mine, 'failed');
      if (screen === at) shown.err = OB.pairFailKind(e.message, code, P.dropped);
      await P.settle(mine, 'failed');
      return;
    }
    if (mine.replaced) return P.drop(mine, START);
    if (screen === at && P.isNewest(mine)) { shown.took = code; await P.settle(mine, 'took'); }
    else await P.drop(mine, START);
  };
  return { pair, back: () => { screen++; }, shown, putBacks, P };
}

for (const cancels of [true, false]) {
  const app175 = cancels ? 'this app' : 'the 1.75.0 app';
  test(`${app175}: Back, pair again at once: the new pairing stands, the slow one never overwrites or undoes it`, async () => {
    const app = fakeApp({ cancels }), pg = page(app);
    const slow = pg.pair('111111');
    await tick();
    pg.back();                                   // Back while it's out, then the pairing screen again
    const again = pg.pair('222222');
    await tick();
    if (cancels) {
      assert.equal(app.out.length, 2, 'the new attempt reached the app straight away');
      assert.ok(app.out[0].done, 'the slow one was cancelled');
    }
    app.out[0].release(true);                    // the slow server answers at last (too late, or first: old app)
    await tick(); await tick();
    app.out[1]?.release(true);
    await slow; await tick();
    app.out[1]?.release(true);
    await again; await tick();
    assert.equal(app.saved.token, 'device-222222', 'the new pairing is what is saved');
    assert.equal(app.saved.home, 'http://192.168.1.20:8085');
    assert.deepEqual(pg.putBacks, [], 'nothing put back over it');
    assert.equal(pg.shown.took, '222222');
  });

  test(`${app175}: the new attempt fails: whatever the slow one saved is put back, and the code reads as used`, async () => {
    const app = fakeApp({ cancels }), pg = page(app);
    const slow = pg.pair('111 111');
    await tick();
    pg.back();
    const again = pg.pair('111111');            // the same code again
    await tick();
    app.out[0].release(true);                    // old app: the slow one paired (and used the code)
    await slow; await tick(); await tick();
    app.out[1].release(false);                   // the server: that code isn't valid any more
    await again; await tick();
    assert.equal(pg.shown.err, 'used', 'says the earlier try may have used the code');
    assert.equal(app.saved.home, '', 'no server link the person never saw');
    assert.ok(!pg.P.owed());
    if (cancels) assert.deepEqual(pg.putBacks, [], 'cancelled before it saved: nothing to put back');
    else assert.deepEqual(pg.putBacks, [START], 'put back once, after the newer one ended');
  });
}

test('a dropped pairing with no newer one is put back at once, as before', async () => {
  const app = fakeApp({ cancels: true }), pg = page(app);
  const slow = pg.pair('333333');
  await tick();
  pg.back();
  app.out[0].release(true);
  await slow; await tick();
  assert.deepEqual(pg.putBacks, [START]);
  assert.equal(app.saved.home, '');
  assert.ok(pg.P.dropped.has('333333'), 'its code is used');
});

test('the app\'s one tracker across showings: an attempt\'s owed put-back runs through its own screen\'s putBack', async () => {
  // Old app: showing A's pairing (left out) pairs first; showing B's (same tracker) then fails.
  const P = OB.pairTracker();
  const putA = [], putB = [];
  const a = P.begin('111111', { putBack: s => putA.push(s) });
  const b = P.begin('222222', { putBack: s => putB.push(s) });
  assert.equal(a.replaced, true);
  await P.drop(a, START);                        // A paired all the same: owed while B is out
  assert.deepEqual(putA, []);
  assert.ok(P.owed());
  assert.equal(await P.settle(b, 'failed'), true);
  assert.deepEqual(putA, [START], 'A\'s own put-back');
  assert.deepEqual(putB, []);
  assert.equal(typeof OB.appPairs.begin, 'function');
  assert.equal(OB.appPairs, (await import('../src/onboarding.js')).appPairs, 'one per page');
});

test('droppedPairAction / owedPutBack / pairFailKind', () => {
  const me = { state: 'dropped' };
  assert.equal(OB.droppedPairAction(me, null), 'now');
  assert.equal(OB.droppedPairAction(me, me), 'now');
  assert.equal(OB.droppedPairAction(me, { state: 'out' }), 'owe');
  assert.equal(OB.droppedPairAction(me, { state: 'took' }), 'none');
  assert.equal(OB.droppedPairAction(me, { state: 'failed' }), 'now');
  assert.equal(OB.owedPutBack('failed', { start: START }), true);
  assert.equal(OB.owedPutBack('took', { start: START }), false);
  assert.equal(OB.owedPutBack('dropped', { start: START }), false, 'its own put-back covers it');
  assert.equal(OB.owedPutBack('failed', null), false);
  const used = new Set(['123456']);
  const bad = "That code isn't valid. Codes work once, for 10 minutes.";
  assert.equal(OB.pairFailKind(bad, '123 456', used), 'used');
  assert.equal(OB.pairFailKind(bad, '654321', used), 'code');
  assert.equal(OB.pairFailKind('Failed to connect to /192.168.1.20:8085', '123456', used), 'reach');
  assert.equal(OB.pairCode(' 12-34 56 '), '123456');
});

test('the "used" screen says plainly that a new code is needed; doPair no longer waits on the dropped one', () => {
  const s = src('views/Onboarding.jsx');
  assert.match(s, /e\.kind === 'used' \? \(\s*<ErrBox title="That code has been used"><p>Your earlier try with this code may have reached your server before you went back, and codes work once\. Open <b>Pair a phone<\/b> again/);
  const i = s.indexOf('const doPair = async'), body = s.slice(i, s.indexOf('\n  };', i));
  assert.doesNotMatch(body, /pairRun|await before/, 'no wait for the dropped pairing');
  assert.match(body, /const mine = P\.begin\(code, \{ at, putBack: start => putBackRef\.current\(start\) \}\);/);
  assert.match(body, /if \(mine\.replaced\) return void await P\.settle\(mine, 'failed'\);/, 'a cancelled one shows nothing');
  assert.match(body, /kind: pairFailKind\(message, code, P\.dropped\)/);
});
