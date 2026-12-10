// Goods received against an approved purchase order. The Suppliers page ("Receive": every line still waiting) and the
// Ingredients page ("Receive now": the ingredient's own line) both receive through here, so the two pages always agree:
//   · each line is received once; a line with a Quantity_Received above 0 is received
//   · a received line is a new batch linked to the PO with a Restock movement, the line's Quantity_Received, and the
//     price on the PO as the ingredient's unit price, each with its audit line
//   · the PO becomes Received when no line is waiting: its audit line, a new draft for anything on it that is still
//     low, and the "was received" alert
// Everything runs in the caller's transaction; a check that fails part way throws Refused, so nothing is half done.
import type { PoolConnection } from 'mysql2/promise';
import { idOf, ID, logAudit, changes, recordId, r3, Person } from './db';
import { Purchase_Order, columnErrors } from '../shared/schemas';
import { receiveDelivery } from './stock';
import { notify } from './notify';
import { draftForLow } from './drafts';

// a check that stops the work: the transaction rolls back and the route answers 400 with the message
export class Refused extends Error {}

// load one PO of this company and lock it for the rest of the transaction
export async function lockPo(conn: PoolConnection, companyId: string, id: unknown) {
  const [[row]] = await conn.query<any[]>(
    `SELECT p.*, s.Supplier_Name AS supplier, s.Lead_Time_Days AS leadDays, s.Status AS supplierStatus
     FROM Purchase_Order p JOIN Supplier s ON s.Supplier_ID = p.Supplier_ID
     WHERE p.PO_ID = ? AND p.Business_Owner_ID = ? FOR UPDATE`, [idOf(id, ID.po), companyId]);
  return row ?? null;
}

// change a PO's columns, after checking the new row against the Purchase_Order schema, with its audit line
export async function updatePo(conn: PoolConnection, who: Person, po: any, next: Record<string, unknown>) {
  const { supplier, leadDays, supplierStatus, ...current } = po;
  const bad = columnErrors(Purchase_Order, { ...current, ...next });
  if (Object.keys(bad).length) return Object.values(bad)[0] as string;
  await conn.query('UPDATE Purchase_Order SET ? WHERE PO_ID = ?', [next, po.PO_ID]);
  const diff = changes(current, next);
  if (diff) await logAudit(conn, who, 'Update', 'Purchase_Order', po.PO_ID, diff.old, diff.new);
  return '';
}

// a line of a PO with its ingredient: name, unit, the unit price now and the stock now
export type PoLine = {
  Ingredient_ID: string; Quantity_Ordered: number; Quantity_Received: number; Unit_Price: number;
  name: string; unit: string; currentPrice: number; stock: number;
};

// the lines of a PO (A to Z), locked for the rest of the transaction
export async function poLines(conn: PoolConnection, poId: string) {
  const [lines] = await conn.query<any[]>(
    `SELECT l.*, i.Ingredient_Name AS name, i.Unit AS unit, i.Unit_Price AS currentPrice, i.Quantity AS stock
     FROM Purchase_Order_Line l JOIN Ingredient i ON i.Ingredient_ID = l.Ingredient_ID
     WHERE l.PO_ID = ? ORDER BY i.Ingredient_Name FOR UPDATE`, [poId]);
  return lines as PoLine[];
}

// a line is waiting until something was received on it
export const isWaiting = (l: PoLine) => !(Number(l.Quantity_Received) > 0);

// receive a waiting line: qty (above 0, not more than ordered: the caller checks) becomes a batch linked to the PO and a
// Restock movement noted with the PO number (or the note the person wrote), then the line's Quantity_Received and the
// ingredient's unit price. The line no longer counts as on order, so the ingredient gets a new draft if still low.
export async function receivePoLine(conn: PoolConnection, who: Person, po: any, line: PoLine, qty: number, expiry: string | null, note?: string) {
  const q = r3(qty);
  await receiveDelivery(conn, who, { ingredientId: line.Ingredient_ID, qty: q, expiry, poId: po.PO_ID, note: note || po.PO_No });
  await conn.query('UPDATE Purchase_Order_Line SET Quantity_Received = ? WHERE PO_ID = ? AND Ingredient_ID = ?', [q, po.PO_ID, line.Ingredient_ID]);
  await logAudit(conn, who, 'Update', 'Purchase_Order_Line', recordId(po.PO_ID, line.Ingredient_ID),
    { Quantity_Received: Number(line.Quantity_Received) }, { Quantity_Received: q });
  // the price paid becomes the ingredient's unit price
  if (Number(line.Unit_Price) !== Number(line.currentPrice)) {
    await conn.query('UPDATE Ingredient SET Unit_Price = ? WHERE Ingredient_ID = ?', [line.Unit_Price, line.Ingredient_ID]);
    await logAudit(conn, who, 'Update', 'Ingredient', line.Ingredient_ID, { Unit_Price: Number(line.currentPrice) }, { Unit_Price: Number(line.Unit_Price) });
  }
  await draftForLow(conn, line.Ingredient_ID);
}

// the PO is Received (no line is waiting, or the rest did not come): its audit line, a new draft for anything on it that
// is still low, and the "was received" alert
export async function finishPo(conn: PoolConnection, who: Person, po: any, lines: PoLine[]) {
  const error = await updatePo(conn, who, po, { Status: 'Received' });
  if (error) throw new Refused(error);
  for (const l of lines) await draftForLow(conn, l.Ingredient_ID);
  const [[got]] = await conn.query<any[]>('SELECT COUNT(*) AS n FROM Purchase_Order_Line WHERE PO_ID = ? AND Quantity_Received > 0', [po.PO_ID]);
  const n = Number(got.n);
  await notify(conn, { company: who.company_id, type: 'po', severity: 'g', title: `${po.PO_No} was received`,
    body: `${po.supplier} · ${n} ${n === 1 ? 'item' : 'items'} added to stock`, link: '/suppliers' });
}
