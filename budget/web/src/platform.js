// Where the UI is running. Inside the Android app the shell injects window.BudgetNative
// (see android/.../Bridge.kt); in a browser the page was served by the Docker server.
//
// Modes:
//   local  — Android default. Data lives only in this device's IndexedDB; no server, no sync.
//   server — browser on the Docker server, or the Android app after the user opts in.
const N = typeof window !== 'undefined' ? window.BudgetNative : undefined;
export const isNative = !!N;
/** Version of the native bridge. A UI bundle that needs a newer bridge must not be loaded. */
export const BRIDGE_VERSION = N ? Number(N.bridgeVersion()) : 0;

// ---- budgets ---------------------------------------------------------------------
// App: several budgets on the phone (bridge v4), each offline or connected to a budget on a
// server. Browser: the budgets stored on the server it came from (never browser-only data;
// the browser just caches them). Each budget has its own IndexedDB cache; "main" keeps "budget".
const SRV_KEY = 'budget.serverBudget';   // browser: which server budget is open (null = your main one)
const webPick = () => { try { return localStorage.getItem(SRV_KEY) || null; } catch { return null; } };
const webOpen = hh => { try { hh ? localStorage.setItem(SRV_KEY, hh) : localStorage.removeItem(SRV_KEY); } catch {} location.assign(location.pathname + '?budget=' + (hh || 'main') + '#/budget'); };

export const budgetId = () => (N ? (typeof N.getBudget === 'function' ? N.getBudget() : 'main') : webPick() ? 'srv-' + webPick() : 'main');
export const mode = () => (N ? N.getMode() : 'server');
/** A localStorage key for the open budget only ("<base>.<budget id>"); just `base` if the id is unknown. */
export const budgetKey = base => { let id = null; try { id = budgetId(); } catch {} return id ? base + '.' + id : base; };
export const budgetDbName = () => (budgetId() === 'main' ? 'budget' : 'budget-' + budgetId());
export const hasBudgets = () => !N || BRIDGE_VERSION >= 4;
/** Bridge v5: phone budgets can be tied to a particular budget on the server. */
export const hasServerBudgets = () => !N || BRIDGE_VERSION >= 5;
/** The server budget requests should go to (browser only; the app's shell adds its own header). */
export const webServerBudget = () => (N ? null : webPick());

// ---- the one server budget behind this budget's data (v1.73.5) ---------------------
// A request without a budget header goes to whatever is the person's main budget on the server *now*
// (auth.js pick()). If that budget is deleted (or unshared) the server quietly answers for the next one,
// and a copy downloaded from the old one must never sync into it. So every copy is bound to one id:
// store.js keeps it in the budget's database (meta "serverBudget"), the app pins it in the shell
// (server.set serverBudget, sent as X-Budget), and the browser sends it with every request.
let webBound = null;
/** Browser, your main budget: the server budget its cached copy belongs to (sent as x-budget). */
export const setWebBound = id => { webBound = id ? String(id) : null; };
export const webBoundBudget = () => (N ? null : webBound);
/**
 * Which budget the server answers for right now, from /api/me's `budget`: {id, status}. id is null when
 * the answer names none (status 401 signed out, 404 no such budget, 0 unreachable, …).
 */
export const currentServerBudget = () => apiFetch('/api/me', { anyBudget: true }).then(async r => {
  const j = await r.json().catch(() => null);
  return { id: r.ok && meFromBody(j) && typeof j.budget === 'string' && j.budget ? j.budget : null, status: r.status };
}, () => ({ id: null, status: 0 }));
/** App (bridge 5+): the server budget this phone budget is pinned to, '' when it follows your main one. */
export const pinnedServerBudget = () => (N && hasServerBudgets() ? callNative('server.get').then(c => String(c?.serverBudget || '')) : Promise.resolve(''));
/**
 * server.set arguments that change only which server budget this phone budget syncs with. server.set
 * always rewrites the home and away addresses and the service-token id (a missing one is cleared), so
 * they go back exactly as server.get reported them; the secret is left out, which keeps it.
 */
export const pinArgs = (cfg, id) => ({ home: cfg?.home || '', away: cfg?.away || '', cfClientId: cfg?.cfClientId || '', serverBudget: String(id) });
const setPin = async id => { await callNative('server.set', pinArgs(await callNative('server.get'), id)); return true; };
/** Pin this phone budget to server budget `id` (bridge 5+; the shell sends it as X-Budget from now on). */
export const pinServerBudget = id => (N && hasServerBudgets() && id ? setPin(id) : Promise.resolve(false));
/** Only while connecting (offline mode, nothing syncs): forget an old pin, so the server answers for your main budget. */
export const clearServerBudgetPin = () => (N && hasServerBudgets() ? setPin('') : Promise.resolve(false));

const api = async (path, opts = {}) => {
  const r = await apiFetch(path, { ...opts, headers: { 'content-type': 'application/json', ...(opts.headers || {}) } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Server answered ' + r.status);
  return j;
};
/** Budgets stored on the server (as the app or browser can reach it). */
export const serverBudgets = () => api('/api/budgets');
export const createServerBudget = name => api('/api/budgets', { method: 'POST', body: JSON.stringify({ name }) });

export const listBudgets = async () => {
  if (N) return callNative('budgets.list');
  const r = await serverBudgets();
  const pick = webPick();
  return { active: pick && r.list.some(b => b.id === pick) ? 'srv-' + pick : 'main', list: r.list.map(b => ({ id: b.id === r.main ? 'main' : 'srv-' + b.id, server: b.id, name: b.name, mode: 'server', role: b.role, accounts: b.accounts, transactions: b.transactions, updated_at: b.updated_at })) };
};
/** opts (app, bridge v5): { server: <server budget id> } adds a budget connected like the open one. */
export const createBudget = async (name, opts = {}) => {
  if (N) return callNative('budgets.create', { name, ...opts });
  const b = await createServerBudget(name);
  webOpen(b.id);
  return { id: 'srv-' + b.id };
};
export const switchBudget = async id => (N ? callNative('budgets.switch', { id }) : webOpen(id === 'main' ? null : id.replace(/^srv-/, '')));
/** Bridge v7: offline budgets can be put on the server from Choose a budget. */
export const hasPutOnline = () => BRIDGE_VERSION >= 7;
export const linkServer = (id, from) => callNative('budgets.linkServer', { id, from });
/** One-shot instruction for a budget to carry out when it next opens ('online' | 'offline'). */
export const setPendingAction = (id, act) => { try { localStorage.setItem('budget.pending.' + id, act); } catch {} };
export const peekPendingAction = () => { try { return localStorage.getItem('budget.pending.' + budgetId()); } catch { return null; } };
export const takePendingAction = () => { try { const k = 'budget.pending.' + budgetId(), v = localStorage.getItem(k); localStorage.removeItem(k); return v; } catch { return null; } };
export const renameBudget = async (id, name, server) => {
  if (N) return callNative('budgets.rename', { id, name });
  if (!name.trim()) return;
  return api('/api/budgets/' + server, { method: 'PATCH', body: JSON.stringify({ name }) });
};
/** Deletes a budget that isn't open. App: from this phone only. Browser: from the server (after a backup). */
export async function deleteBudget(id, server) {
  if (id === 'main' || id === budgetId()) throw new Error('Switch to another budget before deleting this one');
  await new Promise((res, rej) => { const r = indexedDB.deleteDatabase('budget-' + id); r.onsuccess = res; r.onerror = () => rej(r.error); r.onblocked = res; });
  if (N) return callNative('budgets.delete', { id });
  return api('/api/budgets/' + server, { method: 'DELETE', body: JSON.stringify({ confirm: 'YES' }) });
}
export const isLocal = () => mode() === 'local';

// ---- async calls into the shell ---------------------------------------------------
// JS -> native: N.call(id, method, argsJson). Native -> JS: window.__nativeResolve(id, ok, resultJson).
let seq = 0;
const waiting = new Map();
if (N) {
  window.__nativeResolve = (id, ok, json) => {
    const w = waiting.get(id); if (!w) return;
    waiting.delete(id);
    let v = null; try { v = json ? JSON.parse(json) : null; } catch { v = json; }
    ok ? w.resolve(v) : w.reject(new Error((v && v.message) || String(v || 'native call failed')));
  };
}
export function callNative(method, args = {}) {
  if (!N) return Promise.reject(new Error('Not running in the app'));
  const id = ++seq;
  return new Promise((resolve, reject) => { waiting.set(id, { resolve, reject }); N.call(id, method, JSON.stringify(args)); });
}

// ---- events pushed from the shell ---------------------------------------------
// The shell calls window.__nativeEvent(name, json), e.g. 'capture' when a Wallet payment arrives.
const handlers = {};
export const onNative = (name, fn) => { (handlers[name] ||= new Set()).add(fn); return () => handlers[name].delete(fn); };
if (N) window.__nativeEvent = (name, json) => { let v = null; try { v = json ? JSON.parse(json) : null; } catch {} (handlers[name] || []).forEach(fn => fn(v)); };

// ---- server API ------------------------------------------------------------------
/** fetch() for /api/*. In the app the shell makes the request (it holds the server URL and sign-in). */
/**
 * opts.anyBudget (browser): leave out the budget header, so the server answers for your main budget as it
 * is now (currentServerBudget). The app's shell always sends its own pinned budget, if any.
 */
export async function apiFetch(path, opts = {}) {
  if (!N) {
    const { anyBudget, ...o } = opts;
    const hh = anyBudget ? null : webPick() || webBound;
    return fetch(path, hh ? { ...o, headers: { ...(o.headers || {}), 'x-budget': hh } } : o);
  }
  // Offline mode never syncs; the only calls made then are while connecting (Settings → Your own server).
  const r = await callNative('http', { method: opts.method || 'GET', path, body: opts.body ?? null, contentType: opts.headers?.['content-type'] || null });
  if (r.status === 0) throw new TypeError(r.error || 'Server unreachable');
  if (r.needsLogin) return new Response(JSON.stringify({ error: 'unauthenticated', needsLogin: true }), { status: 401, headers: { 'content-type': 'application/json' } });
  return new Response(r.body, { status: r.status, headers: { 'content-type': r.contentType || 'application/json' } });
}
/**
 * /api/me's answer, only when it names a signed-in person: {user, auth, ...} or null. The server can also
 * answer {"error":"unauthenticated","needsLogin":true} (a phone whose sign-in or key is no longer valid)
 * or another error body, and those have no user.
 */
export const meFromBody = body => (body && typeof body === 'object' && !Array.isArray(body) && body.user && typeof body.user === 'object' ? body : null);
/** Who /api/me says is signed in, for display: email, else name, else ''. Never throws. */
export const meLabel = me => String(me?.user?.email || me?.user?.name || '');
/**
 * Ask the server who is signed in: {me, signedOut, missing, status}. me is meFromBody's result.
 * signedOut: the server refused the sign-in (401: no session or device key, a removed person, no or a bad
 * Cloudflare token, password not created yet; 403: refused by name, e.g. not through Cloudflare). The app's
 * shell turns its own "needs a Cloudflare sign-in" into a 401 too (apiFetch).
 * missing: the server accepted the sign-in but doesn't have the budget this request asked for (404
 * {"error":"no such budget"}, auth.js pick()): the phone or browser IS signed in. Any other answer without a
 * user (a 5xx, or a 404 that isn't the server's own) is neither; status says what came back.
 * Rejects only when unreachable.
 */
export const fetchMe = () => apiFetch('/api/me').then(async r => {
  const j = await r.json().catch(() => null);
  const me = meFromBody(j);
  return { me, signedOut: !me && (r.status === 401 || r.status === 403), missing: !me && r.status === 404 && j?.error === 'no such budget', status: r.status };
});
/**
 * The Sync card's line when /api/me named nobody. r: fetchMe's last result (null before any answer or while
 * unreachable); needsLogin: syncState.needsLogin.
 */
export const meStateLabel = (r, needsLogin = false) => {
  if (r?.signedOut) return 'Not signed in';
  if (r?.missing) return 'Connected';   // signed in; the sync error line says the budget isn't there
  if (needsLogin) return 'Not signed in';
  if (r?.status) return 'Server error ' + r.status;
  return 'Not connected to server';
};

// ---- device helpers --------------------------------------------------------------
export function haptic(kind = 'tap') {
  if (kind === 'tap' && !tapHaptics()) return;
  try {
    if (N) return N.haptic(kind);
    if (navigator.vibrate) navigator.vibrate(kind === 'success' ? [12, 40, 12] : kind === 'warn' ? [40] : 10);
  } catch {}
}

// ---- tap feedback ---------------------------------------------------------------
// Every tap on something pressable gives a short vibration (per-device setting, on by default).
// Uses Android's touch feedback, so no vibrate permission and it follows the system setting.
const HAPTICS_KEY = 'budget.haptics';
export const tapHaptics = () => { try { return localStorage.getItem(HAPTICS_KEY) !== '0'; } catch { return true; } };
export const setTapHaptics = on => { try { localStorage.setItem(HAPTICS_KEY, on ? '1' : '0'); } catch {} };
const PRESSABLE = 'button, a[href], select, summary, label.check, input[type=checkbox], input[type=radio], .chip, .mitem, .pick, .banner, .bbar, [role=button]';
if (typeof document !== 'undefined') {
  document.addEventListener('click', e => {
    const el = e.target.closest && e.target.closest(PRESSABLE);
    if (el && !el.disabled && el.getAttribute('aria-disabled') !== 'true' && tapHaptics()) haptic('tap');
  }, true);
}

// ---- hide balances (privacy mode, per device) -------------------------------------
// Blurs every amount (class .money) until switched off; press and hold an amount to peek.
const HIDE_KEY = 'budget.hideMoney';
export const moneyHidden = () => { try { return localStorage.getItem(HIDE_KEY) === '1'; } catch { return false; } };
export function setMoneyHidden(on) {
  try { localStorage.setItem(HIDE_KEY, on ? '1' : '0'); } catch {}
  if (typeof document !== 'undefined') document.documentElement.classList.toggle('hide-money', on);
  if (typeof window !== 'undefined') dispatchEvent(new Event('budget:privacy'));   // the home-screen widget follows it
}
/** A press on a hidden amount held at least this long is a peek, not a tap: the click after it is dropped. */
export const PEEK_MS = 350;
/**
 * Press and hold to peek. A peek never counts as a tap on what holds the amount (a category picker
 * tile, a row): with a mouse the browser clicks on release however long the press, so the click right
 * after a held peek is swallowed. Touch already drops it (a long press isn't a tap). Returns the
 * handlers, for the test.
 */
export function installPeek(doc, now = () => Date.now()) {
  let down = null, swallowUntil = 0;
  const clear = () => doc.querySelectorAll('.money.peek').forEach(m => m.classList.remove('peek'));
  const onDown = e => {
    swallowUntil = 0; down = null;
    const m = e.target?.closest && e.target.closest('.money');
    if (!m || !doc.documentElement.classList.contains('hide-money')) return;
    m.classList.add('peek'); down = now();
  };
  const onUp = () => { if (down !== null && now() - down >= PEEK_MS) swallowUntil = now() + 600; down = null; clear(); };
  const onCancel = () => { down = null; clear(); };
  const onClick = e => { if (swallowUntil && now() <= swallowUntil) { swallowUntil = 0; e.preventDefault(); e.stopPropagation(); } };
  doc.addEventListener('pointerdown', onDown, true);
  doc.addEventListener('pointerup', onUp, true);
  doc.addEventListener('pointercancel', onCancel, true);
  doc.addEventListener('pointerleave', clear, true);
  doc.addEventListener('click', onClick, true);
  return { onDown, onUp, onCancel, onClick };
}
/**
 * Android's font size reaches the WebView as text zoom, which enlarges text but not em or px lengths,
 * so a blur sized in em stays small on big digits. --tz (1 normally, 2 at the largest font) scales it.
 */
function measureTextZoom() {
  try {
    const s = document.createElement('span');
    s.style.cssText = 'position:absolute;visibility:hidden;font-size:100px;line-height:1';
    s.textContent = 'x';
    (document.body || document.documentElement).appendChild(s);
    const z = parseFloat(getComputedStyle(s).fontSize) / 100;
    s.remove();
    document.documentElement.style.setProperty('--tz', String(z > 0 ? Math.round(z * 100) / 100 : 1));
    document.documentElement.classList.toggle('tz-big', z > 1);   // for layouts that only change with larger text
  } catch {}
}
if (typeof document !== 'undefined') {
  document.documentElement.classList.toggle('hide-money', moneyHidden());
  installPeek(document);
  measureTextZoom();
  addEventListener('resize', measureTextZoom);
  // Another tab of the browser version switched it.
  addEventListener('storage', e => { if (e.key === HIDE_KEY) { document.documentElement.classList.toggle('hide-money', moneyHidden()); dispatchEvent(new Event('budget:privacy')); } });
}

/** Bridge v8: app lock with the phone's screen lock. */
export const hasAppLock = () => BRIDGE_VERSION >= 8;
export const lockSettings = () => callNative('lock.get');
export const setLock = s => callNative('lock.set', s);

/** Bridge v12: pair with a server (AUTH_MODE=password) using its QR or 6-digit code. */
export const hasPairing = () => BRIDGE_VERSION >= 12;
/**
 * server.pair arguments. k: the server's screens-key fingerprint from a pairing link (budget://pair?…&k=…), sent only when present.
 * cancellable: the caller tracks its attempts (onboarding.js pairTracker), so when a newer server.pair replaces
 * this one the app may reject it at once ("Pairing was stopped: …"); without it the app holds the replaced
 * call's reply and answers it with the newest attempt's result. Apps before it ignore the extra arg.
 */
export const pairArgs = (url, code, away, k, cancellable) => ({ url, code, away: away || '', ...(k ? { k: String(k) } : {}), ...(cancellable ? { cancellable: true } : {}) });
export const pairServer = (url, code, away, k, cancellable) => callNative('server.pair', pairArgs(url, code, away, hasSignedScreens() ? k : '', cancellable));   // older apps never see k
export const takeLaunchPair = () => (hasPairing() ? callNative('pair.takeLaunch') : Promise.resolve(null));
/** The server's AUTH_MODE ("open", "password", "cloudflare", "local") from its public /healthz, or null if unknown. */
export const serverAuthMode = () => apiFetch('/healthz').then(r => (r.ok ? r.json() : null))
  .then(j => (j && typeof j.auth === 'string' ? j.auth : null)).catch(() => null);
/**
 * Whether this budget gets into its server with a key from pairing. server.get's `paired` (true when the
 * phone holds a device key) when the app reports it; else a server in password mode means it does.
 */
export const isCodePaired = (cfg, auth) => (typeof cfg?.paired === 'boolean' ? cfg.paired : auth === 'password');
/**
 * Settings › Sync & server offers "Pair (again) with a code" where pairing can work: the phone holds a
 * device key (code-paired), or the server is known to use passwords. While the server's mode is unknown
 * (not looked up yet, /healthz failing, unreachable) a budget the app reports as not code-paired isn't
 * offered it (it would flash behind "Connected" on an open server). Apps before bridge 13 don't report
 * `paired`: for them unknown still offers it, the only way a code-paired phone whose server stopped
 * answering (moved address) could pair again.
 */
export const offersPairing = (cfg, auth) => hasPairing()
  && (cfg?.paired === true || auth === 'password' || (!auth && typeof cfg?.paired !== 'boolean'));
/**
 * What the "sign in again" banner does when the server turns this phone away:
 *   "signin":   sign in through the away address (Cloudflare) again, as before;
 *   "pair":     no away address and the phone pairs by code: its key isn't accepted any more (a reset
 *               server, or the phone was removed), so it pairs again (signing in needs an away address);
 *   "settings": neither works from here: Settings › Sync & server, where the addresses are.
 */
export const signInFix = (cfg, auth) => {
  if (cfg?.away) return 'signin';
  if (hasPairing() && (isCodePaired(cfg, auth) || auth === 'password')) return 'pair';
  return 'settings';
};

/** Bridge v13: the server signs its screens and the phone pins its key (UiBundles.kt / ScreensKey.kt). */
export const hasSignedScreens = () => BRIDGE_VERSION >= 13;
/**
 * How a screens key is shown to people, everywhere (phone, browser, the server's Pair a phone page):
 * the first 20 hex digits of its keyId, lowercase, in groups of 4 ("ab12 cd34 ef56 0789 abcd").
 * '' for anything that isn't a key.
 */
export const keyFingerprint = keyId => {
  const h = typeof keyId === 'string' ? keyId.trim().toLowerCase() : '';
  return /^[0-9a-f]{20,}$/.test(h) ? h.slice(0, 20).match(/.{4}/g).join(' ') : '';
};
const keyOrNull = k => (keyFingerprint(k) ? k.trim().toLowerCase() : null);
const viaOrNull = v => (v === 'http' || v === 'https' ? v : null);
/**
 * ui.info's screens-key part: { keyState, keyId, seenKeyId, seenVia }, or null on older apps and in a browser.
 * keyState: "pinned" | "unpinned" | "mismatch" | "unsigned". keyId: the key this budget trusts.
 * seenKeyId: the different key the server offered at the last mismatch. seenVia: "http" | "https" | null,
 * how that key reached the phone.
 */
export const screensKeyInfo = () => (N && hasSignedScreens()
  ? callNative('ui.info').then(r => (r ? { keyState: r.keyState || null, keyId: keyOrNull(r.keyId), seenKeyId: keyOrNull(r.seenKeyId), seenVia: viaOrNull(r.seenVia) } : null))
  : Promise.resolve(null));
export const screensKeyState = () => screensKeyInfo().then(r => r?.keyState || null);
/**
 * The screens-key "mismatch" note. "Your data still syncs" only when the last sync worked (syncState from
 * store.js: a lastSync, no lastError, no needsLogin); otherwise that sentence is left out.
 */
export const mismatchNoteText = sync =>
  "This server's screens key changed, so screen updates from it are paused." +
  (sync && sync.lastSync && !sync.lastError && !sync.needsLogin ? ' Your data still syncs.' : '');
/** "Trust the new key" is only offered for a mismatch where the app knows which key the server sent. */
export const canTrustNewKey = info => info?.keyState === 'mismatch' && !!keyOrNull(info.seenKeyId);
/**
 * The confirmation before trusting it: both keys, and where to check which one the server really has.
 * seenVia "http": the key came over plain http on the network, where anyone on it could have sent it,
 * so it mustn't be checked over http either.
 */
export const trustKeyMessage = (keyId, seenKeyId, seenVia) =>
  'Screen updates from your server are now signed with a different key. That happens when you reset or move your server, ' +
  "but it's also what someone else's server would look like.\n\n" +
  `Key this budget trusts: ${keyFingerprint(keyId) || 'none'}\n` +
  `Key your server sent now: ${keyFingerprint(seenKeyId)}\n\n` +
  "Compare it with the key on your server's https (away) address in a browser (Settings › Sync & server or Pair a phone), " +
  'or in the server\'s log ("Screens key: …"). Only continue if it shows the new key.' +
  (seenVia === 'http' ? '\n\nThis new key reached the phone over plain http on your network, so check it on your https address or in the server log, not over http.' : '');
/** After trusting a new key for a budget paired with a code: pairing again is what re-pins it. */
export const PAIR_AGAIN_MESSAGE = 'Key approved. Now pair this phone again: in your server\'s browser page open Settings › Sync & server › Pair a phone, then scan the code or type it here.';
/**
 * Re-pin to exactly the key the server offered (seenKeyId from ui.info); the app refuses any other.
 * {ok} (re-pinned), {ok, pairAgain} (a budget paired with a code: approved, pair again to re-pin) or
 * {ok:false, message}. Without a key, asks nothing.
 */
export const trustNewScreensKey = seenKeyId => (keyOrNull(seenKeyId)
  ? callNative('ui.trustNewKey', { keyId: keyOrNull(seenKeyId) })
  : Promise.resolve({ ok: false, message: "The app doesn't know which new key your server sent yet. Try the screen update again first." }));
/**
 * The whole "Trust the new key" flow (Settings › Sync & server), with the UI passed in:
 * ask (safe, both keys) → ui.trustNewKey with exactly the key asked about → either pair again
 * (tell PAIR_AGAIN_MESSAGE, then pairAgain() opens the pairing form) or install the screens (update()).
 * Resolves 'cancelled' | 'refused' | 'pairAgain' | 'trusted'.
 */
export async function trustNewKeyFlow(info, { ask, tell, update, pairAgain }) {
  if (!canTrustNewKey(info)) return 'refused';
  const seen = info.seenKeyId;
  if (!(await ask(trustKeyMessage(info.keyId, seen, info.seenVia), { title: 'Trust the new key?', ok: 'Trust the new key', safe: true, danger: true }))) return 'cancelled';
  const r = (await trustNewScreensKey(seen)) || {};
  if (!r.ok) { await tell(r.message || "Couldn't trust the new key.", { title: 'Trust the new key' }); return 'refused'; }
  if (r.pairAgain) { await tell(PAIR_AGAIN_MESSAGE, { title: 'Pair again' }); pairAgain?.(); return 'pairAgain'; }
  await update?.();   // installs the screens signed with it (or explains why not)
  return 'trusted';
}

/**
 * server.pair's answer: otherServers means this budget now trusts a server no other budget on the phone
 * uses. Its screens run with every budget's data, so say so. null otherwise.
 */
export const otherServersNotice = (r, url) => {
  if (!r?.otherServers) return null;
  const where = [r.home, r.away].filter(Boolean).join(' · ') || String(url || '').trim() || 'this server';
  return `This budget now uses screens from ${where}. Screens from a server can see every budget on this phone, ` +
    "so only link servers you trust. Disconnect this budget if you don't trust it.";
};

/** The question before installing screens from a server no other budget on the phone uses. */
export const CONFIRM_NEW_SERVER_MESSAGE = "Install screens from this server? Its screens can see every budget on this phone, not just this one. Only continue if you trust this server.";
/** That question with the key the server signs its screens with, so it can be checked first. */
export const confirmNewServerMessage = keyId => CONFIRM_NEW_SERVER_MESSAGE +
  `\n\nServer's screens key: ${keyFingerprint(keyId)} (compare it with your server's log or its https page).`;
/**
 * ui.update, asking first when the app says the screens come from a new server ({confirmNewServer, keyId}):
 * only after confirm() resolves true is ui.update called again with {confirmNewServer:true, keyId}, the
 * exact key the question showed. The app installs only if the server still has that key; if it changed
 * meanwhile the app answers confirmNewServer again with the new keyId, and that's asked about again
 * (never confirmed without asking). Declining resolves {ok:false, cancelled:true}. Errors come back as
 * {ok:false, message}.
 */
export async function runScreensUpdate(confirm) {
  const call = args => callNative('ui.update', args).catch(e => ({ ok: false, message: e.message })).then(r => r || {});
  let r = await call();
  for (let asked = 0; !r.ok && r.confirmNewServer; asked++) {
    const keyId = keyOrNull(r.keyId);
    if (!keyId || asked >= 3) return { ok: false, message: "Your server's screens key keeps changing, so the app can't check it. Try again later." };
    if (!(await confirm(confirmNewServerMessage(keyId)))) return { ok: false, cancelled: true };
    r = await call({ confirmNewServer: true, keyId });
  }
  return r;
}

/**
 * The "Update ready" banner, hidden for one server version after updating to it was refused because
 * the server's screens can't be checked (keyState "unsigned" or "mismatch"). Settings still shows the
 * note and the Update button; a newer server version shows the banner again.
 */
// Per budget: every budget on the phone shares this page's storage, and each can be on its own server.
const NOUPDATE_KEY = 'budget.updateBlocked';
export const updateBannerHidden = version => { try { return !!version && localStorage.getItem(budgetKey(NOUPDATE_KEY)) === String(version); } catch { return false; } };
export const hideUpdateBanner = version => {
  try {
    localStorage.removeItem(NOUPDATE_KEY);   // the one shared key before v1.73.0
    const k = budgetKey(NOUPDATE_KEY);
    version ? localStorage.setItem(k, String(version)) : localStorage.removeItem(k);
  } catch {}
};

/**
 * The version whose What's new this budget already showed: the screens it last ran on, or null the
 * first time. Each budget keeps its own (switching between budgets on different screen versions used
 * to show What's new on every switch). Before v1.73.0 one shared key held it; a budget without its own
 * yet starts from that one, which is never written again. Returns the old version when it changed.
 */
const SEEN_KEY = 'budget.seenVersion';
export function takeSeenVersion(current) {
  try {
    const k = budgetKey(SEEN_KEY);
    const seen = localStorage.getItem(k) ?? localStorage.getItem(SEEN_KEY);
    // Only moving forward counts: a budget dropped back to older screens (the app's built-in ones after
    // disconnecting) shows nothing, and coming back to the newer ones doesn't show it again.
    const up = !!seen && cmpVer(current, seen) > 0;
    localStorage.setItem(k, !seen || up ? current : seen);
    return up ? seen : null;
  } catch { return null; }
}
/** Compare "1.73.1"-style versions: > 0 when a is newer, < 0 when older, 0 when the same. */
export const cmpVer = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0); return 0; };
export const blocksUpdate = keyState => keyState === 'unsigned' || keyState === 'mismatch';

/**
 * Pair the home address using a one-time code asked for over the connection that already works (away).
 * The server's answer names its screens key, which goes to server.pair as k (bridge 13; older apps never
 * see it). null when the server has no code to give (a Cloudflare-only server).
 */
export async function pairHomeServer(home, away) {
  const r = await apiFetch('/api/pair-code', { method: 'POST' });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.code) return null;
  return pairServer(home, j.code, away, j.keyId);
}

/**
 * Compare server addresses the way the app does (ScreensKey / ServerAddress): "192.168.1.10:8085" is
 * http://192.168.1.10:8085; scheme and host lowercased; default ports (80 for http, 443 for https)
 * dropped; trailing slashes ignored. Another port or scheme is another server. '' for blank.
 */
export const addressKey = s => {
  const t = String(s || '').trim().replace(/\/+$/, '');
  if (!t) return '';
  const full = /^https?:\/\//i.test(t) ? t : 'http://' + t;
  try {
    const u = new URL(full);   // lowercases scheme and host, drops the scheme's default port
    return u.protocol + '//' + u.host + u.pathname.replace(/\/+$/, '');
  } catch { return full.toLowerCase(); }
};
/**
 * A pairing link opened from outside the app for a budget that has a server address saved (home or away,
 * connected or disconnected now): the warning to show when any address in the link (home u or away a)
 * isn't one of the budget's own. A new away address alone would move the budget's screens to another
 * server just the same. null when it isn't. linked only changes the wording.
 */
export const movePairWarning = ({ linked, home, away }, url, linkAway) => {
  const cur = [home, away].map(a => String(a || '').trim()).filter(Boolean);
  if (!cur.length) return null;
  const known = new Set(cur.map(addressKey));
  const fresh = [url, linkAway].map(a => String(a || '').trim()).filter(a => addressKey(a) && !known.has(addressKey(a)));
  if (!fresh.length) return null;
  const was = linked ? `This budget is linked to ${cur.join(' · ')}.` : `This budget is disconnected, but its saved server is ${cur.join(' · ')}.`;
  return `${was} This link is for a different server (${fresh.join(' · ')}). Only continue if you meant to move this budget.`;
};

/** Bridge v10: home-screen widget. */
export const hasWidget = () => BRIDGE_VERSION >= 10;
export const pinWidget = () => callNative('widget.pin');

/** Leave the app (second back press at the root). */
export const exitApp = () => N && N.exit();

/** Save text to a file. In the app this opens Android's "save to" picker (no storage permission). */
export async function saveFile(name, text, mime = 'application/json') {
  if (N) return callNative('saveFile', { name, mime, text });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: mime }));
  a.download = name;
  a.click();
  return { saved: true };
}

// ---- tap-to-pay captures ----------------------------------------------------------
// A capture: { id, amount (cents, positive), merchant (raw), card (e.g. "Visa"), last4, postedAt (ms) }
/** Budget tap-to-pay purchases go to (bridge v6). Older apps: whichever budget is open. */
export const captureBudget = () => (N && typeof N.getCaptureBudget === 'function' ? N.getCaptureBudget() : budgetId());
export const setCaptureBudget = id => callNative('captures.setBudget', { id });
export const hasCaptureBudget = () => BRIDGE_VERSION >= 6;
/** Purchases waiting to be logged, only in the budget they go to. */
export const listCaptures = () => (N ? (captureBudget() === budgetId() ? callNative('captures.list') : Promise.resolve([])) : Promise.resolve([]));
export const finishCapture = id => (N ? callNative('captures.done', { id }) : Promise.resolve());
/**
 * Bridge v15: captures dismissed from the phone's notification in the last 30 days, as {ids: [...]}
 * (the same ids until they age out). The notification's Dismiss only clears the phone's queue; the page
 * then takes the purchase's shared copy off the budget, as Dismiss in the app does. Older apps: [].
 */
export const hasDismissedList = () => BRIDGE_VERSION >= 15;
export const dismissedCaptures = () => (N && hasDismissedList()
  ? callNative('captures.dismissed').then(r => (Array.isArray(r?.ids) ? r.ids.filter(x => x != null && x !== '').map(String) : []))
  : Promise.resolve([]));
/** Capture id the app was opened for (tapped notification), consumed once. */
export const takeLaunchCapture = () => (N ? callNative('captures.takeLaunch') : Promise.resolve(null));
export const captureLog = () => callNative('captures.log');
export const captureAccess = () => (N ? callNative('captures.status') : Promise.resolve({ supported: false }));
export const openCaptureSettings = () => callNative('captures.openSettings');
export const requestNotifications = () => callNative('notifications.request');
export const openNotificationSettings = () => callNative('notifications.openSettings');
export const openAppDetails = () => callNative('app.openDetails');
/** Bridge v3+: open Google Wallet (to read a purchase Android hid). Older apps: hide the button. */
export const canOpenWallet = () => BRIDGE_VERSION >= 3;
export const openWallet = () => callNative('wallet.open');
/**
 * Bridge v14: open one purchase in Google Wallet through Wallet's own link for it. Answers
 * {ok, opened: 'purchase'} or {ok, opened: 'wallet'} (only Wallet's home screen could be opened); rejects
 * with "Google Wallet isn't installed". Older apps (or no id): opens Wallet's home screen and answers
 * opened: 'wallet', since that's all they can do.
 */
export const hasWalletPurchase = () => BRIDGE_VERSION >= 14;
export const openWalletPurchase = id => (hasWalletPurchase() && id
  ? callNative('wallet.openPurchase', { id: String(id) })
  : openWallet().then(() => ({ ok: true, opened: 'wallet' })));
/** The toast after openWalletPurchase when only Wallet's home screen opened; null when the purchase did. */
export const walletOpenedNote = r => (r?.opened === 'purchase' ? null : 'Wallet opened — find the purchase under Transactions');
/** Label of Quick add's button for a purchase Android hid (also named in Settings' tip). */
export const WALLET_PURCHASE_LABEL = 'See this purchase in Google Wallet';
/** The adb command that lets Budget read notification text Android hides (Android 15+); 'default' undoes it. */
export const sensitiveCommand = (mode = 'allow') => `adb shell appops set com.righttoown.budget RECEIVE_SENSITIVE_NOTIFICATIONS ${mode}`;
/**
 * Which hidden-details tip Settings shows, from captures.status: null (none), or
 * {hidden: a purchase was hidden, allowed: true when Budget may read hidden text (sensitiveAllowed)}.
 * Shown when a purchase was hidden or the phone already allows it; needs capture to be on.
 */
export const hiddenTipState = st => {
  if (!st?.listener) return null;
  const allowed = st.sensitiveAllowed === true;
  return st.hiddenSeen || allowed ? { hidden: !!st.hiddenSeen, allowed } : null;
};

// ---- system bars (bridge v15, v16) ----------------------------------------------------
/** Bridge v15: the shell colours Android's navigation bar to match the page (dark or light icons). */
export const hasUiTheme = () => BRIDGE_VERSION >= 15;
/** Bridge v16: ui.theme also takes top (the status-bar strip), forced and transient. */
export const hasUiThemeTop = () => BRIDGE_VERSION >= 16;
/**
 * Tells the shell the page's theme: dark, and the colour at the bottom of the screen (#rrggbb). Bridge
 * 16 also `more`'s top (#rrggbb, the top of the page), forced and transient (booleans), always all
 * three; bridge 15 never gets them. Older apps: nothing.
 */
export const setUiTheme = (dark, background, more = {}) => (N && hasUiTheme()
  ? callNative('ui.theme', hasUiThemeTop()
    ? { dark: !!dark, background, top: more.top || background, forced: !!more.forced, transient: !!more.transient }
    : { dark: !!dark, background })
  : Promise.resolve(null));
