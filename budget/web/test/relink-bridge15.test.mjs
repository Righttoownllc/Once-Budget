// The released 1.73.3 app (bridge 15) running newer screens via Update ready: once a budget is offline it
// serves its own bundled 1.73.3 screens (UiFiles.kt), whose ServerCard ignores the 'connect' action. So
// the button only disconnects, names what to tap next on those screens, and leaves no pending action.
// Run from budget/web:  node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { relinkCases } from './relink-cases.mjs';

const { P, connect, dialogs, mainMoved, settingsSrc } = await relinkCases(15);

test('bridge 15: no pending action; the question and the note after say Set up by address, then Connect', async () => {
  assert.equal(P.BRIDGE_VERSION, 15);
  await mainMoved();
  const d = dialogs(true);
  await connect.relinkBudget(P.BRIDGE_VERSION, d);
  assert.equal(P.peekPendingAction(), null, 'no budget.pending.main for screens that ignore it');
  assert.equal(globalThis.localStorage.getItem('budget.pending.main'), null);
  const how = connect.relinkSteps(15);
  assert.equal(how.button, 'Disconnect and choose another budget');
  assert.deepEqual(d.asked, [{ m: how.confirm, title: 'Disconnect and choose another budget', ok: 'Disconnect' }]);
  assert.equal(how.confirm, `This disconnects this budget from your server first, so it's offline until you choose another one. Everything on this phone stays, including changes that haven't been sent. Then, on the Sync & server page, tap "Set up by address instead…" (your server's addresses are kept), tap Connect, and pick the budget. You choose what happens to this phone's changes when it connects.`);
  assert.deepEqual(d.told, [{ m: how.after, title: 'Disconnect and choose another budget' }]);
  assert.equal(how.after, `Disconnected. This budget is offline now. Next, tap "Set up by address instead…" (your server's addresses are already filled in), then Connect, and pick the budget to sync with.`);
});

test('the labels named are the offline ServerCard\'s own (unchanged since 1.73.3), before pairing too', () => {
  assert.ok(settingsSrc.includes("{hasPairing() ? 'Set up by address instead…' : 'Set up a server…'}"));
  assert.match(settingsSrc, /onClick=\{\(\) => connect\(\)\}[^>]*>Connect<\/button>/);
  assert.match(settingsSrc, /<span class="head">\{busy\}<\/span>\}/);
  assert.match(connect.relinkSteps(11).confirm, /tap "Set up a server…"/);
  assert.match(connect.relinkSteps(11).after, /tap "Set up a server…"/);
  for (const b of [5, 11, 12, 15]) assert.equal(connect.relinkSteps(b).pending, false, 'bridge ' + b);
});
