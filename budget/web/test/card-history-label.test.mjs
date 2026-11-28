// The history / "Last:" line for learned cards (card:<last4> household settings), on the real store.js
// and Dexie over an in-memory IndexedDB (fake-indexeddb), as in cover-many.test.mjs:
// - teaching a card reads "Remembered card ••2468";
// - Forget in Settings › Cards (which deletes the setting) reads "Forgot card ••2468", not "Remembered";
// - Change to another account reads "Card ••2468 now logs to <account>" (falls back to "Remembered card"
//   when the account's name isn't known);
// - the toast's Undo of a Forget (which sets the card again) reads "Remembered card ••2468", and History's
//   Undo of the Forget reads "Undo: Forgot card ••2468" and brings the setting back.
// Run from budget/web:  node --test test/
import 'fake-indexeddb/auto';
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.__APP_VERSION__ = 'test'; globalThis.__CHANGELOG__ = [];
globalThis.window = globalThis;
globalThis.addEventListener ||= () => {};
const si = globalThis.setInterval; globalThis.setInterval = (...a) => { const t = si(...a); t.unref?.(); return t; };
const st = globalThis.setTimeout; globalThis.setTimeout = (...a) => { const t = st(...a); t.unref?.(); return t; };
const stubs = {
  'platform.js': `export const budgetId = () => 'main'; export const budgetDbName = () => 'budget-card-label-test';
    export const isLocal = () => false; export const isNative = false; export const haptic = () => {};
    export const apiFetch = async () => { throw new Error('offline'); }; export const webServerBudget = () => null; export const switchBudget = async () => {};`,
};
const hooks = `const stubs = ${JSON.stringify(stubs)};
export async function resolve(spec, ctx, next) {
  const f = spec.split('/').pop();
  if (spec.startsWith('.') && stubs[f] && ctx.parentURL?.includes('/src/')) return { url: 'data:text/javascript,' + encodeURIComponent(stubs[f]), shortCircuit: true };
  return next(spec, ctx);
}`;
register('data:text/javascript,' + encodeURIComponent(hooks));
const store = await import('../src/store.js');
const { db, setPref, remove, put, liveRows, historyList, undoBatch, labelFor } = store;

async function setup() {
  for (const t of ['accounts', 'household_prefs', 'history', 'outbox']) await db[t].clear();
  await put('accounts', { id: 'a1', name: 'Maple Chequing', type: 'checking' });
  await put('accounts', { id: 'a2', name: 'Rewards Visa', type: 'credit' });
  await liveRows('accounts');   // the app has the accounts loaded, as it does once any screen shows
  await db.history.clear(); await db.outbox.clear();
}
const last = async () => (await historyList(1))[0];

test('teach, change, forget: each reads what happened', async () => {
  await setup();
  await setPref('card:2468', 'a1');
  assert.equal((await last()).label, 'Remembered card ••2468');
  await setPref('card:2468', 'a2');
  assert.equal((await last()).label, 'Card ••2468 now logs to Rewards Visa');
  await setPref('card:2468', 'a2');
  assert.equal((await last()).label, 'Remembered card ••2468', 'saved again unchanged');
  await remove('household_prefs', 'card:2468');
  assert.equal((await last()).label, 'Forgot card ••2468');
});

test("the toast's Undo of a Forget sets the card again: reads Remembered", async () => {
  await setup();
  await setPref('card:2468', 'a1');
  await remove('household_prefs', 'card:2468');
  await setPref('card:2468', 'a1');   // Settings' toast undo
  assert.equal((await last()).label, 'Remembered card ••2468');
  assert.equal((await db.household_prefs.get('card:2468')).deleted, 0);
});

test("History's Undo of a Forget reads 'Undo: Forgot card' and brings the card back", async () => {
  await setup();
  await setPref('card:2468', 'a1');
  await remove('household_prefs', 'card:2468');
  const forgot = await last();
  assert.equal(forgot.label, 'Forgot card ••2468');
  await undoBatch(forgot.batch);
  assert.equal((await last()).label, 'Undo: Forgot card ••2468');
  const row = await db.household_prefs.get('card:2468');
  assert.equal(row.deleted, 0); assert.equal(row.value, 'a1');
});

test('labelFor: deleted card setting is Forgot; a change to an unknown account falls back to Remembered', async () => {
  await setup();
  const before = { id: 'card:9135', value: 'a1', deleted: 0 };
  assert.equal(labelFor('household_prefs', { ...before, deleted: 1 }, before), 'Forgot card ••9135');
  assert.equal(labelFor('household_prefs', { ...before, value: 'zz' }, before), 'Remembered card ••9135');
  assert.equal(labelFor('household_prefs', { ...before, value: 'a2' }, before), 'Card ••9135 now logs to Rewards Visa');
  assert.equal(labelFor('household_prefs', before, { ...before, deleted: 1 }), 'Remembered card ••9135', 'set again after a forget');
  assert.equal(labelFor('household_prefs', before, null), 'Remembered card ••9135');
});
