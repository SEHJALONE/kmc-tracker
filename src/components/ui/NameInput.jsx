import { useId, useMemo, useRef, useState } from 'react';
import { useStaff, normName, nameScore } from '../../data/staff';
import './nameInput.css';

// A box for a person's name with suggestions from the staff list, shown as a
// list under the box. Browsers' own <datalist> shows nothing in many phone
// in-app browsers (a link opened from WhatsApp, for one), so this draws its
// own. Arrow keys move, Enter or a tap picks, Escape closes.
//
// multi: several names separated by commas; suggestions are for the last one.
// Every other prop goes to the <input> (style, className, placeholder...).

const MAX = 6;

// Listed names that fit what is typed: whole-name start first, then a word
// start, then a close spelling (also through the person's other spellings).
export function staffMatches(typed, staff, max = MAX) {
  const q = normName(typed);
  if (!q) return [];
  const words = q.split(' ');
  const scored = [];
  for (const p of staff) {
    const spellings = [p.name, ...(p.aliases || [])].map(normName);
    let rank = 0;
    if (spellings.some(s => s.startsWith(q))) rank = 3;
    else if (spellings.some(s => { const sw = s.split(' '); return words.every(w => sw.some(x => x.startsWith(w))); })) rank = 2;
    else if (q.length >= 3 && Math.max(...[p.name, ...(p.aliases || [])].map(n => nameScore(typed, n))) >= 0.6) rank = 1;
    if (rank) scored.push({ name: p.name, rank });
  }
  return scored.sort((a, b) => b.rank - a.rank || a.name.localeCompare(b.name)).slice(0, max).map(x => x.name);
}

export default function NameInput({ value = '', onChange, onPick = null, multi = false, onKeyDown, onFocus, onBlur, wrapStyle, ...rest }) {
  const { staff } = useStaff();
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(-1);
  const listId = useId();
  const box = useRef(null);

  const parts = String(value ?? '').split(',');
  const current = multi ? parts[parts.length - 1] : String(value ?? '');
  const already = useMemo(() => new Set(multi ? parts.slice(0, -1).map(normName) : []), [value, multi]);   // eslint-disable-line react-hooks/exhaustive-deps
  const matches = useMemo(() => staffMatches(current, staff).filter(n => !already.has(normName(n)) && normName(n) !== normName(current)), [current, staff, already]);
  const show = open && matches.length > 0;

  const pick = name => {
    const next = multi ? [...parts.slice(0, -1).map(s => s.trim()).filter(Boolean), name].join(', ') + ', ' : name;
    onChange?.(multi ? next : name);
    onPick?.(name);
    setHi(-1);
    setOpen(multi);
    if (multi) box.current?.focus();
  };

  return (
    <span className="kmc-name-input" style={wrapStyle}>
      <input {...rest} ref={box} value={value ?? ''} autoComplete="off" role="combobox" aria-autocomplete="list"
        aria-expanded={show} aria-controls={listId} aria-activedescendant={show && hi > -1 ? `${listId}-${hi}` : undefined}
        onChange={e => { onChange?.(e.target.value); setOpen(true); setHi(-1); }}
        onFocus={e => { setOpen(true); onFocus?.(e); }}
        onBlur={e => { setOpen(false); onBlur?.(e); }}
        onKeyDown={e => {
          if (show && e.key === 'ArrowDown') { e.preventDefault(); setHi(h => (h + 1) % matches.length); return; }
          if (show && e.key === 'ArrowUp') { e.preventDefault(); setHi(h => (h <= 0 ? matches.length - 1 : h - 1)); return; }
          if (show && e.key === 'Escape') { setOpen(false); return; }
          if (show && e.key === 'Enter' && hi > -1) { e.preventDefault(); pick(matches[hi]); return; }
          onKeyDown?.(e);
        }} />
      {show && (
        <ul className="kmc-name-list" id={listId} role="listbox">
          {matches.map((n, i) => (
            <li key={n} id={`${listId}-${i}`} role="option" aria-selected={i === hi} className={i === hi ? 'on' : ''}
              onMouseDown={e => { e.preventDefault(); pick(n); }} onMouseEnter={() => setHi(i)}>{n}</li>
          ))}
        </ul>
      )}
    </span>
  );
}
