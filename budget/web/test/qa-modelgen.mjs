// QA helper (not a test): independent generator of fictional budgets for the payment-attribution release gate
// (qa-model-gate.test.mjs). Written from the requirement, not from the builders' generators. Chronological months;
// month-end rolls on the data as it stood then, made by a roll function the caller passes (the current planRoll, the
// v1.75.4 one from qa-oldroll.mjs, or a mix per month). Kinds: 1-4 cards; payments before and after purchases and
// rolls, partial and over-payments (card in credit); refunds with a category, with none, and filed in Card payoff;
// purchases filed in Card payoff; cash spending filed in Card payoff; a cash advance with a category (a categorized
// transfer out of a card); payments and purchases dated next month and the one after; "Not now" months; a month
// rolled twice; a card deleted or taken off budget; no payoff category; rolling off; negative Card payoff
// assignments; Card payoff money in earlier and later months. Fictional data only.
export const rng = seed => { let s = seed >>> 0; return () => { s |= 0; s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; };
export const asg = (c, m, a) => ({ category_id: c, month: m, assigned: a, deleted: 0 });
export const sumAsg = (d, c, m) => d.months.filter(b => b.category_id === c && b.month === m && !b.deleted).reduce((t, b) => t + b.assigned, 0);
export const setAsg = (d, c, m, a) => ({ ...d, months: [...d.months.filter(b => !(b.category_id === c && b.month === m)), asg(c, m, a)] });
export const addAsg = (d, c, m, x) => setAsg(d, c, m, sumAsg(d, c, m) + x);
export const consolidate = x => { const by = {}; for (const b of x.months) by[b.category_id + '|' + b.month] = (by[b.category_id + '|' + b.month] || 0) + b.assigned; return { ...x, months: Object.entries(by).map(([k, a]) => { const [c, m] = k.split('|'); return asg(c, m, a); }) }; };
export const CATS = ['groc', 'fun', 'gas'];

/**
 * gen(seed, B, rollers, opt): B = budget.js (for ym/addMonths only); rollers = [planRoll, ...] one is picked per
 * rolled month; opt.quiet: no payments and no refunds at all (for the comparison with v1.75.4).
 */
export function gen(seed, B, rollers, opt = {}) {
  const M = B.ym(), P1 = B.addMonths(M, -1), P2 = B.addMonths(M, -2), P3 = B.addMonths(M, -3), N = B.addMonths(M, 1), N2 = B.addMonths(M, 2);
  const r = rng(seed * 104729 + 71), int = (a, b) => a + Math.floor(r() * (b - a + 1)), pick = a => a[int(0, a.length - 1)], chance = p => r() < p;
  const money = (a, b) => (chance(0.5) ? int(a, b) * 100 : int(a * 100, b * 100));
  const dd = n => String(n).padStart(2, '0');
  let n = 0;
  const tx = (acct, cents, date, cat, extra = {}) => ({ id: 'm' + String(++n).padStart(5, '0'), account_id: acct, amount: cents, date, category_id: cat, payee: 'Demo Shop', created_at: n, ...extra });
  const pay = (card, cents, date) => { const id = 'mp' + (++n); return [tx('chk', -cents, date, null, { transfer_id: id, payee: 'Transfer' }), tx(card, cents, date, null, { transfer_id: id, payee: 'Transfer' })]; };
  const names = ['Visa Demo', 'Store card', 'Gold Demo', 'Demo Rewards'];
  const nc = int(1, 4);
  const cards = names.slice(0, nc).map((name, i) => ({ id: 'c' + i, name, type: 'credit', on_budget: 1, sort: i + 1 }));
  const offBudget = nc > 1 && chance(0.12);
  if (offBudget) cards[nc - 1].on_budget = 0;
  const accounts = [{ id: 'chk', name: 'Demo Checking', type: 'checking', on_budget: 1, sort: 0 }, ...cards];
  const groups = [{ id: 'g', name: 'Everyday', sort: 0 }, { id: 'd', name: 'Debt', sort: 1 }];
  const hasPayoff = !chance(0.05);
  const categories = [['groc', 'Groceries', 'g'], ['fun', 'Hobbies', 'g'], ['gas', 'Fuel', 'g'], ['pay', 'Card payoff', 'd']].map(([id, name, group_id], i) => ({ id, group_id, name, sort: i, target: 0, note: '' }));
  const rollOn = hasPayoff && !chance(0.12);
  const prefs = { ...(hasPayoff ? { payoff_category_id: 'pay' } : {}), roll_card_overspending: rollOn ? '1' : '0' };
  for (const c of cards) { if (chance(0.75)) prefs['debt:' + c.id] = JSON.stringify({ apr: int(9, 31), ...(chance(0.85) ? { min: pick([2500, 3500, 4000, 5000, 7500, 12000, 20000, int(1000, 30000)]) } : {}) }); }
  const excl = cards.filter(() => chance(0.12)).map(c => c.id);
  if (excl.length) prefs['debt:exclude'] = JSON.stringify(excl);
  if (chance(0.4)) prefs['debt:strategy'] = 'avalanche';
  if (chance(0.25)) { prefs.roll_fund_by_plan = '0'; prefs.roll_fund_order = JSON.stringify(cards.filter(() => chance(0.7)).map(c => c.id).sort(() => r() - 0.5)); }
  let d = { accounts, groups, categories, months: [], txs: [tx('chk', int(3000, 9000) * 100, P3 + '-01', null, { payee: chance(0.5) ? 'Starting balance' : 'Paycheck' })], scheduled: [], rules: [], prefs };
  const addTx = (...t) => { d = { ...d, txs: [...d.txs, ...t] }; };
  const add = (c, m, a) => { d = addAsg(d, c, m, a); };
  const bal = id => d.txs.filter(t => t.account_id === id).reduce((s, t) => s + t.amount, 0);
  const info = { seed, nc, offBudget, hasPayoff, rollOn, mode: '', gone: null, neg: false, refunds: 0, refundPay: 0, overpaid: 0, rolls: 0, twice: false, cashInPay: 0, buyInPay: 0, advance: 0, futurePay: 0, futureBuy: 0, negPay: 0, payLater: 0, payments: 0 };
  for (const c of cards) {
    const k = r();
    if (k < 0.3 && hasPayoff && c.on_budget) addTx(tx(c.id, -money(100, 900), P3 + '-02', 'pay', { payee: 'Starting balance' }));
    else if (k < 0.42) addTx(tx(c.id, -money(100, 900), P3 + '-02', null, { payee: 'Starting balance' }));
    else if (k < 0.5) addTx(tx(c.id, -money(100, 900), P3 + '-02', pick(CATS), { payee: 'Starting balance' }));
  }
  const payments = (m, p) => {
    for (const c of cards) if (chance(p)) {
      const owed = Math.max(0, -bal(c.id)), k = r();
      const day = pick([1, 1, int(2, 10), int(11, 25), 27, 28, 28]);
      const amt = k < 0.3 ? Math.round(owed * r()) : k < 0.5 ? owed : k < 0.6 ? owed + money(1, 80) : money(10, 400);
      if (amt > owed) info.overpaid++;
      if (amt > 0) { info.payments++; addTx(...pay(c.id, amt, m + '-' + dd(day))); }
      if (chance(0.15)) { info.payments++; addTx(...pay(c.id, money(5, 150), m + '-' + dd(int(1, 28)))); }
    }
  };
  const month = (m, past) => {
    for (const cat of CATS) if (chance(0.6)) add(cat, m, money(20, 300));
    if (hasPayoff && chance(past ? 0.25 : 0.4)) { const neg = chance(0.1); if (neg) info.negPay++; add('pay', m, neg ? -money(5, 80) : money(5, 400)); }
    for (const c of cards) for (let i = int(0, 3); i > 0; i--) {
      const k = r();
      const cat = !c.on_budget || k < 0.08 ? null : k < 0.12 && hasPayoff ? 'pay' : pick(CATS);
      if (cat === 'pay') info.buyInPay++;
      addTx(tx(c.id, -money(5, 250), m + '-' + dd(int(1, 28)), cat));
    }
    if (!opt.quiet) for (const c of cards) if (chance(0.14)) {
      const k = r();
      const cat = k < 0.2 ? null : k < 0.35 && hasPayoff && c.on_budget ? 'pay' : pick(CATS);
      info.refunds++; if (cat === 'pay') info.refundPay++;
      addTx(tx(c.id, money(3, 120), m + '-' + dd(int(2, 28)), cat, { payee: 'Demo Shop refund' }));
    }
    if (chance(0.3)) addTx(tx('chk', -money(5, 120), m + '-' + dd(int(3, 27)), pick(CATS)));
    if (hasPayoff && chance(0.05)) { info.cashInPay++; addTx(tx('chk', -money(5, 90), m + '-' + dd(int(3, 27)), 'pay')); }
    // a cash advance with a category: a transfer out of the card whose card leg carries the category
    if (chance(0.05)) { const c = pick(cards), id = 'ma' + (++n), x = money(10, 120), date = m + '-' + dd(int(2, 27)); info.advance++; addTx(tx(c.id, -x, date, pick(CATS), { transfer_id: id, payee: 'Transfer' }), tx('chk', x, date, null, { transfer_id: id, payee: 'Transfer' })); }
    if (chance(0.5)) addTx(tx('chk', int(500, 3000) * 100, m + '-15', null, { payee: 'Paycheck' }));
    if (!opt.quiet) payments(m, past ? 0.4 : 0.45);
  };
  const modes = [];
  for (const m of [P3, P2, P1]) {
    month(m, true);
    d = consolidate(d);
    if (!rollOn) continue;
    const k = r(); const mode = k < 0.66 ? 'roll' : k < 0.84 ? 'notnow' : 'twice';
    const planRoll = pick(rollers);
    modes.push(mode);
    const doRoll = () => { const { plan, after } = planRoll(d, m, m, 'pay'); if (plan.length) info.rolls++; d = consolidate(after); return plan.length; };
    if (mode !== 'notnow') doRoll();
    if (mode === 'twice') {
      const c = pick(cards.filter(c => c.on_budget));
      if (c) { addTx(tx(c.id, -money(5, 200), m + '-' + dd(int(1, 28)), pick(CATS))); if (doRoll()) info.twice = true; }
    }
  }
  info.mode = modes.join(',');
  if (rollOn) d = { ...d, prefs: { ...d.prefs, rolled_through: P1 } };
  month(M, false);
  // next month and the one after: money assigned, purchases, payments
  if (hasPayoff && chance(0.15)) { info.payLater++; add('pay', N, money(5, 300)); }
  if (hasPayoff && chance(0.05)) { info.payLater++; add('pay', N2, money(5, 300)); }
  if (chance(0.12)) add(pick(CATS), N, money(10, 200));
  if (chance(0.1)) { const c = pick(cards); info.futureBuy++; addTx(tx(c.id, -money(5, 150), pick([N, N2]) + '-' + dd(int(1, 20)), c.on_budget ? pick(CATS) : null)); }
  if (!opt.quiet && chance(0.12)) { const c = pick(cards); info.futurePay++; addTx(...pay(c.id, money(10, 300), pick([N, N, N2]) + '-' + dd(int(1, 20)))); }
  d = consolidate(d);
  const k = r(), on = cards.filter(c => c.on_budget);
  if (on.length > 1 && k < 0.05) { const c = pick(on); info.gone = 'off:' + c.id; d = { ...d, accounts: d.accounts.map(a => (a.id === c.id ? { ...a, on_budget: 0 } : a)) }; }
  else if (on.length > 1 && k < 0.10) { const c = pick(on); info.gone = 'del:' + c.id; const tr = new Set(d.txs.filter(t => t.account_id === c.id && t.transfer_id).map(t => t.transfer_id)); d = { ...d, accounts: d.accounts.filter(a => a.id !== c.id), txs: d.txs.filter(t => t.account_id !== c.id).map(t => (tr.has(t.transfer_id) ? { ...t, transfer_id: null } : t)) }; }
  return { d, info };
}
