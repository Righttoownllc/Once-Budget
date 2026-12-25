// System Back for the Android app: the shell asks the page first (window.__budgetBack, set in
// main.jsx) instead of walking the WebView's history itself. That history can't be trusted there:
// Android's WebView steps over entries added without a tap, so Back on a dialog the app opened by
// itself, or the Back after one that closed a sheet, found nothing to go back to and closed the app.
//   true  = handled here (something closed, a screen back, or "Press back again to exit" shown)
//   false = nothing open, on the first screen, and Back was pressed twice: the shell closes the app
//   null  = asked too late (the shell sends the time of the press): nothing decided here
// The answer goes out first; what it stands for is done in a later task (see makeBack).
// Browsers and older app versions never call it; for them Back stays with popstate (main.jsx).

/** How long "Press back again to exit" stays armed: as long as its toast shows. */
export const EXIT_WINDOW = 2500;
/** A call that arrives more than this long after the press it answers is dropped (the shell waits 600). */
export const LATE_MS = 400;
const pathOf = h => (h || '').split('?')[0];

/** A sheet this Back has closed counts as gone for this long even while it is still on the stack (it
 * leaves at the next paint, or after its slide-down), so the next Back goes to the one under it. */
export const CLOSING_MS = 1000;

/**
 * modals: the open sheets and dialogs, top last (useModal's stack; each is its close function, with
 *   .guard). hist, loc: history and location. depth(): screens opened since Budget (main.jsx depthNow).
 * obActive(): the first-run screens are showing. inPicker(): "Choose a budget" is showing.
 * goHome(): show Budget in place. prompt(): show "Press back again to exit".
 * defer(f): run f in a later task (not a microtask): after the answer has gone to the shell.
 *
 * The call only decides and answers. What it decided is done in a later task, so that no close, guard,
 * render or navigation can hold the answer back past the shell's wait (it would then do its own Back
 * as well: one press, two steps). The task does that one thing only if it is still there to do.
 */
export function makeBack({ modals, hist, loc, obActive, inPicker, depth, home, goHome, prompt, now = Date.now, windowMs = EXIT_WINDOW, defer = f => setTimeout(f, 0) }) {
  let armed = null;
  let pending = null;   // what the last Back decided and hasn't done yet (one at most)
  let dead = null;      // where a step or the way to Budget failed: Back there asks to exit instead
  const closing = new Map();   // sheets this Back is closing -> when
  // A step that fails counts as "nothing to do here", so Back always ends at the exit prompt: it can
  // neither throw nor leave the user with a Back that does nothing for ever.
  const step = f => { try { return f(); } catch { return false; } };
  const flush = () => { const f = pending; pending = null; if (f) step(f); };
  const later = f => { pending = f; step(() => defer(() => { if (pending === f) flush(); })); };
  const clock = () => { try { return now(); } catch { return NaN; } };
  const ask = () => {
    let t = 0;
    try { t = now(); } catch {}
    armed = t;
    step(prompt);
  };
  // 1. The top sheet or dialog, one per Back, closed the way a tap outside closes it: its guard first
  // (Quick add asks before dropping what was typed), then its own close, which also takes its history
  // entry back if it has one (useModal's cleanup). A sheet an earlier Back is closing is passed over
  // (an unreadable clock: it is not, and Back asks it to close again, which does nothing).
  const held = (m, t) => { const at = closing.get(m); return typeof at === 'number' && t - at >= 0 && t - at <= CLOSING_MS; };
  const topOpen = self => {
    const t = clock();
    for (let i = modals.length - 1; i >= 0; i--) if (modals[i] === self || !held(modals[i], t)) return modals[i];
    return null;
  };
  const closeTop = () => {
    for (const m of closing.keys()) if (!modals.includes(m)) closing.delete(m);
    if (!modals.length) return false;
    const top = topOpen();
    if (!top) return true;   // all of them are closing: this Back has nothing left to close, and nothing under them is touched
    closing.set(top, clock());
    const keep = () => { closing.delete(top); };
    later(() => {
      // Closed some other way since, or something opened over it: nothing.
      if (step(() => topOpen(top)) !== top) return keep();
      const shut = ok => { if (ok && step(() => modals.includes(top))) { closing.set(top, clock()); try { top(); } catch { keep(); } } else keep(); };
      let ok;
      try { ok = top.guard ? top.guard() : true; } catch { return keep(); }
      if (ok && typeof ok.then === 'function') ok.then(shut, keep); else shut(ok);
    });
    return true;
  };
  // Where a step is taken from: the task goes only if Back is still there (no other Back, tap or
  // route change got in first) and nothing has opened over it.
  const where = () => { try { const st = hist.state; return `${loc.hash} ${hist.length} ${st && st.ob} ${depth()}`; } catch { return null; } };
  const go = (can, f) => {
    const at = where();
    if (at === null || at === dead || !can()) return false;
    later(() => {
      if (step(() => modals.length > 0) || where() !== at || !step(can)) return;
      if (!step(f)) { dead = at; ask(); }
    });
    return true;
  };
  // 2. A screen opened since Budget (a tab, an account, History, a Settings page) or a first-run step:
  // one entry back, as Back in a browser. history.back() from the page isn't subject to the WebView's
  // skipping. Not from "Choose a budget": Back there is Back on the first screen.
  const canStep = () => {
    if (inPicker() || hist.length < 2) return false;
    const st = hist.state;
    return !!((obActive() && st && typeof st.ob === 'number') || depth() > 0);
  };
  const stepBack = () => go(canStep, () => { hist.back(); return true; });
  // 3. Some other screen with nothing under it (it replaced Budget): Budget.
  const canHome = () => {
    if (inPicker() || obActive()) return false;
    const p = pathOf(loc.hash);
    return !(!p || p === '#' || p === '#/' || p === home);
  };
  const toHome = () => go(canHome, () => { goHome(); return pathOf(loc.hash) === home; });
  const back = askedAt => {
    back.used = true;
    // What the Back before this one decided is done first (its task hasn't run yet), so this one
    // decides on what that one left: never the same sheet twice, never one passed over.
    flush();
    // 0. Asked too long ago (the page was busy): the shell has stopped waiting and done its own Back,
    // so acting now would make one press count twice. Nothing is touched, not even the exit window.
    // Only a real time of pressing that this clock can read counts: a time in the future (the clock
    // was changed) is never late, and no time at all (a shell that sends none) is Back as ever.
    if (typeof askedAt === 'number' && Number.isFinite(askedAt) && askedAt > 0) {
      let n = NaN;
      try { n = now(); } catch {}
      if (typeof n === 'number' && n - askedAt > LATE_MS) return null;
    }
    if (step(closeTop) || step(stepBack) || step(toHome)) { armed = null; return true; }
    // 4. Nothing to close and nowhere to go back to: ask once, leave on the second Back. The window
    // opens now; the prompt itself is shown by the task.
    let t = 0;
    try { t = now(); } catch {}
    if (armed !== null && t >= armed && t - armed <= windowMs) { armed = null; return false; }
    armed = t;
    later(() => step(prompt));
    return true;
  };
  /** True once the shell has called it: an app version that asks the page on Back. */
  back.used = false;
  return back;
}
