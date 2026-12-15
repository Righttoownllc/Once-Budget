// QA helper (not a test): puts borrows and holds on a budget from qa-modelgen.mjs, for the Take back release gate in a
// month that borrowed from a later one (qa-tb-borrow.test.mjs). A borrow is a negative `__borrow__` row in the month
// after the one it covers; monthView counts it only as far as that month needs it to reach $0.00. Kinds: none; a hold
// for next month (`__hold__`); this month borrowed from next month; next month borrowed from the one after; both; each
// borrow exact, short of the need, or stale (more than the need); with and without the borrow log. Fictional data only.
import { rng, addAsg, setAsg, CATS } from './qa-modelgen.mjs';

export const BORROW = '__borrow__', HOLD = '__hold__';
export const KINDS = ['none', 'hold', 'next', 'after', 'both', 'next+hold'];

/** withBorrows({ d, info }, B): { d, info } with info.kind, info.fit ({ [month]: 'exact' | 'short' | 'stale' }). */
export function withBorrows({ d, info }, B) {
  const M = B.ym(), N = B.addMonths(M, 1), N2 = B.addMonths(M, 2);
  const r = rng(info.seed * 7919 + 13), int = (a, b) => a + Math.floor(r() * (b - a + 1)), pick = a => a[int(0, a.length - 1)], chance = p => r() < p;
  const money = (a, b) => (chance(0.5) ? int(a, b) * 100 : int(a * 100, b * 100));
  const kind = pick(['none', 'hold', 'next', 'next', 'next', 'after', 'both', 'both', 'next+hold']);
  const raw = (x, m) => B.monthView(x, m).rta_raw;
  const fit = {};
  // `m` ends up needing money (Ready to assign before borrows below $0.00) through money assigned in `later`, and a
  // borrow row is recorded in m + 1.
  const borrow = (m, later) => {
    const need = money(1, 400), now = raw(d, m);
    // A month short already (overspent Ready to assign) keeps the need it has.
    if (now > -need) d = addAsg(d, pick(CATS), later, now + need);
    const short = -raw(d, m);
    if (!(short > 0)) return;
    const k = r(), rec = k < 0.6 ? short : k < 0.75 ? Math.max(1, short - int(1, short)) : short + money(1, 200);
    fit[m] = rec === short ? 'exact' : rec < short ? 'short' : 'stale';
    d = setAsg(d, BORROW, B.addMonths(m, 1), -rec);
    if (chance(0.5)) d = { ...d, prefs: { ...d.prefs, ['borrow:' + m]: JSON.stringify([{ cat: pick(CATS), amount: Math.min(rec, short), date: m + '-10' }]) } };
  };
  // A hold is made while there is money to hold, so before any borrow.
  if (kind === 'hold' || kind === 'next+hold') { const a = raw(d, M); if (a > 0) d = setAsg(d, HOLD, N, int(1, a)); }
  if (kind === 'after' || kind === 'both') borrow(N, N2);
  if (kind === 'next' || kind === 'both' || kind === 'next+hold') borrow(M, N);
  return { d, info: { ...info, kind, fit } };
}
