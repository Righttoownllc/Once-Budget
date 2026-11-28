// Android's navigation bar follows the page (bridge v15, ui.theme): dark or light, in the colour at
// the bottom of the screen (the bottom bar's on most screens, the page's elsewhere, dimmed by an open
// dialog's overlay). The page's theme follows the system (prefers-color-scheme), so this runs at start,
// when the system theme changes, when the screen changes (the bottom bar comes and goes) and when a
// dialog opens or closes. Only a change is sent. Older apps: nothing.
import { hasUiTheme, setUiTheme } from './platform.js';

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
/** The page's theme now: { dark, background } with the colour seen at the bottom of the screen: the
 *  first solid background there, with any see-through layer above it blended in (a dialog's dark
 *  overlay, so the navigation bar dims with the page instead of staying a light strip under it). */
export function currentTheme(win = globalThis.window) {
  let dark = false;
  try { dark = !!win.matchMedia(DARK).matches; } catch {}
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
    const x = win.innerWidth / 2, y = win.innerHeight - 1;
    // Everything stacked at that point, topmost first (it includes ancestors); older engines: the parents.
    const stack = doc.elementsFromPoint ? doc.elementsFromPoint(x, y) : null;
    if (stack && stack.length) for (const el of stack) { if ((bg = look(el))) break; }
    else for (let el = doc.elementFromPoint(x, y); el && !bg; el = el.parentElement) bg = look(el);
    bg ||= toHex(win.getComputedStyle(doc.body).backgroundColor) || toHex(win.getComputedStyle(doc.documentElement).backgroundColor);
  } catch {}
  bg ||= dark ? '#0f172a' : '#f4f5f7';   // app.css's --bg
  if (layers.length) {
    let c = parseColor(bg);
    for (const l of layers.reverse()) c = { r: l.r * l.a + c.r * (1 - l.a), g: l.g * l.a + c.g * (1 - l.a), b: l.b * l.a + c.b * (1 - l.a) };
    bg = hex(c);
  }
  return { dark, background: bg };
}
let last = '';
/** Sends the theme to the shell if it changed since the last time. */
export function sendTheme(win = globalThis.window) {
  if (!hasUiTheme()) return null;
  const t = currentTheme(win), key = JSON.stringify(t);
  if (key === last) return null;
  last = key;
  setUiTheme(t.dark, t.background).catch(() => { if (last === key) last = ''; });
  return t;
}
/** Starts following the theme: now (after the first paint), on a system theme change and on screen changes. */
export function watchTheme(win = globalThis.window) {
  if (!hasUiTheme() || !win) return () => {};
  const later = () => (win.requestAnimationFrame ? win.requestAnimationFrame(() => sendTheme(win)) : setTimeout(() => sendTheme(win), 0));
  later();
  let mq = null;
  try { mq = win.matchMedia(DARK); mq.addEventListener('change', later); } catch { mq = null; }
  win.addEventListener('hashchange', later);
  win.addEventListener('pageshow', later);
  // Dialogs and sheets come with a see-through overlay (.scrim) that fades in (and out before it is
  // removed): check when one is added or removed anywhere in the page, and again once it has faded in.
  // Other changes are ignored, so ordinary re-renders cost one look at the added and removed nodes.
  let mo = null, timer = 0;
  const isScrim = n => n?.nodeType === 1 && (n.classList?.contains('scrim') || !!n.querySelector?.('.scrim'));
  try {
    mo = new win.MutationObserver(records => {
      if (!records?.some(r => [...(r.addedNodes || [])].some(isScrim) || [...(r.removedNodes || [])].some(isScrim))) return;
      later(); clearTimeout(timer); timer = setTimeout(later, 260);
    });
    mo.observe(win.document.body, { childList: true, subtree: true });
  } catch { mo = null; }
  return () => {
    try { mq?.removeEventListener('change', later); } catch {}
    win.removeEventListener('hashchange', later); win.removeEventListener('pageshow', later);
    mo?.disconnect(); clearTimeout(timer);
  };
}
