// Ingredient checks used by both the browser and the API. The column rules come from the Ingredient,
// Batch and Stock_Movement schemas (schemas.ts); messages are copied from design/ingredients.html.
import { Form, Errors } from './validate';
import { Ingredient, Batch, Stock_Movement, fieldErrors, columnErrors, today } from './schemas';
import { INGREDIENT_CATEGORIES, STORAGE_LOCATIONS } from './codes';
export { plainNumber } from './schemas';

// the units someone can pick, grouped like the mock's unit list
export const unitGroups: [string, string[]][] = [
  ['Weight', ['mg', 'g', 'kg', 'oz', 'lb']],
  ['Volume', ['ml', 'l', 'tsp', 'tbsp', 'cup', 'fl oz', 'gallon']],
  ['Count & packaging', ['pcs', 'dozen', 'pack', 'box', 'bag', 'bottle', 'can', 'tin', 'jar', 'carton', 'tray', 'tub', 'sachet', 'bunch', 'slice', 'loaf', 'roll', 'sheet']],
];
export const units = unitGroups.flatMap(([, list]) => list);

// the reasons for removing stock; they are saved in lower case so reports can group by them
export const removeReasons = ['Expired', 'Spoiled', 'Damaged', 'Over-preparation', 'Spilled', 'Count correction', 'Other'];

// the removal reasons that count as wastage in reports (count corrections and "other" don't)
export const WASTE_REASONS = ['expired', 'spoiled', 'damaged', 'over-preparation', 'spilled'];

// read a field as trimmed text (missing fields count as empty)
const get = (f: Form, key: string) => (f[key] ?? '').trim();

// a quantity rounded to the 3 decimal places the database keeps (DECIMAL(10,3))
export const round3 = (v: number) => Math.round(v * 1000) / 1000;
// a quantity for display: at most 3 decimals, no trailing zeros (4, 11.6, 0.125)
export const fmtQty = (v: number) => String(round3(v));

// today's date as YYYY-MM-DD
export const todayIso = today;

// how many days from today until a YYYY-MM-DD date (0 = today, negative = in the past)
export const daysUntil = (iso: string) =>
  Math.round((new Date(iso + 'T00:00:00').getTime() - new Date(todayIso() + 'T00:00:00').getTime()) / 86400000);

// the categories and storage locations to choose from: the system's list plus any typed under "Others"
export const categoryChoices = (inUse: string[]) => [...new Set([...INGREDIENT_CATEGORIES, ...inUse])].sort();
export const locationChoices = (inUse: string[]) => [...new Set([...STORAGE_LOCATIONS, ...inUse])].sort();

// the expiry date of a batch received today (Batch: a real date, later than the received date)
export function expiryError(v: string) {
  return columnErrors(Batch, { Expiry_Date: v.trim(), Received_Date: today(), Quantity_Received: '1', Quantity_Remaining: 1 }).Expiry_Date ?? '';
}

// a stock quantity typed into a form (Batch.Quantity_Received / Stock_Movement.Quantity)
export function quantityError(v: string, label: string) {
  const e = columnErrors(Stock_Movement, { Quantity: v.trim() }).Quantity ?? '';
  return e === 'Quantity is required' ? `${label} is required` : e;
}

// what the add / edit check needs to know about the rest of the register
export type IngredientContext = {
  editing: boolean;      // editing hides initial quantity and expiry
  names: string[];       // other ingredient names of this shop, lower case
  categories: string[];  // categories to choose from
  supplierIds: string[]; // this shop's suppliers
  locations: string[];   // storage locations to choose from
};

// a value chosen from a list, or typed under "Others…"
const chosen = (f: Form, field: string) => (get(f, field) === '__new' ? get(f, field + 'New') : get(f, field));

// add / edit ingredient
export function checkIngredient(f: Form, ctx: IngredientContext) {
  // the columns this form fills in, checked by the Ingredient schema
  const e: Errors = fieldErrors(Ingredient, {
    Ingredient_Name: get(f, 'aName'), Category: chosen(f, 'aCat'), Unit: get(f, 'aUnit'),
    Minimum_Stock_Level: get(f, 'aMin'), Unit_Price: get(f, 'aCost'), Storage_Location: chosen(f, 'aLoc'), Supplier_ID: get(f, 'aSup'),
  }, {
    Ingredient_Name: 'aName', Category: 'aCat', Unit: 'aUnit', Minimum_Stock_Level: 'aMin', Unit_Price: 'aCost',
    Storage_Location: 'aLoc', Supplier_ID: 'aSup',
  });

  // name: not already in this shop's register (Ingredient_Name is unique per shop)
  if (!e.aName && ctx.names.includes(get(f, 'aName').toLowerCase())) e.aName = 'This ingredient is already in your register';

  // category: one from the list, or a new one under "Others" (a new one must not already exist)
  if (get(f, 'aCat') === '__new') {
    if (!get(f, 'aCatNew')) e.aCat = 'Give the new category a name';
    else if (!e.aCat && ctx.categories.some(c => c.toLowerCase() === get(f, 'aCatNew').toLowerCase())) e.aCat = 'That category already exists';
  } else if (!ctx.categories.includes(get(f, 'aCat'))) e.aCat = 'Choose a category';

  // unit: one from the list
  if (!units.includes(get(f, 'aUnit'))) e.aUnit = 'Choose a unit from the list';

  // initial quantity and the first batch's expiry (only when adding)
  if (!ctx.editing) {
    const qty = quantityError(f.aQty ?? '', 'Initial quantity');
    if (qty) e.aQty = qty;
    const exp = expiryError(get(f, 'aExp'));
    if (exp) e.aExp = exp;
  }

  // supplier: always required (Ingredient.Supplier_ID is NOT NULL), and one of this shop's suppliers
  if (!ctx.supplierIds.length) e.aSup = 'Add a supplier first · every ingredient needs one';
  else if (!ctx.supplierIds.includes(get(f, 'aSup'))) e.aSup = 'Choose a supplier';

  // storage location: one from the list, or a new one under "Others"
  if (get(f, 'aLoc') === '__new') {
    if (!get(f, 'aLocNew')) e.aLoc = 'Give the new location a name';
  } else if (!ctx.locations.includes(get(f, 'aLoc'))) e.aLoc = 'Choose a storage location';

  // in the order of the form, so the first wrong field gets the focus
  const order = ['aName', 'aCat', 'aUnit', 'aQty', 'aExp', 'aMin', 'aCost', 'aSup', 'aLoc'];
  return Object.fromEntries(order.filter(k => e[k]).map(k => [k, e[k]]));
}

// receive a delivery: quantity, expiry date of the new batch, optional note
export function checkReceive(f: Form) {
  const e: Errors = {};
  const qty = quantityError(f.adjQty ?? '', 'Quantity');
  if (qty) e.adjQty = qty;
  const exp = expiryError(get(f, 'adjExp'));
  if (exp) e.adjExp = exp;
  Object.assign(e, fieldErrors(Stock_Movement, { Note: get(f, 'adjNote') }, { Note: 'adjNote' }));
  return e;
}

// the reason saved for a removal: the one picked, or the text typed under "Other"
export const removalReason = (f: Form) => (get(f, 'adjReason') === 'Other' && get(f, 'adjOther') ? get(f, 'adjOther') : get(f, 'adjReason').toLowerCase());

// remove stock: quantity (not more than is in stock), which batch, a reason, optional note
export function checkRemove(f: Form, stock: number, unit: string, batches: { id: string; qty: number }[]) {
  const e: Errors = {};
  const qty = quantityError(f.adjQty ?? '', 'Quantity');
  const v = Number(f.adjQty);
  if (qty) e.adjQty = qty;
  else if (v > stock + 1e-9) e.adjQty = `You only have ${fmtQty(stock)} ${unit} in stock`;

  // batch: "oldest first" or one of the open batches, holding enough
  const pick = get(f, 'adjBatch');
  const batch = batches.find(b => b.id === pick);
  if (batches.length && pick !== 'fifo' && !batch) e.adjBatch = 'Choose which batch this comes from';
  else if (!e.adjQty && batch && v > batch.qty + 1e-9) e.adjBatch = `That batch only has ${fmtQty(batch.qty)} ${unit} left`;

  // a reason is required for a removal (Movement_Type Removal), 2 to 255 characters
  if (!removeReasons.includes(get(f, 'adjReason'))) e.adjReason = 'A reason is required';
  else {
    const reason = fieldErrors(Stock_Movement, { Movement_Type: 'Removal', Reason: removalReason(f) }, { Reason: 'adjReason' });
    if (reason.adjReason) e.adjReason = reason.adjReason;
  }
  Object.assign(e, fieldErrors(Stock_Movement, { Note: get(f, 'adjNote') }, { Note: 'adjNote' }));
  return e;
}
