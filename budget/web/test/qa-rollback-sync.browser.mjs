// QA: sync against the REAL server (a private copy: QA_API=<port>, throwaway data), two browser profiles
// (two devices, real IndexedDB each), data layer only.
//  S1 ordinary two-device editing converges (random edits on both, some of the same rows);
//  S2 a sync answer that cannot be applied (a malformed row after good ones; the browser's transaction
//     aborted part way) leaves the device showing what storage holds, cursor and outbox as they were, and
//     the next sync recovers;
//  S3 a first download interrupted part way, then done again;
//  S4 a re-download (the server's copy "replaced"), whole and interrupted;
//  S5 the outbox after rolled-back saves holds the saved rows only, once each;
//  S6 a cold page reading every table while a sync apply, a save and a failing save overlap.
// After every stage: in-memory rows = storage (raw second connection) on each device.
//   QA_API=18474 node test/qa-rollback-sync.browser.mjs [another copy of budget/web]
import { harness } from './qa-rollback-lib.mjs';
const h = await harness({ apiPort: Number(process.env.QA_API) });
let checked = 0, bad = 0; const say = [];
const note = (ok, text) => { checked++; if (!ok) bad++; say.push((ok ? '  ok    ' : '  WRONG ') + text); };
/** Device state: in-memory vs storage, and a text of all live rows to compare devices. */
const state = page => page.evaluate(async () => { const QA = window.QA; const m = await QA.mem(), r = await QA.raw(); return { memVsRaw: QA.diff(m, r), rows: QA.TABLES.map(t => r[t]).join('\n'), outbox: JSON.parse(r.outbox), history: r.history.length, cursor: await QA.store.getMeta('cursor'), n: JSON.parse(r.transactions).length, err: QA.store.syncState.lastError, unhandled: window.__unhandled.length }; });
const sync = page => page.evaluate(async () => { await window.QA.store.sync(); return window.QA.store.syncState.lastError; });
const tamper = (ctx, path, fn) => ctx.route('**' + path, async route => { const resp = await route.fetch(); const j = await resp.json(); fn(j); await route.fulfill({ response: resp, json: j }); });
const converge = async (A, B, what) => {
  const errs = []; for (const p of [A, B, A, B]) { const e = await sync(p); if (e) errs.push(e); }
  const a = await state(A), b = await state(B);
  const why = [];
  if (errs.length) why.push('sync error: ' + errs[0]);
  if (a.memVsRaw.length) why.push('A in-memory != storage in ' + a.memVsRaw.join(','));
  if (b.memVsRaw.length) why.push('B in-memory != storage in ' + b.memVsRaw.join(','));
  if (a.rows !== b.rows) why.push(`the two devices differ (A ${a.n} transactions, B ${b.n})`);
  if (a.outbox.length || b.outbox.length) why.push(`outbox not empty (A ${a.outbox.length}, B ${b.outbox.length})`);
  if (a.unhandled || b.unhandled) why.push('unhandled rejection');
  note(!why.length, `${what}: ${why.length ? why.join('; ') : `both devices hold the same ${a.n} transactions, outboxes empty`}`);
  return a;
};
try {
  const ctxA = await h.context({ native: false, deterministic: false }), ctxB = await h.context({ native: false, deterministic: false });
  const A = await h.blank(ctxA), B = await h.blank(ctxB);
  for (const p of [A, B]) await p.evaluate(async () => { await window.QA.store.bootstrapIfEmpty(); });
  // ---- S1 ----
  await A.evaluate(async () => { const QA = window.QA, s = QA.store;
    await s.putMany('accounts', [{ id: 'qa-chk', name: 'Demo Checking', type: 'checking', on_budget: 1, sort: 0 }, { id: 'qa-sav', name: 'Demo Savings', type: 'savings', on_budget: 1, sort: 1 }, { id: 'qa-visa', name: 'Visa Demo', type: 'credit', on_budget: 1, sort: 2 }], 'seed');
    await s.putMany('category_groups', [{ id: 'qa-g', name: 'Demo everyday', sort: 9 }], 'seed');
    await s.putMany('categories', [{ id: 'qa-groc', group_id: 'qa-g', name: 'Groceries', sort: 0 }, { id: 'qa-fuel', group_id: 'qa-g', name: 'Fuel', sort: 1 }], 'seed');
    await s.putMany('transactions', [QA.tx('qa-t1', 'qa-chk', 500000, QA.P1 + '-01', null, 'Starting balance'), QA.tx('qa-t2', 'qa-chk', -18000, QA.M + '-01', 'qa-groc')], 'seed');
    await s.assign('qa-groc', QA.M, 10000); await s.assign('qa-fuel', QA.M, 20000); });
  await converge(A, B, 'S1 first data from A reaches B');
  for (let round = 0; round < 5; round++) {
    for (const [dev, p] of [['a', A], ['b', B]]) await p.evaluate(async ({ dev, round }) => { const QA = window.QA, s = QA.store, db = QA.db;
      let x = (round * 7 + (dev === 'a' ? 1 : 2)) * 2654435761 >>> 0; const rnd = () => { x += 0x6D2B79F5; let t = x; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; const int = n => Math.floor(rnd() * n);
      const all = (await db.transactions.toArray()).map(r => r.id).sort();
      for (let i = 0; i < 14; i++) { const k = int(8);
        if (k < 3) await s.put('transactions', QA.tx(`qa-${dev}${round}-${i}`, ['qa-chk', 'qa-sav', 'qa-visa'][int(3)], -1 - int(9000), QA.M + '-1' + int(9), ['qa-groc', 'qa-fuel'][int(2)], 'Demo ' + dev));
        else if (k === 3) { const r = await db.transactions.get(all[int(all.length)]); await s.put('transactions', { ...r, amount: -1 - int(5000), payee: 'Edited on ' + dev }); }   // sometimes the same row on both
        else if (k === 4) await s.remove('transactions', all[int(all.length)]);
        else if (k === 5) await s.assign(['qa-groc', 'qa-fuel'][int(2)], QA.M, int(50000));
        else if (k === 6) await s.transfer({ from_account_id: 'qa-chk', to_account_id: 'qa-sav', amount: 1 + int(9000), date: QA.M + '-20' });
        else await s.setPref('demo:' + int(4), dev + round + i); }
    }, { dev, round });
    await converge(A, B, `S1 round ${round + 1}: 14 edits on each device, then sync`);
  }
  // ---- S2 ----
  for (const how of ['a malformed row after the good ones', "the browser's transaction aborted at its 2nd transaction row"]) {
    await A.evaluate(async how => { const QA = window.QA, s = QA.store; const tag = how.length; for (let i = 0; i < 5; i++) await s.put('transactions', QA.tx(`qa-s2-${tag}-${i}`, 'qa-chk', -700 - i, QA.M + '-21', 'qa-fuel', 'Demo from A')); await s.assign('qa-fuel', QA.M, 33300 + tag); }, how);
    await sync(A);
    await ctxB.route('**/api/sync', r => r.abort());
    await B.evaluate(async how => { const QA = window.QA, s = QA.store; const tag = how.length; for (let i = 0; i < 3; i++) await s.put('transactions', QA.tx(`qa-s2b-${tag}-${i}`, 'qa-sav', -5 - i, QA.M + '-22', 'qa-groc', 'Demo from B')); await QA.mem(); }, how);
    await ctxB.unroute('**/api/sync');
    const b0 = await state(B);
    if (how.startsWith('a malformed')) await tamper(ctxB, '/api/sync', j => { (j.changes.household_prefs ||= []).push({ value: 'no id' }); });
    const r = await B.evaluate(async how => { const QA = window.QA; const off = how.startsWith('a malformed') ? null : QA.failNth('transactions', 2, 'abort'); const reads = QA.mem(); await QA.store.sync(); await reads; const fired = off ? off() : true; return { err: QA.store.syncState.lastError, fired }; }, how);
    await ctxB.unroute('**/api/sync');
    const b1 = await state(B);
    const why = [];
    if (!r.err) why.push('the sync reported no error'); if (!r.fired) why.push('the failure was not injected');
    if (b1.memVsRaw.length) why.push('in-memory != storage in ' + b1.memVsRaw.join(','));
    if (b1.rows !== b0.rows) why.push('storage changed'); if (b1.cursor !== b0.cursor) why.push('cursor moved');
    if (b1.outbox.join() !== b0.outbox.join()) why.push(`outbox changed (${b0.outbox.length} -> ${b1.outbox.length})`);
    if (b1.history !== b0.history) why.push('History changed');
    note(!why.length, `S2 sync apply fails (${how}): ${why.length ? why.join('; ') : `error "${String(r.err).slice(0, 60)}"; memory = storage, storage, cursor, History as before, outbox still ${b1.outbox.length}`}`);
    await converge(A, B, 'S2 the next sync recovers');
  }
  // ---- S3 ----
  for (const how of ['a malformed row in the last table', "the browser's transaction aborted at the 3rd transaction row"]) {
    const ctxC = await h.context({ native: false, deterministic: false }); const C = await h.blank(ctxC);
    if (how.startsWith('a malformed')) await tamper(ctxC, '/api/bootstrap', j => { j.data.household_prefs.push({ value: 'no id' }); });
    const r = await C.evaluate(async how => { const QA = window.QA; const off = how.startsWith('a malformed') ? null : QA.failNth('transactions', 3, 'abort'); const reads = QA.mem().then(() => null, e => e.name); let err = null; try { await QA.store.bootstrapIfEmpty(); } catch (e) { err = e.name; } const rd = await reads; const fired = off ? off() : true; return { err, fired, rd }; }, how);
    await ctxC.unroute('**/api/bootstrap');
    const c1 = await state(C); const why = [];
    if (!r.err) why.push('the download reported no error'); if (!r.fired) why.push('not injected'); if (r.rd) why.push('a screen read rejected: ' + r.rd);
    if (c1.memVsRaw.length) why.push('in-memory != storage in ' + c1.memVsRaw.join(','));
    if (c1.rows.replace(/[\[\]\n]/g, '') !== '') why.push('part of the download stayed in storage'); if (c1.cursor !== undefined) why.push('cursor set');
    note(!why.length, `S3 first download interrupted (${how}): ${why.length ? why.join('; ') : `error ${r.err}; storage and memory both empty, no cursor`}`);
    await C.evaluate(async () => { await window.QA.store.bootstrapIfEmpty(); });
    await converge(A, C, 'S3 the download done again is whole');
    await ctxC.close();
  }
  // ---- S4 ----
  await B.evaluate(async () => { const QA = window.QA; await QA.store.put('transactions', QA.tx('qa-s4-1', 'qa-chk', -4100, QA.M + '-23', 'qa-groc', 'Demo before re-download')); });
  await tamper(ctxB, '/api/sync', j => { j.epoch = 'qa-other-epoch'; j.conflicts = 0; });
  let e4 = await sync(B); await ctxB.unroute('**/api/sync');
  let b4 = await state(B);
  note(!e4 && !b4.memVsRaw.length && b4.rows.includes('qa-s4-1'), `S4 re-download: ${e4 ? 'error ' + e4 : 'no error'}; in-memory ${b4.memVsRaw.length ? '!= storage in ' + b4.memVsRaw.join(',') : '= storage'}; the change made just before it ${b4.rows.includes('qa-s4-1') ? 'is there' : 'IS MISSING'}`);
  await converge(A, B, 'S4 after the re-download');
  await B.evaluate(async () => { const QA = window.QA; await QA.store.put('transactions', QA.tx('qa-s4-2', 'qa-chk', -4200, QA.M + '-23', 'qa-groc', 'Demo before interrupted re-download')); });
  await tamper(ctxB, '/api/sync', j => { j.epoch = 'qa-other-epoch-2'; j.conflicts = 0; });
  await tamper(ctxB, '/api/bootstrap', j => { j.data.household_prefs.push({ value: 'no id' }); });
  e4 = await B.evaluate(async () => { const QA = window.QA; const reads = QA.mem(); await QA.store.sync(); await reads; return QA.store.syncState.lastError; });
  await ctxB.unroute('**/api/sync'); await ctxB.unroute('**/api/bootstrap');
  b4 = await state(B);
  note(!!e4 && !b4.memVsRaw.length, `S4 re-download interrupted in its download: error "${String(e4).slice(0, 50)}"; in-memory ${b4.memVsRaw.length ? '!= storage in ' + b4.memVsRaw.join(',') : '= storage'} (${b4.n} transactions on the device meanwhile)`);
  await converge(A, B, 'S4 the next sync after the interrupted re-download');
  const a4 = await state(A); note(a4.rows.includes('qa-s4-2'), 'S4 the change made before the interrupted re-download reached the other device');
  // ---- S5 ----
  await ctxA.route('**/api/sync', r => r.abort());
  const s5 = await A.evaluate(async () => { const QA = window.QA, s = QA.store; const off = QA.failMarked(); const res = [];
    const o0 = await QA.db.outbox.count();
    await s.put('transactions', QA.tx('qa-s5-ok1', 'qa-chk', -1, QA.M + '-24', 'qa-groc'));
    await s.atomically(async () => { await s.put('transactions', QA.tx('qa-s5-bad1', 'qa-chk', -2, QA.M + '-24', 'qa-groc')); await s.assign('qa-groc', QA.M, 987654); throw new Error('closed'); }).catch(() => res.push('f'));
    await s.put('transactions', QA.tx('qa-s5-bad2', 'qa-chk', -3, QA.M + '-24', 'qa-groc', 'x', { memo: 'QAFAIL' })).catch(() => res.push('f'));
    await s.putMany('transactions', [QA.tx('qa-s5-bad3', 'qa-chk', -4, QA.M + '-24', 'qa-groc'), QA.tx('qa-s5-bad4', 'qa-chk', -4, QA.M + '-24', 'qa-groc', 'x', { memo: 'QAFAIL' })], 'Import 2').catch(() => res.push('f'));
    await s.atomically(async () => { await s.put('transactions', QA.tx('qa-s5-ok2', 'qa-sav', -5, QA.M + '-24', 'qa-fuel')); await s.setPref('demo:s5', 'kept'); });
    off(); const ob = (await QA.db.outbox.toArray()).slice(o0).map(o => o.row_id).join();
    return { failed: res.length, ob, memVsRaw: QA.diff(await QA.mem(), await QA.raw()) }; });
  note(s5.failed === 3 && s5.ob === 'qa-s5-ok1,qa-s5-ok2,demo:s5' && !s5.memVsRaw.length, `S5 two saves and three rolled-back saves while the server is out of reach: outbox gained [${s5.ob}] (expected the 3 saved rows, once each); in-memory ${s5.memVsRaw.length ? '!=' : '='} storage`);
  await ctxA.unroute('**/api/sync');
  const a5 = await converge(A, B, 'S5 then sync');
  note(['qa-s5-ok1', 'qa-s5-ok2'].every(x => a5.rows.includes(x)) && !a5.rows.includes('qa-s5-bad'), 'S5 the saved rows reached the other device, the rolled-back ones did not');
  // ---- S6 ----
  for (let round = 0; round < 6; round++) {
    await A.evaluate(async round => { const QA = window.QA, s = QA.store; await s.putMany('transactions', Array.from({ length: 30 }, (_, i) => QA.tx(`qa-s6-${round}-${i}`, 'qa-visa', -10 - i, QA.M + '-25', 'qa-fuel', 'Demo S6')), 'Import 30'); await s.assign('qa-fuel', QA.M, 1000 + round); await s.setPref('demo:s6', 'r' + round); }, round);
    await sync(A);
    await h.reload(B);
    const r = await B.evaluate(async round => { const QA = window.QA, s = QA.store; const later = (fn, ms) => new Promise((res, rej) => setTimeout(() => fn().then(res, rej), ms));
      const all = Promise.all([later(() => s.sync(), round % 3), later(() => QA.mem(), (round + 1) % 3), later(() => QA.mem(), 3), later(() => s.put('transactions', QA.tx('qa-s6b-' + round, 'qa-chk', -77, QA.M + '-26', 'qa-groc')), round % 4),
        later(() => s.atomically(async () => { await s.put('transactions', QA.tx('qa-s6bad-' + round, 'qa-chk', -99999, QA.M + '-26', 'qa-groc')); await s.assign('qa-groc', QA.M, 777777); throw new Error('closed'); }).then(() => 'did not fail', () => null), (round + 2) % 4)]);
      const done = await Promise.race([all, new Promise(r => setTimeout(() => r('HANG'), 20000))]);
      return done === 'HANG' ? 'hang' : done[4]; }, round);
    const b6 = await state(B);
    note(!r && !b6.memVsRaw.length && !b6.rows.includes('qa-s6bad') && !b6.unhandled, `S6 round ${round + 1} cold page: reads + sync apply + save + failing save overlap: ${r || 'settled'}; in-memory ${b6.memVsRaw.length ? '!= storage in ' + b6.memVsRaw.join(',') : '= storage'}`);
    await converge(A, B, `S6 round ${round + 1} then sync`);
  }
} catch (e) { console.log('error: ' + (e.stack || e.message)); bad++; } finally { await h.close(); }
for (const l of say) console.log(l.slice(0, 500));
console.log(`checked ${checked}, bad ${bad}  [${h.root}]`);
process.exit(bad ? 1 : 0);
