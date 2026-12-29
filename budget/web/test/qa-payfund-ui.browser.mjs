// QA (independent tester): the payday-funding screens of the BUILT app in a real browser engine, over generated
// budgets (test/qa-payfund-oracle.mjs: own generator and oracle). Every figure the screen shows is read back
// from its text and compared with the oracle; lists are added up against the totals above them; Fund all, Undo,
// a double tap, Fill this check and Hide balances are carried out on the real store (IndexedDB).
//   npx vite build --outDir <dist>
//   QA_LIB=1 PLAYWRIGHT=<playwright-core> node --no-warnings test/qa-payfund-ui.browser.mjs <dist> [seeds=40] [first=1]
// Fictional data only. Not part of `node --test`.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { createRequire } from 'node:module';
process.env.QA_LIB = '1';
const { generate, oracle, P, B, F, PD } = await import('./qa-payfund-oracle.mjs');
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT || 'playwright');
const dir = resolve(process.argv[2] || 'dist'), SEEDS = Number(process.argv[3] || 40), FIRST = Number(process.argv[4] || 1);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.woff2': 'font/woff2' };
const srv = http.createServer(async (req, rsp) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname); if (p === '/') p = '/index.html';
  try { const b = await readFile(join(dir, normalize(p))); rsp.writeHead(200, { 'content-type': TYPES[extname(p)] || 'application/octet-stream', 'cache-control': 'no-store' }); rsp.end(b); } catch { rsp.writeHead(404); rsp.end(); }
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${srv.address().port}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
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
  const NOW = Date.UTC(2026, 11, 1), b = { deleted: 0, updated_at: NOW };
  return {
    accounts: d.accounts.map(a => ({ ...b, closed: 0, reconciled_balance: 0, ...a })),
    category_groups: d.groups.map(g => ({ ...b, is_income: 0, ...g })),
    categories: d.categories.map(c => ({ ...b, goal_date: null, note: '', ...c })),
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
/** How many undo steps (distinct batches) the History holds. */
const count = (page, s) => page.evaluate(s => new Promise(res => { const r = indexedDB.open('budget'); r.onsuccess = () => { const d = r.result; if (![...d.objectStoreNames].includes(s)) { d.close(); return res(-1); } const q = d.transaction(s).objectStore(s).getAll(); q.onsuccess = () => { d.close(); res(new Set(q.result.map(x => x.batch)).size); }; }; }), s);
const months = page => page.evaluate(() => new Promise(res => { const r = indexedDB.open('budget'); r.onsuccess = () => { const d = r.result; const q = d.transaction('budget_months').objectStore('budget_months').getAll(); q.onsuccess = () => { d.close(); res(q.result.filter(x => !x.deleted).map(x => `${x.category_id}|${x.month}|${x.assigned}`).filter(x => !x.endsWith('|0')).sort().join(';')); }; }; }));
export const T = (page, sel) => page.evaluate(sel => [...document.querySelectorAll(sel)].filter(e => e.getClientRects().length).map(e => e.innerText.replace(/\s+/g, ' ').trim()), sel);
const money = s => [...String(s).matchAll(/(-)?\$([\d,]+\.\d\d)/g)].map(x => (x[1] ? -1 : 1) * Math.round(Number(x[2].replace(/,/g, '')) * 100));
const $ = c => B.fmt(c);

let passed = 0, failed = 0; const fails = {}, counts = {};
const check = (k, ok, detail) => { ok ? passed++ : failed++; if (!ok) { (fails[k] ||= []).length < 5 && fails[k].push(detail); counts[k] = (counts[k] || 0) + 1; } };
const seen = {};
const tally = k => { seen[k] = (seen[k] || 0) + 1; };
const sentences = new Set();

if (import.meta.url.endsWith(process.argv[1].split('/').pop())) {
const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
for (let seed = FIRST; seed < FIRST + SEEDS; seed++) {
  const { d, t, m } = generate(seed, process.env.SPLIT ? { split: process.env.SPLIT === '1' } : {});
  const tag = `seed ${seed} ${t}:`;
  const o = oracle(d, m, t), p = P.payFunding(d, m, t);
  const ctx = await browser.newContext({ viewport: { width: 393, height: 852 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
  await ctx.addInitScript(CLOCK(t)); await ctx.addInitScript(STUB(m));
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', e => errors.push(String(e.message).slice(0, 160)));
  const open = async sort => { await page.evaluate(s => localStorage.setItem('budget.catSort', s), sort); await page.goto(url + '/#/accounts'); await page.goto(url + '/#/budget'); await page.reload(); await page.waitForSelector('.stiles', { timeout: 20000 }); await sleep(350); for (const x of await page.$$('.toast .tclose')) await x.click().catch(() => {}); };
  try {
    await page.goto(url + '/#/budget'); await page.waitForSelector('.bbar', { timeout: 20000 });
    await putRows(page, toRows(d, m));
    await open('needs');
    tally('state ' + o.state + (o.split ? ' on' : ' off'));
    const closed = (d.prefs.closed_through || '') >= m;
    if (closed) tally('closed month');
    const day = PD.payShort, byDay = o.payday ? day(o.payday) : '';
    const payBy = o.payday ? `${byDay}, ${o.isPayday ? 'the payday after this one' : 'your next payday'}` : '';
    const fromThis = o.anyBefore ? 'from this paycheck' : 'now';
    const shape = x => x.replace(/-?\$[\d,]+\.\d\d/g, '$#').replace(/\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun), [A-Z][a-z]{2} \d+/g, 'DAY').replace(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d+/g, 'DATE').replace(/\d+/g, '#');
    const leakScan = async where => { const leak = await page.evaluate(() => { const strip = n => (n.nodeType === 3 ? n.data : n.nodeType !== 1 || n.classList.contains('money') || n.localName === 'input' ? '' : [...n.childNodes].map(strip).join('')); return [...document.querySelectorAll('.stile.t-pay, .fhead, .card.paylist, .fnote, .card.fempty, .card.needs, .card.ahead, .toast, .lock, .cat > .head, button.chip, .dialog')].map(strip).filter(s => /\$\s?\d|\d[.,]\d\d\b/.test(s)).map(s => s.replace(/\s+/g, ' ').slice(0, 120)); }); check('amounts are in .money (' + where + ')', leak.length === 0, `${tag} ${leak.join(' | ')}`); tally('hide-balances scan'); };
    const rta = money((await T(page, '.rtabtn'))[0] || '')[0];
    check('rta shown', rta === o.rta, `${tag} header ${$(rta)} oracle ${$(o.rta)}`);
    const tile = (await T(page, '.stile.t-pay'))[0] || '';
    const tiles = await T(page, '.stile');
    check('four tiles', tiles.length === 4, `${tag} ${tiles.join(' | ')}`);
    if (o.state === 'noschedule') { check('tile noschedule', /Set paydays/.test(tile), `${tag} ${tile}`); const all = await page.evaluate(() => document.querySelector('.body, main')?.innerText || document.body.innerText); check('no paycheck words without a schedule', !/this paycheck|later paycheck|next paycheck|this check|each paycheck|Check \d of|share \d+ of/i.test(all.replace(/Before payday\s*Set paydays ›/, '')), `${tag} ${(all.match(/[^.\n]*(paycheck|this check|share \d|payday)[^.\n]*/i) || [''])[0]}`); }
    else if (o.state === 'nopayday') check('tile nopayday', /No payday in the next 2 months/.test(tile), `${tag} ${tile}`);
    else {
      check('tile total', money(tile)[0] === o.total, `${tag} tile "${tile}" oracle ${$(o.total)}`);
      const nBillsShort = p.now.filter(x => x.kind === 'bill').reduce((a, x) => a + x.billsShort, 0), mixed = p.now.some(x => x.kind !== 'bill');
      if (o.state === 'short') check('tile sub', mixed ? tile.includes(`${p.now.length} to fund`) : tile.includes(`${nBillsShort} bill${nBillsShort === 1 ? '' : 's'}`), `${tag} "${tile}" rows ${p.now.length} bills ${nBillsShort}`);
      else check('tile quiet', /✓/.test(tile) && money(tile)[0] === 0, `${tag} ${tile}`);
    }
    // Needs view.
    const heads = await T(page, '.card.needs > .row.between'), needRows = await T(page, '.card.needs .needrow'), notes = await T(page, '.card.needs > .head');
    const badge = Number((await T(page, '.needcount'))[0] || 0);
    const chips = (await T(page, 'button.chip')).filter(s => /^Fill/.test(s)), chip = chips[0] || '';
    for (const x of [...heads, ...notes]) sentences.add(shape(x));
    const ahead = (await T(page, '.card.ahead'))[0] || '';
    if (ahead) { tally('ahead card shown'); sentences.add(shape(ahead)); check('ahead card is true', o.split && o.monthNeed === 0 && o.total === 0 && o.rta >= 0 && !o.allRows.some(r => r.available < 0) && p.waits.length === 0 && ahead.includes(`the ${byDay} paycheck hasn't arrived yet`), `${tag} ${ahead}`); }
    if (p.on) {
      tally('needs split');
      check('needs heading total', money(heads[0])[0] === o.total && (o.anyBefore ? /^From this paycheck · paid /i.test(heads[0]) : /^To fund now · before your first payday/i.test(heads[0])), `${tag} "${heads[0]}" oracle ${$(o.total)}`);
      if (o.anyBefore) { const lastDay = PD.paydaysBetween(d, B.addDays(t, -62), t).pop().date; check('heading: paid on the latest payday', heads[0].toLowerCase().includes(('paid ' + day(lastDay)).toLowerCase()), `${tag} "${heads[0]}" latest payday ${lastDay}`); }
      check('badge = this check rows', badge === Object.keys(o.now).length, `${tag} badge ${badge} rows ${Object.keys(o.now).length}`);
      const nowRows = needRows.filter(r => /needs \$/.test(r)), laterRows = needRows.filter(r => !/needs \$/.test(r));
      const sumNow = nowRows.reduce((a, r) => a + money(r.match(/needs \$[\d,.]+/)[0])[0], 0);
      check('needs rows add up to heading', sumNow === o.total && nowRows.length === Object.keys(o.now).length, `${tag} rows ${$(sumNow)} (${nowRows.length}) heading ${$(o.total)}`);
      if (!nowRows.length) check('nothing more line', notes.some(x => x === `Nothing more is needed ${fromThis} ✓`), `${tag} ${notes[0]}`);
      if (o.laterTotal > 0) { check('later heading', money(heads[1] || '')[0] === o.laterTotal, `${tag} "${heads[1]}" oracle ${$(o.laterTotal)}`);
        const allNext = /^From the (next paycheck|paycheck after this one) · /i.test(heads[1] || '');
        check('later heading names the payday', (heads[1] || '').toLowerCase().includes(byDay.toLowerCase()) && (o.isPayday ? /after this one|after today's/i.test(heads[1]) : /next/i.test(heads[1])), `${tag} "${heads[1]}" payday ${byDay} today is payday ${o.isPayday}`);
        if (allNext) { tally('later card says it all moves up'); const r1 = o.allRows, funded = { ...d, months: [...d.months.filter(b => !(b.month === m && p.now.some(x => x.id === b.category_id))), ...p.now.map(x => ({ category_id: x.id, month: m, assigned: (r1.find(r => r.id === x.id).assigned || 0) + x.amount }))] }; const then = P.payFunding(funded, m, o.payday);
          check('"this list moves up" is true', o.payday.slice(0, 7) === m && p.later.every(x => (then.now.find(y => y.id === x.id)?.amount || 0) >= x.amount && !then.later.some(y => y.id === x.id)), `${tag} "${heads[1]}" / ${notes.find(x => /moves up/.test(x))} / on ${o.payday}: ${p.later.map(x => `${x.name} ${$(x.amount)} -> now ${$(then.now.find(y => y.id === x.id)?.amount || 0)}, later ${$(then.later.find(y => y.id === x.id)?.amount || 0)}`).join('; ')}`); }
        const sumLater = laterRows.reduce((a, r) => a + money(r)[0], 0); check('later rows add up', sumLater === o.laterTotal, `${tag} rows ${$(sumLater)} heading ${$(o.laterTotal)}: ${laterRows.join(' / ').slice(0, 200)}`);
        for (const r of laterRows) { const ms = money(r); if (ms.length > 1 && /\(share \d+ of \d+\) \$/.test(r)) { check('later row parts add up', ms.slice(1).reduce((a, b) => a + b, 0) === ms[0], `${tag} ${r}`); tally('later row with several shares'); } } }
      else check('no later card', heads.length === 1, `${tag} ${heads.join(' | ')}`);
      const line = notes.find(x => /(from this paycheck|now) \+ /.test(x)) || '';
      const lm = money(line);
      const beyond = o.total + o.laterTotal - o.monthNeed;
      check('identity line starts as the heading does', line.includes(` ${fromThis} + `), `${tag} "${line}"`);
      if (beyond > 0) { check('identity line (beyond)', lm[0] === o.total && lm[1] === o.laterTotal && lm[2] === o.total + o.laterTotal && lm[3] === o.monthNeed && lm[4] === beyond && lm.slice(5).reduce((a, b) => a + b, 0) === beyond, `${tag} "${line}" oracle ${$(o.total)} + ${$(o.laterTotal)} = ${$(o.monthNeed)} + ${$(beyond)}`); tally('identity with beyond');
        // The reason given, and the names with their amounts, against the oracle's own per-category sums.
        const per = o.rows.map(r => [r.name, (o.now[r.id]?.amount || 0) + (o.later[r.id] || 0) - o.need[r.id], o.now[r.id]?.kind, r.available]).filter(x => x[1] > 0);
        const bB = per.some(x => x[2] === 'bill'), bN = per.some(x => x[2] !== 'bill');
        { // round 3: overspending in a bill's category is named as that (over = what the row asks beyond its bills' own part, up to the overspending)
          const ov = per.filter(x => x[2] === 'bill').map(x => Math.min(x[1], Math.max(0, -x[3]))), overN = ov.filter(x => x > 0).length;
          const bill = per.some(x => x[2] === 'bill' && x[1] - Math.min(x[1], Math.max(0, -x[3])) > 0), cat = overN === 1 ? "a bill's category" : "bills' categories";
          const want = !bN ? (bill && overN ? "for bills and overspending that targets don't cover" : overN ? `for overspending in ${cat} that targets don't cover` : "for bills that targets don't cover")
            : bill && overN ? "that Below target doesn't count: bills and overspending that targets don't cover, and Assigned below zero"
            : overN ? `that Below target doesn't count: overspending in ${cat}, and Assigned below zero`
            : bill ? "that Below target doesn't count: bills that targets don't cover, and Assigned below zero" : "that Below target doesn't count, because Assigned is below zero";
          check('identity line: the reason', line.includes(` ${want} (`), `${tag} "${line}" want "${want}"`); tally('identity reason said: ' + want.replace(/a bill's category|bills' categories/, 'bill categories')); }
        check('identity line: every name and amount', per.every(([n, c]) => line.includes(`${n} ${$(c)}`)) && lm.length === 5 + per.length, `${tag} "${line}" oracle ${per.map(x => x[0] + ' ' + $(x[1])).join(', ')}`);
        tally('identity reason: ' + (bB && !bN ? 'bills' : bB ? 'bills and negative Assigned' : 'negative Assigned')); }
      else check('identity line', lm[0] === o.total && lm[1] === o.laterTotal && lm[2] === o.monthNeed && lm[0] + lm[1] === lm[2] && lm.length === 3, `${tag} "${line}"`);
      if (closed) check('closed month: no Fill chip', chips.length === 0, `${tag} ${chips.join('|')}`);
      else if (o.total > 0 && o.rta > 0) check('chip', /^Fill (this check|what's needed now) · /.test(chip) && money(chip)[0] === o.total, `${tag} chip "${chip}" oracle ${$(o.total)}`);
      else if (o.total === 0 && o.rta > 0 && o.monthNeed > 0) { check('chip relabelled (L3)', /^Fill the whole month · /.test(chip) && money(chip)[0] === F.fillToTargets(d, m, m).reduce((a, f) => a + f.add, 0), `${tag} chip "${chip}"`); tally('chip: Fill the whole month'); }
      // each "now" row's own arithmetic: "X set aside of B · needs N" / "Share k of n: H of A · needs N [B of it because Assigned is -A]"
      for (const r of nowRows) { const ms = money(r);
        if (/set aside of/.test(r)) check('bill row arithmetic', ms[1] - ms[0] === ms[2], `${tag} ${r}`);
        else if (/overspent · bills? \$/.test(r)) check('bill row arithmetic (overspent)', ms[1] + ms[0] === ms[2], `${tag} ${r}`);
        else if (/Share \d+ of \d+:/.test(r)) { const neg = /of it because Assigned is -\$/.test(r); check('share row arithmetic', ms[1] - ms[0] + (neg ? ms[3] : 0) === ms[2] && (!neg || ms[4] < 0), `${tag} ${r}`); if (neg) tally('share row with a negative Assigned'); check('share row: k of n', r.includes(`Share ${o.k} of ${o.n}:`), `${tag} ${r} oracle ${o.k}/${o.n}`); }
        else if (/of it because Assigned is/.test(r)) tally('whole/goal row with a negative Assigned'); }
      for (const x of p.now) if (x.kind !== 'bill') { const r = nowRows.find(y => y.includes(x.name)) || ''; const want = (o.now[x.id].amount + (o.later[x.id] || 0) - o.need[x.id]); check('negative-Assigned note on the row', want > 0 ? r.includes(`${$(want)} of it because Assigned is ${$(o.allRows.find(y => y.id === x.id).assigned)}`) : !/because Assigned/.test(r), `${tag} ${r} oracle beyond ${$(want)}`); }
      // The explanation under the first list.
      const div = notes.find(x => /are asked for in full\./.test(x)) || '';
      const mon = B.monthLabel(m).split(' ')[0];
      const wantShare = o.n >= 2 ? (o.early ? `${mon}'s first share is asked for now, ahead of its first payday (${day(o.mdays[0])}), so the month starts funded.` : o.isPayday && o.mdays[o.k - 1] === t ? `This is share ${o.k} of ${o.n}, for today's payday (${day(t)}).` : `This is share ${o.k} of ${o.n}, for the ${day(o.mdays[o.k - 1])} payday.`) : o.n === 1 ? `${mon} has 1 payday (` : `${mon} has no payday, so targets ask for the whole month.`;
      check('explanation: which share', div.includes(wantShare) && (o.n < 2 || div.startsWith(`${mon} has ${o.n} paydays (`)), `${tag} "${div}" expected "${wantShare}"`);
      check('explanation: bills through', div.includes(`Scheduled bills in a budget category that are due on or before ${payBy}, are asked for in full.`), `${tag} "${div}" expected ${payBy}`);
      check('explanation: Today is payday', /Today is payday\.|today's payday/.test(div) === o.isPayday, `${tag} "${div}" today is payday ${o.isPayday}`);
      if (seed % 2 === 0) await leakScan('Needs');
    } else if (o.state !== 'hidden') {
      // Switch off (or not applying): the old list.
      const fills = Object.entries(o.need).filter(([, n]) => n > 0);
      check('off: badge = below target', badge === fills.length, `${tag} badge ${badge} vs ${fills.length}`);
      check('off: no paycheck words in Needs', ![...heads, ...notes, ...needRows].some(x => /paycheck|this check|Check \d|Share \d|share \d/i.test(x)), `${tag} ${heads.join('|')}`);
      if (fills.length && o.rta > 0) check('off: chip is Fill to targets', /^Fill to targets/.test(chip), `${tag} "${chip}"`);
    }
    // Category rows (groups view) with the switch on.
    if (p.on && seed % 3 === 0) { await open('groups'); const word = o.anyBefore ? 'this check' : 'now'; const lines = (await T(page, '.cat > .head')).filter(x => new RegExp(`to target ${word} · |✓ ${word} · `).test(x)); for (const l of lines) { const ms = money(l.match(new RegExp(`[^·]*${word} · [^·]*`))?.[0] || ''); if (new RegExp(`to target ${word}`).test(l)) check('row line', Object.values(p.byId).some(b => b.kind === 'share' && b.now === ms[0] && b.need === ms[1]), `${tag} ${l}`); else check('row line ✓', Object.values(p.byId).some(b => b.kind === 'share' && b.now === 0 && b.need === ms[0]), `${tag} ${l}`); }
      const shareRows = Object.values(p.byId).filter(b => b.kind === 'share' && b.need > 0).length; check('row lines: one per share category', lines.length <= shareRows, `${tag} ${lines.length} lines, ${shareRows} share categories`); tally('group rows read'); await open('needs'); }
    // The tile's list, or its quiet card.
    const unchecked = fnotes => {
      for (const [k, u, what] of [['no category', o.nocat, o.nocat.n === 1 ? "that isn't in a budget category" : "that aren't in a budget category"], ['payoff', o.payoffBills, 'in Card payoff']]) {
        const l = fnotes.filter(x => x.includes(`scheduled bill${u.n === 1 ? '' : 's'} ${what} (`));
        if (!u.n) { check(`no "${k}" line without such a bill`, !fnotes.some(x => x.includes(k === 'payoff' ? what + ' (' : 'in a budget category (')), `${tag} ${fnotes.join(' | ')}`); continue; }
        tally(`unchecked line: ${k} ${u.n === 1 ? 'one' : 'several'}`);
        const want = `${u.n} scheduled bill${u.n === 1 ? '' : 's'} ${what} (${$(u.total)}) ${u.n === 1 ? 'is' : 'are'} also due on or before ${byDay}. ${u.n === 1 ? 'It isn\'t' : 'They aren\'t'} checked here: ${k === 'payoff' ? 'that category is paid down, not filled.' : `Forecast shows whether the account can pay ${u.n === 1 ? 'it' : 'them'}.`}`;
        check(`unchecked line (${k})`, l.length === 1 && l[0] === want, `${tag} "${l.join(' | ')}" expected "${want}"`);
      }
    };
    if (o.state === 'ok') {
      await (await page.$('.stile.t-pay')).click(); await sleep(250);
      const card = (await T(page, '.card.fempty'))[0] || '', fnotes = await T(page, '.fnote');
      sentences.add(shape(card)); for (const x of fnotes) sentences.add(shape(x).slice(0, 260));
      const kind = `scheduled bill in a budget category${o.payoffBills.n ? ' other than Card payoff' : ''}`;
      const want = (o.isPayday ? 'Today is payday. ' : '') + (o.billCount ? `Every ${kind} due on or before ${payBy}, has its money set aside.` : `No ${kind} is due on or before ${payBy}.`) + (o.split ? ` What your targets ask for ${fromThis} is funded too.` : '');
      check('quiet card sentence', card.includes('Nothing to fund before payday') && card.includes(want), `${tag} "${card}" expected "${want}"`);
      unchecked(fnotes); tally('quiet card read');
      if (seed % 2 === 0) await leakScan('quiet card');
    }
    if (o.state === 'short') {
      await (await page.$('.stile.t-pay')).click(); await sleep(250);
      const head = (await T(page, '.fhead'))[0] || '', rows = await T(page, '.frow2'), fnotes = await T(page, '.fnote'), lock = (await T(page, '.lock'))[0] || '';
      sentences.add(shape(head).slice(0, 400)); for (const x of fnotes) sentences.add(shape(x).slice(0, 260));
      const onlyBills = p.now.every(x => x.kind === 'bill');
      check('list heading sentence', head.includes((o.isPayday ? 'Today is payday. ' : '') + (onlyBills ? `Due on or before ${payBy}, and not fully funded. Earliest first.` : `Bills due on or before ${payBy}, that are not fully funded, earliest first. Then what your targets ask for ${fromThis}.`)), `${tag} ${head.slice(0, 300)} / expected by ${payBy}`);
      check('list title', onlyBills ? /^\d+ bills? to fund before payday/.test(head) : head.startsWith(`${p.now.length} to fund ${fromThis}`), `${tag} ${head.slice(0, 80)}`);
      check('list rows = tile', rows.length === Object.keys(o.now).length, `${tag} ${rows.length} rows vs ${Object.keys(o.now).length}`);
      const sum = rows.reduce((a, r) => a + money(r.match(/needs \$[\d,.]+/)?.[0] || '$0.00')[0], 0);
      check('list adds up to tile', sum === o.total, `${tag} rows ${$(sum)} tile ${$(o.total)}`);
      const expectFund = need => (o.rta > 0 ? Math.min(need, o.rta) : need);
      for (const r of rows) { const ms = money(r.replace(/Fund \$[\d,.]+$/, '').replace(/\$[\d,.]+ of it because Assigned is -\$[\d,.]+/, '')); if (/set aside/.test(r)) check('list bill row arithmetic', ms[0] - ms[1] === ms[2], `${tag} ${r}`); else if (/overspent/.test(r)) check('list bill row arithmetic (overspent)', ms[0] + ms[1] === ms[2], `${tag} ${r}`); const fb = money(r.match(/Fund \$[\d,.]+$/)?.[0] || '')[0]; const need = money(r.match(/needs \$[\d,.]+/)[0])[0]; check('row Fund button', fb === expectFund(need), `${tag} ${r}`); }
      // Bill rows: dates, "Overdue since" only for bills that are overdue, with the dates they were due.
      for (const x of p.now.filter(x => x.kind === 'bill')) { const r = rows.find(y => y.includes(x.name)) || '', ob = o.now[x.id].bills, od = [...new Set(ob.filter(b => b.was).map(b => b.was))].sort();
        check('bill row: overdue wording', od.length ? /Overdue since /.test(r) && od.every(w => r.includes(od.length + new Set(ob.filter(b => !b.was).map(b => b.date)).size > 3 || od.length > 3 ? PD.payShort(w).replace(/^\w+, /, '') : PD.payShort(w))) : /Due /.test(r) && !/verdue/.test(r), `${tag} ${r} overdue ${od.join()}`); if (od.length) tally('bill row read with an overdue bill');
        check('bill row: count and total', r.includes(`${$(o.now[x.id].billTotal)} ${ob.length > 1 ? `in ${ob.length} bills` : 'bill'}`), `${tag} ${r}`); }
      check('"already paid" hint only with a bill row', fnotes.some(x => /^Already paid one of these yourself\?/.test(x)) === p.now.some(x => x.kind === 'bill'), `${tag} ${fnotes.join(' | ').slice(0, 200)}`);
      unchecked(fnotes);
      const fa = await page.$('button.fundall'), faText = (await fa.innerText()).replace(/\s+/g, ' ');
      const give = Math.min(o.total, Math.max(0, o.rta));
      if (closed) {
        check('closed month: Fund all and every Fund disabled', (await fa.isDisabled()) && (await page.$$eval('button.fundbtn', l => l.every(b => b.disabled))), `${tag} ${faText}`);
        check('closed month: says so', head.includes(`${B.monthLabel(m)} is closed, so nothing can be funded.`) && lock.includes(`${B.monthLabel(m)} is closed`) && lock.includes('Assignments are locked, so nothing here can be funded.'), `${tag} ${head.slice(-120)} / ${lock}`);
        const before = await months(page); await page.evaluate(() => { for (const b of document.querySelectorAll('button.fundall, button.fundbtn')) b.click(); }); await sleep(400);
        check('closed month: nothing written', (await months(page)) === before, tag);
      }
      else if (give <= 0) { check('fund all disabled with nothing', await fa.isDisabled(), `${tag} ${faText}`); check('says nothing to fund with', /nothing to fund these with/.test(head) && money(head.match(/Ready to assign is [-$\d,.]+/)?.[0] || '')[0] === o.rta, `${tag} ${head.slice(-140)}`); tally('fund all: nothing'); }
      else {
        if (give < o.total) { check('button says partial', money(faText)[0] === give && money(faText)[1] === o.total, `${tag} ${faText}`); tally('fund all: partial'); }
        else { check('button says all', money(faText)[0] === o.total, `${tag} ${faText}`); tally('fund all: full'); }
        const saysAfter = give < o.total ? null : money(head.match(/after funding these [-$\d,.]+/)?.[0] || '')[0];
        const before = await months(page), h0 = await count(page, 'history');
        // A double tap: two clicks in the same task.
        const TAP = process.env.TAP || 'same';
        if (TAP === 'single') await fa.click();
        else if (TAP === 'gap') await page.evaluate(() => new Promise(r => { const b = document.querySelector('button.fundall'); b.click(); setTimeout(() => { document.querySelector('button.fundall')?.click(); r(); }, 40); }));
        else await page.evaluate(() => { const b = document.querySelector('button.fundall'); b.click(); b.click(); });
        await sleep(700);
        const toast = (await T(page, '.toast .tmsg'))[0] || '';
        sentences.add(shape(toast).replace(/: .*/, ': …'));
        const rtaAfter = money((await T(page, '.rtabtn'))[0] || '')[0];
        const borrow = d.months.some(b => b.category_id === B.BORROW);
        if (saysAfter !== null) { check('"after funding these" is what the header then shows (L1)', saysAfter === rtaAfter, `${tag} said ${$(saysAfter)}, header ${$(rtaAfter)}`); if (rtaAfter !== o.rta - give) tally('after-funding figure where Ready to assign does not fall cent for cent'); }
        if (!borrow) check('Ready to assign after Fund all', rtaAfter === o.rta - give, `${tag} was ${$(o.rta)}, button "${faText}", now ${$(rtaAfter)}`);
        check('toast total', money(toast)[0] === give, `${tag} ${toast}`);
        const h1 = await count(page, 'history');
        check('one History entry', h1 - h0 === 1, `${tag} history ${h0} -> ${h1}`);
        const tileAfter = (await T(page, '.stile.t-pay'))[0] || '';
        check('tile after Fund all', money(tileAfter)[0] === o.total - give, `${tag} "${tileAfter}" expected ${$(o.total - give)}`);
        if (give === o.total) { const card = (await T(page, '.card.fempty'))[0] || ''; check('quiet after Fund all', /Nothing to fund before payday/.test(card) && /✓/.test(tileAfter), `${tag} ${card.slice(0, 80)}`); }
        if (seed % 2 === 0) await leakScan('after Fund all');
        // Undo.
        const undo = await page.$('.toast button.link');
        if (undo) { await undo.click(); await sleep(350); const y = await page.$('.dialog button.primary'); if (y) { await y.click(); await sleep(450); }
          check('undo restores every row', (await months(page)) === before, `${tag} rows differ after Undo`);
          check('undo restores Ready to assign', money((await T(page, '.rtabtn'))[0] || '')[0] === o.rta, `${tag}`); tally('undo'); }
        else check('undo offered', false, `${tag} no Undo on the toast: ${toast}`);
      }
      if (seed % 2 === 1) await leakScan('list');
    }
    check('no page errors', errors.length === 0, `${tag} ${errors.join(' | ')}`);
  } catch (e) { check('ran', false, `${tag} ${String(e.message).split('\n')[0]}`); }
  await ctx.close();
}
await browser.close(); srv.close();
console.log(`${passed} checks passed, ${failed} failed over seeds ${FIRST}..${FIRST + SEEDS - 1}`);
for (const k of Object.keys(seen).sort()) console.log(String(seen[k]).padStart(6), k);
for (const [k, l] of Object.entries(fails)) { console.log(`--- ${k} (${counts[k] || l.length})`); for (const x of l) console.log('   ' + String(x).slice(0, 420)); }
console.log('--- sentence shapes seen'); for (const s of [...sentences].sort()) console.log('   ' + s.slice(0, 420));
process.exit(failed ? 1 : 0);
}
export { srv, url, sleep, months, count, money };
