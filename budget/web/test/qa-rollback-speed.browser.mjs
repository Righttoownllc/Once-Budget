// QA: speed on Chromium's real IndexedDB (headless), data layer only, as the Android app offline.
// Medians over REPS runs per build, the builds taken in turn (A B B A) so drift does not favour one:
//   import of 15,000 transactions in one putMany, and in 24 parts (as the CSV import screen does);
//   1,000 single transaction saves on that budget; 300 assignments; 100 two-source Covers;
//   cold open: the first loadAll() of a page that has read nothing (15,000 transactions, 3,000 assignments).
//   node test/qa-rollback-speed.browser.mjs <budget/web A> <budget/web B> [reps]
import { harness } from './qa-rollback-lib.mjs';
import { resolve } from 'node:path';
const roots = [process.argv[2], process.argv[3]].map(r => resolve(r));
const REPS = Number(process.argv[4]) || 5;
const res = roots.map(() => ({}));
const add = (i, k, v) => (res[i][k] ||= []).push(v);
async function once(i) {
  const h = await harness({ root: roots[i], apiPort: 9 });
  try {
    const ctx = await h.context({ native: true }); const page = await h.blank(ctx);
    for (let rep = 0; rep < REPS; rep++) {
      const r = await page.evaluate(async () => {
        const QA = window.QA, { store, db, B, F } = QA, out = {};
        const rows = (tag, n) => Array.from({ length: n }, (_, i) => QA.tx(tag + i, i % 3 ? 'chk' : 'visa', -100 - (i % 900), QA.P1 + '-' + String(1 + i % 28).padStart(2, '0'), i % 2 ? 'fuel' : 'groc', 'Demo Shop ' + (i % 50)));
        const time = async fn => { const t = performance.now(); await fn(); return performance.now() - t; };
        await QA.seed(); await QA.mem();
        out['import 15,000 in one go'] = await time(() => store.putMany('transactions', rows('a', 15000), 'Import'));
        await QA.seed(); await QA.mem();
        out['import 15,000 in 24 parts'] = await time(async () => { const all = rows('b', 15000); for (let k = 0; k < all.length; k += 625) await store.putMany('transactions', all.slice(k, k + 625), 'CSV import'); });
        await store.putMany('budget_months', Array.from({ length: 3000 }, (_, k) => ({ id: 'bmbig' + k, category_id: 'old' + k, month: '2020-01', assigned: k })), 'big');
        await QA.mem();
        out['1,000 single saves'] = await time(async () => { for (let k = 0; k < 1000; k++) await store.put('transactions', QA.tx('s' + k, 'chk', -1 - k, QA.M + '-05', 'fuel', 'Demo Single')); });
        out['300 assignments'] = await time(async () => { for (let k = 0; k < 300; k++) await store.assign('c' + (k % 40), QA.M, 100 + k); });
        await store.assign('fuel', QA.M, 9000000);
        out['100 two-source Covers'] = await time(async () => { for (let k = 0; k < 100; k++) { await store.put('transactions', QA.tx('ov' + k, 'chk', -300, QA.M + '-06', 'groc', 'Demo Over')); const d = await B.loadAll(); await F.coverFromMany(d, QA.M, ['groc'], [{ src: 'fuel', amount: 100 }, { src: 'rta', amount: 200000 }], 'Covered Groceries'); } }) ;
        out['one loadAll after a save (warm)'] = await time(async () => { await store.setPref('demo:x', String(Math.random())); await B.loadAll(); });
        return out;
      });
      for (const [k, v] of Object.entries(r)) add(i, k, v);
      await h.reload(page);
      const cold = await page.evaluate(async () => { const t = performance.now(); const d = await window.QA.B.loadAll(); return { ms: performance.now() - t, n: d.txs.length }; });
      add(i, 'cold open: first loadAll (' + cold.n + ' transactions)', cold.ms);
    }
  } finally { await h.close(); }
}
for (const i of [0, 1, 1, 0]) await once(i);
const med = a => { const s = [...a].sort((x, y) => x - y); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };
console.log(`A = ${roots[0]}\nB = ${roots[1]}\n${REPS * 2} runs each; medians in ms (min-max)`);
for (const k of Object.keys(res[0])) {
  const a = res[0][k], b = res[1][k], ma = med(a), mb = med(b);
  console.log(`  ${k.padEnd(52)} A ${ma.toFixed(0).padStart(6)} (${Math.min(...a).toFixed(0)}-${Math.max(...a).toFixed(0)})   B ${mb.toFixed(0).padStart(6)} (${Math.min(...b).toFixed(0)}-${Math.max(...b).toFixed(0)})   A vs B ${((ma / mb - 1) * 100).toFixed(1)}%`);
}
