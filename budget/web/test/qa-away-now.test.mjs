// "<category> now $X" for purchases logged from tap to pay, with logConfirmed wired the way main.jsx wires it:
//     const run = l => logConfirmed(data, l, toast, …);  run(captures());  onCaptures(run);
// Each purchase's doneCapture() refreshes the capture list, which calls run() again while the first
// pass is still awaiting. QA found (headless Chromium and the Android WebView) that the nested pass
// logged the next purchase knowing nothing of the ones before it: 4 purchases of $12/$13/$14/$15 from
// $100.00 said "now $88.00 / $87.00 / $86.00 / $85.00" (really $88 / $75 / $61 / $46).
//
// What this proves now:
//   - the figure in each purchase's toast text (and its auto.available) is the category's true Available
//     right after that purchase, however the passes interleave: logConfirmed keeps what it wrote in one
//     list shared by all passes and works the figure out before it awaits anything else;
//   - so a lone purchase's toast (the only place the figure is still shown) is right even when the `data`
//     the pass was handed is older than purchases logged a moment ago;
//   - an undone purchase no longer counts for the next one.
// The "While you were away" rows no longer show these figures at all: the dialog draws one live line per
// category from the current data (views/Away.jsx; test/startup-summary.test.mjs covers that).
// Run from budget/web:  node --test test/qa-away-now.test.mjs
//
// store.js, platform.js, features.js and budget.js are stubs (as in learned-cards.test.mjs).
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const stubs = {
  'store.js': `const S = globalThis.__qn;
    export const setPref = async () => {}; export const put = async (t, r) => { await null; S.puts.push(r.id); return r; }; export const remove = async () => {};
    export const canChangeAll = () => true; export const canAddPurchases = () => true; export const actorName = () => 'Me'; export const syncState = { lastSync: 1 };`,
  'platform.js': `const S = globalThis.__qn;
    export const listCaptures = async () => S.queue.slice(); export const finishCapture = async id => { S.queue = S.queue.filter(c => c.id !== id); };
    export const onNative = () => () => {}; export const isNative = false; export const isLocal = () => true; export const callNative = async () => null;
    export const captureBudget = () => 'main'; export const budgetId = () => 'main'; export const BRIDGE_VERSION = 14;
    export const hasDismissedList = () => false; export const dismissedCaptures = async () => [];`,
  'features.js': `export const applyRules = () => ({ rule: null }); export const ruleKey = s => (s || '').toLowerCase(); export const getDefaultAccount = () => null;`,
  // available = assigned - what the transactions handed in spend in the category
  'budget.js': `export const payeeMemory = () => ({}); export const ym = () => '2026-12'; export const fmt = c => String(c);
    export const monthView = d => ({ groups: [{ rows: [{ id: 'groc', available: 10000 + d.txs.filter(t => t.category_id === 'groc').reduce((s, t) => s + t.amount, 0) }] }] });`,
};
register('data:text/javascript,' + encodeURIComponent(`const stubs = ${JSON.stringify(stubs)};
export async function resolve(spec, ctx, next) {
  const f = spec.split('/').pop();
  if (spec.startsWith('.') && stubs[f] && ctx.parentURL?.includes('/src/')) return { url: 'data:text/javascript,' + encodeURIComponent(stubs[f]), shortCircuit: true };
  return next(spec, ctx);
}`));
globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const S = globalThis.__qn = { queue: [], puts: [] };

const data = {
  accounts: [{ id: 'visa', name: 'Visa Demo', type: 'credit' }],
  categories: [{ id: 'groc', name: 'Groceries' }],
  prefs: { 'card:4242': 'visa', 'cards:seeded': '1' }, rules: [], txs: [],
};
const cap = (n, amount) => ({ id: 'q' + n, amount, merchant: 'DEMO SHOP ' + n, card: 'Visa Demo', last4: '4242', postedAt: 1000 + n, hidden: false, confirm: 'groc' });

test('four purchases confirmed from notifications: each "now" counts the ones logged before it (wired as in main.jsx)', async () => {
  const C = await import('../src/captures.js?qa-now');
  S.queue = [cap(1, 1200), cap(2, 1300), cap(3, 1400), cap(4, 1500)];
  const said = [];
  const toast = (msg, opts) => { said.push({ id: opts.auto.id, available: opts.auto.available, msg, undo: opts.undo }); };
  const run = l => C.logConfirmed(data, l, toast);      // main.jsx: the data it has when the list changes
  C.onCaptures(run);
  const settle = async n => { for (let i = 0; i < 200 && (S.queue.length || said.length < n); i++) await new Promise(r => setTimeout(r, 5)); };
  await C.refreshCaptures();                             // the page opens: the phone's queue is read, run() is called
  await settle(4);
  assert.ok(S.puts.join() === 'cap-q1,cap-q2,cap-q3,cap-q4', 'each purchase is written once: ' + S.puts.join());
  const by = Object.fromEntries(said.map(s => [s.id, s]));
  assert.ok(said.length === 4, 'one notice per purchase: ' + said.length);
  // $100.00 - 12 = 88; - 13 = 75; - 14 = 61; - 15 = 46
  const got = ['q1', 'q2', 'q3', 'q4'].map(q => by['cap:' + q].available).join();
  assert.ok(got === '8800,7500,6100,4600', 'Available after each purchase: ' + got);
  for (const [q, now] of [['q1', 8800], ['q2', 7500], ['q3', 6100], ['q4', 4600]])
    assert.ok(by['cap:' + q].msg.endsWith(' · Groceries now ' + now), 'the toast text says the same: ' + by['cap:' + q].msg);

  // A lone purchase a moment later, while the page still holds the data from before all of them (the
  // reload has not landed): its toast is the one the user reads, and it states the true Available.
  S.queue = [cap(5, 1600)];
  await C.refreshCaptures();
  await settle(5);
  assert.ok(said[4].id === 'cap:q5' && said[4].available === '3000', 'lone purchase: $46.00 - 16 = $30.00, got ' + said[4].available);
  assert.ok(said[4].msg === 'Logged -1600 at Demo Shop 5 · Groceries now 3000', 'its toast: ' + said[4].msg);

  // Undo on that toast, then another purchase: the undone one is not counted.
  await said[4].undo();
  S.queue = [cap(6, 100)];
  await C.refreshCaptures();
  await settle(6);
  assert.ok(said[5].id === 'cap:q6' && said[5].available === '4500', 'after the Undo: $46.00 - 1 = $45.00, got ' + said[5].available);

  // Once the page's data has the purchases (with a tip on one), the data is what counts, not the copies kept here.
  const fresh = { ...data, txs: [{ id: 'cap-q1', category_id: 'groc', amount: -2000 }, { id: 'cap-q2', category_id: 'groc', amount: -1300 }, { id: 'cap-q3', category_id: 'groc', amount: -1400 }, { id: 'cap-q4', category_id: 'groc', amount: -1500 }, { id: 'cap-q6', category_id: 'groc', amount: -100 }] };
  await C.logConfirmed(fresh, [cap(7, 700)], toast);
  assert.ok(said[6].available === '3000', 'with a $8.00 tip on the first: 100 - 20 - 13 - 14 - 15 - 1 - 7 = $30.00, got ' + said[6].available);
});
