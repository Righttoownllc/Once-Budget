// Bridge 16 apps ship screens that carry out ServerCard's 'connect' action offline: the Sync card button
// disconnects and opens the budget list at once (as in v1.73.5). Run from budget/web:  node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { relinkCases } from './relink-cases.mjs';

const { P, connect, dialogs, mainMoved, settingsSrc } = await relinkCases(16);

test('bridge 16: the pending connect action, the usual question, no note after', async () => {
  assert.equal(P.BRIDGE_VERSION, 16);
  await mainMoved();
  const d = dialogs(true);
  await connect.relinkBudget(P.BRIDGE_VERSION, d);
  assert.equal(P.peekPendingAction(), 'connect');
  const how = connect.relinkSteps(16);
  assert.equal(how.button, 'Connect to another budget on this server');
  assert.deepEqual(d.asked, [{ m: "Choose another budget on your server for this one to sync with. Until you do, it's offline. Everything on this phone stays, and you choose what happens to it when it connects.", title: 'Connect to another budget', ok: 'Continue' }]);
  assert.equal(d.told.length, 0);
  assert.match(settingsSrc, /if \(act === 'connect' && local\) \{ setOpen\(true\); connect\(\); \}/);
});
