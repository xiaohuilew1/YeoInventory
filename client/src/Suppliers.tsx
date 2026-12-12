// Suppliers & restocking (business owner and administrators): the low ingredients and the draft purchase orders the
// system makes for them, purchase orders (Draft → Awaiting Approval → Approved → Received, or Rejected / Cancelled
// with a reason), the supplier directory and the audit trail. Markup, CSS and copy follow design/suppliers.html.
// General staff see only the supplier directory, to look a supplier up (StaffDirectory).
import { useEffect, useRef, useState } from 'react';
import type { ClipboardEvent, CSSProperties } from 'react';
import { User } from './api';
import { call, rm, fmtDate, firstName, useModal, useLeave, changed, layerOpen, useCardToast, CardToast, AuditTimeline, Empty, Field, CloseButton, Icon, P, stroke, typed } from './ui';
import type { Guard } from './ui';
import { Form, hasErrors, cleanText, noSpaces } from '../../shared/validate';
import { fmtQty, todayIso, expiryWithQty } from '../../shared/ingredients';
import { checkSupplier, cleanSupplier, checkPoLines, expectedError, lastDelivery, lineAmount, paymentTerms, poTotal, poReasonError, suggestedQty, suggestionWorking } from '../../shared/suppliers';
import { leadLabel, PO_STATUS, type PoStatus } from '../../shared/codes';
import PhoneInput, { splitPhone } from './PhoneInput';
import { showPhone } from '../../shared/countries';
import { plainNumber, sameName, lastExpiry } from '../../shared/schemas';
import { Combo } from './Combo';
import { DatePicker, tomorrow } from './DatePicker';
import { METHOD_LABEL, type Method, type Suggestion } from '../../shared/forecast';

// ids follow the data dictionary: S0001 (supplier), I0001 (ingredient), PO000001 (purchase order, numbered PO######)
type PoLine = { ingredientId: string; name: string; unit: string; qty: number; received: number; price: number; working: string; method: Method };
type Po = {
  id: string; code: string; status: PoStatus; reason: string | null; createdAt: string; expected: string | null; decidedAt: string | null;
  total: number; supplierId: string; supplier: string; contact: string | null; phone: string; supplierEmail: string; leadTime: number; terms: string;
  byName: string | null; submittedBy: string | null; decidedBy: string | null; lines: PoLine[];
};
type Supplier = {
  id: string; name: string; contact: string; phone: string; email: string; leadTime: number; terms: string; archived: boolean;
  openPos: number; allPos: number; ingredients: { id: string; name: string; unit: string; price: number; archived: boolean }[];
};
type Low = {
  id: string; name: string; unit: string; stock: number; min: number; level: 'crit' | 'low'; supplier: string; supplierArchived: boolean;
  poId: string | null; poCode: string | null; poStatus: PoStatus | null; suggestion: Suggestion;
};
// a low ingredient comes with its suggestion (the forecast quantity and how it was worked out)
type Ing = { id: string; name: string; unit: string; price: number; supplierId: string; stock: number; min: number; suggestion?: Suggestion };
type Data = {
  pos: Po[]; suppliers: Supplier[]; low: Low[]; ingredients: Ing[];
  company: { name: string; address: string; phone: string; email: string }; isOwner: boolean;
};
type ModalName = 'po' | 'sup' | 'delsup' | 'archsup' | 'pdf' | 'recv' | 'cancel';

// call the suppliers API
const send = (method: string, path: string, body?: object) => call('/api/suppliers', method, path, body);

// the badge class of each status
const BADGE: Record<PoStatus, string> = {
  Draft: 'draft', 'Awaiting Approval': 'await', Approved: 'conf', Rejected: 'rej', Received: 'recv', Cancelled: 'canc',
};
const StatusBadge = ({ s }: { s: PoStatus }) => <span className={'stbadge ' + BADGE[s]}><i></i>{s}</span>;

// "Chicken breast · 15 kg +1 more"
const poSummary = (p: Po) => !p.lines.length ? 'No items'
  : `${p.lines[0].name} · ${fmtQty(p.lines[0].qty)} ${p.lines[0].unit}` + (p.lines.length > 1 ? ` +${p.lines.length - 1} more` : '');

// a line counts as received once something was received on it (each ingredient's line is received once)
const isReceived = (l: PoLine) => l.received > 0;

// a date some days from today, as YYYY-MM-DD (local time)
function plusDays(days: number) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toLocaleDateString('en-CA');
}

// who did it: a first name, or System for what the system did
const who = (name: string | null) => (!name ? 'System' : name === 'System' ? 'System' : firstName(name));

const chev = <svg className="chev" width="11" height="11" viewBox="0 0 16 16" aria-hidden="true"><path d={P.chev} style={stroke(1.6)} /></svg>;

// general staff only look suppliers up; the business owner and administrators get the whole page
export default function Suppliers({ me }: { me: User }) {
  return me.kind === 'GS' ? <StaffDirectory me={me} /> : <Purchasing me={me} />;
}

function Purchasing({ me }: { me: User }) {
  const [data, setData] = useState<Data | null>(null);
  // ?tab=po opens purchase orders; ?po=PO000004 (a notification's link) also opens that purchase order
  const linked = useRef(new URLSearchParams(location.search).get('po'));
  const [tab, setTab] = useState<'low' | 'po' | 'dir'>(new URLSearchParams(location.search).get('tab') === 'po' || linked.current ? 'po' : 'low');
  const [switched, setSwitched] = useState(false);           // the tab panel fades in after a switch
  const [view, setView] = useState<'main' | 'audit'>('main');
  const [openRows, setOpenRows] = useState<Record<string, boolean>>({});
  // the text in the purchase order Status and Supplier filter boxes (empty: no filter)
  const [poFilter, setPoFilter] = useState({ status: '', supplier: '' });
  const [dirFilter, setDirFilter] = useState({ q: '', show: 'active' });
  const [busy, setBusy] = useState('');                       // which row button shows a spinner
  const modal = useModal<ModalName>();
  const [targetId, setTargetId] = useState<string | null>(null); // the PO or supplier the open modal is about
  const { toast, el: toastEl } = useCardToast();

  // load the page data
  async function load() {
    const r = await send('GET', '');
    if (r.ok) setData(r.data);
  }
  useEffect(() => { load(); }, []);
  // another window may have received or changed a purchase order: load again when this tab is shown again
  useEffect(() => {
    const onShow = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', onShow);
    return () => document.removeEventListener('visibilitychange', onShow);
  }, []);

  // open the purchase order a notification links to, once the page has its data
  useEffect(() => {
    const p = linked.current && data?.pos.find(x => x.code === linked.current);
    if (!p) return;
    linked.current = null;
    openModal('pdf', p.id);
  }, [data]);

  // entrance animation once the page has its data
  const ready = !!data;
  useEffect(() => {
    if (!ready) return;
    document.documentElement.classList.add('anim');
    const t = setTimeout(() => document.documentElement.classList.remove('anim'), 2200);
    return () => clearTimeout(t);
  }, [ready]);

  // Escape leaves the open modal (a popup over it closes by itself first; a form with changes asks first)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && modal.name && !layerOpen()) modal.leave(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  if (!data) return null;
  const po = data.pos.find(p => p.id === targetId) ?? null;
  const sup = data.suppliers.find(s => s.id === targetId) ?? null;
  const toggleRow = (key: string) => setOpenRows(r => ({ ...r, [key]: !r[key] }));
  const today = todayIso();

  // open a modal about a PO or supplier (or nothing)
  function openModal(name: ModalName, id: string | null = null) {
    setTargetId(id);
    modal.open(name);
  }

  // switch tabs
  function showTab(t: 'low' | 'po' | 'dir') {
    setTab(t);
    setSwitched(true);
  }

  // submit a Draft (or send a Rejected one again) straight from the row
  async function submit(p: Po) {
    setBusy('submit' + p.id);
    const r = await send('POST', `/po/${p.id}/submit`);
    await load();
    setBusy('');
    if (!r.ok) return toast('Not submitted', r.data.error || 'Something went wrong. Try again.', 'err');
    toast(r.data.message, 'Waiting for the business owner to approve.');
  }

  // archive or restore a supplier
  async function setArchived(s: Supplier) {
    const r = await send('POST', `/directory/${s.id}/${s.archived ? 'restore' : 'archive'}`);
    if (!r.ok) return toast('Not changed', r.data.error || 'Something went wrong. Try again.', 'err');
    await load();
    toast(r.data.message, s.archived ? 'Its low ingredients go on a draft again.' : 'It can’t get new purchase orders until restored.');
  }

  // a modal finished: reload, close it, confirm with a toast
  async function done(title: string, body: string) {
    await load();
    modal.close();
    toast(title, body);
  }

  // ---------- what the page shows ----------

  const count = (s: PoStatus) => data.pos.filter(p => p.status === s).length;
  const late = data.pos.filter(p => p.status === 'Approved' && p.expected && p.expected < today).length;
  const pos = data.pos.filter(p => (!poFilter.status || sameName(p.status, poFilter.status)) && (!poFilter.supplier || sameName(p.supplier, poFilter.supplier)));
  const dq = dirFilter.q.trim().toLowerCase();
  const suppliers = data.suppliers.filter(s => (dirFilter.show === 'archived' ? s.archived : !s.archived) && (!dq || s.name.toLowerCase().includes(dq)));
  const activeSuppliers = data.suppliers.filter(s => !s.archived);

  return (
    <>

      {/* page header */}
      <div className="phead">
        <div>
          <div className="crumb">{me.companyName} · <b>Suppliers</b></div>
          <h1>Suppliers &amp; restocking</h1>
          <p className="sub">Low ingredients go on a draft purchase order by themselves · track every order until it arrives.</p>
        </div>
        <div className="cta">
          <button className="btn btn-ghost" onClick={() => openModal('sup')}>+ Add supplier</button>
          {/* only an administrator makes a purchase order by hand */}
          {!data.isOwner && <button className="btn btn-dark" onClick={() => openModal('po')}>+ New purchase order</button>}
        </div>
      </div>

      {/* tiles */}
      <div className="tiles">
        <div className="tile glassP" style={{ '--d': '.04s' } as CSSProperties}><div className="l">Items to restock</div><div className="v num">{data.low.length}</div><div className="s">at or below their minimum level</div></div>
        <div className="tile glassP" style={{ '--d': '.1s' } as CSSProperties}><div className="l">Drafts</div><div className="v num">{count('Draft')}</div><div className="s">ready to check and submit</div></div>
        <div className="tile glassP" style={{ '--d': '.16s' } as CSSProperties}><div className="l">Awaiting approval</div><div className="v num" style={{ color: 'var(--amber)' }}>{count('Awaiting Approval')}</div><div className="s">{data.isOwner ? 'waiting for your decision' : 'waiting for the business owner'}</div></div>
        <div className="tile glassP" style={{ '--d': '.22s' } as CSSProperties}><div className="l">Approved · arriving</div><div className="v num">{count('Approved')}</div><div className="s">{late ? `${late} past the expected date` : 'record the delivery when it comes'}</div></div>
      </div>

      {/* tabs */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginTop: 18 }} hidden={view !== 'main'}>
        <div className="tabsbar anim" role="tablist" aria-label="Suppliers sections" style={{ '--d': '.28s', marginTop: 0 } as CSSProperties}>
          <button role="tab" aria-selected={tab === 'low'} onClick={() => showTab('low')}>Low stock</button>
          <button role="tab" aria-selected={tab === 'po'} onClick={() => showTab('po')}>Purchase orders</button>
          <button role="tab" aria-selected={tab === 'dir'} onClick={() => showTab('dir')}>Supplier directory</button>
        </div>
        <button type="button" className="btn btn-ghost" style={{ marginLeft: 'auto', padding: '10px 16px', fontSize: 13 }} onClick={() => setView('audit')}>
          <Icon d={P.clock} size={13} />View audit trail
        </button>
      </div>

      {view === 'main' && (
        <div className="panes">
          {/* tab 1: low ingredients and the purchase order each one is on */}
          {tab === 'low' && (
            <div className={'panel tcard glassP' + (switched ? ' fadein' : '')} role="tabpanel" style={{ '--d': '.34s' } as CSSProperties}>
              <h2>Low stock</h2>
              <div className="hsub">Each low ingredient goes on a draft purchase order for its supplier, grouped into one draft per supplier. Tap a row to see how the quantity was worked out.</div>
              <div className="tblwrap">
                <table aria-label="Low stock">
                  <thead><tr><th>Ingredient</th><th>Status</th><th>In stock</th><th>Minimum</th><th>Supplier</th><th>Purchase order</th><th style={{ textAlign: 'right' }}>Action</th></tr></thead>
                  <tbody>
                    {!data.low.length && <tr><td colSpan={7}><Empty t="Nothing to restock" s="Every ingredient is above its minimum level." /></td></tr>}
                    {data.low.flatMap(s => {
                      const key = 'l' + s.id, isOpen = !!openRows[key];
                      return [
                        <tr key={key} className={'prow' + (isOpen ? ' open' : '')} aria-expanded={isOpen} onClick={() => toggleRow(key)}>
                          <td>
                            <span className="supname" style={{ display: 'flex', alignItems: 'center' }}>{chev}{s.name}</span>
                          </td>
                          <td><span className={'badge ' + s.level}><i></i>{s.stock <= 0 ? 'Out of stock' : s.level === 'crit' ? 'Critical' : 'Low stock'}</span></td>
                          <td className="num" style={s.stock <= 0 ? { color: 'var(--red)', fontWeight: 600 } : undefined}>{fmtQty(s.stock)} {s.unit}</td>
                          <td className="num">{fmtQty(s.min)} {s.unit}</td>
                          <td style={{ fontSize: 13, color: 'var(--ink2)' }}>{s.supplier}</td>
                          <td>{s.poCode ? <><span className="mono">{s.poCode}</span> <StatusBadge s={s.poStatus!} /></>
                            : <span style={{ fontSize: 11, color: 'var(--red)', fontWeight: 600 }}>{s.supplierArchived ? 'Supplier archived · restore it or change the supplier' : 'Not on an order yet'}</span>}</td>
                          <td><div className="acts" onClick={e => e.stopPropagation()}>
                            {s.poId && <button type="button" className="btn btn-ghost" style={{ padding: '8px 14px', fontSize: 13 }} onClick={() => openModal('pdf', s.poId)}>Open</button>}
                          </div></td>
                        </tr>,
                        <tr key={key + 'x'} className={'exprow' + (isOpen ? ' open' : '')}>
                          <td colSpan={7}><div className="expbox"><div className="expin"><div className="exppad" style={{ fontSize: 13, color: 'var(--ink2)', lineHeight: 1.65 }}>
                            Suggested quantity: <b>{fmtQty(s.suggestion.qty)} {s.unit}</b><span className="mlabel">{METHOD_LABEL[s.suggestion.method]}</span>
                            {' '}· {suggestionWorking(s.stock, s.min, s.unit, s.suggestion)}.
                            {' '}{s.suggestion.method === 'rule' ? 'Ordering that brings stock back to about twice the minimum, a buffer before the next delivery.'
                              : 'Ordering that covers the usage expected until the delivery comes and for a week after, with a safety buffer for busier days.'}
                          </div></div></div></td>
                        </tr>,
                      ];
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* tab 2: purchase orders, filtered by status and supplier */}
          {tab === 'po' && (
            <div className={'panel tcard glassP' + (switched ? ' fadein' : '')} role="tabpanel">
              <h2>Purchase orders</h2>
              <div className="hsub">Edit and submit drafts · the business owner approves · record the goods when they arrive and stock goes up.</div>
              <div className="fbar">
                {/* search boxes, empty = all; text that names nothing shows "No purchase orders found" */}
                <Combo id="fPoStatus" className="fcombo" inputClass="selp" value={poFilter.status} options={PO_STATUS.map(s => ({ label: s, note: `(${count(s)})` }))}
                  placeholder="Search a status…" label="Filter by status" none="No status found" empty="No status found"
                  set={v => setPoFilter(f => ({ ...f, status: v }))} touch={() => {}} />
                <Combo id="fPoSupplier" className="fcombo" inputClass="selp" value={poFilter.supplier} options={data.suppliers.map(s => ({ label: s.name }))}
                  placeholder="Search a supplier…" label="Filter by supplier" none="No supplier found" empty="No suppliers yet"
                  set={v => setPoFilter(f => ({ ...f, supplier: v }))} touch={() => {}} />
              </div>
              <div className="tblwrap">
                <table aria-label="Purchase orders">
                  <thead><tr><th>PO number</th><th>Supplier · items</th><th>Date</th><th>Total</th><th>Status</th><th style={{ textAlign: 'right' }}>Actions</th></tr></thead>
                  <tbody>
                    {!data.pos.length && <tr><td colSpan={6}><Empty t="No purchase orders yet" s={data.isOwner ? 'Drafts appear here when an ingredient runs low.' : 'Drafts appear here when an ingredient runs low · or start one with New purchase order.'} /></td></tr>}
                    {!!data.pos.length && !pos.length && <tr><td colSpan={6}><Empty t="No purchase orders found" s="Try another status or supplier." /></td></tr>}
                    {pos.flatMap(p => {
                      const key = 'p' + p.id, isOpen = !!openRows[key];
                      const isLate = p.status === 'Approved' && !!p.expected && p.expected < today;
                      return [
                        <tr key={key} className={'prow' + (isOpen ? ' open' : '')} aria-expanded={isOpen} onClick={() => toggleRow(key)}>
                          <td><span className="mono">{chev}{p.code}</span><div className="supcode" style={{ marginLeft: 18 }}>by {who(p.byName)}</div></td>
                          <td><div style={{ fontSize: 13, fontWeight: 600 }}>{p.supplier}</div><div className="supcode">{poSummary(p)}</div></td>
                          <td style={{ fontSize: 13, whiteSpace: 'nowrap' }}>{fmtDate(p.createdAt)}
                            {p.expected && !['Received', 'Cancelled'].includes(p.status) && <div className="supcode" style={isLate ? { color: 'var(--red)', fontWeight: 600 } : undefined}>expected {fmtDate(p.expected)}{isLate ? ' · late' : ''}</div>}</td>
                          <td className="num" style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>{rm(p.total)}</td>
                          <td><StatusBadge s={p.status} />
                            {p.status === 'Approved' && p.lines.some(isReceived) && <div className="supcode">{p.lines.filter(isReceived).length} of {p.lines.length} items received</div>}</td>
                          {/* always PDF, then the next step (Submit / Send again / Review / Receive), Edit, and Cancel last, each
                              in its own slot so the buttons line up from row to row; a button the role can't use is left out, and so
                              is Cancel once anything on the PO is received (the rest is received instead, 0 for what did not come) */}
                          <td><div className="acts poacts" onClick={e => e.stopPropagation()}>
                            <button className="btn btn-ghost" onClick={() => openModal('pdf', p.id)}>PDF</button>
                            {(p.status === 'Draft' || p.status === 'Rejected') && !data.isOwner
                              ? <button className="btn btn-ghost" disabled={busy === 'submit' + p.id || !p.lines.length} onClick={() => submit(p)}>
                                {busy === 'submit' + p.id ? <span className="spinner" aria-hidden="true" /> : p.status === 'Rejected' ? 'Send again' : 'Submit'}
                              </button>
                              : p.status === 'Awaiting Approval' && data.isOwner ? <button className="btn btn-ghost" onClick={() => openModal('pdf', p.id)}>Review</button>
                              : p.status === 'Approved' ? <button className="btn btn-dark" style={{ padding: '9px 14px', fontSize: 13 }} onClick={() => openModal('recv', p.id)}>Receive</button>
                              : <span />}
                            {(p.status === 'Draft' || p.status === 'Rejected') && !data.isOwner
                              ? <button className="ibtn" aria-label={'Edit ' + p.code} title="Edit" onClick={() => openModal('po', p.id)}><Icon d={P.pencil} size={13} /></button>
                              : <span />}
                            {p.status !== 'Received' && p.status !== 'Cancelled' && !p.lines.some(isReceived)
                              ? <button className="ibtn del" aria-label={'Cancel ' + p.code} title="Cancel" onClick={() => openModal('cancel', p.id)}><Icon d={P.x} size={13} w={1.6} /></button>
                              : <span />}
                          </div></td>
                        </tr>,
                        <tr key={key + 'x'} className={'exprow' + (isOpen ? ' open' : '')}>
                          <td colSpan={6}><div className="expbox"><div className="expin"><div className="exppad">
                            {p.lines.map(l => (
                              <div key={l.ingredientId}>
                                <div className="lineit">
                                  <span className="n">{l.name}</span>
                                  <span className="q num">{fmtQty(l.qty)} {l.unit} ordered{p.status === 'Received' || isReceived(l) ? ` · ${fmtQty(l.received)} ${l.unit} received` : ''} · {rm(l.price)}/{l.unit}</span>
                                  <span className="p num">{rm(l.qty * l.price)}</span>
                                </div>
                                {(p.status === 'Draft' || p.status === 'Rejected') && l.working && <div className="working">Suggested now · {l.working}<span className="mlabel">{METHOD_LABEL[l.method]}</span></div>}
                              </div>
                            ))}
                            <div className="lineit"><span className="n" style={{ fontWeight: 700 }}>Total</span><span className="q"></span><span className="p num" style={{ fontWeight: 700 }}>{rm(p.total)}</span></div>
                            <div style={{ marginTop: 9, fontSize: 11, color: 'var(--ink3)', lineHeight: 1.6 }}>
                              {[p.submittedBy && `Submitted by ${who(p.submittedBy)}`, p.decidedBy && p.decidedAt && `${p.status === 'Rejected' ? 'Rejected' : 'Approved'} by ${who(p.decidedBy)} · ${fmtDate(p.decidedAt)}`,
                                `${p.terms} · lead time ${leadLabel(p.leadTime)}`].filter(Boolean).join(' · ')}
                            </div>
                            {(p.status === 'Rejected' || p.status === 'Cancelled') && p.reason && <div style={{ marginTop: 6, fontSize: 11, color: 'var(--red)', fontWeight: 600 }}>{p.status}: {p.reason}</div>}
                          </div></div></div></td>
                        </tr>,
                      ];
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* tab 3: supplier directory */}
          {tab === 'dir' && (
            <div className={'panel tcard glassP' + (switched ? ' fadein' : '')} role="tabpanel">
              <h2>Supplier directory</h2>
              <div className="hsub">Each ingredient names its supplier on its own form · the unit prices are what you last paid.</div>
              <div className="fbar">
                <div className="search-tbl">
                  <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true"><path d={P.search} style={stroke(1.5)} /></svg>
                  <input type="text" placeholder="Search by name…" aria-label="Search suppliers by name" value={dirFilter.q} onChange={e => setDirFilter({ ...dirFilter, q: e.target.value })} />
                </div>
                {/* two fixed views, not a list to search */}
                <div className="showpills" role="group" aria-label="Show">
                  {[['active', 'Active'], ['archived', 'Archived']].map(([key, label]) => (
                    <button key={key} type="button" aria-pressed={dirFilter.show === key} onClick={() => setDirFilter({ ...dirFilter, show: key })}>{label}</button>
                  ))}
                </div>
              </div>
              <div className="tblwrap">
                <table aria-label="Supplier directory">
                  <thead><tr><th>Supplier</th><th>Contact</th><th>Ingredients supplied</th><th>Lead time</th><th>Payment terms</th><th style={{ textAlign: 'right' }}>Actions</th></tr></thead>
                  <tbody>
                    {!data.suppliers.length && (
                      <tr><td colSpan={6}>
                        <Empty t="No suppliers yet" s="Add your first supplier · every ingredient needs one">
                          <button className="btn btn-dark" style={{ marginTop: 16 }} onClick={() => openModal('sup')}>+ Add supplier</button>
                        </Empty>
                      </td></tr>
                    )}
                    {!!data.suppliers.length && !suppliers.length && <tr><td colSpan={6}><Empty t="No suppliers found" s={dirFilter.show === 'archived' ? 'No archived supplier has that name.' : 'Try a different name.'} /></td></tr>}
                    {suppliers.map(s => {
                      const key = 'd' + s.id, all = !!openRows[key], ings = all ? s.ingredients : s.ingredients.slice(0, 3);
                      return (
                        <tr key={s.id}>
                          <td><div className="supname">{s.name}</div>{s.openPos > 0 && <div className="supcode">{s.openPos} open PO{s.openPos === 1 ? '' : 's'}</div>}</td>
                          <td style={{ fontSize: 13 }}>
                            <div style={{ fontWeight: 600 }}>{s.contact}</div>
                            <div className="num" style={{ fontSize: 11, color: 'var(--ink3)', marginTop: 2 }}>{showPhone(s.phone)}</div>
                            <div className="num" style={{ fontSize: 11, color: 'var(--ink3)', marginTop: 2 }}>{s.email}</div>
                          </td>
                          <td><div className="ingchips">
                            {ings.map(i => <span key={i.id} title={i.archived ? 'Archived ingredient' : undefined} style={i.archived ? { opacity: 0.6 } : undefined}>{i.name} · {rm(i.price)}/{i.unit}</span>)}
                            {!s.ingredients.length && <span style={{ borderStyle: 'dashed', color: 'var(--ink3)' }}>None yet</span>}
                            {s.ingredients.length > 3 && (
                              <button type="button" className="morechip" onClick={() => toggleRow(key)}>{all ? 'Show less' : `+${s.ingredients.length - 3} more`}</button>
                            )}
                          </div></td>
                          <td className="num" style={{ whiteSpace: 'nowrap' }}>{leadLabel(s.leadTime)}</td>
                          <td><span className="netbadge">{s.terms}</span></td>
                          <td><div className="acts">
                            {!s.archived && <button className="ibtn" aria-label={'Edit ' + s.name} title="Edit" onClick={() => openModal('sup', s.id)}><Icon d={P.pencil} size={13} /></button>}
                            <button className="ibtn" aria-label={(s.archived ? 'Restore ' : 'Archive ') + s.name} title={s.archived ? 'Restore' : 'Archive'} onClick={() => (s.archived ? setArchived(s) : openModal('archsup', s.id))}>
                              <Icon d={s.archived ? P.restore : P.archive} size={13} />
                            </button>
                            {!s.allPos && !s.ingredients.length && <button className="ibtn del" aria-label={'Delete ' + s.name} title="Delete" onClick={() => openModal('delsup', s.id)}><Icon d={P.trash} size={13} /></button>}
                          </div></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* audit trail (full view) */}
      {view === 'audit' && (
        <AuditTimeline base="/api/suppliers" backLabel="Back to suppliers" style={{ margin: '16px 0 20px' }}
          subtitle="Every supplier change and every PO drafted, submitted, approved, rejected, received or cancelled · newest first." back={() => setView('main')} />
      )}

      {/* modals */}
      <div className={'overlay' + (modal.shown ? ' open' : '')} hidden={!modal.name} onClick={e => { if (e.target === e.currentTarget) modal.leave(); }}>
        {modal.name === 'po' && (
          <PoModal editing={po} suppliers={activeSuppliers} ingredients={data.ingredients} close={modal.close}
            saved={(title, body) => { showTab('po'); done(title, body); }} addSupplier={() => openModal('sup')} />
        )}
        {modal.name === 'sup' && (
          <SupplierModal editing={sup} suppliers={data.suppliers} close={modal.close} guard={modal.guard} saved={message => {
            // close first, then reload: the form never checks its new name against the list that now holds it
            modal.close();
            showTab('dir');
            toast(message, 'Pick this supplier on an ingredient’s form to link it.');
            load();
          }} />
        )}
        {modal.name === 'delsup' && sup && (
          <div className="modal" role="dialog" aria-modal="true" aria-labelledby="mDelSupT" style={{ width: 'min(400px,100%)' }}>
            <div className="mh"><h2 id="mDelSupT">Remove <span>{sup.name}</span>?</h2><CloseButton close={modal.close} /></div>
            <div className="mb">
              <p className="micro" style={{ margin: '2px 0 0', fontSize: 13, lineHeight: 1.6, color: 'var(--ink2)' }}>This supplier was never used · no ingredient and no purchase order. The removal stays in the audit trail.</p>
              <div className="mfoot">
                <button className="btn btn-ghost" style={{ padding: '11px 20px', fontSize: 13 }} onClick={modal.close}>Cancel</button>
                <button className="btn btn-red-solid" style={{ background: 'var(--red)', color: '#fff', padding: '11px 20px', fontSize: 13 }} onClick={async () => {
                  const r = await send('DELETE', `/directory/${sup.id}`);
                  if (!r.ok) { modal.close(); await load(); return toast('Not removed', r.data.error || 'Something went wrong. Try again.', 'err'); }
                  done(r.data.message, 'It is no longer in the directory.');
                }}>Remove supplier</button>
              </div>
            </div>
          </div>
        )}
        {modal.name === 'archsup' && sup && (
          <div className="modal" role="dialog" aria-modal="true" aria-labelledby="mArchSupT" style={{ width: 'min(400px,100%)' }}>
            <div className="mh"><h2 id="mArchSupT">Archive <span>{sup.name}</span>?</h2><CloseButton close={modal.close} /></div>
            <div className="mb">
              <p className="micro" style={{ margin: '2px 0 0', fontSize: 13, lineHeight: 1.6, color: 'var(--ink2)' }}>It can’t get new purchase orders while archived. Its past orders stay · restore it any time from Archived suppliers.</p>
              <div className="mfoot">
                <button className="btn btn-ghost" style={{ padding: '11px 20px', fontSize: 13 }} onClick={modal.close}>Cancel</button>
                <button className="btn btn-dark" style={{ padding: '11px 20px', fontSize: 13 }} onClick={() => { modal.close(); setArchived(sup); }}>Archive supplier</button>
              </div>
            </div>
          </div>
        )}
        {modal.name === 'pdf' && po && <PdfModal po={po} data={data} close={modal.close} toast={toast} done={done} />}
        {modal.name === 'recv' && po && <ReceiveModal po={po} close={modal.close} done={done} />}
        {modal.name === 'cancel' && po && <CancelModal po={po} close={modal.close} done={done} />}
      </div>

      {toastEl}
    </>
  );
}

// ---------- create or edit a purchase order (Draft / Rejected) ----------

// one line of the form: the ingredient (its id, and the text in its search box), quantity and unit price
type Row = { ingredientId: string; name: string; qty: string; price: string };
const emptyRow = (): Row => ({ ingredientId: '', name: '', qty: '', price: '' });
// a line has something in it: an ingredient (or text in its box), a quantity or a price
const hasContent = (r: Row) => !!(r.ingredientId || cleanText(r.name) || noSpaces(r.qty) || noSpaces(r.price));
// what the API takes for a line
const lineOf = ({ ingredientId, qty, price }: Row) => ({ ingredientId, qty, price });

function PoModal({ editing, suppliers, ingredients, close, saved, addSupplier }: {
  editing: Po | null; suppliers: Supplier[]; ingredients: Ing[]; close: () => void;
  saved: (title: string, body: string) => void; addSupplier: () => void;
}) {
  const p = editing;
  // a new PO starts blank: no supplier, one empty line and no delivery date (it follows the supplier's lead time once
  // one is picked). The system's own drafts are made on the server (server/drafts.ts), not here. Editing a Draft or
  // Rejected PO keeps its supplier (locked) and its lines.
  const [supplierId, setSupplierId] = useState(p?.supplierId ?? '');
  const [supText, setSupText] = useState(p?.supplier ?? '');   // the text in the Supplier box
  const [expected, setExpected] = useState(p?.expected ?? '');
  const [rows, setRows] = useState<Row[]>(p ? p.lines.map(l => ({ ingredientId: l.ingredientId, name: l.name, qty: String(l.qty), price: Number(l.price).toFixed(2) }))
    : [emptyRow()]);
  const [errors, setErrors] = useState<Form>({});
  const [busy, setBusy] = useState(false);

  // the supplier's active ingredients (the only ones a PO of theirs can list)
  const mine = ingredients.filter(i => i.supplierId === supplierId);
  const ingOf = (id: string) => ingredients.find(i => i.id === id);
  const supplierNamed = (v: string) => suppliers.find(s => sameName(s.name, v));

  // another supplier: its lead time sets the delivery date and the lines start again from one empty line. When a line
  // has something in it, "Discard your changes?" asks first; Keep editing leaves the supplier as it was.
  const next = useRef('');
  function applySupplier() {
    const s = suppliers.find(x => x.id === next.current);
    setSupplierId(next.current);
    setSupText(s?.name ?? '');
    setExpected(s ? plusDays(s.leadTime) : '');
    setRows([emptyRow()]);
    setErrors({});
  }
  const change = useLeave(rows.some(hasContent), applySupplier);
  // the Supplier box was left or an entry picked: a supplier other than the chosen one is taken (asking first). Text
  // that names no supplier changes nothing and shows the error (an empty box: on save).
  function commitSupplier(v: string) {
    const s = supplierNamed(v);
    if (!s) { if (v) setErrors(e => ({ ...e, poSupplier: 'Choose a supplier' })); return; }
    if (s.id === supplierId) return;
    next.current = s.id;
    setSupText(suppliers.find(x => x.id === supplierId)?.name ?? '');   // the chosen one stays in the box until Discard
    change.leave();
  }

  function setRow(k: number, change: Partial<Row>) {
    setRows(rs => rs.map((r, i) => (i === k ? { ...r, ...change } : r)));
    setErrors(({ ['line' + k]: _, poLines: __, ...rest }) => rest);
  }
  // typing in a line's Ingredient box: text that names one of the supplier's ingredients picks it and fills in its unit
  // price (the ingredient's unit cost); the quantity stays for the user to type. Other text lets the ingredient go.
  function typeIngredient(k: number, v: string, choices: Ing[]) {
    const r = rows[k], g = choices.find(i => sameName(i.name, v));
    if (g) setRow(k, g.id === r.ingredientId ? { name: v } : { name: v, ingredientId: g.id, price: Number(g.price).toFixed(2) });
    else setRow(k, r.ingredientId && sameName(v, r.name) ? { name: v } : { name: v, ingredientId: '' });
  }
  // "+ Add item": another empty line, while the supplier has an ingredient left for it
  const canAdd = !!supplierId && rows.length < mine.length;
  const addRow = () => { if (canAdd) setRows(rs => [...rs, emptyRow()]); };

  // check: a supplier, 1 to 50 lines of its ingredients (each once, quantity and price above 0), the delivery date
  // (from the PO date up to a year from today). Lines with nothing in them at all: "Add at least one ingredient".
  const poDate = p ? p.createdAt.slice(0, 10) : todayIso();
  function check() {
    const e: Form = {};
    if (!supplierId || (!p && !sameName(supText, suppliers.find(s => s.id === supplierId)?.name ?? ''))) e.poSupplier = 'Choose a supplier';
    const filled = rows.some(hasContent) ? rows : [];
    const { rows: lineErrors, all } = checkPoLines(filled.map(lineOf), mine.map(i => i.id));
    lineErrors.forEach((x, k) => { if (x) e['line' + k] = x; });
    if (all) e.poLines = all;
    // the delivery date comes with the supplier: without one, only the supplier is asked for
    const late = supplierId ? expectedError(expected, poDate) : '';
    if (late) e.poExpected = late;
    return e;
  }
  // the Expected delivery box left with a date the purchase order can't have shows its message at once (empty: on save)
  function leftExpected(v: string) {
    const e = supplierId && v ? expectedError(v, poDate) : '';
    if (e) setErrors(x => ({ ...x, poExpected: e }));
  }

  async function save() {
    const local = check();
    setErrors(local);
    if (hasErrors(local)) return;
    setBusy(true);
    const body = { supplierId, expected, lines: rows.map(lineOf) };
    const r = p ? await send('PUT', `/po/${p.id}`, body) : await send('POST', '/po', body);
    setBusy(false);
    if (!r.ok) return setErrors(r.data.errors ?? { poLines: r.data.error || 'Something went wrong. Try again.' });
    saved(r.data.message, p ? 'Submit it when it is ready.' : 'It is a Draft · submit it for approval when it is ready.');
  }

  const total = poTotal(rows.filter(r => r.ingredientId));
  const lineErrorList = rows.map((_, k) => errors['line' + k]).filter(Boolean);

  return (<>
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby="mPoT" style={{ width: 'min(640px,100%)' }}>
      <div className="mh">
        <div><h2 id="mPoT">{p ? `Edit ${p.code}` : 'New purchase order'}</h2>
          <div className="ms">{p ? `${p.supplier} · ${p.status}${p.status === 'Rejected' && p.reason ? ` · ${p.reason}` : ''}` : 'Saved as a Draft · submit it for approval afterwards.'}</div></div>
        <CloseButton close={close} />
      </div>
      <div className="mb">
        <div className="frow">
          <Field id="poSupplier" label="Supplier" error={errors.poSupplier}>
            {p ? <input className="fld" id="poSupplier" value={p.supplier} disabled /> : <>
              <Combo id="poSupplier" value={supText} options={suppliers.map(s => ({ label: s.name }))} label="Supplier"
                placeholder={suppliers.length ? 'Search a supplier…' : 'No suppliers yet'} disabled={!suppliers.length}
                none="No supplier found" empty="No suppliers yet"
                set={v => { setSupText(v); setErrors(({ poSupplier: _, ...rest }) => rest); }} touch={commitSupplier} />
              {!suppliers.length && <p className="micro"><a href="#" style={{ color: 'var(--ink)', fontWeight: 600 }} onClick={e => { e.preventDefault(); addSupplier(); }}>Add a supplier first</a></p>}
            </>}
          </Field>
          <Field id="poExpected" label="Expected delivery" error={errors.poExpected}>
            <DatePicker id="poExpected" className="fld" min={poDate} max={lastDelivery()} value={expected}
              onChange={v => { setExpected(v); setErrors(({ poExpected: _, ...rest }) => rest); }} onBlur={leftExpected} />
          </Field>
        </div>

        <div className={'f' + (errors.poLines || lineErrorList.length ? ' invalid' : '')} style={{ marginTop: 4 }}>
          <label>Items</label>
          {supplierId && !mine.length && <p className="micro">This supplier has no active ingredients yet · pick it on an ingredient’s form first.</p>}
          {rows.map((r, k) => {
            const g = ingOf(r.ingredientId);
            const taken = rows.filter((_, i) => i !== k).map(x => x.ingredientId);
            const choices = mine.filter(i => !taken.includes(i.id));
            return (
              <div key={k}>
                <div className="poline">
                  <Combo id={'poIng' + k} className={errors['line' + k] ? 'bad' : undefined} value={r.name} label="Ingredient"
                    options={choices.map(i => ({ label: i.name }))} disabled={!supplierId}
                    placeholder="Search an ingredient…" none="No ingredient found" empty="No other ingredient from this supplier"
                    set={v => typeIngredient(k, v, choices)}
                    touch={v => { if (v && !choices.some(i => sameName(i.name, v)) && !(r.ingredientId && sameName(v, r.name))) setErrors(e => ({ ...e, ['line' + k]: 'Choose an ingredient from the list' })); }} />
                  <input className="fld num" type="text" inputMode="decimal" autoComplete="off" placeholder={`Qty${g ? ` (${g.unit})` : ''}`} aria-label="Quantity ordered" value={r.qty} onChange={e => setRow(k, { qty: typed(e.target, true) })} />
                  <input className="fld num" type="text" inputMode="decimal" autoComplete="off" placeholder="RM / unit" aria-label="Unit price (RM)" value={r.price} onChange={e => setRow(k, { price: typed(e.target, true) })} />
                  <span className="amt num">{rm(lineAmount(r.qty, r.price))}</span>
                  <button type="button" className="ibtn del" aria-label="Remove line" onClick={() => { setRows(rs => rs.filter((_, i) => i !== k)); setErrors({}); }}><Icon d={P.x} size={12} w={1.6} /></button>
                </div>
                {g && g.stock <= g.min && <div className="working">{g.name} is low · suggested {fmtQty(g.suggestion?.qty ?? suggestedQty(g.stock, g.min))} {g.unit} · {suggestionWorking(g.stock, g.min, g.unit, g.suggestion)}<span className="mlabel">{METHOD_LABEL[g.suggestion?.method ?? 'rule']}</span></div>}
                {errors['line' + k] && <p className="ferr" style={{ display: 'block', margin: '-4px 0 8px' }}>{errors['line' + k]}</p>}
              </div>
            );
          })}
          <button type="button" className="btn btn-ghost" style={{ padding: '8px 14px', fontSize: 13 }} disabled={!canAdd} onClick={addRow}>+ Add item</button>
          <p className="ferr" style={errors.poLines ? { display: 'block' } : undefined}>{errors.poLines}</p>
        </div>

        <div className="lineit" style={{ borderTop: '1px solid var(--stroke)', marginTop: 6 }}>
          <span className="n" style={{ fontWeight: 700 }}>Total</span><span className="q"></span><span className="p num" style={{ fontWeight: 700 }}>{rm(total)}</span>
        </div>
        <p className="micro">The total is each quantity × its unit price.</p>
        <div className="mfoot">
          <button type="button" className="btn btn-ghost" onClick={close}>Cancel</button>
          <button type="button" className="btn btn-dark" disabled={busy} onClick={save}>
            {busy ? <><span className="spinner" aria-hidden="true" />Saving…</> : p ? 'Save changes' : 'Save draft'}
          </button>
        </div>
      </div>
    </div>
    {change.asking}
  </>);
}

// ---------- the PO as an A4 paper, with approve / reject for the business owner ----------

function PdfModal({ po, data, close, toast, done }:
  { po: Po; data: Data; close: () => void; toast: CardToast; done: (title: string, body: string) => void }) {
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const deciding = po.status === 'Awaiting Approval' && data.isOwner;
  const signed = po.status === 'Approved' || po.status === 'Received';
  const received = po.status === 'Received';
  const c = data.company;

  // print the purchase order, with its number as the page title so Save as PDF names the file after it
  function download() {
    const title = document.title;
    document.title = po.code;
    addEventListener('afterprint', () => { document.title = title; }, { once: true });
    print();
  }

  // approve: the PO is confirmed with the supplier
  async function approve() {
    setBusy(true);
    const r = await send('POST', `/po/${po.id}/approve`);
    setBusy(false);
    if (!r.ok) return toast('Not approved', r.data.error || 'Something went wrong. Try again.', 'err');
    done(r.data.message, `Confirmed with ${po.supplier} · record the goods when the delivery arrives.`);
  }

  // reject: first click shows the reason box, second click sends it
  async function reject() {
    if (!rejecting) { setRejecting(true); setTimeout(() => document.getElementById('apReason')?.focus(), 0); return; }
    const clean = cleanText(reason);
    setReason(clean);
    const e = poReasonError('Rejected', clean);
    if (e) { setErr(e); return document.getElementById('apReason')?.focus(); }
    setBusy(true);
    const r = await send('POST', `/po/${po.id}/reject`, { reason: clean });
    setBusy(false);
    if (!r.ok) return setErr(r.data.errors?.apReason || r.data.error || 'Something went wrong. Try again.');
    done(r.data.message, 'Returned with your reason · it can be edited and sent again.');
  }

  return (
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby="mApproveT" style={{ width: 'min(640px,100%)' }}>
      <div className="mh">
        <div><h2 id="mApproveT">Purchase order</h2><div className="ms">{po.code} · drafted by {who(po.byName)} · {po.status}</div></div>
        <CloseButton close={close} />
      </div>
      <div className="mb">
        <div className="pdfbar">
          <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 1.5h5.5L13 5v9.5H4zM9.5 1.5V5H13" style={{ fill: 'none', stroke: 'currentColor', strokeWidth: 1.3, strokeLinejoin: 'round' }} /></svg>
          <span className="num">{po.code}.pdf</span><span style={{ marginLeft: 'auto' }}>1 page · A4</span>
        </div>
        <div className="paper">
          {signed && <div className="stamp ok">{received ? 'Received' : 'Approved'}</div>}
          {(po.status === 'Rejected' || po.status === 'Cancelled') && <div className="stamp bad">{po.status}</div>}
          {po.status === 'Awaiting Approval' && <div className="stamp wait">For approval</div>}
          {po.status === 'Draft' && <div className="stamp wait">Draft</div>}
          <div className="lh">
            <div><div className="shop">{c.name}</div><div className="addr">{c.address} · {showPhone(c.phone)}<br />{c.email}</div></div>
            <div className="pot"><div className="t">Purchase order</div><div className="n">{po.code}</div><div className="d">{fmtDate(po.createdAt)}</div></div>
          </div>
          <div className="meta">
            <div className="b"><div className="bl">Supplier</div><div className="bv">{po.supplier}<br />Attn: {po.contact ? `${po.contact} · ${showPhone(po.phone)}` : showPhone(po.phone)}<br />{po.supplierEmail}</div></div>
            <div className="b"><div className="bl">Terms</div><div className="bv">Lead time {leadLabel(po.leadTime)} · payment {po.terms}<br />{po.expected ? `Expected ${fmtDate(po.expected)}` : ''}</div></div>
          </div>
          <table className="ptab">
            <thead><tr><th>#</th><th>Item</th><th className="r">Qty</th>{received && <th className="r">Received</th>}<th className="r">Unit price (RM)</th><th className="r">Amount</th></tr></thead>
            <tbody>
              {po.lines.map((l, i) => (
                <tr key={l.ingredientId}><td className="num">{i + 1}</td><td>{l.name}</td><td className="r num">{fmtQty(l.qty)} {l.unit}</td>
                  {received && <td className="r num">{fmtQty(l.received)} {l.unit}</td>}
                  <td className="r num">{Number(l.price).toFixed(2)}</td><td className="r num">{rm(l.qty * l.price)}</td></tr>
              ))}
            </tbody>
          </table>
          <div className="tots"><div className="box">
            <div className="tr2"><span>Subtotal</span><span className="num">{rm(po.total)}</span></div>
            <div className="tr2 g"><span>Total</span><span className="num">{rm(po.total)}</span></div>
          </div></div>
          {po.reason && (po.status === 'Rejected' || po.status === 'Cancelled') && <p className="micro" style={{ color: 'var(--red)', fontWeight: 600 }}>{po.status}: {po.reason}</p>}
          <div className="foot2">
            <div className="by">Drafted by {who(po.byName)} · {fmtDate(po.createdAt)}<br />Yeo Inventory · generated document</div>
            <div className="sig"><div className="ln">{signed && po.decidedBy ? firstName(po.decidedBy) : ''}</div>Approved by business owner</div>
          </div>
        </div>
        {deciding && rejecting && (
          <div className={'f' + (err ? ' invalid' : '')} style={{ marginTop: 14 }}>
            <label htmlFor="apReason">Rejection reason</label>
            <input className="fld" id="apReason" type="text" maxLength={255} placeholder="e.g. over budget this week, wrong quantity" value={reason}
              onChange={e => { setReason(typed(e.target)); if (e.target.value.trim()) setErr(''); }} onBlur={() => setReason(cleanText(reason))} />
            <p className="ferr">{err}</p>
          </div>
        )}
        {deciding && <p className="micro">Approving confirms the order with the supplier. The decision is recorded against your account.</p>}
        {po.status === 'Awaiting Approval' && !data.isOwner && <p className="micro">Waiting for the business owner to approve.</p>}
        {po.status === 'Approved' && !data.isOwner && <p className="micro">Download the PDF and email it to {po.supplier} · the system doesn’t send it.</p>}
        <div className="mfoot">
          {/* the browser's print window saves the purchase order as a PDF, named after it (PO000004.pdf); once approved it is
              the administrator's next step, so it is the dark button */}
          <button type="button" className={'btn ' + (po.status === 'Approved' && !data.isOwner ? 'btn-dark' : 'btn-ghost')} style={{ flex: '0 0 auto' }} onClick={download}>Download PDF</button>
          {deciding ? <>
            <button type="button" className="btn btn-redline" disabled={busy} onClick={reject}>{rejecting ? 'Confirm rejection' : 'Reject'}</button>
            <button type="button" className="btn btn-green" disabled={busy} onClick={approve}>{busy && !rejecting ? <><span className="spinner" aria-hidden="true" />Approving…</> : 'Approve'}</button>
          </> : <button type="button" className="btn btn-dark" onClick={close}>Close</button>}
        </div>
      </div>
    </div>
  );
}

// ---------- general staff: the supplier directory, view only ----------

// an active supplier as general staff see it: how to reach it and the ingredients it supplies (no prices)
type DirectoryRow = { name: string; contact: string; phone: string; email: string; leadTime: number; terms: string; ingredients: string[] };

function StaffDirectory({ me }: { me: User }) {
  const [list, setList] = useState<DirectoryRow[] | null>(null);
  const [q, setQ] = useState('');
  const [openRows, setOpenRows] = useState<Record<string, boolean>>({});
  useEffect(() => { send('GET', '/directory').then(r => setList(r.ok ? r.data.suppliers : [])); }, []);
  if (!list) return null;
  const dq = q.trim().toLowerCase();
  const shown = list.filter(s => !dq || s.name.toLowerCase().includes(dq));
  return (
    <>
      <div className="phead">
        <div>
          <div className="crumb">{me.companyName} · <b>Suppliers</b></div>
          <h1>Suppliers</h1>
          <p className="sub">Look up who supplies what and how to reach them.</p>
        </div>
      </div>
      <div className="panes">
        <div className="panel tcard glassP">
          <h2>Supplier directory</h2>
          <div className="fbar" style={{ marginTop: 12 }}>
            <div className="search-tbl">
              <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true"><path d={P.search} style={stroke(1.5)} /></svg>
              <input type="text" placeholder="Search by name…" aria-label="Search suppliers by name" value={q} onChange={e => setQ(e.target.value)} />
            </div>
          </div>
          <div className="tblwrap">
            <table aria-label="Supplier directory">
              <thead><tr><th>Supplier</th><th>Contact</th><th>Ingredients supplied</th><th>Lead time</th><th>Payment terms</th></tr></thead>
              <tbody>
                {!list.length && <tr><td colSpan={5}><Empty t="No suppliers yet" s="The business owner or an administrator adds suppliers." /></td></tr>}
                {!!list.length && !shown.length && <tr><td colSpan={5}><Empty t="No suppliers found" s="Try a different name." /></td></tr>}
                {shown.map(s => {
                  const all = !!openRows[s.name], ings = all ? s.ingredients : s.ingredients.slice(0, 3);
                  return (
                    <tr key={s.name}>
                      <td><div className="supname">{s.name}</div></td>
                      <td style={{ fontSize: 13 }}>
                        <div style={{ fontWeight: 600 }}>{s.contact}</div>
                        <div className="num" style={{ fontSize: 11, color: 'var(--ink3)', marginTop: 2 }}>{showPhone(s.phone)}</div>
                        <div className="num" style={{ fontSize: 11, color: 'var(--ink3)', marginTop: 2 }}>{s.email}</div>
                      </td>
                      <td><div className="ingchips">
                        {ings.map(name => <span key={name}>{name}</span>)}
                        {!s.ingredients.length && <span style={{ borderStyle: 'dashed', color: 'var(--ink3)' }}>None yet</span>}
                        {s.ingredients.length > 3 && (
                          <button type="button" className="morechip" onClick={() => setOpenRows(o => ({ ...o, [s.name]: !all }))}>{all ? 'Show less' : `+${s.ingredients.length - 3} more`}</button>
                        )}
                      </div></td>
                      <td className="num" style={{ whiteSpace: 'nowrap' }}>{leadLabel(s.leadTime)}</td>
                      <td><span className="netbadge">{s.terms}</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </>
  );
}

// ---------- record the goods received: per waiting line the quantity that arrived and its expiry date ----------

function ReceiveModal({ po, close, done }: { po: Po; close: () => void; done: (title: string, body: string) => void }) {
  // a line already received (from its ingredient's Update stock) is locked; the others start at the quantity ordered,
  // and receiving them finishes the purchase order
  const open = po.lines.filter(l => !isReceived(l));
  const [got, setGot] = useState<Record<string, { qty: string; expiry: string }>>(
    Object.fromEntries(open.map(l => [l.ingredientId, { qty: String(l.qty), expiry: '' }])));
  const [errors, setErrors] = useState<Form>({});
  const [busy, setBusy] = useState(false);

  function set(id: string, change: Partial<{ qty: string; expiry: string }>) {
    setGot(g => ({ ...g, [id]: { ...g[id], ...change } }));
    setErrors(({ ['qty' + id]: _, ['exp' + id]: __, rcvAll: ___, ...rest }) => rest);
  }

  // an expiry box left with a date its line can't have shows the message at once (empty: nothing to say)
  function leftExpiry(id: string, v: string) {
    const e = expiryWithQty(got[id].qty, v);
    if (e) setErrors(x => ({ ...x, ['exp' + id]: e }));
  }

  // check every waiting line (0 up to what was ordered; an expiry date, when given, after today and at most 10 years
  // on, and none at all beside a quantity of 0), then receive into stock
  async function confirm() {
    const local: Form = {};
    for (const l of open) {
      const { qty, expiry } = got[l.ingredientId];
      const v = Number(qty);
      if (qty.trim() === '') local['qty' + l.ingredientId] = 'Enter the quantity received (0 if none came)';
      else if (!plainNumber(qty)) local['qty' + l.ingredientId] = 'Enter the quantity in numbers only';
      else if (v < 0) local['qty' + l.ingredientId] = 'Quantity can’t be negative';
      else if (v > l.qty + 1e-9) local['qty' + l.ingredientId] = `Can’t be more than the ${fmtQty(l.qty)} ${l.unit} ordered`;
      const e = expiryWithQty(qty, expiry);
      if (e) local['exp' + l.ingredientId] = e;
    }
    // a purchase order that nothing was received on yet needs at least one quantity
    if (!hasErrors(local) && open.length === po.lines.length && open.every(l => !(Number(got[l.ingredientId].qty) > 0))) {
      local.rcvAll = 'Enter the quantity received for at least one line';
    }
    setErrors(local);
    if (hasErrors(local)) return;
    setBusy(true);
    const r = await send('POST', `/po/${po.id}/receive`, { lines: got });
    setBusy(false);
    if (!r.ok) return setErrors(r.data.errors ?? { rcvAll: r.data.error || 'Something went wrong. Try again.' });
    const lines: { name: string; unit: string; qty: number }[] = r.data.lines ?? [];
    const first = lines[0], more = lines.length - 1;
    done(r.data.message, first
      ? `${fmtQty(first.qty)} ${first.unit} ${first.name.toLowerCase()} added${more ? ` (+${more} more item${more > 1 ? 's' : ''})` : ''} · ${po.code} is Received.`
      : `${po.code} is Received.`);
  }

  return (
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby="mRecvT" style={{ width: 'min(600px,100%)' }}>
      <div className="mh">
        <div><h2 id="mRecvT">Record goods received</h2><div className="ms">{po.code} · {po.supplier} · one receipt per line</div></div>
        <CloseButton close={close} />
      </div>
      <div className="mb">
        <p className="micro" style={{ margin: '0 0 14px' }}>Each line that arrived goes into stock as a new batch, and its unit price becomes the ingredient’s price. Leave the expiry date empty when it doesn’t expire.</p>
        {po.lines.map(l => isReceived(l) ? (
          <div key={l.ingredientId} className="frow" style={{ alignItems: 'flex-start' }}>
            <Field id={'qty' + l.ingredientId} label={`${l.name} · ${fmtQty(l.qty)} ${l.unit} ordered`}>
              <input className="fld num" id={'qty' + l.ingredientId} type="text" value={`Received ${fmtQty(l.received)} ${l.unit}`} disabled />
            </Field>
            <div />
          </div>
        ) : (
          <div key={l.ingredientId} className="frow" style={{ alignItems: 'flex-start' }}>
            <Field id={'qty' + l.ingredientId} label={`${l.name} · ${fmtQty(l.qty)} ${l.unit} ordered`} error={errors['qty' + l.ingredientId]}>
              <input className="fld num" id={'qty' + l.ingredientId} type="text" inputMode="decimal" autoComplete="off" value={got[l.ingredientId].qty}
                onChange={e => set(l.ingredientId, { qty: typed(e.target, true) })} />
            </Field>
            <Field id={'exp' + l.ingredientId} label="Expiry date (optional)" error={errors['exp' + l.ingredientId]}>
              <DatePicker id={'exp' + l.ingredientId} className="fld" min={tomorrow()} max={lastExpiry()} clearable value={got[l.ingredientId].expiry}
                onChange={v => set(l.ingredientId, { expiry: v })} onBlur={v => leftExpiry(l.ingredientId, v)} />
            </Field>
          </div>
        ))}
        {errors.rcvAll && <p className="ferr" style={{ display: 'block' }}>{errors.rcvAll}</p>}
        <div className="mfoot">
          <button type="button" className="btn btn-ghost" onClick={close}>Cancel</button>
          <button type="button" className="btn btn-dark" disabled={busy} onClick={confirm}>
            {busy ? <><span className="spinner" aria-hidden="true" />Receiving…</> : 'Receive into stock'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------- cancel a purchase order with a reason ----------

function CancelModal({ po, close, done }: { po: Po; close: () => void; done: (title: string, body: string) => void }) {
  const [reason, setReason] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  async function confirm() {
    const clean = cleanText(reason);
    setReason(clean);
    const e = poReasonError('Cancelled', clean);
    setErr(e);
    if (e) return document.getElementById('cancelReason')?.focus();
    setBusy(true);
    const r = await send('POST', `/po/${po.id}/cancel`, { reason: clean });
    setBusy(false);
    if (!r.ok) return setErr(r.data.errors?.cancelReason || r.data.error || 'Something went wrong. Try again.');
    done(r.data.message, 'Nothing was received · the reason stays on the purchase order.');
  }
  return (
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby="mCancelT" style={{ width: 'min(420px,100%)' }}>
      <div className="mh"><h2 id="mCancelT">Cancel {po.code}?</h2><CloseButton close={close} /></div>
      <div className="mb">
        <p className="micro" style={{ margin: '2px 0 10px', fontSize: 13, lineHeight: 1.6, color: 'var(--ink2)' }}>
          {po.supplier} · {rm(po.total)} · {po.status}. A cancelled purchase order can’t be reopened.</p>
        <div className={'f' + (err ? ' invalid' : '')}><label htmlFor="cancelReason">Reason</label>
          <input className="fld" id="cancelReason" type="text" maxLength={255} placeholder="e.g. supplier out of stock, ordered elsewhere" value={reason}
            onChange={e => { setReason(typed(e.target)); if (e.target.value.trim()) setErr(''); }} onBlur={() => setReason(cleanText(reason))} />
          <p className="ferr">{err}</p>
        </div>
        <div className="mfoot">
          <button className="btn btn-ghost" style={{ padding: '11px 20px', fontSize: 13 }} onClick={close}>Keep it</button>
          <button className="btn btn-red-solid" style={{ background: 'var(--red)', color: '#fff', padding: '11px 20px', fontSize: 13 }} disabled={busy} onClick={confirm}>Cancel purchase order</button>
        </div>
      </div>
    </div>
  );
}

// ---------- add / edit supplier ----------

function SupplierModal({ editing, suppliers, close, guard, saved }:
  { editing: Supplier | null; suppliers: Supplier[]; close: () => void; guard: Guard; saved: (message: string) => void }) {
  const s = editing;
  // how the form opened: leaving asks first once anything differs from it. Payment terms start empty on Add (nothing
  // is chosen for the user); the lead time box is a number, not a list, and still starts at 3 days.
  const [start] = useState<Form>(() => ({
    supName: s?.name ?? '', supContact: s?.contact ?? '', supEmail: s?.email ?? '',
    // the saved +60… number is split back into its country and the number
    supCountry: s ? splitPhone(s.phone).iso : 'MY', supPhone: s ? splitPhone(s.phone).national : '',
    supLead: s ? String(s.leadTime) : '3', supTerms: s?.terms ?? '',
  }));
  const [f, setF] = useState<Form>(start);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [serverErrors, setServerErrors] = useState<Form>({});
  const [state, setState] = useState<'' | 'saving' | 'saved'>('');

  // check the form (the same check runs again on the server). Once a save has started the name is no longer
  // checked and no error shows: the list may already hold the supplier just saved.
  const ctx = { names: state ? [] : suppliers.filter(x => x.id !== s?.id).map(x => x.name.toLowerCase()) };
  const errors: Form = { ...checkSupplier(f, ctx), ...serverErrors };
  const err = (id: string) => (!state && touched[id] ? errors[id] : '');
  const touch = (id: string) => setTouched(t => ({ ...t, [id]: true }));
  const set = (id: string, v: string) => { setF(p => ({ ...p, [id]: v })); setServerErrors(({ [id]: _, ...rest }) => rest); };
  // leaving a box: it shows its cleaned text (trimmed; no spaces at all in email and lead time), then its error
  const leaveBox = (id: string) => { set(id, cleanSupplier(f)[id]); touch(id); };
  // typing a name: the box has no length limit, so a name over 100 characters shows its error at once
  const typeName = (id: string, el: HTMLInputElement) => { const v = typed(el); set(id, v); if (cleanText(v).length > 100) touch(id); };
  // the lead time box keeps digits only, typed or pasted, and at most 2 of them (" 45 days" pasted → 45)
  const leadDigits = (v: string) => v.replace(/\D/g, '').slice(0, 2);
  function pasteLead(e: ClipboardEvent<HTMLInputElement>) {
    e.preventDefault();
    const el = e.currentTarget, at = el.selectionStart ?? el.value.length, end = el.selectionEnd ?? at;
    set('supLead', leadDigits(el.value.slice(0, at) + e.clipboardData.getData('text') + el.value.slice(end)));
  }
  // Cancel / Discard changes, ×, Escape and a click outside: ask first when something was changed and not saved
  const { leave, asking } = useLeave(!state && changed(cleanSupplier(start), cleanSupplier(f)), close, guard);

  // save: clean and check everything, then add or update through the API
  async function save() {
    setTouched({ supName: true, supContact: true, supPhone: true, supEmail: true, supLead: true, supTerms: true });
    const clean = cleanSupplier(f);
    setF(clean);
    const local = checkSupplier(clean, ctx);
    if (hasErrors(local)) return document.getElementById(Object.keys(local)[0])?.focus();
    setState('saving');
    const r = s ? await send('PUT', `/directory/${s.id}`, clean) : await send('POST', '/directory', clean);
    if (!r.ok) { setState(''); return setServerErrors(r.data.errors ?? { supName: r.data.error || 'Something went wrong. Try again.' }); }
    setState('saved');
    setTimeout(() => saved(r.data.message), 700);
  }

  return (<>
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby="mSupT">
      <div className="mh">
        <div><h2 id="mSupT">{s ? 'Edit supplier' : 'Add supplier'}</h2><div className="ms">{s ? `${s.ingredients.length} ingredient${s.ingredients.length === 1 ? '' : 's'} linked` : 'Link ingredients to it from each ingredient’s form.'}</div></div>
        <CloseButton close={leave} />
      </div>
      <div className="mb">
        <Field id="supName" label="Company name" error={err('supName')}>
          <input className="fld" id="supName" type="text" placeholder="Company Name Sdn Bhd" value={f.supName} onChange={e => typeName('supName', e.target)} onBlur={() => leaveBox('supName')} />
        </Field>
        <div className="frow">
          <Field id="supContact" label="Contact person" error={err('supContact')}>
            <input className="fld" id="supContact" type="text" placeholder="e.g. Faridah Ismail" value={f.supContact} onChange={e => typeName('supContact', e.target)} onBlur={() => leaveBox('supContact')} />
          </Field>
          <Field id="supPhone" label="Phone number" error={err('supPhone')}>
            <PhoneInput id="supPhone" iso={f.supCountry} phone={f.supPhone} placeholder={f.supCountry === 'MY' ? '03-1234 5678' : undefined}
              onIso={v => set('supCountry', v)} onPhone={v => set('supPhone', v)} onBlur={() => touch('supPhone')} />
          </Field>
        </div>
        <Field id="supEmail" label="Email" error={err('supEmail')}>
          <input className="fld" id="supEmail" type="email" placeholder="orders@supplier.com" maxLength={254} autoComplete="off" value={f.supEmail} onChange={e => set('supEmail', typed(e.target, true))} onBlur={() => leaveBox('supEmail')} />
        </Field>
        <div className="frow">
          <Field id="supLead" label="Lead time (days)" error={err('supLead')}>
            <input className="fld num" id="supLead" type="text" inputMode="numeric" maxLength={2} autoComplete="off" value={f.supLead}
              onChange={e => set('supLead', leadDigits(e.target.value))} onPaste={pasteLead} onBlur={() => leaveBox('supLead')} />
          </Field>
          <Field id="supTerms" label="Payment terms" error={err('supTerms')}>
            <Combo id="supTerms" value={f.supTerms} options={paymentTerms.map(t => ({ label: t }))} label="Payment terms"
              placeholder="Search payment terms…" none="No payment terms found" empty="No payment terms found"
              set={v => set('supTerms', v)} touch={() => touch('supTerms')} />
          </Field>
        </div>
        <div className="mfoot">
          <button type="button" className="btn btn-red-solid" onClick={leave}>{s ? 'Discard changes' : 'Cancel'}</button>
          <button type="button" className={'btn btn-dark' + (state === 'saved' ? ' ok' : '')} disabled={!!state} onClick={save}>
            {state === 'saving' ? <><span className="spinner" aria-hidden="true" />Saving…</>
              : state === 'saved' ? <><Icon d={P.tick} size={14} w={2} />Supplier saved</>
              : s ? 'Save changes' : 'Save supplier'}
          </button>
        </div>
      </div>
    </div>
    {asking}
  </>);
}
