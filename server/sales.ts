// What an order does to stock, shared by the sales feed (server/intake.ts) and order edits (server/orders.ts):
// each menu item's recipe, times the quantity sold, is taken out of the ingredient's usable batches
// (not expired, the one that expires first first), one Deduction movement per batch, recorded by the system.
import type { Pool, PoolConnection } from 'mysql2/promise';
import { r3, type Person } from './db';
import { needed } from '../shared/menu';
import { fmtQty } from '../shared/ingredients';
import { usableBatches, takeStock } from './stock';

export type Line = { dishId: string; qty: number };

// how much of each ingredient these order lines use, in the ingredient's own unit
export async function ingredientNeeds(conn: Pool | PoolConnection, lines: Line[]) {
  const need = new Map<string, { qty: number; name: string; unit: string }>();
  if (!lines.length) return need;
  const [recipe] = await conn.query<any[]>(
    `SELECT r.Menu_Item_ID AS dishId, r.Ingredient_ID AS ingredientId, r.Quantity_Per_Serving AS qty, r.Unit AS unit,
            i.Unit AS ingUnit, i.Ingredient_Name AS name
     FROM Recipe_Line r JOIN Ingredient i ON i.Ingredient_ID = r.Ingredient_ID WHERE r.Menu_Item_ID IN (?)`, [lines.map(l => l.dishId)]);
  for (const l of lines) {
    for (const r of recipe.filter(x => x.dishId === l.dishId)) {
      const now = need.get(r.ingredientId) ?? { qty: 0, name: r.name, unit: r.ingUnit };
      now.qty += needed(r, { unit: r.ingUnit }) * l.qty;
      need.set(r.ingredientId, now);
    }
  }
  for (const n of need.values()) n.qty = r3(n.qty);
  return need;
}

// take what these lines need out of stock for an order. Every ingredient is checked first (locking its usable
// batches); when one hasn't enough, nothing is taken and the message says which one.
export async function deductFor(conn: PoolConnection, who: Person, orderId: string, lines: Line[]) {
  const needs = await ingredientNeeds(conn, lines);
  const batches = new Map<string, { id: string; qty: number }[]>();
  for (const [id, n] of needs) {
    const usable = await usableBatches(conn, id);
    const have = r3(usable.reduce((s, b) => s + Number(b.qty), 0));
    if (have + 1e-9 < n.qty) return `Not enough ${n.name} · needs ${fmtQty(n.qty)} ${n.unit}, ${fmtQty(have)} ${n.unit} usable`;
    batches.set(id, usable);
  }
  for (const [id, n] of needs) {
    await takeStock(conn, who, { type: 'Deduction', ingredientId: id, qty: n.qty, batches: batches.get(id)!, orderId });
  }
  return '';
}

// SQL that is true for an order that counts as a sale: not Voided, and not an Archived order that was voided
// before it was archived (its audit trail shows the void)
export const SOLD = (o: string) =>
  `(${o}.Status <> 'Voided' AND NOT (${o}.Status = 'Archived' AND EXISTS (SELECT 1 FROM Audit_Log v
     WHERE v.Table_Name = 'Orders' AND v.Record_ID = ${o}.Order_ID AND v.New_Value LIKE '%"Status":"Voided"%')))`;

// the next free order number of a company, ORD000001 …, after every number in Orders and in the sales feed
export async function nextOrderNo(conn: Pool | PoolConnection, companyId: string, skip = 0) {
  const [[row]] = await conn.query<any[]>(
    `SELECT GREATEST(
       COALESCE((SELECT MAX(CAST(SUBSTRING(Order_No, 4) AS UNSIGNED)) FROM Orders WHERE Business_Owner_ID = ?), 0),
       COALESCE((SELECT MAX(CAST(SUBSTRING(order_no, 4) AS UNSIGNED)) FROM order_intake
                 WHERE company_id = ? AND order_no REGEXP '^ORD[0-9]{6}$'), 0)) AS n`, [companyId, companyId]);
  const n = Number(row.n) + 1 + skip;
  return n > 999999 ? '' : 'ORD' + String(n).padStart(6, '0');
}
