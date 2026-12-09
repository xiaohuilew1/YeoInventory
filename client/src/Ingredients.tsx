// Ingredients: the register with batches, stock adjust, categories, archive and audit trail.
// Markup, CSS and copy follow design/ingredients.html; everything is read from and saved to the API.
import { useEffect, useState } from 'react';
import type { CSSProperties, FormEvent } from 'react';
import { api, go, pageZoom, User } from './api';
import {
  call, fmtDate, firstName, when, useModal, useToast, Field, CloseButton, Count, Icon, P, stroke,
  CategoriesModal, AuditModal, Toast, Category,
} from './ui';
import { Form, hasErrors } from '../../shared/validate';
import {
  unitGroups, removeReasons, WASTE_REASONS, fmtQty, round3, todayIso, daysUntil,
  checkIngredient, checkReceive, checkRemove,
} from '../../shared/ingredients';
import type { MovementType } from '../../shared/codes';

// ids follow the data dictionary: I0001 (ingredient), B000001 (batch), S001 (supplier); a category is its name
type Batch = { id: string; code: string; received: string; expires: string; qty: number; usedUp: string | null };
type Ingredient = {
  id: string; sku: string; name: string; unit: string; min: number; cost: number; location: string;
  categoryId: string; category: string; supplierId: string; supplier: string;   // every ingredient has a supplier
  archived: boolean; qty: number; batches: Batch[]; done: Batch[];
};
type Data = { ingredients: Ingredient[]; categories: Category[]; locations: string[]; suppliers: { id: string; name: string }[] };
type Status = 'in' | 'low' | 'out' | 'exp';

// call the ingredients API
const send = (method: string, path: string, body?: object) => call('/api/ingredients', method, path, body);

// ---------- small helpers ----------

// days until the nearest batch that has not expired yet (null when there is none)
function nearestDays(g: Ingredient) {
  const days = g.batches.map(b => daysUntil(b.expires)).filter(d => d >= 0);
  return days.length ? Math.min(...days) : null;
}

// the ingredient's status: out of stock, low stock, expiring within 7 days, or in stock
function statusOf(g: Ingredient): Status {
  if (g.qty <= 0) return 'out';
  if (g.qty < g.min) return 'low';
  const d = nearestDays(g);
  if (d !== null && d <= 7) return 'exp';
  return 'in';
}
const ST: Record<Status, [string, string]> = { in: ['In stock', 'in'], low: ['Low stock', 'low'], out: ['Out of stock', 'out'], exp: ['Expiring soon', 'exp'] };

// the "Nearest expiry" cell: text and colour
function expLabel(g: Ingredient): [string, string] {
  if (!g.batches.length) return ['No batches', 'grey'];
  const d = nearestDays(g);
  if (d === null) return ['Expired', 'red'];
  if (d === 0) return ['Today', 'red'];
  if (d === 1) return ['Tomorrow', 'amber'];
  if (d <= 7) return [`In ${d} days`, 'amber'];
  const next = g.batches.find(b => daysUntil(b.expires) === d)!;
  return [fmtDate(next.expires), 'grey'];
}

// a batch's chip: expired, expiring within 7 days, or fresh
function batchChip(b: Batch): [string, string] {
  const d = daysUntil(b.expires);
  if (d < 0) return ['Expired', 'expired'];
  if (d <= 7) return ['Expiring soon', 'soon'];
  return ['Fresh', 'fresh'];
}

// the batch to use first: the one with the nearest expiry that hasn't expired (batches come sorted by expiry)
const useFirstId = (g: Ingredient) => g.batches.find(b => daysUntil(b.expires) >= 0)?.id;

// the storage area of a location: "Chiller 1 · Shelf 2" becomes "Chiller 1"
const areaOf = (loc: string) => loc.split(' · ')[0];

// "0 days" reads as today, "1" as tomorrow
const relDay = (d: number) => (d === 0 ? 'today' : d === 1 ? 'tomorrow' : `in ${d} days`);

const UNIT_NAMES: Record<string, string> = { kg: 'kilograms (kg)', l: 'litres (l)', pcs: 'pieces (pcs)' };

// ---------- the page ----------

export default function Ingredients({ me }: { me: User }) {
  const [data, setData] = useState<Data | null>(null);
  const [filter, setFilter] = useState({ q: '', status: 'all', cat: 'all' });
  const [view, setView] = useState<'cat' | 'loc' | 'all'>('loc');
  const [openRows, setOpenRows] = useState<Record<string, boolean>>({});
  const [closedGroups, setClosedGroups] = useState<Record<string, boolean>>({});
  const [menu, setMenu] = useState<{ g: Ingredient; top: number; left: number; at: number } | null>(null);
  const [panelId, setPanelId] = useState<string | null>(null);
  const [extraCats, setExtraCats] = useState<string[]>([]); // categories added in Manage categories that no ingredient uses yet
  const [panelOpen, setPanelOpen] = useState(false);
  const [panelTimer, setPanelTimer] = useState(0);
  const modal = useModal<'add' | 'adj' | 'del' | 'cats' | 'audit'>();
  const [target, setTarget] = useState<Ingredient | null>(null); // the ingredient the open modal is about
  const { toast, el: toastEl } = useToast();

  // load the signed-in user and the register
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

  // Escape closes the open modal, otherwise the detail panel
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (modal.name) closeModal();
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

  // open a modal about an ingredient (or none), close the open modal
  function openModal(name: 'add' | 'adj' | 'del' | 'cats' | 'audit', g: Ingredient | null = null) {
    setTarget(g);
    modal.open(name);
  }
  const closeModal = modal.close;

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
  // the categories to show: the system's list, the ones in use, and the ones added on this page
  const cats: Category[] = [...data.categories, ...extraCats.filter(n => !data.categories.some(c => c.name === n)).map(n => ({ id: n, name: n, count: 0 }))];
  const pageData: Data = { ...data, categories: cats };

  // ---------- actions ----------

  // a modal saved something: reload the register, then close the modal and confirm with a toast
  async function saved(msg: string, delay = 0) {
    await load();
    setTimeout(() => { closeModal(); toast(msg); }, delay);
  }

  // archive or restore from the row
  async function setArchived(g: Ingredient, archive: boolean) {
    const r = await send('POST', `/${g.id}/${archive ? 'archive' : 'restore'}`);
    if (!r.ok) return toast(r.data.error || 'Something went wrong. Try again.', 'err');
    setOpenRows(o => ({ ...o, [g.id]: false }));
    await load();
    toast(archive ? `${g.name} moved to Archived. Find it under the Archived filter.` : `${g.name} restored to the register`);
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
    else if (action === 'delete') openModal('del', g);
    else setArchived(g, true);
  }

  // ---------- what the register shows ----------

  // tiles: tracked, low, out, expiring within 7 days (archived ingredients don't count)
  const active = ingredients.filter(g => !g.archived);
  const expiring = active.filter(g => g.qty > 0 && (nearestDays(g) ?? 99) <= 7)
    .sort((a, b) => nearestDays(a)! - nearestDays(b)!);
  const expSub = expiring.length
    ? `within 7 days · earliest: ${expiring[0].name.toLowerCase()}, ${relDay(nearestDays(expiring[0])!)}`
    : 'within 7 days';

  // the rows that pass the search, the status chip and the category filter
  const list = ingredients.filter(g => {
    if (filter.status === 'arch') { if (!g.archived) return false; }
    else {
      if (g.archived) return false;
      if (filter.status === 'exp' && !(g.qty > 0 && (nearestDays(g) ?? 99) <= 7)) return false;
      if (filter.status === 'low' || filter.status === 'out') { if (statusOf(g) !== filter.status) return false; }
    }
    if (filter.cat !== 'all' && String(g.categoryId) !== filter.cat) return false;
    const q = filter.q.trim().toLowerCase();
    return !q || `${g.name} ${g.sku} ${g.category} ${g.supplier}`.toLowerCase().includes(q);
  });

  // group the rows by category or by storage area (or not at all)
  const groups: [string, Ingredient[]][] = view === 'all'
    ? [['', list]]
    : (view === 'cat' ? cats.map(c => c.name) : [...new Set(list.map(g => areaOf(g.location)))].sort())
      .map(name => [name, list.filter(g => (view === 'cat' ? g.category : areaOf(g.location)) === name)] as [string, Ingredient[]])
      .filter(([, items]) => items.length > 0);

  // one ingredient row plus its folding batch row
  let rowIndex = 0;
  function renderRow(g: Ingredient) {
    const s = statusOf(g), [expText, expCls] = expLabel(g), isOpen = !!openRows[g.id], uf = useFirstId(g);
    const toggle = () => setOpenRows(o => ({ ...o, [g.id]: !o[g.id] }));
    return [
      <tr key={g.id} className={'ingrow' + (isOpen ? ' open' : '')} style={{ '--rd': (rowIndex++ * 0.04).toFixed(2) + 's' } as CSSProperties}
        aria-expanded={isOpen} onClick={toggle}>
        <td><div className="ingcell">
          <span className="ic"><Icon d={P.box} size={15} w={1.2} /></span>
          <div>
            <button className="nmbtn" type="button" onClick={e => { e.stopPropagation(); openPanel(g); }}>{g.name}</button>
            <div className="sku">{g.sku}</div>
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
            ? <button className="btn btn-ghost" onClick={e => { e.stopPropagation(); setArchived(g, false); }}>Restore</button>
            : <>
              <button className="btn btn-ghost" onClick={e => { e.stopPropagation(); openModal('adj', g); }}>Adjust</button>
              <button className="dotsb" aria-label="More actions" aria-haspopup="menu"
                onClick={e => { e.stopPropagation(); openRowMenu(e.currentTarget, g); }}>
                <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.2 8h.01M8 8h.01M12.8 8h.01" style={stroke(2.6)} /></svg>
              </button>
            </>}
        </div></td>
      </tr>,
      <tr key={'b' + g.id} className={'batchrow' + (isOpen ? ' open' : '')}>
        <td colSpan={7}><div className="batchbox"><div className="batchin"><div className="batchpad">
          {g.batches.length ? <>
            <table className="btbl">
              <thead><tr><th>Batch</th><th>Received</th><th>Expiry</th><th>Quantity left</th><th>Status</th></tr></thead>
              <tbody>
                {g.batches.map(b => {
                  const [chip, cls] = batchChip(b);
                  return (
                    <tr key={b.id}>
                      <td className="num" style={{ fontWeight: 600 }}>{b.code}{b.id === uf && <span className="ufirst">Use first</span>}</td>
                      <td>{fmtDate(b.received)}</td><td>{fmtDate(b.expires)}</td>
                      <td className="num">{fmtQty(b.qty)} {g.unit}</td>
                      <td><span className={'bchip ' + cls}>{chip}</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <div className="fifonote">The oldest usable batch is always used first, so nothing expires at the back of the shelf.</div>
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
        <div className="cta">
          <button className="btn btn-ghost" style={{ padding: '11px 18px', fontSize: 13 }} onClick={() => openModal('cats')}>Manage categories</button>
          <button className="btn btn-dark" onClick={() => openModal('add')}>+ Add ingredient</button>
        </div>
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
          <div className="s">below their minimum level</div>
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
      <section className="register glassP" style={{ '--d': '.3s' } as CSSProperties}>
        <div className="rhead">
          <div className="search-tbl">
            <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true"><path d="M7 11.5a4.5 4.5 0 100-9 4.5 4.5 0 000 9zM10.4 10.4l3.1 3.1" style={stroke(1.5)} /></svg>
            <input type="text" placeholder="Search ingredients…" aria-label="Search ingredients" value={filter.q}
              onChange={e => setFilter({ ...filter, q: e.target.value })} />
          </div>
          <button type="button" className="btn btn-ghost" style={{ marginLeft: 'auto', padding: '10px 16px', fontSize: 13 }} onClick={() => openModal('audit')}>
            <Icon d={P.clock} size={13} />View audit trail
          </button>
        </div>
        <div className="chipsrow">
          <div className="chips" role="group" aria-label="Quick filters">
            {[['all', 'All'], ['low', 'Low stock'], ['out', 'Out of stock'], ['exp', 'Expiring soon'], ['arch', 'Archived']].map(([key, label]) => (
              <button key={key} aria-pressed={filter.status === key} onClick={() => setFilter({ ...filter, status: key })}>{label}</button>
            ))}
          </div>
          <select className="selp" aria-label="Category" value={filter.cat} onChange={e => setFilter({ ...filter, cat: e.target.value })}>
            <option value="all">All categories</option>
            {cats.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <div className="tabs" role="tablist" aria-label="View">
            <button role="tab" aria-selected={view === 'cat'} onClick={() => setView('cat')}>By category</button>
            <button role="tab" aria-selected={view === 'loc'} onClick={() => setView('loc')}>By location</button>
            <button role="tab" aria-selected={view === 'all'} onClick={() => setView('all')}>All items</button>
          </div>
        </div>
        <div className="tblwrap">
          <table aria-label="Ingredient register">
            <thead><tr>
              <th>Ingredient</th><th>Current stock</th><th>Nearest expiry</th><th>Minimum level</th><th>Location</th><th>Supplier</th><th style={{ textAlign: 'right' }}>Actions</th>
            </tr></thead>
            {/* a new key when the view or filters change replays the row animation, like the mock */}
            <tbody key={view + filter.status + filter.cat}>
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
              <div className="s">Add your first ingredient</div>
              <button className="btn btn-dark" style={{ marginTop: 16 }} onClick={() => openModal('add')}>+ Add ingredient</button>
            </div>
          ) : !list.length && (
            <div className="empty">
              <div className="t">No ingredients match</div>
              <div className="s">Try a different search or clear the filters.</div>
            </div>
          )}
        </div>
      </section>

      {/* modals */}
      <div className={'overlay' + (modal.shown ? ' open' : '')} hidden={!modal.name} onClick={e => { if (e.target === e.currentTarget) closeModal(); }}>
        {modal.name === 'add' && <IngredientModal data={pageData} editing={target} close={closeModal} saved={msg => saved(msg, 900)} />}
        {modal.name === 'adj' && target && <AdjustModal g={ingredients.find(g => g.id === target.id) ?? target} close={closeModal} saved={saved} />}
        {modal.name === 'cats' && (
          <CategoriesModal base="/api/ingredients" categories={cats} items={ingredients} extra={extraCats} setExtra={setExtraCats} close={closeModal} reload={load} toast={toast}
            plural={n => (n === 1 ? 'item' : 'items')} title="Ingredients in"
            note="Use the dropdown to move an ingredient to another category. An empty category can then be deleted." />
        )}
        {modal.name === 'audit' && <AuditModal base="/api/ingredients" subtitle="Who added, edited or deleted ingredients." close={closeModal} />}
        {modal.name === 'del' && target && (
          <div className="modal" role="dialog" aria-modal="true" aria-labelledby="mDelT">
            <div className="mb" style={{ paddingTop: 24 }}>
              <div className="dlg-icon"><Icon d={P.trash} size={18} /></div>
              <h2 id="mDelT" style={{ margin: 0, fontFamily: 'var(--serif)', fontSize: 18, fontWeight: 700 }}>Delete <span>{target.name.toLowerCase()}</span>?</h2>
              <p className="dlgp">The ingredient, its batches and its stock moves will be <b>deleted</b>. One that a recipe, an order or a purchase order uses can’t be deleted · <b>archive it instead</b>. The deletion stays in the audit trail.</p>
              <div className="dbtns">
                <button className="btn btn-ghost" style={{ padding: '11px 20px', fontSize: 13 }} onClick={closeModal}>Cancel</button>
                <button className="btn btn-red-solid" onClick={async () => {
                  const r = await send('DELETE', '/' + target.id);
                  if (!r.ok) return toast(r.data.error || 'Something went wrong. Try again.', 'err');
                  saved(`${target.name} removed from the register`);
                }}>Delete ingredient</button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ingredient detail slide-over */}
      <div className={'scrim' + (panelOpen ? ' open' : '')} hidden={!panelG} onClick={closePanel}></div>
      {panelG && (
        <DetailPanel g={panelG} open={panelOpen} close={closePanel} toast={toast}
          edit={() => { closePanel(); openModal('add', panelG); }}
          adjust={() => { closePanel(); openModal('adj', panelG); }} />
      )}

      {/* row "..." menu */}
      <div className={'rowmenu' + (menu ? ' open' : '')} role="menu" aria-label="Row actions" style={menu ? { top: menu.top, left: menu.left } : undefined}>
        <button type="button" role="menuitem" onClick={() => menuAction('edit')}><Icon d={P.pencil} size={13} />Edit</button>
        <button type="button" role="menuitem" onClick={() => menuAction('archive')}><Icon d={P.archive} size={13} />Archive</button>
        <button type="button" className="del" role="menuitem" onClick={() => menuAction('delete')}><Icon d={P.trash} size={13} />Delete</button>
      </div>

      {toastEl}
    </>
  );
}

// ---------- add / edit ingredient ----------

const ADD_FIELDS = ['aName', 'aCat', 'aUnit', 'aQty', 'aExp', 'aMin', 'aCost', 'aSup', 'aLoc'];
const allTouched = () => Object.fromEntries(ADD_FIELDS.map(k => [k, true]));

function IngredientModal({ data, editing, close, saved }: { data: Data; editing: Ingredient | null; close: () => void; saved: (msg: string) => void }) {
  const g = editing;
  const [f, setF] = useState<Form>({
    aName: g?.name ?? '', aCat: g?.category ?? '', aCatNew: '', aUnit: g?.unit ?? '',
    aQty: '', aExp: '', aMin: g ? String(g.min) : '', aCost: g ? g.cost.toFixed(2) : '',
    aSup: g?.supplierId ?? '', aLoc: g?.location ?? '', aLocNew: '',
  });
  const [touched, setTouched] = useState<Record<string, boolean>>(g ? allTouched() : {});
  const [serverErrors, setServerErrors] = useState<Form>({});
  const [unitOpen, setUnitOpen] = useState(false);
  const [state, setState] = useState<'' | 'saving' | 'saved'>('');

  // check the form against the rest of the register (the same check runs again on the server)
  // storage locations: the system's list plus the ones in use
  const locations = data.locations;
  const ctx = {
    editing: !!g,
    names: data.ingredients.filter(i => i.id !== g?.id).map(i => i.name.toLowerCase()),
    categories: data.categories.map(c => c.name),
    supplierIds: data.suppliers.map(s => s.id),
    locations,
  };
  const errors: Form = { ...checkIngredient(f, ctx), ...serverErrors };
  // a field shows its error once it has been left (blur) or the form was submitted
  const err = (id: string) => (touched[id] ? errors[id] : '');

  // update a field (and forget any server error on it)
  function set(id: string, value: string) {
    setF(p => ({ ...p, [id]: value }));
    const errorField = id === 'aCatNew' ? 'aCat' : id === 'aLocNew' ? 'aLoc' : id;
    setServerErrors(({ [errorField]: _, ...rest }) => rest);
  }
  const touch = (id: string) => setTouched(t => ({ ...t, [id]: true }));
  const bind = (id: string) => ({ id, value: f[id], onChange: (e: { target: { value: string } }) => set(id, e.target.value), onBlur: () => touch(id) });

  // save: check everything, then add or update through the API
  async function submit(e: FormEvent) {
    e.preventDefault();
    setTouched(allTouched());
    if (hasErrors(checkIngredient(f, ctx))) return;
    setState('saving');
    const r = g ? await send('PUT', '/' + g.id, f) : await send('POST', '', f);
    if (!r.ok) {
      setState('');
      setServerErrors(r.data.errors ?? { aName: r.data.error || 'Something went wrong. Try again.' });
      return;
    }
    setState('saved');
    saved(g ? 'Ingredient updated' : 'Ingredient added to the register');
  }

  // the unit list, filtered by what has been typed
  const q = f.aUnit.trim().toLowerCase();
  const unitHits = unitGroups.map(([group, list]) => [group, list.filter(u => u.toLowerCase().includes(q))] as const).filter(([, list]) => list.length);

  return (
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby="mAddT">
      <div className="mh">
        <div><h2 id="mAddT">{g ? 'Edit ingredient' : 'Add ingredient'}</h2><div className="ms">Only the basics. You can refine costs later.</div></div>
        <CloseButton close={close} />
      </div>
      <div className="mb">
        <form noValidate onSubmit={submit}>
          <Field id="aName" label="Name" error={err('aName')}>
            <input className="fld" type="text" placeholder="e.g. Dark chocolate couverture" {...bind('aName')} />
          </Field>
          <div className="frow">
            <Field id="aCat" label="Category" error={err('aCat')}>
              <select className="fld" {...bind('aCat')} onChange={e => { set('aCat', e.target.value); if (e.target.value === '__new') setTimeout(() => document.getElementById('aCatNew')?.focus(), 0); }}>
                <option value="" disabled hidden>Select a category</option>
                {data.categories.map(c => <option key={c.id} value={c.name}>{c.name}</option>)}
                <option value="__new">Others…</option>
              </select>
              <div className="oline" hidden={f.aCat !== '__new'}>
                <span>Others:</span><input id="aCatNew" type="text" aria-label="New category name" value={f.aCatNew} onChange={e => set('aCatNew', e.target.value)} />
              </div>
            </Field>
            <Field id="aUnit" label="Unit of measure" error={err('aUnit')}>
              <div className="combo">
                <input className="fld" type="text" placeholder="Search a unit…" autoComplete="off" spellCheck={false} aria-label="Unit of measure"
                  {...bind('aUnit')} onFocus={() => setUnitOpen(true)}
                  onChange={e => { set('aUnit', e.target.value); setUnitOpen(true); }}
                  onBlur={() => { touch('aUnit'); setTimeout(() => setUnitOpen(false), 120); }}
                  onKeyDown={e => { if (e.key === 'Escape' && unitOpen) { e.stopPropagation(); setUnitOpen(false); } }} />
                <div className="clist" hidden={!unitOpen}>
                  {unitHits.length ? unitHits.map(([group, list]) => [
                    <div key={group} className="ghd">{group}</div>,
                    ...list.map(u => (
                      <button key={u} type="button" onMouseDown={e => { e.preventDefault(); set('aUnit', u); touch('aUnit'); setUnitOpen(false); }}>{u}</button>
                    )),
                  ]) : <div className="none">No unit found</div>}
                </div>
              </div>
            </Field>
          </div>
          {!g && (
            <div className="frow">
              <Field id="aQty" label="Initial quantity" error={err('aQty')}>
                <input className="fld" type="number" min="0" step="0.001" placeholder="0" {...bind('aQty')} />
              </Field>
              <Field id="aExp" label="Batch expiry date" error={err('aExp')}>
                <input className="fld" type="date" min={todayIso()} {...bind('aExp')} />
              </Field>
            </div>
          )}
          <div className="frow">
            <Field id="aMin" label="Minimum level" error={err('aMin')}>
              <input className="fld" type="number" min="0" step="0.001" placeholder="0" {...bind('aMin')} />
            </Field>
            <Field id="aCost" label="Unit cost (RM)" error={err('aCost')}>
              <input className="fld" type="number" min="0" step="0.01" placeholder="0.00" {...bind('aCost')} />
            </Field>
          </div>
          <div className="frow">
            <Field id="aSup" label="Supplier" error={err('aSup')}>
              {data.suppliers.length ? (
                <select className="fld" {...bind('aSup')}>
                  <option value="" disabled hidden>Select a supplier</option>
                  {data.suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              ) : (
                // every ingredient needs a supplier, so the first supplier has to be added before the first ingredient
                <>
                  <select className="fld" id="aSup" disabled><option>No suppliers yet</option></select>
                  <p className="micro">Every ingredient needs a supplier · <a href="/suppliers" style={{ color: 'var(--ink)', fontWeight: 600 }} onClick={e => { e.preventDefault(); go('/suppliers'); }}>add a supplier first</a></p>
                </>
              )}
            </Field>
            <Field id="aLoc" label="Storage location" error={err('aLoc')}>
              <select className="fld" {...bind('aLoc')} onChange={e => { set('aLoc', e.target.value); if (e.target.value === '__new') setTimeout(() => document.getElementById('aLocNew')?.focus(), 0); }}>
                <option value="" disabled hidden>Select a location</option>
                {locations.map(l => <option key={l}>{l}</option>)}
                <option value="__new">Others…</option>
              </select>
              <div className="oline" hidden={f.aLoc !== '__new'}>
                <span>Others:</span><input id="aLocNew" type="text" placeholder="e.g. Chiller 3 · Shelf 1" aria-label="New storage location" value={f.aLocNew} onChange={e => set('aLocNew', e.target.value)} />
              </div>
            </Field>
          </div>
          <div className="mfoot">
            <button type="button" className="btn btn-ghost" onClick={close}>Cancel</button>
            <button type="submit" className={'btn btn-dark' + (state === 'saved' ? ' ok' : '')} disabled={!!state}>
              {state === 'saving' ? <><span className="spinner" aria-hidden="true" />Saving…</>
                : state === 'saved' ? <><Icon d={P.tick} size={14} w={2} />Saved</>
                : g ? 'Save changes' : 'Save ingredient'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ---------- adjust stock: receive a delivery or remove stock ----------

function AdjustModal({ g, close, saved }: { g: Ingredient; close: () => void; saved: (msg: string) => void }) {
  const [mode, setMode] = useState<'in' | 'out'>('in');
  const [f, setF] = useState<Form>({ adjQty: '', adjExp: '', adjBatch: '', adjReason: '', adjOther: '', adjNote: '' });
  const [errors, setErrors] = useState<Form>({});
  const [busy, setBusy] = useState(false);

  // update a field and clear its error
  function set(id: string, value: string) {
    setF(p => ({ ...p, [id]: value }));
    setErrors(({ [id]: _, ...rest }) => rest);
  }

  // switch between receiving and removing
  function switchMode(m: 'in' | 'out') {
    setMode(m);
    setErrors({});
    setF(p => ({ ...p, adjBatch: '' }));
  }

  // the "now → after" preview line
  const v = Number(f.adjQty) || 0;
  const after = Math.max(0, round3(g.qty + (mode === 'in' ? v : -v)));

  // check, then save through the API
  async function confirm() {
    const local = mode === 'in' ? checkReceive(f) : checkRemove(f, g.qty, g.unit, g.batches);
    if (hasErrors(local)) return setErrors(local);
    setBusy(true);
    const r = await send('POST', `/${g.id}/${mode === 'in' ? 'receive' : 'remove'}`, f);
    setBusy(false);
    if (!r.ok) return setErrors(r.data.errors ?? { adjQty: r.data.error || 'Something went wrong. Try again.' });
    saved(mode === 'in'
      ? `Delivery received · new batch added to ${g.name}`
      : `${fmtQty(Number(f.adjQty))} ${g.unit} removed${r.data.from ? ' from ' + r.data.from : ''} · ${r.data.reason}`);
  }

  return (
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby="mAdjT">
      <div className="mh">
        <div><h2 id="mAdjT">Adjust stock</h2><div className="ms">{g.name} · currently {fmtQty(g.qty)} {g.unit}</div></div>
        <CloseButton close={close} />
      </div>
      <div className="mb">
        <div className="tabs" role="tablist" aria-label="Adjustment type" style={{ marginBottom: 16 }}>
          <button role="tab" aria-selected={mode === 'in'} style={{ flex: 1 }} onClick={() => switchMode('in')}>Receive delivery</button>
          <button role="tab" aria-selected={mode === 'out'} style={{ flex: 1 }} onClick={() => switchMode('out')}>Remove stock</button>
        </div>
        <Field id="adjQty" label={mode === 'in' ? 'Quantity received' : 'Quantity removed'} error={errors.adjQty}>
          <input className="fld num" id="adjQty" type="number" min="0" step="0.001" placeholder="0" value={f.adjQty} onChange={e => set('adjQty', e.target.value)} />
        </Field>
        {mode === 'in' && (
          <Field id="adjExp" label="Expiry date of this batch" error={errors.adjExp}>
            <input className="fld" id="adjExp" type="date" min={todayIso()} value={f.adjExp} onChange={e => set('adjExp', e.target.value)} />
          </Field>
        )}
        {mode === 'out' && g.batches.length > 0 && (
          <Field id="adjBatch" label="From batch" error={errors.adjBatch} icon>
            <select className="fld" id="adjBatch" value={f.adjBatch} onChange={e => set('adjBatch', e.target.value)}>
              <option value="">Select a batch…</option>
              <option value="fifo">Oldest usable batch first</option>
              {g.batches.map(b => (
                <option key={b.id} value={b.id}>
                  {b.code} · {fmtQty(b.qty)} {g.unit} left · expires {fmtDate(b.expires)}{daysUntil(b.expires) < 0 ? ' (expired)' : ''}
                </option>
              ))}
            </select>
          </Field>
        )}
        {mode === 'out' && (
          <Field id="adjReason" label="Reason" error={errors.adjReason}>
            <select className="fld" id="adjReason" value={f.adjReason}
              onChange={e => { set('adjReason', e.target.value); if (e.target.value === 'Other') setTimeout(() => document.getElementById('adjOther')?.focus(), 0); }}>
              <option value="">Select a reason…</option>
              {removeReasons.map(r => <option key={r}>{r}</option>)}
            </select>
            <div className="oline" hidden={f.adjReason !== 'Other'}>
              <span>Others:</span><input id="adjOther" type="text" maxLength={255} aria-label="Other reason" value={f.adjOther} onChange={e => set('adjOther', e.target.value)} />
            </div>
          </Field>
        )}
        <div className="f"><label htmlFor="adjNote">Note <span style={{ fontWeight: 600, color: 'var(--ink3)' }}>(optional)</span></label>
          <input className="fld" id="adjNote" type="text" maxLength={255} placeholder="e.g. morning delivery, invoice #1042" value={f.adjNote} onChange={e => set('adjNote', e.target.value)} />
        </div>
        <div className="adjprev">{fmtQty(g.qty)} {g.unit} now → <b>{fmtQty(after)} {g.unit}</b> after</div>
        <p className="micro">This change will be saved in the activity history.</p>
        <div className="mfoot">
          <button type="button" className="btn btn-ghost" onClick={close}>Cancel</button>
          <button type="button" className="btn btn-dark" disabled={busy} onClick={confirm}>
            {busy ? <><span className="spinner" aria-hidden="true" />Saving…</> : 'Confirm'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------- ingredient detail slide-over ----------

// a Stock_Movement: R restock, D deduction by an order, M removal, T return (amended / voided order)
type Movement = { type: MovementType; qty: number; reason: string | null; note: string | null; orderNo: string | null; at: string; who: string };

function DetailPanel({ g, open, close, edit, adjust, toast }:
  { g: Ingredient; open: boolean; close: () => void; edit: () => void; adjust: () => void; toast: Toast }) {
  const [tab, setTab] = useState('overview');
  const [activity, setActivity] = useState<Movement[] | null>(null);
  const st = ST[statusOf(g)];
  const uf = useFirstId(g);

  // load this ingredient's stock activity whenever the panel shows a different ingredient
  useEffect(() => {
    setTab('overview');
    setActivity(null);
    send('GET', `/${g.id}/activity`).then(r => setActivity(r.ok ? r.data.activity : []));
  }, [g.id]);

  return (
    <aside className={'sopanel' + (open ? ' open' : '')} role="dialog" aria-modal="true" aria-labelledby="soName">
      <div className="sohead">
        <div style={{ minWidth: 0 }}>
          <h2 id="soName">{g.name}</h2>
          <div className="sosub"><span>{g.category}</span><span className="greycode">{g.sku}</span><span className={'badge ' + st[1]}><i></i>{st[0]}</span></div>
        </div>
        <button className="x" aria-label="Close" onClick={close}><Icon d={P.x} size={13} w={1.6} /></button>
      </div>
      <div className="sotabbar">
        <div className="tabs" role="tablist" aria-label="Ingredient detail sections">
          {[['overview', 'Overview'], ['batches', 'Batches'], ['used', 'Used in'], ['activity', 'Activity']].map(([key, label]) => (
            <button key={key} role="tab" aria-selected={tab === key} onClick={() => setTab(key)}>{label}</button>
          ))}
        </div>
      </div>
      <div className="sobody">
        {tab === 'overview' && (
          <div className="sotab on">
            <div className="psec"><div className="pt">Item</div>
              <div className="pkv"><span>Unit</span><b>{UNIT_NAMES[g.unit] ?? g.unit}</b></div>
              <div className="pkv"><span>Stored in</span><b>{g.location}</b></div>
            </div>
            <div className="psec"><div className="pt">Stock</div>
              <div className="pkv"><span>Current stock</span><b className="num">{fmtQty(g.qty)} {g.unit}</b></div>
              <div className="pkv"><span>Minimum level</span><b className="num">{fmtQty(g.min)} {g.unit}</b></div>
            </div>
            <div className="psec"><div className="pt">Supplier</div>
              <div className="pkv"><span>Name</span><b>{g.supplier}</b></div>
              <div className="pkv"><span>Price per unit</span><b className="num">RM {g.cost.toFixed(2)} per {g.unit}</b></div>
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
                    <span className="bd">{b.code} · received {fmtDate(b.received)} · expires {fmtDate(b.expires)}{b.id === uf && <span className="ufirst">Use first</span>}</span>
                    <span className={'bchip ' + cls}>{chip}</span>
                  </div>
                );
              })}
              <div className="fifonote">The oldest usable batch is always used first, so nothing expires at the back of the shelf.</div>
            </> : <div style={{ fontSize: 13, color: 'var(--ink3)', padding: '4px 0' }}>No batches on hand. Receiving a delivery will create one.</div>}
            {g.done.length > 0 && <>
              <div className="pt" style={{ marginTop: 16 }}>Finished batches</div>
              {g.done.map(b => (
                <div className="pbrow" key={b.id} style={{ opacity: 0.7 }}>
                  <span className="bd">{b.code} · used up {fmtDate(b.usedUp!)}</span>
                  <span className="bchip" style={{ background: 'var(--chip)', color: 'var(--ink3)' }}>Used up</span>
                </div>
              ))}
              <div className="fifonote">Every use is also recorded in the Activity tab.</div>
            </>}
          </div></div>
        )}
        {tab === 'used' && (
          <div className="sotab on"><div className="psec" style={{ borderBottom: 'none' }}>
            <div className="pt">Dishes that use this</div>
            <div style={{ fontSize: 13, color: 'var(--ink3)', padding: '4px 0' }}>No recipes use this ingredient yet.</div>
          </div></div>
        )}
        {tab === 'activity' && (
          <div className="sotab on"><div className="psec" style={{ borderBottom: 'none' }}>
            <div className="pt">Latest first</div>
            {activity && !activity.length && <div style={{ fontSize: 13, color: 'var(--ink3)', padding: '4px 0' }}>No activity yet.</div>}
            {activity?.map((m, i) => {
              // received / put back = arrow up; used by an order = arrow down; wastage = bin; other removals = pencil
              const qty = `${fmtQty(Math.abs(m.qty))} ${g.unit}`;
              const wasted = WASTE_REASONS.includes(m.reason ?? '');
              const [cls, icon, text] = m.type === 'Restock'
                ? ['rec', 'M8 13V3M4 7l4-4 4 4', `Received ${qty}${m.note ? ' · ' + m.note : ''}`]
                : m.type === 'Deduction' ? ['ded', 'M8 3v10M4 9l4 4 4-4', `Order ${m.orderNo} used ${qty}`]
                : m.type === 'Return' ? ['rec', 'M8 13V3M4 7l4-4 4 4', `${m.orderNo} changed · ${qty} put back`]
                : wasted ? ['was', P.trash, `Recorded ${qty} as ${m.reason}`]
                : ['adj', P.pencil, `Removed ${qty} · ${m.reason}`];
              return (
                <div className="aline" key={i}>
                  <span className={'aic ' + cls}><Icon d={icon} size={12} w={cls === 'rec' ? 1.5 : 1.3} /></span>
                  <div><div className="pat">{text}</div><div className="pam">{firstName(m.who)} · {when(m.at)}</div></div>
                </div>
              );
            })}
            {!!activity?.length && (
              <button type="button" className="viewall" onClick={() => toast('Showing the latest 8 here. The full history lives in Reports.', 'nt')}>View all</button>
            )}
          </div></div>
        )}
      </div>
      <div className="sofoot">
        <button className="btn btn-ghost" onClick={edit}>Edit</button>
        <button className="btn btn-dark" onClick={adjust} hidden={g.archived}>Adjust +/−</button>
      </div>
    </aside>
  );
}
