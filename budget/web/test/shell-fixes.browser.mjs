// The app shell in a real engine (not part of `node --test`: it needs a built dist and Playwright's Chromium).
// What the fake DOM cannot show: history, popstate, focus, inert and layout.
//
//   1. A purchase opened from a tap-to-pay notification (cold start, and while running on another screen):
//      no "Press back again to exit" with no Back pressed, and the sheet stays open. A screen replaced in
//      place (location.replace) is never read as a Back.
//   2. Every menu item opens its screen, with animations and with reduced motion, and Back (the app's hook
//      and the browser's own) returns to Budget.
//   3. Toast: ✕ on the first line; "Redone: …" is seen after Redo; a double tap does not close a sheet
//      whose scrim has its own onClick (the account picker).
//   4. A page reloaded with a sheet open is not left on the sheet's history entry: the first Back goes one
//      screen back.
//   5. Every sheet and dialog: the page behind is inert, focus moves in, Tab stays inside, focus returns.
//
//   cd budget/web && npx vite build --outDir /tmp/shell-dist
//   PLAYWRIGHT=/path/to/node_modules/playwright node test/shell-fixes.browser.mjs /tmp/shell-dist [case ...]
// Exit code 0 = all checks pass. Fictional data only.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT || 'playwright');
const dir = resolve(process.argv[2] || 'dist');
const only = process.argv.slice(3);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.woff2': 'font/woff2' };
const srv = http.createServer(async (req, rsp) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname); if (p === '/') p = '/index.html';
  try { const b = await readFile(join(dir, normalize(p))); rsp.writeHead(200, { 'content-type': TYPES[extname(p)] || 'application/octet-stream', 'cache-control': 'no-store' }); rsp.end(b); } catch { rsp.writeHead(404); rsp.end(); }
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${srv.address().port}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
// Everything read from or done in the page goes through here, with no user gesture: Playwright's own
// ev(page, ) counts as one, and the app then takes a sheet that opened by itself for a tapped one.
const sessions = new WeakMap();
async function ev(page, fn, arg) {
  if (!sessions.has(page)) sessions.set(page, await page.context().newCDPSession(page));
  const r = await sessions.get(page).send('Runtime.evaluate', { expression: `(${fn})(${JSON.stringify(arg ?? null)})`, returnByValue: true, awaitPromise: true, userGesture: false });
  if (r.exceptionDetails) throw new Error('page threw: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  return r.result.value;
}
const waitFor = async (page, sel, ms = 20000, gone = false) => { const t = Date.now(); while (Date.now() - t < ms) { if (!!(await ev(page, s => !!document.querySelector(s), sel).catch(() => false)) !== gone) return true; await sleep(50); } return false; };

// The Android shell's bridge, offline mode. Waiting purchases and the one the app was opened with live in
// localStorage, so they survive the reload that stands for a cold start.
const STUB = `(() => {
  const list = () => { try { return JSON.parse(localStorage.getItem('__t_caps') || '[]'); } catch { return []; } };
  const answer = (method, a) => {
    switch (method) {
      case 'captures.list': return list();
      case 'captures.done': localStorage.setItem('__t_caps', JSON.stringify(list().filter(c => c.id !== a.id))); return null;
      case 'captures.takeLaunch': { const v = localStorage.getItem('__t_launch'); localStorage.removeItem('__t_launch'); return v; }
      case 'captures.dismissed': case 'backup.autoList': return [];
      case 'captures.status': return { supported: true, enabled: true };
      case 'budgets.list': return { active: 'main', list: [{ id: 'main', name: 'Demo budget', mode: 'local' }] };
      case 'server.get': return {};
      case 'lock.get': return { enabled: false };
      default: return null;
    }
  };
  window.BudgetNative = { bridgeVersion: () => '16', getBudget: () => 'main', getCaptureBudget: () => 'main', getMode: () => 'local', haptic() {}, exit() { window.__t_exited = true; },
    call(id, method, json) { let a = {}; try { a = JSON.parse(json); } catch {} const v = answer(method, a); setTimeout(() => window.__nativeResolve(id, true, JSON.stringify(v)), 5); } };
  if (!localStorage.getItem('__t_init')) { localStorage.setItem('__t_init', '1'); localStorage.setItem('budget.onboarded', '1'); }
  // A busy WebView: history.back() lands this many ms late (headless Chromium lands it within a few ms,
  // which hides every race between a closing sheet's step back and what comes after the close).
  const slow = +localStorage.getItem('__t_slowback') || 0;
  if (slow) { const back = history.back.bind(history); history.back = () => { setTimeout(back, slow); }; }
  window.__t_ev = [];
  addEventListener('popstate', () => window.__t_ev.push('popstate'), true);
})();`;
const NOW = Date.now();
const MONTH = new Date(NOW - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 7);
const seed = () => {
  const b = { deleted: 0, updated_at: NOW - 86400e3 * 3 };
  return {
    accounts: [{ ...b, id: 'acc-demo-checking', name: 'Demo Checking', type: 'checking', on_budget: 1, closed: 0, reconciled_balance: 0, sort: 0 }, { ...b, id: 'acc-visa-demo', name: 'Visa Demo', type: 'credit', on_budget: 1, closed: 0, reconciled_balance: 0, sort: 1 }],
    category_groups: [{ ...b, id: 'grp-demo', name: 'Demo Everyday', sort: 0, is_income: 0 }],
    categories: [{ ...b, id: 'cat-groceries', group_id: 'grp-demo', name: 'Groceries', sort: 0 }, { ...b, id: 'cat-dining', group_id: 'grp-demo', name: 'Dining Out', sort: 1 }],
    budget_months: [{ ...b, id: 'bm-groc', category_id: 'cat-groceries', month: MONTH, assigned: 10000 }, { ...b, id: 'bm-dine', category_id: 'cat-dining', month: MONTH, assigned: 5000 }],
    transactions: [{ ...b, id: 'tx-income', account_id: 'acc-demo-checking', date: MONTH + '-01', payee: 'Demo Employer', memo: '', category_id: null, amount: 200000, cleared: 1, transfer_id: null, created_at: b.updated_at }],
    household_prefs: [{ ...b, id: 'card:4242', value: 'acc-visa-demo' }, { ...b, id: 'cards:seeded', value: '1' }, { ...b, id: 'setup:done', value: '1' }],
  };
};
const putRows = (page, rows) => ev(page, rows => new Promise((res, rej) => {
  const r = indexedDB.open('budget');
  r.onerror = () => rej(new Error('open'));
  r.onsuccess = () => { const d = r.result, names = Object.keys(rows); const t = d.transaction(names, 'readwrite'); for (const n of names) for (const row of rows[n]) t.objectStore(n).put(row); t.oncomplete = () => { d.close(); res(true); }; t.onerror = () => rej(new Error('write')); };
}), rows);
const CAP = { id: 'q1', amount: 1200, merchant: 'DEMO SHOP', card: 'Visa Demo', last4: '4242', postedAt: NOW - 600000, hidden: false };

const browser = await chromium.launch();
/** A seeded budget that has been opened once before; `before(page)` runs ahead of the last (cold) load. */
async function boot({ width = 426, reducedMotion = false, before, slowBack = 0 } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: reducedMotion ? 'reduce' : 'no-preference', serviceWorkers: 'block' });
  await ctx.addInitScript(STUB);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e.message).slice(0, 200)));
  await page.goto(url + '/#/budget');
  await waitFor(page, '.bbar', 20000);
  await putRows(page, seed());
  await page.reload(); await waitFor(page, '.fab', 20000); await sleep(6500);   // first-run badges recorded
  if (before) await before(page);
  if (slowBack) await ev(page, ms => localStorage.setItem('__t_slowback', String(ms)), slowBack);
  await page.reload(); await waitFor(page, '.bbar', 20000);
  return { ctx, page, errors };
}
const look = page => ev(page, () => {
  const vis = e => !!e && e.getClientRects().length > 0;
  const t = document.querySelector('.toast');
  return {
    hash: location.hash, state: JSON.stringify(history.state), len: history.length,
    quickAdd: document.querySelectorAll('.sheet.addsheet').length, menu: document.querySelectorAll('.sheet.menu').length,
    sheets: [...document.querySelectorAll('.sheet, .dialog')].filter(vis).length,
    toast: t && vis(t) ? (t.querySelector('.tmsg')?.innerText || '').replace(/\n+/g, ' ') : null,
    modalOpen: document.body.classList.contains('modal-open'), pops: window.__t_ev.length,
  };
});
/** The shell's Back as the app's hook sees it: called with no user gesture. */
const hookBack = async page => { const r = await ev(page, () => String(window.__budgetBack())); await sleep(500); return r; };
let failed = 0, passed = 0;
const check = (name, ok, detail = '') => { ok ? passed++ : failed++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok || !detail ? '' : '  -- ' + detail)); };
const J = v => JSON.stringify(v);

const cases = {
  async capture() {
    // Cold start with the id of a caught purchase: the app opens it by itself, no tap, no Back.
    const a = await boot({ before: page => ev(page, c => { localStorage.setItem('__t_caps', JSON.stringify([c])); localStorage.setItem('__t_launch', c.id); }, CAP) });
    await waitFor(a.page, '.sheet.addsheet', 15000);
    let seenToast = null, closedAt = null;
    for (let i = 0; i < 30; i++) { const s = await look(a.page); if (s.toast) seenToast = s.toast; if (!s.quickAdd && closedAt === null) closedAt = i * 100; await sleep(100); }
    let s = await look(a.page);
    check('capture, cold start: the sheet opens and stays open for 3 s', s.quickAdd === 1 && closedAt === null, J({ closedAt, quickAdd: s.quickAdd }));
    check('capture, cold start: no toast at all (no "Press back again to exit" with no Back pressed)', seenToast === null, J(seenToast));
    check('capture, cold start: no popstate fired; still on the first history entry', s.pops === 0 && /"root":true/.test(s.state), J({ pops: s.pops, state: s.state }));
    // A screen put in place of itself or another one is not a Back, with the sheet open or not.
    await ev(a.page, () => location.replace('#/budget')); await sleep(500); s = await look(a.page);
    check('location.replace() to the screen showing, sheet open: popstate fires, the sheet stays, no exit prompt', s.pops === 1 && s.quickAdd === 1 && !s.toast, J(s));
    check('Back (the hook) then closes that sheet', await hookBack(a.page) === 'true' && (await look(a.page)).quickAdd === 0);
    await ev(a.page, () => location.replace('#/budget')); await sleep(500); s = await look(a.page);
    check('location.replace() on Budget with nothing open: no exit prompt', s.pops === 2 && !s.toast, J(s));
    check('a real Back there is still the exit prompt', await hookBack(a.page) === 'true' && /Press back again to exit/.test((await look(a.page)).toast || ''));
    check('capture, cold start: no page errors', a.errors.length === 0, a.errors.join(' ; '));
    await a.ctx.close();
    // While running, on another screen: Budget is shown in its place and the sheet stays.
    const b = await boot({ before: page => ev(page, c => localStorage.setItem('__t_caps', JSON.stringify([c])), CAP) });
    await sleep(1500); await b.page.click('a[href="#/accounts"]'); await sleep(600);
    const pops0 = (await look(b.page)).pops;
    await ev(b.page, () => window.__nativeEvent('openCapture', JSON.stringify('q1')));
    await waitFor(b.page, '.sheet.addsheet', 8000); await sleep(1500); s = await look(b.page);
    check('capture while on Accounts: Budget shown in place, sheet open and still open 1.5 s later, no popstate, no toast', s.hash === '#/budget' && s.quickAdd === 1 && s.pops === pops0 && !s.toast, J(s));
    check('capture while running: no page errors', b.errors.length === 0, b.errors.join(' ; '));
    await b.ctx.close();
  },

  async menu() {
    const ITEMS = [['Budget table', '#/grid'], ['Scheduled', '#/scheduled'], ['Payday forecast', '#/forecast'], ['Debt payoff planner', '#/debt'], ['Payee rules', '#/more/rules?open=rules'], ['Month review', '#/reports?review=1'],
      ['Badges & goals', '#/badges'], ['Monthly recap', '#/recap'], ['Reminders', '#/more/notifications'], ['History', '#/history'], ['Settings', '#/more'], ['About & privacy', '#/about']];
    for (const [reducedMotion, slowBack] of [[false, 0], [true, 0], [false, 300], [true, 300]]) {
      const a = await boot({ reducedMotion, slowBack }); await sleep(7000);
      const how = (reducedMotion ? 'reduced motion' : 'animations on') + (slowBack ? `, history.back() landing ${slowBack} ms late` : '');
      const bad = [];
      let n = 0;
      for (let round = 0; round < (slowBack ? 1 : 2); round++) for (const [label, hash] of ITEMS) {
        n++;
        await a.page.click('.bbar'); await waitFor(a.page, '.sheet.menu');
        if (round === 1) await sleep(250);   // round 0: tapped while the menu is still sliding up
        await a.page.locator('.sheet.menu .mitem', { hasText: label }).first().click();
        // Read as soon as the menu has gone, and again later: the screen must be there and stay.
        await waitFor(a.page, '.sheet.menu', 5000, true);
        await sleep(120 + slowBack); const s1 = await look(a.page); await sleep(700); const s2 = await look(a.page);
        // A review that opens by itself (Month review) may sit over the screen: closed before going back.
        if (s2.sheets) { await a.page.keyboard.press('Escape'); await sleep(200); if ((await look(a.page)).sheets) { await ev(a.page, () => [...document.querySelectorAll('.sheet button, .dialog button')].filter(b => /^(Close|Done|OK|Got it|Cancel)$/.test(b.innerText.trim())).pop()?.click()); await sleep(500); } }
        const s2b = await look(a.page);
        const ok1 = s1.hash === hash && s2.hash === hash && s2.menu === 0 && /"sub":true,"depth":1/.test(s2b.state);
        // Back: the app's hook and the browser's own Back in turn.
        if (n % 2) { await hookBack(a.page); await sleep(slowBack); } else { await a.page.goBack(); await sleep(500); }
        const s3 = await look(a.page);
        const ok2 = s3.hash === '#/budget' && /"page":true,"depth":0/.test(s3.state) && !s3.modalOpen;
        if (!ok1 || !ok2) bad.push(`${label}: after ${J([s1.hash, s2.hash, s2b.state, s2.menu])} back ${J([s3.hash, s3.state])}`);
      }
      check(`menu, ${how}: ${n} item taps each open their screen, and Back returns to Budget`, bad.length === 0, `${bad.length} of ${n}: ` + bad.join(' | '));
      check(`menu, ${how}: no page errors`, a.errors.length === 0, a.errors.join(' ; '));
      await a.ctx.close();
    }
  },

  async toast() {
    for (const width of [426, 320]) {
      const a = await boot({ width }); await sleep(7000);
      const bad = [];
      for (const msg of ['Saved', 'Redone: Demo Shop', 'Press back again to exit', 'Moved $5.00 from Groceries to Dining Out and then some more words so that it wraps']) {
        await ev(a.page, m => dispatchEvent(new CustomEvent('budget:limited', { detail: m })), msg); await sleep(150);
        const m = await ev(a.page, () => { const t = document.querySelector('.toast'); if (!t) return null; const r = t.getBoundingClientRect(), g = t.querySelector('.tmsg').getBoundingClientRect(), x = t.querySelector('.tclose').getBoundingClientRect(); return { h: r.height, lines: Math.round(g.height / 19.6), xTop: x.top - r.top, xIn: x.left >= r.left && x.right <= r.right + 0.5 && x.bottom <= r.bottom + 0.5, xW: x.width, xH: x.height, clear: g.right <= x.left + 0.5, inView: r.left >= 0 && r.right <= innerWidth }; });
        if (!m || m.xTop > 1 || !m.xIn || m.xW < 44 || m.xH < 44 || !m.clear || !m.inView || (m.lines === 1 && m.h > 50)) bad.push(msg.slice(0, 20) + ' ' + J(m));
      }
      check(`toast at ${width} px: ✕ on the first line, inside the toast, 44 px, never over the text; a one-line toast is one line tall`, bad.length === 0, bad.join(' | '));
      await a.ctx.close();
    }
    // Redo from the "Undid" toast: "Redone: …" is shown and stays.
    const a = await boot({}); await sleep(7000);
    await a.page.click('.fab'); await waitFor(a.page, '.sheet.addsheet'); await sleep(300);
    for (const k of ['1', '2', '5', '0']) await a.page.locator('.sheet.addsheet button', { hasText: new RegExp('^' + k + '$') }).first().click();
    // The account picker's scrim closes it by itself (its own onClick): not on the second tap of a double tap.
    await a.page.click('.sheet.addsheet .pickbtn'); await waitFor(a.page, '.sheet.picksheet'); await sleep(600);
    const box = await a.page.locator('.sheet.picksheet b').first().boundingBox();
    await a.page.mouse.click(box.x + 5, box.y + 5); await sleep(60); await a.page.mouse.click(20, 20); await sleep(300);
    check('picker: a tap on its scrim 60 ms after another tap does not close it', await a.page.locator('.sheet.picksheet').count() === 1);
    await sleep(500); await a.page.mouse.click(20, 20); await sleep(400);
    check('picker: a tap on its scrim on its own closes it (Quick add stays)', await a.page.locator('.sheet.picksheet').count() === 0 && (await look(a.page)).quickAdd === 1);
    await a.page.locator('.sheet.addsheet button.save').click(); await sleep(800);
    if ((await look(a.page)).quickAdd) { await ev(a.page, () => [...document.querySelectorAll('.dialog button.primary')].pop()?.click()); await sleep(800); }
    await a.page.click('.bbar'); await waitFor(a.page, '.sheet.menu'); await sleep(300);
    await a.page.locator('.sheet.menu .mitem', { hasText: 'Undo' }).first().click(); await waitFor(a.page, '.dialog'); await sleep(200);
    await a.page.locator('.dialog button.primary').click();
    for (let i = 0; i < 50 && !/^Undid: /.test((await look(a.page)).toast || ''); i++) await sleep(100);
    let s = await look(a.page);
    check('menu Undo: the "Undid: …" toast shows once the menu has closed', /^Undid: /.test(s.toast || '') && s.menu === 0, J(s));
    await a.page.locator('.toast button.link', { hasText: 'Redo' }).click();
    let redone = null; for (let i = 0; i < 12 && !redone; i++) { await sleep(100); const t = (await look(a.page)).toast; if (/^Redone: /.test(t || '')) redone = t; }
    await sleep(600); s = await look(a.page);
    check('toast Redo: "Redone: …" is shown and still there 600 ms later', !!redone && /^Redone: /.test(s.toast || ''), J({ redone, later: s.toast }));
    check('toast: no page errors', a.errors.length === 0, a.errors.join(' ; '));
    await a.ctx.close();
  },

  async restored() {
    // Accounts, then Quick add (a tap: its own history entry), then the page is loaded again on that entry.
    const a = await boot({}); await sleep(7000);
    await a.page.click('a[href="#/accounts"]'); await sleep(500); await a.page.click('.fab'); await waitFor(a.page, '.sheet.addsheet'); await sleep(400);
    const open = await look(a.page);
    await a.page.reload(); await waitFor(a.page, '.bbar', 20000); await sleep(1500);
    const s = await look(a.page);
    check('reloaded with a sheet open: was on the sheet\'s entry; now on the screen\'s own entry, nothing open', /"modal":true/.test(open.state) && s.hash === '#/accounts' && /"sub":true,"depth":1/.test(s.state) && s.quickAdd === 0, J({ before: open.state, after: s.state, hash: s.hash }));
    const r1 = await hookBack(a.page); const b1 = await look(a.page);
    check('first Back after that: one screen back (Budget), not a Back that goes nowhere', r1 === 'true' && b1.hash === '#/budget' && /"depth":0/.test(b1.state) && !b1.toast, J(b1));
    const r2 = await hookBack(a.page); const b2 = await look(a.page);
    check('second Back: the exit prompt', r2 === 'true' && /Press back again to exit/.test(b2.toast || ''), J(b2));
    check('third Back inside the window: leave', await hookBack(a.page) === 'false');
    check('restored: no page errors', a.errors.length === 0, a.errors.join(' ; '));
    await a.ctx.close();
  },

  async pill() {
    // Two purchases confirmed from their notifications: logged at start, listed in "While you were away".
    // Undo on a row changes Groceries: no balance pill over the dialog (it has its own "Groceries now" line).
    const caps = [1, 2].map(n => ({ ...CAP, id: 'q' + n, amount: 1100 + n * 100, merchant: 'DEMO SHOP ' + n, confirm: 'cat-groceries' }));
    const a = await boot({ before: page => ev(page, l => localStorage.setItem('__t_caps', JSON.stringify(l)), caps) });
    const up = await waitFor(a.page, '.sheet.away', 15000); await sleep(500);
    const now0 = await ev(a.page, () => document.querySelector('.awaynow')?.innerText || '');
    await a.page.locator('.sheet.away .awayacts button', { hasText: 'Undo' }).first().click(); await waitFor(a.page, '.dialog', 4000); await sleep(200);
    await a.page.locator('.dialog button.primary').click();
    let pills = 0, now1 = now0; for (let i = 0; i < 25; i++) { await sleep(100); pills += await ev(a.page, () => document.querySelectorAll('.pillstack').length); now1 = await ev(a.page, () => document.querySelector('.awaynow')?.innerText || ''); }
    check('"While you were away": after Undo on a row the dialog\'s own "now" line changes and no balance pill is drawn over it', up && pills === 0 && now1 !== now0 && /Groceries now/.test(now1), J({ up, pills, now0, now1 }));
    await a.page.locator('.sheet.away button.primary', { hasText: 'OK' }).click(); await sleep(500);
    check('pill: no page errors', a.errors.length === 0, a.errors.join(' ; '));
    await a.ctx.close();
  },

  async focus() {
    const a = await boot({}); await sleep(7000);
    const at = (sel = null) => ev(a.page, sel => { const e = document.activeElement; const top = sel ? document.querySelector(sel) : [...document.querySelectorAll('.scrim')].pop(); return { el: e ? e.tagName + '.' + String(e.className).split(' ').slice(0, 2).join('.') : null, inTop: !!top && top.contains(e), pageInert: !!document.querySelector('#app > div[inert]'), barInert: !!document.querySelector('.bbar[inert]'), fabInert: !document.querySelector('.fab') || !!document.querySelector('.fab[inert]') }; }, sel);
    const tabs = async (n, sel) => { let out = 0; for (let i = 0; i < n; i++) { await a.page.keyboard.press(i % 5 === 4 ? 'Shift+Tab' : 'Tab'); if (!(await at(sel)).inTop) out++; } return out; };
    // The menu (an App sheet).
    await a.page.focus('.bbar'); await a.page.keyboard.press('Enter'); await waitFor(a.page, '.sheet.menu'); await sleep(350);
    let f = await at();
    check('menu: focus moved in; page, bottom bar and + inert', f.inTop && f.pageInert && f.barInert && f.fabInert, J(f));
    check('menu: 25 Tabs and Shift+Tabs never leave it', await tabs(25) === 0);
    await a.page.locator('.sheet.menu button.ghost', { hasText: 'Close' }).click(); await sleep(600); f = await at();
    check('menu closed: nothing inert, focus back on the bottom bar', !f.pageInert && !f.barInert && f.el === 'BUTTON.bbar', J(f));
    // A sheet drawn by a screen through a portal (the net-worth sheet on Accounts): never had any of this.
    await a.page.click('a[href="#/accounts"]'); await sleep(600);
    const opener = a.page.locator('button[aria-label^="Net worth"]').first();
    if (await opener.count()) {
      await opener.focus(); const was = (await at()).el; await a.page.keyboard.press('Enter'); await sleep(500); f = await at();
      const up = await a.page.locator('.sheet[aria-label="Accounts in net worth"]').count();
      check('net-worth sheet: opens; focus moved in; page, bottom bar and + inert', up === 1 && f.inTop && f.pageInert && f.barInert && f.fabInert, J({ up, ...f }));
      check('net-worth sheet: 15 Tabs never leave it', await tabs(15) === 0);
      await a.page.locator('.sheet[aria-label="Accounts in net worth"] button.ghost').click(); await sleep(500); f = await at();
      check('net-worth sheet closed: nothing inert, focus back on what opened it', !f.pageInert && f.el === was, J({ was, ...f }));
    } else check('net-worth sheet: its opener is on Accounts', false, 'not found');
    // Quick add with the account picker over it, then a question (ask()) over a sheet.
    await a.page.focus('.fab'); await a.page.keyboard.press('Enter'); await waitFor(a.page, '.sheet.addsheet'); await sleep(400); f = await at();
    check('Quick add: focus in the sheet, page inert', f.inTop && f.pageInert && f.barInert, J(f));
    await a.page.locator('.sheet.addsheet button', { hasText: /^7$/ }).first().click();   // something typed: closing will ask
    await a.page.focus('.sheet.addsheet .pickbtn'); await a.page.keyboard.press('Enter'); await waitFor(a.page, '.sheet.picksheet'); await sleep(400); f = await at();
    check('picker over Quick add: focus in the picker; 12 Tabs stay in it (not in Quick add under it)', f.inTop && await tabs(12) === 0, J(f));
    await a.page.locator('.sheet.picksheet button.ghost').click(); await sleep(500); f = await at();
    check('picker closed: focus back on its button in Quick add, page still inert', f.el === 'BUTTON.pickbtn' && f.pageInert, J(f));
    await hookBack(a.page);
    await waitFor(a.page, '.dialog', 4000); await sleep(300); f = await at('.dialog');
    check('Discard? over Quick add: focus on one of its buttons; 8 Tabs stay in the question', f.inTop && f.el.startsWith('BUTTON') && await tabs(8, '.dialog') === 0, J(f));
    await a.page.locator('.dialog button.primary').click(); await sleep(900); f = await at();
    check('all closed: nothing inert, nothing left open', !f.pageInert && !f.barInert && (await look(a.page)).sheets === 0 && !(await look(a.page)).modalOpen, J(f));
    check('focus: no page errors', a.errors.length === 0, a.errors.join(' ; '));
    await a.ctx.close();
  },
};

try {
  for (const [name, run] of Object.entries(cases)) { if (only.length && !only.includes(name)) continue; console.log('--- ' + name); try { await run(); } catch (e) { check(name + ': ran to the end', false, String(e.message).split('\n')[0]); for (const c of browser.contexts()) await c.close().catch(() => {}); } }
} finally { await browser.close(); srv.close(); }
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
