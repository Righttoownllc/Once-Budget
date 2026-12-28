// QA helper (not a test; run by hand): paymentsToFund and Accounts' first draw, this tree against v1.75.10, on a
// large budget (the example over five years of transactions, ~16.9k) and on an 8-card page; cold caches each run.
import { B, F, B0, F0, Views, Views0, M, T0, show, unmount, gen } from './qa-payfund-lib.mjs';
import fs from 'node:fs';
const dir = process.argv[2];
const load = k => { const r = JSON.parse(fs.readFileSync(`${dir}/scen-${k}.json`, 'utf8')); return { accounts: r.accounts, groups: r.category_groups, categories: r.categories, months: r.budget_months, txs: r.transactions, scheduled: r.scheduled || [], rules: [], prefs: Object.fromEntries(r.household_prefs.map(p => [p.id, p.value])) }; };
const fresh = d => ({ ...d, txs: [...d.txs], months: [...d.months], accounts: [...d.accounts], categories: [...d.categories], groups: [...d.groups], prefs: { ...d.prefs } });
const med = a => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
const max = a => Math.max(...a);
async function run(name, d0, n = 15) {
  const out = {};
  for (const [tag, Bx, Fx, V] of [['new', B, F, Views], ['v1.75.10', B0, F0, Views0], ['new (2nd pass)', B, F, Views], ['v1.75.10 (2nd pass)', B0, F0, Views0]]) {
    const tf = [], ta = [], tc = [];
    for (let i = 0; i < n; i++) {
      let d = fresh(d0), t = performance.now(); Bx.coverageAll(d, M); tc.push(performance.now() - t);
      d = fresh(d0); t = performance.now(); const P = Fx.paymentsToFund(d, M, T0); tf.push(performance.now() - t); out.rows = P.lines.length;
      d = fresh(d0); t = performance.now(); await show(V.Accounts, d); ta.push(performance.now() - t); await unmount();
    }
    console.log(`${name.padEnd(34)} ${tag.padEnd(20)} coverageAll ${med(tc).toFixed(1)} ms (max ${max(tc).toFixed(0)})   paymentsToFund ${med(tf).toFixed(1)} ms (max ${max(tf).toFixed(0)})   Accounts first draw ${med(ta).toFixed(1)} ms (max ${max(ta).toFixed(0)})   rows ${out.rows}`);
  }
}
await run('large (16.9k transactions, 3 cards)', load('large'));
await run('8 cards, 7 rows short', load('eight'));
await run('example (3 cards)', load('end'));
// A generated 5-card budget with the most rows.
let best = null; for (let s = 1; s <= 600; s++) { const g = gen(s); if (g.info.nc === 5 && g.info.hasPayoff) { const n = F.paymentsToFund(g.d, M, T0).lines.filter(l => l.fund > 0).length; if (!best || n > best.n) best = { n, d: g.d, s }; } }
await run(`generated seed ${best.s} (5 cards)`, best.d);
process.exit(0);
