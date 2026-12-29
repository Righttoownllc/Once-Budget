// QA helper (not part of `node --test`: needs a built dist and Playwright's Chromium): the payfund-fix screens in a
// real layout engine. Accounts (Payments to fund, Ready to pay), the Fund sheet, an account page and Help at 426
// and 864 CSS px, light and dark; layout facts are measured (overlap, overflow, clipping, reachability) and a
// screenshot of each is written.
//   node test/qa-payfund-scen.mjs <scen-dir>;  npx vite build --outDir <dist>
//   PLAYWRIGHT=/path/to/node_modules/playwright-core node test/qa-payfund-screens.browser.mjs <dist> <scen-dir> <shots-dir> [fontPx] [textZoom]
// fontPx sets the root font size. The app's sizes are in px, so that alone changes nothing here; textZoom (say 2)
// stands in for the Android WebView's text zoom (the system font scale): every font-size of the stylesheets and
// of inline styles is multiplied, lengths are not. It is an imitation: the real thing is a WebView on a device.
// Exit code 0 = every check passes. Fictional data only.
import http from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT || 'playwright');
const dir = resolve(process.argv[2] || 'dist'), scenDir = resolve(process.argv[3]), shots = resolve(process.argv[4]);
const fontPx = +(process.argv[5] || 16);   // the root font size (a browser's "large text" setting)
const textZoom = +(process.argv[6] || 1);
const ZOOM = `(z => {
  const px = v => v.replace(/(-?[\\d.]+)px/g, (_, n) => (n * z) + 'px');
  const rules = list => { for (const r of list) { if (r.cssRules) rules(r.cssRules); if (r.style && r.style.fontSize && /px/.test(r.style.fontSize)) r.style.fontSize = px(r.style.fontSize); } };
  for (const sh of document.styleSheets) { try { rules(sh.cssRules); } catch (e) {} }
  const one = e => { if (e.nodeType !== 1 || e.__z === e.style.fontSize) return; if (/px/.test(e.style.fontSize)) { e.style.fontSize = px(e.style.fontSize); e.__z = e.style.fontSize; } };
  const tree = e => { if (e.nodeType !== 1) return; one(e); for (const c of e.querySelectorAll('[style]')) one(c); };
  tree(document.documentElement);
  new MutationObserver(ms => { for (const m of ms) { if (m.type === 'attributes') one(m.target); else for (const n of m.addedNodes) tree(n); } }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['style'] });
  document.documentElement.style.fontSize = (16 * z) + 'px';
})(${textZoom})`;
await mkdir(shots, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.woff2': 'font/woff2' };
const srv = http.createServer(async (req, rsp) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname); if (p === '/') p = '/index.html';
  try { const b = await readFile(join(dir, normalize(p))); rsp.writeHead(200, { 'content-type': TYPES[extname(p)] || 'application/octet-stream', 'cache-control': 'no-store' }); rsp.end(b); } catch { rsp.writeHead(404); rsp.end(); }
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${srv.address().port}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
// The Android shell's bridge, offline mode (as test/shell-fixes.browser.mjs stubs it).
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
  if (!localStorage.getItem('__t_init')) { localStorage.setItem('__t_init', '1'); localStorage.setItem('budget.onboarded', '1'); }
})();`;
const putRows = (page, rows) => page.evaluate(rows => new Promise((res, rej) => {
  const r = indexedDB.open('budget');
  r.onerror = () => rej(new Error('open'));
  r.onsuccess = () => { const d = r.result, names = Object.keys(rows); const t = d.transaction(names, 'readwrite'); for (const n of names) for (const row of rows[n]) t.objectStore(n).put(row); t.oncomplete = () => { d.close(); res(true); }; t.onerror = () => rej(new Error('write')); };
}), rows);
let failed = 0, passed = 0;
const check = (name, ok, detail = '') => { ok ? passed++ : failed++; if (!ok) console.log('FAIL ' + name + (detail ? '  -- ' + detail : '')); };

// Layout facts of what is on screen now, measured in the page.
const measure = page => page.evaluate(() => {
  const out = { problems: [], facts: {} };
  const R = e => e.getBoundingClientRect();
  const vis = e => !!e && e.getClientRects().length > 0;
  const overlap = (a, b) => { const x = R(a), y = R(b); return x.left < y.right - 0.5 && y.left < x.right - 0.5 && x.top < y.bottom - 0.5 && y.top < x.bottom - 0.5; };
  const doc = document.documentElement;
  if (doc.scrollWidth > doc.clientWidth + 1) out.problems.push(`page scrolls sideways: ${doc.scrollWidth} > ${doc.clientWidth}`);
  for (const sel of ['.card.ptf', '.card.rtpcard', '.sheet', '.readysrc']) for (const box of document.querySelectorAll(sel)) {
    if (!vis(box)) continue;
    const b = R(box);
    for (const e of box.querySelectorAll('*')) {
      if (!vis(e)) continue;
      const r = R(e);
      if (r.width && (r.left < b.left - 1 || r.right > b.right + 1)) out.problems.push(`${sel}: <${e.localName} class="${e.className}"> sticks out sideways (${Math.round(r.left)}..${Math.round(r.right)} of ${Math.round(b.left)}..${Math.round(b.right)}): "${(e.innerText || '').slice(0, 40)}"`);
      const cs = getComputedStyle(e);
      if ((cs.overflowX === 'hidden' || cs.textOverflow === 'ellipsis') && e.scrollWidth > e.clientWidth + 1 && e.innerText) out.problems.push(`${sel}: <${e.localName} class="${e.className}"> is clipped: "${e.innerText.slice(0, 40)}"`);
    }
  }
  const ptf = document.querySelector('.card.ptf');
  if (ptf && vis(ptf)) {
    const t = ptf.querySelector('.ptft'), tot = ptf.querySelector('.ptftot');
    if (overlap(t, tot)) out.problems.push('head: the figures collide with the title');
    out.facts.headWrapped = R(tot).top > R(t).bottom - 2;
    out.facts.head = tot.innerText.replace(/\s+/g, ' ');
    out.facts.totLines = Math.round(R(tot).height / parseFloat(getComputedStyle(tot).lineHeight || 20));
    for (const line of ptf.querySelectorAll('.ptfline')) {
      const col = line.querySelector('.col'), btn = line.querySelector('button.fundbtn');
      if (btn) {
        if (overlap(col, btn)) out.problems.push('row: the Fund button overlaps the text: ' + col.innerText.slice(0, 30));
        const r = R(btn); if (r.height < 43.5 || r.width < 43.5) out.problems.push(`row: Fund button smaller than 44px (${Math.round(r.width)}x${Math.round(r.height)})`);
        if (btn.scrollWidth > btn.clientWidth + 1) out.problems.push('row: Fund button label clipped');
      }
      const s = line.querySelector('.ptffirst');
      if (s) { (out.facts.sentences ||= []).push(s.innerText.replace(/\s+/g, ' ')); if (R(s).right > R(line).right + 1) out.problems.push('row: the sentence runs out of the row'); }
    }
    const fa = ptf.querySelector('button.fundall'); if (fa && fa.scrollWidth > fa.clientWidth + 1) out.problems.push('Fund all label clipped');
  }
  const rb = document.querySelector('.rtpback'); if (rb && vis(rb)) out.facts.rtpback = rb.innerText.replace(/\s+/g, ' ');
  out.facts.neutral = [...document.querySelectorAll('.readysrc .amtrow')].filter(vis).map(e => e.innerText.replace(/\s+/g, ' '));
  // Rows of "where it comes from": label and amount side by side without overlap.
  for (const row of document.querySelectorAll('.readysrc .amtrow')) { if (!vis(row)) continue; const [a, b] = row.children; if (a && b && overlap(a, b)) out.problems.push('where-it-comes-from: label and amount overlap: ' + row.innerText); }
  return out;
});
/** Every button of the open sheet can be brought into view (the sheet scrolls) and is not under another element. */
const reachable = (page, sel) => page.evaluate(async sel => {
  const bad = [];
  const sheet = [...document.querySelectorAll(sel)].pop();
  if (!sheet) return ['no ' + sel];
  for (const b of sheet.querySelectorAll('button')) {
    if (!b.getClientRects().length) continue;
    b.scrollIntoView({ block: 'center' }); await new Promise(r => setTimeout(r, 30));
    const r = b.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
    if (y < 0 || y > innerHeight || x < 0 || x > innerWidth) { bad.push(`"${b.innerText.slice(0, 30)}" can't be scrolled into view (${Math.round(x)},${Math.round(y)})`); continue; }
    const top = document.elementFromPoint(x, y);
    if (!(top === b || b.contains(top) || top?.contains(b))) bad.push(`"${b.innerText.slice(0, 30)}" is under <${top?.localName} class="${top?.className}">`);
  }
  return bad;
}, sel);

const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
const SCEN = (process.env.SCEN || 'end,long,part,order,out,eight,words,wordslong,out2').split(',');
const facts = {};
for (const scen of SCEN) for (const width of (process.env.WIDTHS || '426,864').split(',').map(Number)) for (const scheme of (process.env.SCHEMES || 'light,dark').split(',')) {
  const tag = `${scen}-${width}-${scheme}${fontPx !== 16 ? '-f' + fontPx : ''}${textZoom !== 1 ? '-z' + textZoom : ''}`;
  const rows = JSON.parse(readFileSync(join(scenDir, `scen-${scen}.json`), 'utf8'));
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: scheme, reducedMotion: 'reduce', serviceWorkers: 'block' });
  await ctx.addInitScript(STUB);
  if (fontPx !== 16) await ctx.addInitScript(`document.addEventListener('DOMContentLoaded', () => { document.documentElement.style.fontSize = '${fontPx}px'; });`);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e.message).slice(0, 200)));
  try {
    await page.goto(url + '/#/budget');
    await page.waitForSelector('.bbar', { timeout: 20000 });
    await putRows(page, rows);
    await page.goto(url + '/#/accounts'); await page.reload();
    await page.waitForSelector('.card.ptf', { timeout: 20000 });
    if (textZoom !== 1) { await page.evaluate(ZOOM); facts[tag] = {}; }
    await sleep(700);
    if (textZoom !== 1) check(`${tag}: text zoom took (a .head paragraph is ${(12 * textZoom).toFixed(1)}px)`, await page.evaluate(() => { const e = document.querySelector('.card.ptf .head, .head'); return e ? parseFloat(getComputedStyle(e).fontSize) : 0; }).then(v => Math.abs(v - 12 * textZoom) < 0.05));
    const theme = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
    check(`${tag}: theme is ${scheme}`, theme === scheme, theme);
    // Accounts.
    let m = await measure(page);
    facts[tag] = m.facts;
    check(`${tag}: Accounts layout`, m.problems.length === 0, m.problems.slice(0, 4).join(' | '));
    await (await page.$('.card.ptf')).screenshot({ path: join(shots, `${tag}-1-payments-to-fund.png`) });
    // Ready to pay: open every card's "where it comes from".
    const rtp = await page.$('.card.rtpcard');
    if (rtp) {
      for (const b of await page.$$('.card.rtpcard .rtprow button.linkish')) if ((await b.getAttribute('aria-expanded')) !== 'true') { await b.click(); await sleep(120); break; }
      m = await measure(page);
      facts[tag].neutral = m.facts.neutral; facts[tag].rtpback = m.facts.rtpback;
      check(`${tag}: Ready to pay layout (opened)`, m.problems.length === 0, m.problems.slice(0, 4).join(' | '));
      await (await page.$('.card.rtpcard')).screenshot({ path: join(shots, `${tag}-2-ready-to-pay.png`) });
    }
    await page.screenshot({ path: join(shots, `${tag}-0-accounts.png`), fullPage: true });
    // The Fund sheet of the row with the largest amount, then Fund all.
    const btns = await page.$$('.card.ptf button.fundbtn');
    let big = null, bigV = -1;
    for (const b of btns) { const v = parseFloat((await b.innerText()).replace(/[^0-9.]/g, '')); if (v > bigV) { bigV = v; big = b; } }
    if (big) {
      await big.scrollIntoViewIfNeeded(); await big.click();
      await page.waitForSelector('.sheet .fundnote', { timeout: 8000 });
      await sleep(350);
      m = await measure(page);
      const r = await reachable(page, '.sheet');
      facts[tag].fundnote = await page.evaluate(() => document.querySelector('.sheet .fundnote')?.innerText.replace(/\s+/g, ' '));
      check(`${tag}: Fund sheet layout`, m.problems.filter(p => p.startsWith('.sheet')).length === 0, m.problems.filter(p => p.startsWith('.sheet')).slice(0, 3).join(' | '));
      check(`${tag}: Fund sheet buttons reachable`, r.length === 0, r.slice(0, 3).join(' | '));
      await page.evaluate(() => document.querySelector('.sheet .fundnote')?.scrollIntoView({ block: 'center' })); await sleep(80);
      await page.screenshot({ path: join(shots, `${tag}-3-fund-sheet.png`) });
      await page.keyboard.press('Escape'); await sleep(300);
      if (await page.$('.sheet')) { const c = await page.$('.sheet button.ghost'); if (c) await c.click(); await sleep(300); }
    }
    const fa = await page.$('.card.ptf button.fundall');
    if (fa) {
      await fa.scrollIntoViewIfNeeded(); await fa.click();
      await page.waitForSelector('.sheet .fundnote', { timeout: 8000 }); await sleep(350);
      m = await measure(page);
      const r = await reachable(page, '.sheet');
      facts[tag].fundAllNote = await page.evaluate(() => document.querySelector('.sheet .fundnote')?.innerText.replace(/\s+/g, ' '));
      // The note itself: inside the sheet, not clipped, and it can be brought wholly into view (or the sheet scrolls to it).
      const nb = await page.evaluate(() => { const n = document.querySelector('.sheet .fundnote'), s = n.closest('.sheet'), a = n.getBoundingClientRect(), b = s.getBoundingClientRect(), bad = []; if (a.left < b.left - 1 || a.right > b.right + 1) bad.push('the note sticks out of the sheet sideways'); if (n.scrollWidth > n.clientWidth + 1 || n.scrollHeight > n.clientHeight + 1) bad.push('the note is clipped'); n.scrollIntoView({ block: 'nearest' }); const c = n.getBoundingClientRect(); if (c.top < -1 || (c.bottom > innerHeight + 1 && c.height < innerHeight)) bad.push(`the note can't be brought into view (${Math.round(c.top)}..${Math.round(c.bottom)} of ${innerHeight})`); return { bad, lines: Math.round(a.height / parseFloat(getComputedStyle(n).lineHeight || 20)), sheetH: Math.round(b.height), vh: innerHeight }; });
      facts[tag].fundAllNoteLines = nb.lines; facts[tag].fundAllSheetHeight = `${nb.sheetH} of ${nb.vh}`;
      check(`${tag}: Fund all sheet layout`, m.problems.filter(p => p.startsWith('.sheet')).length === 0 && nb.bad.length === 0, [...m.problems.filter(p => p.startsWith('.sheet')), ...nb.bad].slice(0, 3).join(' | '));
      check(`${tag}: Fund all sheet buttons reachable`, r.length === 0, r.slice(0, 3).join(' | '));
      await page.evaluate(() => document.querySelector('.sheet .fundnote')?.scrollIntoView({ block: 'center' })); await sleep(80);
      await page.screenshot({ path: join(shots, `${tag}-4-fund-all-sheet.png`) });
      await page.keyboard.press('Escape'); await sleep(300);
      if (await page.$('.sheet')) { const c = await page.$('.sheet button.ghost'); if (c) await c.click(); await sleep(300); }
    }
    // Help: Payments to fund, Ready to pay.
    for (const [sel, name] of [['.card.ptf .ptft .infobtn', '5-help-payfund'], ['.card.rtpcard .rtphead .infobtn', '6-help-readytopay']]) {
      const i = await page.$(sel); if (!i) continue;
      await i.scrollIntoViewIfNeeded(); await i.click();
      await page.waitForSelector('.sheet.infosheet', { timeout: 8000 }); await sleep(300);
      m = await measure(page);
      const r = await reachable(page, '.sheet.infosheet');
      const scrolls = await page.evaluate(() => { const b = document.querySelector('.sheet.infosheet .infobody'); const s = document.querySelector('.sheet.infosheet'); return { body: [b.scrollHeight, b.clientHeight, getComputedStyle(b).overflowY], sheet: [s.scrollHeight, s.clientHeight, getComputedStyle(s).overflowY], bottom: Math.round(s.getBoundingClientRect().bottom), vh: innerHeight }; });
      check(`${tag}: ${name} layout`, m.problems.filter(p => p.startsWith('.sheet')).length === 0, m.problems.slice(0, 3).join(' | '));
      check(`${tag}: ${name} buttons reachable`, r.length === 0, r.slice(0, 3).join(' | '));
      check(`${tag}: ${name} all text can be read (fits or scrolls)`, (scrolls.body[0] <= scrolls.body[1] + 1 || /auto|scroll/.test(scrolls.body[2])) && (scrolls.sheet[0] <= scrolls.sheet[1] + 1 || /auto|scroll/.test(scrolls.sheet[2])), JSON.stringify(scrolls));
      await page.screenshot({ path: join(shots, `${tag}-${name}.png`) });
      await page.keyboard.press('Escape'); await sleep(300);
      if (await page.$('.sheet.infosheet')) { await (await page.$('.sheet.infosheet button.primary')).click(); await sleep(300); }
    }
    // The account page of each card (the first three): the "not covered by the budget" paragraph, with the line
    // "$X isn't set aside because money for card payments was taken back ..." where the card carries a share.
    facts[tag].acctPages = [];
    for (const acct of rows.accounts.filter(a => a.type === 'credit').slice(0, 3)) {
      await page.goto(url + '/#/accounts/' + acct.id); await sleep(900);
      m = await measure(page);
      const para = await page.evaluate(() => {
        const R = e => e.getBoundingClientRect(), bad = [];
        const head = [...document.querySelectorAll('.card .head')].find(e => /not covered by the budget/.test(e.innerText));
        if (!head) return { text: null, bad };
        const card = head.closest('.card'), c = R(card), h = R(head);
        if (c.left < -1 || c.right > document.documentElement.clientWidth + 1) bad.push(`the card is wider than the page (${Math.round(c.left)}..${Math.round(c.right)})`);
        if (h.left < c.left - 1 || h.right > c.right + 1 || h.bottom > c.bottom + 1) bad.push(`the paragraph runs out of its card (${Math.round(h.left)}..${Math.round(h.right)} of ${Math.round(c.left)}..${Math.round(c.right)})`);
        if (head.scrollWidth > head.clientWidth + 1 || head.scrollHeight > head.clientHeight + 1) bad.push('the paragraph is clipped');
        for (const e of head.querySelectorAll('*')) { const r = R(e); if (r.width && (r.left < h.left - 1 || r.right > h.right + 1)) bad.push(`<${e.localName} class="${e.className}"> sticks out of the paragraph: "${e.innerText.slice(0, 30)}"`); }
        // Every line box of the paragraph inside the card (a long unbroken word or amount would stick out).
        const rg = document.createRange(); rg.selectNodeContents(head);
        for (const r of rg.getClientRects()) if (r.width && (r.left < c.left - 1 || r.right > c.right + 1)) { bad.push(`a line of the paragraph runs out of the card (${Math.round(r.left)}..${Math.round(r.right)})`); break; }
        const fs = parseFloat(getComputedStyle(head).fontSize);
        if (fs < 11) bad.push(`paragraph font ${fs}px`);
        return { text: head.innerText.replace(/\s+/g, ' ').slice(0, 700), bad, lines: Math.round(h.height / parseFloat(getComputedStyle(head).lineHeight || 20)) };
      });
      if (para.text) facts[tag].acctPages.push(`${acct.name} (${para.lines} lines): ${para.text}`);
      check(`${tag}: account page layout (${acct.name})`, m.problems.length === 0 && para.bad.length === 0, [...m.problems, ...para.bad].slice(0, 4).join(' | '));
      if (para.text && /isn't set aside because/.test(para.text)) {
        check(`${tag}: ${acct.name}'s page never claims the taken-back money as this card's`, !/set aside for this card|taken back from this card/.test(para.text), para.text);
        await page.evaluate(() => [...document.querySelectorAll('.card .head')].find(e => /not covered by the budget/.test(e.innerText))?.scrollIntoView({ block: 'center' })); await sleep(80);
        await page.screenshot({ path: join(shots, `${tag}-7-account-page-${acct.id}.png`) });
      }
    }
    check(`${tag}: no page errors`, errors.length === 0, errors.join(' | '));
  } catch (e) { check(`${tag}: ran`, false, String(e.message).split('\n')[0]); try { await page.screenshot({ path: join(shots, `${tag}-ERROR.png`) }); } catch {} }
  await ctx.close();
}
await browser.close(); srv.close();
for (const [k, f] of Object.entries(facts)) console.log(k + ': ' + JSON.stringify(f));
console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
