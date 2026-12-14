// A card paid BEFORE the month-end roll: the payment already paid the overspent category's debt on the card,
// so when that overspending rolls into Card payoff it isn't new debt held there. Until 1.75.3 the roll still
// added all of it to the card's held debt (payoffHeld), so held debt + category debt came to more than the
// card owed. The last step (the cap at the card's balance) hid that only while the card owed nothing else:
// the next purchase on the card, in a category that had the money, was counted as that old debt coming back,
// raised Ready to assign and left Card payoff short.
// Now the roll adds to held debt only what the card still owes of it; the rest counts as held debt paid
// down in the roll's month (so, like any payment, it uses money set aside in Card payoff up to that month).
// Compared against the real 1.75.3 sources (git archive 1df7a3c, skipped where that commit isn't there).
// Fictional data only. Run from budget/web:  node --test test/paid-before-roll.test.mjs   (about 10 s)
import 'fake-indexeddb/auto';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

globalThis.window = globalThis; globalThis.addEventListener ||= () => {}; globalThis.removeEventListener ||= () => {}; globalThis.dispatchEvent ||= () => {};
globalThis.__APP_VERSION__ = 'test'; globalThis.__CHANGELOG__ = [];
const si = globalThis.setInterval; globalThis.setInterval = (...a) => { const t = si(...a); t.unref?.(); return t; };
const st = globalThis.setTimeout; globalThis.setTimeout = (...a) => { const t = st(...a); t.unref?.(); return t; };
const B = await import('../src/budget.js');
const F = await import('../src/features.js');

// ---- 1.75.3 as it was -------------------------------------------------------------------------------------
const OLD_REV = '1df7a3c';
const web = join(dirname(fileURLToPath(import.meta.url)), '..');
let OLD = null, oldDir = null;
try {
  oldDir = mkdtempSync(join(tmpdir(), 'once-budget-old-'));
  execSync(`git -C "${join(web, '..', '..')}" archive ${OLD_REV} budget/web/src | tar -x -C "${oldDir}"`, { stdio: ['ignore', 'ignore', 'ignore'], shell: '/bin/bash' });
  symlinkSync(join(web, 'node_modules'), join(oldDir, 'budget', 'web', 'node_modules'));
  OLD = await import(pathToFileURL(join(oldDir, 'budget', 'web', 'src', 'budget.js')).href);
} catch { OLD = null; }
after(() => { if (oldDir) try { rmSync(oldDir, { recursive: true, force: true }); } catch {} });
const noOld = OLD ? false : `1.75.3's sources (git ${OLD_REV}) aren't available here`;

const M = B.ym(), P1 = B.addMonths(M, -1), P2 = B.addMonths(M, -2), P3 = B.addMonths(M, -3), N = B.addMonths(M, 1);
const PAGES = [P3, P2, P1, M, N];
const asg = (c, m, a) => ({ category_id: c, month: m, assigned: a, deleted: 0 });
const sumAsg = (d, c, m) => d.months.filter(b => b.category_id === c && b.month === m && !b.deleted).reduce((t, b) => t + b.assigned, 0);
const assignCat = (d, c, extra, m = M) => ({ ...d, months: [...d.months.filter(b => !(b.category_id === c && b.month === m)), asg(c, m, sumAsg(d, c, m) + extra)] });
const consolidate = x => { const by = {}; for (const b of x.months) by[b.category_id + '|' + b.month] = (by[b.category_id + '|' + b.month] || 0) + b.assigned; return { ...x, months: Object.entries(by).map(([k, a]) => { const [c, m] = k.split('|'); return asg(c, m, a); }) }; };
const rowsOf = (d, m = M, X = B) => X.monthView(d, m).groups.flatMap(g => g.rows);
const availOf = (d, m = M, X = B) => Object.fromEntries(rowsOf(d, m, X).map(r => [r.id, r.available]));
const rta = (d, m = M, X = B) => X.monthView(d, m).ready_to_assign;
const ready = (d, m = M, X = B) => Object.fromEntries(Object.entries(X.coverageAll(d, m)).map(([k, c]) => [k, c.ready]));
const heldOf = (d, m = M, X = B) => X.payoffHeld(d, m, availOf(d, m, X)).byCard;
/** What anyone sees on a month's page: Ready to assign, every Available, every card's Ready to pay. */
const page = (d, m, X = B) => ({ rta: rta(d, m, X), avail: availOf(d, m, X), ready: ready(d, m, X) });
/** The largest difference between two pages, in cents. */
const apart = (a, b) => { let x = Math.abs(a.rta - b.rta); for (const k in a.avail) x = Math.max(x, Math.abs(a.avail[k] - b.avail[k])); for (const k in a.ready) x = Math.max(x, Math.abs(a.ready[k] - b.ready[k])); return x; };
/** Conservation, from the data alone: on-budget cash - every Available - what's assigned in later months = Ready to assign (before borrowing). */
function conserved(d, m) {
  const v = B.monthView(d, m);
  const on = new Set(d.accounts.filter(a => a.on_budget).map(a => a.id));
  const cash = d.txs.filter(t => on.has(t.account_id) && !t.deleted && t.date.slice(0, 7) <= m).reduce((s, t) => s + t.amount, 0);
  const later = d.months.filter(b => !b.deleted && b.month > m).reduce((s, b) => s + b.assigned, 0);
  const avail = rowsOf(d, m).reduce((s, r) => s + r.available, 0);
  return cash - avail - later === v.rta_raw ? null : `${m}: cash ${cash} - Available ${avail} - later ${later} = ${cash - avail - later}, Ready to assign ${v.rta_raw}`;
}

// ---- the walk, stated apart from the code -------------------------------------------------------------------
/**
 * Each on-budget card through `month`, in date order, as payoffHeld walks it. `old`: the roll as 1.75.3 counted
 * it (all of it becomes held debt). Per card:
 *   held, other: debt held in the payoff category and debt from categories, before the cap at the balance;
 *   debt: what the card owes; capped: held after the cap (what payoffHeld returns);
 *   paidFirst: how much of what rolled onto it payments had already paid ("S"), sMonths: those rolls' months;
 *   credit: its balance was above $0 at some point (a payment or refund beyond everything it owed);
 *   cap: the cap took something off (held > capped).
 */
function walk(d, month, old = false) {
  const payoff = d.prefs?.payoff_category_id, out = {};
  if (!payoff) return out;
  const avail = availOf(d, month);
  const splits = Object.entries(avail).filter(([cid, a]) => a < 0 && cid !== payoff).map(([cid, a]) => B.overspendByAccount(d, month, cid, a));
  const rolls = B.rollSplits(d, month);
  for (const acct of d.accounts) {
    if (acct.type !== 'credit' || !acct.on_budget) continue;
    const id = acct.id;
    const at = {};
    for (const [m, byCat] of Object.entries(rolls)) for (const s of Object.values(byCat)) if (Number.isFinite(s[id])) at[m] = (at[m] || 0) + s[id];
    const list = d.txs.filter(t => t.account_id === id && t.date.slice(0, 7) <= month).sort((a, b) => a.date.localeCompare(b.date) || (a.created_at || 0) - (b.created_at || 0));
    const ends = Object.keys(at).sort(), sMonths = [];
    let e = 0, held = 0, other = 0, bal = 0, uncat = 0, paidFirst = 0, credit = false;
    const roll = upTo => {
      while (e < ends.length && ends[e] < upTo) {
        const m = ends[e++], a = at[m], stillOwed = old || a <= 0 ? a : Math.min(a, other);
        if (a > 0 && a > other) { paidFirst += a - other; sMonths.push(m); }
        held += stillOwed; other = Math.max(0, other - a);
      }
    };
    for (const t of list) {
      roll(t.date.slice(0, 7));
      bal += t.amount; if (bal > 0) credit = true;
      if (t.amount < 0) {
        if (!t.transfer_id && !t.category_id) uncat -= t.amount;
        if (t.category_id === payoff && !t.transfer_id) held -= t.amount; else other -= t.amount;
      } else { const to = Math.min(t.amount, other); other -= to; held = Math.max(0, held - (t.amount - to)); }
    }
    roll('9999-99');
    const debt = Math.max(0, -bal);
    const base = Math.min(debt, uncat + splits.reduce((s, x) => s + (x.byCard[id] || 0), 0));
    const capped = Math.min(held, Math.max(0, debt - base));
    out[id] = { held, other, debt, capped, paidFirst, sMonths, credit, cap: held > capped };
  }
  return out;
}

// ---- the reproduction -------------------------------------------------------------------------------------
let seq = 0;
const tx = (acct, cents, date, cat, extra = {}) => ({ id: 'r' + String(++seq).padStart(4, '0'), account_id: acct, amount: cents, date, category_id: cat, payee: 'Demo Shop', created_at: seq, cleared: 0, ...extra });
const pay = (card, cents, date) => { const id = 'rp' + (++seq); return [tx('chk', -cents, date, null, { transfer_id: id, payee: 'Transfer' }), tx(card, cents, date, null, { transfer_id: id, payee: 'Transfer' })]; };
/**
 * Last month: a $1,000.00 paycheck; $100.00 at Demo Shop on Visa Demo in Groceries on the 3rd, nothing assigned;
 * the card paid $100.00 on `payDate` (the 20th: before the month-end roll); the roll moves the $100.00 from
 * Groceries to Card payoff. `more`: other accounts' and cards' rows, `months`: assignments made before the roll.
 */
function paidThenRolled({ payDate = P1 + '-20', more = [], months = [], accounts = [] } = {}) {
  let d = {
    accounts: [{ id: 'chk', name: 'Demo Checking', type: 'checking', on_budget: 1, sort: 0 }, { id: 'visa', name: 'Visa Demo', type: 'credit', on_budget: 1, sort: 1 }, ...accounts],
    groups: [{ id: 'g', name: 'Everyday', sort: 0, is_income: 0 }, { id: 'd', name: 'Debt', sort: 1, is_income: 0 }],
    categories: [['groc', 'Groceries', 'g'], ['fun', 'Hobbies', 'g'], ['pay', 'Card payoff', 'd']].map(([id, name, group_id], i) => ({ id, group_id, name, sort: i, target: 0, note: '' })),
    months, scheduled: [], rules: [],
    txs: [tx('chk', 100000, P1 + '-01', null, { payee: 'Paycheck' }), tx('visa', -10000, P1 + '-03', 'groc'), ...pay('visa', 10000, payDate), ...more],
    prefs: { payoff_category_id: 'pay', roll_card_overspending: '1' },
  };
  const { after: rolled } = F.planRoll(d, P1, P1, 'pay');
  d = { ...consolidate(rolled), prefs: { ...rolled.prefs, rolled_through: P1 } };
  assert.ok(JSON.parse(d.prefs['rolled:' + P1]).groc === 10000, 'the roll moved $100.00 out of Groceries');
  return d;
}
const buy = (d, cents, cat = 'fun', card = 'visa', date = M + '-10') => ({ ...d, txs: [...d.txs, tx(card, -cents, date, cat)] });
const shows = (d, want, what) => {
  const got = { rta: rta(d), payoff: availOf(d).pay, ready: ready(d).visa };
  for (const k of Object.keys(want)) assert.ok(got[k] === want[k], `${what}: ${k} is ${got[k]}, expected ${want[k]}`);
  for (const m of PAGES) { const e = conserved(d, m); assert.ok(e === null, `${what}: ${e}`); }
};

test('a card paid before the month-end roll: a purchase the category has the money for stays Ready to pay, and Ready to assign stays', () => {
  const d = paidThenRolled();
  shows(d, { rta: 90000, payoff: 0, ready: 0 }, 'after the roll');
  const funded = assignCat(d, 'fun', 5000);
  shows(funded, { rta: 85000, payoff: 0, ready: 0 }, '$50.00 to Hobbies');
  const bought = buy(funded, 5000);
  shows(bought, { rta: 85000, payoff: 0, ready: 5000 }, 'then $50.00 of Hobbies on the card');
  assert.ok(availOf(bought).fun === 0 && B.coverageAll(bought, M).visa.debt === 5000 && B.coverageAll(bought, M).visa.uncovered === 0, 'the card owes $50.00, all of it covered');
  const h = heldOf(bought).visa;
  assert.ok(h.held === 0 && h.putIn === 10000, `the card holds no debt in Card payoff ($100.00 went in): held ${h.held}, put in ${h.putIn}`);
  // Next month's page says the same.
  assert.ok(rta(bought, N) === 85000 && availOf(bought, N).pay === 0 && ready(bought, N).visa === 5000, 'next month\'s page');
});

test('the same, bought first and funded after: Add $50.00 to Hobbies costs Ready to assign $50.00 and makes the purchase Ready to pay', () => {
  const d = paidThenRolled();
  const bought = buy(d, 5000);
  shows(bought, { rta: 90000, payoff: 0, ready: 0 }, '$50.00 of Hobbies on the card, nothing assigned');
  assert.ok(availOf(bought).fun === -5000, 'Hobbies is overspent $50.00');
  shows(assignCat(bought, 'fun', 5000), { rta: 85000, payoff: 0, ready: 5000 }, 'then Add $50.00');
  // What the payment dated the 1st of this month (after the roll) always gave.
  const late = buy(paidThenRolled({ payDate: M + '-01' }), 5000);
  shows(late, { rta: 90000, payoff: 0, ready: 0 }, 'paid after the roll, bought');
  shows(assignCat(late, 'fun', 5000), { rta: 85000, payoff: 0, ready: 5000 }, 'paid after the roll, bought, then Add $50.00');
});

test('that was the defect: 1.75.3 gave the money back to Ready to assign and left Card payoff $50.00 short', { skip: noOld }, () => {
  const d = paidThenRolled();
  const bought = buy(assignCat(d, 'fun', 5000), 5000);
  assert.ok(rta(bought, M, OLD) === 90000 && availOf(bought, M, OLD).pay === -5000 && ready(bought, M, OLD).visa === 0, 'funded, then bought');
  const added = assignCat(buy(d, 5000), 'fun', 5000);
  assert.ok(rta(added, M, OLD) === 90000 && availOf(added, M, OLD).pay === -5000 && ready(added, M, OLD).visa === 0, 'bought, then funded');
  // Before the purchase the cap at the balance hid it: the two agree.
  assert.ok(apart(page(d, M), page(d, M, OLD)) === 0, 'no purchase yet: the same numbers');
});

test('a payment that paid part of it before the roll: only what the card still owes becomes held debt', () => {
  // $100.00 of Groceries, $60.00 paid on the 20th, the roll moves $100.00: the card owes $40.00, held in Card payoff.
  const d = paidThenRolled({ more: [], payDate: P1 + '-20' });
  const part = { ...d, txs: d.txs.map(t => (t.transfer_id ? { ...t, amount: Math.sign(t.amount) * 6000 } : t)) };
  shows(part, { rta: 94000, payoff: -4000, ready: 0 }, '$60.00 paid before the roll');
  assert.ok(heldOf(part).visa.held === 4000, 'held $40.00');
  const bought = buy(assignCat(part, 'fun', 5000), 5000);
  shows(bought, { rta: 89000, payoff: -4000, ready: 5000 }, 'then $50.00 funded and bought');
  assert.ok(B.coverageAll(bought, M).visa.rolled === 4000, 'the $40.00 is still the rolled debt');
});

test('which month the part already paid counts in: the roll\'s. Money set aside in Card payoff that month or before is used by it, like a payment made right after the roll; a later month\'s isn\'t', () => {
  // Store card owes $100.00 from a starting balance filed in Card payoff; $100.00 was assigned to Card payoff
  // last month, before the roll. Visa Demo: $100.00 of Groceries, paid on the 20th, rolled.
  const shop = { id: 'shop', name: 'Store card', type: 'credit', on_budget: 1, sort: 2 };
  const start = () => [tx('shop', -10000, P1 + '-02', 'pay', { payee: 'Starting balance' })];
  const early = paidThenRolled({ accounts: [shop], more: start(), months: [asg('pay', P1, 10000)] });
  const after1st = paidThenRolled({ accounts: [shop], more: start(), months: [asg('pay', P1, 10000)], payDate: M + '-01' });
  // Paid on the 20th or on the 1st after the roll: the same page. The $100.00 set aside went with the payment.
  for (const m of [M, N]) assert.ok(apart(page(early, m), page(after1st, m)) === 0, `${m}: paid before the roll or the day after it, the same numbers`);
  assert.ok(rta(early) === 90000 && availOf(early).pay === -10000 && ready(early).shop === 0, `set aside before the roll: Ready to assign ${rta(early)}, Card payoff ${availOf(early).pay}`);
  // The same $100.00 assigned this month instead (after the roll): it's still set aside, for Store card.
  const later = assignCat(paidThenRolled({ accounts: [shop], more: start() }), 'pay', 10000, M);
  assert.ok(rta(later) === 80000 && availOf(later).pay === 0 && ready(later).shop === 10000, `set aside after the roll: Ready to assign ${rta(later)}, Card payoff ${availOf(later).pay}, Store card ready ${ready(later).shop}`);
  // And no page shows it differently: last month's, this month's and next month's agree on what last month's payment used.
  assert.ok(rta(later, N) === 80000 && availOf(later, N).pay === 0, 'next month\'s page');
  for (const d of [early, after1st, later]) for (const m of PAGES) assert.ok(conserved(d, m) === null, String(conserved(d, m)));
});

// ---- generated budgets (the generator of qa-card-payments.test.mjs, as it is there) ----------------------------
const rng = seed => { let s = seed >>> 0; return () => { s |= 0; s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; };
function gen(seed) {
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
const SEEDS = 400;
const cases = []; for (let s = 1; s <= SEEDS; s++) cases.push(gen(s));
const fail = bad => assert.ok(bad.length === 0, `${bad.length} failing, e.g.\n  ${bad.slice(0, 6).join('\n  ')}`);
const money = c => (c / 100).toFixed(2);
/** The cards a roll landed on after payments had paid some of it, on `m`'s page: { card: walk's row }. */
const paidFirst = (d, m) => Object.fromEntries(Object.entries(walk(d, m)).filter(([, c]) => c.paidFirst > 0));
/** User money in the payoff category per month (its Assigned plus what the roll took out again: payoffHeld's fundIn). */
function setAside(d, m) {
  const by = {};
  for (const b of d.months) if (b.category_id === 'pay' && !b.deleted && b.month <= m) by[b.month] = (by[b.month] || 0) + b.assigned;
  for (const [k, v] of Object.entries(d.prefs)) if (k.startsWith('rolled:') && k.slice(7) <= m) for (const x of Object.values(JSON.parse(v))) by[k.slice(7)] = (by[k.slice(7)] || 0) + x;
  return by;
}

test('the walk stated here is the code\'s: every card\'s held debt on every page', () => {
  const bad = []; let n = 0, s = 0;
  for (const { d, info } of cases) for (const m of PAGES) {
    const w = walk(d, m), h = heldOf(d, m);
    for (const [id, c] of Object.entries(w)) { n++; if (c.paidFirst) s++; if (!h[id] || h[id].held !== c.capped) bad.push(`seed ${info.seed} ${m} ${id}: held ${h[id]?.held}, the walk says ${c.capped}`); }
  }
  assert.ok(n > 3000 && s > 60, `enough cards (${n}), enough of them paid before a roll (${s})`);
  fail(bad);
});

test('conservation on every generated page: cash - every Available - assigned in later months = Ready to assign', () => {
  const bad = [];
  for (const { d, info } of cases) for (const m of PAGES) { const e = conserved(d, m); if (e) bad.push(`seed ${info.seed} ${e}`); }
  fail(bad);
});

test('against 1.75.3: a budget where no card was paid before a roll landed on it shows the same on every page; every difference is such a card\'s', { skip: noOld }, () => {
  const bad = [], lines = [];
  const st = { budgets: 0, pages: 0, withS: 0, sSame: 0, less: 0, timing: 0, largest: 0, largestAt: '' };
  for (const { d, info } of cases) {
    let any = false, s = false;
    for (const m of PAGES) {
      const was = page(d, m, OLD), now = page(d, m), gap = apart(was, now);
      const S = paidFirst(d, m);
      if (Object.keys(S).length) s = true;
      if (!gap) continue;
      any = true; st.pages++;
      if (gap > st.largest) { st.largest = gap; st.largestAt = `seed ${info.seed} ${m}`; }
      if (!Object.keys(S).length) { bad.push(`seed ${info.seed} ${m}: differs by ${gap} with no card paid before a roll`); continue; }
      // Why it differs. (a) 1.75.3 counted more held debt on such a card than it owed there: the card had other
      // debt, so the cap at its balance didn't take the excess off. Or (b) every card holds the same, and only
      // when the part already paid is counted differs: 1.75.3 counted it in the month looked at, so money
      // assigned to Card payoff AFTER the roll's month was matched against that earlier payment.
      const ho = heldOf(d, m, OLD), hn = heldOf(d, m);
      const moved = Object.keys(hn).filter(id => ho[id].held !== hn[id].held);
      if (moved.length) {
        st.less++;
        for (const id of moved) if (!S[id] || !(ho[id].held > hn[id].held) || ho[id].held - hn[id].held > S[id].paidFirst) bad.push(`seed ${info.seed} ${m} ${id}: held ${ho[id].held} -> ${hn[id].held}, paid before the roll ${S[id]?.paidFirst}`);
      } else {
        st.timing++;
        const first = Object.values(S).flatMap(c => c.sMonths).sort()[0], aside = setAside(d, m);
        if (!Object.entries(aside).some(([k, v]) => k > first && v > 0)) bad.push(`seed ${info.seed} ${m}: same held debt, differs by ${gap}, and nothing was set aside after ${first}`);
        if (lines.length < 3) lines.push(`seed ${info.seed} ${m}: Ready to assign ${money(was.rta)} -> ${money(now.rta)}, Card payoff ${money(was.avail.pay)} -> ${money(now.avail.pay)}`);
      }
    }
    if (any) st.budgets++;
    if (s) { st.withS++; if (!any) st.sSame++; }
  }
  console.log(`# against 1.75.3, ${SEEDS} budgets x ${PAGES.length} pages: ${st.budgets} budgets differ (${st.pages} pages), all of them among the ${st.withS} with a card paid before a roll (${st.sSame} of those show the same); largest difference $${money(st.largest)} (${st.largestAt}); pages where 1.75.3 held more debt than the card owed: ${st.less}; pages with the same held debt where only the month it counts in differs: ${st.timing}`);
  for (const l of lines) console.log('#   ' + l);
  fail(bad);
  assert.ok(st.budgets >= 10 && st.withS > st.budgets, 'the generator reaches the case');
});

test('a card\'s held debt + its category debt is what it owes, never more (cards never paid beyond $0); in 1.75.3\'s walk it was more only for a card paid before a roll', () => {
  const bad = []; let n = 0, over = 0, credit = 0;
  for (const { d, info } of cases) for (const m of PAGES) {
    const w = walk(d, m), o = walk(d, m, true);
    for (const [id, c] of Object.entries(w)) {
      if (c.credit) { credit++; continue; }
      n++;
      if (c.held + c.other !== c.debt) bad.push(`seed ${info.seed} ${m} ${id}: held ${c.held} + category debt ${c.other} != owed ${c.debt}`);
      if (c.capped + c.other > c.debt) bad.push(`seed ${info.seed} ${m} ${id}: after the cap, held ${c.capped} + ${c.other} > ${c.debt}`);
      const x = o[id].held + o[id].other - o[id].debt;
      if (x > 0) { over++; if (x !== c.paidFirst) bad.push(`seed ${info.seed} ${m} ${id}: 1.75.3's walk is over by ${x}, paid before a roll ${c.paidFirst}`); }
      else if (c.paidFirst) bad.push(`seed ${info.seed} ${m} ${id}: paid before a roll ${c.paidFirst}, but 1.75.3's walk isn't over`);
    }
  }
  console.log(`# held + category debt = owed on ${n} card pages (${credit} more left out: the card was paid beyond $0 at some point); 1.75.3's walk was over on ${over} of them, each by exactly what was paid before a roll`);
  assert.ok(over > 40, 'the generator reaches the case');
  fail(bad);
});

test('a card purchase in a category that has the money never changes this month\'s Ready to assign, unless the cap at the card\'s balance is at work (the payment-after-an-unfunded-purchase case, left as it is)', () => {
  const bad = [];
  const st = { tries: 0, changed: 0, cap: 0, was: 0, wasS: 0, wasMixed: 0, wasU: 0 };
  for (const { d, info } of cases) {
    const rows = rowsOf(d), r0 = rta(d), w0 = walk(d, M);
    const capBefore = Object.values(w0).some(c => c.cap), s = Object.values(w0).some(c => c.paidFirst > 0);
    const old0 = OLD ? rta(d, M, OLD) : 0;
    for (const a of d.accounts) {
      if (a.type !== 'credit' || !a.on_budget) continue;
      for (const r of rows) {
        if (r.id === 'pay' || !(r.available > 0)) continue;
        for (const amt of new Set([r.available, Math.ceil(r.available / 2)])) {
          st.tries++;
          const d2 = { ...d, txs: [...d.txs, { id: 'buy', account_id: a.id, amount: -amt, date: M + '-28', category_id: r.id, payee: 'Demo Shop', created_at: 1e9 }] };
          const diff = rta(d2) - r0;
          const cap = capBefore || Object.values(walk(d2, M)).some(c => c.cap);
          if (diff) { st.changed++; if (!cap) bad.push(`seed ${info.seed}: $${money(amt)} of ${r.name} on ${a.name} changed Ready to assign by ${diff}`); }
          if (cap) st.cap++;
          if (OLD && rta(d2, M, OLD) !== old0) { st.was++; if (!s) st.wasU++; else if (!diff) st.wasS++; else st.wasMixed++; }
        }
      }
    }
  }
  console.log(`# ${st.tries} purchases a category had the money for: ${st.changed} still change Ready to assign, all with the cap at work (it is on ${st.cap} of the tries)` + (OLD ? `; in 1.75.3 ${st.was} did: ${st.wasS} from a card paid before a roll alone (none now), ${st.wasMixed} with both causes (still changing), ${st.wasU} from the cap alone` : ''));
  assert.ok(st.tries > 1500, 'enough tries');
  if (OLD) assert.ok(st.wasS > 10, `the generator reaches the case (${st.wasS})`);
  fail(bad);
});

test('funding a category AFTER a purchase on such a card costs Ready to assign exactly the amount, the cap aside', () => {
  const bad = []; let n = 0, changed = 0;
  for (const { d, info } of cases) {
    const w0 = walk(d, M);
    if (!Object.values(w0).some(c => c.paidFirst > 0) || Object.values(w0).some(c => c.cap)) continue;
    for (const [id, c] of Object.entries(w0)) {
      if (!c.paidFirst) continue;
      // An unfunded purchase on the card, then exactly what it takes to bring the category back to $0.
      const bought = { ...d, txs: [...d.txs, { id: 'buy', account_id: id, amount: -4321, date: M + '-28', category_id: 'fun', payee: 'Demo Shop', created_at: 1e9 }] };
      const short = -availOf(bought).fun;
      if (!(short > 0) || Object.values(walk(bought, M)).some(x => x.cap)) continue;
      const added = assignCat(bought, 'fun', short);
      if (Object.values(walk(added, M)).some(x => x.cap)) continue;
      n++;
      if (rta(bought) - rta(added) !== short) { changed++; bad.push(`seed ${info.seed} ${id}: Add ${short} to Hobbies cost Ready to assign ${rta(bought) - rta(added)}`); }
    }
  }
  console.log(`# ${n} Adds after a purchase on a card paid before a roll: ${n - changed} cost exactly the amount`);
  assert.ok(n >= 10, `enough tries (${n})`);
  fail(bad);
});
