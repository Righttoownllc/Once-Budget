// Web push for "due today" reminders. VAPID keys are generated once and kept in DATA_DIR.
import webpush from 'web-push';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Agent } from 'node:https';
import { lookup as dnsLookup } from 'node:dns';
import { isIP, connect as netConnect } from 'node:net';
import { db, DATA_DIR, now } from './db.js';
import { isNonPublicIp, isLocalName } from './security.js';

const KEY_FILE = join(DATA_DIR, 'vapid.json');
let keys;
if (existsSync(KEY_FILE)) keys = JSON.parse(readFileSync(KEY_FILE, 'utf8'));
else { keys = webpush.generateVAPIDKeys(); writeFileSync(KEY_FILE, JSON.stringify(keys)); }
webpush.setVapidDetails('mailto:budget@localhost', keys.publicKey, keys.privateKey);

export const publicKey = () => keys.publicKey;

// A push endpoint is a browser vendor's push service (fcm.googleapis.com, push.services.mozilla.com,
// web.push.apple.com...): always https, always a hostname, never an address on this network. The
// server makes these requests itself, so a subscription must not be able to point it at the router
// or another box. IP addresses are refused outright (real push services are names, and IPv6 has
// many ways to spell a local IPv4 address); names are checked again when they're looked up, and the
// address actually connected to is checked once more.
/** Why a push endpoint is refused, or null when it's fine. */
export function badEndpoint(endpoint) {
  let u; try { u = new URL(String(endpoint || '')); } catch { return 'The push endpoint is not a web address.'; }
  if (u.protocol !== 'https:') return 'Push endpoints must use https.';
  if (u.username || u.password) return 'The push endpoint is not a push service.';
  const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!h || isIP(h) || /^[\d.]+$/.test(h) || /^0x/i.test(h)) return 'Push endpoints must be a push service\'s name, not an IP address.';
  if (isLocalName(h)) return 'Push endpoints must be on the internet, not this network.';
  return null;
}
const localErr = (what, host) => Object.assign(new Error(`push endpoint ${host} ${what} a local address`), { code: 'EPUSHLOCAL' });
// The same rule when connecting (a name can resolve to a local address): refuse such addresses.
const safeLookup = (host, opts, cb) => dnsLookup(host, opts, (err, addr, fam) => {
  if (err) return cb(err, addr, fam);
  const list = Array.isArray(addr) ? addr.map(a => a.address) : [addr];
  if (list.some(isNonPublicIp)) return cb(localErr('resolves to', host));
  cb(null, addr, fam);
});
/** Refuses a connection that reached a non-public address however it got there (nothing is sent on it). */
export function guardSocket(socket, host = '') {
  const check = () => { if (socket.remoteAddress && isNonPublicIp(socket.remoteAddress)) socket.destroy(localErr('connected to', host || socket.remoteAddress)); };
  if (socket.remoteAddress) check(); else socket.once('connect', check);
  return socket;
}
// The TCP connection is made (and checked) first, and TLS runs over it only once it passes, so
// not even a TLS hello reaches a local address.
class SafeAgent extends Agent {
  createConnection(options, cb) {
    const raw = guardSocket(netConnect({ host: options.host, port: options.port, family: options.family, lookup: safeLookup }), options.host);
    return super.createConnection({ ...options, socket: raw }, cb);
  }
}
export const agent = new SafeAgent({ lookup: safeLookup, keepAlive: false });

const endpointOf = s => { try { return JSON.parse(s).endpoint; } catch { return null; } };
/** Saves a browser's subscription: { id }, { id: null } when updateOnly found no row, or { error } when it isn't a usable one. */
export function subscribe(hh, email, sub) {
  if (!sub || typeof sub !== 'object') return { error: 'Send the browser\'s push subscription.' };
  const why = badEndpoint(sub.endpoint);
  if (why) return { error: why };
  const keys = sub.keys || {};
  if (typeof keys.p256dh !== 'string' || typeof keys.auth !== 'string' || keys.p256dh.length > 200 || keys.auth.length > 100) return { error: 'The push subscription has no keys.' };
  const endpoint = String(sub.endpoint);
  // hideAmounts (optional, newer web apps send it): this browser has Hide balances on, so its reminders show no
  // amounts. Absent (older app versions) = leave whatever was stored; a new subscription starts off.
  const hide = typeof sub.hideAmounts === 'boolean' ? sub.hideAmounts : undefined;
  const existing = db.prepare('SELECT id, sub FROM push_subs WHERE household_id = ?').all(hh).find(r => endpointOf(r.sub) === endpoint);
  if (existing) {
    if (hide !== undefined) {
      const saved = JSON.parse(existing.sub);
      if (hide) saved.hideAmounts = true; else delete saved.hideAmounts;
      db.prepare('UPDATE push_subs SET sub = ? WHERE id = ?').run(JSON.stringify(saved), existing.id);
    }
    return { id: existing.id };
  }
  // updateOnly: true (newer web apps, when re-posting on start or a Hide balances change): only refresh a row this
  // household already has. A shared browser signed in to another household must not get subscribed there silently.
  if (sub.updateOnly === true) return { id: null };
  const id = randomUUID();
  const clean = { endpoint, expirationTime: Number.isFinite(sub.expirationTime) ? sub.expirationTime : null, keys: { p256dh: keys.p256dh, auth: keys.auth } };
  if (hide === true) clean.hideAmounts = true;
  db.prepare('INSERT INTO push_subs (id, household_id, email, sub, created_at) VALUES (?,?,?,?,?)').run(id, hh, email, JSON.stringify(clean), now());
  return { id };
}
/** Removes the subscription with exactly this endpoint. */
export function unsubscribe(hh, endpoint) {
  if (typeof endpoint !== 'string' || !endpoint) return 0;
  let n = 0;
  for (const r of db.prepare('SELECT id, sub FROM push_subs WHERE household_id = ?').all(hh))
    if (endpointOf(r.sub) === endpoint) n += db.prepare('DELETE FROM push_subs WHERE id = ?').run(r.id).changes;
  return n;
}
export const subCount = hh => db.prepare('SELECT COUNT(*) c FROM push_subs WHERE household_id = ?').get(hh).c;

/** Sends payload to every subscription of the household. payload may be a function of the saved
 *  subscription's options ({ hideAmounts }) when browsers need different text. */
export async function sendToHousehold(hh, payload) {
  const rows = db.prepare('SELECT id, sub FROM push_subs WHERE household_id = ?').all(hh);
  let sent = 0;
  for (const r of rows) {
    const saved = JSON.parse(r.sub);
    if (badEndpoint(saved.endpoint)) { db.prepare('DELETE FROM push_subs WHERE id = ?').run(r.id); continue; }   // saved before 1.71
    // Only what the push service needs goes to web-push (not our own flags).
    const sub = { endpoint: saved.endpoint, expirationTime: saved.expirationTime ?? null, keys: saved.keys };
    const body = typeof payload === 'function' ? payload({ hideAmounts: saved.hideAmounts === true }) : payload;
    try { await webpush.sendNotification(sub, JSON.stringify(body), { TTL: 60 * 60 * 12, agent }); sent++; }
    catch (e) { if (e.statusCode === 404 || e.statusCode === 410) db.prepare('DELETE FROM push_subs WHERE id = ?').run(r.id); else console.error('push', e.statusCode || e.message); }
  }
  return sent;
}

/** Items due today (not auto) → one notification per household. Called by the daily job. */
export async function remindDue(todayIso) {
  const byHh = {};
  for (const s of db.prepare('SELECT household_id, payee, amount, next_date, transfer_to FROM scheduled WHERE deleted = 0 AND auto = 0 AND next_date <= ?').all(todayIso))
    (byHh[s.household_id] ||= []).push(s);
  let total = 0;
  for (const [hh, items] of Object.entries(byHh)) {
    const money = c => (c < 0 ? '-' : '') + '$' + (Math.abs(c) / 100).toFixed(2);
    const body = hide => items.slice(0, 4).map(s => `${s.transfer_to ? 'Transfer' : s.payee} ${hide ? '$••••' : money(s.amount)}`).join('\n')
      + (items.length > 4 ? `\n…and ${items.length - 4} more` : '');
    const title = items.length === 1 ? 'Bill due today' : `${items.length} bills due today`;
    total += await sendToHousehold(hh, ({ hideAmounts }) => ({ title, body: body(hideAmounts), url: '/#/budget', tag: 'due-' + todayIso }));
  }
  return total;
}
