// Supplier and purchase order rules used by both the browser and the API. The column rules come from the
// Supplier, Purchase_Order and Purchase_Order_Line schemas (schemas.ts); messages are copied from the UI description.
import { Form, Errors, phoneError, phoneDigits, cleanForm } from './validate';
import { Supplier, Purchase_Order, Purchase_Order_Line, fieldErrors, columnErrors, cleanText, noSpaces, sameName, isRealDate, today, yearsLater } from './schemas';
import { PAYMENT_TERMS, MAX_PO_LINES, MAX_PO_TOTAL } from './codes';
import type { Suggestion } from './forecast';

export const paymentTerms = PAYMENT_TERMS;

// read a field as cleaned text (missing fields count as empty)
const get = (f: Form, key: string) => cleanText(f[key]);

// the add / edit supplier form as it is checked and saved: names cleaned, no spaces in email or lead time, the email
// in lower case, and no spaces or dashes in the phone number
export const cleanSupplier = (f: Form): Form => {
  const c = cleanForm(f, ['supName', 'supContact'], ['supEmail', 'supLead']);
  return { ...c, supPhone: phoneDigits(c.supPhone), supEmail: (c.supEmail ?? '').toLowerCase() };
};

// add / edit supplier: name, contact person, phone (with country), email, lead time (0 to 90 days) and terms
export function checkSupplier(f: Form, ctx: { names: string[] }) {
  const e: Errors = fieldErrors(Supplier, {
    Supplier_Name: get(f, 'supName'), Contact_Person: get(f, 'supContact'), Email: get(f, 'supEmail'),
    Lead_Time_Days: get(f, 'supLead'), Payment_Terms: get(f, 'supTerms'),
  }, { Supplier_Name: 'supName', Contact_Person: 'supContact', Email: 'supEmail', Lead_Time_Days: 'supLead', Payment_Terms: 'supTerms' });

  // name: not already in this company's directory (Supplier_Name is unique per company, capital letters ignored)
  if (!e.supName && ctx.names.some(n => sameName(n, get(f, 'supName')))) e.supName = 'This supplier company name is already in your directory';

  // phone: E.164, from the country picked and the number typed
  const phone = phoneError(get(f, 'supCountry'), f.supPhone ?? '', 'Enter a valid phone number', 'Enter a valid phone number');
  if (phone) e.supPhone = phone;

  // in the order of the form
  const order = ['supName', 'supContact', 'supPhone', 'supEmail', 'supLead', 'supTerms'];
  return Object.fromEntries(order.filter(k => e[k]).map(k => [k, e[k]]));
}

// the standard rule for how much to reorder: enough to bring stock back to twice its minimum, rounded up to a whole unit
// (at least 1). A forecast (shared/forecast.ts) is never less than this.
export const suggestedQty = (stock: number, min: number) => Math.max(1, Math.ceil(2 * min - stock - 1e-9));
// the working behind a suggested quantity, shown next to each suggested line. The standard rule:
// "2 × 5 kg minimum − 1.5 kg in stock = 8.5 → 9 kg"; a forecast (server/forecast.ts):
// "Forecast: about 38 kg needed over the next 10 days. Safety stock 5 kg. In stock 6 kg. Order 37 kg"
export function suggestionWorking(stock: number, min: number, unit: string, s?: Suggestion) {
  if (s && s.method !== 'rule') {
    return `Forecast: about ${s.need} ${unit} needed over the next ${s.days} days. Safety stock ${s.safety} ${unit}. `
      + `In stock ${stock} ${unit}. Order ${s.qty} ${unit}${s.byRule ? ' (never less than the standard rule)' : ''}`;
  }
  const exact = Math.round((2 * min - stock) * 1000) / 1000;
  const qty = suggestedQty(stock, min);
  return `2 × ${min} ${unit} minimum − ${stock} ${unit} in stock = ${exact}${exact === qty ? '' : ` → ${qty}`} ${unit}`;
}

// Critical when out of stock or under half the minimum, otherwise Low stock
export const restockLevel = (stock: number, min: number) => (stock <= 0 || stock < min / 2 ? 'crit' : 'low');

// a purchase order line as the browser sends it
export type PoLineInput = { ingredientId: string; qty: string; price: string };

// the lines of a purchase order: 1 to 50, each an ingredient of this supplier listed once, a quantity and a
// unit price above 0; the total no more than RM 9,999,999.99. Returns the first problem per line ('' when fine).
export function checkPoLines(lines: PoLineInput[], supplierIngredients: string[]) {
  const rows = lines.map(l => {
    const e = columnErrors(Purchase_Order_Line, { Ingredient_ID: l.ingredientId, Quantity_Ordered: noSpaces(l.qty), Unit_Price: noSpaces(l.price) });
    if (!e.Ingredient_ID && !supplierIngredients.includes(l.ingredientId)) e.Ingredient_ID = 'This supplier doesn’t supply that ingredient';
    return e.Ingredient_ID || e.Quantity_Ordered || e.Unit_Price || '';
  });
  let all = '';
  if (!lines.length) all = 'Add at least one ingredient';
  else if (lines.length > MAX_PO_LINES) all = `A purchase order can have at most ${MAX_PO_LINES} lines`;
  else if (new Set(lines.map(l => l.ingredientId)).size < lines.length) all = 'Each ingredient can only be listed once';
  else if (!rows.some(Boolean) && poTotal(lines) > MAX_PO_TOTAL) all = columnErrors(Purchase_Order, { Total_Amount: poTotal(lines) }).Total_Amount ?? '';
  return { rows, all };
}

// the expected delivery date of a purchase order made or edited by hand: a real date, from the PO date up to a year
// from today (lastDelivery). The upper limit is a check of the form only, not of the Purchase_Order schema: that
// schema is run over the whole row on every later step, and a purchase order saved before the limit must still pass.
export const lastDelivery = () => yearsLater(today(), 1);
export function expectedError(expected: string, poDate: string) {
  if (!isRealDate(expected)) return 'Choose the expected delivery date';
  if (expected < poDate) return 'Delivery can’t be before the PO date';
  if (expected > lastDelivery()) return 'Delivery can’t be more than a year from today';
  return '';
}

// one line's amount, Quantity_Ordered × Unit_Price; while a quantity or price typed in the form is not a number yet
// (e.g. "fourteen") the line counts as 0, never as NaN
export const lineAmount = (qty: string | number, price: string | number) => {
  const v = Number(qty) * Number(price);
  return Number.isFinite(v) ? v : 0;
};

// a purchase order's total: the amounts of every line
export const poTotal = (lines: { qty: string | number; price: string | number }[]) =>
  Math.round(lines.reduce((s, l) => s + lineAmount(l.qty, l.price), 0) * 100) / 100;

// the reason to reject or cancel a purchase order (Purchase_Order.Reason): required, 2 to 255 characters
export const poReasonError = (status: 'Rejected' | 'Cancelled', v: string) =>
  columnErrors(Purchase_Order, { Status: status, Reason: cleanText(v) }).Reason ?? '';
