// First run (new installs only): the welcome question, the quick tour, the way into the setup wizard,
// and on the app the "With my own server" steps (views/Onboarding.jsx draws them).
//
// Who sees it. Only a new install, on this device: no budget with anything in it, no server saved, and
// the per-device flag (localStorage FLAG_KEY, never synced; not the budget's own "setup:done") not set.
// Every install that already has something (including one upgraded from a version without this) gets
// the flag set silently the first time these screens run, so an existing user never sees the welcome.
// A budget added later from Choose a budget doesn't show it either: the flag is set by then.
// Browser: opened from a server, so already connected: no welcome question, just the tour for a new user
// (same rule, per browser), then today's setup wizard.
//
// Where it is. A stage ({ step, mode, … }) kept in localStorage STAGE_KEY while it runs, so the steps that
// reload the page (connecting to a server) or hand over to the setup wizard (#/setup) carry on afterwards.
// No imports from the rest of the app: tests load it on its own; main.jsx passes in what it needs.

export const FLAG_KEY = 'budget.onboarded';
export const STAGE_KEY = 'budget.onboard';

const ls = () => { try { return globalThis.localStorage || null; } catch { return null; } };
const read = k => { try { return ls()?.getItem(k) ?? null; } catch { return null; } };
const write = (k, v) => { try { v == null ? ls()?.removeItem(k) : ls()?.setItem(k, v); } catch {} };

/** What Settings' What's new remembered before this page started (the screens version each budget last ran). */
const SEEN_PREFIX = 'budget.seenVersion';
function seenVersions() {
  const out = [];
  try { const s = ls(); for (let i = 0; s && i < s.length; i++) { const k = s.key(i); if (k && k.startsWith(SEEN_PREFIX)) out.push(s.getItem(k)); } } catch {}
  return out.filter(Boolean);
}
// Read now, at import, before main.jsx's takeSeenVersion writes this version for a fresh install.
let seenAtStart = seenVersions();
/** Tests: read localStorage again as a fresh page would. */
export const reloadSeen = () => { seenAtStart = seenVersions(); };

/**
 * Whether this is a new install, from what's known about it (pure, for tests). facts:
 *   flag         the per-device flag is set (welcome seen, finished or skipped)
 *   used         the open budget has anything entered (accounts, transactions, budgeted months, scheduled
 *                items), finished or dismissed setup, or any change in its history
 *   savedServer  a server address is saved for it, or it's connected
 *   budgets      how many budgets this phone has (app); several = not new
 *   connected    any budget on the phone is connected to a server (app)
 *   upgraded     these screens' What's new already ran on an older version here (an upgrade)
 * Returns 'new' (show the welcome) or 'existing' (set the flag silently, never show it).
 */
export function installVerdict(f = {}) {
  if (f.flag) return 'existing';
  if (f.used || f.savedServer || f.connected || f.upgraded || (f.budgets || 0) > 1) return 'existing';
  return 'new';
}
/** An older screens version than this one ran here before (What's new remembers it per budget). */
export const wasUpgraded = (version, seen = seenAtStart, cmp = cmpVer) => seen.some(v => cmp(v, version) < 0);
export const cmpVer = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0); return 0; };

// ---- state -------------------------------------------------------------------------------------------
function savedStage() { try { const s = JSON.parse(read(STAGE_KEY) || 'null'); return s && typeof s.step === 'string' ? s : null; } catch { return null; } }
// { step, mode, ... } while onboarding runs (or waits for the setup wizard); a reload carries on from it.
let stage = savedStage();
let decided = false;
let resolveDecided;
const decidedP = new Promise(r => { resolveDecided = r; });
const subs = new Set();
const changed = () => { for (const f of subs) { try { f(stage); } catch {} } };

/** The flag: this device has been through (or past) the first run. */
export const onboarded = () => read(FLAG_KEY) === '1';
export const markOnboarded = () => write(FLAG_KEY, '1');
export const obStage = () => stage;
/** The first-run screens are showing (not while the setup wizard runs in between). */
export const obActive = () => !!stage && stage.step !== 'awaitSetup';
/** Resolves (true/false: onboarding showing) once the first-run check is done. */
export const obDecided = () => decidedP;
export const isDecided = () => decided;
export const onObChange = fn => { subs.add(fn); return () => subs.delete(fn); };

/** Starts or moves the first run on; kept so a reload carries on from here. */
export function setStage(s) {
  stage = s ? { ...s } : null;
  write(STAGE_KEY, stage ? JSON.stringify(stage) : null);
  changed();
}
/**
 * A last screen ("Your budget is ready", "You're connected") is showing: onboarding counts as done (the
 * flag set, the saved stage cleared, so a restart opens the app) while that screen stays on view.
 */
export function settleOnboarding() { markOnboarded(); write(STAGE_KEY, null); }
/** Done or skipped: the flag stays set, nothing more shows. */
export function endOnboarding() { markOnboarded(); setStage(null); }
/** Settings › About › Take the tour: the tour only (never the welcome or the connect choice). */
// It opens on a history entry of its own (a tap's), so Back from its first card returns to Settings.
export function replayTour(from = '#/budget', hist = globalThis.history) {
  try { hist?.pushState({ ob: 0 }, '', globalThis.location?.hash); } catch {}
  setStage({ step: 'tour', mode: 'replay', i: 0, from, based: true });
}
function finishDecision(active) { if (decided) return; decided = true; resolveDecided(active); changed(); }

/**
 * The first-run check, once per page (main.jsx, after the budget has loaded). facts(): resolves
 * installVerdict's facts (main.jsx gathers them; null = can't tell yet, e.g. the browser's first download
 * failed: nothing shows and the flag stays unset). native: running in the app.
 */
export async function decideOnboarding({ facts, native }) {
  if (decided) return obActive();
  if (stage) { finishDecision(obActive()); return obActive(); }
  if (onboarded()) { finishDecision(false); return false; }
  let f = null;
  try { f = await facts(); } catch { f = null; }
  if (decided) return obActive();
  if (!f) { finishDecision(false); return false; }
  if (installVerdict(f) === 'existing') { markOnboarded(); finishDecision(false); return false; }
  // New: the app asks how it'll be used; a browser (already on its server) goes straight to the tour.
  setStage(native ? { step: 'welcome' } : { step: 'tour', mode: 'browser', i: 0 });
  finishDecision(true);
  return true;
}
/** Tests: forget this page's state (as a reload would). */
export function resetForTest() { stage = savedStage(); decided = false; subs.clear(); }

/**
 * A pairing link (budget://pair, the QR scanned with the camera app) goes to the first run's pairing step
 * while the first run is open on an offline phone, except in the tour replayed from Settings or after
 * connecting; otherwise to Settings › Sync & server as before.
 */
export const takesPairLink = (st, local) => !!st && st.step !== 'awaitSetup' && !!local
  && st.mode !== 'replay' && st.mode !== 'server' && st.mode !== 'browser' && !['connected', 'ready'].includes(st.step);

// ---- tour ---------------------------------------------------------------------------------------------
export const TOUR = ['budget', 'quick', 'accounts', 'reports', 'tap'];
/** The tour's cards: tap-to-pay only where the app can capture Wallet purchases (captures.status says so). */
export const tourCards = canTap => TOUR.filter(c => c !== 'tap' || !!canTap);
/**
 * Where the tour goes after its last card (or Skip tour): the setup offer for a new user (app on this
 * phone, or a new browser), else out of the tour: 'setupIntro' | 'leave'.
 */
export const afterTour = mode => (mode === 'new' || mode === 'browser' ? 'setupIntro' : 'leave');

// ---- pairing ------------------------------------------------------------------------------------------
/**
 * Which error screen a failed pairing shows, from the app's message: 'code' (wrong, used or expired
 * code: 03e), 'reach' (no answer: 03f), 'nocode' (a server without pairing codes) or 'other' (the
 * message as it is, e.g. a changed screens key).
 */
export function pairErrorKind(message = '') {
  const m = String(message);
  if (/code isn't valid|codes work once|invalid code|isn.t valid/i.test(m)) return 'code';
  if (/no password yet|answered 404|answered 405/i.test(m)) return 'nocode';
  if (/too many tries/i.test(m)) return 'other';
  if (/unreachable|timed? ?out|timeout|failed to connect|connection refused|refused|unable to resolve|no route|network|ECONN|EHOST|ENET|connect(ion)? (reset|failed)|unknown ?host|SocketException|ConnectException|cleartext/i.test(m)) return 'reach';
  if (/enter your server.s address/i.test(m)) return 'reach';
  return 'other';
}
/** A pairing code as the server reads it (digits only): "123 456" and "123456" are the same code. */
export const pairCode = c => String(c || '').replace(/\D/g, '');
/**
 * pairErrorKind for a pairing with `code`, plus 'used': a code the server turned down after an earlier try
 * with it was dropped while out (Back, or replaced by this one). That try may have reached the server, and
 * codes work once, so the person needs a new code. dropped: the pairCode()s of those tries.
 */
export function pairFailKind(message, code, dropped) {
  const k = pairErrorKind(message);
  return k === 'code' && !!dropped && dropped.has(pairCode(code)) ? 'used' : k;
}
/**
 * Pairing again doesn't wait for one dropped by Back that's still out: the app cancels it (a newer
 * server.pair replaces an older one, which then never saves its answer). An older app finishes the older
 * one first and then saves the newer one over it. Either way the older one may have paired all the same
 * (home, away and device key saved) before the newer one began; what then happens to that, from the
 * newest pairing on the page (newest: { state: 'out' | 'took' | 'failed' | 'dropped' }, null for none):
 *   'now'   put it back now (no newer pairing, or the newer one didn't take: nothing of its own is saved)
 *   'owe'   a newer pairing is out: leave it, so the put-back can't undo that one; it's put back when
 *           that one ends without taking (or not at all if it takes)
 *   'none'  a newer pairing took: it saved after this one, so what's saved is its own
 */
export const droppedPairAction = (mine, newest) => (!newest || newest === mine ? 'now'
  : newest.state === 'out' ? 'owe' : newest.state === 'took' ? 'none' : 'now');
/**
 * The newest pairing ended (state 'took', 'failed' or 'dropped'), with a put-back owed by a dropped older
 * one ('owe' above) or none: whether to run that put-back now. A pairing that took keeps what it saved;
 * one dropped after pairing runs its own put-back (the same addresses from before), so the owed one goes
 * with it. A failed one saved nothing: the older pairing's put-back is due now.
 */
export const owedPutBack = (state, owed) => !!owed && state !== 'took' && state !== 'dropped';
/**
 * The pairings of one page (views/Onboarding.jsx doPair), newest last. putBack(start): a dropped pairing's
 * put-back (droppedPairing, queued with the other saves); an attempt begun with its own `putBack` in extra
 * uses that one. An attempt is { code, state, replaced, … }:
 *   begin(code, extra)  a new attempt; one still out is replaced (its answer never counts, its code may be used)
 *   settle(a, state)    a ended without pairing ('failed'), or took ('took'); true when it ran an owed put-back
 *   drop(a, start)      a paired but its answer is dropped (Back, or replaced): put back now, owe it, or not
 *   dropped             pairCode()s of tries dropped while out (pairFailKind 'used')
 */
export function pairTracker(putBack = () => {}) {
  let newest = null, owed = null;
  const dropped = new Set();
  const putFor = a => a.putBack || putBack;
  const settle = async (a, state) => {
    a.state = state;
    if (newest !== a) return false;
    const o = owed; owed = null;
    if (!owedPutBack(state, o)) return false;
    await o.put(o.start);
    return true;
  };
  return {
    dropped,
    begin(code, extra = {}) {
      if (newest && newest.state === 'out') { newest.replaced = true; dropped.add(pairCode(newest.code)); }
      newest = { ...extra, code, state: 'out' };
      return newest;
    },
    isNewest: a => newest === a,
    owed: () => owed,
    settle,
    async drop(a, start) {
      dropped.add(pairCode(a.code));   // it paired: the server has taken this code
      const act = droppedPairAction(a, newest);
      await settle(a, 'dropped');
      if (act === 'owe') owed = { start, put: putFor(a) };
      else if (act === 'now') await putFor(a)(start);
    },
  };
}
/**
 * The app's one pairing tracker, shared by every pairing screen and every time one is shown (Settings ›
 * Sync & server, the first run's pairing step): the app's server.pair has one attempt out at a time, so a
 * newer try from any of them (a screen left and opened again, or the other screen) replaces an older one
 * still out, and that one's answer ("Pairing was stopped: …" included) never counts or shows. Onboarding
 * begins its attempts with their own putBack (that screen's put-back); Settings has none to put back.
 */
export const appPairs = pairTracker();
// ---- away from home (Cloudflare) ----------------------------------------------------------------------
/**
 * After the home address works (paired, or connected by address): which screen comes next, from the away
 * address known (pairing's answer or typed) and server.test's answer: no away address → 'away' (the
 * Cloudflare question, 04); one that already lets this phone in → 'awayOk' (04b3); else 'awaySignIn' (04b,
 * with the address filled in).
 */
export const awayStep = (away, test) => (!away ? 'away' : test?.away?.status === 200 ? 'awayOk' : 'awaySignIn');
/**
 * "Set up by address" › Connect, from server.test's answer: 'reach' or 'refused' (stay, with that error;
 * refused: the server wants a pairing code), else on as awayStep says.
 */
export function addressOutcome(away, test) {
  const ok = !!test && ['home', 'away'].some(k => test[k]?.status === 200);
  if (!ok && !test?.away?.needsLogin) return [401, 403].includes(test?.home?.status) ? 'refused' : 'reach';
  return awayStep(away, test);
}
/**
 * "Skip for now" on Sign in for away: the away address to save again, or null to leave it. An address
 * typed on that screen goes; one the server gave at pairing (or saved before) stays, as in Settings.
 */
export const awayAfterSkip = (before, saved) => ((saved || '') !== (before || '') ? (before || '') : null);
/**
 * "Skip for now" on Sign in for away, for a service token saved on that screen (savedHere): the token
 * fields to save again (the Client ID from before onboarding; the secret cleared, unless one was saved
 * before, which can't be read back), or null to leave them (nothing saved here: one from before stays).
 * before: server.get's answer when the screen opened ({ cfClientId, hasSecret }).
 */
export const tokenAfterSkip = (before, savedHere) => (!savedHere ? null
  : { cfClientId: before?.cfClientId || '', ...(before?.hasSecret ? {} : { cfClientSecret: '' }) });
/**
 * Giving up on "Set up by address" (Back to pairing or the welcome, or "Use this phone only for now"):
 * the addresses to save again, or null. Ones typed (and saved by Test or Connect) only in onboarding go;
 * ones saved before onboarding began stay. before / saved: server.get's { home, away } then and now.
 */
export function addressAfterGiveUp(before, saved) {
  const home = awayAfterSkip(before?.home, saved?.home), away = awayAfterSkip(before?.away, saved?.away);
  return home === null && away === null ? null : { home: home ?? (saved?.home || ''), away: away ?? (saved?.away || '') };
}
/** The sign-in or token worked: server.test lets this phone in through the away address. */
export const awaySignedIn = test => test?.away?.status === 200;

// ---- putting back what the server steps saved ---------------------------------------------------------
// Kept with the stage (STAGE_KEY's undo), so a restart (force-stop) can put it back too:
//   start       server.get's answer before onboarding saved anything ({ home, away, cfClientId, hasSecret, … })
//   awayBefore  the away address known when the home address worked (pairing's answer or typed with it)
//   addr        Test / Connect on "Set up by address" saved the typed addresses
//   away        "Sign in for away" saved an away address (a sign-in tried, or Save token)
//   token       Save token saved a service token
//   signedIn    the away step signed in (keepAway): its away address stays, even past the address step
//   kept        what it signed in with (keepAway): { away, tok }, the "before" for any later away attempt
//   pairing     a pairing (server.pair) is out: it saves home and away when it works, so until its answer
//               is taken it counts as the address step's save (addr), also after a restart
/** What onboarding saved and may still have to put back (null: nothing kept). */
export const obUndo = () => stage?.undo || null;
/** Remembers what onboarding saved (or has put back), with the stage. Not a step change: no one is told. */
export function noteUndo(patch) {
  if (!stage) return;
  stage = { ...stage, undo: { ...(stage.undo || {}), ...patch } };
  write(STAGE_KEY, JSON.stringify(stage));
}
/**
 * Signed in for away ("Your away address works"): the away step's address and token are the user's now,
 * never put back. The native side keeps the sign-in (loginMethod, cfAppToken), which the web can't put
 * back, so taking the address away would leave a sign-in with no address. signedIn keeps it past the
 * address step too (that put-back still restores home).
 * away: the address it signed in with; tokenId: the Client ID of the service token that let it in (Save
 * token). Both become the "before" for a later attempt (Back, "Yes, I use Cloudflare", another address
 * or token that fails): leaving that puts this address (and token) back, not what came before signing in.
 * Without tokenId, a token saved on this attempt stays as it is (it was in place when the sign-in worked);
 * one kept from an earlier sign-in stays the baseline. No away (older callers): the address saved now stays.
 */
export function keepAway(away, tokenId) {
  const u = stage?.undo || {};
  const tok = tokenId ? { cfClientId: tokenId, hasSecret: true } : u.token ? { keep: true } : u.kept?.tok;
  const kept = away ? { away, ...(tok ? { tok } : {}) } : null;
  noteUndo({ away: false, token: false, signedIn: true, ...(kept ? { kept } : {}) });
}
/**
 * Leaving a server step without finishing it: the server.set patch that puts back what it saved, and the
 * marks that clears, or null (nothing to do). leaving.addr: out past "Set up by address" (that takes the
 * away step with it); leaving.away: out of "Sign in for away" without being signed in (Back, Skip for
 * now, "No, just at home"). saved: server.get's answer now. Leaving past the address step takes the away
 * step's marks with it: server.set rewrites cfClientId each time, so a token saved here would otherwise
 * ride along on the address step's own put-back. Once signed in (u.kept), what it signed in with is the
 * "before" for the away address and token; home still goes back to u.start.
 */
export function undoPatch(u, saved = {}, leaving = {}) {
  if (!u) return null;
  const addr = !!(leaving.addr && (u.addr || u.pairing)), away = !!((leaving.addr || leaving.away) && u.away), token = !!((leaving.addr || leaving.away) && u.token);
  if (!addr && !away && !token) return null;
  const patch = {};
  const keptAway = u.kept?.away ?? (u.signedIn ? saved.away : undefined);
  if (addr) { const a = addressAfterGiveUp(keptAway !== undefined ? { ...u.start, away: keptAway } : u.start, saved); if (a) Object.assign(patch, a); }
  if (away && !('away' in patch)) { const a = awayAfterSkip(u.kept ? u.kept.away : addr ? u.start?.away : u.awayBefore, saved.away); if (a !== null) patch.away = a; }
  // The token that signed in: its Client ID back (the secret is the caller's to add, it can't be read back).
  const tok = u.kept?.tok;
  if (token && !tok?.keep) Object.assign(patch, tokenAfterSkip(tok || u.start, true));
  return { patch: Object.keys(patch).length ? patch : null, clear: { ...(addr ? { addr: false, ...(u.pairing ? { pairing: false } : {}) } : {}), ...(away ? { away: false } : {}), ...(token ? { token: false } : {}) } };
}
/**
 * A put-back's token fields, ready for server.set. A Client ID going back needs its secret with it: Save
 * token overwrote the stored secret, and server.get can't read one back. good: { id, secret } of the token
 * that signed in on this page (Save token). Without it (after a restart, or another Client ID) the good ID
 * would go back with the failed token's secret: it looks set, but away answers 401. So the token is
 * cleared instead (ID and secret); the away address stays. A patch with its own secret, or no Client ID
 * (clearing, or not about the token), goes as it is.
 */
export const tokenSecret = (p, good) => (!p || !p.cfClientId || 'cfClientSecret' in p ? p
  : good && good.id === p.cfClientId && good.secret ? { ...p, cfClientSecret: good.secret } : { ...p, cfClientId: '', cfClientSecret: '' });
/**
 * A pairing whose answer came after Back (dropped: no screen of its own) still saved home and away on the
 * native side (and its device key, which only pairing again replaces: server.set can't remove it). What
 * to put back then: { patch } the addresses from before onboarding (start; null: nothing changed), or
 * { mark } on a step past the home address again (its own put-back takes them: addr), or nothing (patch
 * null) once this phone has connected meanwhile (not local): then what's saved is the user's. Unlike
 * undoNow, also once the "On this phone" path has set the flag (the setup wizard): the user chose no server.
 * saved: server.get's answer now.
 */
export function droppedPairing(start, saved = {}, { local = true, pastHome = false } = {}) {
  if (!local) return { patch: null };
  if (pastHome) return { patch: null, mark: true };
  return { patch: addressAfterGiveUp(start || {}, saved) };
}
/**
 * undoPatch, for the stage kept now: only while a new install is still in onboarding's own steps. Never
 * once the flag is set (onboarding finished, or an existing user), nor after connecting (the last screens
 * or the setup wizard): then what's saved is the user's.
 */
export function undoNow(saved, leaving) {
  if (onboarded() || !stage || stage.mode === 'replay' || ['connected', 'ready', 'awaitSetup'].includes(stage.step)) return null;
  return undoPatch(stage.undo, saved, leaving);
}
/**
 * Connecting without the setup wizard reloads the page into "You're connected". Android's WebView only
 * goes Back to entries a tap added, and the page's first entry has none below it, so Back there closed
 * the app. So the reload happens one entry up, on onboarding's first (a tap's), made the app's Budget
 * entry ({ page, depth 0 }, main.jsx): Back from "You're connected" then lands on the first entry, Budget.
 * From onboarding depth `d`: the depth to go back to first, and that entry's new state and address, or
 * null (no entry of a tap's to keep: the first entry, as before).
 */
export const connectedEntry = d => (d >= 1 ? { to: 1, state: { page: true, depth: 0 }, hash: '#/budget' } : null);

/** A message that runs into another sentence: ends with a full stop ("…answered 404" → "…answered 404."). */
export const sentence = m => { const t = String(m || '').trim(); return !t || /[.!?…]$/.test(t) ? t : t + '.'; };
/** "http://192.168.1.20:8085" → "192.168.1.20:8085" (the busy line and summaries). */
export const shortAddress = u => String(u || '').trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');

// ---- summaries ----------------------------------------------------------------------------------------
const FREQ = { weekly: 'every week', biweekly: 'every 2 weeks', monthly: 'every month', yearly: 'every year' };
const names = (list, n = 3) => (list.length <= n + 1 ? list.join(', ') : `${list.slice(0, n).join(', ')} and ${list.length - n} more`);
/**
 * The "Your budget is ready" rows, from loadAll()'s data: what the setup wizard (or anyone) added.
 * [{ k: icon, b: bold line, s: small line }]; rows with nothing in them are left out.
 */
export function setupSummary(data, fmtDate = d => d) {
  const rows = [];
  const accts = (data.accounts || []).filter(a => !a.deleted && !a.closed);
  if (accts.length) rows.push({ k: '🏦', b: accts.length === 1 ? '1 account' : `${accts.length} accounts`, s: names(accts.map(a => a.name)) });
  const sched = (data.scheduled || []).filter(s => !s.deleted);
  const pay = sched.find(s => s.amount > 0 && !s.transfer_to);
  if (pay) rows.push({ k: '💵', b: `${pay.payee || 'Paycheck'} ${FREQ[pay.frequency] || ''}`.trim(), s: pay.next_date ? `Next on ${fmtDate(pay.next_date)}` : '' });
  const bills = sched.filter(s => s.amount < 0 && !s.transfer_to);
  if (bills.length) {
    const cats = new Set(bills.map(b => b.category_id).filter(Boolean));
    const withTargets = (data.categories || []).some(c => cats.has(c.id) && c.target);
    rows.push({ k: '🧾', b: `${bills.length === 1 ? '1 bill' : `${bills.length} bills`}${withTargets ? ', with targets' : ''}`, s: names(bills.map(b => b.payee)) });
  }
  const billCats = new Set(bills.map(b => b.category_id));
  const everyday = (data.categories || []).filter(c => !c.deleted && c.target && !billCats.has(c.id));
  if (everyday.length) rows.push({ k: '🎯', b: everyday.length === 1 ? '1 everyday target' : `${everyday.length} everyday targets`, s: names(everyday.map(c => c.name)) });
  return rows;
}
