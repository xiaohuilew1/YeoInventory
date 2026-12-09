// Suppliers & restocking: live restock suggestions, purchase orders (draft → submit → approve → receive),
// the supplier directory and the audit trail. Markup, CSS and copy follow design/suppliers.html.
import { useEffect, useState } from 'react';
import type { CSSProperties } from 'react';
import { api, User } from './api';
import { call, rm, fmtDate, firstName, useModal, useCardToast, CardToast, AuditTimeline, Empty, Field, CloseButton, Icon, P, stroke } from './ui';
import { Form, hasErrors } from '../../shared/validate';
import { fmtQty, todayIso, expiryError } from '../../shared/ingredients';
import { reasonError } from '../../shared/orders';
import { checkSupplier, leadTimes, paymentTerms } from '../../shared/suppliers';
import { leadLabel, type PoStatus } from '../../shared/codes';
import PhoneInput, { splitPhone } from './PhoneInput';
import { showPhone } from '../../shared/countries';

// ids follow the data dictionary: I0001 (ingredient), PO00001 (purchase order, numbered PO-0001), S001 (supplier);
// a PO's status is the stored word (Draft, Awaiting Approval, Approved, Rejected, Received, Cancelled); lead time is whole days
type Suggestion = {
  ingredientId: string; name: string; sku: string; category: string; unit: string; stock: number; min: number;
  cost: number; suggested: number; level: 'crit' | 'low'; supplierId: string; supplier: string;   // every ingredient has a supplier
};
type PoLine = { id: string; ingredientId: string; name: string; unit: string; qty: number; unitCost: number };
type Po = {
  id: string; code: string; status: PoStatus; expected: string | null;
  rejectReason: string | null; createdAt: string; supplier: string; contact: string | null; phone: string;
  leadTime: number; terms: string; byName: string; approvedBy: string | null; lines: PoLine[];
};
type Supplier = { id: string; code: string; name: string; contact: string | null; phone: string; email: string; leadTime: number; terms: string; ingredients: { id: string; name: string }[] };
type Data = {
  suggestions: Suggestion[]; pos: Po[]; suppliers: Supplier[]; ingredients: { id: string; name: string }[];
  company: { name: string; address: string; phone: string; email: string }; isOwner: boolean;
};

// call the suppliers API
const send = (method: string, path: string, body?: object) => call('/api/suppliers', method, path, body);

// a PO's total
const poTotal = (p: Po) => p.lines.reduce((s, l) => s + l.qty * l.unitCost, 0);

// "Chicken breast · 15 kg +1 more"
const poSummary = (p: Po) => `${p.lines[0].name} · ${fmtQty(p.lines[0].qty)} ${p.lines[0].unit}` + (p.lines.length > 1 ? ` +${p.lines.length - 1} more` : '');

// the PO groups, in the mock's order: [status, heading, badge class]
const GROUPS: [PoStatus, string, string][] = [
  ['Awaiting Approval', 'Awaiting approval', 'await'], ['Draft', 'Drafts', 'draft'], ['Approved', 'Approved · arriving', 'conf'],
  ['Received', 'Received', 'recv'], ['Rejected', 'Rejected', 'rej'],
];
const OPEN: PoStatus[] = ['Draft', 'Awaiting Approval', 'Approved'];

const chev = <svg className="chev" width="11" height="11" viewBox="0 0 16 16" aria-hidden="true"><path d={P.chev} style={stroke(1.6)} /></svg>;

export default function Suppliers({ me }: { me: User }) {
  const [data, setData] = useState<Data | null>(null);
  const [tab, setTab] = useState<'sug' | 'po' | 'dir'>(new URLSearchParams(location.search).get('tab') === 'po' ? 'po' : 'sug'); // ?tab=po opens purchase orders
  const [switched, setSwitched] = useState(false);           // the tab panel fades in after a switch
  const [view, setView] = useState<'main' | 'audit'>('main');
  const [openRows, setOpenRows] = useState<Record<string, boolean>>({});
  const [added, setAdded] = useState<string[]>([]);           // suggestions picked with "Add to order"
  const [moreOpen, setMoreOpen] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState('');                       // which row button shows a spinner
  const [spin, setSpin] = useState(false);
  const modal = useModal<'draft' | 'sup' | 'delsup' | 'pdf' | 'recv'>();
  const [targetId, setTargetId] = useState<string | null>(null); // the PO or supplier the open modal is about
  const { toast, el: toastEl } = useCardToast();

  // load the signed-in user and the page data
  async function load() {
    const r = await send('GET', '');
    if (r.ok) setData(r.data);
  }
  useEffect(() => {
    load();
  }, []);

  // entrance animation once the page has its data
  const ready = !!(me && data);
  useEffect(() => {
    if (!ready) return;
    document.documentElement.classList.add('anim');
    const t = setTimeout(() => document.documentElement.classList.remove('anim'), 2200);
    return () => clearTimeout(t);
  }, [ready]);

  // Escape closes the open modal
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && modal.name) modal.close(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  if (!data) return null;
  const po = data.pos.find(p => p.id === targetId) ?? null;
  const sup = data.suppliers.find(s => s.id === targetId) ?? null;
  const toggleRow = (key: string) => setOpenRows(r => ({ ...r, [key]: !r[key] }));

  // open a modal about a PO or supplier (or nothing)
  function openModal(name: 'draft' | 'sup' | 'delsup' | 'pdf' | 'recv', id: string | null = null) {
    setTargetId(id);
    modal.open(name);
  }

  // switch tabs
  function showTab(t: 'sug' | 'po' | 'dir') {
    setTab(t);
    setSwitched(true);
  }

  // ---------- suggestions ----------

  // "Recalculate": read stock and minimums again
  async function recalc() {
    setSpin(false);
    requestAnimationFrame(() => setSpin(true));
    await load();
    setTimeout(() => toast('Forecast recalculated', 'Suggestions refreshed from current stock and minimum levels.'), 600);
  }

  // "Add to order": pick or unpick a suggestion for the draft purchase orders
  function toggleAdd(s: Suggestion) {
    setAdded(a => (a.includes(s.ingredientId) ? a.filter(id => id !== s.ingredientId) : [...a, s.ingredientId]));
  }
  const picked = data.suggestions.filter(s => added.includes(s.ingredientId));
  const pickedTotal = picked.reduce((sum, s) => sum + s.suggested * s.cost, 0);

  // ---------- purchase orders ----------

  // Submit / Cancel straight from the row
  async function rowAction(p: Po, action: 'submit' | 'cancel') {
    setBusy(action + p.id);
    const r = await send('POST', `/po/${p.id}/${action}`);
    await load();
    setBusy('');
    if (!r.ok) return toast('Not saved', r.data.error || 'Something went wrong. Try again.', 'err');
    if (action === 'submit') toast(`${p.code} submitted`, 'Waiting for the business owner to approve.');
    else toast(`${p.code} cancelled`, 'Removed before sending · nothing was deducted or received.');
  }

  // a modal finished: reload, close it, confirm with a toast
  async function done(title: string, body: string) {
    await load();
    modal.close();
    toast(title, body);
  }

  return (
    <>

      {/* page header */}
      <div className="phead">
        <div>
          <div className="crumb">{me.companyName} · <b>Suppliers</b></div>
          <h1>Suppliers &amp; restocking</h1>
          <p className="sub">Forecast what to buy, then track every purchase order until it arrives.</p>
        </div>
        <div className="cta">
          <button className={'btn btn-ghost' + (spin ? ' spin' : '')} id="recalc" onClick={recalc}>
            <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true"><path d="M13.5 8a5.5 5.5 0 11-1.6-3.9M13.5 2.5v2.6h-2.6" style={stroke(1.5)} /></svg>
            Recalculate
          </button>
          <button className="btn btn-dark" onClick={() => openModal('sup')}>+ Add supplier</button>
        </div>
      </div>

      {/* tiles */}
      <div className="tiles">
        <div className="tile glassP" style={{ '--d': '.04s' } as CSSProperties}><div className="l">Items to restock</div><div className="v num">{data.suggestions.length}</div><div className="s">at or below their minimum level</div></div>
        <div className="tile glassP" style={{ '--d': '.1s' } as CSSProperties}><div className="l">Awaiting approval</div><div className="v num" style={{ color: 'var(--amber)' }}>{data.pos.filter(p => p.status === 'Awaiting Approval').length}</div><div className="s">submitted by staff for your decision</div></div>
      </div>

      {/* tabs */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginTop: 18 }} hidden={view !== 'main'}>
        <div className="tabsbar anim" role="tablist" aria-label="Suppliers sections" style={{ '--d': '.28s', marginTop: 0 } as CSSProperties}>
          <button role="tab" aria-selected={tab === 'sug'} onClick={() => showTab('sug')}>Restock suggestions</button>
          <button role="tab" aria-selected={tab === 'po'} onClick={() => showTab('po')}>Purchase orders</button>
          <button role="tab" aria-selected={tab === 'dir'} onClick={() => showTab('dir')}>Supplier directory</button>
        </div>
        <button type="button" className="btn btn-ghost" style={{ marginLeft: 'auto', padding: '10px 16px', fontSize: 13 }} onClick={() => setView('audit')}>
          <Icon d={P.clock} size={13} />View audit trail
        </button>
      </div>

      {view === 'main' && (
        <div className="panes">
          {/* tab 1: restock suggestions */}
          {tab === 'sug' && (
            <div className={'panel tcard glassP' + (switched ? ' fadein' : '')} id="p-sug" role="tabpanel" style={{ '--d': '.34s' } as CSSProperties}>
              <h2>Restock suggestions</h2>
              <div className="hsub">From current stock and minimum levels. Tap a row to see how each quantity was worked out.</div>
              <div className="tblwrap">
                <table aria-label="Restock suggestions">
                  <thead><tr><th>Ingredient</th><th>Status</th><th>Available</th><th>Suggested qty</th><th>Est. cost</th><th>Supplier</th><th style={{ textAlign: 'right' }}>Action</th></tr></thead>
                  <tbody>
                    {!data.suggestions.length && <tr><td colSpan={7}><Empty t="Nothing to restock" s="Every ingredient is above its minimum level." /></td></tr>}
                    {data.suggestions.flatMap(s => {
                      const key = 's' + s.ingredientId, isOpen = !!openRows[key], isAdded = added.includes(s.ingredientId);
                      return [
                        <tr key={key} className={'prow' + (isOpen ? ' open' : '')} aria-expanded={isOpen} onClick={() => toggleRow(key)}>
                          <td>
                            <span className="supname" style={{ display: 'flex', alignItems: 'center' }}>{chev}{s.name}</span>
                            <div className="supcode" style={{ marginLeft: 18 }}>{s.sku} · {s.category}</div>
                          </td>
                          <td><span className={'badge ' + s.level}><i></i>{s.level === 'crit' ? 'Critical' : 'Low stock'}</span></td>
                          <td className="num" style={s.stock <= 0 ? { color: 'var(--red)', fontWeight: 600 } : undefined}>{fmtQty(s.stock)} {s.unit}</td>
                          <td className="num" style={{ fontWeight: 700 }}>{fmtQty(s.suggested)} {s.unit}</td>
                          <td className="num">{rm(s.suggested * s.cost)}</td>
                          <td style={{ fontSize: 12, color: 'var(--ink2)' }}>{s.supplier}</td>
                          <td><div className="acts">
                            <button type="button" className={'btn btn-dark' + (isAdded ? ' added' : '')} style={{ padding: '8px 14px', fontSize: 12 }}
                              onClick={e => { e.stopPropagation(); toggleAdd(s); }}>{isAdded ? 'Added ✓' : 'Add to order'}</button>
                          </div></td>
                        </tr>,
                        <tr key={key + 'x'} className={'exprow' + (isOpen ? ' open' : '')}>
                          <td colSpan={7}><div className="expbox"><div className="expin"><div className="exppad" style={{ fontSize: 12, color: 'var(--ink2)', lineHeight: 1.65 }}>
                            Stock is {fmtQty(s.stock)} {s.unit}, at or below the minimum of {fmtQty(s.min)} {s.unit}.{' '}
                            {s.min > 0
                              ? `Ordering ${fmtQty(s.suggested)} ${s.unit} brings it back to ${fmtQty(s.stock + s.suggested)} ${s.unit}, about twice the minimum, so there is a buffer before the next delivery.`
                              : `Ordering ${fmtQty(s.suggested)} ${s.unit} gets it back in stock.`}{' '}
                            {`Priced at ${rm(s.cost)} per ${s.unit} from ${s.supplier}.`}
                          </div></div></div></td>
                        </tr>,
                      ];
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* tab 2: purchase orders, grouped by status */}
          {tab === 'po' && (
            <div className={'panel tcard glassP' + (switched ? ' fadein' : '')} role="tabpanel">
              <h2>Purchase orders</h2>
              <div className="hsub">Grouped by status · open a PDF to review and approve. Receiving a PO updates stock automatically.</div>
              <div className="tblwrap">
                <table aria-label="Purchase orders">
                  <thead><tr><th>PO number</th><th>Supplier · items</th><th>Total</th><th style={{ textAlign: 'right' }}>Actions</th></tr></thead>
                  <tbody>
                    {!data.pos.length && <tr><td colSpan={4}><Empty t="No purchase orders yet" s="Add items from Restock suggestions to create a draft." /></td></tr>}
                    {GROUPS.flatMap(([status, heading, cls]) => {
                      const list = data.pos.filter(p => p.status === status);
                      if (!list.length) return [];
                      return [
                        <tr key={status} className="grphd"><td colSpan={4}>
                          <span className={'stbadge ' + cls} style={{ marginRight: 8 }}><i></i>{heading}</span>
                          <span className="gcnt num">{list.length} order{list.length === 1 ? '' : 's'}</span>
                        </td></tr>,
                        ...list.flatMap(p => {
                          const key = 'p' + p.id, isOpen = !!openRows[key];
                          return [
                            <tr key={key} className={'prow' + (isOpen ? ' open' : '')} aria-expanded={isOpen} onClick={() => toggleRow(key)}>
                              <td><span className="mono">{chev}{p.code}</span><div className="supcode" style={{ marginLeft: 18 }}>{fmtDate(p.createdAt)} · by {firstName(p.byName)}</div></td>
                              <td><div style={{ fontSize: 13, fontWeight: 600 }}>{p.supplier}</div><div className="supcode">{poSummary(p)}</div></td>
                              <td className="num" style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>{rm(poTotal(p))}</td>
                              <td><div className="acts" onClick={e => e.stopPropagation()}>
                                <button className="btn btn-ghost" onClick={() => openModal('pdf', p.id)}>PDF</button>
                                {p.status === 'Draft' && (
                                  <button className="btn btn-ghost" disabled={busy === 'submit' + p.id} onClick={() => rowAction(p, 'submit')}>
                                    {busy === 'submit' + p.id ? <span className="spinner" aria-hidden="true" /> : 'Submit'}
                                  </button>
                                )}
                                {p.status === 'Approved' && <button className="btn btn-ghost" onClick={() => openModal('recv', p.id)}>Mark received</button>}
                                {OPEN.includes(p.status) && (
                                  <button className="ibtn del" aria-label={'Cancel ' + p.code} disabled={busy === 'cancel' + p.id} onClick={() => rowAction(p, 'cancel')}><Icon d={P.trash} size={13} /></button>
                                )}
                              </div></td>
                            </tr>,
                            <tr key={key + 'x'} className={'exprow' + (isOpen ? ' open' : '')}>
                              <td colSpan={4}><div className="expbox"><div className="expin"><div className="exppad">
                                {p.lines.map(l => (
                                  <div className="lineit" key={l.id}><span className="n">{l.name}</span><span className="q num">{fmtQty(l.qty)} {l.unit} · {rm(l.unitCost)}/{l.unit}</span><span className="p num">{rm(l.qty * l.unitCost)}</span></div>
                                ))}
                                <div className="lineit"><span className="n" style={{ fontWeight: 700 }}>Total</span><span className="q"></span><span className="p num" style={{ fontWeight: 700 }}>{rm(poTotal(p))}</span></div>
                                {p.status === 'Rejected' && p.rejectReason && <div style={{ marginTop: 9, fontSize: 11, color: 'var(--red)', fontWeight: 600 }}>Rejected: {p.rejectReason}</div>}
                              </div></div></div></td>
                            </tr>,
                          ];
                        }),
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
              <div className="hsub">The ingredients each supplier is linked to feed the restock suggestions.</div>
              <div className="tblwrap">
                <table aria-label="Supplier directory">
                  <thead><tr><th>Supplier</th><th>Contact</th><th>Ingredients supplied</th><th>Lead time</th><th>Payment terms</th><th style={{ textAlign: 'right' }}>Actions</th></tr></thead>
                  <tbody>
                    {!data.suppliers.length && (
                      <tr><td colSpan={6}>
                        <Empty t="No suppliers yet" s="Add your first supplier">
                          <button className="btn btn-dark" style={{ marginTop: 16 }} onClick={() => openModal('sup')}>+ Add supplier</button>
                        </Empty>
                      </td></tr>
                    )}
                    {data.suppliers.map(s => {
                      // show 2 chips and "+N more" until opened
                      const all = moreOpen[s.id], ings = all ? s.ingredients : s.ingredients.slice(0, 2);
                      return (
                        <tr key={s.id}>
                          <td><div className="supname">{s.name}</div><div className="supcode">{s.code}</div></td>
                          <td style={{ fontSize: 13 }}>
                            <div style={{ fontWeight: 600 }}>{s.contact || 'Not set'}</div>
                            <div className="num" style={{ fontSize: 11, color: 'var(--ink3)', marginTop: 2 }}>{s.phone}</div>
                            <div className="num" style={{ fontSize: 11, color: 'var(--ink3)', marginTop: 2 }}>{s.email}</div>
                          </td>
                          <td><div className="ingchips">
                            {ings.map(i => <span key={i.id}>{i.name}</span>)}
                            {s.ingredients.length > 2 && (
                              <button type="button" className="morechip" onClick={() => setMoreOpen(m => ({ ...m, [s.id]: !m[s.id] }))}>
                                {all ? 'Show less' : `+${s.ingredients.length - 2} more`}
                              </button>
                            )}
                          </div></td>
                          <td className="num" style={{ whiteSpace: 'nowrap' }}>{leadLabel(s.leadTime)}</td>
                          <td><span className="netbadge">{s.terms}</span></td>
                          <td><div className="acts">
                            <button className="ibtn" aria-label={'Edit ' + s.name} onClick={() => openModal('sup', s.id)}><Icon d={P.pencil} size={13} /></button>
                            <button className="ibtn del" aria-label={'Delete ' + s.name} onClick={() => openModal('delsup', s.id)}><Icon d={P.trash} size={13} /></button>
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
          subtitle="Every PO drafted, approved, rejected, received or cancelled · newest first." back={() => setView('main')} />
      )}

      {/* sticky summary bar for the picked suggestions */}
      <div className={'sumbar' + (view === 'main' && tab === 'sug' && picked.length ? ' on' : '')}>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="st num">{picked.length} item{picked.length === 1 ? '' : 's'} · {rm(pickedTotal)}</div>
          <div className="ss">Grouped by supplier into draft purchase orders</div>
        </div>
        <button className="btn btn-dark" onClick={() => openModal('draft')}>Create draft purchase orders</button>
      </div>

      {/* modals */}
      <div className={'overlay' + (modal.shown ? ' open' : '')} hidden={!modal.name} onClick={e => { if (e.target === e.currentTarget) modal.close(); }}>
        {modal.name === 'draft' && (
          <DraftModal picked={picked} close={modal.close} created={async n => {
            setAdded([]);
            await done(`${n} draft PO${n === 1 ? '' : 's'} created`, 'Find them under Purchase orders · submit each one for approval.');
          }} />
        )}
        {modal.name === 'sup' && (
          <SupplierModal editing={sup} data={data} close={modal.close} saved={async edited => {
            await load();
            modal.close();
            showTab('dir');
            toast(edited ? 'Supplier updated' : 'Supplier added', 'The ingredients linked to a supplier feed the restock suggestions.');
          }} />
        )}
        {/* a supplier that still has ingredients can't be removed: every ingredient needs a supplier */}
        {modal.name === 'delsup' && sup && sup.ingredients.length > 0 && (
          <div className="modal" role="dialog" aria-modal="true" aria-labelledby="mDelSupT" style={{ width: 'min(400px,100%)' }}>
            <div className="mh"><h2 id="mDelSupT">Move the ingredients of <span>{sup.name}</span> first</h2><CloseButton close={modal.close} /></div>
            <div className="mb">
              <p className="micro" style={{ margin: '2px 0 0', fontSize: 13, lineHeight: 1.6, color: 'var(--ink2)' }}>
                {sup.ingredients.length} {sup.ingredients.length === 1 ? 'ingredient is' : 'ingredients are'} still linked to this supplier
                {' · '}<b>{sup.ingredients.slice(0, 4).map(i => i.name).join(', ')}{sup.ingredients.length > 4 ? ` and ${sup.ingredients.length - 4} more` : ''}</b>.
                Every ingredient needs a supplier, so link {sup.ingredients.length === 1 ? 'it' : 'them'} to another supplier first: edit that supplier and add {sup.ingredients.length === 1 ? 'it' : 'them'} under Ingredients supplied. Then this supplier can be removed.
              </p>
              <div className="mfoot">
                <button className="btn btn-dark" style={{ padding: '11px 20px', fontSize: 13 }} onClick={modal.close}>Close</button>
              </div>
            </div>
          </div>
        )}
        {modal.name === 'delsup' && sup && !sup.ingredients.length && (
          <div className="modal" role="dialog" aria-modal="true" aria-labelledby="mDelSupT" style={{ width: 'min(400px,100%)' }}>
            <div className="mh"><h2 id="mDelSupT">Remove <span>{sup.name}</span>?</h2><CloseButton close={modal.close} /></div>
            <div className="mb">
              <p className="micro" style={{ margin: '2px 0 0', fontSize: 13, lineHeight: 1.6, color: 'var(--ink2)' }}>No ingredients are linked to this supplier. Their past purchase orders stay in the history.</p>
              <div className="mfoot">
                <button className="btn btn-ghost" style={{ padding: '11px 20px', fontSize: 13 }} onClick={modal.close}>Cancel</button>
                <button className="btn btn-red-solid" style={{ background: 'var(--red)', color: '#fff', padding: '11px 20px', fontSize: 13 }} onClick={async () => {
                  const r = await send('DELETE', `/directory/${sup.id}`);
                  if (!r.ok) { modal.close(); await load(); return toast('Not removed', r.data.error || 'Something went wrong. Try again.', 'err'); }
                  done(`${sup.name} removed`, 'Their past purchase orders stay in the history.');
                }}>Remove supplier</button>
              </div>
            </div>
          </div>
        )}
        {modal.name === 'pdf' && po && <PdfModal po={po} data={data} close={modal.close} toast={toast} done={done} />}
        {modal.name === 'recv' && po && <ReceiveModal po={po} close={modal.close} done={done} />}
      </div>

      {toastEl}
    </>
  );
}

// ---------- create draft purchase orders ----------

function DraftModal({ picked, close, created }: { picked: Suggestion[]; close: () => void; created: (n: number) => void }) {
  const [state, setState] = useState<'' | 'saving' | 'saved'>('');
  const [made, setMade] = useState(0);
  const [error, setError] = useState('');

  // the picked items grouped by supplier
  const suppliers = [...new Set(picked.map(s => s.supplier))];
  const total = picked.reduce((sum, s) => sum + s.suggested * s.cost, 0);

  // create one draft PO per supplier
  async function confirm() {
    setState('saving');
    const r = await send('POST', '/drafts', { ingredientIds: picked.map(s => s.ingredientId) });
    if (!r.ok) { setState(''); return setError(r.data.error || 'Something went wrong. Try again.'); }
    setMade(r.data.codes.length);
    setState('saved');
    setTimeout(() => created(r.data.codes.length), 1100);
  }

  return (
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby="mDraftT">
      <div className="mh">
        <div><h2 id="mDraftT">Draft purchase orders</h2>
          <div className="ms">{picked.length} item{picked.length === 1 ? '' : 's'} · {suppliers.length} supplier{suppliers.length === 1 ? '' : 's'} · {rm(total)}</div></div>
        <CloseButton close={close} />
      </div>
      <div className="mb">
        {suppliers.map(name => {
          const items = picked.filter(s => s.supplier === name);
          return (
            <div className="sup" key={name}>
              <div className="sh">{name}<span className="tot num">{rm(items.reduce((sum, s) => sum + s.suggested * s.cost, 0))}</span></div>
              <div className="items">
                {items.map(s => <div className="lineit" key={s.ingredientId}><span className="n">{s.name}</span><span className="q num">{fmtQty(s.suggested)} {s.unit}</span><span className="p num">{rm(s.suggested * s.cost)}</span></div>)}
              </div>
            </div>
          );
        })}
        <p className="micro">Drafts appear under Purchase orders, ready to submit for approval.</p>
        {error && <p className="micro" style={{ color: 'var(--red)', fontWeight: 600 }}>{error}</p>}
        <div className="mfoot">
          <button type="button" className="btn btn-ghost" onClick={close}>Cancel</button>
          <button type="button" className={'btn btn-dark' + (state === 'saved' ? ' ok' : '')} disabled={!!state} onClick={confirm}>
            {state === 'saving' ? <><span className="spinner" aria-hidden="true" />Creating…</>
              : state === 'saved' ? <><Icon d={P.tick} size={14} w={2} />{made} draft{made === 1 ? '' : 's'} created</>
              : 'Create drafts'}
          </button>
        </div>
      </div>
    </div>
  );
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
  const c = data.company;

  // approve: the PO is confirmed with the supplier
  async function approve() {
    setBusy(true);
    const r = await send('POST', `/po/${po.id}/approve`);
    setBusy(false);
    if (!r.ok) return toast('Not approved', r.data.error || 'Something went wrong. Try again.', 'err');
    done(`${po.code} approved`, `Confirmed with ${po.supplier} · mark it received when the delivery arrives.`);
  }

  // reject: first click shows the reason box, second click sends it
  async function reject() {
    if (!rejecting) { setRejecting(true); setTimeout(() => document.getElementById('apReason')?.focus(), 0); return; }
    const e = reasonError(reason);
    if (e) { setErr(e === 'A reason is required' ? 'A reason is required to reject' : e); return document.getElementById('apReason')?.focus(); }
    setBusy(true);
    const r = await send('POST', `/po/${po.id}/reject`, { reason });
    setBusy(false);
    if (!r.ok) return setErr(r.data.errors?.apReason || r.data.error || 'Something went wrong. Try again.');
    done(`${po.code} rejected`, `Returned to ${firstName(po.byName)} with your reason. Nothing was ordered.`);
  }

  return (
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby="mApproveT" style={{ width: 'min(640px,100%)' }}>
      <div className="mh">
        <div><h2 id="mApproveT">Purchase order</h2><div className="ms">{po.code} · drafted by {firstName(po.byName)} · as sent to the supplier</div></div>
        <CloseButton close={close} />
      </div>
      <div className="mb">
        <div className="pdfbar">
          <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 1.5h5.5L13 5v9.5H4zM9.5 1.5V5H13" style={{ fill: 'none', stroke: 'currentColor', strokeWidth: 1.3, strokeLinejoin: 'round' }} /></svg>
          <span className="num">{po.code}.pdf</span><span style={{ marginLeft: 'auto' }}>1 page · A4</span>
        </div>
        <div className="paper">
          {signed && <div className="stamp ok">Approved</div>}
          {po.status === 'Rejected' && <div className="stamp bad">Rejected</div>}
          {po.status === 'Awaiting Approval' && <div className="stamp wait">For approval</div>}
          <div className="lh">
            <div><div className="shop">{c.name}</div><div className="addr">{c.address} · {showPhone(c.phone)}<br />{c.email}</div></div>
            <div className="pot"><div className="t">Purchase order</div><div className="n">{po.code}</div><div className="d">{fmtDate(po.createdAt)}</div></div>
          </div>
          <div className="meta">
            <div className="b"><div className="bl">Supplier</div><div className="bv">{po.supplier}<br />Attn: {po.contact ? `${po.contact} · ${po.phone}` : po.phone}</div></div>
            <div className="b"><div className="bl">Terms</div><div className="bv">Lead time {leadLabel(po.leadTime)}<br />Payment {po.terms}</div></div>
          </div>
          <table className="ptab">
            <thead><tr><th>#</th><th>Item</th><th className="r">Qty</th><th className="r">Unit price (RM)</th><th className="r">Amount</th></tr></thead>
            <tbody>
              {po.lines.map((l, i) => (
                <tr key={l.id}><td className="num">{i + 1}</td><td>{l.name}</td><td className="r num">{fmtQty(l.qty)} {l.unit}</td><td className="r num">{l.unitCost.toFixed(2)}</td><td className="r num">{rm(l.qty * l.unitCost)}</td></tr>
              ))}
            </tbody>
          </table>
          <div className="tots"><div className="box">
            <div className="tr2"><span>Subtotal</span><span className="num">{rm(poTotal(po))}</span></div>
            <div className="tr2"><span>Delivery</span><span className="num">RM 0.00</span></div>
            <div className="tr2 g"><span>Total</span><span className="num">{rm(poTotal(po))}</span></div>
          </div></div>
          <div className="foot2">
            <div className="by">Drafted by {firstName(po.byName)} · {fmtDate(po.createdAt)}<br />Yeo Inventory · generated document</div>
            <div className="sig"><div className="ln">{signed && po.approvedBy ? firstName(po.approvedBy) : ''}</div>Approved by business owner</div>
          </div>
        </div>
        {deciding && rejecting && (
          <div className={'f' + (err ? ' invalid' : '')} style={{ marginTop: 14 }}>
            <label htmlFor="apReason">Rejection reason</label>
            <input className="fld" id="apReason" type="text" placeholder="e.g. over budget this week, wrong supplier" value={reason}
              onChange={e => { setReason(e.target.value); if (e.target.value.trim()) setErr(''); }} />
            <p className="ferr">{err}</p>
          </div>
        )}
        {deciding && <p className="micro">Approving confirms the order with the supplier. The decision is recorded against your account.</p>}
        {po.status === 'Awaiting Approval' && !data.isOwner && <p className="micro">Waiting for the business owner to approve.</p>}
        <div className="mfoot">
          <button type="button" className="btn btn-ghost" style={{ flex: '0 0 auto' }} onClick={() => window.print()}>Download PDF</button>
          {deciding ? <>
            <button type="button" className="btn btn-redline" disabled={busy} onClick={reject}>{rejecting ? 'Confirm rejection' : 'Reject'}</button>
            <button type="button" className="btn btn-green" disabled={busy} onClick={approve}>{busy && !rejecting ? <><span className="spinner" aria-hidden="true" />Approving…</> : 'Approve'}</button>
          </> : <button type="button" className="btn btn-dark" onClick={close}>Close</button>}
        </div>
      </div>
    </div>
  );
}

// ---------- mark received: each line becomes a new batch with its expiry date ----------

function ReceiveModal({ po, close, done }: { po: Po; close: () => void; done: (title: string, body: string) => void }) {
  const [dates, setDates] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Form>({});
  const [busy, setBusy] = useState(false);

  // check every expiry date, then receive into stock
  async function confirm() {
    const local: Form = {};
    for (const l of po.lines) { const e = expiryError(dates[l.id] ?? ''); if (e) local['exp' + l.id] = e; }
    if (hasErrors(local)) return setErrors(local);
    setBusy(true);
    const r = await send('POST', `/po/${po.id}/receive`, { expiries: dates });
    setBusy(false);
    if (!r.ok) return setErrors(r.data.errors ?? { ['exp' + po.lines[0].id]: r.data.error || 'Something went wrong. Try again.' });
    const first = po.lines[0], more = po.lines.length - 1;
    done('Stock updated', `${fmtQty(first.qty)} ${first.unit} ${first.name.toLowerCase()} added${more ? ` (+${more} more item${more > 1 ? 's' : ''})` : ''} · recorded in stock movement log.`);
  }

  return (
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby="mRecvT">
      <div className="mh">
        <div><h2 id="mRecvT">Mark received</h2><div className="ms">{po.code} · {po.supplier}</div></div>
        <CloseButton close={close} />
      </div>
      <div className="mb">
        <p className="micro" style={{ margin: '0 0 14px' }}>Each line goes into stock as a new batch. Enter the expiry date on the delivery.</p>
        {po.lines.map(l => (
          <Field key={l.id} id={'exp' + l.id} label={`${l.name} · ${fmtQty(l.qty)} ${l.unit}`} error={errors['exp' + l.id]}>
            <input className="fld" id={'exp' + l.id} type="date" min={todayIso()} value={dates[l.id] ?? ''}
              onChange={e => { setDates(d => ({ ...d, [l.id]: e.target.value })); setErrors(({ ['exp' + l.id]: _, ...rest }) => rest); }} />
          </Field>
        ))}
        <div className="mfoot">
          <button type="button" className="btn btn-ghost" onClick={close}>Cancel</button>
          <button type="button" className="btn btn-dark" disabled={busy} onClick={confirm}>
            {busy ? <><span className="spinner" aria-hidden="true" />Receiving…</> : 'Mark received'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------- add / edit supplier ----------

function SupplierModal({ editing, data, close, saved }: { editing: Supplier | null; data: Data; close: () => void; saved: (edited: boolean) => void }) {
  const s = editing;
  const [f, setF] = useState<Form>({
    supName: s?.name ?? '', supContact: s?.contact ?? '', supEmail: s?.email ?? '',
    // the saved +60… number is split back into its country and the number
    supCountry: s ? splitPhone(s.phone).iso : 'MY', supPhone: s ? splitPhone(s.phone).national : '',
    supLead: s ? String(s.leadTime) : '1', supTerms: s?.terms ?? 'Net 30',
  });
  const [ings, setIngs] = useState<{ id: string; name: string }[]>(s ? s.ingredients : []);
  const [query, setQuery] = useState('');
  const [listOpen, setListOpen] = useState(false);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [serverErrors, setServerErrors] = useState<Form>({});
  const [state, setState] = useState<'' | 'saving' | 'saved'>('');

  // check the form (the same check runs again on the server)
  // (the ingredients this supplier already has stay linked: every ingredient needs a supplier, so one only
  // leaves by being linked to another supplier)
  const linked = s ? s.ingredients.map(i => i.id) : [];
  const ctx = { names: data.suppliers.filter(x => x.id !== s?.id).map(x => x.name.toLowerCase()), ingredientIds: data.ingredients.map(i => i.id), linked };
  const ids = ings.map(i => i.id);
  const errors: Form = { ...checkSupplier(f, ids, ctx), ...serverErrors };
  const err = (id: string) => (touched[id] ? errors[id] : '');
  const touch = (id: string) => setTouched(t => ({ ...t, [id]: true }));
  const set = (id: string, v: string) => { setF(p => ({ ...p, [id]: v })); setServerErrors(({ [id]: _, ...rest }) => rest); };

  // which supplier an ingredient is linked to now (picking it here moves it to this supplier)
  const ownerOf = (id: string) => data.suppliers.find(x => x.id !== s?.id && x.ingredients.some(i => i.id === id))?.name;
  const q = query.trim().toLowerCase();
  const hits = data.ingredients.filter(i => !ids.includes(i.id) && (!q || i.name.toLowerCase().includes(q)));

  // save: check everything, then add or update through the API
  async function save() {
    setTouched({ supName: true, supContact: true, supPhone: true, supEmail: true, supIng: true });
    if (hasErrors(checkSupplier(f, ids, ctx))) return;
    setState('saving');
    const body = { ...f, ingredientIds: ids };
    const r = s ? await send('PUT', `/directory/${s.id}`, body) : await send('POST', '/directory', body);
    if (!r.ok) { setState(''); return setServerErrors(r.data.errors ?? { supName: r.data.error || 'Something went wrong. Try again.' }); }
    setState('saved');
    setTimeout(() => saved(!!s), 900);
  }

  return (
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby="mSupT">
      <div className="mh">
        <div><h2 id="mSupT">{s ? 'Edit supplier' : 'Add supplier'}</h2><div className="ms">Linked ingredients power the restock suggestions.</div></div>
        <CloseButton close={close} />
      </div>
      <div className="mb">
        <Field id="supName" label="Supplier name" error={err('supName')}>
          <input className="fld" id="supName" type="text" placeholder="e.g. Bintang Spice Trading Sdn Bhd" maxLength={100} value={f.supName} onChange={e => set('supName', e.target.value)} onBlur={() => touch('supName')} />
        </Field>
        <div className="frow">
          <Field id="supContact" label="Contact person" error={err('supContact')}>
            <input className="fld" id="supContact" type="text" placeholder="e.g. Faridah Ismail" maxLength={100} value={f.supContact} onChange={e => set('supContact', e.target.value)} onBlur={() => touch('supContact')} />
          </Field>
          <Field id="supPhone" label="Phone" error={err('supPhone')}>
            <PhoneInput id="supPhone" iso={f.supCountry} phone={f.supPhone} placeholder={f.supCountry === 'MY' ? '03-1234 5678' : undefined}
              onIso={v => set('supCountry', v)} onPhone={v => set('supPhone', v)} onBlur={() => touch('supPhone')} />
          </Field>
        </div>
        <Field id="supEmail" label="Email" error={err('supEmail')}>
          <input className="fld" id="supEmail" type="email" placeholder="orders@supplier.com" maxLength={254} autoComplete="off" value={f.supEmail} onChange={e => set('supEmail', e.target.value)} onBlur={() => touch('supEmail')} />
        </Field>
        <Field id="supIngSearch" label="Ingredients supplied · optional" error={err('supIng')}>
          <div className="combo">
            <svg className="ci" width="12" height="12" viewBox="0 0 16 16" aria-hidden="true"><path d={P.search} style={stroke(1.5)} /></svg>
            <input className="fld" id="supIngSearch" type="text" placeholder="Search ingredients…" autoComplete="off" style={{ paddingLeft: 32 }}
              value={query} onChange={e => { setQuery(e.target.value); setListOpen(true); }} onFocus={() => setListOpen(true)}
              onBlur={() => setTimeout(() => setListOpen(false), 120)}
              onKeyDown={e => { if (e.key === 'Escape' && listOpen) { e.stopPropagation(); setListOpen(false); } }} />
            <div className="clist" hidden={!listOpen}>
              {hits.length ? hits.map(i => (
                <button key={i.id} type="button" onMouseDown={e => { e.preventDefault(); setIngs([...ings, i]); setQuery(''); }}>
                  {i.name}{ownerOf(i.id) && <span style={{ color: 'var(--ink3)', fontWeight: 600 }}> · now with {ownerOf(i.id)}</span>}
                </button>
              )) : <div className="none">No ingredient matches</div>}
            </div>
          </div>
          <div className="ingchips selchips" style={{ marginTop: 9 }}>
            {ings.map(i => (
              <span key={i.id}><span className="nm2">{i.name}</span>
                {/* one this supplier already has can't be dropped here: it moves when another supplier links it */}
                {!linked.includes(i.id) && (
                  <button type="button" className="rmx" aria-label={'Remove ' + i.name} onClick={() => setIngs(ings.filter(x => x.id !== i.id))}>
                    <svg width="9" height="9" viewBox="0 0 16 16" aria-hidden="true"><path d={P.x} style={stroke(1.6)} /></svg>
                  </button>
                )}
              </span>
            ))}
            {!ings.length && <span style={{ borderStyle: 'dashed', color: 'var(--ink3)' }}>Nothing linked yet</span>}
          </div>
          <p className="micro" style={{ margin: '8px 2px 0' }}>
            {linked.length ? 'Ingredients already linked stay until another supplier takes them · every ingredient needs a supplier.' : 'You can link ingredients now or later · an ingredient picked here moves to this supplier.'}
          </p>
        </Field>
        <div className="frow">
          <div className="f"><label htmlFor="supLead">Lead time</label>
            <select className="fld" id="supLead" value={f.supLead} onChange={e => set('supLead', e.target.value)}>{leadTimes.map(t => <option key={t.days} value={String(t.days)}>{t.label}</option>)}</select></div>
          <div className="f"><label htmlFor="supTerms">Payment terms</label>
            <select className="fld" id="supTerms" value={f.supTerms} onChange={e => set('supTerms', e.target.value)}>{paymentTerms.map(t => <option key={t}>{t}</option>)}</select></div>
        </div>
        <div className="mfoot">
          <button type="button" className="btn btn-ghost" onClick={close}>{s ? 'Discard changes' : 'Cancel'}</button>
          <button type="button" className={'btn btn-dark' + (state === 'saved' ? ' ok' : '')} disabled={!!state} onClick={save}>
            {state === 'saving' ? <><span className="spinner" aria-hidden="true" />Saving…</>
              : state === 'saved' ? <><Icon d={P.tick} size={14} w={2} />Supplier saved</>
              : s ? 'Save changes' : 'Save supplier'}
          </button>
        </div>
      </div>
    </div>
  );
}
