// Small pieces every module page shares: icons, form field, modal + toast plumbing,
// the "Manage categories" modal and the audit trail modal (markup from the design mocks).
import { Fragment, useEffect, useRef, useState } from 'react';
import type { ClipboardEvent, CSSProperties, KeyboardEvent as KeyEvent, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { request } from './api';
import { daysUntil } from '../../shared/ingredients';
import { label, AUDIT_LABEL } from '../../shared/codes';
import { cleanText, noSpaces } from '../../shared/schemas';
import { listNameError } from '../../shared/validate';

export type Toast = (msg: string, kind?: 'ok' | 'err' | 'nt') => void;
// a category (plain text on each row): id is its name; system = one of the system's own list
export type Category = { id: string; name: string; count: number; system?: boolean };

// call a module's API (base like '/api/menu'); a lost session goes back to the sign in page
export async function call(base: string, method: string, path: string, body?: object) {
  const r = await request(method, base + path, body);
  if (r.status === 401) location.href = '/login';
  return r;
}

// ---------- text helpers ----------

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

// "2026-11-10" becomes "10 Nov 2026"
export function fmtDate(iso: string) {
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d} ${MONTHS[Number(m) - 1]} ${y}`;
}

// a saved time: "Just now", "Today · 08:12", "Yesterday · 17:40", "Thu 5 Nov · 10:02", "18 Feb 2024"
export function when(at: string, justNow = true) {
  const d = new Date(at.replace(' ', 'T'));
  if (justNow && Date.now() - d.getTime() < 60000) return 'Just now';
  if (d.getFullYear() !== new Date().getFullYear()) return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
  const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const ago = -daysUntil(at.slice(0, 10));
  if (ago === 0) return `Today · ${time}`;
  if (ago === 1) return `Yesterday · ${time}`;
  return `${WEEKDAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]} · ${time}`;
}

// first word of a name: "Pang Chun Sean" becomes "Pang"
export const firstName = (name: string) => name.trim().split(' ')[0];

// money: 1234.5 becomes "RM 1,234.50"
export const rm = (v: number) => 'RM ' + v.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// ---------- text cleaning while typing ----------

// What a text box keeps as someone types or pastes: no space first and never two in a row (tabs, line breaks and
// non-breaking spaces count as spaces); the end is trimmed when the box is left (cleanText). A `compact` box (email,
// phone, lead time, numbers) keeps no spaces at all. The cursor stays where it was. A dropdown passes through as it
// is. Use it in onChange:   onChange={e => set('supName', typed(e.target))}
export function typed(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, compact = false) {
  if (el instanceof HTMLSelectElement) return el.value;
  const clean = (v: string) => (compact ? noSpaces(v) : v.replace(/\s+/g, ' ').replace(/^ /, ''));
  const raw = el.value, v = clean(raw);
  if (v !== raw) {
    const at = clean(raw.slice(0, el.selectionStart ?? raw.length)).length;
    // after React has written the cleaned value back (email boxes have no cursor to move, hence the try)
    requestAnimationFrame(() => { try { if (document.activeElement === el) el.setSelectionRange(at, at); } catch { /* no cursor */ } });
  }
  return v;
}

// ---------- modal and toast plumbing ----------

// which modal is open; it fades in a frame after it shows and unmounts after fading out
export function useModal<T extends string>() {
  const [name, setName] = useState<T | ''>('');
  const [shown, setShown] = useState(false);
  const timer = useRef(0);
  const lastFocus = useRef<HTMLElement | null>(null);
  function open(next: T) {
    lastFocus.current = document.activeElement as HTMLElement;
    clearTimeout(timer.current);
    setName(next);
    setShown(false);
    requestAnimationFrame(() => requestAnimationFrame(() => setShown(true)));
  }
  function close() {
    setShown(false);
    timer.current = window.setTimeout(() => setName(''), 320);
    lastFocus.current?.focus?.();
  }
  // the open form's own check before it is left (useLeave); the page's Escape key and a click outside call leave()
  const guard: Guard = useRef<(() => void) | null>(null);
  const leave = () => (guard.current ? guard.current() : close());
  return { name, shown, open, close, leave, guard };
}

// a popup over the open popup, on its own dimmed layer: the popup under it stays as it was, with what was typed in
// it. Escape and a click outside close only this one (the page leaves its own popup open while a layer is shown).
// Open and close it with its own useModal(), which gives `shown`.
export function Layer({ shown, close, children }: { shown: boolean; close: () => void; children: ReactNode }) {
  return createPortal(
    <div className={'overlay sub' + (shown ? ' open' : '')} tabIndex={-1}
      onClick={e => { if (e.target === e.currentTarget) close(); }}
      onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } }}>
      {children}
    </div>,
    document.body,
  );
}
// true while a layer is open, so a page's Escape key closes that layer and not the popup under it
export const layerOpen = () => !!document.querySelector('.overlay.sub');

// ---------- leaving a form with unsaved changes ----------

// where a modal (useModal) keeps the open form's check before it is left
export type Guard = { current: (() => void) | null };

// true when a form differs from how it opened. Pass both cleaned, so spaces alone are not a change.
export const changed = (start: Record<string, string>, now: Record<string, string>) =>
  Object.keys({ ...start, ...now }).some(k => (start[k] ?? '') !== (now[k] ?? ''));

// A form's Cancel / Discard changes button, its × button, the Escape key and a click outside all go through
// leave(): with nothing changed (`dirty` false) the form closes at once, otherwise "Discard your changes?" asks first.
// `guard` is the modal's own (useModal), so the page's Escape key and outside click reach this check too.
// Render `asking` inside the form.
export function useLeave(dirty: boolean, close: () => void, guard?: Guard) {
  const ask = useModal<'ask'>();
  const leave = () => (dirty ? ask.open('ask') : close());
  useEffect(() => {
    if (!guard) return;
    guard.current = leave;
    return () => { guard.current = null; };
  });
  const asking = ask.name ? (
    <Layer shown={ask.shown} close={ask.close}>
      <ConfirmDiscard keep={ask.close} discard={() => { ask.close(); close(); }} />
    </Layer>
  ) : null;
  return { leave, asking };
}

// the question before typed changes are lost: Escape and a click outside keep editing
function ConfirmDiscard({ keep, discard }: { keep: () => void; discard: () => void }) {
  return (
    <div className="modal" role="alertdialog" aria-modal="true" aria-labelledby="mDiscT" aria-describedby="mDiscP" style={{ width: 'min(400px,100%)' }}>
      <div className="mh"><h2 id="mDiscT">Discard your changes?</h2></div>
      <div className="mb">
        <p className="dlgp" id="mDiscP" style={{ margin: '2px 0 0' }}>You have unsaved changes. If you leave now they will be lost.</p>
        <div className="mfoot">
          <button type="button" className="btn btn-ghost" autoFocus onClick={keep}>Keep editing</button>
          <button type="button" className="btn btn-red-solid" onClick={discard}>Discard</button>
        </div>
      </div>
    </div>
  );
}

// a toast at the bottom of the page; returns the function to show one and the element to render
export function useToast(ms = 2400) {
  const [t, setT] = useState({ msg: '', kind: 'ok', on: false });
  const timer = useRef(0);
  const toast: Toast = (msg, kind = 'ok') => {
    setT({ msg, kind, on: true });
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setT(p => ({ ...p, on: false })), ms);
  };
  return { toast, el: <div className={'toast ' + t.kind + (t.on ? ' on' : '')} role="status">{t.msg}</div> };
}

// ---------- small components ----------

// a labelled field with its red error line underneath (and `after` that line, a hint that belongs below the error)
export function Field({ id, label, error, icon, after, children }:
  { id?: string; label: ReactNode; error?: string; icon?: boolean; after?: ReactNode; children: ReactNode }) {
  return (
    <div className={'f' + (error ? ' invalid' : '')}>
      <label htmlFor={id}>{label}</label>
      {children}
      <p className="ferr">{icon && <Icon d="M8 14A6 6 0 108 2a6 6 0 000 12zM8 5v3.5M8 11v.2" size={12} w={1.5} />}{error}</p>
      {after}
    </div>
  );
}

// the round × button in a modal header
export const CloseButton = ({ close }: { close: () => void }) => (
  <button className="x" aria-label="Close" onClick={close}><Icon d={P.x} size={13} w={1.6} /></button>
);

// counts up from 0 when the page first shows, like the mocks' stat tiles
export function Count({ to, ms = 1000, format = Math.round }: { to: number; ms?: number; format?: (v: number) => string | number }) {
  const [shown, setShown] = useState(0);
  const first = useRef(true);
  useEffect(() => {
    if (!first.current || matchMedia('(prefers-reduced-motion: reduce)').matches) { setShown(to); return; }
    first.current = false;
    let start = 0, frame = 0;
    const step = (t: number) => {
      if (!start) start = t;
      const p = Math.min((t - start) / ms, 1);
      setShown(to * (1 - Math.pow(1 - p, 3)));
      if (p < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [to]);
  return <>{format(shown)}</>;
}

// icon paths copied from the mocks
export const P = {
  box: 'M2.5 5.2L8 2.5l5.5 2.7L8 7.9 2.5 5.2zM2.5 5.2v5.6L8 13.5l5.5-2.7V5.2M8 7.9v5.6',
  chev: 'M6 3l5 5-5 5',
  clock: 'M8 14A6 6 0 108 2a6 6 0 000 12zM8 5v3.2l2.2 1.5',
  pencil: 'M3 13l.8-3.2 7-7 2.4 2.4-7 7zM9.6 4l2.4 2.4',
  archive: 'M2 3h12v3H2zM3 6v7h10V6M6.5 9h3',
  trash: 'M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.8 9h5.4l.8-9M6.7 7v4M9.3 7v4',
  x: 'M4 4l8 8M12 4l-8 8',
  back: 'M9.5 3.5 5 8l4.5 4.5',
  restore: 'M3.76 9.5a4.5 4.5 0 1 0 1.06-4.68L2.5 7M2.5 4v3h3',   // a circular arrow
  tick: 'M2.5 8.5L6 12l7.5-8',
  plus: 'M8 3v10M3 8h10',
  search: 'M7 11.5a4.5 4.5 0 100-9 4.5 4.5 0 000 9zM10.4 10.4l3.1 3.1',
};
export const stroke = (w: number): CSSProperties => ({ fill: 'none', stroke: 'currentColor', strokeWidth: w, strokeLinecap: 'round', strokeLinejoin: 'round' });
export const Icon = ({ d, size, w = 1.3 }: { d: string; size: number; w?: number }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true"><path d={d} style={stroke(w)} /></svg>
);

// ---------- manage a company list: ingredient categories, storage locations, menu categories ----------

type ListProps = {
  base: string;                                      // the module's API, e.g. '/api/menu'
  path: '/categories' | '/locations';                // the list's routes under it
  noun: 'category' | 'location';
  list: Category[];                                  // the company's list, with how many items use each name
  items: { id: string; name: string; listId: string }[]; // the items, each with the list entry it uses
  plural: (n: number) => string;                     // "1 dish", "2 items"
  title: string;                                     // "Dishes in" / "Ingredients in"
  note: string;                                      // the hint under the move list
  close: () => void;
  reload: () => Promise<void>;
  toast: Toast;
};

// A box with a character limit (maxLength) quietly stops typing and cuts a paste to fit; these tell when a key press or
// a paste went past it, so the page can say why under the box. A paste that was cut short still changes the box, and
// edited(box) is true for that change, so it keeps the message; any other change clears it.
export function useLimit(max: number) {
  const keep = useRef('');  // the box whose next change keeps its message
  const over = (el: HTMLInputElement, adding: number) => el.value.length - ((el.selectionEnd ?? 0) - (el.selectionStart ?? 0)) + adding > max;
  return {
    typesPast: (e: KeyEvent<HTMLInputElement>) => e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && over(e.currentTarget, 1),
    pastesPast(e: ClipboardEvent<HTMLInputElement>, box: string) {
      const el = e.currentTarget;
      if (!over(el, e.clipboardData.getData('text').length)) return false;
      if (!over(el, 1)) keep.current = box;
      return true;
    },
    edited: (box: string) => { const kept = keep.current === box; keep.current = ''; return kept; },
  };
}

// a list name holds 50 characters (Category.Category_Name)
const LIST_MAX = 50;

// Add, rename and remove names (a name can only go while nothing uses it), and move items between them. Every error
// shows in red under the row it is about, with that box in red, and clears on the next edit. A refused rename keeps
// what was typed until it is put right, or Escape puts the old name back; Done waits for a rename that is still
// being saved and stays open while one is refused.
export function ListModal({ base, path, noun, list, items, plural, title, note, close, reload, toast }: ListProps) {
  const [editId, setEditId] = useState<string | null>(null); // the entry whose items are being moved
  const [newName, setNewName] = useState('');
  const [newErr, setNewErr] = useState('');                         // under the New row
  const [listErr, setListErr] = useState('');                       // a delete or a move that failed
  const [drafts, setDrafts] = useState<Record<string, string>>({}); // rename boxes typed in: entry id → text
  const [rowErr, setRowErr] = useState<Record<string, string>>({}); // refused renames: entry id → error
  const renaming = useRef<Promise<boolean> | null>(null);           // the rename started when a box was last left
  const editing = list.find(c => c.id === editId);
  const Noun = noun === 'location' ? 'Location' : 'Category';
  const plur = noun === 'location' ? 'locations' : 'categories';
  const tooLong = `${Noun} name cannot exceed ${LIST_MAX} characters`;

  // A box never holds more than 50 characters. Typing or pasting past that shows tooLong (a paste is cut to fit, and
  // the change it makes keeps the message); the next edit clears it.
  const { typesPast, pastesPast, edited } = useLimit(LIST_MAX);

  // forget a rename: the box shows the saved name again
  function dropRename(id: string) {
    setDrafts(({ [id]: _, ...rest }) => rest);
    setRowErr(({ [id]: _, ...rest }) => rest);
    renaming.current = null;
  }

  // rename when the box is left; false while the name is refused (the box keeps the cleaned text)
  async function rename(c: Category) {
    const typedName = drafts[c.id];
    if (typedName === undefined) return true;
    const name = cleanText(typedName);
    if (name === c.name) { dropRename(c.id); return true; }
    const refuse = (error: string) => { setDrafts(d => ({ ...d, [c.id]: name })); setRowErr(r => ({ ...r, [c.id]: error })); return false; };
    const error = listNameError(noun, name, list.filter(x => x.id !== c.id).map(x => x.name));
    if (error) return refuse(error);
    const r = await call(base, 'PUT', `${path}/${encodeURIComponent(c.id)}`, { name });
    if (!r.ok) return refuse(r.data.error || 'Something went wrong. Try again.');
    await reload();
    dropRename(c.id);
    toast(`“${c.name}” renamed to “${name}”`);
    return true;
  }

  // remove a name nothing uses
  async function remove(c: Category) {
    setListErr('');
    const r = await call(base, 'DELETE', `${path}/${encodeURIComponent(c.id)}`);
    if (!r.ok) return setListErr(r.data.error || 'Something went wrong. Try again.');
    await reload();
    dropRename(c.id);
    toast(`“${c.name}” removed`);
  }

  // add a name to the list
  async function add() {
    const name = cleanText(newName);
    setNewName(name);
    setListErr('');
    const error = listNameError(noun, name, list.map(c => c.name));
    if (error) return setNewErr(error);
    const r = await call(base, 'POST', path, { name });
    if (!r.ok) return setNewErr(r.data.error || 'Something went wrong. Try again.');
    setNewName('');
    setNewErr('');
    await reload();
    toast(`“${name}” added`);
  }

  // move one item to another entry of the list
  async function move(item: { id: string; name: string }, to: string) {
    setListErr('');
    const r = await call(base, 'PUT', `/${item.id}/${noun}`, { to });
    if (!r.ok) return setListErr(r.data.error || 'Something went wrong. Try again.');
    await reload();
    toast(`“${item.name}” moved to ${r.data.name}`);
  }

  // Done: wait for a rename this click has just started (by leaving its box), and stay open while one is refused
  async function done() {
    const ok = await (renaming.current ?? true);
    if (!ok || Object.keys(rowErr).length) return;
    close();
  }

  // open or leave the list of items in one entry
  const show = (id: string | null) => { setListErr(''); setEditId(id); };

  return (
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby="mCatsT">
      <div className="mh">
        <div><h2 id="mCatsT">Manage {plur}</h2><div className="ms">Add a {noun}, rename one, or remove one nothing uses.</div></div>
        <CloseButton close={close} />
      </div>
      <div className="mb">
        {!editing ? (
          <div>
            <div>
              {!list.length && <div className="ceempty">No {plur} yet · add your first one below.</div>}
              {list.map(c => (
                <Fragment key={c.id + c.name}>
                  <div className="crow">
                    <input className={'fld' + (rowErr[c.id] ? ' bad' : '')} value={drafts[c.id] ?? c.name} maxLength={LIST_MAX}
                      aria-label={`${Noun} name`} aria-invalid={!!rowErr[c.id]}
                      onChange={e => {
                        const v = typed(e.target);
                        setDrafts(d => ({ ...d, [c.id]: v }));
                        if (!edited(c.id)) setRowErr(({ [c.id]: _, ...rest }) => rest);
                      }}
                      onBlur={() => { renaming.current = rename(c); }}
                      onPaste={e => { if (pastesPast(e, c.id)) setRowErr(r => ({ ...r, [c.id]: tooLong })); }}
                      onKeyDown={e => {
                        if (e.key === 'Enter') e.currentTarget.blur();
                        // Escape cancels the rename (and leaves the popup open)
                        else if (e.key === 'Escape' && drafts[c.id] !== undefined) { e.stopPropagation(); dropRename(c.id); }
                        else if (typesPast(e)) setRowErr(r => ({ ...r, [c.id]: tooLong }));
                      }} />
                    <span className="ccnt num">{c.count} {plural(c.count)}</span>
                    <button type="button" className="ebtn" aria-label={`Move items of ${c.name}`} onClick={() => show(c.id)}><Icon d={P.pencil} size={13} /></button>
                    <button type="button" className="rm" aria-label={`Delete ${c.name}`} onClick={() => remove(c)}><Icon d={P.trash} size={13} /></button>
                  </div>
                  {rowErr[c.id] && <p className="lerr" role="alert">{rowErr[c.id]}</p>}
                </Fragment>
              ))}
            </div>
            <div className="oline catadd" style={{ marginTop: 14 }}>
              <span>New {noun}:</span>
              <input type="text" className={newErr ? 'bad' : undefined} maxLength={LIST_MAX} aria-label={`New ${noun} name`} aria-invalid={!!newErr} value={newName}
                onChange={e => { setNewName(typed(e.target)); if (!edited('new')) setNewErr(''); }}
                onBlur={() => setNewName(cleanText(newName))}
                onPaste={e => { if (pastesPast(e, 'new')) setNewErr(tooLong); }}
                onKeyDown={e => {
                  if (e.key === 'Enter') { e.preventDefault(); add(); }
                  else if (typesPast(e)) setNewErr(tooLong);
                }} />
              <button type="button" className="btn btn-ghost" style={{ flex: '0 0 auto', padding: '9px 18px', fontSize: 13 }} onClick={add}>Add</button>
            </div>
            {newErr && <p className="lerr" role="alert">{newErr}</p>}
            {listErr && <p className="lerr" role="alert">{listErr}</p>}
            <div className="mfoot" style={{ marginTop: 16 }}><button type="button" className="btn btn-dark" style={{ flex: 1 }} onClick={done}>Done</button></div>
          </div>
        ) : (
          <div>
            <button type="button" className="cback" onClick={() => show(null)}><Icon d={P.back} size={13} w={1.6} /><span>Back</span></button>
            <div className="cehead">{title} {editing.name}</div>
            <div>
              {items.filter(i => i.listId === editing.id).map(i => (
                <div className="cerow" key={i.id}>
                  <span className="cen">{i.name}</span>
                  <select className="fld cesel" aria-label={Noun} value={editing.id} onChange={e => move(i, e.target.value)}>
                    {list.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </div>
              ))}
              {!editing.count && <div className="ceempty">Nothing uses this {noun}. You can go back and delete it.</div>}
            </div>
            {listErr && <p className="lerr" role="alert">{listErr}</p>}
            {editing.count > 0 && <p className="cenote">{note}</p>}
          </div>
        )}
      </div>
    </div>
  );
}

// ---------- audit trail ----------

// Audit_Log.Action is Create / Update / Delete; the badge shows its label from codes.ts
const AUDIT_ICON: Record<string, string> = { Create: P.plus, Update: P.pencil, Delete: P.trash };
const AUDIT_CLASS: Record<string, string> = { Create: 'g', Update: 'a', Delete: 'r' };

export function AuditModal({ base, subtitle, close }: { base: string; subtitle: string; close: () => void }) {
  const [rows, setRows] = useState<{ id: string; who: string; action: string; detail: string; at: string }[] | null>(null);

  // read the module's audit trail from the database, newest first
  useEffect(() => { call(base, 'GET', '/audit').then(r => setRows(r.ok ? r.data.audit : [])); }, []);

  return (
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby="mAuditT">
      <div className="mh">
        <div><h2 id="mAuditT">Audit trail</h2><div className="ms">{subtitle}</div></div>
        <CloseButton close={close} />
      </div>
      <div className="mb"><div>
        {rows && !rows.length && (
          <div className="empty" style={{ padding: '24px 10px' }}>
            <div className="t">Nothing recorded yet</div>
            <div className="s">Every add, edit and delete will show up here.</div>
          </div>
        )}
        {rows?.map(x => (
          <div className="actrow" key={x.id}>
            <span className={'ic ' + AUDIT_CLASS[x.action]}><Icon d={AUDIT_ICON[x.action]} size={13} w={x.action === 'Update' ? 1.3 : 1.5} /></span>
            <div className="tx"><b>{x.detail}</b><div className="tm">{when(x.at)} · {firstName(x.who)}</div></div>
            <span className={'abdg ' + AUDIT_CLASS[x.action]}><i></i>{label(AUDIT_LABEL, x.action)}</span>
          </div>
        ))}
      </div></div>
    </div>
  );
}

// ---------- audit trail as a timeline (orders, suppliers) ----------

// "Pang [Edit] PO-0013 · approved": who, the action badge, the record in bold, then the rest
export function AuditTimeline({ base, backLabel, subtitle, back, style }:
  { base: string; backLabel: string; subtitle: string; back: () => void; style?: CSSProperties }) {
  const [rows, setRows] = useState<{ id: string; who: string; action: string; detail: string; at: string }[] | null>(null);

  // read the module's audit trail from the database, newest first
  useEffect(() => { call(base, 'GET', '/audit').then(r => setRows(r.ok ? r.data.audit : [])); }, []);

  return (
    <section className="register tcard glassP" style={style}>
      <button type="button" className="cback" onClick={back}><Icon d={P.back} size={13} w={1.6} /><span>{backLabel}</span></button>
      <div className="athead"><h2>Audit trail</h2><span className="asub2">{subtitle}</span></div>
      <div className="tl">
        {rows && !rows.length && <Empty t="Nothing recorded yet" s="Every change will show up here." />}
        {rows?.map(x => {
          const [head, ...rest] = x.detail.split(' · ');
          return (
            <div className="tlrow" key={x.id}>
              <span className={'tlnode ' + AUDIT_CLASS[x.action]}><Icon d={AUDIT_ICON[x.action]} size={13} w={x.action === 'Update' ? 1.3 : 1.5} /></span>
              <div className="tlcard">
                <b>{firstName(x.who)}</b><span className={'abdg ' + AUDIT_CLASS[x.action]} style={{ padding: '3px 9px' }}><i></i>{label(AUDIT_LABEL, x.action)}</span><b>{head}</b>
                {rest.length > 0 && ' · ' + rest.join(' · ')}
                <div className="tm">{when(x.at)}</div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

// an empty state in the mocks' style (title, one line, optional button)
export const Empty = ({ t, s, children }: { t: string; s: string; children?: ReactNode }) => (
  <div style={{ padding: '40px 20px', textAlign: 'center' }}>
    <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink2)' }}>{t}</div>
    <div style={{ fontSize: 13, color: 'var(--ink3)', marginTop: 4 }}>{s}</div>
    {children}
  </div>
);

// ---------- toast with a title and a line of detail (orders, suppliers) ----------

export type CardToast = (title: string, body: string, kind?: 'ok' | 'err') => void;

export function useCardToast(ms = 3600) {
  const [t, setT] = useState({ title: '', body: '', kind: 'ok', on: false });
  const timer = useRef(0);
  const toast: CardToast = (title, body, kind = 'ok') => {
    setT({ title, body, kind, on: true });
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setT(p => ({ ...p, on: false })), ms);
  };
  const err = t.kind === 'err';
  const el = (
    <div className={'toast' + (err ? ' err' : '') + (t.on ? ' on' : '')} role="status">
      <div className="tt" style={err ? { color: 'var(--red)' } : undefined}>
        <span className="okdot" style={err ? { background: 'var(--redbg)' } : undefined}>
          {err
            ? <svg width="11" height="11" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 3.5l9 9M12.5 3.5l-9 9" style={{ fill: 'none', stroke: 'var(--red)', strokeWidth: 2, strokeLinecap: 'round' }} /></svg>
            : <svg width="11" height="11" viewBox="0 0 16 16" aria-hidden="true"><path d={P.tick} style={{ ...stroke(2), stroke: 'var(--green)' }} /></svg>}
        </span>
        <span>{t.title}</span>
      </div>
      <div className="td">{t.body}</div>
    </div>
  );
  return { toast, el };
}

// ---------- AI card body: "thinking", then the text types itself out, then the chips (as in the mock) ----------

export function AiBody({ text, chips }: { text: string; chips: [string, () => void][] }) {
  const [phase, setPhase] = useState<'thinking' | 'typing' | 'done'>('thinking');
  const [shown, setShown] = useState(0);

  // restart whenever the text changes (a different period)
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { setPhase('done'); return; }
    setPhase('thinking');
    setShown(0);
    let typer = 0;
    const wait = setTimeout(() => {
      setPhase('typing');
      let ci = 0;
      typer = window.setInterval(() => {
        ci += 2;
        setShown(ci);
        if (ci >= text.length) { clearInterval(typer); setPhase('done'); }
      }, 18);
    }, 1400);
    return () => { clearTimeout(wait); clearInterval(typer); };
  }, [text]);

  return <>
    <div className="body">
      {phase === 'thinking' && <span className="thinking">Reading the stock movement log<i></i><i></i><i></i></span>}
      {phase === 'typing' && <><span>{text.slice(0, shown)}</span><span className="caret"></span></>}
      {phase === 'done' && <span>{text}</span>}
    </div>
    <div className="chips" hidden={phase !== 'done'}>
      {chips.map(([label, go]) => <button key={label} type="button" onClick={go}>{label}</button>)}
    </div>
  </>;
}

// a round top for the y axis: 1, 2 or 5 × a power of ten
export function niceMax(v: number) {
  if (v <= 0) return 10;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  return [1, 2, 5, 10].map(m => m * p).find(m => m >= v)!;
}
