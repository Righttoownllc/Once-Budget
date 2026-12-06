// Browser push reminders and Hide balances. The server sends a subscription flagged hideAmounts
// "Payee $••••" instead of the amount; re-posting an existing subscription with the flag updates it.
// Re-posts send updateOnly, once to each budget this browser knows (x-budget): the server then only updates
// a subscription that budget already has and never creates one, so a browser shared between households isn't silently subscribed to another one.
// Only turning reminders on (main.jsx enablePush) creates a subscription.
// Only the browser version uses web push: the Android app posts its own reminders.
import { isNative, moneyHidden, serverBudgets } from './platform.js';

/**
 * POST /api/push/subscribe body: the PushSubscription JSON plus this device's Hide balances setting.
 * updateOnly: update this household's existing row only (the server returns { id: null } when there's none).
 */
export const subscribeBody = (sub, { updateOnly = false } = {}) => JSON.stringify({ ...sub.toJSON(), hideAmounts: moneyHidden(), ...(updateOnly ? { updateOnly: true } : {}) });
/** opts.budget: the server budget to post to, sent as x-budget (as apiFetch does); none: your main one now. */
export const postSubscription = (sub, opts = {}) => fetch('/api/push/subscribe', { method: 'POST', headers: { 'content-type': 'application/json', ...(opts.budget ? { 'x-budget': String(opts.budget) } : {}) }, body: subscribeBody(sub, opts) });
/**
 * The server budgets this browser can open (GET /api/budgets), or null when that can't be read (offline,
 * signed out, an older server). A subscription is kept per budget, so a re-post goes to each of them.
 */
async function knownBudgets() {
  try {
    const r = await serverBudgets();
    const ids = [...new Set([r?.main, ...(r?.list || []).map(b => b?.id)].filter(id => typeof id === 'string' && id))];
    return ids.length ? ids : null;
  } catch { return null; }
}
/**
 * An update-only re-post to every budget this browser knows (one where this browser never subscribed answers
 * { id: null }: ignored). Without the list, one post to whichever budget the server picks (as before).
 * Resolves true when at least one post went out; never throws.
 */
async function repostEverywhere(sub) {
  const ids = await knownBudgets();
  const posts = (ids || [null]).map(budget => postSubscription(sub, { updateOnly: true, ...(budget ? { budget } : {}) }).then(() => true, () => false));
  return (await Promise.all(posts)).some(Boolean);
}

/**
 * Hide balances was switched: if this browser has a push subscription, re-post it with the new flag.
 * Fire-and-forget: never throws, so a failure (offline, no service worker, old server) can't break the
 * switch. Resolves true when it posted.
 */
export async function pushPrivacyChanged() {
  if (isNative) return false;
  try {
    const reg = await globalThis.navigator?.serviceWorker?.getRegistration?.();   // not .ready: it never settles without one
    const sub = await reg?.pushManager?.getSubscription();
    if (!sub) return false;
    return await repostEverywhere(sub);   // update-only, to each budget: never creates one (see the top of this file)
  } catch { return false; }
}

/**
 * Once per app start: a browser that subscribed before hideAmounts existed has no flag on the server
 * until Hide balances is next switched, so re-post this browser's subscription (if any) with the current
 * setting. Same fire-and-forget rules as pushPrivacyChanged; later calls in the same start do nothing.
 */
let synced = false;
export function pushStartupSync() {
  if (synced || isNative) return Promise.resolve(false);
  synced = true;
  return pushPrivacyChanged();
}

if (typeof window !== 'undefined' && !isNative) {
  addEventListener('budget:privacy', () => { pushPrivacyChanged(); });
  // After first render, when the browser is idle: never on the startup path.
  const later = f => globalThis.requestIdleCallback ? requestIdleCallback(f, { timeout: 5000 }) : setTimeout(f, 3000)?.unref?.();   // unref: Node tests
  try { later(() => { pushStartupSync(); }); } catch { /* no scheduler: skip, the switch still syncs */ }
}
