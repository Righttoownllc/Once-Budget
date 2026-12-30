import { createPortal } from 'preact/compat';
import { Fragment } from 'preact';
import { PaydayCheck } from './Forecast.jsx';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Shell, useUI, useModal, useSheetFocus, nav } from '../main.jsx';
import { monthView, readyView, readyToAssign, ym, today, addDays, addMonths, monthLabel, fmt, parseMoney, readMoney, HOLD, dayLabel, goalNeed, goalProgress, monthsUntil, balances, coverageAll, coverageAsOf, newestFirst } from '../budget.js';
import { assign, put, remove, restore, beginBatch, endBatch, haptic, canChangeAll, setPref } from '../store.js';
import { SearchResults } from './Search.jsx';
import { CoverSheet, PaidSince } from './Cover.jsx';
import { Review } from './Review.jsx';
import { ask, tell } from '../dialog.js';
import { Roll } from './Roll.jsx';
import { Empty } from './Empty.jsx';
import { SetupCard } from './Setup.jsx';
import { Editor } from './Scheduled.jsx';
import { Glance } from './Fun.jsx';
import { Icon, IconField, NameField } from './IconField.jsx';
import { catIcon } from '../icons.jsx';
import { Dashboard, useWidth, WIDE_MIN } from './Dashboard.jsx';
import { overPlan, planCheck, notDupKey, rowCover } from '../features.js';
import { isClosedMonth, ageOfMoney, moneyCheck, pace, fillToTargets, assignLikeLastMonth, rolloverCheck, dueScheduled, postScheduled, skipScheduled, autoPostDue, perBudget, autoRoll, coverFrom, spendSplit, rollSettings, rollsBefore, coverableLedger, rollWhens, rollWhenText, rollWhenPhrase, rollLeftover, statusTiles, overspendParts, clearStaleBorrow, borrowItems, undoBorrow, coverNotes, goCat, liveRefills, refillFrom, paymentsToFund, payoffSetAside, payoffShift, payoffShiftLine, takeBackFromPayoff, takeTile, fundNote, assignedAfterAdd, payoffMatched, payoffTakeable, payoffFundable, payoffBorrowed, payoffRepayLine, takeBackWhere } from '../features.js';
import { Help } from './Info.jsx';
import { TakeBackSheet } from './TakeBack.jsx';
import { staleTips, TIP_REMIND_DAYS } from '../tips.js';
import { TipClear } from './TipClear.jsx';
import { Select } from './Pick.jsx';
import { moneyMask, moneyText } from '../money.jsx';
import { payFunding, payFundPlan, payFundAfter, payFundToast, payFundNote, fundPayday, payAhead, payDatesText, payBillDates, payShortDay, payWaitsText, payBeyondWhy, payAheadWhy, payPart, payWhere, payAssign, payMonthNames, SPLIT_KEY, AHEAD_KEY } from '../payfund.js';
import { payShort } from '../paydays.js';
import { PaySheet } from './PaySchedule.jsx';

// Which categories and in what order: 'remaining' (lowest left first, default), 'spent' (most first)
// or 'groups' (everything, by group). The first two flatten groups into one list and hide unused ones.
const SORT_KEY = 'budget.catSort';
const loadSort = () => { try { const s = localStorage.getItem(SORT_KEY); return s === 'spent' || s === 'groups' || s === 'needs' ? s : 'remaining'; } catch { return 'remaining'; } };
const spentOf = r => -Math.min(0, r.activity);
// The group rename box's size (characters): the name plus room to type, at least the old box's width.
// The browser sizes a box by a wide average character, so 0.8 per letter is about the name's real width.
const grpSize = name => Math.max(16, Math.ceil(String(name || '').length * 0.8) + 2);

export function Budget({ data }) {
  const view = 'list';   // categories are always a list (the Tiles view was removed in 1.49)
  const [sortPref, setSortState] = useState(loadSort());
  const [needEdit, setNeedEdit] = useState(null);
  const [renamingGroup, setRenamingGroup] = useState(null);
  // Income card: one line until opened (remembered on this device).
  const [incomeOpen, setIncomeOpen] = useState(() => { try { return localStorage.getItem('budget.incomeOpen') === '1'; } catch { return false; } });
  const setIncomeOpenS = o => { setIncomeOpen(o); try { localStorage.setItem('budget.incomeOpen', o ? '1' : '0'); } catch {} };   // Needs list: { id, amount, type, date } being edited
  const setSort = k => { setSortState(k); setTileS(null); setPin(null); setDone(null); try { localStorage.setItem(SORT_KEY, k); } catch {} };
  const ui = useUI();
  const [month, setMonth] = useState(ym());
  const [openCat, setOpenCat] = useState(null);
  const [holdOpen, setHoldOpen] = useState(false);
  const [adding, setAdding] = useState(null);
  const [checkOpen, setCheckOpen] = useState(false);
  const [roll, setRoll] = useState(null);
  const [covering, setCovering] = useState(null);   // { month, ids, part?, pin?, all?, done? }: the Cover sheet
  // Counts closed "Cover all cash" sheets, so the Cash to cover list can put focus somewhere sensible
  // (its button may have gone with the emptied list).
  const [allDone, setAllDone] = useState(0);
  const [q, setQ] = useState('');
  // The header's status tiles filter the list: 'cash', 'card' or 'check' (null: every category). The
  // filter belongs to this screen, not to a row, so it outlives the category and Cover sheets. It ends on
  // Show all, tapping the selected tile again, another month, a sort tab, or leaving the Budget tab
  // (this component unmounts). pin: { id, at, assigned, tile }, a category kept in the filtered list
  // while its sheet (or the Cover sheet opened from its row) is open, even once covered, so the sheet
  // never vanishes mid-flow; done: the same once closed, for the "cash covered" line (shown only when
  // the category has left the list and its assigned changed, so a plain close or an Undo shows nothing).
  const [tile, setTileS] = useState(null);
  const [pin, setPin] = useState(null);
  const [done, setDone] = useState(null);
  const endFilter = () => { setTileS(null); setPin(null); setDone(null); };
  useEffect(endFilter, [month]);
  // Another screen asked for one of the tiles' lists (Accounts' "Cover overspending ›": goTile): open on
  // it. After the effect above, so its reset on the first draw doesn't undo it.
  useEffect(() => {
    const go = () => { const k = takeTile(); if (k) { setTileS(k); setOpenCat(null); setQ(''); } };
    go();
    addEventListener('budget:gotile', go);
    return () => removeEventListener('budget:gotile', go);
  }, []);
  // Links between categories (where a cover came from, what a borrow covered): open that category.
  useEffect(() => {
    const go = e => {
      const { id, month: m } = e.detail || {};
      if (m) setMonth(m);
      setQ('');
      endFilter();
      if (sortPref === 'needs') setSort('remaining');
      setOpenCat(id);
      // Then focus goes to the category's sheet: the link that was tapped may be gone (another month's
      // page shows other actions), which would leave focus on the page behind.
      setTimeout(() => {
        document.getElementById('cat-' + id)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        document.querySelector('.sheet.catdetail')?.focus({ preventScroll: true });
      }, 150);
    };
    addEventListener('budget:gocat', go);
    return () => removeEventListener('budget:gocat', go);
  }, [sortPref]);
  ui.search = term => { setQ(term); setOpenCat(null); window.scrollTo({ top: 0, behavior: 'smooth' }); };
  const [review, setReview] = useState(null);
  // Wide screens show the Budget tab as a dashboard. With a Category detail widget, tapping a
  // category fills that widget instead of opening the category inline.
  const wide = useWidth() >= WIDE_MIN;
  const [hasDetail, setHasDetail] = useState(false);
  const side = wide && hasDetail;
  useEffect(() => {
    const seen = (() => { try { return localStorage.getItem(perBudget('budget.reviewedMonth')); } catch { return null; } })();
    const prev = addMonths(ym(), -1);
    const hasPrev = data.txs.some(t => t.date.slice(0, 7) === prev);
    (async () => {
      // Month-end roll of card overspending first, so the "ended overspent" prompt only lists what stays
      // (cash/debit overspending, which never rolls).
      const r = await autoRoll(data).catch(() => ({ after: data }));
      if (r.notice) tell(r.notice, { title: 'Card overspending' });
      else if (r.rolled) ui.toast(`Rolled ${fmt(r.rolled)} of card overspending into ${data.categories.find(c => c.id === data.prefs?.payoff_category_id)?.name || 'your payoff category'}`, { plain: true, auto: { kind: 'roll' } });
      if (hasPrev && seen !== prev) { setReview(prev); try { localStorage.setItem(perBudget('budget.reviewedMonth'), prev); } catch {} }
      else setRoll(rolloverCheck(r.after));
    })();
    autoPostDue(data).then(n => n && ui.toast(`${n} scheduled transaction${n === 1 ? '' : 's'} posted`, { auto: { kind: 'scheduled' } }));
  }, []);

  // "Fund minimums" (covering.minimums): what the minimums still need, from the data as it is now, so
  // after a source that only had part of it the sheet stays open for the rest; funded, it closes.
  const minP = covering?.minimums ? paymentsToFund(data, covering.month) : null;
  const minLeft = minP ? minP.fundAll : 0;
  useEffect(() => { if (covering?.minimums && !minLeft) setCovering(null); }, [covering, minLeft]);
  const v = monthView(data, month);
  // Ready to assign as this page shows it: an earlier month's page shows today's (readyView), with the
  // held and borrowed notes that belong to that figure. This month and later: rv is v.
  const rv = readyView(data, month), rta = rv.ready_to_assign, past = rv.month !== month;
  const rtaNext = monthLabel(addMonths(rv.month, 1)).split(' ')[0], rtaPrev = monthLabel(addMonths(rv.month, -1)).split(' ')[0];
  const anyUsed = v.groups.some(g => g.rows.some(r => r.assigned || r.activity || r.available));
  const sort = anyUsed || sortPref === 'needs' ? sortPref : 'groups';
  const mc = moneyCheck(data, month);
  // The status tiles: cash to cover, what's on cards, bookkeeping to check (statusTiles).
  const T = statusTiles(data, month, mc);
  const fixN = moneyCheckFixes(mc, T);
  // Money check's list: what later months took ahead (counted in this month's Ready to assign), and what the list leaves.
  const takenLater = mc.view.ready_to_assign - mc.view.rta_raw - mc.view.borrowed_from_next, left = moneyCheckLeft(mc);
  const setTile = k => { setTileS(k); setPin(null); setDone(null); if (!side) setOpenCat(null); setQ(''); };
  const next = addMonths(month, 1);
  const nextName = monthLabel(next).split(' ')[0];
  const prevName = monthLabel(addMonths(month, -1)).split(' ')[0];
  const isCurrent = month === ym();
  const closed = isClosedMonth(data, month);
  const due = isCurrent ? dueScheduled(data) : [];
  // An earlier month's page leaves the card payoff category out of Fill to targets and Assign like (as its
  // sheet does: money isn't moved into it there), so what they state is what today's Ready to assign falls by.
  const fills = fillToTargets(data, month).filter(f => !past || f.id !== data.prefs?.payoff_category_id);
  const fillTotal = fills.reduce((s, f) => s + f.add, 0);
  // Payday funding (payfund.js): what needs money before the next payday (the fourth tile), and with the
  // share-per-paycheck switch on (PF.on, this month's page only), what this paycheck has to cover.
  const PF = payFunding(data, month, today());
  const [paySheet, setPaySheet] = useState(false);   // "When do you get paid?", from the tile with no pay schedule
  const once = useOnce(data);   // Fund and Fill: one activation at a time, none on figures the page hasn't redrawn yet
  const needN = PF.on ? PF.now.length : fills.filter(f => f.id !== data.prefs?.payoff_category_id).length;   // Needs leaves out the card payoff category
  const copyLast = assignLikeLastMonth(data, month).filter(c => !past || c.id !== data.prefs?.payoff_category_id);
  // "Fill to targets": every category up to its whole-month target.
  const askWhole = async () => {
            const total = fills.reduce((t, f) => t + f.add, 0);
            const list = fills.slice(0, 5).map(f => `• ${f.name}: +${fmt(f.add)}`).join('\n') + (fills.length > 5 ? `\n• …and ${fills.length - 5} more` : '');
            const short = total > rta ? `\n\nThat's ${fmt(total - rta)} more than you have in Ready to Assign (${fmt(rta)}).` : '';
            if (!(await ask(`Assign ${fmt(total)} to ${fills.length} categor${fills.length === 1 ? 'y' : 'ies'} to reach their targets?\n\n${list}${short}`, { title: 'Fill to targets', ok: 'Fill' }))) return false;
            beginBatch('Fill to targets'); try { for (const f of fills) await assign(f.id, month, f.assigned); } finally { endBatch(); } ui.toast(`Filled ${fills.length} categories to target`); return true; };
  const fillWhole = () => once(askWhole);
  // "Fill this check" (the share-per-paycheck switch on): only what this paycheck has to cover, the list
  // under "From this paycheck". The whole month stays one tap away inside its dialog.
  const fillCheck = () => once(async () => {
    const rows = PF.now, total = PF.total, forThis = PF.last ? 'for this paycheck' : 'now', title = fillName(PF);
    const neg = x => (x.kind !== 'bill' && x.beyond > 0 ? `; ${fmt(x.beyond)} of it because Assigned is ${fmt(x.assigned)}` : '');
    const why = x => (x.kind === 'share' ? ` (share ${x.no} of ${x.of} of its ${fmt(x.target)} target${neg(x)})` : x.kind === 'bill' ? ` (bill ${x.dueWas ? `overdue since ${payShortDay(x.dueWas)}` : payShortDay(x.due)}${x.cover > 0 ? `, ${x.cover === x.amount ? 'all' : fmt(x.cover)} of it to cover ${x.cover < x.coverOf ? 'part of ' : ''}its overspending in ${monthLabel(month).split(' ')[0]}` : x.available < 0 && x.amount > (x.ahead || 0) ? `, and ${fmt(-x.available)} overspent` : ''}${x.ahead > 0 ? (x.ahead === x.amount ? `, into ${payMonthNames(x.months.map(q => q.month))}` : `, ${(x.put || x.months).filter(q => !q.here).map(q => `${fmt(q.amount)} of it into ${monthLabel(q.month).split(' ')[0]}`).join(', ')}`) : ''})` : neg(x) ? ` (${neg(x).slice(2)})` : '');
    const list = rows.slice(0, 5).map(x => `• ${x.name}: +${fmt(x.amount)}${why(x)}`).join('\n') + (rows.length > 5 ? `\n• …and ${rows.length - 5} more` : '');
    const short = total > v.ready_to_assign ? `\n\nThat's ${fmt(total - v.ready_to_assign)} more than you have in Ready to Assign (${fmt(v.ready_to_assign)}).` : '';
    const names = [...new Set(PF.later.map(x => x.name))];
    const note = PF.laterTotal > 0 ? `Can wait for a later paycheck: ${fmt(PF.laterTotal)} (${names.slice(0, 4).join(', ')}${names.length > 4 ? ` and ${names.length - 4} more` : ''}).` : '';
    // Money for a bill dated in a later month is assigned in that month: said once for the whole dialog.
    const aheadNames = payMonthNames(PF.aheadBy);
    const into = PF.ahead > 0 ? `\n\n${fmt(PF.ahead)} of this is for bills due in ${aheadNames}: it goes into ${Object.keys(PF.aheadBy).length === 1 ? `${aheadNames}'s` : 'those months\''} Assigned, and comes out of Ready to Assign all the same.` : '';
    // "Whole month instead" fills this month's targets and nothing else: what the Before payday list would still ask for after it is said here.
    const wholePF = fills.length > 0 ? payFunding({ ...data, months: [...data.months.filter(b => !(b.month === month && fills.some(f => f.id === b.category_id))), ...fills.map(f => ({ category_id: f.id, month, assigned: f.assigned }))] }, month, today()) : null;
    const wholeNames = wholePF ? wholePF.now.map(x => x.name) : [];
    const whole = wholePF && wholePF.total > 0 ? `\n\nWhole month instead fills ${monthLabel(month).split(' ')[0]}'s targets only: ${wholePF.ahead === wholePF.total ? `${fmt(wholePF.total)} for bills due in ${payMonthNames(wholePF.aheadBy)} would still need funding` : `the Before payday list would still ask for ${fmt(wholePF.total)}`} (${wholeNames.slice(0, 4).join(', ')}${wholeNames.length > 4 ? ` and ${wholeNames.length - 4} more` : ''}).` : '';
    const a = await ask(`Assign ${fmt(total)} to ${rows.length} categor${rows.length === 1 ? 'y' : 'ies'} ${forThis}?\n\n${list}${short}${into}${whole}`, { title, ok: 'Fill', note, alt: fills.length > 0 ? `Whole month instead · ${fmt(fillTotal)}` : null });
    if (a === 'alt') return askWhole();
    if (!a) return false;
    beginBatch(title); try { await payAssign(data, month, rows.map(x => payPart(x, x.amount))); } finally { endBatch(); }
    ui.toast(`Filled ${rows.length} categor${rows.length === 1 ? 'y' : 'ies'} ${forThis}${PF.ahead > 0 ? ` · ${fmt(PF.ahead)} of it in ${aheadNames}` : ''}`);
    return true;
  });
  // The Fill chip. Switch on: "Fill this check" while this paycheck still has something to cover ("Fill
  // what's needed now" while no payday has arrived yet, as the list's heading has it); after that the whole
  // month's rest, named as that (it is money the Needs view says can wait). Not in a closed month.
  // .fillchip: the label may wrap and the amount stays whole, so large text never cuts the cents off.
  const fillChip = PF.on
    ? (closed ? null : PF.total > 0 ? <button class="chip fillchip" onClick={fillCheck}>{fillName(PF)} · <span class="money">{fmt(PF.total)}</span></button>
      : fills.length > 0 ? <button class="chip fillchip" onClick={fillWhole}>Fill the whole month · <span class="money">{fmt(fillTotal)}</span></button> : null)
    : fills.length > 0 ? <button class="chip" onClick={fillWhole}>Fill to targets · <span class="money">{fmt(fillTotal)}</span></button> : null;

  const top = (
    <>
      <div class="row between">
        <button class="round" aria-label="Previous month" onClick={() => setMonth(addMonths(month, -1))}>‹</button>
        <div class="title">{monthLabel(month)}</div>
        <button class="round" aria-label="Next month" onClick={() => setMonth(next)}>›</button>
      </div>
      <div class="row between rtarow" style="align-items:flex-end">
        <div class="col">
          <span class="eyebrow">Ready to assign{past && ' · today'} <Help k="rta" /></span>
          <button type="button" class="rtabtn" onClick={() => setHoldOpen(true)} aria-label={past ? `Ready to assign today: the bank check for the end of ${monthLabel(month).split(' ')[0]}` : 'Ready to assign: money in your budget, and hold for next month'}>
            <Roll class={'rta money ' + (rta < 0 ? 'bad' : 'ok')} value={rta} ms={900} /><span class="rtainfo" aria-hidden="true">›</span>
          </button>
          {rv.held_from_prev > 0 && <span class="head" style="color:var(--head-muted)">includes <span class="money">{fmt(rv.held_from_prev)}</span> held from {rtaPrev}</span>}
          {rv.held_for_next > 0 && <span class="head" style="color:var(--head-muted)">holding <span class="money">{fmt(rv.held_for_next)}</span> for {rtaNext}</span>}
          {rv.borrowed_by_prev > 0 && <span class="head" style="color:var(--head-muted)">after <span class="money">{fmt(rv.borrowed_by_prev)}</span> that covered {rtaPrev}'s overspending</span>}
          {rv.borrowed_from_next > 0 && <span class="head" style="color:var(--head-muted)"><span class="money">{fmt(rv.borrowed_from_next)}</span> of {rtaNext}'s money covered overspending</span>}
          <AomLine data={data} ui={ui} />
        </div>
        {month < ym() ? <button class="white" onClick={() => setReview(month)}>Review</button> : <button class="white" onClick={() => setHoldOpen('hold')}>Hold for {nextName}</button>}
      </div>
      <StatusTiles T={T} PF={PF} tile={tile} searching={!!q.trim()} onTile={k => setTile(tile === k ? null : k)} onSetPay={() => setPaySheet(true)} />
    </>
  );

  const budgetBody = () => (
    <>
      <div class="search"><input type="search" placeholder="Search transactions…" value={q} onInput={e => setQ(e.target.value)} /><a href="#/grid" class="chip" style="text-decoration:none;color:inherit;display:inline-flex;align-items:center">Table</a></div>
      {!tile && <div class="viewbar">
        <div class="seg sortseg" role="group" aria-label="Show categories">
          {[['remaining', 'Remaining'], ['spent', 'Spent'], ['needs', 'Needs'], ['groups', 'Groups']].map(([k, l]) => (
            <button class={sortPref === k ? 'on' : ''} aria-pressed={sortPref === k} onClick={() => setSort(k)}>
              {l}{k === 'needs' && needN > 0 && <span class="needcount" aria-label={PF.on ? `${needN} to fund ${fromThis(PF)}` : `${needN} below target`}>{needN}</span>}
            </button>
          ))}
        </div>
      </div>}
      {q.trim() ? <BudgetSearch view={view} data={data} q={q} v={v} month={month} rta={rta} openCat={openCat} setOpenCat={setOpenCat} ui={ui} /> : tile ? <>
      {closed && <div class="lock"><span style="font-size:18px">🔒</span><div class="col" style="flex:1"><b>{monthLabel(month)} is closed</b><span>{tile === 'pay' ? 'Assignments are locked, so nothing here can be funded.' : 'Its overspending can\'t be covered.'} Reopen it under Settings › Budget rules if you need to.</span></div></div>}
      {tile === 'pay' ? <PayFilter PF={PF} data={data} v={v} month={month} ui={ui} closed={closed} setTile={setTile} />
      : <FilterView tile={tile} T={T} data={data} v={v} month={month} mc={mc} ui={ui} closed={closed} side={side} wide={wide}
        openCat={openCat} setOpenCat={setOpenCat} pin={pin} setPin={setPin} done={done} setDone={setDone}
        setTile={setTile} setCovering={setCovering} allDone={allDone} onBankCheck={() => setHoldOpen('check')} />}
    </> : <>
      {roll && (
        <div class="card" style="background:var(--neg-bg)">
          <b class="neg">{monthLabel(roll.month)} ended <span class="money">{fmt(-roll.total)}</span> overspent in {roll.over.length} categor{roll.over.length === 1 ? 'y' : 'ies'}.</b>
          <span class="head">{moneyText(roll.over.map(r => `${r.name} ${fmt(r.available)}`).join(' · '))}</span>
          <span class="head">Left alone, those categories stay in the red until you cover them. Taking it from {monthLabel(addMonths(roll.month, 1)).split(' ')[0]}'s money starts them at $0 and lowers this month's Ready to assign instead.</span>
          {isClosedMonth(data, roll.month) && <span class="head">🔒 {monthLabel(roll.month)} is closed, so it can't be covered. Reopen it under Settings › Budget rules if you need to.</span>}
          <div class="row" style="flex-wrap:wrap">
            <button class="primary" disabled={isClosedMonth(data, roll.month)} onClick={async () => { const amt = -roll.total, nm = monthLabel(addMonths(roll.month, 1)).split(' ')[0]; await coverFrom(data, roll.month, roll.over.map(r => r.id), 'next', amt, `Covered ${monthLabel(roll.month)} overspending from ${nm}'s money`); setRoll(null); ui.toast(`Covered from ${nm}'s money`); }}>Take from {monthLabel(addMonths(roll.month, 1)).split(' ')[0]}'s money</button>
            <button disabled={isClosedMonth(data, roll.month)} onClick={() => setCovering({ month: roll.month, ids: roll.over.map(r => r.id), done: () => setRoll(null) })}>Other ways…</button>
            <button class="ghost" onClick={() => setRoll(null)}>Later</button>
          </div>
        </div>
      )}

      {isCurrent && <RefillCards data={data} ui={ui} />}
      {isCurrent && <AheadCard data={data} month={month} ui={ui} />}
      <Borrows data={data} month={month} ui={ui} />
      {closed && <div class="lock"><span style="font-size:18px">🔒</span><div class="col" style="flex:1"><b>{monthLabel(month)} is closed</b><span>Assignments are locked. Reopen under Settings › Budget rules if you need to change it.</span></div></div>}

      {/* 5. Money check: bookkeeping only. Overspending and the payoff category's card debt live in the
          header's tiles (Cash to cover, On cards). */}
      <div class="card mcheck">
        <div class="row between" onClick={() => setCheckOpen(o => !o)} style="cursor:pointer">
          <span class="eyebrow">Money check <Help k="moneycheck" /></span>
          <span class={'pill ' + (fixN ? 'amber' : '')}>{fixN ? `${fixN} to fix` : '✓ All accounted for'}</span>
        </div>
        {checkOpen && (
          <div>
            <div class="ln"><span>Cash in budget accounts</span><b class="money">{fmt(mc.cash)}</b></div>
            <div class="ln"><span>− In categories</span><span class="money">{fmt(mc.inCats)}</span></div>
            {/* An earlier month: its own Ready to assign is never shown (the header's is today's). The cash that
                was in no category is the whole rest (the Bank check's first line, the same figure), so the
                three lines are the sum. Money this month took from the next one to cover overspending is in
                that figure already (it was assigned to the categories, the cash was not there): said in words
                under it, never as a term of the sum. What later months took from the months after them is no part of
                this month's cash or categories, and is not shown here.
                This month or a later one: Ready to assign counts money taken from later months to cover
                overspending (monthView: rta_raw + borrowed_from_next + what later months took), which is in
                no account yet. Those are the "+" lines; with them the list closes (moneyCheckLeft). */}
            {past ? <>
            <div class="ln"><span>− Not in a category</span><span class="money">{fmt(mc.cash - mc.inCats)}</span></div>
            <div class="head pastln">Cash in budget accounts at the end of {monthLabel(month).split(' ')[0]} that was in no category.</div>
            {v.borrowed_from_next !== 0 && <div class="head pastln">{monthLabel(month).split(' ')[0]} took <span class="money">{fmt(v.borrowed_from_next)}</span> of {nextName}'s money to cover overspending.</div>}
            </> : <>
            <div class="ln"><span>− Held for future months</span><span class="money">{fmt(mc.held)}</span></div>
            <div class="ln"><span>− Ready to assign</span><span class="money">{fmt(mc.rta)}</span></div>
            {v.borrowed_from_next !== 0 && <><div class="ln"><span>+ Taken from {nextName}'s money</span><span class="money">{fmt(v.borrowed_from_next)}</span></div>
            <div class="head pastln">Covers overspending and is counted in Ready to assign; it is not in an account yet.</div></>}
            {takenLater !== 0 && <><div class="ln"><span>+ Taken ahead by later months</span><span class="money">{fmt(takenLater)}</span></div>
            <div class="head pastln">What months after {monthLabel(month).split(' ')[0]} took from the month after them to cover overspending. Counted in Ready to assign; not in an account yet.</div></>}
            </>}
            <div class="ln tot"><span>= Unaccounted</span><span class={'money ' + (left === 0 ? 'pos' : 'neg')}>{fmt(left)} {left === 0 ? '✓' : ''}</span></div>
          </div>
        )}
        <CheckItems data={data} mc={mc} ui={ui} />
      </div>

      <PlanCheck data={data} month={month} ui={ui} closed={closed} onOpen={id => {
        if (sort === 'needs') setSort('remaining');
        setOpenCat(id);
        setTimeout(() => document.getElementById('cat-' + id)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 150);
      }} />

      {/* 1. Due scheduled */}
      {due.length > 0 && (
        <div class="card duecard">
          <div class="row between"><span class="eyebrow">Due</span><a href="#/scheduled" class="link" style="font-size:13px;font-weight:600;color:var(--pos-ink);text-decoration:none">Manage</a></div>
          <div>{due.map(s => <DueRow key={s.id} s={s} data={data} />)}</div>
        </div>
      )}

      <Glance data={data} />

      {/* 2. Assign helpers */}
      {(fillChip || copyLast.length > 0) && rta > 0 && (
        <div class="row" style="flex-wrap:wrap">
          {fillChip}
          {copyLast.length > 0 && <button class="chip" onClick={async () => { beginBatch('Assign like last month'); try { for (const c of copyLast) await assign(c.id, month, c.assigned); } finally { endBatch(); } ui.toast(`Assigned like ${prevName}`); }}>Assign like {prevName}</button>}
        </div>
      )}

      {(data.groups.some(g => g.is_income) || v.income_total > 0) && (
        <div class="card income">
          <button type="button" class="row between incomehead" aria-expanded={incomeOpen} onClick={() => setIncomeOpenS(!incomeOpen)}>
            <span class="eyebrow">Income · {monthLabel(month).split(' ')[0]} <span class="chev">{incomeOpen ? '▾' : '▸'}</span></span><b class="money pos">{fmt(v.income_total)}</b>
          </button>
          {incomeOpen && <>
          <div>
            {v.income.map(c => (
              <div class="ln" key={c.id}>
                <span>{c.name}{c.note ? <span class="note" style="margin-left:6px">{c.note}</span> : null}</span>
                <span class={'money ' + (c.activity > 0 ? 'pos' : 'muted')}>{fmt(c.activity)}</span>
              </div>
            ))}
            {v.income_uncategorized > 0 && <div class="ln"><span class="muted">No income category</span><span class="money">{fmt(v.income_uncategorized)}</span></div>}
          </div>
          <span class="head">All income goes to Ready to Assign; these categories just track where it came from.</span>
          {data.groups.filter(g => g.is_income).map(g => (
            <div class="row" key={g.id}>
              <button class="link" onClick={() => setAdding(adding === g.id ? null : g.id)}>+ Add {g.name.toLowerCase()} category</button>
              {adding === g.id && (
                <form class="row" style="flex:1" onSubmit={async e => { e.preventDefault(); const name = e.target.name.value.trim(); if (name) await put('categories', { group_id: g.id, name, sort: v.income.length, target: 0, note: '' }); setAdding(null); }}>
                  <input name="name" placeholder="e.g. Paycheck, Cash deposit" autoFocus /><button class="primary">Add</button>
                </form>
              )}
            </div>
          ))}
          </>}
        </div>
      )}

      {/* Needs: only categories below their target, biggest shortfall first, each with a one-tap fund button. */}
      {sort === 'needs' && (() => {
        const byId = Object.fromEntries(v.groups.flatMap(g => g.rows.map(r => [r.id, { ...r, group_name: g.name }])));
        // The card payoff category is money you spend down, not a target to fill: not listed here.
        const list = [...fills].filter(f => f.id !== data.prefs?.payoff_category_id).sort((a, b) => b.add - a.add);
        const total = list.reduce((s, f) => s + f.add, 0);
        const free = Math.max(0, rta);
        const editing = needEdit && (PF.on ? [...PF.now, ...PF.later] : list).some(f => f.id === needEdit.id) ? needEdit : null;
        const saveTarget = async (f, remove) => {
          const cat = data.categories.find(x => x.id === f.id);
          const amount = remove ? 0 : parseMoney(editing.amount);
          if (!remove && amount <= 0) { ui.toast('Enter a target amount, or tap Remove target'); return; }
          if (!remove && editing.type === 'by_date' && !editing.date) { ui.toast('Pick the date to save it by'); return; }
          await put('categories', { ...cat, target: amount, goal_type: remove ? 'monthly' : editing.type, goal_date: !remove && editing.type === 'by_date' ? editing.date : null });
          setNeedEdit(null);
          ui.toast(remove ? `Removed ${f.name}'s target` : `${f.name}: target ${fmt(amount)}${editing.type === 'by_date' ? ' by ' + new Date(editing.date + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', year: 'numeric' }) : ' a month'}`);
        };
        const fund = (f, give) => once(async () => {
          const c = byId[f.id];
          await assign(f.id, month, (c?.assigned || 0) + give);
          haptic('success');
          ui.toast(give < f.add ? `${f.name} +${fmt(give)} (${fmt(f.add - give)} still needed)` : `${f.name} funded to target`);
          return true;
        });
        // The target editor under a row (tap the row): the same form in the whole-month list and the per-paycheck lists.
        const editForm = (f, c) => (
                  <form class="neededit" onSubmit={e => { e.preventDefault(); saveTarget(f, false); }}>
                    {c.target > 0 ? <>
                      <div class="seg">
                        <button type="button" class={editing.type === 'monthly' ? 'on' : ''} onClick={() => setNeedEdit({ ...editing, type: 'monthly' })}>Each month</button>
                        <button type="button" class={editing.type === 'by_date' ? 'on' : ''} onClick={() => setNeedEdit({ ...editing, type: 'by_date' })}>By a date</button>
                      </div>
                      <div class="row" style="gap:8px">
                        <label class="head" style="flex:1">{editing.type === 'by_date' ? 'Save up' : 'Target each month'}<span class="mbox"><input class="money" inputMode="decimal" value={editing.amount} onInput={e => setNeedEdit({ ...editing, amount: e.target.value })} autoFocus /></span></label>
                        {editing.type === 'by_date' && <label class="head" style="flex:1">By<input type="date" value={editing.date} onInput={e => setNeedEdit({ ...editing, date: e.target.value })} /></label>}
                      </div>
                      <div class="row" style="flex-wrap:wrap">
                        <button class="primary">Save</button>
                        <button type="button" class="ghost neg" onClick={() => saveTarget(f, true)}>Remove target</button>
                        <button type="button" class="ghost" onClick={() => setNeedEdit(null)}>Cancel</button>
                      </div>
                    </> : <span class="head">This is card debt waiting to be funded, not a target. Fund it with the + button, or see Settings › Budget rules.</span>}
                  </form>
        );
        if (PF.on) return <SplitNeeds PF={PF} data={data} month={month} byId={byId} free={free} closed={closed} ui={ui} once={once} editing={editing} setNeedEdit={setNeedEdit} editForm={editForm} />;
        return (
          <div class="card needs">
            <div class="row between">
              <span class="eyebrow">Below target <Help k="needs" /></span>
              <span class="eyebrow money">{fmt(total)} needed</span>
            </div>
            {!list.length && <span class="head">Every category with a target is funded ✓ Give a category a target (open it › Goal) to track it here.</span>}
            {list.map(f => {
              const c = byId[f.id] || {};
              const give = Math.min(f.add, free);
              const pct = c.target > 0 ? Math.round(goalProgress(c, month) * 100) : 0;
              return (
                <div class={'needitem' + (editing?.id === f.id ? ' open' : '')} key={f.id}>
                <div class="needrow">
                  <div class="col" role="button" tabIndex={0} style="flex:1;min-width:0;gap:3px;cursor:pointer" title="Change or remove the target"
                    onClick={() => setNeedEdit(editing?.id === f.id ? null : { id: f.id, amount: c.target > 0 ? (c.target / 100).toFixed(2) : '', type: c.goal_type === 'by_date' ? 'by_date' : 'monthly', date: c.goal_date || '' })}>
                    <span class="n"><Icon data={data} c={c} />{f.name}<span class="grp">{c.group_name}</span></span>
                    <span class="head">{c.target > 0 && c.goal_type !== 'by_date' ? <><span class="money">{fmt(Math.max(0, c.assigned || 0))}</span> assigned of <span class="money">{fmt(c.target)}</span></> : <><span class="money">{fmt(c.available ?? 0)}</span>{c.target > 0 ? <> of <span class="money">{fmt(c.target)}</span> goal</> : ' · card debt to fund'}</>} · needs <b class="money">{fmt(f.add)}</b></span>
                    <div class="thin"><i style={`width:${pct}%`} /></div>
                  </div>
                  <button class="primary needfund" disabled={closed || give <= 0} onClick={() => fund(f, give)} aria-label={`Add ${fmt(give)} to ${f.name}`}>+<span class="money">{fmt(give)}</span></button>
                </div>
                {editing?.id === f.id && editForm(f, c)}
                </div>
              );
            })}
            {list.length > 0 && free < total && <span class="head">{moneyText(free > 0 ? `Ready to Assign has ${fmt(free)}: buttons fund what they can.` : 'Ready to Assign is empty, so there\'s nothing to fund these with yet.')}</span>}
          </div>
        );
      })()}

      {/* A month with nothing assigned or spent yet shows every group (the saved choice is kept). */}
      {sort !== 'groups' && sort !== 'needs' && (() => {
        // One list across all groups, so watching the budget doesn't mean scrolling through every group.
        const all = v.groups.flatMap(g => g.rows.map(r => ({ ...r, group_name: g.name })));
        // The payoff category is never folded away while money is set aside for card payments (the cards'
        // Ready to pay can be its purchases' categories' money, with $0.00 in every column here) or it has a
        // shortfall: its sheet is where that money is taken back to Ready to assign.
        const payId = data.prefs?.payoff_category_id;
        const asideHere = payId && all.some(r => r.id === payId) ? payoffSetAside(data, month).total : 0;
        const used = all.filter(r => r.assigned || r.activity || r.available || (r.id === payId && (asideHere > 0 || r.available < 0)));
        const rows = [...used].sort(sort === 'spent'
          ? (a, b) => spentOf(b) - spentOf(a) || a.available - b.available
          : (a, b) => a.available - b.available || spentOf(b) - spentOf(a));
        const hidden = all.length - used.length;
        return (
          <div class="card">
            <div class="row between grphead">
              <span class="eyebrow">{sort === 'spent' ? 'Most spent first' : 'Lowest remaining first'} <Help k="categories" /></span>
              <span class="eyebrow money">{fmt(v.totals.available)} left</span>
            </div>
            <div class="clist">
              {rows.map(c => <CategoryRow key={c.id} view={view} c={c} showGroup month={month} open={openCat === c.id && !side} picked={side && openCat === c.id} onToggle={() => setOpenCat(openCat === c.id ? null : c.id)} rta={rta} ui={ui} data={data} closed={closed} />)}
            </div>
            {hidden > 0 && <button class="link" style="align-self:flex-start;font-size:12px" onClick={() => setSort('groups')}>{hidden} unused categor{hidden === 1 ? 'y' : 'ies'} hidden · show all groups</button>}
          </div>
        );
      })()}

      {sort === 'groups' && v.groups.map(g => (
        <div class="card" key={g.id}>
          <div class={'row between grphead' + (renamingGroup === g.id ? ' grprename' : '')}>
            <span class="eyebrow">{renamingGroup === g.id
              ? <form style="display:inline" onSubmit={e => { e.preventDefault(); e.target.n.blur(); }}>
                  {/* Saved once, when the box loses focus (Enter just leaves the box); Escape cancels. */}
                  <input name="n" class="grpname" defaultValue={g.name} autoFocus aria-label="Group name" size={grpSize(g.name)} onInput={e => { e.target.size = grpSize(e.target.value); }}
                    onBlur={async e => { const n = e.target.value.trim(), cancel = e.target.dataset.cancel; setRenamingGroup(null); const grp = data.groups.find(x => x.id === g.id); if (!cancel && n && n !== grp.name) { await put('category_groups', { ...grp, name: n }); ui.toast(`Renamed group to ${n}`); } }}
                    onKeyDown={e => { if (e.key === 'Escape') { e.target.dataset.cancel = '1'; e.target.blur(); } }} />
                </form>
              : g.name} {renamingGroup !== g.id && <button class="link" onClick={() => setRenamingGroup(g.id)} aria-label={`Rename ${g.name}`} title="Rename group">✎</button>}<button class="link" onClick={() => setAdding(adding === g.id ? null : g.id)}>+</button>{g.rows.length === 0 && <button class="link" style="color:var(--muted)" onClick={async () => { const grp = data.groups.find(x => x.id === g.id); await put('category_groups', { ...grp, deleted: 1 }); ui.toast(`Deleted group ${g.name}`); }}>delete</button>}</span>
            <span class="eyebrow money"><Roll value={g.available} /> left</span>
          </div>
          {adding === g.id && (
            <form class="row" onSubmit={async e => { e.preventDefault(); const name = e.target.name.value.trim(); if (name) await put('categories', { group_id: g.id, name, sort: g.rows.length, target: 0, note: '' }); setAdding(null); }}>
              <input name="name" placeholder="New category" autoFocus /><button class="primary">Add</button>
            </form>
          )}
          <div class="clist">
            {g.rows.map(c => <CategoryRow key={c.id} view={view} c={c} month={month} open={openCat === c.id && !side} picked={side && openCat === c.id} onToggle={() => setOpenCat(openCat === c.id ? null : c.id)} rta={rta} ui={ui} data={data} closed={closed} />)}
          </div>
        </div>
      ))}


      <form class="card form" onSubmit={async e => { e.preventDefault(); const name = e.target.name.value.trim(); const inc = e.target.inc.checked; if (name) await put('category_groups', { name, sort: v.groups.length + 1, is_income: inc ? 1 : 0 }); e.target.reset(); }}>
        <div class="row"><input name="name" placeholder="New category group" /><button>Add group</button></div>
        <label class="check head"><input type="checkbox" name="inc" /> Income group (Paycheck, Cash deposit, Check deposit…) — its categories track where money came from instead of holding a budget</label>
      </form>

      </>}
    </>
  );

  return (
    <Shell route="budget" top={top}>
      <SetupCard data={data} />
      {wide ? <Dashboard data={data} month={month} onLayout={setHasDetail} body={<div class="card budgetw">{budgetBody()}</div>} detail={() => <CategoryDetail c={v.groups.flatMap(g => g.rows).find(c => c.id === openCat)} view="list" month={month} rta={rta} ui={ui} data={data} closed={closed} />} /> : budgetBody()}
      {holdOpen && <ReadySheet start={holdOpen === 'hold' ? 'hold' : 'check'} data={data} v={v} month={month} nextName={nextName} closed={closed} onClose={() => setHoldOpen(false)} />}
      {review && <Review data={data} month={review} onClose={() => setReview(null)} />}
      {paySheet && <PaySheet data={data} s={{}} many={false} onClose={() => setPaySheet(false)} />}
      {covering && !(covering.minimums && !minLeft) && <CoverSheet data={data} month={covering.month} ids={covering.ids} part={covering.part || null} limit={minLeft || null} note={minLeft ? fundNote(data, covering.month, minLeft, minP.lines.filter(l => l.fund > 0).map(l => l.name)) : null} ui={ui} onDone={covering.done}
        onClose={() => { const p = covering.pin, all = covering.all; setCovering(null); if (p) { setPin(null); setDone(p); } if (all) setAllDone(x => x + 1); }} />}
    </Shell>
  );
}

/** Dashboard "Category detail" widget: the chosen category, opened. */
function CategoryDetail({ c, ...rest }) {
  if (!c) return <div class="card"><span class="eyebrow">Category detail</span><span class="head">Tap a category to see its details, trend and transactions here.</span></div>;
  return <div class="card detailw"><span class="eyebrow">{c.group_name}</span><CategoryRow key={c.id} c={c} open inline onToggle={() => {}} {...rest} /></div>;
}

/**
 * The header's three status tiles, under Ready to assign: what has to be covered now (cash or debit
 * overspending), what's overspent on cards, and bookkeeping to check. Each is a toggle that filters the
 * category list (aria-pressed). Nothing wrong: "✓ $0.00" / "✓ 0". On cards keeps no ✓ while the payoff
 * category still has card debt to fund, and says so on a second line ("+ $850.00 to fund"): that debt is
 * listed there, but it isn't overspending, so it's not in the tile's figure (which stays the sum of the
 * list's card parts).
 */
function StatusTiles({ T, PF = null, tile, searching, onTile, onSetPay }) {
  const p = { tile, onTile };
  // The live region stays on the page (it's in the header, which never goes away), so TalkBack reads what
  // the list now shows ("4 categories with cash to cover") after a tile is pressed; focus stays on the tile.
  // Search results show over the filter, so it says nothing then.
  return (
    <>
      <div class="stiles" role="group" aria-label="This month's status: tap one to list those categories">
        <StatusTile {...p} k="cash" label="Cash to cover" ok={!T.cash}><span class="money">{fmt(T.cash)}</span></StatusTile>
        <StatusTile {...p} k="card" label="On cards" ok={!T.card && !T.payoffDebt} sub={T.payoffDebt ? <>+ <span class="money">{fmt(T.payoffDebt.amount)}</span> to fund</> : null}><span class="money">{fmt(T.card)}</span></StatusTile>
        <StatusTile {...p} k="check" label="To check" ok={!T.check.count}>{T.check.count}</StatusTile>
        {/* Before payday (payfund.js), this month's page only, on a row of its own. No pay schedule: a
            prompt to set one (it opens "When do you get paid?"), never a guess. */}
        {PF && PF.state === 'noschedule' && <button type="button" class="stile t-pay setpay" onClick={onSetPay}><span class="tl">Before payday</span><span class="tv tvsm">Set paydays ›</span></button>}
        {PF && PF.state === 'nopayday' && <StatusTile {...p} k="pay" label="Before payday"><span class="tvsm">No payday in the next 2 months</span></StatusTile>}
        {PF && (PF.state === 'short' || PF.state === 'ok') && <StatusTile {...p} k="pay" label="Before payday" ok={PF.state === 'ok'} sub={PF.state === 'short' ? payTileSub(PF) : null}><span class="money">{fmt(PF.total)}</span></StatusTile>}
      </div>
      <span class="srlive" role="status" aria-live="polite">{searching ? '' : filterSummary(T, tile, PF)}</span>
    </>
  );
}

// At module level, not inside StatusTiles: a component declared in a render is a new type every render,
// so Preact would replace the buttons and keyboard or TalkBack focus would drop to the page.
function StatusTile({ k, label, ok, tile, onTile, sub, children }) {
  return (
    <button type="button" class={'stile t-' + k + (ok ? ' ok' : '')} aria-pressed={tile === k} onClick={() => onTile(k)}>
      <span class="tl">{label}</span>
      <span class="tv">{ok && <span aria-hidden="true">✓ </span>}{children}</span>
      {sub && <span class="ts">{sub}</span>}
    </button>
  );
}

/** The Before payday tile's second line: "3 bills" while the list is only bills, else "5 to fund". */
export function payTileSub(PF) {
  const bills = PF.now.filter(x => x.kind === 'bill');
  const n = bills.reduce((t, x) => t + x.billsShort, 0);
  return bills.length === PF.now.length ? `${n} bill${n === 1 ? '' : 's'}` : `${PF.now.length} to fund`;
}

/**
 * What Money check's list leaves ("= Unaccounted"): cash less what is in categories, held for future months
 * and Ready to assign, plus the money taken from later months to cover overspending that Ready to assign
 * counts (it is in no account yet; moneyCheck's own `unaccounted` leaves it out, so it is below $0.00 by
 * exactly that while a borrow stands). $0.00 unless the figures themselves are off.
 */
export const moneyCheckLeft = mc => mc.unaccounted + (mc.view ? mc.view.ready_to_assign - mc.view.rta_raw : 0);
/** Money check's pill count: its bookkeeping items, plus the Unaccounted line when that isn't $0.00 (so it
 * never says "0 to fix" while something is off). 0: "✓ All accounted for". */
export const moneyCheckFixes = (mc, T) => T.check.count + (moneyCheckLeft(mc) !== 0 ? 1 : 0);

/** What the filtered list shows, for the live region ('' with no filter). Agrees with FilterView's headings. */
export function filterSummary(T, tile, PF = null) {
  if (tile === 'pay') return PF && PF.state === 'short' ? `${payTileSub(PF)} before payday` : PF && PF.state === 'nopayday' ? 'No payday in the next 2 months' : 'Nothing to fund before payday';
  const cats = n => `${n} categor${n === 1 ? 'y' : 'ies'}`;
  if (tile === 'cash') return T.cashCats.length ? `${cats(T.cashCats.length)} with cash to cover` : 'No cash to cover';
  if (tile === 'card') return T.cardCats.length ? `${cats(T.cardCats.length)} with card overspending` : T.payoffDebt ? 'Card debt to fund' : 'No card overspending';
  if (tile === 'check') return T.check.count ? `${T.check.count} thing${T.check.count === 1 ? '' : 's'} to check` : 'Nothing to check';
  return '';
}

/**
 * When the On cards list's card parts move to the payoff category, from the lines themselves: byWhen
 * { when: cents } (a part that can be covered now moves at T.when; card debt from an earlier month at its
 * own roll), and stays, cents that don't move by themselves (rolling off, or a month already rolled).
 */
export function cardMoves(T) {
  const byWhen = {};
  let stays = 0;
  for (const x of T.cardCats) for (const k of x.cards) {
    if (k.here > 0) { if (T.when) byWhen[T.when] = (byWhen[T.when] || 0) + k.here; else stays += k.here; }
    for (const [w, c] of k.before) byWhen[w] = (byWhen[w] || 0) + c;
  }
  return { byWhen, stays, moves: !stays && Object.keys(byWhen).length > 0 };
}


/**
 * One activation at a time for the buttons that assign money (Fund, Fund all, Fill): a second tap in the
 * same instant does nothing, and neither does one before the page has redrawn with what the first wrote
 * (the amounts are worked out from `data`, so until new data arrives they are the old ones). `fn` returns
 * true when it wrote. The wait for new data ends by itself after 2 seconds, in case none comes.
 */
function useOnce(data) {
  const running = useRef(false), stale = useRef(null), latest = useRef(data);
  latest.current = data;
  if (stale.current && stale.current !== data) stale.current = null;
  return async fn => {
    if (running.current || stale.current) return;
    running.current = true;
    const d = latest.current;
    try {
      if ((await fn()) && latest.current === d) { stale.current = d; setTimeout(() => { if (stale.current === d) stale.current = null; }, 2000); }
    } finally { running.current = false; }
  };
}

/** "from this paycheck", or "now" while no payday has arrived yet (a pay schedule that starts later). */
const fromThis = PF => (PF.last ? 'from this paycheck' : 'now');
/** The Fill chip and its dialog, named as the list they fill is headed ("From this paycheck" / "To fund now"). */
const fillName = PF => (PF.last ? 'Fill this check' : 'Fill what\'s needed now');
/**
 * "Fri, Jan 15, your next payday". On a payday the paycheck has arrived and the window runs to the one
 * after it, which the Payday card calls the one after next: "Mon, Feb 1, the payday after this one".
 */
const payBy = PF => `${payShort(PF.payday.date)}, ${PF.isPayday ? 'the payday after this one' : 'your next payday'}`;
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const paydayToday = PF => (PF.isPayday ? 'Today is payday. ' : '');
/** "$50.00 of it because Assigned is -$80.00": a target row that needs more than Below target counts. */
const negNote = x => (x.kind !== 'bill' && x.beyond > 0 ? <><span class="money">{fmt(x.beyond)}</span> of it because Assigned is <span class="money">{fmt(x.assigned)}</span></> : null);

const monthWord = m => monthLabel(m).split(' ')[0];
/**
 * What a later month holds for a row's bills there (payFunding's months, not the page's month): "$150.00
 * set aside in January", "$80.00 overspent in January"; "after its earlier bills" once the window's earlier
 * bills of the category are counted off it, and the card overspending a month-end roll moves out first.
 */
function AheadHave({ q, payoffName }) {
  return <>{q.have < 0 ? <><span class="money">{fmt(-q.have)}</span> overspent in {monthWord(q.month)}</> : <><span class="money">{fmt(q.have)}</span> set aside in {monthWord(q.month)}</>}{q.before > 0 && ' after its earlier bills'}{q.credit > 0 && <> (counting <span class="money">{fmt(q.credit)}</span> of card overspending that moves to {payoffName || 'your card payoff category'} before then)</>}</>;
}
/**
 * How the heading speaks of covering this month's overspending first (payFunding's cover), by the rows it
 * stands over: 'all' when every row that is overspent this month and whose bills are all in later months
 * covers all of that overspending; 'some' when a row covers but another such row does not (card
 * overspending moves out of it at month end, so nothing is assigned in this month), or a row covers only
 * part; '' when no row covers.
 */
function coverSaid(now) {
  if (!now.some(x => x.cover > 0)) return '';
  const later = now.filter(x => x.kind === 'bill' && x.available < 0 && x.months && !x.months[0].here);
  return later.every(x => x.cover > 0 && x.cover === x.coverOf) ? 'all' : 'some';
}
/** "Checked against January's money" for the lists' headings, '' while the window stays in the page's month. */
const reachNote = (PF, quiet = false) => {
  if (!PF.reach.length) return '';
  const said = quiet ? '' : coverSaid(PF.now);
  return ` A bill due in ${payMonthNames(PF.reach)} is checked against the money its category has in ${PF.reach.length === 1 ? monthWord(PF.reach[0]) : 'that month'}${quiet ? '' : `, and what it still needs is assigned there${said === 'all' ? ', after covering what the category is overspent this month' : said === 'some' ? ', except what a row says goes into this month to cover overspending' : ''}`}.`;
};
/**
 * Where Fund puts a row's `give` when part of it goes into a later month, for the row's own line. A row
 * that covers this month's overspending first (payFunding's cover) says so: "Fund puts $50.00 into December
 * to cover the overspending and $500.00 into January, the month the bill is due."; when all of it goes
 * into this month, that it carries over for the bill.
 */
function FundInto({ x, give }) {
  const by = payPart(x, give > 0 ? give : x.amount).by || [];
  const c = by.find(q => q.cover), rest = by.filter(q => !q.cover);
  if (!c && !by.some(q => !q.here)) return null;
  const due = rest.length > 1 ? 'each in the month its bills are due' : (x.months.find(q => q.month === rest[0]?.month)?.bills.length || 1) > 1 ? 'the month the bills are due' : 'the month the bill is due';
  const into = (q, i, l) => <Fragment key={q.month}>{i > 0 && (i === l.length - 1 ? ' and ' : ', ')}<span class="money">{fmt(q.give)}</span> into {monthWord(q.month)}{q.cover && ` to cover ${q.give < x.coverOf ? 'part of ' : ''}the overspending`}</Fragment>;
  if (c && !rest.length) return <span class="sub fundinto">Fund puts {into(c, 0, by)}. It carries over into {payMonthNames(x.months.map(q => q.month))}, for the {x.bills.length > 1 ? 'bills' : 'bill'} due there.</span>;
  if (c && rest.length > 1) return <span class="sub fundinto">Fund puts {into(c, 0, by)}, and {rest.map(into)}, {due}.</span>;
  return <span class="sub fundinto">Fund puts {by.map(into)}, {due}.</span>;
}

/**
 * Scheduled bills due in the window that the Before payday list does not look at (payFunding's
 * `unchecked`): said in so many words, so that "every bill ... has its money set aside" stays true.
 */
function PayUnchecked({ PF }) {
  const u = PF.unchecked, by = payShort(PF.payday.date);
  if (!u.nocat.n && !u.payoff.n) return null;
  const line = (g, what, why) => g.n > 0 && (
    <span class="head fnote unchecked">{g.n} scheduled bill{g.n === 1 ? '' : 's'} {what(g.n === 1)} (<span class="money">{fmt(g.total)}</span>) {g.n === 1 ? 'is' : 'are'} also due on or before {by}. {g.n === 1 ? 'It isn\'t' : 'They aren\'t'} checked here: {why(g.n === 1)}</span>
  );
  return (
    <>
      {line(u.nocat, one => `that ${one ? 'isn\'t' : 'aren\'t'} in a budget category`, one => `Forecast shows whether the account can pay ${one ? 'it' : 'them'}.`)}
      {line(u.payoff, () => `in ${u.payoff.name || 'your card payoff category'}`, () => 'that category is paid down, not filled.')}
    </>
  );
}

/**
 * The Before payday tile's list (payFunding's `now`): scheduled bills due on or before the next payday that
 * their category can't pay yet, earliest first, and with the share-per-paycheck switch on, what the targets
 * ask for from this paycheck. Fund all assigns exactly the listed amounts from Ready to assign in that
 * order, as one change, and never takes Ready to assign below $0.00 (it says what it will leave unfunded
 * before, and what it did after). Each row has its own Fund.
 */
function PayFilter({ PF, data, v, month, ui, closed, setTile }) {
  const [busy, setBusy] = useState(false);
  const once = useOnce(data);
  const emptyRef = useRef(null);
  const was = useRef(PF.state);
  // Funded: the list is gone, so focus goes to the ✓ line (TalkBack reads it) instead of dropping to the page.
  useEffect(() => { if (was.current === 'short' && PF.state === 'ok') { const t = setTimeout(() => emptyRef.current?.focus?.(), 80); was.current = PF.state; return () => clearTimeout(t); } was.current = PF.state; }, [PF.state]);
  const rta = v.ready_to_assign;
  const plan = payFundPlan(PF.now, rta, month);
  // Ready to assign after Fund all, as the page will show it (worked out on a copy: see payFundAfter).
  const after = useMemo(() => (PF.state === 'short' && !closed ? payFundAfter(data, month, payFundPlan(PF.now, rta, month)) : rta), [data, month, PF, rta, closed]);
  const cats = Object.fromEntries(v.groups.flatMap(g => g.rows).map(r => [r.id, r]));
  const payoffName = cats[data.prefs?.payoff_category_id]?.name || '';
  const settings = <a class="link paylink" href="#/forecast">Paydays and the share-per-paycheck switch<span aria-hidden="true">{' '}›</span></a>;
  const waits = PF.waits.length > 0 && <span class="head fnote">{moneyText(payWaitsText(PF))}</span>;
  if (PF.state !== 'short') {
    const none = PF.state !== 'ok';
    const kind = none ? '' : `scheduled bill in a budget category${PF.unchecked.payoff.n ? ` other than ${PF.unchecked.payoff.name || 'your card payoff category'}` : ''}`;
    return (
      <>
        <FilterEmpty titleRef={emptyRef} title={none ? 'No payday to plan for' : 'Nothing to fund before payday'} onAll={() => setTile(null)}
          text={PF.state === 'nopayday' ? 'Your pay schedule has no payday in the next 2 months, so there is no "before payday" to check.'
            : none ? 'This list is for the month you are in, with your paydays set.'
            : <>{paydayToday(PF)}{PF.billCount ? `Every ${kind} due on or before ${payBy(PF)}, has its money set aside.` : `No ${kind} is due on or before ${payBy(PF)}.`}{PF.on && ` What your targets ask for ${fromThis(PF)} is funded too.`}{reachNote(PF, true)}</>} />
        {!none && <PayUnchecked PF={PF} />}
        {waits}
        <div class="fnote">{settings}</div>
      </>
    );
  }
  const onlyBills = PF.now.every(x => x.kind === 'bill');
  const fundRun = (rows, label, say) => once(async () => {
    setBusy(true);
    try { const done = await fundPayday(data, month, rows, label); if (done.give > 0) haptic('success'); ui.toast(say(done)); return done.give > 0; } finally { setBusy(false); }
  });
  const fundOne = x => fundRun([x], d => `Funded ${x.name} before payday${payWhere(d.parts[0].by)}`, d => (d.give > 0 ? `${x.name} +${fmt(d.give)}${payWhere(d.parts[0].by)}${d.left > 0 ? ` (${fmt(d.left)} still needed${x.kind === 'bill' ? ' before payday' : ''})` : ''}` : payFundToast(d)));
  return (
    <>
      <div class="fhead fh-pay"><b class="ft">{onlyBills ? `${payTileSub(PF)} to fund before payday` : `${PF.now.length} to fund ${fromThis(PF)}`} <Help k="beforepayday" /></b>
        <button class="ghost showall" onClick={() => setTile(null)}>Show all</button>
        <span class="fs">{paydayToday(PF)}{onlyBills ? `Due on or before ${payBy(PF)}, and not fully funded. Earliest first.` : `Bills due on or before ${payBy(PF)}, that are not fully funded, earliest first. Then what your targets ask for ${fromThis(PF)}.`}{reachNote(PF)}</span>
        <button class="primary fundall" disabled={closed || busy || plan.give <= 0} onClick={() => fundRun(PF.now, null, payFundToast)}>{plan.left > 0 && plan.give > 0 ? <>Fund <span class="money">{fmt(plan.give)}</span> of <span class="money">{fmt(plan.total)}</span></> : <>Fund all · <span class="money">{fmt(plan.total)}</span></>}</button>
        <span class="fs">{closed ? `${monthLabel(month)} is closed, so nothing can be funded.`
          : plan.give <= 0 ? <>Ready to assign is <span class="money">{fmt(rta)}</span>, so there is nothing to fund these with yet.</>
          : plan.left > 0 ? moneyText(payFundNote(plan))
          : <>Ready to assign <span class="money">{fmt(rta)}</span> · after funding these <span class="money">{fmt(after)}</span>{plan.ahead > 0 && <> · {plan.ahead === plan.give ? 'all of it' : <><span class="money">{fmt(plan.ahead)}</span> of the <span class="money">{fmt(plan.give)}</span></>} goes into {payMonthNames(plan.by.filter(q => !q.here).map(q => q.month))}</>}</>}</span>
      </div>
      <div class="card paylist">
        <div>
          {PF.now.map(x => {
            const give = Math.min(x.amount, Math.max(0, rta));
            return (
              <div class="frow2" key={x.id}>
                <div class="col"><span class="t"><Icon data={data} c={cats[x.id] || x} />{x.name}</span>
                  {x.kind === 'bill' && x.months ? <>
                    {x.months.map(q => <Fragment key={q.month}>
                      <span class="sub"><span class="bdue">{q.bills.some(b => b.was) ? cap(payBillDates(q.bills)) : `Due ${payBillDates(q.bills)}`}</span> · <span class="money">{fmt(q.billTotal)}</span> {q.bills.length > 1 ? `in ${q.bills.length} bills` : 'bill'}</span>
                      <span class="sub">{q.here ? (q.have < 0 ? <><span class="money">{fmt(-q.have)}</span> overspent</> : <><span class="money">{fmt(q.have)}</span> set aside</>) : <AheadHave q={q} payoffName={payoffName} />} · needs <b class="money">{fmt(q.amount)}</b></span>
                    </Fragment>)}
                    <FundInto x={x} give={give} />
                  </> : x.kind === 'bill' ? <>
                    <span class="sub"><span class="bdue">{x.bills.some(b => b.was) ? cap(payBillDates(x.bills)) : `Due ${payBillDates(x.bills)}`}</span> · <span class="money">{fmt(x.billTotal)}</span> {x.bills.length > 1 ? `in ${x.bills.length} bills` : 'bill'}</span>
                    <span class="sub">{x.available < 0 ? <><span class="money">{fmt(-x.available)}</span> overspent</> : <><span class="money">{fmt(x.available)}</span> set aside</>} · needs <b class="money">{fmt(x.amount)}</b></span>
                  </> : x.kind === 'share' ? <>
                    <span class="sub">Share {x.no} of {x.of} of its <span class="money">{fmt(x.target)}</span> monthly target</span>
                    <span class="sub"><span class="money">{fmt(x.have)}</span> of <span class="money">{fmt(x.asked)}</span> · needs <b class="money">{fmt(x.amount)}</b></span>
                  </> : <>
                    <span class="sub">{x.kind === 'goal' ? 'Savings goal: this month\'s part' : 'Monthly target: the whole month'}</span>
                    <span class="sub">needs <b class="money">{fmt(x.amount)}</b></span>
                  </>}
                  {negNote(x) && <span class="sub">{negNote(x)}</span>}
                </div>
                <button class="fundbtn" disabled={closed || busy || give <= 0} aria-label={`Fund ${x.name}: ${fmt(give > 0 ? give : x.amount)}${payWhere(payPart(x, give > 0 ? give : x.amount).by)}`} onClick={() => fundOne(x)}>Fund <span class="money">{fmt(give > 0 ? give : x.amount)}</span></button>
              </div>
            );
          })}
        </div>
      </div>
      {PF.now.some(x => x.kind === 'bill') && <span class="head fnote paidhint">Already paid one of these yourself? Skip its scheduled entry, or move its next date under Scheduled, so it is not counted again.</span>}
      <PayUnchecked PF={PF} />
      {waits}
      <div class="fnote">{settings}</div>
    </>
  );
}

/**
 * The Needs view with the share-per-paycheck switch on (this month's page): "From this paycheck" (bills due
 * on or before the next payday in full, and the share of the monthly targets that is asked for now) and
 * what can wait for a later paycheck. The two add up to the whole-month "Below target" total, plus what
 * that total does not count (bill money and overspending in a bill's category that targets don't cover, and
 * what a negative Assigned takes: payBeyondWhy), and
 * the last line says so.
 */
function SplitNeeds({ PF, data, month, byId, free, closed, ui, once, editing, setNeedEdit, editForm }) {
  const mon = monthLabel(month).split(' ')[0];
  const day = payShort;
  const fund = (x, give) => once(async () => {
    const part = payPart(x, give), many = (part.by || []).length > 1;
    // Money that goes into more than one month is still one change: one History entry and one Undo, named as the list's Fund names it.
    if (many) beginBatch(`Funded ${x.name} before payday${payWhere(part.by)}`);
    try { await payAssign(data, month, [part]); } finally { if (many) endBatch(); }
    haptic('success');
    ui.toast(`${x.name} +${fmt(give)}${payWhere(part.by)}${give < x.amount ? ` (${fmt(x.amount - give)} still needed ${fromThis(PF)})` : x.kind === 'share' ? ` · share ${x.no} of ${x.of} funded` : x.kind === 'bill' ? (x.bills.length > 1 ? ' · funded for its bills' : ' · funded for its bill') : x.kind === 'goal' ? ' · this month\'s part funded' : ' · funded to target'}`);
    return true;
  });
  // A waiting bill row whose category is also asked, above, for money that goes into a later month.
  const aheadOf = x => PF.now.find(y => y.id === x.id && y.ahead > 0) || null;
  const item = (x, sec) => {
    const c = byId[x.id] || {}, wait = sec === 'later';
    const open = editing?.id === x.id && editing.sec === sec;
    const canEdit = c.target > 0;
    const give = Math.min(x.amount, free);
    const pct = wait ? 0 : Math.round(Math.max(0, Math.min(1, x.months ? (x.billTotal - x.amount) / x.billTotal : x.kind === 'bill' ? x.available / x.billTotal : x.kind === 'share' ? x.have / x.asked : goalProgress(c, month))) * 100);
    const toggle = () => setNeedEdit(open ? null : { id: x.id, sec, amount: (c.target / 100).toFixed(2), type: c.goal_type === 'by_date' ? 'by_date' : 'monthly', date: c.goal_date || '' });
    const neg = negNote(x);
    return (
      <div class={'needitem' + (wait ? ' wait' : '') + (open ? ' open' : '')} key={x.id}>
        <div class="needrow">
          <div class="col" role={canEdit ? 'button' : undefined} tabIndex={canEdit ? 0 : undefined} style={'flex:1;min-width:0;gap:3px' + (canEdit ? ';cursor:pointer' : '')} title={canEdit ? 'Change or remove the target' : undefined} onClick={canEdit ? toggle : undefined}>
            <span class="n"><Icon data={data} c={c} />{x.name}<span class="grp">{c.group_name}</span></span>
            {wait ? <span class="head"><b class="money">{fmt(x.amount)}</b> · {x.kind === 'bill'
                ? (aheadOf(x) ? <>{aheadOf(x).cover > 0
                    ? <>{mon}'s target, not needed for a bill: what its bills still need is asked for above (<span class="money">{fmt(aheadOf(x).cover)}</span> of it in {mon}, to cover what it is overspent, the rest in {payMonthNames(aheadOf(x).put.filter(q => !q.here).map(q => q.month))})</>
                    : `${mon}'s target, not needed for a bill: what its bills still need is assigned in ${payMonthNames(aheadOf(x).months.filter(q => !q.here).map(q => q.month))}`}{x.covers && <>. Assigning it in {mon} instead would cover {aheadOf(x).bills.length > 1 ? 'those bills' : 'that bill'} too (what {mon} doesn't use carries into {payMonthNames(aheadOf(x).months.filter(q => !q.here).map(q => q.month))}), so the <span class="money">{fmt(aheadOf(x).amount)}</span> asked for above would no longer be needed</>}</>
                  : x.nextBill ? `no bill due by ${day(PF.payday.date)} needs it (next bill ${day(x.nextBill)})` : `no bill due by ${day(PF.payday.date)} needs it`)
                : x.parts.length === 1 ? `share ${x.parts[0].no} of ${x.of} · ${day(x.parts[0].date)}`
                : x.parts.length === 0 ? 'later this month'
                : x.parts.map((p, i) => <Fragment key={p.date}>{i > 0 && ' · '}{payShortDay(p.date)} (share {p.no} of {x.of}) <span class="money">{fmt(p.amount)}</span></Fragment>)}</span>
              : x.months ? <span class="head">{x.months.map((q, i) => <Fragment key={q.month}>{i > 0 && ' · '}{q.here
                  ? (q.have < 0 ? <><span class="money">{fmt(-q.have)}</span> overspent · {q.bills.length > 1 ? 'bills' : 'bill'} <span class="money">{fmt(q.billTotal)}</span></> : <><span class="money">{fmt(q.have)}</span> set aside of <span class="money">{fmt(q.billTotal)}</span></>)
                  : q.before > 0 ? <>{q.bills.length > 1 ? 'bills' : 'bill'} <span class="money">{fmt(q.billTotal)}</span> due in {monthWord(q.month)}: <AheadHave q={q} payoffName={byId[data.prefs?.payoff_category_id]?.name} /></>
                  : <><AheadHave q={q} payoffName={byId[data.prefs?.payoff_category_id]?.name} />{q.have < 0 ? <> · {q.bills.length > 1 ? 'bills' : 'bill'} <span class="money">{fmt(q.billTotal)}</span></> : <> of <span class="money">{fmt(q.billTotal)}</span></>}</>}{x.months.length > 1 && <> (needs <span class="money">{fmt(q.amount)}</span>)</>}</Fragment>)} · needs <b class="money">{fmt(x.amount)}</b><span class="sm billtag soon">{x.bills.length > 1 ? 'Bills' : 'Bill'} {payBillDates(x.bills)} · full amount</span><span class="sm billtag">{(payPart(x, give > 0 ? give : x.amount).by || []).filter(q => q.cover || !q.here).map((q, i, l) => <Fragment key={q.month}>{i > 0 && (l[i - 1].cover ? ' · ' : ', ')}<span class="money">{fmt(q.give)}</span>{q.cover ? ` covers ${q.give < x.coverOf ? 'part of ' : ''}what it is overspent in ${monthWord(q.month)}` : <>{(i === 0 || l[i - 1].cover) && ' goes'} into {monthWord(q.month)}</>}</Fragment>)}</span></span>
              : x.kind === 'bill' ? <span class="head">{x.available < 0
                  ? <><span class="money">{fmt(-x.available)}</span> overspent · {x.bills.length > 1 ? 'bills' : 'bill'} <span class="money">{fmt(x.billTotal)}</span></>
                  : <><span class="money">{fmt(x.available)}</span> set aside of <span class="money">{fmt(x.billTotal)}</span></>} · needs <b class="money">{fmt(x.amount)}</b><span class="sm billtag soon">{x.bills.length > 1 ? 'Bills' : 'Bill'} {payBillDates(x.bills)} · full amount</span></span>
              : x.kind === 'share' ? <span class="head">Share {x.no} of {x.of}: <span class="money">{fmt(x.have)}</span> of <span class="money">{fmt(x.asked)}</span> · needs <b class="money">{fmt(x.amount)}</b>{neg && <span class="sm billtag">{neg}</span>}</span>
              : <span class="head">{c.goal_type !== 'by_date' ? <><span class="money">{fmt(neg ? c.assigned || 0 : Math.max(0, c.assigned || 0))}</span> assigned of <span class="money">{fmt(c.target)}</span></> : <><span class="money">{fmt(c.available ?? 0)}</span> of <span class="money">{fmt(c.target)}</span> goal</>} · needs <b class="money">{fmt(x.amount)}</b>{neg && <span class="sm billtag">{neg}</span>}<span class="sm billtag">{x.kind === 'goal' ? 'Savings goal: this month\'s part, not spread' : 'Whole month'}</span></span>}
            {!wait && <div class="thin"><i style={`width:${pct}%`} /></div>}
          </div>
          {wait ? <span class="waittag">{x.kind === 'bill' ? 'can wait' : 'waits for payday'}</span>
            : <button class="primary needfund" disabled={closed || give <= 0} onClick={() => fund(x, give)} aria-label={`Add ${fmt(give)} to ${x.name}${payWhere(payPart(x, give).by)}`}>+<span class="money">{fmt(give)}</span></button>}
        </div>
        {open && editForm({ id: x.id, name: x.name }, c)}
      </div>
    );
  };
  // Does everything that waits move up at the next payday, on this month's page? Its one share is that
  // payday's, or all of it is needed by a bill due on or before the payday after (allUp).
  const sameMonth = PF.payday.date.slice(0, 7) === month;
  const allNext = sameMonth && PF.later.every(x => (x.kind === 'bill' ? x.allUp : x.parts.length === 1 && x.parts[0].date === PF.payday.date));
  const laterShares = PF.later.some(x => x.kind !== 'bill'), laterBills = PF.later.some(x => x.kind === 'bill');
  // Beyond this month's Below target, by reason: what payBeyondWhy names (`own`), and money for a later
  // month's bills, which is assigned in that month (PF.ahead). own + PF.ahead = PF.beyond.
  const own = PF.beyond - PF.ahead;
  const beyond = PF.now.filter(x => x.beyond - (x.ahead || 0) > 0), aheadRows = PF.now.filter(x => x.ahead > 0);
  const names = (l, f) => <>({l.map((x, i) => <Fragment key={x.id}>{i > 0 && ', '}{x.name} <span class="money">{fmt(f(x))}</span></Fragment>)})</>;
  const sumLine = (
    <span class="head latersum"><span class="money">{fmt(PF.total)}</span> {fromThis(PF)} + <span class="money">{fmt(PF.laterTotal)}</span> later = {PF.beyond > 0
      ? <><span class="money">{fmt(PF.total + PF.laterTotal)}</span>: the <span class="money">{fmt(PF.monthNeed)}</span> below target this month{own > 0 && <>, plus <span class="money">{fmt(own)}</span> {payBeyondWhy(PF.now)} {names(beyond, x => x.beyond - (x.ahead || 0))}</>}{PF.ahead > 0 && <>, plus <span class="money">{fmt(PF.ahead)}</span> {payAheadWhy(PF.aheadBy)} {names(aheadRows, x => x.ahead)}</>}.</>
      : <><span class="money">{fmt(PF.monthNeed)}</span> below target this month.</>}</span>
  );
  // Which share is asked for, in words that name one payday only.
  const shareDay = PF.shareDay ? day(PF.shareDay) : '';
  const saidToday = PF.n >= 2 && !PF.early && PF.isPayday && PF.last.date === PF.shareDay;
  const shareText = PF.n >= 2
    ? `${mon} has ${PF.n} paydays (${payDatesText(PF.paydays)}): a monthly target with no scheduled bill is asked for in ${PF.n} equal shares, one for each payday. ${PF.early
      ? `${mon}'s first share is asked for now, ahead of its first payday (${shareDay}), so the month starts funded.`
      : `This is share ${PF.k} of ${PF.n}, for ${saidToday ? `today's payday (${shareDay})` : `the ${shareDay} payday`}.`}`
    : PF.n === 1 ? `${mon} has 1 payday (${payDatesText(PF.paydays)}), so targets ask for the whole month.` : `${mon} has no payday, so targets ask for the whole month.`;
  return (
    <>
      <div class="card needs split">
        <div class="row between">
          <span class="eyebrow">{PF.last ? `From this paycheck · paid ${day(PF.last.date)}` : 'To fund now · before your first payday'} <Help k="paysplit" /></span>
          <span class="eyebrow money">{fmt(PF.total)} needed</span>
        </div>
        {!PF.now.length && <span class="head">Nothing more is needed {fromThis(PF)} ✓</span>}
        {PF.now.map(x => item(x, 'now'))}
        {PF.now.length > 0 && free < PF.total && <span class="head">{moneyText(free > 0 ? `Ready to Assign has ${fmt(free)}: buttons fund what they can.` : 'Ready to Assign is empty, so there\'s nothing to fund these with yet.')}</span>}
        <span class="head paydiv">{shareText} {!saidToday && paydayToday(PF)}Scheduled bills in a budget category that are due on or before {payBy(PF)}, are asked for in full.{reachNote(PF)}{PF.schedules > 1 && PF.n >= 2 && ' Every payday counts the same, whichever paycheck it is, because Once Budget knows payday dates but not amounts.'}</span>
        <a class="link paysetlink" href="#/forecast">Payday settings<span aria-hidden="true">{' '}›</span></a>
        {!PF.later.length && sumLine}
      </div>
      {PF.later.length > 0 && (
        <div class="card needs split">
          <div class="row between">
            <span class="eyebrow">{allNext ? `${PF.isPayday ? 'From the paycheck after this one' : 'From the next paycheck'} · ${day(PF.payday.date)}` : `From later paychecks · ${PF.isPayday ? 'the one after today\'s is' : 'next'} ${day(PF.payday.date)}`}</span>
            <span class="eyebrow money">{fmt(PF.laterTotal)}</span>
          </div>
          {PF.later.map(x => item(x, 'later'))}
          <span class="head">Nothing to do here yet{allNext ? `. On ${payShortDay(PF.payday.date)} this list moves up.`
            : laterShares && laterBills ? `. Each share moves up at its payday; the bill money is not needed by a bill due on or before ${day(PF.payday.date)}.`
            : laterShares ? '. Each share moves up at its payday.'
            : `: no bill due on or before ${day(PF.payday.date)} needs this money.`}</span>
          {sumLine}
        </div>
      )}
    </>
  );
}

/**
 * "You're ahead" (payAhead): with the share-per-paycheck switch on, every target of the month is funded,
 * nothing is overspent or short, Ready to assign is not below $0.00 and a payday is still to come. Offered
 * once; it never switches anything by itself.
 */
function AheadCard({ data, month, ui }) {
  const a = payAhead(data, month, today());
  if (!a) return null;
  const mon = monthLabel(month).split(' ')[0], nextName = monthLabel(a.next).split(' ')[0];
  const whole = async () => {
    beginBatch('Targets ask for the whole month'); try { await setPref(SPLIT_KEY, '0'); await setPref(AHEAD_KEY, '1'); } finally { endBatch(); }
    ui.toast('Targets now ask for the whole month. Change it back any time under Forecast › Payday.');
  };
  return (
    <div class="card ahead" role="note">
      <span class="t">You're ahead</span>
      <span>Every target for {mon} is funded, and the {payShort(a.payday.date)} paycheck hasn't arrived yet.</span>
      <span class="head">From now on you can fund a whole month at a time: targets would ask for their full amount at once{a.nextNeed > 0 && <> (next: {nextName}, <span class="money">{fmt(a.nextNeed)}</span>)</>}.</span>
      <div class="btns"><button class="primary" onClick={whole}>Fund whole months</button><button onClick={() => setPref(AHEAD_KEY, '1')}>Keep a share per paycheck</button></div>
    </div>
  );
}

/**
 * The category list filtered by a status tile (Budget's `tile`):
 * - cash: categories with a cash or debit part, most first, each with its split and a Cover for the cash
 *   part; "Cover all cash" in its heading covers every cash part at once (Cover sheet, part 'cash').
 * - card: the card parts, one line per card with an optional Cover; the payoff category's card debt to
 *   fund below, with Fund (the Cover sheet for it, so any category can pay for it).
 * - check: Money check's bookkeeping items.
 * A category stays while its sheet is open (pin), so covering doesn't pull the sheet away; once closed
 * it leaves, and a green line says what happened (focus goes there, so TalkBack reads it).
 */
function FilterView({ tile, T, data, v, month, mc, ui, closed, side, wide, openCat, setOpenCat, pin, setPin, done, setDone, setTile, setCovering, allDone, onBankCheck }) {
  const doneRef = useRef(null);
  const coverRef = useRef(null);
  const emptyRef = useRef(null);
  const all = v.groups.flatMap(g => g.rows);
  const rowOf = id => all.find(r => r.id === id);
  const list = tile === 'cash' ? T.cashCats : tile === 'card' ? T.cardCats : [];
  const ids = list.map(x => x.r.id);
  const shown = [...ids];
  if (pin && pin.tile === tile && !ids.includes(pin.id) && rowOf(pin.id)) shown.splice(Math.min(pin.at, shown.length), 0, pin.id);
  const partsOf = id => list.find(x => x.r.id === id) || overspendParts(data, month, rowOf(id));
  // The "covered" line: the category left this list and something was assigned to it (a cover).
  const doneRow = done && done.tile === tile && !ids.includes(done.id) ? rowOf(done.id) : null;
  const showDone = !!doneRow && doneRow.assigned !== done.assigned;
  useEffect(() => { if (showDone) { const t = setTimeout(() => doneRef.current?.focus(), 80); return () => clearTimeout(t); } }, [showDone, done]);
  const keep = (id, at) => setPin({ id, at, assigned: rowOf(id)?.assigned ?? 0, tile });
  const release = () => { if (pin) { setDone(pin); setPin(null); } };
  const toggle = (id, at) => {
    if (side) { setOpenCat(openCat === id ? null : id); return; }
    if (openCat === id) { setOpenCat(null); release(); }
    else { setDone(null); setOpenCat(id); keep(id, at); }
  };
  const coverPart = (id, at, part) => {
    setDone(null);
    const p = { id, at, assigned: rowOf(id)?.assigned ?? 0, tile };
    setPin(p);
    setCovering({ month, ids: [id], part, pin: p });
  };
  const payoff = data.categories.find(c => c.id === rollSettings(data).payoff);
  const pIcon = payoff ? catIcon(data, payoff) : '';
  const toPayoff = w => <>{pIcon && <span aria-hidden="true">{pIcon}{'\u00a0'}</span>}{payoff?.name}{w ? <> {rollWhenText(w)}</> : null}</>;
  const showAll = <button class="ghost showall" onClick={() => setTile(null)}>Show all</button>;
  const n = ids.length, cats = `categor${n === 1 ? 'y' : 'ies'}`;
  const mon = monthLabel(month).split(' ')[0];
  const coverBar = useCoverBar(coverRef, tile === 'cash' && n > 0);
  const coverAll = () => { setDone(null); setCovering({ month, ids, part: 'cash', all: true }); };
  // After a Cover all cash sheet closes (after the sheet hands focus back): an emptied list's "No cash to
  // cover" takes focus, so TalkBack reads it, instead of focus dropping to the page with the button that
  // opened the sheet. A list that isn't empty keeps focus where the sheet left it, or failing that, on the
  // bottom bar's Cover all cash while it shows, else the heading's (without scrolling the page).
  useEffect(() => {
    if (!allDone) return;
    const t = setTimeout(() => focusAfterCoverAll(emptyRef.current, [coverBar.ref.current?.querySelector?.('button'), coverRef.current], document), 80);
    return () => clearTimeout(t);
  }, [allDone]);

  // When the card parts move to the payoff category, as their lines say (in a later month, card debt
  // from this one moves at this month's end, not that month's).
  const mv = cardMoves(T);
  const movesWhen = () => {
    const ws = rollWhens(mv.byWhen);
    return ws.length === 1 ? rollWhenText(ws[0][0]) : moneyText(rollWhenPhrase(mv.byWhen));
  };

  // The payoff line's "Fund minimums": this month, what the cards' minimum payments still need there
  // (paymentsToFund's simulation, the same amounts as Accounts' Payments to fund).
  const P = tile === 'card' && T.payoffDebt && month === ym() ? paymentsToFund(data, month) : null;
  const minFund = P ? P.fundAll : 0;
  // What "Fund minimums" does, so the line and the button agree: each card's part of it (not its whole
  // shortfall: `left` of that can't be funded while its debt isn't in the payoff category), what the
  // category shares out before them (minFirst: other cards' Ready to pay, or its own shortfall that is no
  // card's debt), and apart from those, what can't be funded here yet (minLeft).
  const minParts = P ? P.lines.filter(l => l.fund > 0 && l.short > l.left).map(l => ({ name: l.name, amount: l.short - l.left })) : [];
  const minFirst = Math.max(0, minFund - minParts.reduce((s, x) => s + x.amount, 0));
  const minLeft = P ? P.lines.reduce((s, l) => s + l.left, 0) : 0;
  // On another month's page, later or earlier, the payoff category isn't funded (payoffFundable): a pointer
  // to this month's page.
  const fundHere = payoffFundable(month);
  const fundMinimums = () => setCovering({ month, ids: [T.payoffDebt.cat.id], minimums: true });

  let head, body, empty;
  if (tile === 'cash') {
    // "Cover all cash" sits in the heading, right under the tile that was tapped. While that one is out of
    // view (scrolled past, or below the fold under a tall header at large text) a compact copy is kept in
    // thumb reach above the bottom bar (useCoverBar).
    head = (
      <div class="fhead fh-cash"><b class="ft"><span aria-hidden="true">💵 </span>{n} {cats} with cash to cover</b>{showAll}
        {n > 0 && <button ref={coverRef} class="primary fcover" disabled={closed} onClick={coverAll}>Cover all cash · <span class="money">{fmt(T.cash)}</span></button>}
      </div>
    );
    // What's still on cards, if anything: "can wait: on Dec 31 it moves to 💳 Card payoff" (rolling on), or
    // that it stays overspent (rolling off, as the On cards heading says).
    const ws = rollWhens(mv.byWhen), oneDate = ws.length === 1 && ws[0][0] !== 'pending';
    const left = <> The <span class="money">{fmt(T.card)}</span> left on cards</>;
    const cardLeft = T.card > 0 && (!mv.moves ? <>{left} stays overspent until you cover it.</>
      : oneDate ? <>{left} can wait: {rollWhenText(ws[0][0])} it moves to {toPayoff(null)}.</>
      : <>{left} can wait: it moves to {toPayoff(null)} {movesWhen()}.</>);
    empty = !shown.length && <FilterEmpty titleRef={emptyRef} title="No cash to cover" text={<>Every cash and debit purchase in {mon} has money behind it.{cardLeft}</>}
      more={T.card > 0 || T.payoffDebt ? <button class="outline" onClick={() => setTile('card')}>See On cards</button> : null} onAll={() => setTile(null)} />;
  } else if (tile === 'card') {
    head = (
      <div class="fhead fh-card"><b class="ft"><span aria-hidden="true">💳 </span>{n ? `${n} ${cats} with card overspending` : 'Card debt to fund'}</b>{showAll}
        {n > 0 && <span class="fs">{mv.moves ? <>Nothing to do now. Left on the card, it moves to {toPayoff(null)} {movesWhen()}, and your card payment covers it there.</> : 'Card purchases these categories had no money for. They stay overspent until you cover them.'}</span>}
      </div>
    );
    empty = !shown.length && !T.payoffDebt && <FilterEmpty title="No card overspending" text={`Every card purchase in ${mon} has money behind it.`}
      more={T.cash > 0 ? <button class="outline" onClick={() => setTile('cash')}>See Cash to cover</button> : null} onAll={() => setTile(null)} />;
  } else {
    const k = T.check.count;
    head = (
      <div class="fhead fh-check"><b class="ft"><span aria-hidden="true">⚠︎ </span>{k} thing{k === 1 ? '' : 's'} to check</b>{showAll}
        {k > 0 && <span class="fs">Bookkeeping, not overspending: purchases with no category, possible duplicates and card debt that isn't budgeted.</span>}
      </div>
    );
    body = (
      <>
        {k === 0 ? <FilterEmpty title="Nothing to check" text="No uncategorized purchases, duplicates or card debt to budget." onAll={() => setTile(null)} />
          : <div class="card mcheck"><CheckItems data={data} mc={mc} ui={ui} expanded /></div>}
        <div class="fnote"><span class="head">The bank check (cash in your budget accounts against what the budget holds) is in the Ready to assign sheet.</span><button class="link" onClick={onBankCheck}>Open the bank check</button></div>
      </>
    );
  }

  // An empty list shows only its empty state (no "0 categories …" line above it).
  const listed = tile === 'check' ? T.check.count > 0 : shown.length > 0 || (tile === 'card' && !!T.payoffDebt);
  return (
    <>
      {listed && head}
      {showDone && (
        <div class="fdone" role="status" tabIndex={-1} ref={doneRef}>
          <DoneLine data={data} month={month} c={doneRow} tile={tile} T={T} onTile={setTile} />
        </div>
      )}
      {empty}
      {tile !== 'check' && shown.length > 0 && (
        <div class="card flist">
          <div class="clist">
            {shown.map((id, at) => {
              const c = rowOf(id);
              return <CategoryRow key={id} c={c} showGroup month={month} mode={tile} parts={partsOf(id)} when={T.when}
                open={openCat === id && !side} picked={side && openCat === id} onToggle={() => toggle(id, at)}
                onCoverPart={part => coverPart(id, at, part)} onTile={setTile} rta={readyToAssign(data, month)} ui={ui} data={data} closed={closed} />;
            })}
          </div>
        </div>
      )}
      {/* Optional goes for the card parts just above (they roll by themselves), not for the payoff block below. */}
      {tile === 'card' && T.when && n > 0 && <span class="head fnote">Covering any of these is optional.</span>}
      {tile === 'card' && T.payoffDebt && (
        <div class="card">
          <span class="eyebrow">Already in {T.payoffDebt.cat.name}</span>
          <div class="kline payoffline">
            <span class="col"><span class="t">{catIcon(data, T.payoffDebt.cat) && <span aria-hidden="true">{catIcon(data, T.payoffDebt.cat)}{'\u00a0'}</span>}{T.payoffDebt.cat.name}</span>
              <span class="sub">Card debt that already moved here. Fund it so your card payments have money behind them.</span>
              {minFund > 0 && <span class="sub minshort"><b>Minimum payments are short.</b> Funding <span class="money">{fmt(minFund)}</span> covers {moneyText(minParts.map(x => `${x.name} ${fmt(x.amount)}`).concat(minFirst > 0 ? [`${fmt(minFirst)} that's shared out first`] : []).join(' · '))}</span>}
              {minLeft > 0 && <span class="sub minleft"><span class="money">{fmt(minLeft)}</span> of the minimums can't be funded here yet: that debt isn't in {T.payoffDebt.cat.name}. <a class="catlink" href="#/accounts">See Payments to fund<span aria-hidden="true">{'\u00a0'}›</span></a></span>}
              {!fundHere && <button type="button" class="link catlink fundptr" onClick={() => goCat(T.payoffDebt.cat.id, ym())}>Fund card debt on {monthLabel(ym()).split(' ')[0]}'s page<span aria-hidden="true">{'\u00a0'}›</span></button>}</span>
            <b class="money neg">{fmt(-T.payoffDebt.amount)}</b>
            {fundHere && <span class="kbtns">
              {minFund > 0 && minFund < T.payoffDebt.amount && <button class="primary" disabled={closed} onClick={fundMinimums}>Fund minimums · <span class="money">{fmt(minFund)}</span></button>}
              <button class="outline" disabled={closed} onClick={() => setCovering({ month, ids: [T.payoffDebt.cat.id] })} aria-label={`Fund all of ${T.payoffDebt.cat.name}`}>Fund all</button>
            </span>}
          </div>
        </div>
      )}
      {body}
      {coverBar.pad > 0 && <div class="fbarpad" aria-hidden="true" style={{ height: coverBar.pad + 'px' }} />}
      {/* In <body>, not here: the wide layout's widgets keep a transform from their entrance animation, and a
          transformed ancestor would hold a fixed bar inside the widget. */}
      {coverBar.show && createPortal(
        <div ref={coverBar.ref} class={'fbar' + (wide ? ' wide' : '')} style={coverBar.style}>
          <button class="primary" disabled={closed} onClick={coverAll}>Cover all cash<span class="fbamt"> · <span class="money">{fmt(T.cash)}</span></span></button>
        </div>, document.body)}
    </>
  );
}

/**
 * The Cash to cover list's bottom bar, a copy of the heading's Cover all cash (ref) kept in thumb reach
 * while that one isn't fully in view above the Menu bar (scrolled past, or below the fold under a tall
 * header at large text or with a banner). { show, style, pad, ref }:
 * - show: the bar is on screen. It's position: fixed (a sticky bar can't leave the page body, so with a
 *   tall header it was pinned below the fold), placed by coverBarPlace from measurements: above the Menu
 *   bar (its height grows with the text and includes the safe-area inset), across the list's column, and
 *   clear of the + button where the two would meet (phones; the wide layout's + is in the window's corner).
 * - pad: px of space after the list while the filter is on, so the last row's Cover can scroll clear of
 *   the bar.
 * - ref: for the bar, whose height is measured once it shows.
 * Measured again on resize, scroll (once a frame) and the Menu bar's resize. Without IntersectionObserver:
 * never shown (the heading's button is there).
 */
function useCoverBar(ref, on) {
  const barRef = useRef(null);
  const again = useRef(null);
  const [show, setShow] = useState(false);
  const [place, setPlace] = useState(null);
  useEffect(() => {
    const el = ref.current;
    if (!on || !el || typeof IntersectionObserver === 'undefined') { setShow(false); setPlace(null); return; }
    let io, ro, raf = 0, bh = -1, lastFab = null;
    const watch = h => {
      io?.disconnect();
      io = new IntersectionObserver(([e]) => { setShow(e.intersectionRatio <= 0.98); measure(); }, { rootMargin: `0px 0px -${h}px 0px`, threshold: [0, 0.5, 0.98, 1] });
      io.observe(el);
    };
    const measure = () => {
      raf = 0;
      const m = measureCoverBar(el, barRef.current, document, lastFab);
      if (m.fab) lastFab = m.fab;
      setPlace(p => (p && p.left === m.place.left && p.right === m.place.right && p.bottom === m.place.bottom && p.pad === m.place.pad ? p : m.place));
      if (m.bbar !== bh) { bh = m.bbar; watch(bh); }
    };
    const soon = () => { if (!raf) raf = (globalThis.requestAnimationFrame || (f => setTimeout(f, 16)))(measure); };
    again.current = measure;
    measure();
    addEventListener('resize', measure);
    addEventListener('scroll', soon, { passive: true });
    const bb = document.querySelector?.('.bbar');
    if (bb && typeof ResizeObserver !== 'undefined') { ro = new ResizeObserver(soon); ro.observe(bb); }
    return () => {
      io?.disconnect(); ro?.disconnect(); again.current = null;
      if (raf) (globalThis.cancelAnimationFrame || clearTimeout)(raf);
      removeEventListener('resize', measure); removeEventListener('scroll', soon);
    };
  }, [on]);
  // The bar's own height (for pad) once it's there.
  useEffect(() => { if (show) again.current?.(); }, [show]);
  if (!on || !place) return { show: false, pad: 0, style: null, ref: barRef };
  const style = { bottom: place.bottom == null ? 'calc(8px + env(safe-area-inset-bottom))' : place.bottom + 'px' };
  if (place.left != null) { style.left = place.left + 'px'; style.right = place.right + 'px'; }
  return { show, pad: place.pad, style, ref: barRef };
}

const rectOf = n => (n && n.getBoundingClientRect && (!n.getClientRects || n.getClientRects().length) ? n.getBoundingClientRect() : null);

/** The page measurements coverBarPlace needs: the Menu bar's height, the list column (the heading the
 * button sits in), the + button (or, while it's away for a sheet, where it was), the bar's height and the
 * page body's bottom padding. */
export function measureCoverBar(btn, bar, doc, lastFab = null) {
  const bb = rectOf(doc.querySelector?.('.bbar'));
  const col = rectOf(btn.parentNode) || null;
  const f = rectOf(doc.querySelector?.('.fab'));
  const fab = f ? { left: f.left, right: f.right } : lastFab;
  const body = btn.closest?.('main.body');
  const padBottom = body && typeof getComputedStyle === 'function' ? parseFloat(getComputedStyle(body).paddingBottom) || 0 : 0;
  const vw = doc.documentElement?.clientWidth || globalThis.innerWidth || 0;
  const barH = rectOf(bar)?.height || 0;
  const bbar = bb ? Math.ceil(bb.height) : 0;
  return { bbar, fab: f ? fab : null, place: coverBarPlace({ vw, col: col && vw ? { left: col.left, right: col.right } : null, bbar, fab, barH, padBottom }) };
}

/**
 * Where the fixed Cover all cash bar goes, in px from the window's edges. bottom: 8px above the Menu bar
 * (bbar: its measured height; 0 when there's none, then null: 8px above the safe area, set in CSS calc).
 * left/right: the list column's edges (null when it can't be measured: the CSS defaults), with the right
 * edge pulled in 8px short of the + button when the + button is over the column. pad: what the list's end
 * needs beyond the page body's own bottom padding so its last row scrolls clear of the bar (barH: the bar's
 * height, about 64px until measured).
 */
export function coverBarPlace({ vw, col, bbar, fab, barH, padBottom = 0 }) {
  const bottom = bbar > 0 ? bbar + 8 : null;
  let left = null, right = null;
  if (col) {
    left = Math.max(0, Math.round(col.left));
    right = Math.max(0, Math.round(vw - col.right));
    if (fab && fab.left < vw - right && fab.right > left) right = Math.max(right, Math.ceil(vw - fab.left + 8));
  }
  const pad = Math.max(0, Math.ceil((bottom ?? 8) + (barH || 64) + 8 - padBottom));
  return { left, right, bottom, pad };
}

/** "Groceries: cash covered. Its $25.00 on Visa Demo can wait · On cards" (or the card version). */
function DoneLine({ data, month, c, tile, T, onTile }) {
  const p = c.available < 0 ? overspendParts(data, month, c) : { cash: 0, cards: [], card: 0 };
  // "$25.00 on Visa Demo and $40.00 on Store card"
  const onCards = p.cards.map((k, i) => <Fragment key={k.id}>{i ? (i === p.cards.length - 1 ? ' and ' : ', ') : ''}<span class="money">{fmt(k.amount)}</span> on {k.name}</Fragment>);
  const go = (k, label) => <button class="link" onClick={() => onTile(k)}>{label}</button>;
  if (tile === 'cash') {
    return <><span aria-hidden="true">✓ </span>{c.name}: cash covered.{p.card > 0 && <> Its {onCards} {T.when ? 'can wait' : 'is under On cards'} · {go('card', 'On cards')}</>}</>;
  }
  return <><span aria-hidden="true">✓ </span>{c.name}: {p.cash > 0 ? 'card part covered.' : 'covered.'}{p.cash > 0 && <> Its <span class="money">{fmt(p.cash)}</span> cash is under {go('cash', 'Cash to cover')}.</>}{p.card > 0 && <> {onCards} still on cards.</>}</>;
}

/**
 * Focus after a Cover all cash sheet closes: the emptied list's "No cash to cover" (empty), or, when
 * something is still listed and focus was lost, the first of covers (the bottom bar's button while it shows,
 * then the heading's) that's on the page, without scrolling to it. Otherwise focus stays where the sheet
 * put it back. Returns the element focused, or null.
 */
export function focusAfterCoverAll(empty, covers, doc) {
  const on = n => !!n && n.isConnected !== false;
  if (on(empty)) { empty.focus(); return empty; }
  const at = doc.activeElement;
  if (at && at !== doc.body && at.isConnected !== false) return null;
  const to = covers.find(on) || null;
  to?.focus({ preventScroll: true });
  return to;
}

/** A filtered list with nothing in it: a ✓, what that means, and the way back. */
function FilterEmpty({ title, text, more, onAll, titleRef }) {
  return (
    <div class="card fempty">
      <span class="fok" aria-hidden="true">✓</span>
      <b class="fetitle" tabIndex={titleRef ? -1 : undefined} ref={titleRef}>{title}</b>
      <span class="head">{text}</span>
      <button class="primary" onClick={onAll}>Show all categories</button>
      {more}
    </div>
  );
}

/**
 * An overspent category's card parts, in the On cards list: one line per card, with an outline Cover
 * for what can be covered now (optional while it rolls to the payoff category), card debt that moves
 * there before this month (no Cover), and a pointer to the cash part, which lives under Cash to cover.
 */
function CardParts({ data, month, c, p, when, closed, onCoverPart, onTile, onToggle }) {
  const payoff = data.categories.find(x => x.id === rollSettings(data).payoff);
  const pIcon = payoff ? catIcon(data, payoff) : '';
  const toPayoff = w => <>{pIcon && <span aria-hidden="true">{pIcon}{'\u00a0'}</span>}{payoff?.name} {rollWhenText(w)}</>;
  return (
    <div class="kparts" onClick={e => { if (!e.target.closest('button')) onToggle(); }}>
      {p.cards.map(k => <Fragment key={k.id}>
        {k.here > 0 && (
          <div class="kline">
            <span class="col"><span class="t"><span aria-hidden="true">💳 </span>{k.name} <span class="money">{fmt(k.here)}</span></span>
              <span class="sub">{when ? <>Can wait · moves to {toPayoff(when)}</> : 'Stays overspent until you cover it'}</span></span>
            <button class="outline" disabled={closed} onClick={() => onCoverPart({ card: k.id, cap: k.here })} aria-label={`Cover ${c.name} on ${k.name}`}>Cover</button>
          </div>
        )}
        {k.before.map(([w, x]) => (
          <div class="kline" key={w}>
            <span class="col"><span class="t"><span aria-hidden="true">💳 </span>{k.name} <span class="money">{fmt(x)}</span></span>
              <span class="sub">Moves to {toPayoff(w)}</span></span>
          </div>
        ))}
      </Fragment>)}
      {p.cash > 0 && <div class="kcash">+ <span aria-hidden="true">💵 </span><span class="money">{fmt(p.cash)}</span> cash, under <button class="link" onClick={() => onTile('cash')}>Cash to cover</button></div>}
    </div>
  );
}

/**
 * Money check's bookkeeping items: tips not posted yet, uncategorized purchases, possible duplicates,
 * card starting debt not budgeted, and a leftover "taken from next month". In the To check list
 * (expanded) the lists start open.
 */
function CheckItems({ data, mc, ui, expanded = false }) {
  const [uncatOpen, setUncatOpen] = useState(expanded);
  const [tipsOpen, setTipsOpen] = useState(expanded);
  const [dupOpen, setDupOpen] = useState(expanded);
  const [tipAsk, setTipAsk] = useState(null);
  // Duplicates: after a dismiss or delete the next card slides under the finger, so a quick second tap
  // would act on a pair nobody looked at (and its toast would push out the first one's Undo). Taps on
  // the list's buttons are ignored for 600 ms after each one.
  const dupHold = useRef(0);
  const dupTap = fn => async () => {
    if (Date.now() < dupHold.current) return;
    dupHold.current = Infinity;   // and while it runs
    try { await fn(); } finally { dupHold.current = Date.now() + 600; }   // counted from when the card goes
  };
  const catName = Object.fromEntries(data.categories.map(c => [c.id, c.name]));
  const acctName = Object.fromEntries(data.accounts.map(a => [a.id, a.name]));
  const st = staleTips(data);
  return (
    <>
        {st.length > 0 && (
            <>
              <button type="button" class="warn info" aria-expanded={tipsOpen} onClick={() => setTipsOpen(o => !o)}>
                <span><span aria-hidden="true">💵 </span>{st.length} tip{st.length === 1 ? '' : 's'} not posted yet · <span class="money">{fmt(st.reduce((s, t) => s + t.tip_pending, 0))}</span></span><span>{tipsOpen ? 'Hide' : <>Show<span aria-hidden="true"> ›</span></>}</span>
              </button>
              {tipsOpen && (
                <div>
                  <span class="head">Your bank still shows these without the tip after {TIP_REMIND_DAYS}+ days. Tap one when you've checked your bank.</span>
                  {st.map(t => (
                    <div class="txrow" key={t.id}>
                      <div class="main" onClick={() => setTipAsk(t)}>
                        <div class="p">{t.payee || '(no payee)'}</div>
                        <div class="s">{dayLabel(t.date)} · {acctName[t.account_id]} · bank shows <span class="money">{fmt(Math.abs(t.amount + t.tip_pending))}</span></div>
                      </div>
                      <span class="money" style="font-weight:600" onClick={() => setTipAsk(t)}>{fmt(t.amount)}</span>
                    </div>
                  ))}
                </div>
              )}
              {tipAsk && <TipClear tx={tipAsk} onClose={() => setTipAsk(null)} />}
            </>
        )}
        {mc.uncategorized.length > 0 && (
          <>
            <button type="button" class="warn amber" aria-expanded={uncatOpen} onClick={() => setUncatOpen(o => !o)}>
              <span>{mc.uncategorized.length} uncategorized · <span class="money">{fmt(mc.uncategorized.reduce((s, t) => s + t.amount, 0))}</span></span><span>{uncatOpen ? 'Hide' : <>Show<span aria-hidden="true"> ›</span></>}</span>
            </button>
            {uncatOpen && (
              <div>
                {mc.uncategorized.slice(0, 30).map(t => (
                  <div class="txrow chkrow" key={t.id}>
                    <div class="main" onClick={() => ui.open({ tx: t })}>
                      <div class="p">{t.payee || '(no payee)'}</div>
                      <div class="s">{dayLabel(t.date)} · {acctName[t.account_id]}{t.memo ? ` · ${t.memo}` : ''}</div>
                    </div>
                    <span class="money" style="font-weight:600" onClick={() => ui.open({ tx: t })}>{fmt(t.amount)}</span>
                    <button class="ghost chkbtn" onClick={() => ui.open({ tx: t })}>Categorize</button>
                  </div>
                ))}
                {mc.uncategorized.length > 30 && <span class="head">…and {mc.uncategorized.length - 30} more. Use an account's Select mode to categorize in bulk.</span>}
              </div>
            )}
          </>
        )}
        {mc.dups.length > 0 && (
          <>
            <button type="button" class="warn amber" aria-expanded={dupOpen} onClick={() => setDupOpen(o => !o)}><span>{mc.dups.length} possible duplicate{mc.dups.length === 1 ? '' : 's'}</span><span>{dupOpen ? 'Hide' : <>Show<span aria-hidden="true"> ›</span></>}</span></button>
            {dupOpen && mc.dups.map(([a, b]) => (
              <div key={a.id + b.id} style="border:1px solid var(--line);border-radius:10px;padding:4px 8px">
                {[a, b].map(t => (
                  <div class="txrow" key={t.id} style="padding:6px 0">
                    <div class="main" onClick={() => ui.open({ tx: t })}>
                      <div class="p">{t.transfer_id ? (t.category_id ? `Loan payment · ${catName[t.category_id]}` : 'Transfer') : t.payee || '(no payee)'}</div>
                      <div class="s">{dayLabel(t.date)} · {acctName[t.account_id]}{!t.transfer_id ? ` · ${t.category_id ? catName[t.category_id] : 'uncategorized'}` : ''}</div>
                    </div>
                    <span class="money" style="font-weight:600">{fmt(t.amount)}</span>
                    <button class="ghost chkbtn" aria-label="Delete this one" onClick={dupTap(async () => { const legs = t.transfer_id ? data.txs.filter(x => x.transfer_id === t.transfer_id) : [t]; for (const x of legs) await remove('transactions', x.id); ui.toast('Deleted', { undo: async () => { for (const x of legs) await restore('transactions', x.id); } }); })}>✕</button>
                  </div>
                ))}
                <span class="head">Same account, same amount, same day or next. Keep one; if it's a loan payment, keep the Transfer and give it the category.</span>
                {canChangeAll() && <div class="row" style="justify-content:flex-end"><button class="ghost chkbtn" onClick={dupTap(async () => { const k = notDupKey(a.id, b.id); await setPref(k, '1'); ui.toast('Marked not a duplicate', { undo: () => remove('household_prefs', k) }); })}>Not a duplicate</button></div>}
              </div>
            ))}
          </>
        )}
        {mc.cardDebt.map(({ a, uncovered }) => (
          <a class="warn amber" key={a.id} href={'#/accounts/' + a.id} style="text-decoration:none">
            <span>{a.name}: <span class="money">{fmt(-uncovered)}</span> starting debt not budgeted</span><span>View ›</span>
          </a>
        ))}
        {mc.staleBorrow && (
          <div class="warn amber">
            <span><span class="money">{fmt(mc.staleBorrow.extra)}</span> taken from {monthLabel(mc.staleBorrow.month).split(' ')[0]}'s money no longer covers anything (not counted)</span>
            <button class="ghost chkbtn" onClick={async () => { await clearStaleBorrow(mc.staleBorrow, data); ui.toast('Cleared'); }}>Clear</button>
          </div>
        )}
    </>
  );
}

function DueRow({ s, data }) {
  const ui = useUI();
  const acct = data.accounts.find(a => a.id === s.account_id);
  const cat = data.categories.find(c => c.id === s.category_id);
  return (
    <div class="due duewrap">
      <div class="main">
        <div class="p">{s.transfer_to ? `Transfer to ${data.accounts.find(a => a.id === s.transfer_to)?.name}` : s.payee}</div>
        <div class="s">{dayLabel(s.next_date)} · {acct?.name}{cat ? ` · ${cat.name}` : s.transfer_to ? ' · transfer' : ''}</div>
      </div>
      <span class="dueacts">
        <span class={'money ' + (s.amount > 0 ? 'pos' : '')} style="font-weight:600">{fmt(s.amount)}</span>
        {/* "Add purchases" can't change schedules: the row is shown read-only. */}
        {canChangeAll() && <>
          <button class="primary" style="min-height:44px;padding:6px 12px" onClick={async () => { await postScheduled(s); ui.toast(`Posted ${s.payee || 'transfer'}`); }}>Post</button>
          <button class="ghost" style="min-height:44px;padding:6px 10px" onClick={() => skipScheduled(s)}>Skip</button>
        </>}
      </span>
    </div>
  );
}

/**
 * One category in the Budget list: the whole name on its own line (it wraps, never "…") with only
 * Available beside it, a quiet "Spent $X of $Y · Group" line, and for an overspent category its split as
 * chips (💵 cash, 💳 each card) with, in the plain list, a Cover for the cash part beside them ("Cover
 * $40.00": the Cover sheet opened on its cash part) or, all on cards, "can stay on the card" and a quiet
 * outline "Cover…" (rowCover). In a status tile's filtered list (mode 'cash' or 'card') the row also
 * has the Cover for its part: the cash part beside the chips, or one line per card with its own Cover.
 * parts: overspendParts (worked out here when not given); when: cardRollWhen; onCoverPart(part) opens
 * the Cover sheet for a part ('cash' or { card, cap }); onTile(k) switches to another tile's list.
 */
function CategoryRow({ view = 'list', showGroup = false, c, month, open, picked, onToggle, rta, ui, data, closed, inline = false, mode = null, parts = null, when = null, onCoverPart, onTile }) {
  const [merging, setMerging] = useState(false);
  const [moving, setMoving] = useState(false);
  const [covering, setCovering] = useState(false);   // false, or { part }: the Cover sheet (part: 'cash', { card }, or null for all)
  const [taking, setTaking] = useState(false);       // the payoff category's Take back sheet
  const takeRef = useRef(null);
  // Envelope filling: when money is assigned in, the bar or ring pours up with a shimmer.
  const [pour, setPour] = useState(false);
  const lastAssigned = useRef(c.assigned);
  useEffect(() => {
    if (c.assigned > lastAssigned.current) { setPour(true); const t = setTimeout(() => setPour(false), 900); lastAssigned.current = c.assigned; return () => clearTimeout(t); }
    lastAssigned.current = c.assigned;
  }, [c.assigned]);
  const spent = -Math.min(0, c.activity);
  const total = Math.max(spent + Math.max(c.available, 0), 1);
  const pct = Math.min(100, Math.round(spent / total * 100));
  const over = c.available < 0;
  // This month or later, the sheet shows the overspending in parts, each with its own Cover (not for the
  // payoff category, whose shortfall is card debt to fund). Past months keep the single Cover button.
  const split = over && month >= ym() && c.id !== data.prefs?.payoff_category_id;
  const pc = pace(c, month);
  // A share each paycheck (payfund.js, the switch on, this month's page): what a monthly target asks for now.
  const psPF = payFunding(data, month, today()), psAll = psPF.byId[c.id];
  const ps = psAll && psAll.kind === 'share' ? psAll : null;
  const psNow = psPF.last ? 'this check' : 'now';
  const avCls = over ? 'neg' : c.available > 0 ? 'pos' : 'muted';
  // Money taken from this category's bill to cover overspending, to put back after payday.
  const refill = month === ym() ? liveRefills(data).find(e => e.cat === c.id) : null;
  const isPayoff = c.id === data.prefs?.payoff_category_id;
  // The payoff category's sheet: money set aside there for card payments, which can be taken back.
  // In a later month only what was assigned in that month comes back there (payoffTakeable): the rest is
  // taken back on the page of the month it sits in.
  const aside = open && isPayoff ? payoffSetAside(data, month) : null;
  const takeable = aside ? payoffTakeable(data, month) : null;
  // Of this month's Assigned there, the part that only matches card payments already made (it's nowhere
  // but in Assigned): said under the box, since a typed Assigned is written as typed.
  const matched = open && isPayoff ? payoffMatched(data, month) : null;
  // On another month's page, later or earlier, nothing is added to it (Add, Move… in, Fund: payoffFundable); one line points
  // to this month's page instead. The typed Assigned stays, written as typed.
  const noFund = isPayoff && !payoffFundable(month);
  const nowMonth = ym(), nowName = monthLabel(nowMonth).split(' ')[0], pageName = monthLabel(month).split(' ')[0];
  // On an earlier month's page, the part of what that page shows set aside that doesn't come back there: used
  // by a payment or taken back since, or still set aside but changed since (a purchase, a payment) so that
  // only this month's page can take it back to the cent.
  const gone = takeable && month < nowMonth ? aside.total - takeable.here : 0;
  // The split of an overspent row (not the payoff category's: its shortfall is card debt to fund).
  const p = parts || (over && !isPayoff && !inline ? overspendParts(data, month, c) : null);
  // The Budget list's own Cover beside the pills (not in a tile's list, which has its own; not for people
  // who can't change the budget): the cash part, or for an all-card row a quiet "Cover…" (rowCover).
  const rc = p && !mode && canChangeAll() ? rowCover(data, month, c, p) : null;
  const [rowSheet, setRowSheet] = useState(null);   // rowCover's open: the Cover sheet from the row's button
  // "Spent $665.00 of $600.00": of what it had this month (assigned, plus any carried in), when that's
  // just what was assigned; otherwise both, so carried money or carried overspending never reads wrong.
  const had = spent + c.available;
  const spentLine = over && isPayoff ? <>Card debt to fund: <span class="money">{fmt(-c.available)}</span>{!open && !inline && <span class="tapcue"> · tap to fund</span>}</>
    : had === c.assigned && c.assigned >= 0
    ? <>Spent <span class="money">{fmt(spent)}</span> of <span class="money">{fmt(c.assigned)}</span></>
    : <>Spent <span class="money">{fmt(spent)}</span> · <span class="money">{fmt(c.assigned)}</span> assigned</>;
  // Secondary details under a list row: daily pace, goal progress (the overspending itself is in the
  // chips, the payoff category's card debt in its Spent line, and over plan is the ▲ beside the name).
  const extra = [
    pc && !over && `${fmt(pc.perDay)}/day for ${pc.daysLeft} day${pc.daysLeft === 1 ? '' : 's'}`,
    c.target > 0 && !over && (c.goal_type === 'by_date' && c.goal_date
      ? (c.available >= c.target ? 'goal reached' : `${fmt(goalNeed(c, month))} this month → ${fmt(c.target)} by ${new Date(c.goal_date + 'T00:00:00').toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}`)
      : (goalNeed(c, month) > 0 ? (ps ? (ps.now > 0 ? `${fmt(ps.now)} to target ${psNow} · ${fmt(ps.need)} this month` : `✓ ${psNow} · ${fmt(ps.need)} more this month`) : `${fmt(goalNeed(c, month))} to target`) : '')),
  ].filter(Boolean).reduce((out, x, i) => (i ? [...out, ' · ', x] : [x]), []);
  const [val, setVal] = useState(null);
  const [target, setTarget] = useState(null);
  const [note, setNote] = useState(null);
  const [scheduling, setScheduling] = useState(null);   // new scheduled bill from this category's target
  const [add, setAdd] = useState('');
  // Add: for the payoff category, what's written is what makes `cents` arrive (assignedAfterAdd).
  const doAdd = async () => { const cents = parseMoney(add); if (!cents || (isPayoff && !payoffFundable(month))) return; await assign(c.id, month, assignedAfterAdd(data, month, c, cents)); ui.toast(`${c.name} now ${fmt(c.available + cents)}`); setAdd(''); };
  // Not an amount ("-", "."): left as it was. Cleared: $0.
  const commit = async () => { if (val !== null) { const v = readMoney(val); setVal(null); if (v !== null && v !== c.assigned) await assign(c.id, month, v); } };
  const saveCat = async patch => { const { group_name, group_sort, assigned, activity, available, ...row } = c; await put('categories', { ...row, ...patch }); };
  const saveMeta = async () => {
    const patch = {};
    if (target !== null && readMoney(target) !== null) patch.target = readMoney(target);
    if (note !== null) patch.note = note.trim();
    if (Object.keys(patch).length) { const { group_name, group_sort, assigned, activity, available, ...row } = c; await put('categories', { ...row, ...patch }); }
    setTarget(null); setNote(null);
  };
  // The category's details: in a pop-up from the list (tap outside, Back or Close to close it), or
  // inline in a wide screen's Category detail panel.
  const details = open && (
        <>
          {closed && <div class="head">🔒 Month closed — assignments locked.</div>}
          {split && <Overspent data={data} month={month} c={c} closed={closed} onCover={part => setCovering({ part })} />}
          <LeftoverNote data={data} month={month} c={c} />
          <PaidWith data={data} month={month} c={c} />
          <BorrowNote data={data} month={month} c={c} />
          {aside && aside.total > 0 && (
            <div class="setaside">
              <span class="col"><b><span class="money">{fmt(aside.total)}</span> set aside for card payments</b>
                <span class="sub">{moneyText(aside.cards.map(k => `${k.name} ${fmt(k.amount)}`).concat(aside.spare > 0 ? [`${fmt(aside.spare)} not needed by any card`] : []).join(' · '))}</span></span>
              {takeable.here > 0 && <button ref={takeRef} class="outline" disabled={closed} onClick={() => setTaking(true)}>Take back {(takeable.earlier > 0 || gone > 0) && <span class="money">{fmt(takeable.here)} </span>}{payoffBorrowed(data, month) > 0 ? '' : 'to Ready to assign'}</button>}
              {gone > 0 && <span class="sub aside-earlier">{takeable.here > 0 ? <>The other <span class="money">{fmt(gone)}</span> isn't taken back on this page: card payments, purchases or take-backs have changed it since {pageName}. </> : <>None of it is taken back on this page: card payments, purchases or take-backs have changed it since {pageName}. </>}
                <button type="button" class="link catlink" onClick={() => goCat(c.id, nowMonth)}>See what's set aside on {nowName}'s page<span aria-hidden="true">{'\u00a0'}›</span></button></span>}
              {takeable.earlier > 0 && <span class="sub aside-earlier">{takeable.here > 0 ? <><span class="money">{fmt(takeable.earlier)}</span> of it was set aside before {monthLabel(month).split(' ')[0]}. </> : <>It was set aside before {monthLabel(month).split(' ')[0]}. </>}
                <button type="button" class="link catlink" onClick={() => goCat(c.id, takeable.at)}>Take {takeable.here > 0 ? 'that' : 'money'} back on {monthLabel(takeable.at).split(' ')[0]}'s page<span aria-hidden="true">{'\u00a0'}›</span></button></span>}
            </div>
          )}
          {taking && <TakeBackSheet c={c} data={data} month={month} ui={ui} onClose={() => { setTaking(false); setTimeout(() => { const b = takeRef.current; if (b && b.isConnected !== false) b.focus?.({ preventScroll: true }); }, 60); }} />}
          <div class="edit" style={closed ? 'opacity:.5;pointer-events:none' : ''}>
            <label class="head" style="display:flex;flex-direction:column;gap:2px">Assigned this month
              <span class="mbox"><input class="num money" inputMode="decimal" value={val ?? (c.assigned / 100).toFixed(2)} onFocus={e => e.target.select()}
                onInput={e => setVal(e.target.value)} onBlur={commit} onKeyDown={e => e.key === 'Enter' && e.target.blur()} aria-label="Assigned this month" /></span>
            </label>
            {over && !split && !noFund && <button class="primary" onClick={() => setCovering({ part: null })}>{isPayoff ? 'Fund' : 'Cover'} <span class="money">{fmt(-c.available)}</span></button>}
            {/* No Zero when all of Assigned only matches payments already made: it would give nothing back
                (this month's page; on another month's, Zero can still change this month's Ready to assign). */}
            {c.assigned > 0 && !(matched && matched.matched > 0 && !matched.counts && month === nowMonth) && <button class="ghost" onClick={() => assign(c.id, month, 0)}>Zero</button>}
            <button onClick={() => setMoving(true)}>Move…</button>
          </div>
          {matched && matched.matched > 0 && val === null && (
            // Another month's page: only what that page shows (which payments it matches, and what lowering
            // it does to this month, differ from page to page).
            <div class="head matchednote" role="note">{month !== nowMonth
              ? (matched.counts > 0
                ? <><span class="money">{fmt(matched.matched)}</span> of Assigned matches card payments beyond what was set aside, so on {pageName}'s page it isn't in Available. The other <span class="money">{fmt(matched.counts)}</span> is.</>
                : <>This <span class="money">{fmt(matched.matched)}</span> matches card payments beyond what was set aside, so on {pageName}'s page none of it is in Available.</>)
              : matched.counts > 0
              ? <><span class="money">{fmt(matched.matched)}</span> of Assigned matches card payments you already made this month beyond what was set aside. The other <span class="money">{fmt(matched.counts)}</span> counts in Available.</>
              : <>This <span class="money">{fmt(matched.matched)}</span> matches card payments you already made this month beyond what was set aside. None of it is set aside, and lowering it gives nothing back.</>}</div>
          )}
          {covering && !noFund && <CoverSheet data={data} month={month} ids={[c.id]} part={covering.part} ui={ui} onClose={() => setCovering(false)} />}
          {moving && <MoveSheet c={c} data={data} month={month} rta={rta} ui={ui} onClose={() => setMoving(false)} />}
          {noFund && !closed && <div class="head fundptr"><button type="button" class="link catlink" onClick={() => goCat(c.id, nowMonth)}>Fund card debt on {nowName}'s page<span aria-hidden="true">{'\u00a0'}›</span></button></div>}
          {!noFund && <><div class="addrow" style={closed ? 'display:none' : ''}>
            <span class="lbl">Add</span>
            <input class="num" inputMode="decimal" placeholder="0.00" value={add} onInput={e => setAdd(e.target.value)} aria-label="Amount to add"
              onKeyDown={e => { if (e.key === 'Enter') doAdd(); }} />
            <button class="primary" disabled={!parseMoney(add)} onClick={doAdd}>+ <span class="money">{fmt(parseMoney(add) || 0)}</span></button>
          </div>
          <div class="head">{rta > 0 ? <>Ready to assign: <b class="money">{fmt(rta)}</b> · <button class="link" style="font-size:12px" onClick={() => setAdd((rta / 100).toFixed(2))}>use all</button></> : 'Nothing left in Ready to Assign'}</div></>}
          <div class="trendwrap"><Trend c={c} data={data} month={month} /></div>
          <div class="recentwrap"><RecentForCategory c={c} data={data} ui={ui} /></div>
          <div class="grid2" style="margin-top:4px">
            <label class="head">Goal
              <Select value={c.goal_type || 'monthly'} onChange={e => saveCat({ goal_type: e.target.value })}>
                <option value="monthly">Refill to amount each month</option>
                <option value="by_date">Save amount by a date</option>
              </Select>
            </label>
            <label class="head">{c.goal_type === 'by_date' ? 'Save up' : 'Monthly target'}<span class="mbox"><input class="num money" inputMode="decimal" value={target ?? (c.target ? (c.target / 100).toFixed(2) : '')} placeholder="none" onInput={e => setTarget(e.target.value)} onBlur={saveMeta} /></span></label>
          </div>
          {c.target > 0 && c.goal_type !== 'by_date' && !data.scheduled.some(s => s.category_id === c.id && !s.deleted) && (
            <button class="link schedlink" onClick={() => setScheduling({ payee: c.name.replace(/^\p{Extended_Pictographic}\s*/u, ''), amount: -c.target, category_id: c.id, frequency: 'monthly' })}>⟳ Schedule <span class="money">{fmt(c.target)}</span> as a monthly bill</button>
          )}
          {scheduling && <Editor data={data} row={scheduling} onClose={() => setScheduling(null)} />}
          {c.goal_type === 'by_date' && (
            <div class="grid2">
              <label class="head">By<input type="date" value={c.goal_date || ''} onChange={e => saveCat({ goal_date: e.target.value || null })} /></label>
              <span class="head" style="align-self:end">{moneyText(c.goal_date && c.target ? `${fmt(goalNeed(c, month))}/month for ${Math.max(1, monthsUntil(month, c.goal_date) + 1)} months` : 'Set amount and date')}</span>
            </div>
          )}
          <NameField data={data} c={c} ui={ui} />
          <IconField data={data} c={c} />
          <label class="head">Note<input value={note ?? c.note ?? ''} placeholder="e.g. renews Jan 15" onInput={e => setNote(e.target.value)} onBlur={saveMeta} /></label>
          <div class="row">
            <button class="ghost" style="font-size:12px" onClick={() => setMerging(m => !m)}>{merging ? 'Cancel' : 'Delete / merge…'}</button>
          </div>
          {merging && <MergeCategory c={c} data={data} ui={ui} onDone={() => setMerging(false)} />}
        </>
  );
  return (
    <div class={'cat ' + view + (open ? ' open' : '') + (picked ? ' picked' : '') + (pour ? ' pour' : '')} id={'cat-' + c.id}>
        {/* A button for the keyboard and screen readers (Tab, Enter/Space), so the sheet's focus restore
            lands back on this row; it looks and taps as before. */}
        <div class="crow" onClick={onToggle} role="button" tabIndex={0} aria-expanded={open || picked}
          onKeyDown={e => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onToggle(); } }}>
          <span class="n"><span class="nline"><Icon data={data} c={c} /><span class="nm">{c.name}</span>{overPlan(c) > 0 && <span class="pill overplan" title={moneyMask(`Spent ${fmt(spentOf(c))} of ${fmt(c.target)} planned`)} aria-label="over plan">▲</span>}{c.target > 0 && goalNeed(c, month) === 0 && !overPlan(c) && <span class="pill" aria-label="target met">✓</span>}</span></span>
          <span class="avw"><Roll class={'av money ' + avCls} value={c.available} /></span>
          <div class={'thin ' + (over ? 'over' : '')}><i style={`width:${over ? 100 : pct}%`} /></div>
          <span class="meta"><span>{spentLine}</span>{showGroup && <span class="grp">{c.group_name}</span>}</span>
        </div>
      {p && mode !== 'card' && (p.cash > 0 || p.cards.length > 0) && (
        <div class="pchips" onClick={e => { if (!e.target.closest('button')) onToggle(); }}>
          <span class="chipset">
            {p.cash > 0 && <span class="pchip c"><span aria-hidden="true">💵 </span>Cash <span class="money">{fmt(p.cash)}</span></span>}
            {p.cards.map(k => <span class="pchip k" key={k.id}><span aria-hidden="true">💳 </span>{k.name} <span class="money">{fmt(k.amount)}</span></span>)}
            {rc?.why && <span class="why">{rc.why}</span>}
          </span>
          {mode === 'cash' && p.cash > 0 && canChangeAll() && <button class="primary" disabled={closed} onClick={() => onCoverPart('cash')} aria-label={`Cover ${c.name}'s cash part`}>Cover</button>}
          {rc && (rc.kind === 'cash'
            ? <button class="primary rowcover" disabled={closed} onClick={() => setRowSheet(rc.open)} aria-label={moneyMask(`Cover ${fmt(rc.amount)} cash for ${c.name}`)}>Cover <span class="money">{fmt(rc.amount)}</span></button>
            : <button class="quiet rowcover" disabled={closed} onClick={() => setRowSheet(rc.open)} aria-label={moneyMask(`Cover ${c.name}: ${fmt(rc.amount)} on ${rc.on}`)}>Cover…</button>)}
        </div>
      )}
      {rowSheet && <CoverSheet data={data} month={month} ids={[c.id]} part={rowSheet.part || null} start={rowSheet.start || null} ui={ui} onClose={() => setRowSheet(null)} />}
      {p && mode === 'card' && <CardParts data={data} month={month} c={c} p={p} when={when} closed={closed} onCoverPart={onCoverPart} onTile={onTile} onToggle={onToggle} />}
      {view === 'list' && extra.length > 0 && <div class="head" onClick={onToggle}>{moneyText(extra)}</div>}
      {refill && <div class="catnote later" onClick={onToggle}><span aria-hidden="true">↻</span> <span class="money">{fmt(refill.need)}</span> to put back by {shortDay(refill.by)}</div>}
      {c.note && !open && <div class="note" onClick={onToggle}>{c.note}</div>}
      {open && (inline ? details : <CatSheet c={c} data={data} month={month} onClose={onToggle}>{details}</CatSheet>)}
    </div>
  );
}

/**
 * Tapping Ready to Assign: the money in your budget (to compare with your bank) and where it is, plus
 * holding money for next month.
 */
function ReadySheet({ start, data, v, month, nextName, closed, onClose }) {
  useModal(onClose);
  const [tabS, setTab] = useState(start || 'check');   // two tabs, so each fits on a phone screen without scrolling
  // An earlier month's page: the header's Ready to assign is today's (readyToAssign), and this check is of
  // the month's end, so it has no Ready to assign line (see `outside`). Nothing more is held from a month
  // that is over; a hold it made can still be released.
  const past = month < ym(), mon = monthLabel(month).split(' ')[0];
  const tab = past && !(v.held_for_next > 0) ? 'check' : tabS;
  const [val, setVal] = useState((v.held_for_next / 100).toFixed(2));
  const next = addMonths(month, 1);
  const cents = readMoney(val);   // null: not an amount, so Hold waits for one
  const max = v.ready_to_assign + v.held_for_next;
  const save = async () => { if (cents === null) return; await assign(HOLD, next, Math.max(0, cents)); onClose(); };
  const rows = v.groups.flatMap(g => g.rows);
  const inCats = rows.reduce((s, r) => s + Math.max(0, r.available), 0);   // overspending not taken off
  const txsTo = data.txs.filter(t => t.date.slice(0, 7) <= month);
  const isDebt = a => a.type === 'credit' || a.type === 'loan';
  const live = data.accounts.filter(a => !a.closed && !a.deleted);
  const bank = balances(live.filter(a => a.on_budget && !isDebt(a)), txsTo);
  const bankTotal = bank.reduce((s, a) => s + a.balance, 0);
  const debts = balances(live.filter(isDebt), txsTo).filter(a => a.balance !== 0);
  // An earlier month: what was set aside for cards, and each card's figures, at that month's end
  // (coverageAsOf): purchases, payments and take-backs made since are no part of it.
  const cov = past ? coverageAsOf(data, month) : coverageAll(data, month);
  const forCards = debts.filter(a => a.type === 'credit').reduce((s, a) => s + (cov[a.id]?.ready || 0), 0);
  const later = v.assigned_future;   // held for next month and any assigned to later months
  const borrowed = v.borrowed_from_next;   // next month's money already used here: not in the bank
  // An earlier month: cash in the budget accounts at its end, less its categories' Available (overspending
  // taken off). That is what the month's own Ready to assign, what later months assigned and the borrow line
  // add up to, without counting anything that happened after the month.
  const outside = v.cash - v.totals.available;
  const sum = past ? outside + inCats + forCards : v.ready_to_assign + inCats + later + forCards - borrowed;
  const mc = moneyCheck(data, month);
  const ui = useUI();
  const diff = bankTotal - sum;
  const L = ({ l, val: x, cls, sub }) => <div class="rl"><span>{l}{sub && <span class="head"> {sub}</span>}</span><b class={'money ' + (cls || '')}>{fmt(x)}</b></div>;
  return createPortal((
    <div class="scrim">
      <div class="sheet readysheet" role="dialog" aria-modal="true" aria-label="Ready to assign">
        <div class="handle" />
        <div class="row between"><b>Money in your budget</b><button class="ghost" onClick={onClose}>Close</button></div>
        <div class="seg" role="tablist">
          <button role="tab" aria-selected={tab === 'check'} class={tab === 'check' ? 'on' : ''} onClick={() => setTab('check')}>Bank check</button>
          {(!past || v.held_for_next > 0) && <button role="tab" aria-selected={tab === 'hold'} class={tab === 'hold' ? 'on' : ''} onClick={() => setTab('hold')}>{past ? 'Held' : 'Hold'} for {nextName}{moneyText(v.held_for_next ? ` · ${fmt(v.held_for_next)}` : '')}</button>}
        </div>
        {tab === 'check' && <>
        <div class="card inner">
          <span class="eyebrow">Bank check{month < ym() ? ` · end of ${monthLabel(month).split(' ')[0]}` : ''} <Help k="bankcheck" /></span>
          {past ? <><L l="Not in a category" val={outside} cls={outside < 0 ? 'neg' : 'pos'} />
            <span class="head pastln">Cash in budget accounts at the end of {mon}, less the categories' Available then (overspending taken off).</span></>
            : <L l="Ready to assign" val={v.ready_to_assign} cls={v.ready_to_assign < 0 ? 'neg' : 'pos'} />}
          <L l="In categories" val={inCats} />
          {!past && later > 0 && <L l={`Held for ${nextName}`} sub={later > v.held_for_next ? '(and later months)' : ''} val={later} />}
          {forCards > 0 && <L l="Set aside to pay cards" sub={past ? '(spent on a card, in the bank then)' : '(spent on a card, still in the bank)'} val={forCards} />}
          {!past && borrowed > 0 && <L l={`Taken from ${nextName}'s money`} sub="(covered overspending; not in the bank yet)" val={-borrowed} cls="neg" />}
          <div class="rl total"><span>Should be in the bank</span><b class="money">{fmt(sum)}</b></div>
          <div class="banklist">
            {bank.map(a => <L l={a.name} val={a.balance} cls={a.balance < 0 ? 'neg' : ''} />)}
            <div class="rl total"><span>Your bank accounts</span><b class="money">{fmt(bankTotal)}</b></div>
          </div>
          {mc.staleBorrow && (
            <div class="warn amber col" style="align-items:stretch;gap:6px">
              <span><b>Something doesn't add up.</b> <span class="money">{fmt(mc.staleBorrow.extra)}</span> "taken from {monthLabel(mc.staleBorrow.month).split(' ')[0]}'s money" no longer covers anything: the overspending it covered was deleted or covered another way. It's not counted, so your figures here are right; clear it to tidy up.</span>
              <button class="primary" onClick={async () => { await clearStaleBorrow(mc.staleBorrow, data); ui.toast('Cleared'); }}>Clear the leftover <span class="money">{fmt(mc.staleBorrow.extra)}</span></button>
            </div>
          )}
          {diff === 0
            ? <span class="matchok">✓ Matches your bank accounts</span>
            : <span class="matchoff">{moneyText(diff > 0 ? `${fmt(diff)} more in the bank than budgeted` : `${fmt(-diff)} less in the bank than budgeted`)}: usually overspending on a card, card debt not budgeted yet, or uncategorized money. On cards and To check, under Ready to assign, show which.</span>}
          <span class="head">{past ? `Compare "Your bank accounts" with what your bank showed at the end of ${mon}. Overspending isn't taken off the In categories line.` : 'Compare "Your bank accounts" with what your bank\'s app shows. Overspending isn\'t taken off the categories here.'}</span>
          {past && <span class="head pastrta">Ready to assign at the top of the page is today's figure, <span class="money">{fmt(readyToAssign(data, month))}</span>. This check stops at the end of {mon}, so it has no Ready to assign line.</span>}
          {bank.some(a => a.tips_pending > 0) && <span class="head tipnote">💵 Your bank's app may show <span class="money">{fmt(bank.reduce((s, a) => s + a.tips_pending, 0))}</span> more for now: tips it hasn't posted yet. They're already counted here.</span>}
        </div>
        {debts.length > 0 && (
          <div class="card inner">
            <span class="eyebrow">Debts</span>
            {debts.map(a => (
              <div class="rl">
                <span>{a.name}<span class="head">{moneyText(a.type === 'credit' ? ` · ${fmt(cov[a.id]?.ready || 0)} ready to pay${cov[a.id]?.uncovered > 0 ? `, ${fmt(cov[a.id].uncovered)} not covered` : ''}` : a.on_budget ? '' : ' · loan')}{moneyText(a.tips_pending > 0 ? ` · statement shows ${fmt(Math.abs(a.balance + a.tips_pending))} until ${fmt(a.tips_pending)} in tips post` : '')}</span></span>
                <b class="money neg">{fmt(a.balance)}</b>
              </div>
            ))}
            <span class="head">{past ? `What you owed at the end of ${mon}.` : 'What you owe.'} Card spending you've budgeted for is the "set aside" line above; loans are paid from their categories.</span>
          </div>
        )}
        </>}
        {tab === 'hold' && past && <>
        <p class="head" style="margin:0">{mon} held <span class="money">{fmt(v.held_for_next)}</span> for {nextName}. A hold keeps money out of Ready to assign only until the month it is held for begins, so releasing this one does not change today's Ready to assign.</p>
        <div class="row"><button class="primary" style="flex:1" disabled={closed} onClick={async () => { await assign(HOLD, next, 0); onClose(); }}>Release the hold</button></div>
        </>}
        {tab === 'hold' && !past && <>
        <p class="head" style="margin:0">Money you hold leaves this month's Ready to Assign and reappears in {nextName}'s. Use it for next month's rent when you get paid at the end of this one.</p>
        <label class="field"><span class="lbl">Amount to hold</span><input class="num money" inputMode="decimal" value={val} onInput={e => setVal(e.target.value)} onFocus={e => e.target.select()} disabled={closed} /></label>
        <div class="row" style="flex-wrap:wrap">
          <button class="chip" onClick={() => setVal((max / 100).toFixed(2))}>All <span class="money">{fmt(max)}</span></button>
          <button class="chip" onClick={() => setVal((Math.max(0, max) / 200).toFixed(2))}>Half</button>
          <button class="chip" onClick={() => setVal('0.00')}>Release all</button>
        </div>
        {cents > max && <div class="neg head">That's <span class="money">{fmt(cents - max)}</span> more than you have available.</div>}
        <div class="row"><button class="primary" style="flex:1" disabled={closed || cents === null || cents === v.held_for_next} onClick={save}>{moneyText(cents ? `Hold ${fmt(cents)}` : v.held_for_next ? 'Release the hold' : 'Hold')}</button></div>
        </>}
      </div>
    </div>
  ), document.body);
}

const shortMonth = m => monthLabel(m).split(' ')[0];
const dayOf = d => (d ? new Date(d + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '');

const shortDay = iso => new Date(iso + 'T00:00:00Z').toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
const weekDay = iso => new Date(iso + 'T00:00:00Z').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }).replace(',', '');
// "Later" on a refill card hides it until tomorrow, on this device: { entryId: 'YYYY-MM-DD' shown again from }.
const LATER_KEY = perBudget('budget.refillLater');
const readLater = () => { try { return JSON.parse(localStorage.getItem(LATER_KEY) || '{}') || {}; } catch { return {}; } };

/**
 * From payday on: put back money that covered overspending from a bill due after payday (the Cover
 * sheet's "Remind me on payday"). Refill assigns it from Ready to Assign, as much as there is.
 */
function RefillCards({ data, ui }) {
  const [later, setLater] = useState(readLater);
  const [busy, setBusy] = useState(false);
  const t0 = today();
  const list = liveRefills(data, t0).filter(e => e.payday && e.payday <= t0 && !(later[e.id] > t0));
  if (!list.length) return null;
  const nameOf = id => data.categories.find(c => c.id === id)?.name;
  const hide = e => {
    const next = Object.fromEntries(Object.entries({ ...later, [e.id]: addDays(t0, 1) }).filter(([, d]) => d > t0));
    setLater(next); try { localStorage.setItem(LATER_KEY, JSON.stringify(next)); } catch {}
  };
  const refill = async e => {
    setBusy(true);
    try {
      const r = await refillFrom(data, e, t0);
      if (!r.gave) ui.toast(`Ready to assign is empty, so there's nothing to refill ${e.name} with yet.`, { plain: true });
      else if (r.missing > 0) ui.toast(`Put ${fmt(r.gave)} back in ${e.name}. ${fmt(r.missing)} is still missing: Ready to assign ran out.`);
      else ui.toast(`${e.name} is back to ${fmt(e.available + r.gave)}`);
    } finally { setBusy(false); }
  };
  return list.map(e => {
    const to = (e.to || []).map(nameOf).filter(Boolean);
    return (
      <div class="nudge" role="region" aria-label={`Refill ${e.name}`} key={e.id}>
        <span class="t"><span aria-hidden="true">💵</span> Payday's here: put <span class="money">{fmt(e.need)}</span> back in {e.name} before {shortDay(e.by)}</span>
        <span class="s">{e.created ? `On ${shortDay(e.created)} you` : 'You'} covered {to.length ? to.join(' and ') : 'overspending'} with <span class="money">{fmt(e.covered ?? e.amount)}</span> of {e.name}.{moneyText(e.bill ? ` ${e.name}'s ${fmt(e.bill)} bill is on ${weekDay(e.by)}.` : '')}</span>
        <div class="row">
          <button class="primary" disabled={busy} onClick={() => refill(e)}>Refill {e.name} · <span class="money">{fmt(e.need)}</span></button>
          <button class="later" onClick={() => hide(e)}>Later</button>
        </div>
      </div>
    );
  });
}

/**
 * Money moved between months to cover overspending, shown like a category until it's repaid:
 * "Owed to December" in the month that borrowed, "Paying back November" in the month after.
 * Tap for what it covered, when, and Undo.
 */
function Borrows({ data, month, ui }) {
  const [open, setOpen] = useState(null);   // the borrowing month whose details are open
  const prev = addMonths(month, -1);
  const out = borrowItems(data, month), back = borrowItems(data, prev);
  const Row = ({ m, b, label, sub }) => (
    <button type="button" class="borrowrow" onClick={() => setOpen(m)} aria-label={`${label}: ${fmt(b.owed)}. Show details`}>
      <span class="col" style="min-width:0;flex:1;text-align:left"><b>{label}</b><span class="head">{moneyText(sub)}</span></span>
      <b class="money neg">−{fmt(b.owed)}</b><span class="head" aria-hidden="true">›</span>
    </button>
  );
  const what = b => b.items.filter(x => x.owed > 0).map(x => `${x.name}${x.date ? ' · ' + dayOf(x.date) : ''} · ${fmt(x.owed)}`).join(' · ');
  return (
    <>
      {back.owed > 0 && <Row m={prev} b={back} label={`↩ Paying back ${shortMonth(prev)}`} sub={`${shortMonth(prev)} covered overspending with this month's money: ${what(back)}`} />}
      {out.owed > 0 && <Row m={month} b={out} label={`↪ Owed to ${shortMonth(addMonths(month, 1))}`} sub={what(out)} />}
      {open && <BorrowSheet data={data} month={open} ui={ui} onClose={() => setOpen(null)} />}
    </>
  );
}

function BorrowSheet({ data, month, ui, onClose }) {
  useModal(onClose);
  const b = borrowItems(data, month);
  const next = addMonths(month, 1);
  const total = b.items.reduce((s, x) => s + x.amount, 0);
  if (!b.owed) { setTimeout(onClose, 0); return null; }
  return createPortal((
    <div class="scrim" onClick={e => e.target === e.currentTarget && onClose()}>
      <div class="sheet" role="dialog" aria-modal="true" aria-label={`Owed to ${shortMonth(next)}`}>
        <div class="handle" />
        <div class="row between"><b>{shortMonth(month)} owes {shortMonth(next)} <span class="money">{fmt(b.owed)}</span></b><button class="ghost" onClick={onClose}>Close</button></div>
        {/* A next month that is over too: no page shows its own Ready to assign any more (readyToAssign), so
            the sentence names the money, not that figure. */}
        <span class="head">Overspending in {shortMonth(month)} was covered with {shortMonth(next)}'s money. {next < ym() ? <><span class="money">{fmt(b.owed)}</span> of {shortMonth(next)}'s money is covering it.</> : <>{shortMonth(next)}'s Ready to assign starts <span class="money">{fmt(b.owed)}</span> lower to pay it back.</>}{moneyText(total > b.owed ? ` Money that came in during ${shortMonth(month)} has already paid back ${fmt(total - b.owed)}.` : ` Money that comes in during ${shortMonth(month)} pays it back first, by itself.`)}</span>
        <div class="col" style="gap:6px">
          {b.items.filter(x => x.owed > 0).map(x => (
            <div class="borrowitem row between">
              <span class="col" style="min-width:0">{x.cat ? <button type="button" class="link catlink" onClick={() => { onClose(); goCat(x.cat, month); }}>{x.name} ›</button> : <b>{x.name}</b>}<span class="head">{x.date ? `Covered ${dayOf(x.date)}` : 'Covered earlier'}{moneyText(x.amount !== x.owed ? ` · ${fmt(x.amount)}, ${fmt(x.amount - x.owed)} paid back` : '')}</span></span>
              <span class="row" style="gap:8px;flex:none"><b class="money neg">−{fmt(x.owed)}</b>
                {x.cat && <button class="ghost small" onClick={async () => { await undoBorrow(data, month, x); ui.toast(`${x.name} is overspent again`); }}>Undo</button>}</span>
            </div>
          ))}
        </div>
        <span class="head">Undo takes the money back out of the category, so it's overspent again, and {shortMonth(next)} no longer pays for it.</span>
      </div>
    </div>
  ), document.body);
}

/**
 * On a category: covers this month, both ways, with links to the other category ("Covered $6.28 from
 * Emergency Fund ›", "Gave $6.28 to Dining Out ›"), and money covered from next month.
 */
function BorrowNote({ data, month, c }) {
  const items = borrowItems(data, month).items.filter(x => x.cat === c.id);
  const notes = coverNotes(data, month, c.id), gave = notes.gave;
  const nextM = shortMonth(addMonths(month, 1));
  // A cover from next month's money says how much of it is still next month's: money that came in this
  // month pays a borrow back, oldest first, and then it was really covered from this month's income.
  const owedFor = x => items.find(b => b.date === x.date)?.owed ?? null;
  const fromNext = notes.got.filter(x => x.other === 'next');
  const logged = new Set(fromNext.map(x => x.date));
  const older = items.filter(b => b.owed > 0 && !logged.has(b.date));   // borrows from before covers were logged
  const got = notes.got.filter(x => x.other !== 'next');
  if (!older.length && !fromNext.length && !got.length && !gave.length) return null;
  // A part cover says which part it paid: " of the Visa part", " of the cash part".
  const of = x => (x.paid ? ' of the cash part' : x.part === 'card' && x.acct ? ` of the ${data.accounts.find(a => a.id === x.acct)?.name || 'card'} part` : x.part === 'cash' ? ' of the cash part' : '');
  const Link = ({ x }) => (x.other === 'rta' || x.other === 'next' ? <b>{x.otherName}</b>
    : <button type="button" class="link catlink" onClick={e => { e.stopPropagation(); goCat(x.other, month); }}>{x.otherName} ›</button>);
  return (
    <div class="covernotes">
      {older.length > 0 && <div class="head borrownote">↪ Covered {moneyText(older.map(x => `${fmt(x.owed)} on ${dayOf(x.date)}`).join(' and '))} with {nextM}'s money.</div>}
      {fromNext.map(x => {
        const owed = owedFor(x);
        if (owed === null || owed <= 0) return <div class="head">Covered <span class="money">{fmt(x.amount)}</span>{of(x)} from this month's income on {dayOf(x.date)} (first taken from {nextM}'s money, now paid back)</div>;
        if (owed < x.amount) return <div class="head borrownote">↪ Covered <span class="money">{fmt(x.amount)}</span>{of(x)} on {dayOf(x.date)}: <span class="money">{fmt(owed)}</span> is still from {nextM}'s money, the rest is paid back from this month's income.</div>;
        return <div class="head borrownote">↪ Covered <span class="money">{fmt(x.amount)}</span>{of(x)} on {dayOf(x.date)} with {nextM}'s money.</div>;
      })}
      {got.map(x => <div class="head">{c.id === rollSettings(data).payoff ? 'Funded' : 'Covered'} <span class="money">{fmt(x.amount)}</span>{of(x)} from <Link x={x} /> on {dayOf(x.date)}</div>)}
      {gave.map(x => <div class="head">Gave <span class="money">{fmt(x.amount)}</span> to <Link x={x} /> on {dayOf(x.date)}</div>)}
    </div>
  );
}

/** A category's details as a pop-up: its name and numbers on top, everything else below. */
function CatSheet({ c, data, month, onClose, children }) {
  useModal(onClose);
  const ref = useRef(null);
  useSheetFocus(ref);
  const spent = -Math.min(0, c.activity);
  return createPortal((
    <div class="scrim" onClick={e => e.target === e.currentTarget && onClose()}>
      <div class="sheet catdetail" role="dialog" aria-modal="true" aria-label={c.name} ref={ref} tabIndex={-1}>
        <div class="handle" />
        {/* Close floats top right and the name flows around it, so with large text a long name gets the
            whole width under Close instead of a narrow column beside it. */}
        <div class="catdetail-head">
          <button class="ghost" onClick={onClose}>Close</button>
          <b class="catdetail-name"><Icon data={data} c={c} />{c.name}</b>
          <span class="head">{c.group_name} · {monthLabel(month)}</span>
        </div>
        <div class="catdetail-nums">
          <div><span class="head">Assigned</span><b class="money">{fmt(c.assigned)}</b></div>
          <div><span class="head">Spent</span><b class={'money' + (c.available < 0 ? ' neg' : '')}>{fmt(spent)}</b></div>
          <div><span class="head">Available</span><b class={'money ' + (c.available < 0 ? 'neg' : c.available > 0 ? 'pos' : '')}>{fmt(c.available)}</b></div>
        </div>
        {children}
      </div>
    </div>
  ), document.body);
}


/**
 * A category's overspending in `month` (this month or later), in parts from its ledger (overspendLedger; in a later month, coverableLedger,
 * whether or not card overspending rolls): the cash or debit part, then one part per on-budget credit
 * card, each with its own Cover, and "Cover all" for the lot. In a later month, card debt that rolls to
 * the payoff category before it (carried from this month) is shown for information, with no Cover.
 */
function Overspent({ data, month, c, closed, onCover }) {
  const total = -c.available;
  // What can be covered here: in a later month, the ledger once the rolls before it have run
  // (coverableLedger); otherwise overspendLedger.
  const o = coverableLedger(data, month, c.id, c.available);
  const acct = id => data.accounts.find(a => a.id === id);
  // Left on the card: with rolling on, it moves to the payoff category at the end of the month the
  // purchase rolls in (this month's, or for a later month, card debt carried from this month rolls at
  // the end of this month); otherwise the category carries it into next month.
  const s = rollSettings(data);
  const payoff = s.on && s.payoff ? data.categories.find(x => x.id === s.payoff) : null;
  // Card debt that rolls before `month` (a later month, viewed now) can't be covered here: covering
  // it in `month` would only be surplus after that roll (rollsBefore, as the Cover sheet and coverFrom
  // use). By the month it rolls in.
  const early = rollsBefore(data, month, c.id, null, c.available);
  const cards = [...new Set([...Object.keys(o.byCard), ...Object.keys(early.whenByCard)])]
    .map(id => {
      const before = rollWhens(early.whenByCard[id]), here = o.byCard[id] || 0;
      return { id, amount: here + before.reduce((t, [, x]) => t + x, 0), name: acct(id)?.name || 'Credit card', before, here };
    })
    .filter(k => k.amount > 0)
    .sort((x, y) => y.amount - x.amount);
  const n = (o.cash > 0 ? 1 : 0) + cards.length;
  // "Cover all": only with two or more parts that have their own Cover, for what those cover.
  const coverable = cards.filter(k => k.here > 0);
  const nCover = (o.cash > 0 ? 1 : 0) + coverable.length;
  const allAmount = o.cash + coverable.reduce((t, k) => t + k.here, 0);
  // An off-budget card counts as cash here (it isn't money set aside for a budget card).
  const offCard = o.pieces.some(p => !p.card && p.acct && acct(p.acct)?.type === 'credit' && !acct(p.acct)?.on_budget);
  const cashName = offCard ? 'Cash, debit or off-budget card' : 'Cash or debit';
  const how = n > 1 ? `Paid ${['two', 'three', 'four', 'five'][n - 2] || n} ways` : o.cash > 0 ? `All ${cashName.toLowerCase()}` : cards.length === 1 ? `All on ${cards[0].name}` : '';
  const pIcon = payoff ? catIcon(data, payoff) : '';
  // when: a month (moves at its end) or 'pending' (an ended month's roll, due now): rollWhenText.
  const toPayoff = when => <>{pIcon && <span aria-hidden="true">{pIcon}{'\u00a0'}</span>}{payoff.name} {rollWhenText(when)}</>;
  const leave = payoff ? <>it moves to {toPayoff(month)}</> : `${c.name} stays overspent into ${monthLabel(addMonths(month, 1)).split(' ')[0]} until it's covered`;
  return (
    <section class="osplit" aria-label="Overspending">
      <div class="oh"><b class="neg">Overspent <span class="money">{fmt(total)}</span></b>{how && <span class="head">{how}</span>}</div>
      {n > 1 && (
        <div class="obar" aria-hidden="true">
          {o.cash > 0 && <i class="c" style={`width:${o.cash / total * 100}%`} />}
          {cards.map(k => <i class="k" key={k.id} style={`width:${k.amount / total * 100}%`} />)}
        </div>
      )}
      {o.cash > 0 && (
        <div class="orow ocash">
          <span class="col"><span class="t"><span aria-hidden="true">💵 </span>{cashName} <span class="money">{fmt(o.cash)}</span></span><span class="sub">{offCard ? 'Not on a budget card. Cover this part now.' : 'Already gone from your bank. Cover this part now.'}</span>{o.paidTotal > 0 && <span class="sub"><PaidSince data={data} paid={o.paid} /></span>}</span>
          <button class="primary" disabled={closed} onClick={() => onCover('cash')} aria-label={`Cover ${fmt(o.cash)}, ${cashName.toLowerCase()} part`}>Cover <span class="money">{fmt(o.cash)}</span></button>
        </div>
      )}
      {cards.map(k => <Fragment key={k.id}>
        {k.before.map(([m, x]) => (
          <div class="orow ocard" key={k.id + m}>
            <span class="col"><span class="t"><span aria-hidden="true">💳 </span>{k.name} <span class="money">{fmt(x)}</span></span><span class="sub">Moves to {toPayoff(m)}.</span></span>
          </div>
        ))}
        {k.here > 0 && (
          <div class="orow ocard" key={k.id}>
            <span class="col"><span class="t"><span aria-hidden="true">💳 </span>{k.name} <span class="money">{fmt(k.here)}</span></span><span class="sub">Can stay on the card. If you leave it, {leave}.</span></span>
            <button class="outline" disabled={closed} onClick={() => onCover({ card: k.id, cap: k.here })} aria-label={`Cover ${fmt(k.here)} on ${k.name}`}>Cover <span class="money">{fmt(k.here)}</span></button>
          </div>
        )}
      </Fragment>)}
      {nCover > 1 && <button class="link" disabled={closed} onClick={() => onCover(null)} aria-label={`Cover all ${fmt(allAmount)}`}>Cover all <span class="money">{fmt(allAmount)}</span><span aria-hidden="true"> ›</span></button>}
    </section>
  );
}

/**
 * With rolling on (this month while an earlier roll is pending, or a later one): money assigned here
 * that a roll still to run will leave unused,
 * because the card debt it was meant to pay moves to the payoff category anyway (rollLeftover).
 */
function LeftoverNote({ data, month, c }) {
  const l = rollLeftover(data, month, c.id);
  if (!l) return null;
  const payoff = data.categories.find(x => x.id === rollSettings(data).payoff);
  const pIcon = catIcon(data, payoff);
  return <div class="head leftover">{moneyText(l.lead)} {pIcon && <span aria-hidden="true">{pIcon}{'\u00a0'}</span>}{payoff?.name} {moneyText(l.when)}{moneyText(l.tail)}</div>;
}

/** How this month's spending in a category was paid: credit cards (each) versus cash or debit. */
function PaidWith({ data, month, c }) {
  const p = spendSplit(data, month, c.id);
  if (!p.spent) return null;
  return (
    <div class="paidwith">
      <span class="pwnote">Spending this month</span>
      <div class="pwbar" aria-hidden="true"><i class="pwcard" style={`width:${Math.round(p.card / p.spent * 100)}%`} /></div>
      <div class="row between head">
        <span><span class="pwdot pwcard" /> On cards <b class="money">{fmt(p.card)}</b>{p.cards.length > 1 || (p.cards.length === 1 && p.cash) ? <> ({moneyText(p.cards.map(x => `${x.name} ${fmt(x.amount)}`).join(', '))})</> : p.cards.length === 1 ? <> ({p.cards[0].name})</> : null}</span>
        <span><span class="pwdot" /> {p.offCard ? 'Cash, debit or off-budget card' : 'Cash or debit'} <b class="money">{fmt(p.cash)}</b></span>
      </div>
    </div>
  );
}

/** Move money from this category to another (or to/from Ready to Assign). */
function MoveSheet({ c, data, month, rta, ui, onClose }) {
  useModal(onClose);
  const v = monthView(data, month);
  const rows = []; for (const g of v.groups) for (const r of g.rows) rows.push(r);
  // The payoff category holds card debt, so its Available is below $0.00 even with money set aside for the
  // cards: what can leave it is that set-aside money (payoffSetAside: the cards' Ready to pay and what the
  // category holds that no card needs), not its Available. In a later month, only what was assigned there in
  // that month (payoffTakeable); the rest leaves from the page of the month it sits in.
  // It leaves to Ready to assign only, on every page (the Take back write: takeBackFromPayoff), never
  // straight into another category: money set aside for a card goes back to be assigned again.
  const payId = rollSettings(data).payoff;
  const takeable = c.id === payId ? payoffTakeable(data, month) : null;
  const aside = takeable ? takeable.here : null;
  // On another month's page, later or earlier, nothing moves INTO the payoff category (payoffFundable):
  // with a pointer to this month's page.
  const noIn = !!takeable && !payoffFundable(month);
  const nowMonth = ym(), nowName = monthLabel(nowMonth).split(' ')[0];
  // On an earlier month's page: the part of what that page shows set aside that doesn't come back there.
  const gone = takeable && month < nowMonth ? takeable.total - takeable.here : 0;
  // It opens on "From": for a category with money in it; for the payoff category (Available at or below $0.00
  // while it holds card debt) when money set aside there can leave on this page.
  const [dirS, setDir] = useState(c.available > 0 || (aside > 0 && c.available <= 0) ? 'out' : 'in');     // out: from this category; in: into it
  const dir = noIn ? 'out' : dirS;
  // The other side's list. From the payoff category's own sheet, out: Ready to assign alone. From another
  // category's sheet: the payoff category is never a source ("Into" this one), and a destination ("From"
  // this one) on this month's page only.
  const noTo = !payoffFundable(month) ? payId : null;
  const others = takeable && dir === 'out' ? [] : rows.filter(r => r.id !== c.id && r.id !== noTo && !noIn && !(r.id === payId && dir === 'in'));
  const ref = useRef(null);
  useSheetFocus(ref);
  const [otherS, setOther] = useState('');                              // '' = Ready to Assign
  const other = others.some(r => r.id === otherS) ? otherS : '';
  const [val, setVal] = useState('');
  const cents = parseMoney(val);
  const src = dir === 'out' ? c : (other ? rows.find(r => r.id === other) : null);
  const srcAvail = dir === 'out' ? aside ?? c.available : (other ? (rows.find(r => r.id === other)?.available || 0) : rta);
  // Out of the payoff category in a month that has borrowed from a later one: the first of it repays that.
  const repay = takeable && dir === 'out' && cents > 0 && cents <= srcAvail && payoffBorrowed(data, month) > 0 ? payoffShift(data, month, -cents) : null;
  const go = async () => {
    if (!cents || cents > srcAvail) return;
    const from = dir === 'out' ? c.id : other, to = dir === 'out' ? other : c.id;
    if ((noTo && to === noTo) || (from === payId && to)) return;
    const name = id => id ? rows.find(r => r.id === id)?.name : 'Ready to assign';
    // Out of the payoff category: the Take back write (one history entry of its own, Undo puts it back).
    // (Where the month has borrowed from a later one, the first of it repays that: the toast says so.)
    if (from === payId) { const sh = payoffShift(data, month, -cents), took = await takeBackFromPayoff(data, month, cents); if (took) ui.toast(`Moved ${fmt(took)}${takeBackWhere(sh, '→')}`); onClose(); return; }
    beginBatch(`Moved ${fmt(cents)} from ${name(from)} to ${name(to)}`);
    try {
      if (from) { const r = rows.find(x => x.id === from); await assign(from, month, r.assigned - cents); }
      // Into the payoff category: what's written is what makes `cents` arrive there (assignedAfterAdd).
      if (to) { const r = rows.find(x => x.id === to); await assign(to, month, assignedAfterAdd(data, month, r, cents)); }
    } finally { endBatch(); }
    ui.toast(`Moved ${fmt(cents)} → ${name(to)}`); onClose();
  };
  return createPortal((
    <div class="scrim">
      <div class="sheet movesheet" role="dialog" aria-modal="true" aria-label="Move money" ref={ref} tabIndex={-1}>
        <div class="handle" />
        <div class="seg">
          <button class={dir === 'out' ? 'on' : ''} onClick={() => setDir('out')}>From {c.name}</button>
          <button class={dir === 'in' ? 'on' : ''} disabled={noIn} onClick={() => setDir('in')}>Into {c.name}</button>
        </div>
        {noIn && <span class="head fundptr">On {month > nowMonth ? 'a later' : 'an earlier'} month's page, money isn't moved into {c.name}. <button type="button" class="link catlink" onClick={() => { onClose(); goCat(c.id, nowMonth); }}>Fund card debt on {nowName}'s page<span aria-hidden="true">{'\u00a0'}›</span></button></span>}
        <div class="field"><span class="lbl">{dir === 'out' ? 'To' : 'From'}</span>
          <Select value={other} onChange={e => setOther(e.target.value)}>
            <option value="">{moneyMask(`Ready to assign (${fmt(rta)})`)}</option>
            {others.map(r => <option value={r.id}>{moneyMask(`${r.group_name}: ${r.name} (${fmt(r.available)})`)}</option>)}
          </Select>
        </div>
        {takeable && dir === 'out' && <span class="head payout" role="note">Money set aside for card payments goes back to Ready to assign only. From there you can assign it anywhere.</span>}
        {repay && repay.repays > 0 && <span class="head" role="status">{moneyText(payoffRepayLine(repay))}; {month !== nowMonth ? `${monthLabel(repay.at).split(' ')[0]}'s Ready to assign` : 'Ready to assign'} {repay.rtaAfter === repay.rta ? 'stays' : 'becomes'} <span class="money">{fmt(repay.rtaAfter)}</span>.</span>}
        <div class="field"><span class="lbl">Amount</span><input class="num money" inputMode="decimal" value={val} placeholder="0.00" onInput={e => setVal(e.target.value)} autoFocus /></div>
        <div class="row" style="flex-wrap:wrap">
          <button class="chip" onClick={() => setVal((Math.max(0, srcAvail) / 100).toFixed(2))}>All <span class="money">{fmt(Math.max(0, srcAvail))}</span></button>
          {dir === 'in' && c.available < 0 && <button class="chip" onClick={() => setVal((-c.available / 100).toFixed(2))}>Cover <span class="money">{fmt(-c.available)}</span></button>}
          {c.target > 0 && dir === 'in' && goalNeed(c, month) > 0 && <button class="chip" onClick={() => setVal((goalNeed(c, month) / 100).toFixed(2))}>To target <span class="money">{fmt(c.target - c.available)}</span></button>}
        </div>
        {cents > srcAvail && <span class="head neg">Only <span class="money">{fmt(srcAvail)}</span> {dir === 'out' && aside !== null ? (takeable.earlier > 0 ? `of it was set aside in ${monthLabel(month).split(' ')[0]}` : gone > 0 ? 'can be moved from' : 'is set aside') : 'available'} there.</span>}
        {dir === 'out' && gone > 0 && <span class="head aside-earlier"><span class="money">{fmt(gone)}</span> more isn't moved on this page: card payments, purchases or take-backs have changed it since {monthLabel(month).split(' ')[0]}. <button type="button" class="link catlink" onClick={() => { onClose(); goCat(c.id, nowMonth); }}>See {nowName}'s page<span aria-hidden="true">{'\u00a0'}›</span></button></span>}
        {dir === 'out' && takeable && takeable.earlier > 0 && <span class="head aside-earlier"><span class="money">{fmt(takeable.earlier)}</span> was set aside before {monthLabel(month).split(' ')[0]}. <button type="button" class="link catlink" onClick={() => { onClose(); goCat(c.id, takeable.at); }}>Move it on {monthLabel(takeable.at).split(' ')[0]}'s page<span aria-hidden="true">{'\u00a0'}›</span></button></span>}
        <div class="row"><button class="primary" style="flex:1" disabled={!cents || cents > srcAvail} onClick={go}>Move <span class="money">{fmt(cents || 0)}</span></button><button onClick={onClose}>Cancel</button></div>
      </div>
    </div>
  ), document.body);
}

/** One-line age of money under Ready to Assign; tap for the explanation. */
function AomLine({ data, ui }) {
  const a = ageOfMoney(data);
  const verdict = !a ? 'Needs a few more purchases to compute.' : a.days < 10 ? 'Living paycheck to paycheck — dollars get spent within days of arriving.' : a.days < 30 ? 'Getting ahead. Past 30 days you\'re spending last month\'s income.' : a.days < 60 ? 'A full month ahead. Next stop: two.' : 'Two months of buffer — a real cushion.';
  return <button class="aomline" onClick={() => ui.toast(`Age of money: ${a ? a.days + ' days' : '—'}. ${verdict}`)}>Age of money · <b>{a ? `${a.days} day${a.days === 1 ? '' : 's'}` : '—'}</b> ⓘ</button>;
}
function AgeOfMoney({ data }) {
  const a = ageOfMoney(data);
  const [open, setOpen] = useState(false);
  const verdict = !a ? '' : a.days < 10 ? 'Living paycheck to paycheck — every dollar in gets spent within days.' : a.days < 30 ? 'Getting ahead. Past 30 days means you spend last month\'s income this month.' : a.days < 60 ? 'You\'re a full month ahead. Next stop: two.' : 'Two months of buffer. This is what a real emergency cushion feels like.';
  return (
    <div class="card" onClick={() => setOpen(o => !o)} style="cursor:pointer">
      <div class="row between aom">
        <div class="col"><span class="eyebrow">Age of money <Help k="aom" /></span><span class="big">{a ? `${a.days} day${a.days === 1 ? '' : 's'}` : '—'}</span></div>
        <span class="head" style="text-align:right;max-width:55%">{a ? (open ? verdict : 'Tap for what this means') : 'Needs a few more transactions'}</span>
      </div>
      {open && <span class="head">Each purchase is paid with your oldest income first; this is the average age of the dollars behind your last {a?.samples || 10} purchases. It climbs as you leave money unspent — holding for next month, savings categories, not spending down Ready to Assign.</span>}
    </div>
  );
}

/** 6-month spending bars for one category, with the target as a dashed line. */
function Trend({ c, data, month }) {
  const months = []; for (let i = 5; i >= 0; i--) months.push(addMonths(month, -i));
  const spent = months.map(m => -Math.min(0, data.txs.filter(t => t.category_id === c.id && t.date.slice(0, 7) === m).reduce((s, t) => s + t.amount, 0)));
  const max = Math.max(1, c.target || 0, ...spent);
  if (!spent.some(x => x > 0)) return null;
  return (
    <div>
      <div class="row between trendhead"><span class="eyebrow">Spending · 6 months</span><span class="head">avg <span class="money">{fmt(Math.round(spent.reduce((a, b) => a + b, 0) / spent.length))}</span>/mo{moneyText(c.target ? ` · target ${fmt(c.target)}` : '')}</span></div>
      <div class="trend">
        {months.map((m, i) => (
          <div class="b" key={m} title={moneyMask(`${monthLabel(m)}: ${fmt(spent[i])}`)}>
            {c.target > 0 && <span class="tgt" style={`bottom:${Math.round(c.target / max * 100)}%`} />}
            <i class={c.target && spent[i] > c.target ? 'over' : ''} style={`height:${Math.max(2, Math.round(spent[i] / max * 100))}%`} />
            <span>{m.slice(5)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Last 3 transactions in a category; tap to edit or delete. */
function RecentForCategory({ c, data, ui }) {
  const acctName = Object.fromEntries(data.accounts.map(a => [a.id, a.name]));
  const all = data.txs.filter(t => t.category_id === c.id).sort(newestFirst);
  if (!all.length) return <Empty icon="🧾" title="No spending here yet" hint="Purchases in this category will show up here." small />;
  return (
    <div style="margin-top:4px">
      <div class="row between"><span class="eyebrow">Recent</span>{all.length > 3 && <a class="link" style="font-size:12px;text-decoration:none;color:var(--pos-ink)" href="#/accounts" onClick={e => { e.preventDefault(); ui.search(c.name); }}>All {all.length} ›</a>}</div>
      {all.slice(0, 3).map(t => (
        <div class="txrow" key={t.id} style="padding:6px 2px">
          <div class="main" onClick={() => ui.open({ tx: t })}>
            <div class="p">{t.transfer_id ? 'Loan payment' : t.payee || '(no payee)'}</div>
            <div class="s">{dayLabel(t.date)} · {acctName[t.account_id]}{t.memo ? ` · ${t.memo}` : ''}</div>
          </div>
          <span class="recacts">
            <span class={'money ' + (t.amount > 0 ? 'pos' : '')} style="font-weight:600" onClick={() => ui.open({ tx: t })}>{fmt(t.amount)}</span>
            <button class="ghost" style="min-height:32px;padding:4px 8px" aria-label="Delete" onClick={async () => { await remove('transactions', t.id); ui.toast(`Deleted ${t.payee || 'transaction'}`, { undo: () => restore('transactions', t.id) }); }}>✕</button>
          </span>
        </div>
      ))}
    </div>
  );
}

/** Delete a category, moving its transactions, assignments, scheduled items and rules to another one. */
function MergeCategory({ c, data, ui, onDone }) {
  const others = data.categories.filter(x => x.id !== c.id);
  const groupName = Object.fromEntries(data.groups.map(g => [g.id, g.name]));
  const [target, setTarget] = useState('');
  const txs = data.txs.filter(t => t.category_id === c.id);
  const months = data.months.filter(b => b.category_id === c.id);
  const sched = data.scheduled.filter(s => s.category_id === c.id);
  const rules = data.rules.filter(r => r.category_id === c.id);
  const hasStuff = txs.length || months.some(b => b.assigned) || sched.length || rules.length;
  const go = async () => {
    if (hasStuff && !target) return;
    const tname = others.find(x => x.id === target)?.name;
    beginBatch(hasStuff ? `Merged ${c.name} into ${tname}` : `Deleted ${c.name}`);
    try {
      for (const t of txs) await put('transactions', { ...t, category_id: target });
      for (const b of months) {
        const existing = data.months.find(x => x.category_id === target && x.month === b.month);
        if (existing) await put('budget_months', { ...existing, assigned: existing.assigned + b.assigned });
        else await put('budget_months', { category_id: target, month: b.month, assigned: b.assigned });
        await put('budget_months', { ...b, deleted: 1 });
      }
      for (const s of sched) await put('scheduled', { ...s, category_id: target });
      for (const r of rules) await put('payee_rules', { ...r, category_id: target });
      const { group_name, group_sort, assigned, activity, available, ...row } = c;
      await put('categories', { ...row, deleted: 1 });
    } finally { endBatch(); }
    ui.toast(hasStuff ? `Merged into ${tname}` : `Deleted ${c.name}`);
    onDone();
  };
  return (
    <div class="col" style="gap:6px;padding:8px;border-radius:10px;background:var(--chip)">
      {hasStuff ? (
        <>
          <span class="head">This category has {txs.length} transaction{txs.length === 1 ? '' : 's'}, <span class="money">{fmt(months.reduce((s, b) => s + b.assigned, 0))}</span> assigned{sched.length ? `, ${sched.length} scheduled` : ''}{rules.length ? `, ${rules.length} rule${rules.length === 1 ? '' : 's'}` : ''}. Move everything to:</span>
          <Select aria-label="Move them to" value={target} onChange={e => setTarget(e.target.value)}>
            <option value="">Choose a category…</option>
            {others.map(x => <option value={x.id}>{groupName[x.group_id]}: {x.name}</option>)}
          </Select>
        </>
      ) : <span class="head">Empty category — safe to delete.</span>}
      <div class="row"><button class="primary" disabled={hasStuff && !target} onClick={go}>{hasStuff ? 'Merge & delete' : 'Delete'}</button><button class="ghost" onClick={onDone}>Cancel</button></div>
      <span class="head">Undo is under Menu › History.</span>
    </div>
  );
}

/** Budget-tab search: matching categories (live, editable) plus matching transactions. */
function BudgetSearch({ view, data, q, v, month, rta, openCat, setOpenCat, ui }) {
  const needle = q.trim().toLowerCase();
  const groups = v.groups.map(g => ({ ...g, rows: g.rows.filter(c => (c.name + ' ' + g.name).toLowerCase().includes(needle)) })).filter(g => g.rows.length);
  const n = groups.reduce((s, g) => s + g.rows.length, 0);
  return (
    <>
      <span class="eyebrow">{n} categor{n === 1 ? 'y' : 'ies'}</span>
      {groups.map(g => (
        <div class="card" key={g.id}>
          <div class="row between grphead"><span class="eyebrow">{g.name}</span><span class="eyebrow money">{fmt(g.rows.reduce((s, r) => s + r.available, 0))} left</span></div>
          <div class="clist">
            {g.rows.map(c => <CategoryRow key={c.id} view={view} c={c} month={month} open={openCat === c.id} onToggle={() => setOpenCat(openCat === c.id ? null : c.id)} rta={rta} ui={ui} data={data} />)}
          </div>
        </div>
      ))}
      {!n && <span class="head">No category matches "{q}".</span>}
      <SearchResults data={data} q={q} />
    </>
  );
}

/** Spending above plan this month, and scheduled charges that now cost more than scheduled. */
function PlanCheck({ data, month, ui, closed, onOpen }) {
  // Folded to one line until opened (remembered on this device).
  const [open, setOpenS] = useState(() => { try { return localStorage.getItem('budget.planOpen') === '1'; } catch { return false; } });
  const setOpen = o => { setOpenS(o); try { localStorage.setItem('budget.planOpen', o ? '1' : '0'); } catch {} };
  const { cats, charges } = planCheck(data, month);
  if (!cats.length && !charges.length) return null;
  const update = async x => {
    beginBatch(`Updated ${x.s.payee} to ${fmt(x.charged)}`);
    try {
      await put('scheduled', { ...x.s, amount: -x.charged });
      const c = data.categories.find(k => k.id === x.s.category_id);
      if (c && c.target === x.planned && c.goal_type !== 'by_date') await put('categories', { ...c, target: x.charged });
    } finally { endBatch(); }
    ui.toast(`${x.s.payee} is now planned at ${fmt(x.charged)}`);
  };
  const items = [
    ...charges.map(x => (
      <div class="planrow tap" role="button" tabIndex={0} onClick={e => { if (!e.target.closest('button')) nav('#/scheduled'); }}>
        <span class="col" style="flex:1;min-width:0"><b>{x.s.payee} costs more now</b><span class="head">Charged <span class="money">{fmt(x.charged)}</span> {/^(Today|Yesterday)$/.test(dayLabel(x.t.date)) ? dayLabel(x.t.date).toLowerCase() : 'on ' + dayLabel(x.t.date)}, scheduled <span class="money">{fmt(x.planned)}</span></span></span>
        <button class="chip" disabled={closed} onClick={() => update(x)}>Update to <span class="money">{fmt(x.charged)}</span></button>
      </div>
    )),
    ...cats.map(x => (
      <div class="planrow tap" role="button" tabIndex={0} onClick={() => onOpen(x.c.id)} onKeyDown={e => e.key === 'Enter' && onOpen(x.c.id)}>
        <span class="col" style="flex:1;min-width:0"><b>{catIcon(data, x.c) ? catIcon(data, x.c) + ' ' : ''}{x.c.name}</b><span class="head">Spent <span class="money">{fmt(x.spent)}</span> of <span class="money">{fmt(x.c.target)}</span> planned · <span class="money overamt">{fmt(x.over)}</span> over</span></span>
      </div>
    )),
  ];
  return (
    <div class="card plancheck">
      <button type="button" class="row between incomehead" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span class="eyebrow">Over plan <Help k="overplan" /> <span class="chev">{open ? '▾' : '▸'}</span></span>
        <span class="pill overplan">▲ {cats.length + charges.length}</span>
      </button>
      {open && items}
      {open && <span class="head">Spending above a category's monthly target, even when you covered it, and scheduled bills that recently charged more than planned. A good time to raise a target or update a subscription.</span>}
    </div>
  );
}
