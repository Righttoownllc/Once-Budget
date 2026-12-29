// QA helper (not part of `node --test`: needs a built dist and Playwright's Chromium): the payday-funding screens
// in a real layout engine, with the clock set to the mockups' day (Wednesday January 6, 2027). The Budget tab
// with the Before payday tile in each state, its list, Fund all, the Needs view per paycheck, the Fill dialog,
// the Payday card and "You're ahead", at 360 and 393 CSS px, light and dark; a few at imitated text zoom.
// Layout facts are measured (sideways scroll, anything sticking out of its card, small buttons) and the texts
// that carry figures are printed, so they can be read against the design.
//   npx vite build --outDir <dist>
//   PLAYWRIGHT=/path/to/node_modules/playwright-core node test/qa-payday-funding.browser.mjs <dist> <shots-dir>
// Exit code 0 = every check passes. Fictional data only.
import http from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT || 'playwright');
const dir = resolve(process.argv[2] || 'dist'), shots = resolve(process.argv[3] || 'shots');
await mkdir(shots, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.woff2': 'font/woff2' };
const srv = http.createServer(async (req, rsp) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname); if (p === '/') p = '/index.html';
  try { const b = await readFile(join(dir, normalize(p))); rsp.writeHead(200, { 'content-type': TYPES[extname(p)] || 'application/octet-stream', 'cache-control': 'no-store' }); rsp.end(b); } catch { rsp.writeHead(404); rsp.end(); }
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${srv.address().port}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
// The clock: `new Date()` and Date.now() start at 10:00 on the given day and run on from there.
const CLOCK = day => `(() => { const R = Date, [y, m, d] = ${JSON.stringify(day)}.split('-').map(Number), start = new R(y, m - 1, d, 10).getTime(), t0 = R.now(), now = () => start + (R.now() - t0);
  class D extends R { constructor(...a) { if (a.length) super(...a); else super(now()); } static now() { return now(); } } window.Date = D; })();`;
const STUB = `(() => {
  const answer = (method) => {
    switch (method) {
      case 'captures.list': case 'captures.dismissed': case 'backup.autoList': return [];
      case 'captures.status': return { supported: true, enabled: false };
      case 'budgets.list': return { active: 'main', list: [{ id: 'main', name: 'Demo budget', mode: 'local' }] };
      case 'server.get': return {};
      case 'lock.get': return { enabled: false };
      default: return null;
    }
  };
  window.BudgetNative = { bridgeVersion: () => '16', getBudget: () => 'main', getCaptureBudget: () => 'main', getMode: () => 'local', haptic() {}, exit() {},
    call(id, method, json) { const v = answer(method); setTimeout(() => window.__nativeResolve(id, true, JSON.stringify(v)), 5); } };
  if (!localStorage.getItem('__t_init')) { localStorage.setItem('__t_init', '1'); localStorage.setItem('budget.onboarded', '1'); localStorage.setItem('budget.reviewedMonth', '2026-12'); localStorage.setItem('budget.lastSeenMonth', '2027-01'); }
})();`;
// Imitated text zoom, as test/qa-payfund-screens.browser.mjs: every font-size multiplied, lengths not, and the
// app's own --tz / .tz-big set as the Android shell would.
const ZOOM = z => `(z => {
  const px = v => v.replace(/(-?[\\d.]+)px/g, (_, n) => (n * z) + 'px');
  const rules = list => { for (const r of list) { if (r.cssRules) rules(r.cssRules); if (r.style && r.style.fontSize && /px/.test(r.style.fontSize)) r.style.fontSize = px(r.style.fontSize); } };
  for (const sh of document.styleSheets) { try { rules(sh.cssRules); } catch (e) {} }
  const one = e => { if (e.nodeType !== 1 || e.__z === e.style.fontSize) return; if (/px/.test(e.style.fontSize)) { e.style.fontSize = px(e.style.fontSize); e.__z = e.style.fontSize; } };
  const tree = e => { if (e.nodeType !== 1) return; one(e); for (const c of e.querySelectorAll('[style]')) one(c); };
  tree(document.documentElement);
  new MutationObserver(ms => { for (const m of ms) { if (m.type === 'attributes') one(m.target); else for (const n of m.addedNodes) tree(n); } }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['style'] });
  document.documentElement.style.fontSize = (16 * z) + 'px'; document.documentElement.style.setProperty('--tz', z); document.documentElement.classList.toggle('tz-big', z >= 1.3);
})(${z})`;

// ---- The mockups' budget, as database rows ------------------------------------------------------------------
const NOW = new Date(2027, 0, 3).getTime();
const b = { deleted: 0, updated_at: NOW };
const SEMI = [{ id: 'p', name: 'Paycheck', freq: 'semimonthly', days: [1, 15], weekend: 'before' }];
const CATS = [['rent', 'Rent', 'Bills', 110000], ['elec', 'Electric', 'Bills', 9500], ['net', 'Internet', 'Bills', 6000], ['phone', 'Phone', 'Bills', 5500], ['car', 'Car insurance', 'Bills', 11200],
  ['groc', 'Groceries', 'Everyday', 40000], ['fuel', 'Fuel', 'Everyday', 12000], ['fun', 'Fun money', 'Everyday', 8000], ['misc', 'Misc', 'Everyday', 5000], ['pay', 'Card payoff', 'Cards', 0]];
const GROUPS = ['Bills', 'Everyday', 'Cards'];
const BILLS = [['rent', 110000, '2027-02-01'], ['elec', 9500, '2027-01-12'], ['net', 6000, '2027-01-22'], ['phone', 5500, '2027-01-14'], ['car', 11200, '2027-01-13']];
const ASSIGNED = { rent: 60000, elec: 5000, net: 6000, groc: 20000, fuel: 4000, misc: 5000 };
function rows({ pay = SEMI, split = false, income = 131000, assigned = ASSIGNED, bills = BILLS, prefs = {}, spend = true } = {}) {
  const P = { payoff_category_id: 'pay', 'setup:done': '1', rolled_through: '2026-12', ...(pay ? { 'pay:schedule': JSON.stringify(pay) } : {}), ...(split ? { 'pay:split': '1' } : {}), ...prefs };
  const name = Object.fromEntries(CATS.map(c => [c[0], c[1]]));
  return {
    accounts: [{ ...b, id: 'chk', name: 'Demo Checking', type: 'checking', on_budget: 1, sort: 0, closed: 0, reconciled_balance: 0 }, { ...b, id: 'visa', name: 'Visa Demo', type: 'credit', on_budget: 1, sort: 1, closed: 0, reconciled_balance: 0 }],
    category_groups: GROUPS.map((n, i) => ({ ...b, id: 'g' + i, name: n, sort: i, is_income: 0 })),
    categories: CATS.map(([id, n, g, target], i) => ({ ...b, id, group_id: 'g' + GROUPS.indexOf(g), name: n, sort: i, target, goal_type: 'monthly', goal_date: null, note: '' })),
    budget_months: Object.entries(assigned).map(([category_id, a]) => ({ ...b, id: `bm-${category_id}`, category_id, month: '2027-01', assigned: a })),
    transactions: [['in', income, '2027-01-01', null, 'Paycheck'], ...(spend ? [['t1', -6138, '2027-01-04', 'groc', 'Green Basket Market'], ['t2', -2310, '2027-01-05', 'fuel', 'Fuel Stop']] : [])]
      .map(([id, amount, date, category_id, payee], i) => ({ ...b, id, account_id: 'chk', amount, date, category_id, payee, memo: '', cleared: 1, transfer_id: null, created_at: NOW + i * 1000 })),
    scheduled: bills.map(([c, amount, next_date, frequency = 'monthly']) => ({ ...b, id: 's-' + c + next_date, account_id: 'chk', payee: name[c], category_id: c, amount: -amount, next_date, frequency, memo: '', auto: 0, transfer_to: null })),
    household_prefs: Object.entries(P).map(([id, value]) => ({ ...b, id, value: String(value) })),
  };
}
const FULL = Object.fromEntries(CATS.filter(c => c[3]).map(c => [c[0], c[3]]));
const SCENES = {
  off: { rows: rows() },                                                   // 1B: $212.00 in 3 bills
  none: { rows: rows({ pay: null }) },                                     // 1B, no pay schedule
  on: { rows: rows({ split: true }) },                                     // 2C: $272.00 now, $800.00 later
  tight: { rows: rows({ income: 115000 }) },                               // Ready to assign $150.00 for $212.00
  three: { rows: rows({ split: true, pay: [{ id: 'p', name: 'Paycheck', freq: 'biweekly', start: '2027-01-01', weekend: 'before' }] }) },   // 2E: thirds
  two: { rows: rows({ split: true, pay: [{ id: 'a', name: 'Paycheck', freq: 'monthly', start: '2027-01-01', weekend: 'before' }, { id: 'w', name: 'Side job', freq: 'weekly', start: '2027-01-01', weekend: 'same' }] }) },   // 2E: 5 paydays
  ahead: { rows: rows({ split: true, assigned: FULL, income: 207200, spend: false }) },   // 2E: "You're ahead"
  beyond: { rows: rows({ split: true, assigned: { ...ASSIGNED, phone: 0 }, bills: [...BILLS, ['misc', 7500, '2027-01-11']] }) },   // a bill no target asks for (Misc: $50.00 there, target met, $75.00 bill)
};

const putRows = (page, data) => page.evaluate(rows => new Promise((res, rej) => {
  const r = indexedDB.open('budget');
  r.onerror = () => rej(new Error('open'));
  r.onsuccess = () => { const d = r.result, names = Object.keys(rows); const t = d.transaction(names, 'readwrite'); for (const n of ['category_groups', 'categories']) t.objectStore(n).clear();   // the first run's starter categories
    for (const n of names) for (const row of rows[n]) t.objectStore(n).put(row); t.oncomplete = () => { d.close(); res(true); }; t.onerror = () => rej(new Error('write')); };
}), data);
let failed = 0, passed = 0;
const facts = {};
const check = (name, ok, detail = '') => { ok ? passed++ : failed++; if (!ok) console.log('FAIL ' + name + (detail ? '  -- ' + detail : '')); };
const measure = page => page.evaluate(() => {
  const out = [];
  const R = e => e.getBoundingClientRect(), vis = e => !!e && e.getClientRects().length > 0;
  const doc = document.documentElement;
  if (doc.scrollWidth > doc.clientWidth + 1) out.push(`page scrolls sideways: ${doc.scrollWidth} > ${doc.clientWidth}`);
  for (const sel of ['.hdr .stiles', '.fhead', '.card.paylist', '.card.needs', '.card.ahead', '.card.paycard', '.dialog', '.fempty']) for (const box of document.querySelectorAll(sel)) {
    if (!vis(box)) continue;
    const bx = R(box);
    for (const e of box.querySelectorAll('*')) {
      if (!vis(e)) continue;
      const r = R(e);
      if (r.width && (r.left < bx.left - 1 || r.right > bx.right + 1)) out.push(`${sel}: <${e.localName} class="${e.className}"> sticks out sideways: "${(e.innerText || '').slice(0, 40)}"`);
      const cs = getComputedStyle(e);
      if ((cs.overflowX === 'hidden' || cs.textOverflow === 'ellipsis') && e.scrollWidth > e.clientWidth + 1 && e.innerText && !e.matches('.thin, .thin *')) out.push(`${sel}: <${e.localName} class="${e.className}"> is clipped: "${e.innerText.slice(0, 40)}"`);
    }
  }
  for (const btn of document.querySelectorAll('.stile, button.fundbtn, button.fundall, .card.ahead button, .dialog button.dalt, .paysplit, .fnote .paylink')) { if (!vis(btn)) continue; const r = R(btn); if (r.height < 43.5) out.push(`<${btn.localName} class="${btn.className}"> is ${Math.round(r.height)}px tall: "${btn.innerText.slice(0, 30)}"`); }
  for (const row of document.querySelectorAll('.card.needs.split > .row.between, .fhead')) { const kids = [...row.children].filter(vis); for (let i = 0; i < kids.length; i++) for (let j = i + 1; j < kids.length; j++) { const x = R(kids[i]), y = R(kids[j]); if (x.left < y.right - 0.5 && y.left < x.right - 0.5 && x.top < y.bottom - 0.5 && y.top < x.bottom - 0.5) out.push('heading parts overlap: ' + row.innerText.slice(0, 50)); } const rg = document.createRange(); rg.selectNodeContents(row); const bx = R(row); for (const r of rg.getClientRects()) if (r.width && r.right > bx.right + 1) { out.push('heading text runs out: ' + row.innerText.slice(0, 50)); break; } }
  // Row text and its button must not overlap.
  for (const row of document.querySelectorAll('.frow2, .card.needs.split .needrow')) { const [a, c] = [row.firstElementChild, row.lastElementChild]; if (!vis(a) || a === c) continue; const x = R(a), y = R(c); if (x.left < y.right - 0.5 && y.left < x.right - 0.5 && x.top < y.bottom - 0.5 && y.top < x.bottom - 0.5) out.push('row text and button overlap: ' + row.innerText.slice(0, 40)); }
  return out;
});
const T = (page, sel) => page.evaluate(sel => [...document.querySelectorAll(sel)].filter(e => e.getClientRects().length).map(e => e.innerText.replace(/\s+/g, ' ').trim()), sel);

const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
const WIDTHS = (process.env.WIDTHS || '360,393').split(',').map(Number), SCHEMES = (process.env.SCHEMES || 'light,dark').split(','), ZOOMS = (process.env.ZOOMS || '1').split(',').map(Number);
const ONLY = process.env.SCEN ? process.env.SCEN.split(',') : Object.keys(SCENES);
for (const scen of ONLY) for (const width of WIDTHS) for (const scheme of SCHEMES) for (const zoom of ZOOMS) {
  const tag = `${scen}-${width}-${scheme}${zoom !== 1 ? '-z' + zoom : ''}`;
  const ctx = await browser.newContext({ viewport: { width, height: 852 }, colorScheme: scheme, reducedMotion: 'reduce', serviceWorkers: 'block', deviceScaleFactor: 2 });
  await ctx.addInitScript(CLOCK(process.env.DAY || '2027-01-06'));
  await ctx.addInitScript(STUB);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e.message).slice(0, 200)));
  const f = facts[tag] = {};
  const shot = async (name, full = true) => { await sleep(150); const m = await measure(page); check(`${tag}: ${name} layout`, m.length === 0, m.slice(0, 4).join(' | ')); await page.screenshot({ path: join(shots, `${tag}-${name}.png`), fullPage: full }); };
  const open = async (hash, sort) => {
    await page.evaluate(s => { if (s) localStorage.setItem('budget.catSort', s); }, sort);
    await page.goto(url + '/#/accounts'); await page.goto(url + '/' + hash); await page.reload();
    await page.waitForSelector(hash === '#/forecast' ? '.card.paycard' : '.stiles', { timeout: 20000 });
    if (zoom !== 1) await page.evaluate(ZOOM(zoom));
    await sleep(500);
    for (const x of await page.$$('.toast .tclose')) await x.click().catch(() => {});
  };
  try {
    await page.goto(url + '/#/budget');
    await page.waitForSelector('.bbar', { timeout: 20000 });
    await putRows(page, SCENES[scen].rows);
    await open('#/budget', 'groups');
    f.rta = (await T(page, '.rtabtn'))[0]; f.tiles = await T(page, '.stile');
    await (await page.$('.hdr')).screenshot({ path: join(shots, `${tag}-0-header.png`) });
    await shot('1-budget-groups');
    f.rowLines = (await T(page, '.cat > .head')).filter(s => /this check|to target/.test(s));
    if (scen === 'ahead') { f.ahead = (await T(page, '.card.ahead'))[0]; await (await page.$('.card.ahead')).screenshot({ path: join(shots, `${tag}-ahead-card.png`) }); }
    // The tile's list.
    const tile = await page.$('.stile.t-pay');
    if (scen === 'none') {
      await tile.click(); await page.waitForSelector('.sheet.paysheet', { timeout: 5000 });
      f.setPaydays = 'opens: ' + (await T(page, '.sheet.paysheet b'))[0];
      await sleep(300); await page.screenshot({ path: join(shots, `${tag}-2-set-paydays.png`) });
    } else {
      await tile.click(); await sleep(300);
      f.pressed = await tile.getAttribute('aria-pressed');
      f.listHead = (await T(page, '.fhead'))[0] || (await T(page, '.fempty'))[0]; f.list = await T(page, '.frow2'); f.notes = await T(page, '.fnote');
      await shot('2-tile-list');
      const fa = await page.$('button.fundall');
      if (fa && !(await fa.isDisabled()) && (scen === 'off' || scen === 'tight' || scen === 'on')) {
        await fa.click(); await sleep(600);
        f.toast = (await T(page, '.toast .tmsg'))[0]; f.rtaAfter = (await T(page, '.rtabtn'))[0]; f.tilesAfter = (await T(page, '.stile.t-pay'))[0];
        f.afterList = (await T(page, '.fempty'))[0] || (await T(page, '.frow2')).join(' / ');
        await shot('3-after-fund-all');
        // Undo puts everything back (one change).
        const undo = await page.$('.toast button.link');
        if (undo) { await undo.click(); await sleep(400); const y = await page.$('.dialog button.primary'); if (y) { await y.click(); await sleep(500); } f.rtaUndone = (await T(page, '.rtabtn'))[0]; f.tileUndone = (await T(page, '.stile.t-pay'))[0]; }
      }
    }
    // The Needs view, and Fill.
    if (scen !== 'none') {
      await open('#/budget', 'needs');
      f.badge = (await T(page, '.needcount'))[0] || '';
      f.needsHeads = await T(page, '.card.needs > .row.between'); f.needs = await T(page, '.card.needs .needrow'); f.needsNotes = await T(page, '.card.needs > .head');
      f.chip = (await T(page, 'button.chip')).filter(s => /^Fill/.test(s))[0] || '';
      await shot('4-needs');
      const chip = (await page.$$('button.chip'));
      for (const c of chip) if (/^Fill/.test(await c.innerText())) {
        await c.click(); await page.waitForSelector('.dialog', { timeout: 5000 }); await sleep(250);
        f.dialog = (await T(page, '.dialog'))[0];
        { const r = await page.evaluate(async () => { const bad = []; for (const b of document.querySelectorAll('.dialog button')) { b.scrollIntoView({ block: 'center' }); await new Promise(r => setTimeout(r, 30)); const q = b.getBoundingClientRect(), top = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2); if (!(top === b || b.contains(top))) bad.push(b.innerText); } return bad; }); check(`${tag}: every dialog button can be reached`, r.length === 0, r.join(' | ')); }
        await shot('5-fill-dialog', false);
        await (await page.$('.dialog button.ghost')).click(); await sleep(250);
        break;
      }
    }
    // Forecast: the Payday card.
    await open('#/forecast');
    f.paycard = (await T(page, '.card.paycard'))[0];
    await sleep(100); { const m = await measure(page); check(`${tag}: payday card layout`, m.length === 0, m.slice(0, 4).join(' | ')); }
    await (await page.$('.card.paycard')).screenshot({ path: join(shots, `${tag}-6-payday-card.png`) });
    check(`${tag}: no page errors`, errors.length === 0, errors.join(' | '));
  } catch (e) { check(`${tag}: ran`, false, String(e.message).split('\n')[0]); try { await page.screenshot({ path: join(shots, `${tag}-ERROR.png`) }); } catch {} }
  await ctx.close();
}
await browser.close(); srv.close();
for (const [k, f] of Object.entries(facts)) console.log('\n== ' + k + '\n' + Object.entries(f).map(([a, v]) => `  ${a}: ${Array.isArray(v) ? '\n    ' + v.join('\n    ') : v}`).join('\n'));
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
