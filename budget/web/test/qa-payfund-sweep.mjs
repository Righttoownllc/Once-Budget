// QA helper (not a test; run by hand): the engine sweep for payfund-fix, new tree against v1.75.10.
//   SEEDS=3000 node --no-warnings test/qa-payfund-sweep.mjs
// Against v1.75.11 (QA_PAYFUND_REF=4add68a) since take-back by purchase date: section B (which card shows the money,
// card by card against the baseline) then holds only where nothing is taken back, and is skipped where something is.
// A: totals identical. B: per-card differences classified. C: Fund amounts. Prints counts and the first examples.
import { B, F, B0, F0, noBase, M, P1, P2, N, N2, T0, gen, situation, fundWith, takeBack, paidTo, addPay, payRow, rta, sumAsg, setAsg, lastDay } from './qa-payfund-lib.mjs';
if (noBase) { console.log(noBase); process.exit(2); }
const SEEDS = +(process.env.SEEDS || 1000), FROM = +(process.env.FROM || 1);
const ex = {}, cnt = {};
const inc = (k, n = 1) => { cnt[k] = (cnt[k] || 0) + n; };
const note = (k, msg) => { inc(k); (ex[k] ||= []).length < 4 && ex[k].push(msg); };

const ALLM = [P2, P1, M, N, N2];
// Everything anyone sees that is a total (or a per-card figure the share-out can't move).
function totals(Bx, Fx, d) {
  const out = [];
  for (const m of ALLM) {
    const v = Bx.monthView(d, m);
    out.push(m, v.ready_to_assign, v.rta_raw, v.cash ?? 0, v.assigned_future ?? 0, v.held_for_next ?? 0, v.borrowed_from_next ?? 0);
    for (const g of v.groups) for (const r of g.rows) out.push(r.assigned, r.activity, r.available, r.paid_down || 0);
    const c = Bx.coverageAll(d, m);
    let rdy = 0, unc = 0, rolled = 0, from = 0, back = 0;
    for (const k of Object.keys(c).sort()) {
      rdy += c[k].ready; unc += c[k].uncovered; rolled += c[k].rolled; from += c[k].fromPayoff || 0; back += c[k].back || 0;
      // Per card only what the placing of the take-back cannot move (its share of it, `back`, goes by purchase date: qa-tbd-sweep.mjs).
      out.push(k, c[k].debt, c[k].uncategorized, c[k].overspent, c[k].fromPayoff || 0, c[k].ready + c[k].uncovered);   // (fromPayoff per card: the same as v1.75.11's, not v1.75.10's)
    }
    out.push('S', rdy, unc, rolled, from, back);
    const h = Bx.payoffHeld(d, m); out.push(h.paidDown, h.takenBack);
    for (const k of Object.keys(h.byCard || {}).sort()) out.push(h.byCard[k].held || 0, h.byCard[k].uncat || 0);
  }
  if (d.prefs.payoff_category_id) {
    for (const m of [P1, M, N]) { const s = Fx.payoffSetAside(d, m), t = Fx.payoffTakeable(d, m, M); out.push('T', s.total, s.funded, s.spare, s.inPayoff, t.total, t.here, t.earlier, t.at || '-'); }
    const mm = Fx.payoffMatched(d, M);
    out.push(Fx.payoffAbsorb(d, M), mm.assigned, mm.matched, mm.counts, Fx.payoffBorrowed(d, M));
  }
  const T = Fx.statusTiles(d, M);
  out.push('ST', T.cash ?? 0, T.card ?? 0, T.payoffDebt ? T.payoffDebt.amount : 0);
  return out.join(',');
}
const perCard = (Bx, d, m) => { const c = Bx.coverageAll(d, m); return Object.keys(c).sort().map(k => `${k}:${c[k].ready}/${c[k].uncovered}/${c[k].rolled}/${c[k].fromPayoff || 0}`).join(' '); };
const fmt = B.fmt;

let budgets = 0, comparisons = 0;
const stepSeen = {};
const t0 = Date.now();
for (let seed = FROM; seed < FROM + SEEDS; seed++) {
  let g;
  try { g = gen(seed); } catch (e) { note('gen threw', `seed ${seed}: ${e.message}`); continue; }
  const { d, info } = g;
  budgets++;
  for (const s of info.steps) stepSeen[s] = (stepSeen[s] || 0) + 1;
  inc(`gen: ${info.nc} cards`); inc('gen: ' + info.strategy); if (info.excl.length) inc('gen: a card left out of the plan'); if (info.offBudget) inc('gen: off-budget card'); if (info.closed) inc('gen: closed card'); inc('gen: rolls ' + info.rollMode);
  const say = (k, m) => note(k, `seed ${seed}: ${m}`);
  try {
    // ---------------- A. totals ----------------
    const states = [['as generated', d]];
    if (info.hasPayoff) {
      const row = payRow(d);
      if (row && row.available < 0) { const x = Math.ceil(-row.available / 3); const a = fundWith(F, d, x), a0 = fundWith(F0, d, x); if (sumAsg(a, 'pay', M) !== sumAsg(a0, 'pay', M)) say('A: a Fund writes a different assignment', `fund ${x}: ${sumAsg(a, 'pay', M)} vs ${sumAsg(a0, 'pay', M)}`); states.push(['after funding a third', a]); }
      const here = F.payoffTakeable(d, M, M).here, here0 = F0.payoffTakeable(d, M, M).here;
      if (here !== here0) say('A: takeable differs', `${here} vs ${here0}`);
      if (here > 1) { const x = Math.ceil(here / 2); const a = takeBack(F, d, x), a0 = takeBack(F0, d, x); if (sumAsg(a.d, 'pay', M) !== sumAsg(a0.d, 'pay', M) || a.took !== a0.took) say('A: a take-back writes a different assignment', `take ${x}`); states.push(['after taking half back', a.d]); }
    }
    for (const [what, x] of states) {
      comparisons++;
      const a = totals(B, F, x), b = totals(B0, F0, x);
      inc('A: figures compared', a.split(',').length);
      if (a !== b) { const aa = a.split(','), bb = b.split(','); const i = aa.findIndex((v, j) => v !== bb[j]); say('A: A TOTAL DIFFERS', `${what}: field ${i} ${aa[i]} vs ${bb[i]} (${aa.slice(Math.max(0, i - 3), i + 2).join(',')})`); }
    }
    // ---------------- B. per-card differences ----------------
    const plan = B.debtList(d), planById = Object.fromEntries(plan.map(p => [p.id, p]));
    for (const m of [P1, M, N]) {
      if (B.payoffHeld(d, m).takenBack) { inc('B: month pages with money taken back (split by purchase date: not compared card by card)'); continue; }
      const a = perCard(B, d, m), b = perCard(B0, d, m);
      inc('B: month pages compared');
      const anyPaid = info.budgetCards.some(id => paidTo(d, id, m) > 0);
      if (a === b) { if (anyPaid) inc(`B: same split with a payment in the month (${m === M ? 'this month' : m === N ? 'next month' : 'last month'})`); continue; }
      inc(`B: split differs, ${m === M ? 'this month' : m === N ? "next month's page" : "last month's page"}`);
      if (m === M) inc('B: budgets whose split differs this month');
      if (!info.byPlan) say('B: BAD differs in your own card order', m);
      if (!anyPaid) say('B: BAD differs with no payment dated in that month', `${m}: ${a} | was ${b}`);
      const c1 = B.coverageAll(d, m), c0 = B0.coverageAll(d, m);
      for (const id of Object.keys(c1)) {
        const p = planById[id], paid = paidTo(d, id, m), min = p ? p.min : 0;
        const kind = !p ? 'no plan entry' : p.excluded ? 'left out of plan' : paid >= min ? 'paid its minimum' : paid > 0 ? 'part-paid' : 'nothing paid';
        if (c1[id].ready < c0[id].ready) {
          inc(`B: card shows LESS than baseline: ${kind}`);
          if (kind === 'nothing paid' || kind === 'left out of plan' || kind === 'no plan entry') say('B: BAD a card with nothing paid shows less', `${m} ${id}: ${c1[id].ready} was ${c0[id].ready}; ${a} | was ${b}`);
          if (kind === 'part-paid' && (c1[id].fromPayoff || 0) < Math.min(min - paid, (c1[id].fromPayoff || 0) + c1[id].rolled - (c1[id].back || 0)) && (c0[id].fromPayoff || 0) >= min - paid) say('B: BAD a part-paid card lost its remaining minimum', `${m} ${id}`);
        } else if (c1[id].ready > c0[id].ready) inc(`B: card shows MORE than baseline: ${kind}`);
      }
    }
    // The rule itself, stated apart from the code, on this month's page: while some card's minimum still to pay
    // waits for money it could take, no card holds more of Card payoff's money than ITS minimum still to pay.
    if (info.byPlan && info.hasPayoff) for (const [Bx, tag] of [[B, 'new'], [B0, 'baseline']]) {
      const c = Bx.coverageAll(d, M);
      const left = p => (p.excluded ? 0 : Math.max(0, p.min - paidTo(d, p.id)));
      const waiting = plan.filter(p => c[p.id] && info.budgetCards.includes(p.id) && (c[p.id].fromPayoff || 0) < left(p) && c[p.id].rolled - (c[p.id].back || 0) > 0);
      if (!waiting.length) continue;
      const hog = plan.filter(p => c[p.id] && (c[p.id].fromPayoff || 0) > left(p));
      if (hog.length) { if (tag === 'new') say('B: BAD new parks money on a card beyond its unpaid minimum while another waits', `${hog.map(p => p.id + ' holds ' + c[p.id].fromPayoff + ' left ' + left(p)).join(', ')}; waiting ${waiting.map(p => p.id).join()}`); else inc('B: baseline parks money on a paid card while another card\'s minimum waits (budgets)'); }
    }
    // Who is listed as short (against the baseline: where nothing is taken back).
    const tbNow = B.payoffHeld(d, M).takenBack;
    if (info.hasPayoff && !tbNow) {
      const P = F.paymentsToFund(d, M, T0), Q = F0.paymentsToFund(d, M, T0);
      const sA = P.lines.reduce((s, l) => s + l.short, 0), sB = Q.lines.reduce((s, l) => s + l.short, 0);
      if (sA < sB) inc('B: total "short" smaller than baseline'); else if (sA > sB) inc('B: total "short" larger than baseline'); else inc('B: total "short" as baseline');
      for (const l of P.lines) { const o = Q.lines.find(z => z.id === l.id); if (!o) { inc('B: card listed short now, not on baseline'); if (!(paidTo(d, l.id) > 0)) say('B: BAD a card with nothing paid became short', `${l.id} short ${l.short}`); } else if (l.short > o.short) { inc('B: card more short than on baseline'); if (!(paidTo(d, l.id) > 0)) say('B: BAD an unpaid card is more short', `${l.id} ${l.short} was ${o.short}`); } }
    }
    // Pay each card exactly what it shows: does another card's Ready to pay drop?
    if (!tbNow) for (const id of info.budgetCards) {
      const drops = {};
      for (const [Bx, tag] of [[B, 'new'], [B0, 'base']]) {
        const c = Bx.coverageAll(d, M);
        if (!(c[id]?.ready > 0)) continue;
        const after = Bx.coverageAll(addPay(d, id, c[id].ready, T0), M);
        let drop = 0; for (const o of Object.keys(c)) if (o !== id) drop += Math.max(0, c[o].ready - after[o].ready);
        drops[tag] = drop; drops[tag + 'After'] = after; drops[tag + 'Before'] = c;
        inc(`B3: pay a card what it shows (${tag}): ${drop > 0 ? 'another card drops' : 'no other card drops'}`);
      }
      if (drops.new > 0 && !(drops.base >= drops.new)) {
        // How much of other cards' minimums is already paid this month (no longer reserved for them now).
        const paidMins = plan.filter(p => p.id !== id && !p.excluded).reduce((s, p) => s + Math.min(p.min, paidTo(d, p.id)), 0);
        const extra = drops.new - (drops.base || 0);
        const lower = Object.keys(drops.newAfter).filter(o => o !== id && drops.baseAfter && drops.newAfter[o].ready < drops.baseAfter[o].ready);
        const unexplained = lower.filter(o => !(drops.baseAfter[o].ready - drops.newAfter[o].ready <= Math.min(planById[o]?.min || 0, paidTo(d, o))));
        if (unexplained.length) say('B3: BAD another card ends lower than on baseline by more than the minimum it has already paid', `pay ${id}: ${unexplained.map(o => o + ' ' + drops.newAfter[o].ready + ' vs ' + drops.baseAfter[o].ready + ' paid ' + paidTo(d, o) + ' min ' + planById[o]?.min).join(', ')}`);
        else if (lower.length) inc('B3: (larger drop) another card ends lower than on baseline, by no more than the part of ITS minimum it has paid this month');
        else inc('B3: (larger drop) every other card ends no lower than it ends on baseline: it started higher');
        if (!(drops.base > 0)) say('B3: paying what it shows drops another card, and on baseline none dropped', `pay ${id}: others drop ${drops.new}; other cards' minimums already paid ${paidMins}`);
        else if (extra <= paidMins) note('B3: drops another card more than baseline, by no more than the other cards\' minimums already paid', `seed ${seed}: pay ${id}: others drop ${drops.new}, baseline ${drops.base}`);
        else say('B3: drops another card more than baseline, by MORE than minimums already paid', `pay ${id}: others drop ${drops.new}, baseline ${drops.base}, paid minimums ${paidMins}`);
      }
      if (drops.base > 0 && !(drops.new > 0)) inc('B3: baseline dropped another card, new does not');
    }
    // ---------------- C. Fund amounts ----------------
    if (info.hasPayoff) {
      const P = F.paymentsToFund(d, M, T0), Q = F0.paymentsToFund(d, M, T0);
      const c0 = B.coverageAll(d, M), deficit = Math.max(0, -(payRow(d)?.available || 0));
      const most = deficit ? B.coverageAll(fundWith(F, d, deficit), M) : c0;
      const left = p => (p.excluded ? 0 : Math.max(0, p.min - paidTo(d, p.id)));
      const short = x => Object.fromEntries(F.paymentsToFund(x, M, T0).lines.map(l => [l.id, l.short]));
      for (const l of P.lines) {
        inc('C: rows listed');
        const best = Math.min(l.target, Math.max(l.ready, most[l.id].ready));
        if ((l.fund > 0) !== (best > l.ready)) say('C: BAD Fund offered and useless, or missing where it would help', `${l.id} fund ${l.fund} best ${best} ready ${l.ready}`);
        const o = Q.lines.find(z => z.id === l.id);
        if (!l.fund) { inc('C: rows with no Fund button (funding cannot help)'); continue; }
        inc('C: rows with a Fund button');
        const a = fundWith(F, d, l.fund), c1 = B.coverageAll(a, M);
        if (rta(d) - rta(a) !== l.fund) say('C: BAD Fund costs Ready to assign another amount', `${l.id} ${l.fund} costs ${rta(d) - rta(a)}`);
        if (c1[l.id].ready < best) say('C: BAD Fund leaves the card short', `${l.id} fund ${l.fund}: ready ${c1[l.id].ready}, wanted ${best}`);
        if ((short(a)[l.id] || 0) !== l.left) say('C: BAD short after Fund differs from what the row said', `${l.id}: ${short(a)[l.id] || 0} vs ${l.left}`);
        if (F.paymentsToFund(a, M, T0).lines.some(z => z.id === l.id && z.fund > 0)) say('C: BAD still offers a Fund after its Fund', l.id);
        if (l.fund > 1 && B.coverageAll(fundWith(F, d, l.fund - 1), M)[l.id].ready >= best) say('C: BAD a cent less is enough', `${l.id} ${l.fund}`);
        // No amount includes a minimum already met: after the Fund, no OTHER card holds more of Card payoff's
        // money than before unless within its own minimum still to pay (plan order, a card in the plan).
        if (info.byPlan && !l.planOut) for (const p of plan) {
          if (p.id === l.id || !c1[p.id]) continue;
          const f1 = c1[p.id].fromPayoff || 0, f0 = c0[p.id].fromPayoff || 0;
          if (f1 > f0 && f1 > left(p)) say('C: BAD a Fund amount gives another card more than its unpaid minimum', `${l.id} fund ${l.fund}: ${p.id} ${f0} -> ${f1}, left ${left(p)}, paid ${paidTo(d, p.id)}`);
        }
        if (tbNow) { inc('C: rows with money taken back (Fund amount not compared with the baseline)'); continue; }
        if (!o || !(o.fund > 0)) { inc('C: vs baseline: row has a Fund only now'); continue; }
        if (l.fund < o.fund) inc('C: vs baseline: Fund amount FELL'); else if (l.fund > o.fund) { say('C: vs baseline: Fund amount ROSE', `${l.id}: ${l.fund} was ${o.fund}; short ${l.short} was ${o.short}; paid ${paidTo(d, l.id)}`); } else inc('C: vs baseline: Fund amount unchanged');
        // The baseline's amount, on the baseline: did it include a met minimum?
      }
      if (!tbNow) for (const o of Q.lines) if (o.fund > 0 && !P.lines.some(l => l.id === o.id && l.fund > 0)) { const l = P.lines.find(z => z.id === o.id); if (!l) inc('C: vs baseline: row had a Fund on baseline, card is not short now (not listed)'); else say('C: vs baseline: row had a Fund on baseline, is listed now WITHOUT one', `${o.id}: was fund ${o.fund} short ${o.short}; now short ${l.short} left ${l.left}`); }
      // Baseline's own amounts against the same rule (to show the rule bites).
      if (info.byPlan) { const b0 = B0.coverageAll(d, M); for (const l of Q.lines) { if (!(l.fund > 0) || planById[l.id]?.excluded) continue; const b1 = B0.coverageAll(fundWith(F0, d, l.fund), M); if (plan.some(p => p.id !== l.id && b1[p.id] && (b1[p.id].fromPayoff || 0) > (b0[p.id].fromPayoff || 0) && b1[p.id].fromPayoff > left(p))) inc('C: baseline rows whose Fund amount carried a minimum already met'); } }
      if (P.fundAll > 0) {
        inc('C: Fund all offered');
        const a = fundWith(F, d, P.fundAll), after = F.paymentsToFund(a, M, T0);
        if (rta(d) - rta(a) !== P.fundAll) say('C: BAD Fund all costs another amount', `${P.fundAll}`);
        if (after.fundAll !== 0 || after.lines.some(l => l.fund > 0)) say('C: BAD something still fundable after Fund all', `${P.fundAll}: ${after.fundAll}`);
        for (const l of P.lines) if ((short(a)[l.id] || 0) !== l.left) say('C: BAD after Fund all a row is short other than it said', `${l.id}`);
        if (P.fundAll > 1 && !F.paymentsToFund(fundWith(F, d, P.fundAll - 1), M, T0).lines.some(l => l.fund > 0)) say('C: BAD a cent less than Fund all is enough', `${P.fundAll}`);
        if (P.fundAll < Math.max(...P.lines.map(l => l.fund))) say('C: BAD Fund all below a row', '');
        if (P.fundAll > deficit) say("C: BAD Fund all over the category's debt", '');
        if (tbNow) inc('C: Fund all with money taken back (not compared with the baseline)'); else if (Q.fundAll > 0) { if (P.fundAll < Q.fundAll) inc('C: vs baseline: Fund all FELL'); else if (P.fundAll > Q.fundAll) say('C: vs baseline: Fund all ROSE', `${P.fundAll} was ${Q.fundAll}`); else inc('C: vs baseline: Fund all unchanged'); } else inc('C: vs baseline: Fund all only now');
      } else if (Q.fundAll > 0 && !tbNow) inc('C: vs baseline: Fund all only on baseline');
      // Said and happened: the Fund sheet's sentence against what the write does.
      const names = Object.fromEntries(d.accounts.map(a => [a.name, a.id]));
      const sheets = P.lines.filter(l => l.fund > 0).map(l => [l.fund, [l.name], l.refill.cards + l.refill.other]);
      if (P.lines.filter(l => l.fund > 0).length > 1) sheets.push([P.fundAll, P.lines.filter(l => l.fund > 0).map(l => l.name), P.refill]);
      const tb0 = B.payoffHeld(d, M).takenBack;
      for (const [x, who, refill] of sheets) {
        inc('C: Fund sheets read');
        const noteText = F.fundNote(d, M, x, who, refill), a = fundWith(F, d, x), c1 = B.coverageAll(a, M), tb1 = B.payoffHeld(a, M).takenBack;
        const said = {};
        for (const m of noteText.matchAll(/([A-Z][A-Za-z ]+?)'s (?:Ready to pay (?:rises|drops) )?to (\$[\d,]+\.\d\d)/g)) said[names[m[1].trim()]] = Math.round(parseFloat(m[2].replace(/[$,]/g, '')) * 100);
        for (const id of Object.keys(c1)) {
          const changed = c1[id].ready !== c0[id].ready;
          if (changed && said[id] !== c1[id].ready) say('C: BAD Fund sheet says another figure for a card', `fund ${x}: ${id} said ${said[id]} is ${c1[id].ready}: "${noteText}"`);
          if (!changed && id in said) say('C: BAD Fund sheet names a card that does not change', `${id}`);
        }
        const rm = noteText.match(/(\$[\d,]+\.\d\d) of the amount puts back money you took back to Ready to assign(?:(: it is part of the cards?'s? figures? that follows?, not on top of (?:it|them)\.)|: (\$[\d,]+\.\d\d) of it is in the cards?'s? figures? that follows?, the rest shows on no card\.| and shows on no card\.)/);
        if (rm) { inc('C: Fund sheets that name taken-back money'); const v = Math.round(parseFloat(rm[1].replace(/[$,]/g, '')) * 100); if (v !== tb0 - tb1) say('C: Fund sheet refill figure is not what this Fund refills', `fund ${x}: says ${v}, taken back falls ${tb0 - tb1}`); }
        else if (tb0 - tb1 > 0) inc('C: Fund sheets silent about taken-back money they refill (all of it on the cards named)');
      }
    }
  } catch (e) { say('THREW', String(e.stack).split('\n').slice(0, 3).join(' | ')); }
}
console.log(`budgets ${budgets}, state comparisons ${comparisons}, ${((Date.now() - t0) / 1000).toFixed(1)} s`);
console.log('steps generated: ' + Object.entries(stepSeen).sort().map(([k, v]) => `${k} ${v}`).join(', '));
for (const k of Object.keys(cnt).sort()) console.log(`${String(cnt[k]).padStart(9)}  ${k}`);
for (const k of Object.keys(ex).sort()) { console.log('--- ' + k); for (const m of ex[k]) console.log('   ' + m.slice(0, 600)); }

// The worked example, both orders, as a sanity line.
for (const [tag, plan] of [['snowball', {}], ['avalanche', { 'debt:strategy': 'avalanche', 'debt:visa': JSON.stringify({ apr: 29 }) }]]) {
  const at = situation(plan), d = at[5];
  const P = F.paymentsToFund(d, M, T0), Q = F0.paymentsToFund(d, M, T0);
  console.log(`example ${tag}: fund all ${fmt(P.fundAll)} (baseline ${fmt(Q.fundAll)}); rows ${P.lines.map(l => `${l.name} short ${fmt(l.short)} fund ${fmt(l.fund)}`).join('; ')}; totals same: ${totals(B, F, d) === totals(B0, F0, d)}`);
}
