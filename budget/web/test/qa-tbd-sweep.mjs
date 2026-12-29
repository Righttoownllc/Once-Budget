// QA helper (not a test; run by hand): the independent sweep for "take-back by purchase date" (coverageAll's
// `back` per card), this tree against v1.75.11.
//   QA_PAYFUND_REF=4add68a SEEDS=1000 node --no-warnings test/qa-tbd-sweep.mjs        (GEN=lib|cash|simple|all)
// 1 totals (the tester's own list: no per-card ready / back in it), identical per-card figures with nothing
// taken back, bounds; 2 a pure function of the books (row order, today's date, kept results); 3 what a user
// sees after a purchase, a payment, an edit, a take-back, a refill, a month turn; 4 the take-back sheet's
// preview; and, on plain books, the rule as the screen states it against a model written apart from the code.
// OUT=<file> writes the counts as JSON (qa-tbd-merge.mjs adds shards up). Fictional data only.
import { B, F, B0, F0, noBase, BASE_REF, M, P1, P2, P3, N, N2, T0, gen, fundWith, takeBack, addPay, mkPay, payRow, sumAsg, setAsg, asg, rng, lastDay } from './qa-payfund-lib.mjs';
import fs from 'node:fs';
const MAIN = import.meta.url === 'file://' + process.argv[1];
if (noBase && MAIN) { console.log(noBase); process.exit(2); }
const SEEDS = +(process.env.SEEDS || 300), FROM = +(process.env.FROM || 1), GEN = process.env.GEN || 'all';
const cnt = {}, ex = {}, mag = {};
const inc = (k, n = 1) => { cnt[k] = (cnt[k] || 0) + n; };
const say = (k, m) => { inc(k); (ex[k] ||= []).length < 5 && ex[k].push(String(m).slice(0, 900)); };
const size = (k, v) => { (mag[k] ||= []).push(v); };
const MON = [P3, P2, P1, M, N, N2];
const VS = [[B, F, 'new'], [B0, F0, 'base']];

// ---- fingerprints (numbers and short strings only) ----------------------------------------------------------
const canon = v => (Array.isArray(v) ? '[' + v.map(canon).join(',') + ']' : v && typeof v === 'object' ? '{' + Object.keys(v).sort().map(k => k + ':' + canon(v[k])).join(',') + '}' : String(v));
const nums = (o, out, tag = '') => { if (o) for (const k of Object.keys(o).sort()) if (typeof o[k] === 'number' || typeof o[k] === 'string' && k === 'at') out.push(tag + k + '=' + o[k]); };
/** Every figure that is a total, or a per-card figure the placing of the take-back may not move. */
function totals(Bx, Fx, d) {
  const out = [];
  for (const m of MON) {
    const v = Bx.monthView(d, m);
    out.push('#' + m); nums(v, out); nums(v.totals, out, 't.');
    for (const g of v.groups) for (const r of g.rows) nums(r, out, r.id + '.');
    const c = Bx.coverageAll(d, m);
    let rdy = 0, unc = 0, rolled = 0, back = 0;
    for (const k of Object.keys(c).sort()) { const x = c[k]; rdy += x.ready; unc += x.uncovered; rolled += x.rolled; back += x.back || 0; out.push(k, x.debt, x.uncategorized, x.overspent, x.fromPayoff || 0, x.ready + x.uncovered); }
    out.push('S', rdy, unc, rolled, back);
    const h = Bx.payoffHeld(d, m);
    out.push('H', h.paidDown, h.takenBack, canon(h.byCard));
    if (d.prefs.payoff_category_id) {
      const s = Fx.payoffSetAside(d, m), t = Fx.payoffTakeable(d, m, M);
      out.push('T'); nums(s, out, 's.'); nums(t, out, 't.');
    }
    const mc = Fx.moneyCheck(d, m);
    out.push('MC'); nums(mc, out); out.push(mc.overspent?.length ?? -1, mc.uncategorized?.length ?? -1, mc.payoffDebt ? mc.payoffDebt.amount : 0);
    const T = Fx.statusTiles(d, m, mc);
    out.push('ST'); nums(T, out); out.push(T.payoffDebt ? T.payoffDebt.amount : 0);
  }
  if (d.prefs.payoff_category_id) { const mm = Fx.payoffMatched(d, M); out.push('PM', Fx.payoffAbsorb(d, M)); nums(mm, out); out.push(Fx.payoffBorrowed(d, M, M)); }
  return out;
}
const per = (Bx, d, m = M) => { const c = Bx.coverageAll(d, m); return Object.keys(c).sort().map(k => `${k}:${c[k].ready}/${c[k].uncovered}/${c[k].rolled}/${c[k].fromPayoff || 0}/${c[k].back || 0}`).join(' '); };
const rdy = (Bx, d, m = M) => { const c = Bx.coverageAll(d, m); return Object.keys(c).sort().map(k => `${k}:${c[k].ready}`).join(' '); };
const full = (Bx, d, m) => canon(Bx.coverageAll(d, m));
const cold = d => ({ ...d, txs: d.txs.map(t => ({ ...t })), months: d.months.map(b => ({ ...b })), accounts: d.accounts.map(a => ({ ...a })), categories: d.categories.map(c => ({ ...c })), groups: d.groups.map(g => ({ ...g })), prefs: { ...d.prefs } });
const shuffle = (a, r) => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const money = c => B.fmt(c);
const sumBack = (Bx, d, m = M) => Object.values(Bx.coverageAll(d, m)).reduce((s, c) => s + (c.back || 0), 0);
const availOf = (d, cat, m = M) => B.monthView(d, m).groups.flatMap(g => g.rows).find(q => q.id === cat)?.available ?? 0;
const RealDate = Date;
const setNow = off => { globalThis.Date = off ? class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(RealDate.now() + off); } static now() { return RealDate.now() + off; } } : RealDate; };

// ---- generators ------------------------------------------------------------------------------------------------
/** created_at as the rows of a real budget can have it: unique; many the same; some missing; all 0. */
export function stamp(d, mode, r) {
  if (!mode) return d;
  return { ...d, txs: d.txs.map(t => { const c = mode === 1 ? Math.floor((t.created_at || 0) / 5) : mode === 2 ? (r() < 0.4 ? undefined : t.created_at) : 0; const o = { ...t, created_at: c }; if (c === undefined) delete o.created_at; return o; }) };
}
/**
 * Budgets of the shape the builder named: cash spending filed in Card payoff and (mostly) no card debt held
 * there; with future-dated purchases and payments, refunds, cards paid into credit, transfers between cards,
 * purchases deleted again, closed months, a take-back in an earlier month, uncategorized and overspent purchases.
 */
export function gen2(seed) {
  const r = rng(seed * 40503 % 4294967296 + 911), int = (a, b) => a + Math.floor(r() * (b - a + 1)), pick = a => a[int(0, a.length - 1)], chance = p => r() < p;
  const money2 = (a, b) => (chance(0.5) ? int(a, b) * 100 : int(a * 100, b * 100));
  let n = 0;
  const tx = (acct, amount, date, cat, extra = {}) => ({ id: 'h' + seed + '_' + String(++n).padStart(3, '0'), account_id: acct, amount, date, category_id: cat, payee: 'Demo Shop', created_at: n, deleted: 0, ...extra });
  const day = (m, a = 2, b = 27) => m + '-' + String(int(a, b)).padStart(2, '0');
  const NAMES = ['Visa Demo', 'Gold Demo', 'Store card', 'Demo Rewards'];
  const nc = pick([2, 2, 3, 3, 4]);
  const cards = NAMES.slice(0, nc).map((name, i) => ({ id: 'k' + i, name, type: 'credit', on_budget: 1, sort: i + 1 }));
  const accounts = [{ id: 'chk', name: 'Demo Checking', type: 'checking', on_budget: 1, sort: 0 }, ...cards];
  const groups = [{ id: 'g', name: 'Everyday', sort: 0 }, { id: 'd', name: 'Debt', sort: 1 }];
  const categories = [['groc', 'Groceries', 'g'], ['gas', 'Fuel', 'g'], ['misc', 'Misc', 'g'], ['pay', 'Card payoff', 'd']].map(([id, name, group_id], i) => ({ id, group_id, name, sort: i, target: 0, note: '' }));
  const cats = ['groc', 'gas', 'misc'];
  const heldDebt = chance(0.2), rollOn = chance(0.25), cash = chance(0.7), plain = chance(0.25);
  const prefs = { payoff_category_id: 'pay', roll_card_overspending: rollOn ? '1' : '0' };
  for (const c of cards) if (chance(0.5)) prefs['debt:' + c.id] = JSON.stringify({ apr: pick([0, 17.5, 24.99]), min: pick([1000, 2500, 5000]) });
  if (chance(0.25)) { prefs.roll_fund_by_plan = '0'; prefs.roll_fund_order = JSON.stringify(cards.filter(() => chance(0.7)).map(c => c.id)); }
  let txs = [tx('chk', int(6000, 14000) * 100, P3 + '-01', null, { payee: 'Paycheck' })], months = [];
  if (heldDebt) for (const c of cards) if (chance(0.5)) txs.push(tx(c.id, -money2(50, 900), P3 + '-02', 'pay', { payee: 'Starting balance' }));
  const spend = {};
  const buyAt = (c, m, date, funded = true) => {
    const a = money2(5, 300), cat = !plain && chance(0.06) ? null : pick(cats);
    txs.push(tx(c.id, -a, date, cat));
    if (cat && funded) spend[cat + '|' + m] = (spend[cat + '|' + m] || 0) + a;
  };
  for (const m of [P3, P2, P1, M]) {
    for (const c of cards) {
      for (let i = int(0, 3); i > 0; i--) buyAt(c, m, day(m, 1, m === M ? 27 : 28), plain || chance(0.85));
      if (!plain && chance(0.08)) txs.push(tx(c.id, money2(3, 60), day(m), pick(cats), { payee: 'Demo Shop refund' }));
      if (chance(0.3)) { const bal = -txs.filter(t => t.account_id === c.id).reduce((s, t) => s + t.amount, 0); if (bal > 0) { const a = !plain && chance(0.08) ? bal + money2(5, 80) : Math.max(1, Math.floor(bal * r())); const p = mkPay(c.id, a, day(m, 1, 28)); p[0].created_at = p[1].created_at = ++n; txs.push(...p); } }
    }
    if (!plain && nc > 1 && chance(0.06)) { const [a, b] = shuffle(cards, r), id = 'bt' + seed + m, x = money2(10, 200), t = { date: day(m), category_id: null, payee: 'Transfer', transfer_id: id, deleted: 0, created_at: ++n }; txs.push({ ...t, id: id + 'a', account_id: a.id, amount: -x }, { ...t, id: id + 'b', account_id: b.id, amount: x }); }
    if (cash && chance(m === M ? 0.6 : 0.25)) txs.push(tx('chk', -money2(5, 120), day(m), 'pay'));
    if (chance(0.3)) txs.push(tx('chk', -money2(5, 150), day(m), pick(cats)));
  }
  // Future-dated: purchases next month and the one after, and a payment dated next month.
  if (!plain || chance(0.3)) for (const c of cards) {
    if (chance(0.15)) buyAt(c, N, day(N), chance(0.7));
    if (chance(0.06)) buyAt(c, N2, day(N2), chance(0.7));
    if (chance(0.08)) { const p = mkPay(c.id, money2(5, 200), day(N)); p[0].created_at = p[1].created_at = ++n; txs.push(...p); }
  }
  for (const [k, a] of Object.entries(spend)) { const [cat, m] = k.split('|'); months.push(asg(cat, m, a)); }
  const by = {}; for (const b of months) by[b.category_id + '|' + b.month] = (by[b.category_id + '|' + b.month] || 0) + b.assigned;
  months = Object.entries(by).map(([k, a]) => { const [c, m] = k.split('|'); return asg(c, m, a); });
  // Some purchases deleted again (the rows are gone from what the app reads).
  if (!plain && chance(0.2)) { const gone = txs.filter(t => t.amount < 0 && t.account_id !== 'chk' && chance(0.15)); txs = txs.filter(t => !gone.includes(t)); }
  let d = { accounts, groups, categories, months, txs, scheduled: [], rules: [], prefs };
  if (rollOn) { try { const { after } = F.planRoll(d, P3, P1, 'pay'); const by2 = {}; for (const b of after.months) by2[b.category_id + '|' + b.month] = (by2[b.category_id + '|' + b.month] || 0) + b.assigned; d = { ...after, months: Object.entries(by2).map(([k, a]) => { const [c, m] = k.split('|'); return asg(c, m, a); }), prefs: { ...after.prefs, rolled_through: P1 } }; } catch {} }
  if (chance(0.15)) d = { ...d, prefs: { ...d.prefs, closed_through: pick([P2, P1]) } };
  // A take-back typed into an earlier month's Card payoff cell (when that month is open).
  const early = chance(0.2) && !(d.prefs.closed_through >= P1);
  if (early) d = setAsg(d, 'pay', P1, sumAsg(d, 'pay', P1) - money2(5, 300));
  if (chance(0.3)) d = fundWith(F, d, money2(5, 200));
  const steps = [];
  for (let i = int(1, 3); i > 0; i--) {
    const here = F.payoffTakeable(d, M, M).here;
    if (here > 0 && chance(0.8)) { const t = takeBack(F, d, chance(0.25) ? here : 1 + Math.floor(r() * here)); if (t.took) { d = t.d; steps.push('take'); } }
    if (chance(0.3)) { const c = pick(cards), a = money2(5, 200), cat = pick(cats); d = { ...d, txs: [...d.txs, tx(c.id, -a, day(M, 20, 28), cat)] }; d = setAsg(d, cat, M, sumAsg(d, cat, M) + a); steps.push('buy'); }
    if (chance(0.25)) { const c = pick(cards), cov = B.coverageAll(d, M)[c.id]; if (cov?.debt > 0) { const p = mkPay(c.id, Math.max(1, Math.min(cov.debt, chance(0.5) ? cov.ready || 500 : Math.floor(cov.debt * r()))), day(M, 20, 28)); p[0].created_at = p[1].created_at = ++n; d = { ...d, txs: [...d.txs, ...p] }; steps.push('pay'); } }
  }
  return { d, info: { seed, nc, hasPayoff: true, heldDebt, rollOn, cash, plain, early, steps, budgetCards: cards.map(c => c.id), kind: 'cash' } };
}

/**
 * Plain books for the model: every purchase has a category that paid for it in its month, nothing rolled or held
 * in Card payoff, no refunds, no card in credit; payments on any date (also before some of the card's purchases).
 * The model, written from the sentence on the screen and nothing of the code: each card's purchases with money set
 * aside; a payment to a card uses up that card's newest purchases dated on or before the payment (in the order of
 * date, then entry); the take-back comes off the oldest purchases left, over all cards (date, entry, card id).
 */
export function gen3(seed) {
  const r = rng(seed * 69069 % 4294967296 + 5), int = (a, b) => a + Math.floor(r() * (b - a + 1)), pick = a => a[int(0, a.length - 1)], chance = p => r() < p;
  let n = 0;
  const tx = (acct, amount, date, cat, extra = {}) => ({ id: 's' + seed + '_' + String(++n).padStart(3, '0'), account_id: acct, amount, date, category_id: cat, payee: 'Demo Shop', created_at: n, deleted: 0, ...extra });
  const nc = pick([2, 3, 4]);
  const cards = ['Visa Demo', 'Gold Demo', 'Store card', 'Demo Rewards'].slice(0, nc).map((name, i) => ({ id: 'k' + i, name, type: 'credit', on_budget: 1, sort: i + 1 }));
  const accounts = [{ id: 'chk', name: 'Demo Checking', type: 'checking', on_budget: 1, sort: 0 }, ...cards];
  const groups = [{ id: 'g', name: 'Everyday', sort: 0 }, { id: 'd', name: 'Debt', sort: 1 }];
  const categories = [['groc', 'Groceries', 'g'], ['gas', 'Fuel', 'g'], ['misc', 'Misc', 'g'], ['pay', 'Card payoff', 'd']].map(([id, name, group_id], i) => ({ id, group_id, name, sort: i, target: 0, note: '' }));
  const txs = [tx('chk', 2000000, P3 + '-01', null, { payee: 'Paycheck' })], by = {};
  const ev = [];
  const future = chance(0.25);
  for (const m of future ? [P3, P2, P1, M, N] : [P3, P2, P1, M]) for (const c of cards) for (let i = int(0, 3); i > 0; i--) ev.push({ m, c: c.id, date: m + '-' + String(int(1, m === M ? 27 : 28)).padStart(2, '0'), a: int(5, 300) * 100 + int(0, 99), cat: pick(['groc', 'gas', 'misc']) });
  ev.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  // In date order, so entry order = date order; payments entered as they go, never above the balance.
  const bal = {}, pays = [];
  for (const e of ev) {
    if (chance(0.25) && bal[e.c] > 0 && e.m <= M) { const a = Math.max(1, chance(0.3) ? bal[e.c] : Math.floor(bal[e.c] * r())); const p = mkPay(e.c, a, e.date); p[0].created_at = p[1].created_at = ++n; txs.push(...p); bal[e.c] -= a; pays.push({ c: e.c, a, date: e.date, at: n }); }
    txs.push(tx(e.c, -e.a, e.date, e.cat)); e.at = n; e.id = txs[txs.length - 1].id;
    bal[e.c] = (bal[e.c] || 0) + e.a; by[e.cat + '|' + e.m] = (by[e.cat + '|' + e.m] || 0) + e.a;
  }
  const months = Object.entries(by).map(([k, a]) => { const [c, m] = k.split('|'); return asg(c, m, a); });
  let d = { accounts, groups, categories, months, txs, scheduled: [], rules: [], prefs: { payoff_category_id: 'pay', roll_card_overspending: '1' } };
  return { d, info: { seed, nc, hasPayoff: true, budgetCards: cards.map(c => c.id), kind: 'simple', ev, pays, steps: [] } };
}
/** The model: { card: cents of the take-back it shows } for `amount` taken back; payments and purchases from the rows. */
export function model(d, amount, sameDay = false) {
  const cardIds = d.accounts.filter(a => a.type === 'credit').map(a => a.id);
  const rows = d.txs.filter(t => cardIds.includes(t.account_id)).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.created_at || 0) - (b.created_at || 0)));
  const open = {};
  for (const id of cardIds) open[id] = [];
  const payments = [];
  for (const t of rows) { if (t.amount < 0) open[t.account_id].push({ t, left: -t.amount }); else payments.push(t); }
  for (const p of payments) {
    let rest = p.amount; const list = open[p.account_id];
    for (let i = list.length - 1; i >= 0 && rest > 0; i--) { const q = list[i]; const before = sameDay ? q.t.date <= p.date : q.t.date < p.date || (q.t.date === p.date && (q.t.created_at || 0) <= (p.created_at || 0)); if (!before) continue; const u = Math.min(rest, q.left); q.left -= u; rest -= u; }
    if (rest > 0) return null;   // the payment paid more than the purchases up to its date: outside the model
  }
  const all = [];
  for (const id of cardIds) for (const q of open[id]) if (q.left > 0) all.push({ id, ...q });
  all.sort((a, b) => (a.t.date < b.t.date ? -1 : a.t.date > b.t.date ? 1 : ((a.t.created_at || 0) - (b.t.created_at || 0)) || (a.id < b.id ? -1 : 1)));
  const out = {}; let rest = amount;
  for (const q of all) { if (!(rest > 0)) break; const u = Math.min(rest, q.left); out[q.id] = (out[q.id] || 0) + u; rest -= u; }
  return rest > 0 ? null : out;
}

// ---- checks ----------------------------------------------------------------------------------------------------
function compareTotals(d, what, seed) {
  inc('1 states compared');
  const a = totals(B, F, d), b = totals(B0, F0, d);
  inc('1 figures compared', a.length);
  if (a.length !== b.length || a.some((v, i) => v !== b[i])) { const i = a.findIndex((v, j) => v !== b[j]); say('1 A TOTAL DIFFERS', `seed ${seed} ${what}: field ${i} ${String(a[i]).slice(0, 200)} vs ${String(b[i]).slice(0, 200)} (after ${a.slice(Math.max(0, i - 5), i).join(',').slice(0, 200)})`); }
  for (const m of MON) {
    const tb = B.payoffHeld(d, m).takenBack, c = B.coverageAll(d, m);
    inc('1 month pages');
    if (!tb) { if (full(B, d, m) !== full(B0, d, m)) say('1 DIFFERS WITH NOTHING TAKEN BACK', `seed ${seed} ${what} ${m}: ${per(B, d, m)} | ${per(B0, d, m)}`); else inc('1 month pages with nothing taken back: every card figure identical'); continue; }
    inc('1 month pages with a take-back');
    inc(per(B, d, m) === per(B0, d, m) ? '1 pages with a take-back: split as on baseline' : '1 pages with a take-back: split differs from baseline');
    const c0 = B0.coverageAll(d, m);
    for (const [k, x] of Object.entries(c)) {
      const bk = x.back || 0;
      if (!(bk >= 0) || x.ready < 0 || x.uncovered < 0 || x.ready + x.uncovered !== x.debt || bk > x.rolled || !Number.isInteger(bk) || !Number.isInteger(x.ready)) say('1 BOUND BROKEN', `seed ${seed} ${what} ${m} ${k} ${JSON.stringify(x)}`);
      // What a card can give up: its Ready to pay with the taken-back money put back is never above the debt not uncategorized / overspent.
      if (x.ready + bk > x.debt - Math.min(x.debt, x.uncategorized + x.overspent)) say('1 BACK OVER WHAT THE CARD COULD SHOW', `seed ${seed} ${what} ${m} ${k} ${JSON.stringify(x)}`);
      if ((x.rolled - bk) !== (c0[k].rolled - (c0[k].back || 0))) inc('1 (info) a card\'s rolled part apart from the take-back differs from baseline');
    }
    if ((sumBack(B, d, m) > 0) !== (sumBack(B0, d, m) > 0)) say('1 the take-back line shown on one version only', `seed ${seed} ${what} ${m}`);
  }
  // Payments to fund: the sum short and Fund all depend on which card shows the money.
  if (d.prefs.payoff_category_id) { const P = F.paymentsToFund(d, M, T0), Q = F0.paymentsToFund(d, M, T0), s = x => x.lines.reduce((t, l) => t + l.short, 0); inc(s(P) === s(Q) ? '1 (per-card) Payments to fund: total short as baseline' : s(P) < s(Q) ? '1 (per-card) Payments to fund: total short SMALLER than baseline' : '1 (per-card) Payments to fund: total short LARGER than baseline'); inc(P.fundAll === Q.fundAll ? '1 (per-card) Fund all as baseline' : P.fundAll < Q.fundAll ? '1 (per-card) Fund all SMALLER than baseline' : '1 (per-card) Fund all LARGER than baseline'); }
}

function pure(d, what, seed, r, tied) {
  const T = tied ? ' [rows sharing date and entry time, or with none]' : ' [every row its own entry time]';
  const key = (Bx, Fx, x) => totals(Bx, Fx, x).join(','), pk = (Bx, x) => MON.map(m => per(Bx, x, m)).join(' | ');
  const base = VS.map(([Bx, Fx]) => [key(Bx, Fx, d), pk(Bx, d)]);
  const verdict = (i, y) => { const [Bx, Fx] = VS[i]; return key(Bx, Fx, y) !== base[i][0] ? 'a total changes' : pk(Bx, y) !== base[i][1] ? 'only the split between cards changes' : 'same'; };
  const where = y => { const t = totals(B, F, y), u = base[0][0].split(','); const i = t.join(',').split(',').findIndex((v, j) => v !== u[j]); return i < 0 ? '' : `field ${i}: ${u.slice(Math.max(0, i - 3), i + 1).join(',').slice(0, 160)} -> ${t.join(',').split(',')[i]}`; };
  const pair = (name, y) => { const a = verdict(0, y), b = verdict(1, y), k = `2 ${name}: new ${a} / baseline ${b}`; if (a === 'same') inc(k); else say(k, `seed ${seed} ${what}: ${a === 'a total changes' ? where(y) : base[0][1].slice(0, 400) + ' || ' + pk(B, y).slice(0, 400)}`); };
  // kept results against a fresh copy
  pair('kept results against a fresh computation', cold(d));
  for (let i = 0; i < 3; i++) pair('row order' + T, { ...cold(d), txs: shuffle(d.txs, r).map(t => ({ ...t })), months: shuffle(d.months, r).map(b => ({ ...b })) });
  // the order of the accounts and categories
  pair('account and category order', { ...cold(d), accounts: shuffle(d.accounts, r).map(a => ({ ...a })), categories: shuffle(d.categories, r).map(c => ({ ...c })) });
  // today's date: the engine's own figures (the tiles and the takeable amount name "this month" themselves)
  const eng = (Bx, x) => MON.map(m => { const v = Bx.monthView(x, m); return [v.ready_to_assign, v.totals.available, canon(Bx.payoffHeld(x, m)), per(Bx, x, m)].join(','); }).join(';');
  const e0 = VS.map(([Bx]) => eng(Bx, d));
  for (const off of [-40, 5, 36, 70, 400]) {
    let e1; setNow(off * 86400e3);
    try { const y = cold(d); e1 = VS.map(([Bx]) => eng(Bx, y)); } finally { setNow(0); }
    const k = `2 today's date moved ${off} days: new ${e1[0] === e0[0] ? 'same' : 'A FIGURE CHANGES'} / baseline ${e1[1] === e0[1] ? 'same' : 'a figure changes'}`;
    if (e1[0] === e0[0]) inc(k); else say(k, `seed ${seed} ${what}`);
  }
}

function behave(x, what, seed, info, r) {
  const tb = B.payoffHeld(x, M).takenBack;
  if (!tb || !(sumBack(B, x) > 0)) return;
  inc('3 states with a take-back showing on a card this month');
  const tag0 = `seed ${seed} ${what}`;
  const cats = ['groc', 'gas', 'misc'];
  const anyHeld = Bx => Object.values(Bx.payoffHeld(x, M).byCard).some(q => q.held > 0);
  // ---- (a) a new purchase its category pays for
  for (const id of info.budgetCards) for (const [when, date] of [['today', T0], ['back-dated to the 14th', M + '-14'], ['back-dated to last month', P1 + '-20']]) {
    const cat = cats[Math.floor(r() * 3)], amt = 100 + Math.floor(r() * 20000), am = date.slice(0, 7);
    if (x.prefs.closed_through >= am) continue;
    let z = { ...x, txs: [...x.txs, { id: 'znew' + seed, account_id: id, amount: -amt, date, category_id: cat, payee: 'Demo Shop', created_at: 9e6, deleted: 0 }] };
    z = setAsg(z, cat, am, sumAsg(z, cat, am) + amt);
    if (!(availOf(x, cat, am) >= 0 && availOf(z, cat, am) >= 0 && availOf(x, cat) >= 0 && availOf(z, cat) >= 0)) continue;   // only a purchase its category really pays for
    if (B.payoffHeld(z, M).takenBack !== tb) { inc('3a (skipped: the purchase changes the amount taken back)'); continue; }
    const payAfter = x.txs.some(t => t.account_id === id && t.amount > 0 && t.date >= date);
    for (const [Bx, , t] of VS) {
      const c0 = Bx.coverageAll(x, M), c1 = Bx.coverageAll(z, M);
      let other = 0; for (const o of Object.keys(c0)) if (o !== id && c0[o].ready !== c1[o].ready) other += Math.abs(c0[o].ready - c1[o].ready);
      const own = c1[id].ready - c0[id].ready;
      inc(`3a new funded purchase ${when} (${t}): ${other ? 'ANOTHER CARD CHANGES' : 'no other card changes'}`);
      inc(`3a new funded purchase ${when} (${t}): ${own === amt ? 'own card rises by exactly the purchase' : 'OWN CARD DOES NOT RISE BY THE PURCHASE'}`);
      if (t === 'base' && (other || own !== amt)) inc(`3a (base) ${when}, not as hoped: ${tb > sumBack(B0, x) ? 'more is taken back than the cards show' : 'the take-back all shows on cards'}`);
      if (t === 'new' && (other || own !== amt)) {
        const why = c1[id].debt - c0[id].debt !== amt ? 'the card is in credit: the purchase is paid already, in part or whole' : tb > sumBack(B, x) ? 'more is taken back than the cards show: the new money counts against that first' : sumBack(B, z) !== sumBack(B, x) ? 'the amount of the take-back that shows on cards changes with the purchase' : payAfter ? 'the card has a payment or refund dated on or after the purchase' : when !== 'today' ? 'back-dated, no later inflow on the card: older than purchases that kept their money' : 'NO REASON FOUND';
        say(`3a why (new) ${when}: ${why}`, `${tag0} ${id} buys ${money(amt)} ${cat}: own ${money(c0[id].ready)} -> ${money(c1[id].ready)}; ${rdy(Bx, x)} -> ${rdy(Bx, z)}`);
        size(`3a (new) ${when}: cents moved on other cards`, other);
      }
    }
    if (when === 'today') compareTotals(z, what + ' + new purchase', seed);
  }
  // ---- (b) pay a card what it shows / half / more
  for (const id of info.budgetCards) {
    const res = {};
    for (const [Bx, , t] of VS) {
      const c = Bx.coverageAll(x, M); if (!(c[id]?.ready > 0)) continue;
      const laterOwn = x.txs.some(q => q.account_id === id && q.date > T0 && q.amount < 0);
      const back0 = Object.values(c).reduce((s, q) => s + (q.back || 0), 0), other0 = Object.values(c).reduce((s, q) => s + q.rolled, 0) - back0;
      const shape4 = !anyHeld(Bx) && other0 > 0;
      for (const [kind, amt] of [['exactly what it shows', c[id].ready], ['half of what it shows', Math.floor(c[id].ready / 2)], ['more than it shows', c[id].debt > c[id].ready ? c[id].ready + Math.max(1, Math.floor((c[id].debt - c[id].ready) / 2)) : 0]]) {
        if (!(amt > 0)) continue;
        const px = addPay(x, id, amt, T0), a = Bx.coverageAll(px, M);
        let drop = 0, rise = 0; for (const o of Object.keys(c)) if (o !== id) { drop += Math.max(0, c[o].ready - a[o].ready); rise += Math.max(0, a[o].ready - c[o].ready); }
        const fell = c[id].ready - a[id].ready;
        const baseFell = (c[id].uncategorized + c[id].overspent) - (a[id].uncategorized + a[id].overspent);
        inc(`3b pay ${kind} (${t}): ${drop ? 'ANOTHER CARD DROPS' : rise ? 'another card rises (none drops)' : 'no other card moves'}`);
        if (kind !== 'more than it shows') inc(`3b pay ${kind} (${t}): ${fell === amt ? 'the paid card falls by exactly the payment' : fell < amt ? 'THE PAID CARD FALLS BY LESS THAN THE PAYMENT' : 'THE PAID CARD FALLS BY MORE THAN THE PAYMENT'}`);
        if (kind === 'exactly what it shows') res[t] = { amt, left: a[id].ready, drop, baseFell, shape4, laterOwn };
        const whyDrop = laterOwn ? 'the paid card has a purchase dated after the payment' : shape4 ? 'no debt held in Card payoff, and Card payoff has a shortfall of its own shared in proportion (exception 4)' : baseFell > 0 ? 'the payment paid an older purchase with no money (no category, or overspent)' : 'OTHER';
        if (drop && kind !== 'more than it shows') { say(`3b why (${t}) another card drops, pay ${kind}: ${whyDrop}`, `${tag0} pay ${id} ${money(amt)}: ${rdy(Bx, x)} -> ${rdy(Bx, px)}`); size(`3b (${t}) pay ${kind}: cents other cards drop [${whyDrop.slice(0, 40)}]`, drop); }
        if (kind !== 'more than it shows' && fell !== amt) {
          const why = laterOwn ? 'it has a purchase dated after the payment' : baseFell > 0 ? 'the payment paid an older purchase that had no money (no category, or overspent)' : shape4 ? 'exception 4 shape' : drop ? 'another card dropped instead' : 'OTHER';
          say(`3b why (${t}) paid card does not fall by the payment, pay ${kind}: ${why}`, `${tag0} pay ${id} ${money(amt)}: ${per(Bx, x)} -> ${per(Bx, px)}`);
        }
        if (shape4 && kind === 'exactly what it shows') { inc(`3b exception-4 shape, pay exactly (${t}): ${drop ? 'another card drops' : 'no other card drops'}`); }
        if (t === 'new' && kind === 'exactly what it shows') compareTotals(px, what + ' + paid what it shows', seed);
      }
    }
    // The same payment on both versions, where both show the card the same amount.
    if (res.new && res.base && res.new.amt === res.base.amt) {
      inc('3b same exact payment on both versions');
      const k = (res.new.left ? 'new: card NOT at $0.00' : 'new: card at $0.00') + ' / ' + (res.base.left ? 'baseline: NOT at $0.00' : 'baseline: at $0.00');
      if (res.new.left && !res.base.left) say('3b same exact payment: ' + k, `${tag0} pay ${id} ${money(res.new.amt)}: new leaves ${money(res.new.left)}; ${rdy(B, x)} -> ${rdy(B, addPay(x, id, res.new.amt, T0))} | base ${rdy(B0, x)} -> ${rdy(B0, addPay(x, id, res.new.amt, T0))}`); else inc('3b same exact payment: ' + k);
      if (res.new.left && res.base.left) inc(res.new.left === res.base.left ? '3b ... both not at $0.00: the same amount left' : res.new.left < res.base.left ? '3b ... both not at $0.00: new leaves LESS' : '3b ... both not at $0.00: new leaves MORE');
      inc('3b same exact payment: other cards drop: ' + (res.new.drop ? 'new yes' : 'new no') + ' / ' + (res.base.drop ? 'baseline yes' : 'baseline no'));
    }
  }
  // ---- (c) edit or delete an old purchase; re-date a payment
  {
    const olds = x.txs.filter(t => info.budgetCards.includes(t.account_id) && t.amount < 0 && t.category_id && t.category_id !== 'pay' && !t.transfer_id && t.date.slice(0, 7) < M && !(x.prefs.closed_through >= t.date.slice(0, 7)));
    const t = olds.length ? olds[Math.floor(r() * olds.length)] : null;
    if (t) for (const [kind, z] of [['delete an old purchase', { ...x, txs: x.txs.filter(q => q !== t) }], ['halve an old purchase', { ...x, txs: x.txs.map(q => (q === t ? { ...q, amount: Math.ceil(q.amount / 2) } : q)) }]]) {
      compareTotals(z, what + ' + ' + kind, seed);
      for (const [Bx, , v] of VS) {
        const c0 = Bx.coverageAll(x, M), c1 = Bx.coverageAll(z, M);
        let other = false; for (const o of Object.keys(c0)) if (o !== t.account_id && c0[o].ready !== c1[o].ready) other = true;
        const sameTb = Bx.payoffHeld(z, M).takenBack === Bx.payoffHeld(x, M).takenBack;
        inc(`3c ${kind} (${v}): ${other ? 'another card changes' : 'no other card changes'}${sameTb ? '' : ' [amount taken back changed too]'}`);
        if (c1[t.account_id].ready > c0[t.account_id].ready) say(`3c ${kind} (${v}): THE CARD'S READY TO PAY RISES`, `${tag0} ${t.account_id} ${money(-t.amount)} of ${t.date}: ${rdy(Bx, x)} -> ${rdy(Bx, z)}`);
      }
    }
    const pays = x.txs.filter(q => info.budgetCards.includes(q.account_id) && q.transfer_id && q.amount > 0 && q.date.slice(0, 7) === M);
    const p = pays.length ? pays[Math.floor(r() * pays.length)] : null;
    if (p) for (const [kind, date] of [['re-date a payment to the 1st', M + '-01'], ['re-date a payment to today', T0], ['re-date a payment to next month', N + '-03']]) {
      if (date === p.date) continue;
      const z = { ...x, txs: x.txs.map(q => (q.transfer_id === p.transfer_id ? { ...q, date } : q)) };
      compareTotals(z, what + ' + ' + kind, seed);
      for (const [Bx, , v] of VS) {
        const c0 = Bx.coverageAll(x, M), c1 = Bx.coverageAll(z, M);
        let other = false; for (const o of Object.keys(c0)) if (o !== p.account_id && c0[o].ready !== c1[o].ready) other = true;
        const sameTb = Bx.payoffHeld(z, M).takenBack === Bx.payoffHeld(x, M).takenBack && Object.values(c0).reduce((s, q) => s + q.ready, 0) === Object.values(c1).reduce((s, q) => s + q.ready, 0);
        inc(`3c ${kind} (${v}): ${other ? 'another card changes' : 'no other card changes'}${sameTb ? '' : ' [the cards\' total changed too]'}`);
        if (other && sameTb && v === 'new') say(`3c (new) ${kind}: another card changes with the same total`, `${tag0} ${p.account_id} ${money(p.amount)} of ${p.date}: ${rdy(Bx, x)} -> ${rdy(Bx, z)}`);
      }
    }
  }
  // ---- (e)(f) every month's page agrees on each card
  for (const [Bx, , v] of VS) {
    const sums = m => { const c = Bx.coverageAll(x, m); return Object.values(c).reduce((s, q) => s + q.ready, 0) + '/' + Object.values(c).reduce((s, q) => s + (q.back || 0), 0) + '/' + Object.keys(c).sort().map(k => c[k].debt - c[k].uncategorized - c[k].overspent + ':' + (c[k].fromPayoff || 0) + ':' + (c[k].rolled - (c[k].back || 0))).join(','); };
    for (const [m1, m2, name] of [[M, N, 'this month / next month'], [N, N2, 'next month / the one after'], [P1, M, 'last month / this month']]) {
      if (sums(m1) !== sums(m2)) { inc(`3ef pages ${name} (${v}): the totals or a card's own figures differ between the pages (not comparable)`); continue; }
      const same = rdy(Bx, x, m1) === rdy(Bx, x, m2);
      const k = `3ef pages ${name}, same totals and same figures apart from the take-back (${v}): ${same ? 'every card the same' : 'A CARD DIFFERS BETWEEN THE PAGES'}`;
      if (same) inc(k); else say(k, `${tag0}: ${per(Bx, x, m1)} | ${per(Bx, x, m2)}`);
    }
  }
}

/** (d) take back, take more, refill part, refill all; the sheet's preview each time. */
function takeAndRefill(d, what, seed, r) {
  if (B.payoffHeld(d, M).takenBack) return;
  const here = F.payoffTakeable(d, M, M).here;
  if (!(here > 2)) return;
  inc('3d budgets with nothing taken back and something to take');
  const x1 = 1 + Math.floor(r() * (here - 1));
  for (const [Bx, Fx, v] of VS) {
    const c0 = Bx.coverageAll(d, M);
    const t1 = takeBack(Fx, d, x1);
    if (!t1.took) continue;
    // the sheet's preview
    const c1 = Bx.coverageAll(t1.d, M);
    for (const k of Object.keys(c1)) { const sc = t1.sh.cards.find(q => q.id === k); if (sc ? sc.before !== c0[k].ready || sc.after !== c1[k].ready : c0[k].ready !== c1[k].ready) say(`4 TAKE-BACK SHEET PREVIEW is not what the write does (${v})`, `seed ${seed} ${what} take ${x1}: ${k} said ${sc ? sc.after : 'unchanged'}, is ${c1[k].ready}`); else inc(`4 take-back sheet preview: card figure = what the write does (${v})`); }
    const fell = Object.keys(c0).reduce((s, k) => s + c0[k].ready - c1[k].ready, 0);
    if (fell > t1.took) say(`3d the cards fall by more than was taken (${v})`, `seed ${seed} ${what}: ${fell} > ${t1.took}`);
    for (const k of Object.keys(c0)) if (c1[k].ready > c0[k].ready) say(`3d A TAKE-BACK RAISES A CARD (${v})`, `seed ${seed} ${what} take ${x1}: ${rdy(Bx, d)} -> ${rdy(Bx, t1.d)}`);
    // take more
    const here2 = Fx.payoffTakeable(t1.d, M, M).here;
    let cur = t1.d;
    if (here2 > 0) {
      const x2 = 1 + Math.floor(r() * here2), t2 = takeBack(Fx, t1.d, x2), c2 = Bx.coverageAll(t2.d, M);
      let up = false; for (const k of Object.keys(c1)) if (c2[k].ready > c1[k].ready) up = true;
      const k2 = `3d take back more (${v}): ${up ? 'A CARD RISES' : 'no card rises'}`;
      if (up) say(k2, `seed ${seed} ${what} take ${x1} then ${x2}: ${rdy(Bx, d)} -> ${rdy(Bx, t1.d)} -> ${rdy(Bx, t2.d)}`); else inc(k2);
      // taking x1 then x2 shows what taking x1 + x2 at once shows
      const once = takeBack(Fx, d, x1 + x2);
      if (once.took === t1.took + t2.took) { const s = rdy(Bx, once.d) === rdy(Bx, t2.d); const k3 = `3d two take-backs = one of the sum (${v}): ${s ? 'same cards' : 'CARDS DIFFER'}`; if (s) inc(k3); else say(k3, `seed ${seed} ${what}: ${rdy(Bx, once.d)} | ${rdy(Bx, t2.d)}`); }
      cur = t2.d;
    }
    // refill part: no card falls; refill all: the books and every figure as never taken back
    const tb = Bx.payoffHeld(cur, M).takenBack;
    if (!(tb > 0)) continue;
    const part = Math.max(1, Math.floor(tb * r())), p = fundWith(Fx, cur, part), cc = Bx.coverageAll(cur, M), cp = Bx.coverageAll(p, M);
    let down = false, rise = 0; for (const k of Object.keys(cc)) { if (cp[k].ready < cc[k].ready) down = true; rise += cp[k].ready - cc[k].ready; }
    const k4 = `3d refill part (${v}): ${down ? 'A CARD FALLS' : 'no card falls'}`;
    if (down) say(k4, `seed ${seed} ${what} refill ${part} of ${tb}: ${rdy(Bx, cur)} -> ${rdy(Bx, p)}`); else inc(k4);
    const all = fundWith(Fx, cur, tb);
    const sameBooks = sumAsg(all, 'pay', M) === sumAsg(d, 'pay', M);
    const fa = MON.map(m => full(Bx, cold(all), m)).join('|'), f0 = MON.map(m => full(Bx, cold(d), m)).join('|');
    const tA = totals(Bx, Fx, all).join(','), tD = totals(Bx, Fx, d).join(',');
if (!sameBooks) { inc(`3d refill all that is taken back (${v}): Card payoff is not assigned what it was before (more was taken than card balance), not comparable`); const tb2 = Bx.payoffHeld(all, M).takenBack; if (tb2) say(`3d REFILL ALL LEAVES SOMETHING TAKEN BACK (${v})`, `seed ${seed} ${what}: ${tb2}`); continue; }
    const k5 = `3d refill all (${v}): ${fa === f0 && tA === tD ? 'every figure as never taken back' : 'A FIGURE DIFFERS FROM THE NEVER-TAKEN-BACK BOOKS'}`;
    if (fa === f0 && tA === tD) inc(k5); else say(k5, `seed ${seed} ${what}: took ${x1}+, refilled ${tb}: ${rdy(Bx, all)} | never ${rdy(Bx, d)}`);
    if (v === 'new') { compareTotals(p, what + ' + taken, part refilled', seed); }
  }
}

/** The rule as the screen states it, on plain books, against the model. */
function ruleCheck(g, seed, r) {
  const { d, info } = g;
  const here = F.payoffTakeable(d, M, M).here;
  if (!(here > 1)) return;
  if (B.payoffHeld(d, M).takenBack) { say('5 (generator) plain books with something taken back already', `seed ${seed}`); return; }
  for (const x of [1 + Math.floor(r() * here), Math.ceil(here / 2), here]) {
    const t = takeBack(F, d, x); if (!t.took) continue;
    inc('5 plain books: take-backs checked against the model');
    const c0 = B.coverageAll(d, M), c = B.coverageAll(t.d, M);
    const got = Object.fromEntries(Object.keys(c).map(k => [k, c[k].back || 0]));
    const want = model(t.d, sumBack(B, t.d)), want2 = model(t.d, sumBack(B, t.d), true);
    const eq = w => w && Object.keys(got).every(k => (w[k] || 0) === got[k]);
    if (eq(want)) inc('5 plain books: each card gives up exactly what the model says (payments use the newest purchases dated on or before them; the oldest left give up)');
    else if (!want) inc('5 plain books: outside the model (a payment larger than the purchases up to its date)');
    else say('5 PLAIN BOOKS: THE ENGINE AND THE STATED RULE DISAGREE', `seed ${seed} take ${money(t.took)}: engine ${JSON.stringify(got)} model ${JSON.stringify(want)}`);
    if (want && want2 && JSON.stringify(want) !== JSON.stringify(want2)) inc('5 (info) reading "up to the payment\'s date" as the whole day gives another split than date-then-entry order');
    // What the sentence promises a user: the take-back lowers the cards with the oldest money, never one whose every funded purchase is newer than a purchase left with money on another card.
    for (const [Bx, , v] of VS) {
      const cc = Bx.coverageAll(t.d, M);
      // (b) on plain books: pay exactly, nothing else moves and the card ends at $0.00
      for (const id of info.budgetCards) { if (!(cc[id].ready > 0)) continue; const px = addPay(t.d, id, cc[id].ready, T0), a = Bx.coverageAll(px, M); let moved = false; for (const o of Object.keys(cc)) if (o !== id && a[o].ready !== cc[o].ready) moved = true; const laterOwn = t.d.txs.some(q => q.account_id === id && q.date > T0 && q.amount < 0);
        inc(`5 plain books${laterOwn ? ', card with a purchase dated after today' : ''}, pay exactly what it shows (${v}): ${a[id].ready === 0 && !moved ? 'card at $0.00, no other card moves' : a[id].ready !== 0 && moved ? 'CARD NOT AT $0.00 AND ANOTHER MOVES' : moved ? 'ANOTHER CARD MOVES' : 'CARD NOT AT $0.00'}`);
        if (v === 'new' && !laterOwn && (a[id].ready !== 0 || moved)) say('5 PLAIN BOOKS (new): paying a card what it shows moves a figure it should not', `seed ${seed} take ${money(t.took)} pay ${id} ${money(cc[id].ready)}: ${rdy(Bx, t.d)} -> ${rdy(Bx, px)}`); }
    }
  }
}

// ---- run --------------------------------------------------------------------------------------------------------
const t0 = Date.now();
const kinds = !MAIN ? [] : GEN === 'all' ? ['lib', 'cash', 'simple'] : [GEN];
for (const kind of kinds) for (let seed = FROM; seed < FROM + SEEDS; seed++) {
  let g;
  const r = rng(seed * 31 + 7);
  const mode = kind === 'simple' ? 0 : [0, 0, 0, 1, 2, 3][seed % 6];
  try { g = kind === 'lib' ? gen(seed) : kind === 'cash' ? gen2(seed) : gen3(seed); g.d = stamp(g.d, mode, r); } catch (e) { say('gen threw', `${kind} seed ${seed}: ${e.message}`); continue; }
  const { d, info } = g;
  inc(`gen ${kind}: budgets`);
  if (kind === 'cash') { if (info.cash) inc('gen cash: cash spending filed in Card payoff'); if (!info.heldDebt && !info.rollOn) inc('gen cash: no debt held in Card payoff'); if (info.early) inc('gen cash: a take-back typed into last month'); }
  try {
    const states = [['as generated', d]];
    if (info.hasPayoff) {
      const row = payRow(d);
      if (row && row.available < 0) states.push(['funded a third', fundWith(F, d, Math.ceil(-row.available / 3))]);
      const here = F.payoffTakeable(d, M, M).here;
      if (here > 1) { const t = takeBack(F, d, Math.ceil(here / 2)).d; states.push(['took half', t]); const h2 = F.payoffTakeable(t, M, M).here; if (h2 > 0) states.push(['took all', takeBack(F, t, h2).d]); }
    }
    for (const [what, x] of states) {
      const w = `${kind} ${what}`;
      compareTotals(x, w, seed);
      if (B.payoffHeld(x, M).takenBack) { inc(`gen ${kind}: states with money taken back`); const c = B.coverageAll(x, M); if (!Object.values(B.payoffHeld(x, M).byCard).some(q => q.held > 0) && Object.values(c).reduce((s, q) => s + q.rolled - (q.back || 0), 0) > 0) inc(`gen ${kind}: states of exception 4's shape (no held debt, Card payoff short beyond the take-back)`); }
      pure(x, w, seed, r, mode > 0);
      behave(x, w, seed, info, r);
      takeAndRefill(x, w, seed, r);
    }
    if (kind === 'simple') ruleCheck(g, seed, r);
  } catch (e) { setNow(0); say('THREW', `${kind} seed ${seed}: ${String(e.stack).split('\n').slice(0, 3).join(' | ')}`); }
}
const med = a => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
if (!MAIN) { /* imported for its generators */ } else if (process.env.OUT) fs.writeFileSync(process.env.OUT, JSON.stringify({ cnt, ex, mag }));
else {
  console.log(`baseline ${BASE_REF}; seeds ${SEEDS} from ${FROM}, generators ${kinds.join(', ')}, ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  for (const k of Object.keys(cnt).sort()) console.log(`${String(cnt[k]).padStart(9)}  ${k}`);
  for (const k of Object.keys(mag).sort()) console.log(`   sizes  ${k}: n ${mag[k].length}, median ${money(med(mag[k]))}, max ${money(Math.max(...mag[k]))}`);
  for (const k of Object.keys(ex).sort()) { console.log('--- ' + k); for (const m of ex[k]) console.log('   ' + m); }
}
if (MAIN) process.exit(0);
