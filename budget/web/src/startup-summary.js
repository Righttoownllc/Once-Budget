// "While you were away": what the app did by itself (purchases logged from tap to pay, scheduled
// transactions posted, card overspending rolled, badges) used to arrive as one toast each, a chain
// that sat over the + button for many seconds. Those toasts carry `auto` (see main.jsx showToast) and
// come here instead: they are held for a short settling time, then
//   - one item   → the ordinary toast, as before;
//   - two or more → one dialog listing them (views/Away.jsx), newest first.
// Nothing here knows about the budget and nothing is stored: an item is { id?, kind, msg, opts, … } and
// the host (main.jsx) draws it. Ids already taken are never shown again in this app session.
//
// item.live: it may be the answer to something the user just tapped (a milestone, a badge). Those are
// held only during the first seconds after the app opens or comes back (arm()), while other items are
// waiting, or while the dialog or an automatic toast is up; otherwise collect() returns false and the
// caller toasts straight away.

export const SETTLE = 2000;     // ms without a new item before the batch is shown (badges are checked 1.5 s after a change)
export const MAX_WAIT = 6000;   // ms after the first item, however many keep arriving
export const WINDOW = 5000;     // ms after arm() in which `live` items count as automatic
export const GAP = 400;         // ms between a sheet closing and the batch that waited for it
export const RETRY = 1000;      // ms between looks while a batch that is due is still held back

export function createSummary({ now = () => Date.now(), setTimer = (f, ms) => setTimeout(f, ms), clearTimer = t => clearTimeout(t) } = {}) {
  let host = null;       // { blocked(), toast(item), show(items | null), showing(item), hide(item) }
  const seen = new Set();
  let pending = [], open = null, last = null;
  let first = 0, until = 0, seq = 0, due = false, timer = null, pokeTimer = null, retryTimer = null;

  const order = l => l.slice().sort((a, b) => b.when - a.when || b.seq - a.seq);

  // A batch that is due and held back (a sheet is open, a field has the focus, the app is in the
  // background) used to wait for a poke(): from a sheet closing, a field letting go, the app coming to
  // the front, App drawing again. Whatever is in the way can also go without any of those (a focused
  // field taken off the page fires no focusout; the look that a poke asked for can itself find something
  // in the way for a moment), and the batch then sat unseen until the next one. So while one is held
  // back it also looks again by itself, and once the way is clear shows it as a poke would (after GAP).
  function retry() {
    if (retryTimer != null) return;
    retryTimer = setTimer(() => {
      retryTimer = null;
      if (!host || !due || !pending.length || open) return;
      if (host.blocked()) retry(); else poke();
    }, RETRY);
  }
  function poke() {
    if (!due || !pending.length || open || pokeTimer != null) return;
    pokeTimer = setTimer(() => { pokeTimer = null; flush(); }, GAP);
  }
  function flush() {
    if (!host || !due || !pending.length || open) return;
    if (host.blocked()) return retry();
    let items = pending;
    pending = []; due = false; until = 0;
    // An automatic toast still on screen and more has arrived: both go in the dialog, not a second toast.
    if (last && host.showing?.(last)) { host.hide?.(last); items = [last, ...items]; }
    last = null;
    if (items.length === 1) { last = items[0]; host.toast(last); }
    else { open = order(items); host.show(open); }
  }

  return {
    setHost(h) { host = h; },
    /** The app opened or came back to the front: for a moment, `live` items count as automatic too. */
    arm() { until = now() + WINDOW; },
    /** True when the item was taken (it will be shown here, or was shown before); false: toast it now. */
    collect(item) {
      if (!host) return false;
      if (item.id != null && seen.has(item.id)) return true;
      const t = now(), w = +new Date(item.when ?? t);
      const it = { ...item, key: String(item.id ?? 'n' + (seq + 1)), seq: ++seq, t, when: Number.isFinite(w) ? w : t };
      if (!open && item.live && !pending.length && t >= until && !(last && host.showing?.(last))) return false;
      if (item.id != null) seen.add(item.id);
      if (open) { open = order([...open, it]); host.show(open); return true; }   // the dialog is up: add a row
      pending.push(it);
      if (pending.length === 1) first = t;
      clearTimer(timer); due = false;
      timer = setTimer(() => { due = true; flush(); }, Math.max(0, Math.min(SETTLE, first + MAX_WAIT - t)));
      return true;
    },
    /** Something that was in the way (a sheet, What's new, the first run) may be gone: look again shortly. */
    poke,
    /** The dialog was closed. */
    closed() { open = null; },
    isOpen: () => !!open,
    waiting: () => pending.length,
  };
}

const one = createSummary();
export const setSummaryHost = one.setHost, armSummary = one.arm, collect = one.collect, pokeSummary = one.poke, summaryClosed = one.closed;
