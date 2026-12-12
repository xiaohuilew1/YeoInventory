// Ingredients: the register with batches and expiry status, the company's categories and storage locations,
// the daily work (receive a delivery, record wastage, record a stock count) and each ingredient's movement history.
// Everyone does the daily work; the business owner and administrators also manage the register.
// Markup, CSS and copy follow design/ingredients.html; everything is read from and saved to the API.
import { useEffect, useState } from 'react';
import type { ChangeEvent, ClipboardEvent, CSSProperties, FormEvent, KeyboardEvent as KeyEvent, MouseEvent as CellMouseEvent, ReactNode } from 'react';
import { go, pageZoom, User, manages } from './api';
import {
  call, fmtDate, firstName, when, useModal, useToast, Field, CloseButton, Count, Icon, P, stroke,
  ListModal, AuditTimeline, Category, Layer, layerOpen, Toast, typed, useLeave, useLimit, changed, type Guard,
} from './ui';
import { Form, hasErrors } from '../../shared/validate';
import { sameName, lastExpiry } from '../../shared/schemas';
import { Combo } from './Combo';
import { DatePicker, tomorrow } from './DatePicker';
import {
  unitGroups, removeReasons, fmtQty, round3, daysUntil, expiryStatus,
  checkIngredient, checkReceive, checkRemove, checkCount, cleanIngredient, expiryError,
} from '../../shared/ingredients';

// the fields of the ingredient forms that take no spaces at all (numbers and dates); every other text box keeps
// one space between words (cleanIngredient decides what is saved)
const COMPACT = ['aQty', 'aExp', 'aMin', 'aCost', 'adjQty', 'adjExp', 'cntQty'];
// the units as entries of the Unit of measure search list, under their headings (Weight, Volume, Count & packaging)
const UNIT_OPTIONS = unitGroups.flatMap(([group, list]) => list.map(label => ({ label, group })));
// an underlined link in a field's hint or in an empty search list
const LINK: CSSProperties = { color: 'var(--ink)', fontWeight: 600, textDecoration: 'underline', textUnderlineOffset: 3 };
import { COUNT_CORRECTION, type MovementType } from '../../shared/codes';

// ids follow the data dictionary: I0001 (ingredient), B000001 (batch), S001 (supplier). A batch is shown by its number
// ("Batch #2", counted per ingredient), and only while it has stock left; poNo is the purchase order it came on.
type Batch = { id: string; no: number; received: string; expires: string | null; received_qty: number; qty: number; poNo: string | null };
// an approved purchase order still waiting for this ingredient's delivery (the "Receive now" cards of Update stock;
// sent to the business owner and administrators only): its quantity ordered and expected delivery date
type ApprovedPo = { poId: string; poNo: string; supplier: string; qty: number; expected: string };
type Ingredient = {
  id: string; name: string; unit: string; qty: number; min: number; cost: number; location: string; category: string;
  supplierId: string; supplier: string; archived: boolean; unitLocked: boolean; canDelete: boolean; activeItems: number;
  batches: Batch[]; expiry: string | null; approvedPos?: ApprovedPo[];
};
type Data = { ingredients: Ingredient[]; categories: Category[]; locations: Category[]; suppliers: { id: string; name: string }[] };
export type IngredientsData = Data;
// the ingredient a form just added, for a page that uses it right away (the Menu page puts it in a recipe line)
export type AddedIngredient = { id: string; name: string; unit: string };

// the id of the category or location with this name ('' when there is none)
const listId = (l: Category[], name: string) => l.find(c => c.name === name)?.id ?? '';
type Status = 'in' | 'low' | 'out';
type ModalName = 'add' | 'adj' | 'del' | 'arch' | 'cats' | 'locs';

// call the ingredients API
const send = (method: string, path: string, body?: object) => call('/api/ingredients', method, path, body);

// ---------- small helpers ----------

// the stock status: out of stock at 0, low stock at or below the minimum level, otherwise in stock
function statusOf(g: Ingredient): Status {
  if (g.qty <= 0) return 'out';
  if (g.qty <= g.min) return 'low';
  return 'in';
}
const ST: Record<Status, [string, string]> = { in: ['In stock', 'in'], low: ['Low stock', 'low'], out: ['Out of stock', 'out'] };

// "0 days" reads as today, "1" as tomorrow
const relDay = (d: number) => (d === 0 ? 'today' : d === 1 ? 'tomorrow' : `in ${d} days`);

// the expiry status cell (from the batch that expires first): text and colour
function expiryCell(g: Ingredient): [string, string] {
  if (!g.batches.length) return ['No stock', 'grey'];
  if (!g.expiry) return ['No expiry', 'grey'];
  const s = expiryStatus(g.expiry);
  if (s === 'Expired') return [`Expired · ${fmtDate(g.expiry)}`, 'red'];
  if (s === 'Expiring Soon') return [`Expiring Soon · ${relDay(daysUntil(g.expiry))}`, 'amber'];
  return [`Fresh · ${fmtDate(g.expiry)}`, 'grey'];
}
// expired or expiring within 7 days
const expiringOrExpired = (g: Ingredient) => !g.archived && ['Expired', 'Expiring Soon'].includes(expiryStatus(g.expiry));

// a batch's chip: expired, expiring within 7 days, fresh, or no expiry date
function batchChip(b: Batch): [string, string] {
  const s = expiryStatus(b.expires);
  if (s === 'Expired') return ['Expired', 'expired'];
  if (s === 'Expiring Soon') return ['Expiring Soon', 'soon'];
  return [s === 'Fresh' ? 'Fresh' : 'No expiry', 'fresh'];
}

// the batch used first: the one that expires first and hasn't expired (batches come sorted by expiry, no expiry last)
const useFirstId = (g: Ingredient) => g.batches.find(b => !b.expires || daysUntil(b.expires) >= 0)?.id;
// a batch table cell is one line and cut with "…" when its column is too narrow: then hovering it shows the full text
const fullText = (text: string) => ({
  onMouseEnter: (e: CellMouseEvent<HTMLTableCellElement>) => { const td = e.currentTarget; td.title = td.scrollWidth > td.clientWidth ? text : ''; },
});

const UNIT_NAMES: Record<string, string> = { kg: 'kilograms (kg)', g: 'grams (g)', L: 'litres (L)', ml: 'millilitres (ml)', pcs: 'pieces (pcs)' };

// ---------- the page ----------

export default function Ingredients({ me }: { me: User }) {
  const [data, setData] = useState<Data | null>(null);
  // cat / loc: the text in the Category and Storage location filter boxes (empty: every category / location)
  const [filter, setFilter] = useState({ q: '', status: 'all', cat: '', loc: '' });
  const [view, setView] = useState<'cat' | 'loc' | 'all'>('cat');
  const [page, setPage] = useState<'main' | 'audit'>('main');    // the inventory, or the audit trail in its place
  const [openRows, setOpenRows] = useState<Record<string, boolean>>({});
  const [closedGroups, setClosedGroups] = useState<Record<string, boolean>>({});
  const [menu, setMenu] = useState<{ g: Ingredient; top: number; left: number; at: number } | null>(null);
  const [panelId, setPanelId] = useState<string | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const [panelTimer, setPanelTimer] = useState(0);
  const modal = useModal<ModalName>();
  const [target, setTarget] = useState<Ingredient | null>(null); // the ingredient the open modal is about
  const { toast, el: toastEl } = useToast();
  const boss = manages(me);

  // load the register
  async function load() {
    const r = await send('GET', '');
    if (r.ok) setData(r.data);
  }
  useEffect(() => { load(); }, []);
  // another window may have changed the stock or a purchase order: load again when this tab is shown again
  useEffect(() => {
    const onShow = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', onShow);
    return () => document.removeEventListener('visibilitychange', onShow);
  }, []);

  // entrance animation once the page has its data
  const ready = !!data;
  useEffect(() => {
    if (!ready) return;
    document.documentElement.classList.add('anim');
    const t = setTimeout(() => document.documentElement.classList.remove('anim'), 2200);
    return () => clearTimeout(t);
  }, [ready]);

  // Escape leaves the open modal (a form with changes asks first), otherwise closes the detail panel
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || layerOpen()) return;
      if (modal.name) modal.leave();
      else if (panelId) closePanel();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  // the row menu closes on any outside click, or when the page scrolls
  useEffect(() => {
    if (!menu) return;
    const onClick = (e: MouseEvent) => {
      const el = e.target as HTMLElement;
      if (!el.closest('.rowmenu') && !el.closest('.dotsb')) setMenu(null);
    };
    const onScroll = () => { if (Date.now() - menu.at > 400) setMenu(null); };
    document.addEventListener('click', onClick);
    window.addEventListener('scroll', onScroll, true);
    return () => { document.removeEventListener('click', onClick); window.removeEventListener('scroll', onScroll, true); };
  }, [menu]);

  // open a modal about an ingredient (or none)
  function openModal(name: ModalName, g: Ingredient | null = null) {
    setTarget(g);
    modal.open(name);
  }

  // open / close the ingredient detail slide-over
  function openPanel(g: Ingredient) {
    clearTimeout(panelTimer);
    setPanelId(g.id);
    requestAnimationFrame(() => requestAnimationFrame(() => setPanelOpen(true)));
  }
  function closePanel() {
    setPanelOpen(false);
    setPanelTimer(window.setTimeout(() => setPanelId(null), 500));
  }

  if (!data) return null;
  const ingredients = data.ingredients;

  // ---------- actions ----------

  // a modal saved something: close the modal and confirm with a toast, then reload the list
  // (closed first, so a form still on screen never checks its new name against the list that now holds it)
  async function saved(msg: string, delay = 0) {
    setTimeout(() => { modal.close(); toast(msg); load(); }, delay);
  }

  // archive or restore from the row
  async function setArchived(g: Ingredient, archive: boolean) {
    const r = await send('POST', `/${g.id}/${archive ? 'archive' : 'restore'}`);
    if (!r.ok) return toast(r.data.error || 'Something went wrong. Try again.', 'err');
    setOpenRows(o => ({ ...o, [g.id]: false }));
    await load();
    toast(r.data.message);
  }

  // the row's "..." menu
  function openRowMenu(btn: HTMLElement, g: Ingredient) {
    const r = btn.getBoundingClientRect(), z = pageZoom(); // screen → page position on a shrunk page
    setMenu({ g, top: Math.min(window.innerHeight / z - 140, r.bottom / z + 6), left: Math.max(8, r.right / z - 150), at: Date.now() });
  }
  function menuAction(action: 'edit' | 'archive' | 'delete') {
    const g = menu!.g;
    setMenu(null);
    if (action === 'edit') openModal('add', g);
    else openModal(action === 'delete' ? 'del' : 'arch', g);
  }

  // ---------- what the register shows ----------

  // tiles: tracked, low, out, expiring within 7 days (archived ingredients don't count)
  const active = ingredients.filter(g => !g.archived);
  const expiring = active.filter(g => expiryStatus(g.expiry) === 'Expiring Soon').sort((a, b) => (a.expiry! < b.expiry! ? -1 : 1));
  const expired = active.filter(g => expiryStatus(g.expiry) === 'Expired').length;
  const expSub = [
    expiring.length ? `earliest: ${expiring[0].name.toLowerCase()}, ${relDay(daysUntil(expiring[0].expiry!))}` : 'within 7 days',
    expired ? `${expired} with expired stock` : '',
  ].filter(Boolean).join(' · ');

  // the rows that pass the search (name), the status chip, the category and the location
  const q = filter.q.trim().toLowerCase();
  const list = ingredients.filter(g => {
    if (filter.status === 'arch') { if (!g.archived) return false; }
    else {
      if (g.archived) return false;
      if (filter.status === 'exp' && !expiringOrExpired(g)) return false;
      if ((filter.status === 'low' || filter.status === 'out') && statusOf(g) !== filter.status) return false;
    }
    if (filter.cat && !sameName(g.category, filter.cat)) return false;
    if (filter.loc && !sameName(g.location, filter.loc)) return false;
    return !q || g.name.toLowerCase().includes(q);
  });

  // group the rows by category or by storage location (or not at all)
  const groups: [string, Ingredient[]][] = view === 'all'
    ? [['', list]]
    : [...new Set(list.map(g => (view === 'cat' ? g.category : g.location)))].sort((a, b) => a.localeCompare(b))
      .map(name => [name, list.filter(g => (view === 'cat' ? g.category : g.location) === name)] as [string, Ingredient[]]);

  // one ingredient row plus its folding batch row
  let rowIndex = 0;
  function renderRow(g: Ingredient) {
    const s = statusOf(g), [expText, expCls] = expiryCell(g), isOpen = !!openRows[g.id], uf = useFirstId(g);
    const toggle = () => setOpenRows(o => ({ ...o, [g.id]: !o[g.id] }));
    return [
      <tr key={g.id} className={'ingrow' + (isOpen ? ' open' : '')} style={{ '--rd': (rowIndex++ * 0.04).toFixed(2) + 's' } as CSSProperties}
        aria-expanded={isOpen} onClick={toggle}>
        <td><div className="ingcell">
          <span className="ic"><Icon d={P.box} size={15} w={1.2} /></span>
          <div>
            <button className="nmbtn" type="button" onClick={e => { e.stopPropagation(); openPanel(g); }}>{g.name}</button>
            <div className="sku">{g.category}</div>
          </div>
          {s !== 'in' && !g.archived && <span className={'badge ' + ST[s][1]}><i></i>{ST[s][0]}</span>}
          <svg className="chev" width="11" height="11" viewBox="0 0 16 16" aria-hidden="true"><path d={P.chev} style={stroke(1.6)} /></svg>
        </div></td>
        <td>
          <div className={(s === 'out' ? 'qty red' : 'qty') + ' num'}>{fmtQty(g.qty)} {g.unit}</div>
          <div className="sub">{g.batches.length || 'no'} batch{g.batches.length === 1 ? '' : 'es'}</div>
        </td>
        <td><span className={'nexp ' + expCls}>{expText}</span></td>
        <td className="num" style={{ color: 'var(--ink2)' }}>{fmtQty(g.min)} {g.unit}</td>
        <td className="loctd">{g.location}</td>
        <td><div className="suptd" title={g.supplier}>{g.supplier}</div></td>
        <td><div className="acts">
          {g.archived
            ? boss && <button className="btn btn-ghost" onClick={e => { e.stopPropagation(); setArchived(g, false); }}>Restore</button>
            : <>
              <button className="btn btn-ghost" onClick={e => { e.stopPropagation(); openModal('adj', g); }}>Update stock</button>
              {boss && (
                <button className="dotsb" aria-label="More actions" aria-haspopup="menu"
                  onClick={e => { e.stopPropagation(); openRowMenu(e.currentTarget, g); }}>
                  <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.2 8h.01M8 8h.01M12.8 8h.01" style={stroke(2.6)} /></svg>
                </button>
              )}
            </>}
        </div></td>
      </tr>,
      <tr key={'b' + g.id} className={'batchrow' + (isOpen ? ' open' : '')}>
        <td colSpan={7}><div className="batchbox"><div className="batchin"><div className="batchpad">
          {g.batches.length ? <>
            <table className="btbl">
              {/* one set of column widths for every batch table (ingredients.css), so the columns line up under every ingredient */}
              <colgroup><col className="cb" /><col className="cr" /><col className="ce" /><col className="cq" /><col className="cs" /></colgroup>
              <thead><tr><th>Batch</th><th>Received</th><th>Expiry</th><th>Quantity left</th><th>Status</th></tr></thead>
              <tbody>
                {g.batches.map(b => {
                  const [chip, cls] = batchChip(b);
                  const received = fmtDate(b.received), expiry = b.expires ? fmtDate(b.expires) : 'No expiry';
                  const left = `${fmtQty(b.qty)} of ${fmtQty(b.received_qty)} ${g.unit}`;
                  return (
                    <tr key={b.id}>
                      <td className="num" style={{ fontWeight: 600 }} {...fullText(`Batch #${b.no}${b.id === uf ? ' · Use first' : ''}`)}>Batch #{b.no}{b.id === uf && <span className="ufirst">Use first</span>}</td>
                      <td {...fullText(received)}>{received}</td><td {...fullText(expiry)}>{expiry}</td>
                      <td className="num" {...fullText(left)}>{left}</td>
                      <td {...fullText(chip)}><span className={'bchip ' + cls}>{chip}</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <div className="fifonote">Orders use the batch that expires first · expired batches are skipped.</div>
          </> : <div style={{ fontSize: 13, color: 'var(--ink3)' }}>No batches on hand. Receiving a delivery will create one.</div>}
        </div></div></div></td>
      </tr>,
    ];
  }

  const panelG = ingredients.find(g => g.id === panelId) ?? null;

  return (
    <>

      {/* page header */}
      <div className="phead">
        <div>
          <div className="crumb">{me.companyName} · <b>Ingredients</b></div>
          <h1>Ingredients</h1>
          <p className="sub">Track stock and expiry in one place.</p>
        </div>
        {boss && (
          <div className="cta">
            <button className="btn btn-ghost" style={{ padding: '11px 18px', fontSize: 13 }} onClick={() => openModal('cats')}>Manage categories</button>
            <button className="btn btn-ghost" style={{ padding: '11px 18px', fontSize: 13 }} onClick={() => openModal('locs')}>Manage locations</button>
            <button className="btn btn-dark" onClick={() => openModal('add')}>+ Add ingredient</button>
          </div>
        )}
      </div>

      {/* stat tiles */}
      <div className="tiles">
        <div className="tile glassP" style={{ '--d': '.05s' } as CSSProperties}>
          <div className="l">Tracked ingredients</div>
          <div className="v num"><Count to={active.length} ms={1100} /></div>
        </div>
        <div className="tile glassP" style={{ '--d': '.11s' } as CSSProperties}>
          <div className="l">Low stock</div>
          <div className="v amber num"><Count to={active.filter(g => statusOf(g) === 'low').length} /></div>
          <div className="s">at or below their minimum level</div>
        </div>
        <div className="tile glassP" style={{ '--d': '.17s' } as CSSProperties}>
          <div className="l">Out of stock</div>
          <div className="v red num"><Count to={active.filter(g => statusOf(g) === 'out').length} /></div>
          <div className="s">order these before service</div>
        </div>
        <div className="tile glassP" style={{ '--d': '.23s' } as CSSProperties}>
          <div className="l">Expiring soon</div>
          <div className="v amber num"><Count to={expiring.length} /></div>
          <div className="s">{expSub}</div>
        </div>
      </div>

      {/* the register */}
      <section className="register glassP" style={{ '--d': '.3s' } as CSSProperties} hidden={page !== 'main'}>
        <div className="rhead">
          <div className="search-tbl">
            <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true"><path d={P.search} style={stroke(1.5)} /></svg>
            <input type="text" placeholder="Search by name…" aria-label="Search ingredients by name" value={filter.q}
              onChange={e => setFilter({ ...filter, q: e.target.value })} />
          </div>
          {boss && (
            <button type="button" className="btn btn-ghost" style={{ marginLeft: 'auto', padding: '10px 16px', fontSize: 13 }} onClick={() => setPage('audit')}>
              <Icon d={P.clock} size={13} />View audit trail
            </button>
          )}
        </div>
        <div className="chipsrow">
          <div className="chips" role="group" aria-label="Quick filters">
            {[['all', 'All'], ['low', 'Low stock'], ['out', 'Out of stock'], ['exp', 'Expiring or expired'], ...(boss ? [['arch', 'Archived']] : [])].map(([key, label]) => (
              <button key={key} aria-pressed={filter.status === key} onClick={() => setFilter({ ...filter, status: key })}>{label}</button>
            ))}
          </div>
          {/* category and location filters: search boxes, empty = all; text that names nothing shows "No ingredients found" */}
          <Combo id="fCat" className="fcombo" inputClass="selp" value={filter.cat} options={data.categories.map(c => ({ label: c.name }))}
            placeholder="Search a category…" label="Filter by category" none="No category found" empty="No categories yet"
            set={v => setFilter(p => ({ ...p, cat: v }))} touch={() => {}} />
          <Combo id="fLoc" className="fcombo" inputClass="selp" value={filter.loc} options={data.locations.map(c => ({ label: c.name }))}
            placeholder="Search a location…" label="Filter by storage location" none="No location found" empty="No locations yet"
            set={v => setFilter(p => ({ ...p, loc: v }))} touch={() => {}} />
          <div className="tabs" role="tablist" aria-label="View">
            <button role="tab" aria-selected={view === 'cat'} onClick={() => setView('cat')}>By category</button>
            <button role="tab" aria-selected={view === 'loc'} onClick={() => setView('loc')}>By location</button>
            <button role="tab" aria-selected={view === 'all'} onClick={() => setView('all')}>All items</button>
          </div>
        </div>
        <div className="tblwrap">
          <table aria-label="Ingredient inventory">
            <thead><tr>
              <th>Ingredient</th><th>Current stock</th><th>Expiry status</th><th>Minimum level</th><th>Location</th><th>Supplier</th><th style={{ textAlign: 'right' }}>Actions</th>
            </tr></thead>
            {/* a new key when the view or filters change replays the row animation, like the mock */}
            <tbody key={view + filter.status + filter.cat + filter.loc}>
              {groups.map(([name, items]) => (view === 'all' ? items.map(renderRow) : [
                <tr key={'g' + name} className={'catrow' + (closedGroups[name] ? ' closed' : '')} aria-expanded={!closedGroups[name]}
                  onClick={() => setClosedGroups(c => ({ ...c, [name]: !c[name] }))}>
                  <td colSpan={7}>
                    <span className="cv"><svg width="11" height="11" viewBox="0 0 16 16" aria-hidden="true"><path d={P.chev} style={stroke(1.6)} /></svg></span>
                    {name} <span className="catcnt">· {items.length} item{items.length === 1 ? '' : 's'}</span>
                  </td>
                </tr>,
                ...(closedGroups[name] ? [] : items.map(renderRow)),
              ]))}
            </tbody>
          </table>
          {/* empty states: nothing added yet, or nothing matches the filters */}
          {!ingredients.length ? (
            <div className="empty">
              <div className="t">No ingredients yet</div>
              {boss ? <>
                <div className="s">{!data.categories.length || !data.locations.length
                  ? 'Start with your categories and storage locations, then add your first ingredient.'
                  : 'Add your first ingredient'}</div>
                <button className="btn btn-dark" style={{ marginTop: 16 }} onClick={() => openModal(!data.categories.length ? 'cats' : !data.locations.length ? 'locs' : 'add')}>
                  {!data.categories.length ? 'Manage categories' : !data.locations.length ? 'Manage locations' : '+ Add ingredient'}
                </button>
              </> : <div className="s">The business owner or an administrator adds ingredients.</div>}
            </div>
          ) : !list.length && (
            <div className="empty">
              <div className="t">No ingredients found</div>
              <div className="s">Try a different search or clear the filters.</div>
            </div>
          )}
        </div>
      </section>

      {/* the audit trail (full view instead of the inventory) */}
      {page === 'audit' && (
        <AuditTimeline base="/api/ingredients" backLabel="Back to ingredients"
          subtitle="Every ingredient, batch, category and location change, newest first." back={() => setPage('main')} />
      )}

      {/* modals */}
      <div className={'overlay' + (modal.shown ? ' open' : '')} hidden={!modal.name} onClick={e => { if (e.target === e.currentTarget) modal.leave(); }}>
        {modal.name === 'add' && <IngredientModal data={data} editing={target} close={modal.close} guard={modal.guard} saved={msg => saved(msg, 900)} reload={load} toast={toast} />}
        {modal.name === 'adj' && target && <StockModal g={ingredients.find(g => g.id === target.id) ?? target} close={modal.close} saved={saved} reload={load} />}
        {modal.name === 'cats' && (
          <ListModal base="/api/ingredients" path="/categories" noun="category" list={data.categories} close={modal.close} reload={load} toast={toast}
            items={ingredients.map(g => ({ id: g.id, name: g.name, listId: listId(data.categories, g.category) }))}
            plural={n => (n === 1 ? 'ingredient' : 'ingredients')} title="Ingredients in"
            note="Use the dropdown to move an ingredient to another category. A category nothing uses can then be deleted." />
        )}
        {modal.name === 'locs' && (
          <ListModal base="/api/ingredients" path="/locations" noun="location" list={data.locations} close={modal.close} reload={load} toast={toast}
            items={ingredients.map(g => ({ id: g.id, name: g.name, listId: listId(data.locations, g.location) }))}
            plural={n => (n === 1 ? 'ingredient' : 'ingredients')} title="Stored in"
            note="Use the dropdown to move an ingredient to another location. A location nothing uses can then be deleted." />
        )}
        {modal.name === 'arch' && target && (
          <div className="modal" role="dialog" aria-modal="true" aria-labelledby="mArchT">
            <div className="mb" style={{ paddingTop: 24 }}>
              <div className="dlg-icon" style={{ background: 'var(--chip)', color: 'var(--ink2)' }}><Icon d={P.archive} size={18} /></div>
              <h2 id="mArchT" style={{ margin: 0, fontFamily: 'var(--serif)', fontSize: 18, fontWeight: 700 }}>Archive <span>{target.name.toLowerCase()}</span>?</h2>
              <p className="dlgp">It leaves the inventory and recipes can no longer use it. Its history stays · find it under the Archived filter and restore it any time.</p>
              <div className="dbtns">
                <button className="btn btn-ghost" style={{ padding: '11px 20px', fontSize: 13 }} onClick={modal.close}>Cancel</button>
                <button className="btn btn-dark" onClick={() => { modal.close(); setArchived(target, true); }}>Archive ingredient</button>
              </div>
            </div>
          </div>
        )}
        {modal.name === 'del' && target && (
          <div className="modal" role="dialog" aria-modal="true" aria-labelledby="mDelT">
            <div className="mb" style={{ paddingTop: 24 }}>
              <div className="dlg-icon"><Icon d={P.trash} size={18} /></div>
              <h2 id="mDelT" style={{ margin: 0, fontFamily: 'var(--serif)', fontSize: 18, fontWeight: 700 }}>Delete <span>{target.name.toLowerCase()}</span>?</h2>
              <p className="dlgp">It was never used, so the ingredient and its deliveries will be <b>deleted</b>. The deletion stays in the audit trail.</p>
              <div className="dbtns">
                <button className="btn btn-ghost" style={{ padding: '11px 20px', fontSize: 13 }} onClick={modal.close}>Cancel</button>
                <button className="btn btn-red-solid" onClick={async () => {
                  const r = await send('DELETE', '/' + target.id);
                  if (!r.ok) { modal.close(); return toast(r.data.error || 'Something went wrong. Try again.', 'err'); }
                  saved(r.data.message);
                }}>Delete ingredient</button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ingredient detail slide-over */}
      <div className={'scrim' + (panelOpen ? ' open' : '')} hidden={!panelG} onClick={closePanel}></div>
      {panelG && (
        <DetailPanel g={panelG} open={panelOpen} close={closePanel} boss={boss}
          edit={() => { closePanel(); openModal('add', panelG); }}
          adjust={() => { closePanel(); openModal('adj', panelG); }} />
      )}

      {/* row "..." menu */}
      <div className={'rowmenu' + (menu ? ' open' : '')} role="menu" aria-label="Row actions" style={menu ? { top: menu.top, left: menu.left } : undefined}>
        <button type="button" role="menuitem" onClick={() => menuAction('edit')}><Icon d={P.pencil} size={13} />Edit</button>
        <button type="button" role="menuitem" onClick={() => menuAction('archive')}><Icon d={P.archive} size={13} />Archive</button>
        {menu?.g.canDelete && <button type="button" className="del" role="menuitem" onClick={() => menuAction('delete')}><Icon d={P.trash} size={13} />Delete</button>}
      </div>

      {toastEl}
    </>
  );
}

// ---------- add / edit ingredient ----------

const ADD_FIELDS = ['aName', 'aCat', 'aUnit', 'aQty', 'aExp', 'aMin', 'aCost', 'aSup', 'aLoc'];
const allTouched = () => Object.fromEntries(ADD_FIELDS.map(k => [k, true]));

// Also used over the Menu page's menu item popup (name: the ingredient typed there; keepPage: links that would
// leave the page open in a new tab instead, so nothing typed in the popup underneath is lost). Manage categories /
// locations open over this form, which keeps what was typed.
// guard: the modal's (useModal), so its Escape key and a click outside ask before unsaved changes are lost.
export function IngredientModal({ data, editing, close, guard, saved, reload, toast, name = '', keepPage = false }: {
  data: Data; editing: Ingredient | null; close: () => void; guard?: Guard; saved: (msg: string, added?: AddedIngredient) => void;
  reload: () => Promise<void>; toast: Toast; name?: string; keepPage?: boolean;
}) {
  const g = editing;
  const lists = useModal<'cats' | 'locs'>();
  // how the form opened: a new ingredient starts with nothing chosen (empty Category, Unit, Supplier and Storage
  // location boxes, whatever the list is filtered by); leaving asks first once anything differs from it
  const [start] = useState<Form>(() => ({
    aName: g?.name ?? name, aCat: g?.category ?? '',
    aUnit: g?.unit ?? '', aQty: '', aExp: '', aMin: g ? String(g.min) : '', aCost: g ? g.cost.toFixed(2) : '',
    aSup: g?.supplier ?? '', aLoc: g?.location ?? '',
  }));
  const [f, setF] = useState<Form>(start);
  const [touched, setTouched] = useState<Record<string, boolean>>(g ? allTouched() : {});
  const [serverErrors, setServerErrors] = useState<Form>({});
  const [state, setState] = useState<'' | 'saving' | 'saved'>('');

  // check the form against the rest of the inventory (the same check runs again on the server).
  // Once a save has started the name is no longer checked: the list may already hold the ingredient just saved.
  const ctx = {
    editing: !!g,
    names: state ? [] : data.ingredients.filter(i => i.id !== g?.id).map(i => i.name.toLowerCase()),
    categories: data.categories.map(c => c.name),
    supplierIds: data.suppliers.map(s => s.id),
    locations: data.locations.map(c => c.name),
    unitLocked: !!g?.unitLocked,
    unit: g?.unit,
  };
  // the Supplier box shows the supplier's name; the form checks and saves its id (names are unique in a company)
  const withId = (x: Form): Form => ({ ...x, aSup: data.suppliers.find(s => sameName(s.name, x.aSup))?.id ?? '' });
  const errors: Form = { ...checkIngredient(withId(f), ctx), ...serverErrors };
  // a field shows its error once it has been left (blur) or the form was submitted, and never while saving
  const err = (id: string) => (!state && touched[id] ? errors[id] : '');

  // update a field (and forget any server error on it)
  function set(id: string, value: string) {
    setF(p => ({ ...p, [id]: value }));
    setServerErrors(({ [id]: _, ...rest }) => rest);
  }
  const touch = (id: string) => setTouched(t => ({ ...t, [id]: true }));
  // a box cleans what is typed (one space between words; none at all in numbers and dates) and, when it is
  // left, shows its cleaned text before its error
  const bind = (id: string) => ({
    id, value: f[id],
    onChange: (e: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => set(id, typed(e.target, COMPACT.includes(id))),
    onBlur: () => { set(id, cleanIngredient(f)[id]); touch(id); },
  });

  // Cancel / Discard changes, ×, Escape and a click outside: ask first when something was changed and not saved
  const { leave, asking } = useLeave(!state && changed(cleanIngredient(start), cleanIngredient(f)), close, guard);

  // save: clean and check everything, then add or update through the API
  async function submit(e: FormEvent) {
    e.preventDefault();
    setTouched(allTouched());
    const clean = cleanIngredient(f);
    setF(clean);
    const local = checkIngredient(withId(clean), ctx);
    if (hasErrors(local)) return document.getElementById(Object.keys(local)[0])?.focus();
    setState('saving');
    const r = g ? await send('PUT', '/' + g.id, withId(clean)) : await send('POST', '', withId(clean));
    if (!r.ok) {
      setState('');
      setServerErrors(r.data.errors ?? { aName: r.data.error || 'Something went wrong. Try again.' });
      return;
    }
    setState('saved');
    saved(r.data.message, g ? undefined : { id: r.data.id, name: clean.aName, unit: clean.aUnit });
  }

  // under an empty Category / Storage location: "Add a category first" (the field's red error once it shows), then
  // the underlined "Manage categories" link on its own row
  const listHint = (n: 'cats' | 'locs', id: string, first: string, link: string) => (<>
    {!err(id) && <p className="micro">{first}</p>}
    <p className="micro"><a href="#" style={LINK} onClick={e => { e.preventDefault(); lists.open(n); }}>{link}</a></p>
  </>);
  // the one row of an empty search list: what is missing, and the link to add it (pressing it keeps the box focused)
  const emptyRow = (text: string, link: ReactNode) => <span style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>{text}{link}</span>;
  const listLink = (n: 'cats' | 'locs', text: string) => (
    <a href="#" style={LINK} onMouseDown={e => e.preventDefault()} onClick={e => { e.preventDefault(); lists.open(n); }}>{text}</a>
  );
  // a search box of this form: its value, cleaned as typed, and its error once it was left or an entry picked
  const combo = (id: string) => ({ id, value: f[id], set: (v: string) => set(id, v), touch: () => touch(id) });

  return (<>
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby="mAddT">
      <div className="mh">
        <div><h2 id="mAddT">{g ? 'Edit ingredient' : 'Add ingredient'}</h2><div className="ms">{g ? 'Stock changes go through Update stock' : 'A quantity above 0 comes in as the first batch.'}</div></div>
        <CloseButton close={leave} />
      </div>
      <div className="mb">
        <form noValidate onSubmit={submit}>
          <Field id="aName" label="Name" error={err('aName')}>
            <input className="fld" type="text" maxLength={100} placeholder="e.g. Basmati rice" {...bind('aName')} />
          </Field>
          <div className="frow">
            <Field id="aCat" label="Category" error={err('aCat')}
              after={!data.categories.length && listHint('cats', 'aCat', 'Add a category first', 'Manage categories')}>
              <Combo {...combo('aCat')} options={data.categories.map(c => ({ label: c.name }))} placeholder="Search a category…" label="Category"
                none="No category found" empty={emptyRow('No categories yet', listLink('cats', 'Manage categories'))} />
            </Field>
            <Field id="aUnit" label="Unit of measure" error={err('aUnit')}>
              {g?.unitLocked ? <>
                <input className="fld" id="aUnit" type="text" value={f.aUnit} disabled aria-label="Unit of measure" />
                <p className="micro">The unit can’t change once the ingredient is used.</p>
              </> : (
                <Combo {...combo('aUnit')} options={UNIT_OPTIONS} placeholder="Search a unit…" label="Unit of measure" none="No unit found" empty="No unit found" />
              )}
            </Field>
          </div>
          {!g && (
            <div className="frow">
              <Field id="aQty" label="Quantity" error={err('aQty')}>
                <input className="fld" type="text" inputMode="decimal" autoComplete="off" placeholder="0" {...bind('aQty')} />
              </Field>
              <Field id="aExp" label="Batch expiry date (optional)" error={err('aExp')}>
                <DatePicker id="aExp" className="fld" value={f.aExp} min={tomorrow()} max={lastExpiry()} clearable onChange={v => set('aExp', v)} onBlur={() => touch('aExp')} />
              </Field>
            </div>
          )}
          <div className="frow">
            <Field id="aMin" label="Minimum stock level" error={err('aMin')}>
              <input className="fld" type="text" inputMode="decimal" autoComplete="off" placeholder="0" {...bind('aMin')} />
            </Field>
            <Field id="aCost" label="Unit cost (RM)" error={err('aCost')}>
              <input className="fld" type="text" inputMode="decimal" autoComplete="off" placeholder="0.00" {...bind('aCost')} />
            </Field>
          </div>
          <div className="frow">
            <Field id="aSup" label="Supplier" error={err('aSup')}>
              <Combo {...combo('aSup')} options={data.suppliers.map(s => ({ label: s.name }))} placeholder="Search a supplier…" label="Supplier"
                none="No supplier found" empty={emptyRow('No suppliers yet', keepPage
                  ? <a href="/suppliers" target="_blank" rel="noopener" style={LINK} onMouseDown={e => e.preventDefault()}>Add one under Suppliers</a>
                  : <a href="/suppliers" style={LINK} onMouseDown={e => e.preventDefault()} onClick={e => { e.preventDefault(); go('/suppliers'); }}>Add one under Suppliers</a>)} />
              {!data.suppliers.length && (
                // every ingredient needs a supplier, so the first supplier has to be added before the first ingredient
                <>
                  {keepPage
                    ? <p className="micro">Every ingredient needs a supplier · <a href="/suppliers" target="_blank" rel="noopener" style={{ color: 'var(--ink)', fontWeight: 600 }}>add a supplier first</a> in a new tab, then come back here</p>
                    : <p className="micro">Every ingredient needs a supplier · <a href="/suppliers" style={{ color: 'var(--ink)', fontWeight: 600 }} onClick={e => { e.preventDefault(); go('/suppliers'); }}>add a supplier first</a></p>}
                </>
              )}
            </Field>
            <Field id="aLoc" label="Storage location" error={err('aLoc')}
              after={!data.locations.length && listHint('locs', 'aLoc', 'Add a storage location first', 'Manage locations')}>
              <Combo {...combo('aLoc')} options={data.locations.map(c => ({ label: c.name }))} placeholder="Search a location…" label="Storage location"
                none="No location found" empty={emptyRow('No locations yet', listLink('locs', 'Manage locations'))} />
            </Field>
          </div>
          <div className="mfoot">
            <button type="button" className="btn btn-red-solid" onClick={leave}>{g ? 'Discard changes' : 'Cancel'}</button>
            <button type="submit" className={'btn btn-dark' + (state === 'saved' ? ' ok' : '')} disabled={!!state}>
              {state === 'saving' ? <><span className="spinner" aria-hidden="true" />Saving…</>
                : state === 'saved' ? <><Icon d={P.tick} size={14} w={2} />Saved</>
                : g ? 'Save changes' : 'Save ingredient'}
            </button>
          </div>
        </form>
      </div>
    </div>
    {lists.name && (
      <Layer shown={lists.shown} close={lists.close}>
        {lists.name === 'cats'
          ? <ListModal base="/api/ingredients" path="/categories" noun="category" list={data.categories} close={lists.close} reload={reload} toast={toast}
              items={data.ingredients.map(i => ({ id: i.id, name: i.name, listId: listId(data.categories, i.category) }))}
              plural={n => (n === 1 ? 'ingredient' : 'ingredients')} title="Ingredients in"
              note="Use the dropdown to move an ingredient to another category. A category nothing uses can then be deleted." />
          : <ListModal base="/api/ingredients" path="/locations" noun="location" list={data.locations} close={lists.close} reload={reload} toast={toast}
              items={data.ingredients.map(i => ({ id: i.id, name: i.name, listId: listId(data.locations, i.location) }))}
              plural={n => (n === 1 ? 'ingredient' : 'ingredients')} title="Stored in"
              note="Use the dropdown to move an ingredient to another location. A location nothing uses can then be deleted." />}
      </Layer>
    )}
    {asking}
  </>);
}

// ---------- update stock: receive a delivery, record wastage, or record a stock count ----------

type Mode = 'in' | 'out' | 'count';

// a note or reason of a stock update holds 255 characters (Stock_Movement.Note and Reason)
const NOTE_MAX = 255;

// when an approved purchase order is due: "arriving today", "arriving in 3 days", "expected 17 Dec 2026", "2 days late"
function arriving(expected: string) {
  const days = daysUntil(expected);
  if (days < 0) return `${-days} day${days === -1 ? '' : 's'} late`;
  if (days > 7) return `expected ${fmtDate(expected)}`;
  return 'arriving ' + relDay(days);
}

function StockModal({ g, close, saved, reload }: { g: Ingredient; close: () => void; saved: (msg: string) => void; reload: () => void }) {
  const [mode, setMode] = useState<Mode>('in');
  // wastage starts with nothing chosen: the user picks the batch and the reason. adjPo: the approved purchase order this
  // delivery is received against ("Receive now"; empty: a delivery by hand)
  const [f, setF] = useState<Form>({ adjQty: '', adjExp: '', adjBatch: '', adjReason: '', adjOther: '', adjNote: '', adjPo: '', cntQty: '', cntReason: '' });
  // the From batch box shows a batch as "Batch #1 · 9 L left · expires 28 Dec 2026" (g.batches: nearest expiry first,
  // expired ones included, no expiry last); the form keeps the id of the batch the text names
  const batchLine = (b: Batch) => `Batch #${b.no} · ${fmtQty(b.qty)} ${g.unit} left · ${b.expires ? `expires ${fmtDate(b.expires)}${daysUntil(b.expires) < 0 ? ' (expired)' : ''}` : 'no expiry'}`;
  const batchNamed = (v: string) => g.batches.find(b => sameName(batchLine(b), v));
  const [batchText, setBatchText] = useState('');
  const [errors, setErrors] = useState<Form>({});
  const [busy, setBusy] = useState(false);
  const { typesPast, pastesPast, edited } = useLimit(NOTE_MAX);
  const pos = g.approvedPos ?? [];
  const picked = pos.find(p => p.poId === f.adjPo);
  const [filled, setFilled] = useState({ qty: '', note: '' });   // what "Receive now" put in Quantity received and Note

  // update a field and clear its error (unless a paste that was cut short at 255 characters has just set it)
  function set(id: string, value: string) {
    setF(p => ({ ...p, [id]: value }));
    if (!edited(id)) setErrors(({ [id]: _, ...rest }) => rest);
  }
  // a search box left with text that is not one of its entries shows the field's message at once (empty: on save);
  // so does the expiry box left with a date the batch can't have
  const leftWith = (id: string, v: string, ok: boolean, message: string) => { if (v && !ok) setErrors(p => ({ ...p, [id]: message })); };
  // a note or reason box never takes more than 255 characters: typing or pasting past that says so under it
  const limit = (id: string, message: string) => ({
    maxLength: NOTE_MAX,
    onKeyDown: (e: KeyEvent<HTMLInputElement>) => { if (typesPast(e)) setErrors(p => ({ ...p, [id]: message })); },
    onPaste: (e: ClipboardEvent<HTMLInputElement>) => { if (pastesPast(e, id)) setErrors(p => ({ ...p, [id]: message })); },
  });
  // a text box: cleaned as it is typed (no spaces at all in quantities) and trimmed when it is left
  const box = (id: string) => ({
    value: f[id],
    onChange: (e: ChangeEvent<HTMLInputElement>) => set(id, typed(e.target, COMPACT.includes(id))),
    onBlur: () => setF(p => ({ ...p, [id]: cleanIngredient(p)[id] })),
  });

  // "Receive now": the card is selected, and the quantity ordered and the PO number fill in Quantity received and Note
  // (both can still be changed; nothing is saved yet). Pressing the selected card again lets it go.
  function pickPo(p: ApprovedPo) {
    if (p.poId === f.adjPo) return dropPo();
    const fill = { qty: String(p.qty), note: p.poNo };
    setF(x => ({ ...x, adjPo: p.poId, adjQty: fill.qty, adjNote: fill.note }));
    setFilled(fill);
    setErrors(({ adjQty: _, adjNote: __, adjPo: ___, ...rest }) => rest);
  }
  // no purchase order any more: what the card filled in goes too, unless it was changed
  function dropPo() {
    setF(x => ({ ...x, adjPo: '', adjQty: x.adjQty === filled.qty ? '' : x.adjQty, adjNote: x.adjNote === filled.note ? '' : x.adjNote }));
    setErrors(({ adjQty: _, adjPo: __, ...rest }) => rest);
  }
  // the selected purchase order was received or cancelled in another window (the page loaded again): let it go
  useEffect(() => { if (f.adjPo && !picked) dropPo(); }, [pos.map(p => p.poId).join()]);

  // switch between receiving, wastage and a stock count (a selected purchase order is only for receiving)
  function switchMode(m: Mode) {
    if (f.adjPo) dropPo();
    setMode(m);
    setErrors({});
  }

  // the "now → after" preview line
  const v = Number(f.adjQty) || 0;
  const after = mode === 'count' ? (f.cntQty.trim() === '' ? g.qty : Math.max(0, round3(Number(f.cntQty) || 0)))
    : Math.max(0, round3(g.qty + (mode === 'in' ? v : -v)));
  const diff = round3(after - g.qty);

  // clean and check, then save through the API
  async function confirm() {
    const clean = cleanIngredient(f);
    setF(clean);
    const local = mode === 'in' ? checkReceive(clean, picked && { qty: picked.qty, unit: g.unit })
      : mode === 'out' ? checkRemove(clean, g.unit, g.batches) : checkCount(clean, g.qty);
    if (hasErrors(local)) {
      setErrors(local);
      return document.getElementById(Object.keys(local)[0])?.focus();
    }
    setBusy(true);
    const path = mode === 'in' ? 'receive' : mode === 'out' ? 'remove' : 'count';
    const body = mode === 'count' ? { cntQty: clean.cntQty, cntReason: clean.cntReason } : clean;
    const r = await send('POST', `/${g.id}/${path}`, body);
    setBusy(false);
    // the purchase order was received or cancelled meanwhile: say so, let it go, and show the cards as they are now
    if (!r.ok && r.data.adjPo) {
      dropPo();
      setErrors({ adjPo: r.data.error });
      return reload();
    }
    if (!r.ok) return setErrors(r.data.errors ?? { [mode === 'count' ? 'cntQty' : 'adjQty']: r.data.error || 'Something went wrong. Try again.' });
    saved(r.data.message);
  }

  return (
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby="mAdjT">
      <div className="mh">
        <div><h2 id="mAdjT">Update stock</h2><div className="ms">{g.name} · currently {fmtQty(g.qty)} {g.unit}</div></div>
        <CloseButton close={close} />
      </div>
      <div className="mb">
        <div className="tabs" role="tablist" aria-label="Stock update type" style={{ marginBottom: 16 }}>
          <button role="tab" aria-selected={mode === 'in'} style={{ flex: 1 }} onClick={() => switchMode('in')}>Receive delivery</button>
          <button role="tab" aria-selected={mode === 'out'} style={{ flex: 1 }} onClick={() => switchMode('out')}>Record wastage</button>
          <button role="tab" aria-selected={mode === 'count'} style={{ flex: 1 }} onClick={() => switchMode('count')}>Stock count</button>
        </div>

        {mode === 'out' && (
          <Field id="adjBatch" label="From batch" error={errors.adjBatch} icon>
            <Combo id="adjBatch" value={batchText} options={g.batches.map(b => ({ label: batchLine(b) }))} label="From batch"
              placeholder={g.batches.length ? 'Search a batch…' : 'No batches on hand'} disabled={!g.batches.length}
              none="No batch found" empty="No batches on hand"
              set={v => { setBatchText(v); set('adjBatch', batchNamed(v)?.id ?? ''); }}
              touch={v => leftWith('adjBatch', v, !!batchNamed(v), 'Choose which batch this comes from')} />
          </Field>
        )}

        {/* approved purchase orders waiting for this ingredient, earliest expected first: Receive now fills in the form */}
        {mode === 'in' && pos.length > 0 && <>
          <div role="group" aria-label="Approved purchase orders">
            {pos.map(p => {
              const on = p.poId === f.adjPo;
              return (
                <div key={p.poId} className={'pocard' + (on ? ' on' : '')} onClick={() => pickPo(p)}>
                  <span className="poic"><Icon d={P.truck} size={15} /></span>
                  <div className="potx">
                    <b>{p.poNo} · {p.supplier}</b>
                    <div className={daysUntil(p.expected) < 0 ? 'late' : undefined}>{fmtQty(p.qty)} {g.unit} ordered · {arriving(p.expected)}</div>
                  </div>
                  <button type="button" className={'btn ' + (on ? 'btn-ghost' : 'btn-dark')} aria-pressed={on}>
                    {on ? <><Icon d={P.tick} size={12} w={1.8} />Selected</> : 'Receive now'}
                  </button>
                </div>
              );
            })}
          </div>
          <p className="micro">Approved purchase orders add the stock for you. Tap Receive now to fill in the quantity.</p>
        </>}
        {mode === 'in' && errors.adjPo && <p className="ferr" style={{ display: 'block' }}>{errors.adjPo}</p>}
        {mode === 'in' && pos.length > 0 && <div className="ordiv">or record another delivery</div>}

        {mode !== 'count' ? (
          <Field id="adjQty" label={mode === 'in' ? 'Quantity received' : 'Quantity wasted'} error={errors.adjQty}
            after={mode === 'in' && picked && <p className="micro">Receiving against {picked.poNo} · {fmtQty(picked.qty)} {g.unit} ordered</p>}>
            <input className="fld num" id="adjQty" type="text" inputMode="decimal" autoComplete="off" placeholder="0" {...box('adjQty')} />
          </Field>
        ) : <>
          <div className="pkv" style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginBottom: 6 }}>
            <span style={{ color: 'var(--ink3)' }}>System quantity</span><b className="num">{fmtQty(g.qty)} {g.unit}</b>
          </div>
          <Field id="cntQty" label="Quantity counted" error={errors.cntQty}>
            <input className="fld num" id="cntQty" type="text" inputMode="decimal" autoComplete="off" placeholder="0" {...box('cntQty')} />
          </Field>
        </>}

        {mode === 'in' && (
          <Field id="adjExp" label="Expiry date of this batch (optional)" error={errors.adjExp}>
            <DatePicker id="adjExp" className="fld" value={f.adjExp} min={tomorrow()} max={lastExpiry()} clearable onChange={v => set('adjExp', v)}
              onBlur={v => leftWith('adjExp', v, !expiryError(v), expiryError(v))} />
          </Field>
        )}
        {mode === 'out' && (
          <Field id="adjReason" label="Reason" error={errors.adjReason || errors.adjOther}>
            <Combo id="adjReason" value={f.adjReason} options={removeReasons.map(r => ({ label: r }))} label="Reason"
              placeholder="Search a reason…" none="No reason found" empty="No reason found"
              set={v => set('adjReason', v)}
              touch={v => leftWith('adjReason', v, removeReasons.includes(v as any), 'A reason is required')}
              onPick={v => { if (v === 'Others') setTimeout(() => document.getElementById('adjOther')?.focus(), 0); }} />
            <div className="oline" hidden={f.adjReason !== 'Others'}>
              <span>Describe:</span><input id="adjOther" type="text" aria-label="Describe the reason" {...box('adjOther')} {...limit('adjOther', 'Reason cannot exceed 255 characters')} />
            </div>
          </Field>
        )}
        {mode === 'count' ? (
          <Field id="cntReason" label="Reason" error={errors.cntReason}>
            <input className="fld" id="cntReason" type="text" placeholder="e.g. weekly stock take, found an extra bag" {...box('cntReason')} {...limit('cntReason', 'Reason cannot exceed 255 characters')} />
          </Field>
        ) : (
          <Field id="adjNote" label={<>Note <span style={{ fontWeight: 600, color: 'var(--ink3)' }}>(optional)</span></>} error={errors.adjNote}>
            <input className="fld" id="adjNote" type="text" placeholder={mode === 'in' ? 'e.g. morning delivery, invoice #1042' : 'e.g. found at the back of the chiller'} {...box('adjNote')} {...limit('adjNote', 'Note cannot exceed 255 characters')} />
          </Field>
        )}

        <div className="adjprev">
          {fmtQty(g.qty)} {g.unit} now → <b>{fmtQty(after)} {g.unit}</b> after
          {mode === 'count' && diff !== 0 && <> · {diff > 0 ? '+' : '−'}{fmtQty(Math.abs(diff))} {g.unit} as a count correction</>}
        </div>
        <p className="micro">Saved as a stock movement · movements can’t be edited afterwards.</p>
        <div className="mfoot">
          <button type="button" className="btn btn-ghost" onClick={close}>Cancel</button>
          <button type="button" className="btn btn-dark" disabled={busy} onClick={confirm}>
            {busy ? <><span className="spinner" aria-hidden="true" />Saving…</> : mode === 'in' ? 'Receive' : mode === 'out' ? 'Record wastage' : 'Save count'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------- ingredient detail slide-over ----------

// a Stock_Movement: Restock (delivery, or a count that found more), Deduction (an order), Removal (wastage, or a
// count that found less), Return (an edited or voided order put stock back)
type Movement = { id: string; type: MovementType; qty: number; reason: string | null; note: string | null; orderNo: string | null; at: string; batchNo: number; who: string };

function DetailPanel({ g, open, close, edit, adjust, boss }:
  { g: Ingredient; open: boolean; close: () => void; edit: () => void; adjust: () => void; boss: boolean }) {
  const [tab, setTab] = useState('overview');
  const [history, setHistory] = useState<Movement[] | null>(null);
  const s = statusOf(g), [expText] = expiryCell(g);
  const uf = useFirstId(g);

  // load this ingredient's stock movements whenever the panel shows a different ingredient (or its stock changed)
  useEffect(() => { setTab('overview'); }, [g.id]);
  useEffect(() => {
    setHistory(null);
    send('GET', `/${g.id}/history`).then(r => setHistory(r.ok ? r.data.history : []));
  }, [g.id, g.qty]);

  return (
    <aside className={'sopanel' + (open ? ' open' : '')} role="dialog" aria-modal="true" aria-labelledby="soName">
      <div className="sohead">
        <div style={{ minWidth: 0 }}>
          <h2 id="soName">{g.name}</h2>
          <div className="sosub"><span>{g.category}</span>
            {g.archived ? <span className="badge out"><i></i>Archived</span> : <span className={'badge ' + ST[s][1]}><i></i>{ST[s][0]}</span>}</div>
        </div>
        <button className="x" aria-label="Close" onClick={close}><Icon d={P.x} size={13} w={1.6} /></button>
      </div>
      <div className="sotabbar">
        <div className="tabs" role="tablist" aria-label="Ingredient detail sections">
          {[['overview', 'Overview'], ['batches', 'Batches'], ['history', 'Movement history']].map(([key, label]) => (
            <button key={key} role="tab" aria-selected={tab === key} onClick={() => setTab(key)}>{label}</button>
          ))}
        </div>
      </div>
      <div className="sobody">
        {tab === 'overview' && (
          <div className="sotab on">
            <div className="psec"><div className="pt">Item</div>
              <div className="pkv"><span>Category</span><b>{g.category}</b></div>
              <div className="pkv"><span>Unit</span><b>{UNIT_NAMES[g.unit] ?? g.unit}</b></div>
              <div className="pkv"><span>Stored in</span><b>{g.location}</b></div>
              <div className="pkv"><span>Used in</span><b>{g.activeItems ? `${g.activeItems} active menu item${g.activeItems === 1 ? '' : 's'}` : 'No active recipe'}</b></div>
            </div>
            <div className="psec"><div className="pt">Stock</div>
              <div className="pkv"><span>Current stock</span><b className="num">{fmtQty(g.qty)} {g.unit}</b></div>
              <div className="pkv"><span>Minimum stock level</span><b className="num">{fmtQty(g.min)} {g.unit}</b></div>
              <div className="pkv"><span>Expiry status</span><b>{expText}</b></div>
            </div>
            <div className="psec"><div className="pt">Supplier</div>
              <div className="pkv"><span>Name</span><b>{g.supplier}</b></div>
              <div className="pkv"><span>Unit price</span><b className="num">RM {g.cost.toFixed(2)} per {g.unit}</b></div>
            </div>
          </div>
        )}
        {tab === 'batches' && (
          <div className="sotab on"><div className="psec" style={{ borderBottom: 'none' }}>
            <div className="pt">Batches on hand</div>
            {g.batches.length ? <>
              {g.batches.map(b => {
                const [chip, cls] = batchChip(b);
                return (
                  <div className="pbrow" key={b.id}>
                    <span className="bb num">{fmtQty(b.qty)} {g.unit}</span>
                    <span className="bd">Batch #{b.no} · received {fmtDate(b.received)} · {b.expires ? `expires ${fmtDate(b.expires)}` : 'no expiry'}{b.poNo ? ` · ${b.poNo}` : ''}{b.id === uf && <span className="ufirst">Use first</span>}</span>
                    <span className={'bchip ' + cls}>{chip}</span>
                  </div>
                );
              })}
              <div className="fifonote">Orders use the batch that expires first · expired batches are skipped.</div>
            </> : <div style={{ fontSize: 13, color: 'var(--ink3)', padding: '4px 0' }}>No batches on hand. Receiving a delivery will create one.</div>}
          </div></div>
        )}
        {tab === 'history' && (
          <div className="sotab on"><div className="psec" style={{ borderBottom: 'none' }}>
            <div className="pt">Latest first</div>
            {!history && <div style={{ fontSize: 13, color: 'var(--ink3)', padding: '4px 0' }}>Loading…</div>}
            {history && !history.length && <div style={{ fontSize: 13, color: 'var(--ink3)', padding: '4px 0' }}>No stock movements yet.</div>}
            {history?.map(m => {
              // in = arrow up; used by an order = arrow down; wastage = bin; a stock count = pencil
              const qty = `${fmtQty(Math.abs(m.qty))} ${g.unit}`;
              const counted = m.reason === COUNT_CORRECTION;
              const [cls, icon, text] = counted
                ? ['adj', P.pencil, `Stock count · ${m.type === 'Restock' ? '+' : '−'}${qty}`]
                : m.type === 'Restock' ? ['rec', 'M8 13V3M4 7l4-4 4 4', `Received ${qty}`]
                : m.type === 'Deduction' ? ['ded', 'M8 3v10M4 9l4 4 4-4', `${m.orderNo ?? 'An order'} used ${qty}`]
                : m.type === 'Return' ? ['rec', 'M8 13V3M4 7l4-4 4 4', `${m.orderNo ?? 'An order'} changed · ${qty} put back`]
                : ['was', P.trash, `Wasted ${qty} · ${m.reason}`];
              return (
                <div className="aline" key={m.id}>
                  <span className={'aic ' + cls}><Icon d={icon} size={12} w={cls === 'rec' ? 1.5 : 1.3} /></span>
                  <div>
                    <div className="pat">{text}{m.note ? ` · ${m.note}` : ''}</div>
                    <div className="pam">{m.who === 'System' ? 'System' : firstName(m.who)} · {when(m.at)} · Batch #{m.batchNo}</div>
                  </div>
                </div>
              );
            })}
          </div></div>
        )}
      </div>
      <div className="sofoot">
        {boss && <button className="btn btn-ghost" onClick={edit}>Edit</button>}
        <button className="btn btn-dark" onClick={adjust} hidden={g.archived}>Update stock</button>
      </div>
    </aside>
  );
}
