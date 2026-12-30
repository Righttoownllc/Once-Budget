// QA (independent tester): hand-built month-crossing budgets for the payday-funding screens (fictional data).
// The owner's report first: paid every other Friday (Dec 25, Jan 8), today Tue Dec 29 2026, December's page.
// Shape: the data the oracle (qa-payfund-oracle.mjs) and the browser harness take: { d, t, m, title }.
const BIWEEKLY = [{ id: 'p', name: '', freq: 'biweekly', start: '2026-12-25', weekend: 'before' }];
const groups = [{ id: 'g0', name: 'Bills', sort: 0 }, { id: 'g1', name: 'Everyday', sort: 1 }, { id: 'g2', name: 'Cards', sort: 2 }, { id: 'gi', name: 'Income', sort: 3, is_income: 1 }];
const accounts = [{ id: 'chk', name: 'Demo Checking', type: 'checking', on_budget: 1, sort: 0 }, { id: 'visa', name: 'Visa Demo', type: 'credit', on_budget: 1, sort: 1 }];
const CATS = [['rent', 'Rent', 'g0', 220000], ['car', 'Car loan', 'g0', 40000], ['elec', 'Electric', 'g0', 0], ['net', 'Internet', 'g0', 6000], ['groc', 'Groceries', 'g1', 40000], ['fun', 'Fun money', 'g1', 8000], ['pay', 'Card payoff', 'g2', 0]];
const bill = (id, category_id, amount, next_date, frequency = 'monthly', extra = {}) => ({ id, account_id: 'chk', payee: 'Demo ' + id, category_id, amount: -amount, next_date, frequency, ...extra });
const tx = (id, account_id, amount, date, category_id, payee = 'Corner Shop', extra = {}) => ({ id, account_id, amount, date, category_id, payee, ...extra });
/**
 * o: { t (today), pay, split, cats, income, asg: { 'YYYY-MM': { cat: cents } }, txs, bills, prefs }.
 * December's Rent ($2,200.00) and Car loan ($400.00) are assigned and paid unless o.plain.
 */
export function scene(title, o = {}) {
  const t = o.t || '2026-12-29', m = t.slice(0, 7);
  const cats = (o.cats || CATS).map(([id, name, group_id, target, extra], i) => ({ id, group_id, name, sort: i, target, goal_type: 'monthly', goal_date: null, note: '', ...(extra || {}) }));
  cats.push({ id: 'inc', group_id: 'gi', name: 'Paycheck', sort: 30, target: 0, note: '' });
  const asg = { ...(o.plain ? {} : { [m]: { rent: 220000, car: 40000 } }) };
  for (const [mm, by] of Object.entries(o.asg || {})) asg[mm] = { ...(asg[mm] || {}), ...by };
  const months = Object.entries(asg).flatMap(([month, by]) => Object.entries(by).map(([category_id, assigned]) => ({ category_id, month, assigned })));
  const txs = [tx('in', 'chk', o.income ?? 900000, m + '-01', null, 'Paycheck'), ...(o.plain ? [] : [tx('r', 'chk', -220000, m + '-01', 'rent', 'Maple Court'), tx('c', 'chk', -40000, m + '-05', 'car', 'Demo Auto Finance')]), ...(o.txs || [])];
  const prefs = { payoff_category_id: 'pay', 'pay:schedule': JSON.stringify(o.pay || BIWEEKLY), 'pay:split': o.split ? '1' : '0', ...(o.prefs || {}) };
  return { title, t, m, d: { accounts, groups, categories: cats, months, txs, scheduled: o.bills || [bill('s-rent', 'rent', 220000, '2027-01-01'), bill('s-car', 'car', 40000, '2027-01-05')], rules: [], prefs } };
}
const ROLL = { roll_card_overspending: '1', rolled_through: '2026-11' };
const LONG = [['rent', 'Rent and renter\'s insurance for the flat on Maple Court 🏠🔑', 'g0', 220000], ['car', 'Car loan', 'g0', 40000], ['elec', 'Electric', 'g0', 0], ['net', 'Internet', 'g0', 6000], ['groc', 'Groceries', 'g1', 40000], ['fun', 'Fun money', 'g1', 8000], ['pay', 'Card payoff', 'g2', 0]];
export const SCENES = {
  // The owner's report: neither bill may be listed.
  reproA: scene('Owner\'s report: Rent $2,200.00 due Jan 1 (January Assigned $2,200.00), Car loan $400.00 due Jan 5 (January Assigned $700.00)', { asg: { '2027-01': { rent: 220000, car: 70000 } } }),
  reproAon: scene('Owner\'s report, switch on', { split: true, asg: { '2027-01': { rent: 220000, car: 70000 }, '2026-12': { groc: 40000, fun: 8000, net: 6000 } } }),
  reproB: scene('Car loan: January Assigned $150.00 of $400.00', { asg: { '2027-01': { rent: 220000, car: 15000 } } }),
  reproBon: scene('Car loan: January Assigned $150.00, switch on, Groceries half funded', { split: true, asg: { '2027-01': { rent: 220000, car: 15000 }, '2026-12': { groc: 20000, net: 6000, fun: 8000 } } }),
  // 10 varied month-crossing budgets.
  v1both: scene('One category, a bill this month and one next month (Electric $100.00 Dec 30, $400.00 Jan 5; December holds $20.00, January Assigned $150.00)', { split: true, bills: [bill('e1', 'elec', 10000, '2026-12-30'), bill('e2', 'elec', 40000, '2027-01-05')], asg: { '2026-12': { elec: 2000, groc: 40000, net: 6000, fun: 8000 }, '2027-01': { elec: 15000 } } }),
  v2poor: scene('The same with Ready to assign $100.00', { split: true, income: 387000, bills: [bill('e1', 'elec', 10000, '2026-12-30'), bill('e2', 'elec', 40000, '2027-01-05')], asg: { '2026-12': { elec: 2000, groc: 40000, net: 6000, fun: 8000 }, '2027-01': { elec: 15000 } } }),
  v3cash: scene('Electric $80.00 overspent in December (debit), bill $400.00 Jan 5, nothing in January', { bills: [bill('e2', 'elec', 40000, '2027-01-05')], txs: [tx('o', 'chk', -8000, '2026-12-20', 'elec')] }),
  v4card: scene('The same $80.00 on a card, rolling on', { prefs: ROLL, bills: [bill('e2', 'elec', 40000, '2027-01-05')], txs: [tx('o', 'visa', -8000, '2026-12-20', 'elec')] }),
  v5target: scene('Car loan has a $400.00 target with $0.00 assigned in December and its bill Jan 5 (switch on): the target waits, the bill is asked for in January', { split: true, plain: true, bills: [bill('s-car', 'car', 40000, '2027-01-05')], asg: { '2026-12': { rent: 220000, groc: 40000, net: 6000, fun: 8000 }, '2027-01': { car: 15000 } } }),
  v6sept: scene('September into October, long names (today Sep 28 2027)', { t: '2027-09-28', split: true, cats: LONG, pay: [{ id: 'p', name: '', freq: 'biweekly', start: '2027-09-24', weekend: 'before' }], bills: [bill('s-rent', 'rent', 220000, '2027-10-01'), bill('s-car', 'car', 40000, '2027-09-30'), bill('s-car2', 'car', 12345, '2027-10-04')], asg: { '2027-09': { groc: 40000, net: 6000, fun: 8000 }, '2027-10': { rent: 100000, car: 5000 } } }),
  v7future: scene('January has a booked purchase (Car loan category, $60.00 on Jan 20) and January Assigned $400.00', { asg: { '2027-01': { rent: 220000, car: 40000 } }, txs: [tx('f', 'chk', -6000, '2027-01-20', 'car', 'Booked Ahead')] }),
  v8neg: scene('January Assigned is below zero for Car loan (-$50.00), December holds $450.00', { asg: { '2026-12': { car: 85000 }, '2027-01': { rent: 220000, car: -5000 } } }),
  v9waits: scene('A bill after the Jan 8 payday (Electric $90.00, Jan 20; January Assigned $30.00), and Internet $60.00 Jan 12 with -$25.00 in January', { asg: { '2027-01': { rent: 220000, car: 40000, elec: 3000, net: -2500 }, '2026-12': { net: 6000 } }, bills: [bill('s-rent', 'rent', 220000, '2027-01-01'), bill('s-car', 'car', 40000, '2027-01-05'), bill('e3', 'elec', 9000, '2027-01-20'), bill('n1', 'net', 6000, '2027-01-12')] }),
  v10many: scene('Eight bill categories, six of them due in January (toast with "more")', { plain: true, cats: [...['Rent', 'Car loan', 'Electric', 'Internet', 'Phone', 'Water', 'Gym', 'Car insurance'].map((n, i) => ['k' + i, n, 'g0', 0]), ['pay', 'Card payoff', 'g2', 0]], bills: ['Rent', 'Car loan', 'Electric', 'Internet', 'Phone', 'Water', 'Gym', 'Car insurance'].map((n, i) => bill('s' + i, 'k' + i, 1000 * (i + 1), i < 2 ? '2026-12-30' : '2027-01-0' + i)) }),
  v11last: scene('Today is Dec 31, a payday (semi-monthly 15th and last day): the window runs to Jan 15', { t: '2026-12-31', split: true, pay: [{ id: 'p', name: '', freq: 'semimonthly', days: [15, 31], weekend: 'same' }], asg: { '2026-12': { groc: 40000, net: 6000, fun: 8000 }, '2027-01': { rent: 220000, car: 15000 } } }),
};
