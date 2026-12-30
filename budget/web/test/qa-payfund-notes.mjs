// QA (independent tester), fix pass of the payday next-month rule: the words of the "Not listed: ..." note (D3)
// and the Needs view's "Assigning it in <Month> instead would cover that bill too ..." sentence (D5), judged
// with the budget engine over generated budgets (generator and oracle: test/qa-payfund-oracle.mjs).
//   node --no-warnings test/qa-payfund-notes.mjs [seeds=3000] [first=1]
// D3: no figure is called "overspent" unless it is the overspending the page shows for that category; a note
//     whose amount is more than its waiting bills' total says why, and every figure it states is recomputed
//     (the bills from the schedule, a month's Available from monthView on the budget with the month-end rolls
//     run that will have run by then) and the stated parts add up to the amount.
// D5: wherever the sentence is shown (later row with `covers`), the amount named is assigned in this month
//     and the Before payday list is asked again: the category's row must be gone, and the engine must agree
//     that its window bills are covered in their own months (truthAsk all $0.00).
// Fictional data only. Not part of `node --test`. Exit code 1 when a check fails.
process.env.QA_LIB = '1';
const { generate, oracle, truthAsk, world, rolled, availOf, mname, P, B } = await import('./qa-payfund-oracle.mjs');
const SEEDS = Number(process.argv[2] || 3000), FIRST = Number(process.argv[3] || 1);
const $ = c => B.fmt(c);
const C = {}, EX = {}; let failed = 0;
const count = (k, n = 1) => { C[k] = (C[k] || 0) + n; };
const bad = (k, msg) => { failed++; count('FAIL ' + k); (EX[k] ||= []).length < 4 && EX[k].push(msg); };
const info = (k, msg) => { count('note ' + k); (EX['(note) ' + k] ||= []).length < 3 && EX['(note) ' + k].push(msg); };
const sum = (l, f = x => x) => l.reduce((a, x) => a + f(x), 0);
const cents = s => Math.round(Number(s.replace(/[$,]/g, '')) * 100);
const M = '(\\$[\\d,]+\\.\\d\\d)';
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

for (let seed = FIRST; seed < FIRST + SEEDS; seed++) {
  const { d, t, m, info: gi } = generate(seed);
  if (gi.lag) continue;
  const p = P.payFunding(d, m, t), o = oracle(d, m, t), tag = `seed ${seed} ${t}`;
  count('budgets');
  // ---- D3 ------------------------------------------------------------------------------------------------
  if (p.payday && o.payday2) for (const w of p.waits) {
    const one = P.payWaitsText({ ...p, waits: [w] });
    const two = P.payWaitsText({ ...p, waits: [w, { ...w, name: 'Zzz' }] });
    count('D3 notes read');
    const now0 = Math.max(0, -availOf(d, m, w.id));
    const aft = (o.W2.by[w.id] || []).filter(b => b.date > o.payday), win = o.W.by[w.id] || [];
    const aftTotal = sum(aft, b => b.amount);
    // the bills the note dates (those that raise what is asked), by the engine
    let was = sum(Object.values(truthAsk(d, m, w.id, win))); const counted = [];
    for (let i = 0; i < aft.length; i++) { const tt = sum(Object.values(truthAsk(d, m, w.id, [...win, ...aft.slice(0, i + 1)]))); if (tt > was) counted.push(aft[i]); was = tt; }
    const countedTotal = sum(counted, b => b.amount);
    const say = `${tag} ${w.name} (page ${mname(m)} Available ${$(availOf(d, m, w.id))}; waiting bills ${aft.map(b => `${$(b.amount)} ${b.date}`).join(', ')}; window bills ${win.map(b => `${$(b.amount)} ${b.date}`).join(', ') || '-'}): "${one}"`;
    // the amount the note states first
    const am = one.match(new RegExp(`needs ${M} more`));
    if (!am || cents(am[1]) !== w.amount) bad('D3 the note does not state the amount', say);
    // (1) nothing is called overspent that is not the page's overspending
    for (const txt of [one, two]) for (const x of txt.matchAll(new RegExp(`${M} it is overspent`, 'g'))) { count('D3 "$X it is overspent" read'); if (cents(x[1]) !== now0 || now0 === 0) bad('D3 a figure called "overspent" is not the page\'s overspending', say); }
    if (/overspen/.test(one.replace(/it is overspent( now)?/g, '').replace(/card overspending/g, ''))) bad('D3 another use of "overspent"', say);
    // (2) which wording, and its arithmetic
    let kind = 'plain', parts = null;
    const bill = `(?:its ${M} bill|${M} for its (?:\\d+ )?bills(?: on [A-Z][a-z]{2}, [A-Z][a-z]{2} \\d+| from [A-Z][a-z]{2}, [A-Z][a-z]{2} \\d+ to [A-Z][a-z]{2}, [A-Z][a-z]{2} \\d+)?)`;
    let x;
    if ((x = one.match(new RegExp(`: ${bill} and the ${M} its Available in (\\w+) is below \\$0\\.00(?: once ${M} of card overspending has moved to [^.]+?|, which counts the ${M} it is overspent now)?\\. That is after`)))) {
      kind = 'month, below zero'; const Bt = cents(x[1] || x[2]), H = cents(x[3]), mon = x[4], cr = x[5] ? cents(x[5]) : 0, nw = x[6] ? cents(x[6]) : null; parts = Bt + H;
      checkMonth(Bt, -H, mon, cr, nw);
    } else if ((x = one.match(new RegExp(`: ${bill}, less its Available in (\\w+), ${M}(?: once ${M} of card overspending has moved to [^.]+?|, which counts the ${M} it is overspent now)?\\. That is after`)))) {
      kind = 'month, less Available'; const Bt = cents(x[1] || x[2]), mon = x[3], H = cents(x[4]), cr = x[5] ? cents(x[5]) : 0, nw = x[6] ? cents(x[6]) : null; parts = Bt - H;
      checkMonth(Bt, H, mon, cr, nw);
    } else if ((x = one.match(new RegExp(`: ${bill} and ${M} more that the category is short before (?:that bill|those bills)\\. That is after`)))) {
      kind = 'short before'; const Bt = cents(x[1] || x[2]), O = cents(x[3]); parts = Bt + O;
      if (Bt !== countedTotal && Bt !== aftTotal) bad('D3 short: the bill figure is not the waiting bills\' total', say + ` (bills ${$(aftTotal)}, dated bills ${$(countedTotal)})`);
      // "short before those bills": with the window's bills funded and posted and no waiting bill counted, what
      // the category has to be given so that no month a waiting bill is dated in is below $0.00 (month by
      // month, what an earlier month was given carried on).
      const asks = truthAsk(d, m, w.id, win); let given = 0, shortBefore = 0;
      for (const j of [...new Set(aft.map(b => b.date.slice(0, 7)))].sort()) {
        let wd = world(d, [...Object.entries(asks).map(([mm, c]) => [w.id, mm, c]), [w.id, m, given]], win.map(b => ({ ...b, cat: w.id })));
        if (j > m) wd = rolled(wd, m, j);
        const s = Math.max(0, -availOf(wd, j, w.id)); shortBefore += s; given += s;
      }
      if (shortBefore !== O) info('D3 short: "$O more that the category is short before those bills" is not what the engine shows below $0.00 before the bills', say + ` (engine: ${$(shortBefore)} below $0.00 with the window's bills funded and paid; so the bills themselves need ${$(w.amount - shortBefore)}, not ${$(Bt)})`);
      else count('D3 short: $O is what the engine shows below $0.00 before the bills');
      if (now0 > 0 && O !== now0 && !win.length) count('D3 short: page shows the category overspent by another figure than the note\'s "short"');
    } else if ((x = one.match(new RegExp(`: ${bill} and ${M} more that the category is short before (?:that bill|those bills), less ${M} already set aside in a later month\\. That is after`)))) {
      // Added with the 'net' form (payday-cover): three stated parts, bills + short - held. Both stated parts are hard checks here.
      kind = 'short before, less set aside later'; const Bt = cents(x[1] || x[2]), O = cents(x[3]), H = cents(x[4]); parts = Bt + O - H;
      if (Bt !== aftTotal) bad('D3 net: the bill figure is not the waiting bills\' total', say + ` (bills ${$(aftTotal)})`);
      const asks = truthAsk(d, m, w.id, win); let given = 0;
      for (const j of [...new Set(aft.map(b => b.date.slice(0, 7)))].sort()) {
        let wd = world(d, [...Object.entries(asks).map(([mm, c]) => [w.id, mm, c]), [w.id, m, given]], win.map(b => ({ ...b, cat: w.id })));
        if (j > m) wd = rolled(wd, m, j);
        given += Math.max(0, -availOf(wd, j, w.id));
      }
      if (given !== O) bad('D3 net: "$O more that the category is short before those bills" is not what the engine shows below $0.00 before the bills', say + ` (engine ${$(given)})`);
      if (!(H > 0) || new Set(aft.map(b => b.date.slice(0, 7))).size < 2 && !(aft[0].date.slice(0, 7) > m)) bad('D3 net: nothing held, or no later month for it to be held in', say);
    } else if ((x = one.match(new RegExp(`, counting the part of the ${M} it is overspent now that money set aside in later months does not already cover\\. That is after`)))) {
      // Added (payday-cover): the overspending is more than the amount, so only part of it is counted.
      kind = 'counted, part'; parts = w.amount;
      if (cents(x[1]) !== now0) bad('D3 counted: not the page\'s overspending', say);
      if (!(now0 > w.amount)) bad('D3 counted, part: the overspending is not more than the amount', say);
    } else if ((x = one.match(new RegExp(`, counting what it is overspent now, less the ${M} of card overspending that moves to [^.]+? before then\\. That is after`)))) {
      kind = 'counted, no figure'; parts = w.amount;
      if (!(now0 > w.amount)) bad('D3 counted, no figure: the overspending is not more than the amount', say);
    } else if ((x = one.match(new RegExp(`, not counting the ${M} it is overspent now, which is on a card and moves to [^.]+? before then\\. That is after`)))) {
      // Added (payday-cover, F2): all of the page's overspending is card overspending that leaves at month end, so none of it is in the amount.
      kind = 'not counted (on a card, moves out)'; parts = w.amount;
      if (cents(x[1]) !== now0 || !now0) bad('D3 not counted: not the page\'s overspending', say);
      if (win.length || !(aft[0].date.slice(0, 7) > m)) bad('D3 not counted: a bill in this page\'s month', say);
      const left = availOf(rolled(d, m, B.addMonths(m, 1)), m, w.id);
      if (left !== 0) bad('D3 not counted: with this month\'s roll run the category is not at $0.00, so not all of it is on a card', say + ` (${$(left)})`);
      if (w.amount > aftTotal) bad('D3 not counted: the amount is above the waiting bills\' total', say);
    } else if ((x = one.match(new RegExp(`, counting the ${M} it is overspent now(?: and the ${M} of card overspending that moves to [^.]+? before then)?\\. That is after`)))) {
      kind = 'counted'; parts = w.amount;
      if (cents(x[1]) !== now0) bad('D3 counted: not the page\'s overspending', say);
      if (now0 > w.amount) bad('D3 counted: says the amount counts overspending bigger than the amount', say);   // added (payday-cover)
    } else if ((x = one.match(new RegExp(`: (?:its ${M} bill|${M} for its bills) and the ${M} it is overspent\\. That is after`)))) {
      kind = 'bill + overspent'; const Bt = cents(x[1] || x[2]), O = cents(x[3]); parts = Bt + O;
      if (Bt !== aftTotal && Bt !== countedTotal) bad('D3 plain: the bill figure is not the waiting bills\' total', say);
    } else if (/: |\(/.test(one.replace(/^Not listed: /, '').replace(/That is after.*/, ''))) bad('D3 wording not recognised', say);
    count('D3 wording: ' + kind);
    if (parts !== null && parts !== w.amount) bad('D3 the stated parts do not add up to the amount', say);
    // (3) an amount above the waiting bills' total must say why
    if (w.amount > aftTotal && kind === 'plain') bad('D3 amount above its bills\' total, and no reason given', say + ` (bills ${$(aftTotal)})`);
    if (w.amount > aftTotal) count('D3 amount above the waiting bills\' total (reason given)');
    if (kind === 'plain' && now0 > 0 && !win.length) info('D3 plain note for a category the page shows overspent', say);
    // the list form carries the same reason
    if (kind === 'bill + overspent') { if (!two.includes(`(with the ${$(now0)} it is overspent)`)) bad('D3 the several-categories form does not name the overspending', `${say} / "${two}"`); }
    else if (kind !== 'plain') { const inner = one.match(/(?:: |, )((?:its |\$|counting|not counting).*?)\. That is after/)?.[1]; if (!inner || !two.includes(`(${inner})`)) bad('D3 the several-categories form does not carry the same reason', `${say} / "${two}"`); }
    function checkMonth(Bt, have, mon, cr, nw) {
      if (Bt !== aftTotal) bad('D3 month: the bill figure is not the waiting bills\' total', say + ` (bills ${$(aftTotal)})`);
      const js = [...new Set(aft.map(b => b.date.slice(0, 7)))];
      if (js.length !== 1 || mname(js[0]) !== mon) { bad('D3 month: names a month that is not the waiting bills\' one month', say); return; }
      const j = js[0], truth = availOf(rolled(d, m, j), j, w.id), plainAvail = availOf(d, j, w.id);
      if (have !== truth) { if (have === plainAvail + cr) info('D3 month: Available stated is the stored one plus the credit; the engine with the rolls run shows another', say + ` (rolled: ${$(truth)})`); else bad('D3 month: "its Available in <month>" is not that month\'s Available', say + ` (engine: ${$(truth)}; stored ${$(plainAvail)})`); }
      else count('D3 month: Available stated = the engine\'s for that month');
      if (cr && truth - plainAvail !== cr) info('D3 month: the card overspending said to move is not what the roll moves', say + ` (roll moves ${$(truth - plainAvail)})`);
      if (nw !== null && nw !== now0) bad('D3 month: "overspent now" is not the page\'s overspending', say);
      if (nw === null && !cr && now0 > 0) info('D3 month: overspent now, not mentioned', say);
    }
  }
  // ---- D5 ------------------------------------------------------------------------------------------------
  for (const x of p.later || []) {
    if (x.kind !== 'bill') continue;
    const row = p.now.find(y => y.id === x.id && y.ahead > 0);
    if (!row) { if (x.covers) bad('D5 covers on a row with no later-month ask above', `${tag} ${x.name}`); continue; }
    count('D5 waiting bill rows with a later-month ask above');
    const win = o.W.by[x.id] || [];
    const d2 = world(d, [[x.id, m, x.amount]]);
    const p2 = P.payFunding(d2, m, t), still = p2.now.find(y => y.id === x.id), truth = sum(Object.values(truthAsk(d2, m, x.id, win)));
    const laterStill = (p2.later || []).find(y => y.id === x.id);
    if (x.covers) {
      count('D5 sentence shown: carried out');
      const say = `${tag} ${x.name}: "Assigning it (${$(x.amount)}) in ${mname(m)} instead would cover ... so the ${$(row.amount)} asked for above would no longer be needed"`;
      if (still && still.amount > 0) bad('D5 after assigning it the list still asks for the category', `${say}; still asks ${$(still.amount)}`);
      if (truth !== 0) bad('D5 after assigning it the engine still finds the bills short', `${say}; engine ${$(truth)}`);
      if (laterStill) info('D5 after assigning it the category still has a waiting row', `${say}; waiting ${$(laterStill.amount)}`);
      if (x.amount < row.amount) count('D5 sentence shown: the amount is LESS than what is asked above (cheaper way)'); else if (x.amount === row.amount) count('D5 sentence shown: same amount as asked above'); else count('D5 sentence shown: the amount is more than what is asked above');
      // the other way round, as the reader may take it: fund the row above as asked; is the target row still asking?
      const d3 = world(d, row.months.filter(q => q.amount > 0).map(q => [x.id, q.month, q.amount]));
      const p3 = P.payFunding(d3, m, t), l3 = (p3.later || []).find(y => y.id === x.id);
      count(l3 ? 'D5 (context) funding the row above as asked leaves the target row asking' : 'D5 (context) funding the row above as asked clears the target row too');
    } else {
      if (!(still && still.amount > 0) && truth === 0) { const credit = row.months.some(q => q.credit > 0); count(`D5 sentence NOT shown although assigning it in this month would cover the bills${credit ? ' (a card-overspending credit is counted: left out on purpose)' : ''}`); if (!credit) info('D5 not shown though true', `${tag} ${x.name} ${$(x.amount)} vs asked ${$(row.amount)}`); }
      else count('D5 sentence not shown, and assigning it would not cover the bills');
    }
  }
}
console.log(`seeds ${FIRST}..${FIRST + SEEDS - 1}`);
for (const k of Object.keys(C).sort()) console.log(String(C[k]).padStart(8), k);
for (const [k, l] of Object.entries(EX)) { console.log('--- ' + k); for (const e of l) console.log('   ' + e); }
console.log(failed ? `FAILED CHECKS: ${failed}` : 'no failed check');
process.exit(failed ? 1 : 0);
