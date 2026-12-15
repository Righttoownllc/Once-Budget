import { createPortal } from 'preact/compat';
import { useRef, useState } from 'preact/hooks';
import { useModal, useSheetFocus } from '../main.jsx';
import { ym, monthLabel, fmt, readMoney } from '../budget.js';
import { haptic } from '../store.js';
import { isClosedMonth, payoffShift, payoffShiftLine, takeBackFromPayoff, payoffTakeable, payoffBorrowed, payoffRepayLine, takeBackWhere } from '../features.js';
import { moneyText } from '../money.jsx';

/**
 * The payoff category's "Take back to Ready to assign": money set aside for card payments (payoffSetAside:
 * the cards' Ready to pay, from their purchases' categories or from the payoff category's own money, and
 * what the category holds that no card needs) goes back to Ready to assign, as a lower assignment in the
 * payoff category in this month. No card's balance changes and no other category does: what's no longer set
 * aside is the payoff category's shortfall, card debt to fund like any other. The amount starts at all of
 * it; a line says what it does to each card's Ready to pay, to the category and to Ready to assign
 * (payoffShift, by simulation).
 * Opened from the payoff category's sheet on the Budget tab, and from Ready to pay on Accounts. There, when
 * a take-back can reach only one card, `start` is that card's Ready to pay and the amount starts there (never
 * above what can be taken back); with two or more there's no `start` and it opens at all of it, as from
 * Budget. The money can't be taken from one chosen card: it comes off the cards' Ready to pay in the model's
 * order, so the sheet names no card of its own and the effect line lists every card that changes.
 * `c` is the payoff category's row in `month` (monthView's: name and available).
 */
export function TakeBackSheet({ c, data, month, ui, start = 0, onClose }) {
  useModal(onClose);
  // What can come back on this page (payoffTakeable): all that's set aside, in a later month what was
  // assigned in that month, in an earlier month what's still set aside now and comes back there in full.
  const aside = { total: payoffTakeable(data, month).here };
  const ref = useRef(null);
  useSheetFocus(ref);
  const [val, setVal] = useState(((start > 0 ? Math.min(start, aside.total) : aside.total) / 100).toFixed(2));
  const [busy, setBusy] = useState(false);
  const cents = readMoney(val);   // null: not an amount
  const closed = isClosedMonth(data, month);
  const ok = !closed && cents !== null && cents > 0 && cents <= aside.total;
  const sh = ok ? payoffShift(data, month, -cents) : null;
  // In a month that has borrowed from a later one, the first of it repays that (sh.repays): the title
  // doesn't promise Ready to assign, and the effect line and the toast say where it goes.
  const title = payoffBorrowed(data, month) > 0 ? 'Take back' : 'Take back to Ready to assign';
  const go = async () => {
    if (!ok || busy) return;
    setBusy(true);
    try { const took = await takeBackFromPayoff(data, month, cents); haptic('success'); ui.toast(`Took ${fmt(took)} back${takeBackWhere(sh)}`); onClose(true); } finally { setBusy(false); }
  };
  return createPortal((
    <div class="scrim">
      <div class="sheet takeback" role="dialog" aria-modal="true" aria-label={title} ref={ref} tabIndex={-1}>
        <div class="handle" />
        <div class="row between tbhead"><b class="ttl">{title}</b><button class="ghost" onClick={() => onClose()}>Cancel</button></div>
        <span class="head"><span class="money">{fmt(aside.total)}</span> {month > ym() ? `was set aside in ${c.name} for card payments in ${monthLabel(month)}` : month < ym() ? `of the money set aside for card payments can be taken back on ${monthLabel(month)}'s page` : 'is set aside for card payments'}. Taking it back doesn't change what you owe on any card: that part of the balance just isn't set aside any more, and shows in {c.name} as card debt to fund.</span>
        <div class="field"><span class="lbl">Amount</span><input class="num money" inputMode="decimal" value={val} placeholder="0.00" onInput={e => setVal(e.target.value)} onFocus={e => e.target.select()} onKeyDown={e => { if (e.key === 'Enter') go(); }} aria-label="Amount to take back" autoFocus /></div>
        <div class="row" style="flex-wrap:wrap"><button class="chip" onClick={() => setVal((aside.total / 100).toFixed(2))}>All <span class="money">{fmt(aside.total)}</span></button></div>
        {cents !== null && cents > aside.total && <span class="head neg" role="alert">Only <span class="money">{fmt(aside.total)}</span> {month < ym() ? 'can be taken back on this page.' : 'is set aside there.'}</span>}
        {sh && <span class="tbeffect" role="status">{moneyText(payoffShiftLine(sh) || "No card's Ready to pay changes: no card needs this money.")} {sh.repays > 0 && <>{moneyText(payoffRepayLine(sh))}; </>}{month !== ym() ? `${monthLabel(sh.at).split(' ')[0]}'s Ready to assign` : 'Ready to assign'} {sh.repays > 0 && sh.rtaAfter === sh.rta ? 'stays' : 'becomes'} <span class="money">{fmt(sh.rtaAfter)}</span>{month === ym() && <>, {c.name} <span class="money">{fmt(c.available - cents)}</span></>}.</span>}
        <div class="row"><button class="primary" style="flex:1" disabled={!ok || busy} onClick={go}>Take back <span class="money">{fmt(ok ? cents : 0)}</span></button></div>
      </div>
    </div>
  ), document.body);
}
