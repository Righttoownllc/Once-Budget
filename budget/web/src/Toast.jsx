import { useEffect, useRef } from 'preact/hooks';
import { moneyText } from './money.jsx';

const TEXT_INPUT = /^(text|search|number|tel|email|url|password|date|month|time|datetime-local|)$/;
/** A box the keyboard types into. */
export const isTextField = t => {
  if (!t) return false;
  const tag = String(t.localName || t.tagName || '').toLowerCase();
  if (tag === 'textarea' || tag === 'select' || t.isContentEditable === true) return true;
  return tag === 'input' && TEXT_INPUT.test(String(t.type ?? t.getAttribute?.('type') ?? '').toLowerCase());
};

/**
 * The toast (drawn by App in main.jsx). It must never be in the way: ✕ dismisses it, it goes as soon as
 * a sheet or dialog opens (useModal sends "budget:modal") or a text field is focused or typed in, and
 * only its own buttons do anything: the text is not a tap target (Undo is a button).
 * onUndo / onUndoLatest / onAction are async and close the toast themselves.
 *
 * Typing never closes it inside the keystroke's own event: closing redraws App, and a redraw between
 * this listener and the field's onInput puts a controlled field back to its old value, so the
 * character just typed is lost. The close waits for a task of its own (after every handler of the
 * event has run and the field's new value is in its state).
 *   inline  drawn in the flow of a dialog ("While you were away") instead of floating over the page
 */
export function Toast({ toast, onClose, onUndo, onUndoLatest, onAction, inline }) {
  const ref = useRef(null);
  const close = useRef(onClose); close.current = onClose;
  useEffect(() => {
    let alive = true, later = null;
    const mine = e => isTextField(e.target) && !ref.current?.contains?.(e.target);
    const field = e => { if (mine(e)) close.current(); };
    const typed = e => { if (mine(e) && later == null) later = setTimeout(() => { later = null; if (alive) close.current(); }, 0); };
    const modal = () => close.current();
    document.addEventListener('focusin', field);
    document.addEventListener('input', typed, true);
    addEventListener('budget:modal', modal);
    return () => {
      alive = false; clearTimeout(later);
      document.removeEventListener('focusin', field);
      document.removeEventListener('input', typed, true);
      removeEventListener('budget:modal', modal);
    };
  }, []);
  return (
    <div class={'toast' + (toast.win ? ' win' : '') + (inline ? ' inline' : '')} role="status" ref={ref}>
      <span class="tmsg">{moneyText(toast.msg)}</span>
      {toast.undoBatch && <button class="link" onClick={onUndoLatest}>Undo</button>}
      {toast.undo && <button class="link" onClick={onUndo}>Undo</button>}
      {toast.action && <button class="link" onClick={onAction}>{toast.action.label}</button>}
      <button class="tclose" aria-label="Dismiss" onClick={onClose}><span aria-hidden="true">✕</span></button>
    </div>
  );
}
