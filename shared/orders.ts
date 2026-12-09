// Order rules used by both the browser and the API. The column rules come from the Orders and Order_Item
// schemas (schemas.ts); messages are copied from the UI description.
import { Orders, Order_Item, columnErrors } from './schemas';
import { MAX_ORDER_ITEMS, MAX_ORDER_TOTAL, type OrderStatus } from './codes';

// what can happen to an order in each status (the status only moves forward):
// Processing → Completed; Processing / Completed → Edited; Processing / Completed / Edited → Voided;
// Completed / Edited / Voided → Archived
export const canComplete = (s: OrderStatus) => s === 'Processing';
export const canEdit = (s: OrderStatus) => s === 'Processing' || s === 'Completed' || s === 'Edited';
export const canVoid = (s: OrderStatus) => s === 'Processing' || s === 'Completed' || s === 'Edited';
export const canArchive = (s: OrderStatus) => s === 'Completed' || s === 'Edited' || s === 'Voided';

// most units of one menu item on one order (Order_Item.Quantity is 1 to 999)
export const MAX_UNITS = 999;

// an order line as the browser sends it
export type OrderLineInput = { dishId: string; qty: number };

// reason for an edit or a void (Orders.Reason): required, 2 to 255 characters
export function reasonError(v: string) {
  return columnErrors(Orders, { Status: 'Voided', Reason: (v ?? '').trim() }).Reason ?? '';
}

// the items: 1 to 50, each a menu item that can be ordered, listed once, 1 to 999 units
export function linesError(lines: OrderLineInput[], dishIds: string[]) {
  if (!lines.length) return 'An order needs at least one item · void it instead if nothing was sold.';
  if (lines.length > MAX_ORDER_ITEMS) return `An order can have at most ${MAX_ORDER_ITEMS} items.`;
  const qty = lines.map(l => columnErrors(Order_Item, { Quantity: Number.isInteger(l.qty) ? String(l.qty) : 'x' }).Quantity).find(Boolean);
  if (qty) return qty;
  if (lines.some(l => !dishIds.includes(l.dishId))) return 'That dish is no longer on the menu.';
  if (new Set(lines.map(l => l.dishId)).size < lines.length) return 'Each dish can only be listed once.';
  return '';
}

// the order's total before tax: Quantity × Unit_Price of every item
export const orderTotal = (lines: { qty: number; price: number }[]) => Math.round(lines.reduce((s, l) => s + l.qty * l.price, 0) * 100) / 100;
export const totalError = (total: number) => (total > MAX_ORDER_TOTAL ? 'The total can’t be above RM 999,999.99' : '');
