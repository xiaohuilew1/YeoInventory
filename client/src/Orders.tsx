// Orders: record, edit, complete and void orders; completing takes recipe amounts out of stock.
// Markup, CSS and copy follow design/orders.html; everything is read from and saved to the API.
import { useEffect, useState } from 'react';
import type { CSSProperties } from 'react';
import { api, User } from './api';
import { call, rm, when, firstName, useModal, useCardToast, CardToast, AuditTimeline, CloseButton, Count, Icon, P, stroke } from './ui';
import { fmtQty } from '../../shared/ingredients';
import { editStatuses, reasonError, MAX_UNITS } from '../../shared/orders';
import type { OrderStatus } from '../../shared/codes';

// ids follow the data dictionary: O0000001 (order), ORD-0001 (its number), M0001 (menu item);
// status is the stored word: Processing, Completed, Amended, Voided or Archived
type Line = { dishId: string; name: string; price: number; qty: number };
type Order = {
  id: string; code: string; status: OrderStatus; deducted: boolean;
  reason: string | null; createdAt: string; byName: string; lines: Line[]; stock: { name: string; unit: string; qty: number }[];
};
type Dish = { id: string; name: string; price: number };
type Data = { orders: Order[]; dishes: Dish[] };

// call the orders API
const send = (method: string, path: string, body?: object) => call('/api/orders', method, path, body);

// ---------- helpers ----------

// an order is Archived (read-only) when its status says so, or once it is from an earlier year
const isArchived = (o: Order) => o.status === 'Archived' || new Date(o.createdAt.replace(' ', 'T')).getFullYear() < new Date().getFullYear();

// the badge for an order: [label, css class]
function badgeOf(o: Order): [string, string] {
  if (isArchived(o)) return ['Archived', 'arch'];
  const cls: Record<OrderStatus, string> = { Processing: 'proc', Completed: 'done', Amended: 'amd', Voided: 'void', Archived: 'arch' };
  return [o.status, cls[o.status]];
}

// order total
const totalOf = (lines: { price: number; qty: number }[]) => lines.reduce((s, l) => s + l.price * l.qty, 0);

// "2× Nasi lemak, 1× Teh tarik +2 more"
function summary(o: Order) {
  const parts = o.lines.map(l => `${l.qty}× ${l.name}`);
  return parts.length > 2 ? parts.slice(0, 2).join(', ') + ' +' + (parts.length - 2) + ' more' : parts.join(', ');
}

// is a saved time inside the chosen date pill? (weeks start on Monday)
function inRange(at: string, range: string) {
  const d = new Date(at.replace(' ', 'T')), now = new Date();
  if (range === 'today') return d.toDateString() === now.toDateString();
  if (range === 'week') {
    const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
    return d >= monday;
  }
  if (range === 'month') return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
  return d.getFullYear() === now.getFullYear();
}

// is a saved time today?
const isToday = (at: string) => inRange(at, 'today');

export default function Orders({ me }: { me: User }) {
  const [data, setData] = useState<Data | null>(null);
  const [filter, setFilter] = useState({ q: '', range: 'today', status: 'all' });
  const [openRows, setOpenRows] = useState<Record<string, boolean>>({});
  const [view, setView] = useState<'register' | 'audit'>('register');
  const [freshId, setFreshId] = useState<string | null>(null); // the order just recorded (slides in)
  const modal = useModal<'new' | 'edit' | 'void'>();
  const [targetId, setTargetId] = useState<string | null>(null);
  const { toast, el: toastEl } = useCardToast();

  // load the signed-in user and the orders
  async function load() {
    const r = await send('GET', '');
    if (r.ok) setData(r.data);
    return r.data as Data;
  }
  useEffect(() => {
    load();
  }, []);

  // entrance animation once the page has its data
  const ready = !!(me && data);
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

  // open a modal about an order (or none, for a new order)
  function openModal(name: 'new' | 'edit' | 'void', o: Order | null = null) {
    setTargetId(o?.id ?? null);
    modal.open(name);
  }

  // ---------- what the page shows ----------

  // tiles: today's orders, sales of today's completed orders, deductions logged today, voided today
  const today = data.orders.filter(o => isToday(o.createdAt));
  const sold = today.filter(o => o.deducted);
  const sales = sold.reduce((s, o) => s + totalOf(o.lines), 0);
  const deductions = sold.reduce((s, o) => s + o.stock.length, 0);
  const voided = today.filter(o => o.status === 'Voided').length;

  // the rows that pass the search, the date pill and the status filter
  const CODES: Record<string, OrderStatus> = { proc: 'Processing', done: 'Completed', amd: 'Amended', void: 'Voided' };
  const list = data.orders.filter(o => {
    if (filter.status === 'arch') return isArchived(o);
    if (isArchived(o) || !inRange(o.createdAt, filter.range)) return false;
    if (filter.status !== 'all' && o.status !== CODES[filter.status]) return false;
    const q = filter.q.trim().toLowerCase();
    return !q || `${o.code} ${o.lines.map(l => `${l.qty}× ${l.name}`).join(', ')}`.toLowerCase().includes(q);
  });

  return (
    <>

      {/* page header */}
      <div className="phead">
        <div>
          <div className="crumb">{me.companyName} · <b>Orders</b></div>
          <h1>Orders</h1>
          <p className="sub">Every completed order deducts its ingredients from stock.</p>
        </div>
        <div className="cta"><button className="btn btn-dark" onClick={() => openModal('new')}>+ Record new order</button></div>
      </div>

      {/* tiles */}
      <div className="tiles">
        <div className="tile glassP" style={{ '--d': '.08s' } as CSSProperties}><div className="l">Orders today</div><div className="v num"><Count to={today.length} ms={1200} /></div><div className="s">recorded by staff</div></div>
        <div className="tile glassP" style={{ '--d': '.14s' } as CSSProperties}><div className="l">Sales value today</div><div className="v num"><Count to={sales} ms={1200} format={rm} /></div><div className="s">completed orders</div></div>
        <div className="tile glassP" style={{ '--d': '.2s' } as CSSProperties}><div className="l">Ingredients deducted today</div><div className="v num"><Count to={deductions} ms={1200} /></div><div className="s">deductions logged</div></div>
        <div className="tile glassP" style={{ '--d': '.26s' } as CSSProperties}><div className="l">Voided orders</div><div className="v red num"><Count to={voided} ms={1200} /></div><div className="s">excluded from usage</div></div>
      </div>

      {/* the register */}
      <section className="register glassP" style={{ '--d': '.32s' } as CSSProperties} hidden={view !== 'register'}>
        <div className="rhead">
          <div className="search-tbl">
            <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true"><path d={P.search} style={stroke(1.5)} /></svg>
            <input type="text" placeholder="Search orders…" aria-label="Search orders" value={filter.q} onChange={e => setFilter({ ...filter, q: e.target.value })} />
          </div>
          <div className="datepills" role="group" aria-label="Date range">
            {[['today', 'Today'], ['week', 'This week'], ['month', 'This month'], ['year', 'This year']].map(([key, label]) => (
              <button key={key} aria-pressed={filter.range === key} onClick={() => setFilter({ ...filter, range: key })}>{label}</button>
            ))}
          </div>
          <select className="selp" aria-label="Filter by status" value={filter.status} onChange={e => setFilter({ ...filter, status: e.target.value })}>
            <option value="all">All statuses</option>
            <option value="proc">Processing</option>
            <option value="done">Completed</option>
            <option value="amd">Amended</option>
            <option value="void">Voided</option>
            <option value="arch">Archived</option>
          </select>
          <button type="button" className="btn btn-ghost" style={{ marginLeft: 'auto', padding: '10px 16px', fontSize: 13 }} onClick={() => setView('audit')}>
            <Icon d={P.clock} size={13} />View audit trail
          </button>
        </div>
        <div className="tblwrap">
          <table aria-label="Order register">
            <thead><tr>
              <th>Order ID</th><th>Items</th><th>Total</th><th>Date &amp; time</th><th>Recorded by</th><th>Status</th><th style={{ textAlign: 'right' }}>Actions</th>
            </tr></thead>
            {/* a new key when the date pill or status changes replays the row animation, like the mock */}
            <tbody key={filter.range + filter.status}>
              {list.flatMap((o, idx) => {
                const [badge, cls] = badgeOf(o), isOpen = !!openRows[o.id], locked = isArchived(o) || o.status === 'Voided';
                return [
                  <tr key={o.id} className={'ordrow' + (isOpen ? ' open' : '') + (o.status === 'Voided' ? ' voided' : '') + (o.id === freshId ? ' fresh' : '')}
                    style={{ '--rd': (o.id === freshId ? 0 : idx * 0.05).toFixed(2) + 's' } as CSSProperties} aria-expanded={isOpen}
                    onClick={() => setOpenRows(r => ({ ...r, [o.id]: !r[o.id] }))}>
                    <td><span className="oid"><svg className="chev" width="11" height="11" viewBox="0 0 16 16" aria-hidden="true"><path d={P.chev} style={stroke(1.6)} /></svg>{o.code}</span></td>
                    <td><div className="items">{summary(o)}</div></td>
                    <td className="num" style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>{rm(totalOf(o.lines))}</td>
                    <td style={{ fontSize: 13, color: 'var(--ink2)', whiteSpace: 'nowrap' }}>{when(o.createdAt, false)}</td>
                    <td><span className="srcbadge">{firstName(o.byName)}</span></td>
                    <td><span className={'badge ' + cls}><i></i>{badge}</span></td>
                    <td><div className="acts">
                      {!locked && <>
                        <button className="ibtn" aria-label={'Edit ' + o.code} onClick={e => { e.stopPropagation(); openModal('edit', o); }}><Icon d={P.pencil} size={13} /></button>
                        <button className="ibtn del" aria-label={'Void ' + o.code} onClick={e => { e.stopPropagation(); openModal('void', o); }}><Icon d={P.trash} size={13} /></button>
                      </>}
                    </div></td>
                  </tr>,
                  <tr key={'x' + o.id} className={'exprow' + (isOpen ? ' open' : '')}>
                    <td colSpan={7}><div className="expbox"><div className="expin"><div className="exppad">
                      <div className="expcol">
                        <div className="et">Line items</div>
                        {o.lines.map(l => (
                          <div className="lineit" key={l.dishId}><span className="q num">{l.qty}×</span><span className="n">{l.name}</span><span className="p num">{rm(l.qty * l.price)}</span></div>
                        ))}
                        <div className="lineit" style={{ borderTop: '1px solid var(--stroke)' }}>
                          <span className="q"></span><span className="n" style={{ fontWeight: 700 }}>Total</span><span className="p num" style={{ fontWeight: 700 }}>{rm(totalOf(o.lines))}</span>
                        </div>
                      </div>
                      <div className="expcol">
                        <div className="et">Stock deducted</div>
                        {o.status === 'Voided' ? (
                          <div className="reversed">
                            <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" style={{ flexShrink: 0 }}><path d="M6.5 3L3 6.5 6.5 10M3 6.5h7a3.5 3.5 0 010 7h-2" style={{ ...stroke(1.4) }} /></svg>
                            Deductions reversed · nothing counted toward usage.
                          </div>
                        ) : <>
                          {o.stock.map(s => <div className="dedit" key={s.name}><span className="dot"></span><b>{s.name}</b> −{fmtQty(s.qty)} {s.unit}</div>)}
                          <div className="lognote">{o.deducted ? 'Recorded in stock movement log' : 'Deducted from stock when the order is marked Completed'}</div>
                          {o.status === 'Amended' && o.reason && <div className="lognote">Amended: {o.reason}</div>}
                        </>}
                      </div>
                    </div></div></div></td>
                  </tr>,
                ];
              })}
            </tbody>
          </table>
          {/* empty states: nothing recorded yet, or nothing matches the filters */}
          {!data.orders.length ? (
            <div className="empty">
              <div className="t">No orders yet</div>
              <div className="s">Record your first order</div>
              <button className="btn btn-dark" style={{ marginTop: 16 }} onClick={() => openModal('new')}>+ Record new order</button>
            </div>
          ) : !list.length && (
            <div className="empty"><div className="t">No orders match</div><div className="s">Try a different search, range or status.</div></div>
          )}
        </div>
      </section>

      {/* the audit trail (full view instead of the register) */}
      {view === 'audit' && (
        <AuditTimeline base="/api/orders" backLabel="Back to orders" subtitle="Every add, edit and cancel on this register, newest first." back={() => setView('register')} />
      )}

      {/* modals */}
      <div className={'overlay' + (modal.shown ? ' open' : '')} hidden={!modal.name} onClick={e => { if (e.target === e.currentTarget) modal.close(); }}>
        {(modal.name === 'new' || (modal.name === 'edit' && target)) && (
          <OrderModal order={modal.name === 'edit' ? target : null} dishes={data.dishes} me={me} close={modal.close} toast={toast}
            saved={async (title, body, newId) => {
              await load();
              if (newId) { setFreshId(newId); setFilter(f => ({ ...f, range: 'today' })); }
              modal.close();
              toast(title, body);
            }} />
        )}
        {modal.name === 'void' && target && (
          <VoidModal order={target} close={modal.close} voided={async (title, body) => {
            await load();
            setOpenRows(r => ({ ...r, [target.id]: true })); // show the reversed panel
            modal.close();
            toast(title, body);
          }} />
        )}
      </div>

      {toastEl}
    </>
  );
}

// ---------- record / edit an order ----------

type Work = { dishId: string; name: string; price: number; qty: number };

function OrderModal({ order, dishes, me, close, toast, saved }: {
  order: Order | null; dishes: Dish[]; me: User; close: () => void; toast: CardToast;
  saved: (title: string, body: string, newId?: string) => void;
}) {
  const [work, setWork] = useState<Work[]>(order ? order.lines.map(l => ({ ...l })) : []);
  const [query, setQuery] = useState('');
  const [listOpen, setListOpen] = useState(false);
  const [status, setStatus] = useState<string>(order ? order.status : 'Processing');
  const [reason, setReason] = useState('');
  const [reasonErr, setReasonErr] = useState('');
  const [busy, setBusy] = useState(false);

  // − / + on a line: 0 to 99 units (a line at 0 is dropped when saving)
  function step(i: number, delta: number) {
    const next = work[i].qty + delta;
    if (next > MAX_UNITS) return toast('Quantity limit', 'An item can have between 1 and 999 units.', 'err');
    setWork(w => w.map((l, k) => (k === i ? { ...l, qty: Math.max(0, next) } : l)));
  }

  // pick a dish from the search list: one more if it's already on the order
  function add(d: Dish) {
    const i = work.findIndex(l => l.dishId === d.id);
    if (i >= 0) step(i, 1);
    else setWork([...work, { dishId: d.id, name: d.name, price: d.price, qty: 1 }]);
    setQuery('');
    setListOpen(false);
  }

  // save: a reason (when editing) and at least one item, then the API
  async function save() {
    const rErr = order ? reasonError(reason) : '';
    setReasonErr(rErr);
    if (rErr) return document.getElementById('amReason')?.focus();
    const lines = work.filter(l => l.qty > 0).map(l => ({ dishId: l.dishId, qty: l.qty }));
    if (!lines.length) return toast('Nothing to save', 'An order needs at least one item · void it instead if nothing was sold.', 'err');

    setBusy(true);
    const r = order
      ? await send('PUT', '/' + order.id, { lines, status, reason })
      : await send('POST', '', { lines });
    setBusy(false);
    if (!r.ok) return toast('Not saved', r.data.error || 'Something went wrong. Try again.', 'err');
    if (!order) return saved(`Order ${r.data.code} recorded`, 'Saved as Processing · stock is deducted when it is marked Completed.', r.data.id);
    saved(`${r.data.code} updated`, r.data.stockChanged
      ? 'Stock re-calculated from the corrected items and recorded in the movement log.'
      : `Saved as ${r.data.status}.`);
  }

  const q = query.trim().toLowerCase();
  const hits = dishes.filter(d => !q || d.name.toLowerCase().includes(q));

  return (
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby="mAmendT">
      <div className="mh">
        <div>
          <h2 id="mAmendT">{order ? 'Edit order' : 'Record new order'}</h2>
          <div className="ms">{order ? `${order.code} · ${when(order.createdAt, false)}` : `Recorded by ${firstName(me.name)}`}</div>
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
              <button type="button" className="rm" aria-label={'Remove ' + l.name} onClick={() => setWork(w => w.filter((_, k) => k !== i))}><Icon d={P.trash} size={13} /></button>
            </div>
          ))}
          {!work.length && (
            <div className="amline" style={{ borderBottom: 'none', color: 'var(--ink3)', fontSize: 13 }}>
              {order ? 'No items left · add one below, or cancel.' : 'No items yet · search the menu below.'}
            </div>
          )}
          <div className="amline" style={{ borderBottom: 'none' }}>
            <span className="n" style={{ fontWeight: 700 }}>New total</span>
            <span className="p num" style={{ fontWeight: 700, fontSize: 13, color: 'var(--ink)' }}>{rm(totalOf(work))}</span>
          </div>
        </div>
        <div className="combo">
          <input className="fld" id="amAdd" type="text" placeholder="+ Add item · search the menu…" autoComplete="off" aria-label="Add item"
            value={query} onChange={e => { setQuery(e.target.value); setListOpen(true); }} onFocus={() => setListOpen(true)}
            onBlur={() => setTimeout(() => setListOpen(false), 120)}
            onKeyDown={e => { if (e.key === 'Escape' && listOpen) { e.stopPropagation(); setListOpen(false); } }} />
          <div className="clist" hidden={!listOpen}>
            {hits.length
              ? hits.map(d => (
                <button key={d.id} type="button" onMouseDown={e => { e.preventDefault(); add(d); }}>
                  <span>{d.name}</span><span className="cp num">{rm(d.price)}</span>
                </button>
              ))
              : <div className="none">No menu item matches</div>}
          </div>
        </div>
        {order && <>
          <div className="f" style={{ marginTop: 14 }}><label htmlFor="amStatus">Status</label>
            <select className="fld" id="amStatus" value={status} onChange={e => setStatus(e.target.value)}>
              {editStatuses.map(s => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
          <div className={'f' + (reasonErr ? ' invalid' : '')}><label htmlFor="amReason">Reason</label>
            <input className="fld" id="amReason" type="text" placeholder="e.g. customer changed order, keyed in wrongly" value={reason}
              onChange={e => { setReason(e.target.value); if (e.target.value.trim()) setReasonErr(''); }} />
            <p className="ferr">{reasonErr}</p>
          </div>
          <p className="micro">Stock will be re-calculated from the corrected quantities.</p>
        </>}
        <div className="mfoot">
          <button type="button" className="btn btn-ghost" onClick={close}>Cancel</button>
          <button type="button" className="btn btn-dark" disabled={busy} onClick={save}>
            {busy ? <><span className="spinner" aria-hidden="true" />{order ? 'Re-calculating stock…' : 'Saving…'}</> : order ? 'Save changes' : 'Record order'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------- void an order ----------

function VoidModal({ order, close, voided }: { order: Order; close: () => void; voided: (title: string, body: string) => void }) {
  const [reason, setReason] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  // void with a reason; stock the order took out goes back
  async function confirm() {
    const e = reasonError(reason);
    setErr(e);
    if (e) return document.getElementById('voidReason')?.focus();
    setBusy(true);
    const r = await send('POST', `/${order.id}/void`, { reason });
    setBusy(false);
    if (!r.ok) return setErr(r.data.errors?.voidReason || r.data.error || 'Something went wrong. Try again.');
    voided(`${r.data.code} voided`, r.data.stockReturned
      ? 'Excluded from sales · its ingredient deductions have been reversed.'
      : 'Excluded from sales.');
  }

  return (
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby="mVoidT">
      <div className="mb" style={{ paddingTop: 24 }}>
        <div className="dlg-icon"><svg width="18" height="18" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 14A6 6 0 108 2a6 6 0 000 12zM5.5 5.5l5 5M10.5 5.5l-5 5" style={{ fill: 'none', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round' }} /></svg></div>
        <h2 id="mVoidT" style={{ margin: 0, fontFamily: 'var(--serif)', fontSize: 18, fontWeight: 700 }}>Void <span>{order.code}</span>?</h2>
        <p className="dlgp">This order will be <b>excluded from sales</b> and its ingredient deductions will be <b>reversed</b>. The record stays in the register for your audit trail.</p>
        <div className={'f' + (err ? ' invalid' : '')}><label htmlFor="voidReason">Reason</label>
          <input className="fld" id="voidReason" type="text" placeholder="e.g. customer changed order, keyed in wrongly" value={reason}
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
