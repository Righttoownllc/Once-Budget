// QA helper (not a test): the generator of fictional budgets of qa-card-payments.test.mjs, shared with
// payment-attribution.test.mjs. 2-4 cards; minimums entered or estimated; cards left out of the debt plan; snowball,
// avalanche and your-own-order; debt rolled from several months, a month left unrolled ("Not now"); starting balances
// in the payoff category or uncategorized; overspent categories on cards; payments this month: none, the exact
// minimum, split in two, a cent short, beyond what was set aside; money assigned to the payoff category this month
// and earlier; an off-budget card; rolling off; no payoff category. gen(seed, B, F): B = budget.js, F = features.js.
const asg = (c, m, a) => ({ category_id: c, month: m, assigned: a, deleted: 0 });
const sumAsg = (d, c, m) => d.months.filter(b => b.category_id === c && b.month === m && !b.deleted).reduce((t, b) => t + b.assigned, 0);
export const rng = seed => { let s = seed >>> 0; return () => { s |= 0; s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; };
export function gen(seed, B, F) {
  const M = B.ym(), P1 = B.addMonths(M, -1), P2 = B.addMonths(M, -2), P3 = B.addMonths(M, -3);
  const r = rng(seed), int = (a, b) => a + Math.floor(r() * (b - a + 1)), pick = a => a[int(0, a.length - 1)], chance = p => r() < p;
  const money = (a, b) => (chance(0.5) ? int(a, b) * 100 : int(a * 100, b * 100));   // whole dollars or odd cents
  let n = 0;
  const tx = (acct, cents, date, cat, extra = {}) => ({ id: 't' + (++n), account_id: acct, amount: cents, date, category_id: cat, payee: 'Demo Shop', created_at: n, ...extra });
  const pay = (card, cents, date) => { const id = 'p' + (++n); return [tx('chk', -cents, date, null, { transfer_id: id, payee: 'Transfer' }), tx(card, cents, date, null, { transfer_id: id, payee: 'Transfer' })]; };
  const names = ['Visa Demo', 'Store card', 'Gold Demo', 'Demo Rewards'];
  const nc = int(2, 4);
  const cards = names.slice(0, nc).map((name, i) => ({ id: 'c' + i, name, type: 'credit', on_budget: 1, sort: i + 1 }));
  const offBudget = chance(0.25);
  if (offBudget) cards[nc - 1].on_budget = 0;
  const accounts = [{ id: 'chk', name: 'Demo Checking', type: 'checking', on_budget: 1, sort: 0 }, ...cards];
  const groups = [{ id: 'g', name: 'Everyday', sort: 0 }, { id: 'd', name: 'Debt', sort: 1 }];
  const hasPayoff = !chance(0.07);
  const categories = [['groc', 'Groceries', 'g'], ['fun', 'Hobbies', 'g'], ['gas', 'Fuel', 'g'], ['pay', 'Card payoff', 'd']].map(([id, name, group_id], i) => ({ id, group_id, name, sort: i, target: 0, note: '' }));
  const cats = ['groc', 'fun', 'gas'];
  const rollOn = hasPayoff && !chance(0.15);
  const prefs = { ...(hasPayoff ? { payoff_category_id: 'pay' } : {}), roll_card_overspending: rollOn ? '1' : '0' };
  for (const c of cards) { if (chance(0.75)) prefs['debt:' + c.id] = JSON.stringify({ apr: int(9, 31), ...(chance(0.85) ? { min: pick([2500, 3500, 4000, 5000, 7500, 12000, 20000, 40000, int(1000, 30000)]) } : {}) }); }
  const excl = cards.filter(() => chance(0.15)).map(c => c.id);
  if (excl.length) prefs['debt:exclude'] = JSON.stringify(excl);
  if (chance(0.4)) prefs['debt:strategy'] = 'avalanche';
  if (chance(0.25)) { prefs.roll_fund_by_plan = '0'; prefs.roll_fund_order = JSON.stringify(cards.filter(() => chance(0.7)).map(c => c.id).sort(() => r() - 0.5)); }
  const txs = [tx('chk', int(3000, 9000) * 100, P3 + '-01', null, { payee: 'Paycheck' })];
  const months = [];
  for (const c of cards) {
    const k = r();
    if (k < 0.4 && hasPayoff && c.on_budget) txs.push(tx(c.id, -money(100, 900), P3 + '-02', 'pay', { payee: 'Starting balance' }));
    else if (k < 0.55) txs.push(tx(c.id, -money(100, 900), P3 + '-02', null, { payee: 'Starting balance' }));
  }
  for (const m of [P3, P2, P1, M]) {
    for (const cat of cats) if (chance(0.6)) months.push(asg(cat, m, money(20, 300)));
    for (const c of cards) for (let i = int(0, 2); i > 0; i--) txs.push(tx(c.id, -money(5, 250), m + '-' + String(int(3, 27)).padStart(2, '0'), !c.on_budget || chance(0.08) ? null : pick(cats)));
    if (chance(0.3)) txs.push(tx('chk', -money(5, 120), m + '-' + String(int(3, 27)).padStart(2, '0'), pick(cats)));   // cash spending too
    if (chance(0.5)) txs.push(tx('chk', int(500, 3000) * 100, m + '-15', null, { payee: 'Paycheck' }));
  }
  // payments in earlier months
  for (const m of [P2, P1]) for (const c of cards) if (chance(0.25)) txs.push(...pay(c.id, money(10, 400), m + '-' + String(int(5, 25)).padStart(2, '0')));
  let d = { accounts, groups, categories, months, txs, scheduled: [], rules: [], prefs };
  const consolidate = x => { const by = {}; for (const b of x.months) by[b.category_id + '|' + b.month] = (by[b.category_id + '|' + b.month] || 0) + b.assigned; return { ...x, months: Object.entries(by).map(([k, a]) => { const [c, m] = k.split('|'); return asg(c, m, a); }) }; };
  d = consolidate(d);
  // month-end rolls: all through P1, or P1 left unrolled ("Not now"), or P2 too
  let mode = 'none';
  if (rollOn) {
    mode = pick(['all', 'all', 'all', 'notnowP1', 'notnowP2', 'none']);
    const doRoll = (from, through) => { const { after } = F.planRoll(d, from, through, 'pay'); d = consolidate(after); };
    if (mode === 'all') doRoll(P3, P1);
    if (mode === 'notnowP1') doRoll(P3, P2);
    if (mode === 'notnowP2') { doRoll(P3, P3); doRoll(P1, P1); }
    d = { ...d, prefs: { ...d.prefs, rolled_through: P1 } };
  }
  const add = (c, m, a) => { d = { ...d, months: [...d.months.filter(b => !(b.category_id === c && b.month === m)), asg(c, m, sumAsg(d, c, m) + a)] }; };
  // money assigned to payoff earlier and this month
  if (hasPayoff) { if (chance(0.2)) add('pay', P2, money(10, 300)); if (chance(0.3)) add('pay', P1, money(10, 400)); if (chance(0.4)) add('pay', M, money(5, 400)); }
  // payments this month: none, small, exactly the minimum, split in two, bigger than set aside
  const extra = [];
  for (const c of cards) {
    const k = r(); const dl = B.debtList(d).find(x => x.id === c.id); const cov = B.coverageAll(d, M)[c.id];
    const day = () => M + '-' + String(int(1, 28)).padStart(2, '0');
    if (!dl) continue;
    if (k < 0.15) extra.push(...pay(c.id, dl.min, day()));
    else if (k < 0.25) { const a = Math.floor(dl.min / 2); extra.push(...pay(c.id, a, day()), ...pay(c.id, dl.min - a - (chance(0.5) ? 0 : 1), day())); }
    else if (k < 0.4) extra.push(...pay(c.id, Math.min(dl.balance, (cov?.ready || 0) + money(1, 300)), day()));   // beyond what was ready
    else if (k < 0.5) extra.push(...pay(c.id, Math.min(dl.balance, int(1, Math.max(1, dl.min - 1))), day()));
    else if (k < 0.55) extra.push(...pay(c.id, dl.balance, day()));
  }
  d = { ...d, txs: [...d.txs, ...extra] };
  return { d, info: { seed, nc, offBudget, hasPayoff, rollOn, mode, excl, byPlan: prefs.roll_fund_by_plan !== '0', strategy: prefs['debt:strategy'] || 'snowball' } };
}
