// QA: overlapping reads, writes and failing saves on real IndexedDB (headless Chromium), data layer only.
//  C1  a page that has read nothing yet (cold): liveRows on every table while ordinary saves, a
//      sync-style apply (one transaction over every table, as store.js doSync), and four failing saves
//      overlap, started in a random order a few ms apart. Once all settle: nothing hangs, the reads
//      finished, in-memory rows = storage (raw second connection), every committed row is there, no
//      row of a failed save is, History and outbox hold the committed rows only, no unhandled rejection.
//  C2  a warm page: 60 saves at once, about 4 in 10 failing.
//  C3  a long unbroken stream of single saves to one table while a cold liveRows waits: when does the
//      read finish, how many times was storage read, and is what it then holds right?
//  C4  atomically() whose function awaits something that is not the database (so the browser commits
//      early and store.js is told it failed): storage, memory, the next save.
//   node test/qa-rollback-race.browser.mjs [another copy of budget/web] [C1 rounds]
import { harness } from './qa-rollback-lib.mjs';
const ROUNDS = Number(process.argv[3]) || 40;
const h = await harness({ apiPort: 9 });
let checked = 0, bad = 0; const say = [];
const note = (ok, text) => { checked++; if (!ok) { bad++; } if (!ok || text.startsWith('!')) say.push((ok ? '  ok    ' : '  WRONG ') + text.replace(/^!/, '')); };
try {
  const ctx = await h.context({ native: false });
  const page = await h.blank(ctx);
  await page.evaluate(async () => { const QA = window.QA; await QA.seed(); await QA.store.putMany('transactions', Array.from({ length: 400 }, (_, i) => QA.tx('base' + i, 'chk', -100 - i, QA.M + '-06', 'fuel', 'Demo Base')), 'seed'); });

  // ---- C1 ----
  const c1bad = {};
  for (let round = 0; round < ROUNDS; round++) {
    await h.reload(page);
    const r = await page.evaluate(async round => {
      const QA = window.QA, { store, db } = QA, T = QA.TABLES, M = QA.M; const hseq = async () => (await db.history.orderBy('seq').last())?.seq || 0;
      let s = (round + 1) * 2654435761 >>> 0; const rnd = () => { s += 0x6D2B79F5; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
      const off = QA.failMarked(); const k = 'r' + round + '-';
      const h0 = await hseq(), o0 = await db.outbox.count();
      const later = fn => new Promise((res, rej) => setTimeout(() => fn().then(res, rej), Math.floor(rnd() * 8)));
      const good = { // name -> [fn, rows it commits: [table, id]]
        put: [() => store.put('transactions', QA.tx(k + 'w1', 'chk', -111, M + '-07', 'groc')), 1],
        assign: [() => store.assign('pay', M, 100 + round), 1],
        putMany: [() => store.putMany('transactions', Array.from({ length: 10 }, (_, i) => QA.tx(k + 'm' + i, 'visa', -5 - i, M + '-08', 'fuel')), 'Import 10'), 10],
        cover: [() => store.atomically(async () => { await store.put('transactions', QA.tx(k + 'a1', 'chk', -1, M + '-09', 'groc')); await store.setPref('demo:' + k, 'x'); }), 2],
      };
      const syncApply = () => db.transaction('rw', T.map(t => db[t]).concat(db.outbox, db.meta), async () => {
        await db.outbox.where('seq').belowOrEqual(0).delete();
        for (let i = 0; i < 5; i++) await db.transactions.put({ ...QA.tx(k + 's' + i, 'sav', 700 + i, M + '-10', null, 'Demo Sync'), deleted: 0, updated_at: Date.now() });
        await db.categories.put({ id: k + 'cat', group_id: 'g', name: 'Synced ' + round, sort: 9, deleted: 0, updated_at: Date.now() });
        await db.household_prefs.put({ id: 'demo:sync', value: k, deleted: 0, updated_at: Date.now() });
        await db.meta.put({ key: 'cursor', value: round });
      });
      const failing = {
        'failing cover (abort at its 3rd write)': () => store.atomically(async () => { await store.put('transactions', QA.tx(k + 'f1', 'chk', -9999, M + '-11', 'groc')); await store.assign('groc', M, 999999); await store.put('transactions', QA.tx(k + 'f2', 'chk', -1, M + '-11', 'groc', 'x', { memo: 'QAFAIL' })); }),
        'failing single save': () => store.put('transactions', QA.tx(k + 'f3', 'chk', -8888, M + '-11', 'groc', 'x', { memo: 'QAFAIL' })),
        'failing sync apply (throws part way)': () => db.transaction('rw', T.map(t => db[t]).concat(db.outbox, db.meta), async () => { await db.transactions.put({ ...QA.tx(k + 'f4', 'sav', 7777, M + '-10', null), deleted: 0, updated_at: Date.now() }); await db.budget_months.where('month').equals(M).modify({ assigned: 123456 }); await db.accounts.put({ id: k + 'facct', name: 'Gold Demo', type: 'credit', deleted: 0, updated_at: 1 }); throw new Error('malformed'); }),
        'cover that throws after two writes': () => store.atomically(async () => { await store.put('transactions', QA.tx(k + 'f5', 'chk', -6666, M + '-11', 'fuel')); await store.assign('fuel', M, 555555); throw new Error('closed'); }),
        'failing import (abort at row 4)': () => store.putMany('transactions', Array.from({ length: 6 }, (_, i) => QA.tx(k + 'fm' + i, 'visa', -4444, M + '-08', 'fuel', 'x', i === 3 ? { memo: 'QAFAIL' } : {})), 'Import 6'),
      };
      const reads = []; for (let rep = 0; rep < 2; rep++) for (const t of T) reads.push(later(() => store.liveRows(t).then(x => x.length)));
      const goodP = Object.entries(good).map(([n, [fn]]) => later(fn).then(() => null, e => n + ' failed: ' + e.name));
      const syncP = later(syncApply).then(() => null, e => 'sync apply failed: ' + e.name);
      const failP = Object.entries(failing).map(([n, fn]) => later(fn).then(() => n + ' did NOT fail', () => null));
      const all = Promise.all([Promise.allSettled(reads), Promise.all(goodP), syncP, Promise.all(failP)]);
      const t0 = performance.now();
      const done = await Promise.race([all, new Promise(r => setTimeout(() => r(null), 20000))]);
      const ms = Math.round(performance.now() - t0);
      off();
      if (!done) return { hang: true };
      const [rd, gp, sp, fp] = done; const why = [...gp, sp, ...fp].filter(Boolean);
      if (rd.some(x => x.status !== 'fulfilled')) why.push('a read rejected: ' + rd.find(x => x.status !== 'fulfilled').reason?.name);
      await QA.wait(30);
      const mem = await QA.mem(), raw = await QA.raw();
      const d = QA.diff(mem, raw); if (d.length) why.push('in-memory != storage in ' + d.join(','));
      const ids = new Set(JSON.parse(raw.transactions).map(x => x.id));
      const want = [k + 'w1', k + 'a1', ...Array.from({ length: 10 }, (_, i) => k + 'm' + i), ...Array.from({ length: 5 }, (_, i) => k + 's' + i)];
      const lost = want.filter(x => !ids.has(x)); if (lost.length) why.push('committed rows missing from storage: ' + lost.length);
      const memIds = new Set(JSON.parse(mem.transactions).map(x => x.id));
      if (want.some(x => !memIds.has(x))) why.push('committed rows missing from memory');
      if ([...memIds].some(x => x.startsWith(k + 'f'))) why.push('memory holds rows of a failed save');
      if ([...ids].some(x => x.startsWith(k + 'f'))) why.push('storage holds rows of a failed save');
      const hn = await hseq() - h0, on = await db.outbox.count() - o0;
      if (hn !== 14 || on !== 14) why.push(`History grew ${hn}, outbox ${on} (14 committed rows)`);
      if (window.__unhandled.length) why.push('unhandled rejection: ' + window.__unhandled[0]);
      return { why, ms };
    }, round);
    if (r.hang) { note(false, `C1 round ${round}: did not settle in 20 s (hang)`); continue; }
    for (const w of r.why) c1bad[w.replace(/\d+/g, 'N')] = (c1bad[w.replace(/\d+/g, 'N')] || 0) + 1;
    note(!r.why.length, `C1 round ${round}: ${r.why.join('; ')}`);
  }
  say.push(`  C1: ${ROUNDS} rounds; kinds of failure: ${Object.keys(c1bad).length ? Object.entries(c1bad).map(([k, v]) => `${k} x${v}`).join(' | ') : 'none'}`);

  // ---- C2 ----
  for (let round = 0; round < 15; round++) {
    const r = await page.evaluate(async round => {
      const QA = window.QA, { store, db } = QA, M = QA.M; const hseq = async () => (await db.history.orderBy('seq').last())?.seq || 0;
      let s = (round + 77) * 2654435761 >>> 0; const rnd = () => { s += 0x6D2B79F5; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
      await QA.mem();   // warm
      const off = QA.failMarked(); const k = 'c2-' + round + '-';
      const h0 = await hseq(), o0 = await db.outbox.count();
      const ps = [], want = [], never = []; let rows = 0;
      for (let i = 0; i < 60; i++) {
        const fail = rnd() < 0.4, kind = Math.floor(rnd() * 4), id = k + i, mark = fail ? { memo: 'QAFAIL' } : {};
        let fn;
        if (kind === 0) { fn = () => store.put('transactions', QA.tx(id, 'chk', -1 - i, M + '-12', 'groc', 'Demo', mark)); if (!fail) rows += 1; }
        else if (kind === 1) { fn = () => store.atomically(async () => { await store.put('transactions', QA.tx(id, 'chk', -1 - i, M + '-12', 'groc')); await store.assign('groc', M, 1000 + i); await store.setPref('demo:c2', fail ? 'QAFAIL' : 'v' + i); }); if (!fail) rows += 3; }
        else if (kind === 2) { fn = () => store.putMany('transactions', [QA.tx(id, 'visa', -2, M + '-12', 'fuel'), QA.tx(id + 'b', 'visa', -3, M + '-12', 'fuel', 'Demo', mark)], 'Import 2'); if (!fail) rows += 2; }
        else { fn = () => store.atomically(async () => { await store.put('transactions', QA.tx(id, 'sav', 5, M + '-12', null)); if (fail) throw new Error('closed'); }); if (!fail) rows += 1; }
        (fail ? never : want).push(id);
        ps.push(new Promise(res => setTimeout(() => fn().then(() => res(fail ? id + ' did NOT fail' : null), e => res(fail ? null : id + ' failed ' + e.name)), Math.floor(rnd() * 4))));
        if (i % 7 === 0) ps.push(store.liveRows('transactions').then(() => null, e => 'read rejected ' + e.name));
      }
      const done = await Promise.race([Promise.all(ps), new Promise(r => setTimeout(() => r(null), 30000))]);
      off();
      if (!done) return { why: ['hang: not settled in 30 s'] };
      const why = done.filter(Boolean).slice(0, 3);
      await QA.wait(30);
      const mem = await QA.mem(), raw = await QA.raw();
      const d = QA.diff(mem, raw); if (d.length) why.push('in-memory != storage in ' + d.join(','));
      const ids = new Set(JSON.parse(raw.transactions).map(x => x.id));
      if (want.some(x => !ids.has(x))) why.push('a committed row is missing');
      if (never.some(x => ids.has(x))) why.push('a failed row was stored');
      const hn = await hseq() - h0, on = await db.outbox.count() - o0;
      if (hn !== rows || on !== rows) why.push(`History grew ${hn}, outbox ${on}, committed rows ${rows}`);
      if (window.__unhandled.length) why.push('unhandled rejection: ' + window.__unhandled[0]);
      return { why };
    }, round);
    note(!r.why.length, `C2 round ${round}: ${r.why.join('; ')}`);
  }

  // ---- C3 ----
  await page.evaluate(async () => { const QA = window.QA; await QA.store.putMany('transactions', Array.from({ length: 15000 }, (_, i) => QA.tx('big' + i, 'chk', -100 - (i % 500), QA.P1 + '-0' + (1 + i % 9), 'fuel', 'Demo Big ' + i)), 'big'); });
  for (const native of [false, true]) {
    // native: the Android app offline (put() reads nothing before its transaction, except for transactions)
    const c3ctx = native ? await h.context({ native: true }) : ctx, c3page = native ? await h.blank(c3ctx) : page;
    if (native) await c3page.evaluate(async () => { const QA = window.QA; await QA.seed(); await QA.store.putMany('transactions', Array.from({ length: 15000 }, (_, i) => QA.tx('big' + i, 'chk', -100 - (i % 500), QA.P1 + '-0' + (1 + i % 9), 'fuel', 'Demo Big ' + i)), 'big'); await QA.store.putMany('budget_months', Array.from({ length: 3000 }, (_, i) => ({ id: 'bmbig' + i, category_id: 'old' + i, month: '2020-01', assigned: i })), 'big'); await QA.store.putMany('household_prefs', Array.from({ length: 3000 }, (_, i) => ({ id: 'demo:big' + i, value: 'v'.repeat(200) })), 'big'); });
    else await c3page.evaluate(async () => { const QA = window.QA; await QA.store.putMany('budget_months', Array.from({ length: 3000 }, (_, i) => ({ id: 'bmbig' + i, category_id: 'old' + i, month: '2020-01', assigned: i })), 'big'); await QA.store.putMany('household_prefs', Array.from({ length: 3000 }, (_, i) => ({ id: 'demo:big' + i, value: 'v'.repeat(200) })), 'big'); });
    for (const [label, table, gap, kind] of [['single transaction saves, no pause', 'transactions', null, 'put'], ['a transaction save every 20 ms', 'transactions', 20, 'put'], ['assignments one after another (as Fill to targets), no pause', 'budget_months', null, 'assign'], ['settings one after another, no pause', 'household_prefs', null, 'pref'], ['settings, not awaited (all at once)', 'household_prefs', null, 'burst'], ['Undo of a 1,500-row import', 'transactions', null, 'undo']]) {
      if (kind === 'undo') await c3page.evaluate(async () => { const QA = window.QA; await QA.store.putMany('transactions', Array.from({ length: 1500 }, (_, i) => QA.tx('und' + i, 'chk', -7, QA.M + '-15', 'groc', 'Demo Undo')), 'Import 1500'); });
      await h.reload(c3page);
      const r = await c3page.evaluate(async ({ gap, table, kind }) => {
        const QA = window.QA, { store, db } = QA;
        let reads = 0; const ta = db[table].toArray.bind(db[table]); db[table].toArray = (...a) => { reads++; return ta(...a); };
        const N = gap ? Math.ceil(4000 / gap) : 1500, tag = 'st' + kind + (gap || 0) + '-';
        const one1 = async i => (kind === 'put' ? store.put('transactions', QA.tx(tag + i, 'chk', -1, QA.M + '-13', 'groc', 'Demo Stream')) : kind === 'assign' ? store.assign('cat' + (i % 300), QA.M, i) : store.setPref('demo:s' + (i % 300), String(i)));
        const batch = kind === 'undo' ? (await db.history.orderBy('seq').last()).batch : null;   // read before the clock starts
        const t0 = performance.now(); let streamMs = 0, readMs = null, readAt = null, written = 0;
        const stream = (async () => {
          if (kind === 'undo') { const un = store.subscribe(() => { written++; }); await store.undoBatch(batch); un(); }
          else if (kind === 'burst') await Promise.all(Array.from({ length: N }, (_, i) => one1(i).then(() => { written++; })));
          else for (let i = 0; i < N; i++) { await one1(i); written++; if (gap) await QA.wait(gap); }
          streamMs = Math.round(performance.now() - t0);
        })();
        await QA.wait(5);
        const read = store.liveRows(table).then(x => { readMs = Math.round(performance.now() - t0); readAt = written; return x.length; });
        await stream; const n = await Promise.race([read, new Promise(r => setTimeout(() => r('HANG'), 30000))]);
        await QA.wait(50);
        const d = QA.diff(await QA.mem(), await QA.raw());
        const t1 = performance.now(); await ta(); const one = Math.round(performance.now() - t1);
        return { N, streamMs, readMs, readAt, reads, n, d, one, unhandled: window.__unhandled.length };
      }, { gap, table, kind });
      const ok = r.n !== 'HANG' && !r.d.length && !r.unhandled;
      note(ok, `!C3 ${native ? 'app offline' : 'browser on a server'} / ${label}: the stream took ${r.streamMs} ms; a cold read of ${table} (one read alone ${r.one} ms) finished at ${r.readMs} ms, after ${r.readAt} of ${r.N} saves, having read storage ${r.reads} times; afterwards in-memory ${r.d.length ? '!= storage in ' + r.d.join(',') : '= storage'}${r.n === 'HANG' ? '; NEVER FINISHED (30 s after the stream)' : ''}`);
    }
    if (native) await c3ctx.close();
  }

  // ---- C4 ----
  await h.reload(page);
  for (const [label, body] of [
    ['waits on a timer after its writes', `async QA => { await QA.store.put('transactions', QA.tx('pc1', 'chk', -1234, QA.M + '-14', 'groc')); await QA.store.assign('pay', QA.M, 4242); await new Promise(r => setTimeout(r, 40)); }`],
    ['waits on a timer between two writes', `async QA => { await QA.store.put('transactions', QA.tx('pc2', 'chk', -2345, QA.M + '-14', 'groc')); await new Promise(r => setTimeout(r, 40)); await QA.store.put('transactions', QA.tx('pc3', 'chk', -3456, QA.M + '-14', 'groc')); }`],
    ['waits on fetch after its writes', `async QA => { await QA.store.put('transactions', QA.tx('pc4', 'chk', -4567, QA.M + '-14', 'groc')); await fetch('/qa-blank.html').catch(() => {}); }`],
  ]) {
    const r = await page.evaluate(async ({ body }) => {
      const QA = window.QA, { store, db } = QA; await QA.mem(); const hseq = async () => (await db.history.orderBy('seq').last())?.seq || 0;
      const h0 = await hseq(); let err = null, redraws = 0; const un = store.subscribe(() => redraws++);
      // a save from elsewhere overlapping it
      const other = new Promise(res => setTimeout(() => store.put('transactions', QA.tx('pco' + h0, 'sav', 77, QA.M + '-14', null)).then(() => res(null), e => res(e.name)), 45));
      try { await store.atomically(() => (0, eval)('(' + body + ')')(QA)); } catch (e) { err = e.name + ': ' + String(e.message).slice(0, 80); }
      const o = await other; un();
      await QA.wait(100);
      const mem = await QA.mem(), raw = await QA.raw(), d = QA.diff(mem, raw);
      const ids = JSON.parse(raw.transactions).map(x => x.id).filter(x => /^pc\d/.test(x));
      const hn = await hseq() - h0;
      let next = null; try { await store.put('transactions', QA.tx('pcn' + h0, 'chk', -1, QA.M + '-14', 'groc')); } catch (e) { next = e.name; }
      const d2 = QA.diff(await QA.mem(), await QA.raw());
      return { err, d, ids: ids.join(','), hn, other: o, next, d2, unhandled: window.__unhandled.splice(0).join(' | ') };
    }, { body });
    const ok = !r.d.length && !r.d2.length && !r.other && !r.next;
    note(ok, `!C4 atomically that ${label}: it reported ${r.err || 'success'}; rows of it now stored: ${r.ids || 'none'}; History grew ${r.hn}; in-memory ${r.d.length ? '!= storage in ' + r.d.join(',') : '= storage'}; an overlapping save ${r.other ? 'FAILED ' + r.other : 'saved'}; the next save ${r.next ? 'FAILED ' + r.next : 'saved'}${r.d2.length ? ' but in-memory != storage' : ''}; unhandled rejections: ${r.unhandled || 'none'}`);
  }
} catch (e) { console.log('error: ' + (e.stack || e.message)); bad++; } finally { await h.close(); }
for (const l of say) console.log(l.slice(0, 900));
console.log(`checked ${checked}, bad ${bad}  [${h.root}]`);
process.exit(bad ? 1 : 0);
