// One date picker for every date box (added, not in the mocks: the browser's own box looked different on every
// page). The box shows and takes dd/mm/yyyy: while typing only digits are kept and the slashes are put in (see mask),
// and a calendar opens under it: the month with its weekdays, today ringed,
// the chosen day dark and the days that can't be chosen greyed. The title switches to a month list and a year list.
// Down enters the calendar, the arrow keys move in it, Enter picks and Escape closes; "Today" and "Clear" sit at the
// bottom where they are allowed. The value stays yyyy-mm-dd, so nothing changes for the server.
// The calendar opens when the box is clicked, reached with the Tab key or typed in. It closes once a whole date is
// typed (and on Enter, Escape, a pick, or leaving the box), so it never stays over the message under the box or over
// the fields and buttons below it. For the same reason it stays closed when a form puts the focus back in the box
// (the first wrong field after a failed save), and a press on a greyed day or arrow leaves it as it is.
//   · min / max (yyyy-mm-dd): the days that can be chosen
//   · clearable: the date is optional, so "Clear" empties it
//   · ownError: the box has no error line of its own (a filter): the picker shows one under the box for a date that
//     isn't real or can't be chosen, and passes on good dates only. Without it, what is typed is passed on (as
//     yyyy-mm-dd when it is a real date) and the page's own check shows its message under the field, as before.
//   · years: an empty box opens on the year list (a date of birth), not month by month
//   · onBlur: the box was left. It is given the value the box now holds, because the page's own state is still the
//     one from before when what was typed is passed on only as the box is left (a date typed in part)
// The calendar is drawn over the page (a portal), so a popup's scrolling can't cut it off.
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { isRealDate, today } from '../../shared/schemas';
import { fmtDate } from './ui';
import './datepicker.css';

type View = 'days' | 'months' | 'years';
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const pad = (n: number) => String(n).padStart(2, '0');
// yyyy-mm-dd from a year, a month (0 to 11, may run over into the next year) and a day
const iso = (y: number, m: number, d: number) => { const t = new Date(y, m, d); return `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`; };
const parts = (v: string) => [Number(v.slice(0, 4)), Number(v.slice(5, 7)) - 1, Number(v.slice(8, 10))];
const lastDay = (y: number, m: number) => new Date(y, m + 1, 0).getDate();
const addDays = (v: string, n: number) => { const [y, m, d] = parts(v); return iso(y, m, d + n); };
// a month later or earlier, on the same day where the month has it (31 Jan + 1 month = 28 Feb)
const addMonths = (v: string, n: number) => { const [y, m, d] = parts(v); return iso(y, m + n, Math.min(d, lastDay(y, m + n))); };
// a yyyy-mm-dd date as the box shows it (anything else as it is)
const shown = (v: string) => (isRealDate(v) ? `${v.slice(8)}/${v.slice(5, 7)}/${v.slice(0, 4)}` : v);
// the day after today: the first a batch can expire on (Batch.Expiry_Date is later than the day it is received)
export const tomorrow = () => addDays(today(), 1);

// true while a Tab key press is moving the focus: a box reached with Tab opens its calendar, a box the page itself puts
// the focus in does not (the focus moves before the timer runs)
let tabbing = false;
if (typeof window !== 'undefined') {
  window.addEventListener('keydown', e => {
    if (e.key !== 'Tab') return;
    tabbing = true;
    setTimeout(() => { tabbing = false; }, 0);
  }, true);
}

// the box's text from what was typed or pasted: digits only (at most 8) with the slashes put in, dd/mm/yyyy.
//   "1" → "1" · "11" → "11/" · "1112" → "11/12/" · "11122026" → "11/12/2026" · "1/2/2027" → "01/02/2027"
// A typed / - . or space ends a one-digit day or month ("1/" → "01/"). The day is 01 to 31: a first digit of 4 to 9
// is "04/" to "09/", and a second digit that makes 00 or more than 31 is ignored. The month is 01 to 12 the same way
// (a first digit of 2 to 9 is "02/" to "09/"). The year takes 4 digits. Whether the whole date is real (31/02) and
// allowed (min / max) is checked as before, once it is complete.
function mask(typed: string) {
  let day = '', month = '', year = '', at = 0;      // at: 0 the day, 1 the month, 2 the year is being typed
  for (const ch of typed) {
    if (ch >= '0' && ch <= '9') {
      if (at === 0) {
        if (!day) { day = ch; if (ch >= '4') { day = '0' + ch; at = 1; } }
        else if (Number(day + ch) >= 1 && Number(day + ch) <= 31) { day += ch; at = 1; }
      } else if (at === 1) {
        if (!month) { month = ch; if (ch >= '2') { month = '0' + ch; at = 2; } }
        else if (Number(month + ch) >= 1 && Number(month + ch) <= 12) { month += ch; at = 2; }
      } else if (year.length < 4) year += ch;
    } else if ('/-. '.includes(ch)) {
      if (at === 0 && day.length === 1 && day !== '0') { day = '0' + day; at = 1; }
      else if (at === 1 && month.length === 1 && month !== '0') { month = '0' + month; at = 2; }
    }
  }
  return day + (at >= 1 ? '/' + month : '') + (at >= 2 ? '/' + year : '');
}

// what was typed: dd/mm/yyyy (or d/m/yyyy, with / - . or a space between) or ddmmyyyy. complete: it has the shape of a
// whole date, so it is passed on without waiting for the box to be left; date: it as yyyy-mm-dd when it is a real date
function read(text: string) {
  const t = text.trim();
  const m = /^(\d{1,2})[/.\- ](\d{1,2})[/.\- ](\d{4})$/.exec(t) ?? /^(\d{2})(\d{2})(\d{4})$/.exec(t);
  if (!m) return { complete: false, date: '' };
  const v = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return { complete: true, date: isRealDate(v) ? v : '' };
}

export function DatePicker({ id, value, onChange, onBlur, min, max, clearable = false, ownError = false, years = false, block = false, className, style, label }: {
  id?: string; value: string; onChange: (v: string) => void; onBlur?: (value: string) => void;
  min?: string; max?: string; clearable?: boolean; ownError?: boolean; years?: boolean;
  block?: boolean;        // ownError: the box fills its cell (the error line sits under it either way)
  className?: string; style?: CSSProperties;
  label?: string;         // read out for the box when it has no <label>
}) {
  const uid = useId();
  const box = useRef<HTMLInputElement>(null);
  const sent = useRef(value);                       // the value this box last passed on
  const [text, setText] = useState(shown(value));
  const [bad, setBad] = useState('');               // ownError: what is wrong with the date typed
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<View>('days');
  const [page, setPage] = useState(today());        // a day of the month (year, years) the calendar shows
  const [cur, setCur] = useState<string | null>(null); // the day the arrow keys are on (null: they move in the text)
  const [at, setAt] = useState<CSSProperties>({});
  const now = today();
  const allowed = (v: string) => (!min || v >= min) && (!max || v <= max);
  const clamp = (v: string) => (min && v < min ? min : max && v > max ? max : v);
  const todayOk = allowed(now);

  // a new value from the page (picked elsewhere, cleaned, reset): show it
  useEffect(() => {
    if (value === sent.current) return;
    sent.current = value;
    setText(shown(value));
    setBad('');
  }, [value]);

  // under the box, or over it when there is no room below; kept in place while the page scrolls
  useLayoutEffect(() => {
    if (!open) return;
    function place() {
      const r = box.current?.getBoundingClientRect();
      if (!r) return;
      const left = Math.max(8, Math.min(r.left, innerWidth - Math.min(288, innerWidth - 16) - 8));
      setAt(innerHeight - r.bottom < 352 && r.top > innerHeight - r.bottom ? { left, bottom: innerHeight - r.top + 6 } : { left, top: r.bottom + 6 });
    }
    place();
    addEventListener('scroll', place, true);
    addEventListener('resize', place);
    return () => { removeEventListener('scroll', place, true); removeEventListener('resize', place); };
  }, [open]);

  function send(v: string) {
    sent.current = v;
    onChange(v);
  }

  // pass on what was typed (see ownError above); returns the value the box holds afterwards
  function commit(t: string) {
    const v = t.trim(), { date } = read(v);
    if (ownError) {
      const error = !v ? (clearable ? '' : 'Choose a date')
        : !date ? 'Enter a real date as dd/mm/yyyy'
        : min && date < min ? `The date can’t be before ${fmtDate(min)}`
        : max && date > max ? (max === now ? 'The date can’t be after today' : `The date can’t be after ${fmtDate(max)}`) : '';
      setBad(error);
      if (error) return value;
    }
    if (date) {
      setText(shown(date));
      setPage(date);
    }
    send(date || v);
    return date || v;
  }

  function show() {
    setPage(isRealDate(value) ? value : clamp(now));
    setView(years && !isRealDate(value) ? 'years' : 'days');
    setCur(null);
    setOpen(true);
  }
  function hide() {
    setOpen(false);
    setCur(null);
  }

  function pick(v: string) {
    setText(shown(v));
    setBad('');
    send(v);
    setPage(v);
    hide();
  }
  function clear() {
    setText('');
    setBad('');
    send('');
    hide();
  }

  // a year → its months, a month → its days, a day → chosen
  function choose(v: string) {
    if (view === 'years') return (setView('months'), setPage(v));
    if (view === 'months') return (setView('days'), setPage(v));
    if (allowed(v)) pick(v);
  }

  function type(typed: string) {
    // Backspace (or Delete) over a slash takes the digit before it too, or the slash would come straight back
    let raw = typed;
    if (raw.length === text.length - 1) {
      let i = 0;
      while (i < raw.length && raw[i] === text[i]) i++;
      if (text[i] === '/') raw = raw.slice(0, Math.max(0, i - 1)) + raw.slice(i);
    }
    const t = mask(raw);
    setText(t);
    setBad('');
    setCur(null);
    const { complete, date } = read(t);
    // a whole date closes the calendar (left open it covers the message under the box and what is below it);
    // anything less opens it
    if (complete) hide();
    else if (!open) show();
    if (!t.trim() || complete) commit(t);
    // the calendar follows what is typed: the date once it is real, before that the month typed (in the year typed,
    // or the one shown)
    const typedMonth = /^\d{2}\/(\d{2})\/(\d{0,4})$/.exec(t);
    if (date) setPage(date);
    else if (typedMonth) {
      setPage(iso(typedMonth[2].length === 4 ? Number(typedMonth[2]) : Number(page.slice(0, 4)), Number(typedMonth[1]) - 1, 1));
      setView('days');
    }
  }

  function leave() {
    const v = text !== shown(value) ? commit(text) : value;
    hide();
    onBlur?.(v);
  }

  function keys(e: KeyboardEvent<HTMLInputElement>) {
    const k = e.key;
    if (k === 'Escape') {
      // only the calendar closes, not the popup it is in
      if (open) { e.stopPropagation(); hide(); }
      return;
    }
    if (k === 'Enter') {
      // Enter picks the day the arrow keys are on; otherwise it passes on what was typed and closes the calendar
      if (open && cur) { e.preventDefault(); choose(cur); }
      else {
        if (text !== shown(value)) commit(text);
        hide();
      }
      return;
    }
    if (open && (k === 'PageUp' || k === 'PageDown')) {
      e.preventDefault();
      return move(k === 'PageDown' ? 1 : -1);
    }
    const across = view === 'days' ? 7 : view === 'months' ? 3 : 4;
    const step = ({ ArrowLeft: -1, ArrowRight: 1, ArrowUp: -across, ArrowDown: across } as Record<string, number>)[k];
    if (step === undefined) return;
    if (!open) {
      if (k === 'ArrowDown') { e.preventDefault(); show(); }
      return;
    }
    // Left and Right move in the text until Down or Up has entered the calendar
    if (!cur) {
      if (k === 'ArrowLeft' || k === 'ArrowRight') return;
      e.preventDefault();
      return setCur(clamp(view === 'days' && isRealDate(value) && value.slice(0, 7) === page.slice(0, 7) ? value : page));
    }
    e.preventDefault();
    const next = clamp(view === 'days' ? addDays(cur, step) : addMonths(cur, view === 'months' ? step : step * 12));
    setCur(next);
    setPage(next);
  }

  // the calendar shown: a month, a year's months, or twelve years
  const [y, m] = parts(page);
  const first = y - (((y % 12) + 12) % 12);
  const span = view === 'days' ? [iso(y, m, 1), iso(y, m, lastDay(y, m))]
    : view === 'months' ? [`${y}-01-01`, `${y}-12-31`] : [`${first}-01-01`, `${first + 11}-12-31`];
  const canBack = !min || span[0] > min, canOn = !max || span[1] < max;
  function move(dir: number) {
    const next = addMonths(page, dir * (view === 'days' ? 1 : view === 'months' ? 12 : 144));
    setPage(next);
    if (cur) setCur(clamp(next));
  }
  const title = view === 'days' ? `${MONTHS[m]} ${y}` : view === 'months' ? String(y) : `${first} – ${first + 11}`;
  const lead = (new Date(y, m, 1).getDay() + 6) % 7; // empty cells before the 1st (weeks start on Monday)
  const cellId = (v: string) => `${uid}-${v}`;
  const cell = (key: string, text: string, v: string, ok: boolean, on: boolean, isCur: boolean, isToday = false) => (
    <button key={key} id={cellId(v)} type="button" className={'dpc' + (on ? ' on' : '') + (isToday ? ' today' : '') + (isCur ? ' cur' : '')}
      disabled={!ok} aria-pressed={on} aria-label={view === 'days' ? fmtDate(v) : undefined} onClick={() => choose(v)}>{text}</button>
  );

  const calendar = open && createPortal(
    // a press anywhere on it keeps the focus in the box, so the box isn't left
    <div className="dpop" role="dialog" aria-label="Choose a date" style={at} onMouseDown={e => e.preventDefault()}>
      <div className="dphead">
        <button type="button" className="dpnav" aria-label="Back" disabled={!canBack} onClick={() => move(-1)}>
          <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3L5 8l5 5" /></svg>
        </button>
        <button type="button" className="dptitle" disabled={view === 'years'} onClick={() => setView(view === 'days' ? 'months' : 'years')}
          aria-label={view === 'years' ? title : `${title} · choose ${view === 'days' ? 'a month' : 'a year'}`}>
          {title}{view !== 'years' && <svg width="10" height="10" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6l4 4 4-4" /></svg>}
        </button>
        <button type="button" className="dpnav" aria-label="Next" disabled={!canOn} onClick={() => move(1)}>
          <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3l5 5-5 5" /></svg>
        </button>
      </div>
      {view === 'days' && <>
        <div className="dpweek" aria-hidden="true">{WEEKDAYS.map(d => <span key={d}>{d}</span>)}</div>
        <div className="dpgrid">
          {Array.from({ length: lead }, (_, i) => <span key={'e' + i} />)}
          {Array.from({ length: lastDay(y, m) }, (_, i) => {
            const v = iso(y, m, i + 1);
            return cell(v, String(i + 1), v, allowed(v), v === value, v === cur, v === now);
          })}
        </div>
      </>}
      {view === 'months' && (
        <div className="dpgrid dpmonths">
          {MONTHS.map((name, i) => {
            const v = iso(y, i, Math.min(Number(page.slice(8)), lastDay(y, i)));
            const ok = (!min || iso(y, i, lastDay(y, i)) >= min) && (!max || iso(y, i, 1) <= max);
            return cell(name, name.slice(0, 3), v, ok, value.slice(0, 7) === v.slice(0, 7), cur?.slice(0, 7) === v.slice(0, 7));
          })}
        </div>
      )}
      {view === 'years' && (
        <div className="dpgrid dpyears">
          {Array.from({ length: 12 }, (_, i) => {
            const year = first + i, v = `${year}${page.slice(4)}`;
            const ok = (!min || `${year}-12-31` >= min) && (!max || `${year}-01-01` <= max);
            return cell(String(year), String(year), isRealDate(v) ? v : `${year}-02-28`, ok, value.slice(0, 4) === String(year), cur?.slice(0, 4) === String(year));
          })}
        </div>
      )}
      {(todayOk || clearable) && (
        <div className="dpfoot">
          {clearable ? <button type="button" className="dpbtn" onClick={clear}>Clear</button> : <span />}
          {todayOk && <button type="button" className="dpbtn" onClick={() => pick(now)}>Today</button>}
        </div>
      )}
    </div>,
    document.body,
  );

  const input = (
    <input ref={box} id={id} type="text" inputMode="numeric" autoComplete="off" spellCheck={false} placeholder="dd/mm/yyyy"
      className={className} style={style} aria-label={label} aria-haspopup="dialog" aria-expanded={open}
      aria-invalid={bad ? true : undefined} aria-activedescendant={open && cur ? cellId(cur) : undefined}
      value={text} onChange={e => type(e.target.value)} onFocus={() => { if (tabbing) show(); }}
      onMouseDown={() => { if (!open) show(); }} onClick={() => { if (!open) show(); }}
      onBlur={leave} onKeyDown={keys} />
  );
  return ownError
    ? <span className={'dpwrap' + (block ? ' block' : '')}>{input}{bad && <span className="dperr" role="alert">{bad}</span>}{calendar}</span>
    : <>{input}{calendar}</>;
}
