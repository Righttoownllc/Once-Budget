// QA (independent tester): what payFunding costs on a large budget, beside monthView (which the page needs anyway)
// and beside the previous release (PF_BASE=<its src/>). 30 scheduled bills, 40 categories, 2,000 / 20,000 transactions.
//   node --no-warnings test/qa-payfund-speed.mjs
process.env.QA_LIB = '1';
import { pathToFileURL } from 'node:url';
const { P, B, F } = await import('./qa-payfund-oracle.mjs');
const base = process.env.PF_BASE ? { B: await import(pathToFileURL(process.env.PF_BASE.replace(/\/?$/, '/')).href + 'budget.js'), F: await import(pathToFileURL(process.env.PF_BASE.replace(/\/?$/, '/')).href + 'features.js') } : null;
function big(nTx, split) {
  let s = 7; const r = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff, int = (a, b) => a + Math.floor(r() * (b - a + 1));
  const categories = Array.from({ length: 40 }, (_, i) => ({ id: 'c' + i, group_id: 'g' + (i % 4), name: 'Category ' + i, sort: i, target: i % 5 ? int(20, 600) * 100 : 0, goal_type: i % 11 === 0 ? 'by_date' : 'monthly', goal_date: i % 11 === 0 ? '2027-09-01' : null }));
  const txs = [], months = [];
  for (let i = 0; i < nTx; i++) { const mo = int(0, 23), y = 2025 + Math.floor(mo / 12), m = String(mo % 12 + 1).padStart(2, '0'); const inc = i % 12 === 0; txs.push({ id: 't' + i, account_id: i % 4 ? 'chk' : 'visa', amount: inc ? int(1500, 3000) * 100 : -int(100, 9000), date: `${y}-${m}-${String(int(1, 28)).padStart(2, '0')}`, category_id: inc ? null : 'c' + int(0, 39), payee: 'Corner Shop' }); }
  for (let mo = 0; mo < 25; mo++) { const y = 2025 + Math.floor(mo / 12), m = String(mo % 12 + 1).padStart(2, '0'); for (const c of categories) months.push({ category_id: c.id, month: `${y}-${m}`, assigned: int(0, 400) * 100 }); }
  const scheduled = Array.from({ length: 30 }, (_, i) => ({ id: 's' + i, account_id: 'chk', payee: 'Demo bill ' + i, category_id: 'c' + i, amount: -int(20, 900) * 100, next_date: `2027-01-${String(int(6, 28)).padStart(2, '0')}`, frequency: ['monthly', 'weekly', 'biweekly', 'yearly'][i % 4] }));
  return { accounts: [{ id: 'chk', name: 'Demo Checking', type: 'checking', on_budget: 1 }, { id: 'visa', name: 'Visa Demo', type: 'credit', on_budget: 1 }], groups: [0, 1, 2, 3].map(i => ({ id: 'g' + i, name: 'Group ' + i, sort: i })), categories, months, txs, scheduled, rules: [],
    prefs: { payoff_category_id: 'c39', 'pay:schedule': JSON.stringify([{ id: 'p', name: '', freq: 'biweekly', start: '2027-01-01', weekend: 'before' }, { id: 'q', name: 'Side job', freq: 'semimonthly', days: [5, 20], weekend: 'before' }]), 'pay:split': split ? '1' : '0' } };
}
const fresh = d => ({ ...d, txs: [...d.txs], months: [...d.months], prefs: { ...d.prefs } });   // new identities: nothing cached
const time = (fn, n = 15) => { const t = []; for (let i = 0; i < n; i++) { const a = performance.now(); fn(); t.push(performance.now() - a); } t.sort((a, b) => a - b); return t[Math.floor(n / 2)].toFixed(2); };
for (const nTx of [2000, 20000]) for (const split of [false, true]) {
  const d = big(nTx, split), M = '2027-01', T = '2027-01-06';
  const mv = time(() => { const x = fresh(d); B.monthView(x, M); });
  const pf = time(() => { const x = fresh(d); P.payFunding(x, M, T); });
  const pfAfter = time(() => { const x = fresh(d); B.monthView(x, M); const a = performance.now(); P.payFunding(x, M, T); globalThis.__own = performance.now() - a; });
  const own = time(() => { const x = fresh(d); B.monthView(x, M); const a = performance.now(); for (let i = 0; i < 20; i++) P.payFunding({ ...x, scheduled: [...x.scheduled] }, M, T); globalThis.__o = (performance.now() - a) / 20; });
  const x = fresh(d); B.monthView(x, M); let a = performance.now(); for (let i = 0; i < 50; i++) P.payFunding({ ...x, scheduled: [...x.scheduled] }, M, T); const ownMs = ((performance.now() - a) / 50).toFixed(3);
  a = performance.now(); for (let i = 0; i < 50; i++) P.payFunding({ ...x, scheduled: [...x.scheduled] }, '2027-02', T); const otherMs = ((performance.now() - a) / 50).toFixed(3);
  a = performance.now(); for (let i = 0; i < 4000; i++) P.payFunding(x, M, T); const memoUs = ((performance.now() - a) / 4000 * 1000).toFixed(2);
  const p = P.payFunding(x, M, T);
  const fill = time(() => { const y = fresh(d); F.fillToTargets(y, M, M); });
  const fillBase = base ? time(() => { const y = fresh(d); base.F.fillToTargets(y, M, M); }) : '-';
  console.log(`${nTx} txs, switch ${split ? 'on ' : 'off'}: monthView cold ${mv} ms | payFunding cold (incl. monthView) ${pf} ms | payFunding's own work ${ownMs} ms (another month's page: ${otherMs} ms, with next month's monthView cold the first time) | repeated call (cached) ${memoUs} µs | rows now ${p.now.length} later ${p.later.length} | fillToTargets cold ${fill} ms (1.75.13: ${fillBase} ms)`);
}
