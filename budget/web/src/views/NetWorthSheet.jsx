import { useState } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import { useModal } from '../main.jsx';
import { balances, fmt } from '../budget.js';
import { put } from '../store.js';
import { loanIcon, inNetWorth, hiddenFromNetWorth } from '../features.js';

// The net-worth setting's sheet lives here (not in Accounts.jsx) so Reports and the recaps can open
// it without pulling in the whole Accounts screen. Accounts.jsx re-exports it.
export const ACCOUNT_TYPES = { checking: 'Checking', savings: 'Savings', cash: 'Cash', credit: 'Credit card', loan: 'Loan' };

/** Choose which accounts count in net worth (household_prefs networth:<id>). `accts` carry balances. */
export function NetWorthSheet({ data, accts, onClose }) {
  useModal(onClose);
  const toggle = async (a, on) => put('household_prefs', { id: 'networth:' + a.id, value: on ? '1' : '0' });
  return createPortal((
    <div class="scrim" onClick={e => e.target === e.currentTarget && onClose()}>
      <div class="sheet" role="dialog" aria-modal="true" aria-label="Accounts in net worth">
        <div class="handle" />
        <div class="row between"><b>What counts in net worth</b><button class="ghost" onClick={onClose}>Done</button></div>
        <span class="head">Untick an account to leave it out of net worth here and in Reports. It still counts in your budget as before.</span>
        <div class="col" style="gap:4px">
          {accts.map(a => (
            <label class="toggle nwrow"><input type="checkbox" checked={inNetWorth(data, a.id)} onChange={e => toggle(a, e.target.checked)} />
              <span style="flex:1">{a.type === 'loan' ? loanIcon(data, a) + ' ' : ''}{a.name} <span class="head">{ACCOUNT_TYPES[a.type]}</span></span><b class="money">{fmt(a.balance)}</b></label>
          ))}
        </div>
      </div>
    </div>
  ), document.body);
}

/**
 * "N accounts hidden from net worth · Change", shown only when an open account is left out of net
 * worth, so a report never drops accounts silently. `including` (the Reports switch) says they're
 * counted for now instead. The text prints with a recap; the Change button doesn't. `sheetData`
 * (default `data`) is what the Change sheet lists, for Reports, whose `data` leaves some accounts out.
 */
export function HiddenNetWorthNote({ data, sheetData = data, including = false }) {
  const [open, setOpen] = useState(false);
  const n = hiddenFromNetWorth(data).length;
  const sheet = open && <NetWorthSheet data={data} accts={balances(sheetData.accounts, sheetData.txs).filter(a => !a.closed)} onClose={() => setOpen(false)} />;
  // Ticking the last hidden account back in hides the note, but the open sheet stays until Done/back.
  if (!n) return sheet || null;
  const s = n === 1 ? '' : 's';
  return (
    <p class="head nwnote">
      <span>{including ? `Including ${n} hidden account${s}` : `${n} account${s} hidden from net worth`}</span>
      <span class="no-print" aria-hidden="true"> · </span>
      <button type="button" class="link no-print" onClick={() => setOpen(true)} aria-label="Change which accounts count in net worth">Change</button>
      {sheet}
    </p>
  );
}
