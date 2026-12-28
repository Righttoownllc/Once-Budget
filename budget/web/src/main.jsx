import './theme.js';   // first: the page's theme (data-theme on <html>) before anything renders
import { render, createContext } from 'preact';
import { useContext, useEffect, useRef, useState } from 'preact/hooks';
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import './app.css';
import { isNative, isLocal, onNative, takeLaunchCapture, exitApp, callNative, hasBudgets, budgetId, listBudgets, peekPendingAction, moneyHidden, setMoneyHidden, takeLaunchPair, runScreensUpdate, screensKeyState, blocksUpdate, hideUpdateBanner, updateBannerHidden, takeSeenVersion, serverAuthMode, signInFix, cmpVer, webServerBudget } from './platform.js';
import { captures, onCaptures, refreshCaptures, captureDraft, captureSummary, sendCaptureHints, logConfirmed, setCaptureData, canLogCapture } from './captures.js';
import { reSignIn, serverSettings } from './connect.js';
import { ask, tell, setDialogHost } from './dialog.js';
import { DialogCard } from './DialogCard.jsx';
import { moneyText } from './money.jsx';
import { postSubscription } from './push.js';   // also re-posts the subscription when Hide balances changes, and once per start
import { subscribe, bootstrapIfEmpty, sync, syncState, APP_VERSION, CHANGELOG, updateAvailable, historyList, undoBatch, redo, redoable, reloadApp, access, canChangeAll, canAddPurchases, dataVersion, lastLocalTx } from './store.js';
import { loadAll, monthView, ym, fmt } from './budget.js';
import { catIcon } from './icons.jsx';
import { watchMilestones } from './fun.js';
import { Budget } from './views/Budget.jsx';
import { Accounts, AccountDetail } from './views/Accounts.jsx';
import { Reports } from './views/Reports.jsx';
import { Settings, HistoryPage } from './views/Settings.jsx';
import { QuickAdd } from './views/QuickAdd.jsx';
import { Scheduled } from './views/Scheduled.jsx';
import { Forecast } from './views/Forecast.jsx';
import { Debt } from './views/Debt.jsx';
import { Recap } from './views/Recap.jsx';
import { YearRecap } from './views/YearRecap.jsx';
import { Setup } from './views/Setup.jsx';
import { Badges } from './views/Fun.jsx';
import { checkBadges } from './achievements.js';
import { sendWidget } from './widget.js';
import { initPullSync } from './pullsync.js';
import { Toast, isTextField } from './Toast.jsx';
import { Away } from './views/Away.jsx';
import { setSummaryHost, armSummary, collect, pokeSummary, summaryClosed } from './startup-summary.js';
import './autobackup.js';   // automatic backups (app) start themselves
import { Grid } from './views/Grid.jsx';
import { Report } from './views/Report.jsx';
import { About } from './views/About.jsx';
import { Budgets } from './views/Budgets.jsx';
import { syncReminders } from './reminders.js';
import { watchTheme, sendTheme } from './navtheme.js';
import { Onboarding } from './views/Onboarding.jsx';
import { obActive, obStage, onObChange, decideOnboarding, obDecided, isDecided, onboarded, takesPairLink, setStage, endOnboarding } from './onboarding.js';
import { installFacts } from './firstrun.js';
import { getPref } from './store.js';
import { makeBack } from './back.js';

// Any view can open the quick-add sheet: ui.open({ account_id }) or ui.open({ tx }) to edit,
// and show a toast: ui.toast('Saved', { undo: async () => {} }).
export const UI = createContext({ open: () => {}, toast: () => {} });
export const useUI = () => useContext(UI);

/** Every undo asks first: undo buttons sit where a stray tap lands easily. */
export const confirmUndo = label => ask(`Undo ${label ? `"${label}"` : 'the last change'}?\n\nThis reverses that change. If you didn't mean to, Redo puts it back.`, { title: 'Undo this change?', ok: 'Undo it', cancel: 'Keep it' });
/** After an Undo: say what was undone, with Redo in case it was a mis-tap. */
export const undoToast = (ui, label, n) => ui.toast(`Undid: ${label}${n > 1 ? ` (${n} rows)` : ''}`, { plain: true, action: { label: 'Redo', fn: async () => { await redo(); ui.toast(`Redone: ${label}`, { plain: true }); } } });

// ---- Back button handling --------------------------------------------------
// Every sheet/dialog pushes a history entry while open, so the Android back button
// closes it instead of leaving the page. At the root, back shows "press again to exit".
const modalStack = [];
let suppressPop = 0;
// Android's WebView steps over history entries added without a tap, and once one is added that way
// its Back finds nothing to go back to and closes the app (the shell: canGoBack() else finish()). So a
// sheet or dialog that opens by itself there ("While you were away", What's new, last month's review)
// adds no entry: Back then leaves the screen under it, and the popstate handler below steps forward
// again and closes the sheet instead. In a browser every sheet keeps its entry, as before.
const openedByTap = () => { try { return !isNative || !navigator.userActivation || navigator.userActivation.isActive; } catch { return true; } };
// A closing sheet takes its history entry back with history.back(), which lands a moment later (its
// popstate is the one suppressPop swallows). Anything that adds an entry before it has landed is undone
// by it: a menu item's screen was opened and at once left again. So what follows a close waits here
// until every such step has landed (the popstate handler runs it), not for a guessed number of ms.
const SETTLE_MS = 1000;   // a step that hasn't landed by now never will: carry on
const settled = [];
let settleTimer = null;
const runSettled = () => {
  clearTimeout(settleTimer); settleTimer = null;
  for (const f of settled.splice(0)) { try { f(); } catch (e) { setTimeout(() => { throw e; }); } }
};
function whenSettled(f) {
  if (suppressPop <= 0) { f(); return; }
  settled.push(f);
  if (settleTimer == null) settleTimer = setTimeout(() => { settleTimer = null; suppressPop = 0; runSettled(); }, SETTLE_MS);
}
/**
 * Do f once the sheet or dialog on top has closed and its history entry is gone (at once when nothing
 * is open). For "close, then go somewhere": afterClose(() => nav('#/history')); onClose();
 */
export function afterClose(f) {
  const top = modalStack[modalStack.length - 1];
  if (top) top.after.push(f); else whenSettled(f);
}
// The scrim a sheet has just drawn: the one in the page that no sheet has taken yet (of several, the
// one that already has the focus, else the last).
const taken = new WeakSet();
const ownScrim = () => {
  try {
    const fresh = [...document.querySelectorAll('.scrim')].filter(x => !taken.has(x));
    const at = document.activeElement;
    const el = fresh.find(x => x.contains(at)) || fresh[fresh.length - 1] || null;
    if (el) taken.add(el);
    return el;
  } catch { return null; }
};
const focusNow = () => { try { return document.activeElement || null; } catch { return null; } };
const focusOn = el => { try { el.focus({ preventScroll: true }); } catch {} };
/**
 * guard (optional): called before an accidental close (Back, tap outside); return true or a promise
 * of true to allow it. Explicit buttons call onClose directly and skip it.
 *
 * Every sheet and dialog also gets what useSheetFocus gives the category sheet: the screen behind is
 * inert while it is open, focus moves into it (unless it put the focus somewhere inside itself), Tab
 * stays inside the top one (the keydown listener below), and on close focus goes back to what had it.
 */
export function useModal(close, guard) {
  const guardRef = useRef(guard);
  guardRef.current = guard;
  const after = useRef(null);   // what to do once this one has closed; null: it has
  if (!after.current) after.current = { list: [] };
  useEffect(() => {
    // One stack entry per opening, not per close function: a sheet opened again is another sheet to
    // Back (back.js holds a closing one for a moment), even when its close function is the same object.
    const onClose = () => close();
    onClose.after = after.current.list;
    onClose.entry = openedByTap();
    if (onClose.entry) history.pushState({ modal: true }, '');
    onClose.guard = () => (guardRef.current ? guardRef.current() : true);
    modalStack.push(onClose);
    document.body.classList.add('modal-open'); document.documentElement.classList.add('modal-open');
    dispatchEvent(new Event('budget:modal'));   // a sheet or dialog opened: the toast gets out of its way (Toast.jsx)
    const before = focusNow();
    const el = onClose.el = ownScrim();
    setPageInert(++pageInertCount);
    if (el && !el.contains(focusNow())) {
      const sheet = onClose.sheet = el.querySelector('.sheet, [role="dialog"], [role="alertdialog"]') || el;
      if (!sheet.hasAttribute('tabindex')) sheet.setAttribute('tabindex', '-1');
      focusOn(sheet);
    }
    return () => {
      pokeSummary();   // "While you were away" may have been waiting for this sheet to close
      const i = modalStack.lastIndexOf(onClose);
      if (i >= 0) {
        modalStack.splice(i, 1);
        if (onClose.entry && history.state && history.state.modal) { suppressPop++; history.back(); }
      }
      if (!modalStack.length) { document.body.classList.remove('modal-open'); document.documentElement.classList.remove('modal-open'); }
      setPageInert(--pageInertCount);
      // After the inert attribute is gone (the next render). Only when the focus was left nowhere: a
      // close that opened something else, or put the focus somewhere itself, keeps what it chose.
      setTimeout(() => {
        const at = focusNow();
        if (before && before.isConnected && before !== document.body && (!at || at === document.body || !at.isConnected)) focusOn(before);
      });
      after.current.closed = true;
      for (const f of onClose.after.splice(0)) whenSettled(f);
    };
  }, []);
  /** closed(f): do f once this sheet has gone and its history entry with it (see afterClose). */
  return f => { if (after.current.closed) whenSettled(f); else after.current.list.push(f); };
}
// Tab and Shift+Tab stay inside the sheet on top.
document.addEventListener('keydown', e => {
  if (e.key !== 'Tab' || e.defaultPrevented || !modalStack.length) return;
  const el = modalStack[modalStack.length - 1].el;
  if (!el) return;
  const f = [...el.querySelectorAll(FOCUSABLE)].filter(x => x.offsetParent !== null || x === document.activeElement);
  if (!f.length) { e.preventDefault(); return; }
  const first = f[0], last = f[f.length - 1], at = document.activeElement;
  if (e.shiftKey && (at === first || !el.contains(at) || at === modalStack[modalStack.length - 1].sheet)) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && (at === last || !el.contains(at))) { e.preventDefault(); first.focus(); }
});
/**
 * A sheet that's part of a screen (the category sheet) gets what Quick add, What's new and the menu
 * get from App: the screen behind it is inert while it's open. Also, focus moves into the sheet, Tab
 * and Shift+Tab stay inside it, and on close focus goes back to whatever had it before.
 */
let setPageInert = () => {};
let pageInertCount = 0;
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
export function useSheetFocus(ref) {
  useEffect(() => {
    const before = document.activeElement;
    setPageInert(++pageInertCount);
    const el = ref.current;
    el?.focus({ preventScroll: true });
    const onKey = e => {
      if (e.key !== 'Tab' || !el) return;
      const f = [...el.querySelectorAll(FOCUSABLE)].filter(x => x.offsetParent !== null || x === document.activeElement);
      if (!f.length) { e.preventDefault(); return; }
      const first = f[0], last = f[f.length - 1], at = document.activeElement;
      if (e.shiftKey && (at === first || at === el)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (at === last || !el.contains(at))) { e.preventDefault(); first.focus(); }
    };
    el?.addEventListener('keydown', onKey);
    return () => {
      el?.removeEventListener('keydown', onKey);
      setPageInert(--pageInertCount);
      // After the inert attribute is gone (the next render), so the old element can take focus again.
      setTimeout(() => { if (before && before.isConnected && before !== document.body) before.focus({ preventScroll: true }); });
    };
  }, []);
}
// A tap outside closes the topmost sheet. Not the second tap of a double tap: the first may have
// opened a dialog (Undo asks first) whose scrim is already drawn while useModal hasn't registered it
// yet, and that tap would close the sheet underneath instead. Taps are timed by when they were made
// (timeStamp), not by when a busy page got round to them.
const DOUBLE_TAP = 400;
let lastTap = -1e9;
// Some scrims close their sheet themselves (onClick on the scrim: the pickers, the net-worth sheet).
// The second tap of a double tap is stopped before it gets there, so they follow the same rule. And
// the sheet a tap is for is the one on top when the tap arrives (tapTop): by the time the listener
// below runs, such a scrim has closed its own sheet and the page has drawn again, and the tap went on
// to close the sheet underneath as well (outside the account picker: Quick add gone too).
let tapTop = null;
document.addEventListener('click', e => {
  tapTop = modalStack[modalStack.length - 1] || null;
  if (!(e.target.classList && e.target.classList.contains('scrim') && modalStack.length)) return;
  const t = e.timeStamp || performance.now();
  if (t - lastTap < DOUBLE_TAP) { lastTap = t; e.stopPropagation(); }
}, true);
document.addEventListener('click', e => {
  const prev = lastTap; lastTap = e.timeStamp || performance.now();
  if (!(e.target.classList && e.target.classList.contains('scrim') && modalStack.length)) return;
  if (lastTap - prev < DOUBLE_TAP) return;
  const top = tapTop || modalStack[modalStack.length - 1];
  if (!modalStack.includes(top)) return;   // its own scrim closed it already
  Promise.resolve(top.guard ? top.guard() : true).then(ok => { if (ok && modalStack.includes(top)) top(); });
});
let lastRootPop = 0;
let exitToast = () => {};
let toastSeq = 0;
// popstate is not only Back: the engine also fires it when a screen is put in place of another
// (location.replace('#/…'), even to the address already showing). Read as a Back, that closed the sheet
// on top or showed "Press back again to exit" with no Back pressed (the purchase opened from a
// tap-to-pay notification). Where the engine says how the page moved (the Navigation API), only a
// step through history counts as Back; elsewhere the app's own replaces go through showInPlace().
// (A replace to the address already showing looks like history.replaceState() there in every way but
// the popstate after it, so the last move of any kind is kept: a step through history always says
// 'traverse' just before its popstate.)
let moved = null;   // how the page last moved: 'traverse' | 'replace' | 'push' | 'reload'; null: not known
try {
  const n = globalThis.navigation;
  if (n && n.addEventListener) n.addEventListener('navigate', e => { moved = e.navigationType; });
} catch {}
// A page restored on a sheet's history entry (reloaded, or brought back after the app was stopped,
// with a sheet open): the sheet is gone, its entry is not. Step off it, so that Back starts from the
// screen itself. A sheet stacked on another left two.
let dangling = 0;
const dropDangling = () => {
  if (dangling >= 4 || modalStack.length || !(history.state && history.state.modal) || history.length < 2) return;
  dangling++; suppressPop++; history.back();
};
addEventListener('popstate', () => {
  const how = moved; moved = null;
  if (how && how !== 'traverse') {
    // A screen replaced in place: no Back. The trail follows, as below.
    if (!modalStack.length && !obActive() && !(history.state && history.state.root)) {
      const depth = (history.state && history.state.depth) || 0;
      trail = trail.slice(0, depth);
      if (depth) trail[depth - 1] = location.hash;
      saveTrail();
    }
    return;
  }
  if (suppressPop > 0) { suppressPop--; if (dangling) dropDangling(); if (!suppressPop) runSettled(); return; }
  // Out of the budget (choosing one): Back must not land back inside it. Deliberate jumps leave the
  // picker through goRoute() first.
  if (pickerActive && location.hash !== '#/budgets') location.replace('#/budgets');
  if (modalStack.length) {
    const top = modalStack[modalStack.length - 1];
    // Back already left the sheet's history entry: put it back, then close only if the sheet agrees.
    // A sheet without one (it opened by itself in the Android app): Back left the screen under it, so
    // step forward to that screen again (no new entry: one added here would be stepped over).
    if (top.entry === false) { suppressPop++; history.forward(); }
    else history.pushState({ modal: true }, '');
    Promise.resolve(top.guard ? top.guard() : true).then(ok => { if (ok && modalStack.includes(top)) top(); });
    return;
  }
  if (obActive()) return;   // the first-run screens step back themselves (views/Onboarding.jsx)
  if (history.state && history.state.root) {
    // Back on Budget: say how to leave, and stay on the first entry. Nothing is added here (Android
    // would skip an entry added without a tap): Back again leaves the app, and the next tap adds the
    // Budget entry back (arm(), below), so the prompt works again after that.
    lastRootPop = Date.now();
    exitToast();
    return;
  }
  // Back walked to an earlier screen: the trail is as deep as that entry.
  const depth = (history.state && history.state.depth) || 0;
  trail = trail.slice(0, depth);
  if (depth) trail[depth - 1] = location.hash;
  saveTrail();
});
// History is [root, Budget, then one entry per screen opened since Budget]. Each entry is added when
// you tap your way to a screen, never while going Back: Android's WebView skips history entries that
// weren't added by a tap, and with only those left behind, Back would close the app. Back walks back
// through the entries one screen at a time, then to Budget; Back on Budget asks to exit (in a browser;
// the Android app leaves). Opening a screen that's already in the trail goes back to it, so the
// trail never loops. Pop-ups add their own entry on top (useModal). state.depth = place in the trail.
const HOME = '#/budget';
const TRAIL_KEY = 'budget.trail';
let trail = (() => { try { const t = JSON.parse(sessionStorage.getItem(TRAIL_KEY) || '[]'); return Array.isArray(t) ? t : []; } catch { return []; } })();
const saveTrail = () => { try { sessionStorage.setItem(TRAIL_KEY, JSON.stringify(trail)); } catch {} };
const depthNow = () => (history.state && typeof history.state.depth === 'number' ? history.state.depth : history.state && history.state.modal ? trail.length : 0);
// A screen changed in place (location.replace) takes the place of its entry in the trail.
addEventListener('hashchange', () => {
  const d = depthNow();
  if (d > 0 && location.hash && location.hash !== HOME) { trail[d - 1] = location.hash; trail.length = d; saveTrail(); }
});
/** Back as on Android: one screen back, else to `fallback` (Budget unless said). */
export function goBack(fallback = HOME) {
  if (modalStack.length || depthNow() > 0) { history.back(); return; }
  nav(fallback);
}
let pendingAdd = false;
if (!history.state || !(history.state.root || history.state.page || history.state.modal || history.state.sub)) {
  const start = location.hash;
  history.replaceState({ root: true }, '', HOME);
  trail = []; saveTrail();
  if (start === '#/add') pendingAdd = true;   // widget "+" / home-screen shortcut: Quick add over Budget
  else if (start && start !== HOME && start !== '#/' && start !== '#') {   // opened on a screen (a notification): Budget under it
    history.pushState({ page: true, depth: 0 }, '', HOME);
    history.pushState({ sub: true, depth: 1 }, '', start); trail = [start]; saveTrail();
  }
}
else dropDangling();
// The Budget entry above the first one is added at your first tap, not while the app loads: Android
// skips back over entries added without a tap, and with nothing left to go back to it closes the app
// instead of letting Back on Budget say "press back again to exit".
const arm = () => { if (!obActive() && history.state && history.state.root) history.pushState({ page: true, depth: 0 }, '', location.hash || HOME); };
for (const ev of ['click', 'touchend', 'keydown']) document.addEventListener(ev, arm, true);
const pathOf = h => (h || '').split('?')[0];
/** Every in-app screen change goes through here (links included, see the click handler below). */
export function nav(h) {
  if (h === '#/add') { pendingAdd = true; dispatchEvent(new Event('budget:add')); return; }   // a sheet, not a screen
  // A sheet that has just closed is still taking its history entry back: a screen added now would be
  // left again when that step lands. Go once it has.
  if (suppressPop > 0) { whenSettled(() => nav(h)); return; }
  if (!h || h === location.hash) return;
  if (history.state && history.state.root) {   // nothing tapped yet (opened from a notification): Budget first
    if (h === HOME) return;
    history.pushState({ page: true, depth: 0 }, '', HOME);
  }
  const d = depthNow();
  if (h === HOME) {
    if (d > 0) history.go(-d);   // walk back to the Budget entry (no new entry)
    else history.replaceState({ page: true, depth: 0 }, '', HOME), dispatchEvent(new HashChangeEvent('hashchange'));
    return;
  }
  const at = trail.slice(0, d).indexOf(h);
  if (at >= 0) { history.go(at + 1 - d); return; }   // already in the trail: go back to it
  if (d > 0 && pathOf(h) === pathOf(location.hash)) history.replaceState({ sub: true, depth: d }, '', h);   // same screen, other options
  else { history.pushState({ sub: true, depth: d + 1 }, '', h); trail = [...trail.slice(0, d), h]; saveTrail(); }
  dispatchEvent(new HashChangeEvent('hashchange'));
  // A new screen starts at its top (the page itself scrolls, so the last screen's position would carry over).
  requestAnimationFrame(() => { scrollTo(0, 0); document.body.scrollTop = 0; document.documentElement.scrollTop = 0; });
}
// Back in the Android app: its shell asks here first (back.js) and closes the app only on false.
// Older app versions and browsers never call it; their Back is the popstate handler above.
window.__budgetBack = makeBack({ modals: modalStack, hist: history, loc: location, obActive, inPicker: () => pickerActive, depth: depthNow, home: HOME, goHome: () => nav(HOME), prompt: () => exitToast() });
document.addEventListener('click', e => {
  if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey) return;
  const a = e.target.closest && e.target.closest('a[href^="#/"]');
  if (!a || a.target) return;
  e.preventDefault();
  // A screen's ‹ back button works like Android's Back (its href is where to go if there's no trail).
  if (a.hasAttribute('data-back') || a.getAttribute('aria-label') === 'Back') goBack(a.getAttribute('href'));
  else nav(a.getAttribute('href'));
});
// Warn before closing the tab while changes are still unsynced.
addEventListener('beforeunload', e => { if (syncState.pending > 0 && !window.__appReloading) { e.preventDefault(); e.returnValue = ''; } });

function useHash() {
  const [h, setH] = useState(location.hash || '#/budget');
  useEffect(() => {
    const f = () => setH(location.hash || '#/budget');
    addEventListener('hashchange', f);
    return () => removeEventListener('hashchange', f);
  }, []);
  return h;
}

function useData() {
  const [data, setData] = useState(null);
  useEffect(() => {
    let alive = true, loaded = 0, busy = false, again = false;
    // Reload only when the data changed since the last load, and one load at a time.
    const refresh = () => {
      if (busy) { again = true; return; }
      const v = dataVersion(); if (v === loaded) return;
      busy = true;
      loadAll().then(d => { loaded = v; if (alive) setData(d); }).finally(() => { busy = false; if (again) { again = false; refresh(); } });
    };
    refresh();
    const un = subscribe(refresh);
    return () => { alive = false; un(); };
  }, []);
  return data;
}

/**
 * Leave the open budget for the "Choose a budget" screen. It replaces the page in history, so
 * Back can't step back into the budget; from there Back behaves like the home screen.
 */
let pickerActive = false;
/**
 * Show a screen in place of the one showing, without a navigation: location.replace() fires popstate
 * (see the popstate handler), which is how a sheet opened right after it got closed again. Leaves the
 * entry as location.replace() left it (no state: a screen with nothing under it in the trail).
 */
function showInPlace(h) {
  if (location.hash === h) return;
  history.replaceState(null, '', h);
  trail = []; saveTrail();
  dispatchEvent(new HashChangeEvent('hashchange'));
}
export function openPicker() { pickerActive = true; location.replace('#/budgets'); }
export const setPickerActive = on => { pickerActive = on; };
/** Deliberate navigation (reminder notification, captured purchase): leaves the picker if it's open. */
export function goRoute(hash) { pickerActive = false; nav(hash); }
window.__goRoute = goRoute;   // used by the Android shell for notification taps

/** Hide/show balances (privacy mode). */
function EyeToggle() {
  // Follows the setting wherever it changes (Settings › Privacy & security too), not just its own taps.
  const [hidden, setHidden] = useState(moneyHidden);
  useEffect(() => { const f = () => setHidden(moneyHidden()); f(); addEventListener('budget:privacy', f); return () => removeEventListener('budget:privacy', f); }, []);
  const flip = () => { const on = !moneyHidden(); setMoneyHidden(on); setHidden(on); };
  return (
    <button class="eye" style="margin-left:auto" onClick={flip} aria-pressed={hidden} aria-label={hidden ? 'Show balances' : 'Hide balances'} title={hidden ? 'Show balances' : 'Hide balances'}>
      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
        <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" />
        {hidden && <path d="M3 3l18 18" />}
      </svg>
    </button>
  );
}

/** Name of the open budget (null until known, or on the web). */
let budgetNameCache = null;
function useBudgetName() {
  const [name, setName] = useState(budgetNameCache);
  useEffect(() => {
    if (!hasBudgets() || budgetNameCache) return;
    listBudgets().then(r => { budgetNameCache = (r.list.find(b => b.id === r.active) || {}).name || null; setName(budgetNameCache); }).catch(() => {});
  }, []);
  return name;
}

/** Dark header (option A) + tab strip; views pass their own header content as `top`. */
/** Inside a dashboard widget, screens render just their content (no header, tabs or banners). */
export const Embedded = createContext(false);

export function Shell({ route, top, children }) {
  if (useContext(Embedded)) return <div class="embed">{children}</div>;
  const [, tick] = useState(0);
  useEffect(() => subscribe(() => tick(x => x + 1)), []);
  useEffect(() => { const t = () => tick(x => x + 1); addEventListener('budget:uiinfo', t); return () => removeEventListener('budget:uiinfo', t); }, []);   // banner hidden after a refused update
  const st = connState();
  const bname = useBudgetName();
  // Wide screens: some screens spread their cards over two columns, some just get a wider column.
  // Width follows the screen actually showing (the Budget table and Scheduled pass route="budget"
  // only so the Budget tab stays highlighted).
  const [page = '', sub = ''] = location.hash.split('?')[0].split('/').slice(1);
  const width = page === 'grid' ? ' widefull'
    : (page === 'accounts' && !sub) || ['reports', 'more', 'debt', 'forecast', 'badges'].includes(page) ? ' wide'
    : (page === 'accounts' && sub) || ['scheduled', 'history'].includes(page) ? ' wide1' : '';
  return (
    <div class={'shell' + width}>
      <header class="hdr">
        {top}
        <nav class="tabs">
          {[['budget', 'Budget'], ['accounts', 'Accounts'], ['reports', 'Reports']].map(([r, l]) => (
            <a href={'#/' + r} class={route === r || (r === 'budget' && ['grid', 'scheduled', 'forecast', 'debt', 'badges', 'setup'].includes(route)) ? 'on' : ''}>{l}</a>
          ))}
          <EyeToggle />
          <button class="status" onClick={() => sync()} title={st.detail} aria-label={st.detail}>
            <span class={'dot ' + st.color} /> {st.label}
          </button>
        </nav>
        {!canChangeAll() && <div class="rolebar">{access.role === 'viewer' ? '👀 View only: you can see this budget but not change it' : '🧾 You can add purchases and change the ones you added'}</div>}
        {budgetId() !== 'main' && <a href="#/budgets" class="budgetflag" onClick={e => { e.preventDefault(); openPicker(); }}>📒 {bname || 'Budget'} · tap to switch</a>}
      </header>
      {updateAvailable() && !updateBannerHidden(syncState.serverVersion) && (
        <div class="banner" onClick={applyUpdate}>
          <b>Update ready: v{syncState.serverVersion}</b><span class="head">You're on v{APP_VERSION}. Tap to reload.</span>
        </div>
      )}
      {syncState.needsLogin && <SignInBanner />}
      <CaptureBanner />
      <main class="body">{children}</main>
    </div>
  );
}

/** Tap-to-pay purchases waiting to be logged. Tapping opens the oldest one in Quick add. */
function CaptureBanner() {
  const ui = useContext(UI);
  const [list, setList] = useState(captures());
  useEffect(() => { const un = onCaptures(setList); setList(captures()); return un; }, []);   // catch a refresh that landed before subscribing
  if (!list.length) return null;
  // Yours (or, for owners and members, anyone's) first; one only its catcher or an owner can log says so.
  const c = list.find(canLogCapture) || list[0];
  const mineToLog = canLogCapture(c);
  return (
    <div class="banner" onClick={() => (mineToLog ? ui.openCapture(c) : ui.toast(`Someone else caught this purchase. They, or an owner, can log it.`, { plain: true }))}>
      <b>{list.length === 1 ? 'Log tap-to-pay purchase' : `${list.length} tap-to-pay purchases to log`}{!mineToLog ? <span class="head"> · caught by someone else</span> : c.shared ? <span class="head"> · caught on another phone</span> : null}</b>
      <span class="head">{moneyText(captureSummary(c))}</span>
    </div>
  );
}

/** Slim bar at the bottom: a handle that opens the menu, with the last change as a hint. */
const swipe = { y: 0, done: false };
const reduceMotion = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };

function BottomBar({ onMenu, inert }) {
  const [last, setLast] = useState(null);
  useEffect(() => {
    let seen = 0;
    const refresh = () => { const v = dataVersion(); if (v === seen) return; seen = v; historyList(5).then(l => setLast(l.find(b => !b.undone && !(b.label || '').startsWith('Undo:')) || null)); };
    refresh(); return subscribe(() => { refresh(); setTimeout(refresh, 400); });
  }, []);
  return (
    // A swipe up on the bar opens the menu too (tap still works).
    <button class="bbar" onClick={onMenu} aria-label="Open menu" inert={inert}
      onTouchStart={e => { swipe.y = e.touches[0].clientY; swipe.done = false; }}
      onTouchMove={e => { if (!swipe.done && swipe.y - e.touches[0].clientY > 24) { swipe.done = true; onMenu(); } }}>
      <span class="grip" />
      <span class="blast">{last ? <><span class="head">Last:</span> {moneyText(last.label)}</> : <span class="head">Menu</span>}</span>
    </button>
  );
}

/** The pull-up menu. */
function Menu({ onClose: done, data }) {
  // Slides up when it opens and back down when it closes (tap outside, Back, an item, or dragging it down).
  const [closing, setClosing] = useState(false);
  const closingRef = useRef(false), sheetRef = useRef(null), drag = useRef(null);
  const onClose = () => { if (closingRef.current) return; closingRef.current = true; setClosing(true); setTimeout(done, reduceMotion() ? 0 : 200); };
  const closed = useModal(onClose);
  // What a menu item does comes after the menu has gone and its history entry with it: a timer here
  // raced the close's history.back(), and the screen just opened was left again.
  const then = fn => { closed(fn); onClose(); };
  const dragStart = e => { if (sheetRef.current.scrollTop > 0) return; drag.current = { y: e.touches[0].clientY, dy: 0 }; };
  const dragMove = e => {
    if (!drag.current) return;
    drag.current.dy = Math.max(0, e.touches[0].clientY - drag.current.y);
    sheetRef.current.style.transition = 'none';
    sheetRef.current.style.transform = `translateY(${drag.current.dy}px)`;
  };
  const dragEnd = () => {
    if (!drag.current) return;
    const far = drag.current.dy > 90; drag.current = null;
    sheetRef.current.style.transition = ''; sheetRef.current.style.transform = '';
    if (far) onClose();
  };
  const ui = useContext(UI);
  const [last, setLast] = useState(null);
  const [rd, setRd] = useState(null);   // the Undo that Redo would reverse
  useEffect(() => { historyList(5).then(l => setLast(l.find(b => !b.undone && !(b.label || '').startsWith('Undo:')) || null)); redoable().then(setRd); }, []);
  const go = h => then(() => nav(h));
  const undo = async () => { if (!last || !(await confirmUndo(last.label))) return; const n = await undoBatch(last.batch); then(() => undoToast(ui, last.label, n)); };
  const doRedo = async () => { if (!rd) return; await redo(); then(() => ui.toast(`Redone: ${rd.label}`, { plain: true })); };
  const Item = ({ h, icon, label, sub }) => (
    <button class="mitem" onClick={() => go(h)}><span class="micon">{icon}</span><span class="col" style="flex:1;text-align:left"><b>{label}</b>{sub && <span class="head">{sub}</span>}</span><span class="muted">›</span></button>
  );
  const due = data ? data.scheduled.filter(s => s.next_date <= new Date().toISOString().slice(0, 10)).length : 0;
  const budgetName = useBudgetName();
  return (
    <div class={'scrim' + (closing ? ' closing' : '')}>
      <div class={'sheet menu' + (closing ? ' closing' : '')} role="dialog" aria-modal="true" aria-label="Menu"
        ref={sheetRef} onTouchStart={dragStart} onTouchMove={dragMove} onTouchEnd={dragEnd}>
        <div class="handle" />
        <button class="mitem" onClick={undo} disabled={!last}><span class="micon">↶</span><span class="col" style="flex:1;text-align:left"><b>Undo</b><span class="head">{last ? moneyText(last.label) : 'Nothing to undo'}</span></span></button>
        {rd && <button class="mitem" onClick={doRedo}><span class="micon">↷</span><span class="col" style="flex:1;text-align:left"><b>Redo</b><span class="head">{moneyText(rd.label)}</span></span></button>}
        <div class="mgrid">
        <Item h="#/grid" icon="▦" label="Budget table" sub="Categories × months" />
        <Item h="#/scheduled" icon="⟳" label="Scheduled" sub={data ? `${data.scheduled.length} recurring${due ? ` · ${due} due` : ''}` : ''} />
        <Item h="#/forecast" icon="📈" label="Payday forecast" sub="Will each account make it to payday?" />
        <Item h="#/debt" icon="⛰" label="Debt payoff planner" sub="Snowball or avalanche, and your debt-free date" />
        <Item h="#/more/rules?open=rules" icon="≡" label="Payee rules" sub={data ? `${data.rules.length} rules` : ''} />
        <Item h="#/reports?review=1" icon="◔" label="Month review" sub="Last month at a glance" />
        <Item h="#/badges" icon="🏅" label="Badges & goals" sub={data ? `${Object.keys(data.prefs || {}).filter(k => k.startsWith('badge:')).length} earned` : ''} />
        <Item h="#/recap" icon="✨" label="Monthly recap" sub="Last month as a story, to keep or share" />
        <Item h="#/more/notifications" icon="🔔" label="Reminders" sub="Due-today notifications" />
        <Item h="#/history" icon="↶" label="History" sub="Every change, undoable" />
        {hasBudgets() && <button class="mitem" onClick={() => then(openPicker)}><span class="micon">📒</span><span class="col" style="flex:1;text-align:left"><b>Switch budget</b><span class="head">{budgetName ? `Leave ${budgetName} and choose a budget` : 'Choose or add a budget'}</span></span><span class="muted">›</span></button>}
        <Item h="#/more" icon="⚙" label="Settings" sub="Privacy, notifications, budget rules, backups" />
        <Item h="#/about" icon="ⓘ" label="About &amp; privacy" sub="Our rules, permissions, open source" />
        </div>
        <button class="ghost" onClick={onClose}>Close</button>
      </div>
    </div>
  );
}

/** One place that turns sync state into a dot colour + short label. */
export function connState() {
  const s = syncState;
  if (isLocal()) return { color: 'green', label: 'On device', detail: 'Offline mode: your budget is stored only on this phone' };
  if (!s.online) return { color: 'grey', label: 'Offline', detail: `Offline · ${s.pending} change${s.pending === 1 ? '' : 's'} saved on this device` };
  if (s.unreachable) return { color: 'red', label: 'No server', detail: 'Online but the budget server is not responding. Changes are saved locally.' };
  if (s.needsLogin) return { color: 'amber', label: 'Sign in', detail: 'Sign in to your server again to sync. Changes are kept on this phone.' };
  if (s.lastError) return { color: 'red', label: 'Error', detail: s.lastError };
  if (s.busy) return { color: 'amber', label: 'Syncing', detail: 'Syncing…' };
  if (s.pending > 0) return { color: 'amber', label: `${s.pending} pending`, detail: `${s.pending} change${s.pending === 1 ? '' : 's'} waiting to sync` };
  if (s.lastSync) return { color: 'green', label: 'Synced', detail: 'Synced ' + new Date(s.lastSync).toLocaleTimeString() };
  return { color: 'grey', label: '…', detail: 'Connecting' };
}

/** Push reminders: subscribe this device (needs HTTPS, so works over Cloudflare, not plain LAN). */
export async function enablePush() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) throw new Error('This browser can\'t do push notifications');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Notifications were blocked');
  const reg = await navigator.serviceWorker.ready;
  const { key } = await (await fetch('/api/push/key')).json();
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64(key) });
  // The budget that is open (x-budget); null for your main one, which a header-less post reaches. This post may create the subscription.
  await postSubscription(sub, { budget: webServerBudget() });   // with hideAmounts: Hide balances on means "Payee $••••" reminders
  return sub;
}
export async function disablePush() {
  const reg = await navigator.serviceWorker?.ready; const sub = await reg?.pushManager.getSubscription();
  if (sub) { await fetch('/api/push/unsubscribe', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ endpoint: sub.endpoint }) }); await sub.unsubscribe(); }
}
export async function pushStatus() {
  try { const reg = await navigator.serviceWorker?.ready; const sub = await reg?.pushManager.getSubscription(); return !!sub; } catch { return false; }
}
function urlB64(s) { const b = atob((s + '='.repeat((4 - s.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(b, c => c.charCodeAt(0)); }

/** Force the service worker to fetch the new build, activate it, then reload. */
export async function applyUpdate() {
  // In the app: download the server's screens, check them, and restart on them (UiBundles.kt).
  if (isNative) {
    // A refusal (old server, changed screens key, failed signature check) comes back as ok:false or a
    // rejection; either way its message is what the user sees.
    // Screens from a server no other budget on the phone uses: the app asks first (Cancel is the default).
    const r = await runScreensUpdate(q => ask(q, { title: 'Install screens?', ok: 'Install', safe: true }));
    if (r.cancelled) return;
    if (!r.ok) {
      // An unsigned server or a changed key won't install until something changes on the server or in
      // Settings: stop offering this version in the banner (Settings keeps its note and Update button).
      const version = syncState.serverVersion;
      if (blocksUpdate(await screensKeyState().catch(() => null))) hideUpdateBanner(version);
      dispatchEvent(new Event('budget:uiinfo'));   // Settings › Sync & server re-reads the screens key state
      await tell(r.message || "Couldn't get the new screens from your server. Try again later.", { title: 'Update' });
    }
    else if (r.upToDate) reloadApp();
    return;
  }
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) {
      await reg.update();
      const w = reg.waiting || reg.installing;
      if (w) {
        await new Promise(res => { const t = setTimeout(res, 4000); w.addEventListener('statechange', () => { if (w.state === 'activated') { clearTimeout(t); res(); } }); if (w.state === 'installed') w.postMessage({ type: 'SKIP_WAITING' }); });
      }
    }
  } catch {}
  reloadApp();
}

/**
 * The server turned this phone away. With an away address that's usually an expired Cloudflare sign-in:
 * sign in again. Without one, a code-paired phone's key isn't accepted any more (the server was reset,
 * or the phone removed from it): signing in can't help (it needs the away address), so it pairs again.
 */
function SignInBanner() {
  const [fix, setFix] = useState(null);
  const how = () => serverSettings().then(async c => signInFix(c, c?.away ? null : await serverAuthMode())).catch(() => 'signin');
  useEffect(() => { if (!isNative) return; let alive = true; how().then(f => alive && setFix(f)); return () => { alive = false; }; }, []);
  const tap = async () => {
    if (!isNative) return reloadApp();   // in a browser, reloading the page takes it through the Cloudflare Access login again
    const f = fix || await how();
    if (f === 'signin') return reSignIn().then(ok => ok && sync());
    if (f === 'pair') window.__pendingPairAgain = true;
    goRoute('#/more/sync');
    if (f === 'pair') setTimeout(() => dispatchEvent(new Event('budget:pairagain')), 300);
  };
  return fix === 'pair' ? (
    <div class="banner warn" onClick={tap}>
      <b>Pair this phone again to sync</b><span class="head">Your server doesn't accept this phone's key any more (was it reset?). Your changes are safe on this phone until then. Tap to pair again with a code.</span>
    </div>
  ) : fix === 'settings' ? (
    <div class="banner warn" onClick={tap}>
      <b>Your server turned this phone away</b><span class="head">Your changes are safe on this phone until then. Tap to check Sync &amp; server.</span>
    </div>
  ) : (
    <div class="banner warn" onClick={tap}>
      <b>Sign in again to sync</b><span class="head">Your server's sign-in has expired. Your changes are safe on this phone until then. Tap to sign in.</span>
    </div>
  );
}

/** Draws ask()/tell() dialogs (dialog.js) as app-styled cards; Back or a tap outside cancels. */
function DialogHost() {
  const [d, setD] = useState(null);
  useEffect(() => setDialogHost(setD), []);
  if (!d) return null;
  const done = v => { setD(null); d.resolve(v); };
  return <Dialog d={d} done={done} />;
}
function Dialog({ d, done }) {
  useModal(() => done(false));
  return <DialogCard d={d} done={done} />;
}

function WhatsNew({ since, onClose }) {
  const entries = CHANGELOG.filter(e => cmpVer(e.version, since) > 0);
  useModal(onClose);
  return (
    <div class="scrim">
      <div class="sheet fitbody" role="dialog" aria-label="What's new">
        <div class="handle" />
        <b>What's new in v{APP_VERSION}</b>
        <div class="grow" style="display:flex;flex-direction:column;gap:10px">
        {entries.slice(0, 3).map(e => (
          <div class="col" key={e.version}>
            <span class="eyebrow">v{e.version} · {e.date}</span>
            <ul style="margin:4px 0 0 18px;padding:0;display:flex;flex-direction:column;gap:3px;font-size:13px">{e.changes.map(c => <li>{c}</li>)}</ul>
          </div>
        ))}
        {entries.length > 3 && <span class="head">…{entries.length - 3} older version{entries.length - 3 === 1 ? '' : 's'} under Settings › About</span>}
        </div>
        <button class="primary" onClick={onClose}>Got it</button>
      </div>
    </div>
  );
}

function App() {
  const hash = useHash();
  const data = useData();
  const [sheet, setSheet] = useState(null);
  const [whatsNew, setWhatsNew] = useState(null);
  const [pageInert, setPageInertState] = useState(0);   // how many sheets and dialogs are open (useModal)
  setPageInert = setPageInertState;
  const [toast, setToast] = useState(null);
  // Hide balances switched: draw again so hover titles (money.jsx moneyMask) follow it; the blur itself is CSS.
  const [, setPrivacy] = useState(0);
  useEffect(() => { const f = () => setPrivacy(n => n + 1); addEventListener('budget:privacy', f); return () => removeEventListener('budget:privacy', f); }, []);
  useEffect(() => {
    const f = e => showToast(e.detail, { plain: true });
    const quiet = e => { if (e.reason?.limited) e.preventDefault(); };   // already explained by the toast above
    // The browser's main budget on the server was deleted and it now shows the next one (store.js followMain).
    const moved = e => { tell(e.detail, { title: 'Your main budget changed' }); };
    // A sync where the server refused rows whose ids belong to another budget on it (store.js doSync).
    const conflicts = e => { tell(e.detail, { title: "Some changes weren't uploaded" }); };
    addEventListener('budget:limited', f); addEventListener('unhandledrejection', quiet); addEventListener('budget:moved', moved); addEventListener('budget:conflicts', conflicts);
    return () => { removeEventListener('budget:limited', f); removeEventListener('unhandledrejection', quiet); removeEventListener('budget:moved', moved); removeEventListener('budget:conflicts', conflicts); };
  }, []);
  // at: when the thing it reports happened, for a toast that waited in startup-summary.js.
  const rawToast = (msg, opts = {}, at) => {
    const id = ++toastSeq;
    // Any toast without its own undo/action gets an Undo button for the latest change when one exists.
    if (!opts.undo && !opts.action && !opts.plain) {
      historyList(3).then(l => { const b = l.find(x => !x.undone && !(x.label || '').startsWith('Undo:') && (at ? x.ts <= at && at - x.ts < 4000 : Date.now() - x.ts < 4000)); if (b) setToast(t => t && t.id === id ? { ...t, undoBatch: b } : t); });
    }
    setToast({ id, msg, ...opts });
    setTimeout(() => setToast(t => (t && t.id === id ? null : t)), (opts.undo || opts.action) ? 7000 : opts.win ? 4200 : 2500);
    return id;
  };
  // What the app did by itself (opts.auto: tap-to-pay purchases logged, scheduled posted, card overspending
  // rolled, badges) is collected first: one becomes this toast, several become "While you were away".
  const showToast = (msg, opts = {}) => { if (opts.auto && collect({ ...opts.auto, msg, opts })) return; rawToast(msg, opts); };
  const toastRef = useRef(null); toastRef.current = toast;
  const [away, setAway] = useState(null);
  const awayBlock = useRef(true), autoToast = useRef(null);
  useEffect(() => {
    setSummaryHost({
      // Not while the app is in the background (it would expire unseen), and not while a text field
      // has focus (the dialog takes the focus, and the keys being typed would go nowhere).
      blocked: () => awayBlock.current || modalStack.length > 0 || document.hidden || isTextField(document.activeElement),
      toast: it => { autoToast.current = { key: it.key, id: rawToast(it.msg, it.opts, it.t) }; },
      showing: it => !!autoToast.current && autoToast.current.key === it.key && toastRef.current?.id === autoToast.current.id,
      hide: () => { const id = autoToast.current?.id; setToast(t => (t && t.id === id ? null : t)); },
      show: setAway,
    });
    // Back in front: what was collected in the background is shown now (one: a toast; more: the dialog).
    const vis = () => { if (!document.hidden) { armSummary(); pokeSummary(); } };
    const blur = () => setTimeout(pokeSummary, 0);   // a text field let go: after the focus has settled
    document.addEventListener('visibilitychange', vis);
    document.addEventListener('focusout', blur);
    return () => { document.removeEventListener('visibilitychange', vis); document.removeEventListener('focusout', blur); };
  }, []);
  const closeAway = () => { summaryClosed(); setAway(null); };
  exitToast = () => showToast('Press back again to exit');
  // A conversion started on Choose a budget continues in this budget's Settings (ServerCard).
  useEffect(() => { if (peekPendingAction()) location.replace('#/more/sync'); }, []);
  const bootRef = useRef(null);
  useEffect(() => {
    bootRef.current = bootstrapIfEmpty().catch(e => { syncState.lastError = e.message; });
    const seen = takeSeenVersion(APP_VERSION);   // per budget (platform.js)
    if (seen) setWhatsNew(seen);
  }, []);
  // First run (onboarding.js): new installs only, decided once the budget has loaded.
  const [ob, setOb] = useState(obStage());
  const [obReady, setObReady] = useState(isDecided() || onboarded());
  useEffect(() => onObChange(st => { setOb(st); setObReady(isDecided() || onboarded()); }), []);
  useEffect(() => {
    if (!data) return;
    const facts = () => Promise.race([installFacts(bootRef.current), new Promise(r => setTimeout(() => r(null), 8000))]);
    decideOnboarding({ facts, native: isNative }).finally(() => setObReady(true));
  }, [!!data]);
  const showOb = obActive();

  const [, routeRaw, arg] = hash.split('/');
  const route = (routeRaw || '').split('?')[0];
  // The setup wizard opened from the first run: finished → "Your budget is ready" (app) or "You're
  // connected" (server); left early → the Budget screen with its Setup card, as for anyone.
  useEffect(() => {
    if (ob?.step !== 'awaitSetup' || !data || route === 'setup') return;
    let live = true;
    getPref('setup:done').then(v => {
      if (!live || obStage()?.step !== 'awaitSetup') return;
      if (v !== '1' || ob.mode === 'browser') return endOnboarding();
      setStage(ob.mode === 'server' ? { step: 'connected', name: ob.name } : { step: 'ready' });
    });
    return () => { live = false; };
  }, [ob, route, !!data]);
  const [menu, setMenu] = useState(false);
  const ui = { open: (opts = {}) => setSheet(opts), close: () => setSheet(null), toast: showToast,
    openCapture: c => { if (!data) return; setPickerActive(false); if (location.hash === '#/budgets') showInPlace(HOME); setSheet(captureDraft(data, c)); } };
  // Bill reminders run natively; keep the shell's copy of the scheduled items current.
  useEffect(() => { if (isNative && data) syncReminders(data); }, [data]);
  // One-tap logging: keep the phone's category hints current, and log purchases saved from the notification.
  useEffect(() => { if (isNative && data) sendCaptureHints(data); }, [data]);
  // A transaction added, edited, deleted or cleared on this device: a small note with how much each
  // category it touched has left now ("🛒 Groceries $496.77 → $446.77 ▼"). Not for changes from sync.
  const availRef = useRef(null);
  const [delta, setDelta] = useState(null);
  useEffect(() => {
    if (!data) return;
    const m = ym(), now = {};
    for (const g of monthView(data, m).groups) for (const r of g.rows) now[r.id] = r.available;
    const was = availRef.current; availRef.current = { m, now };
    if (!was || was.m !== m || Date.now() - lastLocalTx > 2500) return;
    const moved = Object.keys(now).filter(id => (was.now[id] ?? 0) !== now[id]).slice(0, 2);
    if (!moved.length) return;
    const cat = id => data.categories.find(x => x.id === id);
    setDelta({ id: Date.now(), lines: moved.map(id => ({ icon: cat(id) ? catIcon(data, cat(id)) : '', name: cat(id)?.name || 'A category', from: was.now[id] ?? 0, to: now[id] })) });
  }, [data]);
  useEffect(() => { if (!delta) return; const t = setTimeout(() => setDelta(null), 3600); return () => clearTimeout(t); }, [delta]);
  // Caught purchases waiting to be logged are shared with the budget (every device shows them).
  useEffect(() => { if (data) setCaptureData(data); }, [data]);
  const dataRef = useRef(data); dataRef.current = data;
  useEffect(() => {
    if (!isNative) return;
    const run = l => dataRef.current && logConfirmed(dataRef.current, l, showToast, tx => setSheet({ tx: dataRef.current?.txs.find(t => t.id === tx.id) || tx, tip: true }), c => { const d = dataRef.current; if (!d) return; setPickerActive(false); if (location.hash === '#/budgets') showInPlace(HOME); setSheet(captureDraft(d, c)); });
    run(captures());
    return onCaptures(run);
  }, [!!data]);
  // Celebrations and nudges when money moves (fun.js).
  useEffect(() => { watchMilestones(data, showToast); }, [data]);
  // Badges: checked a moment after the numbers settle (each is awarded once, synced).
  useEffect(() => { const t = setTimeout(() => checkBadges(data, showToast), 1500); return () => clearTimeout(t); }, [data]);
  // Tap-to-pay: open the purchase the user tapped in the notification (at launch, or while running).
  const [launchCap, setLaunchCap] = useState(null);
  useEffect(() => {
    if (!isNative) return;
    takeLaunchCapture().then(id => id && setLaunchCap(id)).catch(() => {});
    refreshCaptures();
    return onNative('openCapture', id => { refreshCaptures(); setLaunchCap(id); });
  }, []);
  useEffect(() => {
    if (!launchCap || !data) return;
    refreshCaptures().then(l => { const c = l.find(x => x.id === launchCap); if (c) { setPickerActive(false); showInPlace(HOME); setSheet(captureDraft(data, c)); } setLaunchCap(null); });
  }, [launchCap, data]);
  // Widget "+" and the home-screen shortcut (#/add): Quick add, without adding a screen to Back.
  useEffect(() => {
    const go = () => { if (!pendingAdd || !dataRef.current) return; pendingAdd = false; setPickerActive(false); if (location.hash === '#/budgets') showInPlace(HOME); setSheet({}); };
    go();
    addEventListener('budget:add', go);
    return () => removeEventListener('budget:add', go);
  }, [!!data]);
  useEffect(() => initPullSync(showToast), []);
  // Android's navigation bar matches the page (bridge v15): at start, on a system theme change, on
  // screen changes, and when the bottom bar appears or goes (data loaded, Report/Recap/Budgets).
  useEffect(() => watchTheme(), []);
  const barShown = !!data && !showOb && !['report', 'recap', 'budgets'].includes(route);
  useEffect(() => { if (isNative) requestAnimationFrame(() => sendTheme()); }, [barShown]);
  // Pairing link (budget://pair, from the QR on the server's Pair a phone page): Settings › Sync & server takes it from here.
  useEffect(() => {
    if (!isNative) return;
    // While the first run is open (offline, not just the tour), its pairing step takes it instead.
    const go = p => {
      if (!p) return;
      window.__pendingPair = typeof p === 'string' ? JSON.parse(p) : p;
      obDecided().then(() => {
        if (takesPairLink(obStage(), isLocal())) return dispatchEvent(new Event('budget:obpair'));
        goRoute('#/more/sync'); setTimeout(() => dispatchEvent(new Event('budget:pair')), 300);
      });
    };
    takeLaunchPair().then(go).catch(() => {});
    return onNative('pair', go);
  }, []);
  // Phone: the + button slides away while you scroll down a list and comes back when you scroll up.
  useEffect(() => {
    let lastY = 0;
    const onScroll = () => {
      const y = (document.scrollingElement?.scrollTop || 0) + (document.body.scrollTop || 0);
      if (Math.abs(y - lastY) < 8) return;
      document.body.classList.toggle('fab-away', y > lastY && y > 120);
      lastY = y;
    };
    document.addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => document.removeEventListener('scroll', onScroll, { capture: true });
  }, []);
  // Keep the home-screen widget current.
  useEffect(() => { if (isNative && data) sendWidget(data); }, [data]);

  // "While you were away" waits for the first run, What's new, the menu and any sheet (open or about to).
  awayBlock.current = !data || !obReady || showOb || !!sheet || !!whatsNew || menu || !!launchCap;
  useEffect(() => { if (data) armSummary(); }, [!!data]);
  useEffect(() => { pokeSummary(); });

  // While "While you were away" is the top sheet, a toast (a tip added from a row) is drawn inside it,
  // above OK, where it covers no row.
  const toastInAway = !!away && !sheet;
  // A toast's own button closes that toast only: what the button did may have raised the next one
  // ("Redone: …" after Redo), which closing whatever is showing took away before it was seen.
  const closeToast = id => setToast(t => (t && t.id === id ? null : t));
  const toastEl = toast && <Toast key={toast.id} toast={toast} inline={toastInAway} onClose={() => setToast(null)}
    onUndoLatest={async () => { const b = toast.undoBatch; if (!(await confirmUndo(b.label))) return; setToast(null); const n = await undoBatch(b.batch); undoToast({ toast: showToast }, b.label, n); }}
    onUndo={async () => { if (!(await confirmUndo(toast.msg))) return; await toast.undo(); closeToast(toast.id); }}
    onAction={async () => { await toast.action.fn(); closeToast(toast.id); }} />;

  let view;
  if (!data || !obReady) view = <Shell route={route}><p class="muted">Loading…</p></Shell>;
  else if (showOb) view = <Onboarding data={data} key={ob?.step + (ob?.mode || '')} />;
  else if (route === 'accounts' && arg) view = <AccountDetail data={data} id={arg.split('?')[0]} />;
  else if (route === 'accounts') view = <Accounts data={data} />;
  else if (route === 'reports') view = <Reports data={data} />;
  else if (route === 'more') view = <Settings data={data} section={(arg || '').split('?')[0]} />;
  else if (route === 'history') view = <HistoryPage />;
  else if (route === 'scheduled') view = <Scheduled data={data} />;
  else if (route === 'forecast') view = <Forecast data={data} />;
  else if (route === 'debt') view = <Debt data={data} />;
  else if (route === 'grid') view = <Grid data={data} />;
  else if (route === 'about') view = <About />;
  else if (route === 'budgets' && hasBudgets()) view = <Budgets />;
  else if (route === 'setup') view = <Setup data={data} />;
  else if (route === 'badges') view = <Badges data={data} />;
  else if (route === 'recap') view = /[?&]year=/.test(hash) ? <YearRecap data={data} year={(hash.split('year=')[1] || '').slice(0, 4)} /> : <Recap data={data} month={(hash.split('month=')[1] || '').slice(0, 7)} />;
  else if (route === 'report') view = <Report data={data} month={(hash.split('month=')[1] || '').slice(0, 7)} />;
  else view = <Budget data={data} />;

  return (
    <UI.Provider value={ui}>
      <div inert={sheet || whatsNew || menu || pageInert ? true : undefined}>{view}</div>
      {data && !showOb && !['report', 'recap', 'budgets'].includes(route) && <BottomBar onMenu={() => setMenu(true)} inert={pageInert ? true : undefined} />}
      {menu && <Menu data={data} onClose={() => setMenu(false)} />}
      {data && !sheet && !showOb && canAddPurchases() && !['report', 'recap', 'about', 'budgets', 'more', 'badges', 'history', 'setup'].includes(route) && <button class="fab" aria-label="Add transaction" inert={pageInert ? true : undefined} onClick={() => ui.open({ account_id: route === 'accounts' && arg ? arg : undefined })}>+</button>}
      {away && <Away items={away} data={data} onClose={closeAway} covered={!!sheet} notice={toastInAway ? toastEl : null} capWaiting={id => captures().some(c => c.id === id)} onGo={h => { afterClose(() => nav(h)); closeAway(); }} />}
      {data && sheet && <QuickAdd data={data} opts={sheet} onClose={ui.close} />}
      {whatsNew && <WhatsNew since={whatsNew} onClose={() => setWhatsNew(null)} />}
      <DialogHost />
      {/* Not over "While you were away": it lists each category's Available now itself, and at a large
          font size the pill sat on its title. */}
      {delta && !toastInAway && (
        <div class="pillstack" role="status" key={delta.id}>
          {delta.lines.map(l => <CatPill {...l} />)}
        </div>
      )}
      {!toastInAway && toastEl}
    </UI.Provider>
  );
}

render(<App />, document.getElementById('app'));

// The Docker-served web app is a PWA. Inside the Android app the shell serves the files itself,
// so no service worker there (it would pin an old copy of the UI).
if (!isNative && import.meta.env.PROD && 'serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});

/**
 * The pill at the top after your change moves a category's money: its balance rolls from the old
 * amount to the new one like an odometer (down when spending, up when money comes back) and a
 * −$50.00 / +$50.00 tag pops in beside it. Digits are matched from the right, so $1,000.00 → $950.00 rolls cleanly.
 */
function CatPill({ icon, name, from, to }) {
  const a = fmt(from), b = fmt(to), up = to > from, n = Math.max(a.length, b.length);
  const A = a.padStart(n, ' '), B = b.padStart(n, ' ');
  return (
    <div class={'catpill ' + (up ? 'up' : 'down')}>
      <span class="ic" aria-hidden="true">{icon || '•'}</span>
      <span class="nm">{name}</span>
      <span class={'roll money' + (to < 0 ? ' neg' : '')} aria-label={b}>
        {[...B].map((ch, i) => A[i] === ch
          ? (ch === ' ' ? null : <span class="ch">{ch}</span>)
          : <span class="col" style={`animation-delay:${(n - i) * 35}ms`}>{up ? <><b>{A[i].trim() || '\u00a0'}</b><b>{ch.trim() || '\u00a0'}</b></> : <><b>{ch.trim() || '\u00a0'}</b><b>{A[i].trim() || '\u00a0'}</b></>}</span>)}
      </span>
      <span class="tag money">{up ? '+' : '−'}{fmt(Math.abs(to - from))}</span>
    </div>
  );
}
