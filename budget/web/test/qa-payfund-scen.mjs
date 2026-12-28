// QA helper (not a test): writes the worked example's states (and a wide 8-card page, and a large budget) as
// database rows (JSON) for the browser / WebView screen checks:  node test/qa-payfund-scen.mjs <outdir>
import { B, F, M, P1, P2, P3, T0, situation, takeBack, fundWith, addPay, asg, sumAsg, setAsg, rng } from './qa-payfund-lib.mjs';
import fs from 'node:fs';
const out = process.argv[2];
const NOW = Date.now() - 86400e3 * 3;
export const rowsOf = d => {
  const b = { deleted: 0, updated_at: NOW };
  // Entry times that keep the order the transactions were made in (a same-day payment and purchase count in that order).
  const rank = new Map([...d.txs].sort((x, y) => x.created_at - y.created_at).map((t, i) => [t.id, i]));
  return {
    accounts: d.accounts.map(a => ({ ...b, closed: 0, reconciled_balance: 0, ...a })),
    category_groups: d.groups.map(g => ({ ...b, is_income: 0, ...g })),
    categories: d.categories.map(c => ({ ...b, ...c })),
    budget_months: d.months.map(m => ({ ...b, id: `bm-${m.category_id}-${m.month}`, ...m })),
    transactions: d.txs.map(t => ({ ...b, memo: '', cleared: 1, transfer_id: null, ...t, created_at: NOW + rank.get(t.id) * 1000 })),
    household_prefs: [...Object.entries(d.prefs).map(([id, value]) => ({ ...b, id, value: String(value) })), { ...b, id: 'setup:done', value: '1' }],
  };
};
const USER = { 'debt:strategy': 'avalanche', 'debt:visa': JSON.stringify({ apr: 29 }) };
const at = situation(USER);
const scen = {};
scen.end = at[5];                                  // $49.92 short · $1,075.00 to fund; Visa Demo $40.00 left after the take-back
// After the first take-back, with cash spending filed in Card payoff: the longest sentence.
scen.long = { ...at[1], txs: [...at[1].txs, { id: 'cash1', account_id: 'chk', amount: -5000, date: M + '-04', category_id: 'pay', payee: 'Demo Shop', created_at: 99, deleted: 0 }] };
// Part taken back: Visa Demo keeps $550.00 (neutral row), Gold Demo funded.
scen.part = takeBack(F, fundWith(F, at[0], 10000), 50000).d;
// Your own card order / a card left out of the plan (the other endings).
scen.order = { ...at[1], prefs: { ...at[1].prefs, roll_fund_by_plan: '0', roll_fund_order: JSON.stringify(['visa', 'gold', 'store']) } };
scen.out = { ...at[1], prefs: { ...at[1].prefs, 'debt:exclude': JSON.stringify(['store']) } };
// The longest words of the wording pass. A card's page with both lines (rolled, and "isn't set aside because ...
// was taken back"), and a Fund all note with both sentences (own shortfall, taken-back money) and three cards:
// the end state with $50.00 of cash spending filed in Card payoff; the same with long card names.
scen.words = { ...at[5], txs: [...at[5].txs, { id: 'cash1', account_id: 'chk', amount: -5000, date: M + '-04', category_id: 'pay', payee: 'Demo Shop', created_at: 99, deleted: 0 }] };
{
  const long = { visa: 'Travel Demo Platinum Preferred', gold: 'Demo Cashback Everyday Gold', store: 'Demo Outlet Store Card' };
  scen.wordslong = { ...scen.words, accounts: scen.words.accounts.map(a => (long[a.id] ? { ...a, name: long[a.id] } : a)) };
}
// Two cards left out of the debt plan, one behind the other, cash spending filed in Card payoff: "..., then other cards."
{
  let n = 0; const tx = (acct, amount, cat, payee) => ({ id: 'o' + (++n), account_id: acct, amount, date: M + '-02', category_id: cat, payee, created_at: n, deleted: 0 });
  scen.out2 = { accounts: at[0].accounts.filter(a => a.id !== 'visa'), groups: at[0].groups, categories: at[0].categories, scheduled: [], rules: [], months: [],
    txs: [tx('chk', 100000, null, 'Paycheck'), tx('gold', -3000, 'pay', 'Starting balance'), tx('store', -5000, 'pay', 'Starting balance'), tx('chk', -1000, 'pay', 'Demo Shop')],
    prefs: { payoff_category_id: 'pay', roll_card_overspending: '1', 'debt:exclude': JSON.stringify(['gold', 'store']) } };
}
// Eight cards with long names, each short, money taken back: the tallest Payments to fund card.
{
  const names = ['Visa Demo', 'Gold Demo', 'Store card', 'Demo Rewards', 'Travel Demo Platinum Preferred', 'Demo Cashback Everyday', 'Fuel Demo', 'Demo Outlet Store Card'];
  const cards = names.map((name, i) => ({ id: 'c' + i, name, type: 'credit', on_budget: 1, sort: i + 1 }));
  let n = 0; const tx = (acct, amount, date, cat, extra = {}) => ({ id: 'w' + (++n), account_id: acct, amount, date, category_id: cat, payee: 'Demo Shop', created_at: n, deleted: 0, ...extra });
  let d = { accounts: [{ id: 'chk', name: 'Demo Checking', type: 'checking', on_budget: 1, sort: 0 }, ...cards], groups: at[0].groups, categories: at[0].categories, scheduled: [], rules: [],
    months: [asg('groc', M, 240000)], prefs: { payoff_category_id: 'pay', roll_card_overspending: '1', 'debt:c1': JSON.stringify({ min: 123456, apr: 28 }), 'debt:c4': JSON.stringify({ min: 9999, apr: 19 }) },
    txs: [tx('chk', 2500000, P2 + '-01', null, { payee: 'Paycheck' }), ...cards.map((c, i) => tx(c.id, -(150000 + i * 123457), P2 + '-02', 'pay', { payee: 'Starting balance' })), ...cards.slice(0, 4).map((c, i) => tx(c.id, -(30000 + i * 10000), M + '-05', 'groc'))] };
  d = takeBack(F, d, 150000).d;
  d = addPay(d, 'c1', 123456, T0);
  d.scheduled = [{ id: 'sch1', account_id: 'chk', transfer_to: 'c0', amount: -5000, payee: 'Transfer', next_date: M + '-30', freq: 'monthly', deleted: 0, updated_at: NOW }, { id: 'sch2', account_id: 'chk', transfer_to: 'c4', amount: -5000, payee: 'Transfer', next_date: M + '-20', freq: 'monthly', deleted: 0, updated_at: NOW }];
  scen.eight = d;
}
// A large budget: the example with five years of everyday transactions under it.
{
  const r = rng(7), txs = [...at[5].txs]; let n = 0;
  for (let y = 0; y < 60; y++) { const m = B.addMonths(P3, -y); for (let i = 0; i < 280; i++) txs.push({ id: 'L' + (++n), account_id: 'chk', amount: -(100 + Math.floor(r() * 9000)), date: m + '-' + String(1 + Math.floor(r() * 28)).padStart(2, '0'), category_id: ['groc', 'gas', 'misc'][i % 3], payee: 'Demo Shop', created_at: n, deleted: 0 }); txs.push({ id: 'L' + (++n), account_id: 'chk', amount: 1500000, date: m + '-01', category_id: null, payee: 'Paycheck', created_at: n, deleted: 0 }); }
  const months = [...at[5].months];
  for (let y = 0; y < 60; y++) { const m = B.addMonths(P3, -y); for (const c of ['groc', 'gas', 'misc']) months.push(asg(c, m, 480000)); }
  scen.large = { ...at[5], txs, months };
}
for (const [k, d] of Object.entries(scen)) {
  const P = F.paymentsToFund(d, M, T0), c = B.coverageAll(d, M);
  console.log(k, d.txs.length, 'txs |', P.lines.map(l => `${l.name} short ${l.short} fund ${l.fund}`).join('; '), '| all', P.fundAll, '| ready', Object.keys(c).map(i => `${i} ${c[i].ready}/${c[i].back || 0}`).join(' '));
  if (/^words|^out2/.test(k)) { const can = P.lines.filter(l => l.fund > 0); console.log('   Fund all note: ' + F.fundNote(d, M, P.fundAll, can.map(l => l.name))); for (const a of d.accounts) { const t = F.payoffDebtLines(c[a.id], 'Card payoff').map(l => B.fmt(l.amount) + l.text).join(''); if (t) console.log(`   ${a.name}'s page: ${t}`); } }
  if (out) fs.writeFileSync(`${out}/scen-${k}.json`, JSON.stringify(rowsOf(d)));
}
process.exit(0);
