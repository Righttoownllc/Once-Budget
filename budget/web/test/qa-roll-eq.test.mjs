// QA, final retest (independent of the builders' tests): the '=' key in 'rolledby:<month>' ({ cat: { card: cents, '=': rolled } }).
// It is never handed on as a card, records are only read for the total they were written for, and joins keep them right.
// Fictional data only. Run from budget/web:  node --no-warnings --test test/qa-roll-eq.test.mjs
// Never assert.equal/deepEqual on big objects here: compare strings/numbers with assert.ok(a === b, msg).
import 'fake-indexeddb/auto';
import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.__APP_VERSION__ = 'test'; globalThis.__CHANGELOG__ = [];
globalThis.window = globalThis;
globalThis.addEventListener ||= () => {}; globalThis.removeEventListener ||= () => {}; globalThis.dispatchEvent ||= () => {};
const si = globalThis.setInterval; globalThis.setInterval = (...a) => { const t = si(...a); t.unref?.(); return t; };
const st = globalThis.setTimeout; globalThis.setTimeout = (...a) => { const t = st(...a); t.unref?.(); return t; };
const store = await import('../src/store.js');
const B = await import('../src/budget.js');
const F = await import('../src/features.js');
// QA-E2's budgets roll as v1.75.4 and earlier did (qa-oldroll.mjs: the whole card part, split as history gives it): such rolls are
// on record in real budgets and must keep reading as they did. A roll made now leaves what a payment has paid in its
// category and records the cards that still owe what moved, so its record is no longer history's split when a card was
// paid before it (paid-overspend.test.mjs).
const FOLD = (await import('./qa-oldroll.mjs')).withOldRoll(B, F);
const C = await import('../src/connect.js');
const { gen, strip, consolidate, asg, assignCat, rng } = await import('./qa-rollgen.mjs');
const { db } = store;

const M = B.ym(), P1 = B.addMonths(M, -1), P2 = B.addMonths(M, -2), P3 = B.addMonths(M, -3), N = B.addMonths(M, 1), N2 = B.addMonths(M, 2);
const PAGES = [P3, P2, P1, M, N, N2];
const J = v => JSON.parse(v);
const rowsOf = (d, m) => B.monthView(d, m).groups.flatMap(g => g.rows);
const rta = (d, m = M) => B.monthView(d, m).ready_to_assign;
const page = (d, m) => JSON.stringify([rta(d, m), rowsOf(d, m).map(r => [r.name, r.available]), Object.entries(B.coverageAll(d, m)).map(([id, c]) => [id, c.debt, c.ready, c.rolled])]);
const seen = (d, pages = PAGES) => pages.map(m => page(d, m)).join('\n');
const sumOf = o => Object.values(o).reduce((s, x) => s + x, 0);
/** true when the key '=' is anywhere in o (bounded walk; never stringifies). */
const hasEq = (o, depth = 0, seenSet = new Set()) => {
  if (!o || typeof o !== 'object' || depth > 8 || seenSet.has(o)) return false;
  seenSet.add(o);
  if (o instanceof Map) { for (const [k, v] of o) if (k === '=' || hasEq(v, depth + 1, seenSet)) return true; return false; }
  if (o instanceof Set) { for (const v of o) if (v === '=' || hasEq(v, depth + 1, seenSet)) return true; return false; }
  for (const k of Object.keys(o)) { if (k === '=') return true; if (hasEq(o[k], depth + 1, seenSet)) return true; }
  return false;
};
/** The same budget with every record's '=' taken out (the shape the two earlier builds of this feature wrote). */
const noEq = d => ({ ...d, prefs: Object.fromEntries(Object.entries(d.prefs).map(([k, v]) => (k.startsWith('rolledby:') ? [k, JSON.stringify(Object.fromEntries(Object.entries(J(v)).map(([c, by]) => [c, B.rollShares(by)])))] : [k, v]))) });
const FROM = +(process.env.QA_FROM || 3001), COUNT = +(process.env.QA_N || 2000);

test('QA-E1. 2,000 generated budgets, pages three back to two ahead: no reader hands on "=" as a card (rollSplits, payoffHeld, coverageAll, paymentsToFund, statusTiles, moneyCheck, rollMoves, planRoll, debtList), with records, without, and with records lacking "="', () => {
  const bad = []; const c = { n: 0, recs: 0, cats: 0, eqOk: 0, noRec: 0, negNoRec: 0 };
  for (let s = FROM; s < FROM + COUNT; s++) {
    const { d, info } = gen(s, B, F);
    c.n++;
    const cardIds = new Set(d.accounts.map(a => a.id));
    // every written record: '=' is what rolled: holds
    for (const [k, v] of Object.entries(d.prefs)) {
      if (!k.startsWith('rolled:')) continue;
      const rec = J(d.prefs['rolledby:' + k.slice(7)] || '{}');
      if (d.prefs['rolledby:' + k.slice(7)]) c.recs++;
      for (const [cid, amt] of Object.entries(J(v))) {
        c.cats++;
        if (!rec[cid]) { c.noRec++; if (amt < 0 && info.neg) c.negNoRec++; else bad.push(`seed ${s} ${k} ${cid}: rolled ${amt}, no record`); continue; }
        if (rec[cid]['='] !== amt) bad.push(`seed ${s} ${k} ${cid}: '=' ${rec[cid]['=']}, rolled ${amt}`); else c.eqOk++;
        if (!B.rollRecordFits(rec[cid], amt)) bad.push(`seed ${s} ${k} ${cid}: its own record doesn't fit`);
        const sh = sumOf(B.rollShares(rec[cid]));
        if (!info.gone && !info.offBudget && sh !== amt && !(amt > 0 && sh >= 0 && sh < amt)) bad.push(`seed ${s} ${k} ${cid}: shares ${sh} of ${amt}`);
      }
      for (const cid of Object.keys(rec)) if (!(cid in J(v))) bad.push(`seed ${s} ${k}: record for ${cid}, which didn't roll`);
    }
    for (const [label, x] of [['rec', d], ['derive', strip(d)], ['noEq', noEq(d)]]) {
      for (const m of PAGES) {
        const v = B.monthView(x, m);
        const avail = Object.fromEntries(v.groups.flatMap(g => g.rows).map(r => [r.id, r.available - (r.paid_down || 0)]));
        const outs = { rollSplits: B.rollSplits(x, m), payoffHeld: B.payoffHeld(x, m, avail), coverageAll: B.coverageAll(x, m), monthView: { rta: v.ready_to_assign, rows: v.groups.flatMap(g => g.rows).map(r => ({ id: r.id, a: r.available })) } };
        if (label === 'rec' || m === M) { outs.paymentsToFund = F.paymentsToFund(x, m); outs.rollMoves = F.rollMoves(x, m, 'pay'); }
        if (m === M) { outs.statusTiles = F.statusTiles(x, m); outs.moneyCheck = F.moneyCheck(x, m); outs.debtList = B.debtList(x); outs.takeable = F.payoffTakeable(x, m); }
        for (const [name, o] of Object.entries(outs)) if (hasEq(o)) bad.push(`seed ${s} ${label} ${m}: ${name} holds the key '='`);
        for (const id of Object.keys(outs.payoffHeld.byCard)) if (!cardIds.has(id)) bad.push(`seed ${s} ${label} ${m}: payoffHeld.byCard has ${id}`);
        for (const id of Object.keys(outs.coverageAll)) if (!cardIds.has(id)) bad.push(`seed ${s} ${label} ${m}: coverageAll has ${id}`);
      }
      if (x.prefs.payoff_category_id) {
        const { plan, after } = F.planRoll(x, P3, P1, 'pay');
        for (const p of plan) for (const mv of p.moves) for (const f of ['split', 'splitAll', 'byCard']) if (hasEq(mv[f])) bad.push(`seed ${s} ${label} planRoll ${p.month} ${mv.id}: ${f} holds '='`);
        // what it would write: '=' is the new rolled amount
        for (const p of plan) { const r = J(after.prefs['rolled:' + p.month]), by = J(after.prefs['rolledby:' + p.month] || '{}'); for (const mv of p.moves) if (by[mv.id] && by[mv.id]['='] !== r[mv.id]) bad.push(`seed ${s} ${label} planRoll ${p.month} ${mv.id}: writes '=' ${by[mv.id]['=']} for ${r[mv.id]}`); }
      }
    }
    if (bad.length > 30) break;
  }
  console.log('# QA-E1: ' + JSON.stringify(c));
  assert.ok(c.n === COUNT && c.eqOk > COUNT, JSON.stringify(c));
  assert.ok(bad.length === 0, `${bad.length} failing (${JSON.stringify(c)}), e.g.\n  ${bad.slice(0, 8).join('\n  ')}`);
});

test('QA-E2. 2,000 generated budgets: records == derivation on every page for budgets not edited after their rolls; records without "=" read exactly as no records; an Add on an earlier page never costs this month more; a late purchase in a rolled month moves no card share', () => {
  const bad = []; const c = { n: 0, plain: 0, plainDiff: 0, exc: 0, excDiff: 0, noEqDiff: 0, adds: 0, addMore: 0, addLess: 0, addExact: 0, edits: 0, shareMoved: 0, derivedMoved: 0 };
  const diffSeeds = [];
  for (let s = FROM; s < FROM + COUNT; s++) {
    const { d, info } = gen(s, B, FOLD);
    c.n++;
    const r = rng(s * 31 + 7), int = (a, b) => a + Math.floor(r() * (b - a + 1));
    const bare = strip(d);
    const exception = info.twice || info.edited || info.gone || info.neg;
    const a = PAGES.map(m => page(d, m)), b = PAGES.map(m => page(bare, m));
    const differs = a.some((x, i) => x !== b[i]);
    if (exception) { c.exc++; if (differs) c.excDiff++; } else { c.plain++; if (differs) { c.plainDiff++; diffSeeds.push(s); bad.push(`seed ${s} (${info.mode}): records and derivation differ on ${PAGES.filter((m, i) => a[i] !== b[i]).join(' ')}`); } }
    // old shape (no '='): never read; the same as no record at all
    const old = noEq(d);
    if (PAGES.some((m, i) => page(old, m) !== b[i])) { c.noEqDiff++; bad.push(`seed ${s}: records without '=' are read`); }
    if (!info.rolls) continue;
    // Add on an earlier page
    for (const m of [P3, P2, P1]) {
      const cat = ['groc', 'fun', 'gas'][int(0, 2)], x = int(1, 30000);
      const added = assignCat(d, cat, x, m);
      const cost = rta(d) - rta(added), there = rta(d, m) - rta(added, m);
      c.adds++;
      if (cost > x) { c.addMore++; bad.push(`seed ${s}: +${x} to ${cat} in ${m} costs this month ${cost} (that page ${there})`); } else if (cost < x) c.addLess++; else c.addExact++;
    }
    // a purchase entered late into a rolled month, on another card than the ones in the record
    const months = Object.keys(d.prefs).filter(k => k.startsWith('rolledby:')).map(k => k.slice(9));
    const cards = d.accounts.filter(x => x.type === 'credit' && x.on_budget);
    for (const m of months) {
      const rec = J(d.prefs['rolledby:' + m]); const cid = Object.keys(rec)[0]; if (!cid || !cards.length) continue;
      const card = cards[int(0, cards.length - 1)];
      const late = { ...d, txs: [...d.txs, { id: 'late' + m, account_id: card.id, amount: -int(100, 40000), date: m + '-' + String(int(1, 28)).padStart(2, '0'), category_id: cid, payee: 'Demo Shop', created_at: 99999 }] };
      c.edits++;
      const was = B.rollSplits(d, M)[m], now = B.rollSplits(late, M)[m];
      for (const k of Object.keys(rec)) if (B.rollRecordFits(rec[k], J(d.prefs['rolled:' + m] || '{}')[k]) && JSON.stringify(was[k]) !== JSON.stringify(now[k])) { c.shareMoved++; bad.push(`seed ${s} ${m} ${k}: a recorded share moved with a late purchase`); }
      // (the derivation does move: that is what the record is for)
      const lb = strip(late); if (JSON.stringify(B.rollSplits(bare, M)[m]) !== JSON.stringify(B.rollSplits(lb, M)[m])) c.derivedMoved++;
    }
    if (bad.length > 30) break;
  }
  console.log('# QA-E2: ' + JSON.stringify(c) + (diffSeeds.length ? ' seeds ' + diffSeeds.slice(0, 10).join() : ''));
  assert.ok(c.n === COUNT && c.plain > COUNT / 3 && c.adds > COUNT && c.edits > COUNT && c.derivedMoved > 50, JSON.stringify(c));
  assert.ok(bad.length === 0, `${bad.length} failing (${JSON.stringify(c)}), e.g.\n  ${bad.slice(0, 8).join('\n  ')}`);
});

// ---- hand-made budgets: Demo Checking, Visa Demo, Store card ------------------------------------------------
let k = 0;
const tx = (acct, cents, date, cat, extra = {}) => ({ id: 'e' + String(++k).padStart(4, '0'), account_id: acct, amount: cents, date, category_id: cat, payee: 'Demo Shop', created_at: k, cleared: 0, ...extra });
const pay = (card, cents, date) => { const id = 'ep' + (++k); return [tx('chk', -cents, date, null, { transfer_id: id, payee: 'Transfer' }), tx(card, cents, date, null, { transfer_id: id, payee: 'Transfer' })]; };
const blank = (txs, months = [], income = 300000) => ({
  accounts: [{ id: 'chk', name: 'Demo Checking', type: 'checking', on_budget: 1, sort: 0 }, { id: 'visa', name: 'Visa Demo', type: 'credit', on_budget: 1, sort: 1 }, { id: 'shop', name: 'Store card', type: 'credit', on_budget: 1, sort: 2 }],
  groups: [{ id: 'g', name: 'Everyday', sort: 0, is_income: 0 }, { id: 'dg', name: 'Debt', sort: 1, is_income: 0 }],
  categories: [['fuel', 'Fuel', 'g'], ['fun', 'Hobbies', 'g'], ['pay', 'Card payoff', 'dg']].map(([id, name, group_id], i) => ({ id, group_id, name, sort: i, target: 0, note: '' })),
  months, txs: [tx('chk', income, P2 + '-01', null, { payee: 'Paycheck' }), ...txs], scheduled: [], rules: [], prefs: { payoff_category_id: 'pay', roll_card_overspending: '1' },
});
const rolledP1 = d => { const { after } = F.planRoll(d, P1, P1, 'pay'); return consolidate({ ...after, prefs: { ...after.prefs, rolled_through: P1 } }); };
/** Phone: Fuel $70.00 on Visa Demo and $30.25 on Store card last month, nothing assigned, rolled by this version. */
const phoneBudget = () => rolledP1(blank([tx('visa', -7000, P1 + '-04', 'fuel'), tx('shop', -3025, P1 + '-11', 'fuel')]));
const exported = d => ({ accounts: d.accounts, category_groups: d.groups, categories: d.categories, budget_months: d.months.map((b, i) => ({ id: 'm' + i + '-' + b.category_id + b.month, ...b })), transactions: d.txs, scheduled: [], payee_rules: [],
  household_prefs: Object.entries(d.prefs).map(([id, value]) => ({ id, value, deleted: 0, updated_at: 5 })) });
const loaded = x => ({ accounts: x.accounts, groups: x.category_groups, categories: x.categories, months: x.budget_months, txs: x.transactions, scheduled: [], rules: [], prefs: Object.fromEntries(x.household_prefs.filter(r => !r.deleted).map(r => [r.id, r.value])) });
const asServer = d => {
  const re = id => (id && id !== B.HOLD && id !== B.BORROW ? 'S' + id : id);
  const x = exported(d), out = {};
  for (const t of ['accounts', 'category_groups', 'categories', 'budget_months', 'transactions']) out[t] = x[t].map(r => { const c = { ...r, id: re(r.id) }; for (const f of ['group_id', 'category_id', 'account_id', 'transfer_id']) if (c[f]) c[f] = re(c[f]); return c; });
  out.scheduled = []; out.payee_rules = [];
  out.household_prefs = x.household_prefs.map(r => F.remapPref(r, re));
  return out;
};
/** The server budget after the phone's rows went up (as the server's upsert takes rows stamped now). */
const joined = (server, phone) => {
  const plan = C.planMerge(C.idsForTarget(phone, server), server);
  const out = {};
  for (const t of store.TABLES) { const by = new Map((server[t] || []).map(r => [r.id, r])); for (const r of plan.rows[t] || []) by.set(r.id, r); out[t] = [...by.values()].filter(r => !r.deleted); }
  return { data: loaded(out), plan };
};
const srv = (prefs = {}, txs = [tx('visa', -2000, P1 + '-08', 'fuel')]) => { const b = blank(txs); return asServer({ ...b, prefs: { ...b.prefs, ...prefs } }); };

test('QA-E3 (M3, own construction). joining a budget that holds a left-over rolledby: (no rolled: there) in any form: the merged record is the phone\'s, the pages are those of a join without the left-over', () => {
  const phone = exported(phoneBudget());
  assert.ok(phoneBudget().prefs['rolledby:' + P1] === JSON.stringify({ fuel: { visa: 7000, shop: 3025, '=': 10025 } }), phoneBudget().prefs['rolledby:' + P1]);
  const clean = joined(srv(), phone).data;
  const want = JSON.stringify({ Sfuel: { Svisa: 7000, Sshop: 3025, '=': 10025 } });
  assert.ok(clean.prefs['rolledby:' + P1] === want && clean.prefs['rolled:' + P1] === JSON.stringify({ Sfuel: 10025 }), clean.prefs['rolledby:' + P1]);
  // $3,000.00 on each side; Fuel $100.25 (phone) + $20.00 (server, still overspent, never rolled).
  const cleanSeen = seen(clean);
  const leftovers = [{ fuel: { visa: 2000 } }, { fuel: { visa: 2000, '=': 2000 } }, { fuel: { visa: 10025, '=': 10025 } }, { fuel: { shop: 10025, '=': 10025 } }, {}, { fuel: { '=': 10025 } }, { fun: { visa: 500, '=': 500 } }, { fuel: { visa: 999999, '=': 10025 } }];
  for (const lo of leftovers) {
    const { data: m, plan } = joined(srv({ ['rolledby:' + P1]: JSON.stringify(lo) }), phone);
    assert.ok(m.prefs['rolled:' + P1] === clean.prefs['rolled:' + P1], 'rolled: ' + m.prefs['rolled:' + P1]);
    assert.ok(m.prefs['rolledby:' + P1] === want, `left-over ${JSON.stringify(lo)}: merged record ${m.prefs['rolledby:' + P1]}`);
    assert.ok(seen(m) === cleanSeen, `left-over ${JSON.stringify(lo)}: pages differ; Ready to assign ${rta(m)} / ${rta(clean)}`);
    assert.ok(plan.rows.household_prefs.filter(r => r.id === 'rolledby:' + P1).length === 1, 'the row goes up once');
  }
  // The phone on an old version (no record), or with a record that doesn't fit its roll: the left-over is emptied, never kept.
  for (const pRec of [null, JSON.stringify({ fuel: { visa: 7000, shop: 3025 } }), JSON.stringify({ fuel: { visa: 7000, shop: 3025, '=': 9999 } })]) {
    const pb = phoneBudget(); const prefs = { ...pb.prefs }; if (pRec) prefs['rolledby:' + P1] = pRec; else delete prefs['rolledby:' + P1];
    const { data: m } = joined(srv({ ['rolledby:' + P1]: JSON.stringify({ fuel: { visa: 2000, '=': 2000 } }) }), exported({ ...pb, prefs }));
    assert.ok(m.prefs['rolledby:' + P1] === '{}', `phone record ${pRec}: merged ${m.prefs['rolledby:' + P1]}`);
    // No record: the split is worked out from the merged history (as v1.75.3 always did), where the server's own $20.00 of
    // Fuel on Visa Demo that month counts too: $75.03 / $25.22 instead of the phone's $70.00 / $30.25. Ready to assign is the same.
    assert.ok(seen(m) === seen(strip(m)), `phone record ${pRec}: pages differ from the derivation`);
    // Ready to assign is $6,000.00 either way: no card was paid, so nothing has left it. (Through v1.75.4 the derivation
    // showed $5,994.97: it puts $75.03 of the roll on Visa Demo, whose $90.00 of Fuel also carries the $20.00 still
    // overspent, $95.03 against a $90.00 balance, and payoffHeld's final cap took the $5.03 over out of Ready to assign as
    // if it had been paid. That cap is gone: Visa Demo now shows $75.03 held and $14.97 overspent, its whole $90.00.)
    assert.ok(rta(m) === 600000 && rta(clean) === 600000, `phone record ${pRec}: Ready to assign ${rta(m)} / ${rta(clean)}`);
    assert.ok(JSON.stringify(B.rollSplits(m, M)[P1].Sfuel) === JSON.stringify({ Svisa: 7503, Sshop: 2522 }), JSON.stringify(B.rollSplits(m, M)[P1]));
  }
  // A left-over the server DELETED (a tombstone): the ordinary rule, the phone's row goes up.
  const tomb = srv({ ['rolledby:' + P1]: JSON.stringify({ fuel: { visa: 2000 } }) }); tomb.household_prefs = tomb.household_prefs.map(r => (r.id === 'rolledby:' + P1 ? { ...r, deleted: 1 } : r));
  const t = joined(tomb, phone).data;
  assert.ok(t.prefs['rolledby:' + P1] === want && seen(t) === cleanSeen, 'tombstone: ' + t.prefs['rolledby:' + P1]);
});

test('QA-E4. joining, both budgets rolled the month: both records valid -> summed with "=" the summed roll; either side without "=" (or not fitting) -> no record for that category, pages as derived; the server\'s other categories keep theirs', () => {
  const phone = phoneBudget();
  // Server: Fuel $20.00 on Visa Demo and Hobbies $15.00 on Store card last month, rolled.
  const sb = rolledP1(blank([tx('visa', -2000, P1 + '-08', 'fuel'), tx('shop', -1500, P1 + '-09', 'fun')]));
  assert.ok(sb.prefs['rolledby:' + P1] === JSON.stringify({ fuel: { visa: 2000, '=': 2000 }, fun: { shop: 1500, '=': 1500 } }), sb.prefs['rolledby:' + P1]);
  const both = joined(asServer(sb), exported(phone)).data;
  assert.ok(both.prefs['rolled:' + P1] === JSON.stringify({ Sfuel: 12025, Sfun: 1500 }), both.prefs['rolled:' + P1]);
  assert.ok(both.prefs['rolledby:' + P1] === JSON.stringify({ Sfuel: { Svisa: 9000, Sshop: 3025, '=': 12025 }, Sfun: { Sshop: 1500, '=': 1500 } }), both.prefs['rolledby:' + P1]);
  assert.ok(seen(both) === seen(strip(both)), 'summed record and derivation disagree on an unedited pair');
  assert.ok(rta(both) === 600000, 'Ready to assign ' + rta(both));   // nothing paid yet
  const bothSeen = seen(both);
  const drop = (d, f) => ({ ...d, prefs: { ...d.prefs, ['rolledby:' + P1]: f(J(d.prefs['rolledby:' + P1])) } });
  const noEqFuel = o => JSON.stringify({ ...o, fuel: B.rollShares(o.fuel) });
  const wrongEq = o => JSON.stringify({ ...o, fuel: { ...o.fuel, '=': o.fuel['='] + 1 } });
  for (const [name, p, s] of [['phone without =', drop(phone, noEqFuel), sb], ['server without =', phone, drop(sb, noEqFuel)], ['both without =', drop(phone, noEqFuel), drop(sb, noEqFuel)], ['phone = off by a cent', drop(phone, wrongEq), sb], ['server = off by a cent', phone, drop(sb, wrongEq)], ['phone no record', strip(phone), sb], ['server no record', phone, strip(sb)]]) {
    const m = joined(asServer(s), exported(p)).data;
    const rec = J(m.prefs['rolledby:' + P1] || '{}');
    assert.ok(m.prefs['rolled:' + P1] === both.prefs['rolled:' + P1], name);
    assert.ok(rec.Sfuel === undefined, `${name}: Fuel kept ${JSON.stringify(rec.Sfuel)}`);
    if (name !== 'server no record') assert.ok(JSON.stringify(rec.Sfun) === JSON.stringify({ Sshop: 1500, '=': 1500 }), `${name}: Hobbies ${JSON.stringify(rec.Sfun)}`);
    else assert.ok(rec.Sfun === undefined, `${name}: Hobbies ${JSON.stringify(rec.Sfun)}`);
    assert.ok(seen(m) === bothSeen, `${name}: pages differ from the clean join`);
  }
});

test('QA-E5. reconnecting to the same budget (same ids) doesn\'t double a record, whichever side is newer; joining twice in a row (the merged budget joined again by the same phone data under new ids) adds the roll and its record together, still fitting', () => {
  const d = phoneBudget();
  for (const [pAt, sAt] of [[5, 5], [9, 5], [5, 9]]) {
    const phone = exported(d), server = JSON.parse(JSON.stringify(phone));
    phone.household_prefs = phone.household_prefs.map(r => ({ ...r, updated_at: pAt })); server.household_prefs = server.household_prefs.map(r => ({ ...r, updated_at: sAt }));
    const { data: m, plan } = joined(server, phone);
    assert.ok(m.prefs['rolledby:' + P1] === d.prefs['rolledby:' + P1] && m.prefs['rolled:' + P1] === d.prefs['rolled:' + P1], `${pAt}/${sAt}: ${m.prefs['rolledby:' + P1]}`);
    assert.ok(seen(m) === seen(d), 'pages changed');
    if (pAt <= sAt) assert.ok(!plan.rows.household_prefs.some(r => r.id.startsWith('rolled')), 'nothing about the roll goes up');
  }
  // One side backfilled (has '='), the other holds the old shape, same budget: the newer row wins whole, never a sum.
  const phone = exported(d), server = JSON.parse(JSON.stringify(exported(noEq(d))));
  phone.household_prefs = phone.household_prefs.map(r => (r.id.startsWith('rolledby:') ? { ...r, updated_at: 8 } : r));
  assert.ok(joined(server, phone).data.prefs['rolledby:' + P1] === d.prefs['rolledby:' + P1]);
  // A true second join under other ids: amounts add (as addPref always did for rolled:), record follows.
  const first = joined(srv({}, []), exported(d)).data;
  assert.ok(first.prefs['rolledby:' + P1] === JSON.stringify({ Sfuel: { Svisa: 7000, Sshop: 3025, '=': 10025 } }));
  const sv2 = exported(first); const second = joined(sv2, exported(d)).data;
  const r2 = J(second.prefs['rolled:' + P1]), by2 = J(second.prefs['rolledby:' + P1]);
  assert.ok(r2.Sfuel === 20050 && JSON.stringify(by2.Sfuel) === JSON.stringify({ Svisa: 14000, Sshop: 6050, '=': 20050 }), JSON.stringify(by2));
});

test('QA-E6 (declared residual). a month only the phone rolled, the server holding nothing for it: a phone record that doesn\'t fit goes up as it is, is never read, and one backfill rewrites it', async () => {
  const pb = phoneBudget();
  const badRecs = [{ fuel: { visa: 7000, shop: 3025 } }, { fuel: { visa: 20000, shop: 3025, '=': 10025 } }, { fuel: { visa: 7000, shop: 3025, '=': 5 } }];
  const clean = joined(srv(), exported(pb)).data;
  for (const rec of badRecs) {
    const m = joined(srv(), exported({ ...pb, prefs: { ...pb.prefs, ['rolledby:' + P1]: JSON.stringify(rec) } })).data;
    // (Ready to assign: $6,000.00, where v1.75.4's final cap made the derived split show $5,994.97: see QA-E3.)
    assert.ok(seen(m) === seen(strip(m)) && rta(m) === 600000, `${JSON.stringify(rec)}: the pages read it (Ready to assign ${rta(m)})`);
    // through the store: the backfill repairs it once
    for (const t of [...store.TABLES, 'history', 'outbox']) await db[t].clear();
    const T = { accounts: 'accounts', groups: 'category_groups', categories: 'categories', months: 'budget_months', txs: 'transactions' };
    for (const [key, t] of Object.entries(T)) await db[t].bulkPut(m[key].map((r, i) => ({ deleted: 0, updated_at: 1, ...(key === 'months' ? { id: 'bm' + i } : {}), ...r })));
    await db.household_prefs.bulkPut(Object.entries(m.prefs).map(([id, value]) => ({ id, value, deleted: 0, updated_at: 1 })));
    let d = await B.loadAll();
    assert.ok(await F.backfillRollSplits(d) === 1, 'the backfill wrote');
    d = await B.loadAll();
    // The backfill freezes the derivation of the merged history ($75.03 / $25.22), not the phone's own split ($70.00 / $30.25).
    assert.ok((r => r.Svisa === 7503 && r.Sshop === 2522 && r['='] === 10025 && Object.keys(r).length === 3)(J(d.prefs['rolledby:' + P1]).Sfuel) && rta(d) === 600000, `${JSON.stringify(rec)}: repaired to ${d.prefs['rolledby:' + P1]}`);
    assert.ok(await F.backfillRollSplits(d) === 0 && (await db.history.count()) === 0);
  }
});

test('QA-E7. rollRecordFits and "=": none, another amount, text, or null never fits; rollShares never returns it; remapPref and freshIds keep the key and re-point the cards', () => {
  for (const [s, all] of [[{ visa: 100 }, 100], [{ visa: 100, '=': 99 }, 100], [{ visa: 100, '=': '100' }, 100], [{ visa: 100, '=': null }, 100], [{ '=': 100.5 }, 100], [{ visa: 0, '=': 0 }, 1], [{ '=': -0 }, NaN], [{ visa: 100, '=': 100 }, 100.0000001]]) assert.ok(B.rollRecordFits(s, all) === false, JSON.stringify([s, all]));
  for (const [s, all] of [[{ '=': 100 }, 100], [{ visa: 100, '=': 100 }, 100], [{ visa: 0, '=': 0 }, 0], [{ visa: -5, '=': -5 }, -5]]) assert.ok(B.rollRecordFits(s, all) === true, JSON.stringify([s, all]));
  assert.ok(JSON.stringify(B.rollShares({ visa: 1, '=': 5 })) === '{"visa":1}' && JSON.stringify(B.rollShares(undefined)) === '{}' && JSON.stringify(B.rollShares({ '=': 5 })) === '{}');
  const row = F.remapPref({ id: 'rolledby:' + P1, value: JSON.stringify({ fuel: { visa: 7000, '=': 7000 } }) }, id => 'X' + id);
  assert.ok(row.value === JSON.stringify({ Xfuel: { Xvisa: 7000, '=': 7000 } }), row.value);
  const d = phoneBudget(); const back = loaded(F.freshIds(JSON.parse(JSON.stringify(exported(d)))));
  const by = Object.values(J(back.prefs['rolledby:' + P1]))[0];
  assert.ok(by['='] === 10025 && Object.keys(by).length === 3 && Object.keys(B.rollShares(by)).every(id => back.accounts.some(a => a.id === id)), JSON.stringify(by));
  assert.ok(seen(back).replace(/"[0-9a-f-]{36}"/g, '"id"') === seen(d).replace(/"(visa|shop|chk)"/g, '"id"'), 'pages after import as a copy');
});

test('QA-E8 (informational). an account whose id is literally "=" can only come from a hand-made file or a direct server write (the app and the server generate UUIDs); what would happen to it', () => {
  for (let i = 0; i < 2000; i++) assert.ok(store.uuid() !== '=' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(store.uuid()));
  // Import as a copy re-ids everything:
  const odd = blank([tx('=', -5000, P1 + '-05', 'fuel')]); odd.accounts = odd.accounts.map(a => (a.id === 'visa' ? { ...a, id: '=' } : a));
  const copy = loaded(F.freshIds(JSON.parse(JSON.stringify(exported(odd)))));
  assert.ok(!copy.accounts.some(a => a.id === '='), 'import as a copy keeps the id "="');
  // Kept as it is (a direct write): the roll's share for that card is overwritten by the total, and the record still "fits".
  const r = rolledP1(odd);
  const rec = J(r.prefs['rolledby:' + P1]).fuel;
  console.log(`# QA-E8: card id "=": record ${JSON.stringify(rec)}; pages equal to derivation: ${seen(r) === seen(strip(r))}; Visa Demo rolled ${B.coverageAll(r, M)['=']?.rolled} (derived ${B.coverageAll(strip(r), M)['=']?.rolled})`);
  assert.ok(Number.isFinite(rta(r)));
});
