// Orders: they come in from the till through the sales feed (the order_intake table, checked every 10 seconds);
// there is no "record new order" form. Here: the order history with search and filters, the daily sales record,
// completing an order (anyone), and editing, voiding and archiving it (the business owner or an administrator).
// Markup, CSS and copy follow design/orders.html; everything is read from and saved to the API.
import { useEffect, useState } from 'react';
import type { CSSProperties } from 'react';
import { User, manages } from './api';
import { call, rm, when, firstName, useModal, useCardToast, CardToast, AuditTimeline, CloseButton, Count, Icon, P, stroke } from './ui';
import { fmtQty } from '../../shared/ingredients';
import { reasonError, canComplete, canEdit, canVoid, canArchive, MAX_UNITS } from '../../shared/orders';
import { ORDER_STATUS, type OrderStatus } from '../../shared/codes';
import { DatePicker } from './DatePicker';
import { Combo } from './Combo';
import { sameName } from '../../shared/schemas';

// ids follow the data dictionary: O0000001 (order), ORD000001 (its number), M0001 (menu item)
type Line = { dishId: string; name: string; price: number; qty: number };
type Order = {
  id: string; code: string; status: OrderStatus; voided: boolean; total: number;
  reason: string | null; createdAt: string; byName: string | null; lines: Line[]; stock: { name: string; unit: string; qty: number }[];
};
type Dish = { id: string; name: string; price: number; available: boolean };
type Data = { orders: Order[]; dishes: Dish[] };
type Daily = { date: string; orders: number; sales: number; items: number };
type FeedRow = { orderNo: string; orderedAt: string; status: 'Pending' | 'Accepted' | 'Rejected'; result: string | null; lineCount: number; at: string };

// call the orders API
const send = (method: string, path: string, body?: object) => call('/api/orders', method, path, body);

// ---------- helpers ----------

// the badge class of each status
const BADGE: Record<OrderStatus, string> = { Processing: 'proc', Completed: 'done', Edited: 'amd', Voided: 'void', Archived: 'arch' };

// today as YYYY-MM-DD in local time
const todayIso = () => new Date().toLocaleDateString('en-CA');

// "2× Nasi lemak, 1× Teh tarik +2 more"
function summary(o: Order) {
  const parts = o.lines.map(l => `${l.qty}× ${l.name}`);
  return parts.length > 2 ? parts.slice(0, 2).join(', ') + ' +' + (parts.length - 2) + ' more' : parts.join(', ');
}

// "1 order", "3 orders"
const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;

export default function Orders({ me }: { me: User }) {
  const [data, setData] = useState<Data | null>(null);
  // status: the text in the Status filter box (empty: every order except the archived ones)
  const [filter, setFilter] = useState({ q: '', from: '', to: '', status: '' });
  const [day, setDay] = useState(todayIso());
  const [daily, setDaily] = useState<Daily | null>(null);
  const [openRows, setOpenRows] = useState<Record<string, boolean>>({});
  const [view, setView] = useState<'register' | 'audit'>('register');
  const modal = useModal<'edit' | 'void' | 'archive' | 'feed'>();
  const [targetId, setTargetId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState('');
  const { toast, el: toastEl } = useCardToast();
  const boss = manages(me);

  // load the orders, and the daily sales record of the chosen date
  async function load() {
    const r = await send('GET', '');
    if (r.ok) setData(r.data);
  }
  async function loadDaily(date: string) {
    const r = await send('GET', '/daily?date=' + date);
    if (r.ok) setDaily(r.data);
  }
  useEffect(() => { load(); }, []);
  useEffect(() => { if (day) loadDaily(day); }, [day]);

  // new orders arrive from the feed every 10 seconds: look again every 15 seconds while no window is open
  useEffect(() => {
    const t = setInterval(() => { if (!modal.name && document.visibilityState === 'visible') { load(); loadDaily(day); } }, 15000);
    return () => clearInterval(t);
  }, [modal.name, day]);

  // entrance animation once the page has its data
  const ready = !!data;
  useEffect(() => {
    if (!ready) return;
    document.documentElement.classList.add('anim');
    const timer = setTimeout(() => document.documentElement.classList.remove('anim'), 2200);
    return () => clearTimeout(timer);
  }, [ready]);

  // Escape closes the open modal
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && modal.name) modal.close(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  if (!data) return null;
  const target = data.orders.find(o => o.id === targetId) ?? null;

  function openModal(name: 'edit' | 'void' | 'archive' | 'feed', o: Order | null = null) {
    setTargetId(o?.id ?? null);
    modal.open(name);
  }

  // complete an order (anyone): Processing → Completed
  async function complete(o: Order) {
    setBusyId(o.id);
    const r = await send('POST', `/${o.id}/complete`);
    setBusyId('');
    if (!r.ok) { await load(); return toast('Not completed', r.data.error || 'Something went wrong. Try again.', 'err'); }
    await load();
    toast(r.data.message, 'Marked Completed.');
  }

  // after a change: reload the list and the daily record
  async function changed(title: string, body: string, openId?: string) {
    await load();
    await loadDaily(day);
    if (openId) setOpenRows(r => ({ ...r, [openId]: true }));
    modal.close();
    toast(title, body);
  }

  // ---------- what the page shows ----------

  const today = todayIso();
  const todays = data.orders.filter(o => o.createdAt.slice(0, 10) === today);
  const processing = data.orders.filter(o => o.status === 'Processing').length;
  const voidedToday = todays.filter(o => o.voided).length;

  // the rows that pass the search (order number), the date range and the status filter
  const q = filter.q.trim().toLowerCase();
  const list = data.orders.filter(o => {
    if (filter.status ? !sameName(o.status, filter.status) : o.status === 'Archived') return false;
    const d = o.createdAt.slice(0, 10);
    if (filter.from && d < filter.from) return false;
    if (filter.to && d > filter.to) return false;
    return !q || o.code.toLowerCase().includes(q);
  });
  const rangeBad = filter.from && filter.to && filter.from > filter.to;

  return (
    <>
      {/* page header */}
      <div className="phead">
        <div>
          <div className="crumb">{me.companyName} · <b>Orders</b></div>
          <h1>Orders</h1>
          <p className="sub">Orders come in from the till through the sales feed · each one takes its ingredients out of stock.</p>
        </div>
        {boss && <div className="cta"><button className="btn btn-dark" onClick={() => openModal('feed')}>Sales feed</button></div>}
      </div>

      {/* tiles */}
      <div className="tiles">
        <div className="tile glassP" style={{ '--d': '.08s' } as CSSProperties}><div className="l">Orders today</div><div className="v num"><Count to={todays.length} ms={1200} /></div><div className="s">from the sales feed</div></div>
        <div className="tile glassP" style={{ '--d': '.14s' } as CSSProperties}>
          <div className="l">Daily sales record</div>
          <div className="v num">{daily ? rm(daily.sales) : '…'}</div>
          <div className="s" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <span>{daily ? `${plural(daily.orders, 'order')} on` : 'on'}</span>
            <DatePicker label="Date of the daily sales record" ownError value={day} max={today} onChange={setDay}
              style={{ border: '1px solid var(--stroke)', borderRadius: 8, background: 'var(--field)', fontSize: 11, padding: '2px 6px', color: 'var(--ink)', width: 86 }} />
          </div>
        </div>
        <div className="tile glassP" style={{ '--d': '.2s' } as CSSProperties}><div className="l">To complete</div><div className="v num"><Count to={processing} ms={1200} /></div><div className="s">orders still Processing</div></div>
        <div className="tile glassP" style={{ '--d': '.26s' } as CSSProperties}><div className="l">Voided today</div><div className="v red num"><Count to={voidedToday} ms={1200} /></div><div className="s">left out of sales and reports</div></div>
      </div>

      {/* the register */}
      <section className="register glassP" style={{ '--d': '.32s' } as CSSProperties} hidden={view !== 'register'}>
        <div className="rhead">
          <div className="search-tbl">
            <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true"><path d={P.search} style={stroke(1.5)} /></svg>
            <input type="text" placeholder="Search by order number…" aria-label="Search by order number" value={filter.q} onChange={e => setFilter({ ...filter, q: e.target.value })} />
          </div>
          <label className="micro" style={{ margin: 0, display: 'flex', gap: 6, alignItems: 'center' }}>From
            <DatePicker className="selp" ownError clearable style={{ backgroundImage: 'none', paddingRight: 13, width: 122, cursor: 'text' }} value={filter.from} max={today} onChange={v => setFilter({ ...filter, from: v })} /></label>
          <label className="micro" style={{ margin: 0, display: 'flex', gap: 6, alignItems: 'center' }}>To
            <DatePicker className="selp" ownError clearable style={{ backgroundImage: 'none', paddingRight: 13, width: 122, cursor: 'text' }} value={filter.to} max={today} onChange={v => setFilter({ ...filter, to: v })} /></label>
          {/* status filter: a search box; empty = the active orders (archived hidden), a status = only that status */}
          <Combo id="fStatus" className="fcombo" inputClass="selp" value={filter.status} options={ORDER_STATUS.map(s => ({ label: s }))}
            placeholder="Search a status…" label="Filter by status" none="No status found" empty="No status found"
            set={v => setFilter(p => ({ ...p, status: v }))} touch={() => {}} />
          {boss && (
            <button type="button" className="btn btn-ghost" style={{ marginLeft: 'auto', padding: '10px 16px', fontSize: 13 }} onClick={() => setView('audit')}>
              <Icon d={P.clock} size={13} />View audit trail
            </button>
          )}
        </div>
        <div className="tblwrap">
          <table aria-label="Order history">
            <thead><tr>
              <th>Order number</th><th>Items</th><th>Total</th><th>Date &amp; time</th><th>Changed by</th><th>Status</th><th style={{ textAlign: 'right' }}>Actions</th>
            </tr></thead>
            <tbody key={filter.status}>
              {list.flatMap((o, idx) => {
                const isOpen = !!openRows[o.id];
                return [
                  <tr key={o.id} className={'ordrow' + (isOpen ? ' open' : '') + (o.voided ? ' voided' : '')}
                    style={{ '--rd': (idx * 0.05).toFixed(2) + 's' } as CSSProperties} aria-expanded={isOpen}
                    onClick={() => setOpenRows(r => ({ ...r, [o.id]: !r[o.id] }))}>
                    <td><span className="oid"><svg className="chev" width="11" height="11" viewBox="0 0 16 16" aria-hidden="true"><path d={P.chev} style={stroke(1.6)} /></svg>{o.code}</span></td>
                    <td><div className="items">{summary(o)}</div></td>
                    <td className="num" style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>{rm(o.total)}</td>
                    <td style={{ fontSize: 13, color: 'var(--ink2)', whiteSpace: 'nowrap' }}>{when(o.createdAt, false)}</td>
                    <td><span className="srcbadge">{o.byName ? firstName(o.byName) : 'Till'}</span></td>
                    <td><span className={'badge ' + BADGE[o.status]}><i></i>{o.status}{o.status === 'Archived' && o.voided ? ' · voided' : ''}</span></td>
                    <td><div className="acts" onClick={e => e.stopPropagation()}>
                      {canComplete(o.status) && (
                        <button className="ibtn" aria-label={'Complete ' + o.code} title="Mark Completed" disabled={busyId === o.id} onClick={() => complete(o)}><Icon d={P.tick} size={13} w={1.8} /></button>
                      )}
                      {boss && canEdit(o.status) && <button className="ibtn" aria-label={'Edit ' + o.code} title="Edit" onClick={() => openModal('edit', o)}><Icon d={P.pencil} size={13} /></button>}
                      {boss && canVoid(o.status) && <button className="ibtn del" aria-label={'Void ' + o.code} title="Void" onClick={() => openModal('void', o)}><Icon d="M8 14A6 6 0 108 2a6 6 0 000 12zM5.5 5.5l5 5M10.5 5.5l-5 5" size={13} /></button>}
                      {boss && canArchive(o.status) && <button className="ibtn" aria-label={'Archive ' + o.code} title="Archive" onClick={() => openModal('archive', o)}><Icon d={ARCHIVE} size={13} /></button>}
                    </div></td>
                  </tr>,
                  <tr key={'x' + o.id} className={'exprow' + (isOpen ? ' open' : '')}>
                    <td colSpan={7}><div className="expbox"><div className="expin"><div className="exppad">
                      <div className="expcol">
                        <div className="et">Items</div>
                        {o.lines.map(l => (
                          <div className="lineit" key={l.dishId}><span className="q num">{l.qty}×</span><span className="n">{l.name} <span style={{ color: 'var(--ink3)' }}>· {rm(l.price)} each</span></span><span className="p num">{rm(l.qty * l.price)}</span></div>
                        ))}
                        <div className="lineit" style={{ borderTop: '1px solid var(--stroke)' }}>
                          <span className="q"></span><span className="n" style={{ fontWeight: 700 }}>Total before tax</span><span className="p num" style={{ fontWeight: 700 }}>{rm(o.total)}</span>
                        </div>
                      </div>
                      <div className="expcol">
                        <div className="et">Ingredients deducted</div>
                        {o.stock.map(s => <div className="dedit" key={s.name}><span className="dot"></span><b>{s.name}</b> −{fmtQty(s.qty)} {s.unit}</div>)}
                        {!o.stock.length && (
                          <div className="reversed">
                            <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" style={{ flexShrink: 0 }}><path d="M6.5 3L3 6.5 6.5 10M3 6.5h7a3.5 3.5 0 010 7h-2" style={{ ...stroke(1.4) }} /></svg>
                            {o.voided ? 'Voided while Processing · its ingredients went back to stock.' : 'No ingredients are out of stock for this order.'}
                          </div>
                        )}
                        {o.stock.length > 0 && <div className="lognote">Recorded in the stock movement log</div>}
                        {o.reason && <div className="lognote">{o.voided ? 'Voided' : 'Edited'} · {o.reason}</div>}
                      </div>
                    </div></div></div></td>
                  </tr>,
                ];
              })}
            </tbody>
          </table>
          {!data.orders.length ? (
            <div className="empty">
              <div className="t">No orders yet</div>
              <div className="s">{boss ? 'Orders from the till appear here · open Sales feed to send sample orders.' : 'Orders from the till appear here.'}</div>
            </div>
          ) : !list.length && (
            <div className="empty"><div className="t">No orders found</div><div className="s">{rangeBad ? 'The From date must be on or before the To date.' : 'Try a different order number, dates or status.'}</div></div>
          )}
        </div>
      </section>

      {/* the audit trail (full view instead of the register) */}
      {view === 'audit' && (
        <AuditTimeline base="/api/orders" backLabel="Back to orders" subtitle="Every order taken in, edited, voided and archived, newest first." back={() => setView('register')} />
      )}

      {/* modals */}
      <div className={'overlay' + (modal.shown ? ' open' : '')} hidden={!modal.name} onClick={e => { if (e.target === e.currentTarget) modal.close(); }}>
        {modal.name === 'edit' && target && <EditModal order={target} dishes={data.dishes} close={modal.close} toast={toast} saved={(t, b) => changed(t, b, target.id)} />}
        {modal.name === 'void' && target && <VoidModal order={target} close={modal.close} voided={(t, b) => changed(t, b, target.id)} />}
        {modal.name === 'archive' && target && <ArchiveModal order={target} close={modal.close} archived={(t, b) => changed(t, b)} />}
        {modal.name === 'feed' && <FeedModal close={modal.close} toast={toast} changed={async () => { await load(); await loadDaily(day); }} />}
      </div>

      {toastEl}
    </>
  );
}

const ARCHIVE = 'M2.5 3.5h11v3h-11zM3.5 6.5v6h9v-6M6.5 9h3';

// ---------- edit an order (business owner / administrator) ----------

type Work = { dishId: string; name: string; price: number; qty: number };

function EditModal({ order, dishes, close, toast, saved }: {
  order: Order; dishes: Dish[]; close: () => void; toast: CardToast; saved: (title: string, body: string) => void;
}) {
  const [work, setWork] = useState<Work[]>(order.lines.map(l => ({ ...l })));
  const [query, setQuery] = useState('');
  const [listOpen, setListOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<{ editReason?: string; editLines?: string }>({});
  const [busy, setBusy] = useState(false);

  // − / + on a line: 1 to 999 units (remove the line with the bin); past 999 the error shows under the items
  function step(i: number, delta: number) {
    const next = work[i].qty + delta;
    if (next > MAX_UNITS) return setErrors(e => ({ ...e, editLines: 'An item can have between 1 and 999 units.' }));
    if (next < 1) return;
    setWork(w => w.map((l, k) => (k === i ? { ...l, qty: next } : l)));
    setErrors(e => ({ ...e, editLines: undefined }));
  }

  // pick a dish from the search list: one more if it's already on the order (a new item is sold at today's price)
  function add(d: Dish) {
    const i = work.findIndex(l => l.dishId === d.id);
    if (i >= 0) step(i, 1);
    else setWork([...work, { dishId: d.id, name: d.name, price: d.price, qty: 1 }]);
    setQuery('');
    setListOpen(false);
    setErrors(e => ({ ...e, editLines: undefined }));
  }

  async function save() {
    const local: typeof errors = {};
    const r = reasonError(reason);
    if (r) local.editReason = r;
    if (!work.length) local.editLines = 'An order needs at least one item · void it instead if nothing was sold.';
    setErrors(local);
    if (local.editReason || local.editLines) return document.getElementById(local.editReason ? 'amReason' : 'amAdd')?.focus();
    setBusy(true);
    const res = await send('PUT', '/' + order.id, { lines: work.map(l => ({ dishId: l.dishId, qty: l.qty })), reason });
    setBusy(false);
    if (!res.ok) {
      if (res.data.errors) return setErrors(res.data.errors);
      return toast('Not saved', res.data.error || 'Something went wrong. Try again.', 'err');
    }
    saved(res.data.message, 'The old ingredients went back, the new ones came out · the order is now Edited.');
  }

  const q = query.trim().toLowerCase();
  const hits = dishes.filter(d => !q || d.name.toLowerCase().includes(q));
  const total = work.reduce((s, l) => s + l.price * l.qty, 0);

  return (
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby="mAmendT">
      <div className="mh">
        <div>
          <h2 id="mAmendT">Edit {order.code}</h2>
          <div className="ms">{when(order.createdAt, false)} · {order.status}</div>
        </div>
        <CloseButton close={close} />
      </div>
      <div className="mb">
        <div>
          {work.map((l, i) => (
            <div className="amline" key={l.dishId}>
              <span className="n">{l.name}</span><span className="p num">{rm(l.price)} each</span>
              <span className="step">
                <button type="button" aria-label="Decrease" onClick={() => step(i, -1)}>−</button>
                <span className="sv num">{l.qty}</span>
                <button type="button" aria-label="Increase" onClick={() => step(i, 1)}>+</button>
              </span>
              <button type="button" className="rm" aria-label={'Remove ' + l.name} onClick={() => { setWork(w => w.filter((_, k) => k !== i)); setErrors(e => ({ ...e, editLines: undefined })); }}><Icon d={P.trash} size={13} /></button>
            </div>
          ))}
          {!work.length && <div className="amline" style={{ borderBottom: 'none', color: 'var(--ink3)', fontSize: 13 }}>No items left · add one below, or cancel.</div>}
          <div className="amline" style={{ borderBottom: 'none' }}>
            <span className="n" style={{ fontWeight: 700 }}>New total</span>
            <span className="p num" style={{ fontWeight: 700, fontSize: 13, color: 'var(--ink)' }}>{rm(total)}</span>
          </div>
        </div>
        <div className={'f' + (errors.editLines ? ' invalid' : '')} style={{ marginTop: 0 }}>
          <div className="combo">
            <input className="fld" id="amAdd" type="text" placeholder="+ Add item · search the menu…" autoComplete="off" aria-label="Add item"
              value={query} onChange={e => { setQuery(e.target.value); setListOpen(true); }} onFocus={() => setListOpen(true)}
              onBlur={() => setTimeout(() => setListOpen(false), 120)}
              onKeyDown={e => { if (e.key === 'Escape' && listOpen) { e.stopPropagation(); setListOpen(false); } }} />
            <div className="clist" hidden={!listOpen}>
              {hits.length
                ? hits.map(d => (
                  <button key={d.id} type="button" onMouseDown={e => { e.preventDefault(); add(d); }}>
                    <span>{d.name}{!d.available && <span style={{ color: 'var(--red)' }}> · unavailable</span>}</span><span className="cp num">{rm(d.price)}</span>
                  </button>
                ))
                : <div className="none">No menu item matches</div>}
            </div>
          </div>
          <p className="ferr">{errors.editLines}</p>
        </div>
        <div className={'f' + (errors.editReason ? ' invalid' : '')}><label htmlFor="amReason">Reason</label>
          <input className="fld" id="amReason" type="text" maxLength={255} placeholder="e.g. customer changed order, keyed in wrongly" value={reason}
            onChange={e => { setReason(e.target.value); setErrors(x => ({ ...x, editReason: undefined })); }} />
          <p className="ferr">{errors.editReason}</p>
        </div>
        <p className="micro">The old ingredients go back to stock first, then the new ones come out. If there isn’t enough stock, nothing changes.</p>
        <div className="mfoot">
          <button type="button" className="btn btn-ghost" onClick={close}>Cancel</button>
          <button type="button" className="btn btn-dark" disabled={busy} onClick={save}>
            {busy ? <><span className="spinner" aria-hidden="true" />Re-calculating stock…</> : 'Save changes'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------- void an order (business owner / administrator) ----------

function VoidModal({ order, close, voided }: { order: Order; close: () => void; voided: (title: string, body: string) => void }) {
  const [reason, setReason] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  async function confirm() {
    const e = reasonError(reason);
    setErr(e);
    if (e) return document.getElementById('voidReason')?.focus();
    setBusy(true);
    const r = await send('POST', `/${order.id}/void`, { reason });
    setBusy(false);
    if (!r.ok) return setErr(r.data.errors?.voidReason || r.data.error || 'Something went wrong. Try again.');
    voided(r.data.message, r.data.stockReturned
      ? 'Left out of sales and reports · its ingredients went back to stock.'
      : 'Left out of sales and reports · it was already made, so its ingredients stay used.');
  }

  return (
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby="mVoidT">
      <div className="mb" style={{ paddingTop: 24 }}>
        <div className="dlg-icon"><svg width="18" height="18" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 14A6 6 0 108 2a6 6 0 000 12zM5.5 5.5l5 5M10.5 5.5l-5 5" style={{ fill: 'none', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round' }} /></svg></div>
        <h2 id="mVoidT" style={{ margin: 0, fontFamily: 'var(--serif)', fontSize: 18, fontWeight: 700 }}>Void <span>{order.code}</span>?</h2>
        <p className="dlgp">This order will be <b>left out of sales and reports</b>. {order.status === 'Processing'
          ? <>It is still Processing, so its ingredients <b>go back to stock</b>.</>
          : <>It was already made, so its ingredients <b>stay used</b>.</>} The record stays in the history.</p>
        <div className={'f' + (err ? ' invalid' : '')}><label htmlFor="voidReason">Reason</label>
          <input className="fld" id="voidReason" type="text" maxLength={255} placeholder="e.g. customer cancelled, rung up twice" value={reason}
            onChange={e => { setReason(e.target.value); if (e.target.value.trim()) setErr(''); }} />
          <p className="ferr">{err}</p>
        </div>
        <div className="mfoot">
          <button className="btn btn-ghost" style={{ padding: '11px 20px', fontSize: 13 }} onClick={close}>Cancel</button>
          <button className="btn btn-red-solid" disabled={busy} onClick={confirm}>Void order</button>
        </div>
      </div>
    </div>
  );
}

// ---------- archive an order ----------

function ArchiveModal({ order, close, archived }: { order: Order; close: () => void; archived: (title: string, body: string) => void }) {
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  async function confirm() {
    setBusy(true);
    const r = await send('POST', `/${order.id}/archive`);
    setBusy(false);
    if (!r.ok) return setErr(r.data.error || 'Something went wrong. Try again.');
    archived(r.data.message, 'It leaves the active list · pick Archived in the status filter to see it.');
  }
  return (
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby="mArchT">
      <div className="mb" style={{ paddingTop: 24 }}>
        <div className="dlg-icon" style={{ background: 'var(--chip)', color: 'var(--ink2)' }}><Icon d={ARCHIVE} size={18} /></div>
        <h2 id="mArchT" style={{ margin: 0, fontFamily: 'var(--serif)', fontSize: 18, fontWeight: 700 }}>Archive {order.code}?</h2>
        <p className="dlgp">The order leaves the active list and can no longer be changed. Its sales and stock records stay as they are.</p>
        {err && <p className="ferr" style={{ display: 'block' }}>{err}</p>}
        <div className="mfoot">
          <button className="btn btn-ghost" style={{ padding: '11px 20px', fontSize: 13 }} onClick={close}>Cancel</button>
          <button className="btn btn-dark" disabled={busy} onClick={confirm}>Archive order</button>
        </div>
      </div>
    </div>
  );
}

// ---------- the sales feed (business owner / administrator) ----------

// what came through the feed lately, "check now", and sample orders standing in for the till
function FeedModal({ close, toast, changed }: { close: () => void; toast: CardToast; changed: () => Promise<void> }) {
  const [rows, setRows] = useState<FeedRow[] | null>(null);
  const [count, setCount] = useState('3');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');

  async function loadFeed() {
    const r = await send('GET', '/feed');
    if (r.ok) setRows(r.data.feed);
  }
  useEffect(() => { loadFeed(); }, []);

  // say what happened: how many were taken in, and why any were refused
  async function report(r: { ok: boolean; data: any }, sent?: number) {
    await loadFeed();
    await changed();
    if (!r.ok) return setErr(r.data.errors?.sampleCount || r.data.error || 'Something went wrong. Try again.');
    const refused: { orderNo: string; reason: string }[] = r.data.rejected ?? [];
    const head = sent !== undefined ? `${plural(sent, 'sample order')} sent` : 'Feed checked';
    toast(head, `${plural(r.data.accepted ?? 0, 'order')} taken in${refused.length ? ` · ${refused.length} refused: ${refused.map(x => `${x.orderNo} ${x.reason}`).join(' · ')}` : ''}.`, refused.length ? 'err' : 'ok');
  }

  async function processNow() {
    setErr(''); setBusy('p');
    const r = await send('POST', '/feed/process');
    setBusy('');
    await report(r);
  }

  async function sample() {
    const n = Number(count);
    if (!/^\d+$/.test(count.trim()) || n < 1 || n > 20) return setErr('Choose 1 to 20 orders');
    setErr(''); setBusy('s');
    const r = await send('POST', '/feed/sample', { count: n });
    setBusy('');
    await report(r, n);
  }

  return (
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby="mFeedT" style={{ width: 640 }}>
      <div className="mh">
        <div><h2 id="mFeedT">Sales feed</h2><div className="ms">The till writes orders into the order_intake table · they are taken in every 10 seconds.</div></div>
        <CloseButton close={close} />
      </div>
      <div className="mb">
        <div style={{ display: 'flex', gap: 12, alignItems: 'flex-end', marginTop: -10 }}>
          <div className={'f' + (err ? ' invalid' : '')} style={{ flex: 1 }}><label htmlFor="sampleCount">Sample orders to send</label>
            <input className="fld" id="sampleCount" type="text" inputMode="numeric" maxLength={2} value={count} onChange={e => { setCount(e.target.value); setErr(''); }} />
            <p className="ferr">{err}</p></div>
          <div className="f" style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn-dark" disabled={!!busy} onClick={sample}>{busy === 's' ? <><span className="spinner" aria-hidden="true" />Sending…</> : 'Send sample orders'}</button>
            <button type="button" className="btn btn-ghost" disabled={!!busy} onClick={processNow}>{busy === 'p' ? <><span className="spinner" aria-hidden="true" />Checking…</> : 'Check the feed now'}</button>
          </div>
        </div>
        <p className="micro">Sample orders use menu items that are available now, at their selling price, as a stand-in for the till.</p>
        <div className="et" style={{ marginTop: 10, fontSize: 11, fontWeight: 700, color: 'var(--ink3)' }}>Latest from the feed</div>
        <div style={{ maxHeight: 300, overflow: 'auto' }}>
          {(rows ?? []).map((x, i) => (
            <div className="lineit" key={i}>
              <span className="q num" style={{ width: 92 }}>{x.orderNo}</span>
              <span className="n">{x.status === 'Rejected' ? <span style={{ color: 'var(--red)' }}>Refused · {x.result}</span> : x.status === 'Accepted' ? `Taken in · ${plural(Number(x.lineCount), 'item')}` : 'Waiting'}</span>
              <span className="p" style={{ color: 'var(--ink3)', fontSize: 11 }}>{when(x.at, false)}</span>
            </div>
          ))}
          {rows && !rows.length && <div className="lineit"><span className="n" style={{ color: 'var(--ink3)' }}>Nothing has come through the feed yet.</span></div>}
        </div>
        <div className="mfoot"><button type="button" className="btn btn-ghost" onClick={close}>Close</button></div>
      </div>
    </div>
  );
}
