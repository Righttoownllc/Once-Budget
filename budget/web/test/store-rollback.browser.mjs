// store.js on real IndexedDB (headless Chromium): a change that is rolled back must leave the open page's
// in-memory copy of the tables, and the figures on the screen, as storage holds them. The app is served
// unbundled by a Vite dev server this script starts, so the page can import the app's own modules (the
// same instances the screens use). Each case makes a write fail part way, then compares: the in-memory
// rows (store.liveRows), the Budget figures worked out from them, the amounts printed on the screen, the
// stored rows (read through a second, raw IndexedDB connection), History and the outbox, with before.
// Cases: a Cover from two sources (features.coverFromMany, one atomically()) whose second write is
// refused; atomically() ended by the browser itself (a row with no key); a put, a putMany and an
// assign that fail; a transaction on the database directly; then a Cover that works. Fictional data.
// Not part of `node --test`.
//   cd budget/web && PLAYWRIGHT=/path/to/node_modules/playwright-core node test/store-rollback.browser.mjs [another copy of budget/web]
// Exit code 0 = all as storage holds; 1 = not.
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT || 'playwright');
const root = resolve(process.argv[2] || fileURLToPath(new URL('..', import.meta.url)));   // another copy of budget/web may be named
const cache = mkdtempSync(join(tmpdir(), 'store-rollback-vite-'));   // Vite's cache, outside the tree
const vite = await createServer({ root, configFile: join(root, 'vite.config.js'), cacheDir: cache, logLevel: 'error', clearScreen: false, server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false, watch: null, fs: { strict: false } } });   // fs: node_modules may be a link to another folder
await vite.listen();
const URL0 = `http://127.0.0.1:${vite.httpServer.address().port}`;
// The Android shell's bridge, offline mode, nothing waiting (platform.js reads window.BudgetNative).
const STUB = `window.BudgetNative = { bridgeVersion: () => '16', getBudget: () => 'main', getCaptureBudget: () => 'main', getMode: () => 'local', haptic() {}, exit() {},
  call(id, method) { const v = method === 'captures.list' || method === 'captures.dismissed' || method === 'backup.autoList' ? [] : method === 'budgets.list' ? { active: 'main', list: [{ id: 'main', name: 'Demo budget', mode: 'local' }] } : method === 'server.get' ? {} : null; setTimeout(() => window.__nativeResolve(id, true, JSON.stringify(v)), 5); } };
  localStorage.setItem('budget.onboarded', '1');`;
const browser = await chromium.launch();
let fail = 0;
try {
  const ctx = await browser.newContext({ viewport: { width: 426, height: 900 }, serviceWorkers: 'block' });
  await ctx.addInitScript(STUB);
  const page = await ctx.newPage();
  page.on('pageerror', e => console.log('page error: ' + e.message));
  await page.goto(URL0 + '/#/budget');
  await page.waitForSelector('.fab, nav', { timeout: 60000 });
  await page.waitForTimeout(1500);
  const out = await page.evaluate(async () => {
    const store = await import('/src/store.js'), B = await import('/src/budget.js'), F = await import('/src/features.js');
    const { db } = store;
    const M = B.ym(), P1 = B.addMonths(M, -1), log = []; let ok = true;
    const wait = ms => new Promise(r => setTimeout(r, ms));
    // A small budget: $5,000.00 in Demo Checking; Groceries overspent by $80.00; Fuel with money to give.
    for (const t of [...store.TABLES, 'history', 'outbox']) await db[t].clear();
    await store.putMany('accounts', [{ id: 'chk', name: 'Demo Checking', type: 'checking', on_budget: 1, sort: 0 }, { id: 'visa', name: 'Visa Demo', type: 'credit', on_budget: 1, sort: 1 }], 'seed');
    await store.putMany('category_groups', [{ id: 'g', name: 'Demo everyday', sort: 0 }], 'seed');
    await store.putMany('categories', [{ id: 'groc', group_id: 'g', name: 'Groceries', sort: 0 }, { id: 'fuel', group_id: 'g', name: 'Fuel', sort: 1 }], 'seed');
    const tx = (id, account_id, amount, date, category_id, payee = 'Demo Shop') => ({ id, account_id, amount, date, category_id, payee, cleared: 0 });
    await store.putMany('transactions', [tx('t1', 'chk', 500000, P1 + '-01', null, 'Starting balance'), tx('t2', 'chk', -18000, M + '-01', 'groc')], 'seed');
    await store.assign('groc', M, 10000); await store.assign('fuel', M, 20000);
    await store.setPref('setup:done', '1');
    await wait(2500);   // the screen has drawn it (Ready to Assign counts up to its figure)
    const TABLES = [...store.TABLES];
    const canon = r => Object.fromEntries(Object.entries(r).sort(([a], [b]) => (a < b ? -1 : 1)));
    const byId = (a, b) => (String(a.id) < String(b.id) ? -1 : 1);
    /** Storage, through a connection of its own: live rows per table as text, and the History and outbox counts. */
    const raw = () => new Promise((res, rej) => { const r = indexedDB.open(db.name); r.onerror = () => rej(r.error); r.onsuccess = () => { const idb = r.result, names = [...TABLES, 'history', 'outbox'], t = idb.transaction(names, 'readonly'), o = {}; let left = names.length; for (const n of names) { const q = t.objectStore(n).getAll(); q.onsuccess = () => { o[n] = n === 'history' || n === 'outbox' ? String(q.result.length) : JSON.stringify(q.result.filter(x => !x.deleted).sort(byId).map(canon)); if (!--left) { idb.close(); res(o); } }; } }; });
    /** The open page: its in-memory rows per table as text, the Budget figures from them, and the amounts on the screen. */
    const shown = async () => {
      const o = {}; for (const t of TABLES) o[t] = JSON.stringify((await store.liveRows(t)).map(canon));
      const d = await B.loadAll(), v = B.monthView(d, M), rows = v.groups.flatMap(g => g.rows), fig = id => { const r = rows.find(x => x.id === id); return r ? r.assigned + '/' + r.available : 'none'; };
      o.figures = [v.ready_to_assign, fig('groc'), fig('fuel')].join(' ');
      o.screen = [...document.body.innerText.matchAll(/-?\$[\d,]+\.\d\d/g)].map(m => m[0]).join(' ');
      return { o, d };
    };
    const differs = (a, b, keys) => keys.filter(k => a[k] !== b[k]);
    const p0 = await shown(), r0 = await raw();
    log.push(`start: Ready to Assign, Groceries, Fuel (assigned/available, cents): ${p0.o.figures}; ${p0.o.screen.split(' ').length} amounts on the screen; History ${r0.history}, outbox ${r0.outbox}`);
    for (const t of TABLES) if (p0.o[t] !== r0[t]) { ok = false; log.push('start: in-memory differs from storage in ' + t); }
    /** Runs `run`, which must fail; then the page and storage must be as at the start. */
    const mustRollBack = async (name, run, { redraws = true } = {}) => {
      let err = null; const redraw = []; const un = store.subscribe(() => redraw.push(Promise.all(TABLES.map(t => store.liveRows(t).then(x => JSON.stringify(x.map(canon)))))));
      try { await run(); } catch (e) { err = e; } finally { un(); }
      const atRedraw = redraw.length ? await redraw[redraw.length - 1] : null;
      await wait(1500);   // the screen redraws
      const p = await shown(), r = await raw();
      const mem = differs(p.o, r0, TABLES), sto = differs(r, r0, [...TABLES, 'history', 'outbox']), drawn = atRedraw ? TABLES.filter((t, i) => atRedraw[i] !== r0[t]) : redraws ? ['(no redraw)'] : [];
      const good = !!err && !mem.length && !sto.length && !drawn.length && p.o.figures === p0.o.figures && p.o.screen === p0.o.screen;
      if (!good) ok = false;
      log.push(`${name}: failed ${err ? 'yes (' + (err.name || 'Error') + ')' : 'NO'}; in-memory rows as stored ${mem.length ? 'NO: ' + mem.join(', ') : 'yes'}; what the redraw read ${drawn.length ? 'NO: ' + drawn.join(', ') : atRedraw ? 'as stored' : '(none expected)'}; storage, History, outbox as before ${sto.length ? 'NO: ' + sto.join(', ') : 'yes'}; figures ${p.o.figures === p0.o.figures ? 'as before' : 'NOT as before: ' + p.o.figures}; screen ${p.o.screen === p0.o.screen ? 'as before' : 'NOT as before: ' + p.o.screen + ' (was ' + p0.o.screen + ')'} => ${good ? 'ok' : 'WRONG'}`);
    };
    /** The n-th save to `table` from now is refused once (a rejected write inside the change's transaction). */
    const refuseNth = (table, n) => { const t = db[table], orig = t.put; let i = 0; t.put = function (...a) { if (++i === n) { t.put = orig; return Promise.reject(new Error('QA injected failure')); } return orig.apply(this, a); }; return () => { t.put = orig; return i; }; };

    // 1. Cover Groceries' $80.00 from Fuel ($50.00) and Ready to Assign ($30.00): its second save is refused
    let undo = refuseNth('budget_months', 2);
    await mustRollBack('1. Cover from two sources, second save refused', () => F.coverFromMany(p0.d, M, ['groc'], [{ src: 'fuel', amount: 5000 }, { src: 'rta', amount: 3000 }], 'Covered Groceries'));
    const hit = undo(); if (hit < 2) { ok = false; log.push('   (the Cover made only ' + hit + ' saves: the failure was not injected)'); }
    // 2. the browser ends the transaction itself: a row with no key in a store that needs one
    await mustRollBack('2. atomically ended by the browser (a row with no key)', () => store.atomically(async () => { store.beginBatch('QA batch'); try { await store.assign('groc', M, 12345); await store.put('transactions', tx('tX', 'visa', -4321, M + '-02', 'fuel')); await store.setPref('demo:note', 'x'); await db.household_prefs.add({ value: 'no key' }); } finally { store.endBatch(); } }));
    // 3. single saves: a value storage cannot hold
    await mustRollBack('3. put with a value storage refuses', () => store.put('transactions', { ...tx('t2', 'chk', -99900, M + '-01', 'groc'), memo: () => {} }));
    await mustRollBack('4. putMany, second row refused', () => store.putMany('transactions', [tx('t8', 'chk', -100, M + '-02', 'fuel'), { ...tx('t9', 'chk', -200, M + '-02', 'fuel'), memo: () => {} }], 'Imported 2'));
    const full = function () { throw new Error('QA: history cannot be written'); };
    db.history.hook('creating', full);
    try {
      await mustRollBack('5. assign whose History row cannot be written', () => store.assign('fuel', M, 77700));
      await mustRollBack('6. put whose History row cannot be written', () => store.put('transactions', tx('t2', 'chk', -55500, M + '-01', 'groc')));
    } finally { db.history.hook('creating').unsubscribe(full); }
    // 7. a transaction on the database directly (as a sync applies the server's answer); nothing redraws for it here
    await mustRollBack('7. a direct transaction that fails (as a sync that cannot be applied)', () => db.transaction('rw', db.transactions, db.budget_months, async () => { await db.transactions.put({ ...tx('t2', 'chk', -1, M + '-01', 'groc'), deleted: 0, updated_at: 5 }); await db.budget_months.where('month').equals(M).modify({ assigned: 1 }); throw new Error('killed part way'); }), { redraws: false });
    const p7 = await shown();
    // 8. and the same Cover afterwards is whole
    const used = await F.coverFromMany(p7.d, M, ['groc'], [{ src: 'fuel', amount: 5000 }, { src: 'rta', amount: 3000 }], 'Covered Groceries');
    await wait(1500);
    const p8 = await shown(), r8 = await raw();
    const mem8 = differs(p8.o, r8, TABLES);
    const want = [p0.o.figures.split(' ')[0] - 3000, '18000/0', '15000/15000'].join(' ');
    log.push(`8. the Cover afterwards: covered ${used}; figures ${p8.o.figures} (expected ${want}); in-memory rows as stored ${mem8.length ? 'NO: ' + mem8.join(', ') : 'yes'}; screen ${p8.o.screen !== p0.o.screen ? 'changed' : 'NOT changed'}`);
    if (used !== 8000 || mem8.length || p8.o.figures !== want || p8.o.screen === p0.o.screen) ok = false;
    return { log, ok };
  });
  for (const l of out.log) console.log(l);
  console.log(out.ok ? 'PASS' : 'FAIL'); if (!out.ok) fail = 1;
  console.log('user agent: ' + await page.evaluate(() => navigator.userAgent));
} catch (e) { console.log('error: ' + e.message); fail = 1; } finally { await browser.close(); await vite.close(); try { rmSync(cache, { recursive: true, force: true }); } catch {} }
process.exit(fail);
