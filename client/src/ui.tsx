// Small pieces every module page shares: icons, form field, modal + toast plumbing,
// the "Manage categories" modal and the audit trail modal (markup from the design mocks).
import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { request } from './api';
import { daysUntil } from '../../shared/ingredients';
import { label, AUDIT_LABEL } from '../../shared/codes';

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
  return { name, shown, open, close };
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

// a labelled field with its red error line underneath
export function Field({ id, label, error, icon, children }: { id?: string; label: string; error?: string; icon?: boolean; children: ReactNode }) {
  return (
    <div className={'f' + (error ? ' invalid' : '')}>
      <label htmlFor={id}>{label}</label>
      {children}
      <p className="ferr">{icon && <Icon d="M8 14A6 6 0 108 2a6 6 0 000 12zM8 5v3.5M8 11v.2" size={12} w={1.5} />}{error}</p>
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
  tick: 'M2.5 8.5L6 12l7.5-8',
  plus: 'M8 3v10M3 8h10',
  search: 'M7 11.5a4.5 4.5 0 100-9 4.5 4.5 0 000 9zM10.4 10.4l3.1 3.1',
};
export const stroke = (w: number): CSSProperties => ({ fill: 'none', stroke: 'currentColor', strokeWidth: w, strokeLinecap: 'round', strokeLinejoin: 'round' });
export const Icon = ({ d, size, w = 1.3 }: { d: string; size: number; w?: number }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true"><path d={d} style={stroke(w)} /></svg>
);

// ---------- manage categories ----------

type CategoriesProps = {
  base: string;                                      // the module's API, e.g. '/api/menu'
  categories: Category[];                            // the system's list, the ones in use and the ones added here
  items: { id: string; name: string; categoryId: string }[];
  extra: string[];                                   // categories added here that no item uses yet
  setExtra: (names: string[]) => void;
  plural: (n: number) => string;                     // "1 dish", "2 items"
  title: string;                                     // "Dishes in" / "Ingredients in"
  note: string;                                      // the hint under the move list
  close: () => void;
  reload: () => Promise<void>;
  toast: Toast;
};

export function CategoriesModal({ base, categories, items, extra, setExtra, plural, title, note, close, reload, toast }: CategoriesProps) {
  const [editId, setEditId] = useState<string | null>(null); // the category whose items are being moved
  const [newName, setNewName] = useState('');
  const editCat = categories.find(c => c.id === editId);

  // a category is plain text on each item, so one that nothing uses yet lives only on this page
  const isExtra = (c: Category) => extra.includes(c.name);

  // rename when the field is left (an empty name or no change puts the old name back)
  async function rename(c: Category, input: HTMLInputElement) {
    const name = input.value.trim();
    if (!name || name === c.name) { input.value = c.name; return; }
    if (isExtra(c)) {
      // checked like a new one, then renamed here (nothing to update yet)
      const r = await call(base, 'POST', '/categories', { name, extra: extra.filter(x => x !== c.name) });
      if (!r.ok) { input.value = c.name; return toast(r.data.error, 'err'); }
      setExtra(extra.map(x => (x === c.name ? name : x)));
    } else {
      const r = await call(base, 'PUT', `/categories/${encodeURIComponent(c.id)}`, { name });
      if (!r.ok) { input.value = c.name; return toast(r.data.error, 'err'); }
      await reload();
    }
    toast(`“${c.name}” renamed to “${name}”`);
  }

  // delete an empty category
  async function remove(c: Category) {
    if (isExtra(c)) setExtra(extra.filter(x => x !== c.name));
    else {
      const r = await call(base, 'DELETE', `/categories/${encodeURIComponent(c.id)}`);
      if (!r.ok) return toast(r.data.error, 'err');
      await reload();
    }
    toast(`“${c.name}” removed`);
  }

  // add a new category (kept here until an item uses it)
  async function add() {
    const name = newName.trim();
    if (!name) return toast('Give the new category a name', 'err');
    const r = await call(base, 'POST', '/categories', { name, extra });
    if (!r.ok) return toast(r.data.error, 'err');
    setNewName('');
    setExtra([...extra, name]);
    toast(`“${name}” added`);
  }

  // move one item to another category
  async function move(item: { id: string; name: string }, category: string) {
    const r = await call(base, 'PUT', `/${item.id}/category`, { categoryId: category });
    if (!r.ok) return toast(r.data.error, 'err');
    setExtra(extra.filter(x => x !== category));
    await reload();
    toast(`“${item.name}” moved to ${category}`);
  }

  return (
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby="mCatsT">
      <div className="mh">
        <div><h2 id="mCatsT">Manage categories</h2><div className="ms">Rename a category, add a new one, or remove an empty one.</div></div>
        <CloseButton close={close} />
      </div>
      <div className="mb">
        {!editCat ? (
          <div>
            <div>
              {!categories.length && <div className="ceempty">No categories yet.</div>}
              {categories.map(c => (
                <div className="crow" key={c.id + c.name}>
                  <input className="fld" defaultValue={c.name} maxLength={50} aria-label="Category name"
                    onBlur={e => rename(c, e.currentTarget)} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
                  <span className="ccnt num">{c.count} {plural(c.count)}</span>
                  <button type="button" className="ebtn" aria-label="Edit category" onClick={() => setEditId(c.id)}><Icon d={P.pencil} size={13} /></button>
                  <button type="button" className="rm" aria-label="Delete category" onClick={() => remove(c)}><Icon d={P.trash} size={13} /></button>
                </div>
              ))}
            </div>
            <div className="oline catadd" style={{ marginTop: 14 }}>
              <span>New category:</span>
              <input type="text" maxLength={50} aria-label="New category name" value={newName} onChange={e => setNewName(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} />
              <button type="button" className="btn btn-ghost" style={{ flex: '0 0 auto', padding: '9px 18px', fontSize: 13 }} onClick={add}>Add</button>
            </div>
            <div className="mfoot" style={{ marginTop: 16 }}><button type="button" className="btn btn-dark" style={{ flex: 1 }} onClick={close}>Done</button></div>
          </div>
        ) : (
          <div>
            <button type="button" className="cback" onClick={() => setEditId(null)}><Icon d={P.back} size={13} w={1.6} /><span>Back</span></button>
            <div className="cehead">{title} {editCat.name}</div>
            <div>
              {items.filter(i => i.categoryId === editCat.id).map(i => (
                <div className="cerow" key={i.id}>
                  <span className="cen">{i.name}</span>
                  <select className="fld cesel" aria-label="Category" value={editCat.id} onChange={e => move(i, e.target.value)}>
                    {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </div>
              ))}
              {!editCat.count && <div className="ceempty">Nothing in this category. You can go back and delete it.</div>}
            </div>
            <p className="cenote">{note}</p>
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
