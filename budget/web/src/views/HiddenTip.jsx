import { useRef } from 'preact/hooks';
import { hiddenTipState, sensitiveCommand, openNotificationSettings, WALLET_PURCHASE_LABEL } from '../platform.js';

/** Select the text of a node so the user can copy it by hand. */
function selectText(el) {
  try {
    const sel = window.getSelection(); const r = document.createRange();
    r.selectNodeContents(el); sel.removeAllRanges(); sel.addRange(r);
    return true;
  } catch { return false; }
}

/**
 * Copy `text` to the clipboard. If the clipboard API isn't there or refuses (some WebViews), select the
 * text in `el` and try the old copy command; if that fails too, leave it selected for a long-press copy.
 * Answers the toast to show.
 */
export async function copyCommand(text, el) {
  try {
    await navigator.clipboard.writeText(text);
    return 'Command copied';
  } catch {
    const picked = el ? selectText(el) : false;
    let copied = false;
    try { copied = picked && !!document.execCommand?.('copy'); } catch {}
    return copied ? 'Command copied' : picked ? "Couldn't copy. The command is selected; long-press it to copy." : "Couldn't copy. Type the command shown instead.";
  }
}

/** An adb command in a code block with a Copy button. */
function Command({ mode, label, small, toast }) {
  const ref = useRef(null);
  const text = sensitiveCommand(mode);
  return (
    <div class={'cmdrow' + (small ? ' small' : '')}>
      <code ref={ref} class="cmd" tabIndex={0} aria-label={`Command: ${text}`}>{text}</code>
      <button type="button" aria-label={label} onClick={async () => toast(await copyCommand(text, ref.current))}>Copy</button>
    </div>
  );
}

/**
 * Settings' tip for purchases Android hid (Android 15+ hides notifications that look like they hold a
 * one-time code). st: captures.status. Shown when a purchase was hidden, or when Budget may already read
 * hidden text (sensitiveAllowed, bridge 14); nothing otherwise. toast(text) shows a message.
 */
export function HiddenTip({ st, toast }) {
  const t = hiddenTipState(st);
  if (!t) return null;
  return (
    <div class="col" style="gap:6px;padding:10px;border-radius:10px;background:var(--chip)">
      <b>{t.hidden ? "Android hid a purchase's details" : 'Hidden purchase details'}</b>
      <span class="head">Android hides payment notifications that look like they hold a one-time code. A store name with a number on its own ("CORNER MART 4821") or a card ending like "•••• 1234" can look like one. The app still asks you to log the purchase. Tap <b>{WALLET_PURCHASE_LABEL}</b> in Quick add to read the amount.</span>
      {t.allowed ? (
        <>
          <span class="row"><span class="dot green" aria-hidden="true" /> Budget can read hidden payment details on this phone.</span>
          <span class="head">To undo, run this on a computer with adb:</span>
          <Command mode="default" label="Copy the undo command" small toast={toast} />
        </>
      ) : (
        <>
          <span class="head">On many phones (Pixel and others), turning off <b>Enhanced notifications</b> stops it. Some phones hide them anyway (OnePlus on Android 16, for example).</span>
          <button type="button" onClick={() => openNotificationSettings()}>Open notification settings</button>
          <b style="margin-top:4px">Advanced fix (needs a computer with adb)</b>
          <span class="head">This lets Budget see notification text Android would hide. Budget still reads only Google Wallet notifications. Connect the phone with USB debugging on, and run:</span>
          <Command mode="allow" label="Copy the adb command" toast={toast} />
          <span class="head">Then turn Budget's notification access off and on once (<b>Turn off in Android settings</b>, above). To undo, run the same command with <code class="cmd">default</code> instead of <code class="cmd">allow</code>.</span>
        </>
      )}
    </div>
  );
}
