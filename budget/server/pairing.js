// AUTH_MODE=password: the server has one password, set on the first visit, and every browser or
// phone that uses it holds its own device key (revocable). Phones get theirs by pairing: the signed-in
// browser shows a QR code (and a 6-digit code) that works once, for 10 minutes. Nothing here ever
// talks to anyone but the user's own devices.
import { randomBytes, scrypt, timingSafeEqual, createHash, randomInt, generateKeyPairSync, createPrivateKey, createPublicKey, sign as cryptoSign } from 'node:crypto';
import QRCode from 'qrcode';
import { db, now } from './db.js';

db.exec(`
  CREATE TABLE IF NOT EXISTS server_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS devices (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL, last_seen INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS pair_codes (code TEXT PRIMARY KEY, expires_at INTEGER NOT NULL);
`);
// v1.40: each device and pairing code belongs to a person (users.id). Devices from before belong to the admin.
for (const [t, c] of [['devices', 'user_id'], ['pair_codes', 'user_id']]) if (!db.prepare(`PRAGMA table_info(${t})`).all().some(x => x.name === c)) db.exec(`ALTER TABLE ${t} ADD COLUMN ${c} TEXT`);

const setting = k => db.prepare('SELECT value FROM server_settings WHERE key = ?').get(k)?.value ?? null;
const setSetting = (k, v) => db.prepare('INSERT INTO server_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, v);
const sha = s => createHash('sha256').update(s).digest('hex');

// ---- the server's signing key (v1.73) -----------------------------------------------------------
// An ECDSA P-256 key made once, on first start, kept in server_settings (so it survives container
// updates and is in every database backup). It signs /api/app/manifest; phones pin its keyId at
// pairing or first connect, so a fake server or anyone on the network can't swap in screens.
// The private key never leaves this module: only the public key, its id and signatures do.
const SIGN_KEY = 'ui_signing_key';
const signingKey = (() => {
  let pem = setting(SIGN_KEY);
  if (!pem) {
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    // INSERT OR IGNORE then read back: if two processes start at once, both use the one that won.
    db.prepare('INSERT OR IGNORE INTO server_settings (key, value) VALUES (?, ?)').run(SIGN_KEY, privateKey.export({ type: 'pkcs8', format: 'pem' }));
    pem = setting(SIGN_KEY);
  }
  return createPrivateKey(pem);
})();
const publicDer = createPublicKey(signingKey).export({ type: 'spki', format: 'der' });
/** Base64 SPKI DER of the server's public key. */
export const serverPublicKey = publicDer.toString('base64');
/** Lowercase hex SHA-256 of the public key's SPKI DER bytes. */
export const serverKeyId = createHash('sha256').update(publicDer).digest('hex');
/** A short fingerprint a person can compare: the first 20 hex characters of a keyId, lowercase, in groups of 4. */
export const keyFingerprint = keyId => String(keyId || '').toLowerCase().slice(0, 20).match(/.{1,4}/g)?.join(' ') || '';
/** Base64 DER ECDSA-SHA256 signature over bytes. */
export const signBytes = bytes => cryptoSign('sha256', bytes, signingKey).toString('base64');

// ---- password ---------------------------------------------------------------------------------
export const hasPassword = () => !!setting('password');
// scrypt runs on libuv's thread pool, so checking a password doesn't stall every other request.
const scryptAsync = (pw, salt) => new Promise((res, rej) => scrypt(pw, salt, 32, (e, k) => (e ? rej(e) : res(k))));
const hashOf = async pw => { const salt = randomBytes(16); return `scrypt:${salt.toString('hex')}:${(await scryptAsync(pw, salt)).toString('hex')}`; };
/** Replaces the server password. */
export async function setPassword(pw) { setSetting('password', await hashOf(pw)); }
/** Creates the server password if there still isn't one (false: someone else just created it). */
export async function createPassword(pw) {
  const h = await hashOf(pw);
  if (hasPassword()) return false;   // checked again after the await: two first visits can't both win
  setSetting('password', h);
  return true;
}
export async function checkPassword(pw) {
  const stored = setting('password'); if (!stored || typeof pw !== 'string') return false;
  const [, salt, hash] = stored.split(':');
  const got = await scryptAsync(pw, Buffer.from(salt, 'hex'));
  return timingSafeEqual(got, Buffer.from(hash, 'hex'));
}

// ---- devices ----------------------------------------------------------------------------------
export function newDevice(name, kind, userId = null) {
  const token = randomBytes(32).toString('base64url');
  const id = randomBytes(8).toString('hex');
  db.prepare('INSERT INTO devices (id, name, kind, token_hash, created_at, last_seen, user_id) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, String(name || kind).slice(0, 60), kind, sha(token), now(), now(), userId);
  return { id, token };
}
/** The device for a key, or null. Updates its last-seen time (at most once a minute). */
export function deviceFor(token) {
  if (!token) return null;
  const d = db.prepare('SELECT * FROM devices WHERE token_hash = ?').get(sha(token));
  if (d && now() - d.last_seen > 60_000) db.prepare('UPDATE devices SET last_seen = ? WHERE id = ?').run(now(), d.id);
  return d || null;
}
/** Devices with access: everyone's (userId null) or one person's. */
export const listDevices = (userId = null) => db.prepare(`SELECT id, name, kind, created_at, last_seen, user_id FROM devices ${userId ? 'WHERE user_id = ?' : ''} ORDER BY last_seen DESC`).all(...(userId ? [userId] : []));
export const removeDevice = (id, userId = null) => db.prepare(`DELETE FROM devices WHERE id = ? ${userId ? 'AND user_id = ?' : ''}`).run(id, ...(userId ? [userId] : [])).changes > 0;
/** Gives devices from before people existed to the admin. */
export const adoptDevices = adminId => db.prepare('UPDATE devices SET user_id = ? WHERE user_id IS NULL').run(adminId);

// ---- pairing codes ----------------------------------------------------------------------------
/** A one-time code that signs a phone or browser in as this person. */
/** A new code replaces the person's earlier unused ones, so only one works at a time. */
export function newPairCode(userId = null) {
  db.prepare('DELETE FROM pair_codes WHERE expires_at < ?').run(now());
  if (userId) db.prepare('DELETE FROM pair_codes WHERE user_id = ?').run(userId);
  else db.prepare('DELETE FROM pair_codes WHERE user_id IS NULL').run();
  let code;
  do code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  while (db.prepare('SELECT 1 FROM pair_codes WHERE code = ?').get(code));   // never take over someone else's live code
  db.prepare('INSERT INTO pair_codes (code, expires_at, user_id) VALUES (?, ?, ?)').run(code, now() + 10 * 60_000, userId);
  return code;
}
/** Uses up a pairing code: { user_id } if it was valid, otherwise null. */
export function takePairCode(code) {
  const c = String(code || '').replace(/\D/g, '');
  const row = db.prepare('SELECT user_id FROM pair_codes WHERE code = ? AND expires_at >= ?').get(c, now());
  if (!row) return null;
  db.prepare('DELETE FROM pair_codes WHERE code = ?').run(c);
  return row;
}
export const awayAddress = () => setting('away_url') || '';
// The server's address on the home network. Remembered when the Pair a phone page is opened from a
// private address, or typed on that page. A new phone pairs here: an address behind Cloudflare
// Access would turn it away before it reaches the server.
export const homeAddress = () => setting('home_url') || '';
export const setHomeAddress = u => setSetting('home_url', u || '');
/** Whether an address is on the home network: a private IPv4 address, localhost, or a *.local name. */
export function isPrivate(u) {
  let url; try { url = new URL(u || ''); } catch { return false; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  const h = url.hostname.toLowerCase().replace(/\.$/, '');
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h)) return /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|127\.)/.test(h);
  return h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local');
}
export const setAwayAddress = u => setSetting('away_url', u || '');

// ---- slowing down guessing --------------------------------------------------------------------
const tries = new Map();
const WINDOW = 10 * 60_000;
// Codes are 6 digits (people type them), so guessing is also capped across every address: after
// CODE_CAP wrong codes in 10 minutes, all outstanding codes stop working and no code is accepted
// for the next 10 minutes (show a new one afterwards). Anyone who can reach the server can use
// this to pause pairing for 10 minutes; that's the accepted price of the cap.
const CODE_CAP = 30;
let codeFails = [], codesLockedUntil = 0;
// Passwords are capped across every public address too (an address can be spoofed or changed):
// after PW_FREE wrong passwords in 10 minutes from the internet, each further try from the internet
// waits for the one before, 1 s doubling up to PW_MAX_WAIT. Tries from the home network (private
// addresses) neither count toward this cap nor wait for it, so an attacker on the internet can't
// lock the owner out at home; the per-address limit still applies to them. Paired devices and
// Cloudflare sign-ins aren't affected.
const PW_FREE = 20, PW_MAX_WAIT = 60_000;
let pwFails = [];
const pwWait = t => {
  pwFails = pwFails.filter(x => t - x < WINDOW);
  if (pwFails.length < PW_FREE) return 0;
  const wait = Math.min(PW_MAX_WAIT, 1000 * 2 ** (pwFails.length - PW_FREE));
  return Math.max(0, pwFails[pwFails.length - 1] + wait - t);
};
/**
 * False when this IP has failed too often in the last 10 minutes (5 password / 10 code attempts).
 * local: the address is on the home network (isPrivateIp), so the server-wide password cap doesn't apply.
 */
export function allowed(ip, kind, local = false) {
  const t = now();
  if (kind === 'pair' && t < codesLockedUntil) return false;
  if (kind === 'login' && !local && pwWait(t) > 0) return false;
  for (const [k, list] of tries) if (!list.some(x => t - x < WINDOW)) tries.delete(k);   // keep the map small
  const k = kind + ':' + ip;
  const list = (tries.get(k) || []).filter(x => t - x < WINDOW);
  if (list.length) tries.set(k, list);
  return list.length < (kind === 'login' ? 5 : 10);
}
export function failed(ip, kind, local = false) {
  const k = kind + ':' + ip, t = now();
  tries.set(k, [...(tries.get(k) || []), t]);
  if (kind === 'login') { if (local) return; pwFails.push(t); if (pwFails.length === PW_FREE) console.warn(`[login] ${PW_FREE} wrong passwords in 10 minutes: each further try now waits a little longer (up to a minute).`); return; }
  if (kind !== 'pair') return;
  codeFails = codeFails.filter(x => t - x < WINDOW).concat(t);
  if (codeFails.length >= CODE_CAP) {
    codesLockedUntil = t + WINDOW; codeFails = [];
    db.prepare('DELETE FROM pair_codes').run();
    console.warn(`[pairing] ${CODE_CAP} wrong pairing codes in 10 minutes: every code was cancelled, and codes are refused for 10 minutes.`);
  }
}
/**
 * One password try from this address: 'ok', 'wrong', or 'limited' (too many tries; nothing was
 * checked). The try counts as a failure from the moment it starts, so many sent at once can't all
 * slip in before the first is checked; a right password takes it back. local: the address is a
 * private one (home network), which the server-wide cap neither counts nor holds back.
 */
export async function tryPassword(ip, pw, local = false) {
  if (!allowed(ip, 'login', local)) return 'limited';
  failed(ip, 'login', local);
  const k = 'login:' + ip, mark = tries.get(k).at(-1);
  if (!(await checkPassword(String(pw ?? '')))) return 'wrong';
  const l = tries.get(k); if (l) { const i = l.lastIndexOf(mark); if (i >= 0) l.splice(i, 1); }
  if (!local) { const j = pwFails.lastIndexOf(mark); if (j >= 0) pwFails.splice(j, 1); }   // a home try was never counted there: don't take back a public failure from the same millisecond
  return 'ok';
}
/** Signs every device out except one (after the server password changes). keepId null: all of them. */
export const removeOtherDevices = keepId => db.prepare('DELETE FROM devices WHERE id IS NOT ?').run(keepId ?? null).changes;

// ---- cookies ----------------------------------------------------------------------------------
export const COOKIE = 'budget_session';
export function cookieFrom(header) {
  const m = (header || '').match(new RegExp('(?:^|;\\s*)' + COOKIE + '=([^;]+)'));
  return m ? decodeURIComponent(m[1]) : null;
}
export const sessionCookie = (token, secure) => `${COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${400 * 86400}${secure ? '; Secure' : ''}`;

// ---- pages (small, self-contained, no scripts from anywhere else) -----------------------------
// The pages' only script, served as /server-page.js (the pages' CSP allows no inline code):
// forms with data-confirm ask first; an element with data-go opens its link after a moment.
export const PAGE_SCRIPT = `document.addEventListener('submit', function (e) {
  var b = e.submitter, m = (b && b.getAttribute('data-confirm')) || e.target.getAttribute('data-confirm');
  if (m && !window.confirm(m)) e.preventDefault();
});
var go = document.querySelector('[data-go]');
if (go) setTimeout(function () { location.href = go.getAttribute('href'); }, Number(go.getAttribute('data-go')) || 300);
`;
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export function page(title, body) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)} · Once Budget</title>
<style>
:root{--ink:#1b2a41;--muted:#6b7280;--line:#e5e7eb;--bg:#f4f5f7;--card:#fff;--pos:#2f855a;--neg:#c53030}
@media (prefers-color-scheme:dark){:root{--ink:#e2e8f0;--muted:#94a3b8;--line:#2b3a50;--bg:#0f172a;--card:#1e293b;--pos:#4ade80;--neg:#f87171}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
header{background:#1b2a41;color:#fff;padding:22px 16px}header b{font-size:20px}header span{display:block;opacity:.7;font-size:13px;letter-spacing:.06em;text-transform:uppercase}
main{max-width:520px;margin:0 auto;padding:16px;display:flex;flex-direction:column;gap:14px}
.card{background:var(--card);border-radius:16px;padding:18px;display:flex;flex-direction:column;gap:10px;box-shadow:0 1px 3px rgba(0,0,0,.06)}
label{display:flex;flex-direction:column;gap:4px;font-size:13px;color:var(--muted)}
input{font:inherit;padding:11px 12px;border:1px solid var(--line);border-radius:10px;background:var(--card);color:var(--ink)}
input:focus{outline:none;border-color:var(--pos);box-shadow:0 0 0 2px rgba(47,133,90,.25)}
button,.btn{font:inherit;font-weight:600;padding:11px 16px;border:0;border-radius:12px;background:var(--pos);color:#fff;cursor:pointer;text-decoration:none;text-align:center}
.ghost{background:transparent;color:var(--muted)}.err{color:var(--neg);font-weight:600}.muted{color:var(--muted);font-size:14px}
.qr{display:flex;justify-content:center;background:#fff;border-radius:12px;padding:12px}.qr svg{width:240px;height:240px}
.code{font-size:34px;font-weight:700;letter-spacing:.2em;text-align:center;font-variant-numeric:tabular-nums}
.dev{display:flex;justify-content:space-between;align-items:center;gap:10px;border-top:1px solid var(--line);padding-top:8px}
</style><script src="/server-page.js" defer></script></head><body><header><span>Once Budget · your server</span><b>${esc(title)}</b></header><main>${body}</main></body></html>`;
}

export function setupPage(err) {
  return page('Create your server password', `<form class="card" method="post" action="/setup">
<p class="muted" style="margin:0">This password protects your budget on this server. You'll use it to sign in from a browser, and to pair phones. Write it down somewhere safe: there's no "forgot password" (your data stays on your own hardware).</p>
${err ? `<p class="err">${esc(err)}</p>` : ''}
<label>Password (at least 8 characters)<input type="password" name="password" minlength="8" required autofocus autocomplete="new-password"></label>
<label>Type it again<input type="password" name="again" minlength="8" required autocomplete="new-password"></label>
<button>Create password</button></form>`);
}

export function loginPage(err) {
  return page('Sign in', `<form class="card" method="post" action="/login">
${err ? `<p class="err">${esc(err)}</p>` : ''}
<label>Server password<input type="password" name="password" required autofocus autocomplete="current-password"></label>
<label>Name for this device (optional)<input name="name" placeholder="e.g. Kitchen laptop"></label>
<button>Sign in</button></form>
<form class="card" method="post" action="/login/code">
<b>Signing in as someone else?</b>
<p class="muted" style="margin:0">If the server's owner added you, ask them for a code from <b>Settings › Sync &amp; server › Pair a phone</b> (or <a href="/pair">/pair</a> on this server) and type it here. If you use this server through Cloudflare, get one yourself there: <b>Settings › Sync &amp; server › Get a code to sign in at home</b>. You'll see only your own budgets.</p>
<label>6-digit code<input name="code" inputmode="numeric" autocomplete="one-time-code" placeholder="123 456" required></label>
<label>Name for this device (optional)<input name="name" placeholder="e.g. Sam's laptop"></label>
<button>Sign in with a code</button></form>`);
}

/**
 * The pairing page. Everyone signed in can pair their own phone or browser and see their devices.
 * The admin also manages people: add someone (with a budget of their own, or sharing one), show a
 * code for them, see and remove their devices, or remove them.
 * viewer: { id, admin, name }; people: [{ id, name, admin }]; budgets: the admin's [{ id, name }].
 */
export async function pairPage(origin, code, flash, viewer, people = [], budgets = [], forId = null) {
  const away = awayAddress();
  const home = isPrivate(origin) ? origin : homeAddress() || origin;
  // A camera app treats a budget:// link as text (and searches for it), so the QR code is an
  // ordinary web link to a small page on the server that opens Budget, or shows the code to type.
  const q = `u=${encodeURIComponent(home)}${away && away !== home ? `&a=${encodeURIComponent(away)}` : ''}&c=${code}&k=${serverKeyId}`;
  const svg = await QRCode.toString(`${home}/pair/open?${q}`, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
  origin = home;
  const devs = listDevices(viewer.admin ? null : viewer.id);
  const who = Object.fromEntries(people.map(p => [p.id, p.name]));
  const when = t => new Date(t).toLocaleString();
  const forName = forId && forId !== viewer.id ? who[forId] : null;
  return page('Pair a phone', `
${flash ? `<p class="card" style="color:var(--pos);font-weight:600">${esc(flash)}</p>` : ''}
<div class="card">
${viewer.admin && people.length > 1 ? `<form method="get" action="/pair" style="display:flex;gap:8px;align-items:end"><label style="flex:1">Pair a phone or browser for<select name="for" style="font:inherit;padding:10px;border:1px solid var(--line);border-radius:10px;background:var(--card);color:var(--ink)">${people.map(p => `<option value="${esc(p.id)}"${(forId || viewer.id) === p.id ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label><button>Show code</button></form>` : ''}
<p style="margin:0"><b>${forName ? `For ${esc(forName)}:` : 'On your phone:'}</b> connected to your home Wi-Fi, open the camera app, point it at this code and open the link. Then tap <b>Open in Once Budget</b>. (Or in Once Budget: Settings › Sync &amp; server › Pair with a code. In a browser: the sign-in page, Sign in with a code.)</p>
<div class="qr">${svg}</div>
<div class="code">${code.slice(0, 3)} ${code.slice(3)}</div>
<p class="muted" style="margin:0;text-align:center">Screens key: <b>${esc(keyFingerprint(serverKeyId))}</b></p>
<p class="muted" style="margin:0;text-align:center">Works once, for 10 minutes${forName ? `, and signs in as <b>${esc(forName)}</b>: they see only their own budgets` : ''}. Server address in the code: <b>${esc(origin)}</b>${away ? ` and <b>${esc(away)}</b> from away` : ''}</p>
<a class="btn ghost" href="/pair${forId ? `?for=${esc(forId)}` : ''}">New code</a>
</div>
${viewer.admin ? `<div class="card"><b>People</b>
<p class="muted" style="margin:0">Everyone who uses this server. Each person sees only the budgets they belong to; share a budget from Settings › Sync &amp; server in the app.</p>
${people.map(p => `<form class="dev" method="post" action="/people/remove"><span>${esc(p.name)} <span class="muted">· ${p.admin ? 'admin, knows the server password' : `${listDevices(p.id).length} device${listDevices(p.id).length === 1 ? '' : 's'}`}</span></span>${p.admin ? '' : `<input type="hidden" name="id" value="${esc(p.id)}"><a class="btn ghost" href="/pair?for=${esc(p.id)}">Code</a><button class="ghost" data-confirm="${esc(`Remove ${p.name}? Their phones and browsers are signed out. Budgets only they could open become yours.`)}">Remove</button>`}</form>`).join('')}
</div>
<form class="card" method="post" action="/people/add"><b>Add a person</b>
<label>Name<input name="name" required maxlength="40" placeholder="e.g. Sam"></label>
<label>Their budget<select name="budget" style="font:inherit;padding:10px;border:1px solid var(--line);border-radius:10px;background:var(--card);color:var(--ink)"><option value="new">A new, empty budget of their own</option>${budgets.map(b => `<option value="${esc(b.id)}">Share: ${esc(b.name)}</option>`).join('')}</select></label>
<label>If sharing, what they can do<select name="role" style="font:inherit;padding:10px;border:1px solid var(--line);border-radius:10px;background:var(--card);color:var(--ink)"><option value="spender">Add purchases (and change their own)</option><option value="viewer">View only</option><option value="member">Change everything</option></select></label>
<button>Add and show their code</button></form>` : ''}
${viewer.admin ? `<form class="card" method="post" action="/pair/home">
<b>Home address</b>
<p class="muted" style="margin:0">This server's address on your home network, for example http://192.168.1.10:8085. New phones pair here, because ${away ? 'your away address is behind Cloudflare, which turns a new phone away' : 'it works without any sign-in'}. It's filled in by itself when you open this page from that address.</p>
<input name="home" value="${esc(homeAddress())}" placeholder="http://192.168.1.10:8085">
<button>Save</button></form>` : ''}
${viewer.admin ? `<form class="card" method="post" action="/pair/away">
<b>Address from away (optional)</b>
<p class="muted" style="margin:0">How phones reach this server outside your home: a Tailscale address (e.g. http://100.64.1.2:8085) or your own domain. Paired phones get it too and switch automatically.</p>
<input name="away" value="${esc(away)}" placeholder="https://budget.example.com">
<button>Save</button></form>` : ''}
<div class="card"><b>${viewer.admin ? 'Devices with access' : 'Your devices'}</b>
${devs.map(d => `<form class="dev" method="post" action="/pair/remove"><span>${esc(d.name)} <span class="muted">· ${viewer.admin && who[d.user_id] ? `${esc(who[d.user_id])} · ` : ''}${d.kind} · last used ${esc(when(d.last_seen))}</span></span><input type="hidden" name="id" value="${esc(d.id)}"><button class="ghost">Remove</button></form>`).join('') || '<p class="muted">None yet.</p>'}
<p class="muted" style="margin:0">Removing a device signs it out; it can pair again with a new code.</p></div>
<a class="btn ghost" href="/">Back to your budget</a>`);
}

/** Where the QR code leads: opens Budget on the phone (or shows the address and code to type). */
export function pairOpenPage(u, a, code) {
  // k: this server's keyId (never the one in the link it was opened from), for the phone to pin.
  const q = `u=${encodeURIComponent(u)}${a ? `&a=${encodeURIComponent(a)}` : ''}&c=${code}&k=${serverKeyId}`;
  const intent = `intent://pair?${q}#Intent;scheme=budget;package=com.righttoown.budget;end`;
  const c = String(code).replace(/\D/g, '');
  return page('Pair this phone', `<div class="card">
<p style="margin:0">Open Once Budget to connect it to this server.</p>
<a class="btn" id="open" href="${esc(intent)}" data-go="300">Open in Once Budget</a>
<p class="muted" style="margin:0">Doesn't open? In Once Budget: <b>Settings › Sync &amp; server › Pair with a code</b>, and enter:</p>
<p style="margin:0">Address <b>${esc(u)}</b></p>
<div class="code">${esc(c.slice(0, 3))} ${esc(c.slice(3))}</div>
<p class="muted" style="margin:0;text-align:center">Works once, for 10 minutes.</p></div>`);
}

/**
 * Where the phone's browser lands after a Cloudflare sign-in the Android app started
 * (GET /api/app/signed-in): the same words for everyone, nothing from the request. The link hands
 * back to the app; the page works without any script.
 */
export function signedInPage() {
  return page('Back to the app', `<div class="card">
<h1 style="margin:0;font-size:20px">Go back to Once Budget</h1>
<p style="margin:0">If you just signed in from the Once Budget app, go back to it to finish.</p>
<a class="btn" href="budget://signed-in">Open Once Budget</a>
<p class="muted" style="margin:0">If nothing happens, switch back to the app yourself. You can close this tab.</p></div>`);
}

/** Signing out from a link another website could have sent: ask first (the button posts). */
export function logoutPage() {
  return page('Sign out', `<form class="card" method="post" action="/logout">
<p style="margin:0">Sign this browser out of your server? You'll need the server password or a new code to sign in again.</p>
<button>Sign out</button><a class="btn ghost" href="/">Cancel</a></form>`);
}
