import { useEffect, useRef } from 'preact/hooks';
import { moneyText } from './money.jsx';

/**
 * The card ask()/tell() draw (dialog.js; hosted by DialogHost in main.jsx). The default answer gets the
 * focus each time a dialog opens: Cancel for safe questions, the confirm button otherwise. Done in an
 * effect rather than with autoFocus, which a browser applies only once per page load.
 * A dialog taller than the screen scrolls inside its card, and the buttons are at its end: the focus must
 * not scroll the card there, so it opens at its title (preventScroll, and the scroll position put back for
 * a WebView that doesn't know the option).
 */
export function DialogCard({ d, done }) {
  const cancelRef = useRef(null);
  const okRef = useRef(null);
  const cardRef = useRef(null);
  useEffect(() => {
    ((d.safe && d.cancel ? cancelRef : okRef).current)?.focus({ preventScroll: true });
    if (cardRef.current) cardRef.current.scrollTop = 0;
  }, [d]);
  return (
    <div class="scrim center">
      <div class="dialog" ref={cardRef} role="alertdialog" aria-modal="true" aria-label={d.title || 'Once Budget'}>
        {d.title && <b class="dtitle">{moneyText(d.title)}</b>}
        <div class="dmsg">{moneyText(d.message)}{d.note && <span class="sm">{moneyText(d.note)}</span>}</div>
        <div class={'row dbtns' + (d.alt ? ' stack' : '')}>
          {/* alt: a third answer (ask() resolves 'alt'), a quiet link before Cancel */}
          {d.alt && <button class="link dalt" onClick={() => done('alt')}>{moneyText(d.alt)}</button>}
          {/* safe: Cancel is the default (focused) answer, for confirmations that mustn't be waved through */}
          {d.cancel && <button class="ghost" ref={cancelRef} onClick={() => done(false)}>{d.cancel}</button>}
          <button class={'primary' + (d.danger ? ' danger' : '')} ref={okRef} onClick={() => done(true)}>{d.ok}</button>
        </div>
      </div>
    </div>
  );
}
