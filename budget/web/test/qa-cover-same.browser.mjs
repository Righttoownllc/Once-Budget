// QA (independent tester, payday-cover): the Budget page's text on generated budgets, this build against fe5c980's
// build, in Chromium. Differences are allowed only on budgets where a row covers this month's overspending first, or
// whose "Not listed" note has one of the two new forms. Not part of `node --test`.
//   PLAYWRIGHT=<playwright-core> node --no-warnings test/qa-cover-same.browser.mjs <dist head> <dist base> [budgets=60] [firstSeed=1]
import { createRequire } from 'node:module';
process.env.QA_LIB = '1';
const U = await import('./qa-payfund-ui.browser.mjs');
const { generate, P, rollOn } = await import('./qa-payfund-oracle.mjs');
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT || 'playwright');
const [dirH, dirB] = process.argv.slice(2), WANT = Number(process.argv[4] || 60), FIRST = Number(process.argv[5] || 1);
const browser = await chromium.launch();
async function capture(dir, g) {
  const { srv, url } = await U.serve(dir), out = {};
  const ctx = await browser.newContext({ viewport: { width: 393, height: 852 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
  await ctx.addInitScript(U.CLOCK(g.t)); await ctx.addInitScript(U.STUB(g.m));
  const page = await ctx.newPage(); const errors = []; page.on('pageerror', e => errors.push(String(e.message).slice(0, 120)));
  try {
    await page.goto(url + '/#/budget'); await page.waitForSelector('.bbar', { timeout: 20000 });
    await U.putRows(page, U.toRows(g.d, g.m));
    for (const sort of ['needs', 'groups']) {
      await page.evaluate(s => localStorage.setItem('budget.catSort', s), sort); await page.goto(url + '/#/accounts'); await page.goto(url + '/#/budget'); await page.reload(); await page.waitForSelector('.stiles', { timeout: 20000 }); await U.sleep(350);
      for (const b of await page.$$('.scrim.center .dialog button')) if ((await b.innerText()).trim() === 'OK') { await b.click().catch(() => {}); await U.sleep(200); }
      for (const x of await page.$$('.toast .tclose')) await x.click().catch(() => {});
      out[sort + ' header'] = (await U.T(page, 'header.hdr')).join(' | ');
      out[sort + ' main'] = (await U.T(page, 'main')).join(' | ');
    }
    await (await page.$('.stile.t-pay')).click(); await U.sleep(300);
    out['tile list'] = (await U.T(page, 'main')).join(' | ');
    await page.evaluate(() => localStorage.setItem('budget.catSort', 'needs')); await page.reload(); await page.waitForSelector('.stiles'); await U.sleep(350);
    for (const x of await page.$$('.toast .tclose')) await x.click().catch(() => {});
    const chip = (await page.$$('button.chip')); for (const c of chip) if (/^Fill (this check|what's needed now)/.test((await c.innerText()).trim())) { await c.click(); await U.sleep(350); out['fill dialog'] = (await U.T(page, '.dialog')).join(' | '); break; }
  } catch (e) { out.CRASH = String(e.message).slice(0, 200); }
  if (errors.length) out.errors = errors.join(' | ');
  await ctx.close(); srv.close();
  return out;
}
let n = 0, same = 0, diffCover = 0, diffNote = 0, bad = 0, withCover = 0;
for (let seed = FIRST; n < WANT && seed < FIRST + 5000; seed++) {
  const g = generate(seed, { noBorrow: true });
  if (g.info.lag || (rollOn(g.d) && (g.d.prefs.closed_through || '') >= g.m)) continue;
  const p = P.payFunding(g.d, g.m, g.t);
  if (p.state !== 'short' || !p.reach.length) continue;                 // budgets whose window reaches a later month and that list something
  const cover = p.now.some(x => x.cover > 0), noteNew = p.waits.some(w => w.why?.kind === 'net' || (w.why?.kind === 'counted' && w.why.now > w.amount));
  if (cover && withCover >= WANT / 4) continue;                          // three quarters without a cover row
  n++; if (cover) withCover++;
  const a = await capture(dirH, g), b = await capture(dirB, g);
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(k => a[k] !== b[k]);
  if (a.CRASH || b.CRASH || a.errors || b.errors) { bad++; console.log(`seed ${seed}: CRASH/errors ${a.CRASH || ''} ${b.CRASH || ''} ${a.errors || ''} ${b.errors || ''}`); continue; }
  if (!keys.length) { same++; if (cover) { bad++; console.log(`seed ${seed}: a cover row and no difference on screen?`); } continue; }
  if (cover) { diffCover++; if (diffCover <= 3) for (const k of keys) { const i = [...a[k]].findIndex((ch, j) => ch !== b[k][j]); console.log(`seed ${seed} [cover] ${k}:\n   head …${a[k].slice(Math.max(0, i - 80), i + 260)}\n   base …${b[k].slice(Math.max(0, i - 80), i + 260)}`); } continue; }
  if (noteNew) { diffNote++; continue; }
  bad++; for (const k of keys) { const i = [...a[k]].findIndex((ch, j) => ch !== b[k][j]); console.log(`seed ${seed} DIFFERS without a cover row, ${k}:\n   head …${a[k].slice(Math.max(0, i - 80), i + 200)}\n   base …${b[k].slice(Math.max(0, i - 80), i + 200)}`); }
}
console.log(`budgets ${n} (${withCover} with a cover row): identical ${same}, differ with a cover row ${diffCover}, differ by a new note form ${diffNote}, UNEXPECTED ${bad}`);
await browser.close();
process.exit(bad ? 1 : 0);
