// A search box with its list under it, used for Unit of measure, Category, Supplier and Storage location instead of a
// dropdown. The list opens when the box is focused or typed in and shows the entries that contain what was typed
// (capital letters ignored). The arrow keys move through it, Enter or a click picks an entry and Escape closes it.
// The value is the text in the box, cleaned as it is typed; the form checks that it is one of the list. When the box
// is left, text that names an entry in other capital letters becomes that entry. The page's CSS styles .combo / .clist.
import { useEffect, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { typed } from './ui';
import { cleanText, sameName } from '../../shared/schemas';

// an entry of the list; a group puts a small heading over its entries (Weight, Volume, ...)
export type ComboOption = { label: string; group?: string };

export function Combo({ id, value, options, placeholder, label, none, empty, set, touch }: {
  id: string; value: string; options: ComboOption[]; placeholder: string;
  label: string;          // read out for the box
  none: string;           // nothing contains what was typed: "No category found"
  empty: ReactNode;       // there is nothing to choose from yet: "No categories yet" and where to add one
  set: (v: string) => void;
  touch: () => void;      // show the field's error from now on (the box was left, or an entry picked)
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1); // the entry the arrow keys are on (-1: none)
  const q = cleanText(value).toLowerCase();
  const hits = options.filter(o => o.label.toLowerCase().includes(q));
  const optionId = (i: number) => `${id}-o${i}`;

  // keep the entry the arrow keys are on in view
  useEffect(() => { if (active >= 0) document.getElementById(optionId(active))?.scrollIntoView({ block: 'nearest' }); }, [active]);

  function pick(v: string) {
    set(v);
    touch();
    setOpen(false);
    setActive(-1);
  }

  // left: the cleaned text, or the entry it names; the list closes a moment later
  function leave() {
    const v = cleanText(value);
    set(options.find(o => sameName(o.label, v))?.label ?? v);
    touch();
    setActive(-1);
    setTimeout(() => setOpen(false), 120);
  }

  function keys(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const down = e.key === 'ArrowDown', n = hits.length;
      setOpen(true);
      if (n) setActive(a => (down ? (a + 1) % n : ((a <= 0 ? n : a) - 1)));
    } else if (e.key === 'Enter' && open && hits[active]) {
      e.preventDefault();
      pick(hits[active].label);
    } else if (e.key === 'Escape' && open) {
      // only the list closes, not the popup
      e.stopPropagation();
      setOpen(false);
      setActive(-1);
    }
  }

  return (
    <div className="combo">
      <input className="fld" id={id} type="text" placeholder={placeholder} autoComplete="off" spellCheck={false} aria-label={label}
        role="combobox" aria-autocomplete="list" aria-expanded={open} aria-controls={`${id}-list`}
        aria-activedescendant={open && hits[active] ? optionId(active) : undefined}
        value={value}
        onFocus={() => setOpen(true)}
        onChange={e => { set(typed(e.target)); setOpen(true); setActive(0); }}
        onBlur={leave}
        onKeyDown={keys} />
      <div className="clist" id={`${id}-list`} role="listbox" aria-label={label} hidden={!open}>
        {!options.length ? <div className="none">{empty}</div>
          : !hits.length ? <div className="none">{none}</div>
          : hits.map((o, i) => [
            o.group && o.group !== hits[i - 1]?.group && <div key={'g' + o.group} className="ghd">{o.group}</div>,
            <button key={o.label} id={optionId(i)} type="button" role="option" aria-selected={i === active} className={i === active ? 'on' : undefined}
              onMouseDown={e => { e.preventDefault(); pick(o.label); }}>{o.label}</button>,
          ])}
      </div>
    </div>
  );
}
