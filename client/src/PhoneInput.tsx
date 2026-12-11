// A phone field with its country: a searchable country list (type a country name or a calling code)
// next to the number. The two together are saved as one E.164 number, e.g. MY + 012-345 6789 → +60123456789.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { countries, countryOf, searchCountries, type Country } from '../../shared/countries';
import { phoneDigits } from '../../shared/validate';
import { fitList, unfitList } from './fitList';
import './phone.css';

// countries that share a calling code: the one a number is shown under when it is opened again
const PREFERRED: Record<string, string> = { '1': 'US', '7': 'RU', '39': 'IT', '44': 'GB', '47': 'NO', '61': 'AU', '262': 'RE', '590': 'GP', '599': 'CW' };

// split a saved E.164 number back into its country and the number (for editing): +60123456789 → MY, 123456789
export function splitPhone(e164: string) {
  const digits = (e164 ?? '').replace(/^\+/, '');
  const dial = countries.map(c => c[2]).filter(d => digits.startsWith(d)).sort((a, b) => b.length - a.length)[0];
  if (!dial) return { iso: 'MY', national: e164 ?? '' };
  const iso = PREFERRED[dial] ?? countries.find(c => c[2] === dial)![1];
  return { iso, national: digits.slice(dial.length) };
}

type Props = {
  id: string;                        // the number box's id (the country list's ids start with it)
  iso: string;                       // the chosen country, e.g. MY
  phone: string;                     // the number as typed
  onIso: (iso: string) => void;
  onPhone: (phone: string) => void;
  onBlur?: () => void;               // the number box was left
  placeholder?: string;
};

export default function PhoneInput({ id, iso, phone, onIso, onPhone, onBlur, placeholder }: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);   // the highlighted country in the list
  const [up, setUp] = useState(false);       // open above the field when there is no room below
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const found = searchCountries(query);
  const current = countryOf(iso);

  // the number box leaves room for the country button, however wide its calling code is
  useLayoutEffect(() => {
    if (input.current && button.current) input.current.style.paddingLeft = button.current.offsetWidth + 14 + 'px';
  }, [iso]);

  // clicking anywhere else closes the list
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open]);

  // open the list above the field when it would run past the bottom of the window. Inside a popup (Add / Edit
  // supplier) the list is fitted into the popup instead, so the popup never scrolls because of it (fitList).
  useLayoutEffect(() => {
    const el = pop.current, ul = list.current;
    if (!open || !el || !ul) return;
    setUp(false);
    if (fitList(el, ul)) {
      const refit = () => { unfitList(el, ul); fitList(el, ul); };
      addEventListener('resize', refit);
      return () => { removeEventListener('resize', refit); unfitList(el, ul); };
    }
    requestAnimationFrame(() => {
      const r = pop.current?.getBoundingClientRect();
      if (r && r.bottom > innerHeight - 8) setUp(true);
    });
  }, [open]);

  // keep the highlighted country in view inside the list (without scrolling the page)
  useEffect(() => {
    const ul = list.current, li = ul?.children[active] as HTMLElement | undefined;
    if (!ul || !li) return;
    if (li.offsetTop < ul.scrollTop) ul.scrollTop = li.offsetTop;
    else if (li.offsetTop + li.offsetHeight > ul.scrollTop + ul.clientHeight) ul.scrollTop = li.offsetTop + li.offsetHeight - ul.clientHeight;
  }, [active, open, query]);

  // open the list with the chosen country highlighted and the search box ready for typing
  function show() {
    setQuery('');
    setActive(Math.max(0, countries.findIndex(c => c[1] === iso)));
    setOpen(true);
    setTimeout(() => document.getElementById(id + 'Search')?.focus(), 0);
  }

  // the number as it is typed or pasted, without spaces and dashes (012-345 6789 → 0123456789); the cursor stays put
  function type(el: HTMLInputElement) {
    const raw = el.value, v = phoneDigits(raw);
    if (v !== raw) {
      const at = phoneDigits(raw.slice(0, el.selectionStart ?? raw.length)).length;
      requestAnimationFrame(() => { if (document.activeElement === el) el.setSelectionRange(at, at); });
    }
    onPhone(v);
  }

  // pick a country, then carry on typing the number
  function pick(c: Country) {
    onIso(c[1]);
    setOpen(false);
    input.current?.focus();
  }

  // arrow keys move through the list, Enter picks, Escape closes
  function keys(e: React.KeyboardEvent) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setActive(a => Math.max(0, Math.min(found.length - 1, a + (e.key === 'ArrowDown' ? 1 : -1))));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (found[active]) pick(found[active]);
    } else if (e.key === 'Escape') {
      e.stopPropagation();
      setOpen(false);
      button.current?.focus();
    }
  }

  return (
    <div className="fwrap hascc" ref={box}>
      <button type="button" ref={button} id={id + 'Country'} className="ccbtn" aria-haspopup="listbox" aria-expanded={open}
        aria-label={`Country: ${current?.[0] ?? 'choose'}`} onClick={() => (open ? setOpen(false) : show())}>
        <span className="iso">{current?.[1] ?? '··'}</span><span className="num">{current ? '+' + current[2] : ''}</span>
        <svg width="10" height="10" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6l4 4 4-4" style={{ fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' }} /></svg>
      </button>
      <input ref={input} className="fld" id={id} type="tel" autoComplete="tel-national" value={phone}
        placeholder={placeholder ?? (iso === 'MY' ? 'e.g. 012-3456789' : 'Phone number')}
        onChange={e => type(e.target)} onBlur={onBlur} />
      <div className={'ccpop' + (up ? ' up' : '')} ref={pop} hidden={!open}>
        <input id={id + 'Search'} className="ccsearch" type="text" placeholder="Search country" aria-label="Search country"
          aria-controls={id + 'List'} autoComplete="off" value={query}
          onChange={e => { setQuery(e.target.value); setActive(0); }} onKeyDown={keys} />
        <ul className="cclist" id={id + 'List'} role="listbox" aria-label="Countries" ref={list}>
          {found.map((c, i) => (
            <li key={c[1]} role="option" aria-selected={c[1] === iso} data-on={i === active ? '1' : undefined}
              onMouseEnter={() => setActive(i)} onMouseDown={e => e.preventDefault()} onClick={() => pick(c)}>
              <span className="cn">{c[0]}</span><span className="cd num">+{c[2]}</span>
            </li>
          ))}
        </ul>
        <div className="ccempty" hidden={found.length > 0}>No country matches “{query.trim()}”</div>
      </div>
    </div>
  );
}
