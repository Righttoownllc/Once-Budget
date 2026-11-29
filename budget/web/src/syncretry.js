// When to try a sync again after one failed or was held back (unreachable, signed out, the server no
// longer has this budget, main moved, pin and copy disagree). store.js retries on its own: before
// v1.73.6 that was every 1.5 s for as long as changes waited, forever (a request each time, battery
// and data). Now each failure in a row doubles the wait, 1.5 s up to 5 minutes; a sync that works,
// Sync now, coming back online, the app coming back to the screen and new server settings start over.
// A change made on this device still goes up 1.5 s later, as before (store.js autoSync).
export const RETRY_FIRST = 1500;
export const RETRY_MAX = 5 * 60_000;

/** The wait after `fails` failures in a row (0: the usual 1.5 s). */
export const retryDelay = fails => (fails <= 0 ? RETRY_FIRST : Math.min(RETRY_FIRST * 2 ** (fails - 1), RETRY_MAX));

/** The retry schedule. clock: ms now (tests pass their own). */
export function syncRetry(clock = () => Date.now()) {
  let fails = 0, next = 0;
  return {
    get fails() { return fails; },
    /** A sync failed or was held back: wait longer before the next automatic one. */
    failed() { fails++; next = clock() + retryDelay(fails); },
    /** A sync worked, or something changed that may make it work: back to the usual timing. */
    reset() { fails = 0; next = 0; },
    /** An automatic sync may go now. */
    due() { return clock() >= next; },
    /** ms until the next automatic sync may go (0: now). */
    wait() { return Math.max(0, next - clock()); },
  };
}
