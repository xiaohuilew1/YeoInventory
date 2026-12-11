// Menu: dish cards with their availability (worked out by the system from recipes and usable stock, never switched
// by hand), recipes, categories, archive and audit trail. Everyone sees the menu; the business owner and
// administrators change it. Markup, CSS and copy follow design/menu.html; everything is read from and saved to the API.
import { useEffect, useState } from 'react';
import type { CSSProperties } from 'react';
import { User, manages } from './api';
import { call, rm, useModal, useLeave, changed, useToast, Field, CloseButton, Icon, P, stroke, ListModal, AuditTimeline, Toast, Category, Layer, layerOpen, typed, type Guard } from './ui';
import { IngredientModal, type IngredientsData, type AddedIngredient } from './Ingredients';
import { Combo } from './Combo';
import { Form, hasErrors, cleanText } from '../../shared/validate';
import { plainNumber } from '../../shared/schemas';
import { fmtQty } from '../../shared/ingredients';
import {
  RecipeLine, MenuIngredient, availability, dishCost, marginOf, needed, isLacking,
  recipeUnits, completeLines, checkDish, cleanDish, cleanRecipe,
} from '../../shared/menu';

// ids follow the data dictionary: M0001 (menu item), I0001 (ingredient); an item keeps its category's name
type Dish = { id: string; name: string; price: number; available: boolean; archived: boolean; ordered: boolean; category: string; recipe: RecipeLine[] };
type Ing = MenuIngredient & { onHand: number };   // stock = usable (not expired), onHand = everything in stock
type Data = { dishes: Dish[]; categories: Category[]; ingredients: Ing[] };
type Ings = Record<string, Ing>;
// an underlined link under a field or in a search list (as on the Ingredients form)
const LINK: CSSProperties = { color: 'var(--ink)', fontWeight: 600, textDecoration: 'underline', textUnderlineOffset: 3 };

// call the menu API
const send = (method: string, path: string, body?: object) => call('/api/menu', method, path, body);

// green when at least half the price is margin, amber otherwise
const marginClass = (m: number) => (m >= 50 ? 'green' : 'amber');

// a number typed in a filter box, or null when empty / not a number / negative
function filterNumber(v: string) {
  const n = parseFloat(v);
  return v.trim() === '' || isNaN(n) || n < 0 ? null : n;
}

// the availability pill on a card or in the dish view
const Pill = ({ d, ings }: { d: Dish; ings: Ings }) => {
  const a = availability(d, ings);
  return <span className={'avbadge ' + a.cls}><i></i>{a.label}</span>;
};

export default function Menu({ me }: { me: User }) {
  const [data, setData] = useState<Data | null>(null);
  const [filter, setFilter] = useState({ q: '', cats: [] as string[], avs: [] as string[], pmin: '', pmax: '' });
  const [fpop, setFpop] = useState(false);
  const [page, setPage] = useState<'main' | 'audit'>('main');    // the menu, or the audit trail in its place
  const modal = useModal<'view' | 'edit' | 'cats' | 'del' | 'arch'>();
  const [targetId, setTargetId] = useState<string | null>(null); // the dish the open modal is about
  const [editing, setEditing] = useState<Dish | null>(null);     // null = adding a new dish
  const { toast, el: toastEl } = useToast(3000);
  const boss = manages(me);

  // load the menu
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

  // Escape closes the filter popover first, then leaves the open modal (a popup over it closes by itself first; a form
  // with changes asks first); clicking outside closes the popover
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || layerOpen()) return;
      if (fpop) setFpop(false);
      else if (modal.name) modal.leave();
    };
    const onClick = (e: MouseEvent) => { if (fpop && !(e.target as HTMLElement).closest('.fwrap')) setFpop(false); };
    document.addEventListener('keydown', onKey);
    document.addEventListener('click', onClick);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('click', onClick); };
  });

  if (!data) return null;
  // the company's menu categories, with how many items use each
  const cats: Category[] = data.categories;
  const usedCats = cats.filter(c => c.count > 0).length;
  const ings: Ings = Object.fromEntries(data.ingredients.map(i => [i.id, i]));
  const target = data.dishes.find(d => d.id === targetId) ?? null;

  // ---------- actions ----------

  // open a modal about a dish
  function openModal(name: 'view' | 'edit' | 'cats' | 'del' | 'arch', d: Dish | null = null) {
    if (d) setTargetId(d.id);
    if (name === 'edit') setEditing(d);
    modal.open(name);
  }

  // a modal saved something: close the modal and confirm with a toast, then reload the menu
  // (closed first, so a form still on screen never checks its new name against the list that now holds it)
  async function saved(msg: string, delay = 0) {
    setTimeout(() => { modal.close(); toast(msg); load(); }, delay);
  }

  // archive or restore from the dish view
  async function setArchived(d: Dish) {
    const r = await send('POST', `/${d.id}/${d.archived ? 'restore' : 'archive'}`);
    if (!r.ok) return toast(r.data.error || 'Something went wrong. Try again.', 'err');
    saved(r.data.message);
  }

  // delete after the confirmation
  async function remove(d: Dish) {
    const r = await send('DELETE', '/' + d.id);
    if (!r.ok) { modal.close(); return toast(r.data.error || 'Something went wrong. Try again.', 'err'); }
    saved(r.data.message);
  }

  // ---------- what the page shows ----------

  // tiles: dishes on the menu (not archived), how many can be served, average margin
  const live = data.dishes.filter(d => !d.archived);
  const stateOf = (d: Dish) => availability(d, ings).state;
  const availableNow = live.filter(d => stateOf(d) === 'on').length;
  const avgMargin = live.length ? Math.round(live.reduce((s, d) => s + marginOf(d.price, dishCost(d.recipe, ings)), 0) / live.length) : 0;

  // the dishes that pass the search (name), category, availability and price filters
  const pmin = filterNumber(filter.pmin), pmax = filterNumber(filter.pmax);
  const list = data.dishes.filter(d => {
    if (filter.cats.length && !filter.cats.includes(d.category)) return false;
    if (filter.avs.length ? !filter.avs.includes(stateOf(d)) : d.archived) return false;
    if (filter.q.trim() && !d.name.toLowerCase().includes(filter.q.trim().toLowerCase())) return false;
    if (pmin !== null && d.price < pmin) return false;
    if (pmax !== null && d.price > pmax) return false;
    return true;
  });
  const filterCount = filter.cats.length + filter.avs.length + (pmin !== null || pmax !== null ? 1 : 0);

  // tick or untick one value in a filter list
  const flip = <T,>(arr: T[], v: T) => (arr.includes(v) ? arr.filter(x => x !== v) : [...arr, v]);

  // the grid: a heading per category, then its cards (with the mock's staggered entrance)
  let idx = 0;
  const grid = cats.flatMap(c => {
    const items = list.filter(d => d.category === c.name);
    if (!items.length) return [];
    const head = (
      <div key={'c' + c.id} className="cathead anim" style={{ '--d': (0.28 + idx * 0.06).toFixed(2) + 's' } as CSSProperties}>
        <span className="cn">{c.name}</span><span className="cnt">{items.length}{items.length === 1 ? ' dish' : ' dishes'}</span>
      </div>
    );
    const cards = items.map(d => (
      <div key={d.id} className="mcard glassP anim" style={{ '--d': (0.28 + ++idx * 0.06).toFixed(2) + 's' } as CSSProperties}
        role="button" tabIndex={0} aria-label={`${d.name} details`} onClick={() => openModal('view', d)}
        onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openModal('view', d); } }}>
        <div className="nm">{d.name}</div>
        <div className="cat">{d.category}</div>
        <div className="price num">{rm(d.price)}</div>
        <Pill d={d} ings={ings} />
      </div>
    ));
    idx++;
    return [head, ...cards];
  });

  return (
    <>

      {/* page header */}
      <div className="phead">
        <div>
          <div className="crumb">{me.companyName} · <b>Menu</b></div>
          <h1>Menu</h1>
          <p className="sub">Every dish knows its recipe, its cost, and whether the kitchen can make it right now · availability updates by itself.</p>
        </div>
        {boss && (
          <div className="cta">
            <button className="btn btn-ghost" onClick={() => openModal('cats')}>Manage categories</button>
            <button className="btn btn-dark" onClick={() => openModal('edit')}>+ Add menu item</button>
          </div>
        )}
      </div>

      {/* tiles */}
      <div className="tiles">
        <div className="tile glassP" style={{ '--d': '.04s' } as CSSProperties}>
          <div className="l">Menu items</div><div className="v num">{live.length}</div>
          <div className="s">across <span>{usedCats}</span> {usedCats === 1 ? 'category' : 'categories'}</div>
        </div>
        <div className="tile glassP" style={{ '--d': '.1s' } as CSSProperties}>
          <div className="l">Available now</div><div className="v green num">{availableNow}</div><div className="s">every ingredient in stock</div>
        </div>
        <div className="tile glassP" style={{ '--d': '.16s' } as CSSProperties}>
          <div className="l">Unavailable</div><div className="v red num">{live.length - availableNow}</div><div className="s">no recipe or not enough stock</div>
        </div>
        <div className="tile glassP" style={{ '--d': '.22s' } as CSSProperties}>
          <div className="l">Average margin</div><div className="v num">{avgMargin}%</div><div className="s">selling price vs ingredient cost</div>
        </div>
      </div>

      {/* search, filter, audit trail */}
      <div className="gridhead" style={{ '--d': '.28s' } as CSSProperties} hidden={page !== 'main'}>
        <div className="search-tbl">
          <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true"><path d={P.search} style={stroke(1.5)} /></svg>
          <input type="text" placeholder="Search by name…" aria-label="Search the menu by name" value={filter.q} onChange={e => setFilter({ ...filter, q: e.target.value })} />
        </div>
        <div className="fwrap">
          <button type="button" className="fbtn" aria-expanded={fpop} aria-haspopup="true" onClick={() => setFpop(!fpop)}>
            <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 3h12L9.8 8.4V12l-3.6 1.6V8.4L2 3z" style={{ fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinejoin: 'round' }}></path></svg>
            Filter
            <span className="cntb num" hidden={!filterCount}>{filterCount}</span>
          </button>
          <div className="fpop" hidden={!fpop}>
            <div className="fgrp"><div className="fgt">Category</div><div>
              {cats.filter(c => c.count > 0).map(c => (
                <label className="fchk" key={c.id}>
                  <input type="checkbox" checked={filter.cats.includes(c.name)} onChange={() => setFilter({ ...filter, cats: flip(filter.cats, c.name) })} />
                  <span>{c.name}</span><span className="cnum num">{live.filter(d => d.category === c.name).length}</span>
                </label>
              ))}
            </div></div>
            <div className="fgrp"><div className="fgt">Availability</div>
              {([['on', 'Available', availableNow], ['off', 'Unavailable', live.length - availableNow], ...(boss ? [['arch', 'Archived', data.dishes.length - live.length]] : [])] as [string, string, number][]).map(([key, label, n]) => (
                <label className="fchk" key={key}>
                  <input type="checkbox" checked={filter.avs.includes(key)} onChange={() => setFilter({ ...filter, avs: flip(filter.avs, key) })} />
                  <span>{label}</span><span className="cnum num">{n}</span>
                </label>
              ))}
            </div>
            <div className="fgrp"><div className="fgt">Price (RM)</div>
              <div className="prow">
                <input className="fld nospin" type="number" min="0" step="0.50" placeholder="Min" aria-label="Minimum price" value={filter.pmin} onChange={e => setFilter({ ...filter, pmin: e.target.value })} />
                <span className="pto">to</span>
                <input className="fld nospin" type="number" min="0" step="0.50" placeholder="Max" aria-label="Maximum price" value={filter.pmax} onChange={e => setFilter({ ...filter, pmax: e.target.value })} />
              </div>
            </div>
            <button type="button" className="fclear" onClick={() => setFilter({ ...filter, cats: [], avs: [], pmin: '', pmax: '' })}>Clear filters</button>
          </div>
        </div>
        {boss && (
          <button type="button" className="btn btn-ghost" style={{ marginLeft: 'auto', padding: '10px 16px', fontSize: 13 }} onClick={() => setPage('audit')}>
            <Icon d={P.clock} size={13} />View audit trail
          </button>
        )}
      </div>

      {/* the menu grid (a new key when the filters change replays the entrance, like the mock) */}
      <div className="mgrid" key={JSON.stringify([filter.cats, filter.avs])} hidden={page !== 'main'}>
        {!data.dishes.length ? (
          <div className="empty">
            <div className="t">No dishes yet</div>
            {boss ? <>
              <div className="s">{cats.length ? 'Add your first dish' : 'Start with your menu categories, then add your first dish.'}</div>
              <button className="btn btn-dark" style={{ marginTop: 16 }} onClick={() => openModal(cats.length ? 'edit' : 'cats')}>{cats.length ? '+ Add menu item' : 'Manage categories'}</button>
            </> : <div className="s">The business owner or an administrator adds dishes.</div>}
          </div>
        ) : grid.length ? grid : (
          <div className="empty"><div className="t">No dishes found</div><div className="s">Try a different search or filter.</div></div>
        )}
      </div>

      {/* the audit trail (full view instead of the menu) */}
      {page === 'audit' && (
        <AuditTimeline base="/api/menu" backLabel="Back to menu"
          subtitle="Every menu item, recipe and category change, newest first." back={() => setPage('main')} />
      )}

      {/* modals */}
      <div className={'overlay' + (modal.shown ? ' open' : '')} hidden={!modal.name} onClick={e => { if (e.target === e.currentTarget) modal.leave(); }}>
        {modal.name === 'view' && target && (
          <ViewModal d={target} ings={ings} boss={boss} close={modal.close} edit={() => openModal('edit', target)}
            archive={() => (target.archived ? setArchived(target) : openModal('arch', target))} del={() => openModal('del', target)} />
        )}
        {modal.name === 'edit' && <DishModal data={data} ings={ings} editing={editing} close={modal.close} guard={modal.guard} toast={toast} saved={msg => saved(msg, 800)} reload={load} />}
        {modal.name === 'cats' && <MenuCategories data={data} close={modal.close} reload={load} toast={toast} />}
        {modal.name === 'arch' && target && (
          <div className="modal" role="dialog" aria-modal="true" aria-labelledby="mArchT" style={{ width: 'min(400px,100%)' }}>
            <div className="mh">
              <h2 id="mArchT">Archive <span>{target.name}</span>?</h2>
              <CloseButton close={modal.close} />
            </div>
            <div className="mb">
              <p className="dlgp" style={{ margin: '2px 0 0' }}>It leaves the menu and can’t be ordered. Past orders keep it · find it under the Archived filter and restore it any time.</p>
              <div className="mfoot">
                <button className="btn btn-ghost" style={{ padding: '11px 20px', fontSize: 13 }} onClick={modal.close}>Cancel</button>
                <button className="btn btn-dark" onClick={() => setArchived(target)}>Archive</button>
              </div>
            </div>
          </div>
        )}
        {modal.name === 'del' && target && (
          <div className="modal" role="dialog" aria-modal="true" aria-labelledby="mDelT" style={{ width: 'min(400px,100%)' }}>
            <div className="mh">
              <h2 id="mDelT">Delete <span>{target.name}</span>?</h2>
              <CloseButton close={modal.close} />
            </div>
            <div className="mb">
              <p className="dlgp" style={{ margin: '2px 0 0' }}>It was never ordered, so the dish and its recipe will be deleted. The deletion stays in the audit trail.</p>
              <div className="mfoot">
                <button className="btn btn-ghost" style={{ padding: '11px 20px', fontSize: 13 }} onClick={modal.close}>Cancel</button>
                <button className="btn btn-red-solid" onClick={() => remove(target)}>Delete</button>
              </div>
            </div>
          </div>
        )}
      </div>

      {toastEl}
    </>
  );
}

// ---------- view a dish ----------

function ViewModal({ d, ings, boss, close, edit, archive, del }:
  { d: Dish; ings: Ings; boss: boolean; close: () => void; edit: () => void; archive: () => void; del: () => void }) {
  const cost = dishCost(d.recipe, ings);
  const margin = marginOf(d.price, cost);
  const short = d.recipe.filter(l => isLacking(l, ings[l.ingredientId])).map(l => ings[l.ingredientId]?.name ?? 'a removed ingredient');
  return (
    <div className="modal" id="mView" role="dialog" aria-modal="true" aria-labelledby="vName">
      <div className="mh">
        <div><h2 id="vName">{d.name}</h2><div className="ms">{d.category}</div></div>
        <span id="vPill"><Pill d={d} ings={ings} /></span>
        <CloseButton close={close} />
      </div>
      <div className="mb">
        <div className="statrow">
          <div><span>Price</span><b className="num">{rm(d.price)}</b></div>
          <div><span>Cost</span><b className="num">{rm(cost)}</b></div>
          <div><span>Margin</span><b className={'num ' + marginClass(margin)}>{Math.round(margin)}%</b></div>
        </div>
        {!d.archived && !d.recipe.length && <p className="micro" style={{ color: 'var(--red)' }}>Unavailable · no recipe yet. Add its ingredients to put it on sale.</p>}
        {!d.archived && short.length > 0 && <p className="micro" style={{ color: 'var(--red)' }}>Unavailable · not enough {short.join(', ')} for one serving.</p>}
        <table className="rtab" aria-label="Ingredient breakdown">
          <thead><tr><th>Ingredient</th><th>Per serving</th><th>On hand</th><th style={{ textAlign: 'right' }}>Cost</th></tr></thead>
          <tbody>
            {d.recipe.map(l => {
              const ing = ings[l.ingredientId];
              return (
                <tr key={l.ingredientId}>
                  <td>{ing?.name ?? 'Missing ingredient'}{isLacking(l, ing) && <span className="outlbl">Not enough</span>}</td>
                  <td className="num">{fmtQty(Number(l.qty))} {l.unit}</td>
                  <td className="num">{ing ? <>{fmtQty(ing.onHand)} {ing.unit}{ing.onHand - ing.stock > 1e-9 && <span style={{ color: 'var(--ink3)' }}> · {fmtQty(ing.onHand - ing.stock)} expired</span>}</> : '·'}</td>
                  <td className="num" style={{ textAlign: 'right', fontWeight: 600 }}>{rm(ing ? ing.cost * needed(l, ing) : 0)}</td>
                </tr>
              );
            })}
            <tr className="tr"><td>Ingredient cost</td><td></td><td></td><td className="num" style={{ textAlign: 'right' }}>{rm(cost)}</td></tr>
          </tbody>
        </table>
        {boss ? (
          <div className="mfoot vfoot">
            {!d.ordered ? <button type="button" className="btn btn-red-solid" onClick={del}>Delete</button> : <span className="micro">On past orders · archive it instead of deleting</span>}
            <div style={{ display: 'flex', gap: 10 }}>
              <button type="button" className="btn btn-ghost" style={{ padding: '12px 22px', fontSize: 15 }} onClick={archive}>{d.archived ? 'Restore' : 'Archive'}</button>
              {!d.archived && <button type="button" className="btn btn-dark" onClick={edit}>Edit</button>}
            </div>
          </div>
        ) : <div className="mfoot"><button type="button" className="btn btn-ghost" onClick={close}>Close</button></div>}
      </div>
    </div>
  );
}

// ---------- menu categories (from the page, or over the menu item popup) ----------

function MenuCategories({ data, close, reload, toast }: { data: Data; close: () => void; reload: () => Promise<void>; toast: Toast }) {
  const cats = data.categories;
  return (
    <ListModal base="/api/menu" path="/categories" noun="category" list={cats} close={close} reload={reload} toast={toast}
      items={data.dishes.map(d => ({ id: d.id, name: d.name, listId: cats.find(c => c.name === d.category)?.id ?? '' }))}
      plural={n => (n === 1 ? 'dish' : 'dishes')} title="Dishes in"
      note="Use the dropdown to move a dish to another category. A category no dish uses can then be deleted." />
  );
}

// ---------- a new ingredient, added without leaving the menu item popup ----------

// The Ingredients page's Add ingredient form, over the menu item popup (which keeps what was typed). Its categories,
// storage locations and suppliers come from the ingredients API, read again whenever this tab gets the focus back,
// so a supplier added in another tab shows up.
function NewIngredient({ name, close, guard, toast, added }:
  { name: string; close: () => void; guard: Guard; toast: Toast; added: (msg: string, a: AddedIngredient) => void }) {
  const [data, setData] = useState<IngredientsData | null>(null);
  async function load() {
    const r = await call('/api/ingredients', 'GET', '');
    if (r.ok) setData(r.data);
    return r.ok;
  }
  useEffect(() => {
    load().then(ok => { if (!ok) { toast('Something went wrong. Try again.', 'err'); close(); } });
    const again = () => { load(); };
    window.addEventListener('focus', again);
    return () => window.removeEventListener('focus', again);
  }, []);
  if (!data) return null;
  return <IngredientModal data={data} editing={null} name={name} keepPage close={close} guard={guard} toast={toast}
    reload={async () => { await load(); }} saved={(msg, a) => { if (a) added(msg, a); }} />;
}

// ---------- add / edit a dish ----------

type Row = { ingredientId: string; query: string; qty: string; unit: string };
const blankRow = (): Row => ({ ingredientId: '', query: '', qty: '', unit: '' });
// a recipe as text, for telling whether it changed (cleaned; empty lines do not count)
const recipeText = (rows: Row[]) => JSON.stringify(cleanRecipe(rows)
  .filter(r => r.ingredientId || cleanText(r.query) || r.qty).map(r => [r.ingredientId, cleanText(r.query), r.qty, r.unit]));

function DishModal({ data, ings, editing, close, guard, toast, saved, reload }:
  { data: Data; ings: Ings; editing: Dish | null; close: () => void; guard: Guard; toast: Toast; saved: (msg: string) => void; reload: () => Promise<void> }) {
  const d = editing;
  const sub = useModal<'cats' | 'ing'>();                          // a popup over this one: menu categories or a new ingredient
  const [newFor, setNewFor] = useState({ row: -1, name: '' });      // the recipe line a new ingredient goes into (-1: a new line)
  // how the form opened (a new menu item starts with nothing chosen: an empty Category box): leaving asks first once
  // anything differs from it
  const [start] = useState<Form>(() => ({
    eName: d?.name ?? '',
    eCat: d ? d.category : '',
    ePrice: d ? d.price.toFixed(2) : '',
  }));
  const [startRows] = useState<Row[]>(() => (d
    ? d.recipe.map(l => ({ ingredientId: l.ingredientId, query: ings[l.ingredientId]?.name ?? '', qty: String(l.qty), unit: l.unit }))
    : [blankRow()]));
  const [f, setF] = useState<Form>(start);
  const [rows, setRows] = useState<Row[]>(startRows);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [serverErrors, setServerErrors] = useState<Form>({});
  const [listFor, setListFor] = useState<number | null>(null); // which recipe row shows its ingredient list
  const [state, setState] = useState<'' | 'saving' | 'saved'>('');

  // check the dish against the rest of the menu (the same check runs again on the server).
  // Once a save has started the name is no longer checked: the list may already hold the dish just saved.
  const ctx = {
    names: state ? [] : data.dishes.filter(x => x.id !== d?.id).map(x => x.name.toLowerCase()),
    categories: data.categories.map(c => c.name),
    ingredients: data.ingredients.filter(i => !i.deleted && !i.archived),
  };
  const errors: Form = { ...checkDish(f, rows, ctx), ...serverErrors };
  const err = (id: string) => (!state && touched[id] ? errors[id] : '');

  // update a field / a recipe row (and forget any server error on it)
  function set(id: string, value: string) {
    setF(p => ({ ...p, [id]: value }));
    setServerErrors(({ [id]: _, ...rest }) => rest);
  }
  function setRow(i: number, change: Partial<Row>) {
    setRows(rs => rs.map((r, k) => (k === i ? { ...r, ...change } : r)));
    setServerErrors(({ eRecipe: _, ...rest }) => rest);
  }

  // pick an ingredient from a row's list, then jump to its quantity (the unit stays empty until the user picks one)
  function pick(i: number, ing: MenuIngredient) {
    setRow(i, { ingredientId: ing.id, query: ing.name, unit: '' });
    setListFor(null);
    setTimeout(() => document.querySelectorAll<HTMLInputElement>('.rbrow .qty')[i]?.focus(), 0);
  }

  // Cancel / Discard changes, ×, Escape and a click outside: ask first when something was changed and not saved
  const dirty = !state && (changed(cleanDish(start), cleanDish(f)) || recipeText(startRows) !== recipeText(rows));
  const { leave, asking } = useLeave(dirty, close, guard);

  // a new ingredient for a recipe line (or, with null, for the first empty line or a new one), named as typed there
  function newIngredient(row: number | null) {
    const i = row ?? rows.findIndex(r => !r.ingredientId);
    const typed = i >= 0 && !rows[i].ingredientId ? rows[i].query.trim() : '';
    const taken = data.ingredients.some(x => x.name.toLowerCase() === typed.toLowerCase());
    setNewFor({ row: i, name: taken ? '' : typed });
    setListFor(null);
    (document.activeElement as HTMLElement | null)?.blur();
    sub.open('ing');
  }
  // the new ingredient is in the register: read the menu again (its cost and unit), then put it in the recipe line
  async function ingredientAdded(msg: string, a: AddedIngredient) {
    await reload();
    setTimeout(() => {
      sub.close();
      toast(msg);
      const line = { ingredientId: a.id, query: a.name, unit: '' };
      const at = newFor.row >= 0 && newFor.row < rows.length ? newFor.row : rows.length;
      setRows(rs => (at < rs.length ? rs.map((r, k) => (k === at ? { ...r, ...line } : r)) : [...rs, { ...blankRow(), ...line }]));
      setServerErrors(({ eRecipe: _, ...rest }) => rest);
      setTimeout(() => document.querySelectorAll<HTMLInputElement>('.rbrow .qty')[at]?.focus(), 0);
    }, 700);
  }

  // "+ Add ingredient": only when every line so far is filled in. If not, the error shows under the recipe; it is kept
  // with the server errors, so it goes as soon as a line changes or is removed
  function addRow() {
    if (rows.some(r => !(r.ingredientId && Number(r.qty) > 0))) {
      setTouched(t => ({ ...t, eRecipe: true }));
      return setServerErrors(s => ({ ...s, eRecipe: 'Fill in the current recipe line first' }));
    }
    setRows([...rows, blankRow()]);
  }

  // save: clean and check everything, then add or update through the API
  async function save() {
    setTouched({ eName: true, eCat: true, ePrice: true, eRecipe: true });
    const clean = cleanDish(f), lines = cleanRecipe(rows);
    setF(clean);
    setRows(lines);
    const local = checkDish(clean, lines, ctx);
    if (hasErrors(local)) return document.getElementById(Object.keys(local)[0])?.focus();
    setState('saving');
    const body = { ...clean, recipe: completeLines(lines).map(({ ingredientId, qty, unit }) => ({ ingredientId, qty, unit })) };
    const r = d ? await send('PUT', '/' + d.id, body) : await send('POST', '', body);
    if (!r.ok) {
      setState('');
      setServerErrors(r.data.errors ?? { eName: r.data.error || 'Something went wrong. Try again.' });
      return;
    }
    setState('saved');
    saved(r.data.message);
  }

  // the live cost and margin under the recipe (a line counts once its unit is chosen)
  const total = dishCost(rows.filter(r => r.unit), ings);
  const price = plainNumber(f.ePrice) ? Number(f.ePrice) : NaN;   // the box takes any text; only a number shows a margin
  const margin = marginOf(price, total);
  const showMargin = price > 0 && completeLines(rows).length > 0;

  return (<>
    <div className="modal" id="mEdit" role="dialog" aria-modal="true" aria-labelledby="mEditT">
      <div className="mh">
        <div><h2 id="mEditT">{d ? 'Edit menu item' : 'Add menu item'}</h2><div className="ms">Cost and margin update as you build the recipe.</div></div>
        <CloseButton close={leave} />
      </div>
      <div className="mb">
        <Field id="eName" label="Name" error={err('eName')}>
          <input className="fld" id="eName" type="text" placeholder="e.g. Kaya butter croissant" value={f.eName}
            onChange={e => set('eName', typed(e.target))} onBlur={() => { set('eName', cleanDish(f).eName); setTouched(t => ({ ...t, eName: true })); }} />
        </Field>
        <div className="frow">
          <Field id="eCat" label="Category" error={err('eCat')} after={!data.categories.length && <>
            {!err('eCat') && <p className="micro">Add a category first</p>}
            <p className="micro"><a href="#" style={LINK} onClick={e => { e.preventDefault(); sub.open('cats'); }}>Manage categories</a></p>
          </>}>
            <Combo id="eCat" value={f.eCat} set={v => set('eCat', v)} touch={() => setTouched(t => ({ ...t, eCat: true }))}
              options={data.categories.map(c => ({ label: c.name }))} placeholder="Search a category…" label="Category" none="No category found"
              empty={<span style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>No categories yet
                <a href="#" style={LINK} onMouseDown={e => e.preventDefault()} onClick={e => { e.preventDefault(); sub.open('cats'); }}>Manage categories</a></span>} />
          </Field>
          <Field id="ePrice" label="Selling price (RM)" error={err('ePrice')}>
            <input className="fld" id="ePrice" type="text" inputMode="decimal" autoComplete="off" placeholder="0.00" value={f.ePrice}
              onChange={e => set('ePrice', typed(e.target, true))} onBlur={() => { set('ePrice', cleanDish(f).ePrice); setTouched(t => ({ ...t, ePrice: true })); }} />
          </Field>
        </div>
        <Field label="Recipe · without one the item stays Unavailable" error={err('eRecipe')}>
          <div>
            {rows.map((r, i) => {
              const ing = r.ingredientId ? ings[r.ingredientId] : undefined;
              const units = ing ? recipeUnits(ing.unit) : [];
              const q = r.query.trim().toLowerCase();
              const hits = data.ingredients.filter(x => !x.deleted && !x.archived && x.name.toLowerCase().includes(q));
              const offerName = q && !data.ingredients.some(x => x.name.toLowerCase() === q) ? r.query.trim() : '';
              return (
                <div className="rbrow" key={i}>
                  <div className="combo">
                    <input className="fld ingq" type="text" placeholder="Search ingredient…" autoComplete="off" aria-label="Ingredient" value={r.query}
                      onFocus={() => setListFor(i)} onBlur={() => setTimeout(() => setListFor(c => (c === i ? null : c)), 120)}
                      onChange={e => { setRow(i, { query: typed(e.target), ingredientId: '', unit: '' }); setListFor(i); }}
                      onKeyDown={e => { if (e.key === 'Escape' && listFor === i) { e.stopPropagation(); setListFor(null); } }} />
                    <div className="clist" hidden={listFor !== i}>
                      {hits.length
                        ? hits.map(x => <button key={x.id} type="button" onMouseDown={e => { e.preventDefault(); pick(i, x); }}>{x.name}</button>)
                        : <div className="none">No ingredient found</div>}
                      <button type="button" className="newing" onMouseDown={e => { e.preventDefault(); newIngredient(i); }}>
                        {offerName ? <>+ Add “{offerName}” as a new ingredient</> : '+ New ingredient'}
                      </button>
                    </div>
                  </div>
                  <input className="fld qty" type="text" inputMode="decimal" autoComplete="off" placeholder="Qty" aria-label="Quantity per serving" value={r.qty}
                    onChange={e => setRow(i, { qty: typed(e.target, true) })} />
                  {/* the unit: a search box of the units that convert to the ingredient's own unit (kg stock: mg, g, kg,
                      oz, lb; a packaging unit: only itself), empty until the user picks; switched off until an ingredient is */}
                  <Combo id={'eUnit' + i} className="uc" value={r.unit} options={units.map(u => ({ label: u }))} label="Unit"
                    placeholder="Search a unit…" none="No unit found" empty="No unit found" disabled={!ing}
                    set={v => setRow(i, { unit: v })}
                    touch={v => { if (v && !units.includes(v)) setTouched(t => ({ ...t, eRecipe: true })); }} />
                  {ing && r.unit
                    ? <span className="rc num">{rm(Number(r.qty) > 0 ? ing.cost * needed(r, ing) : 0)}</span>
                    : <span className="rc num" style={{ color: 'var(--ink3)' }}>—</span>}
                  <button type="button" className="rm" aria-label="Remove ingredient"
                    onClick={() => { setRows(rs => rs.filter((_, k) => k !== i)); setServerErrors(({ eRecipe: _, ...rest }) => rest); }}>
                    <Icon d={P.x} size={13} w={1.5} />
                  </button>
                </div>
              );
            })}
          </div>
          <button type="button" className="addrow" onClick={addRow}>+ Add ingredient</button>
          <p className="micro">{ctx.ingredients.length ? 'Missing an ingredient · ' : 'No ingredients in the inventory yet · '}
            <a href="#" style={{ color: 'var(--ink)', fontWeight: 600 }} onClick={e => { e.preventDefault(); newIngredient(null); }}>
              {ctx.ingredients.length ? 'Add a new ingredient' : 'Add the first one'}
            </a>
          </p>
        </Field>
        <div className="livesum">
          <div className="lr"><span>Total ingredient cost</span><b className="num">{rm(total)}</b></div>
          <div className="lr"><span>Margin at this price</span>
            <b className={'num' + (showMargin ? ' ' + marginClass(margin) : '')}>
              {showMargin ? Math.round(margin) + '%' + (margin < 0 ? ' (selling below cost)' : '') : '—'}
            </b>
          </div>
        </div>
        <div className="mfoot">
          <button type="button" className="btn btn-red-solid" onClick={leave}>{d ? 'Discard changes' : 'Cancel'}</button>
          <button type="button" className={'btn btn-dark' + (state === 'saved' ? ' ok' : '')} disabled={!!state} onClick={save}>
            {state === 'saving' ? <><span className="spinner" aria-hidden="true" />Saving…</>
              : state === 'saved' ? <><Icon d={P.tick} size={14} w={2} />Saved</>
              : d ? 'Save changes' : 'Save menu item'}
          </button>
        </div>
      </div>
    </div>
    {sub.name && (
      <Layer shown={sub.shown} close={sub.leave}>
        {sub.name === 'cats'
          ? <MenuCategories data={data} close={sub.close} reload={reload} toast={toast} />
          : <NewIngredient name={newFor.name} close={sub.close} guard={sub.guard} toast={toast} added={ingredientAdded} />}
      </Layer>
    )}
    {asking}
  </>);
}
