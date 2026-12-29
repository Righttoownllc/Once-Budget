// QA (independent tester): the cleared circle on search rows, the in-account search restriction, the account
// page against the previous release, and the category sheet's focus, in headless Chromium (real DOM, real
// IndexedDB, real focus). Not part of `node --test` (needs Playwright's Chromium).
//
//   PLAYWRIGHT=/path/to/playwright-core [QA_BASE=/path/to/a copy of the previous release's budget/web] \
//     node test/qa-search-picker.browser.mjs
//
// With QA_BASE, the account page (rows, select mode, tip question, reconcile) and the tab-level searches are also
// compared with that copy over the same generated budget. Fictional data only. Exit code = number of failures.
import { harness } from './qa-rollback-lib.mjs';

const fails = [], notes = [];
let checks = 0;
const ok = (c, msg) => { checks++; if (!c) { fails.push(msg); console.log('  FAIL ' + msg); } };
const eq = (a, b, msg) => ok(a === b, `${msg}: got ${JSON.stringify(String(a).slice(0, 300))}, expected ${JSON.stringify(String(b).slice(0, 300))}`);
const section = s => console.log('\n== ' + s);

/** Runs in the page: a generated budget, the same on every run (seeded). */
async function generate(seedNo) {
  const { store, db, TABLES, B } = window.QA;
  let x = seedNo >>> 0 || 1;
  const rnd = () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; };
  const pick = a => a[Math.floor(rnd() * a.length)];
  for (const t of [...TABLES, 'history', 'outbox']) await db[t].clear();
  await store.putMany('accounts', [{ id: 'chk', name: 'Demo Checking', type: 'checking', on_budget: 1, sort: 0 }, { id: 'sav', name: 'Demo Savings', type: 'savings', on_budget: 1, sort: 1 }, { id: 'visa', name: 'Visa Demo', type: 'credit', on_budget: 1, sort: 2 }], 'seed');
  await store.putMany('category_groups', [{ id: 'g', name: 'Demo everyday', sort: 0 }], 'seed');
  await store.putMany('categories', [{ id: 'groc', group_id: 'g', name: 'Groceries', sort: 0 }, { id: 'fuel', group_id: 'g', name: 'Fuel', sort: 1 }, { id: 'eat', group_id: 'g', name: 'Eating out', sort: 2 }, { id: 'pay', group_id: 'g', name: 'Card payoff', sort: 3 }], 'seed');
  const M = B.ym(), today = B.today();
  const payees = ['Corner Market', 'Fuel Stop', 'Demo Cafe', 'Kiosk', 'Demo Hardware', ''];
  const memos = ['', '', '', 'for the Corner Market run', 'fuel for the trip', 'groceries split', 'kiosk refund', '12.50 back'];
  const amounts = [-1250, -1250, -700, -2300, -4599, -120000, 1250, -999, -5];
  const cats = ['groc', 'fuel', 'eat', null];
  const txs = [];
  txs.push({ id: 'start-chk', account_id: 'chk', amount: 900000, date: B.addDays(today, -95), category_id: null, payee: 'Starting balance', cleared: 2, memo: '' });
  txs.push({ id: 'start-sav', account_id: 'sav', amount: 300000, date: B.addDays(today, -95), category_id: null, payee: 'Starting balance', cleared: 2, memo: '' });
  for (let i = 0; i < 330; i++) {
    const account_id = pick(['chk', 'chk', 'visa', 'visa', 'sav']);
    const cleared = pick([0, 0, 1, 1, 2]);
    const t = { id: 't' + String(i).padStart(3, '0'), account_id, amount: pick(amounts), date: B.addDays(today, -Math.floor(rnd() * 90)), category_id: pick(cats), payee: pick(payees), memo: pick(memos), cleared };
    if (account_id === 'visa' && cleared === 0 && t.amount < 0 && rnd() < 0.35) t.tip_pending = 300;
    txs.push(t);
  }
  for (let i = 0; i < 6; i++) {
    const d = B.addDays(today, -Math.floor(rnd() * 60)), amt = pick([5000, 1250, 20000]), c = pick([0, 1]);
    txs.push({ id: 'trA' + i, account_id: 'chk', amount: -amt, date: d, category_id: null, payee: 'Transfer', memo: 'Corner Market card', cleared: c, transfer_id: 'tr' + i });
    txs.push({ id: 'trB' + i, account_id: 'visa', amount: amt, date: d, category_id: null, payee: 'Transfer', memo: 'Corner Market card', cleared: pick([0, 1]), transfer_id: 'tr' + i });
  }
  // Entry times fixed and distinct, so ties on a date sort the same way everywhere.
  txs.forEach((t, i) => { t.created_at = 1700000000000 + i * 1000; });
  await store.putMany('transactions', txs, 'seed');
  await store.assign('groc', M, 50000); await store.assign('fuel', M, 20000);
  await store.setPref('setup:done', '1'); await store.setPref('payoff_category_id', 'pay');
  return txs.length;
}

/** Runs in the page: what a search for `q` (inside `account` or everywhere) must list, worked out here on its own. */
async function oracle([q, account]) {
  const { B } = window.QA;
  const d = await B.loadAll();
  const s = q.trim().toLowerCase();
  const num = /^-?\$?(\d[\d,]*(\.\d{1,2})?|\.\d{1,2})$/.test(s) ? Math.round(parseFloat(s.replace(/[$,]/g, '')) * 100) : 0;
  const cat = Object.fromEntries(d.categories.map(c => [c.id, c.name])), acc = Object.fromEntries(d.accounts.map(a => [a.id, a.name]));
  const all = d.txs.filter(t => {
    if (account && t.account_id !== account) return false;
    return (t.payee || '').toLowerCase().includes(s) || (t.memo || '').toLowerCase().includes(s) || (cat[t.category_id] || '').toLowerCase().includes(s) || (num !== 0 && Math.abs(t.amount) === Math.abs(num));
  }).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (b.created_at || 0) - (a.created_at || 0)));
  const hits = all.slice(0, 100);
  return {
    matched: all.length, ids: hits.map(t => t.id), total: B.fmt(hits.reduce((n, t) => n + t.amount, 0)),
    rows: hits.map(t => [t.cleared === 2 ? 'R' : t.cleared === 1 ? 'C' : 'O', t.payee || '(no payee)', `${B.dayLabel(t.date)} · ${acc[t.account_id]}${t.category_id ? ` · ${cat[t.category_id]}` : ''}${t.memo ? ` · ${t.memo}` : ''}`, B.fmt(t.amount)].join('|')),
    accounts: [...new Set(hits.map(t => t.account_id))].sort().join(','),
  };
}
/** Runs in the page: the search card as drawn. */
function drawn() {
  const card = [...document.querySelectorAll('.card')].find(c => /^\d+ results?$/.test(c.querySelector(':scope > .row > .eyebrow')?.textContent || ''));
  if (!card) return null;
  const eb = card.querySelectorAll(':scope > .row > .eyebrow');
  const st = b => !b ? 'none' : b.tagName === 'SPAN' && b.classList.contains('c2') && b.textContent === 'R' ? 'R' : b.tagName === 'BUTTON' && b.classList.contains('c1') && b.textContent === '✓' ? 'C' : b.tagName === 'BUTTON' && !b.classList.contains('c1') && b.textContent === '' ? 'O' : '?';
  const rows = [...card.querySelectorAll('.txrow')];
  return {
    count: eb[0].textContent, total: eb[1].textContent,
    rows: rows.map(r => [st(r.querySelector('.clr')), r.querySelector('.main .p').textContent, r.querySelector('.main .s').textContent, r.querySelector(':scope > .money').textContent].join('|')),
    noBubble: rows.map(r => [r.querySelector('.main .p').textContent, r.querySelector('.main .s').textContent, r.querySelector(':scope > .money').textContent].join('|')),
    labels: rows.map(r => { const b = r.querySelector('.clr'); return b ? (b.getAttribute('aria-label') || '') + '/' + (b.getAttribute('title') || '') + '/' + (b.getAttribute('role') || '') : ''; }),
    rec: rows.map(r => r.classList.contains('rec')),
    first: rows.map(r => r.firstElementChild.className.trim().split(' ')[0]),
    sheets: document.querySelectorAll('.sheet').length,
  };
}
const snap = page => page.evaluate(() => window.QA.raw({ times: false }));
/** Runs in the page: rows of `transactions` that differ between two raw snapshots, as 'id: fields'. */
const txDiff = (a, b) => {
  const A = Object.fromEntries(JSON.parse(a.transactions).map(r => [r.id, r])), Bm = Object.fromEntries(JSON.parse(b.transactions).map(r => [r.id, r]));
  const out = [];
  for (const id of new Set([...Object.keys(A), ...Object.keys(Bm)])) {
    if (!A[id] || !Bm[id]) { out.push(id + ': ' + (A[id] ? 'removed' : 'added')); continue; }
    const f = [...new Set([...Object.keys(A[id]), ...Object.keys(Bm[id])])].filter(k => JSON.stringify(A[id][k]) !== JSON.stringify(Bm[id][k])).sort();
    if (f.length) out.push(id + ': ' + f.map(k => `${k} ${JSON.stringify(A[id][k])}→${JSON.stringify(Bm[id][k])}`).join(','));
  }
  return out.sort().join(' | ');
};
const otherTables = (a, b) => Object.keys(a).filter(k => !['transactions', 'history', 'outbox', 'batches'].includes(k) && a[k] !== b[k]).join(',');
const histGrowth = (a, b) => JSON.parse(b.history).length - JSON.parse(a.history).length;

const SURFACES = [
  ['Budget tab', '#/budget', 'Search transactions…', null],
  ['Accounts tab', '#/accounts', 'Search payee, memo, amount…', null],
  ['inside Demo Checking', '#/accounts/chk', 'Search Demo Checking…', 'chk'],
  ['inside Visa Demo', '#/accounts/visa', 'Search Visa Demo…', 'visa'],
];
const TERMS = ['corner market', 'Corner', 'fuel', 'FUEL STOP', 'groceries', 'eating', 'kiosk', '12.50', '1250', '$12.50', '-12.50', '23', '23.00', '1,200.00', '1200', 'trip', 'refund', 'transfer', 'card', 'e', 'demo', '0.05', '.05', 'zzz', 'starting', '9.99', 'ø', '   corner  '];

async function goto(page, hash) {
  await page.evaluate(h => { location.hash = h; }, hash);
  await page.waitForTimeout(250);
}
async function typeSearch(page, placeholder, q) {
  const f = page.locator(`input[placeholder="${placeholder}"]`);
  await f.fill(q);
  await page.waitForTimeout(120);
}
const bubbleAt = (page, i) => page.locator('.card .txrow').nth(i).locator('.clr');

/** Anything that opens by itself after a start (last month's review, a notice) is closed before the tests. */
async function quiet(page) {
  await page.waitForTimeout(2500);
  for (let i = 0; i < 5 && await page.locator('.scrim').count(); i++) {
    const c = page.locator('.scrim .sheet button', { hasText: /^Close$/ }).last();
    if (await c.count()) await c.click(); else await page.evaluate(() => history.back());
    await page.waitForTimeout(600);
  }
  if (await page.locator('.scrim').count()) throw new Error('a sheet stayed open after start');
}
async function openApp(h, seedNo = 7) {
  const ctx = await h.context({ native: true });
  const page = await h.app(ctx);
  await page.evaluate(generate, seedNo);
  await h.reload(page);
  await quiet(page);
  return page;
}

// ---------------------------------------------------------------------------------------------------------
const root = process.argv[2];
const h = await harness(root ? { root } : {});
let hb = null;
try {
  const page = await openApp(h);

  section('1. every surface, every term: rows, circles, count and total against an oracle');
  let surfChecks = 0, cap = 0;
  for (const [name, hash, ph, account] of SURFACES) {
    await goto(page, hash);
    for (const q of TERMS) {
      await typeSearch(page, ph, q);
      const want = await page.evaluate(oracle, [q, account]);
      const got = await page.evaluate(drawn);
      if (!q.trim()) continue;
      if (!got) { ok(false, `${name} "${q}": no search card`); continue; }
      surfChecks++;
      if (want.matched > 100) cap++;
      eq(got.rows.length, want.rows.length, `${name} "${q}": number of rows`);
      eq(got.rows.join('\n'), want.rows.join('\n'), `${name} "${q}": rows with their circles`);
      eq(got.count, `${want.rows.length} result${want.rows.length === 1 ? '' : 's'}`, `${name} "${q}": count`);
      eq(got.total, want.total, `${name} "${q}": total`);
      if (account) ok(want.accounts === '' || want.accounts === account, `${name} "${q}": oracle accounts ${want.accounts}`);
      ok(got.first.every(c => c === 'clr'), `${name} "${q}": every row starts with the circle`);
      ok(got.rows.every((r, i) => (r[0] === 'R') === got.rec[i]), `${name} "${q}": only reconciled rows are dimmed`);
      ok(got.rows.every((r, i) => (r[0] === 'O' ? got.labels[i] === 'Tap to mark cleared//' : r[0] === 'C' ? got.labels[i] === 'Cleared, tap to unclear//' : got.labels[i] === '/Reconciled/')), `${name} "${q}": labels per state`);
    }
    await typeSearch(page, ph, '');
  }
  console.log(`  ${surfChecks} searches compared (${cap} with more than 100 matches, capped at 100)`);
  ok(cap >= 4, 'some searches exceed the cap of 100');

  section('2. one tap = one row, cleared only; row keeps its place; the sheet does not open; balance follows');
  let taps = 0;
  for (const [name, hash, ph, account] of SURFACES) {
    await goto(page, hash);
    for (const q of ['corner market', '12.50', 'e']) {
      await typeSearch(page, ph, q);
      const want = await page.evaluate(oracle, [q, account]);
      const idx = [0, 1, Math.floor(want.rows.length / 2), want.rows.length - 1].filter((v, i, a) => v >= 0 && a.indexOf(v) === i);
      for (const i of idx) {
        const st = want.rows[i][0], id = want.ids[i];
        const before = await snap(page), d0 = await page.evaluate(drawn);
        const tip = await page.evaluate(id => window.QA.db.transactions.get(id).then(t => (t.cleared === 0 && t.tip_pending > 0)), id);
        if (st === 'R') {
          await bubbleAt(page, i).click();
          await page.waitForTimeout(150);
          const after = await snap(page);
          eq(txDiff(before, after), '', `${name} "${q}" row ${i} (reconciled): nothing written`);
          eq((await page.evaluate(drawn)).sheets, 0, `${name} "${q}" row ${i} (reconciled): nothing opened`);
          continue;
        }
        if (tip) continue;   // the tip question has its own section
        taps++;
        await bubbleAt(page, i).click();
        await page.waitForTimeout(200);
        const after = await snap(page), d1 = await page.evaluate(drawn);
        const to = st === 'O' ? 1 : 0;
        eq(txDiff(before, after), `${id}: cleared ${1 - to}→${to}`, `${name} "${q}" row ${i}: what was written`);
        eq(otherTables(before, after), '', `${name} "${q}" row ${i}: other tables`);
        eq(histGrowth(before, after), 1, `${name} "${q}" row ${i}: one History entry`);
        eq(d1.sheets, 0, `${name} "${q}" row ${i}: no sheet opened`);
        eq(d1.noBubble.join('\n'), d0.noBubble.join('\n'), `${name} "${q}" row ${i}: every row keeps its place and words`);
        eq(d1.rows.map(r => r[0]).join(''), d0.rows.map((r, j) => (j === i ? (to ? 'C' : 'O') : r[0])).join(''), `${name} "${q}" row ${i}: only that circle changed`);
        eq(d1.count + ' ' + d1.total, d0.count + ' ' + d0.total, `${name} "${q}" row ${i}: count and total`);
      }
    }
    await typeSearch(page, ph, '');
  }
  console.log(`  ${taps} taps checked`);

  section('2b. the account page\'s Balance and Cleared figures follow a tap made in its search');
  for (const acct of ['chk', 'visa']) {
    const ph = acct === 'chk' ? 'Search Demo Checking…' : 'Search Visa Demo…';
    await goto(page, '#/accounts/' + acct);
    const figs = async () => { await page.waitForTimeout(1300); return page.evaluate(() => [...document.querySelectorAll('.acctstrip .money')].map(e => e.textContent.trim()).join(' / ')); };
    const want = () => page.evaluate(a => window.QA.B.loadAll().then(d => { const t = d.txs.filter(t => t.account_id === a); return window.QA.B.fmt(t.reduce((n, x) => n + x.amount, 0)) + ' / ' + window.QA.B.fmt(t.filter(x => x.cleared).reduce((n, x) => n + x.amount, 0)); }), acct);
    eq(await figs(), await want(), `${acct}: figures before`);
    const f0 = await figs();
    await typeSearch(page, ph, 'demo hardware');
    const o = await page.evaluate(oracle, ['demo hardware', acct]);
    const i = o.rows.findIndex((r, j) => r[0] === 'O' && !/tip/.test(r) && o.ids[j]);
    const tipped = await page.evaluate(id => window.QA.db.transactions.get(id).then(t => t.tip_pending > 0), o.ids[i]);
    const j = tipped ? o.rows.findIndex(r => r[0] === 'C') : i;
    await bubbleAt(page, j).click();
    await page.waitForTimeout(200);
    eq(await figs(), await want(), `${acct}: figures while the search is still showing`);
    await typeSearch(page, ph, '');
    const f1 = await figs();
    eq(f1, await want(), `${acct}: figures after`);
    ok(f1 !== f0 && f1.split(' / ')[0] === f0.split(' / ')[0], `${acct}: Cleared moved, Balance did not (${f0} → ${f1})`);
    const listed = await page.evaluate(() => [...document.querySelectorAll('.txrow')].length);
    ok(listed > 0, `${acct}: the list is back`);
  }

  section('3. where a tap lands: the text opens the transaction and writes nothing; the amount does nothing; edges of the circle');
  await goto(page, '#/accounts');
  await typeSearch(page, 'Search payee, memo, amount…', 'kiosk');
  {
    const want = await page.evaluate(oracle, ['kiosk', null]);
    const i = want.rows.findIndex(r => r[0] !== 'R');
    const row = page.locator('.card .txrow').nth(i);
    const before = await snap(page);
    const bb = await row.locator('.clr').boundingBox(), mb = await row.locator('.main').boundingBox(), rb = await row.boundingBox();
    console.log(`  circle ${Math.round(bb.width)}x${Math.round(bb.height)} css px; gap to the text ${Math.round(mb.x - bb.x - bb.width)} px; row height ${Math.round(rb.height)}`);
    // in the gap between circle and text, and above/below the circle inside the row: nothing happens
    await page.mouse.click(bb.x + bb.width + (mb.x - bb.x - bb.width) / 2, bb.y + bb.height / 2);
    await page.mouse.click(bb.x + bb.width / 2, rb.y + 2);
    await page.waitForTimeout(150);
    eq(txDiff(before, await snap(page)), '', 'gap and row padding: nothing written');
    eq((await page.evaluate(drawn)).sheets, 0, 'gap and row padding: nothing opened');
    await row.locator(':scope > .money').click();
    await page.waitForTimeout(150);
    eq(txDiff(before, await snap(page)), '', 'amount: nothing written');
    await page.mouse.click(mb.x + 1, mb.y + mb.height / 2);   // the text's left edge, next to the circle
    await page.waitForTimeout(400);
    eq(txDiff(before, await snap(page)), '', 'text: nothing written');
    ok(await page.locator('.sheet').count() >= 1, 'text: the transaction sheet opened');
    await page.evaluate(() => history.back()); await page.waitForTimeout(400);
    eq(await page.locator('.sheet').count(), 0, 'sheet closed again');
    // keyboard: the circle is reachable with Tab and works with Enter and Space
    await row.locator('.clr').focus();
    await page.keyboard.press('Enter'); await page.waitForTimeout(200);
    const mid = await snap(page);
    eq(txDiff(before, mid).split(': ')[0], want.ids[i], 'Enter on the circle toggles that row');
    eq(await page.evaluate(() => document.activeElement?.classList.contains('clr')), true, 'the focus stays on a circle after toggling');
    await page.keyboard.press(' '); await page.waitForTimeout(200);
    eq(txDiff(before, await snap(page)), '', 'Space toggles it back');
  }

  section('4. rapid taps on a search circle, against the same on the account page');
  {
    const run = async (where) => {
      await goto(page, '#/accounts/chk');
      if (where === 'search') await typeSearch(page, 'Search Demo Checking…', 'demo cafe'); else { await typeSearch(page, 'Search Demo Checking…', ''); await page.locator('.chip', { hasText: 'Newest' }).click(); }
      await page.waitForTimeout(200);
      const loc = where === 'search' ? page.locator('.card .txrow .clr:not(.c2)').first() : page.locator('.txrow .clr:not(.c2)').first();
      const out = [];
      for (const [n, gap] of [[2, 0], [2, 60], [2, 250], [3, 0], [5, 30]]) {
        const before = await snap(page);
        const b = await loc.boundingBox();
        for (let k = 0; k < n; k++) { await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2); if (gap) await page.waitForTimeout(gap); }
        await page.waitForTimeout(400);
        const after = await snap(page);
        const d = txDiff(before, after);
        out.push(`${n} taps ${gap}ms apart: ${d ? 'flipped' : 'as before'}, ${histGrowth(before, after)} History entries, rows changed ${d.split(' | ').filter(Boolean).length}`);
      }
      return out;
    };
    const s = await run('search'), a = await run('account');
    // Taps in the same instant are compared strictly; with a gap, whether a redraw lands between two taps is a race on
    // both pages (each tap writes the row as last drawn), so those are printed, and only the History count is compared.
    for (let i = 0; i < s.length; i++) {
      console.log('  search : ' + s[i]); console.log('  account: ' + a[i]);
      if (/ 0ms apart/.test(s[i])) eq(s[i], a[i], 'rapid taps: search behaves as the account page');
      else eq(s[i].replace(/: (flipped|as before)/, '').replace(/, rows changed \d/, ''), a[i].replace(/: (flipped|as before)/, '').replace(/, rows changed \d/, ''), 'rapid taps: one History entry per tap on both');
    }
    await goto(page, '#/accounts/chk'); await page.locator('.chip', { hasText: 'Uncleared first' }).click();
  }

  section('5. tip question from a search row: each answer ends as the same answer on the account page');
  {
    const answers = ['Not yet', 'Yes', 'Different', 'Escape', 'Different same'];
    const result = {};
    for (const where of ['search', 'account']) for (const ans of answers) {
      await page.evaluate(generate, 7); await h.reload(page); await quiet(page);
      await goto(page, '#/accounts/visa');
      const tipId = await page.evaluate(() => window.QA.B.loadAll().then(d => d.txs.filter(t => t.account_id === 'visa' && t.cleared === 0 && t.tip_pending > 0 && t.payee === 'Demo Cafe').sort((a, b) => (a.id < b.id ? -1 : 1))[0].id));
      const tipTx = await page.evaluate(id => window.QA.db.transactions.get(id), tipId);
      let loc;
      if (where === 'search') {
        await typeSearch(page, 'Search Visa Demo…', 'demo cafe');
        const o = await page.evaluate(oracle, ['demo cafe', 'visa']);
        loc = bubbleAt(page, o.ids.indexOf(tipId));
        ok(o.ids.indexOf(tipId) >= 0, 'tip row is among the hits');
      } else {
        await page.locator('.chip', { hasText: 'Uncleared' }).first().click(); await page.locator('.chip', { hasText: 'Newest' }).click(); await page.waitForTimeout(200);
        const order = await page.evaluate(() => window.QA.B.loadAll().then(d => d.txs.filter(t => t.account_id === 'visa' && t.cleared === 0).sort(window.QA.B.newestFirst).map(t => t.id)));
        loc = page.locator('.txrow').nth(order.indexOf(tipId)).locator('.clr');
      }
      const before = await snap(page);
      await loc.scrollIntoViewIfNeeded();
      await loc.click(); await page.waitForTimeout(300);
      const sheet = page.locator('.sheet.tipclear');
      eq(await sheet.count(), 1, `${where}/${ans}: the tip question opened`);
      eq(txDiff(before, await snap(page)), '', `${where}/${ans}: nothing written by the tap`);
      const words = await sheet.innerText();
      if (ans === 'Not yet') await sheet.locator('button', { hasText: 'Not yet' }).click();
      if (ans === 'Escape') await page.evaluate(() => history.back());
      if (ans === 'Yes') await sheet.locator('button', { hasText: 'Yes, it shows' }).click();
      if (ans.startsWith('Different')) {
        await sheet.locator('button', { hasText: 'different amount' }).click();
        await sheet.locator('input').fill(ans === 'Different' ? '31.07' : (Math.abs(tipTx.amount) / 100).toFixed(2));
        await sheet.locator('button', { hasText: 'Save and clear' }).click();
      }
      await page.waitForTimeout(500);
      eq(await page.locator('.sheet.tipclear').count(), 0, `${where}/${ans}: the question closed`);
      const after = await snap(page);
      const toast = await page.evaluate(() => [...document.querySelectorAll('.toast')].map(t => t.textContent.trim()).join(';'));
      result[where + '/' + ans] = [txDiff(before, after), otherTables(before, after), histGrowth(before, after), words.replace(/\s+/g, ' '), toast, after.transactions].join(' ## ');
      if (where === 'search') {
        const o = await page.evaluate(oracle, ['demo cafe', 'visa']), d = await page.evaluate(drawn);
        eq(d.rows.join('\n'), o.rows.join('\n'), `${where}/${ans}: the search list afterwards matches what is stored`);
      }
    }
    for (const ans of answers) {
      eq(result['search/' + ans], result['account/' + ans], `tip "${ans}": search ends as the account page does`);
      console.log(`  ${ans}: ${result['search/' + ans].split(' ## ').slice(0, 3).join(' ; ')}`);
    }
    ok(/cleared 0→1,tip_pending 300→0$/.test(result['search/Yes'].split(' ## ')[0]), 'Yes: cleared and tip only');
    eq(result['search/Not yet'].split(' ## ')[0], '', 'Not yet: nothing');
    eq(result['search/Escape'].split(' ## ')[0], '', 'Escape: nothing');
    ok(/amount -?\d+→-3107,cleared 0→1,tip_pending 300→0$/.test(result['search/Different'].split(' ## ')[0]), 'Different amount: amount, cleared, tip: ' + result['search/Different'].split(' ## ')[0]);
  }

  section('6. category sheet in desktop Chromium: focus on open, filter by typing, trap, focus back on close');
  {
    await page.evaluate(generate, 7); await h.reload(page); await quiet(page);
    await goto(page, '#/budget');
    await page.locator('.fab').click(); await page.waitForTimeout(500);
    const btn = page.locator('.sheet .catbtn').first();
    eq(await btn.count(), 1, 'Quick add has a category button');
    await btn.click(); await page.waitForTimeout(300);
    eq(await page.evaluate(() => document.activeElement?.className), 'catsearch', 'the search field has the focus on open');
    await page.keyboard.type('fu'); await page.waitForTimeout(100);
    eq(await page.evaluate(() => [...document.querySelectorAll('.catsheet .ctile .nm')].map(e => e.textContent.replace(/^[^\p{L}]+/u, '')).join(',')), 'Fuel', 'typing without a click filters');
    // Tab many times: the focus never leaves the sheet
    let out = 0; const seen = new Set();
    for (let i = 0; i < 14; i++) { await page.keyboard.press('Tab'); const w = await page.evaluate(() => [!!document.activeElement?.closest('.catsheet'), document.activeElement?.tagName + '.' + document.activeElement?.className]); if (!w[0]) out++; seen.add(w[1]); }
    for (let i = 0; i < 6; i++) { await page.keyboard.press('Shift+Tab'); if (!await page.evaluate(() => !!document.activeElement?.closest('.catsheet'))) out++; }
    eq(out, 0, 'Tab and Shift+Tab stay inside the category sheet');
    console.log('  Tab reached: ' + [...seen].join(' , '));
    await page.evaluate(() => history.back()); await page.waitForTimeout(350);
    eq(await page.locator('.catsheet').count(), 0, 'Back closes the category sheet');
    ok(await page.locator('.sheet').count() >= 1, 'the transaction sheet is still open');
    eq(await page.evaluate(() => document.activeElement?.classList.contains('catbtn')), true, 'focus is back on the category button (Back)');
    await btn.click(); await page.waitForTimeout(300);
    await page.locator('.catsheet button', { hasText: 'Close' }).click(); await page.waitForTimeout(350);
    eq(await page.evaluate(() => document.activeElement?.classList.contains('catbtn')), true, 'focus is back on the category button (Close)');
    await btn.click(); await page.waitForTimeout(300);
    eq(await page.evaluate(() => document.querySelector('.catsearch').value), '', 'opened again: empty search');
    eq(await page.evaluate(() => document.activeElement?.className), 'catsearch', 'opened again: focused again');
    await page.keyboard.type('groc'); await page.waitForTimeout(100);
    await page.locator('.catsheet .ctile').first().click(); await page.waitForTimeout(350);
    eq(await page.locator('.catsheet').count(), 0, 'picking closes it');
    ok(/Groceries/.test(await btn.innerText()), 'the button shows the choice');
    eq(await page.evaluate(() => document.activeElement?.classList.contains('catbtn')), true, 'focus is back on the category button (pick)');
    await page.evaluate(() => history.back()); await page.waitForTimeout(400);
  }

  section('6b. category sheet height: held while the list filters, measured again when the list itself changes');
  {
    const vp = page.viewportSize();
    await page.setViewportSize({ width: 393, height: 825 });
    await page.evaluate(generate, 7); await h.reload(page); await quiet(page);
    await goto(page, '#/budget');
    await page.locator('.fab').click(); await page.waitForTimeout(500);
    const btn = page.locator('.sheet .catbtn').first();
    // Numbers only: the sheet, its field, its list, and how tall the sheet would be with nothing holding it.
    const m = () => page.evaluate(() => {
      const cs = document.querySelector('.catsheet'), f = cs.querySelector('.catsearch'), sc = cs.querySelector('.catscroll');
      const b = cs.getBoundingClientRect(), fb = f.getBoundingClientRect(), sb = sc.getBoundingClientRect();
      const kids = [...sc.children], last = kids.length ? kids[kids.length - 1].getBoundingClientRect() : sb;
      return { top: Math.round(b.top), bottom: Math.round(b.bottom), h: Math.round(b.height), styleH: parseInt(cs.style.height) || 0, fieldY: Math.round(fb.top * 10) / 10,
        listBottom: Math.round(sb.bottom), over: sc.scrollHeight - sc.clientHeight, st: Math.round(sc.scrollTop), tiles: cs.querySelectorAll('.ctile').length,
        gap: Math.round(sb.bottom - (last.bottom - sc.scrollTop + sc.scrollTop)), vh: innerHeight };
    });
    const sane = (x, label) => {
      ok(x.top >= 0, `${label}: the sheet starts on the screen (top ${x.top})`);
      ok(x.bottom <= x.vh + 1, `${label}: the sheet ends on the screen (bottom ${x.bottom} of ${x.vh})`);
      ok(x.h <= Math.ceil(x.vh * 0.92) + 1, `${label}: no taller than 92% of the page (${x.h} of ${x.vh})`);
      ok(x.listBottom <= x.bottom + 1, `${label}: the list ends inside the sheet`);
    };
    const lastReachable = () => page.evaluate(() => { const sc = document.querySelector('.catscroll'); sc.scrollTop = 1e6; const t = [...sc.querySelectorAll('.ctile')].pop(); if (!t) return true; const b = t.getBoundingClientRect(), s = sc.getBoundingClientRect(); const okk = b.bottom <= s.bottom + 1 && b.top >= s.top - 1 && s.bottom <= innerHeight + 1; sc.scrollTop = 0; return okk; });

    await btn.click(); await page.waitForTimeout(300);
    const short0 = await m(); sane(short0, 'short list');
    ok(short0.styleH > 0, 'the sheet carries a measured height');
    ok(short0.h < short0.vh * 0.92 - 20, `a short list opens as a short sheet (${short0.h} of ${short0.vh})`);
    ok(short0.over <= 1, 'short list: nothing to scroll');
    await page.keyboard.type('fu'); await page.waitForTimeout(120);
    const short1 = await m(); eq(short1.fieldY, short0.fieldY, 'short list: the field stays put while filtering'); eq(short1.h, short0.h, 'short list: the sheet keeps its height while filtering');
    await page.keyboard.type('zzz'); await page.waitForTimeout(120);
    eq((await m()).fieldY, short0.fieldY, 'short list: the field stays put with no match');

    // "sync" while filtered: sixty more categories arrive. The (short) held height must not cut the matches off.
    await page.evaluate(async () => { const { store } = window.QA; await store.putMany('categories', Array.from({ length: 60 }, (_, i) => ({ id: 'qa' + i, group_id: 'g', name: 'Demo fuzzz ' + (i + 1), sort: 10 + i })), 'qa sync'); });
    await page.waitForTimeout(400);
    const f1 = await m(); sane(f1, 'grown while filtered');
    eq(f1.tiles, 60, 'the new categories match the search already typed');
    ok(await lastReachable(), 'grown while filtered: the last match can be scrolled into view');
    notes.push(`list grown from ${short0.tiles} to 60+ tiles while a search was typed: sheet stays ${f1.h} px of ${f1.vh} (the height measured for the short list) until the search is cleared`);
    for (let i = 0; i < 5; i++) await page.keyboard.press('Backspace'); await page.waitForTimeout(200);
    const long0 = await m(); sane(long0, 'long list after clearing');
    ok(long0.h > short0.h + 100, `cleared: measured again for the longer list (${short0.h} to ${long0.h})`);
    ok(long0.over > 100, 'long list scrolls'); ok(await lastReachable(), 'long list: the last tile can be scrolled into view');

    // the list scrolled part way, then the page changes height (keyboard hidden or shown): where is the list?
    await page.evaluate(() => { document.querySelector('.catscroll').scrollTop = 600; }); await page.waitForTimeout(100);
    const before = (await m()).st;
    await page.setViewportSize({ width: 393, height: 546 }); await page.waitForTimeout(300);
    const kb = await m(); sane(kb, 'page made shorter (as by the keyboard)');
    await page.setViewportSize({ width: 393, height: 825 }); await page.waitForTimeout(300);
    const after = await m(); sane(after, 'page tall again');
    notes.push(`list scrolled to ${before}, page height 825 to 546 to 825: list at ${kb.st}, then ${after.st}`);
    ok(kb.st >= before - 2 && after.st >= before - 2, `a change of page height keeps the place in the list (was ${before}, then ${kb.st}, then ${after.st})`);

    // the list scrolled part way, then other data arrives (a transaction: the list itself is the same)
    await page.evaluate(() => { document.querySelector('.catscroll').scrollTop = 600; }); await page.waitForTimeout(100);
    await page.evaluate(async () => { const { store, B } = window.QA; await store.put('transactions', { id: 'qa-sync-tx', account_id: 'chk', amount: -100, date: B.today(), category_id: 'groc', payee: 'Kiosk', memo: '', cleared: 0 }); });
    await page.waitForTimeout(400);
    const afterTx = await m();
    notes.push(`list scrolled to 600, a transaction saved elsewhere: list at ${afterTx.st}`);
    ok(afterTx.st >= 598, `a transaction arriving keeps the place in the list (at ${afterTx.st})`);

    // unfiltered: most categories hidden by "sync": the sheet shrinks to the short list, no band left over
    await page.evaluate(async () => { const { store } = window.QA; await store.putMany('categories', Array.from({ length: 60 }, (_, i) => ({ id: 'qa' + i, group_id: 'g', name: 'Demo fuzzz ' + (i + 1), sort: 10 + i, hidden: 1 })), 'qa sync'); });
    await page.waitForTimeout(400);
    const short2 = await m(); sane(short2, 'shrunk while open');
    ok(Math.abs(short2.h - short0.h) <= 2, `hidden while open: the sheet is as short as it first was (${short2.h}, first ${short0.h})`);
    // and renamed long while open
    await page.evaluate(async () => { const { store } = window.QA; await store.put('categories', { id: 'fuel', group_id: 'g', name: 'Fuel for the demo car and the demo van and the demo scooter and the demo boat', sort: 1 }); });
    await page.waitForTimeout(400);
    const ren = await m(); sane(ren, 'renamed while open'); ok(await lastReachable(), 'renamed while open: last tile in view');
    eq(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.querySelector('.catsheet').scrollWidth <= document.querySelector('.catsheet').clientWidth), true, 'a very long name does not widen the sheet');
    await page.locator('.catsheet button', { hasText: 'Close' }).click(); await page.waitForTimeout(350);

    // opened again after the list changed: a fresh measurement
    await page.evaluate(async () => { const { store } = window.QA; await store.putMany('categories', Array.from({ length: 60 }, (_, i) => ({ id: 'qa' + i, group_id: 'g', name: 'Demo fuzzz ' + (i + 1), sort: 10 + i, hidden: 0 })), 'qa sync'); });
    await page.waitForTimeout(300);
    await btn.click(); await page.waitForTimeout(300);
    const long1 = await m(); sane(long1, 'long list, opened again'); ok(long1.styleH > short0.styleH + 100, 'opened again: measured for the long list');
    await page.locator('.catsheet button', { hasText: 'Close' }).click(); await page.waitForTimeout(350);
    await page.evaluate(() => history.back()); await page.waitForTimeout(400);
    await page.setViewportSize(vp);
  }

  // -------------------------------------------------------------------------------------------------------
  if (process.env.QA_BASE) {
    hb = await harness({ root: process.env.QA_BASE });
    const base = await openApp(hb);
    const both = async f => [await f(page), await f(base)];
    await page.evaluate(generate, 7); await h.reload(page); await quiet(page);

    section('7. account page against the previous release: same rows, select mode, taps, tip question, reconcile');
    const list = p => p.evaluate(() => [...document.querySelectorAll('.shell main > div:not(.card):not(.search):not(.chips):not(.strip) > div')].map(d => d.outerHTML).join('\n'));
    // The page as drawn: tags, attributes in a fixed order and text. Left out: an empty style attribute, and the
    // classes a figure carries only while it counts up or down (roll-*).
    const listAll = p => p.evaluate(() => {
      const ser = n => {
        if (n.nodeType === 3) return n.data;
        if (n.nodeType !== 1) return '';
        const at = [...n.attributes].map(a => [a.name, a.name === 'class' ? a.value.split(/\s+/).filter(c => c && !/^roll-/.test(c)).join(' ') : a.value]).filter(([k, v]) => !(k === 'style' && !v.trim())).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => ` ${k}="${v}"`).join('');
        const extra = n.tagName === 'INPUT' ? ` :checked=${n.checked} :value=${n.value}` : '';
        return `<${n.tagName.toLowerCase()}${at}${extra}>` + [...n.childNodes].map(ser).join('') + `</${n.tagName.toLowerCase()}>`;
      };
      return ser(document.querySelector('main') || document.body);
    });
    let cmp = 0;
    const where = (a, b) => { let i = 0; while (i < a.length && a[i] === b[i]) i++; return ` at ${i}: "${a.slice(Math.max(0, i - 80), i + 120)}" vs "${b.slice(Math.max(0, i - 80), i + 120)}"`; };
    for (const acct of ['chk', 'visa', 'sav']) {
      await both(p => goto(p, '#/accounts/' + acct));
      for (const chip of ['Uncleared', 'This month', acct === 'visa' ? 'Payments' : 'Transfers', 'All', 'Newest', 'Largest', 'Uncleared first']) {
        await both(async p => { await p.locator('.chips .chip', { hasText: chip }).first().click(); await p.waitForTimeout(1300); });
        const [a, b] = await both(listAll);
        cmp++; ok(a === b, `${acct} / ${chip}: page differs from the previous release` + where(a, b));
        if (!(acct === 'sav' && chip === 'Transfers')) ok(a.includes('class="clr'), `${acct} / ${chip}: circles drawn`);
      }
      await both(async p => { await p.locator('.chips .chip', { hasText: 'All' }).first().click(); });
      // select mode: checkboxes replace circles
      await both(async p => { await p.locator('.chips .chip', { hasText: 'Select' }).first().click(); await p.waitForTimeout(200); });
      let [a, b] = await both(listAll);
      cmp++; ok(a === b, `${acct} select mode: differs`);
      ok(!a.includes('class="clr') && a.includes('selbox'), `${acct} select mode: checkboxes, no circles`);
      await both(async p => { await p.locator('.txrow .main').nth(1).click(); await p.locator('.txrow .selbox').nth(3).click(); await p.waitForTimeout(200); });
      [a, b] = await both(listAll);
      cmp++; ok(a === b, `${acct} select mode with two selected: differs`);
      ok(/2 selected/.test(a), `${acct}: two selected`);
      await both(async p => { await p.locator('.selbar button', { hasText: /^Unclear$/ }).click(); await p.waitForTimeout(400); });
      const [sa, sb] = await both(p => p.evaluate(() => window.QA.raw({ times: false }).then(r => r.transactions + ' ## ' + JSON.parse(r.history).filter(x => x.tbl === 'transactions').map(x => { const { seq, batch, ...y } = x; return JSON.stringify(y); }).join(';') + ' ## ' + JSON.parse(r.history).length)));
      cmp++; ok(sa === sb, `${acct} select → Unclear: stored rows differ` + where(sa, sb));
      [a, b] = await both(async p => { await p.waitForTimeout(1300); return listAll(p); });
      cmp++; ok(a === b, `${acct} after Unclear: differs` + where(a, b));
      // taps on the first six circles
      for (let i = 0; i < 6; i++) {
        await both(async p => { const l = p.locator('.txrow .clr').nth(i * 3); await l.scrollIntoViewIfNeeded(); await l.click(); await p.waitForTimeout(250); if (await p.locator('.sheet.tipclear').count()) { await p.locator('.sheet.tipclear button', { hasText: i % 2 ? 'Not yet' : 'Yes, it shows' }).click(); await p.waitForTimeout(300); } });
        const [x, y] = await both(p => p.evaluate(() => window.QA.raw({ times: false }).then(r => r.transactions + ' ## ' + JSON.parse(r.history).filter(x => x.tbl === 'transactions').map(x => { const { seq, batch, ...y } = x; return JSON.stringify(y); }).join(';') + ' ## ' + JSON.parse(r.history).length)));
        cmp++; ok(x === y, `${acct} tap ${i}: stored rows differ` + where(x, y));
      }
      [a, b] = await both(async p => { await p.waitForTimeout(1300); return listAll(p); });
      cmp++; ok(a === b, `${acct} after taps: differs` + where(a, b));
    }
    // reconcile on Demo Checking
    await both(p => goto(p, '#/accounts/chk'));
    await both(async p => { await p.locator('button', { hasText: /^Reconcile$/ }).first().click(); await p.waitForTimeout(400); });
    let [ra, rb] = await both(listAll);
    cmp++; ok(ra === rb, 'reconcile panel open: differs' + where(ra, rb));
    const recText = await page.evaluate(() => document.querySelector('main')?.innerText.slice(0, 600));
    notes.push('reconcile panel: ' + recText.replace(/\s+/g, ' ').slice(0, 300));
    // off by an amount, circles tapped during reconcile, an adjustment, then the matching balance and Finish
    const stored = p => p.evaluate(() => window.QA.raw({ times: false }).then(r => r.transactions.replace(/"id":"00000000-[^"]*"/g, '"id":"(new)"') + ' ## ' + r.accounts.replace(/"reconciled_at":\d+/g, '"reconciled_at":T')));
    await both(async p => { await p.locator('.card.form input.money').fill('100.00'); await p.waitForTimeout(300); });
    [ra, rb] = await both(listAll); cmp++; ok(ra === rb && /Off by/.test(ra), 'reconcile, off by an amount: differs' + where(ra, rb));
    for (const i of [0, 4, 9]) await both(async p => { const l = p.locator('.txrow .clr').nth(i); await l.scrollIntoViewIfNeeded(); await l.click(); await p.waitForTimeout(300); });
    let [qa, qb] = await both(stored); cmp++; ok(qa === qb, 'reconcile, three circles tapped: stored rows differ' + where(qa, qb));
    await both(async p => { await p.locator('.card.form button', { hasText: 'adjustment' }).click(); await p.waitForTimeout(600); });
    [qa, qb] = await both(stored); cmp++; ok(qa === qb, 'reconcile, adjustment added: stored rows differ' + where(qa, qb));
    [ra, rb] = await both(async p => { await p.waitForTimeout(1300); return listAll(p); }); cmp++; ok(ra === rb && /Matches/.test(ra), 'reconcile, after the adjustment: differs' + where(ra, rb));
    await both(async p => { await p.locator('.card.form button', { hasText: /^Finish$/ }).click(); await p.locator('.card.form').waitFor({ state: 'detached', timeout: 30000 }); await p.waitForTimeout(500); });
    [qa, qb] = await both(stored); cmp++; ok(qa === qb, 'reconcile, finished: stored rows differ' + where(qa, qb));
    ok(!/"cleared":1/.test(JSON.stringify(JSON.parse(qa.split(' ## ')[0]).filter(t => t.account_id === 'chk'))), 'reconcile, finished: every cleared row of the account is locked');
    [ra, rb] = await both(async p => { await p.waitForTimeout(1300); return listAll(p); }); cmp++; ok(ra === rb, 'reconcile, finished: page differs' + where(ra, rb));
    // this build only: the account's search during a reconcile shows locked rows as R, and they take no tap
    await page.locator('button', { hasText: /^Reconcile$/ }).first().click(); await page.waitForTimeout(300);
    await typeSearch(page, 'Search Demo Checking…', 'corner');
    { const o = await page.evaluate(oracle, ['corner', 'chk']), d = await page.evaluate(drawn);
      eq(d.rows.join('\n'), o.rows.join('\n'), 'search during a reconcile: rows and circles');
      ok(await page.locator('.card.form').count() === 1, 'the reconcile card stays while searching');
      const i = o.rows.findIndex(r => r[0] === 'O'), before = await snap(page);
      const c0 = await page.evaluate(() => document.querySelector('.card.form .head b.money')?.textContent);
      await bubbleAt(page, i).click(); await page.waitForTimeout(400);
      eq(txDiff(before, await snap(page)), `${o.ids[i]}: cleared 0→1`, 'search during a reconcile: a tap clears that row');
      const c1 = await page.evaluate(() => document.querySelector('.card.form .head b.money')?.textContent);
      ok(c0 !== c1, `the reconcile card's "Cleared in app" follows (${c0} → ${c1})`);
      await bubbleAt(page, i).click(); await page.waitForTimeout(300); }
    await typeSearch(page, 'Search Demo Checking…', '');
    // this build only: select mode, then a search: the hits have circles, the selection is untouched
    await page.locator('.card.form button', { hasText: 'Cancel' }).click();
    await page.locator('.chips .chip', { hasText: 'Select' }).first().click(); await page.locator('.txrow .selbox').nth(0).click(); await page.waitForTimeout(200);
    await typeSearch(page, 'Search Demo Checking…', 'kiosk');
    notes.push('select mode + search: ' + await page.evaluate(() => `${document.querySelectorAll('.card .txrow .clr').length} circles, ${document.querySelectorAll('.txrow .selbox').length} checkboxes, selection bar "${document.querySelector('.selbar b')?.textContent || 'none'}", header button "${document.querySelector('.acctacts .white')?.textContent}"`));
    await typeSearch(page, 'Search Demo Checking…', '');
    console.log(`  ${cmp} comparisons with the previous release`);

    section('8. tab-level searches against the previous release: same hits, words, count and total (circle aside)');
    let tabs = 0;
    for (const [name, hash, ph, account] of SURFACES.filter(s => !s[3])) {
      await both(p => goto(p, hash));
      for (const q of TERMS.filter(t => t.trim())) {
        await both(p => typeSearch(p, ph, q));
        const [a, b] = await both(p => p.evaluate(drawn));
        tabs++;
        eq(a.noBubble.join('\n'), b.noBubble.join('\n'), `${name} "${q}": same hits as before`);
        eq(a.count + a.total, b.count + b.total, `${name} "${q}": same count and total as before`);
        ok(b.rows.every(r => r.startsWith('none|')), `${name} "${q}": the previous release had no circle`);
      }
      await both(p => typeSearch(p, ph, ''));
    }
    // and inside an account the previous release leaks; the new one does not
    await both(p => goto(p, '#/accounts/chk'));
    let leaks = 0;
    for (const q of TERMS.filter(t => t.trim())) {
      await both(p => typeSearch(p, 'Search Demo Checking…', q));
      const [a, b] = await both(p => p.evaluate(drawn));
      if (b.noBubble.some(r => !r.includes(' · Demo Checking'))) leaks++;
      ok(a.noBubble.every(r => r.includes(' · Demo Checking')), `inside Demo Checking "${q}": a hit from another account`);
    }
    console.log(`  ${tabs} tab-level searches the same as before; inside Demo Checking the previous release listed other accounts for ${leaks} of ${TERMS.filter(t => t.trim()).length} terms, this one for none`);
    ok(leaks > 0, 'the previous release shows the leak (the comparison has teeth)');

    section('9. category sheet against the previous release: same markup, only the focus differs');
    const sheetHtml = async p => {
      await goto(p, '#/budget');
      await p.locator('.fab').click(); await p.waitForTimeout(500);
      await p.locator('.sheet .catbtn').first().click(); await p.waitForTimeout(300);
      const r = await p.evaluate(() => [document.querySelector('.catsheet').outerHTML, document.activeElement?.className || document.activeElement?.tagName]);
      await p.evaluate(() => history.back()); await p.waitForTimeout(300); await p.evaluate(() => history.back()); await p.waitForTimeout(300);
      return r;
    };
    const [na, nb] = await both(sheetHtml);
    // The list scrolled part way; then the page's height changes (keyboard), then a transaction is written.
    const keepPlace = async p => {
      const vp = p.viewportSize();
      await p.setViewportSize({ width: 393, height: 825 });
      await p.evaluate(async () => { const { store } = window.QA; await store.putMany('categories', Array.from({ length: 60 }, (_, i) => ({ id: 'qb' + i, group_id: 'g', name: 'Demo extra ' + (i + 1), sort: 10 + i })), 'qa sync'); });
      await goto(p, '#/budget');
      await p.locator('.fab').click(); await p.waitForTimeout(500);
      await p.locator('.sheet .catbtn').first().click(); await p.waitForTimeout(300);
      const set = () => p.evaluate(() => { document.querySelector('.catscroll').scrollTop = 600; }), st = () => p.evaluate(() => Math.round(document.querySelector('.catscroll').scrollTop));
      const r = [];
      await set(); await p.setViewportSize({ width: 393, height: 546 }); await p.waitForTimeout(300); r.push(await st());
      await set(); await p.setViewportSize({ width: 393, height: 825 }); await p.waitForTimeout(300); r.push(await st());
      await set(); await p.evaluate(async () => { const { store, B } = window.QA; await store.put('transactions', { id: 'qb-sync-tx', account_id: 'chk', amount: -100, date: B.today(), category_id: 'groc', payee: 'Kiosk', memo: '', cleared: 0 }); }); await p.waitForTimeout(400); r.push(await st());
      await p.evaluate(() => history.back()); await p.waitForTimeout(300); await p.evaluate(() => history.back()); await p.waitForTimeout(300);
      await p.setViewportSize(vp);
      return r.join(',');
    };
    const [ka, kb] = await both(keepPlace);
    notes.push(`list scrolled to 600, then page shorter / page taller / a transaction written: this build at ${ka}; previous release at ${kb}`);
    eq(kb, '600,600,600', 'previous release keeps the place in the list (the comparison has teeth)');
    eq(ka, kb, 'the list keeps its place as the previous release did');
    // The sheet now carries the height measured for its whole list (an inline style); nothing else may differ.
    const openTag = x => x.slice(0, x.indexOf('>') + 1);
    const noHeight = x => openTag(x).replace(/ style="height: \d+px;"/, '') + x.slice(x.indexOf('>') + 1);
    ok(/ style="height: \d+px;"/.test(openTag(na[0])) && !/style=/.test(openTag(nb[0])), 'this build: the sheet carries its measured height (and the previous release none)');
    ok(noHeight(na[0]) === nb[0], 'category sheet markup differs from the previous release (beyond the measured height)');
    eq(na[1], 'catsearch', 'this build: the field has the focus');
    notes.push('previous release: focus on open was on "' + nb[1] + '"');
  }
} catch (e) {
  fails.push('script error: ' + (e.stack || e.message).slice(0, 1200)); console.log(e);
} finally {
  await h.close(); if (hb) await hb.close();
}
console.log('\n' + notes.map(n => 'note: ' + n).join('\n'));
console.log(`\n${checks} checks, ${fails.length} failed`);
for (const f of fails.slice(0, 40)) console.log('FAIL ' + f.slice(0, 700));
process.exit(Math.min(fails.length, 100));
