// Menu: dish cards with live availability, recipes, categories, archive and audit trail.
// Markup, CSS and copy follow design/menu.html; everything is read from and saved to the API.
import { useEffect, useState } from 'react';
import type { CSSProperties } from 'react';
import { api, User } from './api';
import { call, rm, useModal, useToast, Field, CloseButton, Icon, P, stroke, CategoriesModal, AuditModal, Toast, Category } from './ui';
import { Form, hasErrors } from '../../shared/validate';
import { fmtQty } from '../../shared/ingredients';
import {
  RecipeLine, MenuIngredient, availability, dishCost, marginOf, needed, isLacking,
  recipeUnits, defaultRecipeUnit, completeLines, checkDish,
} from '../../shared/menu';

// ids follow the data dictionary: M0001 (menu item), I0001 (ingredient); a category is its name
type Dish = { id: string; name: string; price: number; available: boolean; archived: boolean; categoryId: string; category: string; recipe: RecipeLine[] };
type Data = { dishes: Dish[]; categories: Category[]; ingredients: MenuIngredient[] };
type Ings = Record<string, MenuIngredient>;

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

// the photo placeholder on each card
const Photo = () => (
  <div className="ph" aria-hidden="true">
    <svg width="19" height="19" viewBox="0 0 16 16">
      <rect x="1.8" y="2.6" width="12.4" height="10.8" rx="2.4" style={{ fill: 'none', stroke: 'currentColor', strokeWidth: 1.2 }}></rect>
      <circle cx="5.9" cy="6.2" r="1.15" style={{ fill: 'currentColor' }}></circle>
      <path d="M2.4 11.6l3-3 2.3 2.3 2.2-2.2 3.7 3.7" style={{ fill: 'none', stroke: 'currentColor', strokeWidth: 1.2, strokeLinejoin: 'round' }}></path>
    </svg>
  </div>
);

export default function Menu({ me }: { me: User }) {
  const [data, setData] = useState<Data | null>(null);
  const [filter, setFilter] = useState({ q: '', cats: [] as string[], avs: [] as string[], pmin: '', pmax: '' });
  const [extraCats, setExtraCats] = useState<string[]>([]); // categories added in Manage categories that no dish uses yet
  const [fpop, setFpop] = useState(false);
  const modal = useModal<'view' | 'edit' | 'cats' | 'del' | 'audit'>();
  const [targetId, setTargetId] = useState<string | null>(null); // the dish the open modal is about
  const [editing, setEditing] = useState<Dish | null>(null);     // null = adding a new dish
  const { toast, el: toastEl } = useToast(3000);

  // load the signed-in user and the menu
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

  // Escape closes the filter popover first, then the open modal; clicking outside closes the popover
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (fpop) setFpop(false);
      else if (modal.name) modal.close();
    };
    const onClick = (e: MouseEvent) => { if (fpop && !(e.target as HTMLElement).closest('.fwrap')) setFpop(false); };
    document.addEventListener('keydown', onKey);
    document.addEventListener('click', onClick);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('click', onClick); };
  });

  if (!data) return null;
  // the categories to show: the system's list, the ones in use, and the ones added on this page
  const cats: Category[] = [...data.categories, ...extraCats.filter(n => !data.categories.some(c => c.name === n)).map(n => ({ id: n, name: n, count: 0 }))];
  const usedCats = cats.filter(c => c.count > 0).length;
  const ings: Ings = Object.fromEntries(data.ingredients.map(i => [i.id, i]));
  const target = data.dishes.find(d => d.id === targetId) ?? null;

  // ---------- actions ----------

  // open a modal about a dish
  function openModal(name: 'view' | 'edit' | 'cats' | 'del' | 'audit', d: Dish | null = null) {
    if (d) setTargetId(d.id);
    if (name === 'edit') setEditing(d);
    modal.open(name);
  }

  // a modal saved something: reload the menu, then close the modal and confirm with a toast
  async function saved(msg: string, delay = 0) {
    await load();
    setTimeout(() => { modal.close(); toast(msg); }, delay);
  }

  // the toggle on a card: switch a dish on or off by hand (the card updates straight away)
  async function toggle(d: Dish) {
    const on = !d.available;
    setData(p => p && { ...p, dishes: p.dishes.map(x => (x.id === d.id ? { ...x, available: on } : x)) });
    const r = await send('POST', `/${d.id}/available`, { available: on });
    if (!r.ok) { await load(); return toast(r.data.error || 'Something went wrong. Try again.', 'err'); }
    toast(on ? `“${d.name}” back on the menu` : `“${d.name}” marked unavailable`);
  }

  // archive or restore from the dish view
  async function setArchived(d: Dish) {
    const r = await send('POST', `/${d.id}/${d.archived ? 'restore' : 'archive'}`);
    if (!r.ok) return toast(r.data.error || 'Something went wrong. Try again.', 'err');
    saved(d.archived ? `“${d.name}” restored to the menu` : `“${d.name}” archived · find it under the Archived filter`);
  }

  // delete after the confirmation
  async function remove(d: Dish) {
    const r = await send('DELETE', '/' + d.id);
    if (!r.ok) return toast(r.data.error || 'Something went wrong. Try again.', 'err');
    saved(`“${d.name}” removed from the menu`);
  }

  // ---------- what the page shows ----------

  // tiles: dishes on the menu (not archived), how many can be served, average margin
  const live = data.dishes.filter(d => !d.archived);
  const stateOf = (d: Dish) => availability(d, ings).state;
  const availableNow = live.filter(d => stateOf(d) === 'on').length;
  const avgMargin = live.length ? Math.round(live.reduce((s, d) => s + marginOf(d.price, dishCost(d.recipe, ings)), 0) / live.length) : 0;

  // the dishes that pass the search, category, status and price filters
  const pmin = filterNumber(filter.pmin), pmax = filterNumber(filter.pmax);
  const list = data.dishes.filter(d => {
    if (filter.cats.length && !filter.cats.includes(d.categoryId)) return false;
    if (filter.avs.length ? !filter.avs.includes(stateOf(d)) : d.archived) return false;
    if (filter.q.trim() && !`${d.name} ${d.category}`.toLowerCase().includes(filter.q.trim().toLowerCase())) return false;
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
    const items = list.filter(d => d.categoryId === c.id);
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
        <Photo />
        <div className="nm">{d.name}</div>
        <div className="cat">{d.category}</div>
        <div className="price num">{rm(d.price)}</div>
        <Pill d={d} ings={ings} />
        {!d.archived && (
          <button type="button" className="avtog" role="switch" aria-checked={d.available} aria-label={`${d.name} available`}
            onClick={e => { e.stopPropagation(); toggle(d); }}><i></i></button>
        )}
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
          <p className="sub">Every dish knows its recipe, its cost, and whether the kitchen can make it right now.</p>
        </div>
        <div className="cta">
          <button className="btn btn-ghost" onClick={() => openModal('cats')}>Manage categories</button>
          <button className="btn btn-dark" onClick={() => openModal('edit')}>+ Add menu item</button>
        </div>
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
          <div className="l">Unavailable</div><div className="v red num">{live.length - availableNow}</div><div className="s">missing ingredients</div>
        </div>
        <div className="tile glassP" style={{ '--d': '.22s' } as CSSProperties}>
          <div className="l">Average margin</div><div className="v num">{avgMargin}%</div><div className="s">selling price vs ingredient cost</div>
        </div>
      </div>

      {/* search, filter, audit trail */}
      <div className="gridhead" style={{ '--d': '.28s' } as CSSProperties}>
        <div className="search-tbl">
          <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true"><path d={P.search} style={stroke(1.5)} /></svg>
          <input type="text" placeholder="Search menu…" aria-label="Search menu" value={filter.q} onChange={e => setFilter({ ...filter, q: e.target.value })} />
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
                  <input type="checkbox" checked={filter.cats.includes(c.id)} onChange={() => setFilter({ ...filter, cats: flip(filter.cats, c.id) })} />
                  <span>{c.name}</span><span className="cnum num">{live.filter(d => d.categoryId === c.id).length}</span>
                </label>
              ))}
            </div></div>
            <div className="fgrp"><div className="fgt">Status</div>
              {([['on', 'Available', availableNow], ['off', 'Unavailable', live.length - availableNow], ['arch', 'Archived', data.dishes.length - live.length]] as const).map(([key, label, n]) => (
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
        <button type="button" className="btn btn-ghost" style={{ marginLeft: 'auto', padding: '10px 16px', fontSize: 13 }} onClick={() => openModal('audit')}>
          <Icon d={P.clock} size={13} />View audit trail
        </button>
      </div>

      {/* the menu grid (a new key when the filters change replays the entrance, like the mock) */}
      <div className="mgrid" key={JSON.stringify([filter.cats, filter.avs])}>
        {!data.dishes.length ? (
          <div className="empty">
            <div className="t">No dishes yet</div>
            <div className="s">Add your first dish</div>
            <button className="btn btn-dark" style={{ marginTop: 16 }} onClick={() => openModal('edit')}>+ Add menu item</button>
          </div>
        ) : grid.length ? grid : (
          <div className="empty"><div className="t">No dishes match</div><div className="s">Try a different search or filter.</div></div>
        )}
      </div>

      {/* modals */}
      <div className={'overlay' + (modal.shown ? ' open' : '')} hidden={!modal.name} onClick={e => { if (e.target === e.currentTarget) modal.close(); }}>
        {modal.name === 'view' && target && (
          <ViewModal d={target} ings={ings} close={modal.close} edit={() => openModal('edit', target)}
            archive={() => setArchived(target)} del={() => openModal('del', target)} />
        )}
        {modal.name === 'edit' && <DishModal data={{ ...data, categories: cats }} ings={ings} editing={editing} close={modal.close} toast={toast} saved={msg => saved(msg, 800)} />}
        {modal.name === 'cats' && (
          <CategoriesModal base="/api/menu" categories={cats} items={data.dishes} extra={extraCats} setExtra={setExtraCats} close={modal.close} reload={load} toast={toast}
            plural={n => (n === 1 ? 'dish' : 'dishes')} title="Dishes in"
            note="Use the dropdown to move a dish to another category. An empty category can then be deleted." />
        )}
        {modal.name === 'audit' && <AuditModal base="/api/menu" subtitle="Who added, edited or deleted menu items." close={modal.close} />}
        {modal.name === 'del' && target && (
          <div className="modal" role="dialog" aria-modal="true" aria-labelledby="mDelT" style={{ width: 'min(400px,100%)' }}>
            <div className="mh">
              <h2 id="mDelT">Delete <span>{target.name}</span>?</h2>
              <CloseButton close={modal.close} />
            </div>
            <div className="mb">
              <p className="dlgp" style={{ margin: '2px 0 0' }}>The dish and its recipe will be deleted. A dish that is on past orders can’t be deleted · archive it instead. The deletion stays in the audit trail.</p>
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

function ViewModal({ d, ings, close, edit, archive, del }:
  { d: Dish; ings: Ings; close: () => void; edit: () => void; archive: () => void; del: () => void }) {
  const cost = dishCost(d.recipe, ings);
  const margin = marginOf(d.price, cost);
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
        <table className="rtab" aria-label="Recipe">
          <thead><tr><th>Ingredient</th><th>Amount</th><th style={{ textAlign: 'right' }}>Cost</th></tr></thead>
          <tbody>
            {d.recipe.map(l => {
              const ing = ings[l.ingredientId];
              return (
                <tr key={l.ingredientId}>
                  <td>{ing?.name ?? 'Missing ingredient'}{isLacking(l, ing) && <span className="outlbl">Out</span>}</td>
                  <td className="num">{fmtQty(Number(l.qty))} {l.unit}</td>
                  <td className="num" style={{ textAlign: 'right', fontWeight: 600 }}>{rm(ing ? ing.cost * needed(l, ing) : 0)}</td>
                </tr>
              );
            })}
            <tr className="tr"><td>Ingredient cost</td><td></td><td className="num" style={{ textAlign: 'right' }}>{rm(cost)}</td></tr>
          </tbody>
        </table>
        <div className="mfoot vfoot">
          <button type="button" className="btn btn-red-solid" onClick={del}>Delete</button>
          <div style={{ display: 'flex', gap: 10 }}>
            <button type="button" className="btn btn-ghost" style={{ padding: '12px 22px', fontSize: 15 }} onClick={archive}>{d.archived ? 'Restore' : 'Archive'}</button>
            <button type="button" className="btn btn-dark" onClick={edit}>Edit</button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ---------- add / edit a dish ----------

type Row = { ingredientId: string; query: string; qty: string; unit: string };
const blankRow = (): Row => ({ ingredientId: '', query: '', qty: '', unit: '' });

function DishModal({ data, ings, editing, close, toast, saved }:
  { data: Data; ings: Ings; editing: Dish | null; close: () => void; toast: Toast; saved: (msg: string) => void }) {
  const d = editing;
  const [f, setF] = useState<Form>({
    eName: d?.name ?? '',
    eCat: d ? d.category : data.categories[0]?.name ?? '__new',
    eCatNew: '',
    ePrice: d ? d.price.toFixed(2) : '',
  });
  const [rows, setRows] = useState<Row[]>(d
    ? d.recipe.map(l => ({ ingredientId: l.ingredientId, query: ings[l.ingredientId]?.name ?? '', qty: String(l.qty), unit: l.unit }))
    : [blankRow()]);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [serverErrors, setServerErrors] = useState<Form>({});
  const [listFor, setListFor] = useState<number | null>(null); // which recipe row shows its ingredient list
  const [state, setState] = useState<'' | 'saving' | 'saved'>('');

  // check the dish against the rest of the menu (the same check runs again on the server)
  const ctx = {
    names: data.dishes.filter(x => x.id !== d?.id).map(x => x.name.toLowerCase()),
    categories: data.categories.map(c => c.name),
    ingredients: data.ingredients.filter(i => !i.deleted),
  };
  const errors: Form = { ...checkDish(f, rows, ctx), ...serverErrors };
  const err = (id: string) => (touched[id] ? errors[id] : '');

  // update a field / a recipe row (and forget any server error on it)
  function set(id: string, value: string) {
    setF(p => ({ ...p, [id]: value }));
    setServerErrors(({ [id === 'eCatNew' ? 'eCat' : id]: _, ...rest }) => rest);
  }
  function setRow(i: number, change: Partial<Row>) {
    setRows(rs => rs.map((r, k) => (k === i ? { ...r, ...change } : r)));
    setServerErrors(({ eRecipe: _, ...rest }) => rest);
  }

  // pick an ingredient from a row's list, then jump to its quantity
  function pick(i: number, ing: MenuIngredient) {
    setRow(i, { ingredientId: ing.id, query: ing.name, unit: defaultRecipeUnit(ing.unit) });
    setListFor(null);
    setTimeout(() => document.querySelectorAll<HTMLInputElement>('.rbrow .qty')[i]?.focus(), 0);
  }

  // "+ Add ingredient": only when every line so far is filled in
  function addRow() {
    if (rows.some(r => !(r.ingredientId && Number(r.qty) > 0))) return toast('Fill in the current recipe line first', 'err');
    setRows([...rows, blankRow()]);
  }

  // save: check everything, then add or update through the API
  async function save() {
    setTouched({ eName: true, eCat: true, ePrice: true, eRecipe: true });
    if (hasErrors(checkDish(f, rows, ctx))) return;
    setState('saving');
    const body = { ...f, recipe: completeLines(rows).map(({ ingredientId, qty, unit }) => ({ ingredientId, qty, unit })) };
    const r = d ? await send('PUT', '/' + d.id, body) : await send('POST', '', body);
    if (!r.ok) {
      setState('');
      setServerErrors(r.data.errors ?? { eName: r.data.error || 'Something went wrong. Try again.' });
      return;
    }
    setState('saved');
    saved(d ? 'Menu item updated' : 'Menu item added · availability computed from its recipe');
  }

  // the live cost and margin under the recipe
  const total = dishCost(rows, ings);
  const price = parseFloat(f.ePrice);
  const margin = marginOf(price, total);
  const showMargin = price > 0 && completeLines(rows).length > 0;

  return (
    <div className="modal" id="mEdit" role="dialog" aria-modal="true" aria-labelledby="mEditT">
      <div className="mh">
        <div><h2 id="mEditT">{d ? 'Edit menu item' : 'Add menu item'}</h2><div className="ms">Cost and margin update as you build the recipe.</div></div>
        <CloseButton close={close} />
      </div>
      <div className="mb">
        <Field id="eName" label="Name" error={err('eName')}>
          <input className="fld" id="eName" type="text" placeholder="e.g. Kaya butter croissant" value={f.eName}
            onChange={e => set('eName', e.target.value)} onBlur={() => setTouched(t => ({ ...t, eName: true }))} />
        </Field>
        <div className="frow">
          <Field id="eCat" label="Category" error={err('eCat')}>
            <select className="fld" id="eCat" value={f.eCat}
              onChange={e => { set('eCat', e.target.value); if (e.target.value === '__new') setTimeout(() => document.getElementById('eNewCat')?.focus(), 0); }}>
              {data.categories.map(c => <option key={c.id} value={c.name}>{c.name}</option>)}
              <option value="__new">Others…</option>
            </select>
            <div className="oline" hidden={f.eCat !== '__new'}>
              <span>Others:</span><input id="eNewCat" type="text" aria-label="New category name" value={f.eCatNew} onChange={e => set('eCatNew', e.target.value)} />
            </div>
          </Field>
          <Field id="ePrice" label="Selling price (RM)" error={err('ePrice')}>
            <input className="fld nospin" id="ePrice" type="number" min="0" step="0.10" placeholder="0.00" value={f.ePrice}
              onChange={e => set('ePrice', e.target.value)} onBlur={() => setTouched(t => ({ ...t, ePrice: true }))} />
          </Field>
        </div>
        <Field label="Recipe" error={err('eRecipe')}>
          <div>
            {rows.map((r, i) => {
              const ing = r.ingredientId ? ings[r.ingredientId] : undefined;
              const units = ing ? recipeUnits(ing.unit) : [];
              const q = r.query.trim().toLowerCase();
              const hits = data.ingredients.filter(x => !x.deleted && !x.archived && x.name.toLowerCase().includes(q));
              return (
                <div className="rbrow" key={i}>
                  <div className="combo">
                    <input className="fld ingq" type="text" placeholder="Search ingredient…" autoComplete="off" aria-label="Ingredient" value={r.query}
                      onFocus={() => setListFor(i)} onBlur={() => setTimeout(() => setListFor(c => (c === i ? null : c)), 120)}
                      onChange={e => { setRow(i, { query: e.target.value, ingredientId: '', unit: '' }); setListFor(i); }}
                      onKeyDown={e => { if (e.key === 'Escape' && listFor === i) { e.stopPropagation(); setListFor(null); } }} />
                    <div className="clist" hidden={listFor !== i}>
                      {hits.length
                        ? hits.map(x => <button key={x.id} type="button" onMouseDown={e => { e.preventDefault(); pick(i, x); }}>{x.name}</button>)
                        : <div className="none">No ingredient found</div>}
                    </div>
                  </div>
                  <input className="fld qty" type="number" min="0" step="any" placeholder="Qty" aria-label="Quantity per serving" value={r.qty}
                    onChange={e => setRow(i, { qty: e.target.value })} />
                  {ing ? <>
                    {units.length > 1
                      ? <select className="fld us" aria-label="Unit" value={r.unit} onChange={e => setRow(i, { unit: e.target.value })}>{units.map(u => <option key={u} value={u}>{u}</option>)}</select>
                      : <span className="un">{ing.unit}</span>}
                    <span className="rc num">{rm(Number(r.qty) > 0 ? ing.cost * needed(r, ing) : 0)}</span>
                  </> : <>
                    <span className="un" style={{ color: 'var(--ink3)' }}>—</span>
                    <span className="rc num" style={{ color: 'var(--ink3)' }}>—</span>
                  </>}
                  <button type="button" className="rm" aria-label="Remove ingredient" onClick={() => setRows(rs => rs.filter((_, k) => k !== i))}>
                    <Icon d={P.x} size={13} w={1.5} />
                  </button>
                </div>
              );
            })}
          </div>
          <button type="button" className="addrow" onClick={addRow}>+ Add ingredient</button>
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
          <button type="button" className="btn btn-ghost" onClick={close}>Cancel</button>
          <button type="button" className={'btn btn-dark' + (state === 'saved' ? ' ok' : '')} disabled={!!state} onClick={save}>
            {state === 'saving' ? <><span className="spinner" aria-hidden="true" />Saving…</>
              : state === 'saved' ? <><Icon d={P.tick} size={14} w={2} />Saved</>
              : d ? 'Save changes' : 'Save menu item'}
          </button>
        </div>
      </div>
    </div>
  );
}
