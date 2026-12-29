// QA helper (not a test; run by hand): speed of "take-back by purchase date" against v1.75.11 on budgets of about
// 2,000 and 20,000 transactions, with and without money taken back:
//   QA_PAYFUND_REF=4add68a node --no-warnings test/qa-tbd-speed.mjs
// coverageAll first call after a transaction change and repeated; one keystroke in the Take back sheet
// (payoffShift on unchanged data, the amount changing); first draw of the Budget page and of Accounts.
import { B, F, B0, F0, Views, Views0, noBase, BASE_REF, M, T0, show, unmount, rng, asg, sumAsg, setAsg, takeBack } from './qa-payfund-lib.mjs';
if (noBase) { console.log(noBase); process.exit(2); }
function big(monthsBack, paidShare, overspend) {
  const r = rng(90210 + monthsBack), int = (a, b) => a + Math.floor(r() * (b - a + 1)), pick = a => a[int(0, a.length - 1)];
  let n = 0; const tx = (acct, cents, date, cat, extra = {}) => ({ id: 'L' + String(++n).padStart(6, '0'), account_id: acct, amount: cents, date, category_id: cat, payee: 'Demo Shop', created_at: n, deleted: 0, ...extra });
  const cats = Array.from({ length: 14 }, (_, i) => 'c' + i), cards = ['k0', 'k1', 'k2', 'k3'];
  const first = B.addMonths(M, -monthsBack);
  const txs = [tx('chk', 90000000, first + '-01', null, { payee: 'Paycheck' })], months = [];
  for (let k = -monthsBack; k <= 0; k++) {
    const m = B.addMonths(M, k), spent = {}, byCat = {};
    for (let i = 0; i < 400; i++) { const c = pick(cards), a = int(200, 9000), cat = i % 97 === 0 ? null : pick(cats); spent[c] = (spent[c] || 0) + a; if (cat) byCat[cat] = (byCat[cat] || 0) + a; txs.push(tx(c, -a, m + '-' + String(int(1, 27)).padStart(2, '0'), cat)); }
    for (const c of cats) months.push(asg(c, m, overspend && c === 'c3' ? Math.floor((byCat[c] || 0) * 0.8) : (byCat[c] || 0) + 5000));
    if (paidShare && k < 0) for (const c of cards) { const id = 'P' + (++n), a = Math.floor(spent[c] * paidShare); txs.push(tx('chk', -a, B.addMonths(m, 1) + '-20', null, { transfer_id: id, payee: 'Transfer' }), tx(c, a, B.addMonths(m, 1) + '-20', null, { transfer_id: id, payee: 'Transfer' })); }
  }
  return { accounts: [{ id: 'chk', name: 'Demo Checking', type: 'checking', on_budget: 1, sort: 0 }, ...cards.map((c, i) => ({ id: c, name: ['Visa Demo', 'Gold Demo', 'Store card', 'Demo Rewards'][i], type: 'credit', on_budget: 1, sort: i + 1 }))], groups: [{ id: 'g', name: 'Everyday', sort: 0 }, { id: 'dg', name: 'Debt', sort: 1 }],
    categories: [...cats.map((c, i) => ({ id: c, group_id: 'g', name: 'Category ' + i, sort: i, target: 0, note: '' })), { id: 'pay', group_id: 'dg', name: 'Card payoff', sort: 99, target: 0, note: '' }], months, txs, scheduled: [], rules: [], prefs: { payoff_category_id: 'pay', roll_card_overspending: '0' } };
}
const fresh = d => ({ ...d, txs: [...d.txs] });
const med = a => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)], p90 = a => [...a].sort((x, y) => x - y)[Math.floor(a.length * 0.9)];
const ms = a => `${med(a).toFixed(1)} (p90 ${p90(a).toFixed(1)})`;
console.log(`baseline ${BASE_REF}; times in ms, median (90th percentile), node`);
for (const [size, mb] of [['~2,000 transactions', 4], ['~20,000 transactions', 48]]) for (const [shape, share, over] of [['cards paid 97% each month', 0.97, false], ['cards never paid, one category overspent each month', 0, true]]) {
  const d0 = big(mb, share, over);
  const here = F.payoffTakeable(d0, M, M).here;
  const d1 = here > 0 ? takeBack(F, d0, Math.floor(here / 2)).d : d0;
  for (const [name, d] of [['nothing taken back', d0], ['half taken back', d1]]) {
    const T = { new: {}, base: {} };
    const push = (v, k, x) => (T[v][k] ||= []).push(x);
    const order = [['new', B, F, Views], ['base', B0, F0, Views0]];
    for (let rep = 0; rep < 24; rep++) for (let q = 0; q < 2; q++) {
      const [v, Bx, Fx, V] = order[(rep + q) % 2];
      let x = fresh(d), a = performance.now(); Bx.coverageAll(x, M); push(v, 'coverageAll, first after a transaction change', performance.now() - a);
      a = performance.now(); for (let i = 0; i < 20; i++) Bx.coverageAll(x, M); push(v, 'coverageAll, repeated (x20)', performance.now() - a);
      // The Take back sheet: open (first simulation), then keystrokes with other amounts on the same data.
      x = fresh(d); Bx.coverageAll(x, M);
      const can = Fx.payoffTakeable(x, M, M).here;
      if (can > 10) {
        a = performance.now(); Fx.payoffShift(x, M, -Math.floor(can / 3), M); push(v, 'Take back sheet: first amount', performance.now() - a);
        const ks = []; for (let i = 1; i <= 6; i++) { a = performance.now(); Fx.payoffShift(x, M, -Math.floor(can * i / 7) - i, M); ks.push(performance.now() - a); }
        push(v, 'Take back sheet: a keystroke (median of 6 amounts)', med(ks)); push(v, 'Take back sheet: slowest of 6 keystrokes', Math.max(...ks));
      }
      if (rep < 8) {
        x = fresh(d); a = performance.now(); await show(V.Accounts, x); push(v, 'Accounts page, first draw', performance.now() - a); await unmount();
        if (Views.Budget && v === 'new') { x = fresh(d); a = performance.now(); await show(Views.Budget, x); push(v, 'Budget (month) page, first draw [new only: one view build]', performance.now() - a); await unmount(); }
      }
    }
    console.log(`\n${size} (${d.txs.length}), ${shape}, ${name} (taken back ${B.fmt(B.payoffHeld(d, M).takenBack)})`);
    for (const k of Object.keys(T.new)) console.log(`   ${k.padEnd(62)} new ${ms(T.new[k]).padEnd(22)} ${T.base[k] ? 'v1.75.11 ' + ms(T.base[k]) + '   difference ' + (med(T.new[k]) - med(T.base[k])).toFixed(1) : ''}`);
  }
}
process.exit(0);
