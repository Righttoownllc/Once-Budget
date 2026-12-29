import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { db as sqlite, listHouseholds, renameHousehold, deleteHousehold } from './db.js';
import { personFor, userById, adminUser, makeAdmin, ROLES, setRole, canChangeAll, mayWrite, authorsOf, setColor, COLORS, ensureHome, roleIn, newHousehold, budgetsOf, membersOf, addMember, removeMember, dropHousehold, people, peopleFor, addPerson, removePerson, label } from './access.js';
import { epochOf, newEpoch } from './db.js';
import { db, SYNC_TABLES, checkRow, upsert, softDelete, writeTime, list, changesSince, transaction, backupNow, now, listBackups, restoreFrom, integrityCheck, lastIntegrity, hasDailyBackup } from './db.js';
import { auth, authMode, ownerOnly, adminOnly, cfEmail, cfVerified, HYBRID } from './auth.js';
import { keyFingerprint, hasPassword, setPassword, createPassword, tryPassword, newDevice, deviceFor, removeDevice, removeOtherDevices, newPairCode, takePairCode, awayAddress, setAwayAddress, homeAddress, setHomeAddress, isPrivate, pairOpenPage, allowed, failed, cookieFrom, sessionCookie, setupPage, loginPage, pairPage, logoutPage, signedInPage, PAGE_SCRIPT, serverKeyId, serverPublicKey, signBytes } from './pairing.js';
import { clientIp, fromHomeNetwork, requestOrigin, csrfGuard, hostGuard, securityHeaders, PAGE_CSP, trustProxySetting, trustProxyHeader } from './security.js';
import { publicKey, subscribe as pushSubscribe, unsubscribe as pushUnsubscribe, subCount, remindDue, sendToHousehold } from './push.js';
import { accountBalances, monthView, spendingReport } from './budget.js';

const here = dirname(fileURLToPath(import.meta.url));
export const VERSION = JSON.parse(readFileSync(join(here, '..', 'package.json'), 'utf8')).version;
const CHANGELOG = JSON.parse(readFileSync(join(here, '..', 'CHANGELOG.json'), 'utf8'));
const WEB_DIR = join(here, '..', 'web', 'dist');
const PORT = Number(process.env.PORT || 8080);

const app = new Hono();

// Every response: nosniff, no framing, a content policy on HTML (security.js).
app.use('*', securityHeaders);
// AUTH_MODE=open and local have no sign-in, so a web page whose own name was pointed at this
// server (DNS rebinding) could read it: only names that can't happen to are answered (security.js).
// Password mode is guarded the same way until its password exists, so such a page can't create it.
if (authMode === 'open' || authMode === 'local') app.use('*', hostGuard(cfVerified));
else if (authMode === 'password') app.use('*', hostGuard(cfVerified, () => !hasPassword()));
// No mode accepts a change another website made the browser send.
app.use('*', csrfGuard);

app.get('/healthz', c => c.json({ ok: true, auth: authMode, version: VERSION }));
app.get('/api/version', c => c.json({ version: VERSION, changelog: CHANGELOG, keyId: serverKeyId }));
// The server pages' one script (they allow no inline code): confirm before removing someone, etc.
app.get('/server-page.js', c => { c.header('Content-Type', 'text/javascript; charset=utf-8'); c.header('Cache-Control', 'no-cache'); return c.body(PAGE_SCRIPT); });

// Where the phone's browser lands after a Cloudflare sign-in the Android app started. Under /api/
// so the web app's service worker never answers it from its cache (sw.js passes /api/ to the
// network). Public on purpose, in every AUTH_MODE: it is registered before the page guard and the
// /api sign-in check below, for exactly this path and GET (HEAD) only. The same fixed words for
// everyone: nothing from the request (Cloudflare's ?token=, cookies) is read or shown, and it
// reads and changes no data. Any other method falls through to /api like any unknown path.
const SIGNED_IN_PAGE = signedInPage();
app.get('/api/app/signed-in', c => {
  c.header('Content-Security-Policy', PAGE_CSP);
  c.header('Cache-Control', 'no-store');
  return c.html(SIGNED_IN_PAGE);
});

// ---- AUTH_MODE=password: first-run password, browser sign-in, phone pairing (pairing.js) ----
if (authMode === 'password') {
  // The client's address for rate limits, and this server's address as the browser reached it:
  // forwarded headers count only from a proxy named in TRUST_PROXY (security.js).
  const ip = clientIp;
  const origin = requestOrigin;
  // A Secure cookie when the browser is on https (a spoofed X-Forwarded-Proto only stops the
  // spoofer's own cookie from working over http, so it's believed from anyone).
  const secure = c => (c.req.header('x-forwarded-proto') || new URL(c.req.url).protocol.replace(':', '')) === 'https';
  // Server pages: a strict content policy (their only script is /server-page.js).
  const html = (c, body, status = 200) => { c.header('Content-Security-Policy', PAGE_CSP); return c.html(body, status); };
  const signedIn = c => deviceFor(cookieFrom(c.req.header('cookie')));
  const admin = () => adminUser() || personFor(process.env.LOCAL_USER_EMAIL || 'local@home');
  // The person a signed-in browser belongs to (devices from before people existed are the admin's).
  const viewerOf = d => { const u = d.user_id ? userById(d.user_id) : admin(); return u ? { id: u.id, admin: !!u.is_admin, name: label(u) } : null; };
  // Who is looking at a server page: a signed-in browser, or (Cloudflare accepted too) a Cloudflare sign-in.
  const viewer = async c => {
    const d = signedIn(c); if (d) return viewerOf(d);
    const e = HYBRID ? await cfEmail(c) : null; if (!e) return null;
    const u = personFor(e); return { id: u.id, admin: !!u.is_admin, name: label(u) };
  };
  const back = (msg, forId) => `/pair?ok=${encodeURIComponent(msg)}${forId ? `&for=${encodeURIComponent(forId)}` : ''}`;
  // Switching an existing Cloudflare server to password mode: the password is created through
  // Cloudflare, signed in as the admin, so nobody else on the network can claim the server first.
  // (A server whose admin has no email, or a new one, is set up from the home network as before.)
  // Switching an existing Cloudflare server to password mode: the password is created through
  // Cloudflare by someone who already owned the server's first (main) budget, and they become the
  // admin. Nobody else on the network, and no newcomer, can claim the server first.
  // (A new, empty server is set up from the home network as before.)
  const setupGate = async c => {
    if (!HYBRID) return null;
    const first = db.prepare('SELECT id FROM households ORDER BY created_at LIMIT 1').get();
    const known = db.prepare("SELECT COUNT(*) n FROM users WHERE email LIKE '%@%' AND email NOT LIKE 'person:%' AND email != ?").get(process.env.LOCAL_USER_EMAIL || 'local@home').n;
    if (!first || !known) return null;
    const e = await cfEmail(c);
    if (!e) return `This server already has budgets, so its password can only be created through your Cloudflare address (signed in), not from ${new URL(c.req.url).host}.`;
    const u = personFor(e);
    if (roleIn(first.id, u.id) !== 'owner') return `You're signed in to Cloudflare as ${e}, which isn't an owner of this server's main budget. Sign in as the person who set the server up.`;
    return u;
  };
  app.get('/setup', async c => { if (hasPassword()) return c.redirect('/login'); const g = await setupGate(c); return html(c, setupPage(typeof g === 'string' ? g : ''), typeof g === 'string' ? 403 : 200); });
  app.post('/setup', async c => {
    if (hasPassword()) return c.redirect('/login');
    const g = await setupGate(c); if (typeof g === 'string') return html(c, setupPage(g), 403);
    const f = await c.req.parseBody();
    const pw = String(f.password || '');
    if (pw.length < 8) return html(c, setupPage('Use at least 8 characters.'), 400);
    if (pw !== String(f.again || '')) return html(c, setupPage("The two passwords don't match."), 400);
    if (!(await createPassword(pw))) return c.redirect('/login');   // another first visit just created it
    if (g) makeAdmin(g.id);   // whoever creates it through Cloudflare is the admin
    const d = newDevice('First browser', 'browser', admin().id);
    c.header('Set-Cookie', sessionCookie(d.token, secure(c)));
    // Next: the app's setup tutorial (accounts, paycheck, bills, everyday amounts), which ends with
    // connecting a phone. A server that already has a budget with accounts (moved or restored) goes
    // straight to the budget instead.
    const has = sqlite.prepare('SELECT COUNT(*) AS n FROM accounts a JOIN members m ON m.household_id = a.household_id WHERE m.user_id = ? AND a.deleted = 0').get(admin().id).n;
    return c.redirect(has ? '/#/budget' : '/#/setup');
  });
  app.get('/login', c => (!hasPassword() ? c.redirect('/setup') : html(c, loginPage())));
  app.post('/login', async c => {
    const f = await c.req.parseBody();
    const r = await tryPassword(ip(c), String(f.password || ''), fromHomeNetwork(c));
    if (r === 'limited') return html(c, loginPage('Too many tries. Wait a few minutes and try again.'), 429);
    if (r !== 'ok') return html(c, loginPage('That password is not right.'), 401);
    const d = newDevice(String(f.name || '').trim() || (c.req.header('user-agent') || 'Browser').replace(/^.*\((?:[^;)]*;\s*)?([^;)]+).*$/, '$1').slice(0, 40), 'browser', admin().id);
    c.header('Set-Cookie', sessionCookie(d.token, secure(c)));
    return c.redirect('/');
  });
  // Someone the admin added signs a browser in with the code shown for them under Pair a phone.
  app.post('/login/code', async c => {
    if (!allowed(ip(c), 'pair')) return html(c, loginPage('Too many tries. Wait 10 minutes and try again.'), 429);
    const f = await c.req.parseBody();
    const got = takePairCode(f.code);
    if (!got) { failed(ip(c), 'pair'); return html(c, loginPage("That code isn't valid. Codes work once, for 10 minutes: ask for a new one from Settings › Sync & server › Pair a phone (or /pair on this server)."), 401); }
    const uid = got.user_id || admin().id;
    if (!userById(uid)) return html(c, loginPage('That person was removed from this server.'), 401);
    const d = newDevice(String(f.name || '').trim() || 'Browser', 'browser', uid);
    c.header('Set-Cookie', sessionCookie(d.token, secure(c)));
    return c.redirect('/');
  });
  const signOut = c => { const d = signedIn(c); if (d) removeDevice(d.id); c.header('Set-Cookie', sessionCookie('', secure(c)).replace(/Max-Age=\d+/, 'Max-Age=0')); return c.redirect('/login'); };
  // The app's own "Sign out" link signs out at once; a link from anywhere else (another website,
  // an email) asks first, so nobody can sign you out from their page.
  app.get('/logout', c => ((c.req.header('sec-fetch-site') || '').toLowerCase() === 'same-origin' ? signOut(c) : html(c, logoutPage())));
  app.post('/logout', signOut);
  app.get('/pair', async c => {
    if (!hasPassword()) return c.redirect('/setup');
    const v = await viewer(c); if (!v) return signedIn(c) ? signOut(c) : c.redirect('/login');   // signed in as someone since removed
    const forId = v.admin && userById(c.req.query('for') || '') ? c.req.query('for') : v.id;   // only the admin pairs for others
    const mine = v.admin ? budgetsOf(v.id).map(b => ({ id: b.id, name: b.name })) : [];
    // The admin opening this page from the home network: that's the home address (nobody else sets it).
    const o = origin(c);
    if (v.admin && isPrivate(o) && o !== homeAddress()) setHomeAddress(o);
    return html(c, await pairPage(o, newPairCode(forId), c.req.query('ok') || '', v, v.admin ? people() : [], mine, forId));
  });
  // The QR code's link: no sign-in needed (the code in it is the secret, and it works once).
  // Only this server's own addresses are offered (home, away, or the one this link was opened on),
  // so a link can't send a phone to pair with someone else's server.
  app.get('/pair/open', c => {
    const code = String(c.req.query('c') || '').replace(/\D/g, '').slice(0, 6);
    const trim = x => String(x || '').trim().replace(/\/+$/, '');
    const u = trim(c.req.query('u')), a = trim(c.req.query('a'));
    if (code.length !== 6 || !/^https?:\/\//.test(u)) return c.text('This pairing link is incomplete. Show a new code on Pair a phone (Settings › Sync & server › Pair a phone, or /pair on the server).', 400);
    const own = [homeAddress(), awayAddress(), origin(c)].map(trim).filter(Boolean);
    if (!own.includes(u)) return c.text("This pairing link isn't for this server. Show a new code on its Pair a phone page (Settings › Sync & server › Pair a phone, or /pair on that server).", 400);
    return html(c, pairOpenPage(u, a && a !== u && own.includes(a) ? a : '', code));
  });
  app.post('/pair/home', async c => { const v = await viewer(c); if (!v?.admin) return c.redirect('/login'); const f = await c.req.parseBody(); const u = String(f.home || '').trim().replace(/\/+$/, ''); if (u && !/^https?:\/\//.test(u)) return c.redirect(back('The home address must start with http:// or https://')); setHomeAddress(u); return c.redirect(back(u ? 'Home address saved' : 'Home address removed')); });
  app.post('/pair/away', async c => { const v = await viewer(c); if (!v) return c.redirect('/login'); if (!v.admin) return c.redirect(back('Only the admin can change the server address')); const f = await c.req.parseBody(); const u = String(f.away || '').trim().replace(/\/+$/, ''); if (u && !/^https?:\/\//.test(u)) return c.redirect(back('The away address must start with http:// or https://')); setAwayAddress(u); return c.redirect(back(u ? 'Away address saved' : 'Away address removed')); });
  app.post('/pair/remove', async c => { const v = await viewer(c); if (!v) return c.redirect('/login'); const f = await c.req.parseBody(); removeDevice(String(f.id || ''), v?.admin ? null : v?.id || '-'); return c.redirect(back('Device removed')); });
  app.post('/people/add', async c => {
    const v = await viewer(c); if (!v?.admin) return c.redirect('/login');
    const f = await c.req.parseBody();
    try { const p = addPerson(f.name, String(f.budget || 'new'), v.id, String(f.role || 'spender')); return c.redirect(back(`Added ${p.name}. Scan this code with their phone, or type it on their browser's sign-in page.`, p.id)); }
    catch (e) { return c.redirect(back(e.message)); }
  });
  app.post('/people/remove', async c => {
    const v = await viewer(c); if (!v?.admin) return c.redirect('/login');
    const f = await c.req.parseBody();
    try { const name = label(userById(String(f.id || ''))); removePerson(String(f.id || '')); return c.redirect(back(`Removed ${name}`)); }
    catch (e) { return c.redirect(back(e.message)); }
  });
  // The phone's side of pairing: a valid code buys a device key. No other sign-in needed.
  app.post('/api/pair', async c => {
    if (!hasPassword()) return c.json({ error: 'This server has no password yet. Open it in a browser first.' }, 409);
    if (!allowed(ip(c), 'pair')) return c.json({ error: 'Too many tries. Wait 10 minutes.' }, 429);
    const b = await c.req.json().catch(() => ({}));
    // k: the keyId the phone expects (from the QR link or /api/pair-code). Another server's: refuse
    // before the code is used up or a device made, and don't count it as a wrong code. keyId (public)
    // lets a phone that trusts an old key show this server's current one for comparison.
    if (b && b.k != null && String(b.k).toLowerCase() !== serverKeyId) return c.json({ error: "This pairing code is for a different server. Show a new code on the server you want, under Settings › Sync & server › Pair a phone (or /pair on that server).", keyId: serverKeyId }, 409);
    const got = takePairCode(b.code);
    if (!got) { failed(ip(c), 'pair'); return c.json({ error: "That code isn't valid. Codes work once, for 10 minutes: show a new one under Pair a phone (Settings › Sync & server in your server's browser page)." }, 401); }
    // The admin's phone paired at home: that's the home address (nobody else's pairing sets it).
    const byAdmin = !got.user_id || got.user_id === admin()?.id;
    if (byAdmin && isPrivate(origin(c)) && !homeAddress()) setHomeAddress(origin(c));
    const d = newDevice(String(b.name || 'Phone').slice(0, 60), 'phone', got.user_id && userById(got.user_id) ? got.user_id : admin().id);
    return c.json({ token: d.token, away: awayAddress() || null, version: VERSION, keyId: serverKeyId });
  });
  // HTML pages need a signed-in browser (assets and the API decide for themselves). A paired
  // phone's key (Authorization: Bearer, as on /api) opens them too: the app downloads index.html
  // with it when it updates its screens (UiBundles.kt), and doesn't follow redirects.
  const bearerDevice = c => { const b = (c.req.header('authorization') || '').replace(/^Bearer\s+/i, '').trim(); return b ? deviceFor(b) : null; };
  app.use('*', async (c, next) => {
    const p = c.req.path;
    const isPage = c.req.method === 'GET' && !p.startsWith('/api/') && !p.startsWith('/assets/') && !/\.[a-z0-9]+$/i.test(p) || p === '/index.html';
    if (isPage && !signedIn(c) && !bearerDevice(c) && !(HYBRID && await cfEmail(c))) return c.redirect(hasPassword() ? '/login' : '/setup');
    await next();
  });
}

const api = new Hono();
api.use('*', auth);

const me = u => ({ id: u.id, email: u.email.startsWith('person:') || u.email === (process.env.LOCAL_USER_EMAIL || 'local@home') ? null : u.email, name: label(u), is_admin: !!u.is_admin });
// shared: whether people here are told apart (open/local mode: one shared person for everyone).
// Password mode: who may create the server password when there isn't one yet. On a server that
// already has budgets, an owner of its first (main) budget, who then becomes the admin.
const mayCreatePassword = u => {
  if (authMode !== 'password' || hasPassword()) return false;
  const first = db.prepare('SELECT id FROM households ORDER BY created_at LIMIT 1').get();
  return !first || roleIn(first.id, u.id) === 'owner';
};
// cloudflare: whether Cloudflare sign-ins (and so sharing by email) work on this server.
api.get('/me', c => c.json({ user: me(c.get('user')), auth: authMode, budget: c.get('hh'), role: c.get('role'), separate: !c.get('shared'), password: authMode === 'password' ? { set: hasPassword(), canCreate: mayCreatePassword(c.get('user')), canChange: hasPassword() && !!c.get('user').is_admin, needCurrent: !(HYBRID && c.get('viaCf')), home: homeAddress() || null } : null, cloudflare: authMode === 'cloudflare' || HYBRID || (authMode === 'open' && !!process.env.CF_ACCESS_AUD) }));

// Budgets this person belongs to. Each is stored apart from the others (its own household), and
// all of them are in the nightly backup. Requests pick one with the X-Budget header.
const allBudgets = () => db.prepare("SELECT id, name, created_at, 'owner' AS role FROM households ORDER BY created_at").all();
api.get('/budgets', c => { const u = c.get('user'); return c.json({ main: u.household_id, list: listHouseholds(c.get('shared') ? allBudgets() : budgetsOf(u.id)) }); });
api.post('/budgets', async c => { const { name } = await c.req.json().catch(() => ({})); return c.json(newHousehold(name, c.get('user').id)); });
const ownerOf = (c, id) => (c.get('shared') ? !!db.prepare('SELECT 1 FROM households WHERE id = ?').get(id) : roleIn(id, c.get('user').id) === 'owner');
api.patch('/budgets/:id', async c => {
  if (!ownerOf(c, c.req.param('id'))) return c.json({ error: "Only this budget's owner can rename it." }, 403);
  const { name } = await c.req.json().catch(() => ({}));
  if (!name || !name.trim()) return c.json({ error: 'name required' }, 400);
  renameHousehold(c.req.param('id'), name); return c.json({ ok: true });
});
api.delete('/budgets/:id', async c => {
  const id = c.req.param('id'), u = c.get('user');
  if (!ownerOf(c, id)) return c.json({ error: "Only this budget's owner can delete it." }, 403);
  const { confirm } = await c.req.json().catch(() => ({}));
  if (confirm !== 'YES') return c.json({ error: 'confirm must be YES' }, 400);
  if ((c.get('shared') ? allBudgets() : budgetsOf(u.id)).length <= 1) return c.json({ error: "This is your only budget, so it can't be deleted. Erase it instead under Settings › Data." }, 400);
  try { return c.json(deleteHousehold(id, () => dropHousehold(id))); } catch (e) { return c.json({ error: e.message }, 400); }
});

// Who can open a budget. Everyone in it can see the list; owners add and remove people.
// Cloudflare (and open mode with Cloudflare sign-in): people are added by email; they see the budget
// when they first sign in. Password mode: people the admin added on the server's Pair a phone page.
// An ordinary address: letters, digits and the usual punctuation before the @, a real domain after.
const EMAIL = /^(?!\.)(?!.*\.\.)[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}(?<!\.)@(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const memberOk = (c, id) => ownerOf(c, id) || !!roleIn(id, c.get('user').id);
api.get('/budgets/:id/members', c => {
  if (!memberOk(c, c.req.param('id'))) return c.json({ error: 'no such budget' }, 404);
  const u = c.get('user');
  return c.json({ colors: COLORS, members: membersOf(c.req.param('id')).map(m => ({ ...m, you: m.id === u.id })), people: authMode === 'password' ? peopleFor(u).map(p => ({ id: p.id, name: p.name })) : null });
});
api.post('/budgets/:id/members', async c => {
  const id = c.req.param('id');
  if (!ownerOf(c, id)) return c.json({ error: "Only this budget's owner can share it." }, 403);
  const b = await c.req.json().catch(() => ({}));
  let person = null;
  if (b.person) person = authMode === 'password' ? userById(b.person) : null;
  else if (authMode === 'cloudflare' || authMode === 'open' || HYBRID) {
    const email = String(b.email || '').trim().toLowerCase();
    if (!EMAIL.test(email) || email.length > 254) return c.json({ error: 'Type their email address, the one they sign in to Cloudflare with.' }, 400);
    person = personFor(email, { invitedTo: id });
  }
  if (!person) return c.json({ error: authMode === 'local' ? 'This server uses AUTH_MODE=local: everyone already shares every budget.' : 'Choose someone to share with.' }, 400);
  const was = roleIn(id, person.id);
  try {
    if (was) { if (ROLES.includes(b.role)) setRole(id, person.id, b.role); }
    else addMember(id, person.id, ROLES.includes(b.role) ? b.role : 'spender');
  } catch (e) { return c.json({ error: e.message }, 400); }
  return c.json({ ok: true, members: membersOf(id) });
});
api.delete('/budgets/:id/members/:uid', c => {
  const id = c.req.param('id'), uid = c.req.param('uid'), u = c.get('user');
  if (uid !== u.id && !ownerOf(c, id)) return c.json({ error: "Only this budget's owner can remove people." }, 403);
  if (uid === u.id && budgetsOf(u.id).length <= 1) return c.json({ error: "This is your only budget, so you can't leave it." }, 400);
  try { removeMember(id, uid); } catch (e) { return c.json({ error: e.message }, 400); }
  return c.json({ ok: true, members: membersOf(id) });
});
// Password mode: create the server password from the app (when there isn't one) or change it (the
// admin, with the current one). Same rules as the server's own setup page.
api.post('/server-password', async c => {
  if (authMode !== 'password') return c.json({ error: 'This server does not use a password.' }, 400);
  const u = c.get('user');
  const { password, current } = await c.req.json().catch(() => ({}));
  const pw = String(password || '');
  if (pw.length < 8) return c.json({ error: 'Use at least 8 characters.' }, 400);
  if (!hasPassword()) {
    if (!mayCreatePassword(u)) return c.json({ error: "Only an owner of this server's main budget can create its password." }, 403);
    if (!(await createPassword(pw))) return c.json({ error: 'The server password was just created by someone else. Sign in with it.' }, 409);
    makeAdmin(u.id);
    return c.json({ ok: true, created: true });
  }
  if (!u.is_admin) return c.json({ error: "Only the server's admin can change its password." }, 403);
  // Signed in through Cloudflare as the admin: Cloudflare already vouched for them, so a forgotten
  // password can be replaced without the old one.
  // A new password signs out every other browser and phone (theirs pair again): whoever knew the
  // old one keeps nothing. The device making the change stays signed in.
  const changed = async () => { await setPassword(pw); return c.json({ ok: true, changed: true, signedOut: removeOtherDevices(c.get('device')?.id ?? null) }); };
  if (HYBRID && (await cfEmail(c)) === u.email) return changed();
  const r = await tryPassword(clientIp(c), String(current || ''), fromHomeNetwork(c));
  if (r === 'limited') return c.json({ error: 'Too many tries. Wait a few minutes and try again.' }, 429);
  if (r !== 'ok') return c.json({ error: 'The current password is not right.' }, 403);
  return changed();
});

// Password mode: a one-time pairing code for the person asking (it signs a device in as them).
// The app uses it when it's connected through Cloudflare and the home address refuses it for want
// of this phone's key: it fetches a code through Cloudflare and pairs at home by itself.
api.post('/pair-code', c => (authMode === 'password' && hasPassword() ? c.json({ code: newPairCode(c.get('user').id), keyId: serverKeyId }) : c.json({ error: authMode === 'password' ? 'Create the server password first (Settings › Sync & server › Server password).' : 'This server does not pair phones.' }, 400)));

// Who entered this budget's transactions (names and colours for the initials on each one).
api.get('/authors', c => c.json({ authors: authorsOf(c.get('hh')) }));
// Someone's colour in a budget: owners set anyone's, and everyone their own.
api.post('/budgets/:id/members/:uid/color', async c => {
  const id = c.req.param('id'), uid = c.req.param('uid');
  if (uid !== c.get('user').id && !ownerOf(c, id)) return c.json({ error: "Only this budget's owner can change someone else's colour." }, 403);
  if (!memberOk(c, id)) return c.json({ error: 'no such budget' }, 404);
  const { color } = await c.req.json().catch(() => ({}));
  if (color && !COLORS.includes(color)) return c.json({ error: 'Pick one of the colours shown.' }, 400);
  return setColor(id, uid, color || null) ? c.json({ ok: true }) : c.json({ error: 'Not in this budget' }, 404);
});

// Password mode: the list of people, for sharing. Names only.
// Someone other than the admin sees only the people they already share a budget with.
api.get('/people', c => c.json(authMode === 'password' ? peopleFor(c.get('user')).map(p => ({ id: p.id, name: p.name })) : []));

// Full snapshot for first load / new device.
api.get('/bootstrap', c => {
  const hh = c.get('hh');
  const data = {};
  for (const t of SYNC_TABLES) data[t] = db.prepare(`SELECT * FROM ${t} WHERE household_id = ?`).all(hh);
  const cursor = db.prepare('SELECT COALESCE(MAX(seq),0) AS s FROM change_log WHERE household_id = ?').get(hh).s;
  return c.json({ cursor, data, version: VERSION, role: c.get('role'), actor: c.get('user').email, epoch: epochOf(hh) });
});

// Push local changes, pull everything newer than cursor.
api.post('/sync', async c => {
  const hh = c.get('hh');
  const body = await c.req.json().catch(() => null);
  if (!body || typeof body !== 'object') return c.json({ error: 'Send the changes as JSON.', code: 'bad_json' }, 400);
  const cursor = Number(body.cursor || 0);
  const incoming = body.changes || {};
  const applied = {};
  let conflicts = 0;
  const role = c.get('role'), actor = c.get('user').email;
  // Changes this person's level doesn't allow are refused; the server's own version of each such
  // row goes back (current), or none if it never existed here, so the device puts it back.
  // A row that isn't valid (money that isn't a number, a date that isn't one...) is refused the
  // same way, on its own; invalid says which and why. The rest of the batch goes through.
  const refused = {}, current = {}, invalid = {};
  // adjusted: rows this device sent that the server stored differently from how they were sent
  // (dated by the server's clock instead of a fast device clock, not taken because the server's
  // copy is newer, or a value normalised): the server's stored row, so the device takes it as is.
  // Not refusals (those are refused/current). Older apps ignore the field.
  const adjusted = {}, adj = Object.fromEntries(SYNC_TABLES.map(t => [t, new Map()]));
  transaction(() => {
    for (const t of SYNC_TABLES) {
      applied[t] = 0;
      for (const sent of Array.isArray(incoming[t]) ? incoming[t] : []) {
        if (!sent || !sent.id || (typeof sent.id !== 'string' && typeof sent.id !== 'number')) continue;
        const prev = db.prepare(`SELECT * FROM ${t} WHERE id = ? AND household_id = ?`).get(String(sent.id), hh);
        const refuse = why => { (refused[t] ||= []).push(sent.id); if (prev) (current[t] ||= []).push(prev); if (why) (invalid[t] ||= []).push({ id: String(sent.id), error: why }); };
        const chk = checkRow(t, sent, !prev, prev);
        if (chk.error) { refuse(chk.error); continue; }
        const row = spenderRow(role, actor, t, prev, chk.row);
        if (!mayWrite(role, actor, t, prev, row, hh)) { refuse(); continue; }
        const r = upsert(t, row, hh, actor);
        if (r.invalid) { refuse(r.invalid); continue; }
        if (r.conflict) { conflicts++; continue; }
        applied[t]++;
        const stored = storedRow(t, r.id, hh);
        if (stored && differs(sent, stored)) adj[t].set(stored.id, stored); else adj[t].delete(String(r.id));
      }
      if (adj[t].size) adjusted[t] = [...adj[t].values()];
    }
  });
  return c.json({ applied, conflicts, refused, current, invalid, adjusted, role, actor, epoch: epochOf(hh), version: VERSION, ...changesSince(hh, cursor) });
});

const storedRow = (t, id, hh) => (id == null ? null : db.prepare(`SELECT * FROM ${t} WHERE id = ? AND household_id = ?`).get(String(id), hh) || null);
/** Whether the server stored a row differently from how a device sent it (any column it sent; household_id is the server's). */
function differs(sent, stored) {
  for (const k of Object.keys(sent)) {
    if (k === 'household_id' || !(k in stored)) continue;
    if (sent[k] !== stored[k] && !(sent[k] == null && stored[k] == null)) return true;
  }
  return false;
}

// "Add purchases" people: their new purchases are always recorded as theirs, and deleting one of
// their rows deletes it and changes nothing else (the rest of what they send is ignored).
function spenderRow(role, actor, t, prev, row) {
  if (role !== 'spender') return row;
  if (prev && row.deleted) return { id: row.id, deleted: 1, ...(row.updated_at != null ? { updated_at: row.updated_at } : {}) };
  return t === 'transactions' && !prev ? { ...row, created_by: actor } : row;
}

// Simple REST for scripting / curl testing.
const rowOk = (c, t, id, row = null) => mayWrite(c.get('role'), c.get('user').email, t, id ? db.prepare(`SELECT * FROM ${t} WHERE id = ? AND household_id = ?`).get(id, c.get('hh')) : undefined, row, c.get('hh'));
const notAllowed = c => c.json({ error: c.get('role') === 'viewer' ? 'You can view this budget but not change it.' : 'You can add purchases in this budget, and change the ones you added. Ask an owner for anything else.' }, 403);
/** Route guard: people who can change everything in the budget (owners and members). */
const editorsOnly = async (c, next) => (canChangeAll(c.get('role')) ? next() : notAllowed(c));
const isObj = b => !!b && typeof b === 'object' && !Array.isArray(b);
/** One row through the REST routes: validated, the person's level checked, then written. */
function writeRow(c, t, b) {
  const hh = c.get('hh'), role = c.get('role'), actor = c.get('user').email;
  const prev = b.id != null ? db.prepare(`SELECT * FROM ${t} WHERE id = ? AND household_id = ?`).get(String(b.id), hh) : undefined;
  const chk = checkRow(t, b, !prev, prev);
  if (chk.error) return c.json({ error: chk.error, code: 'invalid_row' }, 400);
  const row = spenderRow(role, actor, t, prev, chk.row);
  if (!mayWrite(role, actor, t, prev, row, hh)) return notAllowed(c);
  const r = upsert(t, row, hh, actor);
  if (r.invalid) return c.json({ error: r.invalid, code: 'invalid_row' }, 400);
  if (r.conflict) return c.json(r);
  // row: the row as the server now stores it (a clamped date, a newer copy it kept, normalised
  // values), adjusted: true when that isn't what was sent.
  const stored = storedRow(t, r.id, hh);
  return c.json(stored ? { ...r, row: stored, adjusted: differs(b, stored) } : r);
}
const badBody = c => c.json({ error: 'Send the row as a JSON object.', code: 'bad_json' }, 400);
for (const t of SYNC_TABLES) {
  api.get(`/${t}`, c => c.json(list(t, c.get('hh'))));
  api.post(`/${t}`, async c => { const b = await c.req.json().catch(() => null); return isObj(b) ? writeRow(c, t, b) : badBody(c); });
  api.put(`/${t}/:id`, async c => { const b = await c.req.json().catch(() => null); return isObj(b) ? writeRow(c, t, { ...b, id: c.req.param('id'), updated_at: writeTime(t, c.req.param('id'), c.get('hh')) }) : badBody(c); });
  api.delete(`/${t}/:id`, c => (rowOk(c, t, c.req.param('id'), { deleted: 1 }) ? c.json(softDelete(t, c.req.param('id'), c.get('hh'))) : notAllowed(c)));
}

// Convenience: create both legs of a transfer in one call.
api.post('/transfer', editorsOnly, async c => {   // transfers (and card payments) aren't purchases
  const hh = c.get('hh');
  const { from_account_id, to_account_id, amount, date, memo = '' } = (await c.req.json().catch(() => null)) || {};
  const transfer_id = crypto.randomUUID();
  const ts = now();
  const cents = checkRow('transactions', { amount }).row?.amount;
  if (cents == null) return c.json({ error: 'amount must be a whole number of cents', code: 'invalid_row' }, 400);
  const legs = [
    { account_id: from_account_id, date, amount: -Math.abs(cents), memo, transfer_id, payee: 'Transfer', updated_at: ts },
    { account_id: to_account_id, date, amount: Math.abs(cents), memo, transfer_id, payee: 'Transfer', updated_at: ts },
  ];
  const bad = legs.map(l => checkRow('transactions', l, true).error).find(Boolean);
  if (bad) return c.json({ error: bad, code: 'invalid_row' }, 400);
  transaction(() => { for (const l of legs) upsert('transactions', l, hh); });
  return c.json({ transfer_id });
});

api.get('/balances', c => c.json(accountBalances(c.get('hh'))));
api.get('/budget/:month', c => c.json(monthView(c.get('hh'), c.req.param('month'))));
api.get('/reports/spending', c => c.json(spendingReport(c.get('hh'), c.req.query())));

// Reconcile: mark all cleared transactions up to today as reconciled, snapshot balance.
api.post('/accounts/:id/reconcile', editorsOnly, async c => {
  const hh = c.get('hh');
  const id = c.req.param('id');
  const { balance } = (await c.req.json().catch(() => null)) || {};   // statement balance in cents
  const chk = checkRow('accounts', { reconciled_balance: balance });
  if (chk.error) return c.json({ error: 'balance must be a whole number of cents', code: 'invalid_row' }, 400);
  const ts = now();
  transaction(() => {
    db.prepare(`UPDATE transactions SET cleared = 2, updated_at = ? WHERE household_id = ? AND account_id = ? AND cleared = 1 AND deleted = 0`).run(ts, hh, id);
    for (const r of db.prepare('SELECT id FROM transactions WHERE account_id = ? AND updated_at = ?').all(id, ts))
      db.prepare('INSERT INTO change_log (household_id, tbl, row_id, at) VALUES (?,?,?,?)').run(hh, 'transactions', r.id, ts);
    upsert('accounts', { id, reconciled_balance: chk.row.reconciled_balance, reconciled_at: ts, updated_at: ts }, hh);
  });
  return c.json({ ok: true });
});

// Push reminders
api.get('/push/key', c => c.json({ key: publicKey(), subscribed: subCount(c.get('hh')) }));
api.post('/push/subscribe', async c => {
  const r = pushSubscribe(c.get('hh'), c.get('user').email, await c.req.json().catch(() => null));
  return r.error ? c.json({ error: r.error, code: 'bad_endpoint' }, 400) : c.json({ id: r.id });
});
api.post('/push/unsubscribe', async c => { const { endpoint } = (await c.req.json().catch(() => null)) || {}; pushUnsubscribe(c.get('hh'), endpoint); return c.json({ ok: true }); });
api.post('/push/test', editorsOnly, async c => c.json({ sent: await sendToHousehold(c.get('hh'), { title: 'Budget reminders are on', body: 'You\'ll get a note the morning a scheduled bill is due.', url: '/#/budget', tag: 'test' }) }));

// Backups: list, restore, integrity
api.get('/backups', ownerOnly, c => c.json(listBackups(c.get('hh'))));
api.post('/restore', ownerOnly, async c => {
  const { file, confirm } = await c.req.json();
  if (confirm !== 'YES') return c.json({ error: 'confirm must be YES' }, 400);
  try { return c.json(restoreFrom(file, c.get('hh'))); } catch (e) { return c.json({ error: e.message }, 400); }
});
api.get('/integrity', c => c.json(lastIntegrity(c.get('hh'))));
api.post('/integrity/run', editorsOnly, c => c.json(integrityCheck(c.get('hh'))));

// Full reset: wipes every row for this household (all tables + change log) after a
// safety backup. Nothing is re-seeded, so an import afterwards has no duplicates.
api.post('/reset', ownerOnly, async c => {
  const hh = c.get('hh');
  const { confirm } = await c.req.json();
  if (confirm !== 'YES') return c.json({ error: 'confirm must be YES' }, 400);
  const backup = backupNow();
  transaction(() => {
    for (const t of SYNC_TABLES) db.prepare(`DELETE FROM ${t} WHERE household_id = ?`).run(hh);
    db.prepare('DELETE FROM change_log WHERE household_id = ?').run(hh);
  });
  newEpoch(hh);
  return c.json({ ok: true, backup });
});

// Backup / export / import
api.post('/backup', editorsOnly, c => c.json({ file: backupNow() }));
api.get('/export', c => {
  const hh = c.get('hh');
  const data = {};
  for (const t of SYNC_TABLES) data[t] = db.prepare(`SELECT * FROM ${t} WHERE household_id = ? AND deleted = 0`).all(hh);
  c.header('Content-Disposition', `attachment; filename="budget-export-${new Date().toISOString().slice(0, 10)}.json"`);
  return c.json({ version: 1, exported_at: now(), data });
});
api.post('/import', editorsOnly, async c => {
  const hh = c.get('hh');
  const { data } = (await c.req.json().catch(() => null)) || {};
  let n = 0, skipped = 0;
  transaction(() => {
    for (const t of SYNC_TABLES) for (const row of Array.isArray(data?.[t]) ? data[t] : []) {
      if (!isObj(row)) { skipped++; continue; }
      if (upsert(t, { ...row, updated_at: now() }, hh).invalid) skipped++; else n++;
    }
  });
  return c.json({ imported: n, skipped });
});

// The UI files the Android app downloads to update its screens without a new APK. Only the app's
// own files are listed (no service worker or PWA manifest), each with a checksum the app verifies.
const WEB_PKG = existsSync(join(here, '..', 'web', 'package.json')) ? JSON.parse(readFileSync(join(here, '..', 'web', 'package.json'), 'utf8')) : {};
let uiManifest = null;
function buildUiManifest() {
  if (!existsSync(WEB_DIR)) return null;
  const files = [];
  const walk = dir => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      const rel = full.slice(WEB_DIR.length + 1).split('\\').join('/');
      if (statSync(full).isDirectory()) { walk(full); continue; }
      if (/^(sw\.js|sw\.mjs|registerSW\.js|manifest\.webmanifest)$/.test(rel) || rel.startsWith('workbox-') || rel.endsWith('.woff')) continue;
      const buf = readFileSync(full);
      files.push({ path: rel, size: buf.length, sha256: createHash('sha256').update(buf).digest('hex') });
    }
  };
  walk(WEB_DIR);
  const version = VERSION, minBridge = Number(WEB_PKG.minBridge || 1), keyId = serverKeyId;
  // Signed once here (the manifest is cached): "signed" holds the exact bytes the signature covers,
  // and the phone reads version, minBridge and files only from them. Key order is part of the contract.
  const bytes = Buffer.from(JSON.stringify({ version, minBridge, keyId, files: files.map(f => ({ path: f.path, size: f.size, sha256: f.sha256 })) }), 'utf8');
  return { version, minBridge, files, signed: bytes.toString('base64'), sig: signBytes(bytes), key: serverPublicKey, keyId };
}
api.get('/app/manifest', c => c.json(uiManifest ||= buildUiManifest() || { version: VERSION, minBridge: 1, files: [] }));

app.route('/api', api);

// Static PWA with SPA fallback.
if (existsSync(WEB_DIR)) {
  // Never let a CDN (Cloudflare caches .js by default) or the browser hold on to the files
  // that decide which build is running. Hashed /assets/* are safe to cache forever.
  app.use('/*', async (c, next) => {
    await next();
    const p = c.req.path;
    // no-transform: proxies (Cloudflare's script injection, email obfuscation...) must hand over the files
    // byte for byte; the Android app checks every one against /api/app/manifest.
    if (p.startsWith('/assets/')) c.header('Cache-Control', 'public, max-age=31536000, immutable, no-transform');
    else if (p === '/' || p === '/index.html' || p === '/sw.js' || p === '/registerSW.js' || p === '/manifest.webmanifest' || p.startsWith('/workbox-'))
      c.header('Cache-Control', 'no-cache, no-store, must-revalidate, no-transform');
    else c.header('Cache-Control', 'no-cache, no-transform');
  });
  app.use('/*', serveStatic({ root: WEB_DIR.replace(process.cwd() + '/', '') }));
  const index = readFileSync(join(WEB_DIR, 'index.html'), 'utf8');
  app.get('*', c => { c.header('Cache-Control', 'no-cache, no-store, must-revalidate, no-transform'); return c.html(index); });
} else {
  app.get('/', c => c.text('API running. Web build not found in web/dist.'));
}

// Scheduled jobs (server local time, so set TZ in the compose file):
//  from 03:00 the day's backup + integrity check (catches up if the server was off at 3);
//  08:00 "due today" push reminders. Backups are kept 14 days (KEEP_DAYS).
const REMIND_HOUR = Number(process.env.REMIND_HOUR || 8);
setInterval(() => {
  const d = new Date();
  if (d.getHours() >= 3 && !hasDailyBackup()) {
    backupNow('daily');
    for (const h of db.prepare('SELECT id FROM households').all()) { try { integrityCheck(h.id); } catch (e) { console.error('integrity', e); } }
  }
  if (d.getHours() === REMIND_HOUR && d.getMinutes() === 0) {
    const iso = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    remindDue(iso).then(n => n && console.log(`sent ${n} due reminders`)).catch(e => console.error('remind', e));
  }
}, 60_000);

// The screens key's short code, so the owner can compare it from the Docker/Unraid log (a channel the
// network can't tamper with). Public key id only: the private key is never logged.
console.log(`Screens key: ${keyFingerprint(serverKeyId)}`);
// PORT=0 takes any free port (the tests do this); the line below names the port actually used.
serve({ fetch: app.fetch, port: PORT }, info => console.log(`budget v${VERSION} on :${info?.port ?? PORT} (auth=${authMode}, data=${process.env.DATA_DIR || 'default'}${trustProxySetting ? `, trust proxy=${trustProxySetting} via ${trustProxyHeader}` : ''})`));
