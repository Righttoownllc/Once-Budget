// QA (independent tester): every sentence of the payday-funding screens for the owner's report and ten varied
// month-crossing budgets (test/qa-payfund-nm-scenes.mjs), in a real browser engine over the built app. Prints the
// text of the tile, its list, the Needs view, the Fill dialog, what "Whole month instead" does, toasts, History
// labels and the stored assignments by month; with a second build (release 1.75.14) it prints which lines differ.
//   PLAYWRIGHT=<playwright-core> node --no-warnings test/qa-payfund-nm-screens.browser.mjs <dist> [<dist of 1.75.14>] [scene,scene] [shots dir]
// Fictional data only. Not part of `node --test`.
import { createRequire } from 'node:module';
process.env.QA_LIB = '1';
const U = await import('./qa-payfund-ui.browser.mjs');
const { oracle, B, mname } = await import('./qa-payfund-oracle.mjs');
const { SCENES } = await import('./qa-payfund-nm-scenes.mjs');
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT || 'playwright');
const [dist, dist14, only, shots] = [process.argv[2], process.argv[3] && process.argv[3] !== '-' ? process.argv[3] : null, process.argv[4] && process.argv[4] !== '-' ? process.argv[4].split(',') : null, process.argv[5]];
const $ = c => B.fmt(c);
const browser = await chromium.launch();
const text = (page, sel) => U.T(page, sel);
async function session(dir, s) {
  const { srv, url } = await U.serve(dir);
  const ctx = await browser.newContext({ viewport: { width: 393, height: 852 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
  await ctx.addInitScript(U.CLOCK(s.t)); await ctx.addInitScript(U.STUB(s.m));
  const page = await ctx.newPage();
  await page.goto(url + '/#/budget'); await page.waitForSelector('.bbar');
  const fresh = async (sort = 'needs') => { await U.putRows(page, U.toRows(s.d, s.m)); await page.evaluate(x => localStorage.setItem('budget.catSort', x), sort); await page.goto(url + '/#/accounts'); await page.goto(url + '/#/budget'); await page.reload(); await page.waitForSelector('.stiles'); await U.sleep(400); for (const x of await page.$$('.toast .tclose')) await x.click().catch(() => {}); };
  return { page, fresh, close: async () => { await ctx.close(); srv.close(); } };
}
const storedNice = (s, st) => Object.entries(st).sort().map(([k, c]) => { const [id, mm] = k.split('|'); return `${s.d.categories.find(c2 => c2.id === id)?.name.slice(0, 16) || id} ${mname(mm)} ${$(c)}`; }).join('; ');
/** The screens as lines of text. */
async function read(se, s, acts) {
  const { page, fresh } = se, out = [];
  const say = (h, l) => { out.push(`  [${h}]`); for (const x of [].concat(l)) if (x) out.push('    ' + x); };
  await fresh();
  say('header', [(await text(page, '.title'))[0], 'Ready to assign ' + (await text(page, '.rtabtn'))[0]]);
  say('tiles', await text(page, '.stile'));
  say('Needs view', await text(page, '.card.needs > *, .card.ahead'));
  say('chips', (await text(page, 'button.chip')).filter(x => /Fill/.test(x)));
  await (await page.$('.stile.t-pay')).click(); await U.sleep(300);
  say('Before payday list', await text(page, '.fhead > *, .frow2, .fnote, .card.fempty, .lock'));
  if (shots && acts) await page.screenshot({ path: `${shots}/${acts}-list.png`, fullPage: true });
  if (!acts) return out;
  const base = await U.stored(page);
  // One row's Fund.
  if (await page.$('button.fundbtn:not([disabled])')) {
    const h0 = (await U.batches(page)).length;
    await (await page.$('button.fundbtn:not([disabled])')).click(); await U.sleep(700);
    say('after the first row\'s Fund', [`toast: ${(await text(page, '.toast .tmsg'))[0]}`, `History: ${(await U.batches(page)).slice(h0).map(h => h.label).join(' | ')}`, `stored (all non-zero assignments): ${storedNice(s, await U.stored(page))}`, `Ready to assign ${(await text(page, '.rtabtn'))[0]}`, ...(await text(page, '.fhead > *, .frow2, .card.fempty'))]);
    await fresh(); await (await page.$('.stile.t-pay')).click(); await U.sleep(300);
  }
  if (await page.$('button.fundall:not([disabled])')) {
    const h0 = (await U.batches(page)).length;
    await (await page.$('button.fundall')).click(); await U.sleep(700);
    say('after Fund all', [`toast: ${(await text(page, '.toast .tmsg'))[0]}`, `History: ${(await U.batches(page)).slice(h0).map(h => h.label).join(' | ')}`, `stored: ${storedNice(s, await U.stored(page))}`, `Ready to assign ${(await text(page, '.rtabtn'))[0]}`, ...(await text(page, '.stile.t-pay, .fhead > *, .frow2, .card.fempty, .fnote'))]);
    if (shots) await page.screenshot({ path: `${shots}/${acts}-after-fund-all.png`, fullPage: true });
    await page.evaluate(() => document.querySelector('button.showall, .card.fempty button')?.click()); await U.sleep(300);
    say('Needs view after Fund all', await text(page, '.card.needs > *, .card.ahead'));
    say('chips after Fund all', (await text(page, 'button.chip')).filter(x => /Fill/.test(x)));
    // What the remaining chip (Fill the whole month / Fill this check) then offers.
    const chip = (await page.$$('button.chip.fillchip'))[0];
    if (chip) { await chip.click(); await U.sleep(350); say('dialog of the chip after Fund all', await text(page, '.dialog')); const ok = await page.evaluateHandle(() => [...document.querySelectorAll('.dialog button')].find(x => x.innerText.trim() === 'Fill')); await ok.asElement()?.click(); await U.sleep(700);
      say('after that Fill', [`toast: ${(await text(page, '.toast .tmsg'))[0]}`, `stored: ${storedNice(s, await U.stored(page))}`, `Ready to assign ${(await text(page, '.rtabtn'))[0]}`, ...(await text(page, '.stile.t-pay, .card.needs > *'))]); }
  }
  // Fill this check, and Whole month instead, from the first state.
  await fresh();
  const chip = (await page.$$('button.chip.fillchip'))[0];
  if (chip) {
    await chip.click(); await U.sleep(350);
    say('Fill dialog', await text(page, '.dialog'));
    if (shots) await page.screenshot({ path: `${shots}/${acts}-fill-dialog.png` });
    const alt = await page.evaluateHandle(() => [...document.querySelectorAll('.dialog button')].find(x => /Whole month instead/.test(x.innerText)));
    if (alt.asElement()) {
      await alt.asElement().click(); await U.sleep(350);
      say('"Whole month instead" dialog', await text(page, '.dialog'));
      const ok = await page.evaluateHandle(() => [...document.querySelectorAll('.dialog button')].find(x => x.innerText.trim() === 'Fill')); await ok.asElement()?.click(); await U.sleep(700);
      say('after "Whole month instead"', [`toast: ${(await text(page, '.toast .tmsg'))[0]}`, `stored: ${storedNice(s, await U.stored(page))}`, `Ready to assign ${(await text(page, '.rtabtn'))[0]}`, ...(await text(page, '.stile, .card.needs > *'))]);
      if (shots) await page.screenshot({ path: `${shots}/${acts}-after-whole-month.png`, fullPage: true });
      await (await page.$('.stile.t-pay')).click(); await U.sleep(300);
      say('Before payday list after "Whole month instead"', await text(page, '.fhead > *, .frow2, .card.fempty'));
      await fresh(); await (await page.$$('button.chip.fillchip'))[0].click(); await U.sleep(350);
    }
    const ok = await page.evaluateHandle(() => [...document.querySelectorAll('.dialog button')].find(x => x.innerText.trim() === 'Fill')); await ok.asElement()?.click(); await U.sleep(700);
    say('after Fill this check', [`toast: ${(await text(page, '.toast .tmsg'))[0]}`, `stored: ${storedNice(s, await U.stored(page))}`, `Ready to assign ${(await text(page, '.rtabtn'))[0]}`, ...(await text(page, '.stile.t-pay, .card.needs > *'))]);
  }
  // Next month's page: what it says after Fund all went into it (the Budget tab one month on).
  return out;
}
for (const [key, s] of Object.entries(SCENES)) {
  if (only && !only.includes(key)) continue;
  const o = oracle(s.d, s.m, s.t);
  console.log(`\n===== ${key}: ${s.title}\n      today ${s.t}; next payday ${o.payday}; engine: ${Object.entries(o.now).map(([id, x]) => `${s.d.categories.find(c => c.id === id).name} ${$(x.amount)}${x.asks ? ' ' + Object.entries(x.asks).filter(([, c]) => c > 0).map(([mm, c]) => `${$(c)} in ${mname(mm)}`).join(' + ') : ''}`).join('; ') || 'nothing to fund'}`);
  const a = await session(dist, s), lines = await read(a, s, key);
  console.log(lines.join('\n')); await a.close();
  if (dist14) { const b = await session(dist14, s), old = await read(b, s, null); await b.close();
    const now = (await (async () => { const c = await session(dist, s); const l = await read(c, s, null); await c.close(); return l; })());
    const A = new Set(old), Bn = new Set(now);
    console.log('  --- 1.75.14 lines that are gone:'); for (const x of old) if (!Bn.has(x)) console.log('   -' + x.slice(3));
    console.log('  --- new lines:'); for (const x of now) if (!A.has(x)) console.log('   +' + x.slice(3)); }
}
// The help topics, as built.
{ const s = SCENES.reproB, a = await session(dist, s); await a.fresh();
  for (const k of ['beforepayday', 'paysplit']) { const body = await a.page.evaluate(async k => { const m = await import([...document.querySelectorAll('script[type=module]')].map(x => x.src)[0]).catch(() => null); return null; }, k).catch(() => null); void body; }
  await (await a.page.$('.stile.t-pay')).click(); await U.sleep(300);
  const help = await a.page.$('.fhead button.help, .fhead .help, .fhead [aria-label*="Help"], .fhead .info');
  if (help) { await help.click(); await U.sleep(400); console.log('\n===== Help: Before payday (as shown)'); console.log((await text(a.page, '.sheet, .dialog, .helpbody')).join('\n').replace(/\. /g, '.\n    ')); }
  await a.close(); }
await browser.close();
