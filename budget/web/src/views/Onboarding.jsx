// The first run (onboarding.js decides who sees it): welcome → "On this phone" (tour → setup offer →
// the setup wizard → ready) or "With my own server" (pair → away from home → which budget → connected).
// Browser: the tour, then the setup offer. Settings › About › Take the tour: the tour only.
//
// Each screen a tap opens is one history entry ({ob: depth}), so Android's Back (and the ‹ button) goes
// back one screen; Back on the welcome leaves the app. Leaving walks back over those entries first, so
// Back on the Budget screen afterwards works as always. Server steps share ServerCard's helpers (connect.js).
import { useEffect, useRef, useState } from 'preact/hooks';
import { nav, useUI } from '../main.jsx';
import { ask, tell } from '../dialog.js';
import { reloadApp } from '../store.js';
import { isNative, isLocal, budgetId, hasPairing, hasServerBudgets, listBudgets, createServerBudget, setPendingAction, movePairWarning, otherServersNotice, hideUpdateBanner, captureAccess, openCaptureSettings, requestNotifications } from '../platform.js';
import { serverSettings, saveServerSettings, testServer, signInWith, reachable, statusText, statusDot, validPair, pairWithCode, loadServerBudgets, takeServerBudget } from '../connect.js';
import { importBackupFile } from '../importjson.js';
import { obStage, setStage, endOnboarding, markOnboarded, tourCards, afterTour, pairErrorKind, shortAddress, sentence, setupSummary, awayStep, addressOutcome, awaySignedIn, settleOnboarding, onboarded, obUndo, noteUndo, undoNow, keepAway, connectedEntry, tokenSecret, droppedPairing, pairFailKind, appPairs } from '../onboarding.js';

const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const depth = () => (history.state && typeof history.state.ob === 'number' ? history.state.ob : 0);
/** The last screens: reaching one finishes onboarding (settleOnboarding); Back from one goes into the app. */
const isLast = st => st === 'ready' || st === 'connected';
// The server steps that come after a home address works (connected by address or paired).
const PAST_HOME = ['away', 'awaySignIn', 'awayOk', 'awayLater', 'choose', 'emptyServer'];
// "Sign in for away" and its signed-in answer: leaving both without Next (Back), or for "That's fine"
// (Skip for now, "No, just at home", "Not sure"), puts back what it saved.
const AWAY_STEPS = ['awaySignIn', 'awayOk', 'choose', 'emptyServer'];
const niceDate = d => { try { return new Date(d + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' }); } catch { return d; } };

/** How much the phone's font size enlarges text (Android's text zoom): 1 normally, 2 at the largest. */
function textZoom() {
  try {
    const s = document.createElement('span');
    s.style.cssText = 'position:absolute;visibility:hidden;font-size:100px;line-height:1';
    s.textContent = 'x';
    document.body.appendChild(s);
    const z = parseFloat(getComputedStyle(s).fontSize) / 100;
    s.remove();
    return z > 0 ? z : 1;
  } catch { return 1; }
}

// ---- pieces ------------------------------------------------------------------------------------------
function Top({ eyebrow, title, onBack, skip, onSkip, step, of }) {
  return (
    <header class="hdr">
      <div class="obtop">
        {onBack && <button class="round" aria-label="Back" onClick={onBack}>‹</button>}
        <div class="col"><span class="eyebrow">{eyebrow}</span><span class="title">{title}</span></div>
        {skip && <button class="skip" onClick={onSkip}>{skip}</button>}
      </div>
      {step ? <div class="obprog" aria-hidden="true">{Array.from({ length: of }, (_, i) => <i class={i < step ? 'on' : ''} />)}</div> : null}
    </header>
  );
}
const Page = ({ top, children, foot, big, cls }) => (
  <div class={'ob' + (big ? ' big' : '') + (cls ? ' ' + cls : '')}>
    {top}
    <main class="body">{children}</main>
    {foot && <footer class="obfoot">{foot}</footer>}
  </div>
);
const Spin = ({ label }) => <span class="busyrow"><span class="spin" aria-hidden="true" />{label}</span>;
const ErrBox = ({ title, children }) => <div class="errbox" role="alert"><span class="i" aria-hidden="true">!</span><div><b>{title}</b>{children}</div></div>;
const OkBox = ({ title, children }) => <div class="okbox" role="status"><span class="i" aria-hidden="true">✓</span><div><b>{title}</b>{children}</div></div>;
/** A summary row's status: a word or two (Settings' full text can be a long network error). */
const shortStatus = r => (r.status === 200 ? 'OK' : r.needsLogin ? 'Needs sign-in' : r.status === 401 || r.status === 403 ? 'Refused' : r.status ? `Error ${r.status}` : 'Not reachable now');
const StatusRow = ({ k, name, addr, extra, r }) => (
  <div class="r"><span class="k" aria-hidden="true">{k}</span><div class="v"><b>{name}</b><span class="s">{[shortAddress(addr), extra].filter(Boolean).join(' · ')}</span></div>
    {r && <span class="row st"><span class={'dot ' + statusDot(r)} />{shortStatus(r)}</span>}</div>
);

// ---- tour illustrations (the app's own classes, fictional data; decorative) --------------------------
const Tabs = ({ on }) => (
  <nav class="tabs">{['Budget', 'Accounts', 'Reports'].map(t => <a class={t === on ? 'on' : ''}>{t}</a>)}<span style="flex:1" /><span class="status"><span class={'dot ' + (isNative ? 'grey' : 'green')} /> {isNative ? 'On device' : 'Synced'}</span></nav>
);
const CatRow = ({ ic, name, assigned, avail, pct }) => (
  <div class="cat"><div class="row between"><span style="font-weight:600">{ic} {name}</span><span class="cover">{avail}</span></div>
    <div class="bar"><i style={`width:${pct}%`} /></div><span class="head">Assigned {assigned}</span></div>
);
function Donut() {
  const parts = [[62, 'var(--pos)'], [18, '#3182ce'], [8, '#d69e2e'], [12, '#a0aec0']];
  let a = 0; const R = 54, C = 2 * Math.PI * R;
  return (
    <svg viewBox="0 0 140 140" width="150" height="150">
      {parts.map(([p, c]) => { const el = <circle r={R} cx="70" cy="70" fill="none" stroke={c} stroke-width="22" stroke-dasharray={`${(p / 100) * C - 2} ${C}`} stroke-dashoffset={-(a / 100) * C} transform="rotate(-90 70 70)" />; a += p; return el; })}
      <text x="70" y="64" text-anchor="middle" font-size="11" fill="var(--muted)">Spent</text>
      <text x="70" y="82" text-anchor="middle" font-size="16" font-weight="700" fill="var(--ink)">$2,412</text>
    </svg>
  );
}
const ILL = {
  budget: () => (
    <div class="ill" aria-hidden="true"><div class="in">
      <header class="hdr" style="padding-top:16px">
        <div class="col"><span class="eyebrow">Ready to assign</span><span class="rta ok">$1,240.00</span></div>
        <Tabs on="Budget" />
      </header>
      <div class="body"><div class="card">
        <CatRow ic="🏠" name="Rent" assigned="$1,500.00" avail="$1,500.00" pct={100} />
        <CatRow ic="🛒" name="Groceries" assigned="$450.00" avail="$212.40" pct={47} />
        <CatRow ic="🍽️" name="Dining out" assigned="$80.00" avail="$36.15" pct={45} />
      </div></div>
    </div>
    <div class="ring" style="left:8px;top:6px;width:172px;height:64px" />
    <div class="callout light" style="right:12px;top:14px;max-width:168px">Give every dollar a job, until this is $0</div>
    </div>
  ),
  quick: () => (
    <div class="ill nofade" aria-hidden="true"><div class="in quickin">
      <div class="obplus">+</div>
      <div class="sheet">
        <div class="handle" />
        <div class="seg"><button tabIndex={-1} class="on">Spent</button><button tabIndex={-1}>Received</button><button tabIndex={-1}>Transfer</button></div>
        <div class="amt">−$12<span class="cents">.40</span></div>
        <div class="field"><span class="lbl">Payee</span><span style="font-weight:500">Corner Market</span></div>
        <div class="chips"><span class="chip on">🛒 Groceries</span><span class="chip">🍽️ Dining out</span><span class="chip">⛽ Gas</span></div>
        <div class="field"><span class="lbl">Account</span><span style="font-weight:600">Maple Bank Chequing</span></div>
        <span class="obsave">Save</span>
      </div>
    </div>
    <div class="callout" style="right:82px;top:24px">Tap + on any screen</div>
    </div>
  ),
  accounts: () => (
    <div class="ill" aria-hidden="true"><div class="in">
      <header class="hdr" style="padding-top:16px">
        <div class="col"><span class="eyebrow">Net worth</span><span class="rta" style="font-size:30px">$8,082.10</span></div>
        <Tabs on="Accounts" />
      </header>
      <div class="body">
        <div class="card"><div class="row between"><span class="eyebrow">Cash</span><span class="head money">$8,310.55</span></div>
          <div class="miniacct"><div class="col"><span style="font-weight:500">Maple Bank Chequing</span><span class="head">Checking · reconciled Nov 2</span></div><b class="money">$2,410.55</b></div>
          <div class="miniacct"><div class="col"><span style="font-weight:500">Rainy Day Savings</span><span class="head">Savings</span></div><b class="money">$5,900.00</b></div>
        </div>
        <div class="card"><div class="row between"><span class="eyebrow">Credit cards</span><span class="head money">−$228.45</span></div>
          <div class="miniacct"><div class="col"><span style="font-weight:500">Rewards Visa</span><span class="head">Credit card</span></div><b class="money neg">−$228.45</b></div>
        </div>
      </div>
    </div></div>
  ),
  reports: () => (
    <div class="ill" aria-hidden="true"><div class="in">
      <div class="body"><div class="card"><span class="eyebrow">Where it went · this month</span>
        <div style="display:flex;justify-content:center"><Donut /></div>
        <div class="oblegend"><i style="background:var(--pos)" />🏠 Rent<span style="flex:1" /><span class="head">62%</span><b class="money">$1,500.00</b></div>
        <div class="oblegend"><i style="background:#3182ce" />🛒 Groceries<span style="flex:1" /><span class="head">18%</span><b class="money">$436.20</b></div>
        <div class="oblegend"><i style="background:#d69e2e" />🍽️ Dining out<span style="flex:1" /><span class="head">8%</span><b class="money">$190.75</b></div>
      </div></div>
    </div></div>
  ),
  tap: () => (
    <div class="ill nofade" aria-hidden="true"><div class="in tapin">
      <div class="notif"><span class="ap">💳</span><div class="col" style="flex:1"><span class="head">Wallet · now</span><b>$6.45 at Corner Café</b><span class="head">Rewards Visa ••4242</span></div></div>
      <div class="obarrow">↓</div>
      <div class="banner" style="margin:0"><b>Log tap-to-pay purchase</b><span class="head">$6.45 at Corner Café · Rewards Visa ••4242</span></div>
      <div class="card" style="gap:6px">
        <span class="head">Quick add, filled in for you</span>
        <div class="row between"><b>Corner Café</b><b class="money">−$6.45</b></div>
        <div class="row"><span class="chip on">🍽️ Dining out</span><span class="head">Rewards Visa</span></div>
      </div>
    </div></div>
  ),
};
const CARD = {
  budget: { title: 'Your budget', h: 'Give every dollar a job', p: <>Money that comes in lands in <b>Ready to assign</b>. Move it into categories like Rent and Groceries until it reaches $0. Then each category shows what's left to spend.</> },
  quick: { title: 'Quick add', h: 'Add a purchase in seconds', p: <>Tap the green <b>+</b> on any screen. Type the amount, pick a category, and tap <b>Save</b>. The category's balance updates right away.</> },
  accounts: { title: 'Accounts', h: 'Your accounts, in one place', p: <>Add your checking, savings, cards and loans. Now and then, compare a balance with your bank and tap <b>Reconcile</b> so they match.</> },
  reports: { title: 'Reports', h: 'See where your money went', p: <><b>Reports</b> shows your spending by category and your net worth over time. Save any month as a PDF.</> },
  tap: { title: 'Tap-to-pay', h: 'Paid by tapping your phone?', p: <>Once Budget can spot Google Wallet purchases and fill in Quick add for you. Only those notifications are read, and only on this phone.</> },
};

/** The tap-to-pay card's switch: Android's notification access (as Settings › Notifications › Turn on). */
function TapSwitch({ st, reload }) {
  const ui = useUI();
  if (!st) return null;
  if (st.listener) return (
    <>
      <div class="okbox" role="status"><span class="i" aria-hidden="true">✓</span><div><b>Tap-to-pay is on</b></div></div>
      {!st.notify && <button class="obbtn" onClick={async () => { const r = await requestNotifications().catch(() => null); if (r && !r.granted) ui.toast('Allow notifications for Budget in Android settings', { plain: true }); reload(); }}>Allow purchase prompts</button>}
    </>
  );
  return <button class="obbtn" onClick={() => openCaptureSettings().catch(() => {})}>Turn on tap-to-pay</button>;
}

// ---- the flow ----------------------------------------------------------------------------------------
export function Onboarding({ data }) {
  const ui = useUI();
  const start = obStage() || { step: 'welcome' };
  const [stack, setStack] = useState(() => [start]);
  const stackRef = useRef(stack); stackRef.current = stack;
  const cur = stack[stack.length - 1];
  const [zoom] = useState(textZoom);
  const big = zoom >= 1.3;

  // Back: one screen (history entry) at a time. leaving: walking back over them before going on.
  const leaving = useRef(null);   // { then, to }: run `then` once Back reaches depth `to`
  const pendingEntry = useRef(false);   // goLater: the top step has no history entry yet
  // The replayed tour sits on an entry of its own ({ob: 0}, replayTour): below it is Settings.
  const based = () => !!obStage()?.based;
  const outside = () => !(history.state && typeof history.state.ob === 'number');
  useEffect(() => {
    const pop = () => {
      const d = depth();
      if (leaving.current) { if (based() ? outside() : d === leaving.current.to) { const f = leaving.current.then; leaving.current = null; f(); } return; }
      if (based() && outside()) { endOnboarding(); return; }   // Back from its first card
      // Back on "Your budget is ready" / "You're connected": into the app (Budget), not the setup steps.
      const s = stackRef.current;
      if (s.length === 1 && isLast(s[0].step) && !pendingEntry.current) { endOnboarding(); if (location.hash !== '#/budget') location.replace('#/budget'); return; }
      // A step shown before its entry exists (goLater) stays: this pop is a dialog closing, not Back past it.
      const keep = d + 1 + (pendingEntry.current ? 1 : 0);
      setStack(s => (s.length > keep ? s.slice(0, keep) : s));
    };
    addEventListener('popstate', pop);
    return () => removeEventListener('popstate', pop);
  }, []);
  useEffect(() => { requestAnimationFrame(() => { scrollTo(0, 0); document.body.scrollTop = 0; document.documentElement.scrollTop = 0; const t = document.querySelector('.ob .obtourtx'); if (t) t.scrollTop = 0; }); }, [stack.length, cur.step, cur.i]);
  // A last screen on view: done, so a restart opens the app (not while the page reloads into it: connect()).
  useEffect(() => { if (isLast(start.step) && !window.__appReloading) settleOnboarding(); }, []);
  /** A screen opened by a tap: its own history entry. */
  const go = next => { history.pushState({ ob: stackRef.current.length }, '', location.hash); setStack(s => [...s, next]); };
  /**
   * Shown now, its history entry added at the next tap (commitEntry): a pairing link opens the pairing
   * step without a tap, and Android's WebView skips entries added without one, so Back would leave the app.
   */
  const goLater = next => { pendingEntry.current = true; setStack(s => [...s, next]); };
  const commitEntry = () => { if (!pendingEntry.current) return; pendingEntry.current = false; history.pushState({ ob: stackRef.current.length - 1 }, '', location.hash); };
  /** In place (after a wait, no tap of its own): Back skips it. */
  const replace = next => setStack(s => [...s.slice(0, -1), next]);
  /**
   * The screens as they are now, taken before a wait (a sign-in, a check, pairing): `still(at)` after it
   * says the user hasn't left (Back) or moved on meanwhile. If they have, the answer is dropped: no screen
   * of its own over the one they went to, and nothing marked for one they've left.
   */
  const here = () => stackRef.current;
  const still = at => stackRef.current === at;
  const back = () => { if (depth() > 0 || based()) history.back(); else if (cur.mode === 'replay' || cur.mode === 'server') leave(); };
  /** Out of the first run: back over its entries, then `then` (default: done, Budget). */
  const unwind = (then, to = 0) => { const n = depth() - to + (based() && !outside() ? 1 : 0); if (n <= 0) return then(); leaving.current = { then, to }; history.go(-n); };
  const leave = (target = '#/budget') => unwind(() => {
    const from = obStage()?.from;
    endOnboarding();
    if (cur.mode === 'replay' && from) { if (location.hash !== from) nav(from); return; }
    if (target && location.hash !== target) nav(target);
  });
  const toSetup = mode => unwind(() => { markOnboarded(); setStage({ step: 'awaitSetup', mode }); nav('#/setup'); });

  // Tap-to-pay: the card only where the app can capture (captures.status), re-read when coming back from Android's settings.
  const [tap, setTap] = useState(isNative ? null : { supported: false });
  const loadTap = () => captureAccess().then(setTap).catch(() => setTap({ supported: false }));
  useEffect(() => {
    if (!isNative) return;
    loadTap();
    const f = () => { if (!document.hidden) loadTap(); };
    document.addEventListener('visibilitychange', f);
    return () => document.removeEventListener('visibilitychange', f);
  }, []);
  const cards = tourCards(isNative && tap?.supported);

  // ---- server state, shared by the connect steps ----
  const [cfg, setCfg] = useState(null);
  const loadCfg = () => (isNative ? serverSettings().then(c => { setCfg(c); return c; }).catch(() => null) : Promise.resolve(null));
  // What was saved before onboarding typed anything (kept with the stage, onboarding.js obUndo): giving
  // up or skipping puts that back. Taken once: after a restart the one from before it still counts.
  useEffect(() => { loadCfg().then(c => { if (isNative && !onboarded() && !obUndo()?.start) noteUndo({ start: c || {} }); }); }, []);
  const [pf, setPf] = useState({ url: '', code: '' });
  const [pairErr, setPairErr] = useState(null);   // { kind, message, url }
  const [busy, setBusy] = useState('');
  const [via, setVia] = useState('pair');           // how this phone found its server: 'pair' | 'address'
  const [form, setForm] = useState({ home: '', away: '' });
  const [test, setTest] = useState(null);
  const [addrErr, setAddrErr] = useState(null);
  const [away, setAway] = useState({ url: '', before: '', err: false, more: false, id: '', secret: '', email: '' });
  const [sb, setSb] = useState(undefined);         // server budgets: undefined loading, null failed
  const [pick, setPick] = useState(null);
  const [connErr, setConnErr] = useState('');

  /** server.set with what's saved, changed by `patch` (server.set rewrites the addresses and token id every time). */
  const saveCfg = async patch => {
    const c = (await serverSettings().catch(() => null)) || {};
    const s = { home: c.home || '', away: c.away || '', cfClientId: c.cfClientId || '', ...patch };
    if (hasServerBudgets() && isLocal()) s.serverBudget = '';   // connecting: no old pin (forgetOldPin)
    const r = await saveServerSettings(s);
    await loadCfg();
    return r;
  };

  // After the home address works: the away question, or straight to signing in when an away address is known.
  // true: on to that screen; false: Back meanwhile, so no screen of its own (the answer is dropped).
  const afterHome = async (paired, r = {}, at = here()) => {
    const c = (await loadCfg()) || {};
    if (!still(at)) return false;
    const a = r.away || c.away || '';
    noteUndo({ awayBefore: a });
    setAway(w => ({ ...w, url: a, before: a, err: false, email: '' }));
    const t = a ? await testServer().catch(() => null) : null;
    if (!still(at)) return false;
    if (t) setTest(t);
    replace({ step: awayStep(a, t), paired });
    return true;
  };

  // ---- 03a pairing ----
  // A pairing still out: `pairOut` is the one whose "Pairing with …" `busy` shows, with the screens it
  // started from. Back (the screens change) frees the screen at once; its late answer is dropped (still())
  // and doesn't clear a newer wait's busy. Pairing again doesn't wait for a dropped one still out: the app
  // cancels it (a newer server.pair replaces it and it never saves; an older app finishes it first, then
  // saves the newer one over it). `pairs` (onboarding.js pairTracker) keeps the attempts: a replaced one that
  // paired all the same leaves its put-back to the newest while that's out (droppedPairAction), so it can't
  // undo the newer pairing. A put-back already under way goes first (it's quick). Codes of tries dropped
  // while out may be used up: a "code isn't valid" for one says so (pairFailKind 'used').
  const pairOut = useRef(null);
  // The tracker is the app's one (appPairs): a pairing left out by an earlier showing of this screen or by
  // Settings is replaced too. Each attempt puts back through its own screen's put-back.
  const pairs = useRef(appPairs), putBackRef = useRef(null);
  useEffect(() => { const p = pairOut.current; if (p && !still(p.at)) { pairOut.current = null; setBusy(''); } }, [stack]);
  const doPair = async (url, code, linkAway, fromLink, k) => {
    if (!validPair(url, code)) return ui.toast("Enter the server address and the 6-digit code from Pair a phone (Settings › Sync & server in your server's browser page)");
    if (fromLink) {
      const c = cfg || (await loadCfg()) || {};
      const move = movePairWarning({ linked: !isLocal(), home: c.home, away: c.away }, url, linkAway);
      const yes = await ask(move || `Connect this phone to your server at ${url}?`, { title: 'Pair with your server', ok: 'Connect', ...(move ? { safe: true, danger: true } : {}) });
      // Answered with a tap: now the step gets its Back entry, once the dialog has taken its own away.
      if (pendingEntry.current) { await new Promise(r => setTimeout(r, 350)); commitEntry(); }
      if (!yes) return;
    }
    setPairErr(null); setPf({ url, code }); setBusy(`Pairing with ${shortAddress(url).replace(/:\d+$/, '')}…`);
    const P = pairs.current, at = here();
    // One dropped by Back still out is replaced: its answer (if any) never counts, and it may have used its code.
    const mine = P.begin(code, { at, putBack: start => putBackRef.current(start) });
    pairOut.current = mine;
    const free = () => { if (pairOut.current === mine) { pairOut.current = null; setBusy(''); } };
    await undoQ.current.catch(() => {});   // a put-back already under way (a dropped pairing's) first, never after this pairing
    if (!still(at)) { await P.settle(mine, 'failed'); return free(); }   // nothing asked of the app: nothing saved
    // Out until its answer is taken: a restart meanwhile puts back what it saved (onboarding.js pairing).
    const start = obUndo()?.start;
    noteUndo({ pairing: true });
    let r;
    try { r = await pairWithCode(url, code, linkAway, k); }
    catch (e) {
      free();
      if (mine.replaced) return void await P.settle(mine, 'failed');   // cancelled by the newer one: nothing saved, nothing to show
      dispatchEvent(new Event('budget:uiinfo'));
      const message = e.message || "Couldn't pair with your server.";
      if (still(at)) setPairErr({ kind: pairFailKind(message, code, P.dropped), message, url });
      if (!await P.settle(mine, 'failed') && P.isNewest(mine)) noteUndo({ pairing: false });
      return;
    }
    hideUpdateBanner(null); dispatchEvent(new Event('budget:uiinfo'));
    if (mine.replaced) { await P.drop(mine, start); return free(); }   // paired before the newer one began (older app)
    const other = otherServersNotice(r, url);
    if (other) await tell(other, { title: 'Screens from this server' }).catch(() => {});
    if (still(at)) setPf({ url: '', code: '' });
    let took = false;
    if (still(at) && P.isNewest(mine)) { setVia('pair'); took = await afterHome(true, r, at); }
    if (took) { await P.settle(mine, 'took'); noteUndo({ pairing: false }); }
    else await P.drop(mine, start);
    free();
  };
  /**
   * Back while pairing (or its check) was out: the answer is dropped, but the native side paired all the
   * same (home and away saved). They go again (droppedPairing), so "On this phone" (or a restart) doesn't
   * keep a server link the user never saw; the device key stays (server.set can't remove it).
   */
  const putBackPairing = start => queued(async () => {
    const pastHome = !onboarded() && stackRef.current.some(s => s.step === 'address' || PAST_HOME.includes(s.step));
    const d = droppedPairing(start, (await serverSettings().catch(() => null)) || {}, { local: isLocal(), pastHome });
    if (d.patch) await saveCfg(d.patch).catch(() => {});
    if (obUndo()) noteUndo(d.mark ? { addr: true, pairing: false } : { pairing: false });   // none once the stage moved on (the setup wizard)
  });
  putBackRef.current = putBackPairing;
  // A pairing link (QR scanned with the camera app) while the first run is open: main.jsx hands it here.
  useEffect(() => {
    const take = () => {
      const p = window.__pendingPair; if (!p) return; window.__pendingPair = null;
      const s = stackRef.current[stackRef.current.length - 1];
      if (s.step !== 'pair') goLater({ step: 'pair' });
      setPf({ url: p.u || '', code: p.c || '' });
      doPair(p.u, p.c, p.a, true, p.k);
    };
    take(); addEventListener('budget:obpair', take);
    return () => removeEventListener('budget:obpair', take);
  }, []);

  // ---- 03d by address ----
  const runTest = async () => {
    setBusy('Testing…'); setTest(null); setAddrErr(null);
    const at = here();
    try { await queued(() => { noteUndo({ addr: true }); return saveCfg({ home: form.home, away: form.away }); }); const t = await testServer(); if (still(at)) setTest(t); } catch (e) { if (still(at)) ui.toast(e.message); }
    setBusy('');
  };
  const connectAddress = async () => {
    setBusy('Connecting…'); setAddrErr(null);
    const at = here();
    try {
      await queued(() => { noteUndo({ addr: true }); return saveCfg({ home: form.home, away: form.away }); });
      const t = await testServer();
      const a = (await loadCfg())?.away || '';
      setBusy('');
      if (!still(at)) return;   // Back meanwhile: the put-back already ran; no screen over the one they went to
      setTest(t);
      const next = addressOutcome(a, t);
      if (next === 'reach' || next === 'refused') return setAddrErr(next);
      setVia('address');
      noteUndo({ awayBefore: a });
      setAway(w => ({ ...w, url: a, before: a, err: false, email: '' }));
      go({ step: next });
    } catch (e) { setBusy(''); if (still(at)) ui.toast(e.message); }
  };
  /**
   * Left a server step without finishing it (undoNow): what it saved goes again, what was saved before
   * onboarding stays. One at a time, so a save never carries forward what another is putting back.
   * leaving: { addr } out past "Set up by address" (and with it the away step), { away } out of "Sign in for away".
   */
  const undoQ = useRef(Promise.resolve());
  /** A save a step makes (and marks first), in turn with the put-backs: one never reads past the other. */
  const queued = fn => { const p = undoQ.current.then(fn); undoQ.current = p.catch(() => {}); return p; };
  // The service token that signed in for away (Save token): putting it back after a later token fails
  // needs its secret, which server.get can't read back. This page only: after a restart, only its Client ID.
  const goodToken = useRef(null);
  // No secret for the Client ID going back (a restart, or another ID): the token is cleared (tokenSecret).
  const withSecret = p => tokenSecret(p, goodToken.current);
  const undoSaved = leaving => {
    const u = obUndo();
    if (!isNative || !u || !(u.addr || u.away || u.token || u.pairing)) return undoQ.current;
    return (undoQ.current = undoQ.current.then(async () => {
      const r = undoNow((await serverSettings().catch(() => null)) || {}, leaving);
      if (!r) return;
      if (r.patch) await saveCfg(withSecret(r.patch)).catch(() => {});
      noteUndo(r.clear);
    }));
  };
  const forgetAddress = () => undoSaved({ addr: true });
  // Back past them (and, on the first screen after a restart, anything a force-stop left saved).
  useEffect(() => {
    const top = stack[stack.length - 1].step;
    const addr = !stack.some(s => s.step === 'address' || PAST_HOME.includes(s.step));
    undoSaved({ addr, away: addr || top === 'awayLater' || !stack.some(s => AWAY_STEPS.includes(s.step)) });
  }, [stack]);

  // ---- 04b signing in for away ----
  const signInAway = async how => {
    if (!away.url.trim()) return ui.toast('Enter your away address first');
    setAway(w => ({ ...w, err: false }));
    setBusy(how === 'browser' ? 'Finish signing in in your browser, then come back here…' : 'Signing in…');
    const at = here(), url = away.url.trim();
    try {
      await queued(() => { noteUndo({ away: true }); return saveCfg({ away: url }); });
      if (!still(at)) return setBusy('');
      const r = await signInWith(how);
      const t = await testServer().catch(() => null);
      setBusy('');
      if (!still(at)) return;   // Back meanwhile: its put-back ran; signed in or not, this answer is for a screen that's gone
      setTest(t);
      if (awaySignedIn(t)) { keepAway(url); setAway(w => ({ ...w, email: r.email || t.away.user || '' })); return replace({ step: 'awayOk', paired: cur.paired }); }
      setAway(w => ({ ...w, err: true }));
    } catch (e) { setBusy(''); if (still(at)) setAway(w => ({ ...w, err: true })); }
  };
  const saveToken = async () => {
    if (!away.id.trim() || !away.secret) return ui.toast('Enter the Client ID and the Client secret');
    setBusy('Checking the token…');
    const at = here(), url = away.url.trim(), id = away.id.trim(), secret = away.secret;
    try {
      await queued(() => { noteUndo({ away: true, token: true }); return saveCfg({ away: url, cfClientId: id, cfClientSecret: secret }); });
      const t = await testServer().catch(() => null);
      setBusy('');
      if (!still(at)) return;   // Back meanwhile: the put-back cleared the token; a late 200 doesn't sign in
      setTest(t);
      if (awaySignedIn(t)) { keepAway(url, id); goodToken.current = { id, secret }; setAway(w => ({ ...w, email: '' })); return replace({ step: 'awayOk', paired: cur.paired }); }
      setAway(w => ({ ...w, err: true }));
    } catch (e) { setBusy(''); if (still(at)) ui.toast(e.message); }
  };
  /**
   * Skip for now: home only. An away address typed here goes again (one from pairing stays, as in
   * Settings), and so does a service token saved here (one from before onboarding stays). Back and
   * "No, just at home" do the same (undoSaved's effect above).
   */
  const skipAway = async () => {
    const at = here();
    await undoSaved({ away: true });
    await loadCfg();
    if (still(at)) go({ step: 'awayLater' });
  };

  // ---- 05 which budget ----
  useEffect(() => {
    if (cur.step !== 'choose') return;
    setSb(undefined); setConnErr('');
    const at = here();
    loadServerBudgets().then(r => {
      if (!still(at)) return;   // left "Choose a budget" before the list came
      setSb(r);
      if (!r) return;
      const main = r.list.find(b => b.id === r.main) || r.list[0];
      setPick(p => p || main?.id || 'new');
      if (r.list.length === 1 && !main.accounts && !main.transactions) replace({ step: 'emptyServer', id: main.id, name: main.name });
    });
  }, [cur.step]);
  /** Connect to server budget `id` ('new': create one first). setupAfter: then the setup wizard. */
  const connect = async (id, setupAfter) => {
    setBusy('Connecting…'); setConnErr('');
    try {
      await undoQ.current;
      let name = sb?.list?.find(b => b.id === id)?.name || cur.name || '';
      if (id === 'new') {
        name = (await listBudgets().then(r => (r.list.find(b => b.id === r.active) || {}).name).catch(() => '')) || 'My budget';
        id = (await createServerBudget(name)).id;
      }
      const { phoneReal } = await takeServerBudget(id);
      if (phoneReal) {
        // Not a new phone after all (something was added meanwhile): Settings asks what to do with it.
        setPendingAction(budgetId(), 'connect');
        return unwind(() => { endOnboarding(); location.replace('#/more/sync'); reloadApp(); });
      }
      // "You're connected" after the reload: on an entry a tap added, with Budget's below it (connectedEntry).
      const keep = setupAfter ? null : connectedEntry(depth());
      unwind(() => {
        markOnboarded();
        setStage(setupAfter ? { step: 'awaitSetup', mode: 'server', name } : { step: 'connected', name });
        if (setupAfter) history.replaceState(null, '', '#/setup');
        else if (keep) history.replaceState(keep.state, '', keep.hash);
        reloadApp();
      }, keep ? keep.to : 0);
    } catch (e) { setBusy(''); setConnErr(e.message || "Couldn't connect"); }
  };

  // ---- 06 connected: what's saved, checked now ----
  useEffect(() => {
    if (cur.step !== 'connected' || !isNative) return;
    testServer().then(setTest).catch(() => {});
  }, [cur.step]);

  // ---- Restore from a backup file (welcome) ----
  const fileRef = useRef(null);
  const [restoreMsg, setRestoreMsg] = useState('');
  const restore = async e => {
    const file = e.target.files[0];
    if (!file || !data) return;
    const r = await importBackupFile(file, data, isLocal());
    e.target.value = '';
    if (!r.ok) return setRestoreMsg(r.msg);
    leave('#/budget');
    setTimeout(() => ui.toast(r.msg, { plain: true }), 300);
  };

  // ---- screens ----
  const step = cur.step;

  if (step === 'welcome') {
    const choice = cur.choice || 'local';
    const choiceBtn = (id, t, pill, d, ic) => (
      <button class={'choice' + (choice === id ? ' on' : '')} role="radio" aria-checked={choice === id} onClick={() => replace({ ...cur, choice: id })}>
        <span class="radio" aria-hidden="true" />
        <span class="tx"><span class="t">{t}{pill && <span class="pill">{pill}</span>}</span><span class="d">{d}</span></span>
        <span class="ic" aria-hidden="true">{ic}</span>
      </button>
    );
    return (
      <Page big={big} top={
        <header class="hdr hero">
          <img src="./icon.svg" alt="" />
          <h1>Welcome to Once Budget</h1>
          <p>A budget that's yours. No account, no ads, nothing to sign up for.</p>
        </header>
      } foot={<>
        <button class="primary" onClick={() => (choice === 'server' ? go({ step: hasPairing() ? 'pair' : 'address' }) : go({ step: 'tour', mode: 'new', i: 0 }))}>Continue</button>
        <button class="ghost" onClick={() => fileRef.current?.click()}>Restore from a backup file</button>
        <input ref={fileRef} type="file" accept="application/json" hidden onChange={restore} />
      </>}>
        <h2 class="obq" id="obq">How will you use it?</h2>
        <div class="choices" role="radiogroup" aria-labelledby="obq">
          {choiceBtn('local', 'On this phone', 'RECOMMENDED', 'Every feature, fully offline. Your budget stays on this phone.', '📱')}
          {choiceBtn('server', 'With my own server', '', 'You already run the Once Budget server at home. This phone syncs with it.', '🖥️')}
        </div>
        {restoreMsg && <ErrBox title="Couldn't restore"><p>{restoreMsg}</p></ErrBox>}
        <div class="reassure"><span class="i" aria-hidden="true">💡</span><p class="obs ink">Not sure? Start on this phone. You can connect a server any time in <b>Settings › Sync &amp; server</b>, and your budget comes with you.</p></div>
      </Page>
    );
  }

  if (step === 'tour') {
    const n = cards.length, i = Math.min(cur.i || 0, n - 1), id = cards[i], c = CARD[id];
    const lead = afterTour(cur.mode) === 'setupIntro';
    const next = () => (i < n - 1 ? go({ ...cur, i: i + 1 }) : lead ? go({ step: 'setupIntro', mode: cur.mode }) : leave());
    const skip = () => (lead ? go({ step: 'setupIntro', mode: cur.mode }) : leave());
    const canBack = depth() > 0 || cur.mode === 'replay' || cur.mode === 'server';
    const Ill = ILL[id];
    return (
      <Page big={big} cls="obtour" top={<Top eyebrow={`Quick tour · ${i + 1} of ${n}`} title={c.title} onBack={canBack ? back : null} skip="Skip tour" onSkip={skip} step={i + 1} of={n} />}
        foot={<div class="obrow">{canBack && <button class="ghost" onClick={back}>Back</button>}<button class="primary" onClick={next}>{i < n - 1 || lead ? 'Next' : 'Done'}</button></div>}>
        <Ill />
        <div class="obtourtx">
          <h2 class="obh">{c.h}</h2>
          <p class="obp">{c.p}</p>
          {id === 'tap' && <>
            <TapSwitch st={tap} reload={loadTap} />
            <p class="obs">Optional. You can turn it on later in <b>Settings › Notifications</b>.</p>
          </>}
        </div>
      </Page>
    );
  }

  if (step === 'setupIntro') {
    const web = cur.mode === 'browser';
    const plan = [['Accounts', 'Where your money is today'], ['Paycheck', 'How much comes in, and when'], ['Bills', 'Rent, phone, insurance and other monthly bills'], ['Everyday', 'Rough monthly amounts for groceries, gas and fun']]
      .concat(web ? [['Phone', 'Connect the Once Budget app on your Android phone']] : []);
    return (
      <Page big={big} top={<Top eyebrow="Almost there" title="Set up your budget" onBack={back} step={cards.length} of={cards.length} />}
        foot={<><button class="primary" onClick={() => toSetup(web ? 'browser' : 'local')}>Set up my budget</button><button class="ghost" onClick={() => leave()}>Skip, I'll look around first</button></>}>
        <h2 class="obh">Let's set up your budget</h2>
        <p class="obp m">{web ? 'Five' : 'Four'} short steps, about 5 minutes. Skip any you like.</p>
        <div class="card sum setupplan">
          {plan.map(([b, s], k) => <div class="r"><span class="k">{k + 1}</span><div class="v"><b>{b}</b><span class="s">{s}</span></div></div>)}
        </div>
        <p class="obs">Prefer to look around first? The Budget screen keeps a <b>Start setup</b> card until you're done.</p>
      </Page>
    );
  }

  if (step === 'ready') {
    const rows = data ? setupSummary(data, niceDate) : [];
    return (
      <Page big={big} top={<Top eyebrow="Setup" title="All set" />} foot={<button class="primary" onClick={() => leave()}>Go to my budget</button>}>
        <div class="obdone"><div class="bigcheck" aria-hidden="true">✓</div><h2 class="obh">Your budget is ready</h2>
          <p class="obp m">Everything is saved on this phone and works offline.</p></div>
        {rows.length > 0 && <div class="card sum">{rows.map(r => <div class="r"><span class="k" aria-hidden="true">{r.k}</span><div class="v"><b>{r.b}</b>{r.s && <span class="s">{r.s}</span>}</div></div>)}</div>}
        <div class="reassure"><span class="i" aria-hidden="true">👉</span><p class="obs ink">Next: assign your <b>Ready to assign</b> money. <b>Fill to targets</b> on the Budget screen does it in one tap.</p></div>
      </Page>
    );
  }

  // ---- server path ----
  const srvTop = (n, title, onBack = back) => <Top eyebrow={`Connect · step ${n} of 3`} title={title} onBack={onBack} step={n} of={3} />;
  const phoneOnly = () => { forgetAddress(); go({ step: 'tour', mode: 'new', i: 0 }); };
  const pairFields = (bad = '') => (
    <>
      <div class={'field' + (bad === 'url' ? ' bad' : '')}><span class="lbl">Address</span>
        <input value={pf.url} onInput={e => setPf({ ...pf, url: e.target.value })} placeholder="http://192.168.1.20:8085" inputMode="url" autocapitalize="off" disabled={!!busy} aria-label="Server address" /></div>
      <div class={'field' + (bad === 'code' ? ' bad' : '')}><span class="lbl">Code</span>
        <input class="code" value={pf.code} onInput={e => setPf({ ...pf, code: e.target.value })} placeholder="123 456" inputMode="numeric" maxLength={7} disabled={!!busy} aria-label="Pairing code" /></div>
    </>
  );

  if (step === 'pair') {
    const e = pairErr;
    const retry = () => { setPairErr(null); setPf(p => ({ ...p, code: '' })); };
    const toAddress = () => { setPairErr(null); setForm(f => ({ ...f, home: f.home || e?.url || pf.url })); go({ step: 'address' }); };
    if (e) return (
      <Page big={big} top={srvTop(1, 'Pair with your server')}
        foot={<><button class="primary" onClick={retry}>Try again</button><button onClick={toAddress}>Set up by address instead</button><button class="ghost" onClick={phoneOnly}>Use this phone only for now</button></>}>
        {e.kind === 'used' ? (
          <ErrBox title="That code has been used"><p>Your earlier try with this code may have reached your server before you went back, and codes work once. Open <b>Pair a phone</b> again (<b>Settings › Sync &amp; server</b> in your server's browser page) to get a new code.</p></ErrBox>
        ) : e.kind === 'code' ? (
          <ErrBox title="That code didn't work"><p>Codes work once, for 10 minutes. Open <b>Pair a phone</b> again (<b>Settings › Sync &amp; server</b> in your server's browser page) to get a new code.</p></ErrBox>
        ) : e.kind === 'reach' ? (
          <ErrBox title="Can't reach your server"><p>This phone got no answer from {e.url}. Check that:</p>
            <ul><li>this phone is on your home Wi-Fi</li><li>your server is turned on</li><li>the address matches the one on your server's <b>Pair a phone</b> page (<b>Settings › Sync &amp; server</b>)</li></ul></ErrBox>
        ) : e.kind === 'nocode' ? (
          <ErrBox title="Your server doesn't use pairing codes"><p>{sentence(e.message)} Set it up by address instead.</p></ErrBox>
        ) : (
          <ErrBox title="Pairing didn't work"><p>{e.message}</p></ErrBox>
        )}
        {pairFields(e.kind === 'code' || e.kind === 'used' ? 'code' : e.kind === 'reach' ? 'url' : '')}
      </Page>
    );
    return (
      <Page big={big} top={srvTop(1, 'Pair with your server')}
        foot={<><button class="primary" disabled={!!busy} onClick={() => doPair(pf.url, pf.code)}>{busy ? <Spin label={busy} /> : 'Pair'}</button><button class="ghost" disabled={!!busy} onClick={phoneOnly}>Use this phone only for now</button></>}>
        <div class="card" style="gap:14px">
          <ol class="steps">
            <li><span>On a computer, open your Once Budget server in a browser and go to <b>Settings › Sync &amp; server › Pair a phone</b> (or add <b>/pair</b> to its address).</span></li>
            <li><span>Scan the QR code with this phone's camera app. Once Budget opens and carries on from here.</span></li>
          </ol>
        </div>
        <div class="or">or type the code</div>
        {pairFields()}
        <button class="link oblink" disabled={!!busy} onClick={() => { setForm(f => ({ ...f, home: f.home || pf.url })); go({ step: 'address' }); }}>Set up by address instead</button>
      </Page>
    );
  }

  if (step === 'address') {
    const anyOk = reachable(test);
    return (
      <Page big={big} top={<Top eyebrow="Connect · step 1 of 3" title="Set up by address" onBack={back} step={1} of={3} />}
        foot={<><button class="primary" disabled={!!busy || (!form.home && !form.away)} onClick={connectAddress}>{busy === 'Connecting…' ? <Spin label="Connecting…" /> : 'Connect'}</button>
          {hasPairing() ? <button class="ghost" disabled={!!busy} onClick={back}>Pair with a code instead</button> : <button class="ghost" disabled={!!busy} onClick={phoneOnly}>Use this phone only for now</button>}</>}>
        <p class="obp">For servers that don't use pairing codes. Type the addresses you use in your browser.</p>
        {addrErr === 'reach' && <ErrBox title="Can't reach your server"><p>This phone got no answer. Check that:</p><ul><li>this phone is on your home Wi-Fi</li><li>your server is turned on</li><li>the address is the one you use in your browser</li></ul></ErrBox>}
        {addrErr === 'refused' && <ErrBox title="Your server asks for a pairing code"><p>It doesn't let phones in by address alone. Open <b>Pair a phone</b> (<b>Settings › Sync &amp; server</b> in your server's browser page) and pair with the code instead.</p></ErrBox>}
        <div class="card form">
          <label>Home address <span class="head">(on your Wi-Fi)</span>
            <input value={form.home} onInput={e => setForm({ ...form, home: e.target.value })} placeholder="192.168.1.20:8085" autocapitalize="off" inputMode="url" /></label>
          <label>Away address <span class="head">(optional, from anywhere)</span>
            <input value={form.away} onInput={e => setForm({ ...form, away: e.target.value })} placeholder="https://budget.example.com" autocapitalize="off" inputMode="url" /></label>
          <button onClick={runTest} disabled={!!busy || (!form.home && !form.away)}>{busy === 'Testing…' ? 'Testing…' : 'Test'}</button>
          {test && <div class="col" style="gap:6px">
            {test.home && <div class="row between"><span>Home</span><span class="row"><span class={'dot ' + statusDot(test.home)} />{statusText(test.home)}</span></div>}
            {test.away && <div class="row between"><span>Away</span><span class="row"><span class={'dot ' + statusDot(test.away)} />{statusText(test.away)}</span></div>}
          </div>}
          {anyOk && !busy && <span class="head pos">Your server answered. Tap <b>Connect</b> to carry on.</span>}
          {!anyOk && test?.away?.needsLogin && !busy && <span class="head">Your away address needs a Cloudflare sign-in. Tap <b>Connect</b> to sign in.</span>}
        </div>
      </Page>
    );
  }

  const homeOk = paired => (
    <OkBox title={paired ? 'Paired' : 'Connected'}><p>This phone syncs with your server whenever it's on your home Wi-Fi.</p></OkBox>
  );

  if (step === 'away') return (
    <Page big={big} top={srvTop(2, 'Away from home')} foot={<button class="ghost" onClick={back}>Back</button>}>
      {homeOk(cur.paired ?? via === 'pair')}
      <h2 class="obq">Do you use Cloudflare Access to reach your budget away from home?</h2>
      <p class="obs">Cloudflare Access is a sign-in page that guards your server on the internet.</p>
      <div class="choices">
        <button class="go" onClick={() => { setAway(w => ({ ...w, err: false })); go({ step: 'awaySignIn', paired: cur.paired }); }}><span class="tx"><span class="t">Yes, I use Cloudflare</span><span class="d">Sign in once, then sync from anywhere</span></span><span class="chev" aria-hidden="true">›</span></button>
        <button class="go" onClick={() => go({ step: 'awayLater' })}><span class="tx"><span class="t">No, just at home</span><span class="d">Sync on your home Wi-Fi</span></span><span class="chev" aria-hidden="true">›</span></button>
        <button class="go" onClick={() => go({ step: 'awayLater' })}><span class="tx"><span class="t">Not sure</span><span class="d">Skip this for now. Nothing breaks.</span></span><span class="chev" aria-hidden="true">›</span></button>
      </div>
    </Page>
  );

  if (step === 'awaySignIn') {
    const AwayField = () => (
      <div class="field"><span class="lbl">Away address</span>
        <input value={away.url} onInput={e => setAway({ ...away, url: e.target.value })} placeholder="https://budget.example.com" autocapitalize="off" inputMode="url" disabled={!!busy} aria-label="Away address" /></div>
    );
    const browserBtn = (label, cls = 'primary') => (
      <button class={cls + ' obbtn sub'} disabled={!!busy} onClick={() => signInAway('browser')}>{busy && busy.startsWith('Finish') ? <Spin label="Waiting for your browser…" /> : <>{label}<small>Works with any sign-in, including Google</small></>}</button>
    );
    const others = (
      away.more ? (
        <div class="card form" style="gap:12px">
          <button class="ob-more-ways" aria-expanded="true" onClick={() => setAway({ ...away, more: false })}><b>Other ways to sign in</b><span aria-hidden="true">▴</span></button>
          <button class="obbtn sub" disabled={!!busy} onClick={() => signInAway('app')}>Sign in here<small>Email code, GitHub and similar. Not Google.</small></button>
          <div class="or">or use a service token</div>
          <span class="head">If you made one in Cloudflare Zero Trust. It never expires; changes are recorded as "local" instead of your email.</span>
          <label>Client ID<input value={away.id} onInput={e => setAway({ ...away, id: e.target.value })} autocapitalize="off" /></label>
          <label>Client secret<input type="password" value={away.secret} onInput={e => setAway({ ...away, secret: e.target.value })} autocapitalize="off" /></label>
          <button class="obbtn" disabled={!!busy} onClick={saveToken}>{busy === 'Checking the token…' ? <Spin label="Checking…" /> : 'Save token'}</button>
        </div>
      ) : <button class="obbtn ob-more-ways" aria-expanded="false" onClick={() => setAway({ ...away, more: true })}><span>Other ways to sign in</span><span aria-hidden="true">▾</span></button>
    );
    if (away.err) return (
      <Page big={big} top={srvTop(2, 'Sign in for away')} foot={<>{browserBtn('Try again with browser')}<button class="ghost" disabled={!!busy} onClick={skipAway}>Skip for now</button></>}>
        <ErrBox title="Sign-in didn't finish"><p>Cloudflare didn't let this phone in. Try again, or skip for now: this phone still syncs on your home Wi-Fi.</p></ErrBox>
        {AwayField()}
        {others}
      </Page>
    );
    return (
      <Page big={big} top={srvTop(2, 'Sign in for away')} foot={<div class="obrow"><button class="ghost" disabled={!!busy} onClick={back}>Back</button><button class="ghost grow" disabled={!!busy} onClick={skipAway}>Skip for now</button></div>}>
        <h2 class="obq">Sign in to Cloudflare</h2>
        {!away.more && <p class="obp">Do this once. After that, this phone syncs with your budget from anywhere.</p>}
        {AwayField()}
        {browserBtn('Sign in with browser')}
        {others}
      </Page>
    );
  }

  if (step === 'awayOk') {
    const c = cfg || {};
    return (
      <Page big={big} top={srvTop(2, 'Sign in for away')} foot={<div class="obrow"><button class="ghost" onClick={back}>Back</button><button class="primary" onClick={() => go({ step: 'choose' })}>Next</button></div>}>
        <OkBox title={away.email ? `Signed in as ${away.email}` : 'Your away address works'}><p>This phone syncs at home and, through {shortAddress(c.away || away.url)}, from anywhere.</p></OkBox>
        <div class="card sum">
          {c.home && <StatusRow k="🏠" name="Home" addr={c.home} r={test?.home} />}
          <StatusRow k="🌍" name="Away" addr={c.away || away.url} r={test?.away} />
        </div>
      </Page>
    );
  }

  if (step === 'awayLater') return (
    <Page big={big} top={srvTop(2, 'Away from home')} foot={<div class="obrow"><button class="ghost" onClick={back}>Back</button><button class="primary" onClick={() => go({ step: 'choose' })}>Next</button></div>}>
      <h2 class="obh">That's fine</h2>
      <p class="obp">This phone syncs whenever it's on your home Wi-Fi. Anything you add while you're out waits on the phone and syncs when you're back.</p>
      <div class="card" style="gap:12px">
        <b style="font-size:16px">To sync from anywhere later</b>
        <div class="crumb"><span>Settings</span><b aria-hidden="true">›</b><span>Sync &amp; server</span><b aria-hidden="true">›</b><span>Away address</span></div>
      </div>
    </Page>
  );

  if (step === 'choose') {
    const list = sb ? [...sb.list].sort((a, b) => (b.id === sb.main) - (a.id === sb.main)) : [];
    const chosen = list.find(b => b.id === pick);
    const empty = b => !b.accounts && !b.transactions;
    const use = () => (pick === 'new' ? connect('new', true) : chosen && connect(chosen.id, empty(chosen)));
    return (
      <Page big={big} top={srvTop(3, 'Choose a budget')}
        foot={<><button class="primary" disabled={!!busy || !sb || !pick} onClick={use}>{busy ? <Spin label={busy} /> : pick === 'new' ? 'Start a new budget' : `Use ${chosen?.name || 'this budget'}`}</button><button class="ghost" disabled={!!busy} onClick={back}>Back</button></>}>
        <h2 class="obq" id="obq">Which budget should this phone use?</h2>
        {connErr && <ErrBox title="Couldn't connect"><p>{connErr}</p></ErrBox>}
        {sb === undefined && <p class="obs"><Spin label="Asking your server…" /></p>}
        {sb === null && <>
          <ErrBox title="Couldn't get your budgets"><p>Your server didn't answer with its list of budgets. Check that this phone is on your home Wi-Fi, then try again.</p></ErrBox>
          <button class="obbtn" onClick={() => { setSb(undefined); loadServerBudgets().then(setSb); }}>Try again</button>
        </>}
        {sb && <>
          <p class="obs">Your server has {plural(list.length, 'budget')}. This phone has none yet, so nothing gets replaced.</p>
          <div class="choices" role="radiogroup" aria-labelledby="obq">
            {list.map(b => (
              <button class={'choice' + (pick === b.id ? ' on' : '')} role="radio" aria-checked={pick === b.id} onClick={() => setPick(b.id)} disabled={!!busy}>
                <span class="radio" aria-hidden="true" />
                <span class="tx"><span class="t">{b.name}{b.id === sb.main && <span class="pill">MAIN</span>}</span><span class="d">{plural(b.accounts || 0, 'account')} · {plural(b.transactions || 0, 'transaction')}</span></span>
              </button>
            ))}
            <button class={'choice' + (pick === 'new' ? ' on' : '')} role="radio" aria-checked={pick === 'new'} onClick={() => setPick('new')} disabled={!!busy}>
              <span class="radio" aria-hidden="true" />
              <span class="tx"><span class="t">Start a new budget</span><span class="d">An empty budget on your server, set up from this phone</span></span>
            </button>
          </div>
        </>}
      </Page>
    );
  }

  if (step === 'emptyServer') return (
    <Page big={big} top={srvTop(3, 'Your budget')}
      foot={<><button class="primary" disabled={!!busy} onClick={() => connect(cur.id, true)}>{busy ? <Spin label={busy} /> : 'Set up my budget'}</button><button class="ghost" disabled={!!busy} onClick={() => connect(cur.id, false)}>Not now</button></>}>
      <h2 class="obq">Your server's budget is empty</h2>
      <p class="obp">Set it up now from this phone. Everything you add syncs to your server.</p>
      {connErr && <ErrBox title="Couldn't connect"><p>{connErr}</p></ErrBox>}
      <div class="card sum setupplan">
        {['Accounts', 'Paycheck', 'Bills', 'Everyday'].map((b, k) => <div class="r"><span class="k">{k + 1}</span><div class="v"><b>{b}</b></div></div>)}
      </div>
    </Page>
  );

  if (step === 'connected') {
    const c = cfg || {};
    const name = cur.name || 'Your budget';
    const accts = data ? data.accounts.filter(a => !a.deleted).length : 0, txs = data ? data.txs.length : 0;
    return (
      <Page big={big} top={<Top eyebrow="Connected" title="All set" />}
        foot={<><button class="primary" onClick={() => leave()}>Open my budget</button><button onClick={() => go({ step: 'tour', mode: 'server', i: 0 })}>Take the quick tour</button></>}>
        <div class="obdone"><div class="bigcheck" aria-hidden="true">✓</div><h2 class="obh">You're connected</h2>
          <p class="obp m">{name} is on this phone. It works offline and syncs whenever it can reach your server.</p></div>
        <div class="card sum">
          <div class="r"><span class="k" aria-hidden="true">📒</span><div class="v"><b>{name}</b><span class="s">{plural(accts, 'account')} · {plural(txs, 'transaction')}</span></div></div>
          {c.home && <StatusRow k="🏠" name="Home" addr={c.home} r={test?.home} />}
          {c.away && <StatusRow k="🌍" name="Away" addr={c.away} extra={test?.away?.user || ''} r={test?.away} />}
        </div>
        <p class="obs center">Change any of this in Settings › Sync &amp; server.</p>
      </Page>
    );
  }

  // Unknown step (a newer version's, kept in storage): don't trap anyone here.
  return (
    <Page big={big} top={<Top eyebrow="Once Budget" title="Welcome" />} foot={<button class="primary" onClick={() => leave()}>Go to my budget</button>}>
      <p class="obp">Your budget is ready.</p>
    </Page>
  );
}
