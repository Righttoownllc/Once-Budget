import { useState, useEffect, useRef, useMemo } from 'preact/hooks';
import { Shell, useUI, nav } from '../main.jsx';
import { balances, fmt, parseMoney, readMoney, today, dayLabel, ym, cardCoverage, newestFirst, stampLabel, monthView, overspendLedger, monthLabel, coverageAll } from '../budget.js';
import { put, remove, restore, haptic, beginBatch, endBatch, canChangeAll } from '../store.js';
import { tell, ask } from '../dialog.js';
import { Roll } from './Roll.jsx';
import { Empty } from './Empty.jsx';
import { reconcileAge, getDefaultAccount, setDefaultAccount, LOAN_KINDS, loanKind, inNetWorth, reconcileAdjustment, paymentsToFund, fundNote, refillWords, goTile, isClosedMonth, payoffDebtLines, payoffTakeable, payoffShift, payoffBorrowed } from '../features.js';
import { TakeBackSheet } from './TakeBack.jsx';
import { CoverSheet } from './Cover.jsx';
import { catIcon } from '../icons.jsx';
import { SearchResults } from './Search.jsx';
import { ClearBubble } from './ClearBubble.jsx';
import { CsvImport } from './CsvImport.jsx';
import { Help } from './Info.jsx';
import { useAuthors } from '../authors.js';
import { tipWaiting, tipPosted } from '../tips.js';
import { TipClear } from './TipClear.jsx';
import { Select } from './Pick.jsx';
import { NetWorthSheet, ACCOUNT_TYPES } from './NetWorthSheet.jsx';
import { moneyMask, moneyText } from '../money.jsx';

export { NetWorthSheet };   // the "what counts in net worth" sheet, also opened from Reports and the recaps

const TYPES = ACCOUNT_TYPES;
const isLiability = t => t === 'credit' || t === 'loan';
// Each account type's colour (a stripe on the account list): cash teal, cards purple, loans amber.
const acctTone = t => (t === 'credit' ? 'tone-credit' : t === 'loan' ? 'tone-loan' : 'tone-cash');

export function Accounts({ data, noFund = false }) {
  const ui = useUI();
  // '#/accounts?add=1' (Quick add with no accounts yet) opens straight onto the new account form.
  const wantsAdd = () => /^#\/accounts\?(.*&)?add=1\b/.test(location.hash);
  const [open, setOpen] = useState(wantsAdd);
  useEffect(() => { const f = () => { if (wantsAdd()) setOpen(true); }; addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); }, []);
  const [q, setQ] = useState('');
  const [showClosed, setShowClosed] = useState(false);
  const all = balances(data.accounts, data.txs);
  const accts = all.filter(a => !a.closed);
  const closed = all.filter(a => a.closed);
  const cash = accts.filter(a => !isLiability(a.type));
  const cards = accts.filter(a => a.type === 'credit');
  const loans = accts.filter(a => a.type === 'loan');
  // Net worth counts only the accounts you've left in it (tap the figure to choose).
  const sum = l => l.filter(a => inNetWorth(data, a.id)).reduce((s, a) => s + a.balance, 0);
  const netWorth = sum(accts);
  const leftOut = accts.filter(a => !inNetWorth(data, a.id)).length;
  const [choosing, setChoosing] = useState(false);

  const top = (
    <div class="col">
      <span class="eyebrow">Net worth <Help k="networth" /></span>
      <button type="button" class="rtabtn" onClick={() => setChoosing(true)} aria-label="Net worth: choose which accounts count">
        <Roll class={'rta money ' + (netWorth < 0 ? 'bad' : 'ok')} value={netWorth} ms={900} /><span class="rtainfo" aria-hidden="true">›</span>
      </button>
      <span class="head" style="color:var(--head-muted)">Cash <b class="money" style="color:#fff">{fmt(sum(cash))}</b> · Debt <b class="money" style="color:#fff">{fmt(sum(cards) + sum(loans))}</b>{leftOut ? ` · ${leftOut} account${leftOut === 1 ? '' : 's'} not counted` : ''}</span>
      {choosing && <NetWorthSheet data={data} accts={accts} onClose={() => setChoosing(false)} />}
    </div>
  );

  // The account new transactions start on (this device) is tinted in its type's colour.
  const defId = getDefaultAccount();
  const section = (title, list) => list.length > 0 && (
    <div class="card">
      <div class="row between grphead"><span class="eyebrow">{title}</span><span class="eyebrow money">{fmt(sum(list))}</span></div>
      <div>
        {list.map(a => (
          <a class={'acct ' + acctTone(a.type) + (a.id === defId ? ' def' : '')} href={'#/accounts/' + a.id} key={a.id}>
            <div class="col"><span style="font-weight:500">{a.name}{a.id === defId && <span class="defchip">Default</span>} <ReconBadge acct={a} /></span><span class="head">{a.type === 'credit' && a.balance < 0 ? <CoverTag acct={a} data={data} /> : <>{TYPES[a.type]}{moneyText(a.cleared_balance !== a.balance ? ` · ${fmt(a.balance - a.cleared_balance)} uncleared` : '')}</>}{a.tips_pending > 0 && <span class="tiptag"> · bank shows <span class="money">{fmt(Math.abs(a.balance + a.tips_pending))}</span>{a.balance + a.tips_pending < 0 && isLiability(a.type) ? ' owed' : ''} until <span class="money">{fmt(a.tips_pending)}</span> in tips post</span>}</span></div>
            <Roll class={'money ' + (a.balance < 0 ? 'neg' : '')} style="font-weight:600" value={a.balance} />
          </a>
        ))}
      </div>
    </div>
  );

  return (
    <Shell route="accounts" top={top}>
      <div class="search"><input type="search" placeholder="Search payee, memo, amount…" value={q} onInput={e => setQ(e.target.value)} /></div>
      {/* noFund: the wide layout's Ready to pay widget is on the board and shows it (once, not twice). */}
      {!q.trim() && !noFund && <PaymentsToFund data={data} />}
      {!q.trim() && <ReadyToPay data={data} cards={cards.concat(loans)} />}
      {q.trim() ? <SearchResults data={data} q={q} /> : (
        <>
          {!accts.length && !open && <Empty icon="🏦" title="No accounts yet" hint="Add your checking account first; its balance becomes money to budget." />}
          {section('Cash', cash)}
          {section('Credit cards', cards)}
          {section('Loans', loans)}
          {open ? <NewAccount count={accts.length} data={data} onDone={msg => { setOpen(false); if (msg !== undefined) ui.toast('Account added' + msg); }} /> : <button class="dark" onClick={() => setOpen(true)}>+ Add account</button>}
          {closed.length > 0 && <button class="ghost" onClick={() => setShowClosed(s => !s)}>{showClosed ? 'Hide' : 'Show'} {closed.length} closed account{closed.length === 1 ? '' : 's'}</button>}
          {showClosed && section('Closed', closed)}
        </>
      )}
    </Shell>
  );
}

const shortDay = iso => new Date(iso + 'T00:00:00Z').toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });

/**
 * "Payments to fund": the cards whose minimum payment doesn't have money behind it yet this month
 * (paymentsToFund), above Ready to pay, shown only while there are any. Each line says the minimum, when
 * it's due (the card's next scheduled payment), what's ready and what's short; Fund puts the money into
 * the payoff category from a source picked in the Fund sheet (the Cover sheet, limited to that amount).
 * The amounts come from a simulation of the payoff category's share-out (money taken back to Ready to
 * assign is refilled first, then minimums first across every card), so they can be more than one card's
 * own shortfall: the line then says where the rest goes, in the order it's filled, and the head shows what
 * there is to fund beside what's short, so it and the buttons agree. A card whose debt isn't held in the payoff
 * category gets a pointer to where it is instead. People who can't change the budget see the lines
 * without buttons; in a closed month the buttons are disabled and a line says why (its assignments are
 * locked, so the Fund sheet would only refuse). Also drawn in the wide layout's "Ready to pay" widget
 * (then the Accounts widget beside it leaves it out: Accounts' noFund).
 */
export function PaymentsToFund({ data }) {
  const ui = useUI();
  const month = ym();
  const P = paymentsToFund(data, month);
  const [fund, setFund] = useState(null);     // 'all' or a card's id: the Fund sheet is open for it
  const [done, setDone] = useState(false);    // something was funded from here: say so once the list is empty
  const opener = useRef(null), box = useRef(null);
  const can = canChangeAll();
  const closed = isClosedMonth(data, month);
  const pName = P.payoff?.name || 'your payoff category';
  const open = (e, what) => { if (closed) return; opener.current = e.currentTarget; setFund(what); };
  // What the open sheet funds, from the data as it is now: after a source that only had part of it, the
  // sheet stays open for the rest (never the first amount again).
  const fundable = P.lines.filter(l => l.fund > 0);
  const forLines = fund === 'all' ? fundable : fundable.filter(l => l.id === fund);
  const limit = !fund ? 0 : fund === 'all' ? P.fundAll : forLines[0]?.fund || 0;
  useEffect(() => { if (fund && !limit) close(); }, [fund, limit]);
  // Back to the button that opened the sheet, or (it went with its line) to the card or the "funded" line.
  const closedAt = useRef(0);
  const close = () => { setFund(null); closedAt.current = Date.now(); setTimeout(() => { const b = opener.current; (b && b.isConnected ? b : box.current)?.focus?.({ preventScroll: true }); }, 80); };
  // The funded line can leave a moment after the sheet closes (when the data comes back), taking the
  // button that had focus with it: then focus goes to the card, not to nowhere.
  useEffect(() => {
    const b = opener.current;
    if (!closedAt.current || fund || !b || b.isConnected) return;
    const at = document.activeElement;
    if (Date.now() - closedAt.current < 4000 && (!at || at === b || at === document.body)) box.current?.focus?.({ preventScroll: true });
    closedAt.current = 0;
  });
  const sheet = limit > 0 && P.payoff && <CoverSheet data={data} month={month} ids={[P.payoff.id]} limit={limit} note={fundNote(data, month, limit, forLines.map(l => l.name))} ui={ui} onDone={() => setDone(true)} onClose={close} />;
  if (!P.lines.length) return done ? <div class="card ptfdone" role="status" tabIndex={-1} ref={box}><span aria-hidden="true">✓ </span>Every card's minimum payment has money behind it.</div> : null;
  // Design 1 (Issues/mockups/payments-to-fund/1-payments-card): a violet card, its title and what's short
  // in all, a sentence, one row per card (due state in words, minimum, ready, short, a violet outline
  // Fund), "Fund all" across the bottom (the one filled button; with a single fundable card its own Fund is
  // the filled one) and a line saying what funding does.
  const n = P.lines.length, shortAll = P.lines.reduce((t, l) => t + l.short, 0);
  // Where a Fund amount beyond the card's own share goes, in words (paymentsToFund's first, refill, mins):
  // the category's own shortfall and money taken back are filled first, then the cards ahead of this one.
  const firstWords = l => {
    const back = l.refill.cards + l.refill.other, other = l.first.other - l.refill.other, ahead = l.first.cards - l.refill.cards;
    const cardsWords = l.mins ? "other cards' minimums" : !byPlan ? 'the cards ahead of it in your card order' : l.planOut && !l.aheadOut ? 'the cards in your debt plan' : 'other cards';
    return <>
      {other > 0 && <>{pName} is <span class="money">{fmt(other)}</span> overspent apart from its card debt, and that's filled first</>}
      {back > 0 && (other > 0 ? <>, as is <span class="money">{fmt(back)}</span> you took back to Ready to assign</> : moneyText(refillWords(back)))}
      {ahead > 0 && (other > 0 || back > 0 ? <>, then {cardsWords}</> : <>{pName} pays {cardsWords} first</>)}.
    </>;
  };
  const byPlan = data.prefs?.roll_fund_by_plan !== '0';
  const dueWords = l => (l.overdue ? 'Overdue' : l.days === 0 ? 'Due today' : l.days === 1 ? 'Due tomorrow' : `Due in ${l.days} days`);
  return (
    <div class="card ptf" tabIndex={-1} ref={box} role="group" aria-label="Payments to fund">
      <div class="row between ptfhead">
        <b class="ptft">{n === 1 ? 'Payment to fund' : 'Payments to fund'} <Help k="payfund" /></b>
        <span class="ptftot"><span class="money">{fmt(shortAll)}</span> <small>short{can && P.fundAll > 0 && P.fundAll !== shortAll && <> · <span class="money">{fmt(P.fundAll)}</span> to fund</>}</small></span>
      </div>
      <span class="ptfwhy">{n === 1 ? "This card doesn't have its minimum payment set aside yet." : `${n} cards don't have their minimum payment set aside yet.`}</span>
      {P.noPayoff && <span class="head ptfnote">There's no payoff category yet, so there's nowhere to set money aside for card payments. <a class="link" href="#/more/rules">Set one up in Settings › Budget rules<span aria-hidden="true">{'\u00a0'}›</span></a></span>}
      {closed && can && fundable.length > 0 && <span class="head ptfnote">🔒 <b>{monthLabel(month)} is closed.</b> Assignments are locked. Reopen under Settings › Budget rules if you need to change it.</span>}
      {P.lines.map(l => (
        <div class="ptfline" key={l.id}>
          <span class="col">
            <span class="t">{l.name}{l.overdue || l.soon ? <span class={'pill ' + (l.overdue ? 'late' : 'amber')}>{dueWords(l)}</span> : null}</span>
            <span class="sub">
              {l.minSet ? <><span class="money">{fmt(l.min)}</span> minimum</> : <>About <span class="money">{fmt(l.min)}</span> minimum, estimated</>}
              {l.due && <> · <span class={'ptfdue' + (l.overdue ? ' late' : l.soon ? ' soon' : '')}>{l.overdue ? 'was due' : 'due'} {shortDay(l.due)}</span></>}
              {l.paid > 0 && <> · <span class="money">{fmt(l.paid)}</span> paid this month</>}
            </span>
            <span class="sub"><span class="money">{fmt(l.ready)}</span> ready · <b><span class="money">{fmt(l.short)}</span> short</b></span>
            {can && l.fund > 0 && l.first.cards + l.first.other > 0 && <span class="sub ptffirst">Funding it takes <span class="money">{fmt(l.fund)}</span>: {firstWords(l)}</span>}
            {!l.minSet && <a class="link" href="#/debt">Enter the real minimum<span aria-hidden="true">{'\u00a0'}›</span></a>}
            {l.left > 0 && !P.noPayoff && (l.uncat.n > 0 || l.overspent > 0) && <span class="sub"><span class="money">{fmt(l.left)}</span> of it can't be funded in {pName} yet: that debt isn't there.</span>}
            {l.left > 0 && l.uncat.n > 0 && <a class="link" href={'#/accounts/' + l.id}>{l.uncat.n} uncategorized purchase{l.uncat.n === 1 ? '' : 's'}<span aria-hidden="true">{'\u00a0'}›</span></a>}
            {l.left > 0 && l.overspent > 0 && <a class="link" href="#/budget" onClick={() => goTile('card')}>Cover overspending<span aria-hidden="true">{'\u00a0'}›</span></a>}
          </span>
          {can && l.fund > 0 && <button class={'fundbtn' + (fundable.length === 1 ? ' solid' : '')} disabled={closed} onClick={e => open(e, l.id)} aria-label={`Fund ${fmt(l.fund)} for ${l.name}`}>Fund <span class="money">{fmt(l.fund)}</span></button>}
        </div>
      ))}
      {can && fundable.length > 1 && <button class="fundall" disabled={closed} onClick={e => open(e, 'all')}>Fund all · <span class="money">{fmt(P.fundAll)}</span></button>}
      {P.payoff && <span class="ptffoot">Funding moves budget money into {catIcon(data, P.payoff) && <span aria-hidden="true">{catIcon(data, P.payoff)}{'\u00a0'}</span>}{pName}. Nothing leaves your bank until you pay the card.</span>}
      {sheet}
    </div>
  );
}

/**
 * Banner listing every card/loan with money already set aside to pay it.
 * "Take back to Ready to assign…" opens the payoff category's Take back sheet (the one on the Budget tab:
 * TakeBackSheet) for this month. The money can't be taken from one chosen card (it comes off the cards'
 * Ready to pay in the model's order, as a lower assignment in the payoff category), so there is ONE link
 * for the whole banner, never one per card:
 *  - exactly one card here can be reached by a take-back (its Ready to pay falls when all is taken back;
 *    not a loan, or a card off the budget): the link sits under that card's line, and the sheet's amount
 *    starts at min(that card's Ready to pay, what can be taken back). It's true there: no other card changes.
 *  - two or more: the link sits at the bottom of the banner, after every card's line, and the sheet starts
 *    at all that can be taken back (as from the Budget tab). A link under one card would say the money comes
 *    off that card; the sheet's line lists every card that changes.
 * Shown as the payoff category's own Take back button is: to people who can change the budget, while
 * something can be taken back on this month's page (payoffTakeable), disabled in a closed month.
 * In a month that has borrowed from a later one the first of it repays that, so it's "Take back…" alone.
 */
function ReadyToPay({ data, cards }) {
  const ui = useUI();
  const month = ym();
  const items = cards.map(a => ({ a, c: cardCoverage(a, data, month) })).filter(x => x.c.ready > 0);
  const [open, setOpen] = useState(items.length === 1 ? items[0].a.id : null);
  const [take, setTake] = useState(null);   // { start }: the Take back sheet is open, its amount starting there (0: all)
  const link = useRef(null), box = useRef(null);   // the one link, wherever it's drawn now
  const payoff = data.categories.find(x => x.id === data.prefs?.payoff_category_id && !x.deleted);
  const T = useMemo(() => {
    const none = { here: 0, row: null, reach: new Set(), borrowed: false };
    if (!payoff || !canChangeAll() || !items.length) return none;
    const here = payoffTakeable(data, month).here;
    if (!(here > 0)) return none;
    let row = null;
    for (const g of monthView(data, month).groups) for (const r of g.rows) if (r.id === payoff.id) row = r;
    if (!row) return none;
    // The cards whose Ready to pay falls when all of it is taken back: the ones a take-back can reach.
    return { here, row, reach: new Set(payoffShift(data, month, -here).cards.map(k => k.id)), borrowed: payoffBorrowed(data, month) > 0 };
  }, [data, month, payoff?.id, items.length, canChangeAll()]);
  // Back to the link (under the one card or at the bottom, wherever it is after the take-back), or (it went
  // with the money) to the card.
  const close = () => { setTake(null); setTimeout(() => { const b = link.current; (b && b.isConnected ? b : box.current)?.focus?.({ preventScroll: true }); }, 80); };
  useEffect(() => { if (take && !T.row) close(); }, [take, T.row]);
  if (!items.length) return null;
  const total = items.reduce((s, x) => s + x.c.ready, 0);
  const from = data.accounts.find(a => !a.closed && !isLiability(a.type))?.id;
  const closed = isClosedMonth(data, month);
  const reached = items.filter(x => T.reach.has(x.a.id));
  const offered = reached.length > 0, only = reached.length === 1 ? reached[0].a.id : null;
  const words = T.borrowed ? 'Take back…' : 'Take back to Ready to assign…';
  // Taken back and not refilled, over every card (coverageAll's `back`): said once for the card, since it's
  // one amount for all the cards. It comes off by purchase date (coverageAll: the oldest purchases that still
  // have money set aside give it up first, over all cards, and a card's payments count against its newest
  // ones for this), which is what the line says.
  const backAll = Object.values(coverageAll(data, month)).reduce((s, c) => s + (c.back || 0), 0);
  return (
    <div class="card rtpcard" style="background:var(--pos-bg)" tabIndex={-1} ref={box}>
      <div class="row between rtphead"><span class="eyebrow" style="color:var(--pos-ink)">Ready to pay <Help k="readytopay" /></span><b class="money pos">{fmt(total)}</b></div>
      {closed && offered && <span class="head rtpclosed">🔒 <b>{monthLabel(month)} is closed.</b> Assignments are locked, so money isn't taken back. Reopen under Settings › Budget rules if you need to change it.</span>}
      {backAll > 0 && <span class="head rtpback"><span class="money">{fmt(backAll)}</span> was taken back to Ready to assign and isn't refilled yet. It's one amount for all your cards: it comes off the oldest purchases that still have money set aside, whichever card they are on, so your newest purchases keep their money.</span>}
      {items.map(({ a, c }) => (
        <div class="col" key={a.id} style="gap:4px">
          <div class="row between rtprow">
            <button type="button" class="col linkish" style="text-align:left;background:none;padding:0" aria-expanded={open === a.id} onClick={() => setOpen(open === a.id ? null : a.id)}>
              <span style="font-weight:500">{a.name} <span class="head">{open === a.id ? '▴' : '▾'}</span></span><span class="head"><span class="money">{fmt(c.ready)}</span> of <span class="money">{fmt(c.debt)}</span> covered{moneyText(c.uncovered ? ` · ${fmt(c.uncovered)} not yet` : '')}</span></button>
            {canChangeAll() && <button class="primary" style="min-height:36px;padding:6px 12px" onClick={() => ui.open({ account_id: from, pay_to: a.id, amount: c.ready })}>Pay <span class="money">{fmt(c.ready)}</span></button>}
          </div>
          {open === a.id && <ReadySources acct={a} data={data} c={c} payoff={payoff} />}
          {only === a.id && <button type="button" key="take" class="link rtptake" ref={link} disabled={closed} onClick={() => { if (!closed) setTake({ start: Math.min(c.ready, T.here) }); }}>{words}</button>}
        </div>
      ))}
      {reached.length > 1 && <button type="button" key="takeall" class="link rtptake rtptakeall" ref={link} disabled={closed}
        aria-label={T.borrowed ? 'Take back money set aside for card payments' : 'Take back to Ready to assign the money set aside for card payments'}
        onClick={() => { if (!closed) setTake({ start: 0 }); }}>{words}</button>}
      {take && T.row && <TakeBackSheet c={T.row} data={data} month={month} ui={ui} start={take.start} onClose={close} />}
    </div>
  );
}

function ReconBadge({ acct }) {
  const age = reconcileAge(acct);
  if (age === null) return <span class="pill amber" title="Never reconciled">never reconciled</span>;
  if (age >= 30) return <span class="pill amber">reconciled {age}d ago</span>;
  return null;
}


function CoverTag({ acct, data }) {
  const c = cardCoverage(acct, data, ym());
  return c.uncovered > 0
    ? <><span class="cover"><span class="money">{fmt(c.ready)}</span> ready</span> <span class="uncov"><span class="money">{fmt(c.uncovered)}</span> {'not\u00a0covered'}</span></>
    : <span class="cover"><span class="money">{fmt(c.ready)}</span> ready to pay</span>;
}

function NewAccount({ count, onDone, data }) {
  const [type, setType] = useState('checking');
  const debt = isLiability(type);
  const cash = (data?.accounts || []).filter(a => !a.closed && !a.deleted && a.on_budget && !isLiability(a.type));
  const loanCat = (data?.categories || []).find(c => !c.deleted && /loan|car payment|mortgage/i.test(c.name));
  return (
    <form class="card form" onSubmit={async e => {
      e.preventDefault();
      const f = e.target;
      const name = f.name.value.trim();
      beginBatch(`Added account ${name}`);
      let msg = '';
      try {
        const a = await put('accounts', { name, type, on_budget: type === 'loan' ? 0 : 1, closed: 0, sort: count, reconciled_balance: 0 });
        if (type === 'loan' && f.loanpay && !f.loanpay.checked) await put('household_prefs', { id: 'loanpay:' + a.id, value: '0' });
        if (type === 'loan' && f.loankind) await put('household_prefs', { id: 'loankind:' + a.id, value: f.loankind.value });
        let bal = parseMoney(f.balance.value);
        if (debt && bal > 0) bal = -bal;   // people type what they owe as a positive number
        if (bal) await put('transactions', { account_id: a.id, date: f.date.value, payee: 'Starting balance', category_id: null, memo: '', amount: bal, cleared: 1 });
        if (debt) {
          // Rate and minimum feed the debt payoff planner; due day + minimum become a scheduled
          // monthly payment, so a reminder comes the morning it's due.
          const apr = f.apr.value.trim() === '' ? null : Math.max(0, parseFloat(f.apr.value) || 0);
          const min = parseMoney(f.min.value);
          const day = Math.min(31, Math.max(0, parseInt(f.due.value, 10) || 0));
          if (apr !== null || min) await put('household_prefs', { id: 'debt:' + a.id, value: JSON.stringify({ ...(apr !== null ? { apr } : {}), ...(min ? { min } : {}) }) });
          if (day && min && cash[0]) {
            const t = new Date(today() + 'T12:00:00'); const n = new Date(t.getFullYear(), t.getMonth(), Math.min(day, 28), 12); if (n < t) n.setMonth(n.getMonth() + 1);
            const pay = f.payfrom?.value || cash[0].id;
            await put('scheduled', { payee: 'Transfer', amount: -min, frequency: 'monthly', next_date: n.toISOString().slice(0, 10), account_id: pay, transfer_to: a.id, category_id: type === 'loan' ? loanCat?.id || null : null, memo: `${name} payment`, auto: 0 });
            msg = ` · ${fmt(min)} payment scheduled for the ${day}${['th', 'st', 'nd', 'rd'][(day % 10 > 3 || [11, 12, 13].includes(day % 100)) ? 0 : day % 10]} with a reminder`;
          }
        }
      } finally { endBatch(); }
      onDone(msg);
    }}>
      <label>Name<input name="name" required autoFocus /></label>
      <div class="grid2">
        <label>Type<Select name="type" value={type} onChange={e => setType(e.target.value)}>{Object.entries(TYPES).map(([k, v]) => <option value={k}>{v}</option>)}</Select></label>
        <label>As of<input name="date" type="date" value={today()} /></label>
      </div>
      <label>{debt ? 'What you owe today' : 'Current balance'}<input name="balance" class="num" inputMode="decimal" placeholder="0.00" /></label>
      {debt && <>
        <div class="grid2">
          <label>Interest rate (APR %)<input name="apr" class="num" inputMode="decimal" placeholder={type === 'credit' ? 'e.g. 21.99' : 'e.g. 6.4'} /></label>
          <label>Minimum payment<input name="min" class="num" inputMode="decimal" placeholder="0.00" /></label>
        </div>
        <div class="grid2">
          <label>Due day of the month<input name="due" class="num" inputMode="numeric" placeholder="e.g. 15" /></label>
          {cash.length > 1 ? <label>Paid from<Select name="payfrom">{cash.map(a => <option value={a.id}>{a.name}</option>)}</Select></label> : <span />}
        </div>
        <p class="head" style="margin:0">The rate and minimum go into the debt payoff planner. With a due day and minimum, Budget schedules the monthly payment{type === 'loan' ? (loanCat ? ` from ${loanCat.name}` : '') : ''} and reminds you the morning it's due.{type === 'credit' ? " A card's starting debt lowers Ready to Assign by that much: it's money you still need to set aside to pay it off." : ''}</p>
      </>}
      {type === 'loan' && <label>Kind of loan<Select name="loankind">{LOAN_KINDS.map(([k, l, i]) => <option value={k}>{i} {l}</option>)}</Select></label>}
      {type === 'loan' && <label class="toggle"><input type="checkbox" name="loanpay" defaultChecked /> <span>Offer this loan when I log a payment (car, mortgage, student loan…)</span></label>}
      {!debt && <p class="head" style="margin:0">Checking, savings and cash count toward Ready to Assign.</p>}
      <div class="row"><button class="primary">Add account</button><button type="button" onClick={() => onDone()}>Cancel</button></div>
    </form>
  );
}

export function AccountDetail({ data, id }) {
  const ui = useUI();
  const acct = balances(data.accounts, data.txs).find(a => a.id === id);
  const [filter, setFilter] = useState('all');
  const [recon, setRecon] = useState(false);
  const [tipAsk, setTipAsk] = useState(null);   // a transaction with a waiting tip being marked cleared
  const [settings, setSettings] = useState(false);
  const [csv, setCsv] = useState(false);
  const [sort, setSort] = useState('date');          // date (uncleared first) | newest | amount
  const [tq, setTq] = useState('');
  const [sel, setSel] = useState(null);              // null = normal; Set of ids = select mode
  // Long histories draw in pages, more as you near the end, so the list stays quick to scroll.
  const PAGE = 120;
  const [shown, setShown] = useState(PAGE);
  useEffect(() => setShown(PAGE), [id, filter, sort, tq]);
  const moreRef = useRef(null);
  useEffect(() => {
    const el = moreRef.current; if (!el || !('IntersectionObserver' in window)) return;
    const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) setShown(n => n + PAGE); }, { rootMargin: '800px' });
    io.observe(el); return () => io.disconnect();
  });
  const who = useAuthors();                           // names and colours for the initials on each transaction
  if (!acct) return <Shell route="accounts" top={<div class="title">Account not found</div>}><a href="#/accounts">Back</a></Shell>;

  const catName = Object.fromEntries(data.categories.map(c => [c.id, c.name]));
  const acctName = Object.fromEntries(data.accounts.map(a => [a.id, a.name]));
  // Each transfer's other half, found once (searching every transaction for every row was slow).
  const legs = new Map();
  for (const x of data.txs) if (x.transfer_id) { const l = legs.get(x.transfer_id); l ? l.push(x) : legs.set(x.transfer_id, [x]); }
  const otherLeg = t => (t.transfer_id ? (legs.get(t.transfer_id) || []).find(x => x.id !== t.id) || null : null);
  // Uncleared first (newest first), then everything cleared by date and entry time: clearing an
  // item moves it into its place, and editing never moves it.
  let txs = data.txs.filter(t => t.account_id === id).sort((a, b) => (a.cleared ? 1 : 0) - (b.cleared ? 1 : 0) || newestFirst(a, b));
  const unclearedCount = txs.filter(t => t.cleared === 0).length;
  if (filter === 'uncleared') txs = txs.filter(t => t.cleared === 0);
  if (filter === 'month') txs = txs.filter(t => t.date.startsWith(ym()));
  if (filter === 'transfers') txs = txs.filter(t => t.transfer_id);
  if (sort === 'newest') txs = [...txs].sort(newestFirst);
  if (sort === 'amount') txs = [...txs].sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount) || newestFirst(a, b));
  const liability = isLiability(acct.type);
  const authors = new Set(data.txs.map(t => t.created_by).filter(Boolean));
  const multiUser = authors.size > 1;
  const groupName = Object.fromEntries(data.groups.map(g => [g.id, g.name]));
  const selected = sel ? txs.filter(t => sel.has(t.id)) : [];
  const toggleSel = id => setSel(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const batch = async (fn, msg, undo) => { beginBatch(msg); try { for (const t of selected) await fn(t); } finally { endBatch(); } haptic('success'); ui.toast(msg, undo ? { undo } : {}); setSel(null); };
  const batchDelete = () => {
    const rows = selected.filter(t => t.cleared !== 2);
    const legs = rows.flatMap(t => t.transfer_id ? [t, otherLeg(t)].filter(Boolean) : [t]);
    return (async () => {
      beginBatch(`Deleted ${rows.length} transactions`);
      try { for (const t of legs) await remove('transactions', t.id); } finally { endBatch(); }
      haptic('warn');
      ui.toast(`Deleted ${rows.length} transaction${rows.length === 1 ? '' : 's'}`, { undo: async () => { for (const t of legs) await restore('transactions', t.id); } });
      setSel(null);
    })();
  };

  const top = (
    <>
      <div class="row between accthead">
        <a href="#/accounts" class="round" style="display:flex;align-items:center;justify-content:center;width:44px;height:44px;border-radius:22px;background:rgba(255,255,255,.12);color:#fff;text-decoration:none;font-size:22px" aria-label="Back">‹</a>
        <div class="col acctname"><span class="eyebrow">{TYPES[acct.type]}{acct.closed ? ' · closed' : ''}</span><span class="title">{acct.name}</span></div>
        <div class="row acctacts">
          <button class="round" aria-label="Account settings" onClick={() => setSettings(s => !s)}>⋯</button>
          {sel ? <button class="white" onClick={() => setSel(null)}>Done</button> : <button class="white" aria-expanded={recon} onClick={() => setRecon(r => !r)}>Reconcile</button>}
        </div>
      </div>
    </>
  );

  return (
    <Shell route="accounts" top={top}>
      <div class={'strip acctstrip ' + (liability && acct.balance < 0 ? 'owe' : '')}>
        <div class="col"><span class="head">Balance</span><Roll class={'money ' + (acct.balance < 0 ? 'neg' : '')} style="font-size:20px;font-weight:700" value={acct.balance} ms={900} /></div>
        <div class="col" style="margin-left:auto;text-align:right"><span class="head">Cleared</span><Roll class="money" style="font-weight:600" value={acct.cleared_balance} ms={900} /></div>
        {!canChangeAll() ? null : liability
          ? <button class="dark" onClick={() => ui.open({ account_id: data.accounts.find(a => !a.closed && !isLiability(a.type))?.id, pay_to: id })}>Pay {acct.type === 'loan' ? 'loan' : 'card'}</button>
          : <button class="dark" onClick={() => ui.open({ account_id: id, kind: 'transfer' })}>Transfer</button>}
      </div>
      {acct.tips_pending > 0 && <div class="card tipnote"><span>💵 Your bank shows <b class="money">{fmt(Math.abs(acct.balance + acct.tips_pending))}</b>{liability ? ' owed' : ''} for now: <b class="money">{fmt(acct.tips_pending)}</b> in tips hasn't posted yet. When it does, tap the circle on the purchase to clear it.</span></div>}
      {tipAsk && <TipClear tx={tipAsk} onClose={() => setTipAsk(null)} />}

      {acct.type === 'credit' && <CoverageCard acct={acct} data={data} onPay={amt => ui.open({ account_id: data.accounts.find(a => !a.closed && !isLiability(a.type))?.id, pay_to: id, amount: amt })} />}

      {settings && <AccountSettings acct={acct} data={data} onDone={() => setSettings(false)} onImport={() => { setSettings(false); setCsv(true); }} />}
      {csv && <CsvImport acct={acct} data={data} onDone={() => setCsv(false)} />}
      {recon && <Reconcile account={acct} txs={data.txs.filter(t => t.account_id === id)} onDone={() => setRecon(false)} />}
      {!recon && reconcileAge(acct) !== null && reconcileAge(acct) >= 30 && <button type="button" class="warn amber recon" onClick={() => setRecon(true)}><span>Last reconciled {reconcileAge(acct)} days ago</span><span>Reconcile<span aria-hidden="true"> ›</span></span></button>}
      {!recon && reconcileAge(acct) === null && data.txs.some(t => t.account_id === id) && <button type="button" class="warn amber recon" onClick={() => setRecon(true)}><span>Never reconciled against the bank</span><span>Reconcile<span aria-hidden="true"> ›</span></span></button>}

      <div class="search"><input type="search" placeholder={`Search ${acct.name}…`} value={tq} onInput={e => setTq(e.target.value)} /></div>
      {tq.trim() ? <SearchResults data={data} q={tq} account_id={id} /> : <>
      <div class="chips">
        {[['all', 'All'], ['uncleared', `Uncleared ${unclearedCount}`], ['month', 'This month'], ['transfers', liability ? 'Payments' : 'Transfers']].map(([k, l]) => (
          <button class={'chip ' + (filter === k ? 'on' : '')} onClick={() => setFilter(k)}>{l}</button>
        ))}
        <span style="flex:0 0 1px;background:var(--line);height:24px;align-self:center" />
        {[['date', 'Uncleared first'], ['newest', 'Newest'], ['amount', 'Largest']].map(([k, l]) => (
          <button class={'chip ' + (sort === k ? 'on' : '')} onClick={() => setSort(k)}>{l}</button>
        ))}
        <span style="flex:0 0 1px;background:var(--line);height:24px;align-self:center" />
        <button class={'chip ' + (sel ? 'on' : '')} onClick={() => setSel(sel ? null : new Set())}>{sel ? `${sel.size} selected` : 'Select'}</button>
        {sel && <button class="chip" onClick={() => setSel(new Set(txs.map(t => t.id)))}>Select all</button>}
      </div>

      <div>
        {txs.length === 0 && (filter === 'all' ? <Empty icon="☕" title="Nothing here yet" hint="Tap + after your next coffee, or import your bank's CSV from ⋯." /> : <Empty icon="✨" title="All clear" hint="Nothing matches this filter." />)}
        {txs.slice(0, shown).map((t, i) => {
          const other = otherLeg(t);
          const showDay = sort === 'date' && (i === 0 || txs[i - 1].date !== t.date);
          return (
            <div key={t.id}>
              {showDay && <div class="daylbl">{dayLabel(t.date)}</div>}
              <div class={'txrow ' + (t.cleared === 2 ? 'rec ' : '') + (sel && sel.has(t.id) ? 'sel' : '')}>
                {sel
                  ? <input type="checkbox" class="selbox" checked={sel.has(t.id)} onChange={() => toggleSel(t.id)} aria-label="Select" />
                  : <ClearBubble t={t} onTip={setTipAsk} />}
                <div class="main" onClick={() => sel ? toggleSel(t.id) : ui.open({ tx: t })}>
                  <div class="p">{other ? `${t.amount < 0 ? (liability ? 'Payment to' : 'Transfer to') : 'Payment from'} ${acctName[other.account_id] || '?'}` : t.payee || '(no payee)'}{t.split_id ? <span class="pill" style="margin-left:6px">split</span> : null}</div>
                  <div class="s">{sort !== 'date' ? `${dayLabel(t.date)} · ` : ''}{other ? (t.category_id ? `${catName[t.category_id]} · loan payment` : other.category_id ? `Loan payment · from ${catName[other.category_id]}` : 'Transfer · no budget effect') : t.category_id ? catName[t.category_id] || 'Uncategorized' : t.amount > 0 ? 'Ready to assign' : 'Uncategorized'}{t.memo ? ` · ${t.memo}` : ''}</div>
                </div>
                <span class={'money txamt ' + (t.amount > 0 ? 'pos' : '')} style="font-weight:600" onClick={() => sel ? toggleSel(t.id) : ui.open({ tx: t })}>{t.amount > 0 ? '+' : ''}{fmt(t.amount)}
                  {tipWaiting(t) ? <span class="tipwait" title={moneyMask(`Your bank shows ${fmt(Math.abs(t.amount + t.tip_pending))} until the tip posts`)}>+ tip waiting</span> : null}</span>
                {multiUser && t.created_by && (() => { const w = who(t.created_by); return (
                  <button type="button" class={'who' + (w.color ? ' tinted' : '')} style={w.color ? `background:${w.color}` : ''} aria-label={`Entered by ${w.name}`}
                    onClick={e => { e.stopPropagation(); ui.toast(`Entered by ${w.name} · ${stampLabel(t)}`, { plain: true }); }}>{w.initials}</button>
                ); })()}
              </div>
            </div>
          );
        })}
        {txs.length > shown && <button ref={moreRef} class="ghost" style="width:100%" onClick={() => setShown(n => n + PAGE)}>Show more ({txs.length - shown} older)</button>}
      </div>

      </>}
      {sel && sel.size > 0 && (
        <div class="selbar">
          <b>{sel.size} selected · <span class="money">{fmt(selected.reduce((x, t) => x + t.amount, 0))}</span></b>
          <button onClick={async () => {
            const tips = selected.filter(t => tipWaiting(t));
            const posted = !tips.length || await ask(`${tips.length === 1 ? '1 of these has a tip' : `${tips.length} of these have tips`} your bank may not have posted yet. Does your bank show the full amount${tips.length === 1 ? '' : 's'}, with the tip${tips.length === 1 ? '' : 's'}?`, { title: 'Tips', ok: 'Yes, clear them', cancel: 'Leave those uncleared' });
            batch(t => t.cleared !== 2 && (tipWaiting(t) ? (posted && tipPosted(t)) : put('transactions', { ...t, cleared: 1 })), `Cleared ${posted ? sel.size : sel.size - tips.length}`);
          }}>Clear</button>
          <button onClick={() => batch(t => t.cleared !== 2 && put('transactions', { ...t, cleared: 0 }), `Uncleared ${sel.size}`)}>Unclear</button>
          <Select aria-label="Set category" onChange={e => { const v = e.target.value; if (!v) return; const cid = v === '__none' ? null : v; batch(t => !t.transfer_id && t.cleared !== 2 && put('transactions', { ...t, category_id: cid }), `Categorized ${sel.size}`); }}>
            <option value="">Category…</option><option value="__none">Uncategorized</option>
            {data.categories.map(c => <option value={c.id}>{groupName[c.group_id]}: {c.name}</option>)}
          </Select>
          <button class="danger" onClick={batchDelete}>Delete</button>
        </div>
      )}
    </Shell>
  );
}

function AccountSettings({ acct, data, onDone, onImport }) {
  const ui = useUI();
  const strip = a => { const { balance, cleared_balance, tips_pending, ...row } = a; return row; };
  // Editable details: name, type, whether it counts in the budget, and for cards and loans the rate,
  // minimum and (loans) whether Quick add offers it as a loan payment. Saved as one change.
  const debtPref = (() => { try { return JSON.parse(data.prefs?.['debt:' + acct.id] || '{}'); } catch { return {}; } })();
  const start = { name: acct.name, type: acct.type, on_budget: !!acct.on_budget, apr: debtPref.apr ?? '', min: debtPref.min ? (debtPref.min / 100).toFixed(2) : '', loanpay: data.prefs?.['loanpay:' + acct.id] !== '0', kind: loanKind(data, acct), nw: inNetWorth(data, acct.id) };
  const [ed, setEd] = useState(start);
  const isDebt = ed.type === 'credit' || ed.type === 'loan';
  const saveEdit = async () => {
    if (!ed.name.trim()) return ui.toast('Give the account a name');
    beginBatch(`Edited account ${ed.name.trim()}`);
    try {
      await put('accounts', { ...strip(acct), name: ed.name.trim(), type: ed.type, on_budget: ed.on_budget ? 1 : 0 });
      if (isDebt) {
        const apr = String(ed.apr).trim() === '' ? undefined : Math.max(0, parseFloat(ed.apr) || 0);
        const typedMin = readMoney(ed.min);   // not an amount ("-", "."): keep the one saved
        const min = typedMin === null ? debtPref.min : typedMin || undefined;
        await put('household_prefs', { id: 'debt:' + acct.id, value: JSON.stringify({ ...debtPref, apr, min }) });
      }
      if (ed.type === 'loan') await put('household_prefs', { id: 'loanpay:' + acct.id, value: ed.loanpay ? '1' : '0' });
      if (ed.type === 'loan' && ed.kind !== start.kind) await put('household_prefs', { id: 'loankind:' + acct.id, value: ed.kind });
      if (ed.nw !== start.nw) await put('household_prefs', { id: 'networth:' + acct.id, value: ed.nw ? '1' : '0' });
    } finally { endBatch(); }
    ui.toast(`Saved ${ed.name.trim()}`);
  };
  const changed = Object.keys(start).some(k => String(ed[k]) !== String(start[k]));
  const siblings = data.accounts.filter(a => !a.closed).sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name));
  const idx = siblings.findIndex(a => a.id === acct.id);
  const move = async dir => {
    const other = siblings[idx + dir]; if (!other) return;
    const order = siblings.map(a => a.id); order[idx] = other.id; order[idx + dir] = acct.id;
    for (let i = 0; i < order.length; i++) { const a = data.accounts.find(x => x.id === order[i]); if (a.sort !== i) await put('accounts', { ...a, sort: i }); }
  };
  return (
    <div class="card form">
      <span class="eyebrow">Edit account</span>
      <label>Name<input value={ed.name} onInput={e => setEd({ ...ed, name: e.target.value })} /></label>
      <label>Type<Select value={ed.type} onChange={e => { const t = e.target.value; setEd({ ...ed, type: t, on_budget: t === 'loan' ? false : t !== acct.type && acct.type === 'loan' ? true : ed.on_budget }); }}>{Object.entries(TYPES).map(([k, v]) => <option value={k}>{v}</option>)}</Select></label>
      <label class="toggle"><input type="checkbox" checked={ed.on_budget} onChange={e => setEd({ ...ed, on_budget: e.target.checked })} /> <span>Counts in the budget{ed.on_budget ? '' : ' (off budget: tracked, but not in Ready to Assign)'}</span></label>
      {isDebt && <div class="grid2">
        <label>Interest rate (APR %)<input class="num" inputMode="decimal" value={ed.apr} onInput={e => setEd({ ...ed, apr: e.target.value })} placeholder={ed.type === 'credit' ? 'e.g. 21.99' : 'e.g. 6.4'} /></label>
        <label>Minimum payment<span class="mbox"><input class="num money" inputMode="decimal" value={ed.min} onInput={e => setEd({ ...ed, min: e.target.value })} placeholder="0.00" /></span></label>
      </div>}
      {ed.type === 'loan' && <label>Kind of loan<Select value={ed.kind} onChange={e => setEd({ ...ed, kind: e.target.value })}>{LOAN_KINDS.map(([k, l, i]) => <option value={k}>{i} {l}</option>)}</Select></label>}
      <label class="toggle"><input type="checkbox" checked={ed.nw} onChange={e => setEd({ ...ed, nw: e.target.checked })} /> <span>Counts in net worth</span></label>
      {ed.type === 'loan' && <label class="toggle"><input type="checkbox" checked={ed.loanpay} onChange={e => setEd({ ...ed, loanpay: e.target.checked })} /> <span>Offer this loan when I log a payment (car, mortgage, student loan…)</span></label>}
      {(ed.type !== acct.type || ed.on_budget !== !!acct.on_budget) && <span class="head neg">Changing the type or whether it counts in the budget changes Ready to Assign and your reports from now on, including its past transactions.</span>}
      <button class="primary" disabled={!changed} onClick={saveEdit}>Save changes</button>
      <span class="eyebrow" style="margin-top:6px">More</span>
      <label class="check"><input type="checkbox" checked={getDefaultAccount() === acct.id} onChange={e => { setDefaultAccount(e.target.checked ? acct.id : null); ui.toast(e.target.checked ? `${acct.name} is now the default for new transactions` : 'Default cleared'); }} /> Default account for new transactions (this device)</label>
      <div class="row" style="flex-wrap:wrap">
        <button disabled={idx <= 0} onClick={() => move(-1)}>↑ Move up</button>
        <button disabled={idx < 0 || idx >= siblings.length - 1} onClick={() => move(1)}>↓ Move down</button>
        <button onClick={onImport}>Import CSV</button>
      </div>
      {acct.closed
        ? <button onClick={async () => { await put('accounts', { ...strip(acct), closed: 0 }); ui.toast('Reopened'); onDone(); }}>Reopen account</button>
        : <button class="ghost" onClick={async () => {
            if (acct.balance !== 0) { await tell(`Balance must be $0.00 to close (it's ${fmt(acct.balance)}). Transfer it out first.`, { title: "Can't close yet" }); return; }
            await put('accounts', { ...strip(acct), closed: 1 }); ui.toast(`Closed ${acct.name}`, { undo: () => put('accounts', { ...strip(acct), closed: 0 }) }); nav('#/accounts');
          }}>Close account (keeps history)</button>}
      <button class="ghost" onClick={onDone}>Done</button>
    </div>
  );
}

function CoverageCard({ acct, data, onPay }) {
  const c = cardCoverage(acct, data, ym());
  const payoff = data.categories.find(x => x.id === data.prefs?.payoff_category_id && !x.deleted);
  if (c.debt === 0) return null;
  return (
    <div class="card">
      <div class="row between covhead">
        <div class="col"><span class="eyebrow">Ready to pay <Help k="readytopay" /></span><b class="money pos" style="font-size:20px">{fmt(c.ready)}</b></div>
        <div class="col" style="text-align:right"><span class="eyebrow">Of balance</span><span class="money" style="font-weight:600">{fmt(c.debt)}</span></div>
        {canChangeAll() && <button class="primary" disabled={c.ready === 0} onClick={() => onPay(c.ready)}>Pay <span class="money">{fmt(c.ready)}</span></button>}
      </div>
      <div class="bar"><i style={`width:${Math.round(c.ready / c.debt * 100)}%`} /></div>
      {c.ready > 0 && <ReadySources acct={acct} data={data} c={c} payoff={payoff} />}
      {c.uncovered > 0 ? (
        <div class="head">
          <b class="neg"><span class="money">{fmt(c.uncovered)}</span> not covered by the budget.</b>{' '}
          {c.overspent > 0 && <><span class="money">{fmt(c.overspent)}</span> is in overspent categories — cover them on the Budget tab. </>}
          {payoffDebtLines(c, payoff?.name).map(l => <><span class="money">{fmt(l.amount)}</span>{l.text}</>)}
          {c.uncategorized > 0 && (payoff
            ? <><span class="money">{fmt(c.uncategorized)}</span> is uncategorized (often the starting balance). <button class="link" onClick={async () => {
                beginBatch(`Starting debt → ${payoff.name}`);
                try { for (const t of data.txs.filter(t => t.account_id === acct.id && !t.transfer_id && !t.category_id && t.amount < 0)) await put('transactions', { ...t, category_id: payoff.id }); } finally { endBatch(); }
              }}>Put it in {payoff.name}</button></>
            : <><span class="money">{fmt(c.uncategorized)}</span> is uncategorized (often the starting balance): give it a category like "Card payoff", then assign money to it. <a href="#/more/rules" class="link">Set up a payoff category</a> to roll card overspending there too.</>)}
        </div>
      ) : <div class="head">Every dollar on this card already came out of a category. Paying it won't touch the budget.</div>}
    </div>
  );
}

/**
 * Where a card's Ready to pay comes from: money assigned to the payoff category (by debt plan order or
 * your own), this month's purchases on the card that their categories covered, and the rest
 * (earlier purchases, already paid for out of their categories).
 * After a take-back that isn't refilled, on a card that gave some of it up (the card's coverage has
 * `back`): the take-back is one amount for all cards, and coverageAll takes it off the oldest purchases
 * that still have money set aside, so what's left on this card is the money of its newest purchases, whenever they were
 * made and whatever their categories (the rows below go by this month's spending, which isn't that). It's
 * then one row with no category named. A card that gave none up keeps its rows: all its money is there.
 */
function ReadySources({ acct, data, c, payoff }) {
  const month = ym();
  const v = monthView(data, month);
  const avail = {}, names = {};
  for (const g of v.groups) for (const r of g.rows) { avail[r.id] = r.available; names[r.id] = r.name; }
  const spent = {};
  for (const t of data.txs) if (t.account_id === acct.id && t.category_id && t.category_id !== payoff?.id && !t.transfer_id && t.date.slice(0, 7) === month) spent[t.category_id] = (spent[t.category_id] || 0) - t.amount;
  let left = c.ready;
  const rows = [];
  const add = (label, amt, sub) => { const a = Math.min(left, amt); if (a > 0) { rows.push({ label, amt: a, sub }); left -= a; } };
  if (c.fromPayoff > 0) add(payoff?.name || 'Payoff category', c.fromPayoff, data.prefs?.roll_fund_by_plan === '0' ? 'in your card order' : 'in debt plan order');
  const tookBack = c.back > 0;
  // Less the part of this month's purchases on this card its category couldn't pay for (its overspending
  // that's on this card and from this month, by the category's ledger: see overspendLedger).
  const short = id => (avail[id] ?? 0) >= 0 ? 0 : overspendLedger(data, month, id, avail[id]).pieces.filter(p => p.card && p.acct === acct.id && p.month === month).reduce((t, p) => t + p.amount, 0);
  if (!tookBack) Object.entries(spent).filter(([, a]) => a > 0)
    .map(([id, a]) => [id, a - Math.min(a, short(id))])
    .sort((x, y) => y[1] - x[1])
    .forEach(([id, a]) => add(names[id] || 'A category', a, `this month's purchases`));
  if (left > 0) rows.push(tookBack ? { label: "What's left after the take-back", amt: left } : { label: 'Earlier purchases', amt: left, sub: 'already paid for out of their categories' });
  return (
    <div class="readysrc">
      <span class="eyebrow">Where the <span class="money">{fmt(c.ready)}</span> comes from</span>
      {rows.map(r => <div class="row between amtrow" key={r.label}><span>{r.label}{r.sub && <> <span class="head">· {r.sub}</span></>}</span><b class="money rowamt">{fmt(r.amt)}</b></div>)}
    </div>
  );
}

function Reconcile({ account, txs, onDone }) {
  const [stmt, setStmt] = useState('');
  const typed = stmt === '' ? null : readMoney(stmt);   // null until it's an amount (not just "-" or ".")
  const target = typed === null ? null : typed * (isLiability(account.type) && typed > 0 ? -1 : 1);
  const diff = target === null ? null : target - account.cleared_balance;
  // One write at a time: a double tap on Finish or "Add … adjustment" mustn't write twice. The ref
  // stops a second tap at once; `busy` greys the buttons. The adjustment stays greyed until the
  // cleared balance it was made against has moved (the screen catches up a moment after the write).
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [adjustedAt, setAdjustedAt] = useState(null);
  const once = fn => async () => {
    if (lock.current) return;
    lock.current = true; setBusy(true);
    try { await fn(); } finally { lock.current = false; setBusy(false); }
  };
  const finish = once(async () => {
    for (const t of txs) if (t.cleared === 1) await put('transactions', { ...t, cleared: 2 });
    const { balance, cleared_balance, tips_pending, ...row } = account;
    await put('accounts', { ...row, reconciled_balance: target, reconciled_at: Date.now() });
    onDone();
  });
  const adjust = once(async () => {
    setAdjustedAt(account.cleared_balance);
    try { await put('transactions', reconcileAdjustment(account, txs, diff, today())); } catch (e) { setAdjustedAt(null); throw e; }
  });
  useEffect(() => { if (adjustedAt !== null && account.cleared_balance !== adjustedAt) setAdjustedAt(null); }, [account.cleared_balance]);
  const adjusting = busy || adjustedAt === account.cleared_balance;
  return (
    <div class="card form">
      <b>Reconcile {account.name}</b>
      <label><span>Balance on your bank's site right now</span><span class="mbox"><input class="num money" inputMode="decimal" value={stmt} onInput={e => setStmt(e.target.value)} placeholder="0.00" autoFocus /></span></label>
      <div class="head">Cleared in app: <b class="money">{fmt(account.cleared_balance)}</b></div>
      {account.tips_pending > 0 && <div class="head">💵 <span class="money">{fmt(account.tips_pending)}</span> in tips hasn't posted at your bank yet. Those purchases stay uncleared: tap the circle on each once your bank shows the full amount.</div>}
      {diff !== null && (diff === 0
        ? <div class="pos">Matches. Finishing locks all cleared transactions.</div>
        : <div class="neg">Off by <span class="money">{fmt(diff)}</span>. Tap the circles below to clear/unclear until it matches, or add an adjustment.</div>)}
      <div class="row" style="flex-wrap:wrap">
        <button class="primary" disabled={diff !== 0 || busy} onClick={finish}>Finish</button>
        {diff !== null && diff !== 0 && <button disabled={adjusting} onClick={adjust}>Add <span class="money">{fmt(diff)}</span> adjustment</button>}
        <button class="ghost" onClick={onDone}>Cancel</button>
      </div>
    </div>
  );
}
