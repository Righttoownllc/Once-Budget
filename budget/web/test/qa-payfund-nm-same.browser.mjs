// QA: every word on the Budget tab (tile, Needs view, Before payday list) against the 1.75.14 build, for
// generated budgets. Where the window and the payday after next stay inside the month, the two builds must
// print the same text. Fictional data.
// PLAYWRIGHT=<playwright-core> node --no-warnings test/qa-payfund-nm-same.browser.mjs <dist> <dist 1.75.14> [seeds] [first]
import { createRequire } from 'node:module';
process.env.QA_LIB = '1';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT || 'playwright');
const { serve, sleep, CLOCK, STUB, toRows, putRows, T } = await import('./qa-payfund-ui.browser.mjs');
const { generate, oracle } = await import('./qa-payfund-oracle.mjs');
const [distA, distB] = process.argv.slice(2), SEEDS = Number(process.argv[4] || 100), FIRST = Number(process.argv[5] || 1);
const A = await serve(distA), B = await serve(distB), browser = await chromium.launch();
const counts = {}, tally = k => { counts[k] = (counts[k] || 0) + 1; }, diffs = [];
async function text(url, g, split) {
  const d = { ...g.d, prefs: { ...g.d.prefs, 'pay:split': split ? '1' : '0' } };
  const ctx = await browser.newContext({ viewport: { width: 393, height: 852 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
  await ctx.addInitScript(CLOCK(g.t)); await ctx.addInitScript(STUB(g.m));
  const page = await ctx.newPage();
  try {
    await page.goto(url + '/#/budget'); await page.waitForSelector('.bbar', { timeout: 20000 });
    await putRows(page, toRows(d, g.m));
    await page.evaluate(() => localStorage.setItem('budget.catSort', 'needs'));
    await page.goto(url + '/#/accounts'); await page.goto(url + '/#/budget'); await page.reload(); await page.waitForSelector('.stiles', { timeout: 20000 }); await sleep(350);
    for (const b of await page.$$('.scrim.center .dialog button')) if ((await b.innerText()).trim() === 'OK') { await b.click(); await sleep(200); }
    const grab = async () => (await page.evaluate(() => document.querySelector('.app, #app, body').innerText)).split('\n').map(s => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
    const needs = await grab();
    const tile = await page.$('.stile.t-pay'); let list = [];
    if (tile) { await tile.click(); await sleep(300); list = await grab(); }
    return { needs, list };
  } finally { await ctx.close(); }
}
for (let seed = FIRST; seed < FIRST + SEEDS; seed++) {
  const g = generate(seed, { noBorrow: true });
  if (g.info.lag) { tally('skipped: pending roll'); continue; }
  const o = oracle(g.d, g.m, g.t);
  const kind = o.crosses ? 'window crosses a month end' : o.crosses2 ? 'only the payday after next is past the month end' : 'all inside the month';
  for (const split of [false, true]) {
    const a = await text(A.url, g, split), b = await text(B.url, g, split);
    const k = `${kind} · switch ${split ? 'on' : 'off'}`;
    tally(k + ': budgets');
    const same = JSON.stringify(a) === JSON.stringify(b);
    if (same) tally(k + ': every word the same as 1.75.14');
    else { tally(k + ': DIFFERENT text'); const all = [...a.needs, ...a.list], old = [...b.needs, ...b.list]; const gone = old.filter(l => !all.includes(l)), neu = all.filter(l => !old.includes(l)); if (diffs.length < 400) diffs.push(`seed ${seed} ${g.t} [${k}]\n` + gone.slice(0, 6).map(l => '   - ' + l.slice(0, 330)).join('\n') + '\n' + neu.slice(0, 6).map(l => '   + ' + l.slice(0, 330)).join('\n')); }
  }
}
for (const k of Object.keys(counts).sort()) console.log(String(counts[k]).padStart(6), k);
console.log(diffs.join('\n'));
await browser.close(); A.srv.close(); B.srv.close();
