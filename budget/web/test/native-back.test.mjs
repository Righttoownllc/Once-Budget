// System Back in the Android app (src/back.js): the shell calls window.__budgetBack(askedAt) and closes
// the app only on false. Run here against a model of the page: a history that behaves like the WebView's
// (entries added without a tap are stepped over by the shell's own goBack, not by history.back()),
// and main.jsx's modal bookkeeping and popstate handler as they are in 1.75.7. No DOM, no Preact.
// Strings and numbers only in asserts (assert.ok): nothing here may print an object graph.
// Run from budget/web: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeBack, EXIT_WINDOW, LATE_MS, CLOSING_MS } from '../src/back.js';

const HOME = '#/budget';
const settle = async () => { for (let i = 0; i < 6; i++) await new Promise(r => setTimeout(r, 0)); };
const is = (got, want, what) => assert.ok(got === want, `${what}: got ${String(got)}, expected ${String(want)}`);

/** A page as the old or new shell sees it. opts.native: Android app (auto-opened sheets take no entry). */
function page({ native = true, start = HOME, defer } = {}) {
  const P = { tap: false, clock: 1766534400000,toasts: [], exited: false, closed: [], pops: 0 };
  // ---- the engine: session history + location -------------------------------------------------
  const entries = [{ state: null, hash: start, skip: false }];
  let idx = 0;
  const on = { popstate: [], hashchange: [] };
  const fire = t => on[t].slice().forEach(f => f());
  const moveTo = to => setTimeout(() => { if (to < 0 || to >= entries.length || to === idx) return; const was = entries[idx].hash; idx = to; fire('popstate'); if (entries[idx].hash !== was) fire('hashchange'); }, 0);
  // history.back() and friends count from the entry current when the step is taken (two in a row: two entries).
  const moveBy = d => setTimeout(() => { const to = idx + d; if (to < 0 || to >= entries.length || to === idx) return; const was = entries[idx].hash; idx = to; fire('popstate'); if (entries[idx].hash !== was) fire('hashchange'); }, 0);
  const hist = {
    get state() { return entries[idx].state; },
    get length() { return entries.length; },
    pushState(state, _t, url) { entries.length = idx + 1; entries.push({ state, hash: url || entries[idx].hash, skip: !P.tap }); idx++; },
    replaceState(state, _t, url) { entries[idx] = { ...entries[idx], state, hash: url || entries[idx].hash }; },
    back() { moveBy(-1); }, forward() { moveBy(1); }, go(n) { moveBy(n); },
  };
  const loc = { get hash() { return entries[idx].hash; } };
  // ---- main.jsx as in 1.75.7 (useModal, popstate, the trail), reduced to its history handling ----
  const modalStack = [];
  let suppressPop = 0, trailDepth = 0, obOn = false, picker = false;
  const openedByTap = () => !native || P.tap;
  P.open = (name, guard) => {
    const onClose = () => { P.closed.push(name); setTimeout(cleanup, 0); };   // state change, then the effect cleanup
    const cleanup = () => {
      const i = modalStack.lastIndexOf(onClose);
      if (i >= 0) { modalStack.splice(i, 1); if (onClose.entry && hist.state && hist.state.modal) { suppressPop++; hist.back(); } }
    };
    onClose.label = name;
    onClose.entry = openedByTap();
    if (onClose.entry) hist.pushState({ modal: true }, '');
    onClose.guard = () => (guard ? guard() : true);
    modalStack.push(onClose);
    return onClose;
  };
  on.popstate.push(() => {
    P.pops++;
    if (suppressPop > 0) { suppressPop--; return; }
    if (modalStack.length) {
      const top = modalStack[modalStack.length - 1];
      if (top.entry === false) { suppressPop++; hist.forward(); }
      else hist.pushState({ modal: true }, '');
      Promise.resolve(top.guard ? top.guard() : true).then(ok => { if (ok && modalStack.includes(top)) top(); });
      return;
    }
    if (obOn) return;
    if (hist.state && hist.state.root) { P.toasts.push('Press back again to exit'); return; }
    trailDepth = (hist.state && hist.state.depth) || 0;
  });
  const depthNow = () => (hist.state && typeof hist.state.depth === 'number' ? hist.state.depth : hist.state && hist.state.modal ? trailDepth : 0);
  hist.replaceState({ root: true }, '', HOME);
  if (start !== HOME) { hist.pushState({ page: true, depth: 0 }, '', HOME); hist.pushState({ sub: true, depth: 1 }, '', start); trailDepth = 1; }   // opened on a screen (a notification)
  /** A tap: the Budget entry is added at the first one (arm), then whatever the tap does. */
  P.tapped = f => { P.tap = true; if (!obOn && hist.state && hist.state.root) hist.pushState({ page: true, depth: 0 }, '', loc.hash || HOME); const r = f && f(); P.tap = false; return r; };
  P.nav = h => {
    if (h === loc.hash) return;
    const d = depthNow();
    if (h === HOME) { if (d > 0) hist.go(-d); else hist.replaceState({ page: true, depth: 0 }, '', HOME); return; }
    hist.pushState({ sub: true, depth: d + 1 }, '', h); trailDepth = d + 1;
  };
  P.replaceHash = h => { entries[idx] = { state: null, hash: h, skip: entries[idx].skip }; };   // location.replace('#/…')
  P.onboarding = v => { obOn = v; };
  P.obStep = n => hist.pushState({ ob: n }, '', loc.hash);
  P.picker = v => { picker = v; };
  // ---- the two shells -------------------------------------------------------------------------
  P.back = makeBack({ modals: modalStack, hist, loc, obActive: () => obOn, inPicker: () => picker, depth: depthNow, home: HOME, goHome: () => P.nav(HOME), prompt: () => P.toasts.push('Press back again to exit'), now: () => P.clock, ...(defer ? { defer } : {}) });
  /** The new shell: ask the page; false closes the app. */
  P.newBack = async (...asked) => { const r = P.back(...asked); if (r === false) P.exited = true; await settle(); return r; };
  /** Every shell so far: canGoBack() ? goBack() : finish(), where both step over entries added without a tap. */
  P.oldBack = async () => { let to = idx - 1; while (to >= 0 && entries[to].skip) to--; if (to < 0) P.exited = true; else moveTo(to); await settle(); };
  P.at = () => `${loc.hash} ${JSON.stringify(hist.state)} len=${entries.length} idx=${idx} open=[${modalStack.map(m => m.label).join(',')}]`;
  P.open_ = () => modalStack.map(m => m.label).join(',');
  P.idx = () => idx;
  P.len = () => entries.length;
  return P;
}

test('stacked sheets close top first, one per Back, and each takes its own history entry with it', async () => {
  const p = page();
  p.tapped(() => p.open('category'));
  p.tapped(() => p.open('takeback'));
  p.tapped(() => p.open('undo?'));
  is(p.at(), '#/budget {"modal":true} len=5 idx=4 open=[category,takeback,undo?]', 'three open');
  is(await p.newBack(), true, 'Back 1');
  is(p.at(), '#/budget {"modal":true} len=5 idx=3 open=[category,takeback]', 'after Back 1');
  is(await p.newBack(), true, 'Back 2');
  is(p.at(), '#/budget {"modal":true} len=5 idx=2 open=[category]', 'after Back 2');
  is(await p.newBack(), true, 'Back 3');
  is(p.at(), '#/budget {"page":true,"depth":0} len=5 idx=1 open=[]', 'after Back 3: on Budget, no modal entry left under the page');
  is(p.closed.join(','), 'undo?,takeback,category', 'order');
  is(p.toasts.length, 0, 'no exit prompt while closing sheets');
  is(p.exited, false, 'still in the app');
  // The next Back is the ordinary one on Budget.
  is(await p.newBack(), true, 'Back 4 asks');
  is(p.toasts.join('|'), 'Press back again to exit', 'prompt');
  is(p.at(), '#/budget {"page":true,"depth":0} len=5 idx=1 open=[]', 'the prompt moves nothing');
});

test('a dialog that opened by itself (no history entry) closes, and nothing is popped', async () => {
  const p = page();   // cold start, no tap yet: history is [root]
  p.open('away');
  is(p.at(), '#/budget {"root":true} len=1 idx=0 open=[away]', 'opened without an entry');
  is(await p.newBack(), true, 'Back closes it');
  is(p.at(), '#/budget {"root":true} len=1 idx=0 open=[]', 'closed, history untouched');
  is(p.pops, 0, 'no popstate at all');
  is(p.exited, false, 'the app stays open');
  // With a tapped confirmation on top of it: the confirmation first (its entry goes), then the dialog.
  const q = page();
  q.tapped();
  q.open('away');
  q.tapped(() => q.open('undo?'));
  is(q.at(), '#/budget {"modal":true} len=3 idx=2 open=[away,undo?]', 'dialog + question');
  is(await q.newBack(), true, 'Back 1');
  is(q.at(), '#/budget {"page":true,"depth":0} len=3 idx=1 open=[away]', 'question closed, its entry taken back');
  is(await q.newBack(), true, 'Back 2');
  is(q.at(), '#/budget {"page":true,"depth":0} len=3 idx=1 open=[]', 'dialog closed, nothing more popped');
});

test('a sheet that asks before closing: Back asks, and only a yes closes it', async () => {
  const p = page();
  let answer = false, asked = 0;
  p.tapped(() => p.open('quickadd', () => { asked++; return Promise.resolve(answer); }));
  is(await p.newBack(), true, 'Back is handled');
  is(`${asked} ${p.open_()}`, '1 quickadd', 'asked once, kept open on no');
  is(p.at(), '#/budget {"modal":true} len=3 idx=2 open=[quickadd]', 'its entry is still there');
  answer = true;
  is(await p.newBack(), true, 'Back again');
  is(p.at(), '#/budget {"page":true,"depth":0} len=3 idx=1 open=[]', 'closed on yes');
  // A guard that throws keeps the sheet (nothing typed is lost) and Back still answers.
  const q = page();
  q.tapped(() => q.open('broken', () => { throw new Error('no'); }));
  is(await q.newBack(), true, 'handled');
  is(q.open_(), 'broken', 'kept');
});

test('a screen opened since Budget goes back one screen at a time, then Budget asks before leaving', async () => {
  const p = page();
  p.tapped(() => p.nav('#/accounts'));
  p.tapped(() => p.nav('#/accounts/acc-demo'));
  is(p.at(), '#/accounts/acc-demo {"sub":true,"depth":2} len=4 idx=3 open=[]', 'two screens deep');
  is(await p.newBack(), true, 'Back 1');
  is(p.at(), '#/accounts {"sub":true,"depth":1} len=4 idx=2 open=[]', 'the account list');
  is(await p.newBack(), true, 'Back 2');
  is(p.at(), '#/budget {"page":true,"depth":0} len=4 idx=1 open=[]', 'Budget');
  is(p.toasts.length, 0, 'no prompt on the way');
  // Opened on a screen from a notification: no tap at all, every entry is one the WebView would skip.
  const n = page({ start: '#/history' });
  is(n.at(), '#/history {"sub":true,"depth":1} len=3 idx=2 open=[]', 'History over Budget');
  is(await n.newBack(), true, 'Back');
  is(n.at(), '#/budget {"page":true,"depth":0} len=3 idx=1 open=[]', 'Budget, not out of the app');
  is(n.exited, false, 'in the app');
});

test('a screen that replaced Budget (nothing under it) goes to Budget; Choose a budget is a first screen', async () => {
  const p = page();
  p.tapped();
  p.replaceHash('#/more/sync');
  is(await p.newBack(), true, 'Back');
  is(p.at(), '#/budget {"page":true,"depth":0} len=2 idx=1 open=[]', 'Budget in place');
  is(p.toasts.length, 0, 'no prompt yet');
  const q = page();
  q.tapped(() => q.nav('#/more'));
  q.replaceHash('#/budgets'); q.picker(true);
  is(await q.newBack(), true, 'Back on Choose a budget');
  is(q.toasts.length, 1, 'asks to exit');
  is(q.at().startsWith('#/budgets '), true, 'stays on the picker');
  is(await q.newBack(), false, 'second Back leaves');
});

test('on Budget with nothing open: prompt, false within the window, prompt again after it', async () => {
  const p = page();
  p.tapped();
  const where = p.at();
  is(await p.newBack(), true, 'first Back');
  is(p.toasts.length, 1, 'prompt shown');
  p.clock += EXIT_WINDOW + 1;
  is(await p.newBack(), true, 'too late: asks again');
  is(p.toasts.length, 2, 'second prompt');
  is(p.exited, false, 'still open');
  p.clock += EXIT_WINDOW;
  is(await p.newBack(), false, 'inside the window (its last millisecond): exit');
  is(p.exited, true, 'the shell closes the app');
  is(p.at(), where, 'history never moved');
  is(p.pops, 0, 'no popstate');
  // The window is spent by the exit, and by anything else Back did in between.
  is(await p.newBack(), true, 'after false, the next Back asks again');
  p.tapped(() => p.open('menu'));
  is(await p.newBack(), true, 'closes the menu');
  is(await p.newBack(), true, 'and the Back after that asks, it does not exit');
  is(p.toasts.length, 4, 'prompts');
  // A clock that went backwards doesn't count as inside the window.
  p.clock -= 5000;
  is(await p.newBack(), true, 'clock moved back: asks');
  // Before the first tap (history is just [root]): the same.
  const c = page();
  is(await c.newBack(), true, 'cold: asks');
  is(await c.newBack(), false, 'cold: exits');
  is(c.at(), '#/budget {"root":true} len=1 idx=0 open=[]', 'cold: untouched');
});

test('first-run screens: a step goes back a step, the first one asks before leaving', async () => {
  const p = page();
  p.onboarding(true);
  is(await p.newBack(), true, 'welcome: asks');
  is(p.toasts.length, 1, 'prompt');
  p.clock += EXIT_WINDOW * 2;
  p.tapped(() => p.obStep(1));
  p.tapped(() => p.obStep(2));
  is(await p.newBack(), true, 'step 2');
  is(p.at(), '#/budget {"ob":1} len=3 idx=1 open=[]', 'back to step 1');
  is(await p.newBack(), true, 'step 1');
  is(p.at(), '#/budget {"root":true} len=3 idx=0 open=[]', 'back to welcome');
  is(await p.newBack(), true, 'welcome asks again');
  is(await p.newBack(), false, 'and leaves on the second');
});

test('never throws, and never traps: broken surroundings still end at the exit prompt', () => {
  const boom = () => { throw new Error('not ready'); };
  const bad = makeBack({ modals: null, hist: { get state() { return boom(); }, get length() { return boom(); }, back: boom }, loc: { get hash() { return boom(); } }, obActive: boom, inPicker: boom, depth: boom, home: HOME, goHome: boom, prompt: boom, now: boom });
  is(bad.used, false, 'not used before the first call');
  is(bad(), true, 'first');
  is(bad.used, true, 'used after it');
  is(bad(), false, 'second: out');
  // A history that says there is a screen under this one when there is not: no dead Back.
  let backs = 0;
  const lone = makeBack({ modals: [], hist: { state: { sub: true, depth: 1 }, length: 1, back() { backs++; } }, loc: { hash: HOME }, obActive: () => false, inPicker: () => false, depth: () => 1, home: HOME, goHome() {}, prompt() {}, now: () => 5 });
  is(lone(), true, 'asks');
  is(lone(), false, 'leaves');
  is(backs, 0, 'no history.back() into nothing');
  // goHome that doesn't get there: the prompt, not a Back that does nothing for ever.
  const stuck = makeBack({ modals: [], hist: { state: null, length: 1, back() {} }, loc: { hash: '#/more/sync' }, obActive: () => false, inPicker: () => false, depth: () => 0, home: HOME, goHome() {}, prompt() {}, now: () => 5 });
  is(stuck(), true, 'asks');
  is(stuck(), false, 'leaves');
});

test('a Back that arrives late (the page was busy, the shell stopped waiting) does nothing and answers null', async () => {
  is(LATE_MS, 400, 'threshold');
  // Two stacked sheets: the late call closes neither, asks no guard, moves no history.
  const p = page();
  let asked = 0;
  p.tapped(() => p.open('category'));
  p.tapped(() => p.open('takeback', () => { asked++; return true; }));
  const before = p.at();
  is(await p.newBack(p.clock - LATE_MS - 1), null, 'one millisecond over: null');
  is(await p.newBack(p.clock - 60000), null, 'a minute over: null');
  is(`${p.at()} asked=${asked} closed=${p.closed.length} pops=${p.pops} toasts=${p.toasts.length} exited=${p.exited}`, `${before} asked=0 closed=0 pops=0 toasts=0 exited=false`, 'nothing changed');
  // Exactly at the threshold, and just under it: on time.
  is(await p.newBack(p.clock - LATE_MS), true, 'exactly at the threshold acts');
  is(p.open_(), 'category', 'top sheet closed');
  is(await p.newBack(p.clock - LATE_MS + 1), true, 'just under acts');
  is(p.open_(), '', 'second sheet closed');
  is(p.closed.join(','), 'takeback,category', 'one sheet per on-time Back');
  // A screen: a late call doesn't leave it, and doesn't go to Budget from a screen that replaced it.
  const s = page();
  s.tapped(() => s.nav('#/accounts'));
  const on = s.at();
  is(await s.newBack(s.clock - 2000), null, 'late on a screen');
  is(s.at(), on, 'still there');
  is(await s.newBack(s.clock), true, 'on time');
  is(s.at(), '#/budget {"page":true,"depth":0} len=3 idx=1 open=[]', 'Budget');
  const r = page();
  r.tapped();
  r.replaceHash('#/more/sync');
  is(await r.newBack(r.clock - 2000), null, 'late on a screen that replaced Budget');
  is(r.at().startsWith('#/more/sync '), true, 'not sent to Budget');
});

test('a late Back neither arms, spends nor fakes "Press back again to exit"', async () => {
  // Late first: no prompt, and the next on-time Back is a first Back (asks), not an exit.
  const a = page();
  a.tapped();
  const where = a.at();
  is(await a.newBack(a.clock - 1000), null, 'late');
  is(a.toasts.length, 0, 'no prompt');
  is(await a.newBack(a.clock), true, 'on time: asks');
  is(a.toasts.length, 1, 'one prompt');
  // Late between the two on-time Backs: the window stays armed, and the late one is not the exit.
  a.clock += 500;
  is(await a.newBack(a.clock - 450), null, 'late in between');
  is(`${a.exited} ${a.toasts.length}`, 'false 1', 'neither out nor asked again');
  a.clock += 500;
  is(await a.newBack(a.clock - 10), false, 'second on-time Back inside the window: exit');
  is(a.exited, true, 'out');
  is(a.at(), where, 'history never moved');
  // A late call doesn't stretch the window either.
  const b = page();
  is(await b.newBack(b.clock), true, 'asks');
  b.clock += EXIT_WINDOW;
  is(await b.newBack(b.clock - 5000), null, 'late at the end of the window');
  b.clock += 1;
  is(await b.newBack(b.clock), true, 'window over: asks again');
  is(`${b.exited} ${b.toasts.length}`, 'false 2', 'still in, two prompts');
});

test('the time of the press never disables Back: future, absurd, missing or broken values act as ever', async () => {
  const closes = async asked => { const p = page(); p.tapped(() => p.open('menu')); const r = await p.newBack(...asked(p)); return `${String(r)} [${p.open_()}]`; };
  is(await closes(() => []), 'true []', 'no argument');
  is(await closes(p => [p.clock]), 'true []', 'now');
  is(await closes(p => [p.clock + 1]), 'true []', 'a millisecond ahead');
  is(await closes(p => [p.clock + 5000]), 'true []', 'seconds ahead');
  is(await closes(p => [p.clock + 86400000 * 365]), 'true []', 'a year ahead (clock set back)');
  is(await closes(() => [Number.MAX_VALUE]), 'true []', 'absurdly large');
  is(await closes(() => [0]), 'true []', 'zero is no time');
  is(await closes(() => [-1766534400000]), 'true []', 'negative is no time');
  is(await closes(() => [NaN]), 'true []', 'NaN');
  is(await closes(() => [Infinity]), 'true []', 'Infinity');
  is(await closes(() => [-Infinity]), 'true []', '-Infinity');
  is(await closes(() => [undefined]), 'true []', 'undefined');
  is(await closes(() => [null]), 'true []', 'null');
  is(await closes(p => [String(p.clock - 5000)]), 'true []', 'a string, even a late-looking one');
  is(await closes(p => [{ valueOf: () => p.clock - 5000 }]), 'true []', 'an object');
  is(await closes(() => [{ valueOf() { throw new Error('no'); }, toString() { throw new Error('no'); } }]), 'true []', 'an object that throws when read');
  is(await closes(p => [[p.clock - 5000]]), 'true []', 'an array');
  is(await closes(() => [true]), 'true []', 'a boolean');
  is(await closes(() => [Symbol('x')]), 'true []', 'a symbol');
  is(await closes(p => [p.clock, p.clock - 5000]), 'true []', 'only the first argument counts');
  // A clock that can't be read, or reads nonsense: on time. Exit still works on the second Back.
  const boom = () => { throw new Error('not ready'); };
  for (const [what, now] of [['throws', boom], ['NaN', () => NaN], ['text', () => 'soon'], ['nothing', () => undefined]]) {
    const f = makeBack({ modals: [], hist: { state: null, length: 1, back() {} }, loc: { hash: HOME }, obActive: () => false, inPicker: () => false, depth: () => 0, home: HOME, goHome() {}, prompt() {}, now });
    is(f(12345), true, `clock ${what}: acts`);
  }
  // Broken surroundings and a late call together: still null, still no throw.
  const bad = makeBack({ modals: null, hist: { get state() { return boom(); }, get length() { return boom(); }, back: boom }, loc: { get hash() { return boom(); } }, obActive: boom, inPicker: boom, depth: boom, home: HOME, goHome: boom, prompt: boom, now: () => 9000 });
  is(bad(1000), null, 'late');
  is(bad(9000), true, 'on time: asks');
  is(bad(1000), null, 'late again');
  is(bad(9000), false, 'on time: out');
});

// ---- the answer first, the work in a later task ------------------------------------------------
/** A scheduler the test runs by hand: nothing deferred happens until run(). */
function tasks() {
  const q = [];
  const defer = f => { q.push(f); };
  return { defer, run: () => { const n = q.length; q.splice(0).forEach(f => f()); return n; }, size: () => q.length, all: q };
}
const seen = p => `${p.at()} closed=${p.closed.join(',')} pops=${p.pops} toasts=${p.toasts.length}`;

test('the answer is returned before anything is closed, asked, moved or shown; the task then does it', async () => {
  // A sheet with a guard.
  const t = tasks(), p = page({ defer: t.defer });
  let asked = 0;
  p.tapped(() => p.open('quickadd', () => { asked++; return true; }));
  let before = `${seen(p)} asked=${asked}`;
  is(p.back(p.clock), true, 'sheet: answered');
  is(`${seen(p)} asked=${asked}`, before, 'sheet: nothing done at return, the guard not even asked');
  is(t.size(), 1, 'sheet: one task waiting');
  await settle();
  is(`${seen(p)} asked=${asked}`, before, 'sheet: still nothing until the task runs (no microtask, no timer of its own)');
  t.run(); await settle();
  is(`${p.at()} asked=${asked}`, '#/budget {"page":true,"depth":0} len=3 idx=1 open=[] asked=1', 'sheet: closed by the task');
  // A screen to go back from.
  const t2 = tasks(), s = page({ defer: t2.defer });
  s.tapped(() => s.nav('#/accounts'));
  before = seen(s);
  is(s.back(s.clock), true, 'screen: answered');
  await settle();
  is(seen(s), before, 'screen: not left yet');
  t2.run(); await settle();
  is(s.at(), '#/budget {"page":true,"depth":0} len=3 idx=1 open=[]', 'screen: left by the task');
  // A screen that replaced Budget.
  const t3 = tasks(), r = page({ defer: t3.defer });
  r.tapped(); r.replaceHash('#/more/sync');
  before = seen(r);
  is(r.back(r.clock), true, 'replaced: answered');
  is(seen(r), before, 'replaced: not on Budget yet');
  t3.run();
  is(r.at(), '#/budget {"page":true,"depth":0} len=2 idx=1 open=[]', 'replaced: Budget by the task');
  // Budget: the prompt.
  const t4 = tasks(), b = page({ defer: t4.defer });
  b.tapped();
  is(b.back(b.clock), true, 'Budget: answered');
  is(b.toasts.length, 0, 'Budget: no prompt at return');
  t4.run();
  is(b.toasts.join('|'), 'Press back again to exit', 'Budget: prompt by the task');
  is(t4.run(), 0, 'nothing more was scheduled');
});

test('slow work cannot hold the answer back: a slow close, a slow guard, a guard that never answers', async () => {
  const log = [];
  const t = tasks(), p = page({ defer: t.defer });
  p.tapped(() => p.open('slow', () => { log.push('guard'); return true; }));
  const realClosed = p.closed.push.bind(p.closed);
  p.closed.push = n => { log.push('close'); return realClosed(n); };
  const r = p.back(p.clock);
  log.push('answer ' + String(r));
  await settle();
  log.push('task');
  t.run(); await settle();
  is(log.join(' > '), 'answer true > task > guard > close', 'order');
  // A guard whose question is never answered: Back answered long before, and the sheet stays.
  const t2 = tasks(), q = page({ defer: t2.defer });
  q.tapped(() => q.open('quickadd', () => new Promise(() => {})));
  is(q.back(q.clock), true, 'answered');
  t2.run(); await settle();
  is(q.open_(), 'quickadd', 'kept while the question is open');
  // With the real scheduler too: nothing has happened when the call returns.
  const d = page();
  d.tapped(() => d.open('menu'));
  is(d.back(d.clock), true, 'default scheduler: answered');
  is(`${d.closed.length} ${d.open_()}`, '0 menu', 'default scheduler: not closed at return');
  await Promise.resolve(); await Promise.resolve();
  is(d.closed.length, 0, 'default scheduler: not in a microtask either');
  await settle();
  is(`${d.closed.join(',')} [${d.open_()}]`, 'menu []', 'default scheduler: closed in a later task');
});

test('two Backs in a row with no task in between close two stacked sheets, in order, one each', async () => {
  const t = tasks(), p = page({ defer: t.defer });
  p.tapped(() => p.nav('#/accounts'));
  p.tapped(() => p.open('category'));
  p.tapped(() => p.open('takeback'));
  is(p.back(p.clock), true, 'Back 1');
  is(p.closed.length, 0, 'nothing yet');
  is(p.back(p.clock), true, 'Back 2');
  is(p.closed.join(','), 'takeback', 'Back 2 did what Back 1 owed first (the sheet is still on the stack, closing)');
  is(p.open_(), 'category,takeback', 'the page has not taken it off yet');
  // A third before the page has caught up: both sheets are closing, so it closes nothing more and
  // doesn't leave the screen under them either.
  is(p.back(p.clock), true, 'Back 3');
  is(p.closed.join(','), 'takeback,category', 'Back 3 did what Back 2 owed');
  is(t.run() >= 1, true, 'the tasks run late');
  await settle();
  is(p.closed.join(','), 'takeback,category', 'each closed once, top first');
  is(p.at(), '#/accounts {"sub":true,"depth":1} len=5 idx=2 open=[]', 'both gone, still on the screen under them');
  is(p.toasts.length, 0, 'no prompt');
  // The same with the tasks running by themselves (timers), calls back to back.
  const d = page();
  d.tapped(() => d.open('category'));
  d.tapped(() => d.open('takeback'));
  d.tapped(() => d.open('undo?'));
  is(`${d.back(d.clock)} ${d.back(d.clock)}`, 'true true', 'two in a row');
  await settle();
  is(`${d.closed.join(',')} [${d.open_()}]`, 'undo?,takeback [category]', 'two closed, the third kept');
  // A sheet that was asked to close and stayed is Back's again once the hold is over.
  const t3 = tasks(), k = page({ defer: t3.defer });
  let closes = 0;
  const stay = () => { closes++; }; stay.guard = () => true;
  const f = makeBack({ modals: [stay], hist: { state: null, length: 1, back() {} }, loc: { hash: HOME }, obActive: () => false, inPicker: () => false, depth: () => 0, home: HOME, goHome() {}, prompt() {}, now: () => k.clock, defer: t3.defer });
  is(f(k.clock), true, 'asked to close'); t3.run();
  is(f(k.clock), true, 'right after: held, nothing'); t3.run();
  is(closes, 1, 'closed once');
  k.clock += CLOSING_MS + 1;
  is(f(k.clock), true, 'later'); t3.run();
  is(closes, 2, 'asked again: no sheet is skipped for ever');
});

test('what Back decided on is gone when its task runs: the task does nothing, and nothing else instead', async () => {
  // The sheet was closed by a tap in between: the one under it stays, its guard is not asked.
  const t = tasks(), p = page({ defer: t.defer });
  let asked = 0;
  p.tapped(() => p.nav('#/accounts'));
  p.tapped(() => p.open('category', () => { asked++; return true; }));
  const top = p.tapped(() => p.open('takeback'));
  is(p.back(p.clock), true, 'Back');
  top(); await settle();
  is(p.open_(), 'category', 'closed by the tap');
  const before = `${seen(p)} asked=${asked}`;
  is(t.run(), 1, 'the task runs');
  await settle();
  is(`${seen(p)} asked=${asked}`, before, 'and does nothing: one sheet closed, the screen not left');
  // The old shell's Back (popstate) got in first.
  const t2 = tasks(), o = page({ defer: t2.defer });
  o.tapped(() => o.open('category'));
  o.tapped(() => o.open('takeback'));
  is(o.back(o.clock), true, 'Back');
  await o.oldBack();
  is(o.open_(), 'category', 'popstate closed the top one');
  t2.run(); await settle();
  is(`${o.closed.join(',')} [${o.open_()}]`, 'takeback [category]', 'the task closes no second sheet');
  // Something opened over it in between: neither is closed by this Back.
  const t3 = tasks(), v = page({ defer: t3.defer });
  v.tapped(() => v.open('category'));
  is(v.back(v.clock), true, 'Back');
  v.open('away');
  t3.run(); await settle();
  is(`${v.closed.length} [${v.open_()}]`, '0 [category,away]', 'nothing closed');
  is(v.back(v.clock), true, 'the next Back'); t3.run(); await settle();
  is(v.open_(), 'category', 'closes the new top one (the first is not held back)');
  // A screen: the route changed in between (popstate, a tap on a tab).
  const t4 = tasks(), s = page({ defer: t4.defer });
  s.tapped(() => s.nav('#/accounts'));
  s.tapped(() => s.nav('#/accounts/acc-demo'));
  is(s.back(s.clock), true, 'Back on the account');
  await s.oldBack();
  is(s.at(), '#/accounts {"sub":true,"depth":1} len=4 idx=2 open=[]', 'already one screen back');
  t4.run(); await settle();
  is(s.at(), '#/accounts {"sub":true,"depth":1} len=4 idx=2 open=[]', 'the task takes no second step');
  // A screen, and a sheet opened in between: the screen under the sheet is not left.
  const t5 = tasks(), w = page({ defer: t5.defer });
  w.tapped(() => w.nav('#/accounts'));
  is(w.back(w.clock), true, 'Back on a screen');
  w.open('away');
  t5.run(); await settle();
  is(w.at(), '#/accounts {"sub":true,"depth":1} len=3 idx=2 open=[away]', 'nothing moved');
  // A screen that replaced Budget, left by a tap in between: not sent to Budget from the new one.
  const t6 = tasks(), r = page({ defer: t6.defer });
  r.tapped(); r.replaceHash('#/more/sync');
  is(r.back(r.clock), true, 'Back');
  r.tapped(() => r.nav('#/reports'));
  const there = r.at();
  t6.run(); await settle();
  is(r.at(), there, 'stays on the screen tapped to');
});

test('Budget: the exit window opens when Back is answered, so a second Back before the task still exits', () => {
  const t = tasks(), p = page({ defer: t.defer });
  p.tapped();
  const where = p.at();
  is(p.back(p.clock), true, 'first');
  is(p.toasts.length, 0, 'prompt not shown yet');
  is(p.back(p.clock + 1), false, 'second, before any task: exit');
  is(p.toasts.length, 1, 'the prompt owed by the first was shown first, once');
  is(t.run(), 1, 'the stale task');
  is(p.toasts.length, 1, 'shows nothing again');
  is(p.at(), where, 'history never moved');
  is(p.back(p.clock), true, 'after the exit answer: asks again');
  is(t.run(), 1, 'one task');
  is(p.toasts.length, 2, 'one more prompt');
});

test('a late Back does what the Back before it still owed, then answers null and schedules nothing', async () => {
  const t = tasks(), p = page({ defer: t.defer });
  let asked = 0;
  p.tapped(() => p.open('category', () => { asked++; return true; }));
  p.tapped(() => p.open('takeback'));
  is(p.back(p.clock), true, 'on time');
  is(t.size(), 1, 'one task');
  is(p.back(p.clock - LATE_MS - 1), null, 'late');
  is(p.closed.join(','), 'takeback', 'the on-time Back was done (it was answered true)');
  is(t.size(), 1, 'the late one scheduled nothing');
  t.run(); await settle();
  is(`${p.closed.join(',')} [${p.open_()}] asked=${asked}`, 'takeback [category] asked=0', 'and the late one closed nothing itself');
  // Late with nothing owed: nothing at all.
  const before = seen(p);
  is(p.back(p.clock - 5000), null, 'late again');
  is(`${seen(p)} ${t.size()}`, `${before} 0`, 'untouched, nothing scheduled');
});

test('a guard that says no, at once or later: the sheet stays and the next Back asks it again', async () => {
  for (const [what, no] of [['at once', () => false], ['later', () => Promise.resolve(false)], ['by failing', () => Promise.reject(new Error('no'))], ['by throwing', () => { throw new Error('no'); }]]) {
    const t = tasks(), p = page({ defer: t.defer });
    let asked = 0, answer = no;
    p.tapped(() => p.open('category'));
    p.tapped(() => p.open('quickadd', () => { asked++; return answer(); }));
    is(p.back(p.clock), true, `${what}: Back 1`);
    is(asked, 0, `${what}: not asked at return`);
    t.run(); await settle();
    is(`${asked} [${p.open_()}] ${p.closed.length}`, '1 [category,quickadd] 0', `${what}: asked once, both kept`);
    is(p.back(p.clock), true, `${what}: Back 2`); t.run(); await settle();
    is(`${asked} [${p.open_()}]`, '2 [category,quickadd]', `${what}: the same sheet asked again, the one under it not closed`);
    answer = () => true;
    is(p.back(p.clock), true, `${what}: Back 3`); t.run(); await settle();
    is(`${asked} [${p.open_()}]`, '3 [category]', `${what}: closed on yes`);
  }
});

test('a scheduler that throws or never runs: the next Back does what was owed, once', async () => {
  for (const [what, defer] of [['throws', () => { throw new Error('no timers'); }], ['never runs', () => {}]]) {
    const p = page({ defer });
    p.tapped(() => p.open('category'));
    p.tapped(() => p.open('takeback'));
    is(p.back(p.clock), true, `${what}: Back 1 answers`);
    await settle();
    is(p.closed.length, 0, `${what}: nothing done yet`);
    is(p.back(p.clock), true, `${what}: Back 2 answers`);
    is(p.closed.join(','), 'takeback', `${what}: Back 2 did Back 1's close`);
    await settle();
    is(p.back(p.clock), true, `${what}: Back 3 answers`);
    await settle();
    is(`${p.closed.join(',')} [${p.open_()}]`, 'takeback,category []', `${what}: one sheet per Back, each once`);
    is(p.back(p.clock), true, `${what}: Back 4 on Budget`);
    is(p.back(p.clock), false, `${what}: Back 5 exits`);
    is(p.toasts.length, 1, `${what}: one prompt`);
  }
  // A scheduler that runs a task twice, and runs it after a later Back already did it.
  const q = [], p = page({ defer: f => { q.push(f); } });
  p.tapped(() => p.nav('#/accounts'));
  p.tapped(() => p.nav('#/accounts/acc-demo'));
  is(p.back(p.clock), true, 'Back');
  q[0](); q[0](); await settle(); q[0](); await settle();
  is(p.at(), '#/accounts {"sub":true,"depth":1} len=4 idx=2 open=[]', 'one step, not three');
});

test('old shell (the page is never asked): Back is what it was in 1.75.7', async () => {
  // Tapped sheets: one entry each, Back closes the top one.
  const p = page();
  p.tapped(() => p.open('category'));
  p.tapped(() => p.open('takeback'));
  await p.oldBack();
  is(p.at(), '#/budget {"modal":true} len=4 idx=2 open=[category]', 'top closed');
  is(p.back.used, false, 'the hook was never called');
  // A dialog that opened by itself after an earlier tap: no entry; Back leaves Budget's entry, the page
  // steps forward again and closes the dialog.
  const q = page();
  q.tapped();
  q.open('away');
  is(q.at(), '#/budget {"page":true,"depth":0} len=2 idx=1 open=[away]', 'no entry taken');
  await q.oldBack();
  is(q.at(), '#/budget {"page":true,"depth":0} len=2 idx=1 open=[]', 'closed, back where it was');
  is(q.toasts.length, 0, 'no exit prompt');
  await q.oldBack();
  is(q.toasts.join('|'), 'Press back again to exit', 'then the ordinary Back on Budget');
  is(q.exited, false, 'not out yet');
  await q.oldBack();
  is(q.exited, true, 'out on the next');
  // In a browser every sheet keeps its entry, opened by a tap or not.
  const w = page({ native: false });
  w.open('whatsnew');
  is(w.at(), '#/budget {"modal":true} len=2 idx=1 open=[whatsnew]', 'browser: entry taken');
  // The case the new shell is for: at a cold start the old one has nothing to go back to.
  const c = page();
  c.open('away');
  await c.oldBack();
  is(c.exited, true, 'old shell: Back on a dialog at cold start leaves the app (what the hook fixes)');
});

test('main.jsx: the hook is set once at start for app and browser alike, and popstate handling is untouched', () => {
  const m = readFileSync(new URL('../src/main.jsx', import.meta.url), 'utf8');
  assert.ok(m.includes("window.__budgetBack = makeBack({ modals: modalStack, hist: history, loc: location, obActive, inPicker: () => pickerActive, depth: depthNow, home: HOME, goHome: () => nav(HOME), prompt: () => exitToast() });"), 'wired to the real stack, history and trail');
  assert.ok(m.split('window.__budgetBack').length === 2, 'set in one place');
  assert.ok(!/isNative[^\n]*__budgetBack|__budgetBack[^\n]*isNative/.test(m), 'not only in the app');
  // What old shells and browsers rely on (1.75.7), word for word.
  assert.ok(m.includes("onClose.entry = openedByTap();\n    if (onClose.entry) history.pushState({ modal: true }, '');"), 'useModal: entry only for a tapped sheet in the app');
  assert.ok(m.includes('if (onClose.entry && history.state && history.state.modal) { suppressPop++; history.back(); }'), 'useModal: a closing sheet takes its entry back');
  assert.ok(m.includes("if (top.entry === false) { suppressPop++; history.forward(); }\n    else history.pushState({ modal: true }, '');"), 'popstate: forward again for a sheet without an entry');
  assert.ok(m.includes('if (history.state && history.state.root) {\n    // Back on Budget'), 'popstate: the exit prompt on the first entry');
  const b = readFileSync(new URL('../src/back.js', import.meta.url), 'utf8');
  assert.ok(!/pushState|replaceState|addEventListener|localStorage|sessionStorage/.test(b.replace(/^\s*\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')), 'back.js adds no history entries, listeners or stored state');
});
