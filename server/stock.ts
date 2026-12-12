// Every stock change goes through here, so the rules always hold:
//   · Ingredient.Quantity is always the sum of its batches' Quantity_Remaining (sync after each change)
//   · each change writes a Stock_Movement against one batch: Restock, Deduction (by an order), Removal, Return
//   · a person records Restock and Removal; the system records an order's Deduction and Return (no person)
//   · stock movements are never edited or deleted: they are the history. The audit log gets one line for each wastage,
//     stock count and delivery instead, in the Edit ingredient format (logStockChange), not one per movement
//   · a Deduction or Removal never takes more than the batch holds
//   · quantities are kept to 3 decimal places (DECIMAL(10,3)), as the data dictionary says
import type { PoolConnection } from 'mysql2/promise';
import { nextId, logAudit, personColumns, r3, batchNoSql, batchLabel, Person } from './db';
import { Batch, Stock_Movement, columnErrors, today, now, cleanText, lastExpiry } from '../shared/schemas';
import { COUNT_CORRECTION, type MovementType } from '../shared/codes';
import { checkLow } from './notify';
import { refreshAvailability } from './availability';
import { draftForLow } from './drafts';

// who made a change: a signed-in person, or the system (systemActor) for an order's Deduction and Return
export type Who = Person;

// make Ingredient.Quantity equal the sum of its batches again, then do what the new quantity calls for:
// a low / out of stock alert, a draft purchase order when it is low, and the availability of the menu items using it
export async function syncQuantity(conn: PoolConnection, ingredientId: string, who: Who) {
  await conn.query(
    `UPDATE Ingredient SET Quantity = COALESCE((SELECT SUM(Quantity_Remaining) FROM Batch WHERE Ingredient_ID = ?), 0)
     WHERE Ingredient_ID = ?`, [ingredientId, ingredientId]);
  const [[ing]] = await conn.query<any[]>('SELECT Business_Owner_ID AS company FROM Ingredient WHERE Ingredient_ID = ?', [ingredientId]);
  await checkLow(conn, ingredientId);
  await draftForLow(conn, ingredientId);
  await refreshAvailability(conn, who, ing.company, { ingredientId });
}

// stop with a clear message if a row breaks its table's rules (the database would refuse it anyway)
function mustPass(schema: typeof Batch | typeof Stock_Movement, row: Record<string, unknown>) {
  const text = Object.fromEntries(Object.entries(row).map(([k, v]) => [k, typeof v === 'number' && k !== 'Quantity_Remaining' ? String(v) : v ?? '']));
  const errors = columnErrors(schema, text);
  if (Object.keys(errors).length) throw Object.assign(new Error(Object.values(errors)[0]), { status: 400, errors });
}

// write one Stock_Movement
export async function addMovement(conn: PoolConnection, who: Who, m: {
  type: MovementType; qty: number; batchId: string; orderId?: string | null; reason?: string | null; note?: string | null;
}) {
  const byPerson = m.type === 'Restock' || m.type === 'Removal';
  if (byPerson && who.system) throw new Error(`A ${m.type} is recorded by a person`);
  const row = {
    Movement_ID: await nextId(conn, 'Stock_Movement', 'Movement_ID', 'SM', 8),
    Movement_Type: m.type, Quantity: r3(m.qty), Reason: cleanText(m.reason) || null, Note: cleanText(m.note) || null, Movement_Date: now(),
    Batch_ID: m.batchId, Order_ID: m.orderId ?? null,
    ...(byPerson ? personColumns(who) : { Business_Owner_ID: null, Administrator_ID: null, General_Staff_ID: null }),
  };
  mustPass(Stock_Movement, row);
  await conn.query('INSERT INTO Stock_Movement SET ?', [row]);
  return row.Movement_ID;
}

// a delivery: a new batch (received today) and its Restock movement. An empty expiry means it doesn't expire.
export async function receiveBatch(conn: PoolConnection, who: Person, b: {
  ingredientId: string; qty: number; expiry: string | null; poId?: string | null; note?: string | null; reason?: string | null;
}) {
  const qty = r3(b.qty);
  const row = {
    Batch_ID: await nextId(conn, 'Batch', 'Batch_ID', 'B', 7),
    Quantity_Received: qty, Quantity_Remaining: qty, Expiry_Date: b.expiry || null, Received_Date: today(),
    Ingredient_ID: b.ingredientId, PO_ID: b.poId ?? null,
  };
  mustPass(Batch, row);
  await conn.query('INSERT INTO Batch SET ?', [row]);
  await logAudit(conn, who, 'Create', 'Batch', row.Batch_ID, null, row);
  await addMovement(conn, who, { type: 'Restock', qty, batchId: row.Batch_ID, note: b.note, reason: b.reason });
  await syncQuantity(conn, b.ingredientId, who);
  return row.Batch_ID;
}

// The audit line of a stock change, in the same format as an Edit ingredient line: old {Quantity: 9}, new {Quantity: 8,
// Reason: 'Spoiled', Batch: 'Batch #1'} (the audit trail shows "quantity 9 → 8 · Batch #1 · Spoiled"). Wastage, a stock
// count and a delivery write one each, in the transaction of the change. change: how much the stock went up (negative:
// down); it is called after the change, so the quantity before is the one now less the change.
export async function logStockChange(conn: PoolConnection, who: Person, ingredientId: string, change: number, details: Record<string, string>) {
  const [[g]] = await conn.query<any[]>('SELECT Quantity FROM Ingredient WHERE Ingredient_ID = ?', [ingredientId]);
  await logAudit(conn, who, 'Update', 'Ingredient', ingredientId, { Quantity: r3(Number(g.Quantity) - change) }, { Quantity: Number(g.Quantity), ...details });
}

// a delivery, recorded by hand or on a purchase order: a new batch (receiveBatch), and the audit line of the stock
// going up. (The first batch of a new ingredient and a count that found more use receiveBatch alone.)
export async function receiveDelivery(conn: PoolConnection, who: Person, b: Parameters<typeof receiveBatch>[2]) {
  const batchId = await receiveBatch(conn, who, b);
  await logStockChange(conn, who, b.ingredientId, r3(b.qty), { Reason: 'Delivery received', Batch: await batchLabel(conn, batchId) });
  return batchId;
}

// the batches an order can use, locked: not expired, nearest expiry first (no expiry last), oldest first
export async function usableBatches(conn: PoolConnection, ingredientId: string) {
  const [rows] = await conn.query<any[]>(
    `SELECT Batch_ID AS id, Quantity_Remaining AS qty FROM Batch
     WHERE Ingredient_ID = ? AND Quantity_Remaining > 0 AND (Expiry_Date IS NULL OR Expiry_Date >= CURDATE())
     ORDER BY Expiry_Date IS NULL, Expiry_Date, Received_Date, Batch_ID FOR UPDATE`, [ingredientId]);
  return rows as { id: string; qty: number }[];
}

// every batch with stock left, locked, the one that expires first at the top (expired ones included), with its
// number (Batch #2): wastage comes from one of these, and a stock count that found less takes it from these, in this order
export async function allBatches(conn: PoolConnection, ingredientId: string) {
  const [rows] = await conn.query<any[]>(
    `SELECT b.Batch_ID AS id, b.Quantity_Remaining AS qty, ${batchNoSql('b')} AS no FROM Batch b
     WHERE b.Ingredient_ID = ? AND b.Quantity_Remaining > 0
     ORDER BY b.Expiry_Date IS NULL, b.Expiry_Date, b.Received_Date, b.Batch_ID FOR UPDATE`, [ingredientId]);
  return rows as { id: string; qty: number; no: number }[];
}

// take stock out (a Deduction for an order, a Removal otherwise): from the given batches in order, one movement per batch.
// Never more than the batches hold; returns how much was taken.
export async function takeStock(conn: PoolConnection, who: Who, t: {
  type: 'Deduction' | 'Removal'; ingredientId: string; qty: number; batches: { id: string; qty: number }[];
  orderId?: string | null; reason?: string | null; note?: string | null;
}) {
  let left = r3(t.qty), taken = 0;
  for (const b of t.batches) {
    if (left <= 0) break;
    const take = r3(Math.min(b.qty, left));
    if (take <= 0) continue;
    await conn.query('UPDATE Batch SET Quantity_Remaining = ? WHERE Batch_ID = ?', [r3(b.qty - take), b.id]);
    await addMovement(conn, who, { type: t.type, qty: take, batchId: b.id, orderId: t.orderId, reason: t.reason, note: t.note });
    b.qty = r3(b.qty - take);
    left = r3(left - take);
    taken = r3(taken + take);
  }
  await syncQuantity(conn, t.ingredientId, who);
  return taken;
}

// how much an order still has out of each batch (its Deduction movements minus the Return movements already made)
export async function orderTaken(conn: PoolConnection, orderId: string) {
  const [rows] = await conn.query<any[]>(
    `SELECT m.Batch_ID AS batchId, b.Ingredient_ID AS ingredientId,
            SUM(IF(m.Movement_Type = 'Deduction', m.Quantity, -m.Quantity)) AS qty
     FROM Stock_Movement m JOIN Batch b ON b.Batch_ID = m.Batch_ID
     WHERE m.Order_ID = ? AND m.Movement_Type IN ('Deduction', 'Return')
     GROUP BY m.Batch_ID, b.Ingredient_ID HAVING qty > 0`, [orderId]);
  return rows as { batchId: string; ingredientId: string; qty: number }[];
}

// put back everything an order took out, into the same batches (Return movements, recorded by the system;
// `who` is the person whose edit or void caused it, for the audit lines that follow). Returns the ingredients that got stock back.
export async function returnOrderStock(conn: PoolConnection, who: Who, orderId: string) {
  const out = await orderTaken(conn, orderId);
  for (const t of out) {
    await conn.query('UPDATE Batch SET Quantity_Remaining = Quantity_Remaining + ? WHERE Batch_ID = ?', [t.qty, t.batchId]);
    await addMovement(conn, who, { type: 'Return', qty: t.qty, batchId: t.batchId, orderId });
  }
  const ingredients = [...new Set(out.map(t => t.ingredientId))];
  for (const id of ingredients) await syncQuantity(conn, id, who);
  return ingredients;
}

// a stock count: the quantity counted against the system's. Less than the system: a Removal from the batches
// that expire first; more: a Restock into a new batch (its expiry copied from the latest batch if that is still
// ahead and within the 10 years a batch received today can have, otherwise none). Both carry the reason "Count
// correction", with what the person wrote as the note, and the count writes one audit line ("quantity 9 → 7 ·
// Stock count · weekly stock take").
export async function countStock(conn: PoolConnection, who: Person, ingredientId: string, counted: number, note: string) {
  const [[ing]] = await conn.query<any[]>('SELECT Quantity FROM Ingredient WHERE Ingredient_ID = ? FOR UPDATE', [ingredientId]);
  const diff = r3(counted - Number(ing.Quantity));
  if (diff < 0) {
    await takeStock(conn, who, { type: 'Removal', ingredientId, qty: -diff, batches: await allBatches(conn, ingredientId), reason: COUNT_CORRECTION, note });
  } else if (diff > 0) {
    const [[latest]] = await conn.query<any[]>(
      `SELECT IF(Expiry_Date > CURDATE() AND Expiry_Date <= ?, Expiry_Date, NULL) AS expiry FROM Batch WHERE Ingredient_ID = ?
       ORDER BY Received_Date DESC, Batch_ID DESC LIMIT 1`, [lastExpiry(), ingredientId]);
    await receiveBatch(conn, who, { ingredientId, qty: diff, expiry: latest?.expiry ?? null, reason: COUNT_CORRECTION, note });
  }
  if (diff !== 0) await logStockChange(conn, who, ingredientId, diff, { Reason: COUNT_CORRECTION, Note: note });
  return diff;
}
