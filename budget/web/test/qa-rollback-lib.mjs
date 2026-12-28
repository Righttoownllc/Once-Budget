// QA (independent tester) for the store.js rollback fix: shared harness. Not part of `node --test`.
// Serves a copy of budget/web unbundled (Vite dev server), opens it in headless Chromium (real IndexedDB),
// and installs window.QA in the page: raw storage reads through a second connection, the in-memory rows,
// the amounts on the screen, and failure injection at the IndexedDB layer (not through Dexie or store.js).
// Fictional data only. /api is proxied to a private test server (QA_API port) or to a dead port, never 8085.
//   PLAYWRIGHT=/path/to/playwright-core node test/qa-rollback-*.browser.mjs [another copy of budget/web]
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('..', import.meta.url));
export const rootArg = () => resolve(process.argv[2] || here);

// The Android shell's bridge in offline mode (platform.js reads window.BudgetNative).
export const NATIVE_STUB = `window.BudgetNative = { bridgeVersion: () => '16', getBudget: () => 'main', getCaptureBudget: () => 'main', getMode: () => 'local', haptic() {}, exit() {},
  call(id, method) { const v = method === 'captures.list' || method === 'captures.dismissed' || method === 'backup.autoList' ? [] : method === 'budgets.list' ? { active: 'main', list: [{ id: 'main', name: 'Demo budget', mode: 'local' }] } : method === 'server.get' ? {} : null; setTimeout(() => window.__nativeResolve(id, true, JSON.stringify(v)), 5); } };
  localStorage.setItem('budget.onboarded', '1');`;
// Ids the same on every run and build (store.uuid uses crypto.randomUUID), and unhandled rejections counted.
export const DETERMINISTIC = `{ let n = 0; const pad = x => String(x).padStart(12, '0'); crypto.randomUUID = () => '00000000-0000-4000-8000-' + pad(++n); }
  window.__unhandled = []; addEventListener('unhandledrejection', e => { window.__unhandled.push(String(e.reason && (e.reason.name + ': ' + e.reason.message))); });`;

export async function harness({ root = rootArg(), apiPort = 9 } = {}) {
  const req = createRequire(join(root, 'package.json'));
  const { createServer } = await import(req.resolve('vite').replace(/index\.cjs$/, 'dist/node/index.js'));
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT || 'playwright-core');
  const cache = mkdtempSync(join(tmpdir(), 'qa-rollback-vite-'));
  const api = { target: `http://127.0.0.1:${apiPort}`, changeOrigin: false };
  const vite = await createServer({ root, configFile: join(root, 'vite.config.js'), cacheDir: cache, logLevel: 'error', clearScreen: false, server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false, watch: null, fs: { strict: false }, proxy: { '/api': api, '/healthz': api } } });
  await vite.listen();
  const url = `http://127.0.0.1:${vite.httpServer.address().port}`;
  const browser = await chromium.launch();
  const h = {
    url, browser, root,
    /** A browser profile of its own (its own IndexedDB). native: the Android shell stub (offline mode). */
    async context({ native = false, deterministic = true } = {}) {
      const ctx = await browser.newContext({ viewport: { width: 426, height: 900 }, serviceWorkers: 'block' });
      if (native) await ctx.addInitScript(NATIVE_STUB);
      else await ctx.addInitScript(`try { localStorage.setItem('budget.onboarded', '1'); } catch {}`);
      await ctx.addInitScript(deterministic ? DETERMINISTIC : DETERMINISTIC.slice(DETERMINISTIC.indexOf('window.__unhandled')));
      await ctx.route('**/qa-blank.html', r => r.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body>qa<script>window.__APP_VERSION__ = "qa"; window.__CHANGELOG__ = [];</script></body></html>' }));
      return ctx;
    },
    /** The app itself, on the Budget screen. */
    async app(ctx) {
      const page = await ctx.newPage();
      page.on('pageerror', e => console.log('  page error: ' + e.message));
      await page.goto(url + '/#/budget');
      await page.waitForSelector('.fab, nav', { timeout: 60000 });
      await page.evaluate(install);
      return page;
    },
    /** Only the data layer (store.js, budget.js, features.js), no screens: nothing else writes. */
    async blank(ctx) {
      const page = await ctx.newPage();
      page.on('pageerror', e => console.log('  page error: ' + e.message));
      await page.goto(url + '/qa-blank.html');
      await page.evaluate(install);
      return page;
    },
    async reload(page) { await page.reload(); if (!page.url().includes('qa-blank')) await page.waitForSelector('.fab, nav', { timeout: 60000 }); await page.evaluate(install); },
    async close() { await browser.close(); await vite.close(); try { rmSync(cache, { recursive: true, force: true }); } catch {} },
  };
  return h;
}

/** Runs in the page: window.QA. */
export async function install() {
  const store = await import('/src/store.js'), B = await import('/src/budget.js'), F = await import('/src/features.js');
  const { db } = store;
  const TABLES = [...store.TABLES];
  const canon = r => Object.fromEntries(Object.entries(r).sort(([a], [b]) => (a < b ? -1 : 1)));
  const byId = (a, b) => (String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0);
  const TIMES = new Set(['updated_at', 'created_at', 'ts']);
  const strip = v => (Array.isArray(v) ? v.map(strip) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([k]) => !TIMES.has(k)).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, strip(x)])) : v);
  /** Storage through a connection of its own (not Dexie, not the page's): {table: text of its live rows, history, outbox}. */
  const raw = ({ times = true } = {}) => new Promise((res, rej) => {
    const r = indexedDB.open(db.name); r.onerror = () => rej(r.error);
    r.onsuccess = () => {
      const idb = r.result, names = [...TABLES, 'history', 'outbox'], t = idb.transaction(names, 'readonly'), o = {}; let left = names.length;
      for (const n of names) { const q = t.objectStore(n).getAll(); q.onsuccess = () => {
        const f = times ? canon : strip;
        o[n] = n === 'history' ? JSON.stringify(q.result.map(x => f(times ? x : { ...x, batch: undefined }))) : n === 'outbox' ? JSON.stringify(q.result.map(x => x.tbl + ':' + x.row_id)) : JSON.stringify(q.result.filter(x => !x.deleted).sort(byId).map(f));
        if (n === 'history' && !times) { const ids = {}; let k = 0; o.batches = q.result.map(x => (ids[x.batch] ||= ++k)).join(); }
        if (!--left) { idb.close(); res(o); }
      }; }
    };
  });
  /** The page's in-memory rows (what every screen reads), as text per table. */
  const mem = async ({ times = true } = {}) => { const o = {}; for (const t of TABLES) o[t] = JSON.stringify((await store.liveRows(t)).map(times ? canon : strip)); return o; };
  const diff = (a, b, keys = TABLES) => keys.filter(k => a[k] !== b[k]);
  // The amounts on the page itself (not in a sheet that opens by itself after a reload, nor in a toast, nor in
  // the pill that flies up for a few seconds after a transaction is added: .pillstack).
  const screen = () => [...document.querySelectorAll('.money')].filter(e => !e.closest('.sheet, .toast, .toasts, .pillstack, [role=dialog]')).map(e => e.textContent.trim()).join(' ');
  /** Waits until the amounts on the page stop changing (figures count up to their value), then returns them. */
  const settle = async (max = 8000) => { let last = null, same = 0; const t0 = Date.now(); while (Date.now() - t0 < max) { await new Promise(r => setTimeout(r, 400)); const now = screen(); if (now === last) { if (++same >= 3) return now; } else { same = 0; last = now; } } return last; };
  const figures = async () => { const d = await B.loadAll(), m = B.ym(), v = B.monthView(d, m); return v.ready_to_assign + ' ' + v.groups.flatMap(g => g.rows).map(r => r.name + ':' + r.assigned + '/' + r.available).join(' ') + ' | ' + B.balances(d.accounts, d.txs).map(a => a.name + ':' + a.balance).join(' '); };
  const wait = ms => new Promise(r => setTimeout(r, ms));
  /**
   * The n-th write (put or add) to object store `name` from now fails once, at the IndexedDB layer:
   *   abort: the browser's transaction is aborted under the app (as when storage runs out);
   *   throw: the write throws QuotaExceededError.
   * Returns a function that removes the injection and says whether it fired.
   */
  const failNth = (name, n, how = 'abort') => {
    const P = IDBObjectStore.prototype, put = P.put, add = P.add; let i = 0, fired = false;
    const undo = () => { P.put = put; P.add = add; };
    const wrap = orig => function (...a) {
      if (this.name === name && !fired && ++i === n) { fired = true; undo(); if (how === 'abort') this.transaction.abort(); else throw new DOMException('QA: storage full', 'QuotaExceededError'); }
      return orig.apply(this, a);
    };
    P.put = wrap(put); P.add = wrap(add);
    return () => { undo(); return fired; };
  };
  /** Any row whose memo or value is 'QAFAIL' aborts its transaction when written (for overlapping saves). */
  const failMarked = () => {
    const P = IDBObjectStore.prototype, put = P.put, add = P.add;
    const wrap = orig => function (v, ...a) { if (v && (v.memo === 'QAFAIL' || v.value === 'QAFAIL')) this.transaction.abort(); return orig.call(this, v, ...a); };
    P.put = wrap(put); P.add = wrap(add);
    return () => { P.put = put; P.add = add; };
  };
  const M = B.ym(), P1 = B.addMonths(M, -1);
  const tx = (id, account_id, amount, date, category_id, payee = 'Demo Shop', more = {}) => ({ id, account_id, amount, date, category_id, payee, cleared: 0, ...more });
  /** A small fictional budget. Groceries overspent $80.00 (cash) this month; Fuel has $200.00; last month Fuel overspent $60.00 on Visa Demo. */
  const seed = async () => {
    for (const t of [...TABLES, 'history', 'outbox']) await db[t].clear();
    await store.putMany('accounts', [{ id: 'chk', name: 'Demo Checking', type: 'checking', on_budget: 1, sort: 0 }, { id: 'sav', name: 'Demo Savings', type: 'savings', on_budget: 1, sort: 1 }, { id: 'visa', name: 'Visa Demo', type: 'credit', on_budget: 1, sort: 2 }], 'seed');
    await store.putMany('category_groups', [{ id: 'g', name: 'Demo everyday', sort: 0 }], 'seed');
    await store.putMany('categories', [{ id: 'groc', group_id: 'g', name: 'Groceries', sort: 0 }, { id: 'fuel', group_id: 'g', name: 'Fuel', sort: 1 }, { id: 'pay', group_id: 'g', name: 'Card payoff', sort: 2 }], 'seed');
    await store.putMany('transactions', [tx('t1', 'chk', 500000, P1 + '-01', null, 'Starting balance'), tx('t2', 'chk', -18000, M + '-01', 'groc'), tx('t3', 'visa', -6000, P1 + '-10', 'fuel', 'Demo Fuel Stop')], 'seed');
    await store.assign('groc', M, 10000); await store.assign('fuel', M, 20000);
    await store.setPref('setup:done', '1'); await store.setPref('payoff_category_id', 'pay');
  };
  window.QA = { store, B, F, db, TABLES, canon, strip, raw, mem, diff, screen, settle, figures, wait, failNth, failMarked, M, P1, tx, seed };
}
