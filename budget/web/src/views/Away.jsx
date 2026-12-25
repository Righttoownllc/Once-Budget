import { useMemo, useRef, useState } from 'preact/hooks';
import { useModal, useSheetFocus, confirmUndo } from '../main.jsx';
import { moneyText } from '../money.jsx';
import { monthView, ym, fmt } from '../budget.js';

export const AWAY_TITLE = 'While you were away';
// The order the groups are listed in; inside a group the rows come newest first (startup-summary.js).
const GROUPS = [
  ['purchase', 'Logged from tap to pay'],
  ['card', 'New cards'],
  ['scheduled', 'Scheduled'],
  ['roll', 'Card overspending'],
  ['win', 'Milestones and badges'],
];
const KINDS = new Set(GROUPS.map(g => g[0]));

/**
 * What the app did by itself since it was last looked at (startup-summary.js collects the items), in
 * the What's new sheet's style. Each row does what its toast would have done: Undo (asks first, then
 * runs the toast's own undo) and the toast's action ("+ Tip", "Choose") stay until the sheet closes.
 * A purchase row is read from the budget as it is now (a tip added from the row shows at once, a
 * deleted one says Undone), and no row carries a "now" figure: under the purchases there is one line
 * per category with its Available as it is at this moment.
 *   items      [{ key, kind, msg, opts: { undo?, action? }, cents?, amount?, payee?, category?, categoryId?, lines?, txId?, capId? }]
 *   data       the budget as loaded now (main.jsx)
 *   covered    a sheet opened from a row is on top: this one is inert until it closes
 *   capWaiting(id)  is the caught purchase still waiting to be logged?
 *   onGo(hash) close, then go to a screen
 *   notice     a toast raised while this is open, drawn above OK instead of floating over the rows
 */
export function Away({ items, data, onClose, covered, capWaiting, onGo, notice }) {
  useModal(onClose);
  const ref = useRef(null);
  useSheetFocus(ref);
  const [marks, setMarks] = useState({});   // row key → "Undone" | "Logged"
  const [busy, setBusy] = useState(false);
  const mark = (it, word) => setMarks(m => ({ ...m, [it.key]: word }));
  // A row added while this is open can be ahead of `data` for a moment: a purchase counts as deleted
  // only once it has been seen in the budget.
  const had = useRef(new Set());
  const txs = useMemo(() => new Map((data?.txs || []).map(t => [t.id, t])), [data?.txs]);
  const txOf = it => (it.txId ? txs.get(it.txId) : null) || null;
  for (const it of items) if (txOf(it)) had.current.add(it.txId);
  const goneTx = it => it.kind === 'purchase' && !!it.txId && had.current.has(it.txId) && !txOf(it);
  const catName = id => data?.categories?.find(c => c.id === id)?.name;
  // What a purchase row says: the transaction as it is now, else what was logged.
  const seen = it => {
    const tx = txOf(it);
    return {
      cents: tx ? Math.abs(tx.amount) : it.cents ?? null,   // drawn without the minus sign; `plain` when an item has no cents
      plain: String(it.amount || '').replace(/^[-−]/, ''),
      payee: tx?.payee || it.payee,
      categoryId: tx ? tx.category_id : it.categoryId,
      category: (tx && catName(tx.category_id)) || it.category,
    };
  };
  // What the Undo question quotes (ask() draws it through moneyText()).
  const label = it => { if (it.kind !== 'purchase') return it.msg; const s = seen(it); return `Logged ${s.cents != null ? fmt(s.cents) : s.plain} at ${s.payee} · ${s.category}`; };
  // Available now, for each category a listed purchase is (or was) in: this month, from the live data.
  const nowLines = useMemo(() => {
    const ids = [];
    for (const it of items) if (it.kind === 'purchase') for (const id of [seen(it).categoryId, it.categoryId]) if (id && !ids.includes(id)) ids.push(id);
    if (!ids.length || !data) return [];
    const avail = new Map();
    for (const g of monthView(data, ym()).groups) for (const r of g.rows) avail.set(r.id, r.available);
    return ids.filter(id => avail.has(id) && catName(id)).map(id => ({ id, name: catName(id), available: avail.get(id) }));
  }, [items, data]);
  const undo = async it => {
    if (busy) return;
    setBusy(true);
    try {
      if (!(await confirmUndo(label(it)))) return;
      await it.opts.undo();
      mark(it, 'Undone');
    } finally { setBusy(false); }
  };
  const act = async it => {
    if (busy) return;
    if (goneTx(it)) return mark(it, 'Undone');
    if (it.kind === 'card' && it.capId && capWaiting && !capWaiting(it.capId)) return mark(it, 'Logged');
    await it.opts.action.fn();
  };
  const row = it => {
    const done = marks[it.key] || (goneTx(it) ? 'Undone' : null);
    const s = it.kind === 'purchase' ? seen(it) : null;
    return (
      <li key={it.key} class={done ? 'gone' : undefined}>
        <span class="col awaytxt">
          {s ? <span><b class="money">{s.cents != null ? fmt(s.cents) : s.plain}</b> at {s.payee} · {s.category}</span>
            : (it.lines || [it.msg]).map(l => <span>{moneyText(l)}</span>)}
        </span>
        <span class="awayacts">
          {done ? <span class="head awaydone">{done}</span> : <>
            {it.opts?.undo && <button type="button" disabled={busy} aria-label={it.payee ? `Undo: ${it.payee}` : undefined} onClick={() => undo(it)}>Undo</button>}
            {it.opts?.action && <button type="button" disabled={busy} aria-label={it.payee ? `${it.opts.action.label}: ${it.payee}` : undefined} onClick={() => act(it)}>{it.opts.action.label}</button>}
            {it.kind === 'scheduled' && onGo && <button type="button" class="link" onClick={() => onGo('#/history')}>See them in History</button>}
          </>}
        </span>
      </li>
    );
  };
  return (
    <div class="scrim" inert={covered ? true : undefined}>
      <div class="sheet fitbody away" role="dialog" aria-modal="true" aria-labelledby="away-title" ref={ref} tabIndex={-1}
        onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
        <div class="handle" />
        <b id="away-title" role="heading" aria-level="2">{AWAY_TITLE}</b>
        <div class="grow">
          {GROUPS.map(([kind, title]) => {
            const rows = items.filter(it => (KINDS.has(it.kind) ? it.kind : 'win') === kind);
            return rows.length ? (
              <div class="col" key={kind}>
                <span class="eyebrow" id={'away-' + kind}>{title}</span>
                <ul class="awaylist" aria-labelledby={'away-' + kind}>{rows.map(row)}</ul>
                {kind === 'purchase' && nowLines.length > 0 && (
                  <div class="awaynow" role="status">
                    {nowLines.map(l => <span key={l.id}>{l.name} now <b class={'money' + (l.available < 0 ? ' neg' : '')}>{fmt(l.available)}</b></span>)}
                  </div>
                )}
              </div>
            ) : null;
          })}
        </div>
        {notice}
        <button class="primary" onClick={onClose}>OK</button>
      </div>
    </div>
  );
}
