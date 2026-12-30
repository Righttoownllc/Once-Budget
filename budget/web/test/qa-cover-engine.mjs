// QA (independent tester, payday-cover): "cover this month's overspending first" judged from first principles.
// Not part of `node --test`. Run from budget/web:
//   QA_BASE=<dir of fe5c980's budget/web/src> node --no-warnings test/qa-cover-engine.mjs [seeds=3000] [first=1]
// Budgets: the oracle file's generator (only the generator, the engine helpers world/rolled/availOf and the window
// bills are taken from it; none of its expectations), as generated and again with this-month overspending forced into
// categories that have bills (cash, card, both). Fictional data only.
// The expectations here are written from the owner's rule and from the budget engine:
//   T  = what fe5c980 asks for the category (the released total; must not change)
//   cover = min(overspending this month, T) when the category's first window bill is dated after this month, this
//           month's Available is below $0.00 and no month-end roll still to run changes the bill month's Available.
//   After Fund: writes are cover in this month and the rest in bill months; with the bills posted and the rolls run
//   every bill month is at $0.00 or above and the tightest is exactly $0.00; this month's Available rose by cover.
import { pathToFileURL } from 'node:url';
process.env.QA_LIB = '1';
const O = await import('./qa-payfund-oracle.mjs');
const { generate, world, rolled, availOf, assignedOf, windowBills, addMonth, lastOf, plus, mname, rollOn, P, B, F, PD } = O;
const BASE = await import(pathToFileURL(process.env.QA_BASE.replace(/\/?$/, '/')).href + 'payfund.js');
const { monthView, goalNeed } = B;
const SEEDS = Number(process.argv[2] || 3000), FIRST = Number(process.argv[3] || 1);
const $ = c => B.fmt(c);
const sum = (l, f = x => x) => l.reduce((a, x) => a + f(x), 0);
const C = {}, EX = {};
let KIND = ''; const count = (k, n = 1) => { C[k] = (C[k] || 0) + n; if (KIND) C[KIND + ' | ' + k] = (C[KIND + ' | ' + k] || 0) + n; };
let hard = 0;
const bad = (k, msg) => { count('FAIL ' + k); hard++; (EX[k] ||= []).length < 4 && EX[k].push(msg); };
const note = (k, msg) => { count('note ' + k); (EX[k] ||= []).length < 4 && EX[k].push(msg); };
const rng = seed => { let s = (seed * 2246822519 + 7) >>> 0; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; };

const applied = (d, writes) => ({ ...d, months: [...d.months.filter(b => !writes.some(([c, mm]) => b.category_id === c && b.month === mm)), ...writes.map(([category_id, month, assigned]) => ({ category_id, month, assigned }))] });
async function fund(d, m, rows) { globalThis.__assigns = []; globalThis.__batches = []; const plan = await P.fundPayday(d, m, rows); const writes = globalThis.__assigns.slice(); return { plan, writes, after: applied(d, writes), labels: globalThis.__batches.slice() }; }
const withRta = (d, m, want) => { const have = monthView(d, m).ready_to_assign; return want === have ? d : { ...d, txs: [...d.txs, { id: 'adj' + want, account_id: 'chk', amount: want - have, date: m + '-01', category_id: null, payee: want > have ? 'Paycheck' : 'Withdrawal' }] }; };
const rowsOf = (d, m) => monthView(d, m).groups.flatMap(g => g.rows);
const rowOf = (d, m, id) => rowsOf(d, m).find(r => r.id === id);
/** Every bill month's Available for `id` with the window's bills posted and the month-end rolls run: { month: cents }. */
function afterBills(d, m, id, list) {
  const w = world(d, [], list.map(b => ({ ...b, cat: id }))), out = {};
  for (const j of new Set(list.map(b => b.date.slice(0, 7)))) out[j] = availOf(j > m ? rolled(w, m, j) : w, j, id);
  return out;
}
const tileParts = (d, m, id) => { const r = rowOf(d, m, id); if (!r || !(r.available < 0)) return { cash: 0, card: 0 }; const p = F.overspendParts(d, m, r); return { cash: p.cash, card: p.card }; };
const strip = x => { const { cover, coverOf, put, ...rest } = x; return rest; };
const J = JSON.stringify;

/** Force overspending this month into categories with scheduled bills. */
function overspend(g, seed) {
  const r = rng(seed), int = (a, b) => a + Math.floor(r() * (b - a + 1)), { d, t, m } = g;
  const txs = [...d.txs]; let n = 0;
  for (const c of d.categories.slice(0, 8)) {
    if (!d.scheduled.some(s => s.category_id === c.id && !s.deleted && s.amount < 0)) continue;
    const k = r(); if (k < 0.3) continue;
    const a = Math.max(0, availOf(d, m, c.id)), over = r() < 0.2 ? int(1, 300000) : r() < 0.5 ? int(1, 9) * 1000 : int(1, 40000);
    const day = `${m}-${String(int(1, Number(t.slice(8)))).padStart(2, '0')}`;
    const cash = k < 0.6 ? a + over : k < 0.8 ? 0 : int(1, a + over), card = a + over - cash;
    if (cash) txs.push({ id: `ov-c${n++}`, account_id: 'chk', amount: -cash, date: day, category_id: c.id, payee: 'Corner Shop' });
    if (card) txs.push({ id: `ov-k${n++}`, account_id: r() < 0.7 ? 'visa' : 'mc', amount: -card, date: day, category_id: c.id, payee: 'Corner Shop' });
  }
  return { ...g, d: { ...d, txs } };
}

async function run(g, tag, forced) {
  const { d: d0, t, m } = g;
  if (g.info.lag) return;
  const p0 = P.payFunding(d0, m, t);
  if (p0.state !== 'short' && p0.state !== 'ok') return;
  if (F.isClosedMonth(d0, m) || p0.reach.some(mm => F.isClosedMonth(d0, mm))) { count('skipped: closed month'); return; }
  const d = withRta(d0, m, Math.max(0, p0.total) + 54321), p = P.payFunding(d, m, t), q = BASE.payFunding(d, m, t);
  const payoff = d.prefs.payoff_category_id || null;
  const rows = rowsOf(d, m).filter(r => r.id !== payoff && r.id !== B.HOLD), rowId = new Set(rows.map(r => r.id));
  const W = windowBills(d, t, p.payday.date, rowId, payoff);
  count('budgets');
  // ---- A. against fe5c980: same totals, same rows but for the placement fields ---------------------------------
  if (p.total !== q.total || p.state !== q.state || p.monthNeed !== q.monthNeed || J(p.reach) !== J(q.reach) || p.billCount !== q.billCount || J(p.window) !== J(q.window) || J(p.unchecked) !== J(q.unchecked)) bad('base: totals', `${tag} total ${$(p.total)} / ${$(q.total)}`);
  if (p.now.map(x => x.id + ':' + x.amount).join() !== q.now.map(x => x.id + ':' + x.amount).join()) bad('base: rows or amounts or order', `${tag} ${p.now.map(x => x.name + ' ' + x.amount)} / ${q.now.map(x => x.name + ' ' + x.amount)}`);
  const anyCover = p.now.some(x => x.cover > 0);
  for (const x of p.now) {
    const y = q.now.find(z => z.id === x.id); if (!y) continue;
    if (!(x.cover > 0)) { if (J(x) !== J(y)) bad('base: a row without cover differs', `${tag} ${x.name}`); continue; }
    // only placement may differ: ahead, toTarget, beyond (the cover counts toward this month's target)
    const a = { ...strip(x), ahead: 0, toTarget: 0, beyond: 0 }, b = { ...y, ahead: 0, toTarget: 0, beyond: 0 };
    if (J(Object.entries(a).sort()) !== J(Object.entries(b).sort())) bad('base: a cover row differs in a non-placement field', `${tag} ${x.name}: ${Object.keys(a).filter(k => J(a[k]) !== J(b[k]))}`);
    if (y.ahead !== y.amount) bad('base: cover row was not all ahead before', `${tag} ${x.name}`);
  }
  // waits: identical but for the new 'net' why (was 'short')
  { const norm = w => J({ ...w, why: w.why ? { ...w.why, kind: w.why.kind === 'net' ? 'short' : w.why.kind, short: undefined, held: undefined, moved: undefined } : undefined });
    if (p.waits.length !== q.waits.length || p.waits.some((w, i) => norm(w) !== norm(q.waits[i]))) bad('base: waits differ beyond the net form', `${tag}`);
    const tp = P.payWaitsText(p), tq = BASE.payWaitsText(q);
    if (tp !== tq) { const kind = p.waits.some(w => w.why?.kind === 'net') ? 'net' : /counting the part of the|counting what it is overspent now, less/.test(tp) ? 'counted-part' : /, not counting the \$[\d,.]+\d it is overspent now, which is on a card and moves to |\(not counting the \$[\d,.]+\d it is overspent now, which is on a card and moves to /.test(tp) ? 'not-counted' : 'OTHER'; count('waits text differs from fe5c980: ' + kind); if (kind === 'OTHER') bad('base: waits text differs for another reason', `${tag}\n   new: ${tp}\n   old: ${tq}`); }
  }
  if (!anyCover) {
    count('budgets without a cover row');
    const a = { ...p, waits: 0 }, b = { ...q, waits: 0 };
    if (J(a) !== J(b)) bad('base: a budget without cover differs (other than waits)', `${tag} ${Object.keys(a).filter(k => J(a[k]) !== J(b[k]))}`);
  } else {
    count('budgets with a cover row');
    const cov = new Set(p.now.filter(x => x.cover > 0).map(x => x.id));
    if (J(p.later.filter(x => !cov.has(x.id))) !== J(q.later.filter(x => !cov.has(x.id)))) bad('base: later rows of other categories differ', tag);
    for (const id of Object.keys(p.byId)) if (!cov.has(id) && J(p.byId[id]) !== J(q.byId[id])) bad('base: byId of another category differs', tag);
  }

  // ---- B. the rule, row by row -------------------------------------------------------------------------------------
  const split = p.on;
  for (const x of p.now.filter(z => z.kind === 'bill')) {
    const id = x.id, list = W.by[id] || [], T = q.now.find(z => z.id === id)?.amount || 0;
    const first = list[0].date.slice(0, 7), A0 = availOf(d, m, id), r0 = rowOf(d, m, id);
    const credit = first > m ? availOf(rolled(d, m, first), first, id) - availOf(d, first, id) : 0;
    const want = first > m && A0 < 0 && credit === 0 ? Math.min(-A0, T) : 0;
    const tiles0 = tileParts(d, m, id);
    count('bill rows');
    if (first > m && A0 < 0) { count('bill rows: first bill in a later month, overspent this month');
      if (credit !== 0) { count('  ... of them with card overspending a roll moves (credit != 0): no cover'); if (tiles0.cash > 0) count('  ... ... of them with a cash part too (left uncovered)'); if (credit < 0) note('negative credit', `${tag} ${x.name} ${credit}`); }
      else { count('  ... of them covered (no roll)'); count(rollOn(d) ? '  ... ... rolling on (overspending is cash, or already past)' : '  ... ... rolling off'); if (tiles0.card > 0) { count('  ... ... cover while the tiles show a card part'); if (rollOn(d)) { count('  ... ... ... and rolling is on (the tile says the card part moves by itself?)'); (EX['cover of a card part with rolling on'] ||= []).length < 6 && EX['cover of a card part with rolling on'].push(`${tag} ${x.name}: Available ${$(A0)}, tile cash ${$(tiles0.cash)} card ${$(tiles0.card)}, cover ${$(want)}, rolled_through ${d.prefs.rolled_through}, when ${J(F.statusTiles(d, m).when)}`); } } } }
    if ((x.cover || 0) !== want) { bad('cover amount', `${tag} ${x.name}: app ${$(x.cover || 0)}, rule ${$(want)} (Available ${$(A0)}, asks ${$(T)}, credit ${$(credit)})`); continue; }
    if (want > 0) {
      count(want === -A0 ? 'cover: all of the overspending' : 'cover: part of the overspending (less is asked)');
      count(want === T ? 'cover: all of what is asked (nothing into a later month)' : 'cover: and the rest into later months');
      if (x.coverOf !== -A0) bad('coverOf is not the page\'s overspending', `${tag} ${x.name}`);
      if (sum(x.put, z => z.amount) !== T || x.put[0].month !== m || x.put[0].amount !== want || x.put.slice(1).some(z => !(z.month > m) || !(z.amount > 0))) bad('put', `${tag} ${x.name} ${J(x.put)}`);
      if (x.put.length > 2) count('cover: rest into two or more later months');
      if ((x.ahead || 0) !== T - want) bad('ahead with cover', `${tag} ${x.name}`);
      if (sum(x.months, z => z.amount) !== T) bad('months do not add up to the amount', `${tag} ${x.name}`);
      if (x.put.slice(1).some(z => !x.months.some(y => y.month === z.month))) bad('put names a month the lines do not', `${tag} ${x.name}`);
    } else if (x.put || x.coverOf) bad('cover fields without cover', `${tag} ${x.name}`);
    // ---- Fund this row alone ----
    const f = await fund(d, m, [x]);
    const delta = {}; for (const [c, mm, a] of f.writes) { if (c !== id) bad('fund wrote another category', tag); delta[mm] = (delta[mm] || 0) + a - assignedOf(d, mm, c); }
    if (f.labels.length !== 1) bad('not one batch', `${tag} ${f.labels.length}`);
    if (sum(Object.values(delta)) !== T) bad('fund: writes do not add up to the amount', `${tag} ${x.name} ${J(delta)} vs ${$(T)}`);
    const here = delta[m] || 0;
    if (first > m && here !== want) bad('fund: this month\'s write is not the cover', `${tag} ${x.name}: wrote ${$(here)} in ${m}, cover ${$(want)}`);
    for (const mm of Object.keys(delta)) if (mm !== m && !list.some(b => b.date.slice(0, 7) === mm)) bad('fund: write in a month with no bill', `${tag} ${x.name} ${mm}`);
    if (x.put && J(x.put.map(z => [z.month, z.amount])) !== J(Object.entries(delta).sort())) bad('fund: writes are not what put says', `${tag} ${x.name} ${J(delta)} ${J(x.put)}`);
    const A1 = availOf(f.after, m, id);
    if (A1 !== A0 + here) bad('fund: this month\'s Available did not rise by this month\'s write', `${tag} ${x.name}`);
    if (want > 0 && Math.max(0, -A1) !== -A0 - want) bad('fund: overspending not reduced by exactly the cover', `${tag} ${x.name}`);
    const rta0 = monthView(d, m).ready_to_assign, rta1 = monthView(f.after, m).ready_to_assign;
    if (rta0 - rta1 !== T) bad('fund: Ready to assign did not fall by the amount', `${tag} ${x.name}: ${$(rta0 - rta1)} vs ${$(T)}`);
    for (const r of rowsOf(d, m)) { if (r.id === id) continue; const y = rowOf(f.after, m, r.id); if (y.assigned !== r.assigned || y.available !== r.available || y.activity !== r.activity) bad('fund: another category moved', `${tag} ${r.name}`); }
    // the engine's verdict
    const ab = afterBills(f.after, m, id, list), vals = Object.values(ab), tight = Math.min(...vals);
    count('engine verdict after Fund (rows)');
    if (tight < 0) bad(`engine: a bill month is SHORT after Fund${want > 0 ? ' (cover row)' : credit ? ' (credit row)' : ''}`, `${tag} ${x.name}: ${J(ab)} wrote ${J(delta)}`);
    else if (tight !== 0) bad(`engine: more than needed was funded${want > 0 ? ' (cover row)' : credit ? ' (credit row)' : ''}`, `${tag} ${x.name}: ${J(ab)} wrote ${J(delta)}`);
    // a cent less in any write leaves a cent asked
    for (const [mm, c] of Object.entries(delta)) { const less = applied(d, Object.entries(delta).map(([k, v]) => [id, k, assignedOf(d, k, id) + v - (k === mm ? 1 : 0)])), y = P.payFunding(less, m, t).now.find(z => z.id === id); if ((y?.amount || 0) !== 1) bad('cent less', `${tag} ${x.name}: a cent less in ${mm} and it asks ${$(y?.amount || 0)}`); void c; }
    // the row is gone, the others as they were
    const p1 = P.payFunding(f.after, m, t);
    if (p1.now.some(z => z.id === id)) bad('fund: the row is still listed', `${tag} ${x.name} ${$(p1.now.find(z => z.id === id).amount)}`);
    if (p1.total !== p.total - T) bad('fund: total', tag);
    for (const y of p.now) if (y.id !== id && J(p1.now.find(z => z.id === y.id)) !== J(y)) bad('fund: another row changed', `${tag} ${y.name}`);
    // tiles
    const tiles1 = tileParts(f.after, m, id);
    if (tiles0.cash + tiles0.card - (tiles1.cash + tiles1.card) !== (first > m ? want : Math.min(here, Math.max(0, -A0))) || tiles1.cash > tiles0.cash || tiles1.card > tiles0.card) bad('tiles: cash + card did not fall by exactly the cover', `${tag} ${x.name}: cash ${$(tiles0.cash)} -> ${$(tiles1.cash)}, card ${$(tiles0.card)} -> ${$(tiles1.card)}, cover ${$(want)}`);
    if (want > 0 && tiles0.cash + tiles0.card !== -A0) note('tiles: cash + card is not the page\'s overspending before', `${tag} ${x.name}: ${$(tiles0.cash)} + ${$(tiles0.card)} vs ${$(-A0)}`);
    if (want > 0 && want === -A0 && (tiles1.cash || tiles1.card)) bad('tiles: still something to cover after a full cover', `${tag} ${x.name}`);
    // identities
    const need = goalNeed(r0, m), lat = goalNeed(rowOf(world(d, [[id, m, here]]), m, id), m), toT = need - lat;
    if (x.toTarget !== toT || x.beyond !== T - toT) bad('toTarget / beyond', `${tag} ${x.name}: app ${$(x.toTarget)} + ${$(x.beyond)}; engine ${$(toT)} + ${$(T - toT)} (need ${$(need)}, here ${$(here)})`);
    if (split) {
      const l = sum(p.later.filter(z => z.id === id), z => z.amount);
      if (l !== lat) bad('later is not what the target still asks once this month\'s part is assigned', `${tag} ${x.name}: ${$(l)} vs ${$(lat)}`);
      if (x.amount + l !== need + x.beyond) bad('identity now + later = need + beyond', `${tag} ${x.name}`);
      const l1 = sum(p1.later.filter(z => z.id === id), z => z.amount);
      if (l1 !== l) bad('funding now changed later', `${tag} ${x.name}: ${$(l)} -> ${$(l1)}`);
      if (p1.laterTotal !== p.laterTotal) bad('funding a row changed laterTotal', tag);
      if (J(p.byId[id]) !== J({ kind: 'bill', now: T, later: l, need, ...(x.ahead > 0 ? { ahead: x.ahead } : {}), ...(want > 0 ? { cover: want } : {}) })) bad('byId', `${tag} ${x.name}`);
    }
    const bp = P.payBeyondParts(x);
    if (bp.bill + bp.over + bp.neg !== x.beyond - (x.ahead || 0) || bp.bill < 0 || bp.over < 0 || bp.neg < 0) bad('beyond parts', `${tag} ${x.name}`);
    if (want > 0 && bp.bill !== 0) bad('beyond parts: a cover row\'s this-month beyond is not all overspending', `${tag} ${x.name} ${J(bp)}`);
    // ---- the cover flow and Before payday: is any dollar asked twice? ----
    if (first > m && A0 < 0) {
      // (i) the user covers the tile's cash part first (assigned in this month)
      if (tiles0.cash > 0) {
        const dd = world(d, [[id, m, tiles0.cash]]), y = P.payFunding(dd, m, t).now.find(z => z.id === id), T2 = y?.amount || 0;
        const kind = want > 0 ? 'cover row' : 'credit row';
        count(`cash covered first (${kind})`);
        if (T2 !== Math.max(0, T - tiles0.cash)) { count(`cash covered first (${kind}): Before payday does NOT fall by what was covered`); note(`cash first, ${kind}: asks ${T2 > Math.max(0, T - tiles0.cash) ? 'more' : 'less'} than the rest`, `${tag} ${x.name}: asked ${$(T)}, cash ${$(tiles0.cash)} covered, then asks ${$(T2)} (credit ${$(credit)})`); }
        if (y) { const f2 = await fund(dd, m, [y]), ab2 = Object.values(afterBills(f2.after, m, id, list)), t2 = Math.min(...ab2); if (t2 !== 0) bad(`cash first then Fund: bill month ${t2 < 0 ? 'SHORT' : 'over'} (${kind})`, `${tag} ${x.name}: ${t2}`); }
      }
      // (ii) Before payday first, then the user covers the cash the tile still shows
      if (tiles1.cash > 0) {
        const dd = world(f.after, [[id, m, tiles1.cash]]), ab2 = Object.values(afterBills(dd, m, id, list)), t2 = Math.min(...ab2);
        const kind = want > 0 ? 'cover row' : 'credit row';
        count(`Fund first, cash still shown after (${kind})`);
        if (want > 0 && want === -A0) bad('cash still shown after a full cover', `${tag} ${x.name}`);
        // dollars paid twice: what the bill month then holds beyond its bills, as far as Fund paid for it
        const twice = Math.min(t2, tiles1.cash, T);
        if (kind === 'credit row') { count(twice > 0 ? '  Fund first then cover the cash (credit row): dollars asked TWICE' : '  Fund first then cover the cash (credit row): nothing twice'); if (twice > 0) { count('    cents asked twice (credit rows)', twice); (EX['asked twice (credit row)'] ||= []).length < 4 && EX['asked twice (credit row)'].push(`${tag} ${x.name}: Fund ${$(T)} (all into ${Object.keys(delta)}), tile still says cash to cover ${$(tiles1.cash)}; covering it leaves ${$(t2)} more than the bills need`); } }
        else if (twice > 0 && want === T) count('  Fund first then cover the rest of the cash (cover row, part): the bill month then holds more (it was carrying the overspending; not asked twice)');
        else if (twice > 0) bad('cover row: dollars asked twice', `${tag} ${x.name}: ${$(twice)}`);
      }
      // (iii) the deviation: would covering the cash part first be exact while a roll moves the card part?
      if (credit !== 0 && tiles0.cash > 0) {
        const cv = Math.min(tiles0.cash, T), dd = world(d, [[id, m, cv]]), y = P.payFunding(dd, m, t).now.find(z => z.id === id), T2 = y?.amount || 0;
        count(cv + T2 === T ? '  alt rule (cover the cash part, card part left to the roll): same total' : '  alt rule: total would CHANGE');
        if (cv + T2 !== T) (EX['alt rule changes the total'] ||= []).length < 4 && EX['alt rule changes the total'].push(`${tag} ${x.name}: asks ${$(T)}; cover cash ${$(cv)} then asks ${$(T2)} (credit ${$(credit)}, card part ${$(tiles0.card)})`);
        else { const now2 = y ? (await fund(dd, m, [y])).after : dd, t2 = Math.min(...Object.values(afterBills(now2, m, id, list))); count(t2 === 0 ? '  alt rule: and exact after the real roll' : t2 < 0 ? '  alt rule: SHORT after the real roll' : '  alt rule: over after the real roll'); }
      }
    }
  }
  // ---- C. Fund all, and the page's identities ---------------------------------------------------------------------
  if (p.total > 0) {
    const f = await fund(d, m, p.now), byM = {};
    for (const [c, mm, a] of f.writes) byM[mm] = (byM[mm] || 0) + a - assignedOf(d, mm, c);
    if (sum(Object.values(byM)) !== p.total || f.labels.length !== 1) bad('fund all: total or batches', tag);
    const later = Object.fromEntries(Object.entries(byM).filter(([mm]) => mm !== m));
    if (J(Object.entries(later).sort()) !== J(Object.entries(p.aheadBy).sort()) || sum(Object.values(later)) !== p.ahead) bad('fund all: aheadBy / ahead are not what is written in later months', `${tag} ${J(later)} ${J(p.aheadBy)} ${p.ahead}`);
    if (monthView(d, m).ready_to_assign - monthView(f.after, m).ready_to_assign !== p.total) bad('fund all: Ready to assign', tag);
    const p1 = P.payFunding(f.after, m, t);
    if (p1.total !== 0 || p1.state !== 'ok') bad('fund all: not quiet', tag);
    if (split && p1.laterTotal !== p.laterTotal) bad('fund all: later moved', tag);
    // the label
    const want = `Funded ${$(p.total)} before payday` + (!p.ahead ? '' : Object.keys(byM).length === 1 ? ` in ${mname(Object.keys(byM)[0])}` : ` (${Object.keys(byM).sort().map(k => `${$(byM[k])} in ${mname(k)}`).join(', ')})`);
    if (f.labels[0] !== want) bad('fund all: History label', `${tag} "${f.labels[0]}" vs "${want}"`);
    for (const [id, l] of Object.entries(W.by)) { const tight = Math.min(...Object.values(afterBills(f.after, m, id, l))); if (tight < 0) bad('fund all: a bill month is short', `${tag} ${id}`); }
    // not enough money: the cover part first, then the earliest month
    for (const frac of [0.3, 0.7]) {
      const wantG = Math.floor(p.total * frac); if (!(wantG > 0)) continue;
      const poor = withRta(d, m, wantG), pp = P.payFunding(poor, m, t), fp = await fund(poor, m, pp.now); let free = wantG;
      for (const x of pp.now) { const g = Math.min(x.amount, free); free -= g; const wr = {}; for (const [c, mm, a] of fp.writes) if (c === x.id) wr[mm] = a - assignedOf(poor, mm, c);
        const order = x.put ? x.put.map(z => [z.month, z.amount]) : x.months ? x.months.map(z => [z.month, z.amount]) : [[m, x.amount]]; let g2 = g; const exp = {}; for (const [mm, c] of order) { const u = Math.min(c, g2); g2 -= u; if (u > 0) exp[mm] = u; }
        if (J(Object.entries(wr).sort()) !== J(Object.entries(exp).sort())) bad('partial: writes', `${tag} ${x.name} ${J(wr)} ${J(exp)}`);
        const y = P.payFunding(fp.after, m, t).now.find(z => z.id === x.id);
        if ((y?.amount || 0) !== x.amount - g) bad('partial: what is left is not what is still asked', `${tag} ${x.name}`);
        if (x.cover > 0 && g > 0 && g < x.amount) { count('partial fund of a cover row'); const wantC = Math.max(0, x.cover - g); if ((y?.cover || 0) !== wantC) bad('partial: remaining cover', `${tag} ${x.name}: ${$(y?.cover || 0)} vs ${$(wantC)}`); if (y?.cover > 0 && y.coverOf !== x.coverOf - g) bad('partial: remaining coverOf', `${tag} ${x.name}`); }
      }
    }
  }
  if (split) {
    if (p.total + p.laterTotal !== p.monthNeed + p.beyond) bad('identity total + laterTotal = monthNeed + beyond', `${tag}`);
    if (p.beyond !== sum(p.now, x => x.beyond) || p.ahead !== sum(p.now, x => x.ahead || 0)) bad('sums', tag);
    for (const r of rows) { const x = p.now.find(z => z.id === r.id), l = sum(p.later.filter(z => z.id === r.id), z => z.amount); if ((x?.amount || 0) + l !== goalNeed(r, m) + (x?.beyond || 0)) bad('identity per category', `${tag} ${r.name}`); }
  }
  void forced; void lastOf; void addMonth; void plus; void PD;
}

const T0 = Date.now();
for (let seed = FIRST; seed < FIRST + SEEDS; seed++) {
  for (const [kind, g] of [['plain', generate(seed, { noBorrow: true })], ['forced', overspend(generate(seed, { noBorrow: true }), seed)]]) {
    KIND = kind; try { await run(g, `seed ${seed} ${kind} ${g.t}:`, kind === 'forced'); } catch (e) { bad('CRASH', `seed ${seed} ${kind}: ${String(e?.stack || e).slice(0, 500)}`); }
  }
}
console.log(`seeds ${FIRST}..${FIRST + SEEDS - 1}, ${((Date.now() - T0) / 1000).toFixed(1)}s`);
for (const k of Object.keys(C).sort()) console.log(String(C[k]).padStart(9), k);
for (const [k, l] of Object.entries(EX)) { console.log('--- ' + k); for (const x of l) console.log('   ' + x); }
console.log(hard ? `HARD FAILURES: ${hard}` : 'no hard failure');
process.exit(hard ? 1 : 0);
