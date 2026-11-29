// Theme (per device, Settings › General › Theme): Follow system (default), Light, Dark or AMOLED.
// Stored in localStorage like the other this-device settings (tap vibration, hide balances), never
// synced. The page's palette has one switch: <html data-theme="light|dark"> (plus data-amoled for the
// pure-black variant of dark). app.css keys every dark rule off it; nothing in it reads the system's
// prefers-color-scheme any more, so "Light" really is light on a dark phone and the other way round.
//
// public/theme-boot.js sets the same attributes before the stylesheet is applied (no light flash on a
// dark phone); this module takes over when the app's code starts, follows the system while the choice
// is "Follow system", and tells navtheme.js (the Android navigation bar) whenever the palette changes.
// Keep the two in step: test/theme.test.mjs runs both and compares.

export const THEME_KEY = 'budget.theme';
export const THEMES = ['system', 'light', 'dark', 'amoled'];
export const THEME_LABELS = { system: 'Follow system', light: 'Light', dark: 'Dark', amoled: 'AMOLED (pure black)' };
/** Browser bar colour per palette (the header's colour; <meta name="theme-color">). */
export const THEME_COLOR = { light: '#1b2a41', dark: '#0b1322', amoled: '#000000' };
const SYSTEM_DARK = '(prefers-color-scheme: dark)';

/** The saved choice; anything unknown (or no storage) is "system". */
export function themePref(storage = globalThis.localStorage) {
  try { const v = storage?.getItem(THEME_KEY); return THEMES.includes(v) ? v : 'system'; } catch { return 'system'; }
}

/** The palette a choice gives: { theme: 'light' | 'dark', amoled }. */
export function resolveTheme(pref, systemDark) {
  const p = THEMES.includes(pref) ? pref : 'system';
  const dark = p === 'dark' || p === 'amoled' || (p === 'system' && !!systemDark);
  return { theme: dark ? 'dark' : 'light', amoled: p === 'amoled' };
}

const systemDark = win => { try { return !!win.matchMedia(SYSTEM_DARK).matches; } catch { return false; } };

/**
 * Sets <html data-theme / data-amoled> and the browser bar colour from the saved choice and the system.
 * `choiceChanged`: the saved choice is new, so budget:theme fires even if the palette is the same.
 */
export function applyTheme(win = globalThis.window, choiceChanged = false) {
  if (!win?.document) return null;
  const doc = win.document, root = doc.documentElement;
  const t = resolveTheme(themePref(win.localStorage), systemDark(win));
  const before = root.getAttribute('data-theme') + '|' + root.hasAttribute('data-amoled');
  root.setAttribute('data-theme', t.theme);
  if (t.amoled) root.setAttribute('data-amoled', ''); else root.removeAttribute('data-amoled');
  try {
    const meta = doc.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', THEME_COLOR[t.amoled ? 'amoled' : t.theme]);
  } catch {}
  // navtheme.js re-sends the system bars' colours; Settings redraws its picker. A new choice with the
  // same palette (Follow system on a dark phone → Dark) still counts: the app's shell (bridge 16) is
  // told whether the theme is picked on purpose, which decides its colours at the next start.
  if (choiceChanged || before !== t.theme + '|' + t.amoled) try { win.dispatchEvent(new win.Event('budget:theme')); } catch {}
  return t;
}

/** Saves a choice (this device only) and applies it at once, without a reload. */
export function setThemePref(pref, win = globalThis.window) {
  const p = THEMES.includes(pref) ? pref : 'system', was = themePref(win?.localStorage);
  try { if (p === 'system') win.localStorage.removeItem(THEME_KEY); else win.localStorage.setItem(THEME_KEY, p); } catch {}
  return applyTheme(win, themePref(win?.localStorage) !== was);
}

/** Follows the system's light/dark switch (only changes anything while the choice is "Follow system"). */
export function watchSystemTheme(win = globalThis.window) {
  if (!win?.matchMedia) return () => {};
  const again = () => applyTheme(win);
  let mq = null;
  try { mq = win.matchMedia(SYSTEM_DARK); mq.addEventListener('change', again); } catch { mq = null; }
  // Another tab of the browser version changed it: follow (storage events only fire in the other tabs).
  const other = e => { if (!e || e.key === THEME_KEY || e.key === null) again(); };
  win.addEventListener('storage', other);
  return () => { try { mq?.removeEventListener('change', again); } catch {} win.removeEventListener('storage', other); };
}

if (typeof window !== 'undefined' && window.document) { applyTheme(window); watchSystemTheme(window); }
