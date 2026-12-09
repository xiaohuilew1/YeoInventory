// Supplier and restock rules used by both the browser and the API. The column rules come from the Supplier
// schema (schemas.ts); messages are copied from design/suppliers.html.
import { Form, Errors, phoneError } from './validate';
import { Supplier, fieldErrors } from './schemas';
import { LEAD_DAYS, PAYMENT_TERMS, leadLabel } from './codes';

// the choices in the supplier form: lead time in whole days (shown "Same day", "1 day" …) and payment terms
export const leadTimes = LEAD_DAYS.map(days => ({ days, label: leadLabel(days) }));
export const paymentTerms = PAYMENT_TERMS;

// read a field as trimmed text (missing fields count as empty)
const get = (f: Form, key: string) => (f[key] ?? '').trim();

// add / edit supplier: name, contact person, phone (with country), email, lead time and terms.
// Ingredients are optional: a supplier can be saved with none linked. `ingredientIds` are the ones chosen,
// `ctx.linked` the ones this supplier already has (they stay until they are moved to another supplier).
export function checkSupplier(f: Form, ingredientIds: string[], ctx: { names: string[]; ingredientIds: string[]; linked?: string[] }) {
  const e: Errors = fieldErrors(Supplier, {
    Supplier_Name: get(f, 'supName'), Contact_Person: get(f, 'supContact'), Email: get(f, 'supEmail'),
    Lead_Time_Days: get(f, 'supLead'), Payment_Terms: get(f, 'supTerms'),
  }, { Supplier_Name: 'supName', Contact_Person: 'supContact', Email: 'supEmail', Lead_Time_Days: 'supLead', Payment_Terms: 'supTerms' });

  // name: not already in this shop's directory (Supplier_Name is unique per shop)
  if (!e.supName && ctx.names.includes(get(f, 'supName').toLowerCase())) e.supName = 'This supplier is already in your directory';

  // phone: E.164, from the country picked and the number typed
  const phone = phoneError(get(f, 'supCountry'), f.supPhone ?? '', 'Enter a valid phone number');
  if (phone) e.supPhone = phone;

  if (ingredientIds.some(id => !ctx.ingredientIds.includes(id))) e.supIng = 'Choose ingredients from the list';
  // every ingredient needs a supplier, so one can only leave this supplier by being linked to another
  else if ((ctx.linked ?? []).some(id => !ingredientIds.includes(id))) e.supIng = 'An ingredient can’t be left without a supplier · link it to another supplier instead';

  // in the order of the form
  const order = ['supName', 'supContact', 'supPhone', 'supEmail', 'supIng', 'supLead', 'supTerms'];
  return Object.fromEntries(order.filter(k => e[k]).map(k => [k, e[k]]));
}

// how much to reorder: enough to bring stock back to twice its minimum (at least 1 unit), rounded up
export const suggestedQty = (stock: number, min: number) => Math.max(1, Math.ceil(2 * min - stock));

// Critical when out of stock or under half the minimum, otherwise Low stock
export const restockLevel = (stock: number, min: number) => (stock <= 0 || stock < min / 2 ? 'crit' : 'low');
