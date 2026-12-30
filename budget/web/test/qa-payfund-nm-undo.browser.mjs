// QA: one tap on a Needs-view "+" that writes two months (a bill this month and one next month in one category):
// how many History entries, and what the toast's Undo takes back. Same for the list's Fund and for both builds.
//   PLAYWRIGHT=<playwright-core> node --no-warnings test/qa-payfund-nm-undo.browser.mjs <dist> [<dist 1.75.14>]
import { createRequire } from 'node:module';
process.env.QA_LIB = '1';
const U = await import('./qa-payfund-ui.browser.mjs');
const { B, mname } = await import('./qa-payfund-oracle.mjs');
const { SCENES } = await import('./qa-payfund-nm-scenes.mjs');
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT || 'playwright');
const browser = await chromium.launch();
const nice = (s, st) => Object.entries(st).sort().map(([k, c]) => { const [id, mm] = k.split('|'); return `${s.d.categories.find(c2 => c2.id === id)?.name.slice(0, 16) || id} ${mname(mm)} ${B.fmt(c)}`; }).join('; ');
for (const dir of process.argv.slice(2)) for (const key of ['v1both', 'v6sept']) {
  const s = SCENES[key], { srv, url } = await U.serve(dir);
  const ctx = await browser.newContext({ viewport: { width: 393, height: 852 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
  await ctx.addInitScript(U.CLOCK(s.t)); await ctx.addInitScript(U.STUB(s.m));
  const page = await ctx.newPage();
  await page.goto(url + '/#/budget'); await page.waitForSelector('.bbar');
  const fresh = async () => { await U.putRows(page, U.toRows(s.d, s.m)); await page.evaluate(() => localStorage.setItem('budget.catSort', 'needs')); await page.goto(url + '/#/accounts'); await page.goto(url + '/#/budget'); await page.reload(); await page.waitForSelector('.stiles'); await U.sleep(500); for (const x of await page.$$('.toast .tclose')) await x.click().catch(() => {}); };
  console.log(`===== ${dir.split('/').pop()} · ${key}`);
  for (const how of ['Needs row +', 'list row Fund']) {
    await fresh();
    const before = await U.stored(page), b0 = (await U.batches(page)).length, rta0 = (await U.T(page, '.rtabtn'))[0];
    if (how === 'list row Fund') { await (await page.$('.stile.t-pay')).click(); await U.sleep(300); }
    const btn = await page.$(how === 'Needs row +' ? 'button.needfund' : '.card.paylist ~ .card button, .payrow button, button.fundone');
    const label = btn ? (await btn.innerText()).trim() : null;
    if (!btn) { console.log(`  ${how}: no button found`); continue; }
    await btn.click(); await U.sleep(900);
    const after = await U.stored(page), bs = (await U.batches(page)).slice(b0), toast = (await U.T(page, '.toast .tmsg')).join(' | ');
    console.log(`  ${how} "${label}"\n     before: ${nice(s, before)} · ${rta0}\n     after:  ${nice(s, after)} · ${(await U.T(page, '.rtabtn'))[0]}\n     toast:  ${toast}\n     History entries made by the one tap: ${bs.length}: ${bs.map(x => `"${x.label}" (${x.n} rows)`).join(' , ')}`);
    const undo = await page.$('.toast button.link');
    if (undo) { await undo.click(); await U.sleep(500); const y = await page.$('.dialog button.primary'); if (y) { console.log('     Undo asks: ' + (await U.T(page, '.dialog')).join(' ').slice(0, 200)); await y.click(); await U.sleep(700); } }
    const end = await U.stored(page);
    console.log(`     after the toast's Undo: ${nice(s, end)} · ${(await U.T(page, '.rtabtn'))[0]} · ${JSON.stringify(end) === JSON.stringify(before) ? 'ALL taken back' : 'NOT all taken back'}`);
    console.log(`     screen then: tile "${(await U.T(page, '.stile.t-pay'))[0]}" toast "${(await U.T(page, '.toast .tmsg')).join(' | ')}"`);
  }
  await ctx.close(); srv.close();
}
await browser.close();
