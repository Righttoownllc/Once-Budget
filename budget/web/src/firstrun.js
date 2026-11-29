// What onboarding.js's new-install check needs to know, read from this device (main.jsx calls it once
// the budget has loaded). Kept apart from onboarding.js so that one stays free of imports for tests.
import { db, getMeta, getPref, syncState, APP_VERSION } from './store.js';
import { isNative, isLocal, hasBudgets, listBudgets } from './platform.js';
import { serverSettings, localData, hasRealData } from './connect.js';
import { onboarded, wasUpgraded } from './onboarding.js';

/**
 * installVerdict's facts, or null when it can't tell yet (a browser whose first download from its
 * server failed: nothing is shown, and the check runs again next time). boot: the first
 * bootstrapIfEmpty() of this page (the browser's download, the app's starter categories).
 */
export async function installFacts(boot) {
  await Promise.resolve(boot).catch(() => {});
  if (!isNative && (syncState.lastError || syncState.needsLogin || (await getMeta('cursor')) === undefined)) return null;
  const used = hasRealData(await localData()) || (await getPref('setup:done')) === '1' || (await db.history.count()) > 0;
  let savedServer = false, budgets = 1, connected = false;
  if (isNative) {
    savedServer = !isLocal();
    const c = await serverSettings().catch(() => null);
    if (c && (c.home || c.away)) savedServer = true;
    if (hasBudgets()) {
      const r = await listBudgets().catch(() => null);
      if (r?.list) { budgets = r.list.length; connected = r.list.some(b => b.mode === 'server'); }
    }
  } else {
    const r = await listBudgets().catch(() => null);
    if (r?.list) budgets = r.list.length;
  }
  return { flag: onboarded(), used, savedServer, budgets, connected, upgraded: wasUpgraded(APP_VERSION) };
}
