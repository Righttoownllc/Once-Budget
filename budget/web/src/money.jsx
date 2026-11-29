// Hide balances (platform.js) blurs every element with class "money". Amounts drawn straight from
// fmt() go in a <span class="money">; these helpers cover text that's built as one string first:
// toasts, dialogs, undo-history labels, hints. test/hide-money.test.mjs checks no amount is missed.

/** A dollar amount as fmt() (budget.js) or a label writes it: "$1,234.56", "-$5.00", "−$5", "+$12.00". */
export const MONEY_RE = /[-−+]?\$\d(?:[\d,.  ']*\d)?/g;

/** A string with each amount in its own .money span, so it blurs with Hide balances and a press peeks.
 * An array is done item by item; anything else that isn't a string (JSX, null, false) is passed through. */
export function moneyText(s) {
  if (Array.isArray(s)) return s.map(moneyText);
  if (typeof s !== 'string') return s;
  const out = [];
  let at = 0;
  for (const m of s.matchAll(MONEY_RE)) {
    if (m.index > at) out.push(s.slice(at, m.index));
    out.push(<span class="money">{m[0]}</span>);
    at = m.index + m[0].length;
  }
  if (!out.length) return s;
  if (at < s.length) out.push(s.slice(at));
  return out;
}

/** For text that can't be blurred (a title attribute, a hover tooltip in the browser; a native <option>): amounts become
 * "$•••" while balances are hidden. Read at render, so it follows the setting on the next render. */
export const moneyMask = s => (typeof s === 'string' && hidden() ? s.replace(MONEY_RE, () => '$•••') : s);
// The class setMoneyHidden() puts on <html> (platform.js); read here so this file needs nothing else.
const hidden = () => { try { return document.documentElement.classList.contains('hide-money'); } catch { return false; } };
