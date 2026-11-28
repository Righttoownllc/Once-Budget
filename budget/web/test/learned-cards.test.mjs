// Tap-to-pay learned cards: a card's account is known only when it was taught (a card:<last4> setting
// pointing at an open account). Until then a "Save as <category>" from the notification isn't logged
// to a guessed account; it waits for Quick add, which says the card is new.
// - captureHints(data).cards: last 4 → account name, learned cards on open accounts only; always there.
// - cardSeeds / seedCards: the once-per-budget pass that learns a last 4 held by exactly one open
//   account's name (never from the shared-word match), and never again after cards:seeded.
// - logConfirmed: a new card stays waiting with one toast offering Choose; a learned card logs as before.
// - newCardHint: the note Quick add shows; learnedCards: Settings › Cards.
// Run from budget/web:  node --test test/
//
// store.js, platform.js, features.js and budget.js are stubs (as in capture-switch.test.mjs).
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const stubs = {
  'store.js': `const S = globalThis.__lc;
    export const setPref = async (k, v) => { S.setPrefs.push([k, String(v)]); if (S.failPref) throw new Error('nope'); };
    export const put = async (t, r) => { S.puts.push([t, r]); return r; }; export const remove = async (t, id) => { S.removed.push([t, id]); };
    export const canChangeAll = () => S.canChange; export const canAddPurchases = () => true; export const actorName = () => 'Me';
    export const syncState = S.syncState;`,
  'platform.js': `const S = globalThis.__lc;
    export const listCaptures = async () => []; export const finishCapture = async id => { S.finished.push(id); };
    export const onNative = () => () => {}; export const isNative = false; export const isLocal = () => S.local; export const callNative = async () => null;
    export const captureBudget = () => S.budget; export const budgetId = () => S.budget; export const BRIDGE_VERSION = 14;
    export const hasDismissedList = () => false; export const dismissedCaptures = async () => [];`,
  'features.js': `export const applyRules = () => ({ rule: null }); export const ruleKey = s => (s || '').toLowerCase(); export const getDefaultAccount = () => null;`,
  'budget.js': `export const payeeMemory = () => ({}); export const monthView = () => ({ groups: [] }); export const ym = () => '2026-11'; export const fmt = c => '$' + (c / 100).toFixed(2);`,
};
register('data:text/javascript,' + encodeURIComponent(`const stubs = ${JSON.stringify(stubs)};
export async function resolve(spec, ctx, next) {
  const f = spec.split('/').pop();
  if (spec.startsWith('.') && stubs[f] && ctx.parentURL?.includes('/src/')) return { url: 'data:text/javascript,' + encodeURIComponent(stubs[f]), shortCircuit: true };
  return next(spec, ctx);
}`));
globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const S = globalThis.__lc = { setPrefs: [], puts: [], removed: [], finished: [], canChange: true, local: false, budget: 'b1', syncState: { lastSync: null }, failPref: false };
const reset = (o = {}) => Object.assign(S, { setPrefs: [], puts: [], removed: [], finished: [], canChange: true, local: false, budget: 'b1', failPref: false }, o, { syncState: Object.assign(S.syncState, { lastSync: 1 }, o.syncState) });
let n = 0;
const fresh = () => import('../src/captures.js?lc' + ++n);

const acct = (id, name, extra = {}) => ({ id, name, type: 'checking', ...extra });
const ACCTS = [acct('a1', 'Maple Chequing'), acct('a2', 'Rewards Visa', { type: 'credit' }), acct('a3', 'Old Amex', { closed: 1 }), acct('a4', 'Gone', { deleted: 1 })];
const data = (prefs = {}, accounts = ACCTS) => ({ prefs, accounts, txs: [], categories: [{ id: 'cg', name: 'Groceries' }], rules: [] });
const cap = (o = {}) => ({ id: 'c1', amount: 1250, merchant: 'CORNER MART 4821', card: 'Example Rewards Visa Card', last4: '9135', postedAt: Date.UTC(2026, 10, 27, 15), ...o });

test('hints.cards: learned cards on open accounts, by last 4 → account name; closed, deleted and missing accounts left out', async () => {
  reset(); const C = await fresh();
  const h = C.captureHints(data({ 'card:2468': 'a1', 'card:9135': 'a2', 'card:5555': 'a3', 'card:6666': 'a4', 'card:7777': 'zz', 'capture:c9': '{}', closed_through: '2026-01' }));
  assert.deepEqual(Object.keys(h).sort(), ['budget', 'cards', 'memory', 'rules']);
  assert.deepEqual(h.cards, { '2468': 'Maple Chequing', '9135': 'Rewards Visa' });
  assert.equal(h.budget, 'b1');
});

test('hints.cards is always there, {} with no learned card (and a name match is not a learned card)', async () => {
  reset(); const C = await fresh();
  assert.deepEqual(C.captureHints(data()).cards, {});
  assert.deepEqual(C.captureHints(data({}, [acct('a9', 'Visa 9135')])).cards, {});
  assert.equal(C.knownCardAccount(data({}, [acct('a9', 'Visa 9135')]), '9135'), null);
  assert.equal(C.accountForCard(data({}, [acct('a9', 'Visa 9135')]), cap()), 'a9', 'Quick add still pre-fills by name');
});

test('knownCardAccount / isNewCard: explicit setting to an open account only', async () => {
  reset(); const C = await fresh();
  const d = data({ 'card:9135': 'a2', 'card:5555': 'a3' });
  assert.equal(C.knownCardAccount(d, '9135'), 'a2');
  assert.equal(C.knownCardAccount(d, '5555'), null, 'closed account');
  assert.equal(C.knownCardAccount(d, '1234'), null);
  assert.equal(C.knownCardAccount(d, ''), null);
  assert.equal(C.isNewCard(d, cap()), false);
  assert.equal(C.isNewCard(d, cap({ last4: '5555' })), true);
  assert.equal(C.isNewCard(d, cap({ last4: '1234' })), true);
  assert.equal(C.isNewCard(d, cap({ last4: '' })), false, 'no card number: nothing to learn');
  assert.equal(C.isNewCard(d, cap({ hidden: true, last4: undefined })), false);
});

test('Quick add note: shown for a new card (not for a learned one, a transfer, or no capture)', async () => {
  reset(); const C = await fresh();
  const note = 'New card ••9135 — choose its account; Budget will remember it.';
  assert.equal(C.newCardHint(data(), cap()), note);
  assert.equal(C.newCardHint(data(), cap(), 'out'), note);
  assert.equal(C.newCardHint(data(), cap(), 'in'), note);
  assert.equal(C.newCardHint(data(), cap(), 'transfer'), null);
  assert.equal(C.newCardHint(data({ 'card:9135': 'a2' }), cap()), null);
  assert.equal(C.newCardHint(data({ 'card:9135': 'a3' }), cap()), note, 'learned to an account since closed: asks again');
  assert.equal(C.newCardHint(data(), null), null);
  assert.equal(C.newCardHint(data(), cap({ last4: '' })), null);
});

test('cardSeeds: a last 4 held by exactly one open account name; not years, not ambiguous, not closed, not the word match', async () => {
  reset(); const C = await fresh();
  const accounts = [acct('a1', 'Rewards Visa 9135'), acct('a2', 'Maple Chequing'), acct('a3', 'Savings 2025'), acct('a4', 'Joint 1234'), acct('a5', 'Old 1234 card'),
    acct('a6', 'Amex 5555', { closed: 1 }), acct('a7', 'Acct 123456'), acct('a8', 'TD x2468'), acct('a9', 'Taught 9999')];
  const d = data({ 'card:9999': 'a2' }, accounts);
  assert.deepEqual(C.cardSeeds(d), { '9135': 'a1', '2468': 'a8' });
  // Purchases waiting: their last 4 count too (a year-like one included, since it's a real card); the
  // word match (a Rewards card ending 8888 and the "Rewards Visa 9135" account) doesn't.
  const caps = [cap({ last4: '2025' }), cap({ last4: '8888', card: 'Rewards Mastercard' }), cap({ last4: '1234' }), cap({ hidden: true, last4: undefined })];
  assert.deepEqual(C.cardSeeds(d, caps), { '9135': 'a1', '2468': 'a8', '2025': 'a3' });
  assert.equal(C.cardSeeds(data({ 'cards:seeded': '1' }, accounts)), null, 'done once per budget');
  assert.deepEqual(C.cardSeeds(data({}, [acct('b1', 'Chequing')])), {});
});

test('seedCards: writes the learned cards then cards:seeded, once; a forgotten card stays forgotten', async () => {
  reset(); const C = await fresh();
  const accounts = [acct('a1', 'Rewards Visa 9135'), acct('a2', 'Maple Chequing')];
  await C.seedCards(data({}, accounts));
  assert.deepEqual(S.setPrefs, [['card:9135', 'a1'], ['cards:seeded', '1']]);
  // Idempotent: the same page again (data not reloaded yet) and the next data (with the marker) do nothing.
  await C.seedCards(data({}, accounts));
  await C.seedCards(data({ 'card:9135': 'a1', 'cards:seeded': '1' }, accounts));
  assert.equal(S.setPrefs.length, 2);
  // A new page after "Forget": the marker is still there, so nothing comes back.
  reset(); const C2 = await fresh();
  await C2.seedCards(data({ 'cards:seeded': '1' }, accounts));
  assert.deepEqual(S.setPrefs, []);
});

test('seedCards: nothing to learn still writes the marker; failures do not loop', async () => {
  reset(); const C = await fresh();
  await C.seedCards(data({}, [acct('a2', 'Maple Chequing')]));
  assert.deepEqual(S.setPrefs, [['cards:seeded', '1']]);
  reset({ failPref: true }); const C2 = await fresh();
  await C2.seedCards(data({}, [acct('a1', 'Visa 9135')]));
  await C2.seedCards(data({}, [acct('a1', 'Visa 9135')]));
  assert.equal(S.setPrefs.length, 1, 'tried once this page');
});

test('seedCards waits for the budget\'s settings (first sync) and skips people who cannot change settings', async () => {
  const accounts = [acct('a1', 'Visa 9135')];
  reset({ syncState: { lastSync: null } }); let C = await fresh();
  await C.seedCards(data({}, accounts));
  assert.deepEqual(S.setPrefs, [], 'server budget before its first sync');
  S.syncState.lastSync = 5;
  await C.seedCards(data({}, accounts));
  assert.deepEqual(S.setPrefs, [['card:9135', 'a1'], ['cards:seeded', '1']], 'runs once synced');
  reset({ syncState: { lastSync: null }, local: true }); C = await fresh();
  await C.seedCards(data({}, accounts));
  assert.equal(S.setPrefs.length, 2, 'offline budget: right away');
  reset({ canChange: false }); C = await fresh();
  await C.seedCards(data({}, accounts));
  assert.deepEqual(S.setPrefs, [], '"Add purchases" can\'t write settings');
});

test('logConfirmed: a new card is not logged to a guessed account; one toast with Choose', async () => {
  reset(); const C = await fresh();
  const toasts = [], opened = [];
  const toast = (m, o) => toasts.push([m, o]);
  const c = cap({ confirm: 'cg' });
  // "Rewards Visa" shares a word with the card and Maple Chequing is the fallback default: neither is used.
  await C.logConfirmed(data(), [c], toast, null, x => opened.push(x.id));
  assert.deepEqual(S.puts, []);
  assert.deepEqual(S.finished, [], 'still waiting on the phone');
  assert.equal(toasts.length, 1);
  assert.match(toasts[0][0], /^New card ••9135: choose its account to log \$-?12\.50 at /);
  assert.equal(toasts[0][1].plain, true);
  assert.equal(toasts[0][1].action.label, 'Choose');
  toasts[0][1].action.fn();
  assert.deepEqual(opened, ['c1']);
  // The next pass (the list changes) doesn't toast again.
  await C.logConfirmed(data(), [c], toast, null, () => {});
  assert.equal(toasts.length, 1);
  // A name match alone (account "Visa 9135", no setting) still asks.
  await C.logConfirmed(data({}, [acct('a9', 'Visa 9135')]), [cap({ id: 'c2', confirm: 'cg' })], toast);
  assert.deepEqual(S.puts, []);
  assert.equal(toasts.length, 2);
  assert.equal(toasts[1][1].action, undefined, 'no Choose without a way to open it');
});

test('logConfirmed: a learned card logs to its account as before; no card number uses the default', async () => {
  reset(); const C = await fresh();
  const toasts = [];
  await C.logConfirmed(data({ 'card:9135': 'a2' }), [cap({ confirm: 'cg' })], (m, o) => toasts.push([m, o]));
  assert.equal(S.puts.length, 1);
  assert.equal(S.puts[0][1].account_id, 'a2');
  assert.equal(S.puts[0][1].id, 'cap-c1');
  assert.deepEqual(S.finished, ['c1']);
  assert.match(toasts[0][0], /^Logged /);
  assert.equal(typeof toasts[0][1].undo, 'function');
  reset(); const C2 = await fresh();
  await C2.logConfirmed(data(), [cap({ id: 'c3', last4: '', card: '', confirm: 'cg' })], () => {});
  assert.equal(S.puts[0]?.[1].account_id, 'a1', 'first open non-credit account');
  // A category that's gone: nothing logged, no new-card toast either.
  reset(); const C3 = await fresh(); const t3 = [];
  await C3.logConfirmed(data(), [cap({ confirm: 'gone' })], m => t3.push(m));
  assert.deepEqual([S.puts, t3], [[], []]);
});

test('captureDraft: a confirmed purchase opens Quick add with that category (if it still exists)', async () => {
  reset(); const C = await fresh();
  assert.equal(C.captureDraft(data(), cap({ confirm: 'cg' })).category_id, 'cg');
  assert.equal(C.captureDraft(data(), cap({ confirm: 'gone' })).category_id, undefined);
  assert.equal(C.captureDraft(data(), cap()).category_id, undefined);
});

test('learnedCards (Settings › Cards): sorted, open accounts only; empty hides the list', async () => {
  reset(); const C = await fresh();
  assert.deepEqual(C.learnedCards(data()), []);
  assert.deepEqual(C.learnedCards(data({ 'card:5555': 'a3' })), [], 'only a closed account: no list');
  assert.deepEqual(C.learnedCards(data({ 'card:9135': 'a2', 'card:2468': 'a1', 'card:5555': 'a3', 'cards:seeded': '1' })), [
    { last4: '2468', account_id: 'a1', name: 'Maple Chequing' },
    { last4: '9135', account_id: 'a2', name: 'Rewards Visa' },
  ]);
});
