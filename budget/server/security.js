// Request checks shared by every route: who is really asking (behind a proxy or not), which
// addresses this server answers to, and refusing requests another website makes a browser send.
//
// TRUST_PROXY (unset = trust nothing): forwarded headers (X-Forwarded-For or CF-Connecting-IP,
//   X-Forwarded-Host, X-Forwarded-Proto) are believed only when the request comes from a proxy
//   listed here. Values: a comma-separated list of IP addresses and IPv4 ranges (172.17.0.1,
//   10.0.0.0/8), "private" (any private/loopback address: Docker networks, a proxy on the LAN),
//   or "true" (any peer: only when nothing but the proxy can reach the server's port).
// TRUST_PROXY_HEADER: which header names the visitor's address: x-forwarded-for (the default; its
//   last entry, the one the proxy added) or cf-connecting-ip (Cloudflare Tunnel straight to the
//   server). Only that one is read, so a client can't pick a header the proxy passes through as is.
// ALLOWED_HOSTS: extra names the server answers to in AUTH_MODE=open (DNS rebinding guard), and
//   that its own pages may be opened from. Comma-separated: budget.example.com, *.example.com, or
//   * to switch the check off.
import { isIP, BlockList } from 'node:net';
import { homeAddress, awayAddress } from './pairing.js';

/** "::ffff:1.2.3.4" (an IPv4 peer on a dual-stack socket) is 1.2.3.4. */
export const normIp = ip => String(ip || '').trim().replace(/^\[|\]$/g, '').replace(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i, '$1').toLowerCase();

/** An IPv6 address as 8 numbers (null if it isn't one). */
function v6Words(ip) {
  if (isIP(ip) !== 6) return null;
  let s = ip.replace(/%.*$/, '');
  const m = s.match(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/);   // a trailing dotted IPv4 part
  if (m) s = s.slice(0, m.index) + ((+m[1] << 8) | +m[2]).toString(16) + ':' + ((+m[3] << 8) | +m[4]).toString(16);
  const [head, tail] = s.split('::');
  const h = head ? head.split(':') : [], t = tail != null && tail ? tail.split(':') : [];
  const words = tail != null ? [...h, ...Array(8 - h.length - t.length).fill('0'), ...t] : h;
  return words.length === 8 ? words.map(w => parseInt(w || '0', 16)) : null;
}
const v4Of = (hi, lo) => [hi >> 8, hi & 255, lo >> 8, lo & 255].join('.');
/** The IPv4 address inside a NAT64 (64:ff9b::/96, 64:ff9b:1::/48) or 6to4 (2002::/16) address. */
function embeddedV4(ip) {
  const w = v6Words(ip); if (!w) return null;
  if (w[0] === 0x64 && w[1] === 0xff9b) return v4Of(w[6], w[7]);
  if (w[0] === 0x2002) return v4Of(w[1], w[2]);
  return null;
}
const list = (v4, v6) => { const b = new BlockList(); for (const [a, n] of v4) b.addSubnet(a, n, 'ipv4'); for (const [a, n] of v6) b.addSubnet(a, n, 'ipv6'); return b; };
// Loopback, private, link-local, carrier-grade NAT (Tailscale). BlockList also matches ::ffff:a.b.c.d.
const PRIVATE = list(
  [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16]],
  [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10]]);
// Everything that isn't an ordinary public address: the above plus reserved, documentation,
// benchmarking, multicast and broadcast ranges, and IPv6 forms that hide an IPv4 address
// (::ffff:a.b.c.d is matched by the IPv4 rules: BlockList treats it as that IPv4 address).
const NOT_PUBLIC = list(
  [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
    ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]],
  [['::', 96], ['64:ff9b:1::', 48], ['100::', 64], ['2001::', 23], ['2001:db8::', 32], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8]]);
const check = (bl, ip) => { const n = normIp(ip), f = isIP(n); return f ? bl.check(n, f === 4 ? 'ipv4' : 'ipv6') : false; };
/** Loopback, private, link-local or carrier-grade NAT (Tailscale) address. */
export const isPrivateIp = ip => check(PRIVATE, ip);
/**
 * Whether an address is anything but an ordinary public one (for the server's own outgoing
 * requests): private, loopback, link-local, reserved, multicast, broadcast, or a mapped / NAT64 /
 * 6to4 address whose IPv4 part is one of those. Not an IP address at all also counts.
 */
export function isNonPublicIp(ip) {
  const n = normIp(ip);
  if (!isIP(n)) return true;
  if (check(NOT_PUBLIC, n)) return true;
  const inner = embeddedV4(n);
  return inner ? check(NOT_PUBLIC, inner) : false;
}
const v4 = s => s.split('.').reduce((n, p) => n * 256 + Number(p), 0);
const inV4 = (ip, base, bits) => isIP(ip) === 4 && (bits === 0 || (v4(ip) >>> (32 - bits)) === (v4(base) >>> (32 - bits)));
function matches(ip, entry) {
  if (entry === 'private') return isPrivateIp(ip);
  if (entry.includes('/')) { const [b, n] = entry.split('/'); return isIP(b) === 4 && inV4(ip, b, Number(n)); }
  return normIp(entry) === ip;
}

const TP = String(process.env.TRUST_PROXY || '').trim().toLowerCase();
const TRUST_ALL = ['1', 'true', 'yes', '*', 'all'].includes(TP);
const TRUST_LIST = TRUST_ALL || ['', '0', 'false', 'no'].includes(TP) ? [] : TP.split(',').map(s => s.trim()).filter(Boolean);
export const trustProxySetting = TRUST_ALL ? 'all' : TRUST_LIST.join(',') || null;
if (TRUST_ALL) console.warn(`[proxy] TRUST_PROXY=${TP} believes forwarded headers from anyone who can reach this port. If the port is also reachable without the proxy, a visitor can claim any address for each password try, and, when their connection arrives from a private address (another machine on the network, some Docker port mappings), claim a home address and skip the server-wide password limit. List the proxy's address in TRUST_PROXY instead (for example TRUST_PROXY=172.17.0.1), or make sure the port isn't published directly.`);
const TPH = String(process.env.TRUST_PROXY_HEADER || '').trim().toLowerCase();
export const trustProxyHeader = TPH === 'cf-connecting-ip' ? 'cf-connecting-ip' : 'x-forwarded-for';
if (TPH && TPH !== trustProxyHeader) console.warn(`[proxy] TRUST_PROXY_HEADER=${TPH} isn't one of x-forwarded-for, cf-connecting-ip: using x-forwarded-for.`);

/** The address of whoever opened the connection (the proxy, if there is one). */
export const peerIp = c => normIp(c.env?.incoming?.socket?.remoteAddress || '');
/** Whether this request came from a proxy listed in TRUST_PROXY. */
export const fromTrustedProxy = c => TRUST_ALL || (TRUST_LIST.length > 0 && TRUST_LIST.some(e => matches(peerIp(c), e)));

/** A forwarded address without a port: "1.2.3.4:5678" -> 1.2.3.4, "[::1]:443" -> ::1 (null if it isn't an IP). */
export function forwardedIp(v) {
  let s = String(v || '').trim();
  const br = s.match(/^\[([^\]]+)\](?::\d+)?$/);
  if (br) s = br[1];
  else if (/^\d+\.\d+\.\d+\.\d+:\d+$/.test(s)) s = s.slice(0, s.lastIndexOf(':'));
  const n = normIp(s);
  return isIP(n) ? n : null;
}

/** The client's IP for rate limiting: the socket's peer, or what a trusted proxy says in TRUST_PROXY_HEADER. */
export function clientIp(c) {
  const peer = peerIp(c) || '?';
  if (!fromTrustedProxy(c)) return peer;
  if (trustProxyHeader === 'cf-connecting-ip') return forwardedIp(c.req.header('cf-connecting-ip')) || peer;
  // The proxy appends the address it saw, so the last entry is the one it vouches for.
  const xff = (c.req.header('x-forwarded-for') || '').split(',').map(s => s.trim()).filter(Boolean);
  return forwardedIp(xff[xff.length - 1]) || peer;
}

/**
 * Whether a request counts as coming from the home network (the server-wide password cap neither
 * counts nor holds back those): its address ([clientIp]) is a private one. With TRUST_PROXY=true the
 * forwarded address is believed from any peer, so there a private forwarded address counts only when
 * the connection itself came from a private address too (where a proxy on this machine, in Docker or
 * on the LAN connects from). Someone reaching the port straight from the internet can then no longer
 * say "X-Forwarded-For: 192.168.1.5" to get past the cap. A proxy listed by address (or "private") is
 * believed as before.
 */
export function fromHomeNetwork(c) {
  if (!isPrivateIp(clientIp(c))) return false;
  return !TRUST_ALL || isPrivateIp(peerIp(c));
}

const first = v => (v || '').split(',')[0].trim();
/** The Host the browser used (host[:port], lowercase), from a trusted proxy's X-Forwarded-Host if any. */
export function requestHost(c) {
  const fwd = fromTrustedProxy(c) ? first(c.req.header('x-forwarded-host')) : '';
  return (fwd || c.req.header('host') || new URL(c.req.url).host).toLowerCase();
}
export function requestProto(c) {
  const fwd = fromTrustedProxy(c) ? first(c.req.header('x-forwarded-proto')).toLowerCase() : '';
  return fwd === 'https' || fwd === 'http' ? fwd : new URL(c.req.url).protocol.replace(':', '');
}
/** This server's address as the browser reached it, e.g. http://192.168.1.10:8085. */
export const requestOrigin = c => `${requestProto(c)}://${requestHost(c)}`;

/** "Host[:port]" or "[v6]:port" -> hostname, lowercase, without a trailing dot. */
export function hostnameOf(host) {
  const h = String(host || '').trim().toLowerCase();
  const name = h.startsWith('[') ? h.slice(1, h.indexOf(']') > 0 ? h.indexOf(']') : undefined) : (h.split(':').length > 2 ? h : h.split(':')[0]);
  return name.replace(/\.$/, '');
}
const stripDefaultPort = h => h.replace(/:(80|443)$/, '');
const hostOfUrl = u => { try { return new URL(u).host.toLowerCase(); } catch { return ''; } };

const ALLOWED = String(process.env.ALLOWED_HOSTS || '').split(',').map(s => hostnameOf(s.trim().replace(/^[a-z]+:\/\//i, '').replace(/\/.*$/, ''))).filter(Boolean);
const inAllowedList = name => ALLOWED.some(a => a === '*' || a === name || ((a.startsWith('*.') || a.startsWith('.')) && name.endsWith(a.replace(/^\*/, ''))));
/** The addresses saved on Pair a phone (home and away), as hostnames. */
const configuredHosts = () => [homeAddress(), awayAddress()].map(hostOfUrl).filter(Boolean).map(hostnameOf);

// Suffixes that are reserved or never delegated in public DNS, so no outsider can register a name
// under them and point it here: RFC 6762 (.local), RFC 8375 (.home.arpa), ICANN's .internal, and
// the long-standing private-use names routers and NAS boxes hand out. Public suffixes (ts.net...)
// are not here: anyone can get a name under those, so they need ALLOWED_HOSTS.
export const LOCAL_SUFFIXES = ['.local', '.lan', '.home.arpa', '.internal', '.localdomain', '.home', '.intranet', '.corp', '.private'];
export const isLocalName = name => name === 'localhost' || name.endsWith('.localhost') || !name.includes('.') || LOCAL_SUFFIXES.some(s => name.endsWith(s));

/**
 * Names that can't be pointed at this server by someone else's DNS (the DNS rebinding guard):
 * IP addresses, localhost, single-label names (nas), names under LOCAL_SUFFIXES (nas.lan,
 * tower.local, pi.home.arpa), the home and away addresses, and ALLOWED_HOSTS.
 */
export function hostIsKnown(host) {
  const name = hostnameOf(host);
  if (!name) return false;
  if (isIP(name)) return true;
  if (isLocalName(name)) return true;
  if (configuredHosts().includes(name)) return true;
  return inAllowedList(name);
}

/** Whether an Origin header is this server itself (any of the names it's reached by). */
export function sameOrigin(c, origin) {
  const o = hostOfUrl(origin);
  if (!o) return false;   // "null" (sandboxed frames, some redirects) or junk
  const mine = new Set([c.req.header('host'), fromTrustedProxy(c) ? first(c.req.header('x-forwarded-host')) : ''].filter(Boolean).map(h => stripDefaultPort(h.toLowerCase())));
  if (mine.has(stripDefaultPort(o))) return true;
  const name = hostnameOf(o);
  return configuredHosts().includes(name) || (ALLOWED.length > 0 && !ALLOWED.includes('*') && inAllowedList(name));
}

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);
// The only body types a page on another website can make a browser send without asking first.
const FORM_TYPES = /^\s*(text\/plain|application\/x-www-form-urlencoded|multipart\/form-data)\b/i;
const hasBody = c => Number(c.req.header('content-length') || 0) > 0 || !!c.req.header('transfer-encoding');
const refuse = (c, status, code, error) => (c.req.path.startsWith('/api/') || (c.req.header('accept') || '').includes('json')
  ? c.json({ error, code }, status)
  : c.text(error, status));

/**
 * Changes (anything but GET/HEAD/OPTIONS) that another website made a browser send are refused:
 * Sec-Fetch-Site: cross-site, or an Origin that isn't this server. The Android app's native
 * requests carry neither header, so they pass. /api changes with a body must not be form or
 * plain-text bodies (the app and the web UI send JSON; a body-less POST is fine).
 */
export async function csrfGuard(c, next) {
  if (SAFE.has(c.req.method)) return next();
  const site = (c.req.header('sec-fetch-site') || '').toLowerCase();
  const origin = c.req.header('origin');
  if (site === 'cross-site' || (origin !== undefined && !sameOrigin(c, origin)))
    return refuse(c, 403, 'cross_site', 'This request came from another website, so it was refused. (Reached this server by a name of its own? Add it to ALLOWED_HOSTS.)');
  if (c.req.path.startsWith('/api/') && hasBody(c) && FORM_TYPES.test(c.req.header('content-type') || 'text/plain'))
    return refuse(c, 415, 'json_required', 'Send changes as JSON (Content-Type: application/json).');
  return next();
}

const warned = new Set();
/**
 * The DNS rebinding guard: answer only to names nobody else's DNS can point here (see
 * hostIsKnown). The Host header the connection carried is always checked; a trusted proxy's
 * X-Forwarded-Host, when there is one, must be known as well (it never stands in for Host, so a
 * page can't send "X-Forwarded-Host: 192.168.1.10" through a broad TRUST_PROXY to get past this).
 * Used in AUTH_MODE=open and local, and in password mode until the password is created.
 * isVerified(c): whether the request carries a valid Cloudflare Access token (it came through the
 * owner's own Cloudflare hostname), which is accepted whatever its name.
 */
export const hostGuard = (isVerified = async () => false, when = () => true) => async (c, next) => {
  if (c.req.path === '/healthz' || !when()) return next();
  const raw = (c.req.header('host') || new URL(c.req.url).host).toLowerCase();
  const fwd = fromTrustedProxy(c) ? first(c.req.header('x-forwarded-host')).toLowerCase() : '';
  const bad = [raw, fwd].filter(Boolean).find(h => !hostIsKnown(h));
  if (bad === undefined || (await isVerified(c))) return next();
  const name = hostnameOf(bad) || bad;
  if (!warned.has(name)) { warned.add(name); console.warn(`[host] refused requests for "${name}". If that's this server's own address, add ALLOWED_HOSTS=${name} to its settings.`); }
  return refuse(c, 403, 'host_not_allowed', `This server doesn't answer to "${name}". If that's its own address, add ALLOWED_HOSTS=${name} to the server's settings (docker-compose.yml or the Unraid template; separate several names with commas) and restart it.`);
};

// ---- response headers ---------------------------------------------------------------------------
// The server's own pages (sign-in, Pair a phone): only its own script file, no inline code.
export const PAGE_CSP = "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'";
// The web app: everything from this server only (fonts, styles, workers, API).
export const APP_CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'";
export async function securityHeaders(c, next) {
  await next();
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'same-origin');
  c.header('X-Frame-Options', 'DENY');
  // HTML only: a policy on sw.js would bind the service worker itself (its fetches of the app files).
  if (!c.res.headers.get('Content-Security-Policy') && (c.res.headers.get('content-type') || '').includes('text/html'))
    c.header('Content-Security-Policy', APP_CSP);
}
