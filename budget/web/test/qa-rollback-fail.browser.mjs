// QA: saves that fail part way, on real IndexedDB in headless Chromium, through the write paths a person
// reaches (Cover from two sources, transfer, assignment, imports, month-end roll, Undo, Redo, a single
// transaction, a refill). The failure is injected under Dexie, at IDBObjectStore.put/add: the browser's
// transaction is aborted, or the write throws QuotaExceededError. After each failure:
//   in-memory rows (store.liveRows) = storage read through a second raw connection;
//   the amounts on the screen and the Budget figures = what a reload of the page shows;
//   for changes that are one transaction: storage, History and the outbox are exactly as before;
//   then the same change without the failure is whole.
// Twice: as the Android app offline (no outbox), and as a browser on a server whose sync is cut (outbox kept).
//   QA_API=<port of a private test server> [QA_ONLY='One transaction'] node test/qa-rollback-fail.browser.mjs [another copy of budget/web]
// Exit 0 = every check held.
import { harness } from './qa-rollback-lib.mjs';

// Each: what the change is; atomic (one transaction: nothing may land); where the failure goes; before (set-up, saved); run.
const CASES = [
  { name: 'Cover from two sources', atomic: true, at: [['budget_months', 2], ['budget_months', 1], ['history', 2], ['household_prefs', 1]],
    run: async QA => QA.F.coverFromMany(await QA.B.loadAll(), QA.M, ['groc'], [{ src: 'fuel', amount: 5000 }, { src: 'rta', amount: 3000 }], 'Covered Groceries') },
  { name: 'Assignment', atomic: true, at: [['budget_months', 1], ['history', 1]],
    run: async QA => QA.store.assign('fuel', QA.M, 77700) },
  { name: 'One transaction', atomic: true, at: [['transactions', 1], ['history', 1]],
    run: async QA => QA.store.put('transactions', QA.tx('n1', 'chk', -4321, QA.M + '-02', 'fuel', 'Demo Cafe')) },
  { name: 'Transfer (two saves)', atomic: false, at: [['transactions', 2], ['transactions', 1], ['history', 2]],
    run: async QA => QA.store.transfer({ from_account_id: 'chk', to_account_id: 'sav', amount: 25000, date: QA.M + '-03' }) },
  { name: 'CSV-style import of 6 rows', atomic: true, at: [['transactions', 4], ['history', 5]],
    run: async QA => QA.store.putMany('transactions', [1, 2, 3, 4, 5, 6].map(i => QA.tx('c' + i, 'chk', -100 * i, QA.M + '-04', i % 2 ? 'fuel' : 'groc', 'Demo Import ' + i)), 'CSV import into Demo Checking (6)') },
  { name: 'Backup import (several tables)', atomic: false, at: [['transactions', 3], ['budget_months', 1], ['accounts', 1]],
    run: async QA => { const json = { data: { accounts: [{ id: 'gold', name: 'Gold Demo', type: 'credit', on_budget: 1, sort: 5 }, { id: 'chk', name: 'Demo Checking', type: 'checking', on_budget: 1, sort: 0 }], transactions: [1, 2, 3, 4].map(i => QA.tx('b' + i, 'gold', -250 * i, QA.M + '-05', 'fuel', 'Demo Backup ' + i)), budget_months: [{ id: 'bmx', category_id: 'pay', month: QA.M, assigned: 1500 }] } };
      const r = await QA.F2.importBackupFile(new File([JSON.stringify(json)], 'demo-backup.json'), await QA.B.loadAll(), true); if (!r.ok) throw new Error('import refused: ' + r.msg); } },
  { name: 'Month-end roll', atomic: true, at: [['budget_months', 2], ['household_prefs', 2], ['history', 3]],
    run: async QA => { const d = await QA.B.loadAll(); const { plan } = QA.F.planRoll(d, QA.P1, QA.P1, 'pay'); if (!plan.length) throw new Error('QA: nothing to roll'); await QA.F.applyRoll(plan, 'pay', 'Card payoff'); } },
  { name: 'Undo of a Cover', atomic: false, at: [['budget_months', 2], ['history', 1]],
    before: async QA => { await QA.F.coverFromMany(await QA.B.loadAll(), QA.M, ['groc'], [{ src: 'fuel', amount: 5000 }, { src: 'rta', amount: 3000 }], 'Covered Groceries'); },
    run: async QA => { const top = (await QA.store.historyList(3))[0]; if (!/Covered|Undo|Redo/.test(top.label)) throw new Error('QA: top of History is ' + top.label); await QA.store.undoBatch(top.batch); } },
  { name: 'Redo of a Cover', atomic: false, at: [['budget_months', 2], ['history', 2]],
    before: async QA => { await QA.F.coverFromMany(await QA.B.loadAll(), QA.M, ['groc'], [{ src: 'fuel', amount: 5000 }, { src: 'rta', amount: 3000 }], 'Covered Groceries'); await QA.store.undoBatch((await QA.store.historyList(3))[0].batch); },
    run: async QA => { const n = await QA.store.redo(); if (!n) throw new Error('QA: nothing to redo'); } },
  { name: 'Category rename + account edit in one change', atomic: true, at: [['accounts', 1], ['history', 2]],
    run: async QA => QA.store.atomically(async () => { await QA.store.put('categories', { ...(await QA.db.categories.get('fuel')), name: 'Fuel and tolls' }); await QA.store.put('accounts', { ...(await QA.db.accounts.get('sav')), name: 'Demo Savings 2' }); }) },
];

const h = await harness({ apiPort: Number(process.env.QA_API) || 9 });
let checked = 0, bad = 0; const lines = [];
const note = (ok, text) => { checked++; if (!ok) bad++; lines.push((ok ? '  ok    ' : '  WRONG ') + text); };
try {
  for (const mode of ['app-offline', 'browser-server']) {
    if (mode === 'browser-server' && !process.env.QA_API) { console.log('browser-server: skipped (no QA_API)'); continue; }
    const ctx = await h.context({ native: mode === 'app-offline' });
    const page = await h.app(ctx);
    if (mode === 'browser-server') await ctx.route('**/api/sync', r => r.abort());   // changes wait in the outbox
    const prep = async () => page.evaluate(async () => { const QA = window.QA; QA.F2 = await import('/src/importjson.js'); });
    for (const c of CASES) for (const [tbl, n] of c.at) for (const how of ['abort', 'throw']) {
      if (process.env.QA_ONLY && !c.name.includes(process.env.QA_ONLY)) continue;
      const id = `${mode} / ${c.name} / ${how} at write ${n} to ${tbl}`;
      await prep();
      await page.evaluate(async before => { await window.QA.seed(); if (before) await (0, eval)('(' + before + ')')(window.QA); await window.QA.settle(); }, c.before ? c.before.toString() : null);
      const r1 = await page.evaluate(async ({ run, tbl, n, how }) => {
        const QA = window.QA, r0 = await QA.raw(), s0 = await QA.settle(), f0 = await QA.figures();
        const redraw = []; const un = QA.store.subscribe(() => redraw.push(QA.mem()));
        const undo = QA.failNth(tbl, n, how); let err = null;
        try { await (0, eval)('(' + run + ')')(QA); } catch (e) { err = (e && e.name) || 'Error'; }
        const fired = undo(); un();
        const drawn = redraw.length ? await redraw[redraw.length - 1] : null;
        await QA.settle();
        const m = await QA.mem(), r = await QA.raw();
        return { err, fired, redraws: redraw.length, drawnVsRaw: drawn ? QA.diff(drawn, r) : null, memVsRaw: QA.diff(m, r), rawVsBefore: QA.diff(r, r0, [...QA.TABLES, 'history', 'outbox']), outbox: JSON.parse(r.outbox).length, screen: QA.screen(), s0, figures: await QA.figures(), f0, lastError: QA.store.syncState.lastError };
      }, { run: c.run.toString(), tbl, n, how });
      if (!r1.fired) { lines.push('  n/a   ' + id + ': the change never made that write (' + (r1.err || 'no error') + ')'); continue; }
      await h.reload(page); await prep();
      const r2 = await page.evaluate(async () => { const QA = window.QA; await QA.settle(); return { screen: QA.screen(), figures: await QA.figures(), memVsRaw: QA.diff(await QA.mem(), await QA.raw()) }; });
      const why = [];
      if (!r1.err) why.push('the change did not fail');
      if (r1.memVsRaw.length) why.push('in-memory rows differ from storage in ' + r1.memVsRaw.join(','));
      if (r1.drawnVsRaw?.length) why.push('the last redraw read rows storage does not hold in ' + r1.drawnVsRaw.join(','));
      if (r1.figures !== r2.figures) why.push('figures differ from a reload: ' + r1.figures + ' / reload: ' + r2.figures);
      if (r1.screen !== r2.screen) why.push('screen amounts differ from a reload: ' + r1.screen + ' / reload: ' + r2.screen);
      if (c.atomic && r1.rawVsBefore.length) why.push('storage changed: ' + r1.rawVsBefore.join(','));
      if (c.atomic && (r1.figures !== r1.f0 || r1.screen !== r1.s0)) why.push('figures or screen not as before the change');
      if (r2.memVsRaw.length) why.push('after reload in-memory differs from storage');
      note(!why.length, id + (why.length ? ': ' + why.join('; ') : '') + (c.atomic ? '' : ` (not one transaction: ${r1.rawVsBefore.length ? 'part of it stayed saved in ' + r1.rawVsBefore.join(',') : 'nothing stayed'})`) + (mode === 'browser-server' ? ` [outbox ${r1.outbox}]` : ''));
      // The same change afterwards, with nothing failing, is whole. (Where part stayed saved, the budget is seeded again first.)
      if (how === 'abort' && n === c.at[0][1] && tbl === c.at[0][0]) {
        if (!c.atomic) await page.evaluate(async before => { await window.QA.seed(); if (before) await (0, eval)('(' + before + ')')(window.QA); await window.QA.settle(); }, c.before ? c.before.toString() : null);
        const r3 = await page.evaluate(async ({ run }) => {
          const QA = window.QA, r0 = await QA.raw(); let err = null;
          try { await (0, eval)('(' + run + ')')(QA); } catch (e) { err = (e && e.name) + ': ' + (e && e.message); }
          await QA.settle();
          const m = await QA.mem(), r = await QA.raw();
          return { err, memVsRaw: QA.diff(m, r), changed: QA.diff(r, r0, [...QA.TABLES, 'history', 'outbox']), screen: QA.screen(), figures: await QA.figures() };
        }, { run: c.run.toString() });
        await h.reload(page); await prep();
        const r4 = await page.evaluate(async () => { const QA = window.QA; await QA.settle(); return { screen: QA.screen(), figures: await QA.figures() }; });
        const w = [];
        if (r3.err) w.push('it failed: ' + r3.err);
        if (r3.memVsRaw.length) w.push('in-memory differs from storage in ' + r3.memVsRaw.join(','));
        if (!r3.changed.includes('history')) w.push('History did not grow');
        if (mode === 'browser-server' && !r3.changed.includes('outbox')) w.push('outbox did not grow');
        if (r3.figures !== r4.figures || r3.screen !== r4.screen) w.push('figures or screen differ from a reload');
        note(!w.length, `${mode} / ${c.name} / the same change afterwards is whole` + (w.length ? ': ' + w.join('; ') : ` (changed ${r3.changed.join(',')})`));
      }
    }
    const unh = await page.evaluate(() => window.__unhandled.length + (window.__unhandled.length ? ' ' + window.__unhandled.slice(0, 3).join(' | ') : ''));
    lines.push(`  ${mode}: unhandled rejections on the last page: ${unh}`);
    await ctx.close();
  }
} catch (e) { console.log('error: ' + (e.stack || e.message)); bad++; } finally { await h.close(); }
for (const l of lines) console.log(l);
console.log(`checked ${checked}, bad ${bad}  [${h.root}]`);
process.exit(bad ? 1 : 0);
