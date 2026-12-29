// QA helper (not a test; run by hand): the on-screen sweep for payfund-fix. Draws Accounts (and the account page
// of cards carrying taken-back money) for generated budgets and checks every sentence against what the engine
// does when the amount is funded: D (wording truth), F (the Fund sheet's note, every row's and Fund all's) and
// E (the account page's "isn't set aside because ... was taken back" line, on the page of every card with debt).
//   SEEDS=1500 node --no-warnings test/qa-payfund-screen.mjs      (PRINT=1 also prints sample Fund sheets by shape)
import { B, F, Views, M, T0, gen, situation, fundWith, paidTo, payRow, cents, all, text, hasCls, maybe, show, unmount, tap, click, sheetText, shownHidden, setHideMoney, root } from './qa-payfund-lib.mjs';
const SEEDS = +(process.env.SEEDS || 600), FROM = +(process.env.FROM || 1), SHEETS = +(process.env.SHEETS || 150);
export const ex = {}, cnt = {};
const inc = (k, n = 1) => { cnt[k] = (cnt[k] || 0) + n; };
const note = (k, msg) => { inc(k); (ex[k] ||= []).length < 4 && ex[k].push(msg); };
const { Accounts, AccountDetail } = Views;
const card = cls => maybe(n => n.localName === 'div' && hasCls(n, cls));
const CATS = /Groceries|Fuel|Misc|Earlier purchases|this month's purchases|already paid for/;
const NEUTRAL = "What's left after the take-back";
// The Ready to pay card's line after a take-back (take-back by purchase date), after its amount.
export const BACKSAYS = " was taken back to Ready to assign and isn't refilled yet. It's one amount for all your cards: it comes off the oldest purchases that still have money set aside, whichever card they are on, so your newest purchases keep their money.";
const SENT = /^Funding it takes (\$[\d,.]+\d): (?:Card payoff is (\$[\d,.]+\d) overspent apart from its card debt, and that's filled first)?(?:(?:, as is )?(\$[\d,.]+\d) you took back to Ready to assign(?: is refilled first)?)?(?:(?:, then |Card payoff pays )(other cards' minimums|the cards ahead of it in your card order|the cards in your debt plan|other cards)(?: first)?)?\.$/;
const AMT = /\$\s?\d|\d[.,]\d\d/;
const FNOTE = /^For (.+?)'s minimum payments?\.(?: (.+?) is (\$[\d,]+\.\d\d) overspent apart from its card debt, and that's filled first\.)?(?: (\$[\d,]+\.\d\d) of the amount puts back money you took back to Ready to assign(?:: it is part of the cards?'s? figures? that follows?, not on top of (?:it|them)|: \$[\d,]+\.\d\d of it is in the cards?'s? figures? that follows?, the rest shows on no card| and shows on no card)\.)?(?: (.*))?$/;
const HOW = / of the amount puts back money you took back to Ready to assign(?:(: it is part of the cards?'s? figures? that follows?, not on top of (?:it|them))|: (\$[\d,]+\.\d\d) of it is in the cards?'s? figures? that follows?, the rest shows on no card| and shows on no card)\./;
const BACKLINE = /(\$[\d,.]+\d) isn't set aside because money for card payments was taken back to Ready to assign \(one amount for all your cards\): fund it on the Budget tab\./;
const CLAIM = /set aside for this card|taken back from this card|this card's money/;
export const samples = {};
// The payoff category's state, from what the screens show and nothing of fundNote's own arithmetic: its
// shortfall (def), the part the cards show (rolled, of which back is taken-back money), all that is taken back
// (tb), and so its own shortfall: what of def is neither card debt held there nor taken-back money.
const payoffState = d => { const c = B.coverageAll(d, M), tb = B.payoffHeld(d, M).takenBack, def = Math.max(0, -(payRow(d)?.available || 0)); let rolled = 0, back = 0; for (const k of Object.keys(c)) { rolled += c[k].rolled; back += c[k].back || 0; } return { c, tb, def, back, own: def - rolled - (tb - back) }; };

/**
 * F: a Fund sheet's note for funding x, against what the write does. The own-shortfall sentence only when this
 * Fund fills some of the category's own shortfall, with that amount; the taken-back sentence only when it
 * refills some, with that amount; each card's figure is where it ends, and no unchanged card is named. Then how
 * a reader's sum comes out: the figures named add up to x only when none of the taken-back money shows in a
 * card's rise.
 */
export function checkNote(d, x, who, info, say) {
  const t = F.fundNote(d, M, x, who), m = t.match(FNOTE);
  inc('F: Fund notes read');
  if (!m) { say('F: BAD note does not parse', t); return t; }
  const s0 = payoffState(d), a = fundWith(F, d, x), s1 = payoffState(a), c0 = s0.c, c1 = s1.c;
  const own = m[3] ? cents(m[3]) : 0, back = m[4] ? cents(m[4]) : 0, ownDid = s0.own - s1.own, backDid = s0.tb - s1.tb;
  if (s0.own < 0 || s1.own < 0) say('F: BAD (checker) own shortfall measure below 0', `${s0.own} ${s1.own}`);
  if (m[3] && own <= 0) say('F: BAD own-shortfall sentence with $0.00', t);
  if (m[4] && back <= 0) say('F: BAD taken-back sentence with $0.00', t);
  if (m[2] && m[2] !== 'Card payoff') say('F: BAD own-shortfall sentence names another category', t);
  // The state measure reads each card's `rolled` and `back`. Where no card's debt is held in Card payoff the engine
  // shares the shortfall out in proportion and `back` is a label on that (see E, known): the measure can then come
  // out above all that this Fund has left after the refill, which no own shortfall can be. There the bound is checked.
  const labels = ownDid > x - backDid;
  if (labels) { inc('F: (info) shares are proportional labels here: own-shortfall figure checked against the amount less the refill only'); if (own > x - backDid) say('F: BAD own-shortfall figure is more than the amount less what it refills', `seed ${info.seed} fund ${x}: "${t}"`); }
  else if (own !== ownDid) say('F: BAD own-shortfall figure is not what this Fund fills of it', `seed ${info.seed} fund ${x}: says ${own}, fills ${ownDid}: "${t}"`);
  if (back !== backDid) say('F: BAD taken-back figure is not what this Fund refills', `seed ${info.seed} fund ${x}: says ${back}, refills ${backDid}: "${t}"`);
  if (own > 0) { inc('F: notes with the own-shortfall sentence'); if (own !== s0.own && !labels) say('F: BAD "Card payoff is $X overspent apart from its card debt" but X is only part of it', `says ${own} of ${s0.own}: "${t}"`); }
  else if (s0.own > 0) inc('F: (info) the category has a shortfall of its own and this Fund fills none of it (unsaid)');
  if (back > 0) { inc('F: notes with the taken-back sentence'); inc(back === s0.tb ? 'F: ... refilling all that is taken back' : 'F: ... refilling part of what is taken back'); }
  if (!own && !back) inc('F: notes with neither sentence');
  if (own && back) inc('F: notes with both sentences');
  const ids = Object.fromEntries(d.accounts.map(z => [z.name, z.id])), said = {};
  for (const k of (m[5] || '').matchAll(/([A-Z][A-Za-z ]+?)'s (?:Ready to pay rises )?to (\$[\d,]+\.\d\d)/g)) said[ids[k[1].trim()]] = cents(k[2]);
  let rises = 0, shown = 0;
  for (const id of Object.keys(c1)) {
    const up = c1[id].ready - c0[id].ready;
    if (up !== 0 ? said[id] !== c1[id].ready : id in said) say('F: BAD a card ends elsewhere than the note says (or an unchanged card is named)', `seed ${info.seed} fund ${x}: ${id} said ${said[id]}, is ${c1[id].ready}`);
    if (up < 0) say('F: BAD a Fund lowers a card', `${id}`);
    rises += Math.max(0, up); shown += Math.min(Math.max(0, up), Math.max(0, (c0[id].back || 0) - (c1[id].back || 0)));
  }
  inc('F: card figures checked (said = happened)', Object.keys(said).length);
  // The taken-back sentence's "in the cards' figures" part is the part of the refill that shows on the cards listed; "the rest" is not $0.00 exactly where part shows and part does not.
  if (back > 0) { const h = t.match(HOW), inCards = !h ? -1 : h[1] ? back : h[2] ? cents(h[2]) : 0, rest = back - inCards; if (inCards !== shown) say('F: BAD the part said to be in the cards\' figures is not the part of the refill that shows on the listed cards', `seed ${info.seed} fund ${x}: says ${inCards}, shows ${shown}: "${t}"`); if (!!(h && h[2]) !== (shown > 0 && rest > 0)) say('F: BAD "the rest shows on no card" said/unsaid wrongly', `seed ${info.seed} fund ${x}: rest ${rest}, on cards ${shown}: "${t}"`); inc(!h ? 'F: wording: unread' : h[1] ? 'F: wording: "it is part of the cards\' figures that follow, not on top of them"' : h[2] ? 'F: wording: "$Y of it is in the cards\' figures that follow, the rest shows on no card"' : 'F: wording: "and shows on no card"'); }
  // "filled first" / "refilled first": the first own + back of the amount gives no card anything but taken-back money put back.
  if (own + back > 0 && own + back < x) { const cy = B.coverageAll(fundWith(F, d, own + back), M); if (Object.keys(cy).some(id => cy[id].ready - c0[id].ready > Math.max(0, (c0[id].back || 0) - (cy[id].back || 0)))) say('F: BAD "first" but a card gets other money within that part', t); }
  // The whole amount: rises + own + taken-back money that shows on no card.
  if (rises + own + (back - shown) !== x) say('F: BAD the amount is not the rises + own shortfall + taken-back money on no card', `seed ${info.seed} fund ${x}: ${rises} + ${own} + ${back - shown}: "${t}"`);
  // What a reader gets who adds the amounts named as going somewhere (own + taken back + each card's rise).
  const naive = own + back + rises, start0 = Object.keys(said).every(id => c0[id].ready === 0);
  const shape = (own ? 'own shortfall, ' : '') + (!back ? 'no taken-back money' : shown === back ? 'all the taken-back money shows in the cards\' rises' : shown === 0 ? 'none of the taken-back money shows on a card' : 'part of the taken-back money shows on a card, part on none');
  inc(`F: shape: ${shape}`);
  if (naive === x) inc('F: reader\'s sum (own + taken back + rises) equals the button'); else inc('F: reader\'s sum (own + taken back + rises) is MORE than the button (the taken-back figure is inside the rises)');
  if (back > 0 && shown > 0) inc(start0 ? 'F: ... overlap, and every card named starts at $0.00 (its figure reads as an amount)' : 'F: ... overlap, a card named starts above $0.00');
  if (process.env.PRINT && (samples[shape] ||= []).length < 3) samples[shape].push(`seed ${info.seed}: Fund ${B.fmt(x)}: "${t}" [before: ${Object.keys(said).map(id => d.accounts.find(z => z.id === id).name + ' ' + B.fmt(c0[id].ready)).join(', ')}; taken back before ${B.fmt(s0.tb)}, after ${B.fmt(s1.tb)}; own shortfall before ${B.fmt(s0.own)}; reader's sum ${B.fmt(naive)}]`);
  return t;
}

export async function checkBudget(d, info, say) {
  const byPlan = d.prefs.roll_fund_by_plan !== '0';
  const P = F.paymentsToFund(d, M, T0), c0 = B.coverageAll(d, M), tb0 = B.payoffHeld(d, M).takenBack, plan = B.debtList(d), planById = Object.fromEntries(plan.map(p => [p.id, p]));
  const backAll = Object.values(c0).reduce((s, c) => s + (c.back || 0), 0);
  const left = p => (p.excluded ? 0 : Math.max(0, p.min - paidTo(d, p.id)));
  await show(Accounts, d);
  inc('D: Accounts pages drawn');
  // ---------------- Payments to fund ----------------
  const box = card('ptf');
  if (!!box !== P.lines.length > 0) say('D: BAD Payments to fund card shown/hidden against the list', `${P.lines.length} rows`);
  let maxSaid = 0;
  if (box) {
    inc('D: Payments to fund cards');
    if (AMT.test(shownHidden(box))) say('D: BAD an amount of Payments to fund is outside a .money element (Hide balances)', shownHidden(box).match(/.{0,30}\$\s?\d.{0,20}/)?.[0] || '');
    const shortAll = P.lines.reduce((s, l) => s + l.short, 0);
    const head = text(all(box).find(x => hasCls(x, 'ptfhead')));
    const hm = head.match(/^Payments? to fund ?(\$[\d,.]+\d) short(?: · (\$[\d,.]+\d) to fund)?$/);
    if (!hm) say('D: BAD head does not read as expected', head);
    else {
      if (cents(hm[1]) !== shortAll) say('D: BAD head "short" is not the sum of the rows', `${head} vs ${shortAll}`);
      const two = P.fundAll > 0 && P.fundAll !== shortAll;
      if (!!hm[2] !== two) say('D: BAD head shows/omits "to fund" wrongly', `${head}; fundAll ${P.fundAll} short ${shortAll}`);
      if (hm[2]) { inc('D: heads with two figures'); if (cents(hm[2]) !== P.fundAll) say('D: BAD head "to fund" is not Fund all', head); } else inc('D: heads with one figure');
    }
    const fundable = P.lines.filter(l => l.fund > 0);
    const fa = all(box).find(x => x.localName === 'button' && hasCls(x, 'fundall'));
    if (!!fa !== fundable.length > 1) say('D: BAD Fund all button present/absent wrongly', `${fundable.length}`);
    if (fa && cents(text(fa).replace('Fund all ·', '')) !== P.fundAll) say('D: BAD Fund all label', text(fa));
    const rows = all(box).filter(x => hasCls(x, 'ptfline'));
    if (rows.length !== P.lines.length) say('D: BAD rows drawn', `${rows.length} vs ${P.lines.length}`);
    for (let i = 0; i < Math.min(rows.length, P.lines.length); i++) {
      const l = P.lines[i], t = text(rows[i]);
      inc('D: rows read');
      if (!t.startsWith(l.name)) say('D: BAD row order', t.slice(0, 40));
      const rs = t.match(/(\$[\d,.]+\d) ready · (\$[\d,.]+\d) short/);
      if (!rs || cents(rs[1]) !== l.ready || cents(rs[2]) !== l.short || l.ready !== c0[l.id].ready) say('D: BAD row ready/short', t);
      const btn = all(rows[i]).find(x => x.localName === 'button' && hasCls(x, 'fundbtn'));
      if (!!btn !== l.fund > 0) say('D: BAD Fund button present/absent wrongly', t);
      if (btn && cents(text(btn)) !== l.fund) say('D: BAD Fund button label', text(btn));
      const fs = all(rows[i]).find(x => hasCls(x, 'ptffirst'));
      if (!(l.fund > 0)) { if (fs) say('D: BAD a sentence on a row with no Fund', t); continue; }
      const a = fundWith(F, d, l.fund), c1 = B.coverageAll(a, M), tb1 = B.payoffHeld(a, M).takenBack;
      const own = c1[l.id].ready - c0[l.id].ready;
      if (l.fund > l.short && !fs) say('D: BAD a row whose Fund exceeds its shortfall says nothing', `${t}`);
      if (l.fund > own && !fs) say('D: BAD Fund is more than the card gets and the row says nothing', `${t}; own ${own}`);
      if (!fs) { if (l.fund === own) inc('D: rows whose Fund is exactly what the card gets (no sentence)'); continue; }
      if (l.fund === own) say('D: BAD a sentence although all of the Fund reaches this card', text(fs));
      inc('D: rows with a sentence (Fund is more than the card gets)');
      const s = text(fs), m = s.match(SENT);
      if (!m) { say('D: BAD sentence does not parse', s); continue; }
      const Fa = cents(m[1]), O = m[2] ? cents(m[2]) : 0, S = m[3] ? cents(m[3]) : 0, W = m[4] || '';
      if (!m[2] && !m[3] && !m[4]) say('D: BAD sentence gives no reason', s);
      if (Fa !== l.fund) say('D: BAD sentence amount is not the Fund amount', s);
      maxSaid = Math.max(maxSaid, S);
      // Where the Fund went, from the engine: other cards' rise, split into taken-back money put back (their
      // `back` falling) and the rest; the card's own taken-back part; what reached no card.
      const ownBack = Math.max(0, (c0[l.id].back || 0) - (c1[l.id].back || 0));
      let othersUp = 0, othersBack = 0; const rose = [];
      for (const id of Object.keys(c1)) { if (id === l.id) continue; const up = Math.max(0, c1[id].ready - c0[id].ready), bk = Math.min(up, Math.max(0, (c0[id].back || 0) - (c1[id].back || 0))); othersUp += up; othersBack += bk; if (up > bk) rose.push(id); }
      const noCard = l.fund - own - othersUp, tbFall = tb0 - tb1, ahead = othersUp - othersBack;
      // (1) taken-back money: to the cent, all that this Fund refills apart from this card's own.
      if (S > 0) {
        inc('D: sentences naming taken-back money');
        if (S !== tbFall - ownBack) note('D: taken-back figure is not (all this Fund refills, less this card\'s own part)', `seed ${info.seed}: says ${S}; refilled ${tbFall}, own ${ownBack}: "${s}"`);
        if (S > tbFall) say('D: BAD says more taken-back money than this Fund refills', `${S} > ${tbFall}: "${s}"`);
        if (!(tb0 > 0)) say('D: BAD names taken-back money with none taken back', s);
        // "refilled first": funding only what is said to come first gives this card none of Card payoff's own money.
        const y = fundWith(F, d, O + S), cy = B.coverageAll(y, M);
        if ((cy[l.id].fromPayoff || 0) > (c0[l.id].fromPayoff || 0)) say('D: BAD "refilled first" but the card gets money before the refill is done', s);
        if (tb0 - B.payoffHeld(y, M).takenBack < S - ownBack && tb0 - B.payoffHeld(y, M).takenBack < S) inc('D: (info) the first $S funded refills less than $S of taken-back money');
      } else if (tbFall - ownBack > 0) say('D: BAD this Fund refills taken-back money elsewhere and the sentence does not say', `${tbFall - ownBack}: "${s}"`);
      // (2) the category's own shortfall.
      if (O > 0) {
        inc('D: sentences naming the category\'s own shortfall');
        // "filled first" (with the taken-back money, in either order): within O + S no card gets anything but its
        // own taken-back money put back.
        const y = fundWith(F, d, O + S), cy = B.coverageAll(y, M);
        if (Object.keys(cy).some(id => cy[id].ready - c0[id].ready > Math.max(0, (c0[id].back || 0) - (cy[id].back || 0)))) say('D: BAD "filled first" but a card gets other money within that amount', s);
        const y1 = fundWith(F, d, O), c1o = B.coverageAll(y1, M);
        if (S > 0 && Object.keys(c1o).some(id => c1o[id].ready !== c0[id].ready)) inc('D: (info) own shortfall and taken-back money both named: the taken-back money is in fact refilled before the own shortfall');
        if (O + S !== noCard + othersBack && O !== noCard - (S - othersBack)) say('D: BAD own-shortfall figure does not add up', `${s}; noCard ${noCard} othersBack ${othersBack}`);
      } else if (noCard - Math.max(0, S - othersBack) > 0) say('D: BAD part of the Fund reaches no card and no taken-back money, unsaid', `${noCard}: "${s}"`);
      if (O + S + ahead + own !== l.fund) say('D: BAD the parts said do not add up to the Fund amount', `${s}: own ${own} ahead ${ahead}`);
      // (3) the cards ahead.
      if (!!W !== ahead > 0) say('D: BAD "then other cards" said/unsaid wrongly', `${s}; ahead ${ahead}`);
      if (W) {
        inc(`D: sentences ending "${W}"`);
        if (W === "other cards' minimums") {
          if (!byPlan) say('D: BAD "minimums" in your own card order', s);
          for (const id of rose) { const p = planById[id], f1 = c1[id].fromPayoff || 0; if (!p || f1 > Math.max(c0[id].fromPayoff || 0, left(p))) say('D: BAD "other cards\' minimums" but a card got more than its minimum still to pay', `${id} to ${f1}, left ${p ? left(p) : '-'}: "${s}"`); }
        } else if (W === 'the cards ahead of it in your card order') {
          if (byPlan) say('D: BAD "your card order" with the plan order on', s);
          let order = []; try { order = JSON.parse(d.prefs.roll_fund_order || '[]'); } catch {}
          const rank = id => { const i = order.indexOf(id); return i < 0 ? 1e9 : i; };
          for (const id of rose) if (rank(id) > rank(l.id)) say('D: BAD "ahead of it in your card order" but the card is behind it', `${id} vs ${l.id} in ${JSON.stringify(order)}`);
        } else if (W === 'the cards in your debt plan') {
          if (!planById[l.id]?.excluded || !byPlan) say('D: BAD "the cards in your debt plan" for a card that is in the plan', s);
          for (const id of rose) if (!planById[id] || planById[id].excluded) say('D: BAD "cards in your debt plan" but the money went to a card left out of it', id);
        } else {
          // "other cards" on the row of a card left out of the plan: only when a card outside the plan gets part.
          if (byPlan && planById[l.id]?.excluded) { if (rose.some(id => !planById[id] || planById[id].excluded)) inc('D: "other cards" on a left-out card\'s row, a card outside the plan gets part'); else say('D: BAD "other cards" on a left-out card\'s row though every card ahead is in the debt plan', s); }
          else inc('D: "other cards" on the row of a card in the plan');
          // "other cards": plan order, the card in the plan, and not only minimums. Would "minimums" have been true?
          if (rose.every(id => planById[id] && (c1[id].fromPayoff || 0) <= Math.max(c0[id].fromPayoff || 0, left(planById[id])))) inc('D: (info) says "other cards" where "other cards\' minimums" would also be true');
        }
      }
    }
    // F: every Fund sheet's note (each row's and Fund all's) against what the write does.
    const notes = fundable.map(l => [l, l.fund, [l.name], checkNote(d, l.fund, [l.name], info, say)]);
    if (fundable.length > 1) notes.push([null, P.fundAll, fundable.map(l => l.name), checkNote(d, P.fundAll, fundable.map(l => l.name), info, say)]);
    // A row's sheet and the row's own sentence name the same own shortfall, and the same taken-back money less the card's own part.
    for (const [l, x, , t] of notes) {
      if (!l) continue;
      const m = t.match(FNOTE); if (!m) continue;
      const c1 = B.coverageAll(fundWith(F, d, x), M), mine = Math.min(Math.max(0, c1[l.id].ready - c0[l.id].ready), Math.max(0, (c0[l.id].back || 0) - (c1[l.id].back || 0)));
      if ((m[3] ? cents(m[3]) : 0) !== l.first.other - l.refill.other || (m[4] ? cents(m[4]) : 0) !== l.refill.cards + l.refill.other + mine) say('F: BAD a row\'s sheet and the row\'s sentence disagree', `${l.name}: "${t}"`);
    }
    // The Fund sheets as drawn (a sample: two rows' and Fund all's): each carries that note, amounts in .money.
    if (info.seed <= FROM + SHEETS - 1) for (const [l, x, , want] of [...notes.filter(n => n[0]).slice(0, 2), ...notes.filter(n => !n[0])]) {
      await show(Accounts, d);
      const b = l ? maybe(n => n.localName === 'button' && n.attributes['aria-label'] === `Fund ${B.fmt(x)} for ${l.name}`) : maybe(n => n.localName === 'button' && hasCls(n, 'fundall'));
      if (!b) { say('D: BAD Fund button not found', l ? l.name : 'Fund all'); continue; }
      await click(b);
      const st = sheetText();
      inc(l ? 'D: Fund sheets opened' : 'D: Fund all sheets opened');
      // The title names the amount; when the amount is all the card debt the category holds, it is "Fund card debt" and the next line names it.
      if (st.includes(`Fund ${B.fmt(x)} of card debt`)) inc('D: Fund sheet titles naming the amount'); else if (/^Fund card debt/.test(st) && st.includes(`holds ${B.fmt(x)} of card debt`)) inc('D: Fund sheet titles "Fund card debt" (the amount is all the debt held, named on the next line)'); else say('D: BAD Fund sheet title amount', st.slice(0, 120));
      const fn = maybe(n => hasCls(n, 'fundnote'));
      if (!fn || text(fn) !== want.replace(/\s+/g, ' ')) say('D: BAD Fund sheet does not carry the note', `${want} | ${fn ? text(fn) : st.slice(0, 300)}`);
      if (fn && AMT.test(shownHidden(fn))) say('D: BAD an amount of the Fund sheet note is outside .money', shownHidden(fn));
      await unmount();
    }
    await show(Accounts, d);
  }
  // ---------------- Ready to pay ----------------
  const rtp = card('rtpcard');
  const anyReady = d.accounts.some(a => a.type === 'credit' && !a.closed && c0[a.id]?.ready > 0);
  if (rtp) {
    inc('D: Ready to pay cards');
    const noteEl = all(rtp).find(x => hasCls(x, 'rtpback'));
    if (!!noteEl !== backAll > 0) say('D: BAD the take-back line is shown/hidden wrongly', `back ${backAll}`);
    if (noteEl) {
      inc('D: Ready to pay cards with the take-back line');
      const v = cents(text(noteEl).split(' was taken back')[0]);
      if (text(noteEl) !== B.fmt(backAll) + BACKSAYS) say('D: BAD the take-back line does not read as expected', text(noteEl).slice(0, 200));
      if (v !== backAll) say('D: BAD the line\'s amount is not the cards\' taken-back total', `${v} vs ${backAll}`);
      if (v !== tb0) note('D: the line\'s amount differs from all that is taken back and not refilled (payoffHeld)', `seed ${info.seed}: line ${v}, taken back ${tb0}`);
      if (maxSaid > v) note('D: a row says more taken-back money is refilled than the Ready to pay line says was taken back', `seed ${info.seed}: row ${maxSaid}, line ${v}`);
      if ((text(rtp).match(/was taken back to Ready to assign and isn't refilled yet/g) || []).length !== 1) say('D: BAD the line is not there exactly once', '');
    } else if (tb0 > 0) note('D: money is taken back (payoffHeld) and Ready to pay shows no line (no card carries it)', `seed ${info.seed}: ${tb0}`);
    let hidden = shownHidden(rtp);
    const kept = {};   // cards that gave up none of the take-back while another did: their rows (categories named)
    const n = all(rtp).filter(x => hasCls(x, 'rtprow')).length;
    for (let i = 0; i < n; i++) {
      const row = () => all(card('rtpcard')).filter(x => hasCls(x, 'rtprow'))[i];
      const b = () => all(row()).find(x => x.localName === 'button' && hasCls(x, 'linkish'));
      if (b().attributes['aria-expanded'] !== 'true') await tap(b());
      const name = text(b()).replace(/ [▴▾].*$/, ''), acct = d.accounts.find(a => a.name === name), c = c0[acct.id];
      const src = all(row().parentNode).find(x => hasCls(x, 'readysrc'));
      if (!src) { say('D: BAD where-it-comes-from did not open', name); continue; }
      hidden += ' ' + shownHidden(src);
      const list = all(src).filter(x => hasCls(x, 'amtrow')).map(r => r.childNodes.map(text).join(' '));
      const sum = list.reduce((s, x) => s + cents(x.slice(x.lastIndexOf('$'))), 0);
      inc('D: cards opened in Ready to pay');
      if (sum !== c.ready) say('D: BAD the rows do not add up to Ready to pay', `${name}: ${sum} vs ${c.ready}`);
      const neutral = list.filter(x => x.startsWith(NEUTRAL)).length;
      if (c.back > 0) {
        inc('D: cards with taken-back money on them, opened');
        if (neutral !== 1) say('D: BAD no single neutral row on a card with taken-back money', `${name}: ${list.join(' | ')}`);
        if (CATS.test(list.join(' | '))) say('D: BAD a category is named on a card with taken-back money', `${name}: ${list.join(' | ')}`);
      } else { if (neutral) say('D: BAD neutral row on a card with nothing taken back', `${name}: ${list.join(' | ')}`); if (backAll > 0) { inc('D: cards with none of it beside a card that has (categories named as before)'); kept[acct.id] = list.join(' | '); } }
    }
    // A card that gave up none of the take-back names its categories: true when all its money is there, that is, when
    // its Ready to pay and its rows are what they are with every taken-back dollar put back.
    if (Object.keys(kept).length) {
      const dr = fundWith(F, d, tb0), cr = B.coverageAll(dr, M);
      if (B.payoffHeld(dr, M).takenBack > 0) inc('D: (info) funding the taken-back amount does not refill all of it: category rows not compared');
      else {
        await show(Accounts, dr);
        const m2 = all(card('rtpcard') || root).filter(x => hasCls(x, 'rtprow')).length, rowsNow = {};
        for (let i = 0; i < m2; i++) {
          const row = () => all(card('rtpcard')).filter(x => hasCls(x, 'rtprow'))[i];
          const b = () => all(row()).find(x => x.localName === 'button' && hasCls(x, 'linkish'));
          if (b().attributes['aria-expanded'] !== 'true') await tap(b());
          const name = text(b()).replace(/ [▴▾].*$/, ''), acct = d.accounts.find(a => a.name === name), src = all(row().parentNode).find(x => hasCls(x, 'readysrc'));
          if (src) rowsNow[acct.id] = all(src).filter(x => hasCls(x, 'amtrow')).map(r => r.childNodes.map(text).join(' ')).join(' | ');
        }
        for (const id of Object.keys(kept)) {
          if (cr[id].ready !== c0[id].ready) say('D: BAD a card that gave up none of the take-back shows another amount once it is all put back', `${id}: ${c0[id].ready} -> ${cr[id].ready}`);
          else if (rowsNow[id] !== kept[id]) say('D: BAD a card that gave up none of the take-back names other category rows than with all of it put back', `${id}: "${kept[id]}" | refilled "${rowsNow[id]}"`);
          else inc('D: cards that gave up none: amount and category rows are those with all the taken-back money put back');
        }
        await show(Accounts, d);
      }
    }
    if (AMT.test(hidden)) say('D: BAD an amount of Ready to pay is outside a .money element (Hide balances)', hidden.match(/.{0,30}\$\s?\d.{0,20}/)?.[0] || '');
  } else if (anyReady) say('D: BAD no Ready to pay card although a card has money ready', '');
  await unmount();
  // ---------------- The account page of every card with debt (E) ----------------
  // The line reads "$X isn't set aside because money for card payments was taken back to Ready to assign (one
  // amount for all your cards): fund it on the Budget tab." It must be there exactly on the cards carrying a
  // share of the taken-back money, with the share as X; it must not claim the money as this card's; and it must
  // be true: money is taken back and not refilled, and putting it all back sets X aside for this card again.
  const refilled = tb0 > 0 ? B.coverageAll(fundWith(F, d, tb0), M) : c0;
  for (const a of d.accounts) {
    const c = c0[a.id];
    if (a.type !== 'credit' || !c || !(c.debt > 0)) continue;
    const share = Math.max(0, Math.min(c.back || 0, c.rolled || 0));
    await show(AccountDetail, d, { id: a.id });
    inc('E: account pages drawn (cards with debt)');
    const t = text(root), m = t.match(BACKLINE);
    if (CLAIM.test(t) || /was set aside for this card and taken back/.test(t)) say('E: BAD the page claims the taken-back money as this card\'s', a.name);
    if (!share) {
      if (m || /taken back to Ready to assign/.test(t)) say('E: BAD the taken-back sentence on a card carrying none of it', `${a.name}: ${m ? m[1] : ''}`); else inc('E: pages of cards carrying none of it: no sentence');
      await unmount(); continue;
    }
    inc('E: account pages of cards carrying taken-back money');
    const src = card('readysrc');
    if (c.ready > 0) {
      const list = src ? all(src).filter(x => hasCls(x, 'amtrow')).map(r => r.childNodes.map(text).join(' ')) : [];
      if (list.filter(x => x.startsWith(NEUTRAL)).length !== 1 || CATS.test(list.join(' | '))) say('D: BAD account page names a category / lacks the neutral row', `${a.name}: ${list.join(' | ')}`);
    }
    if (!m) { say('E: BAD the sentence is missing on a card carrying taken-back money', a.name); await unmount(); continue; }
    if ((t.match(/isn't set aside because/g) || []).length !== 1) say('E: BAD the sentence is not there exactly once', a.name);
    const v = cents(m[1]), lost = info.lost?.[a.id] || 0;
    if (v !== share) say('E: BAD sentence amount is not the card\'s share', `${v} vs ${share}`);
    if (!(tb0 >= backAll && tb0 > 0)) say('E: BAD the sentence with no (or less) money taken back and not refilled', `${a.name}: taken back ${tb0}, shares ${backAll}`);
    if (v > c.uncovered) say('E: BAD the share is more than the card\'s "not covered"', `${v} > ${c.uncovered}`);
    // "isn't set aside because ... was taken back": with all of it put back, the card's Ready to pay is X higher.
    const up = refilled[a.id].ready - c.ready;
    if (up === v && !(refilled[a.id].back > 0)) inc('E: true: with the taken-back money put back, the card\'s Ready to pay is higher by exactly the amount said');
    else if (Object.values(c0).every(z => !(z.fromPayoff > 0)) && up < v && up > 0 && !(refilled[a.id].back > 0)) note('E: KNOWN (rare, amounts as on v1.75.10): the amount said is more than putting all the taken-back money back sets aside for this card (the rest stays "rolled into Card payoff")', `seed ${info.seed}: ${a.name} says ${v}, rises ${up}; then rolled ${refilled[a.id].rolled}`);
    else say('E: BAD putting all the taken-back money back does not set the amount said aside for this card', `seed ${info.seed}: ${a.name} says ${v}, rises ${up}`);
    // "fund it": funding just X. Does X come back to this card, or to another (it is one amount for all cards)?
    const cf = B.coverageAll(fundWith(F, d, v), M)[a.id], fx = cf.ready - c.ready;
    if (Math.max(0, Math.min(cf.back || 0, cf.rolled || 0)) === v) inc('E: (info) after funding just the amount said, this card\'s page still says the same amount (another card\'s share was refilled)');
    inc(fx === v ? 'E: (info) funding just the amount said raises this card by it' : fx > 0 ? 'E: (info) funding just the amount said raises this card by part of it (the rest shows on another card)' : 'E: (info) funding just the amount said raises another card, not this one');
    inc(lost === 0 ? 'E: (info) the sentence on a card no take-back ever lowered (it makes no claim about this card)' : v > lost ? 'E: (info) the amount is more than take-backs took off this card (it makes no claim about this card)' : 'E: (info) the amount is within what take-backs took off this card');
    await unmount();
  }
}

if (import.meta.url === 'file://' + process.argv[1]) {
  const t0 = Date.now();
  let budgets = 0;
  for (let seed = FROM; seed < FROM + SEEDS; seed++) {
    const { d, info } = gen(seed);
    budgets++;
    setHideMoney(seed % 5 === 0);
    try { await checkBudget(d, info, (k, m) => note(k, `seed ${seed}: ${m}`)); } catch (e) { note('THREW', `seed ${seed}: ${String(e.stack).split('\n').slice(0, 3).join(' | ')}`); try { await unmount(); } catch {} }
  }
  setHideMoney(false);
  for (const [tag, plan] of [['snowball', {}], ['avalanche', { 'debt:strategy': 'avalanche', 'debt:visa': JSON.stringify({ apr: 29 }) }]]) {
    const at = situation(plan);
    for (let i = 0; i < at.length; i++) { const lost = { visa: 210000 }; try { await checkBudget(at[i], { seed: `example ${tag} step ${i}`, lost }, (k, m) => note(k, `example ${tag} step ${i}: ${m}`)); } catch (e) { note('THREW', `example ${tag} ${i}: ${e.message}`); } }
  }
  console.log(`budgets ${budgets} (+12 states of the worked example), ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  for (const k of Object.keys(cnt).sort()) console.log(`${String(cnt[k]).padStart(8)}  ${k}`);
  for (const k of Object.keys(ex).sort()) { console.log('--- ' + k); for (const m of ex[k]) console.log('   ' + m.slice(0, 700)); }
  for (const k of Object.keys(samples).sort()) { console.log('=== sample Fund sheets: ' + k); for (const m of samples[k]) console.log('   ' + m); }
  process.exit(0);
}
