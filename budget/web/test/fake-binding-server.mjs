// A stand-in Once Budget server and app shell for the server-budget binding tests (v1.73.5).
// Not a test file itself (no .test.mjs): server-binding-*.test.mjs use it.
//
// Server: auth.js pick() — a request's budget is its X-Budget header, else the person's main budget
// *as it is now*; an id that doesn't exist answers 404 {"error":"no such budget"}. Deleting a budget
// moves "main" to the next one (access.js ensureHome). /api/sync stores what it's sent into that
// budget, so a test can see exactly which budget got which rows. Ids are global, as on the server
// (db.js upsert): a row whose id lives in another budget is not stored and counts as a conflict
// (index.js /api/sync), and so does any id in S.conflictIds (a test's "conflict for any reason").
// Shell: MainActivity.kt server.get / server.set / http, including that server.set rewrites the home
// and away addresses and cfClientId from its arguments (missing = cleared) and keeps the secret unless
// cfClientSecret is passed; http sends X-Budget only when serverBudget is set (ServerClient.kt).
export const TABLES = ['accounts', 'category_groups', 'categories', 'budget_months', 'transactions', 'scheduled', 'payee_rules', 'household_prefs'];
const empty = () => Object.fromEntries(TABLES.map(t => [t, []]));

export function fakeServer() {
  const S = { budgets: new Map(), main: null, seq: 0, log: [], conflictIds: new Set() };
  /** A budget with a few starter rows (ids prefixed with the budget id). */
  S.add = (id, name = id, { epoch = 0, rows = null } = {}) => {
    const data = rows || {
      ...empty(),
      category_groups: [{ id: id + '-g1', name: 'Bills', sort: 0 }, { id: id + '-g2', name: 'Everyday', sort: 1 }],
      categories: [{ id: id + '-c1', group_id: id + '-g1', name: 'Rent / Mortgage', sort: 0 }, { id: id + '-c2', group_id: id + '-g2', name: 'Groceries', sort: 0 }],
      accounts: [{ id: id + '-a1', name: 'Everyday Checking', type: 'checking' }],
    };
    for (const t of TABLES) data[t] = (data[t] || []).map(r => ({ deleted: 0, updated_at: 1, ...r }));
    S.budgets.set(id, { id, name, epoch, data, seq: ++S.seq });
    if (!S.main) S.main = id;
    return S;
  };
  /** DELETE /api/budgets/:id, and the person's main budget moves on as ensureHome does. */
  S.remove = id => { S.budgets.delete(id); if (S.main === id) S.main = [...S.budgets.keys()][0] || null; };
  S.rowsOf = (id, t) => S.budgets.get(id)?.data[t] || [];
  S.has = (id, t, rowId) => S.rowsOf(id, t).some(r => r.id === rowId);
  /** The budgets holding a live transaction with this payee (rows a merge sent up under fresh ids). */
  S.withPayee = payee => [...S.budgets.keys()].filter(id => S.rowsOf(id, 'transactions').some(r => r.payee === payee && !r.deleted));
  /** One request: {status, body}. budget: the X-Budget header (null = none). */
  S.handle = (method, path, body, budget) => {
    S.log.push({ method, path, budget });
    const want = budget || S.main;
    const b = S.budgets.get(want);
    if (!b) return { status: 404, body: { error: 'no such budget', budget: want } };
    const p = path.split('?')[0];
    if (p === '/api/me') return { status: 200, body: { user: { email: 'pat@example.test' }, auth: 'open', budget: want, role: 'owner', separate: false } };
    if (p === '/api/budgets') return { status: 200, body: { main: S.main, list: [...S.budgets.values()].map(x => ({ id: x.id, name: x.name, role: 'owner', accounts: 1, transactions: x.data.transactions.length })) } };
    if (p === '/api/bootstrap') return { status: 200, body: { cursor: b.seq, data: JSON.parse(JSON.stringify(b.data)), version: 'test', role: 'owner', actor: 'pat@example.test', epoch: b.epoch } };
    if (p === '/api/sync' && method === 'POST') {
      const { changes = {} } = JSON.parse(body || '{}');
      const sent = Object.values(changes).reduce((n, rows) => n + (rows?.length || 0), 0);
      S.log[S.log.length - 1].sent = sent;
      let conflicts = 0;
      const owner = (t, id) => [...S.budgets.values()].find(x => x.data[t].some(r => r.id === id));
      for (const t of TABLES) for (const row of changes[t] || []) {
        // household_prefs is keyed per budget (perBudgetKey): never a conflict.
        const other = t === 'household_prefs' ? null : owner(t, row.id);
        if ((other && other !== b) || S.conflictIds.has(row.id)) { conflicts++; continue; }
        const at = b.data[t].findIndex(r => r.id === row.id);
        if (at >= 0) b.data[t][at] = row; else b.data[t].push(row);
        b.seq = ++S.seq;
      }
      return { status: 200, body: { cursor: b.seq, changes: empty(), applied: {}, conflicts, refused: {}, current: {}, adjusted: {}, role: 'owner', actor: 'pat@example.test', epoch: b.epoch, version: 'test' } };
    }
    return { status: 404, body: { error: 'not found' } };
  };
  /** What reached /api/sync with rows in it: [{budget (resolved), sent}]. */
  S.uploads = () => S.log.filter(l => l.path === '/api/sync' && l.sent).map(l => ({ budget: l.budget || '(main)', sent: l.sent }));
  return S;
}

/**
 * window.BudgetNative for one phone budget. prefs: the shell's saved settings for it.
 * calls: every bridge call [method, args].
 */
export function fakeShell(server, { bridge = 15, budget = 'main', prefs = {} } = {}) {
  const sh = {
    budget, calls: [],
    prefs: { mode: 'server', home: 'http://192.168.1.20:8085', away: 'https://budget.example.test', cfClientId: 'client-1.access', cfClientSecret: 'secret-1', loginMethod: 'browser', serverBudget: '', ...prefs },
    failSet: false, unreachable: false,
  };
  const norm = s => { const t = String(s || '').trim().replace(/\/+$/, ''); return t ? (/^https?:\/\//i.test(t) ? t : 'http://' + t) : ''; };
  const answer = (method, args) => {
    const p = sh.prefs;
    switch (method) {
      case 'server.get': return { mode: p.mode, home: p.home, away: p.away, cfClientId: p.cfClientId, hasSecret: !!p.cfClientSecret, loginMethod: p.loginMethod, serverBudget: p.serverBudget, paired: false };
      case 'server.set':
        if (sh.failSet) throw new Error('Enter a valid server address');
        p.home = norm(args.home); p.away = norm(args.away);
        p.cfClientId = args.cfClientId == null ? '' : String(args.cfClientId);
        if ('cfClientSecret' in args) p.cfClientSecret = String(args.cfClientSecret);
        if ('serverBudget' in args) p.serverBudget = String(args.serverBudget);
        return { ok: true, home: p.home, away: p.away };
      case 'mode.set': p.mode = args.mode; return { mode: args.mode };
      // MainActivity.kt server.test: GET /api/me at each saved address, with X-Budget when pinned.
      case 'server.test': {
        const out = {};
        for (const k of ['home', 'away']) {
          if (!p[k]) continue;
          if (sh.unreachable) { out[k] = { status: 0, needsLogin: false, error: 'Failed to connect' }; continue; }
          const r = server.handle('GET', '/api/me', null, p.serverBudget || null);
          out[k] = { status: r.status, needsLogin: false, error: null, ...(r.status === 200 ? { auth: 'open', user: r.body.user.email, version: 'test' } : {}) };
        }
        return out;
      }
      case 'backup.save': return { ok: true };
      case 'http': {
        if (sh.unreachable) return { status: 0, error: 'Failed to connect' };
        const r = server.handle(args.method, args.path, args.body, p.serverBudget || null);
        return { status: r.status, body: JSON.stringify(r.body), contentType: 'application/json' };
      }
      default: return {};
    }
  };
  sh.native = {
    bridgeVersion: () => String(bridge), getMode: () => sh.prefs.mode, getBudget: () => sh.budget,
    call: (id, method, json) => {
      const args = JSON.parse(json || '{}');
      sh.calls.push([method, args]);
      queueMicrotask(() => {
        try { globalThis.__nativeResolve(id, true, JSON.stringify(answer(method, args))); }
        catch (e) { globalThis.__nativeResolve(id, false, JSON.stringify({ message: e.message })); }
      });
    },
  };
  return sh;
}

/** Globals store.js and platform.js expect, in Node. */
export function nodeGlobals() {
  globalThis.__APP_VERSION__ = 'test'; globalThis.__CHANGELOG__ = [];
  globalThis.window = globalThis;
  globalThis.addEventListener ||= () => {};
  globalThis.events = [];
  globalThis.dispatchEvent = e => { globalThis.events.push(e); return true; };
  globalThis.CustomEvent ||= class extends Event { constructor(n, o) { super(n); this.detail = o?.detail; } };
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true, writable: true });
  const si = globalThis.setInterval; globalThis.setInterval = (...a) => { const t = si(...a); t.unref?.(); return t; };
  const st = globalThis.setTimeout; globalThis.setTimeout = (...a) => { const t = st(...a); t.unref?.(); return t; };
}
