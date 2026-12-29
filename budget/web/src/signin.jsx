// Signing in to the server again (Cloudflare): the "sign in again" banner under the header, and the
// sign-in buttons of Settings › Sync & server. Both follow the app's one sign-in at a time (connect.js
// signInPending): while one is out the banner says so and neither starts another.
import { useEffect, useState } from 'preact/hooks';
import { isNative, serverAuthMode, signInFix } from './platform.js';
import { reSignIn, serverSettings, signInPending, onSignInPending } from './connect.js';
import { reloadApp } from './store.js';

/** The sign-in that is out now ({ how, phase }) or null; redraws when that changes. Read from connect.js, so a screen drawn again still shows it. */
export function useSignInPending() {
  const [p, setP] = useState(signInPending);
  useEffect(() => {
    const again = () => setP(signInPending());
    again();   // anything that changed between the first draw and now
    return onSignInPending(again);
  }, []);
  return p;
}

/**
 * The server turned this phone away. With an away address that's usually an expired Cloudflare sign-in:
 * sign in again. Without one, a code-paired phone's key isn't accepted any more (the server was reset,
 * or the phone removed from it): signing in can't help (it needs the away address), so it pairs again.
 * While a sign-in is out (from here or from Settings) it shows that instead and taps do nothing.
 *   toast: the app's toast (main.jsx useUI); go: main.jsx goRoute; after: see connect.js reSignIn (tests).
 */
export function SignInBanner({ toast, go, after }) {
  const [fix, setFix] = useState(null);
  const pending = useSignInPending();
  const how = () => serverSettings().then(async c => signInFix(c, c?.away ? null : await serverAuthMode())).catch(() => 'signin');
  useEffect(() => { if (!isNative) return; let alive = true; how().then(f => alive && setFix(f)); return () => { alive = false; }; }, []);
  const tap = async () => {
    if (!isNative) return reloadApp();   // in a browser, reloading the page takes it through the Cloudflare Access login again
    if (signInPending()) return;
    const f = fix || await how();
    if (f === 'signin') return reSignIn({ onSignedIn: email => toast(email ? 'Signed in as ' + email : 'Signed in', { plain: true }), after });
    if (f === 'pair') window.__pendingPairAgain = true;
    go('#/more/sync');
    if (f === 'pair') setTimeout(() => dispatchEvent(new Event('budget:pairagain')), 300);
  };
  return fix === 'pair' ? (
    <div class="banner warn" onClick={tap}>
      <b>Pair this phone again to sync</b><span class="head">Your server doesn't accept this phone's key any more (was it reset?). Your changes are safe on this phone until then. Tap to pair again with a code.</span>
    </div>
  ) : fix === 'settings' ? (
    <div class="banner warn" onClick={tap}>
      <b>Your server turned this phone away</b><span class="head">Your changes are safe on this phone until then. Tap to check Sync &amp; server.</span>
    </div>
  ) : pending ? (
    <div class="banner warn waiting" role="status">
      <span class="spin" aria-hidden="true" />
      <span class="waittext">
        {pending.phase === 'checking' ? <><b>Signed in</b><span class="head">Connecting to your server…</span></>
          : pending.how === 'browser' ? <><b>Signing in…</b><span class="head">Waiting for the sign-in in your browser… Finish there, then come back here.</span></>
          : <b>Signing in…</b>}
      </span>
    </div>
  ) : (
    <div class="banner warn" onClick={tap}>
      <b>Sign in again to sync</b><span class="head">Your server's sign-in has expired. Your changes are safe on this phone until then. Tap to sign in.</span>
    </div>
  );
}

/** Settings › Sync & server: the two ways to sign in. Off while a sign-in is out (from here or the banner). */
export function SignInButtons({ again, onSignIn }) {
  const out = !!useSignInPending();
  return (
    <>
      <button disabled={out} onClick={() => onSignIn('browser')}>{again ? 'Sign in again' : 'Sign in'} with browser</button>
      <button class="ghost" disabled={out} onClick={() => onSignIn('app')}>{again ? 'Sign in again' : 'Sign in'} here</button>
    </>
  );
}
