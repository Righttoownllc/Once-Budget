// First run, with the real platform.js, store.js and connect.js and the app's shell and server faked
// (fake-binding-server.mjs): the budget picked on "Which budget should this phone use?" is pinned by its id
// before anything is downloaded, and the new-install check reads the device as it is.
// Run from budget/web:  node --test test/
import 'fake-indexeddb/auto';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { fakeServer, fakeShell, nodeGlobals, TABLES } from './fake-binding-server.mjs';

nodeGlobals();
const ls = new Map();
globalThis.localStorage = { getItem: k => (ls.has(k) ? ls.get(k) : null), setItem: (k, v) => ls.set(k, String(v)), removeItem: k => ls.delete(k), key: i => [...ls.keys()][i] ?? null, get length() { return ls.size; } };
let S, sh, budgetsList;
globalThis.BudgetNative = {
  bridgeVersion: () => '16',
  getMode: () => sh.native.getMode(), getBudget: () => 'main',
  call: (id, method, json) => {
    if (method === 'budgets.list') { queueMicrotask(() => globalThis.__nativeResolve(id, true, JSON.stringify(budgetsList))); return; }
    return sh.native.call(id, method, json);
  },
};
const store = await import('../src/store.js');
const connect = await import('../src/connect.js');
const { installFacts } = await import('../src/firstrun.js');
const OB = await import('../src/onboarding.js');
const { db } = store;

const NEW_PHONE = { mode: 'local', home: 'http://192.168.1.20:8085', away: '', cfClientId: '', cfClientSecret: '', loginMethod: '', serverBudget: '' };
beforeEach(async () => {
  for (const t of [...TABLES, 'outbox', 'meta', 'history']) await db[t].clear();
  ls.clear();
  S = fakeServer().add('hh-home', 'Household').add('hh-cabin', 'Cabin');
  sh = fakeShell(S, { bridge: 16, prefs: NEW_PHONE });
  budgetsList = { active: 'main', list: [{ id: 'main', name: 'My budget', mode: 'local' }] };
});

test('picking a budget that isn\'t the main one pins its id first, then downloads exactly that one', async () => {
  const r = await connect.takeServerBudget('hh-cabin');
  assert.deepEqual(r, { bound: 'hh-cabin' });
  assert.equal(sh.prefs.serverBudget, 'hh-cabin', 'pinned in the shell (X-Budget from now on)');
  assert.equal(sh.prefs.mode, 'server');
  assert.equal(await store.getMeta('serverBudget'), 'hh-cabin', 'remembered with the copy');
  assert.deepEqual((await db.accounts.toArray()).map(a => a.id), ['hh-cabin-a1']);
  const boot = S.log.find(l => l.path === '/api/bootstrap');
  assert.equal(boot.budget, 'hh-cabin', 'the download carried the pin');
  const setAt = sh.calls.findIndex(([m, a]) => m === 'server.set' && a.serverBudget === 'hh-cabin');
  const bootAt = sh.calls.findIndex(([m, a]) => m === 'http' && a.path === '/api/bootstrap');
  assert.ok(setAt >= 0 && setAt < bootAt, 'pinned before anything was downloaded');
  assert.ok(sh.calls.some(([m]) => m === 'backup.save'), 'safety copy first, as Settings does');
});
test('the main budget is pinned by its id too (never "whatever is main" later)', async () => {
  const r = await connect.takeServerBudget(S.main);
  assert.equal(r.bound, 'hh-home');
  assert.equal(sh.prefs.serverBudget, 'hh-home');
  assert.equal(await store.getMeta('serverBudget'), 'hh-home');
});
test('a phone with data of its own after all: nothing replaced, still offline (Settings asks)', async () => {
  await db.accounts.put({ id: 'mine', name: 'Willow Street Checking', type: 'checking', deleted: 0, updated_at: 1 });
  const r = await connect.takeServerBudget('hh-cabin');
  assert.deepEqual(r, { phoneReal: true });
  assert.equal(sh.prefs.mode, 'local');
  assert.ok(await db.accounts.get('mine'));
});
test('an old pin from an earlier connection is forgotten before the new one is set', async () => {
  sh.prefs.serverBudget = 'gone-budget';
  await connect.takeServerBudget('hh-cabin');
  const pins = sh.calls.filter(([m, a]) => m === 'server.set' && 'serverBudget' in a).map(([, a]) => a.serverBudget);
  assert.deepEqual(pins, ['', 'hh-cabin']);
});

test('shared helpers keep Settings\' exact wording and rules', () => {
  assert.equal(connect.statusText({ status: 200, version: '1.73.6', user: 'pat@example.test' }), 'OK · v1.73.6 · pat@example.test');
  assert.equal(connect.statusText({ status: 200 }), 'OK · v?');
  assert.equal(connect.statusText({ status: 401, needsLogin: true }), 'Needs sign-in');
  assert.equal(connect.statusText({ status: 403 }), 'Refused');
  assert.equal(connect.statusText({ status: 502 }), 'Error 502');
  assert.equal(connect.statusText({ status: 0, error: 'Failed to connect' }), 'Failed to connect');
  assert.equal(connect.statusText({ status: 0 }), 'Unreachable');
  assert.equal(connect.statusDot({ status: 401, needsLogin: true }), 'amber');
  assert.equal(connect.reachable({ home: { status: 0 }, away: { status: 200 } }), true);
  assert.equal(connect.reachable(null), false);
  assert.equal(connect.validPair('http://192.168.1.20:8085', '482 913'), true);
  assert.equal(connect.validPair('http://192.168.1.20:8085', '4829'), false);
  assert.equal(connect.validPair('', '482913'), false);
  assert.equal(connect.asksForBudget({ list: [{}] }), false);
  assert.equal(connect.asksForBudget({ list: [{}, {}] }), true);
});
test('pairWithCode sends the address trimmed and the code as digits (as Settings did)', async () => {
  await connect.pairWithCode('  http://192.168.1.20:8085 ', '482 913', '', 'ab12');
  const [, args] = sh.calls.find(([m]) => m === 'server.pair');
  assert.equal(args.url, 'http://192.168.1.20:8085');
  assert.equal(args.code, '482913');
  assert.equal(args.k, 'ab12', 'bridge 13+: the link\'s key goes along');
});

// ---- the new-install check, on the device ----
test('fresh install: nothing to show it was used', async () => {
  sh.prefs.home = '';
  const f = await installFacts(Promise.resolve());
  assert.deepEqual({ ...f, upgraded: false }, { flag: false, used: false, savedServer: false, budgets: 1, connected: false, upgraded: false });
  assert.equal(OB.installVerdict(f), 'new');
});
test('data, a saved server, another budget or a connected one: existing install', async () => {
  sh.prefs.home = '';
  await db.transactions.put({ id: 't1', account_id: 'a', date: '2026-11-02', amount: -4210, payee: 'Corner Market', deleted: 0, updated_at: 1 });
  assert.equal((await installFacts()).used, true);
  await db.transactions.clear();
  await store.setPref('setup:done', '1');
  assert.equal((await installFacts()).used, true, 'dismissed or finished setup');
  await db.household_prefs.clear(); await db.history.clear(); await db.outbox.clear();
  sh.prefs.home = 'http://192.168.1.20:8085';
  assert.equal((await installFacts()).savedServer, true);
  sh.prefs.home = '';
  budgetsList = { active: 'main', list: [{ id: 'main', mode: 'local' }, { id: 'b2', mode: 'local' }] };
  assert.equal((await installFacts()).budgets, 2);
  budgetsList = { active: 'main', list: [{ id: 'main', mode: 'local' }, { id: 'b2', mode: 'server' }] };
  assert.equal((await installFacts()).connected, true);
});
