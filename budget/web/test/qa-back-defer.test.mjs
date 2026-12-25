// QA (release gate, back.js deferral + closing hold): makeBack against the smallest possible stand-ins.
// Strings, numbers and booleans only in asserts (assert.ok): nothing here may print an object graph.
// Run from budget/web: node --test test/qa-back-defer.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeBack, CLOSING_MS, EXIT_WINDOW, LATE_MS } from '../src/back.js';

const is = (got, want, what) => assert.ok(got === want, `${what}: got ${String(got)}, expected ${String(want)}`);

/** A hook over a bare modal stack and a one-screen history; tasks run when run() is called. */
function rig({ depth = 0, hash = '#/budget', backWorks = true } = {}) {
  const R = { t: 1_800_000_000_000, modals: [], tasks: [], log: [], depth, hash, len: 3, prompts: 0 };
  const hist = { get state() { return { depth: R.depth }; }, get length() { return R.len; }, back() { R.log.push('history.back'); if (backWorks === 'throw') throw new Error('no'); if (backWorks) { R.depth--; if (R.depth === 0) R.hash = '#/budget'; } } };
  R.back = makeBack({ modals: R.modals, hist, loc: { get hash() { return R.hash; } }, obActive: () => false, inPicker: () => false, depth: () => R.depth, home: '#/budget', goHome: () => { R.log.push('goHome'); R.hash = '#/budget'; }, prompt: () => { R.prompts++; R.log.push('prompt'); }, now: () => R.t, defer: f => { R.tasks.push(f); } });
  R.run = () => { const l = R.tasks.splice(0); for (const f of l) f(); };
  /** A sheet: its close removes it from the stack `after` runs later (0 = at once), unless `stuck`. */
  R.sheet = (name, { stuck = false, guard } = {}) => { const close = () => { R.log.push('close ' + name); if (!stuck) { const i = R.modals.indexOf(close); if (i >= 0) R.modals.splice(i, 1); } }; if (guard) close.guard = guard; R.modals.push(close); return close; };
  return R;
}

test('QA-D1. the answer goes out before anything is closed, guarded, navigated or shown', () => {
  let guards = 0;
  const a = rig(); a.sheet('A', { guard: () => { guards++; return true; } });
  is(a.back(a.t), true, 'sheet: answer'); is(a.log.length, 0, 'sheet: nothing done inside the call'); is(guards, 0, 'sheet: guard not asked inside the call');
  a.run(); is(a.log.join(), 'close A', 'sheet: closed by the task'); is(guards, 1, 'guard asked once');
  const b = rig({ depth: 2, hash: '#/accounts/x' }); is(b.back(b.t), true, 'screen: answer'); is(b.log.length, 0, 'screen: no navigation inside the call'); b.run(); is(b.log.join(), 'history.back', 'screen: one step, by the task');
  const c = rig(); is(c.back(c.t), true, 'root: answer'); is(c.prompts, 0, 'root: prompt not shown inside the call'); c.run(); is(c.prompts, 1, 'root: prompt shown by the task');
});

test('QA-D2. one Back is one action however the task and the next Back interleave', () => {
  // The next Back comes before the task has run: it does the first one's work first, then decides.
  const a = rig(); a.sheet('low'); a.sheet('top');
  a.back(a.t); a.t += 5; a.back(a.t); a.run();
  is(a.log.join(), 'close top,close low', 'two Backs, no task between: top then low, each once'); is(a.modals.length, 0, 'both gone');
  // The task runs, the sheet is still on the stack (its slide-down), the next Back comes inside the hold.
  const b = rig(); b.sheet('low'); b.sheet('top', { stuck: true });
  b.back(b.t); b.run(); b.t += 150; b.back(b.t); b.run();
  is(b.log.join(), 'close top,close low', 'second Back inside the hold goes to the sheet under the closing one');
});

test('QA-D3. a sheet that does not leave: Back does nothing for the hold, then asks it again; never an exit, never the prompt', () => {
  const a = rig(); a.sheet('S', { stuck: true });
  is(a.back(a.t), true, 'Back 1'); a.run();
  a.t += 300; is(a.back(a.t), true, 'Back 2 inside the hold answers true'); a.run(); is(a.log.join(), 'close S', 'Back 2 did nothing');
  a.t += CLOSING_MS + 1; is(a.back(a.t), true, 'Back 3 after the hold'); a.run(); is(a.log.join(), 'close S,close S', 'Back 3 asks the sheet again'); is(a.prompts, 0, 'no exit prompt with a sheet open');
});

test('QA-D4. a guard that says no releases the hold at once (Discard? answered "Keep editing")', async () => {
  let answer; const a = rig(); a.sheet('Quick add', { guard: () => new Promise(r => { answer = r; }) });
  a.back(a.t); a.run(); answer(false); await null; await null;
  a.t += 50; a.back(a.t); a.run(); is(typeof answer, 'function', 'guard asked again 50 ms later, not passed over'); is(a.log.length, 0, 'nothing closed');
  answer(true); await null; await null; is(a.log.join(), 'close Quick add', 'closed once the guard agrees');
});

test('QA-D5. the task does nothing when its target changed in between', () => {
  const a = rig(); const s = a.sheet('A'); a.back(a.t); a.modals.splice(a.modals.indexOf(s), 1); a.run(); is(a.log.length, 0, 'sheet closed some other way first: the task does not close it again');
  const b = rig(); b.sheet('A'); b.back(b.t); b.sheet('B (opened since)'); b.run(); is(b.log.length, 0, 'something opened over it: neither is closed'); b.t += 10; b.back(b.t); b.run(); is(b.log.join(), 'close B (opened since)', 'the next Back closes the new top (the hold on A was dropped)');
  const c = rig({ depth: 1, hash: '#/accounts' }); c.back(c.t); c.sheet('opened since'); c.run(); is(c.log.length, 0, 'a sheet opened before the step: the screen is not left under it');
  const d = rig({ depth: 1, hash: '#/accounts' }); d.back(d.t); d.hash = '#/reports'; d.run(); is(d.log.length, 0, 'the route changed before the step: no step');
});

test('QA-D6. a step that fails ends at the exit prompt, and the next Back there leaves', () => {
  const a = rig({ depth: 1, hash: '#/accounts', backWorks: 'throw' });
  is(a.back(a.t), true, 'Back 1'); a.run(); is(a.prompts, 1, 'failed step: prompt'); a.t += 500; is(a.back(a.t), false, 'Back 2 inside the window: leave');
  const b = rig({ depth: 1, hash: '#/accounts', backWorks: 'throw' }); b.back(b.t); b.run(); b.t += EXIT_WINDOW + 100; is(b.back(b.t), true, 'Back 2 after the window: asks again'); b.run(); is(b.prompts, 2, 'second prompt, no second failed step'); is(b.log.filter(x => x === 'history.back').length, 1, 'history.back tried once only');
});

test('QA-D7. a late call still does the work of the Back before it, and nothing of its own', () => {
  const a = rig(); a.sheet('low'); a.sheet('top');
  is(a.back(a.t), true, 'Back 1'); a.t += 900; is(a.back(a.t - LATE_MS - 50), null, 'Back 2 asked too long ago: null'); is(a.log.join(), 'close top', 'Back 1 done, Back 2 touched nothing'); a.run(); is(a.modals.length, 1, 'the lower sheet is still there');
});

// What the builder calls "passed over once": measured here at the function level.
test('QA-D8. a sheet closed by Back and opened again with the SAME close function inside the hold: the next Back is not lost', { todo: 'low: only for a sheet whose close function is the same object on every open; none found on the emulator (Quick add, category, menu, Take back, 0 lost of 77), see the QA report' }, () => {
  const a = rig(); const s = a.sheet('S'); a.back(a.t); a.run(); is(a.modals.length, 0, 'closed');
  a.t += 400; a.modals.push(s); a.back(a.t); a.run();
  is(a.log.join(), 'close S,close S', 'the reopened sheet is closed by the next Back');
});
