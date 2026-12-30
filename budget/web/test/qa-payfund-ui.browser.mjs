// QA (independent tester): the payday-funding screens of the BUILT app in a real browser engine, over generated
// budgets (test/qa-payfund-oracle.mjs: own generator; the oracle judges with the budget engine). Round 4: bills
// dated in a later month. Every figure the screen shows is read back from its text and compared with the oracle;
// lists are added up; Fund (one row), Fund all, Fill this check, Undo and double taps are carried out on the real
// store (IndexedDB) and the stored assignments are compared month by month with what the screen said.
//   npx vite build --outDir <dist>
//   PLAYWRIGHT=<playwright-core> node --no-warnings test/qa-payfund-ui.browser.mjs <dist> [seeds=40] [first=1]
// Fictional data only. Not part of `node --test`.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { createRequire } from 'node:module';
process.env.QA_LIB = '1';
const { generate, oracle, rolled, availOf, assignedOf, mname, addMonth, P, B, F, PD, rollOn } = await import('./qa-payfund-oracle.mjs');
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT || 'playwright');
const dir = resolve(process.argv[2] || 'dist'), SEEDS = Number(process.argv[3] || 40), FIRST = Number(process.argv[4] || 1);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.woff2': 'font/woff2' };
export function serve(dir) {
  const srv = http.createServer(async (req, rsp) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname); if (p === '/') p = '/index.html';
    try { const b = await readFile(join(dir, normalize(p))); rsp.writeHead(200, { 'content-type': TYPES[extname(p)] || 'application/octet-stream', 'cache-control': 'no-store' }); rsp.end(b); } catch { rsp.writeHead(404); rsp.end(); }
  });
  return new Promise(r => srv.listen(0, '127.0.0.1', () => r({ srv, url: `http://127.0.0.1:${srv.address().port}` })));
}
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const CLOCK = (day, hh = 10, mm = 0) => `(() => { const R = Date, [y, m, d] = ${JSON.stringify(day)}.split('-').map(Number), start = new R(y, m - 1, d, ${hh}, ${mm}).getTime(), t0 = R.now(), now = () => start + (R.now() - t0) + (window.__skew || 0);
  class D extends R { constructor(...a) { if (a.length) super(...a); else super(now()); } static now() { return now(); } } window.Date = D; })();`;
export const STUB = month => `(() => {
  const answer = (method) => { switch (method) {
      case 'captures.list': case 'captures.dismissed': case 'backup.autoList': return [];
      case 'captures.status': return { supported: true, enabled: false };
      case 'budgets.list': return { active: 'main', list: [{ id: 'main', name: 'Demo budget', mode: 'local' }] };
      case 'server.get': return {}; case 'lock.get': return { enabled: false }; default: return null; } };
  window.BudgetNative = { bridgeVersion: () => '16', getBudget: () => 'main', getCaptureBudget: () => 'main', getMode: () => 'local', haptic() {}, exit() {},
    call(id, method, json) { const v = answer(method); setTimeout(() => window.__nativeResolve(id, true, JSON.stringify(v)), 5); } };
  if (!localStorage.getItem('__t_init')) { localStorage.setItem('__t_init', '1'); localStorage.setItem('budget.onboarded', '1'); localStorage.setItem('budget.reviewedMonth', ${JSON.stringify(B.addMonths(month, -1))}); localStorage.setItem('budget.lastSeenMonth', ${JSON.stringify(month)}); }
})();`;
/** The generator's data as database rows. */
export function toRows(d, month) {
  const NOW = Date.UTC(2026, 10, 1), b = { deleted: 0, updated_at: NOW };
  return {
    accounts: d.accounts.map(a => ({ ...b, closed: 0, reconciled_balance: 0, ...a })),
    category_groups: d.groups.map(g => ({ ...b, is_income: 0, ...g })),
    categories: d.categories.filter(c => !c.deleted).map(c => ({ ...b, goal_date: null, note: '', ...c })),
    budget_months: d.months.map((r, i) => ({ ...b, id: 'bm' + i, ...r })),
    transactions: d.txs.map((t, i) => ({ ...b, memo: '', cleared: 1, transfer_id: null, created_at: NOW + i * 1000, ...t })),
    scheduled: d.scheduled.filter(s => !s.deleted).map(s => ({ ...b, memo: '', auto: 0, transfer_to: null, ...s })),
    household_prefs: Object.entries({ 'setup:done': '1', rolled_through: B.addMonths(month, -1), ...d.prefs }).map(([id, value]) => ({ ...b, id, value: String(value) })),
  };
}
export const putRows = (page, data) => page.evaluate(rows => new Promise((res, rej) => {
  const r = indexedDB.open('budget');
  r.onerror = () => rej(new Error('open'));
  r.onsuccess = () => { const d = r.result, names = Object.keys(rows); const t = d.transaction([...d.objectStoreNames], 'readwrite');
    for (const n of d.objectStoreNames) if (names.includes(n) || n === 'history' || n === 'outbox') t.objectStore(n).clear();
    for (const n of names) for (const row of rows[n]) t.objectStore(n).put(row); t.oncomplete = () => { d.close(); res(true); }; t.onerror = () => rej(new Error('write')); };
}), data);
const getAll = (page, s) => page.evaluate(s => new Promise(res => { const r = indexedDB.open('budget'); r.onsuccess = () => { const d = r.result; if (![...d.objectStoreNames].includes(s)) { d.close(); return res([]); } const q = d.transaction(s).objectStore(s).getAll(); q.onsuccess = () => { d.close(); res(q.result); }; }; }), s);
/** Stored assignments: { 'cat|month': cents } (rows added up, zeroes left out). */
export const stored = async page => { const out = {}; for (const x of await getAll(page, 'budget_months')) if (!x.deleted) out[`${x.category_id}|${x.month}`] = (out[`${x.category_id}|${x.month}`] || 0) + x.assigned; for (const k of Object.keys(out)) if (!out[k]) delete out[k]; return out; };
/** History batches, oldest first: [{ batch, label, n }]. */
export const batches = async page => { const by = new Map(); for (const r of (await getAll(page, 'history')).sort((a, b) => a.ts - b.ts)) { const b = by.get(r.batch) || { batch: r.batch, label: null, n: 0 }; b.n++; if (r.label && !b.label) b.label = r.label; by.set(r.batch, b); } return [...by.values()]; };
const diff = (a, b) => { const out = {}; for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if ((a[k] || 0) !== (b[k] || 0)) out[k] = (b[k] || 0) - (a[k] || 0); return out; };
const same = (a, b) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());
export const T = (page, sel) => page.evaluate(sel => [...document.querySelectorAll(sel)].filter(e => e.getClientRects().length).map(e => e.innerText.replace(/\s+/g, ' ').trim()), sel);
export const money = s => [...String(s).matchAll(/(-)?\$([\d,]+\.\d\d)/g)].map(x => (x[1] ? -1 : 1) * Math.round(Number(x[2].replace(/,/g, '')) * 100));
const $ = c => B.fmt(c);
const sum = (l, f = x => x) => l.reduce((a, x) => a + f(x), 0);
const starts = (r, n) => r.replace(/^[^A-Za-z]+/, '').startsWith(n);
const andList = l => (l.length < 2 ? l.join('') : l.slice(0, -1).join(', ') + ' and ' + l[l.length - 1]);

let passed = 0, failed = 0; const fails = {}, counts = {};
const check = (k, ok, detail) => { ok ? passed++ : failed++; if (!ok) { (fails[k] ||= []).length < 5 && fails[k].push(detail); counts[k] = (counts[k] || 0) + 1; } };
const seen = {};
const tally = k => { seen[k] = (seen[k] || 0) + 1; };
const sentences = new Set();
const shape = x => x.replace(/-?\$[\d,]+\.\d\d/g, '$#').replace(/\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun), [A-Z][a-z]{2} \d+/g, 'DAY').replace(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d+/g, 'DATE').replace(/\b(January|February|March|April|May|June|July|August|September|October|November|December)\b/g, 'MONTH').replace(/\d+/g, '#');

/** What the oracle expects of every bill row, month by month: [{ month, later, bt, n, have, before, credit, ask }]. */
function expectRow(d, m, o, id) {
  const x = o.now[id], bills = x.bills, first = bills[0].date.slice(0, 7), out = [];
  for (const j of Object.keys(x.asks).sort()) {
    if (!(x.asks[j] > 0)) continue;
    const mine = bills.filter(b => b.date.slice(0, 7) === j), bt = sum(mine, b => b.amount);
    const credit = j > m && first > m ? availOf(rolled(d, m, first), j, id) - availOf(d, j, id) : 0;
    out.push({ month: j, later: j > m, bt, n: mine.length, have: bt - x.asks[j], before: sum(bills.filter(b => b.date.slice(0, 7) < j), b => b.amount), credit, ask: x.asks[j], bills: mine });
  }
  return out;
}
const haveText = (q, payoff = 'Card payoff') => `${q.have < 0 ? `${$(-q.have)} overspent` : `${$(q.have)} set aside`}${q.later ? ` in ${mname(q.month)}` : ''}${q.later && q.before > 0 ? ' after its earlier bills' : ''}${q.credit > 0 ? ` (counting ${$(q.credit)} of card overspending that moves to ${payoff} before then)` : ''}`;
/** `give` spread over a row's months, the earliest first: [[month, cents]]. */
const spread = (parts, give) => { let free = give; const out = []; for (const q of parts) { const g = Math.min(q.ask, free); free -= g; if (g > 0) out.push([q.month, g]); } return out; };
const whereText = (by, m) => (!by.some(([mm]) => mm !== m) ? '' : by.length === 1 ? ` in ${mname(by[0][0])}` : ` (${by.map(([mm, c]) => `${$(c)} in ${mname(mm)}`).join(', ')})`);

if (import.meta.url.endsWith(process.argv[1].split('/').pop())) {
const { srv, url } = await serve(dir);
const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
for (let seed = FIRST; seed < FIRST + SEEDS; seed++) {
  const g = generate(seed, { noBorrow: true, ...(process.env.SPLIT ? { split: process.env.SPLIT === '1' } : {}) });
  if (g.info.lag || (rollOn(g.d) && (g.d.prefs.closed_through || '') >= g.m)) { tally('skipped: a roll is pending (the app runs it at start; also for a closed current month)'); continue; }
  const { d, t, m } = g;
  const tag = `seed ${seed} ${t}:`;
  const o = oracle(d, m, t);
  const ctx = await browser.newContext({ viewport: { width: 393, height: 852 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
  await ctx.addInitScript(CLOCK(t)); await ctx.addInitScript(STUB(m));
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', e => errors.push(String(e.message).slice(0, 160)));
  const closeToasts = async () => { for (const x of await page.$$('.toast .tclose')) await x.click().catch(() => {}); };
  const open = async sort => { await page.evaluate(s => localStorage.setItem('budget.catSort', s), sort); await page.goto(url + '/#/accounts'); await page.goto(url + '/#/budget'); await page.reload(); await page.waitForSelector('.stiles', { timeout: 20000 }); await sleep(350); for (const b of await page.$$('.scrim.center .dialog button')) { if ((await b.innerText()).trim() === 'OK') { tally('a notice at start was dismissed: ' + ((await T(page, '.scrim.center .dialog'))[0] || '').slice(0, 90)); await b.click().catch(() => {}); await sleep(200); } } await closeToasts(); };
  const fresh = async sort => { await putRows(page, toRows(d, m)); await open(sort); };
  const settle = async () => { let last = '', same = 0; for (let i = 0; i < 40 && same < 3; i++) { await sleep(150); const now = JSON.stringify(await stored(page)) + ((await T(page, '.toast .tmsg')).join('|')); same = now === last ? same + 1 : 0; last = now; } };
  const rtaShown = async () => money((await T(page, '.rtabtn'))[0] || '')[0];
  const undoToast = async () => { const undo = await page.$('.toast button.link'); if (!undo) return false; await undo.click(); await sleep(350); const y = await page.$('.dialog button.primary'); if (y) { await y.click(); await sleep(450); } await settle(); return true; };
  try {
    await page.goto(url + '/#/budget'); await page.waitForSelector('.bbar', { timeout: 20000 });
    await fresh('needs');
    const base = await stored(page);
    tally('state ' + o.state + (o.split ? ' on' : ' off'));
    if (o.crosses) tally('window crosses a month end'); if (o.ahead > 0) tally('budgets with money asked for a later month');
    const closed = (d.prefs.closed_through || '') >= m;
    if (closed) tally('closed month');
    const day = PD.payShort, byDay = o.payday ? day(o.payday) : '';
    const payBy = o.payday ? `${byDay}, ${o.isPayday ? 'the payday after this one' : 'your next payday'}` : '';
    const fromThis = o.anyBefore ? 'from this paycheck' : 'now', forThis = o.anyBefore ? 'for this paycheck' : 'now';
    const mon = mname(m);
    const reachNote = quiet => (o.reach.length ? ` A bill due in ${andList(o.reach.map(mname))} is checked against the money its category has in ${o.reach.length === 1 ? mname(o.reach[0]) : 'that month'}${quiet ? '' : ', and what it still needs is assigned there'}.` : '');
    const leakScan = async where => { const leak = await page.evaluate(() => { const strip = n => (n.nodeType === 3 ? n.data : n.nodeType !== 1 || n.classList.contains('money') || n.localName === 'input' ? '' : [...n.childNodes].map(strip).join('')); return [...document.querySelectorAll('.stile.t-pay, .fhead, .card.paylist, .fnote, .card.fempty, .card.needs, .card.ahead, .toast, .lock, .cat > .head, button.chip, .dialog')].map(strip).filter(s => /\$\s?\d|\d[.,]\d\d\b/.test(s)).map(s => s.replace(/\s+/g, ' ').slice(0, 120)); }); check('Hide balances: every amount is in .money (' + where + ')', leak.length === 0, `${tag} ${leak.join(' | ')}`); tally('hide-balances scan');
      // And with Hide balances really on: no digit of an amount is left in what is painted.
      const shown = await page.evaluate(() => { const h = document.documentElement; h.classList.add('hide-money'); const out = [...document.querySelectorAll('.money')].filter(e => e.getClientRects().length).map(e => { const cs = getComputedStyle(e), b = getComputedStyle(e, '::before').content, a = getComputedStyle(e, '::after').content; return { text: e.innerText, visible: cs.visibility !== 'hidden' && cs.color !== 'rgba(0, 0, 0, 0)' && cs.fontSize !== '0px' && cs.filter === 'none' && Number(cs.opacity) > 0.01 && !/blur/.test(cs.filter) && cs.webkitTextSecurity !== 'disc' && cs.webkitTextSecurity !== 'circle', b, a }; }).filter(x => x.visible && /\d/.test(x.text)); h.classList.remove('hide-money'); return out.length; }); if (shown) tally(`(.money still painted with Hide balances class set by hand: ${where})`); };
    const rta = await rtaShown();
    check('Ready to assign shown', rta === o.rta, `${tag} header ${$(rta)} oracle ${$(o.rta)}`);
    const tile = (await T(page, '.stile.t-pay'))[0] || '';
    check('four tiles', (await T(page, '.stile')).length === 4, tag);
    const rowsNow = Object.entries(o.now);
    const exp = Object.fromEntries(rowsNow.filter(([, x]) => x.kind === 'bill').map(([id]) => [id, expectRow(d, m, o, id)]));
    const nameOf = id => d.categories.find(c => c.id === id).name;
    const nBillsShort = P.payFunding(d, m, t).now.filter(x => x.kind === 'bill').reduce((a, x) => a + x.billsShort, 0), mixed = rowsNow.some(([, x]) => x.kind !== 'bill');
    if (o.state === 'noschedule') check('tile noschedule', /Set paydays/.test(tile), `${tag} ${tile}`);
    else if (o.state === 'nopayday') check('tile nopayday', /No payday in the next 2 months/.test(tile), `${tag} ${tile}`);
    else { check('tile total', money(tile)[0] === o.total, `${tag} tile "${tile}" oracle ${$(o.total)}`);
      if (o.state === 'short') check('tile sub', mixed ? tile.includes(`${rowsNow.length} to fund`) : tile.includes(`${nBillsShort} bill${nBillsShort === 1 ? '' : 's'}`), `${tag} "${tile}"`); else check('tile quiet', /✓/.test(tile) && money(tile)[0] === 0, `${tag} ${tile}`); }

    // ---- Needs view ---------------------------------------------------------------------------------------------
    const heads = await T(page, '.card.needs > .row.between'), needRows = await T(page, '.card.needs .needrow'), notes = await T(page, '.card.needs > .head');
    const chips = (await T(page, 'button.chip')).filter(s => /^Fill/.test(s)), chip = chips[0] || '';
    for (const x of [...heads, ...notes]) sentences.add(shape(x).slice(0, 500));
    const live = o.state === 'short' || o.state === 'ok';
    if (live && o.split) {
      tally('needs split read');
      check('needs heading total', money(heads[0])[0] === o.total, `${tag} "${heads[0]}" oracle ${$(o.total)}`);
      const nowRows = needRows.filter(r => /needs \$/.test(r)), laterRows = needRows.filter(r => !/needs \$/.test(r));
      const lastNeeds = r => money([...r.matchAll(/· needs \$[\d,.]+/g)].pop()[0])[0];
      check('needs rows add up to heading', sum(nowRows, lastNeeds) === o.total && nowRows.length === rowsNow.length, `${tag} rows ${$(sum(nowRows, lastNeeds))} (${nowRows.length}) heading ${$(o.total)}`);
      // Each bill row, month by month.
      for (const [id, parts] of Object.entries(exp)) {
        const r = nowRows.find(y => starts(y, nameOf(id))) || '', x = o.now[id], multi = parts.length > 1, ahead = x.ahead > 0;
        const give = o.rta > 0 ? Math.min(x.amount, o.rta) : 0;
        let want;
        if (!ahead) { const q = parts[0]; want = `${q.have < 0 ? `${$(-q.have)} overspent · ${q.n > 1 ? 'bills' : 'bill'} ${$(q.bt)}` : `${$(q.have)} set aside of ${$(q.bt)}`} · needs ${$(x.amount)}`; }
        else want = parts.map(q => `${!q.later ? (q.have < 0 ? `${$(-q.have)} overspent · ${q.n > 1 ? 'bills' : 'bill'} ${$(q.bt)}` : `${$(q.have)} set aside of ${$(q.bt)}`) : q.before > 0 ? `${q.n > 1 ? 'bills' : 'bill'} ${$(q.bt)} due in ${mname(q.month)}: ${haveText(q)}` : `${haveText(q)}${q.have < 0 ? ` · ${q.n > 1 ? 'bills' : 'bill'} ${$(q.bt)}` : ` of ${$(q.bt)}`}`}${multi ? ` (needs ${$(q.ask)})` : ''}`).join(' · ') + ` · needs ${$(x.amount)}`;
        check(`Needs bill row${ahead ? ' (money for a later month)' : ''}: its figures`, r.includes(want), `${tag} "${r}" expected "${want}"`);
        if (ahead) { tally('Needs row with money for a later month'); const by = spread(parts, give > 0 ? give : x.amount).filter(([mm]) => mm !== m); const tagWant = by.map(([mm, c], i) => `${$(c)}${i === 0 ? ' goes' : ''} into ${mname(mm)}`).join(', ');
          check('Needs row tag "$X goes into <month>"', r.includes(tagWant) && (by.length > 0 || !/goes into/.test(r)), `${tag} "${r}" expected "${tagWant}"`);
          if (!by.length) tally('Needs row for a later month whose button reaches this month only (empty tag)'); }
        else check('Needs row: no "goes into" without money for a later month', !/goes into/.test(r), `${tag} ${r}`);
        const btn = money((r.match(/\+\$[\d,.]+$/) || [''])[0])[0]; if (!closed && o.rta > 0) check('Needs row button', btn === give, `${tag} "${r}" expected +${$(give)}`);
      }
      if (o.laterTotal > 0) { check('later heading', money(heads[1] || '')[0] === o.laterTotal, `${tag} "${heads[1]}" oracle ${$(o.laterTotal)}`);
        check('later rows add up', sum(laterRows, r => money(r)[0]) === o.laterTotal, `${tag} rows ${$(sum(laterRows, r => money(r)[0]))} heading ${$(o.laterTotal)}`);
        for (const r of laterRows) { sentences.add('LATER ROW: ' + shape(r.replace(/^.*?(\$)/, '$1')).slice(0, 200)); if (/target, not needed for a bill/.test(r)) { tally('later row: "<Month>\'s target, not needed for a bill: what its bills still need is assigned in <next>"'); const id = d.categories.find(c => starts(r, c.name))?.id, x = o.now[id];
            check('later row "assigned in <next>": the category is asked, above, for money in exactly those months', !!x && x.ahead > 0 && r.includes(`${mon}'s target, not needed for a bill: what its bills still need is assigned in ${andList(Object.keys(x.asks).filter(k => k > m && x.asks[k] > 0).sort().map(mname))}`), `${tag} ${r}`);
            if (x && x.here > 0) tally('  ... and the row above also asks for money in THIS month for a bill (so "not needed for a bill" is about the rest)'); } } }
      else check('no later card', heads.length === 1, `${tag} ${heads.join(' | ')}`);
      // The sum line.
      const line = notes.find(x => /(from this paycheck|now) \+ /.test(x)) || '', lm = money(line);
      const beyond = o.total + o.laterTotal - o.monthNeed, own = beyond - o.ahead;
      if (beyond > 0) {
        check('sum line: total + later = sum: below target', lm[0] === o.total && lm[1] === o.laterTotal && lm[2] === o.total + o.laterTotal && lm[3] === o.monthNeed, `${tag} "${line}"`);
        const perOwn = o.rows.map(r => [r.name, (o.now[r.id]?.here || 0) + (o.later[r.id] || 0) - o.need[r.id]]).filter(x => x[1] > 0), perAhead = o.rows.map(r => [r.name, o.now[r.id]?.ahead || 0]).filter(x => x[1] > 0);
        const mA = line.match(/, plus (\$[\d,.]+) for bills due in ([A-Za-z, ]+?) that (\w+'s|those months') money doesn't cover \(([^)]*)\)/);
        if (o.ahead > 0) { tally('sum line with the next-month term');
          const months = Object.keys(o.aheadBy).sort().map(mname);
          check('sum line: the next-month term', !!mA && money(mA[1])[0] === o.ahead && mA[2] === andList(months) && mA[3] === (months.length === 1 ? `${months[0]}'s` : "those months'") && sum(money(mA[4])) === o.ahead && perAhead.every(([n, c]) => mA[4].includes(`${n} ${$(c)}`)) && money(mA[4]).length === perAhead.length, `${tag} "${line}" oracle ${$(o.ahead)} ${perAhead.map(x => x.join(' ')).join(', ')}`); }
        else check('sum line: no next-month term', !mA, `${tag} ${line}`);
        const ownPart = line.replace(mA?.[0] || '', '').split(' below target this month')[1] || '';
        if (own > 0) check('sum line: the other term', money(ownPart)[0] === own && sum(money(ownPart).slice(1)) === own && perOwn.every(([n, c]) => ownPart.includes(`${n} ${$(c)}`)), `${tag} "${line}" own ${$(own)}: ${perOwn.map(x => x[0] + ' ' + $(x[1])).join(', ')}`);
        else check('sum line: no other term', money(ownPart).length === 0, `${tag} "${line}"`);
        check('sum line adds up as written', lm[0] + lm[1] === lm[2] && lm[2] === lm[3] + (own > 0 ? own : 0) + o.ahead, `${tag} "${line}"`);
      } else check('sum line (plain)', lm[0] === o.total && lm[1] === o.laterTotal && lm[2] === o.monthNeed && lm.length === 3, `${tag} "${line}"`);
      const div = notes.find(x => /are asked for in full\./.test(x)) || '';
      check('explanation: bills through, and the month note', div.includes(`Scheduled bills in a budget category that are due on or before ${payBy}, are asked for in full.${reachNote(false)}`) && (o.reach.length > 0 || !/is checked against the money/.test(div)), `${tag} "${div}" expected "${reachNote(false)}"`);
      if (closed) check('closed month: no Fill chip', chips.length === 0, `${tag} ${chips.join('|')}`);
      else if (o.total > 0 && o.rta > 0) check('chip', /^Fill (this check|what's needed now) · /.test(chip) && money(chip)[0] === o.total, `${tag} chip "${chip}" oracle ${$(o.total)}`);
      if (seed % 2 === 0) await leakScan('Needs');
    }

    // ---- The tile's list, or its quiet card --------------------------------------------------------------------
    if (o.state === 'ok') {
      await (await page.$('.stile.t-pay')).click(); await sleep(250);
      const card = (await T(page, '.card.fempty'))[0] || '', fnotes = await T(page, '.fnote');
      sentences.add(shape(card)); for (const x of fnotes) sentences.add(shape(x).slice(0, 300));
      const kind = `scheduled bill in a budget category${o.payoffBills.n ? ' other than Card payoff' : ''}`;
      const want = (o.isPayday ? 'Today is payday. ' : '') + (o.billCount ? `Every ${kind} due on or before ${payBy}, has its money set aside.` : `No ${kind} is due on or before ${payBy}.`) + (o.split ? ` What your targets ask for ${fromThis} is funded too.` : '') + reachNote(true);
      check('quiet card sentence', card.includes('Nothing to fund before payday') && card.includes(want), `${tag} "${card}" expected "${want}"`);
      const note = fnotes.find(x => /^Not listed/.test(x)) || '';
      check('"Not listed" note: amounts', sum(Object.values(o.waits)) === 0 ? !note : Object.entries(o.waits).every(([id, c]) => note.includes(`${nameOf(id)} needs ${$(c)} more`) || note.includes(`${nameOf(id)} ${$(c)} `)), `${tag} "${note}" oracle ${Object.entries(o.waits).map(([id, c]) => nameOf(id) + ' ' + $(c)).join(', ')}`);
      tally('quiet card read'); if (o.crosses) tally('quiet card with the "checked against <month>" sentence');
      if (seed % 2 === 0) await leakScan('quiet card');
    }
    if (o.state === 'short') {
      await (await page.$('.stile.t-pay')).click(); await sleep(250);
      const head = (await T(page, '.fhead'))[0] || '', rows = await T(page, '.frow2'), fnotes = await T(page, '.fnote'), lock = (await T(page, '.lock'))[0] || '';
      sentences.add(shape(head).slice(0, 500)); for (const x of fnotes) sentences.add(shape(x).slice(0, 300));
      const onlyBills = !mixed;
      check('list heading sentence', head.includes((o.isPayday ? 'Today is payday. ' : '') + (onlyBills ? `Due on or before ${payBy}, and not fully funded. Earliest first.` : `Bills due on or before ${payBy}, that are not fully funded, earliest first. Then what your targets ask for ${fromThis}.`) + reachNote(false)) && (o.reach.length > 0 || !/is checked against the money/.test(head)), `${tag} ${head.slice(0, 400)} / expected "${reachNote(false)}"`);
      check('list rows = tile', rows.length === rowsNow.length, `${tag} ${rows.length} rows vs ${rowsNow.length}`);
      const rowNeeds = r => sum([...r.matchAll(/needs \$[\d,.]+/g)].map(x => money(x[0])[0]));
      check('list adds up to tile', sum(rows, rowNeeds) === o.total, `${tag} rows ${$(sum(rows, rowNeeds))} tile ${$(o.total)}`);
      const note = fnotes.find(x => /^Not listed/.test(x)) || '';
      check('"Not listed" note: amounts', sum(Object.values(o.waits)) === 0 ? !note : Object.entries(o.waits).every(([id, c]) => note.includes(`${nameOf(id)} needs ${$(c)} more`) || note.includes(`${nameOf(id)} ${$(c)} `)), `${tag} "${note}" oracle ${Object.entries(o.waits).map(([id, c]) => nameOf(id) + ' ' + $(c)).join(', ')}`);
      const giveAll = Math.min(o.total, Math.max(0, o.rta));
      // The order Fund all funds in: the screen's own order of rows.
      const order = rows.map(r => rowsNow.find(([id]) => starts(r, nameOf(id)))?.[0]);
      let free = Math.max(0, o.rta); const planned = {};
      for (const id of order) { const x = o.now[id]; if (!x) continue; const g = Math.min(x.amount, free); free -= g; planned[id] = { give: g, left: x.amount - g, by: x.kind === 'bill' ? spread(exp[id], g) : g > 0 ? [[m, g]] : [] }; }
      for (const [id, x] of rowsNow) {
        const r = rows.find(y => starts(y, nameOf(id))) || '';
        const btnGive = o.rta > 0 ? Math.min(x.amount, o.rta) : x.amount;
        check('row Fund button', money((r.match(/Fund \$[\d,.]+$/) || [''])[0])[0] === btnGive, `${tag} ${r}`);
        if (x.kind !== 'bill') { check('target row: no month words', !/Fund puts|set aside in /.test(r), `${tag} ${r}`); continue; }
        const parts = exp[id];
        for (const q of parts) { const want = `· ${$(q.bt)} ${q.n > 1 ? `in ${q.n} bills` : 'bill'} ${haveText(q)} · needs ${$(q.ask)}`; check(`list bill row${q.later ? ' (a later month)' : ''}: bills, set aside, needs`, r.includes(want), `${tag} "${r}" expected "${want}"`);
          if (q.later) { tally('list row line for a later month'); if (q.credit > 0) tally('list row line with "(counting $X of card overspending that moves to Card payoff before then)"'); if (q.have < 0) tally('list row line "overspent in <month>"'); if (q.before > 0) tally('list row line "after its earlier bills"'); }
          const od = q.bills.some(b => b.was); check('bill row: due / overdue wording', od ? /Overdue since /.test(r) : /Due /.test(r), `${tag} ${r}`);
          for (const b of q.bills.filter(b => !b.was)) check('bill row: each due date is named', r.includes(q.bills.length > 3 ? PD.payShort(b.date).replace(/^\w+, /, '') : PD.payShort(b.date)), `${tag} "${r}" date ${b.date}`); }
        const by = spread(parts, btnGive), into = by.some(([mm]) => mm !== m) ? `Fund puts ${andList(by.map(([mm, c]) => `${$(c)} into ${mname(mm)}`))}, ${by.length === 1 ? (parts.find(q => q.month === by[0][0]).n > 1 ? 'the month the bills are due' : 'the month the bill is due') : 'each in the month its bills are due'}.` : '';
        check('row line "Fund puts $X into <month>"', into ? r.includes(into) : !/Fund puts/.test(r), `${tag} "${r}" expected "${into}"`);
        if (into) { tally('row line "Fund puts ..."'); if (by.length === 1 && parts.find(q => q.month === by[0][0]).n > 1) tally('  "the month the bill is due" said of a month with several bills'); }
        const aria = await page.evaluate(n => [...document.querySelectorAll('.frow2')].find(e => e.innerText.trim().replace(/^[^A-Za-z]+/, '').startsWith(n))?.querySelector('button.fundbtn')?.getAttribute('aria-label') || '', nameOf(id));
        check('row Fund button label for screen readers', aria === `Fund ${nameOf(id)}: ${$(btnGive)}${whereText(by, m)}`, `${tag} "${aria}"`);
      }
      const fa = await page.$('button.fundall'), faText = (await fa.innerText()).replace(/\s+/g, ' ');
      const aheadGive = sum(Object.values(planned), x => sum(x.by.filter(([mm]) => mm !== m), y => y[1])), aheadMonths = [...new Set(Object.values(planned).flatMap(x => x.by.map(y => y[0])).filter(mm => mm !== m))].sort();
      const whereAll = (() => { const byM = {}; for (const x of Object.values(planned)) for (const [mm, c] of x.by) byM[mm] = (byM[mm] || 0) + c; return whereText(Object.keys(byM).sort().map(k => [k, byM[k]]), m); })();
      const partText = id => { const x = planned[id]; return `${nameOf(id)} ${$(x.give)}${x.left > 0 ? ` of ${$(o.now[id].amount)}` : ''}${whereText(x.by, m)}`; };
      if (closed) {
        check('closed month: Fund all and every Fund disabled', (await fa.isDisabled()) && (await page.$$eval('button.fundbtn', l => l.every(b => b.disabled))), `${tag} ${faText}`);
        check('closed month: says so', head.includes(`${B.monthLabel(m)} is closed, so nothing can be funded.`) && lock.includes(`${B.monthLabel(m)} is closed`), `${tag} ${head.slice(-120)} / ${lock}`);
        await page.evaluate(() => { for (const b of document.querySelectorAll('button.fundall, button.fundbtn')) b.click(); }); await sleep(400);
        check('closed month: nothing written', same(await stored(page), base), tag);
      } else if (giveAll <= 0) { check('fund all disabled with nothing', await fa.isDisabled(), `${tag} ${faText}`); tally('fund all: nothing'); }
      else {
        // The line under the button.
        if (giveAll < o.total) { check('button says partial', money(faText)[0] === giveAll && money(faText)[1] === o.total, `${tag} ${faText}`); tally('fund all: partial');
          const fundedIds = order.filter(id => planned[id]?.give > 0);
          if (fundedIds.length <= 6) check('partial note: what it funds, where', fundedIds.every(id => head.includes(partText(id))), `${tag} "${head.slice(-400)}" expected ${fundedIds.map(partText).join(', ')}`); }
        else { check('button says all', money(faText)[0] === o.total, `${tag} ${faText}`); tally('fund all: full');
          const want = `Ready to assign ${$(o.rta)} · after funding these ${$(o.rta - o.total)}` + (o.ahead > 0 ? ` · ${o.ahead === o.total ? 'all of it' : `${$(o.ahead)} of the ${$(o.total)}`} goes into ${andList(aheadMonths.map(mname))}` : '');
          check('line under Fund all' + (o.ahead > 0 ? ' (with where it goes)' : ''), head.endsWith(want), `${tag} "${head.slice(-200)}" expected "${want}"`); if (o.ahead > 0) tally('line under Fund all names a later month'); }
        // ---- One row's own Fund (a row with money for a later month when there is one), with a double tap ----
        const pickId = order.find(id => planned[id] && o.now[id].ahead > 0) || (seed % 3 === 0 ? order[0] : null);
        if (pickId) {
          const x = o.now[pickId], g1 = Math.min(x.amount, o.rta), by = x.kind === 'bill' ? spread(exp[pickId], g1) : [[m, g1]];
          const h0 = (await batches(page)).length;
          await page.evaluate(n => { const b = [...document.querySelectorAll('.frow2')].find(e => e.innerText.trim().replace(/^[^A-Za-z]+/, '').startsWith(n)).querySelector('button.fundbtn'); b.click(); b.click(); }, nameOf(pickId));
          await sleep(700); await settle();
          const toasts = await T(page, '.toast .tmsg'), wantToast = `${nameOf(pickId)} +${$(g1)}${whereText(by, m)}${g1 < x.amount ? ` (${$(x.amount - g1)} still needed${x.kind === 'bill' ? ' before payday' : ''})` : ''}`, toast = toasts.find(z => z === wantToast) || toasts[0] || ''; if (toasts.length !== 1 || toasts[0] !== wantToast) tally('row Fund: the toast shown is not (only) the funding toast: ' + shape(toasts.join(' | ')).slice(0, 80));
          check('row Fund: toast', toast === wantToast, `${tag} "${toast}" expected "${wantToast}"`);
          const wrote = diff(base, await stored(page)), wantW = Object.fromEntries(by.map(([mm, c]) => [`${pickId}|${mm}`, c]));
          check('row Fund: stored month by month as the row said (double tap funds once)', same(wrote, wantW), `${tag} ${nameOf(pickId)} wrote ${JSON.stringify(wrote)} expected ${JSON.stringify(wantW)}`);
          check('row Fund: Ready to assign', (await rtaShown()) === o.rta - g1, `${tag} ${$(await rtaShown())}`);
          const hs = (await batches(page)).slice(h0);
          check('row Fund: one History entry, named with the month', hs.length === 1 && hs[0].label === `Funded ${nameOf(pickId)} before payday${whereText(by, m)}`, `${tag} ${hs.map(h => h.label).join(' | ')}`);
          if (g1 === x.amount) { const rows2 = await T(page, '.frow2'); check('row Fund: the row is gone, the others are as they were', !rows2.some(r => starts(r, nameOf(pickId))) && rows2.length === rows.length - 1 || (rows.length === 1 && rows2.length === 0), `${tag} ${rows2.length} rows left of ${rows.length}`); }
          tally('row Fund carried out' + (by.some(([mm]) => mm !== m) ? ' (money into a later month)' : ''));
          check('row Fund: Undo restores the store', (await undoToast()) && same(await stored(page), base), `${tag} after Undo ${JSON.stringify(diff(base, await stored(page)))}`);
          await fresh('needs'); await (await page.$('.stile.t-pay')).click(); await sleep(250);
        }
        // ---- Fund all, with a double tap ------------------------------------------------------------------------
        const h0 = (await batches(page)).length;
        const TAP = seed % 3;
        if (TAP === 0) await (await page.$('button.fundall')).click();
        else if (TAP === 1) await page.evaluate(() => new Promise(r => { const b = document.querySelector('button.fundall'); b.click(); setTimeout(() => { document.querySelector('button.fundall')?.click(); r(); }, 40); }));
        else await page.evaluate(() => { const b = document.querySelector('button.fundall'); b.click(); b.click(); });
        await sleep(750); await settle();
        const toast = (await T(page, '.toast .tmsg'))[0] || '';
        sentences.add('TOAST: ' + shape(toast).replace(/: .*/, ': …'));
        const fundedIds = order.filter(id => planned[id]?.give > 0), notIds = order.filter(id => planned[id]?.left > 0);
        const more = fundedIds.length > 6 && aheadGive > 0 ? `; ${$(aheadGive)} of the ${$(giveAll)} in ${andList(aheadMonths.map(mname))}` : '';
        const lst = (ids, f) => ids.slice(0, 6).map(f).concat(ids.length > 6 ? [`${ids.length - 6} more (${$(sum(ids.slice(6), id => (f === partText ? planned[id].give : planned[id].left)))})`] : []).join(', ');
        const wantToast = giveAll === o.total ? `Funded ${$(giveAll)} before payday: ${lst(fundedIds, partText)}${more}` : `Funded ${$(giveAll)} of ${$(o.total)}: ${lst(fundedIds, partText)}${more}. Not funded: ${lst(notIds, id => `${nameOf(id)} ${$(planned[id].left)}`)}`;
        check('Fund all: toast, every amount and month', toast === wantToast, `${tag} "${toast}" expected "${wantToast}"`);
        const wrote = diff(base, await stored(page)), wantW = {}; for (const [id, x] of Object.entries(planned)) for (const [mm, c] of x.by) wantW[`${id}|${mm}`] = c;
        check('Fund all: stored month by month as the screen said (double tap funds once)', same(wrote, wantW), `${tag} wrote ${JSON.stringify(wrote)} expected ${JSON.stringify(wantW)}`);
        check('Fund all: Ready to assign falls by the funded total', (await rtaShown()) === o.rta - giveAll, `${tag} was ${$(o.rta)}, funded ${$(giveAll)}, now ${$(await rtaShown())}`);
        const hs = (await batches(page)).slice(h0);
        check('Fund all: one History entry, named with the months', hs.length === 1 && hs[0].label === `Funded ${$(giveAll)} before payday${whereAll}`, `${tag} "${hs.map(h => h.label).join(' | ')}" expected "Funded ${$(giveAll)} before payday${whereAll}"`);
        const tileAfter = (await T(page, '.stile.t-pay'))[0] || '';
        check('tile after Fund all', money(tileAfter)[0] === o.total - giveAll, `${tag} "${tileAfter}" expected ${$(o.total - giveAll)}`);
        if (giveAll === o.total) { const card = (await T(page, '.card.fempty'))[0] || ''; check('quiet after Fund all', /Nothing to fund before payday/.test(card) && /✓/.test(tileAfter) && card.includes(reachNote(true).trim()), `${tag} ${card.slice(0, 300)}`); sentences.add(shape(card)); }
        tally('Fund all carried out' + (aheadGive > 0 ? ' (money into a later month)' : ''));
        if (seed % 2 === 0) await leakScan('after Fund all');
        check('Fund all: Undo restores the store and Ready to assign', (await undoToast()) && same(await stored(page), base) && (await rtaShown()) === o.rta, `${tag} after Undo ${JSON.stringify(diff(base, await stored(page)))}`);
      }
      if (seed % 2 === 1) await leakScan('list');
      // ---- Needs view: one row's + button, and Fill this check (switch on) ---------------------------------------
      if (o.split && !closed && o.rta > 0) {
        await fresh('needs');
        const pickId = rowsNow.find(([, x]) => x.ahead > 0 && x.here > 0)?.[0] || rowsNow.find(([, x]) => x.ahead > 0)?.[0];
        if (pickId) {
          const x = o.now[pickId], g1 = Math.min(x.amount, o.rta), by = spread(exp[pickId], g1), h0 = (await batches(page)).length;
          await page.evaluate(n => { const b = [...document.querySelectorAll('.card.needs .needrow')].find(e => e.innerText.trim().replace(/^[^A-Za-z]+/, '').startsWith(n)).querySelector('button.needfund'); b.click(); b.click(); }, nameOf(pickId));
          await sleep(700); await settle();
          const toast = (await T(page, '.toast .tmsg'))[0] || '', wantToast = `${nameOf(pickId)} +${$(g1)}${whereText(by, m)}${g1 < x.amount ? ` (${$(x.amount - g1)} still needed ${fromThis})` : x.bills.filter(b => (x.asks[b.date.slice(0, 7)] || 0) > 0).length > 1 ? ' · funded for its bills' : ' · funded for its bill'}`;
          check('Needs row +: toast', toast === wantToast, `${tag} "${toast}" expected "${wantToast}"`);
          const wrote = diff(base, await stored(page)), wantW = Object.fromEntries(by.map(([mm, c]) => [`${pickId}|${mm}`, c]));
          check('Needs row +: stored month by month (double tap funds once)', same(wrote, wantW), `${tag} wrote ${JSON.stringify(wrote)} expected ${JSON.stringify(wantW)}`);
          const hs = (await batches(page)).slice(h0);
          tally(`Needs row + carried out, writing ${by.length} month${by.length === 1 ? '' : 's'}: ${hs.length} History entr${hs.length === 1 ? 'y' : 'ies'}`);
          check('Needs row +: ONE History entry / one Undo for one tap', hs.length === 1, `${tag} ${nameOf(pickId)} +${$(g1)} wrote ${by.map(([mm, c]) => `${$(c)} in ${mname(mm)}`).join(' and ')}: History has ${hs.length} entries (${hs.map(h => h.label).join(' | ')})`);
          const undone = await undoToast(); const left = diff(base, await stored(page));
          check('Needs row +: the toast\'s Undo takes back all of the tap', undone && same(left, {}), `${tag} ${nameOf(pickId)} +${$(g1)} (${by.map(([mm, c]) => `${$(c)} in ${mname(mm)}`).join(', ')}); after Undo still assigned: ${JSON.stringify(left)}`);
          await fresh('needs');
        }
        const chipEl = (await page.$$('button.chip.fillchip'))[0];
        if (chipEl && o.total > 0) {
          const h0 = (await batches(page)).length;
          await chipEl.click(); await sleep(350);
          const dlg = (await T(page, '.dialog'))[0] || '';
          sentences.add('DIALOG: ' + shape(dlg).slice(0, 700));
          const n = rowsNow.length;
          check('Fill dialog: total and count', dlg.includes(`Assign ${$(o.total)} to ${n} categor${n === 1 ? 'y' : 'ies'} ${forThis}?`), `${tag} ${dlg.slice(0, 200)}`);
          const lines = [...dlg.matchAll(/• (.+?): \+(\$[\d,.]+)( \(([^•]*?)\))?(?= •|\s*That's|\s*\$[\d,.]+ of this is|\s*Can wait|\s*Whole month|\s*Cancel|\s*Fill|$)/g)].filter(l => !/^…and/.test(l[1]));
          for (const l of lines) { const id = d.categories.find(c => c.name === l[1])?.id, x = o.now[id]; check('Fill dialog: each line\'s amount', !!x && money(l[2])[0] === x.amount, `${tag} ${l[0]}`);
            if (x?.kind === 'bill') { const later = exp[id].filter(q => q.later); const want = x.ahead === 0 ? null : x.ahead === x.amount ? `, into ${andList(exp[id].map(q => mname(q.month)))})` : `, ${later.map(q => `${$(q.ask)} of it into ${mname(q.month)}`).join(', ')})`; check('Fill dialog: a bill line says which month the money goes into', want ? l[0].endsWith(want) : !/into /.test(l[0]), `${tag} "${l[0]}" expected "…${want}"`); if (want) tally('Fill dialog line naming a later month'); } }
          const months = Object.keys(o.aheadBy).sort().map(mname);
          const into = o.ahead > 0 ? `${$(o.ahead)} of this is for bills due in ${andList(months)}: it goes into ${months.length === 1 ? `${months[0]}'s` : "those months'"} Assigned, and comes out of Ready to Assign all the same.` : '';
          check('Fill dialog: the next-month sentence', into ? dlg.includes(into) : !/of this is for bills due in/.test(dlg), `${tag} "${dlg.slice(-400)}" expected "${into}"`);
          if (o.total > o.rta) check('Fill dialog: more than Ready to Assign', dlg.includes(`That's ${$(o.total - o.rta)} more than you have in Ready to Assign (${$(o.rta)}).`), `${tag} ${dlg.slice(-300)}`);
          if (o.laterTotal > 0) check('Fill dialog: note "Can wait"', dlg.includes(`Can wait for a later paycheck: ${$(o.laterTotal)} (`), `${tag} ${dlg.slice(-300)}`);
          if (seed % 2 === 0) await leakScan('Fill dialog');
          await page.evaluate(() => { const b = [...document.querySelectorAll('.dialog button')].find(x => x.innerText.trim() === 'Fill'); b.click(); b.click(); }); await sleep(750); await settle();
          const toast = (await T(page, '.toast .tmsg'))[0] || '', wantToast = `Filled ${n} categor${n === 1 ? 'y' : 'ies'} ${forThis}${o.ahead > 0 ? ` · ${$(o.ahead)} of it in ${andList(months)}` : ''}`;
          check('Fill this check: toast', toast === wantToast, `${tag} "${toast}" expected "${wantToast}"`);
          const wrote = diff(base, await stored(page)), wantW = {}; for (const [id, x] of rowsNow) { if (x.kind === 'bill') for (const q of exp[id]) wantW[`${id}|${q.month}`] = q.ask; else wantW[`${id}|${m}`] = x.amount; }
          check('Fill this check: stored month by month as the dialog said', same(wrote, wantW), `${tag} wrote ${JSON.stringify(wrote)} expected ${JSON.stringify(wantW)}`);
          check('Fill this check: Ready to assign falls by the total', (await rtaShown()) === o.rta - o.total, `${tag} ${$(await rtaShown())} expected ${$(o.rta - o.total)}`);
          const hs = (await batches(page)).slice(h0); check('Fill this check: one History entry', hs.length === 1, `${tag} ${hs.length}: ${hs.map(h => h.label).join(' | ')}`);
          const heads2 = await T(page, '.card.needs > .row.between'); check('after Fill this check: nothing more needed', money(heads2[0])[0] === 0, `${tag} ${heads2[0]}`);
          tally('Fill this check carried out' + (o.ahead > 0 ? ' (money into a later month)' : ''));
          check('Fill this check: Undo restores the store', (await undoToast()) && same(await stored(page), base), `${tag} ${JSON.stringify(diff(base, await stored(page)))}`);
        }
      }
    }
    check('no page errors', errors.length === 0, `${tag} ${errors.join(' | ')}`);
  } catch (e) { check('ran', false, `${tag} ${String(e.stack || e.message).split('\n').slice(0, 3).join(' / ')}`); }
  await ctx.close();
}
await browser.close(); srv.close();
console.log(`${passed} checks passed, ${failed} failed over seeds ${FIRST}..${FIRST + SEEDS - 1}`);
for (const k of Object.keys(seen).sort()) console.log(String(seen[k]).padStart(6), k);
for (const [k, l] of Object.entries(fails)) { console.log(`--- ${k} (${counts[k] || l.length})`); for (const x of l) console.log('   ' + String(x).slice(0, 700)); }
console.log('--- sentence shapes seen'); for (const s of [...sentences].sort()) console.log('   ' + s.slice(0, 700));
process.exit(failed ? 1 : 0);
}
