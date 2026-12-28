// QA: when saves succeed nothing may change. Random sequences of ordinary writes (transactions, edits,
// deletes, assignments, transfers, imports, batch edits, Undo, Redo, category and account edits, settings,
// scheduled bills, rules, Covers, month-end rolls, refused amounts), on real IndexedDB in headless Chromium,
// data layer only (no screens, so nothing else writes), as a browser copy whose sync cannot reach a server
// (the outbox fills). After EVERY step: in-memory rows (store.liveRows) = storage read through a second raw
// connection. At the end: a digest of storage, History and the outbox (times and random batch ids left out;
// ids are made the same on every run). Run for two copies of budget/web, the digests and every step's
// outcome must be identical.
//   node test/qa-rollback-random.browser.mjs <budget/web A> <budget/web B> [steps] [seeds]
import { harness } from './qa-rollback-lib.mjs';
import { resolve } from 'node:path';

const roots = [process.argv[2], process.argv[3]].filter(Boolean).map(r => resolve(r));
const STEPS = Number(process.argv[4]) || 400, SEEDS = (process.argv[5] || '1,2,3').split(',').map(Number);

async function runIn(root, seed, steps) {
  const h = await harness({ root, apiPort: 9 });
  try {
    const ctx = await h.context({ native: false });
    const page = await h.blank(ctx);
    return await page.evaluate(async ({ seed, steps }) => {
      const QA = window.QA, { store, B, F, db } = QA, M = QA.M, P1 = QA.P1, N1 = B.addMonths(M, 1);
      let s = seed >>> 0; const rnd = () => { s += 0x6D2B79F5; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
      const int = n => Math.floor(rnd() * n), pick = a => a[int(a.length)];
      await QA.seed();
      await store.setPref('roll_card_overspending', '1');
      const accts = ['chk', 'sav', 'visa'], cats = ['groc', 'fuel', 'pay'], months = [P1, M, N1];
      const payees = ['Demo Shop', 'Demo Cafe', 'Sample Fuel Stop', 'Café Ünïcode 🍞', 'تجربة', 'x'.repeat(3000), ''];
      let k = 0; const txIds = ['t2', 't3']; const out = []; let memBad = 0, firstBad = null;
      const amount = () => (rnd() < 0.8 ? -1 : 1) * (1 + int(30000));
      const day = () => pick(months) + '-' + String(1 + int(28)).padStart(2, '0');
      const OPS = [
        [14, 'add', async () => { const id = 'x' + (++k); txIds.push(id); await store.put('transactions', QA.tx(id, pick(accts), amount(), day(), rnd() < 0.85 ? pick(cats) : null, pick(payees))); }],
        [8, 'edit', async () => { const r = await db.transactions.get(pick(txIds)); if (r) await store.put('transactions', { ...r, amount: amount(), payee: pick(payees), category_id: pick(cats) }); }],
        [4, 'delete', async () => { await store.remove('transactions', pick(txIds)); }],
        [2, 'restore', async () => { await store.restore('transactions', pick(txIds)); }],
        [12, 'assign', async () => { await store.assign(pick(cats), pick(months), int(60000)); }],
        [5, 'transfer', async () => { const a = pick(accts), b = pick(accts.filter(x => x !== a)); await store.transfer({ from_account_id: a, to_account_id: b, amount: 1 + int(40000), date: day() }); }],
        [4, 'import', async () => { const n = 5 + int(40); const rows = []; for (let i = 0; i < n; i++) { const id = 'x' + (++k); txIds.push(id); rows.push(QA.tx(id, pick(accts), amount(), day(), pick(cats), 'Demo Import')); } await store.putMany('transactions', rows, `CSV import (${n})`); }],
        [3, 'batch edit', async () => { store.beginBatch('Batch edit'); try { for (let i = 0; i < 3; i++) { const r = await db.transactions.get(pick(txIds)); if (r) await store.put('transactions', { ...r, cleared: 1, memo: 'batch' }); } } finally { store.endBatch(); } }],
        [7, 'undo', async () => { const l = await store.historyList(5); const top = l.find(x => !x.undone); if (top) await store.undoBatch(top.batch); }],
        [4, 'redo', async () => { await store.redo(); }],
        [3, 'category', async () => { const r = rnd(); if (r < 0.4) { const id = 'cat' + (++k); cats.push(id); await store.put('categories', { id, group_id: 'g', name: 'Demo category ' + k, sort: k }); } else if (r < 0.8) { const c = await db.categories.get(pick(cats)); await store.put('categories', { ...c, name: 'Renamed ' + (++k), target: rnd() < 0.5 ? int(50000) : null }); } else if (cats.length > 4) { const id = cats.pop(); await store.remove('categories', id); } }],
        [2, 'account', async () => { if (rnd() < 0.3) { const id = 'acct' + (++k); accts.push(id); await store.put('accounts', { id, name: rnd() < 0.5 ? 'Gold Demo ' + k : 'Store card ' + k, type: 'credit', on_budget: 1, sort: k }); } else { const a = await db.accounts.get(pick(accts)); await store.put('accounts', { ...a, name: a.name.slice(0, 20) + '*' }); } }],
        [5, 'setting', async () => { await store.setPref(pick(['demo:a', 'demo:b', 'pay:schedule', 'debt:strategy', 'icon:groc']), String(int(1000))); }],
        [2, 'scheduled', async () => { await store.put('scheduled', { id: 's' + (1 + int(5)), account_id: pick(accts), payee: 'Demo Bill', amount: -int(20000), next_date: day(), freq: 'monthly', category_id: pick(cats) }); }],
        [1, 'rule', async () => { await store.put('payee_rules', { id: 'r' + (1 + int(4)), match: 'demo ' + int(9), category_id: pick(cats) }); }],
        [6, 'cover', async () => { const d = await B.loadAll(), v = B.monthView(d, M), rows = v.groups.flatMap(g => g.rows); const over = rows.filter(r => r.available < 0), src = rows.filter(r => r.available > 0); if (!over.length) return 'none';
          const parts = []; if (src.length) parts.push({ src: src[0].id, amount: Math.min(src[0].available, 1 + int(5000)) }); parts.push({ src: 'rta', amount: 1 + int(5000) }); if (src.length > 1) parts.push({ src: src[1].id, amount: Math.min(src[1].available, 1 + int(3000)) });
          return 'covered ' + await F.coverFromMany(d, M, [over[0].id], parts, 'Covered ' + over[0].name); }],
        [2, 'roll', async () => { const d = await B.loadAll(); const { plan } = F.planRoll(d, P1, P1, 'pay'); if (!plan.length) return 'none'; await F.applyRoll(plan, 'pay', 'Card payoff'); return 'rolled ' + plan[0].total; }],
        [1, 'auto roll', async () => { const r = await F.autoRoll(await B.loadAll()); return 'rolled ' + r.rolled; }],
        [1, 'refused amount', async () => { await store.put('transactions', QA.tx('bad' + (++k), 'chk', NaN, day(), 'groc')); }],
        [1, 'refused assign', async () => { await store.assign('groc', M, 'abc'); }],
      ];
      const total = OPS.reduce((t, o) => t + o[0], 0);
      const t0 = performance.now();
      for (let i = 0; i < steps; i++) {
        let w = int(total), op = OPS[0]; for (const o of OPS) { if (w < o[0]) { op = o; break; } w -= o[0]; }
        let res; try { res = (await op[2]()) || 'ok'; } catch (e) { res = 'threw ' + (e && e.name) + ' ' + String(e && e.message).slice(0, 60); }
        out.push(op[1] + ':' + res);
        const d = QA.diff(await QA.mem(), await QA.raw());
        if (d.length) { memBad++; firstBad ||= `step ${i} (${op[1]}: ${res}): ${d.join(',')}`; }
      }
      const ms = Math.round(performance.now() - t0);
      const r = await QA.raw({ times: false });
      const sha = async t => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)))].slice(0, 6).map(b => b.toString(16).padStart(2, '0')).join('');
      const dig = {}; for (const key of Object.keys(r).sort()) dig[key] = await sha(r[key]);
      const kinds = {}; for (const o of out) { const key = o.split(':')[0] + (o.includes('threw') ? ' (threw)' : ''); kinds[key] = (kinds[key] || 0) + 1; }
      return { memBad, firstBad, dig, steps: await sha(out.join('|')), threw: out.filter(o => o.includes('threw')).map(o => o.slice(0, 70)).filter((x, i, a) => a.indexOf(x) === i).slice(0, 6), kinds, rows: JSON.parse(r.transactions).length, history: JSON.parse(r.history).length, outbox: JSON.parse(r.outbox).length, unhandled: window.__unhandled.length, ms };
    }, { seed, steps });
  } finally { await h.close(); }
}

let bad = 0, checked = 0;
for (const seed of SEEDS) {
  const res = [];
  for (const root of roots) res.push(await runIn(root, seed, STEPS));
  for (const [i, r] of res.entries()) {
    checked += STEPS; bad += r.memBad;
    console.log(`seed ${seed} ${roots[i]}: ${STEPS} steps in ${r.ms} ms; steps where in-memory != storage: ${r.memBad}${r.firstBad ? ' (first: ' + r.firstBad + ')' : ''}; ends with ${r.rows} live transactions, History ${r.history}, outbox ${r.outbox}; unhandled rejections ${r.unhandled}`);
    if (r.unhandled) bad++;
  }
  console.log('  kinds: ' + Object.entries(res[0].kinds).map(([k, v]) => k + ' ' + v).join(', '));
  if (res[0].threw.length) console.log('  refusals seen: ' + res[0].threw.join(' ; '));
  if (res.length === 2) {
    const keys = Object.keys(res[0].dig).filter(k => res[0].dig[k] !== res[1].dig[k]);
    const same = !keys.length && res[0].steps === res[1].steps;
    if (!same) bad++;
    console.log(`  seed ${seed}: the two builds end ${same ? 'IDENTICAL (storage per table, History, its batches, outbox, every step\'s outcome)' : 'DIFFERENT in ' + keys.join(',') + (res[0].steps !== res[1].steps ? ' and in step outcomes' : '')}`);
  }
}
console.log(`steps checked ${checked * 1}, bad ${bad}`);
process.exit(bad ? 1 : 0);
