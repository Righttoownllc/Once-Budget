// Finding 3: synced rows are type-checked (a bad row is refused on its own, the way level refusals
// are reported), and an "Add purchases" person's new purchases are always recorded as theirs.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, setupPassword, pairCode, pairPhone, addPerson, apkHeaders } from './helpers.mjs';

const T = Date.now();
const tx = (id, extra = {}) => ({ id, account_id: 'acc-1', date: '2026-11-20', payee: 'Shop', amount: -1250, cleared: 0, updated_at: T, ...extra });

describe('sync row validation and spender authorship', () => {
  let srv, admin, hh, spender, spenderActor;
  const sync = (who, changes, budget = hh) => srv.req('POST', '/api/sync', { ...(who.cookie ? { cookie: who.cookie } : { token: who.token }), json: { cursor: 0, changes }, headers: apkHeaders(budget) });

  before(async () => {
    srv = await startServer({ AUTH_MODE: 'password' });
    admin = { cookie: await setupPassword(srv) };
    hh = (await srv.req('GET', '/api/budgets', { cookie: admin.cookie })).json.main;
    const r = await sync(admin, { accounts: [{ id: 'acc-1', name: 'Checking', type: 'checking', updated_at: T }] });
    assert.equal(r.json.applied.accounts, 1);
    const sid = await addPerson(srv, admin.cookie, 'Sam', hh, 'spender');
    spender = { token: await pairPhone(srv, (await pairCode(srv, admin.cookie, sid)).code) };
    assert.ok(spender.token);
    spenderActor = 'person:' + sid;
  });
  after(() => srv.stop());

  test('a spender\'s "50000x" amount is refused, the rest of the batch still goes through', async () => {
    const r = await sync(spender, { transactions: [tx('t-bad', { amount: '50000x' }), tx('t-good', { amount: -500 })] });
    assert.equal(r.status, 200, r.text);
    assert.deepEqual(r.json.refused.transactions, ['t-bad']);
    assert.match(r.json.invalid.transactions[0].error, /amount must be a whole number/);
    assert.equal(r.json.applied.transactions, 1);
    assert.equal(srv.query("SELECT COUNT(*) n FROM transactions WHERE id = 't-bad'")[0].n, 0);
  });

  test('a spender cannot slip a positive amount past the level check as text', async () => {
    const r = await sync(spender, { transactions: [tx('t-text', { amount: '50000' })] });   // numeric text: read as 50000, income
    assert.deepEqual(r.json.refused.transactions, ['t-text']);
    assert.equal(r.json.invalid.transactions, undefined, 'refused for the level, not as invalid');
  });

  test('a spender\'s new purchase is recorded as theirs, whatever created_by says', async () => {
    const r = await sync(spender, { transactions: [tx('t-spoof', { created_by: 'local@home' })] });
    assert.equal(r.json.applied.transactions, 1);
    assert.equal(r.json.actor, spenderActor);
    const row = srv.query("SELECT created_by FROM transactions WHERE id = 't-spoof'")[0];
    assert.equal(row.created_by, spenderActor);
    // and they can still change it afterwards (it's theirs)
    const r2 = await sync(spender, { transactions: [tx('t-spoof', { amount: -700, updated_at: T + 1, created_by: 'local@home' })] });
    assert.equal(r2.json.applied.transactions, 1);
    assert.equal(srv.query("SELECT created_by, amount FROM transactions WHERE id = 't-spoof'")[0].created_by, spenderActor);
  });

  test('the REST route refuses "50000x" with a 400 and forces authorship too', async () => {
    const bad = await srv.req('POST', '/api/transactions', { token: spender.token, json: tx('t-rest-bad', { amount: '50000x' }), headers: apkHeaders(hh) });
    assert.equal(bad.status, 400);
    assert.equal(bad.json.code, 'invalid_row');
    const ok = await srv.req('POST', '/api/transactions', { token: spender.token, json: tx('t-rest', { created_by: 'local@home' }), headers: apkHeaders(hh) });
    assert.equal(ok.status, 200, ok.text);
    assert.equal(srv.query("SELECT created_by FROM transactions WHERE id = 't-rest'")[0].created_by, spenderActor);
  });

  test('owners keep today\'s behaviour for created_by (they may record a purchase as someone else\'s)', async () => {
    const r = await sync(admin, { transactions: [tx('t-owner', { created_by: spenderActor })] });
    assert.equal(r.json.applied.transactions, 1);
    assert.equal(srv.query("SELECT created_by FROM transactions WHERE id = 't-owner'")[0].created_by, spenderActor);
  });

  test('values that mean the same thing are normalised; real garbage is refused per row', async () => {
    const r = await sync(admin, {
      transactions: [
        tx('n-str', { amount: '-1999' }),            // numeric text -> integer
        tx('n-float', { amount: -12.6 }),            // fractional cents -> rounded
        tx('n-bool', { cleared: true }),             // true -> 1 (used to fail the whole sync)
        tx('bad-date', { date: 'yesterday' }),
        tx('bad-obj', { payee: { x: 1 } }),          // used to fail the whole sync
        tx('bad-cleared', { cleared: 7 }),
        { id: 'bad-missing', payee: 'No account, date or amount', updated_at: T },
      ],
      accounts: [{ id: 'acc-flag', name: 'Savings', type: 'savings', on_budget: 2, updated_at: T }],
      budget_months: [{ id: 'bm-1', category_id: 'c', month: '2026-11-01', assigned: 100, updated_at: T }],
    });
    assert.equal(r.status, 200, r.text);
    assert.deepEqual(r.json.refused.transactions.sort(), ['bad-cleared', 'bad-date', 'bad-missing', 'bad-obj']);
    assert.deepEqual(r.json.refused.accounts, ['acc-flag']);
    assert.deepEqual(r.json.refused.budget_months, ['bm-1']);
    const rows = Object.fromEntries(srv.query("SELECT id, amount, typeof(amount) ty, cleared FROM transactions WHERE id LIKE 'n-%'").map(x => [x.id, x]));
    assert.deepEqual([rows['n-str'].amount, rows['n-str'].ty], [-1999, 'integer']);
    assert.deepEqual([rows['n-float'].amount, rows['n-float'].ty], [-13, 'integer']);
    assert.equal(rows['n-bool'].cleared, 1);
    assert.equal(srv.query("SELECT COUNT(*) n FROM transactions WHERE typeof(amount) != 'integer'")[0].n, 0);
  });

  test('a refused change to an existing row sends the server\'s copy back', async () => {
    const r = await sync(admin, { transactions: [tx('n-str', { amount: 'lots', updated_at: T + 5 })] });
    assert.deepEqual(r.json.refused.transactions, ['n-str']);
    assert.equal(r.json.current.transactions[0].amount, -1999);
  });

  test('deleting a row still works when the device holds a bad value for it (NaN arrives as null)', async () => {
    const r = await sync(admin, { transactions: [tx('n-float', { amount: null, date: 'garbage', deleted: 1, updated_at: T + 9 })] });
    assert.equal(r.json.applied.transactions, 1, r.text.slice(0, 300));
    assert.deepEqual({ ...srv.query("SELECT deleted, amount, date FROM transactions WHERE id = 'n-float'")[0] }, { deleted: 1, amount: -13, date: '2026-11-20' });
    const fresh = await sync(admin, { transactions: [tx('never-had', { amount: null, deleted: 1 })] });   // a new row is still checked
    assert.deepEqual(fresh.json.refused.transactions, ['never-had']);
  });

  test('a body that is not JSON is a 400, not a crash', async () => {
    const r = await srv.req('POST', '/api/sync', { token: spender.token, body: '{not json', headers: { 'content-type': 'application/json', ...apkHeaders(hh) } });
    assert.equal(r.status, 400);
  });
});
