// QA (independent tester, payday-cover): the cash-cover flow and Before payday on the same overspending, in both orders,
// in the built app (Chromium). Not part of `node --test`.
//   PLAYWRIGHT=<playwright-core> node --no-warnings test/qa-cover-flow.browser.mjs <dist> [scene=A_owner]
import { createRequire } from 'node:module';
process.env.QA_LIB = '1';
const U = await import('./qa-payfund-ui.browser.mjs');
const { B, mname } = await import('./qa-payfund-oracle.mjs');
const { SCENES } = await import('./qa-cover-scenes.browser.mjs');
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT || 'playwright');
const dir = process.argv[2], keys = (process.argv[3] || 'A_owner').split(',');
const browser = await chromium.launch(), { srv, url } = await U.serve(dir);
for (const key of keys) {
  const s = SCENES[key], { d, t, m } = s;
  const ctx = await browser.newContext({ viewport: { width: 393, height: 852 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
  await ctx.addInitScript(U.CLOCK(t)); await ctx.addInitScript(U.STUB(m));
  const page = await ctx.newPage(); const errors = []; page.on('pageerror', e => errors.push(String(e.message).slice(0, 160)));
  await page.goto(url + '/#/budget'); await page.waitForSelector('.bbar');
  const fresh = async () => { await U.putRows(page, U.toRows(d, m)); await page.evaluate(() => localStorage.setItem('budget.catSort', 'groups')); await page.goto(url + '/#/accounts'); await page.goto(url + '/#/budget'); await page.reload(); await page.waitForSelector('.stiles'); await U.sleep(450); for (const x of await page.$$('.toast .tclose')) await x.click().catch(() => {}); };
  const tiles = async () => (await U.T(page, '.stile')).join(' ‖ ');
  const nice = st => Object.entries(st).sort().map(([k, c]) => { const [id, mm] = k.split('|'); return `${d.categories.find(c2 => c2.id === id)?.name || id} ${mname(mm).slice(0, 3)} ${B.fmt(c)}`; }).join('; ');
  const payRow = async () => { await (await page.$('.stile.t-pay')).click(); await U.sleep(300); const r = (await U.T(page, '.card.paylist .frow2, .card.fempty')).join(' | ').slice(0, 500); await (await page.$('.stile.t-pay')).click(); await U.sleep(200); return r; };
  const coverCash = async () => { await (await page.$('.stile.t-cash')).click(); await U.sleep(300);
    const btns = await page.$$('main button'); let hit = null; for (const b of btns) { const tx = (await b.innerText().catch(() => '')).replace(/\s+/g, ' ').trim(); if (/^Cover( all)? ?\$|^Cover all cash|^Cover \$/.test(tx)) { hit = b; console.log('      tapping "' + tx + '"'); break; } }
    if (!hit) { console.log('      no Cover button; buttons: ' + (await U.T(page, 'main button')).join(' / ').slice(0, 300)); return; }
    await hit.click(); await U.sleep(500);
    console.log('      sheet: ' + (await U.T(page, '.coversheet, .sheet')).join(' ').slice(0, 600));
    if (process.env.DUMP) console.log('      DOM: ' + await page.evaluate(() => [...document.querySelectorAll('.scrim *')].filter(n => /BUTTON|LABEL|INPUT/.test(n.tagName) || n.getAttribute('role') || n.onclick).map(n => `<${n.tagName.toLowerCase()}.${n.className} role=${n.getAttribute('role')} dis=${n.disabled}> ${n.innerText?.replace(/\s+/g, ' ').slice(0, 50)}`).join(' ## ')));
    for (let step = 0; step < 3; step++) { const h = await page.evaluateHandle(() => { const scr = [...document.querySelectorAll('.scrim')].pop(); if (!scr) return null; const bs = [...scr.querySelectorAll('button')].filter(b => !b.disabled); return bs.find(b => /^Cover \$/.test(b.innerText.trim())) || bs.find(b => /Ready to assign/.test(b.innerText)) || null; }); const el = h.asElement(); if (!el) break; console.log('      -> "' + (await el.innerText()).replace(/\s+/g, ' ') + '"'); await el.click(); await U.sleep(700); if (!(await page.$('.scrim'))) break; }
    if (await page.$('.scrim')) { console.log('      (a sheet is still open; closing it)'); await page.keyboard.press('Escape'); await U.sleep(300); if (await page.$('.scrim')) { const c = await page.evaluateHandle(() => [...document.querySelectorAll('.scrim button')].find(b => /Cancel/.test(b.innerText)) || null); await c.asElement()?.click(); await U.sleep(300); } }
    await U.sleep(600); console.log('      toast: ' + (await U.T(page, '.toast .tmsg')).join(' | ').slice(0, 300)); for (const x of await page.$$('.toast .tclose')) await x.click().catch(() => {}); if (await page.$('.stile.t-cash[aria-pressed="true"]')) { await (await page.$('.stile.t-cash')).click(); await U.sleep(200); } };
  console.log(`\n================ ${key}: ${s.title}`);
  await fresh(); const st0 = await U.stored(page);
  console.log('   A. cash-cover flow FIRST\n      tiles: ' + await tiles() + '\n      Before payday row: ' + await payRow());
  await coverCash();
  console.log('      stored now: ' + nice(await U.stored(page)) + '\n      tiles: ' + await tiles() + '\n      Before payday row: ' + await payRow());
  await fresh();
  console.log('   B. Before payday FIRST\n      tiles: ' + await tiles());
  await (await page.$('.stile.t-pay')).click(); await U.sleep(300); await (await page.$('button.fundall')).click(); await U.sleep(900);
  console.log('      toast: ' + (await U.T(page, '.toast .tmsg')).join(' | ').slice(0, 300) + '\n      stored now: ' + nice(await U.stored(page)) + '\n      tiles: ' + await tiles());
  for (const x of await page.$$('.toast .tclose')) await x.click().catch(() => {});
  if (/Cash to cover \$/.test(await tiles())) { await (await page.$('.stile.t-pay')).click(); await U.sleep(200); await coverCash(); console.log('      stored now: ' + nice(await U.stored(page)) + '\n      tiles: ' + await tiles() + '\n      Before payday: ' + await payRow()); }
  if (errors.length) console.log('   PAGE ERRORS ' + errors.join(' | ')); void st0;
  await ctx.close();
}
srv.close(); await browser.close();
