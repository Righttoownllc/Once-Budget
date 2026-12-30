// QA (independent tester, payday-cover, item 2): the new "Not listed" note forms ('net', "counting the part of ...",
// "counting what it is overspent now, less ...", "not counting the $X it is overspent now, which is on a card ..."), found over generated budgets and laid out month by month for reading,
// with the stated figures recomputed from the engine. Not part of `node --test`.
//   node --no-warnings test/qa-cover-notes.mjs [seeds=16000] [first=1] [show=6]
process.env.QA_LIB = '1';
const { generate, oracle, truthAsk, world, rolled, availOf, assignedOf, mname, P, B, rollOn } = await import('./qa-payfund-oracle.mjs');
const SEEDS = Number(process.argv[2] || 16000), FIRST = Number(process.argv[3] || 1), SHOW = Number(process.argv[4] || 6);
const $ = c => B.fmt(c), sum = (l, f = x => x) => l.reduce((a, x) => a + f(x), 0);
const C = {}; const count = k => { C[k] = (C[k] || 0) + 1; }; let failed = 0, shown = {};
const cents = s => Math.round(Number(s.replace(/[$,]/g, '')) * 100);
for (let seed = FIRST; seed < FIRST + SEEDS; seed++) {
  const { d, t, m, info } = generate(seed); if (info.lag) continue;
  const p = P.payFunding(d, m, t); count('budgets'); if (!p.payday || !p.payday2) continue;
  const o = oracle(d, m, t);
  for (const w of p.waits) {
    count('notes');
    const text = P.payWaitsText({ ...p, waits: [w] }), two = P.payWaitsText({ ...p, waits: [w, { ...w, name: 'Zzz' }] });
    const kind = w.why?.kind === 'net' ? 'net' : /counting the part of the/.test(text) ? 'counted-part' : /counting what it is overspent now, less/.test(text) ? 'counted-less-credit' : /, not counting the \$[\d,.]+\d it is overspent now, which is on a card and moves to /.test(text) ? 'not-counted' : null;
    // (payday-cover, F2) card overspending that all moves out before the bill is never said to be counted: "not counting ...", or no words.
    if (w.why?.kind === 'counted' && w.why.credit >= w.why.now && /(?<!not )counting|less the/.test(text)) { failed++; console.log('FAIL said to be counted, and the credit is at least the overspending: ' + text); }
    if (w.why?.kind === 'counted' && w.why.now > w.amount && !kind && !(w.why.credit >= w.why.now)) { failed++; console.log('FAIL counted with overspending above the amount and the old words: ' + text); }
    if (!kind) continue; count('form ' + kind);
    const win = o.W.by[w.id] || [], aft = (o.W2.by[w.id] || []).filter(b => b.date > o.payday), A0 = availOf(d, m, w.id);
    const asksWin = truthAsk(d, m, w.id, win), T0 = sum(Object.values(asksWin)), T1 = sum(Object.values(truthAsk(d, m, w.id, [...win, ...aft])));
    const say = [];
    if (T1 - T0 !== w.amount) { failed++; say.push(`AMOUNT: note ${$(w.amount)}, engine ${$(T1 - T0)}`); }
    // the books once the window's bills are funded (each ask in its month) and paid
    const base = world(d, Object.entries(asksWin).map(([mm, c]) => [w.id, mm, c]), win.map(b => ({ ...b, cat: w.id })));
    const months = [...new Set(aft.map(b => b.date.slice(0, 7)))].sort();
    const av = j => availOf(j > m ? rolled(base, m, j) : base, j, w.id);
    const lay = months.map(j => `${mname(j)}: Assigned ${$(assignedOf(d, j, w.id))}, Available before the waiting bills ${$(av(j))}, waiting bills ${$(sum(aft.filter(b => b.date.slice(0, 7) === j), b => b.amount))}`).join(' | ');
    if (kind === 'net') {
      const x = text.match(/: (?:its (\$[\d,.]+\d) bill|(\$[\d,.]+\d) for its (?:\d+ )?bills(?: on [^:]+?| from [^:]+? to [^:]+?)?) and (\$[\d,.]+\d) more that the category is short before (?:that bill|those bills), less (\$[\d,.]+\d) already set aside in a later month\. That is after/);
      if (!x) { failed++; say.push('TEXT not parsed'); } else {
        const Bt = cents(x[1] || x[2]), S = cents(x[3]), H = cents(x[4]);
        if (Bt + S - H !== w.amount) { failed++; say.push('does not add up'); }
        if (Bt !== sum(aft, b => b.amount)) { failed++; say.push(`bills figure ${$(Bt)} is not the waiting bills' total ${$(sum(aft, b => b.amount))}`); }
        // short: below $0.00 before the waiting bills, month by month, what an earlier month is given carried on
        let given = 0; for (const j of months) given += Math.max(0, -(av(j) + given));
        if (given !== S) { failed++; say.push(`short ${$(S)}, engine ${$(given)}`); }
        // held: is there money in a later month that pays for part of the waiting bills? The bills need Bt + S in all were
        // every month empty-handed; the engine asks H less. Where does H come from: months after the first waiting month
        // whose own Assigned (positive) raises their Available.
        const first = months[0], laterOwn = sum(months.filter(j => j > first), j => Math.max(0, assignedOf(d, j, w.id)));
        const laterAny = months.some(j => j > (win.length || A0 < 0 ? m : first)) ;
        if (!(H > 0)) { failed++; say.push('held is not above $0.00'); }
        if (months.length < 2 && !(months[0] > m)) { failed++; say.push('no later month at all'); }
        say.push(`held ${$(H)}; later months' own positive Assigned (after ${mname(first)}): ${$(laterOwn)}${laterOwn < H ? '  <-- LESS than "already set aside in a later month"' : ''}; ${laterAny ? '' : 'no later month'}`);
        if (laterOwn < H) count('net: held is more than the later months\' own Assigned (after the first waiting month)');
      }
    } else if (kind === 'counted-part') {
      const x = text.match(/counting the part of the (\$[\d,.]+\d) it is overspent now that money set aside in later months does not already cover/);
      if (!x || cents(x[1]) !== -A0) { failed++; say.push('figure is not the page\'s overspending'); }
      if (!(-A0 > w.amount)) { failed++; say.push('overspending not above the amount'); }
      if (win.length) { failed++; say.push('a window bill exists'); }
      // "money set aside in later months": positive Assigned in a month after this one, in the waiting bills' months
      const own = sum(months.filter(j => j > m), j => Math.max(0, assignedOf(d, j, w.id)));
      say.push(`later months' own positive Assigned: ${$(own)}; bills ${$(sum(aft, b => b.amount))}; overspent ${$(-A0)}; amount ${$(w.amount)}; so later money covers ${$(sum(aft, b => b.amount) + -A0 - w.amount)} of bills + overspending`);
      if (own <= 0) { failed++; say.push('NO money set aside in later months'); }
    } else if (kind === 'not-counted') {
      // All of the page's overspending is on a card and leaves at month end: with this month's roll run, the month is at $0.00;
      // and the amount is what it would be without any of it (no more than the waiting bills).
      const x = text.match(/, not counting the (\$[\d,.]+\d) it is overspent now, which is on a card and moves to ([^.]+?) before then\. That is after/);
      if (!x || cents(x[1]) !== -A0 || !(A0 < 0)) { failed++; say.push('figure is not the page\'s overspending'); }
      if (win.length) { failed++; say.push('a window bill exists'); }
      if (!rollOn(d) || !(months[0] > m)) { failed++; say.push('rolling off, or a waiting bill in this month'); }
      const after = availOf(rolled(d, m, B.addMonths(m, 1)), m, w.id);
      if (after !== 0) { failed++; say.push(`NOT all on a card: after this month's roll Available is ${$(after)}`); }
      if (w.amount > sum(aft, b => b.amount)) { failed++; say.push('AMOUNT above the waiting bills: something is counted'); }
      if (!two.includes(`(${text.match(/, (not counting .*?)\. That is after/)[1]})`)) { failed++; say.push('TEXT the list form does not carry the words'); }
      say.push(`overspent ${$(-A0)}; after the month-end roll ${$(after)}; bills ${$(sum(aft, b => b.amount))}; amount ${$(w.amount)}`);
    } else { say.push(`credit ${$(w.why.credit)} now ${$(w.why.now)} amount ${$(w.amount)}`); if (!(w.why.credit > 0)) { failed++; say.push('no credit'); } }
    if (!two.includes('Zzz')) failed++;
    if ((shown[kind] = (shown[kind] || 0) + 1) <= SHOW || say.some(s => /^[A-Z]{3}|<--|NO money|not /.test(s))) console.log(`seed ${seed} ${t} [${kind}] roll ${rollOn(d) ? 'on' : 'off'} ${w.name}: ${mname(m)} Available ${$(A0)}; window bills ${win.map(b => `${$(b.amount)} ${b.date}`).join(', ') || '-'} (asked now ${$(T0)}); waiting ${aft.map(b => `${$(b.amount)} ${b.date}`).join(', ')}\n   ${lay}\n   "${text}"\n   several: "${two.slice(0, 400)}"\n   ${say.join('\n   ')}`);
  }
}
for (const k of Object.keys(C).sort()) console.log(String(C[k]).padStart(8), k);
console.log(failed ? `FAILED CHECKS: ${failed}` : 'no failed check');
