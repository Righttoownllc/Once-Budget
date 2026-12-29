// QA (independent tester): with the share-per-paycheck switch off, the built app reads as the previous release's
// build does, the Before payday tile aside: the Budget tab's text in all four views, the Fill to targets dialog,
// and what Fill writes. Also: the switch on but no pay schedule. Generated budgets (test/qa-payfund-oracle.mjs).
//   PLAYWRIGHT=<playwright-core> node --no-warnings test/qa-payfund-baseline.browser.mjs <dist> <previous release's dist> [seeds=30] [first=1]
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { createRequire } from 'node:module';
process.env.QA_LIB = '1';
const { generate } = await import('./qa-payfund-oracle.mjs');
const { CLOCK, STUB, toRows, putRows, srv: unused, months, sleep } = await import('./qa-payfund-ui.browser.mjs');
unused.close();
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT || 'playwright');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.woff2': 'font/woff2' };
const serve = async dir => { const s = http.createServer(async (req, rsp) => { let p = decodeURIComponent(new URL(req.url, 'http://x').pathname); if (p === '/') p = '/index.html'; try { const b = await readFile(join(dir, normalize(p))); rsp.writeHead(200, { 'content-type': TYPES[extname(p)] || 'application/octet-stream', 'cache-control': 'no-store' }); rsp.end(b); } catch { rsp.writeHead(404); rsp.end(); } }); await new Promise(r => s.listen(0, '127.0.0.1', r)); return { s, url: `http://127.0.0.1:${s.address().port}` }; };
const A = await serve(resolve(process.argv[2])), Z = await serve(resolve(process.argv[3]));
const SEEDS = Number(process.argv[4] || 30), FIRST = Number(process.argv[5] || 1);
const browser = await chromium.launch();
let same = 0, diff = 0, fills = 0; const ex = [];
const read = async (url, d, t, m, view) => {
  const ctx = await browser.newContext({ viewport: { width: 393, height: 852 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
  await ctx.addInitScript(CLOCK(t)); await ctx.addInitScript(STUB(m));
  const page = await ctx.newPage();
  await page.goto(url + '/#/budget'); await page.waitForSelector('.bbar', { timeout: 20000 });
  await putRows(page, toRows(d, m));
  await page.evaluate(s => localStorage.setItem('budget.catSort', s), view);
  await page.goto(url + '/#/accounts'); await page.goto(url + '/#/budget'); await page.reload(); await page.waitForSelector('.stiles', { timeout: 20000 }); await sleep(350);
  const out = {};
  out.text = await page.evaluate(() => { for (const x of document.querySelectorAll('.stile.t-pay, .toast')) x.remove(); return document.body.innerText.replace(/\s+/g, ' ').replace(/v?\d+\.\d+\.\d+/g, 'VER'); });
  const chip = await page.$('button.chip:has-text("Fill")');
  if (chip) { await chip.click(); await page.waitForSelector('.dialog', { timeout: 5000 }); out.dialog = (await page.innerText('.dialog')).replace(/\s+/g, ' '); await page.click('.dialog button.primary'); await sleep(500); out.after = await months(page); out.toast = (await page.$$eval('.toast .tmsg', l => l.map(e => e.innerText).join('|'))); }
  await ctx.close();
  return out;
};
for (let seed = FIRST; seed < FIRST + SEEDS; seed++) {
  const g = generate(seed), t = g.t, m = g.m;
  const variants = seed % 3 === 0 ? [['switch on, no schedule', { ...g.d, prefs: Object.fromEntries(Object.entries({ ...g.d.prefs, 'pay:split': '1' }).filter(([k]) => k !== 'pay:schedule')) }]]
    : seed % 3 === 1 ? [['switch off', { ...g.d, prefs: { ...g.d.prefs, 'pay:split': '0' } }]] : [['never set', { ...g.d, prefs: Object.fromEntries(Object.entries(g.d.prefs).filter(([k]) => k !== 'pay:split')) }]];
  for (const [label, d] of variants) for (const view of ['remaining', 'spent', 'needs', 'groups']) {
    try {
      const a = await read(A.url, d, t, m, view), z = await read(Z.url, d, t, m, view);
      const ok = a.text === z.text && a.dialog === z.dialog && a.after === z.after && a.toast === z.toast;
      if (a.dialog) fills++;
      ok ? same++ : diff++;
      if (!ok && ex.length < 6) { const i = [...a.text].findIndex((c, j) => c !== z.text[j]); ex.push(`seed ${seed} ${t} ${label} ${view}: ${a.text !== z.text ? `text differs at ${i}: new "…${a.text.slice(Math.max(0, i - 60), i + 80)}" old "…${z.text.slice(Math.max(0, i - 60), i + 80)}"` : a.dialog !== z.dialog ? `dialog: new "${a.dialog}" old "${z.dialog}"` : 'what Fill wrote differs'}`); }
    } catch (e) { diff++; ex.length < 6 && ex.push(`seed ${seed} ${label} ${view}: ${String(e.message).split('\n')[0]}`); }
  }
}
await browser.close(); A.s.close(); Z.s.close();
console.log(`${same} screens identical to the previous release, ${diff} differ; Fill to targets carried out and compared ${fills} times`);
for (const x of ex) console.log('  ' + x);
process.exit(diff ? 1 : 0);
