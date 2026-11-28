// Starts the real server (node server/index.js) on a temporary DATA_DIR and a free port, and makes
// raw HTTP requests to it (node:http, so tests can set Host, Origin and the source address).
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { request } from 'node:http';
import { DatabaseSync } from 'node:sqlite';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** opts.dataDir: reuse a data dir (a restart); opts.keep: stop() leaves the data dir in place.
 * The server gets PORT=0 and takes a free port itself, then names it in its "budget v… on :PORT" log
 * line. (Probing a free port here and passing it in raced other test servers for it: EADDRINUSE, or
 * worse, the health check reaching another test's server.) srv.log is stdout+stderr, srv.stdout stdout. */
export async function startServer(env = {}, opts = {}) {
  const dataDir = opts.dataDir || mkdtempSync(join(tmpdir(), 'budget-test-'));
  const child = spawn(process.execPath, ['--no-warnings', 'server/index.js'], {
    cwd: ROOT, env: { PATH: process.env.PATH, TZ: 'UTC', DATA_DIR: dataDir, PORT: '0', ...env }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '', stdout = '', port = null;
  child.stdout.on('data', d => { log += d; stdout += d; port ??= Number(stdout.match(/^budget v\S+ on :(\d+) /m)?.[1]) || null; });
  child.stderr.on('data', d => { log += d; });
  const srv = {
    get port() { return port; }, dataDir, child, get log() { return log; }, get stdout() { return stdout; },
    req: (method, path, opts = {}) => send(port, method, path, opts),
    /** Reads the server's database directly (read-only). */
    query: (sql, ...args) => { const d = new DatabaseSync(join(dataDir, 'budget.db'), { readOnly: true }); try { return d.prepare(sql).all(...args); } finally { d.close(); } },
    stop: async () => { child.kill(); await new Promise(r => (child.exitCode != null ? r() : child.once('exit', r))); if (!opts.keep) rmSync(dataDir, { recursive: true, force: true }); },
  };
  for (let i = 0; i < 100; i++) {
    if (child.exitCode != null) throw new Error('server exited:\n' + log);
    if (port) try { const r = await srv.req('GET', '/healthz'); if (r.status === 200) return srv; } catch {}
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error('server did not start:\n' + log);
}

/** opts: headers, json (body as JSON), form (urlencoded), body (raw string), cookie, token, localAddress. */
export function send(port, method, path, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  let body = null;
  if (opts.json !== undefined) { body = JSON.stringify(opts.json); headers['content-type'] ??= 'application/json'; }
  else if (opts.form) { body = new URLSearchParams(opts.form).toString(); headers['content-type'] ??= 'application/x-www-form-urlencoded'; }
  else if (opts.body != null) body = opts.body;
  if (body != null) headers['content-length'] = Buffer.byteLength(body);
  if (opts.cookie) headers.cookie = opts.cookie;
  if (opts.token) headers.authorization = 'Bearer ' + opts.token;
  return new Promise((resolve, reject) => {
    const r = request({ host: '127.0.0.1', port, method, path, headers, localAddress: opts.localAddress }, res => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', d => { text += d; });
      res.on('end', () => {
        let json = null; try { json = JSON.parse(text); } catch {}
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    r.on('error', reject);
    if (body != null) r.write(body);
    r.end();
  });
}

// ---- AUTH_MODE=password helpers -------------------------------------------------------------------
export const cookieOf = res => (res.headers['set-cookie'] || []).map(c => c.split(';')[0]).find(c => c.startsWith('budget_session=') && c.length > 'budget_session='.length) || null;
export async function setupPassword(srv, password = 'correct horse battery') {
  const r = await srv.req('POST', '/setup', { form: { password, again: password } });
  const cookie = cookieOf(r);
  if (!cookie) throw new Error('setup failed: ' + r.status + ' ' + r.text);
  return cookie;
}
export async function login(srv, password = 'correct horse battery', headers = {}) {
  return srv.req('POST', '/login', { form: { password, name: 'Test browser' }, headers });
}
/** A pairing code shown on /pair (for someone else when forId is given, by the admin). */
export async function pairCode(srv, cookie, forId = null, headers = {}) {
  const r = await srv.req('GET', '/pair' + (forId ? `?for=${encodeURIComponent(forId)}` : ''), { cookie, headers });
  const m = r.text.match(/<div class="code">(\d{3}) (\d{3})<\/div>/);
  if (!m) throw new Error('no code on /pair: ' + r.status + ' ' + r.text.slice(0, 300));
  return { code: m[1] + m[2], res: r };
}
/** Pairs a phone the way the Android app does (native POST, JSON, no Origin). Returns its key. */
export async function pairPhone(srv, code, opts = {}) {
  const r = await srv.req('POST', '/api/pair', { json: { code, name: 'Test phone' }, headers: { accept: 'application/json' }, ...opts });
  return r.status === 200 ? r.json.token : null;
}
/** The admin adds a person on Pair a phone; returns their id. */
export async function addPerson(srv, cookie, name, budget = 'new', role = 'spender') {
  const r = await srv.req('POST', '/people/add', { cookie, form: { name, budget, role } });
  const id = new URL(r.headers.location, 'http://x').searchParams.get('for');
  if (!id) throw new Error('add person failed: ' + r.status + ' ' + r.headers.location);
  return id;
}
/** Headers the Android app's native client sends (ServerClient.kt): no Origin, no Sec-Fetch-*. */
export const apkHeaders = (budget = null) => ({ accept: 'application/json', ...(budget ? { 'x-budget': budget } : {}) });
