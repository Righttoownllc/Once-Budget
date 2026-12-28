// QA (independent tester), store.js rollback fix. Real store.js on real Dexie over fake-indexeddb.
// Fictional data only. Run from budget/web:  node --no-warnings --test test/qa-rollback-stream.test.mjs
// The real-browser checks are the test/qa-rollback-*.browser.mjs scripts (headless Chromium, real IndexedDB).
import 'fake-indexeddb/auto';
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.__APP_VERSION__ = 'test'; globalThis.__CHANGELOG__ = [];
globalThis.window = globalThis;
globalThis.addEventListener ||= () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent ||= class { constructor(t, o) { this.type = t; Object.assign(this, o); } };
Object.defineProperty(globalThis, 'navigator', { value: { onLine: false }, configurable: true, writable: true });
const si = globalThis.setInterval; globalThis.setInterval = (...a) => { const t = si(...a); t.unref?.(); return t; };
const st = globalThis.setTimeout; globalThis.setTimeout = (fn, ms, ...a) => { if (ms >= 1000) return 0; const t = st(fn, ms, ...a); t.unref?.(); return t; };
const stubs = {
  'platform.js': `export const budgetId = () => 'main'; export const budgetDbName = () => 'budget-qa-rollback-stream';
    export const isLocal = () => true; export const isNative = true; export const haptic = () => {};
    export const apiFetch = async () => { throw new Error('offline'); };
    export const webServerBudget = () => null; export const switchBudget = async () => {};`,
};
const hooks = `const stubs = ${JSON.stringify(stubs)};
export async function resolve(spec, ctx, next) {
  const f = spec.split('/').pop();
  if (spec.startsWith('.') && stubs[f] && ctx.parentURL?.includes('/src/')) return { url: 'data:text/javascript,' + encodeURIComponent(stubs[f]), shortCircuit: true };
  return next(spec, ctx);
}`;
register('data:text/javascript,' + encodeURIComponent(hooks));
const store = await import('../src/store.js');
const { db, assign, atomically, liveRows } = store;
const M = '2026-11';
const is = (got, want, what) => assert.ok(got === want, `${what}: ${got}, expected ${want}`);
/** Drops the page's copy of budget_months the only way the app can: a change that is rolled back. */
const dropCopy = () => atomically(async () => { await assign('qa-drop', M, 1); throw new Error('rolled back on purpose'); }).catch(() => {});

test('QA-S1. after a rolled-back change, an assignment stream (Fill to targets) and a screen read: the read is right once it finishes', async () => {
  await db.budget_months.clear();
  await db.budget_months.bulkPut(Array.from({ length: 300 }, (_, i) => ({ id: 'old' + i, category_id: 'old' + i, month: '2020-01', assigned: i, deleted: 0, updated_at: 1 })));
  await liveRows('budget_months');
  await dropCopy();
  const stream = (async () => { for (let i = 0; i < 40; i++) await assign('cat' + i, M, 100 + i); })();
  const rows = await liveRows('budget_months');
  await stream;
  const after = await liveRows('budget_months'), stored = (await db.budget_months.toArray()).filter(r => !r.deleted);
  is(after.length, stored.length, 'rows in memory after the stream');
  is(after.filter(r => r.month === M).reduce((s, r) => s + r.assigned, 0), stored.filter(r => r.month === M).reduce((s, r) => s + r.assigned, 0), 'assigned in memory after the stream');
  assert.ok(rows.length >= 300, 'the read returned the table');
});

// Not here: the slowdown of such a stream (every save makes the waiting read start over, and waits for it)
// shows only on a real browser's IndexedDB, where a read and the next save queue behind each other;
// fake-indexeddb reads once. It is measured in test/qa-rollback-race.browser.mjs (C3).
