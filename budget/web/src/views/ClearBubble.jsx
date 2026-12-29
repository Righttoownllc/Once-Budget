import { put } from '../store.js';
import { pop } from '../fun.js';
import { tipWaiting } from '../tips.js';

/**
 * The circle on a transaction row (an account's list, search results): empty = not cleared, a tick =
 * cleared, a locked "R" = reconciled. Tapping it marks the transaction cleared or uncleared, that one
 * row only (a transfer's other half and a closed month are no different here). Clearing a purchase whose
 * tip the bank hasn't posted asks first: `onTip(t)` opens that question (TipClear) instead.
 */
export function ClearBubble({ t, onTip }) {
  if (t.cleared === 2) return <span class="clr c2" title="Reconciled">R</span>;
  return (
    <button class={'clr ' + (t.cleared === 1 ? 'c1' : '')} aria-label={t.cleared ? 'Cleared, tap to unclear' : 'Tap to mark cleared'}
      onClick={e => { if (!t.cleared && tipWaiting(t)) return onTip(t); if (!t.cleared) pop(e.currentTarget); put('transactions', { ...t, cleared: t.cleared ? 0 : 1 }); }}>{t.cleared ? '✓' : ''}</button>
  );
}
