// Order rules used by both the browser and the API. The column rules come from the Order and Order_Item
// schemas (schemas.ts); messages are copied from design/orders.html.
import { Order, Order_Item, columnErrors } from './schemas';
import type { OrderStatus } from './codes';

// the statuses someone can pick in "Edit order" (Voided only comes from the void button)
export const editStatuses: OrderStatus[] = ['Processing', 'Completed', 'Amended'];

// most units of one dish on one order (Order_Item.Quantity is 1 to 999)
export const MAX_UNITS = 999;

// an order line as the browser sends it
export type OrderLineInput = { dishId: string; qty: number };

// reason for an amend or a void (Order.Reason): required, 2 to 255 characters
export function reasonError(v: string) {
  return columnErrors(Order, { Status: 'Voided', Reason: (v ?? '').trim() }).Reason ?? '';
}

// the items: at least one, each a dish on the menu listed once, 1 to 999 units
export function linesError(lines: OrderLineInput[], dishIds: string[]) {
  if (!lines.length) return 'An order needs at least one item · void it instead if nothing was sold.';
  const qty = lines.map(l => columnErrors(Order_Item, { Quantity: Number.isInteger(l.qty) ? String(l.qty) : 'x' }).Quantity).find(Boolean);
  if (qty) return qty;
  if (lines.some(l => !dishIds.includes(l.dishId))) return 'That dish is no longer on the menu.';
  if (new Set(lines.map(l => l.dishId)).size < lines.length) return 'Each dish can only be listed once.';
  return '';
}

// the order's total: Quantity × Unit_Price of every item
export const orderTotal = (lines: { qty: number; price: number }[]) => Math.round(lines.reduce((s, l) => s + l.qty * l.price, 0) * 100) / 100;
