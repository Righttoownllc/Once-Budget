// First run (onboarding.js, views/Onboarding.jsx): who sees it, where each answer leads, the pairing link,
// the Cloudflare branches, the browser's tour, Settings › About › Take the tour, and the light palette's
// contrast (app-wide). Run from budget/web:  node --test test/
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const store = new Map();
globalThis.localStorage = {
  getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k),
  key: i => [...store.keys()][i] ?? null, get length() { return store.size; },
};
const OB = await import('../src/onboarding.js');
const src = p => readFileSync(new URL('../src/' + p, import.meta.url), 'utf8');

beforeEach(() => { store.clear(); OB.resetForTest(); OB.reloadSeen(); });

const FRESH = { flag: false, used: false, savedServer: false, budgets: 1, connected: false, upgraded: false };

// ---- 1. who sees it --------------------------------------------------------------------------------------
test('new install: nothing entered, no server, no flag → the welcome', () => {
  assert.equal(OB.installVerdict(FRESH), 'new');
  assert.equal(OB.installVerdict({}), 'new');
});
test('any sign of use → never the welcome (data, saved server, flag, several budgets, a connected budget, an upgrade)', () => {
  for (const k of ['flag', 'used', 'savedServer', 'connected', 'upgraded']) assert.equal(OB.installVerdict({ ...FRESH, [k]: true }), 'existing', k);
  assert.equal(OB.installVerdict({ ...FRESH, budgets: 2 }), 'existing');
});
test('an upgrade: What\'s new remembered an older version here before this page started', () => {
  assert.equal(OB.wasUpgraded('1.73.7', ['1.73.6']), true);
  assert.equal(OB.wasUpgraded('1.73.7', ['1.73.7']), false, 'a fresh install that already ran these screens once');
  assert.equal(OB.wasUpgraded('1.73.7', []), false);
  store.set('budget.seenVersion.main', '1.70.0'); OB.reloadSeen();
  assert.equal(OB.wasUpgraded('1.73.7'), true, 'read from localStorage (any budget\'s key)');
});

test('app, new install: decided once, the welcome is the first stage, kept for a reload', async () => {
  let asked = 0;
  const on = await OB.decideOnboarding({ facts: async () => { asked++; return FRESH; }, native: true });
  assert.equal(on, true);
  assert.deepEqual(OB.obStage(), { step: 'welcome' });
  assert.equal(OB.obActive(), true);
  assert.equal(await OB.obDecided(), true);
  assert.equal(JSON.parse(store.get(OB.STAGE_KEY)).step, 'welcome');
  assert.equal(store.get(OB.FLAG_KEY), undefined, 'the flag is set when it ends, not before');
  await OB.decideOnboarding({ facts: async () => { asked++; return FRESH; }, native: true });
  assert.equal(asked, 1, 'once per page');
});
test('existing install (incl. an upgrade with data): the flag is set silently and nothing shows', async () => {
  const on = await OB.decideOnboarding({ facts: async () => ({ ...FRESH, used: true }), native: true });
  assert.equal(on, false);
  assert.equal(OB.obStage(), null);
  assert.equal(store.get(OB.FLAG_KEY), '1');
  // Next start: the flag alone decides; the device isn't even looked at.
  OB.resetForTest();
  let asked = false;
  assert.equal(await OB.decideOnboarding({ facts: async () => { asked = true; return FRESH; }, native: true }), false);
  assert.equal(asked, false);
});
test('can\'t tell yet (a browser whose first download failed): nothing shows and the flag stays unset', async () => {
  assert.equal(await OB.decideOnboarding({ facts: async () => null, native: false }), false);
  assert.equal(store.get(OB.FLAG_KEY), undefined);
  OB.resetForTest();
  assert.equal(await OB.decideOnboarding({ facts: async () => { throw new Error('offline'); }, native: false }), false);
});
test('a saved stage carries on after a reload (connected, waiting for the setup wizard)', async () => {
  store.set(OB.STAGE_KEY, JSON.stringify({ step: 'connected', name: 'Household' }));
  OB.resetForTest();
  assert.equal(OB.obActive(), true, 'known at import, before the check, so the Budget screen never flashes first');
  assert.equal(await OB.decideOnboarding({ facts: async () => FRESH, native: true }), true);
  store.set(OB.STAGE_KEY, JSON.stringify({ step: 'awaitSetup', mode: 'local' }));
  OB.resetForTest();
  assert.equal(OB.obActive(), false, 'the setup wizard runs as a normal screen in between');
});
test('ending it sets the flag and clears the stage', () => {
  OB.setStage({ step: 'welcome' });
  OB.endOnboarding();
  assert.equal(store.get(OB.FLAG_KEY), '1');
  assert.equal(store.get(OB.STAGE_KEY), undefined);
  assert.equal(OB.obActive(), false);
});
test('the flag is per device (localStorage), never the budget\'s synced setup:done', () => {
  const s = src('onboarding.js');
  assert.equal(OB.FLAG_KEY, 'budget.onboarded');
  assert.doesNotMatch(s, /setPref|household_prefs|setup:done'\s*,/);
  assert.doesNotMatch(s, /^\s*import\b/m, 'no imports: loads on its own');
});

// ---- 2. paths ----------------------------------------------------------------------------------------------
test('browser: no welcome question, straight into the tour, which leads to the setup offer', async () => {
  assert.equal(await OB.decideOnboarding({ facts: async () => FRESH, native: false }), true);
  assert.deepEqual(OB.obStage(), { step: 'tour', mode: 'browser', i: 0 });
  assert.equal(OB.afterTour('browser'), 'setupIntro');
  assert.deepEqual(OB.tourCards(false), ['budget', 'quick', 'accounts', 'reports'], 'no tap-to-pay card in a browser');
});
test('tour: tap-to-pay only where capture works; "On this phone" leads to the setup offer, the others out', () => {
  assert.deepEqual(OB.tourCards(true), ['budget', 'quick', 'accounts', 'reports', 'tap']);
  assert.deepEqual(OB.tourCards(undefined), ['budget', 'quick', 'accounts', 'reports']);
  assert.equal(OB.afterTour('new'), 'setupIntro');
  assert.equal(OB.afterTour('server'), 'leave', 'the tour from "You\'re connected" ends on the budget');
  assert.equal(OB.afterTour('replay'), 'leave');
});
test('screens: welcome → tour or pairing; Skip tour → the setup offer; setup → the wizard (#/setup) unchanged', () => {
  const s = src('views/Onboarding.jsx');
  assert.match(s, /choice === 'server' \? go\(\{ step: hasPairing\(\) \? 'pair' : 'address' \}\) : go\(\{ step: 'tour', mode: 'new', i: 0 \}\)/);
  assert.match(s, /const skip = \(\) => \(lead \? go\(\{ step: 'setupIntro', mode: cur\.mode \}\) : leave\(\)\);/);
  assert.match(s, /onClick=\{\(\) => toSetup\(web \? 'browser' : 'local'\)\}>Set up my budget</);
  assert.match(s, /onClick=\{\(\) => leave\(\)\}>Skip, I'll look around first</);
  assert.match(s, /const toSetup = mode => unwind\(\(\) => \{ markOnboarded\(\); setStage\(\{ step: 'awaitSetup', mode \}\); nav\('#\/setup'\); \}\);/);
  assert.match(s, /Restore from a backup file[\s\S]*?importBackupFile\(file, data, isLocal\(\)\)/, 'the same import as Settings › Backups & data');
  assert.doesNotMatch(s, /Open camera/, 'no camera button: the phone\'s camera app scans the QR');
  // Setup.jsx is the same wizard: main.jsx moves on to "ready"/"connected" when setup:done appears.
  const m = src('main.jsx');
  assert.match(m, /if \(v !== '1' \|\| ob\.mode === 'browser'\) return endOnboarding\(\);\s*setStage\(ob\.mode === 'server' \? \{ step: 'connected', name: ob\.name \} : \{ step: 'ready' \}\);/);
});
test('the welcome\'s copy is the approved one', () => {
  const s = src('views/Onboarding.jsx');
  for (const t of ['Welcome to Once Budget', "A budget that's yours. No account, no ads, nothing to sign up for.", 'How will you use it?', 'On this phone', 'RECOMMENDED',
    'Every feature, fully offline. Your budget stays on this phone.', 'With my own server', 'You already run the Once Budget server at home. This phone syncs with it.',
    'Restore from a backup file', 'Take the quick tour', 'Use this phone only for now', 'Set up by address instead']) assert.ok(s.includes(t), t);
});

// ---- 3. pairing link and errors ----------------------------------------------------------------------------
test('a pairing link goes to the first run\'s pairing step while it\'s open on an offline phone, else to Settings', () => {
  assert.equal(OB.takesPairLink({ step: 'welcome' }, true), true);
  assert.equal(OB.takesPairLink({ step: 'tour', mode: 'new', i: 2 }, true), true);
  assert.equal(OB.takesPairLink({ step: 'pair' }, true), true);
  assert.equal(OB.takesPairLink(null, true), false, 'no first run: Settings › Sync & server, as before');
  assert.equal(OB.takesPairLink({ step: 'tour', mode: 'replay' }, true), false);
  assert.equal(OB.takesPairLink({ step: 'connected' }, false), false);
  assert.equal(OB.takesPairLink({ step: 'awaitSetup', mode: 'local' }, true), false);
  assert.equal(OB.takesPairLink({ step: 'welcome' }, false), false, 'already connected');
  const m = src('main.jsx');
  assert.match(m, /obDecided\(\)\.then\(\(\) => \{\s*if \(takesPairLink\(obStage\(\), isLocal\(\)\)\) return dispatchEvent\(new Event\('budget:obpair'\)\);\s*goRoute\('#\/more\/sync'\); setTimeout\(\(\) => dispatchEvent\(new Event\('budget:pair'\)\), 300\);/);
  const s = src('views/Onboarding.jsx');
  assert.match(s, /addEventListener\('budget:obpair', take\)/);
  assert.match(s, /Connect this phone to your server at \$\{url\}\?/);
});
test('pairing errors: wrong or used code, no answer, a server without codes, anything else as the app says', () => {
  assert.equal(OB.pairErrorKind("That code isn't valid. Codes work once, for 10 minutes: show a new one under Pair a phone."), 'code');
  assert.equal(OB.pairErrorKind('failed to connect to /10.0.2.2 (port 18999) from /10.0.2.16 (port 41234) after 10000ms: isConnected failed: ECONNREFUSED (Connection refused)'), 'reach');
  assert.equal(OB.pairErrorKind('Unable to resolve host "budget.example.test": No address associated with hostname'), 'reach');
  assert.equal(OB.pairErrorKind('timeout'), 'reach');
  assert.equal(OB.pairErrorKind('This server has no password yet. Open it in a browser first.'), 'nocode');
  assert.equal(OB.pairErrorKind('Your server answered 404'), 'nocode');
  assert.equal(OB.pairErrorKind('This pairing code came from a different server. Show a new code on your server\'s Pair a phone page.'), 'other');
  assert.equal(OB.pairErrorKind('Too many tries. Wait 10 minutes.'), 'other');
});

// ---- 4. away from home (Cloudflare) ------------------------------------------------------------------------
const T = (home, away) => ({ ...(home !== undefined ? { home } : {}), ...(away !== undefined ? { away } : {}) });
const ok = { status: 200 }, login = { status: 401, needsLogin: true }, down = { status: 0, error: 'Failed to connect' };
test('after the home address works: no away address → the Cloudflare question; pairing gave one → sign-in with it filled in', () => {
  assert.equal(OB.awayStep('', T(ok)), 'away');
  assert.equal(OB.awayStep('https://budget.example.test', T(ok, login)), 'awaySignIn');
  assert.equal(OB.awayStep('https://budget.example.test', T(ok, down)), 'awaySignIn');
  assert.equal(OB.awayStep('https://budget.example.test', null), 'awaySignIn');
  assert.equal(OB.awayStep('https://budget.example.test', T(ok, ok)), 'awayOk', 'already lets this phone in: signed in');
});
test('set up by address: unreachable or refused stays put; away needing sign-in goes to sign-in', () => {
  assert.equal(OB.addressOutcome('', T(down)), 'reach');
  assert.equal(OB.addressOutcome('', T({ status: 401 })), 'refused', 'password server without pairing');
  assert.equal(OB.addressOutcome('', T(ok)), 'away');
  assert.equal(OB.addressOutcome('https://budget.example.test', T(down, login)), 'awaySignIn', 'sign in first, then it works');
  assert.equal(OB.addressOutcome('https://budget.example.test', T(ok, ok)), 'awayOk');
});
test('Skip for now: an away address typed there goes again; one from pairing stays', () => {
  assert.equal(OB.awayAfterSkip('', 'https://typed.example.test'), '');
  assert.equal(OB.awayAfterSkip('https://budget.example.test', 'https://budget.example.test'), null);
  assert.equal(OB.awayAfterSkip('https://budget.example.test', 'https://typed.example.test'), 'https://budget.example.test');
  assert.equal(OB.awaySignedIn(T(ok, ok)), true);
  assert.equal(OB.awaySignedIn(T(ok, login)), false);
});
test('Cloudflare screens: the three answers, and every sign-in uses the existing methods', () => {
  const s = src('views/Onboarding.jsx');
  assert.match(s, /onClick=\{\(\) => \{ setAway\(w => \(\{ \.\.\.w, err: false \}\)\); go\(\{ step: 'awaySignIn', paired: cur\.paired \}\); \}\}>.*Yes, I use Cloudflare/);
  assert.match(s, /onClick=\{\(\) => go\(\{ step: 'awayLater' \}\)\}>.*No, just at home/);
  assert.match(s, /onClick=\{\(\) => go\(\{ step: 'awayLater' \}\)\}>.*Not sure/);
  assert.match(s, /onClick=\{\(\) => signInAway\('browser'\)\}/);
  assert.match(s, /onClick=\{\(\) => signInAway\('app'\)\}>Sign in here/);
  assert.match(s, /const r = await signInWith\(how\);/);
  assert.match(s, /const at = here\(\), url = away\.url\.trim\(\), id = away\.id\.trim\(\), secret = away\.secret;/);
  assert.match(s, /saveCfg\(\{ away: url, cfClientId: id, cfClientSecret: secret \}\)/);
  assert.match(s, /Settings<\/span><b aria-hidden="true">›<\/b><span>Sync &amp; server<\/span><b aria-hidden="true">›<\/b><span>Away address/);
  // signInWith is ServerCard's: browser → server.browserLogin, here → server.login.
  const c = src('connect.js');
  assert.match(c, /try \{ p = Promise\.resolve\(how === 'browser' \? browserSignIn\(\) : signIn\(\)\); \} catch/);   // one at a time: signin-single-flight.test.mjs
  assert.match(c, /export const browserSignIn = \(\) => callNative\('server\.browserLogin'\);/);
});

// ---- 5. replay from Settings › About -----------------------------------------------------------------------
test('Settings › About › Take the tour replays the tour only, on its own history entry', () => {
  const pushed = [];
  OB.replayTour('#/more/about', { pushState: (s, t, u) => pushed.push(s) });
  assert.deepEqual(OB.obStage(), { step: 'tour', mode: 'replay', i: 0, from: '#/more/about', based: true });
  assert.deepEqual(pushed, [{ ob: 0 }]);
  assert.equal(OB.afterTour('replay'), 'leave');
  const st = src('views/Settings.jsx');
  assert.match(st, /show\('about'\) && <>[\s\S]*?<button onClick=\{\(\) => replayTour\(location\.hash \|\| '#\/more\/about'\)\}>Take the tour<\/button>/);
});

// ---- 6. Settings › Sync & server keeps its behaviour, on the shared helpers ---------------------------------
test('ServerCard and the first run share one copy of pairing, testing, sign-in and the budget list', async () => {
  const st = src('views/Settings.jsx'), ob = src('views/Onboarding.jsx');
  for (const f of ['validPair', 'pairWithCode', 'signInWith', 'reachable', 'statusText', 'loadServerBudgets']) {
    assert.match(st, new RegExp(`\\b${f}\\(`), 'Settings uses ' + f);
    assert.match(ob, new RegExp(`\\b${f}\\(`), 'Onboarding uses ' + f);
  }
  assert.doesNotMatch(st, /pairServer\(|serverBudgets\(\)\.catch|browserSignIn\(\) : signIn\(\)/, 'no second copy in Settings');
  assert.doesNotMatch(ob, /pairServer\(|callNative\(/, 'no native calls of its own');
  assert.match(st, /const \{ bound, boot, phone, phoneReal, serverReal \} = await connectData\(pick\);/);
  assert.match(st, /const sb = await loadServerBudgets\(\);\s*if \(asksForBudget\(sb\)\) \{ setPickFrom\(sb\); setBusy\(''\); return; \}/);
});
// ---- 7. contrast (light palette, app-wide) -----------------------------------------------------------------
const css = src('app.css');
const block = sel => { const i = css.indexOf(sel + ' {'); return css.slice(i, css.indexOf('}', i)); };
const hex6 = v => (/^#[0-9a-f]{3}$/i.test(v) ? '#' + [...v.slice(1)].map(c => c + c).join('') : v).toLowerCase();
const vars = b => Object.fromEntries([...b.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6}\b|#[0-9a-f]{3}\b|var\(--[\w-]+\))/gi)].map(m => [m[1], hex6(m[2])]));
const light = vars(block(':root')), dark = vars(block(':root[data-theme=dark]'));
const lum = h => { const c = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
test('light palette: muted text, green text and links reach 4.5:1 where they\'re used', () => {
  assert.equal(light.muted, '#5b6472');
  assert.equal(light['pos-ink'], '#276749');
  const need = [['muted', 'bg'], ['muted', 'card'], ['muted', 'chip'], ['muted', 'pos-bg'], ['pos-ink', 'bg'], ['pos-ink', 'card'], ['pos-ink', 'chip'], ['pos-ink', 'pos-bg'],
    ['ink', 'bg'], ['ink', 'card'], ['ink', 'chip'], ['ink', 'pos-bg'], ['ink', 'neg-bg'], ['on-pos', 'pos'], ['head-muted', 'head'], ['head-ink', 'head'], ['rec-ink', 'rec-bg'], ['neg', 'bg'], ['neg', 'card']];
  for (const [f, b] of need) assert.ok(ratio(light[f], light[b]) >= 4.5, `${f} on ${b}: ${ratio(light[f], light[b]).toFixed(2)}`);
  // What was failing before (kept for the record).
  assert.ok(ratio('#6b7280', light.bg) < 4.5 && ratio('#2f855a', light['pos-bg']) < 4.5 && ratio('#2f855a', light.bg) < 4.5);
});
test('dark and AMOLED palettes are unchanged; their green text is their --pos', () => {
  assert.equal(dark.muted, '#94a3b8'); assert.equal(dark.pos, '#4ade80'); assert.equal(dark.bg, '#0f172a'); assert.equal(dark.card, '#1e293b');
  assert.equal(dark['pos-ink'], 'var(--pos)');
  const am = vars(block(':root[data-theme=dark][data-amoled]'));
  assert.equal(am.muted, '#a1a1a6'); assert.equal(am.bg, '#000000');
  assert.equal(light.pos, '#2f855a', 'fills (buttons, bars) keep the brand green');
});
test('green text uses --pos-ink everywhere (fills, borders and accents keep --pos)', () => {
  const files = ['app.css', 'views/Settings.jsx', 'views/Budget.jsx', 'views/Forecast.jsx', 'views/Accounts.jsx', 'views/About.jsx', 'views/Debt.jsx', 'views/Recap.jsx', 'views/Review.jsx', 'views/Onboarding.jsx'];
  for (const f of files) assert.doesNotMatch(src(f).replace(/\/\*[\s\S]*?\*\//g, ''), /(?<![-\w])color:\s*var\(--pos\)(?![-\w])/, f);
});
test('first-run styles are scoped to .ob and sized from content (no em lengths)', () => {
  const ob = css.slice(css.indexOf('/* ---- First run'));
  const rules = [...ob.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(m => !m[1].trim().startsWith('@') && !/^(to|from)$/.test(m[1].trim()));
  assert.ok(rules.length > 40);
  for (const [, sel, body] of rules) {
    for (const s of sel.split(',')) assert.match(s.trim(), /^(:root\[data-theme=dark\] )?\.ob[\s.:]|^\.ob$|^\.ob[a-z]+|^:root\[data-theme=dark\] \.ob /, 'scoped: ' + s.trim());
    assert.doesNotMatch(body.replace(/letter-spacing:[^;]*/g, ''), /\d(\.\d+)?(em|rem|ch)\b/, 'no em lengths: ' + sel.trim());
  }
});

// ---- QA fixes after 1.74.0 ---------------------------------------------------------------------------------
test('a server message that runs into "Set it up by address instead." ends its sentence first', () => {
  assert.equal(OB.sentence('Your server answered 404'), 'Your server answered 404.');
  assert.equal(OB.sentence('Your server has no password yet.'), 'Your server has no password yet.');
  assert.equal(OB.sentence('Is it on?'), 'Is it on?');
  assert.equal(OB.sentence('Stop! '), 'Stop!');
  assert.equal(OB.sentence(''), '');
  assert.match(src('views/Onboarding.jsx'), /<p>\{sentence\(e\.message\)\} Set it up by address instead\.<\/p>/);
});
test('Skip for now: a service token saved in onboarding goes; one saved before onboarding stays', () => {
  assert.equal(OB.tokenAfterSkip({ cfClientId: '', hasSecret: false }, false), null, 'nothing saved here: leave it');
  assert.equal(OB.tokenAfterSkip({ cfClientId: 'old-id.access', hasSecret: true }, false), null);
  assert.deepEqual(OB.tokenAfterSkip({ cfClientId: '', hasSecret: false }, true), { cfClientId: '', cfClientSecret: '' }, 'a new phone: both cleared');
  assert.deepEqual(OB.tokenAfterSkip(null, true), { cfClientId: '', cfClientSecret: '' }, 'before unknown: cleared');
  // One from before: its ID back; its secret (which server.get can't read back) isn't overwritten with ''.
  assert.deepEqual(OB.tokenAfterSkip({ cfClientId: 'old-id.access', hasSecret: true }, true), { cfClientId: 'old-id.access' });
  const s = src('views/Onboarding.jsx');
  assert.match(s, /await queued\(\(\) => \{ noteUndo\(\{ away: true, token: true \}\); return saveCfg\(\{ away: url, cfClientId: id, cfClientSecret: secret \}\); \}\);/, 'Save token marks it as saved here, before saving');
  assert.match(s, /const skipAway = async \(\) => \{\s*const at = here\(\);\s*await undoSaved\(\{ away: true \}\);/);
});
test('giving up on "Set up by address": addresses typed only in onboarding go; ones from before stay', () => {
  const none = { home: '', away: '' };
  assert.equal(OB.addressAfterGiveUp(none, none), null, 'nothing saved');
  assert.deepEqual(OB.addressAfterGiveUp(none, { home: 'http://192.168.1.20:8085', away: 'https://budget.example.test' }), none);
  assert.deepEqual(OB.addressAfterGiveUp({}, { home: 'http://192.168.1.20:8085', away: '' }), none, 'before unknown counts as empty');
  const before = { home: 'http://192.168.1.20:8085', away: '' };
  assert.equal(OB.addressAfterGiveUp(before, before), null, 'saved before onboarding: stays');
  assert.deepEqual(OB.addressAfterGiveUp(before, { home: 'http://10.0.0.7:8085', away: 'https://typed.example.test' }), before);
  assert.deepEqual(OB.addressAfterGiveUp(before, { home: before.home, away: 'https://typed.example.test' }), before, 'only the typed one changes');
  const s = src('views/Onboarding.jsx');
  assert.match(s, /const phoneOnly = \(\) => \{ forgetAddress\(\);/, '"Use this phone only for now" forgets them');
  assert.match(s, /const addr = !stack\.some\(s => s\.step === 'address' \|\| PAST_HOME\.includes\(s\.step\)\);\s*undoSaved\(\{ addr,/, 'and so does Back past the address step');
});
test('"Your budget is ready": reaching it counts as onboarded, and Back goes into the app', () => {
  OB.setStage({ step: 'ready' });
  assert.ok(store.get(OB.STAGE_KEY));
  OB.settleOnboarding();
  assert.equal(store.get(OB.FLAG_KEY), '1', 'flag set');
  assert.equal(store.has(OB.STAGE_KEY), false, 'progress cleared: a restart opens the app');
  assert.equal(OB.obStage().step, 'ready', 'the screen stays on view meanwhile');
  assert.equal(OB.obActive(), true);
  OB.resetForTest();
  assert.equal(OB.obStage(), null, 'a fresh page has no stage');
  assert.equal(OB.onboarded(), true);
  const s = src('views/Onboarding.jsx');
  assert.match(s, /useEffect\(\(\) => \{ if \(isLast\(start\.step\) && !window\.__appReloading\) settleOnboarding\(\); \}, \[\]\);/);
  assert.match(s, /if \(s\.length === 1 && isLast\(s\[0\]\.step\) && !pendingEntry\.current\) \{ endOnboarding\(\); if \(location\.hash !== '#\/budget'\) location\.replace\('#\/budget'\); return; \}/);
});
test('amber text uses --warn-ink: 4.5:1+ in every theme where it\'s drawn', () => {
  assert.doesNotMatch(css.replace(/\/\*[\s\S]*?\*\//g, ''), /#B7791F/i, 'no hard-coded amber text left');
  const am = { ...dark, ...vars(block(':root[data-theme=dark][data-amoled]')) };
  for (const [name, p] of [['light', light], ['dark', dark], ['amoled', am]]) {
    for (const b of ['bg', 'card', 'chip', 'pos-bg']) assert.ok(ratio(p['warn-ink'], p[b]) >= 4.5, `${name} --warn-ink on --${b}: ${ratio(p['warn-ink'], p[b]).toFixed(2)}`);
  }
  for (const sel of ['.ctile.zero .amt', '.goal.behind .note', '.gchip.goal.behind', '.readysheet .matchoff']) assert.match(css, new RegExp(sel.replace(/\./g, '\\.') + ' \\{ color: var\\(--warn-ink\\)'), sel);
});
test('"Other ways to sign in" is .ob-more-ways (no obmore left to grep for)', () => {
  for (const f of ['views/Onboarding.jsx', 'app.css']) assert.doesNotMatch(src(f), /obmore/, f);
  assert.match(src('views/Onboarding.jsx'), /class="ob-more-ways"/);
  assert.match(css, /\.ob \.ob-more-ways \{/);
});
test('tour pictures: the + sits above the Quick add sheet (in its flow); landscape fits the picture beside the text', () => {
  const s = src('views/Onboarding.jsx');
  assert.match(s, /<div class="in quickin">\s*<div class="obplus">\+<\/div>\s*<div class="sheet">/);
  assert.doesNotMatch(css, /\.obplus \{[^}]*position: absolute/);
  assert.match(css, /@media \(orientation: landscape\) and \(max-height: 560px\) \{\s*\.ob\.obtour \{ height: 100vh; height: 100dvh;/);
});

// ---- QA 1.74.1: what the server steps saved goes again however you leave them (D1), even after a
// force-stop (D2); Back on "You're connected" after the reload goes into the app (D3) ----------------------
const HOME = 'http://192.168.1.20:8085', AWAY = 'https://budget.example.test', TYPED = 'https://typed.example.test';
const NEW = { home: '', away: '', cfClientId: '', hasSecret: false, loginMethod: '' };
test('D1: leaving "Sign in for away" unsigned (Back, Skip, "No, just at home") puts back the away address and token', () => {
  // Paired (no away from the server), then typed an away address, saved a token, the sign-in failed.
  const u = { start: NEW, awayBefore: '', away: true, token: true };
  const saved = { home: HOME, away: TYPED, cfClientId: 'typed-id.access', hasSecret: true };
  const r = OB.undoPatch(u, saved, { away: true });
  assert.deepEqual(r.patch, { away: '', cfClientId: '', cfClientSecret: '' }, 'address, Client ID and secret from onboarding go');
  assert.deepEqual(r.clear, { away: false, token: false }, 'and are no longer marked');
  assert.equal(OB.undoPatch({ ...u, ...r.clear }, { ...saved, ...r.patch }, { away: true }), null, 'a second way out (Back, then "No, just at home") does nothing more');
  // Only a sign-in tried (no token): the typed address goes, the token fields aren't touched.
  assert.deepEqual(OB.undoPatch({ start: NEW, awayBefore: '', away: true }, saved, { away: true }).patch, { away: '' });
  // Pairing gave the away address: it stays; one typed over it goes back to pairing's.
  assert.equal(OB.undoPatch({ start: NEW, awayBefore: AWAY, away: true }, { home: HOME, away: AWAY }, { away: true }).patch, null);
  assert.deepEqual(OB.undoPatch({ start: NEW, awayBefore: AWAY, away: true }, { home: HOME, away: TYPED }, { away: true }).patch, { away: AWAY });
  // A token from before onboarding: its Client ID back; its secret (unreadable) not blanked.
  assert.deepEqual(OB.undoPatch({ start: { ...NEW, cfClientId: 'old-id.access', hasSecret: true }, awayBefore: '', away: true, token: true }, saved, { away: true }).patch,
    { away: '', cfClientId: 'old-id.access' });
  // Nothing saved on the away step, or staying on it: nothing to do.
  assert.equal(OB.undoPatch({ start: NEW, awayBefore: '' }, saved, { away: true }), null);
  assert.equal(OB.undoPatch(u, saved, {}), null);
  assert.equal(OB.undoPatch(null, saved, { away: true, addr: true }), null);
});
test('D1: backing out past "Set up by address" also takes the token saved on the away step (none rides along)', () => {
  const u = { start: NEW, awayBefore: TYPED, addr: true, away: true, token: true };
  const saved = { home: HOME, away: TYPED, cfClientId: 'typed-id.access', hasSecret: true };
  const r = OB.undoPatch(u, saved, { addr: true });
  assert.deepEqual(r.patch, { home: '', away: '', cfClientId: '', cfClientSecret: '' }, 'addresses and token all as before onboarding');
  assert.deepEqual(r.clear, { addr: false, away: false, token: false });
  // Addresses saved before onboarding stay; only the typed away goes.
  const before = { ...NEW, home: HOME };
  assert.deepEqual(OB.undoPatch({ start: before, awayBefore: TYPED, addr: true, away: true }, { home: HOME, away: TYPED }, { addr: true }).patch, { home: HOME, away: '' });
});
test('D1: signed in for away, then backing out past "Set up by address": home goes back, the away address stays', async () => {
  await OB.decideOnboarding({ facts: async () => FRESH, native: true });
  // Typed both addresses on "Set up by address", then signed in on the away step.
  OB.noteUndo({ start: NEW, addr: true, awayBefore: TYPED });
  OB.noteUndo({ away: true });
  const saved = { home: HOME, away: TYPED };
  assert.deepEqual(OB.undoNow(saved, { addr: true }).patch, { home: '', away: '' }, 'unsigned, both go');
  OB.keepAway();
  assert.equal(JSON.parse(store.get(OB.STAGE_KEY)).undo.signedIn, true, 'kept with the stage, so it holds after a restart');
  const r = OB.undoNow(saved, { addr: true });
  assert.deepEqual(r.patch, { home: '', away: TYPED }, 'home as before onboarding; the signed-in away address left alone');
  assert.deepEqual(r.clear, { addr: false });
  // Home saved before onboarding too: nothing to put back.
  assert.equal(OB.undoPatch({ start: { ...NEW, home: HOME }, addr: true, signedIn: true }, saved, { addr: true }).patch, null);
});
test('D1: signed in for away ("Your away address works"): Back out of it never takes the away address or token', async () => {
  await OB.decideOnboarding({ facts: async () => FRESH, native: true });
  OB.noteUndo({ start: NEW, awayBefore: '', away: true, token: true });
  const saved = { home: HOME, away: TYPED, cfClientId: 'typed-id.access', hasSecret: true };
  assert.ok(OB.undoNow(saved, { away: true }).patch, 'unsigned, they would go');
  OB.keepAway();
  assert.equal(OB.undoNow(saved, { away: true }), null, 'the native side keeps the sign-in: the address and token stay with it');
  assert.equal(JSON.parse(store.get(OB.STAGE_KEY)).undo.away, false, 'kept with the stage, so a restart keeps them too');
  // The home-address step's own put-back is as before.
  OB.noteUndo({ addr: true });
  assert.deepEqual(OB.undoNow({ home: HOME, away: '' }, { addr: true, away: true }).patch, { home: '', away: '' });
  const s = src('views/Onboarding.jsx');
  assert.match(s, /if \(awaySignedIn\(t\)\) \{ keepAway\(url\);[^\n]*replace\(\{ step: 'awayOk'/, 'sign-in keeps its address on reaching awayOk');
  assert.match(s, /if \(awaySignedIn\(t\)\) \{ keepAway\(url, id\); goodToken\.current = \{ id, secret \};[^\n]*replace\(\{ step: 'awayOk'/, 'Save token keeps its address and token');
});
test('D1: every way out goes through one put-back; sign-in and Save token mark what they save first', () => {
  const s = src('views/Onboarding.jsx');
  assert.doesNotMatch(s, /startCfg|addrSaved|tokenSaved/, 'no in-memory copies left');
  assert.match(s, /const AWAY_STEPS = \['awaySignIn', 'awayOk', 'choose', 'emptyServer'\];/);
  assert.match(s, /undoSaved\(\{ addr, away: addr \|\| top === 'awayLater' \|\| !stack\.some\(s => AWAY_STEPS\.includes\(s\.step\)\) \}\);/, 'Back out of the away step, or on to "That\'s fine"');
  assert.match(s, /await queued\(\(\) => \{ noteUndo\(\{ away: true \}\); return saveCfg\(\{ away: url \}\); \}\);\s*if \(!still\(at\)\) return setBusy\(''\);\s*const r = await signInWith\(how\);/);
  assert.match(s, /onClick=\{\(\) => go\(\{ step: 'awayLater' \}\)\}>.*No, just at home/, '"No, just at home" opens "That\'s fine" (the effect puts back)');
  assert.match(s, /const r = undoNow\(\(await serverSettings\(\)\.catch\(\(\) => null\)\) \|\| \{\}, leaving\);\s*if \(!r\) return;\s*if \(r\.patch\) await saveCfg\(withSecret\(r\.patch\)\)/);
  assert.match(s, /const connect = async \(id, setupAfter\) => \{\s*setBusy\('Connecting…'\); setConnErr\(''\);\s*try \{\s*await undoQ\.current;/, 'connecting waits for any put-back');
});
test('D2: the snapshot and the marks are kept with the progress (budget.onboard), so a restart puts them back', async () => {
  await OB.decideOnboarding({ facts: async () => FRESH, native: true });
  OB.noteUndo({ start: NEW });
  OB.noteUndo({ addr: true, awayBefore: TYPED });
  const kept = JSON.parse(store.get(OB.STAGE_KEY));
  assert.equal(kept.step, 'welcome', 'still the welcome step');
  assert.deepEqual(kept.undo, { start: NEW, addr: true, awayBefore: TYPED });
  // Force-stopped on "Set up by address" after Test: the relaunch opens the welcome with the marks still there.
  OB.resetForTest();
  assert.deepEqual(OB.obUndo(), { start: NEW, addr: true, awayBefore: TYPED });
  const r = OB.undoNow({ home: HOME, away: TYPED, cfClientId: '' }, { addr: true, away: true });
  assert.deepEqual(r.patch, { home: '', away: '' }, 'the typed addresses go');
  OB.noteUndo(r.clear);
  assert.equal(JSON.parse(store.get(OB.STAGE_KEY)).undo.addr, false, 'and that is kept too');
  assert.deepEqual(OB.obUndo().start, NEW, 'the snapshot from before onboarding stays (not taken again)');
  // noteUndo isn't a step change.
  let told = 0; OB.onObChange(() => told++); OB.noteUndo({ away: true });
  assert.equal(told, 0);
  const s = src('views/Onboarding.jsx');
  assert.match(s, /if \(isNative && !onboarded\(\) && !obUndo\(\)\?\.start\) noteUndo\(\{ start: c \|\| \{\} \}\);/, 'snapshot taken once, never for an onboarded device');
});
test('D2: the snapshot never overwrites a device that finished onboarding or an existing user', async () => {
  const saved = { home: HOME, away: TYPED, cfClientId: 'mine.access', hasSecret: true };
  const marks = { start: NEW, awayBefore: '', addr: true, away: true, token: true };
  const all = { addr: true, away: true };
  // An existing user (flag set), even with a stale stage and marks left in storage.
  store.set(OB.FLAG_KEY, '1'); store.set(OB.STAGE_KEY, JSON.stringify({ step: 'welcome', undo: marks })); OB.resetForTest();
  assert.equal(OB.undoNow(saved, all), null, 'flag set: nothing put back');
  // Finished: the last screens and the wizard in between keep no marks, and are never undone.
  store.clear();
  for (const step of ['connected', 'ready', 'awaitSetup']) {
    store.set(OB.STAGE_KEY, JSON.stringify({ step, undo: marks })); OB.resetForTest();
    assert.equal(OB.undoNow(saved, all), null, step);
  }
  store.set(OB.STAGE_KEY, JSON.stringify({ step: 'tour', mode: 'replay', i: 0, undo: marks })); OB.resetForTest();
  assert.equal(OB.undoNow(saved, all), null, 'the tour replayed from Settings');
  // Connecting replaces the stage: the marks go with it.
  store.clear(); OB.resetForTest();
  await OB.decideOnboarding({ facts: async () => FRESH, native: true });
  OB.noteUndo(marks);
  OB.setStage({ step: 'connected', name: 'Household' });
  assert.equal(OB.obUndo(), null);
  OB.settleOnboarding(); OB.resetForTest();
  assert.equal(OB.obUndo(), null);
  assert.equal(OB.undoNow(saved, all), null, 'a restart after connecting');
  // No stage at all (an existing user's normal start).
  store.clear(); OB.resetForTest();
  assert.equal(OB.undoNow(saved, all), null);
  OB.noteUndo(marks);
  assert.equal(store.has(OB.STAGE_KEY), false, 'noteUndo never starts a stage');
});
test('D3: "You\'re connected" after the reload sits on an entry a tap added, with Budget\'s entry below', () => {
  assert.deepEqual(OB.connectedEntry(3), { to: 1, state: { page: true, depth: 0 }, hash: '#/budget' });
  assert.deepEqual(OB.connectedEntry(1), { to: 1, state: { page: true, depth: 0 }, hash: '#/budget' });
  assert.equal(OB.connectedEntry(0), null, 'no entry of a tap\'s: the first entry, as before');
  const s = src('views/Onboarding.jsx');
  assert.match(s, /const keep = setupAfter \? null : connectedEntry\(depth\(\)\);/, 'only without the setup wizard (that path already has Budget\'s entries)');
  assert.match(s, /if \(setupAfter\) history\.replaceState\(null, '', '#\/setup'\);\s*else if \(keep\) history\.replaceState\(keep\.state, '', keep\.hash\);\s*reloadApp\(\);\s*\}, keep \? keep\.to : 0\);/);
  assert.match(s, /const unwind = \(then, to = 0\) => \{ const n = depth\(\) - to \+ \(based\(\) && !outside\(\) \? 1 : 0\); if \(n <= 0\) return then\(\); leaving\.current = \{ then, to \}; history\.go\(-n\); \};/);
  assert.match(s, /d === leaving\.current\.to\)/);
  // main.jsx keeps that state as the Budget entry (no "root" replace on load), and doesn't add one more.
  const m = src('main.jsx');
  assert.match(m, /if \(!history\.state \|\| !\(history\.state\.root \|\| history\.state\.page \|\| history\.state\.modal \|\| history\.state\.sub\)\) \{/);
});

// ---- QA 1.74.1 round 19: Back while a check is still out (A); a second away attempt after signing in (B);
// where Pair a phone is (C) ------------------------------------------------------------------------------
const SIGNED = 'https://signed.example.test';
test('B: signed in for away, then a second away address that fails and is backed out of: the signed-in one comes back', async () => {
  await OB.decideOnboarding({ facts: async () => FRESH, native: true });
  OB.noteUndo({ start: NEW, addr: true, awayBefore: '' });   // home typed on "Set up by address", no away yet
  OB.noteUndo({ away: true });                               // Sign in here, with SIGNED…
  OB.keepAway(SIGNED);                                       // …worked: "Your away address works"
  assert.deepEqual(OB.obUndo().kept, { away: SIGNED }, 'kept with the stage, so a restart still knows it');
  OB.noteUndo({ away: true });                               // Back, "Yes, I use Cloudflare", TYPED, sign-in fails
  const r = OB.undoNow({ home: HOME, away: TYPED }, { away: true });
  assert.deepEqual(r.patch, { away: SIGNED }, 'the address the native sign-in belongs to, not the one from before it');
  assert.deepEqual(r.clear, { away: false });
  // Back out past the address step from there: home as before onboarding, the signed-in away stays.
  OB.noteUndo({ away: true });
  assert.deepEqual(OB.undoNow({ home: HOME, away: TYPED }, { addr: true, away: true }).patch, { home: '', away: SIGNED });
  // Signed in and nothing tried since: nothing to put back.
  OB.noteUndo({ away: false, addr: false });
  assert.equal(OB.undoNow({ home: HOME, away: SIGNED }, { addr: true, away: true }), null);
});
test('B: a token that signed in is the baseline: a later failed token is put back to its Client ID, not cleared', async () => {
  await OB.decideOnboarding({ facts: async () => FRESH, native: true });
  OB.noteUndo({ start: NEW, awayBefore: SIGNED });
  OB.noteUndo({ away: true, token: true }); OB.keepAway(SIGNED, 'good-id.access');   // Save token worked
  assert.deepEqual(OB.obUndo().kept, { away: SIGNED, tok: { cfClientId: 'good-id.access', hasSecret: true } });
  OB.noteUndo({ away: true, token: true });                   // a second Save token, fails
  const saved = { home: HOME, away: TYPED, cfClientId: 'bad-id.access', hasSecret: true };
  assert.deepEqual(OB.undoNow(saved, { away: true }).patch, { away: SIGNED, cfClientId: 'good-id.access' }, 'its secret (unreadable) is the page\'s to add');
  // Then a browser sign-in on another address that fails: the token is left as the good one.
  OB.noteUndo({ away: false, token: false });
  OB.noteUndo({ away: true });
  assert.deepEqual(OB.undoNow({ ...saved, cfClientId: 'good-id.access' }, { away: true }).patch, { away: SIGNED });
  // The page puts the good secret back with its Client ID (withSecret).
  const s = src('views/Onboarding.jsx');
  assert.match(s, /const withSecret = p => tokenSecret\(p, goodToken\.current\);/);
});
test('B: QA19 as written: keepAway(address) alone, after a token saved on that attempt, never clears it later', async () => {
  OB.setStage({ step: 'welcome' });
  OB.noteUndo({ start: NEW, addr: true, awayBefore: SIGNED });
  OB.noteUndo({ away: true, token: true }); OB.keepAway(SIGNED);
  OB.noteUndo({ away: true, token: true });
  const r = OB.undoNow({ home: HOME, away: SIGNED, cfClientId: 'bad-id.access', hasSecret: true }, { away: true });
  assert.notEqual(r?.patch?.cfClientId, '', 'clearing the token leaves the signed-in away address with no way in');
  assert.deepEqual(r.clear, { away: false, token: false });
  // keepAway() with no address (as before): signed in, the address saved now stays.
  OB.setStage({ step: 'welcome' });
  OB.noteUndo({ start: NEW, addr: true, awayBefore: '', away: true }); OB.keepAway();
  assert.equal(OB.obUndo().kept, undefined);
  assert.deepEqual(OB.undoNow({ home: HOME, away: TYPED }, { addr: true }).patch, { home: '', away: TYPED });
});
test('A: an answer that comes after Back is dropped (sign-in, Save token, Connect, pairing, Skip, the budget list)', () => {
  const s = src('views/Onboarding.jsx');
  assert.match(s, /const here = \(\) => stackRef\.current;\s*const still = at => stackRef\.current === at;/);
  const body = name => { const i = s.indexOf(`const ${name} = async`); assert.ok(i > 0, name); return s.slice(i, s.indexOf('\n  };', i)); };
  for (const f of ['signInAway', 'saveToken', 'connectAddress', 'doPair', 'skipAway', 'runTest', 'afterHome']) assert.match(body(f), /still\(at\)/, f);
  // Each check's answer is looked at only if the screen it was asked from is still the one showing.
  assert.match(body('signInAway'), /setBusy\(''\);\s*if \(!still\(at\)\) return;[^\n]*\n\s*setTest\(t\);\s*if \(awaySignedIn\(t\)\) \{ keepAway/);
  assert.match(body('saveToken'), /setBusy\(''\);\s*if \(!still\(at\)\) return;[^\n]*\n\s*setTest\(t\);\s*if \(awaySignedIn\(t\)\) \{ keepAway/);
  assert.match(body('connectAddress'), /setBusy\(''\);\s*if \(!still\(at\)\) return;[^\n]*\n[\s\S]*go\(\{ step: next \}\);/);
  assert.match(body('afterHome'), /if \(!still\(at\)\) return false;\s*if \(t\) setTest\(t\);\s*replace\(\{ step: awayStep\(a, t\), paired \}\);\s*return true;/);
  assert.match(body('doPair'), /if \(still\(at\) && P\.isNewest\(mine\)\) \{ setVia\('pair'\); took = await afterHome\(true, r, at\); \}/);
  assert.match(body('skipAway'), /if \(still\(at\)\) go\(\{ step: 'awayLater' \}\);/);
  assert.match(s, /loadServerBudgets\(\)\.then\(r => \{\s*if \(!still\(at\)\) return;/);
  // Saves go in turn with the put-backs, so Back mid-save puts back what that save wrote.
  assert.match(s, /const queued = fn => \{ const p = undoQ\.current\.then\(fn\); undoQ\.current = p\.catch\(\(\) => \{\}\); return p; \};/);
  assert.equal((s.match(/await queued\(\(\) => \{ noteUndo\(/g) || []).length, 4, 'Test, Connect, sign-in and Save token');
  assert.doesNotMatch(s, /await undoQ\.current;\s*noteUndo/, 'no save marked outside the queue');
});
test('C: the pairing screens say where Pair a phone is', () => {
  const s = src('views/Onboarding.jsx');
  assert.match(s, /On a computer, open your Once Budget server in a browser and go to <b>Settings › Sync &amp; server › Pair a phone<\/b> \(or add <b>\/pair<\/b> to its address\)\./);
  assert.equal((s.match(/Pair a phone/g) || []).length, 6);
  for (const line of s.split('\n').filter(l => /Pair a phone/.test(l))) assert.match(line, /Settings › Sync (&amp;|&) server/, line.trim().slice(0, 80));
  assert.doesNotMatch(s, /On your server, open <b>Pair a phone<\/b>/);
});

// ---- QA 1.74.4: a good token's Client ID never goes back with a bad secret (1); a pairing that finished
// after Back is put back (2) ------------------------------------------------------------------------------
test('1: after a restart, the good Client ID isn\'t paired with the failed token\'s secret: the token is cleared, away stays', async () => {
  await OB.decideOnboarding({ facts: async () => FRESH, native: true });
  OB.noteUndo({ start: { ...NEW, home: HOME }, awayBefore: SIGNED });
  OB.noteUndo({ away: true, token: true }); OB.keepAway(SIGNED, 'good-id.access');   // "Your away address works"
  OB.noteUndo({ addr: true, awayBefore: TYPED });                                     // Back; away TYPED, Connect
  OB.noteUndo({ away: true, token: true });                                           // Save token (bad): fails
  // Force-stop: the page's copy of the good secret is gone; the marks are kept with the stage.
  OB.resetForTest();
  const saved = { home: HOME, away: TYPED, cfClientId: 'bad-id.access', hasSecret: true };
  const r = OB.undoNow(saved, { addr: true, away: true });   // the relaunch opens the welcome
  assert.deepEqual(r.patch, { home: HOME, away: SIGNED, cfClientId: 'good-id.access' }, 'undoPatch asks for the good ID back…');
  assert.deepEqual(OB.tokenSecret(r.patch, null), { home: HOME, away: SIGNED, cfClientId: '', cfClientSecret: '' },
    '…but with no secret for it the token goes (ID and secret); the signed-in away address stays');
  // On the same page the good secret is known: the good token comes back whole.
  const good = { id: 'good-id.access', secret: 'good-secret' };
  assert.deepEqual(OB.tokenSecret(r.patch, good), { ...r.patch, cfClientSecret: 'good-secret' });
  assert.deepEqual(OB.tokenSecret(r.patch, { id: 'other-id.access', secret: 'x' }).cfClientId, '', 'another ID\'s secret never pairs with it');
  // Patches that clear the token, carry their own secret, or don't touch it go as they are.
  for (const p of [{ away: '', cfClientId: '', cfClientSecret: '' }, { cfClientId: 'x.access', cfClientSecret: 's' }, { home: '', away: '' }, null])
    assert.deepEqual(OB.tokenSecret(p, null), p);
  // A token from before onboarding (its secret overwritten by one saved here): cleared too, not ID + wrong secret.
  const pre = OB.undoPatch({ start: { ...NEW, cfClientId: 'old-id.access', hasSecret: true }, awayBefore: '', away: true, token: true }, saved, { away: true });
  assert.deepEqual(OB.tokenSecret(pre.patch, null), { away: '', cfClientId: '', cfClientSecret: '' });
  const s = src('views/Onboarding.jsx');
  assert.match(s, /if \(r\.patch\) await saveCfg\(withSecret\(r\.patch\)\)/, 'every put-back goes through it');
});
test('2: a pairing whose answer came after Back: its addresses go again (droppedPairing)', () => {
  const saved = { home: HOME, away: AWAY, cfClientId: '', hasSecret: false, paired: true };
  assert.deepEqual(OB.droppedPairing(NEW, saved), { patch: { home: '', away: '' } }, 'home and away as before onboarding');
  assert.deepEqual(OB.droppedPairing(undefined, saved), { patch: { home: '', away: '' } }, 'no snapshot yet: a new install had none');
  assert.deepEqual(OB.droppedPairing(NEW, { home: '', away: '' }), { patch: null }, 'pairing saved nothing (it failed natively too)');
  assert.deepEqual(OB.droppedPairing(NEW, saved, { local: false }), { patch: null }, 'connected meanwhile: the user\'s now');
  assert.deepEqual(OB.droppedPairing(NEW, saved, { pastHome: true }), { patch: null, mark: true }, 'on a server step again: its own put-back takes them');
  const s = src('views/Onboarding.jsx');
  const i = s.indexOf('const doPair = async'), body = s.slice(i, s.indexOf('\n  };', i));
  assert.match(body, /const start = obUndo\(\)\?\.start;\s*noteUndo\(\{ pairing: true \}\);/, 'marked before it starts');
  assert.match(body, /if \(!await P\.settle\(mine, 'failed'\) && P\.isNewest\(mine\)\) noteUndo\(\{ pairing: false \}\);/, 'a failed pairing saved no addresses');
  assert.match(body, /if \(took\) \{ await P\.settle\(mine, 'took'\); noteUndo\(\{ pairing: false \}\); \}\s*else await P\.drop\(mine, start\);/, 'taken: kept; dropped: put back');
  assert.match(s, /P\.begin\(code, \{ at, putBack: start => putBackRef\.current\(start\) \}\)/, 'each attempt puts back through its own screen');
  assert.match(s, /useRef\(appPairs\)/, 'the app\'s one tracker (onboarding.js appPairs)');
  assert.match(s, /putBackRef\.current = putBackPairing;/);
  assert.match(s, /const putBackPairing = start => queued\(async \(\) => \{[\s\S]*?droppedPairing\(start, [\s\S]*?\{ local: isLocal\(\), pastHome \}\);\s*if \(d\.patch\) await saveCfg\(d\.patch\)/);
  assert.match(s, /!\(u\.addr \|\| u\.away \|\| u\.token \|\| u\.pairing\)/, 'a pairing still out counts for the put-back');
});
test('2: force-stopped while pairing was out: the relaunch (welcome) puts back what it saved', async () => {
  await OB.decideOnboarding({ facts: async () => FRESH, native: true });
  OB.noteUndo({ start: NEW });
  OB.noteUndo({ pairing: true });
  OB.resetForTest();
  const r = OB.undoNow({ home: HOME, away: AWAY }, { addr: true, away: true });
  assert.deepEqual(r.patch, { home: '', away: '' });
  assert.deepEqual(r.clear, { addr: false, pairing: false });
  OB.noteUndo(r.clear);
  assert.equal(OB.undoNow({ home: '', away: '' }, { addr: true, away: true }), null, 'once is enough');
  // Back while it was out, before it saved anything: nothing to put back yet, the mark goes (the late
  // answer puts back on its own, droppedPairing).
  OB.noteUndo({ pairing: true });
  assert.deepEqual(OB.undoNow({ home: '', away: '' }, { addr: true, away: true }), { patch: null, clear: { addr: false, pairing: false } });
  // Taken (on to the away question): not a put-back on leaving the away step alone.
  OB.noteUndo({ pairing: true }); OB.noteUndo({ pairing: false });
  assert.equal(OB.undoNow({ home: HOME, away: AWAY }, { away: true }), null);
});
