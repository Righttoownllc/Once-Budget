// The payday-aware Cover sheet's logic: where money can come from (coverSources: free versus kept,
// bills through the end of next month, day-to-day targets, savings goals, before/after payday), the
// suggested mix (suggestCover), what a take leaves a bill short (shortAfter), and the refill reminders
// (mergeRefill, liveRefills). Pure functions over data; store.js is a stub.
// Run from budget/web:  node --test test/
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const stubs = {
  'store.js': `export const liveRows = async () => []; export const put = async () => {}; export const uuid = () => 'id';
    export const assign = async () => {}; export const beginBatch = () => {}; export const endBatch = () => {};
    export const setPref = async () => {}; export const canChangeAll = () => true; export const atomically = async fn => fn();
    export const db = {};`,
  'platform.js': `export const budgetId = () => 'main';`,
};
const hooks = `const stubs = ${JSON.stringify(stubs)};
export async function resolve(spec, ctx, next) {
  const f = spec.split('/').pop();
  if (spec.startsWith('.') && stubs[f] && ctx.parentURL?.includes('/src/')) return { url: 'data:text/javascript,' + encodeURIComponent(stubs[f]), shortCircuit: true };
  return next(spec, ctx);
}`;
register('data:text/javascript,' + encodeURIComponent(hooks));
const { today, addDays, addMonths, ym, monthView } = await import('../src/budget.js');
const { coverSources, suggestCover, shortAfter, mergeRefill, liveRefills, readRefills } = await import('../src/features.js');

const T = today(), M = ym();
const D = n => addDays(T, n);
const PAY = D(5);
const cat = (id, name, extra = {}) => ({ id, group_id: 'g', name, sort: 0, target: 0, ...extra });
const bill = (id, category_id, amount, next_date, frequency = 'yearly') => ({ id, account_id: 'chk', payee: id, category_id, amount: -amount, next_date, frequency });
// The mockups' budget: Groceries $84.20 over; Dining $40 and Fun $25 free; Car insurance $180 with a $140
// bill after payday; Rent $1,200 for its bill after payday; Phone $65 for a bill before payday; Gas
// $60 left of a $180 monthly target (day to day); Vacation $300 toward $1,500 by a date.
const budget = ({ paydays = true, prefs = {}, scheduled, extraCats = [], extraMonths = [], t = T } = {}) => ({
  accounts: [{ id: 'chk', name: 'Checking', type: 'checking', on_budget: 1, sort: 0 }],
  groups: [{ id: 'g', name: 'Everyday', sort: 0 }],
  categories: [
    cat('groc', 'Groceries'), cat('dine', 'Dining out'), cat('fun', 'Fun money'), cat('car', 'Car insurance'),
    cat('rent', 'Rent'), cat('phone', 'Phone'), cat('gas', 'Gas', { target: 18000, goal_type: 'monthly' }),
    cat('vac', 'Vacation', { target: 150000, goal_type: 'by_date', goal_date: '2027-06-01' }), cat('pay', 'Card payoff'), ...extraCats,
  ],
  months: [['groc', 60000], ['dine', 4000], ['fun', 2500], ['car', 18000], ['rent', 120000], ['phone', 6500], ['gas', 18000], ['vac', 30000], ['pay', 5000], ...extraMonths]
    .map(([category_id, assigned]) => ({ category_id, month: t.slice(0, 7), assigned })),
  txs: [
    { id: 'in', account_id: 'chk', amount: 400000, date: t, category_id: null },
    { id: 't1', account_id: 'chk', amount: -68420, date: t, category_id: 'groc' },
    { id: 't2', account_id: 'chk', amount: -12000, date: t, category_id: 'gas' },
  ],
  scheduled: scheduled || [bill('srent', 'rent', 120000, D(8)), bill('scar', 'car', 14000, D(19)), bill('sphone', 'phone', 6500, D(3))],
  rules: [],
  prefs: { payoff_category_id: 'pay', ...(paydays ? { 'pay:schedule': JSON.stringify([{ id: 'p', name: '', freq: 'monthly', start: PAY, weekend: 'same' }]) } : {}), ...prefs },
});
const sources = (data, opts = {}) => coverSources(data, M, monthView(data, M), { exclude: ['groc'], t0: T, ...opts });
const ids = l => l.map(x => x.id);

test('free money: nothing kept first, then the free part of split categories, largest first', () => {
  const s = sources(budget());
  assert.deepEqual(s.free.map(f => [f.id, f.amount, f.split]), [['dine', 4000, false], ['fun', 2500, false], ['car', 4000, true]]);
});

test('kept money: bills earliest first, capped at available; a target with no bill is day-to-day money until payday', () => {
  const s = sources(budget());
  assert.deepEqual(s.items.map(x => [x.id, x.kind, x.amount, x.bill, x.due]),
    [['phone', 'bill', 6500, 6500, D(3)], ['gas', 'daytoday', 6000, 6000, PAY], ['rent', 'bill', 120000, 120000, D(8)], ['car', 'bill', 14000, 14000, D(19)]]);
  // Overspent ones being covered, the payoff category and goals are not set-aside items.
  assert.ok(!ids(s.items).includes('groc') && !ids(s.free).includes('pay') && !ids(s.items).includes('vac'));
});

test('savings goals are their own group, all of their money', () => {
  const s = sources(budget());
  assert.deepEqual(s.goals.map(g => [g.id, g.amount, g.target, g.goal_date]), [['vac', 30000, 150000, '2027-06-01']]);
  assert.ok(!ids(s.free).includes('vac'));
});

// Bills through the end of next month, as seen on a given day. A monthly bill due today comes again on
// the same day next month (or that month's last day), so twice before the end of next month on any day,
// month end included; one due later in the month would come a second time past it near month end.
const billsThroughNextMonth = t => {
  const m = t.slice(0, 7);
  const far = addDays(m + '-01', 75);   // always after the end of next month
  const data = budget({ t, extraCats: [cat('water', 'Water')], extraMonths: [['water', 5000]], scheduled: [bill('sw', 'water', 3000, far), bill('sp', 'phone', 2000, t, 'monthly')] });
  const s = coverSources(data, m, monthView(data, m), { exclude: ['groc'], t0: t });
  assert.ok(!ids(s.items).includes('water'));
  assert.deepEqual(s.free.find(f => f.id === 'water'), { id: 'water', name: 'Water', amount: 5000, available: 5000, split: false });
  // A monthly bill that comes twice before the end of next month keeps for both (earliest first, then capped).
  const phone = s.items.filter(x => x.id === 'phone');
  const next = addMonths(m, 1), [ny, nm] = next.split('-').map(Number);
  const again = `${next}-${String(Math.min(Number(t.slice(8)), new Date(Date.UTC(ny, nm, 0)).getUTCDate())).padStart(2, '0')}`;
  assert.deepEqual(phone.map(x => [x.due, x.amount]), [[t, 2000], [again, 2000]]);
  assert.equal(phone[1].keptBefore, 2000);
  assert.equal(s.free.find(f => f.id === 'phone').amount, 2500);
};

test('bills count through the end of next month; later ones keep nothing', () => billsThroughNextMonth(T));

test('bills through the end of next month: the same on any day, month ends and leap years included', t => {
  for (const day of ['2026-01-01', '2026-01-31', '2026-02-28', '2028-02-29', '2026-03-31', '2026-11-29', '2026-11-30', '2026-12-31']) {
    // A fake clock: today() (and scheduleOccurrences' overdue check) read this day, at local noon.
    t.mock.timers.enable({ apis: ['Date'], now: new Date(day + 'T12:00:00').getTime() });
    try {
      assert.equal(today(), day);
      billsThroughNextMonth(day);
    } finally { t.mock.timers.reset(); }
  }
});

test('a bill bigger than what the category has keeps all of it (no free part)', () => {
  const s = sources(budget({ scheduled: [bill('sr', 'rent', 150000, D(8))] }));
  assert.deepEqual(s.items.filter(x => x.id === 'rent').map(x => [x.id, x.amount, x.bill]), [['rent', 120000, 150000]]);
  assert.ok(!ids(s.free).includes('rent'));
});

test('payday buckets: before payday by due date (day-to-day always before), the rest after', () => {
  const s = sources(budget());
  assert.equal(s.payday.date, PAY);
  assert.equal(s.hasPaydays, true);
  assert.deepEqual(s.before.map(x => x.id), ['phone', 'gas']);
  assert.deepEqual(s.after.map(x => x.id), ['rent', 'car']);
  // A bill on payday itself is before payday.
  const t = sources(budget({ scheduled: [bill('sr', 'rent', 120000, PAY)] }));
  assert.equal(t.items.find(x => x.id === 'rent').bucket, 'before');
});

test('no paydays: no buckets, bills by date, day-to-day money last with no date', () => {
  const s = sources(budget({ paydays: false }));
  assert.equal(s.payday, null);
  assert.equal(s.hasPaydays, false);
  assert.deepEqual(s.items.map(x => [x.id, x.bucket, x.due]), [['phone', null, D(3)], ['rent', null, D(8)], ['car', null, D(19)], ['gas', null, null]]);
  assert.deepEqual(s.before, []); assert.deepEqual(s.after, []);
});

test('suggestion: free money as listed, largest first, the last one partly', () => {
  const s = sources(budget());
  const sug = suggestCover(s, 8420, 0);
  assert.deepEqual(sug.parts.map(p => [p.src, p.amount]), [['dine', 4000], ['fun', 2500], ['car', 1920]]);
  assert.equal(sug.total, 8420); assert.equal(sug.item, null);
  // Ready to Assign goes first.
  assert.deepEqual(suggestCover(s, 8420, 3000).parts.map(p => [p.src, p.amount]), [['rta', 3000], ['dine', 4000], ['fun', 1420]]);
});

test('suggestion: not enough free money adds the after-payday bill due last; otherwise none', () => {
  const s = sources(budget());
  const sug = suggestCover(s, 20000, 0);
  assert.equal(sug.item.id, 'car');
  assert.deepEqual(sug.parts.map(p => [p.src, p.amount, !!p.item]), [['dine', 4000, false], ['fun', 2500, false], ['car', 4000, false], ['car', 9500, true]]);
  assert.equal(sug.total, 20000);
  assert.equal(suggestCover(s, 30000, 0), null);   // $105 free + $140 is not enough
  assert.equal(suggestCover(sources(budget({ paydays: false })), 20000, 0), null);   // no paydays: nothing is "after payday"
  assert.equal(suggestCover(s, 0, 0), null);
});

test('shortAfter: what a take leaves the bill short, after the category\'s earlier bills', () => {
  const s = sources(budget());
  const car = s.items.find(x => x.id === 'car'), rent = s.items.find(x => x.id === 'rent');
  assert.equal(shortAfter(rent, 8420), 8420);
  assert.equal(shortAfter(car, 8420), 4420);   // $40 of Car insurance was free
  assert.equal(shortAfter(car, 0), 0);
});

const entry = (x = {}) => ({ id: 'r1', cat: 'rent', amount: 8420, by: D(8), payday: PAY, created: T, bill: 120000, sid: 'srent', occ: D(8), to: ['groc'], ...x });
const withRefills = (list, over = {}) => {
  const data = budget({ prefs: { refills: JSON.stringify(list) } });
  data.months = data.months.map(b => (b.category_id === 'rent' ? { ...b, assigned: over.rent ?? 111580 } : b));
  if (over.scheduled) data.scheduled = over.scheduled;
  return data;
};

test('refills: covers from the same category and bill add up into one entry', () => {
  let l = mergeRefill([], entry());
  l = mergeRefill(l, entry({ id: 'r2', amount: 1000, to: ['fun'] }));
  assert.equal(l.length, 1);
  assert.equal(l[0].amount, 9420); assert.deepEqual(l[0].to, ['groc', 'fun']); assert.equal(l[0].id, 'r1');
  l = mergeRefill(l, entry({ id: 'r3', by: D(40), occ: D(40) }));   // another bill date: its own entry
  assert.equal(l.length, 2);
});

test('refills: shown until the category has enough for its bill again, the bill posts, or its date passes', () => {
  assert.deepEqual(liveRefills(withRefills([entry()]), T).map(e => [e.id, e.need]), [['r1', 8420]]);
  // Partly put back some other way: only the rest is still needed.
  assert.deepEqual(liveRefills(withRefills([entry()], { rent: 115000 }), T).map(e => e.need), [5000]);
  assert.deepEqual(liveRefills(withRefills([entry()], { rent: 120000 }), T), []);
  assert.deepEqual(liveRefills(withRefills([entry({ by: D(-1) })]), T), []);
  // The bill posted (or was skipped): its schedule moved past that date.
  assert.deepEqual(liveRefills(withRefills([entry()], { scheduled: [bill('srent', 'rent', 120000, addDays(D(8), 365))] }), T), []);
  // On the bill date itself it's still shown.
  assert.equal(liveRefills(withRefills([entry({ by: T, occ: T })], { scheduled: [bill('srent', 'rent', 120000, T)] }), T).length, 1);
  assert.deepEqual(readRefills({ prefs: { refills: 'not json' } }), []);
});

test('confirm step: the title and the box use all that leaves the category, its free part named apart', async () => {
  const { confirmTakes } = await import('../src/features.js');
  const s = sources(budget());
  const sug = suggestCover(s, 20000, 0);   // Dining $40, Fun $25, Car insurance's free $40 and $95 of its bill money
  const c = confirmTakes(sug.item, sug.parts);
  assert.deepEqual([c.catTake, c.freePart, c.keptPart, c.covered], [13500, 4000, 9500, 20000]);
  assert.deepEqual(c.others.map(p => p.src), ['dine', 'fun']);
  // Picked from the list: one part, all of it kept money.
  const car = s.after.find(x => x.id === 'car');
  assert.deepEqual(confirmTakes(car, [{ src: 'car', name: 'Car insurance', amount: 8420 }]), { catTake: 8420, keptPart: 8420, freePart: 0, others: [], covered: 8420 });
});

test('cover toast: names every source, up to three, with a full stop', async () => {
  const { coverToast } = await import('../src/features.js');
  assert.equal(coverToast('Groceries', ['Vacation']), 'Covered Groceries from Vacation.');
  assert.equal(coverToast('Groceries', ['Dining out', 'Fun money', 'Car insurance', 'Car insurance'], 'Put $29.20 back after payday.'),
    'Covered Groceries from Dining out, Fun money and Car insurance. Put $29.20 back after payday.');
  assert.equal(coverToast('Groceries', ['A', 'B']), 'Covered Groceries from A and B.');
  assert.equal(coverToast('2 categories', ['A', 'B', 'C', 'D']), 'Covered 2 categories from 4 places.');
});

test('another month than this one: no paydays, no buckets, no hint (the plain dated list)', async () => {
  const { addMonths } = await import('../src/budget.js');
  const P = addMonths(M, -1);
  const data = budget();
  data.months = data.months.map(b => ({ ...b, month: P }));
  data.txs = data.txs.map(t => ({ ...t, date: P + '-15' }));
  for (const m of [P, addMonths(M, 1)]) {
    const s = coverSources(data, m, monthView(data, P), { exclude: ['groc'], t0: T });
    assert.deepEqual([s.current, s.payday, s.hasPaydays], [false, null, false]);
    assert.ok(s.items.length > 0 && s.items.every(x => x.bucket === null));
    assert.deepEqual([s.before, s.after], [[], []]);
    assert.equal(suggestCover(s, 20000, 0), null);   // nothing is "after payday" there
  }
  assert.equal(sources(data).current, true);
});
