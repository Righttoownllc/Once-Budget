// QA (independent tester), fix pass 4, N2: the parts stated in the "Not listed: ... needs $X more" note, judged
// from the note's TEXT (figures and dates as a reader sees them), not from the forms test/qa-payfund-notes.mjs
// recognises, and compared with the build before the fix.
//   PF_PREV=<60cbf5c's budget/web/src/> node --no-warnings test/qa-fix4-notes.mjs [seeds=3000] [first=1]
// For every waiting category: the note for it alone and the several-categories form.
//  - the amount stated is the engine's waiting amount (oracle: truthAsk with and without the waiting bills);
//  - the bills the note counts/dates (header "by D" / "for N bills from A to B", or the part's own "its N bills
//    on/from") are found among the schedule's waiting bills by date; the bill part must be their total;
//  - the other part must be what the category is below $0.00 before those bills (window bills funded and paid,
//    month by month over the waiting bills' months), and when it is called "overspent", the page's overspending;
//  - parts sum to the amount.
// Also: every payFunding output field other than waits[].bills/over/why is the same as in PF_PREV.
// Fictional data only. Not part of `node --test`.
process.env.QA_LIB = '1';
import { pathToFileURL } from 'node:url';
const { generate, oracle, truthAsk, world, rolled, availOf, mname, P, B } = await import('./qa-payfund-oracle.mjs');
const PREV = process.env.PF_PREV ? await import(pathToFileURL(process.env.PF_PREV.replace(/\/?$/, '/')).href + 'payfund.js') : null;
const SEEDS = Number(process.argv[2] || 3000), FIRST = Number(process.argv[3] || 1), SHOW = Number(process.env.SHOW || 4);
const $ = c => B.fmt(c), sum = (l, f = x => x) => l.reduce((a, x) => a + f(x), 0);
const cents = s => Math.round(Number(s.replace(/[$,]/g, '')) * 100);
const short = iso => new Date(iso + 'T00:00:00Z').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
const C = {}, EX = {}; const count = (k, n = 1) => { C[k] = (C[k] || 0) + n; };
const ex = (k, msg, n = SHOW) => { count(k); (EX[k] ||= []).length < n && EX[k].push(msg); };
const MONEY = /\$[\d,]+\.\d\d/g, DATE = '[A-Z][a-z]{2}, [A-Z][a-z]{2} \\d+';
const strip = p => JSON.stringify(p, (k, v) => (k === 'why' ? undefined : v), 0);
const samples = [];

for (let seed = FIRST; seed < FIRST + SEEDS; seed++) {
  const { d, t, m, info: gi } = generate(seed);
  if (gi.lag) continue;
  const p = P.payFunding(d, m, t), o = oracle(d, m, t), tag = `seed ${seed} ${t}`;
  count('budgets');
  if (PREV) {
    const q = PREV.payFunding(d, m, t);
    const clean = x => JSON.stringify({ ...x, waits: (x.waits || []).map(({ bills, over, why, ...r }) => r) });
    if (clean(p) !== clean(q)) ex('DIFF payFunding output outside waits[].bills/over/why differs from 60cbf5c', tag);
    else count('payFunding output outside the note fields = 60cbf5c');
    const a = P.payWaitsText(p), b = PREV.payWaitsText(q);
    if (a !== b) ex('note text differs from 60cbf5c', `${tag}\n      was: ${b}\n      now: ${a}`, 6); else if (a) count('note text same as 60cbf5c');
  }
  if (!(p.payday && o.payday2)) continue;
  for (const w of p.waits) {
    const one = P.payWaitsText({ ...p, waits: [w] });
    const two = P.payWaitsText({ ...p, waits: [w, { ...w, name: 'Zzz', id: 'zzz' }] });
    count('notes');
    const now0 = Math.max(0, -availOf(d, m, w.id));
    const aft = (o.W2.by[w.id] || []).filter(b => b.date > o.payday), win = o.W.by[w.id] || [];
    // engine truth: amount, counted bills
    const base = sum(Object.values(truthAsk(d, m, w.id, win)));
    let was = base; const counted = [];
    for (let i = 0; i < aft.length; i++) { const tt = sum(Object.values(truthAsk(d, m, w.id, [...win, ...aft.slice(0, i + 1)]))); if (tt > was) counted.push(aft[i]); was = tt; }
    const truthAmount = was - base;
    // what the category is below $0.00 before the waiting bills (window bills funded and paid)
    const asks = truthAsk(d, m, w.id, win); let given = 0;
    for (const j of [...new Set(aft.map(b => b.date.slice(0, 7)))].sort()) {
      let wd = world(d, [...Object.entries(asks).map(([mm, c]) => [w.id, mm, c]), [w.id, m, given]], win.map(b => ({ ...b, cat: w.id })));
      if (j > m) wd = rolled(wd, m, j);
      given += Math.max(0, -availOf(wd, j, w.id));
    }
    const sb = given;
    const say = `${tag} ${w.name}: page ${mname(m)} Available ${$(availOf(d, m, w.id))}; window bills ${win.map(b => `${$(b.amount)} ${b.date}`).join(', ') || '-'}; waiting bills ${aft.map(b => `${$(b.amount)} ${b.date}`).join(', ')}; engine: counted ${counted.map(b => b.date).join(',')} = ${$(sum(counted, b => b.amount))}, below $0.00 before them ${$(sb)}\n      "${one}"`;
    // ---- read the note as text
    const hm = one.match(new RegExp(`^Not listed: (.*?) needs (\\$[\\d,]+\\.\\d\\d) more (?:by (${DATE})|for (\\d+) bills from (${DATE}) to (${DATE}))(.*?)\\. That is after the (${DATE}) payday, so it can wait for that paycheck\\.$`));
    if (!hm) { ex('BAD note not readable', say); continue; }
    const T = cents(hm[2]), mid = hm[7];
    if (T !== w.amount || T !== truthAmount) ex('BAD amount stated is not the engine\'s waiting amount', say + ` (engine ${$(truthAmount)})`);
    const inRange = (a, b) => aft.filter(x => { const s = short(x.date); return a === b ? s === a : x.date >= aft.find(y => short(y.date) === a)?.date && x.date <= [...aft].reverse().find(y => short(y.date) === b)?.date; });
    // header bill set
    let hset = hm[3] ? inRange(hm[3], hm[3]) : inRange(hm[5], hm[6]), hN = hm[4] ? Number(hm[4]) : null, hAmb = false;
    if (!hset.length) ex('BAD header dates no waiting bill', say);
    if (hN !== null && hset.length !== hN) { hAmb = true; count('header: "N bills from A to B" with more waiting bills in that range than N (covered ones between)'); }
    if (hN !== null && hN !== counted.length) ex('BAD header counts another number of bills than the engine finds short', say);
    if (counted.length && (short(counted[0].date) !== (hm[3] || hm[5]) || short(counted[counted.length - 1].date) !== (hm[3] || hm[6])) && !(hm[3] && new Set(counted.map(b => b.date)).size > 1)) ex('BAD header dates are not the first/last short bill', say);
    if (hm[3] && new Set(counted.map(b => b.date)).size > 1) ex('BAD header "by D" though short bills fall on several days', say);
    if (!mid) { count('form: no parts stated');
      if (T !== sum(counted, b => b.amount)) ex('INFO plain note whose amount is not the total of the bills it dates', say);
      continue; }
    // ---- parts
    const figs = [...mid.matchAll(MONEY)].map(x => ({ c: cents(x[0]), at: x.index, after: mid.slice(x.index + x[0].length, x.index + x[0].length + 60), before: mid.slice(Math.max(0, x.index - 40), x.index) }));
    let bill = null, other = null, sign = 1, kind = [], extra = [], held = null;
    if (/counting what it is overspent now, less the /.test(mid)) kind.push('counting what it is overspent now');   // added (payday-cover): no overspending figure
    for (const f of figs) {
      if (/^ bill\b/.test(f.after) && /its $/.test(f.before)) { bill = f; kind.push('its $ bill'); }
      // added (payday-cover): "less $H already set aside in a later month", and "counting the part of the $X it is overspent now that ..."
      else if (/^ already set aside in a later month/.test(f.after) && /, less $/.test(f.before)) { held = f; kind.push('less $ set aside later'); }
      else if (/^ it is overspent now that money set aside in later/.test(f.after) && /counting the part of the $/.test(f.before)) { kind.push('counting part of overspent now'); if (f.c !== now0 || !now0) ex('BAD "overspent now" is not the page\'s overspending', say); if (!(now0 > T)) ex('BAD counting part: the overspending is not more than the amount', say); }
      else if (/^ for its /.test(f.after)) { bill = f; kind.push(/^ for its \d+ bills/.test(f.after) ? '$ for its N bills (dated)' : '$ for its bills'); }
      // added (payday-cover, F2): "not counting the $X it is overspent now, which is on a card and moves to <payoff> before then"
      else if (/^ it is overspent now, which is on a card and moves to /.test(f.after) && /, not counting the $/.test(f.before)) {
        kind.push('not counting overspent now (on a card)');
        if (f.c !== now0 || !now0) ex('BAD "overspent now" is not the page\'s overspending', say);
        const left = availOf(rolled(d, m, B.addMonths(m, 1)), m, w.id);
        if (left !== 0) ex('BAD not counting: with this month\'s roll run the category is not at $0.00', say);
        if (win.length || T > sum(aft, b => b.amount)) ex('BAD not counting: a window bill, or the amount is above the waiting bills', say);
      }
      else if (/^ it is overspent now/.test(f.after)) { if (/counting the $/.test(f.before)) { kind.push('counting overspent now'); if (f.c !== now0 || !now0) ex('BAD "overspent now" is not the page\'s overspending', say); } else { extra.push(f); kind.push('which counts overspent now'); if (f.c !== now0 || !now0) ex('BAD "overspent now" is not the page\'s overspending', say); } }
      else if (/^ it is overspent/.test(f.after)) { other = f; kind.push('the $ it is overspent'); if (f.c !== now0 || !now0) ex('BAD "it is overspent" is not the page\'s overspending', say); }
      else if (/^ more that the category is short before (that bill|those bills)/.test(f.after)) { other = f; kind.push('$ more short before'); }
      else if (/^ its Available in \w+ is below \$0\.00/.test(f.after)) { other = f; other.month = f.after.match(/in (\w+)/)[1]; kind.push('$ Available in month below 0'); }
      else if (/less its Available in \w+, $/.test(f.before)) { other = f; sign = -1; other.month = f.before.match(/in (\w+), $/)[1]; kind.push('less Available in month'); }
      else if (/^ of card overspending/.test(f.after)) { extra.push(f); kind.push('card overspending'); }
      else if (/is below $/.test(f.before) && f.c === 0) { /* the "$0.00" of "below $0.00" */ }
      else { ex('BAD a figure in the note has no role I can read', say + ` [${$(f.c)}]`); }
    }
    const K = kind.join(' + '); count('form: ' + K);
    if (samples.length < 400) samples.push({ K, one, two, say });
    // the list form carries the same words
    const inner = mid.replace(/^: |^, /, '');
    if (!(two.includes(`(${inner})`) || (other && /it is overspent$/.test(inner) && two.includes(`(with the ${$(other.c)} it is overspent)`)))) ex('BAD several-categories form does not carry the same parts', say + `\n      "${two}"`);
    if (bill && other) {
      count('notes stating two parts');
      if (bill.c + sign * other.c - (held ? held.c : 0) !== T) ex('BAD parts do not add up to the amount', say);
      if (held && !(held.c > 0 && aft.some(b => b.date.slice(0, 7) > m))) ex('BAD "set aside in a later month" with nothing held or no later month', say);
      // which bills the part counts
      let set = hset, amb = hAmb;
      const own = bill.after.match(new RegExp(`^ for its (\\d+) bills(?: on (${DATE})| from (${DATE}) to (${DATE}))`));
      if (own) { set = own[2] ? inRange(own[2], own[2]) : inRange(own[3], own[4]); amb = set.length !== Number(own[1]); }
      else if (/^ bill\b/.test(bill.after) && set.length !== 1) { amb = true; }
      const setTotal = sum(set, b => b.amount), cTotal = sum(counted, b => b.amount), aftTotal = sum(aft, b => b.amount);
      if (other.month) {   // a named month's Available: against the engine for that month
        const js = [...new Set(aft.map(b => b.date.slice(0, 7)))];
        const j = js[0], truth = availOf(rolled(d, m, j), j, w.id);
        if (js.length !== 1 || mname(j) !== other.month) ex('BAD month form: not the waiting bills\' one month', say);
        else if (truth !== -sign * other.c) ex(availOf(d, j, w.id) + (extra.find(f => /card overspending/.test(f.after))?.c || 0) === -sign * other.c ? 'INFO month form: Available stated = stored + credit, engine with rolls run shows another' : 'BAD month form: Available stated is not the engine\'s', say + ` (engine ${$(truth)})`);
        else count('OK month form: Available = engine');
        if (bill.c !== aftTotal) ex('BAD month form: bill part is not the waiting bills\' total', say); else count('OK month form: bill part = waiting bills');
        continue;
      }
      const billOk = amb ? bill.c === cTotal : bill.c === setTotal;
      if (amb) ex('INFO the reader cannot tell from the dates which bills are counted (covered bills lie between)', say, 3);
      const otherOk = other.c === sb;
      if (billOk && otherOk) count(`OK ${K}: bill part = the bills it dates, other part = below $0.00 before them`);
      else if (!billOk && !otherOk) ex(`UNTRUE PART (${K}; window bills ${win.length ? 'yes' : 'no'}; page overspent ${now0 ? 'yes' : 'no'}; waiting months ${new Set(aft.map(b => b.date.slice(0, 7))).size}): bill part ${$(bill.c)} vs dated bills ${$(amb ? cTotal : setTotal)}, other ${$(other.c)} vs engine ${$(sb)}`.replace(/: bill part.*/, ''), say, 5);
      else ex(`UNTRUE PART one side only (${K}) billOk ${billOk} otherOk ${otherOk}`, say, 5);
    } else if (kind.includes('not counting overspent now (on a card)')) {
      count('notes "not counting the $X it is overspent now, which is on a card" (nothing of it in the amount)');
    } else if (kind.includes('counting overspent now')) {
      count('notes "counting the $X it is overspent now" (no split stated)');
      const implied = T - now0 - (extra[0]?.c || 0);
      if (implied === sum(counted, b => b.amount)) count('   counting: amount less the overspending = the dated bills'); else ex('INFO counting: amount less the overspending is not the dated bills\' total (no split is claimed)', say, 3);
      if (now0 > T) ex('BAD counting: says the amount counts overspending bigger than the amount', say);
    } else if (kind.includes('counting part of overspent now') || kind.includes('counting what it is overspent now')) {
      count('notes "counting the part of / what it is overspent now" (overspending more than the amount; no split stated)');
      if (!(now0 > T)) ex('BAD counting part: the overspending is not more than the amount', say);
    } else ex('BAD parts text with no two parts', say);
  }
}
console.log(`seeds ${FIRST}..${FIRST + SEEDS - 1}`);
for (const k of Object.keys(C).sort()) console.log(String(C[k]).padStart(8), k);
for (const [k, l] of Object.entries(EX)) { console.log('--- ' + k); for (const e of l) console.log('   ' + e); }
if (process.env.SAMPLES) { const by = {}; for (const s of samples) (by[s.K] ||= []).push(s); console.log('==== samples'); for (const [k, l] of Object.entries(by)) { console.log('## ' + k); for (const s of l.slice(0, Number(process.env.SAMPLES))) console.log('  ' + s.say + '\n      ' + s.two); } }
process.exit(0);
