// Tap-to-pay captures: Google Wallet payment notifications the Android shell read and
// queued. Each one becomes a pre-filled Quick add; saving or dismissing it clears it.
// A capture with hidden: true means Android withheld the text (see WalletListener.kt):
// only the time is known, and the user types the amount.
import { listCaptures, onNative, isNative, isLocal, callNative, captureBudget, budgetId, BRIDGE_VERSION, finishCapture, hasDismissedList, dismissedCaptures } from './platform.js';
import { applyRules, ruleKey, getDefaultAccount } from './features.js';
import { payeeMemory, monthView, ym, fmt } from './budget.js';
import { put, remove, setPref, canChangeAll, canAddPurchases, actorName, syncState } from './store.js';

// Caught purchases are shared with the budget while they wait ("capture:<id>" budget settings), so
// every phone and the web app show the same "to log" bubble, and saving or dismissing it anywhere
// clears it everywhere. Nothing touches the budget until it's saved. Saved, a purchase is the
// transaction "cap-<id>", so saving it on two devices still makes one transaction.
let native = [], list = [], data = null;
const subs = new Set();
const KEY = id => 'capture:' + id;
export const captureTxId = cap => 'cap-' + cap.id;
const PUB = 'budget.capturesShared';
const published = new Set((() => { try { return JSON.parse(localStorage.getItem(PUB) || '[]'); } catch { return []; } })());
const savePub = () => { try { localStorage.setItem(PUB, JSON.stringify([...published].slice(-200))); } catch {} };
// Shared by this page but not yet back in the data it was handed: the write is still on its way to the
// database, and setCaptureData gets the new copy only after the app redraws. Until then a missing
// "capture:<id>" means "not there yet", not "logged or dismissed on another device". (A budget switch
// from the notification hit exactly that window: the new page shared the purchase, the Quick add check
// re-read the list before the data caught up, and the purchase was dropped as done elsewhere.)
const sharing = new Set();
export const captures = () => list;
export const onCaptures = fn => { subs.add(fn); return () => subs.delete(fn); };
const shareable = () => !!data && canAddPurchases() && captureBudget() === budgetId();
// A shared purchase records who caught it. Everyone in the budget sees it; logging (or dismissing) it
// is for the person who caught it, or an owner or member (people at "Add purchases" can't log
// someone else's; the server refuses that too).
const fields = c => ({ id: c.id, amount: c.amount, merchant: c.merchant, card: c.card, last4: c.last4, postedAt: c.postedAt, hidden: !!c.hidden, by: actorName() });
export const canLogCapture = c => canChangeAll() || !c.shared || (!!c.by && c.by === actorName());
const parse = v => { try { const o = JSON.parse(v); return o && typeof o === 'object' ? o : null; } catch { return null; } };
// What a purchase says, for comparing this phone's copy with the shared one ("by" isn't part of it).
const sig = c => JSON.stringify([c.amount ?? null, c.merchant ?? null, c.card ?? null, c.last4 ?? null, c.postedAt ?? null, !!c.hidden]);
// A purchase the phone upgraded in place (same id: Android hid the details at first, and the phone read
// them later) is shared again, so other devices stop showing "amount hidden by Android". Only the phone
// that holds the purchase does this, once per new version: id → the version on its way.
const republishing = new Map();
// Purchases dismissed from the phone's notification (bridge v15, captures.dismissed). The notification
// only clears the phone's queue, so the page takes the shared copy off the budget (once per page per id),
// as Dismiss in the app does; meanwhile the banner already leaves it out.
let dismissed = new Set();
const unsharing = new Set();
const unshare = id => remove('household_prefs', KEY(id));

async function merge() {
  const prefs = data?.prefs || {}, txIds = new Set((data?.txs || []).map(t => t.id));
  const shared = Object.entries(prefs).filter(([k]) => k.startsWith('capture:')).map(([, v]) => { try { return JSON.parse(v); } catch { return null; } }).filter(Boolean);
  const mine = [];
  for (const c of native) {
    const has = prefs[KEY(c.id)] !== undefined;
    // Seen in the budget's data: from now on its pref going away means it was finished elsewhere.
    if (has) { sharing.delete(c.id); if (!published.has(c.id)) { published.add(c.id); savePub(); } }
    const done = txIds.has(captureTxId(c)) || (published.has(c.id) && !has && !sharing.has(c.id));
    if (data && done) { finishCapture(c.id).catch(() => {}); continue; }   // saved or dismissed on another device
    mine.push(c);
    if (shareable() && !published.has(c.id) && !sharing.has(c.id) && !has) {
      sharing.add(c.id);
      setPref(KEY(c.id), JSON.stringify(fields(c))).catch(() => { sharing.delete(c.id); });
    } else if (has && shareable()) {
      const copy = parse(prefs[KEY(c.id)]), now = sig(c);
      if (!copy || sig(copy) === now) republishing.delete(c.id);   // up to date (or arrived): nothing to do
      else if (republishing.get(c.id) !== now) {
        republishing.set(c.id, now);
        setPref(KEY(c.id), JSON.stringify({ ...fields(c), by: copy.by || actorName() })).catch(() => { republishing.delete(c.id); });
      }
    }
  }
  const ids = new Set(mine.map(c => c.id));
  if (data) {
    const held = new Set(mine.map(c => String(c.id)));   // still on this phone's queue: not dismissed
    for (const id of dismissed) {
      if (held.has(id) || unsharing.has(id) || prefs[KEY(id)] === undefined || txIds.has(captureTxId({ id }))) continue;
      const copy = parse(prefs[KEY(id)]);
      if (!canLogCapture({ ...(copy || {}), shared: true })) continue;   // someone else's: not this phone's to clear
      unsharing.add(id);
      unshare(id).catch(() => {});   // tried once per page: a refused write isn't retried on every redraw
    }
  }
  list = [...mine, ...shared.filter(c => !ids.has(c.id) && !txIds.has(captureTxId(c)) && !dismissed.has(String(c.id))).map(c => ({ ...c, shared: true }))]
    .sort((a, b) => (a.postedAt || 0) - (b.postedAt || 0));
  subs.forEach(fn => fn(list));
  return list;
}
export async function refreshCaptures() {
  try { native = (await listCaptures()) || []; } catch { native = []; }
  if (hasDismissedList()) { try { dismissed = new Set(await dismissedCaptures()); } catch {} }
  return merge();
}
/** Gives the capture list the budget's data (for the shared ones); called whenever it changes. */
export function setCaptureData(d) { data = d; merge(); seedCards(d); }
/** A capture is finished (saved or dismissed): off this phone's queue and, if shared, off everyone's. */
export async function doneCapture(cap) {
  await finishCapture(cap.id).catch(() => {});
  if (data?.prefs?.[KEY(cap.id)] !== undefined) await unshare(cap.id).catch(() => {});
  native = native.filter(c => c.id !== cap.id);
  return refreshCaptures();
}
if (isNative) {
  onNative('capture', refreshCaptures);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshCaptures(); });
}

/** Household pref that remembers which account a card's last 4 digits belong to. */
export const cardKey = last4 => 'card:' + last4;

// ---- learned cards ---------------------------------------------------------------------
// A card is "known" only when it was taught: a card:<last4> setting pointing at an open account
// (saving a purchase in Quick add teaches it; Settings › Tap-to-pay lists and changes them). The
// name matches in accountForCard still pre-fill Quick add, but never log a purchase without asking.
const openAccounts = d => (d?.accounts || []).filter(a => !a.closed && !a.deleted);
/** The account a card was taught to, if it's still open; else null. */
export function knownCardAccount(d, last4) {
  const id = last4 && d?.prefs?.[cardKey(last4)];
  return id && openAccounts(d).some(a => a.id === id) ? id : null;
}
/** A capture from a card Budget hasn't learned yet (Quick add asks for its account). No last 4: nothing to learn. */
export const isNewCard = (d, cap) => !!cap?.last4 && !cap.hidden && !knownCardAccount(d, cap.last4);
/** Quick add's note by the account picker for such a purchase. */
export const newCardNote = cap => `New card ••${cap.last4} — choose its account; Budget will remember it.`;
/** The note Quick add shows for a capture (null: none). A transfer doesn't remember the card, so no note there. */
export const newCardHint = (d, cap, kind = 'out') => (cap && kind !== 'transfer' && isNewCard(d, cap) ? newCardNote(cap) : null);
/** Every learned card: [{ last4, account_id, name }], for Settings (sorted by last 4). */
export function learnedCards(d) {
  const open = new Map(openAccounts(d).map(a => [a.id, a]));
  return Object.entries(d?.prefs || {}).filter(([k, v]) => k.startsWith('card:') && open.has(v))
    .map(([k, v]) => ({ last4: k.slice(5), account_id: v, name: open.get(v).name }))
    .sort((a, b) => a.last4.localeCompare(b.last4));
}

// Before learned cards, a purchase confirmed from the notification also found its account by name. So
// cards that already worked don't have to be taught again, the first time a budget loads it learns each
// last 4 that exactly one open account's name holds ("Rewards Visa 9135"): from the account names
// (four digits on their own, not a year like 2024) and from the purchases waiting to be logged. Done
// once per budget (the cards:seeded setting), so a card forgotten in Settings stays forgotten; it
// never replaces a card already learned. The shared word match ("Rewards" in the card's name) isn't used.
export const SEEDED_KEY = 'cards:seeded';
/** The card:<last4> settings the first-run pass would add: { last4: account id }; null once done. */
export function cardSeeds(d, caps = []) {
  if (!d?.prefs || d.prefs[SEEDED_KEY] !== undefined) return null;
  const open = openAccounts(d), want = new Set();
  for (const a of open) for (const m of String(a.name || '').matchAll(/(?<!\d)\d{4}(?!\d)/g)) if (!/^(19|20)\d\d$/.test(m[0])) want.add(m[0]);
  for (const c of caps) if (c?.last4 && /^\d{4}$/.test(String(c.last4))) want.add(String(c.last4));
  const out = {};
  for (const l4 of want) {
    if (d.prefs[cardKey(l4)] !== undefined) continue;   // already taught (even to a closed account): left alone
    const hits = open.filter(a => String(a.name || '').includes(l4));
    if (hits.length === 1) out[l4] = hits[0].id;
  }
  return out;
}
const seedTried = new Set();
/** Runs the first-run pass once per budget per page, for people who may change settings, after this
 *  device has the budget's settings (a fresh phone mid-download must not overwrite cards taught elsewhere). */
export async function seedCards(d) {
  const b = budgetId();
  if (!d || seedTried.has(b) || !canChangeAll() || !(isLocal() || syncState?.lastSync)) return;
  const seeds = cardSeeds(d, list);
  if (!seeds) return;
  seedTried.add(b);
  try {
    for (const [l4, id] of Object.entries(seeds)) await setPref(cardKey(l4), id);
    await setPref(SEEDED_KEY, '1');
  } catch {}
}

/** Bank-style merchant text ("MARIO S PIZZA #1234") → a readable payee ("Mario's Pizza"). */
export function cleanMerchant(raw) {
  const s = ruleKey(raw);
  if (!s) return (raw || '').trim();
  return s.replace(/\b(\w+) s\b/g, "$1's")           // "joe s" → "joe's" (apostrophes are stripped by the card network)
    .replace(/\b\w/g, c => c.toUpperCase())
    .replace(/'S\b/g, "'s");
}

/** Best account for a card: the remembered mapping, else an account sharing a word with the card name. */
export function accountForCard(data, cap) {
  const open = data.accounts.filter(a => !a.closed);
  const mapped = cap.last4 && data.prefs?.[cardKey(cap.last4)];
  if (mapped && open.some(a => a.id === mapped)) return mapped;
  const generic = new Set(['debit', 'credit', 'card', 'visa', 'mastercard', 'amex', 'discover', 'the', 'bank']);
  const words = (cap.card || '').toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length > 1 && !generic.has(w));
  const byLast4 = cap.last4 && open.find(a => a.name.includes(cap.last4));
  if (byLast4) return byLast4.id;
  const byWord = words.length && open.find(a => words.some(w => a.name.toLowerCase().split(/[^a-z0-9]+/).includes(w)));
  return byWord ? byWord.id : null;
}

const localDate = ms => { const d = new Date(ms || Date.now()); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };

/** Quick add options for a capture. */
export function captureDraft(data, cap) {
  const ruled = cap.merchant ? applyRules(data.rules, cap.merchant) : { rule: null };
  return {
    capture: cap,
    kind: 'out',
    amount: cap.amount || undefined,
    payee: ruled.rule ? ruled.payee : cap.merchant ? cleanMerchant(cap.merchant) : '',
    account_id: accountForCard(data, cap) || undefined,
    // "Save as <category>" tapped in the notification but not logged (a card not learned yet): Quick add
    // opens with that category picked, so choosing the account and Save is all that's left.
    ...(cap.confirm && data.categories.some(c => c.id === cap.confirm) ? { category_id: cap.confirm } : {}),
    date: localDate(cap.postedAt),
  };
}

// ---- one-tap logging from the notification (bridge v9) ------------------------------
/** Merchant key shared with WalletParser.hintKey: ruleKey without punctuation. */
export const hintKey = s => ruleKey(s).replace(/[^a-z0-9]+/g, ' ').trim();

/** What the phone needs to offer "Save as <category>" while the app is closed. Stays on the phone. */
export function captureHints(data) {
  const name = Object.fromEntries(data.categories.map(c => [c.id, c.name]));
  const rules = data.rules.filter(r => r.match).map(r => ({ m: r.match.toLowerCase(), c: name[r.category_id] ? r.category_id : '', n: name[r.category_id] || '' }));
  const memory = {};
  for (const e of Object.values(payeeMemory(data.txs))) {
    const k = hintKey(e.payee);
    if (k && e.category_id && name[e.category_id]) memory[k] = { c: e.category_id, n: name[e.category_id] };
  }
  const cards = {};   // last 4 → account name, for cards with a learned account (the phone only one-taps those)
  for (const c of learnedCards(data)) cards[c.last4] = c.name;
  return { budget: budgetId(), rules, memory, cards };
}
let hintTimer = 0, lastHints = '';
/** Keeps the shell's hints current; only the budget purchases go to sends them. */
export function sendCaptureHints(data) {
  if (!isNative || BRIDGE_VERSION < 9 || !data || captureBudget() !== budgetId()) return;
  clearTimeout(hintTimer);
  hintTimer = setTimeout(() => {
    const h = captureHints(data), s = JSON.stringify(h);
    if (s !== lastHints) callNative('captures.hints', h).then(() => { lastHints = s; }).catch(() => {});
  }, 1500);
}

/** Account a capture is logged to without asking: the card's learned account; with no card number to
 *  learn, the usual default. A card not learned yet gets null: Quick add asks (see logConfirmed). */
function autoAccount(data, cap) {
  if (cap.last4) return knownCardAccount(data, cap.last4);
  const open = openAccounts(data);
  const def = getDefaultAccount();
  return (open.some(a => a.id === def) ? def : null) || open.find(a => a.type !== 'credit' && a.type !== 'loan')?.id || open[0]?.id || null;
}

const logged = new Set(), asked = new Set();
// Purchases logConfirmed wrote that the `data` it is handed may not hold yet (id → { tx, at }). Shared by
// every pass: finishing one purchase refreshes the capture list, which starts another pass (main.jsx)
// while this one is still waiting, and each "now $…" must count what any pass wrote before it. Where
// `data` has the transaction, `data` is the truth (a tip since). An entry goes when its Undo runs, or
// after RECENT_MS (`data` reloads within moments of a write; passes may hold older and newer `data`).
const recent = new Map(), RECENT_MS = 10000;
/** `data.txs` plus what was just logged and isn't in it yet. */
function withRecent(data) {
  const have = new Set(data.txs.map(t => t.id)), now = Date.now();
  for (const [id, r] of recent) if (now - r.at > RECENT_MS) recent.delete(id);
  const extra = [...recent.values()].filter(r => !have.has(r.tx.id)).map(r => r.tx);
  return extra.length ? data.txs.concat(extra) : data.txs;
}
/** Writes purchases confirmed from the notification ("Save as …"); a toast offers Undo for each.
 *  One on a card Budget hasn't learned isn't logged to a guessed account: it stays waiting (the banner
 *  and Quick add, with the category already picked), and a toast says so, once, with a button to open it. */
export async function logConfirmed(data, list, toast, openTx, openCapture) {
  for (const cap of list) {
    if (!cap.confirm || logged.has(cap.id)) continue;
    const cat = data.categories.find(c => c.id === cap.confirm);
    if (cat && isNewCard(data, cap)) {
      if (!asked.has(cap.id)) {
        asked.add(cap.id);
        toast(`New card ••${cap.last4}: choose its account to log ${fmt(-cap.amount)} at ${captureDraft(data, cap).payee}`, { plain: true, ...(openCapture ? { action: { label: 'Choose', fn: () => openCapture(cap) } } : {}), auto: { id: 'card:' + cap.id, kind: 'card', capId: cap.id, when: cap.postedAt } });
      }
      continue;
    }
    const account_id = autoAccount(data, cap);
    if (!cat || !account_id) continue;   // category gone or no account: stays in the banner to log by hand
    logged.add(cap.id);
    const d = captureDraft(data, cap);
    const saved = await put('transactions', { id: captureTxId(cap), account_id, date: d.date, payee: d.payee, memo: '', category_id: cat.id, amount: -cap.amount, cleared: 0, transfer_id: null, created_at: cap.postedAt || undefined });
    // Available right after this purchase, worked out before anything else is awaited: doneCapture()
    // lets another pass in, and what that one logs comes after this purchase, not before it.
    recent.set(saved.id, { tx: saved, at: Date.now() });
    const v = monthView({ ...data, txs: withRecent(data) }, ym());
    let avail = null; for (const g of v.groups) for (const r of g.rows) if (r.id === cat.id) avail = r.available;
    await doneCapture(cap);
    // Saved from the notification without the tip: the toast offers to add one (and Undo). `auto`: the
    // app did this by itself, so several at once are listed together instead (startup-summary.js); the
    // list shows each category's Available as it is now, not this figure (views/Away.jsx).
    toast(`Logged ${fmt(-cap.amount)} at ${d.payee} · ${cat.name} now ${fmt(avail)}`, { undo: () => { recent.delete(saved.id); return remove('transactions', saved.id); }, ...(openTx ? { action: { label: '+ Tip', fn: () => openTx(saved) } } : {}),
      auto: { id: 'cap:' + cap.id, kind: 'purchase', txId: saved.id, when: cap.postedAt, cents: cap.amount, amount: fmt(-cap.amount), payee: d.payee, category: cat.name, categoryId: cat.id, available: fmt(avail) } });
  }
  if (list.some(c => c.confirm)) refreshCaptures();
}

export const cardLabel = cap => [cap.card, cap.last4 && '••' + cap.last4].filter(Boolean).join(' ') || 'Google Wallet';
/** One-line summary for the banner. */
export const captureSummary = cap => cap.hidden
  ? `Google Wallet · ${new Date(cap.postedAt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} · amount hidden by Android`
  : `$${(cap.amount / 100).toFixed(2)} at ${cap.merchant || 'unknown merchant'} · ${cardLabel(cap)}`;
