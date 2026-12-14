// QA helper (not a test): generator of fictional budgets for qa-roll-records.test.mjs. Chronological months, rolls at
// month end on the data as it stood then; payments before and after rolls, partial and over-payments, refunds, months
// left unrolled, a month rolled twice, cards taken off budget or deleted, negative roll amounts, starting balances.
export const rng = seed => { let s = seed >>> 0; return () => { s |= 0; s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; };
export const asg = (c, m, a) => ({ category_id: c, month: m, assigned: a, deleted: 0 });
export const sumAsg = (d, c, m) => d.months.filter(b => b.category_id === c && b.month === m && !b.deleted).reduce((t, b) => t + b.assigned, 0);
export const assignCat = (d, c, extra, m) => ({ ...d, months: [...d.months.filter(b => !(b.category_id === c && b.month === m)), asg(c, m, sumAsg(d, c, m) + extra)] });
export const consolidate = x => { const by = {}; for (const b of x.months) by[b.category_id + '|' + b.month] = (by[b.category_id + '|' + b.month] || 0) + b.assigned; return { ...x, months: Object.entries(by).map(([k, a]) => { const [c, m] = k.split('|'); return asg(c, m, a); }) }; };
export const strip = d => ({ ...d, prefs: Object.fromEntries(Object.entries(d.prefs).filter(([k]) => !k.startsWith('rolledby:'))) });
export const fresh = d => ({ ...d, txs: [...d.txs], months: [...d.months], prefs: { ...d.prefs }, accounts: [...d.accounts] });
export function gen(seed, B, F, opt = {}) {
  const M = B.ym(), P1 = B.addMonths(M, -1), P2 = B.addMonths(M, -2), P3 = B.addMonths(M, -3), N = B.addMonths(M, 1), N2 = B.addMonths(M, 2);
  const r = rng(seed * 7919 + 13), int = (a, b) => a + Math.floor(r() * (b - a + 1)), pick = a => a[int(0, a.length - 1)], chance = p => r() < p;
  const money = (a, b) => (chance(0.5) ? int(a, b) * 100 : int(a * 100, b * 100));
  const dd = n => String(n).padStart(2, '0');
  let n = 0;
  const tx = (acct, cents, date, cat, extra = {}) => ({ id: 't' + (++n), account_id: acct, amount: cents, date, category_id: cat, payee: 'Demo Shop', created_at: n, ...extra });
  const pay = (card, cents, date) => { const id = 'p' + (++n); return [tx('chk', -cents, date, null, { transfer_id: id, payee: 'Transfer' }), tx(card, cents, date, null, { transfer_id: id, payee: 'Transfer' })]; };
  const names = ['Visa Demo', 'Store card', 'Gold Demo', 'Demo Rewards'];
  const nc = int(1, 4);
  const cards = names.slice(0, nc).map((name, i) => ({ id: 'c' + i, name, type: 'credit', on_budget: 1, sort: i + 1 }));
  const offBudget = nc > 1 && chance(0.15);
  if (offBudget) cards[nc - 1].on_budget = 0;
  let accounts = [{ id: 'chk', name: 'Demo Checking', type: 'checking', on_budget: 1, sort: 0 }, ...cards];
  const groups = [{ id: 'g', name: 'Everyday', sort: 0 }, { id: 'd', name: 'Debt', sort: 1 }];
  const hasPayoff = !chance(0.05);
  const categories = [['groc', 'Groceries', 'g'], ['fun', 'Hobbies', 'g'], ['gas', 'Fuel', 'g'], ['pay', 'Card payoff', 'd']].map(([id, name, group_id], i) => ({ id, group_id, name, sort: i, target: 0, note: '' }));
  const cats = ['groc', 'fun', 'gas'];
  const rollOn = hasPayoff && !chance(0.08);
  const prefs = { ...(hasPayoff ? { payoff_category_id: 'pay' } : {}), roll_card_overspending: rollOn ? '1' : '0' };
  for (const c of cards) { if (chance(0.75)) prefs['debt:' + c.id] = JSON.stringify({ apr: int(9, 31), ...(chance(0.85) ? { min: pick([2500, 3500, 4000, 5000, 7500, 12000, 20000, 40000, int(1000, 30000)]) } : {}) }); }
  const excl = cards.filter(() => chance(0.15)).map(c => c.id);
  if (excl.length) prefs['debt:exclude'] = JSON.stringify(excl);
  if (chance(0.4)) prefs['debt:strategy'] = 'avalanche';
  if (chance(0.25)) { prefs.roll_fund_by_plan = '0'; prefs.roll_fund_order = JSON.stringify(cards.filter(() => chance(0.7)).map(c => c.id).sort(() => r() - 0.5)); }
  let d = { accounts, groups, categories, months: [], txs: [tx('chk', int(3000, 9000) * 100, P3 + '-01', null, { payee: chance(0.5) ? 'Starting balance' : 'Paycheck' })], scheduled: [], rules: [], prefs };
  const addTx = (...t) => { d = { ...d, txs: [...d.txs, ...t] }; };
  const add = (c, m, a) => { d = { ...d, months: [...d.months.filter(b => !(b.category_id === c && b.month === m)), asg(c, m, sumAsg(d, c, m) + a)] }; };
  const bal = id => d.txs.filter(t => t.account_id === id).reduce((s, t) => s + t.amount, 0);
  const info = { seed, nc, offBudget, hasPayoff, rollOn, mode: '', excl, byPlan: prefs.roll_fund_by_plan !== '0', strategy: prefs['debt:strategy'] || 'snowball', twice: false, edited: false, gone: null, neg: false, refunds: 0, overpaid: 0, rolls: 0 };
  for (const c of cards) {
    const k = r();
    if (k < 0.3 && hasPayoff && c.on_budget) addTx(tx(c.id, -money(100, 900), P3 + '-02', 'pay', { payee: 'Starting balance' }));
    else if (k < 0.42) addTx(tx(c.id, -money(100, 900), P3 + '-02', null, { payee: 'Starting balance' }));
    else if (k < 0.5) addTx(tx(c.id, -money(100, 900), P3 + '-02', pick(cats), { payee: 'Starting balance' }));
  }
  const month = (m, past) => {
    for (const cat of cats) if (chance(0.6)) add(cat, m, money(20, 300));
    if (hasPayoff && chance(past ? 0.25 : 0.4)) add('pay', m, chance(0.06) ? -money(5, 60) : money(5, 400));
    for (const c of cards) for (let i = int(0, 3); i > 0; i--) addTx(tx(c.id, -money(5, 250), m + '-' + dd(int(1, 28)), !c.on_budget || chance(0.08) ? null : pick(cats)));
    for (const c of cards) if (chance(0.12)) { info.refunds++; addTx(tx(c.id, money(3, 120), m + '-' + dd(int(2, 28)), chance(0.15) ? null : pick(cats), { payee: 'Demo Shop refund' })); }
    if (chance(0.3)) addTx(tx('chk', -money(5, 120), m + '-' + dd(int(3, 27)), pick(cats)));
    if (chance(0.5)) addTx(tx('chk', int(500, 3000) * 100, m + '-15', null, { payee: 'Paycheck' }));
    if (past) for (const c of cards) if (chance(0.4)) {
      const owed = Math.max(0, -bal(c.id)), k = r();
      const day = pick([1, 1, int(2, 10), int(11, 25), 27, 28, 28]);
      let amt = k < 0.3 ? Math.round(owed * r()) : k < 0.5 ? owed : k < 0.6 ? owed + money(1, 80) : money(10, 400);
      if (amt > owed) info.overpaid++;
      if (amt > 0) addTx(...pay(c.id, amt, m + '-' + dd(day)));
      if (chance(0.15)) addTx(...pay(c.id, money(5, 150), m + '-' + dd(int(1, 28))));
    }
  };
  const modes = [];
  for (const m of [P3, P2, P1]) {
    month(m, true);
    d = consolidate(d);
    if (!rollOn) continue;
    const k = r(); const mode = k < 0.68 ? 'roll' : k < 0.86 ? 'notnow' : (opt.twice === false ? 'roll' : 'twice');
    modes.push(mode);
    const doRoll = () => { const { plan, after } = F.planRoll(d, m, m, 'pay'); if (plan.length) info.rolls++; d = consolidate(after); return plan.length; };
    if (mode !== 'notnow') doRoll();
    if (mode === 'twice') {
      // a purchase entered late for that month, then "roll existing overspending now" again
      const c = pick(cards.filter(c => c.on_budget));
      if (c) { addTx(tx(c.id, -money(5, 200), m + '-' + dd(int(1, 28)), pick(cats))); if (doRoll()) { info.twice = true; info.edited = true; } else info.edited = true; }
    }
  }
  info.mode = modes.join(',');
  if (rollOn) d = { ...d, prefs: { ...d.prefs, rolled_through: P1 } };
  // this month
  month(M, false);
  const extra = [];
  for (const c of cards) {
    const k = r(); const dl = B.debtList(d).find(x => x.id === c.id); const cov = B.coverageAll(d, M)[c.id];
    const day = () => M + '-' + dd(int(1, 28));
    if (!dl) continue;
    if (k < 0.15) extra.push(...pay(c.id, dl.min, day()));
    else if (k < 0.25) { const a = Math.floor(dl.min / 2); extra.push(...pay(c.id, a, day()), ...pay(c.id, dl.min - a - (chance(0.5) ? 0 : 1), day())); }
    else if (k < 0.4) extra.push(...pay(c.id, Math.min(dl.balance, (cov?.ready || 0) + money(1, 300)), day()));
    else if (k < 0.5) extra.push(...pay(c.id, Math.min(dl.balance, int(1, Math.max(1, dl.min - 1))), day()));
    else if (k < 0.55) extra.push(...pay(c.id, dl.balance, day()));
    else if (k < 0.58) { info.overpaid++; extra.push(...pay(c.id, dl.balance + money(1, 90), day())); }
  }
  d = { ...d, txs: [...d.txs, ...extra.filter(t => t.amount !== 0)] };
  if (hasPayoff && chance(0.15)) add('pay', N, money(5, 300));
  if (hasPayoff && chance(0.05)) add('pay', N2, money(5, 300));
  if (chance(0.1)) add(pick(cats), N, money(10, 200));
  if (chance(0.08)) { const c = pick(cards); addTx(tx(c.id, -money(5, 150), N + '-' + dd(int(1, 20)), c.on_budget ? pick(cats) : null)); }
  d = consolidate(d);
  if (opt.post !== false) {
    // a card taken off budget or deleted after its rolls
    const k = r(), on = cards.filter(c => c.on_budget);
    if (on.length > 1 && k < 0.05) { const c = pick(on); info.gone = 'off:' + c.id; d = { ...d, accounts: d.accounts.map(a => (a.id === c.id ? { ...a, on_budget: 0 } : a)) }; }
    else if (on.length > 1 && k < 0.10) { const c = pick(on); info.gone = 'del:' + c.id; const tr = new Set(d.txs.filter(t => t.account_id === c.id && t.transfer_id).map(t => t.transfer_id)); d = { ...d, accounts: d.accounts.filter(a => a.id !== c.id), txs: d.txs.filter(t => t.account_id !== c.id).map(t => (tr.has(t.transfer_id) ? { ...t, transfer_id: null } : t)) }; }
    // a negative rolled amount (as a merge or an old version could leave)
    if (rollOn && chance(0.04)) {
      const m = pick([P3, P2]), c = pick(cats), x = money(5, 80);
      let rec = {}; try { rec = JSON.parse(d.prefs['rolled:' + m] || '{}'); } catch {}
      if (!rec[c]) { info.neg = true; rec[c] = -x; const p = { ...d.prefs, ['rolled:' + m]: JSON.stringify(rec) }; d = { ...d, prefs: p }; add(c, m, -x); add('pay', m, x); d = consolidate(d); }
    }
  }
  return { d, info };
}
