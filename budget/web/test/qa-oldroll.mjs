// QA helper (not a test): the month-end roll as v1.75.4 and earlier made it, for tests about rolls ALREADY RECORDED
// by those versions (history that later versions must keep reading as it was). It rolled a category's whole card part
// as its ledger has it (overspendByAccount), also the part a payment had already paid by month end, and recorded the
// split history gives (deriveRollSplit). Since then a roll leaves the paid part in its category as cash overspending
// (overspendSplit, rollMoves in features.js) and records the cards that still owe what moved, so planRoll can no longer
// produce such a record. planRollOld(B, F) returns a planRoll(data, from, through, payoffId) with the old rule; its
// plans go through F.applyRoll like any other. withOldRoll(B, F): F with that planRoll, for the generators.
export function planRollOld(B, F) {
  const obj = v => { try { const o = JSON.parse(v); return o && typeof o === 'object' && !Array.isArray(o) ? o : null; } catch { return null; } };
  const rollMoves = (data, month, payoffId) => {
    const moves = [];
    for (const g of B.monthView(data, month).groups) for (const r of g.rows) {
      if (r.id === payoffId || r.id === B.HOLD || r.available >= 0) continue;
      const { card: amount, byCard } = B.overspendByAccount(data, month, r.id, r.available);
      if (amount > 0) moves.push({ id: r.id, name: r.name, amount, assigned: r.assigned, byCard });
    }
    return moves;
  };
  return (data, from, through, payoffId) => {
    const d = { ...data };
    const plan = [];
    for (let m = from; m && m <= through; m = B.addMonths(m, 1)) {
      const moves = rollMoves(d, m, payoffId);
      if (!moves.length) continue;
      const total = moves.reduce((s, x) => s + x.amount, 0);
      const pay = B.monthView(d, m).groups.flatMap(g => g.rows).find(r => r.id === payoffId);
      plan.push({ month: m, moves, total, payoffAssigned: (pay?.assigned || 0) - total });
      d.months = [...d.months, ...moves.map(x => ({ category_id: x.id, month: m, assigned: x.amount, deleted: 0 })), { category_id: payoffId, month: m, assigned: -total, deleted: 0 }];
      const had = obj(d.prefs?.[F.rollKey(m)]) || {};
      d.prefs = { ...d.prefs, [F.rollKey(m)]: F.mergeRolled(d.prefs?.[F.rollKey(m)], moves) };
      const split = B.deriveRollSplit(d, B.ym(), { [m]: Object.fromEntries(moves.map(x => [x.id, had[x.id] ? had[x.id] + x.amount : x.amount])) })[m];
      for (const x of moves) { x.splitAll = split[x.id] || {}; x.split = had[x.id] ? x.byCard : x.splitAll; x.splitOf = had[x.id] ? had[x.id] + x.amount : x.amount; }
      const by = F.mergeRolledBy(d.prefs?.[B.rollByKey(m)], moves, had);
      const prefs = { ...d.prefs };
      if (by) prefs[B.rollByKey(m)] = by; else delete prefs[B.rollByKey(m)];
      d.prefs = prefs;
    }
    return { plan, after: d };
  };
}
export const withOldRoll = (B, F) => ({ ...F, planRoll: planRollOld(B, F) });
