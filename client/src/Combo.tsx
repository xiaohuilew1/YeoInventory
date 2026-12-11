// A search box with its list under it, used instead of a dropdown on the Ingredients, Suppliers, Menu and Orders pages
// (form fields and list filters). The list opens when the box is focused or typed in and shows the entries that contain
// what was typed (capital letters ignored). The arrow keys move through it, Enter or a click picks an entry and Escape
// closes it. The value is the text in the box, cleaned as it is typed; the form checks that it is one of the list.
// Nothing is chosen for the user: an Add form's box starts empty with its grey placeholder, and the list holds real
// values only. When the box is left, text that names an entry in other capital letters becomes that entry.
// The page's CSS styles .combo / .clist. Inside a popup the list never makes the popup scroll (fitList).
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { typed } from './ui';
import { cleanText, sameName } from '../../shared/schemas';
import { fitList, unfitList } from './fitList';

// an entry of the list; a group puts a small heading over its entries (Weight, Volume, ...); a note is shown in grey
// after the entry and is not part of it ("Draft" with "3": how many there are)
export type ComboOption = { label: string; group?: string; note?: string };

export function Combo({ id, value, options, placeholder, label, none, empty, set, touch, onPick, disabled = false, className, inputClass = 'fld' }: {
  id: string; value: string; options: ComboOption[]; placeholder: string;
  label: string;          // read out for the box
  none: string;           // nothing contains what was typed: "No category found"
  empty: ReactNode;       // there is nothing to choose from yet: "No categories yet" and where to add one
  set: (v: string) => void;
  touch: (v: string) => void; // show the field's error from now on (the box was left, or an entry picked); v: its text then
  onPick?: (v: string) => void; // an entry was picked from the list
  disabled?: boolean;     // greyed out and the list never opens (the placeholder says why: "No batches on hand")
  className?: string;     // more classes on the box (fcombo: a filter in a page's filter bar)
  inputClass?: string;    // the input's own class: fld (a form field, the default) or selp (a filter pill)
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1); // the entry the arrow keys are on (-1: none)
  const q = cleanText(value).toLowerCase();
  const hits = options.filter(o => o.label.toLowerCase().includes(q));
  const optionId = (i: number) => `${id}-o${i}`;
  const shown = open && !disabled;
  const list = useRef<HTMLDivElement>(null);

  // keep the entry the arrow keys are on in view
  useEffect(() => { if (active >= 0) document.getElementById(optionId(active))?.scrollIntoView({ block: 'nearest' }); }, [active]);

  // inside a popup the list fits into it (under or above the box) as it opens and as its entries change; the popup
  // itself never changes size
  useLayoutEffect(() => {
    const el = list.current;
    if (!shown || !el) return;
    const refit = () => { unfitList(el, el); fitList(el, el); };
    addEventListener('resize', refit);
    return () => { removeEventListener('resize', refit); unfitList(el, el); };
  }, [shown]);
  useLayoutEffect(() => { if (shown && list.current) fitList(list.current, list.current); }, [shown, hits.length]);

  function pick(v: string) {
    set(v);
    touch(v);
    setOpen(false);
    setActive(-1);
    onPick?.(v);
  }

  // left: the cleaned text, or the entry it names; the list closes a moment later
  function leave() {
    const v = cleanText(value), entry = options.find(o => sameName(o.label, v))?.label ?? v;
    set(entry);
    touch(entry);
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
    <div className={'combo' + (className ? ' ' + className : '')}>
      <input className={inputClass} id={id} type="text" placeholder={placeholder} autoComplete="off" spellCheck={false} aria-label={label}
        role="combobox" aria-autocomplete="list" aria-expanded={shown} aria-controls={`${id}-list`} disabled={disabled}
        aria-activedescendant={open && hits[active] ? optionId(active) : undefined}
        value={value}
        onFocus={() => setOpen(true)}
        onChange={e => { set(typed(e.target)); setOpen(true); setActive(0); }}
        onBlur={leave}
        onKeyDown={keys} />
      <div className="clist" id={`${id}-list`} role="listbox" aria-label={label} hidden={!shown} ref={list}>
        {!options.length ? <div className="none">{empty}</div>
          : !hits.length ? <div className="none">{none}</div>
          : hits.map((o, i) => [
            o.group && o.group !== hits[i - 1]?.group && <div key={'g' + o.group} className="ghd">{o.group}</div>,
            <button key={o.label} id={optionId(i)} type="button" role="option" aria-selected={i === active} className={i === active ? 'on' : undefined}
              onMouseDown={e => { e.preventDefault(); pick(o.label); }}>{o.label}{o.note && <span className="cnote">{o.note}</span>}</button>,
          ])}
      </div>
    </div>
  );
}
