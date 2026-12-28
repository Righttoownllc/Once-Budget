// Shell fixes after 1.75.8: what can break at the function level (back.js, startup-summary.js), and the
// wording main.jsx / app.css must keep. History, popstate, focus, inert and layout themselves are checked
// in a real engine by test/shell-fixes.browser.mjs (not part of `node --test`).
// Strings, numbers and booleans only in asserts (assert.ok): nothing here may print an object graph.
// Run from budget/web: node --test test/shell-fixes.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeBack, STEP_MS, EXIT_WINDOW, CLOSING_MS } from '../src/back.js';
import { createSummary, SETTLE, GAP, RETRY } from '../src/startup-summary.js';

const is = (got, want, what) => assert.ok(got === want, `${what}: got ${String(got)}, expected ${String(want)}`);
const src = f => readFileSync(new URL('../src/' + f, import.meta.url), 'utf8');

/**
 * The hook over a history whose steps land later, as in an engine: history.back() only asks; land()
 * carries the steps out (each from the entry current when it is taken). Tasks and waits run by hand.
 * screens: the trail above Budget, e.g. ['#/accounts', '#/accounts/demo'] = two deep.
 */
function rig({ screens = [], works = true } = {}) {
  const R = { t: 1_800_000_000_000, modals: [], tasks: [], waits: [], asked: 0, prompts: 0, backs: 0, depth: screens.length };
  const hashAt = d => (d > 0 ? screens[d - 1] : '#/budget');
  const hist = { get state() { return { depth: R.depth }; }, get length() { return screens.length + 2; }, back() { R.backs++; if (works) R.asked++; } };
  R.land = () => { while (R.asked > 0) { R.asked--; if (R.depth > 0) R.depth--; } };
  R.back = makeBack({ modals: R.modals, hist, loc: { get hash() { return hashAt(R.depth); } }, obActive: () => false, inPicker: () => false, depth: () => R.depth, home: '#/budget',
    goHome: () => { R.depth = 0; }, prompt: () => { R.prompts++; }, now: () => R.t, defer: f => { R.tasks.push(f); }, wait: (f, ms) => { R.waits.push({ f, at: R.t + ms }); } });
  R.run = () => { for (const f of R.tasks.splice(0)) f(); };
  /** Move the clock; waits that have come due run. */
  R.pass = ms => { R.t += ms; for (const w of R.waits.filter(w => w.at <= R.t)) { R.waits.splice(R.waits.indexOf(w), 1); w.f(); } };
  R.sheet = name => { const close = () => { R.closed = (R.closed || '') + name; const i = R.modals.indexOf(close); if (i >= 0) R.modals.splice(i, 1); }; R.modals.push(close); return close; };
  return R;
}

test('a history.back() that goes nowhere is noticed: the exit prompt, and Back there leaves instead of doing nothing for ever', () => {
  const a = rig({ screens: ['#/accounts'], works: false });
  is(a.back(a.t), true, 'Back 1 answers true'); a.run();
  is(a.backs, 1, 'the step was tried'); is(a.prompts, 0, 'no prompt yet: it may still land');
  a.pass(STEP_MS - 1); is(a.prompts, 0, 'not before the wait is over');
  a.pass(1); is(a.prompts, 1, 'nothing moved: "Press back again to exit"');
  a.pass(300); is(a.back(a.t), false, 'Back 2 inside the window: leave');
  // After the window: asks again, and never tries the dead step a second time.
  const b = rig({ screens: ['#/accounts'], works: false });
  b.back(b.t); b.run(); b.pass(STEP_MS); b.pass(EXIT_WINDOW + 100);
  is(b.back(b.t), true, 'Back 2 after the window answers true'); b.run();
  is(b.prompts, 2, 'prompt again'); is(b.backs, 1, 'history.back() tried once only');
  // A step that does land is left alone.
  const c = rig({ screens: ['#/accounts'] });
  c.back(c.t); c.run(); c.land(); c.pass(STEP_MS + 50);
  is(c.prompts, 0, 'a step that landed: no prompt'); is(c.depth, 0, 'on Budget');
  c.pass(100); is(c.back(c.t), true, 'next Back: the ordinary prompt'); c.run(); is(c.prompts, 1, 'shown once');
});

test('two Backs within a few ms, one screen deep: the second is Back on Budget (the prompt), so the third leaves', () => {
  // The task of Back 1 has run and its step has not landed when Back 2 arrives.
  const a = rig({ screens: ['#/accounts'] });
  is(a.back(a.t), true, 'Back 1'); a.run(); is(a.backs, 1, 'one step asked for'); is(a.depth, 1, 'not landed yet');
  a.t += 8; is(a.back(a.t), true, 'Back 2 answers true'); a.run();
  is(a.backs, 1, 'Back 2 asked for no second step'); is(a.prompts, 1, 'Back 2 showed the prompt');
  a.land(); is(a.depth, 0, 'Back 1 landed on Budget');
  a.pass(STEP_MS + 10); is(a.prompts, 1, 'the landed step is not taken for a failed one');
  is(a.back(a.t), false, 'Back 3 inside the window: leave (not one press more)');
  // Back 2 arrives before Back 1's task has run at all: Back 2 does Back 1's work first.
  const b = rig({ screens: ['#/accounts'] });
  b.back(b.t); b.t += 3; is(b.back(b.t), true, 'Back 2 at once'); b.run(); b.land();
  is(`${b.backs} ${b.prompts} ${b.depth}`, '1 1 0', 'one step, one prompt, on Budget');
  b.t += 400; is(b.back(b.t), false, 'Back 3 leaves');
  // With a sheet open nothing of this applies: the sheet first.
  const c = rig({ screens: ['#/accounts'] });
  c.back(c.t); c.run(); c.sheet('S'); c.t += 5; is(c.back(c.t), true, 'Back 2 with a sheet opened meanwhile'); c.run();
  is(c.closed, 'S', 'closes the sheet'); is(c.prompts, 0, 'no prompt');
});

test('two Backs within a few ms, two screens deep: two steps, whichever of step and task comes first', () => {
  // Step 1 lands before Back 2's task runs: the task steps from where it landed.
  const a = rig({ screens: ['#/accounts', '#/accounts/demo'] });
  a.back(a.t); a.run(); a.t += 6; is(a.back(a.t), true, 'Back 2'); a.land(); is(a.depth, 1, 'step 1 landed');
  a.run(); a.land(); is(a.depth, 0, 'step 2 taken from there: Budget'); is(a.backs, 2, 'two steps'); is(a.prompts, 0, 'no prompt');
  // Back 2's task runs first: a second history.back() behind the first, taken in turn.
  const b = rig({ screens: ['#/accounts', '#/accounts/demo'] });
  b.back(b.t); b.run(); b.t += 6; b.back(b.t); b.run(); is(b.backs, 2, 'two asked for'); b.land(); is(b.depth, 0, 'Budget');
  b.pass(STEP_MS + 10); is(b.prompts, 0, 'no prompt');
  // An ordinary Back (nothing in flight) still does nothing when the place changed under it.
  const c = rig({ screens: ['#/accounts', '#/accounts/demo'] });
  c.back(c.t); c.depth = 1; c.run(); is(c.backs, 0, 'the screen changed before the task: no step');
});

test('a sheet that is off the stack as soon as Back closes it is not held: opened again at once, the next Back closes it', () => {
  const a = rig(); const s = a.sheet('S');
  a.back(a.t); a.run(); is(a.modals.length, 0, 'closed');
  a.t += 20; a.modals.push(s); is(a.back(a.t), true, 'Back on the reopened sheet (same close function, 20 ms later)'); a.run();
  is(a.closed, 'SS', 'closed again, not passed over'); is(a.prompts, 0, 'no prompt');
  // A sheet that stays on the stack while it slides away is still held (the Back after goes under it).
  const b = rig(); let low = 0; b.modals.push(() => { low++; }); const stuck = () => {}; b.modals.push(stuck);
  b.back(b.t); b.run(); b.t += 100; b.back(b.t); b.run(); is(low, 1, 'second Back went to the sheet under the closing one');
  b.t += CLOSING_MS + 1;
});

test('main.jsx: each opening is its own stack entry; nothing navigates on a timer after a close; no replace to the screen showing', () => {
  const m = src('main.jsx');
  const um = m.slice(m.indexOf('export function useModal'), m.indexOf('// Tab and Shift+Tab stay inside'));
  assert.ok(um.includes('const onClose = () => close();'), 'useModal: a new entry per opening');
  assert.ok(um.includes('for (const f of onClose.after.splice(0)) whenSettled(f);'), 'what waits for the close runs once its history step has landed');
  assert.ok(m.includes('if (suppressPop > 0) { suppressPop--; if (dangling) dropDangling(); if (!suppressPop) runSettled(); return; }'), 'popstate of a close: then the waiting work');
  assert.ok(m.includes('if (suppressPop > 0) { whenSettled(() => nav(h)); return; }'), 'nav() itself waits for a close still on its way');
  const menu = m.slice(m.indexOf('function Menu('), m.indexOf('/** One place that turns sync state'));
  assert.ok(!/setTimeout\([^)]*nav|later\(/.test(menu), 'menu: no timer between closing and what the item does');
  assert.ok(menu.includes('const go = h => then(() => nav(h));') && menu.includes('const then = fn => { closed(fn); onClose(); };'), 'menu items: close, then go');
  assert.ok(m.includes('onGo={h => { afterClose(() => nav(h)); closeAway(); }}'), '"See them in History": after the dialog has closed');
  assert.ok(!/location\.replace\('#\/budget'\)/.test(m), 'Budget is shown in place without a navigation (showInPlace)');
  assert.ok(m.includes("if (how && how !== 'traverse') {"), 'popstate: only a step through history is a Back');
  assert.ok(m.includes('else dropDangling();'), 'a page restored on a sheet\'s entry steps off it');
  assert.ok(m.includes('onUndo={async () => { if (!(await confirmUndo(toast.msg))) return; await toast.undo(); closeToast(toast.id); }}') && m.includes('onAction={async () => { await toast.action.fn(); closeToast(toast.id); }}'), 'a toast button closes its own toast only');
  assert.ok(m.includes('{delta && !toastInAway && ('), 'no balance pill over "While you were away"');
  assert.ok(um.includes('setPageInert(++pageInertCount);') && um.includes('setPageInert(--pageInertCount);'), 'every sheet and dialog: the page behind is inert');
  const css = src('app.css');
  const blk = css.slice(css.indexOf('/* ==== Shell builder block'), css.indexOf('/* ==== end of the shell builder block'));
  assert.ok(blk.includes('.toast > .tmsg { min-width: 0; }') && blk.includes('.toast > button.tclose { position: absolute; top: 0;'), 'toast: ✕ pinned to the first line');
});

// ---- "While you were away": a batch that is due looks again by itself ------------------------------------
function summary() {
  let now = 1_000_000, id = 0;
  const timers = new Map();
  const clock = { now: () => now, setTimer: (f, ms) => { timers.set(++id, { f, at: now + ms }); return id; }, clearTimer: t => timers.delete(t) };
  const r = { blocked: false, toasts: 0, dialogs: 0, looks: 0, timers };
  r.tick = ms => { const end = now + ms; for (;;) { const next = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0]; if (!next) break; timers.delete(next[0]); now = next[1].at; next[1].f(); } now = end; };
  r.S = createSummary(clock);
  r.S.setHost({ blocked: () => { r.looks++; return r.blocked; }, toast: () => { r.toasts++; }, showing: () => false, hide() {}, show: () => { r.dialogs++; } });
  r.add = n => r.S.collect({ id: 'p' + n, kind: 'purchase', msg: 'Logged $12.00 at Demo Shop · Groceries' });
  return r;
}

test('summary: held back when it came due, then the way clears with no poke at all: still shown', () => {
  const r = summary(); r.blocked = true;
  r.add(1); r.add(2); r.tick(SETTLE);
  is(r.dialogs, 0, 'held back');
  r.tick(30000); is(r.dialogs, 0, 'for as long as something is in the way');
  r.blocked = false;   // e.g. a focused field taken off the page: no focusout, no sheet closing, no redraw of App
  r.tick(RETRY + GAP); is(r.dialogs, 1, 'shown within a second and a bit, without a poke');
  r.tick(60000); is(r.dialogs, 1, 'once'); is(r.timers.size, 0, 'and no timer left running');
  // One item is still a toast.
  const q = summary(); q.blocked = true; q.add(1); q.tick(SETTLE + 5000); q.blocked = false; q.tick(RETRY + GAP);
  is(`${q.toasts} ${q.dialogs}`, '1 0', 'one item: a toast');
});

test('summary: looking again costs nothing when nothing waits, and a poke still shows it sooner', () => {
  const r = summary();
  r.tick(60000); is(r.looks, 0, 'nothing collected: nothing looks'); is(r.timers.size, 0, 'no timer');
  r.add(1); r.add(2); r.tick(SETTLE); is(r.dialogs, 1, 'not held back: shown when due, as before');
  r.S.closed(); r.tick(60000); is(r.timers.size, 0, 'no timer after it was shown');
  const q = summary(); q.blocked = true; q.add(1); q.add(2); q.tick(SETTLE + 100);
  q.blocked = false; q.S.poke(); is(q.dialogs, 0, 'not in the same instant'); q.tick(GAP); is(q.dialogs, 1, 'a poke: after GAP');
  q.tick(5000); is(q.dialogs, 1, 'the look that was pending shows nothing twice');
});
