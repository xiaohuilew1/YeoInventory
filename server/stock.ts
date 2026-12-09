// Every stock change goes through here, so the rules always hold:
//   · Ingredient.Quantity is always the sum of its batches' Quantity_Remaining (sync after each change)
//   · each change writes a Stock_Movement: Restock, Deduction (by an order), Removal, Return
//   · a Deduction or Removal never takes more than the stock left
//   · quantities are kept to 3 decimal places (DECIMAL(10,3)), as the data dictionary says
import type { PoolConnection } from 'mysql2/promise';
import { nextId, logAudit, personColumns, r3, Person } from './db';
import { Batch, Stock_Movement, columnErrors, today, now } from '../shared/schemas';
import type { MovementType } from '../shared/codes';
import { checkLow } from './notify';

// make Ingredient.Quantity equal the sum of its batches again
export async function syncQuantity(conn: PoolConnection, ingredientId: string) {
  await conn.query(
    `UPDATE Ingredient SET Quantity = COALESCE((SELECT SUM(Quantity_Remaining) FROM Batch WHERE Ingredient_ID = ?), 0)
     WHERE Ingredient_ID = ?`, [ingredientId, ingredientId]);
  // at or below the minimum now: an alert (at most one a day per ingredient)
  await checkLow(conn, ingredientId);
}

// stop with a clear message if a row breaks its table's rules (the database would refuse it anyway)
function mustPass(schema: typeof Batch | typeof Stock_Movement, row: Record<string, unknown>) {
  const text = Object.fromEntries(Object.entries(row).map(([k, v]) => [k, typeof v === 'number' && k !== 'Quantity_Remaining' ? String(v) : v ?? '']));
  const errors = columnErrors(schema, text);
  if (Object.keys(errors).length) throw Object.assign(new Error(Object.values(errors)[0]), { status: 400, errors });
}

// write one Stock_Movement (and its audit line)
export async function addMovement(conn: PoolConnection, who: Person, m: {
  type: MovementType; ingredientId: string; qty: number; batchId?: string | null; orderId?: string | null; reason?: string | null; note?: string | null;
}) {
  const row = {
    Movement_ID: await nextId(conn, 'Stock_Movement', 'Movement_ID', 'SM', 6),
    Movement_Type: m.type, Quantity: r3(m.qty), Reason: m.reason || null, Note: m.note || null, Movement_Date: now(),
    Ingredient_ID: m.ingredientId, Batch_ID: m.batchId ?? null, Order_ID: m.orderId ?? null, ...personColumns(who),
  };
  mustPass(Stock_Movement, row);
  await conn.query('INSERT INTO Stock_Movement SET ?', [row]);
  await logAudit(conn, who, 'Create', 'Stock_Movement', row.Movement_ID, null, row);
  return row.Movement_ID;
}

// a delivery: a new batch (received today) and its Restock movement
export async function receiveBatch(conn: PoolConnection, who: Person, b: { ingredientId: string; qty: number; expiry: string; poId?: string | null; note?: string | null }) {
  const qty = r3(b.qty);
  const row = {
    Batch_ID: await nextId(conn, 'Batch', 'Batch_ID', 'B', 6),
    Quantity_Received: qty, Quantity_Remaining: qty, Expiry_Date: b.expiry, Received_Date: today(),
    Ingredient_ID: b.ingredientId, PO_ID: b.poId ?? null,
  };
  mustPass(Batch, row);
  await conn.query('INSERT INTO Batch SET ?', [row]);
  await logAudit(conn, who, 'Create', 'Batch', row.Batch_ID, null, row);
  await addMovement(conn, who, { type: 'Restock', ingredientId: b.ingredientId, qty, batchId: row.Batch_ID, note: b.note });
  await syncQuantity(conn, b.ingredientId);
  return row.Batch_ID;
}

// the open batches of an ingredient, locked, usable ones first by nearest expiry, expired ones last
export async function openBatches(conn: PoolConnection, ingredientId: string) {
  const [rows] = await conn.query<any[]>(
    `SELECT Batch_ID AS id, Quantity_Remaining AS qty FROM Batch WHERE Ingredient_ID = ? AND Quantity_Remaining > 0
     ORDER BY Expiry_Date < CURDATE(), Expiry_Date, Batch_ID FOR UPDATE`, [ingredientId]);
  return rows as { id: string; qty: number }[];
}

// take stock out (a Deduction for an order, a Removal otherwise): from the given batches in order, one movement per batch.
// Never more than the batches hold; returns how much was taken.
export async function takeStock(conn: PoolConnection, who: Person, t: {
  type: 'Deduction' | 'Removal'; ingredientId: string; qty: number; batches: { id: string; qty: number }[]; orderId?: string | null; reason?: string | null; note?: string | null;
}) {
  let left = r3(t.qty), taken = 0;
  for (const b of t.batches) {
    if (left <= 0) break;
    const take = r3(Math.min(b.qty, left));
    if (take <= 0) continue;
    await conn.query('UPDATE Batch SET Quantity_Remaining = ? WHERE Batch_ID = ?', [r3(b.qty - take), b.id]);
    await addMovement(conn, who, { type: t.type, ingredientId: t.ingredientId, qty: take, batchId: b.id, orderId: t.orderId, reason: t.reason, note: t.note });
    left = r3(left - take);
    taken = r3(taken + take);
  }
  await syncQuantity(conn, t.ingredientId);
  return taken;
}

// how much an order still has out of each batch (its Deduction movements minus the Return movements already made)
export async function orderTaken(conn: PoolConnection, orderId: string) {
  const [rows] = await conn.query<any[]>(
    `SELECT Batch_ID AS batchId, Ingredient_ID AS ingredientId,
            SUM(IF(Movement_Type = 'Deduction', Quantity, -Quantity)) AS qty
     FROM Stock_Movement WHERE Order_ID = ? AND Movement_Type IN ('Deduction', 'Return') GROUP BY Batch_ID, Ingredient_ID HAVING qty > 0`, [orderId]);
  return rows as { batchId: string; ingredientId: string; qty: number }[];
}

// put back everything an order took out, into the same batches (Return movements)
export async function returnOrderStock(conn: PoolConnection, who: Person, orderId: string) {
  const out = await orderTaken(conn, orderId);
  for (const t of out) {
    await conn.query('UPDATE Batch SET Quantity_Remaining = Quantity_Remaining + ? WHERE Batch_ID = ?', [t.qty, t.batchId]);
    await addMovement(conn, who, { type: 'Return', ingredientId: t.ingredientId, qty: t.qty, batchId: t.batchId, orderId });
  }
  for (const id of new Set(out.map(t => t.ingredientId))) await syncQuantity(conn, id);
  return out.length > 0;
}
