// Android's navigation bar follows the page (bridge v15, ui.theme): dark or light, in the colour at
// the bottom of the screen (the bottom bar's on most screens, the page's elsewhere, dimmed by an open
// dialog's overlay). The page's theme is the one theme.js set on <html data-theme> (Settings › General ›
// Theme: the system's, Light, Dark or AMOLED), so this runs at start, when that changes (the setting, or
// the system's while following it), when the screen changes (the bottom bar comes and goes) and when a
// dialog opens or closes. Only a change is sent, except after the system's dark mode changes or the
// app comes back: the shell (1.73.3) then repaints the bar in its own colours by itself, so it is sent
// again even if the page's theme is the same (at once and again a moment later, after the repaint).
// Bridge 16 adds the status bar: the colour at the top of the page, whether the theme was picked on
// purpose (so the shell keeps it at start even when the system's mode differs) and whether a dialog's
// overlay is dimming the colours just for now (fullTheme). Older apps: nothing.
import { hasUiTheme, hasUiThemeTop, setUiTheme } from './platform.js';
import { themePref, THEME_COLOR } from './theme.js';

const DARK = '(prefers-color-scheme: dark)';
/** A computed colour as { r, g, b, a } (a from 0 to 1); null when unreadable. */
export function parseColor(css) {
  const s = String(css || '').trim().toLowerCase();
  if (s === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
  if (/^#[0-9a-f]{6}$/.test(s)) return { r: parseInt(s.slice(1, 3), 16), g: parseInt(s.slice(3, 5), 16), b: parseInt(s.slice(5, 7), 16), a: 1 };
  if (/^#[0-9a-f]{3}$/.test(s)) return parseColor('#' + [...s.slice(1)].map(c => c + c).join(''));
  const m = s.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/);
  if (!m) return null;
  const a = m[4] === undefined ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
  const c = v => Math.max(0, Math.min(255, Number(v)));
  return { r: c(m[1]), g: c(m[2]), b: c(m[3]), a: Math.max(0, Math.min(1, a)) };
}
const hex = ({ r, g, b }) => '#' + [r, g, b].map(v => Math.round(v).toString(16).padStart(2, '0')).join('');
/** "rgb(15, 23, 42)" / "rgba(…, 1)" / "#0f172a" → "#0f172a"; null when see-through or unreadable. */
export function toHex(css) {
  const c = parseColor(css);
  return c && c.a >= 1 ? hex(c) : null;
}
/**
 * The colour seen at (x, y) in the viewport: the first solid background there, with any see-through
 * layer above it blended in (a dialog's dark overlay, so the bar dims with the page instead of staying a
 * light strip beside it). `fallback` when nothing solid can be read there.
 */
function colourAt(win, x, y, fallback) {
  const doc = win.document;
  let bg = null;
  const layers = [];   // see-through backgrounds above the solid one, topmost first
  const look = el => {
    const cs = win.getComputedStyle(el), c = parseColor(cs.backgroundColor);
    if (!c || c.a <= 0) return null;
    const op = Number(cs.opacity ?? 1);
    const a = c.a * (Number.isFinite(op) ? op : 1);
    if (a >= 1) return hex(c);
    if (a > 0) layers.push({ ...c, a });
    return null;
  };
  try {
    // Everything stacked at that point, topmost first (it includes ancestors); older engines: the parents.
    const stack = doc.elementsFromPoint ? doc.elementsFromPoint(x, y) : null;
    if (stack && stack.length) for (const el of stack) { if ((bg = look(el))) break; }
    else for (let el = doc.elementFromPoint(x, y); el && !bg; el = el.parentElement) bg = look(el);
    bg ||= toHex(win.getComputedStyle(doc.body).backgroundColor) || toHex(win.getComputedStyle(doc.documentElement).backgroundColor);
  } catch {}
  bg ||= fallback;
  if (layers.length) {
    let c = parseColor(bg);
    for (const l of layers.reverse()) c = { r: l.r * l.a + c.r * (1 - l.a), g: l.g * l.a + c.g * (1 - l.a), b: l.b * l.a + c.b * (1 - l.a) };
    bg = hex(c);
  }
  return bg;
}
/** The theme in use (theme.js's <html data-theme>); the system's only if the page has none set (never in the app). */
function pageDark(win) {
  const set = win.document?.documentElement?.getAttribute?.('data-theme');
  if (set === 'dark' || set === 'light') return set === 'dark';
  try { return !!win.matchMedia(DARK).matches; } catch { return false; }
}
const amoled = win => !!win.document?.documentElement?.hasAttribute?.('data-amoled');
/** The page's theme now: { dark, background } with the colour seen at the bottom of the screen. */
export function currentTheme(win = globalThis.window) {
  const dark = pageDark(win);
  let x = 0, y = 0;
  try { x = win.innerWidth / 2; y = win.innerHeight - 1; } catch {}
  return { dark, background: colourAt(win, x, y, !dark ? '#f4f5f7' : amoled(win) ? '#000000' : '#0f172a') };   // app.css's --bg
}
/**
 * Bridge 16's whole ui.theme: currentTheme plus
 *  - top: the colour at the top of the page (the header, or whatever covers it; an overlay blended in),
 *    for the strip behind the status bar and its icons;
 *  - forced: the person picked Light, Dark or AMOLED (Settings › Theme), so the shell keeps it at start
 *    and through the system's dark-mode changes; false for Follow system;
 *  - transient: a dialog's or sheet's overlay (.scrim) is in the page, dimming it: the shell shows these
 *    colours but doesn't keep them as the start-up theme.
 */
export function fullTheme(win = globalThis.window) {
  const t = currentTheme(win);
  let x = 0;
  try { x = win.innerWidth / 2; } catch {}
  const top = colourAt(win, x, 0, THEME_COLOR[amoled(win) ? 'amoled' : t.dark ? 'dark' : 'light']);   // the header's colour
  let transient = false;
  try { transient = !!win.document.querySelector('.scrim'); } catch {}
  return { ...t, top, forced: themePref(win.localStorage) !== 'system', transient };
}
let last = '';
/**
 * Sends the theme to the shell if it changed since the last time (or always, with `force`); returns
 * what was sent. Bridge 16: all of fullTheme (always all three extra fields: a call without `forced`
 * would make the shell forget the choice). Bridge 15: { dark, background } only.
 */
export function sendTheme(win = globalThis.window, force = false) {
  if (!hasUiTheme()) return null;
  const t = hasUiThemeTop() ? fullTheme(win) : currentTheme(win), key = JSON.stringify(t);
  if (key === last && !force) return null;
  last = key;
  setUiTheme(t.dark, t.background, t).catch(() => { if (last === key) last = ''; });
  return t;
}
/** How long after a system dark-mode change (or coming back) the theme is sent a second time, so it
 *  lands after the shell's own repaint of the bar whichever happens first. */
export const RESEND_MS = 300;
/** Starts following the theme: now (after the first paint), on a theme change (the setting or the
 *  system's) and on screen changes. */
export function watchTheme(win = globalThis.window) {
  if (!hasUiTheme() || !win) return () => {};
  const later = (force = false) => (win.requestAnimationFrame ? win.requestAnimationFrame(() => sendTheme(win, force)) : setTimeout(() => sendTheme(win, force), 0));
  const check = () => later();
  // The system's dark mode changed or the app is back: the shell may have repainted the bar in its own
  // colours, so send it even if unchanged, now and once more after the repaint.
  let resendTimer = 0;
  const resend = () => { later(true); clearTimeout(resendTimer); resendTimer = setTimeout(() => sendTheme(win, true), RESEND_MS); };
  const shown = () => { if (!win.document?.hidden) resend(); };
  later();
  let mq = null;
  try { mq = win.matchMedia(DARK); mq.addEventListener('change', resend); } catch { mq = null; }
  win.addEventListener('budget:theme', check);   // theme.js changed <html data-theme> (no reload)
  win.addEventListener('hashchange', check);
  win.addEventListener('pageshow', resend);
  try { win.document?.addEventListener?.('visibilitychange', shown); } catch {}
  // Dialogs and sheets come with a see-through overlay (.scrim) that fades in (and out before it is
  // removed): check when one is added or removed anywhere in the page, and again once it has faded in.
  // Other changes are ignored, so ordinary re-renders cost one look at the added and removed nodes.
  let mo = null, timer = 0;
  const isScrim = n => n?.nodeType === 1 && (n.classList?.contains('scrim') || !!n.querySelector?.('.scrim'));
  try {
    mo = new win.MutationObserver(records => {
      if (!records?.some(r => [...(r.addedNodes || [])].some(isScrim) || [...(r.removedNodes || [])].some(isScrim))) return;
      later(); clearTimeout(timer); timer = setTimeout(check, 260);
    });
    mo.observe(win.document.body, { childList: true, subtree: true });
  } catch { mo = null; }
  // …and when its fade-in (animation) or fade-out (transition) actually ends: on a slow phone the fixed
  // wait above can land mid-fade, which left the bars only part dimmed until something else changed.
  const faded = e => { if (e?.target?.classList?.contains?.('scrim')) check(); };
  try { win.document.addEventListener('animationend', faded); win.document.addEventListener('transitionend', faded); } catch {}
  return () => {
    try { mq?.removeEventListener('change', resend); } catch {}
    win.removeEventListener('budget:theme', check); win.removeEventListener('hashchange', check); win.removeEventListener('pageshow', resend);
    try { win.document?.removeEventListener?.('visibilitychange', shown); } catch {}
    try { win.document?.removeEventListener?.('animationend', faded); win.document?.removeEventListener?.('transitionend', faded); } catch {}
    mo?.disconnect(); clearTimeout(timer); clearTimeout(resendTimer);
  };
}
