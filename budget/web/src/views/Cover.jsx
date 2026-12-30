import { Fragment } from 'preact';
import { createPortal } from 'preact/compat';
import { useState } from 'preact/hooks';
import { useModal, nav } from '../main.jsx';
import { readyToAssign, monthView, addMonths, monthLabel, fmt, today } from '../budget.js';
import { coverSources, coverSourcesPast, suggestCover, shortAfter, daysFrom, coverFrom, coverFromMany, cardPartOfOverspend, rollsBefore, coverableLedger, rollWhenPhrase, rollSettings, confirmTakes, coverToast, isClosedMonth } from '../features.js';
import { uuid } from '../store.js';
import { catIcon } from '../icons.jsx';
import { Help } from './Info.jsx';
import { moneyText } from '../money.jsx';

// Dates as the sheet shows them: "Wed Nov 26", "Wednesday", "Jun 2027".
const D = iso => new Date(iso + 'T00:00:00Z');
const wk = iso => D(iso).toLocaleDateString(undefined, { weekday: 'short', timeZone: 'UTC' });
const md = iso => D(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
const dshort = iso => `${wk(iso)} ${md(iso)}`;
const dlong = iso => D(iso).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });
const wkLong = iso => D(iso).toLocaleDateString(undefined, { weekday: 'long', timeZone: 'UTC' });
const monYear = iso => D(iso).toLocaleDateString(undefined, { month: 'short', year: 'numeric', timeZone: 'UTC' });
const inDays = n => (n <= 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days`);
const daysAway = n => (n <= 0 ? 'today' : n === 1 ? 'tomorrow' : `${n} days away`);
const and = l => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} and ${l[l.length - 1]}`);

const When = ({ iso }) => <>{wk(iso)}<br />{md(iso)}</>;

// One row of the Cover list: when (date or kind), the category, and what tapping it does.
function CoverRow({ ctx, when, name, id, sub, tag, have, onClick, label }) {
  return (
    <button class="tlrow" disabled={ctx.busy} onClick={onClick} aria-label={label}>
      <span class="when">{when}</span>
      <span class="col" style="min-width:0;gap:2px"><span class="nm">{id ? ctx.icon(id) : ''}{name}</span>{sub && <span class="sub">{moneyText(sub)}</span>}{tag}</span>
      {ctx.act(have)}
    </button>
  );
}

// "Set your paydays" line: its ✕ hides it for good on this device.
const HINT_KEY = 'budget.coverPayHintOff';
const hintOff = () => { try { return localStorage.getItem(HINT_KEY) === '1'; } catch { return false; } };

/**
 * Cover overspending in one or more categories (ids, in order). Pick where the money comes from:
 * Ready to Assign, a suggested mix of free money, one category, or next month's money. Money a
 * category keeps for a bill or its target is set aside: taking it goes through a confirm step that says
 * what it does to the bill, and with paydays set the sheet shows which bills come before payday (folded
 * away) and which after (refill them from the pay, with a reminder). A source that doesn't have enough
 * covers what it can, and the sheet stays open for the rest.
 * only: open on one part of the overspending (the category sheet's Cover buttons), 'cash' (the cash or
 * debit part) or { card: accountId, cap? } (that card's part, at most cap: in a later month, without card
 * debt that rolls before it), with no All/Cash choice; null covers it all: in a later month with rolling
 * on, all but the card debt that rolls before it (rollsBefore; coverFrom leaves it out the same way).
 * Opened for the payoff category alone it's the "Fund card debt" sheet: the category holds card debt, it
 * isn't overspent, so the wording says fund, not cover. limit: fund at most this much (Accounts' Payments
 * to fund and "Fund minimums": paymentsToFund's amounts); note: a line saying what that amount does.
 * start: 'cash' opens the "Cash part / All" choice on the cash part (the Budget row's Cover: only what has
 * left the bank is covered unless All is picked); otherwise it opens on All.
 */
/**
 * The one line that says part of a cash part was on a card paid since: "$100.00 of this was on Visa
 * Demo, which has been paid since: it needs covering now." paid: { acctId: cents } (overspendSplit's,
 * or several categories' added up). Nothing when there's none.
 */
export function PaidSince({ data, paid }) {
  const l = Object.entries(paid || {}).filter(([, c]) => c > 0).sort((a, b) => b[1] - a[1]);
  if (!l.length) return null;
  const name = id => data.accounts.find(a => a.id === id)?.name || 'a card';
  return <>{l.map(([id, c], i) => <Fragment key={id}>{i > 0 && (i === l.length - 1 ? ' and ' : ', ')}<span class="money">{fmt(c)}</span>{i ? '' : ' of this was'} on {name(id)}</Fragment>)}, which {l.length < 2 ? 'has' : 'have'} been paid since: it needs covering now.</>;
}

export function CoverSheet({ data, month, ids, ui, onClose, onDone, part: only = null, limit = null, note = null, start = null }) {
  useModal(onClose);
  const [busy, setBusy] = useState(false);
  const [part, setPart] = useState(start === 'cash' ? 'cash' : 'all');   // 'all' | 'cash': leave the card part to roll at month end
  const [unfold, setUnfold] = useState(false);   // before-payday money shown
  const [hint, setHint] = useState(!hintOff());
  const [confirm, setConfirm] = useState(null);   // { item | goal, parts? }: the confirm step
  const [remind, setRemind] = useState(true);
  const v = monthView(data, month);
  const rows = v.groups.flatMap(g => g.rows);
  const over = ids.map(id => rows.find(r => r.id === id)).filter(r => r && r.available < 0);
  const total = over.reduce((s, r) => s - r.available, 0);
  // The card part can wait: at month end it moves to the payoff category (when that's on).
  const cardPart = Object.fromEntries(over.map(r => [r.id, cardPartOfOverspend(data, month, r)]));
  // Whole categories, in a later month with rolling on: card debt that rolls to the payoff category at
  // the end of an earlier month isn't covered here (covering it would be set aside twice once it rolls).
  const early = only ? [] : over.map(r => rollsBefore(data, month, r.id, null, r.available));
  const earlyTotal = early.reduce((s, e) => s + e.total, 0);
  const earlyByWhen = {};
  for (const e of early) for (const [m, x] of Object.entries(e.byWhen)) earlyByWhen[m] = (earlyByWhen[m] || 0) + x;
  // What each category's ledger has that can be covered here, by part (whether or not card overspending
  // rolls): in a later month with rolling on, once the rolls before it have run (coverableLedger).
  const ledger = Object.fromEntries(over.map(r => [r.id, coverableLedger(data, month, r.id, r.available)]));
  const coverable = total - earlyTotal;
  // Several categories (Money check's Cover all): each one's coverable amount, as the heading's total
  // counts it; one with nothing to cover here (all card debt that rolls first) isn't listed.
  const overHere = over.map((r, i) => ({ r, amount: -r.available - (early[i]?.total || 0) })).filter(x => x.amount > 0);
  // The card part and the cash part that can be covered here (the cash part is all of it when the card
  // part doesn't wait for a roll: rolling off, or none on cards).
  const waits = over.map((r, i) => cardPart[r.id] > 0 || early[i]?.total > 0);
  const cardHere = over.reduce((s, r, i) => s + (waits[i] ? ledger[r.id].card : 0), 0);
  const cashOf = over.map((r, i) => (waits[i] ? ledger[r.id].cash : -r.available));
  const cashHere = cashOf.reduce((s, x) => s + x, 0);
  // One part only: what each category's ledger has on that part.
  const onlyCard = only?.card || null;
  const caps = only ? Object.fromEntries(over.map(r => [r.id, onlyCard ? Math.min(ledger[r.id].byCard[onlyCard] || 0, only.cap ?? Infinity) : ledger[r.id].cash]))
    : part === 'cash' && cardHere > 0 ? Object.fromEntries(over.map((r, i) => [r.id, cashOf[i]])) : null;
  const payoffCat = data.categories.find(c => c.id === rollSettings(data).payoff);
  // The payoff category on its own: funding card debt (optionally only `limit` of it).
  const fund = !only && over.length === 1 && over[0].id === payoffCat?.id;
  const left = only || (part === 'cash' && cardHere > 0) ? Object.values(caps).reduce((s, x) => s + x, 0) : fund && limit > 0 ? Math.min(coverable, limit) : coverable;
  const Verb = fund ? 'Fund' : 'Cover';
  // "Funded $35.00 into Card payoff from Ready to assign." (the amount: a Fund is often only part of the debt).
  const doneToast = (names, then) => (fund ? coverToast(what, names, then).replace(/^Covered /, `Funded ${fmt(left)} into `) : coverToast(what, names, then));
  const payoffName = payoffCat?.name || 'your payoff category';
  const t0 = today();
  // An earlier month's page: today's sources, each limited to what the category has kept since that month
  // (coverSourcesPast), so a take never leaves a later month below $0.00. A source cut that way says so
  // beside what the category has today (`only`).
  const pastPage = month < t0.slice(0, 7), pageMon = monthLabel(month).split(' ')[0];
  const src = pastPage ? coverSourcesPast(data, month, { exclude: ids, t0 }) : coverSources(data, month, v, { exclude: ids, t0 });
  const rta = readyToAssign(data, month);   // an earlier month's overspending is covered from today's Ready to assign
  const rtaCovers = rta >= left;
  const sug = !rtaCovers ? suggestCover(src, left, rta) : null;
  const showSug = sug && (sug.parts.length > 1 || sug.item);
  const nextName = monthLabel(addMonths(month, 1)).split(' ')[0];
  const what = over.length === 1 ? over[0].name : `${over.length} categories`;
  const cat = id => data.categories.find(c => c.id === id);
  const icon = id => { const i = catIcon(data, cat(id)); return i ? i + ' ' : ''; };
  const pd = src.payday, pdDays = pd ? daysFrom(t0, pd.date) : 0;

  const finish = (used, msg) => {
    if (used >= left) { ui.toast(msg); onDone && onDone(); onClose(); }
    else { ui.toast(`${fmt(used)} ${fund ? 'funded' : 'covered'}. ${fmt(left - used)} still to ${fund ? 'fund' : 'cover'}.`); setConfirm(null); }
  };
  // One source, one tap (free money): as before.
  const take = async (s, have, name) => {
    const amount = Math.min(have, left);
    setBusy(true);
    try {
      await coverFrom(data, month, over.map(r => r.id), s, amount, fund ? `Funded ${fmt(amount)} into ${what} from ${name}` : `Covered ${fmt(amount)} of ${what} from ${name}`, caps, onlyCard);
      if (amount >= left) { ui.toast(doneToast([name])); onDone && onDone(); onClose(); }
      else ui.toast(`${fmt(amount)} from ${name}. ${fmt(left - amount)} still to ${fund ? 'fund' : 'cover'}.`);
    } finally { setBusy(false); }
  };
  // Several parts (or a set-aside source) as one change.
  const takeMany = async (parts, toastMsg, refills = []) => {
    const merged = [];
    for (const p of parts) { const m = merged.find(x => x.src === p.src); if (m) m.amount += p.amount; else merged.push({ src: p.src, amount: p.amount }); }
    const amount = merged.reduce((s, p) => s + p.amount, 0);
    const names = and(parts.map(p => p.name).filter((n, i, a) => a.indexOf(n) === i));
    setBusy(true);
    try {
      const used = await coverFromMany(data, month, over.map(r => r.id), merged, fund ? `Funded ${fmt(amount)} into ${what} from ${names}` : `Covered ${fmt(amount)} of ${what} from ${names}`, caps, { refills, card: onlyCard });
      finish(used, toastMsg);
    } finally { setBusy(false); }
  };

  if (!total) return null;

  // A closed month's assignments are locked: nothing here may write into it (the month-end roll can,
  // but that doesn't go through this sheet).
  if (isClosedMonth(data, month)) {
    return sheet(fund ? 'Fund card debt' : `Cover ${what}`, <>
      <div class="row between"><b class="ttl">{monthLabel(month)} is closed</b><button class="ghost" onClick={onClose}>Close</button></div>
      <span class="head">Its assignments are locked, so {fund ? "card debt can't be funded in it" : "its overspending can't be covered here"}. Reopen it under Settings › Budget rules if you need to change it.</span>
      <div class="row"><button class="primary" style="flex:1" onClick={onClose}>OK</button></div>
    </>);
  }

  // ---- The confirm step: taking set-aside money or a savings goal ------------------------------
  if (confirm) {
    const back = () => setConfirm(null);
    const head = title => (
      <div class="row between cfhead">
        <button class="ghost backbtn" onClick={back} aria-label="Back to the list">‹ Back</button>
        <button class="ghost" onClick={onClose}>Cancel</button>
        <b class="ttl">{moneyText(title)}</b>
      </div>
    );
    const box = (id, name, now, took) => (
      <div class="sum">
        <div class="ln"><span>{icon(id)}{name} now</span><span class="money">{fmt(now)}</span></div>
        <div class="ln"><span>{Verb}s {over.length === 1 ? icon(over[0].id) : ''}{what}</span><span class="money">−{fmt(took)}</span></div>
        <div class="ln tot"><span>{name} after</span><span class="money">{fmt(now - took)}</span></div>
      </div>
    );
    const still = took => (took >= left ? null : fund ? <span class="short"><b class="money">{fmt(left - took)}</b> of it would still be left to fund.</span>
      : <span class="short">{what} would still be <b class="money">{fmt(left - took)}</b> overspent.</span>);

    if (confirm.goal) {
      const g = confirm.goal, t = Math.min(g.amount, left);
      return sheet(`Take from ${g.name}`, <>
        {head(`Take ${fmt(t)} from ${g.name}?`)}
        <span class="short">It's saved toward <span class="money">{fmt(g.target)}</span>{g.goal_date ? ` by ${monYear(g.goal_date)}` : ''}. Taking it sets the goal back <span class="money">{fmt(t)}</span>.</span>
        {box(g.id, g.name, g.had ?? g.amount, t)}
        {still(t)}
        <div class="btns"><button class="primary" disabled={busy} onClick={() => takeMany([{ src: g.id, name: g.name, amount: t }], doneToast([g.name]))}>Take <span class="money">{fmt(t)}</span> from {g.name}</button></div>
      </>);
    }

    const it = confirm.item;
    const parts = confirm.parts || [{ src: it.id, name: it.name, amount: Math.min(it.amount, left) }];
    // catTake: all that leaves the category (its free part too), keptPart: what comes from its bill's money.
    const { catTake, keptPart, freePart, others, covered } = confirmTakes(it, parts);
    const itemTake = keptPart || catTake;
    const toastFor = then => doneToast(parts.map(p => p.name), then);
    const short = shortAfter(it, catTake), newShort = short - shortAfter(it, 0);
    const daily = it.kind === 'daytoday';

    if (it.bucket === 'before') {
      const n = daysFrom(t0, it.due);
      return sheet(daily ? `${it.name} is needed before payday` : `${it.name}'s bill comes before payday`, <>
        {head(daily ? `${it.name} is needed before payday` : `${it.name}'s bill comes before payday`)}
        <div class="amberwarn" role="alert"><span aria-hidden="true" style="font-size:18px">⚠︎</span>
          {daily
            ? <span><b>{it.name} is used day to day until payday, {dshort(pd.date)}, {inDays(pdDays)}.</b>If you take the <span class="money">{fmt(itemTake)}</span>, that leaves <span class="money">{fmt(Math.max(0, it.amount - itemTake))}</span> for {it.name} until then.</span>
            : <span><b>The bill is due {dshort(it.due)}, {inDays(n)}.</b>Payday isn't until {dshort(pd.date)}. If you take the <span class="money">{fmt(itemTake)}</span>, the bill will be <span class="money">{fmt(short)}</span> short and you'd need to find it somewhere else {n <= 0 ? 'today' : `before ${wkLong(it.due)}`}.</span>}
        </div>
        {box(it.id, it.name, it.available, catTake)}
        {still(covered)}
        <div class="btns">
          <button class="primary" onClick={back}>Choose somewhere else</button>
          <button class="outline" disabled={busy} onClick={() => takeMany(parts, toastFor())}>Take <span class="money">{fmt(itemTake)}</span> anyway</button>
        </div>
      </>);
    }

    // After payday (or no paydays set): say what it does to the bill, and offer the payday reminder.
    const canRemind = it.bucket === 'after' && newShort > 0;
    const doTake = () => takeMany(parts, toastFor(canRemind && remind ? `Put ${fmt(newShort)} back after payday.` : ''),
      canRemind && remind ? [{ id: uuid(), cat: it.id, amount: newShort, by: it.due, payday: pd.date, created: t0, bill: it.bill, sid: it.sid || null, occ: it.occ || null, to: over.map(r => r.id) }] : []);
    return sheet(`Take from ${it.name}`, <>
      {head(`Take ${fmt(catTake)} from ${it.name}?`)}
      {freePart > 0 && keptPart > 0 && <span class="short"><span class="money">{fmt(freePart)}</span> of it is free and <span class="money">{fmt(keptPart)}</span> comes from the money kept {daily ? 'for day-to-day spending' : <>for its <b>{dshort(it.due)}</b> bill</>}.</span>}
      {others.length > 0 && <span class="short">With {moneyText(and(others.map(p => `${p.name} ${fmt(p.amount)}`)))}, {freePart > 0 && keptPart > 0 ? 'also free' : `which ${others.length === 1 ? 'is' : 'are'} free`}, that covers <span class="money">{fmt(covered)}</span>.</span>}
      {box(it.id, it.name, it.available, catTake)}
      {daily
        ? <span class="short">{short > 0 ? <>That leaves <span class="money">{fmt(Math.max(0, it.amount - itemTake))}</span> of {it.name}'s <span class="money">{fmt(it.bill)}</span> for the rest of its month.</> : <>{it.name} still has its <span class="money">{fmt(it.bill)}</span>.</>}</span>
        : <span class="short">{short > 0 ? <>{it.name} will be <b class="money">{fmt(short)} short</b> for its <span class="money">{fmt(it.bill)}</span> bill on <b>{dshort(it.due)}</b>.</> : <>{it.name} still has its <span class="money">{fmt(it.bill)}</span> for the bill on <b>{dshort(it.due)}</b>.</>}</span>}
      {it.bucket === 'after' && <div class="info" role="note"><span aria-hidden="true">💵</span><span>Payday is <b>{dshort(pd.date)}</b>, {daysFrom(pd.date, it.due)} day{daysFrom(pd.date, it.due) === 1 ? '' : 's'} before the bill. That's time to put it back.</span></div>}
      {canRemind && <label class="chk"><input type="checkbox" checked={remind} onChange={e => setRemind(e.target.checked)} />Remind me on payday to refill {it.name}</label>}
      {still(covered)}
      <div class="btns"><button class="primary" disabled={busy} onClick={doTake}>{moneyText(others.length ? `${Verb} ${fmt(covered)} this way` : `Take ${fmt(catTake)} from ${it.name}`)}</button></div>
    </>);
  }

  // ---- The list ---------------------------------------------------------------------------------
  const act = (have, risky) => (
    <span class={'act' + (risky ? ' risk' : '')}>{moneyText(have >= left ? `${Verb} ${fmt(left)}` : `Take ${fmt(have)}`)}{risky && <small>⚠︎ Risky</small>}</span>
  );
  // Rows render through CoverRow (a module-level component), so a re-render (a toast, say) doesn't
  // remount them and lose TalkBack focus.
  const rowCtx = { busy, icon, act };
  const pickItem = it => setConfirm({ item: it });
  const itemSub = it => (it.kind === 'daytoday' ? `${fmt(it.amount)} kept · used day to day` : `${fmt(it.amount)} ${it.free > 0 || it.keptBefore > 0 ? 'kept ' : ''}for its bill`);
  const before = src.before, beforeSum = before.reduce((s, x) => s + x.amount, 0);
  const anyAbove = rta > 0 || src.free.length > 0;
  const nothing = rta <= 0 && !src.free.length && !src.items.length && !src.goals.length;

  // One part: what it is, and what stays on the cards.
  const acctName = id => data.accounts.find(a => a.id === id)?.name || 'the card';
  const onlyLine = () => {
    if (onlyCard) return `The part on ${acctName(onlyCard)}.`;
    const byCard = {};
    for (const r of over) for (const [id, x] of Object.entries(ledger[r.id].byCard)) byCard[id] = (byCard[id] || 0) + x;
    const stay = Object.entries(byCard).filter(([, x]) => x > 0).sort((a, b) => b[1] - a[1]).map(([id, x]) => `${fmt(x)} on ${acctName(id)}`);
    return `The cash or debit part.${stay.length ? ` ${and(stay)} ${stay.length === 1 ? 'stays on the card' : 'stay on the cards'}.` : ''}`;
  };
  // Card purchases the card has been paid for since: part of the cash to cover (overspendSplit's paid part).
  const paid = {};
  if (!onlyCard) for (const r of over) for (const [id, x] of Object.entries(ledger[r.id].paid || {})) paid[id] = (paid[id] || 0) + x;
  const paidLine = Object.values(paid).some(x => x > 0);

  // Card debt left out because it rolls before this month: how much, and when it moves.
  const rollsOutLine = () => {
    const pIcon = payoffCat ? icon(payoffCat.id) : '';
    return `${fmt(earlyTotal)} on cards moves to ${pIcon}${payoffName} ${rollWhenPhrase(earlyByWhen)}, so it isn't covered here.`;
  };

  return sheet(fund ? 'Fund card debt' : `Cover ${what}`, <>
    {fund ? <>
      <div class="row between"><b class="ttl">{left < coverable ? <>Fund <span class="money">{fmt(left)}</span> of card debt</> : 'Fund card debt'} <Help k="cover" /></b><button class="ghost" onClick={onClose}>Cancel</button></div>
      <span class="head">{what} holds <span class="money">{fmt(total)}</span> of card debt{month !== today().slice(0, 7) ? ` in ${monthLabel(month)}` : ''}.{coverable > 0 && ' Where should the money come from?'}</span>
      {note && <span class="head fundnote" role="note">{moneyText(note)}</span>}
    </> : only ? <>
      <div class="row between"><b class="ttl">Cover <span class="money">{fmt(left)}</span> of {what}</b><button class="ghost" onClick={onClose}>Cancel</button></div>
      <span class="head">{moneyText(onlyLine())}</span>
      {paidLine && <span class="head" role="note"><PaidSince data={data} paid={paid} /></span>}
    </> : <>
      <div class="row between"><b class="ttl">{coverable > 0 ? <>Cover <span class="money">{fmt(coverable)}</span> overspent</> : 'Nothing to cover here'} <Help k="cover" /></b><button class="ghost" onClick={onClose}>Cancel</button></div>
      <span class="head">{moneyText(over.length === 1 || !overHere.length ? `${over.length === 1 ? over[0].name : what} ${over.length === 1 ? 'is' : 'are'} overspent in ${monthLabel(month)}.` : overHere.map(x => `${x.r.name} ${fmt(-x.amount)}`).join(' · '))}{coverable > 0 && ' Where should the money come from?'}</span>
      {earlyTotal > 0 && <span class="head rollsout" role="note">{moneyText(rollsOutLine())}</span>}
      {paidLine && <span class="head" role="note"><PaidSince data={data} paid={paid} /></span>}
    </>}
    {!only && cardHere > 0 && <>
      <div class="seg" role="group" aria-label="How much to cover">
        <button class={part === 'cash' ? 'on' : ''} aria-pressed={part === 'cash'} onClick={() => setPart('cash')}>{moneyText(cashHere > 0 ? `Cash part ${fmt(cashHere)}` : 'Leave it on the card')}</button>
        <button class={part === 'all' ? 'on' : ''} aria-pressed={part === 'all'} onClick={() => setPart('all')}>All <span class="money">{fmt(coverable)}</span></button>
      </div>
      <span class="head"><span class="money">{fmt(cardHere)}</span> of it was on a credit card. {part === 'cash' ? `That part stays on the card: at the end of the month it moves to ${payoffName}, and your debt plan pays it.` : 'Covering it now sets the money aside to pay that card.'}</span>
    </>}
    {left === 0 ? <div class="row"><button class="primary" style="flex:1" onClick={onClose}>OK, leave it</button></div> : <>
      {pd && <div class="paynote" role="note"><span class="ic" aria-hidden="true">💵</span><span>Next payday: <b>{dshort(pd.date)}</b> <span class="head">· {inDays(pdDays)}</span></span></div>}
      {src.current && !src.hasPaydays && hint && !rtaCovers && (
        <div class="payhint" role="note"><span class="t">💵 Set your paydays to see which bills can wait.</span>
          <a href="#/forecast" onClick={e => { e.preventDefault(); onClose(); setTimeout(() => nav('#/forecast'), 250); }}>Set paydays</a>
          <button class="x" aria-label="Don't show this again" onClick={() => { try { localStorage.setItem(HINT_KEY, '1'); } catch {} setHint(false); }}>✕</button>
        </div>
      )}
      {showSug && (
        <div class="suggest-card">
          <span class="eyebrow">{sug.item ? `↻ ${Verb}s it, with one bill to refill after payday` : `✓ ${Verb}s it without touching a bill`}</span>
          <div>
            {sug.parts.map(p => <div class="ln"><span>{p.src === 'rta' ? '' : icon(p.src)}{p.name}{p.split && <span class="head"> (free part)</span>}{p.item && <span class="head"> (bill {dshort(p.item.due)}, after payday)</span>}</span><span class="money">{fmt(p.amount)}</span></div>)}
            <div class="ln tot"><span>Total</span><span class="money">{fmt(sug.total)}</span></div>
          </div>
          {sug.item && <span class="head">…and <span class="money">{fmt(sug.parts.find(p => p.item).amount)}</span> from {sug.item.name}, bill {md(sug.item.due)}, after payday. You'll be asked first.</span>}
          <button class="primary" disabled={busy} onClick={() => (sug.item ? setConfirm({ item: sug.item, parts: sug.parts }) : takeMany(sug.parts, doneToast(sug.parts.map(p => p.name))))}>{Verb} <span class="money">{fmt(sug.total)}</span> this way</button>
        </div>
      )}
      {showSug && <span class="eyebrow" style="margin-top:6px">Or take it from one place</span>}
      <div class="tl">
        {rta > 0 && <CoverRow ctx={rowCtx} when="Free" name="Ready to assign" sub={`${fmt(rta)} not given a job yet`} have={rta} onClick={() => take('rta', rta, 'Ready to assign')} />}
        {!rtaCovers && <>
          {src.free.map(f => <CoverRow ctx={rowCtx} key={'f' + f.id} when="Free" id={f.id} name={f.name} have={f.amount} sub={f.only ? `Only ${fmt(f.amount)} of its ${fmt(f.available)} can be taken in ${pageMon}` : f.split ? `${fmt(f.amount)} of ${fmt(f.available)} is free` : `${fmt(f.amount)} · nothing planned`} onClick={() => take(f.id, f.amount, f.name)} />)}

          {/* Paydays set: before payday folded away, then the payday line, then what can wait. */}
          {pd && before.length > 0 && (unfold ? (
            <section class="soonzone" aria-label="Needed before payday">
              <div class="zhd"><span class="zt">⚠︎ Needed before payday</span>
                <span class="zs">Spent or billed in the next {pdDays === 1 ? 'day' : `${pdDays} days`}. Use only if nothing above is enough.</span></div>
              {before.map(it => {
                const daily = it.kind === 'daytoday', n = daysFrom(t0, it.due), t = Math.min(it.amount, left);
                const eff = daily ? `Taking it leaves ${fmt(it.amount - t)} for ${it.name} until payday` : `Taking it leaves the bill ${fmt(shortAfter(it, t))} short`;
                return (
                  <button class="srow" key={'b' + it.id + it.due} disabled={busy} onClick={() => pickItem(it)}
                    aria-label={`${it.name}: ${daily ? `used day to day, ${fmt(it.amount)} kept, ${daysAway(n)} to payday` : `bill ${dlong(it.due)}, ${inDays(n)}, ${fmt(it.amount)} kept`}. ${eff}. ${t >= left ? Verb : 'Take'} ${fmt(t)}, risky.`}>
                    <span class="cd" aria-hidden="true"><b>{Math.max(0, n)}</b><span>{n === 1 ? 'day' : 'days'}</span></span>
                    <span class="col" style="min-width:0;gap:2px"><span class="nm">{icon(it.id)}{it.name}</span><span class="sub">{moneyText(daily ? `Used day to day · ${fmt(it.amount)} kept` : `Bill ${dshort(it.due)} · ${fmt(it.amount)} kept`)}</span></span>
                    <span class="sact"><span>{t >= left ? Verb : 'Take'} <span class="money">{fmt(t)}</span></span><small>⚠︎ Risky</small></span>
                    <span class="effect"><span aria-hidden="true">↳</span> {moneyText(eff)}</span>
                  </button>
                );
              })}
              <button class="unfold" aria-expanded="true" onClick={() => setUnfold(false)}>Hide them <span aria-hidden="true">▴</span></button>
            </section>
          ) : (
            <section class="soonzone folded" aria-label="Needed before payday, hidden">
              <div class="zhd"><span class="zt">⚠︎ {before.length} {anyAbove ? 'more ' : ''}{before.length === 1 ? 'is' : 'are'} needed before payday · <span class="money">{fmt(beforeSum)}</span>{before.length > 1 ? ' together' : ''}</span>
                <span class="zs">{and(before.map(it => `${icon(it.id)}${it.name} (${it.kind === 'daytoday' ? 'used day to day' : `bill ${dshort(it.due)}`})`))}. Use only if nothing else is enough.</span></div>
              <button class="unfold" aria-expanded="false" onClick={() => setUnfold(true)}>Show them anyway <span aria-hidden="true">▾</span></button>
            </section>
          ))}
          {pd && (
            <div class="paydiv2" role="separator" aria-label={`Payday ${dlong(pd.date)}, ${daysAway(pdDays)}`}>
              <span class="ln" /><span class="pt">💵 Payday · {dshort(pd.date)} <span class="gap">· {daysAway(pdDays)}</span></span><span class="ln" />
            </div>
          )}
          {pd && src.after.length > 0 && <div class="afterhd">✓ Bills below come after payday, so you can refill them first</div>}
          {pd && src.after.map(it => <CoverRow ctx={rowCtx} key={'a' + it.id + it.due} when={<When iso={it.due} />} id={it.id} name={it.name} have={it.amount} sub={itemSub(it)}
            tag={<span class="tag later">↻ Refill after payday</span>} onClick={() => pickItem(it)} />)}

          {/* No paydays: set-aside money by date. */}
          {!pd && src.items.map(it => <CoverRow ctx={rowCtx} key={'s' + it.id + (it.due || '')} when={it.due ? <When iso={it.due} /> : <>Day to<br />day</>} id={it.id} name={it.name} have={it.amount} sub={itemSub(it)} onClick={() => pickItem(it)} />)}

          {src.goals.map(g => <CoverRow ctx={rowCtx} key={'g' + g.id} when={<>Savings{g.goal_date && <><br />{monYear(g.goal_date)}</>}</>} id={g.id} name={g.name} have={g.amount}
            sub={g.only ? `Only ${fmt(g.amount)} of its ${fmt(g.had)} can be taken in ${pageMon}` : `${fmt(g.amount)} toward ${fmt(g.target)}`} onClick={() => setConfirm({ goal: g })} />)}
          {nothing && <span class="head">{pastPage ? `No category has money that can be taken in ${pageMon}.` : 'No category has money to spare this month.'}</span>}
        </>}
      </div>
      {!rtaCovers && <div class="coverlast">
        <button class="pick coverpick" disabled={busy} onClick={() => take('next', left, `${nextName}'s money`)}>
          <span class="col" style="min-width:0"><b>Take from {nextName}'s money</b>{/* Funding: no figure for next month's Ready to assign. With a payment dated next month that goes beyond
                what is set aside then, that page can fall by a different amount; this month's figures are exact. */}
            <span class="head">{fund ? <>Funds it now; it comes out of {nextName}'s money</> : pastPage && addMonths(month, 1) < t0.slice(0, 7) ? <>Covers it all now; <span class="money">{fmt(left)}</span> comes out of {nextName}'s money</> : <>Covers it all now; <span class="money">{fmt(left)}</span> comes off {nextName}'s Ready to assign</>}</span></span>
          <span class="money" style="font-weight:600;flex:none">{Verb} {fmt(left)}</span>
        </button>
      </div>}
    </>}
  </>);

  function sheet(label, body) {
    return createPortal((
      <div class="scrim">
        <div class={'sheet coversheet' + (confirm ? ' confirm' : '')} role="dialog" aria-modal="true" aria-label={label}>
          <div class="handle" />
          {body}
        </div>
      </div>
    ), document.body);
  }
}
