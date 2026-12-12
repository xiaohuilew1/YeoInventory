// Ingredient checks used by both the browser and the API. The column rules come from the Ingredient,
// Batch and Stock_Movement schemas (schemas.ts); messages are copied from the UI description.
import { Form, Errors, cleanForm } from './validate';
import { Ingredient, Batch, Stock_Movement, fieldErrors, columnErrors, today, reasonError, cleanText, noSpaces, sameName, plainNumber, QTY_RANGE } from './schemas';
import { REMOVAL_REASONS, COUNT_CORRECTION, MAX_QTY } from './codes';
export { plainNumber } from './schemas';

// the units someone can pick, grouped like the unit list of the form
export const unitGroups: [string, string[]][] = [
  ['Weight', ['mg', 'g', 'kg', 'oz', 'lb']],
  ['Volume', ['ml', 'L', 'tsp', 'tbsp', 'cup', 'fl oz', 'gallon']],
  ['Count & packaging', ['pcs', 'dozen', 'pack', 'box', 'bag', 'bottle', 'can', 'tin', 'jar', 'carton', 'tray', 'tub', 'sachet', 'bunch', 'slice', 'loaf', 'roll', 'sheet']],
];
export const units = unitGroups.flatMap(([, list]) => list);

// the reasons someone can pick when removing stock ("Others" asks for a description, which is what gets saved);
// a stock count saves "Count correction" itself
export const removeReasons = REMOVAL_REASONS.filter(r => r !== COUNT_CORRECTION);

// read a field as cleaned text (missing fields count as empty)
const get = (f: Form, key: string) => cleanText(f[key]);

// the ingredient forms as they are checked and saved: text cleaned (trimmed, one space between words), and no
// spaces at all in quantities, prices and dates. Covers Add / Edit ingredient and the three Update stock tabs.
export const cleanIngredient = (f: Form) => cleanForm(f,
  ['aName', 'aCat', 'aUnit', 'aSup', 'aLoc', 'adjBatch', 'adjReason', 'adjOther', 'adjNote', 'cntReason'],
  ['aQty', 'aExp', 'aMin', 'aCost', 'adjQty', 'adjExp', 'adjPo', 'cntQty']);

// a quantity rounded to the 3 decimal places the database keeps (DECIMAL(10,3))
export const round3 = (v: number) => Math.round(v * 1000) / 1000;
// a quantity for display: at most 3 decimals, no trailing zeros (4, 11.6, 0.125)
export const fmtQty = (v: number) => String(round3(v));
// a change in quantity for display: +1.5, −2 (a true minus sign), 0
export const fmtChange = (v: number) => (round3(v) > 0 ? '+' : round3(v) < 0 ? '−' : '') + fmtQty(Math.abs(v));

// today's date as YYYY-MM-DD
export const todayIso = today;

// how many days from today until a YYYY-MM-DD date (0 = today, negative = in the past)
export const daysUntil = (iso: string) =>
  Math.round((new Date(iso + 'T00:00:00').getTime() - new Date(todayIso() + 'T00:00:00').getTime()) / 86400000);

// the expiry status of an ingredient from the batch that expires first: Expired, Expiring Soon (within 7 days),
// Fresh, or none when nothing in stock expires
export const EXPIRY_SOON_DAYS = 7;
export function expiryStatus(expiry: string | null | undefined): 'Expired' | 'Expiring Soon' | 'Fresh' | '' {
  if (!expiry) return '';
  const days = daysUntil(expiry);
  return days < 0 ? 'Expired' : days <= EXPIRY_SOON_DAYS ? 'Expiring Soon' : 'Fresh';
}

// the expiry date of a batch received today: may be left empty (it doesn't expire); when given, later than today and
// at most 10 years from today
export function expiryError(v: string) {
  if (!v.trim()) return '';
  return columnErrors(Batch, { Expiry_Date: v.trim(), Received_Date: today() }).Expiry_Date ?? '';
}

// the expiry date typed beside a quantity that may be 0 (Add ingredient, a line of a purchase order being received):
// the batch's own check first. A quantity of 0 makes no batch, so there is nothing to keep the date on: it is refused
// with a message, never dropped without a word
export function expiryWithQty(qty: string, expiry: string) {
  const e = expiryError(expiry);
  return e || (expiry.trim() && plainNumber(qty) && Number(qty) === 0 ? 'An expiry date needs a quantity above 0' : '');
}

// a stock quantity typed into a form (Batch.Quantity_Received / Stock_Movement.Quantity)
export function quantityError(v: string, label: string) {
  const e = columnErrors(Stock_Movement, { Quantity: v.trim() }).Quantity ?? '';
  return e === 'Quantity is required' ? `${label} is required` : e;
}

// what the add / edit check needs to know about the rest of the register
export type IngredientContext = {
  editing: boolean;      // editing hides initial quantity and expiry
  names: string[];       // other ingredient names of this company, lower case
  categories: string[];  // the company's ingredient categories
  supplierIds: string[]; // this company's active suppliers
  locations: string[];   // the company's storage locations
  unitLocked?: boolean;  // the ingredient is already used, so its unit can't change
  unit?: string;         // its current unit
};

// add / edit ingredient
export function checkIngredient(f: Form, ctx: IngredientContext) {
  // the columns this form fills in, checked by the Ingredient schema
  const e: Errors = fieldErrors(Ingredient, {
    Ingredient_Name: get(f, 'aName'), Category: get(f, 'aCat'), Unit: get(f, 'aUnit'),
    Minimum_Stock_Level: get(f, 'aMin'), Unit_Price: get(f, 'aCost'), Storage_Location: get(f, 'aLoc'), Supplier_ID: get(f, 'aSup'),
  }, {
    Ingredient_Name: 'aName', Category: 'aCat', Unit: 'aUnit', Minimum_Stock_Level: 'aMin', Unit_Price: 'aCost',
    Storage_Location: 'aLoc', Supplier_ID: 'aSup',
  });

  // name: not already in this company's register (Ingredient_Name is unique per company)
  if (!e.aName && ctx.names.some(n => sameName(n, get(f, 'aName')))) e.aName = 'This ingredient is already in your inventory';

  // category and storage location: one of the company's own (added under Manage categories / locations). An empty
  // box keeps the column's own message ("Choose a category", "Choose a storage location").
  if (!ctx.categories.length) e.aCat = 'Add a category first';
  else if (get(f, 'aCat') && !ctx.categories.includes(get(f, 'aCat'))) e.aCat = 'Choose a category from the list';
  if (!ctx.locations.length) e.aLoc = 'Add a storage location first';
  else if (get(f, 'aLoc') && !ctx.locations.includes(get(f, 'aLoc'))) e.aLoc = 'Choose a storage location from the list';

  // unit: one from the list, and fixed once the ingredient is used (batches, recipes or purchase orders)
  if (ctx.unitLocked && get(f, 'aUnit') !== ctx.unit) e.aUnit = 'The unit can’t change once the ingredient is used';

  // initial quantity (0 or more) and the first batch's expiry (only when adding; a quantity of 0 takes no expiry date)
  if (!ctx.editing) {
    const qty = fieldErrors(Ingredient, { Quantity: get(f, 'aQty') }, { Quantity: 'aQty' }).aQty;
    if (qty) e.aQty = qty;
    const exp = expiryWithQty(get(f, 'aQty'), get(f, 'aExp'));
    if (exp) e.aExp = exp;
  }

  // supplier: always required (Ingredient.Supplier_ID is NOT NULL), and one of this company's active suppliers
  if (!ctx.supplierIds.length) e.aSup = 'Add a supplier first · every ingredient needs one';
  else if (!ctx.supplierIds.includes(get(f, 'aSup'))) e.aSup = 'Choose a supplier from the list';

  // in the order of the form, so the first wrong field gets the focus
  const order = ['aName', 'aCat', 'aUnit', 'aQty', 'aExp', 'aMin', 'aCost', 'aSup', 'aLoc'];
  return Object.fromEntries(order.filter(k => e[k]).map(k => [k, e[k]]));
}

// receive a delivery: quantity, expiry date of the new batch (empty: it doesn't expire), optional note. Against an
// approved purchase order (ordered: its quantity and unit) the quantity can be less than ordered, never more.
export function checkReceive(f: Form, ordered?: { qty: number; unit: string }) {
  const e: Errors = {};
  const v = noSpaces(f.adjQty);
  const qty = quantityError(v, 'Quantity');
  // something that is not a number, or more than any stock can be, gets the range message of the ingredient form
  if (qty) e.adjQty = v && (!plainNumber(v) || Number(v) > MAX_QTY) ? QTY_RANGE : qty;
  else if (ordered && Number(v) > ordered.qty + 1e-9) e.adjQty = `Quantity can’t be more than the ${fmtQty(ordered.qty)} ${ordered.unit} ordered`;
  const exp = expiryError(get(f, 'adjExp'));
  if (exp) e.adjExp = exp;
  Object.assign(e, fieldErrors(Stock_Movement, { Note: get(f, 'adjNote') }, { Note: 'adjNote' }));
  return e;
}

// the reason saved for a removal: the one picked, or the description typed under "Others"
export const removalReason = (f: Form) => (get(f, 'adjReason') === 'Others' ? get(f, 'adjOther') || 'Others' : get(f, 'adjReason'));

// record wastage: which batch (no: its "Batch #n"), quantity (not more than the batch has left), a reason, optional note
export function checkRemove(f: Form, unit: string, batches: { id: string; qty: number; no: number }[]) {
  const e: Errors = {};
  const v = noSpaces(f.adjQty);
  const qty = quantityError(v, 'Quantity');
  const batch = batches.find(b => b.id === get(f, 'adjBatch'));
  if (!batch) e.adjBatch = 'Choose which batch this comes from';
  // not a number, 0 or less, or more than the batch has left: one message, naming what the batch has left
  const left = batch ? `${fmtQty(batch.qty)} ${unit} (stock left in Batch #${batch.no})` : 'the current stock left';
  if (!v) e.adjQty = qty;
  else if (!plainNumber(v) || Number(v) <= 0 || Number(v) > (batch?.qty ?? MAX_QTY) + 1e-9) e.adjQty = `Quantity must be a numeric value above 0 and not more than ${left}`;
  else if (qty) e.adjQty = qty;

  // a reason is required: one of the list, or a description of 5 to 255 characters under "Others"
  const reason = removalReason(f);
  const r = !get(f, 'adjReason') || !removeReasons.includes(get(f, 'adjReason') as any) ? 'A reason is required' : reasonError(reason);
  if (r) e[get(f, 'adjReason') === 'Others' && r !== 'A reason is required' ? 'adjOther' : 'adjReason'] = r;
  Object.assign(e, fieldErrors(Stock_Movement, { Note: get(f, 'adjNote') }, { Note: 'adjNote' }));
  return e;
}

// record a stock count: the quantity counted (0 or more) and why (saved as the note of the correction)
export function checkCount(f: Form, system: number) {
  const e: Errors = {};
  const counted = noSpaces(f.cntQty);
  const qty = fieldErrors(Ingredient, { Quantity: counted }, { Quantity: 'cntQty' }).cntQty;
  if (qty) e.cntQty = qty === 'Initial quantity is required' ? 'Enter the quantity you counted' : qty;
  else if (Math.abs(Number(counted) - system) < 1e-9) e.cntQty = 'That matches the system quantity · nothing to correct';
  const note = get(f, 'cntReason');
  if (!note) e.cntReason = 'A reason is required';
  else {
    const n = fieldErrors(Stock_Movement, { Note: note }, { Note: 'cntReason' }).cntReason;
    if (n) e.cntReason = n.replace('Note cannot', 'Reason cannot').replace('Note', 'The reason');
  }
  return e;
}
