// Settings › Sync & server: two overlapping pairings (a typed one still out when a pairing link starts
// another). Only the newest attempt's answer counts: a replaced one shows no "Pairing was stopped: …"
// dialog and never clears the newer one's "Pairing…" (connect.js pairAttempt, onboarding.js pairTracker,
// views/Settings.jsx doPair). Both screens send server.pair with cancellable: true.
// The app's shell is faked (BudgetNative). Fictional addresses only. Run from budget/web:  node --test test/
import 'fake-indexeddb/auto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { nodeGlobals } from './fake-binding-server.mjs';

nodeGlobals();
const ls = new Map();
globalThis.localStorage = { getItem: k => (ls.has(k) ? ls.get(k) : null), setItem: (k, v) => ls.set(k, String(v)), removeItem: k => ls.delete(k), key: i => [...ls.keys()][i] ?? null, get length() { return ls.size; } };

// PairAttempts.MSG_CANCELLED (android/…/PairAttempts.kt).
const CANCELLED = 'Pairing was stopped: a newer try replaced it.';
/**
 * The shell's server.pair. shell: 'new' (cancellable calls: a newer one rejects the older at once;
 * otherwise the older's reply is held and answered with the newest's result) or '1.75.0' (no cancelling:
 * the older one answers with its own result).
 */
const app = { shell: 'new', calls: [], out: [] };
const reply = (id, ok, v) => queueMicrotask(() => globalThis.__nativeResolve(id, ok, JSON.stringify(v)));
globalThis.BudgetNative = {
  bridgeVersion: () => '16',
  getMode: () => 'server', getBudget: () => 'main',
  call: (id, method, json) => {
    const args = JSON.parse(json);
    app.calls.push({ method, args });
    if (method !== 'server.pair') return reply(id, true, {});
    if (app.shell === 'new') for (const o of app.out) if (!o.done) {
      if (o.args.cancellable) { o.done = true; reply(o.id, false, { message: CANCELLED }); }
      else o.held = true;
    }
    app.out.push({ id, args, done: false });
  },
};
/** The shell answers pairing call n (0-based): ok with the code's server, or the code's error. */
function answer(n, ok) {
  const o = app.out[n];
  const v = ok ? { home: o.args.url, away: '' } : { message: "That code isn't valid. Codes work once, for 10 minutes." };
  o.done = true;
  reply(o.id, ok, v);
  for (const h of app.out) if (h.held && !h.done) { h.done = true; reply(h.id, ok, v); }   // held ones get the newest's result
}
const connect = await import('../src/connect.js');
const OB = await import('../src/onboarding.js');
const tick = () => sleep(5);   // a ref'd timer: nodeGlobals() unrefs setTimeout

/** Settings doPair's bookkeeping: what it shows (busy, the Pairing dialog) and which answer it took. */
function settings(P = OB.pairTracker(() => {})) {
  const ui = { busy: '', dialogs: [], took: [], busyLog: [], mounted: true };
  const setBusy = b => { if (!ui.mounted) ui.afterUnmount = (ui.afterUnmount || 0) + 1; ui.busy = b; ui.busyLog.push(b); };
  const pair = async (url, code) => {
    const res = await connect.pairAttempt(P, code, () => connect.pairWithCode(url, code, '', ''), setBusy);
    if (!res) return;
    if (res.error) { ui.dialogs.push(res.error.message); return; }
    ui.took.push(res.r.home); setBusy('');
  };
  return { ui, pair, unmount: () => { ui.mounted = false; } };
}
const reset = shell => { app.shell = shell; app.calls.length = 0; app.out.length = 0; };

for (const shell of ['new', '1.75.0']) {
  test(`${shell} shell: a pairing link replaces a typed pairing still out; no dialog, busy stays with the newest`, async () => {
    reset(shell);
    const s = settings();
    const first = s.pair('http://192.168.1.20:8085', '111 111');
    await tick();
    const second = s.pair('http://192.168.1.30:8085', '222222');
    await tick();
    if (shell === '1.75.0') answer(0, true);   // the older one finishes first (it may pair: the newer saves over it)
    await first;
    assert.deepEqual(s.ui.dialogs, [], 'the replaced try shows nothing (no "Pairing was stopped")');
    assert.equal(s.ui.busy, 'Pairing…', 'the newer try is still out: Pair stays disabled');
    assert.deepEqual(s.ui.took, [], 'the replaced one\'s answer never counts');
    answer(1, true);
    await second;
    assert.deepEqual(s.ui.took, ['http://192.168.1.30:8085'], 'only the newest is taken');
    assert.equal(s.ui.busy, '');
    assert.deepEqual(s.ui.dialogs, []);
  });

  test(`${shell} shell: the newest failing still shows its own message, once`, async () => {
    reset(shell);
    const s = settings();
    const first = s.pair('http://192.168.1.20:8085', '111111');
    await tick();
    const second = s.pair('http://192.168.1.20:8085', '333333');
    await tick();
    if (shell === '1.75.0') answer(0, false);
    await first;
    assert.deepEqual(s.ui.dialogs, []);
    assert.equal(s.ui.busy, 'Pairing…');
    answer(1, false);
    await second;
    assert.deepEqual(s.ui.dialogs, ["That code isn't valid. Codes work once, for 10 minutes."]);
    assert.equal(s.ui.busy, '');
  });
}

test('new shell without cancellable (older screens): the replaced call is answered with the newest\'s result', async () => {
  reset('new');
  const P = OB.pairTracker(() => {});
  // An older page's call (no cancellable) is held, not rejected; this one (cancellable) is not held.
  const plat = await import('../src/platform.js');
  const a = plat.pairServer('http://192.168.1.20:8085', '111111', '', '');
  await tick();
  const b = connect.pairAttempt(P, '222222', () => connect.pairWithCode('http://192.168.1.30:8085', '222222', '', ''), () => {});
  await tick();
  assert.equal(app.out[0].held, true);
  answer(1, true);
  assert.deepEqual(await a, { home: 'http://192.168.1.30:8085', away: '' });
  assert.deepEqual((await b).r, { home: 'http://192.168.1.30:8085', away: '' });
});

test('server.pair from pairWithCode (Onboarding and Settings doPair) is sent cancellable: true', async () => {
  reset('new');
  const p = connect.pairWithCode(' http://192.168.1.20:8085 ', '444 444', '', '');
  await tick();
  const [c] = app.calls.filter(x => x.method === 'server.pair');
  assert.equal(c.args.cancellable, true);
  assert.equal(c.args.code, '444444');
  answer(0, true); await p;
  // Both screens' doPair go through pairWithCode; Settings through pairAttempt, ignoring a replaced try.
  const src = f => readFileSync(new URL('../src/views/' + f, import.meta.url), 'utf8');
  const fn = (s, start) => s.slice(s.indexOf(start), s.indexOf('\n  }', s.indexOf(start)));
  const ob = src('Onboarding.jsx'), st = src('Settings.jsx');
  assert.match(fn(ob, 'const doPair = async'), /pairWithCode\(/);
  const sp = fn(st, 'async function doPair(');
  assert.match(sp, /pairAttempt\(pairs\.current, code, \(\) => pairWithCode\(/);
  assert.match(sp, /if \(!res\) return;/);
  assert.ok(sp.indexOf('if (!res) return;') < sp.indexOf('tell('), 'a replaced try returns before any dialog');
  assert.doesNotMatch(sp.slice(0, sp.indexOf('if (!res) return;')), /setBusy\(''\)/, 'nor clears busy');
  assert.match(st, /const pairs = useRef\(appPairs\);/, 'the app\'s one tracker, not one per showing');
  assert.doesNotMatch(st, /pairTracker\(/);
  assert.match(ob, /const pairs = useRef\(appPairs\)/);
  assert.doesNotMatch(ob, /pairTracker\(/);
});

test('pairArgs: cancellable only when asked (pairHomeServer and older callers send none)', async () => {
  const plat = await import('../src/platform.js');
  assert.deepEqual(plat.pairArgs('http://h:8085', '123456', '', '', true), { url: 'http://h:8085', code: '123456', away: '', cancellable: true });
  assert.ok(!('cancellable' in plat.pairArgs('http://h:8085', '123456', '', '')));
  const s = readFileSync(new URL('../src/platform.js', import.meta.url), 'utf8');
  const hs = s.slice(s.indexOf('export async function pairHomeServer('), s.indexOf('\n}', s.indexOf('export async function pairHomeServer(')));
  assert.match(hs, /pairServer\(home, j\.code, away, j\.keyId\)/, 'not tracked: no cancellable');
});

// Settings left while a pairing is out (to Budget) and opened again: a new ServerCard, the same tracker
// (onboarding.js appPairs). The pairing begun by the first showing is replaced by the second's.
for (const shell of ['new', '1.75.0']) {
  for (const ok of [true, false]) test(`${shell} shell: left and opened again while pairing; the second showing pairs (${ok ? 'ok' : 'fails'}); the first's answer shows nothing`, async () => {
    reset(shell);
    const a = settings(OB.appPairs);
    const first = a.pair('http://192.168.1.20:8085', '111111');
    await tick();
    a.unmount();   // to Budget: ServerCard A goes
    const b = settings(OB.appPairs);   // back to Settings › Sync & server
    const second = b.pair('http://192.168.1.20:8085', '222222');
    await tick();
    if (shell === '1.75.0') answer(0, true);   // the older one finishes first; the newer saves over it
    assert.equal(await first, undefined);
    assert.deepEqual(a.ui.dialogs, [], 'no "Pairing was stopped" from the first showing');
    assert.deepEqual(a.ui.took, []);
    assert.equal(a.ui.afterUnmount, undefined, 'the first showing\'s busy is never touched again');
    assert.deepEqual(b.ui.dialogs, []);
    assert.equal(b.ui.busy, 'Pairing…', 'the second showing\'s Pair stays disabled');
    answer(1, ok);
    await second;
    if (ok) { assert.deepEqual(b.ui.took, ['http://192.168.1.20:8085']); assert.deepEqual(b.ui.dialogs, []); }
    else { assert.deepEqual(b.ui.took, []); assert.deepEqual(b.ui.dialogs, ["That code isn't valid. Codes work once, for 10 minutes."]); }
    assert.equal(b.ui.busy, '');
    assert.deepEqual(a.ui.dialogs, []);
    assert.equal(app.out.length, 2);
    assert.ok(app.calls.filter(c => c.method === 'server.pair').every(c => c.args.cancellable === true));
  });
}

test('new shell: a pairing out from the first run (left with Back) is replaced by one from Settings; its own put-back waits, then never runs', async () => {
  reset('new');
  const P = OB.appPairs;
  const putBacks = [];
  // The first run's doPair (views/Onboarding.jsx), reduced: its attempt carries that screen's put-back.
  const obMine = P.begin('555555', { putBack: start => putBacks.push(start) });
  const obCall = connect.pairWithCode('http://192.168.1.20:8085', '555555', '', '').then(() => 'ok', e => e.message);
  let obShown = null;
  const ob = obCall.then(async m => {
    if (m !== 'ok') { if (!obMine.replaced) obShown = m; return P.settle(obMine, 'failed'); }
    return P.drop(obMine, { home: '', away: '' });
  });
  await tick();
  const s = settings(P);
  const second = s.pair('http://192.168.1.30:8085', '666666');
  await tick();
  await ob;
  assert.equal(obMine.replaced, true);
  assert.equal(obShown, null, 'no "Pairing was stopped" on the first run either');
  answer(1, true);
  await second;
  assert.deepEqual(s.ui.took, ['http://192.168.1.30:8085']);
  assert.deepEqual(s.ui.dialogs, []);
  assert.deepEqual(putBacks, [], 'cancelled: it saved nothing, so nothing is put back');
});
