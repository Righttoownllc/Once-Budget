// QA (independent tester, payday-cover): hand-built scenes for "cover this month's overspending first", read in Chromium
// (the built app), with every way of funding carried out on the real store and one Undo each. Prints the sentences for
// reading and checks the writes against the figures the sentences state. Fictional data only. Not part of `node --test`.
//   PLAYWRIGHT=<playwright-core> node --no-warnings test/qa-cover-scenes.browser.mjs <dist> [scene,scene,...]
import { createRequire } from 'node:module';
process.env.QA_LIB = '1';
const U = await import('./qa-payfund-ui.browser.mjs');
const { B, P, F, mname, availOf } = await import('./qa-payfund-oracle.mjs');
const { scene } = await import('./qa-payfund-nm-scenes.mjs');
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT || 'playwright');
const $ = c => B.fmt(c);
const bill = (id, category_id, amount, next_date, frequency = 'monthly', extra = {}) => ({ id, account_id: 'chk', payee: 'Demo ' + id, category_id, amount: -amount, next_date, frequency, ...extra });
const tx = (id, account_id, amount, date, category_id, payee = 'Corner Shop') => ({ id, account_id, amount, date, category_id, payee });
const cats = (o = {}) => [['rent', 'Rent', 'g0', o.rent || 0], ['elec', 'Electric', 'g0', o.elec || 0], ['net', 'Internet', 'g0', 0], ['groc', 'Groceries', 'g1', 40000], ['fun', 'Fun money', 'g1', 8000], ['pay', 'Card payoff', 'g2', 0]];
const DEC = { groc: 40000, fun: 8000 }, RENT = [bill('s-rent', 'rent', 120000, '2027-01-01')];
const ROLL = { roll_card_overspending: '1', rolled_through: '2026-11' };
const S = (title, o) => scene(title, { plain: true, cats: cats(o.targets), ...o, asg: { '2026-12': { ...DEC, ...(o.dec || {}) }, ...(o.jan ? { '2027-01': o.jan } : {}), ...(o.feb ? { '2027-02': o.feb } : {}) } });
export const SCENES = {
  A_owner: S('Owner\'s example: Rent -$50.00 in December (debit), bill $1,200.00 Jan 1, January Available $650.00', { bills: RENT, jan: { rent: 70000 }, txs: [tx('o', 'chk', -5000, '2026-12-20', 'rent')] }),
  B_target: S('The same, switch on, Rent has a $1,200.00 monthly target', { split: true, targets: { rent: 120000 }, bills: RENT, jan: { rent: 70000 }, txs: [tx('o', 'chk', -5000, '2026-12-20', 'rent')] }),
  C_part: S('Cover only, a part: Rent -$100.00, January Assigned $1,250.00 (asks $50.00)', { bills: RENT, jan: { rent: 125000 }, txs: [tx('o', 'chk', -10000, '2026-12-20', 'rent')] }),
  D_all: S('Cover only, all: Rent -$50.00, January Assigned $1,200.00 (asks $50.00)', { bills: RENT, jan: { rent: 120000 }, txs: [tx('o', 'chk', -5000, '2026-12-20', 'rent')] }),
  E_months: S('Several months: paid monthly (next Feb 5); Electric -$80.00, bills $300.00 Jan 10 and $400.00 Feb 2, January Assigned $100.00', { pay: [{ id: 'p', name: '', freq: 'monthly', start: '2027-02-05', weekend: 'same' }], bills: [bill('e1', 'elec', 30000, '2027-01-10', 'yearly'), bill('e2', 'elec', 40000, '2027-02-02', 'yearly')], jan: { elec: 10000 }, txs: [tx('o', 'chk', -8000, '2026-12-20', 'elec')] }),
  E2_months_on: S('Several months, switch on, Electric target $500.00', { split: true, targets: { elec: 50000 }, pay: [{ id: 'p', name: '', freq: 'monthly', start: '2027-02-05', weekend: 'same' }, { id: 'q', name: 'Side job', freq: 'monthly', start: '2026-12-10', weekend: 'same' }], bills: [bill('e1', 'elec', 30000, '2027-02-01', 'yearly'), bill('e2', 'elec', 40000, '2027-02-02', 'yearly'), bill('e0', 'elec', 30000, '2027-01-05', 'yearly')], jan: { elec: 10000 }, txs: [tx('o', 'chk', -8000, '2026-12-20', 'elec')] }),
  F_card_off: S('On a card, rolling off: Rent -$50.00 on Visa Demo', { bills: RENT, jan: { rent: 70000 }, txs: [tx('o', 'visa', -5000, '2026-12-20', 'rent')] }),
  G_card_roll: S('On a card, rolling on: Rent -$50.00 on Visa Demo', { prefs: ROLL, bills: RENT, jan: { rent: 70000 }, txs: [tx('o', 'visa', -5000, '2026-12-20', 'rent')] }),
  H_mixed_roll: S('Card and cash, rolling on: Rent -$20.00 on Visa Demo (Dec 10) and -$30.00 debit (Dec 20)', { prefs: ROLL, bills: RENT, jan: { rent: 70000 }, txs: [tx('k', 'visa', -2000, '2026-12-10', 'rent'), tx('o', 'chk', -3000, '2026-12-20', 'rent')] }),
  I_negassigned: S('Rent\'s December Assigned is -$50.00 (no spending)', { bills: RENT, dec: { rent: -5000 }, jan: { rent: 70000 } }),
  J_twobills: S('Two bills in January in one category: $1,200.00 Jan 1 and $100.00 Jan 4', { bills: [...RENT, bill('s-rent2', 'rent', 10000, '2027-01-04')], jan: { rent: 70000 }, txs: [tx('o', 'chk', -5000, '2026-12-20', 'rent')] }),
  K_poor: S('The owner\'s example with Ready to assign $30.00', { rta: 3000, bills: RENT, jan: { rent: 70000 }, txs: [tx('o', 'chk', -5000, '2026-12-20', 'rent')] }),
  K2_poor: S('The owner\'s example with Ready to assign $200.00', { rta: 20000, bills: RENT, jan: { rent: 70000 }, txs: [tx('o', 'chk', -5000, '2026-12-20', 'rent')] }),
  L_two: S('Two cover rows and a plain one, switch on: Rent -$50.00, Electric -$12.34 (bill $90.00 Jan 6), Internet $60.00 due Dec 30', { split: true, bills: [...RENT, bill('e1', 'elec', 9000, '2027-01-06'), bill('n1', 'net', 6000, '2026-12-30')], jan: { rent: 70000 }, txs: [tx('o', 'chk', -5000, '2026-12-20', 'rent'), tx('o2', 'chk', -1234, '2026-12-21', 'elec')] }),
  M_cover_and_credit: S('Rolling on: Rent -$50.00 debit (covered); Electric -$20.00 on a card and -$30.00 debit, bill $90.00 Jan 6 (not covered)', { prefs: ROLL, bills: [...RENT, bill('e1', 'elec', 9000, '2027-01-06')], jan: { rent: 70000 }, txs: [tx('o', 'chk', -5000, '2026-12-20', 'rent'), tx('k', 'visa', -2000, '2026-12-10', 'elec'), tx('o2', 'chk', -3000, '2026-12-21', 'elec')] }),
  N_overdue: S('An overdue bill ($80.00, Dec 20) and the Jan 1 bill in Rent, -$50.00 in December', { bills: [...RENT, bill('s-old', 'rent', 8000, '2026-12-20', 'yearly')], jan: { rent: 70000 }, txs: [tx('o', 'chk', -5000, '2026-12-20', 'rent')] }),
  O_booked: S('January has a booked purchase in Rent ($60.00, Jan 20)', { bills: RENT, jan: { rent: 70000 }, txs: [tx('o', 'chk', -5000, '2026-12-20', 'rent'), tx('f', 'chk', -6000, '2027-01-20', 'rent', 'Booked Ahead')] }),
  P_janneg: S('January\'s Assigned for Rent is -$100.00', { bills: RENT, jan: { rent: -10000 }, txs: [tx('o', 'chk', -5000, '2026-12-20', 'rent')] }),
  Q_last: S('Today is Dec 31, a payday (15th and last day)', { t: '2026-12-31', pay: [{ id: 'p', name: '', freq: 'semimonthly', days: [15, 31], weekend: 'same' }], bills: RENT, jan: { rent: 70000 }, txs: [tx('o', 'chk', -5000, '2026-12-20', 'rent')] }),
  R_bigover: S('Switch on, Rent target $1,200.00: -$2,000.00 in December, January Assigned $3,000.00 (asks $200.00)', { split: true, targets: { rent: 120000 }, bills: RENT, jan: { rent: 300000 }, txs: [tx('o', 'chk', -200000, '2026-12-20', 'rent')] }),
  S_many: scene('Eight categories overspent in December with bills in January (toast with "more")', { plain: true, cats: [...['Rent', 'Car loan', 'Electric', 'Internet', 'Phone', 'Water', 'Gym', 'Car insurance'].map((n, i) => ['k' + i, n, 'g0', 0]), ['pay', 'Card payoff', 'g2', 0]], bills: ['Rent', 'Car loan', 'Electric', 'Internet', 'Phone', 'Water', 'Gym', 'Car insurance'].map((n, i) => bill('s' + i, 'k' + i, 10000 * (i + 1), '2027-01-0' + (i % 7 + 1))), txs: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((n, i) => tx('o' + n, 'chk', -(500 + i * 111), '2026-12-2' + i, 'k' + i)) }),
  T_bothmonths: S('Electric: a bill this month ($100.00 Dec 30) and one next month ($400.00 Jan 5), -$80.00 in December (no cover: asked this month as before)', { bills: [bill('e1', 'elec', 10000, '2026-12-30'), bill('e2', 'elec', 40000, '2027-01-05')], jan: { elec: 15000 }, txs: [tx('o', 'chk', -8000, '2026-12-20', 'elec')] }),
};
for (const [k, s] of Object.entries(SCENES)) { const o = { K_poor: 3000, K2_poor: 20000 }[k]; if (o != null) { const have = B.monthView(s.d, s.m).ready_to_assign; s.d = { ...s.d, txs: [{ ...s.d.txs[0], amount: s.d.txs[0].amount + o - have }, ...s.d.txs.slice(1)] }; } }

if (import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const dir = process.argv[2], only = process.argv[3] ? process.argv[3].split(',') : Object.keys(SCENES);
  const browser = await chromium.launch(); let fails = 0;
  const fail = m => { fails++; console.log('   !!! FAIL ' + m); };
  const { srv, url } = await U.serve(dir);
  for (const key of only) {
    const s = SCENES[key], { d, t, m } = s, p = P.payFunding(d, m, t);
    const ctx = await browser.newContext({ viewport: { width: 393, height: 852 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
    await ctx.addInitScript(U.CLOCK(t)); await ctx.addInitScript(U.STUB(m));
    const page = await ctx.newPage(); const errors = []; page.on('pageerror', e => errors.push(String(e.message).slice(0, 160)));
    await page.goto(url + '/#/budget'); await page.waitForSelector('.bbar');
    const fresh = async sort => { await U.putRows(page, U.toRows(d, m)); await page.evaluate(x => localStorage.setItem('budget.catSort', x), sort); await page.goto(url + '/#/accounts'); await page.goto(url + '/#/budget'); await page.reload(); await page.waitForSelector('.stiles'); await U.sleep(450); for (const x of await page.$$('.toast .tclose')) await x.click().catch(() => {}); };
    const tiles = async () => (await U.T(page, '.stile')).join(' ‖ ');
    const nice = st => Object.entries(st).sort().map(([k, c]) => { const [id, mm] = k.split('|'); return `${d.categories.find(c2 => c2.id === id)?.name || id} ${mname(mm).slice(0, 3)} ${$(c)}`; }).join('; ');
    const diff = (a, b) => { const out = {}; for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if ((a[k] || 0) !== (b[k] || 0)) out[k] = (b[k] || 0) - (a[k] || 0); return out; };
    console.log(`\n================ ${key}: ${s.title} (today ${t})`);
    console.log('   engine rows: ' + p.now.map(x => `${x.name} ${$(x.amount)}${x.cover ? ` cover ${$(x.cover)} of ${$(x.coverOf)} put ${x.put.map(q => `${q.month.slice(5)}:${$(q.amount)}`).join(',')}` : ''}${x.months ? ' lines ' + x.months.map(q => `${q.month.slice(5)}:${$(q.amount)}(have ${$(q.have)}${q.credit ? ', credit ' + $(q.credit) : ''})`).join(',') : ''}`).join(' | '));
    await fresh('groups');
    const rta0 = (await U.T(page, '.rtabtn'))[0];
    console.log('   RTA: ' + rta0 + '\n   tiles: ' + await tiles());
    await (await page.$('.stile.t-pay')).click(); await U.sleep(300);
    console.log('   LIST: ' + (await U.T(page, '.fhead, .card.paylist, .fnote')).join('\n         '));
    await fresh('needs');
    console.log('   NEEDS: ' + (await U.T(page, '.card.needs')).join('\n          '));
    for (const c of await page.$$('button.chip')) if (/^Fill (this check|what's needed now)/.test((await c.innerText()).trim())) { await c.click(); await U.sleep(350); console.log('   FILL DIALOG: ' + (await page.evaluate(() => [...document.querySelectorAll('.dialog')].map(e => e.innerText).join('\n'))).replace(/\n+/g, '\n                ')); const cancel = await page.$('.dialog button.ghost, .dialog button:not(.primary)'); if (cancel) await cancel.click(); await U.sleep(250); break; }
    // ---- the ways of funding ----
    const ways = [['list row Fund', 'groups'], ['Fund all', 'groups'], ['Needs row +', 'needs'], ['Fill', 'needs']];
    const target = p.now.find(x => x.cover > 0) || p.now[0];
    for (const [how, sort] of ways) {
      if (!target) break;
      if ((how === 'Needs row +' || how === 'Fill') && !p.on) continue;
      await fresh(sort);
      const before = await U.stored(page), b0 = (await U.batches(page)).length, rtaA = U.money((await U.T(page, '.rtabtn'))[0])[0], tilesA = await tiles();
      let btn = null, label = '';
      if (sort === 'groups') { await (await page.$('.stile.t-pay')).click(); await U.sleep(300); }
      if (how === 'list row Fund') { const hs = await page.$$('.card.paylist button.fundbtn'); for (const h of hs) { const row = await h.evaluate(e => (e.closest('.frow2') || e.parentElement.parentElement).innerText.replace(/\s+/g, ' ')); if (row.replace(/^[^A-Za-z]+/, '').startsWith(target.name)) { btn = h; label = row.slice(0, 60); break; } } }
      else if (how === 'Fund all') btn = await page.$('button.fundall');
      else if (how === 'Needs row +') { for (const h of await page.$$('.card.needs .needrow button.needfund')) { const row = await h.evaluate(e => e.closest('.needrow').innerText.replace(/\s+/g, ' ')); if (row.replace(/^[^A-Za-z]+/, '').startsWith(target.name)) { btn = h; break; } } }
      else for (const c of await page.$$('button.chip')) if (/^Fill (this check|what's needed now)/.test((await c.innerText()).trim())) btn = c;
      if (!btn) { console.log(`   ${how}: no button`); continue; }
      const btnText = (await btn.innerText()).replace(/\s+/g, ' ').trim();
      await btn.click(); await U.sleep(400);
      if (how === 'Fill') { const ok = await page.$('.dialog button.primary'); if (ok) { await ok.click(); await U.sleep(300); } }
      await U.sleep(700);
      const after = await U.stored(page), dl = diff(before, after), bs = (await U.batches(page)).slice(b0), toast = (await U.T(page, '.toast .tmsg')).join(' | '), rtaB = U.money((await U.T(page, '.rtabtn'))[0])[0];
      console.log(`   -- ${how} "${btnText}"${label ? '' : ''}: wrote ${nice(dl)}; RTA ${$(rtaA)} -> ${$(rtaB)}\n      toast: ${toast}\n      History: ${bs.map(x => `"${x.label}" (${x.n})`).join(' , ')}\n      tiles before: ${tilesA}\n      tiles after:  ${await tiles()}`);
      // checks: the writes are the engine's put for the rows funded, as far as Ready to assign goes
      const rows = how === 'list row Fund' || how === 'Needs row +' ? [target] : p.now, plan = P.payFundPlan(rows, B.monthView(d, m).ready_to_assign, m), want = {};
      for (const part of plan.parts) for (const q of part.by || [{ month: m, give: part.give }]) if (q.give > 0) want[`${part.id}|${q.month}`] = (want[`${part.id}|${q.month}`] || 0) + q.give;
      if (JSON.stringify(Object.entries(dl).sort()) !== JSON.stringify(Object.entries(want).sort())) fail(`${key} ${how}: wrote ${JSON.stringify(dl)}, expected ${JSON.stringify(want)}`);
      if (rtaA - rtaB !== plan.give) fail(`${key} ${how}: Ready to assign fell ${$(rtaA - rtaB)}, funded ${$(plan.give)}`);
      if (bs.length !== 1) fail(`${key} ${how}: ${bs.length} History entries`);
      // every amount in the toast's month list is a write total
      if (how !== 'Fill') for (const part of plan.parts) if (part.by && part.give > 0 && plan.parts.length <= 6) for (const q of part.by) if (part.by.length > 1 && !toast.includes(`${$(q.give)} in ${mname(q.month)}`)) fail(`${key} ${how}: toast does not say ${$(q.give)} in ${mname(q.month)}`);
      const undo = await page.$('.toast button.link');
      if (!undo) { fail(`${key} ${how}: no Undo on the toast`); continue; }
      await undo.click(); await U.sleep(450); const y = await page.$('.dialog button.primary'); if (y) { await y.click(); await U.sleep(500); } await U.sleep(500);
      const end = await U.stored(page), rtaC = U.money((await U.T(page, '.rtabtn'))[0])[0];
      if (JSON.stringify(Object.entries(end).sort()) !== JSON.stringify(Object.entries(before).sort()) || rtaC !== rtaA) fail(`${key} ${how}: Undo did not restore (${nice(diff(before, end))}; RTA ${$(rtaC)})`);
      else console.log(`      Undo: all back (RTA ${$(rtaC)}); tiles ${(await tiles()) === tilesA ? 'as before' : 'DIFFER: ' + await tiles()}`);
    }
    if (errors.length) fail(`${key}: page errors ${errors.join(' | ')}`);
    await ctx.close();
  }
  srv.close(); await browser.close();
  console.log(fails ? `\nFAILS: ${fails}` : '\nno failed check');
  void F; void availOf;
}
