// QA: the two places where the fix reads storage more often than v1.75.9, at a realistic size
// (15,000 transactions, 2,400 assignments = 5 years x 40 categories), headless Chromium, data layer only,
// as the Android app offline. Medians of REPS runs.
//  K1 cold open while a sync-style apply lands (one transaction writing 50 transactions and 5 assignments):
//     time for the first loadAll(), and how often each table was read.
//  K2 "Fill to targets" (40 assignments, one after another) started while the page's copy of the
//     assignments is not there (right after a rolled-back save, before the redraw has read it again):
//     time for the 40 saves, when the screen's read finished, how often storage was read.
//  K3 the same Fill to targets on a warm page (the ordinary case).
//   node test/qa-rollback-cold.browser.mjs [another copy of budget/web] [reps]
import { harness } from './qa-rollback-lib.mjs';
const REPS = Number(process.argv[3]) || 7;
const h = await harness({ apiPort: 9 });
const med = a => { const s = [...a].sort((x, y) => x - y); return s[(s.length - 1) >> 1]; };
try {
  const ctx = await h.context({ native: true }); const page = await h.blank(ctx);
  await page.evaluate(async () => { const QA = window.QA, s = QA.store; await QA.seed();
    await s.putMany('transactions', Array.from({ length: 15000 }, (_, i) => QA.tx('big' + i, 'chk', -100 - (i % 500), QA.P1 + '-0' + (1 + i % 9), 'fuel', 'Demo Big ' + i)), 'big');
    await s.putMany('categories', Array.from({ length: 40 }, (_, i) => ({ id: 'c' + i, group_id: 'g', name: 'Demo category ' + i, sort: 10 + i })), 'big');
    const bm = []; for (let y = 0; y < 60; y++) for (let c = 0; c < 40; c++) bm.push({ id: `bm${y}-${c}`, category_id: 'c' + c, month: QA.B.addMonths('2021-01', y), assigned: 1000 + c });
    await s.putMany('budget_months', bm, 'big'); });
  const k1 = { ms: [], tx: [], bm: [] }, k2 = { stream: [], read: [], reads: [] }, k3 = { stream: [] };
  for (let rep = 0; rep < REPS; rep++) {
    await h.reload(page);
    const a = await page.evaluate(async rep => { const QA = window.QA, { db, B } = QA; const n = {};
      for (const t of ['transactions', 'budget_months']) { const o = db[t].toArray.bind(db[t]); n[t] = 0; db[t].toArray = (...x) => { n[t]++; return o(...x); }; }
      const apply = db.transaction('rw', QA.TABLES.map(t => db[t]).concat(db.outbox, db.meta), async () => { for (let i = 0; i < 50; i++) await db.transactions.put({ ...QA.tx(`k1-${rep}-${i}`, 'chk', -5, QA.M + '-07', 'groc', 'Demo Sync'), deleted: 0, updated_at: Date.now() }); for (let i = 0; i < 5; i++) await db.budget_months.put({ id: `k1bm-${i}`, category_id: 'c' + i, month: QA.M, assigned: rep, deleted: 0, updated_at: Date.now() }); await db.meta.put({ key: 'cursor', value: rep }); });
      const t0 = performance.now(); await B.loadAll(); const ms = performance.now() - t0; await apply;
      const bad = QA.diff(await QA.mem(), await QA.raw()).length;
      return { ms, tx: n.transactions, bm: n.budget_months, bad }; }, rep);
    if (a.bad) console.log('  K1 WRONG: in-memory != storage');
    k1.ms.push(a.ms); k1.tx.push(a.tx); k1.bm.push(a.bm);
    const b = await page.evaluate(async rep => { const QA = window.QA, { db, B, store } = QA; await B.loadAll();
      let reads = 0; const o = db.budget_months.toArray.bind(db.budget_months); db.budget_months.toArray = (...x) => { reads++; return o(...x); };
      // warm first (K3), then after a rolled-back save (K2)
      let t0 = performance.now(); store.beginBatch('Fill to targets'); try { for (let c = 0; c < 40; c++) await store.assign('c' + c, QA.M, 5000 + rep + c); } finally { store.endBatch(); } const warm = performance.now() - t0;
      const off = QA.failNth('budget_months', 2, 'abort');
      // the redraw a screen does when told of the failed save, and the person's next tap landing with it
      let readMs = null; const un = store.subscribe(() => { if (readMs === null) { readMs = -1; const t = performance.now(); B.loadAll().then(() => { readMs = performance.now() - t; }); } });
      reads = 0;
      const failed = store.atomically(async () => { await store.assign('c0', QA.M, 1); await store.assign('c1', QA.M, 1); }).then(() => 'did not fail', () => null);
      await failed; off();
      t0 = performance.now(); store.beginBatch('Fill to targets'); try { for (let c = 0; c < 40; c++) await store.assign('c' + c, QA.M, 6000 + rep + c); } finally { store.endBatch(); } const cold = performance.now() - t0;
      while (readMs === null || readMs < 0) await QA.wait(10); un();
      const bad = QA.diff(await QA.mem(), await QA.raw()).length;
      return { warm, cold, readMs, reads, bad }; }, rep);
    if (b.bad) console.log('  K2 WRONG: in-memory != storage');
    k2.stream.push(b.cold); k2.read.push(b.readMs); k2.reads.push(b.reads); k3.stream.push(b.warm);
  }
  console.log(`[${h.root}] medians of ${REPS}`);
  console.log(`  K1 cold open while a sync apply lands: first loadAll ${med(k1.ms).toFixed(0)} ms; storage reads: transactions ${med(k1.tx)}, assignments ${med(k1.bm)}`);
  console.log(`  K2 Fill to targets (40) right after a rolled-back save: the 40 saves ${med(k2.stream).toFixed(0)} ms; the screen's read finished after ${med(k2.read).toFixed(0)} ms; assignments read from storage ${med(k2.reads)} times`);
  console.log(`  K3 Fill to targets (40) on a warm page: ${med(k3.stream).toFixed(0)} ms`);
} catch (e) { console.log('error: ' + (e.stack || e.message)); } finally { await h.close(); }
