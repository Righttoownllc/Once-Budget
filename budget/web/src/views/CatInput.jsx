import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import { useModal } from '../main.jsx';
import { monthView, ym, fmt } from '../budget.js';
import { Icon, catIcon } from '../icons.jsx';

/**
 * The search field takes the focus on opening only where the page is at least this tall (CSS px, keyboard down):
 * room for the keyboard and two rows of tiles above it. Measured in the Android app at the normal text size: the
 * keyboard takes 225 to 315 px, the sheet's top, title and field 128, two tiles under a group's name about 140,
 * and the sheet is 92% of what the keyboard leaves, so (128 + 140) / 0.92 + 260 to 280 = 550 to 570.
 *   page 712 and up (phones held upright, 360 to 430 wide): five to seven tiles above the keyboard (two at the
 *     largest text size); 574 (a 360 x 640 screen): two
 *   page 515 (a 320 x 569 screen): one whole tile
 *   page 345 (a phone held sideways; none is taller than about 450 that way): the title, the field, no tile
 * Below it the sheet opens as it did before the field took the focus: keyboard down, tiles showing, the field
 * one tap away.
 *
 * Large text needs more: the title, the field and the tiles grow with it. Up to 1.3 times the normal size (a
 * root font of 20.8 px) the minimum heights take it up and two tiles still fit (measured: 360 x 640 screen, page
 * 592, 317 with the keyboard up). Beyond that the part above the list grows by about 4.8 px per px of root font
 * and two tiles by about 1.8, so with the 92%: 7 px more page per px. At twice the size that asks for 638: the
 * 360 x 640 screen (592) had one tile above the keyboard and now opens keyboard down; upright pages of 712 and
 * more keep the focus (three to six tiles there).
 */
export const KEYBOARD_ROOM = 560;
const TEXT_FREE = 20.8, TEXT_ROOM = 7;
/** The page height the keyboard needs at a root font size (px; unknown, as outside a browser: the normal 16). */
export const keyboardRoom = rootPx => KEYBOARD_ROOM + Math.max(0, (rootPx > 0 ? rootPx : 16) - TEXT_FREE) * TEXT_ROOM;
function rootFont() {
  try { return parseFloat(getComputedStyle(document.documentElement).fontSize) || 16; } catch { return 16; }
}

// The page's height with the keyboard down: the tallest it has been at its present width. In the Android app the
// keyboard shrinks the page, so the height at the moment of opening will not do: someone who was typing a payee
// and then taps the category still has the keyboard up, and it should stay up. A new width (turned, unfolded)
// starts again.
let seenW = 0, seenH = 0;
function pageHeight() {
  const w = globalThis.innerWidth || 0, h = globalThis.innerHeight || 0;
  if (w !== seenW) { seenW = w; seenH = 0; }
  if (h > seenH) seenH = h;
  return seenH;
}
pageHeight();
if (typeof addEventListener === 'function') addEventListener('resize', pageHeight);
/** Is there room for the keyboard and tiles above it? (Unknown height, as outside a browser: yes.) */
export const roomForKeyboard = () => { const h = pageHeight(); return !h || h >= keyboardRoom(rootFont()); };

/**
 * Category field: shows the chosen category; tapping opens CatPicker, a full-height grid of
 * category tiles grouped like the budget, each with what's left. `income` limits to income
 * categories, `spending` excludes them; omit both for all. `suggest`: category ids shown first.
 */
export function CatInput({ data, value, onChange, placeholder = 'Category…', income, spending, noneLabel = '—', small, suggest, month }) {
  const [open, setOpen] = useState(false);
  const current = data.categories.find(c => c.id === value);
  return (
    <>
      <button type="button" class={'catbtn' + (small ? ' small' : '') + (current ? '' : ' empty')} onClick={() => setOpen(true)}>
        <span>{current && catIcon(data, current) ? catIcon(data, current) + ' ' : ''}{current ? current.name : placeholder}</span><span class="chev" aria-hidden="true">▾</span>
      </button>
      {open && <CatPicker data={data} value={value} income={income} spending={spending} noneLabel={noneLabel} suggest={suggest} month={month}
        onPick={id => { onChange(id); setOpen(false); }} onClose={() => setOpen(false)} />}
    </>
  );
}

/** The tile sheet. Rendered on <body> so it sits above whatever sheet opened it. */
export function CatPicker({ data, value, onPick, onClose, income, spending, noneLabel = '—', suggest = [], month, title }) {
  useModal(onClose);
  // The search field has the focus as soon as the sheet is open, so typing filters at once (on a phone the
  // keyboard comes up: the opening tap allows it). An effect, not autoFocus (see DialogCard), and after
  // useModal's: that one first notes what had the focus, to give it back when the sheet closes. Not on a page
  // too short for the keyboard and tiles together (KEYBOARD_ROOM): there the focus stays where useModal put it.
  const searchRef = useRef(null), sheetRef = useRef(null);
  useEffect(() => { if (roomForKeyboard()) try { searchRef.current?.focus({ preventScroll: true }); } catch {} }, []);
  const [q, setQ] = useState('');
  const gmap = Object.fromEntries(data.groups.map(g => [g.id, g]));
  const v = useMemo(() => monthView(data, month || ym()), [data, month]);
  const left = useMemo(() => Object.fromEntries(v.groups.flatMap(g => g.rows).map(r => [r.id, r.available])), [v]);
  const groups = useMemo(() => [...data.groups]
    .filter(g => (income ? g.is_income : spending ? !g.is_income : true))
    .sort((a, b) => (a.is_income ? 1 : 0) - (b.is_income ? 1 : 0) || a.sort - b.sort || a.name.localeCompare(b.name))
    .map(g => ({ ...g, cats: data.categories.filter(c => c.group_id === g.id && (!c.hidden || c.id === value)).sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name)) }))
    .filter(g => g.cats.length), [data.groups, data.categories, income, spending, value]);
  const ok = id => { const c = data.categories.find(x => x.id === id); return c && groups.some(g => g.id === c.group_id); };
  const sug = [...new Set(suggest.filter(Boolean))].filter(ok).slice(0, 6).map(id => data.categories.find(c => c.id === id));
  const needle = q.trim().toLowerCase();
  const shown = needle ? groups.map(g => ({ ...g, cats: g.cats.filter(c => (c.name + ' ' + g.name).toLowerCase().includes(needle)) })).filter(g => g.cats.length) : groups;

  // The sheet keeps the height it has with every category listed, so the field does not move as the search
  // shortens the list (and a short list still opens as a short sheet). As a height, so .catsheet's max-height
  // still holds it inside the page when the keyboard comes up or the phone is turned; measured again when the
  // page changes size (tiles wrap differently), but only while the whole list is drawn.
  // Measuring lets the sheet grow to its whole list for a moment, which leaves the list nothing to scroll: the
  // browser puts it back at the top. So the list's place is noted first and given back afterwards (all before
  // the next paint; the browser keeps it inside the new range).
  // Measured again only when what is drawn changes, since `data` is new after every write or sync: `drawn` is
  // what the whole list is drawn from (headings, icons, names, and what's left in cents: a longer amount can
  // wrap a name onto another line), in order. Never shown.
  const whole = !needle;
  const tileKey = c => [c.id, catIcon(data, c), c.name, gmap[c.group_id]?.is_income ? null : left[c.id] ?? null];
  const drawn = whole ? JSON.stringify([title || '', noneLabel, sug.map(tileKey), groups.map(g => [g.id, g.name, g.cats.map(tileKey)])]) : '';
  useLayoutEffect(() => {
    const el = sheetRef.current;
    if (!whole || !el || !el.style || typeof el.getBoundingClientRect !== 'function') return;
    const fit = () => {
      const list = typeof el.querySelector === 'function' ? el.querySelector('.catscroll') : null;
      const at = list ? list.scrollTop : 0;
      el.style.height = ''; el.style.maxHeight = 'none';
      const h = Math.ceil(el.getBoundingClientRect().height);
      el.style.maxHeight = '';
      if (h > 0) el.style.height = h + 'px';
      if (at > 0 && list.scrollTop !== at) list.scrollTop = at;
    };
    fit();
    addEventListener('resize', fit);
    return () => removeEventListener('resize', fit);
  }, [whole, drawn]);

  const Tile = ({ c }) => {
    const a = left[c.id], isInc = gmap[c.group_id]?.is_income;
    const tone = isInc || a === undefined ? '' : a < 0 ? ' neg' : a === 0 ? ' zero' : ' pos';
    return (
      <button type="button" class={'ctile' + tone + (c.id === value ? ' on' : '')} onClick={() => onPick(c.id)}>
        <span class="nm"><Icon data={data} c={c} />{c.name}</span>
        {!isInc && a !== undefined && <span class="money amt">{fmt(a)}</span>}
      </button>
    );
  };
  return createPortal(
    <div class="scrim">
      <div class="sheet catsheet" ref={sheetRef} role="dialog" aria-modal="true" aria-label="Choose a category">
        <div class="handle" />
        <div class="row between"><b>{title || (income ? 'Income category' : 'Choose a category')}</b><button class="ghost" onClick={onClose}>Close</button></div>
        <input type="search" class="catsearch" ref={searchRef} placeholder="Search categories" value={q} onInput={e => setQ(e.target.value)} />
        <div class="catscroll">
          {!needle && <div class="ctiles"><button type="button" class={'ctile none' + (!value ? ' on' : '')} onClick={() => onPick(null)}><span class="nm">{noneLabel}</span></button></div>}
          {!needle && sug.length > 0 && <><span class="eyebrow">Suggested</span><div class="ctiles">{sug.map(c => <Tile c={c} />)}</div></>}
          {shown.map(g => <><span class="eyebrow">{g.name}</span><div class="ctiles">{g.cats.map(c => <Tile c={c} />)}</div></>)}
          {needle && !shown.length && <span class="head" style="padding:12px 4px">No category matches "{q}".</span>}
        </div>
      </div>
    </div>,
    document.body,
  );
}
