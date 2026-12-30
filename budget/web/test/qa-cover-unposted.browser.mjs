// QA (independent tester, payday-cover, item 3): the oracle class "waits-at-payday (funded, not posted), payday next
// month" end to end in the built app. Fund what is listed, do NOT post the bill, move the clock to the next payday, and
// read what the screen said before and says then. Not part of `node --test`.
//   PLAYWRIGHT=<playwright-core> node --no-warnings test/qa-cover-unposted.browser.mjs <dist> <seed:categoryName,...>
import { createRequire } from 'node:module';
process.env.QA_LIB = '1';
const U = await import('./qa-payfund-ui.browser.mjs');
const { generate, P, B } = await import('./qa-payfund-oracle.mjs');
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT || 'playwright');
const dir = process.argv[2], cases = (process.argv[3] || '13:Internet,164:Car loan,143:Electric').split(',').map(x => x.split(':'));
const browser = await chromium.launch(), { srv, url } = await U.serve(dir);
const days = (a, b) => Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 864e5);
for (const [seed, cat] of cases) {
  const g = generate(Number(seed)), { t, m } = g; let d = g.d;
  const p0 = P.payFunding(d, m, t), rta = B.monthView(d, m).ready_to_assign, want = p0.total + 50000;
  d = { ...d, months: d.months.filter(x => x.category_id !== B.BORROW), txs: [...d.txs, { id: 'adj', account_id: 'chk', amount: want - B.monthView({ ...d, months: d.months.filter(x => x.category_id !== B.BORROW) }, m).ready_to_assign, date: m + '-01', category_id: null, payee: 'Paycheck' }] };
  const p = P.payFunding(d, m, t), t2 = p.payday.date;
  const ctx = await browser.newContext({ viewport: { width: 393, height: 852 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
  await ctx.addInitScript(U.CLOCK(t)); await ctx.addInitScript(U.STUB(m)); await ctx.addInitScript(() => { window.__skew = Number(localStorage.getItem('__skew') || 0); });
  const page = await ctx.newPage(); const errors = []; page.on('pageerror', e => errors.push(String(e.message).slice(0, 160)));
  await page.goto(url + '/#/budget'); await page.waitForSelector('.bbar');
  const open = async () => { await page.evaluate(() => localStorage.setItem('budget.catSort', 'groups')); await page.goto(url + '/#/accounts'); await page.goto(url + '/#/budget'); await page.reload(); await page.waitForSelector('.stiles', { timeout: 20000 }); await U.sleep(500); for (let i = 0; i < 3; i++) for (const b of await page.$$('.scrim.center .dialog button, .sheet button')) { const tx = (await b.innerText().catch(() => '')).trim(); if (/^(OK|Not now|Later|Close|Skip)$/.test(tx)) { console.log('      (dismissed: ' + ((await U.T(page, '.scrim.center .dialog, .sheet'))[0] || '').slice(0, 140) + ')'); await b.click().catch(() => {}); await U.sleep(300); } } for (const x of await page.$$('.toast .tclose')) await x.click().catch(() => {}); };
  const read = async label => { console.log(`   ${label}: today ${await page.evaluate(() => new Date().toDateString())}, page "${(await U.T(page, '.hdr .title'))[0]}"\n      tiles: ${(await U.T(page, '.stile')).join(' ‖ ')}`); await (await page.$('.stile.t-pay')).click(); await U.sleep(300);
    const txt = await U.T(page, '.fhead, .card.paylist .frow2, .card.paylist > *:first-child, .fnote, .card.fempty'); console.log('      ' + txt.filter(x => !/^Already paid|^Paydays and/.test(x)).map(x => x.slice(0, 700)).join('\n      ')); };
  console.log(`\n===== seed ${seed} ${cat}: today ${t}, next payday ${t2} (${days(t, t2)} days), Ready to assign before ${B.fmt(rta)} (raised for the test)`);
  console.log('   engine: ' + p.now.filter(x => x.name === cat).map(x => `${x.name} asks ${B.fmt(x.amount)}`).join() + ' | waits: ' + (p.waits.filter(w => w.name === cat).map(w => B.fmt(w.amount)).join() || 'none') + ' | note: ' + (P.payWaitsText(p) || '-').slice(0, 300));
  await U.putRows(page, U.toRows(d, m)); await open();
  await read('BEFORE funding');
  const fa = await page.$('button.fundall'); if (fa) { await fa.click(); await U.sleep(900); console.log('   Fund all: ' + (await U.T(page, '.toast .tmsg')).join(' | ').slice(0, 400)); }
  await open(); await read('AFTER funding (bill not posted)');
  await page.evaluate(ms => localStorage.setItem('__skew', String(ms)), days(t, t2) * 864e5);
  await page.evaluate(m2 => { localStorage.setItem('budget.reviewedMonth', m2[0]); localStorage.setItem('budget.lastSeenMonth', m2[1]); }, [B.addMonths(t2.slice(0, 7), -1), t2.slice(0, 7)]);
  await open(); await read('AT THE NEXT PAYDAY, the bill still unposted');
  if (errors.length) console.log('   PAGE ERRORS ' + errors.join(' | '));
  await ctx.close();
}
srv.close(); await browser.close();
