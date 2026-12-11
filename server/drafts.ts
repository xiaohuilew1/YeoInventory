// Draft purchase orders made by the system: when an active ingredient is at or below its minimum stock level
// and isn't already on an open purchase order, it is added to its supplier's open draft (or a new draft is made),
// so the low ingredients of one supplier are grouped into one draft. The quantity covers the usage forecast over the
// supplier's lead time + 7 days with a safety buffer, less the stock, and is never under twice the minimum less the stock
// (server/forecast.ts; shared/suppliers.ts shows the working). Someone still checks the draft and submits it for approval.
import type { PoolConnection } from 'mysql2/promise';
import { nextId, logAudit, recordId, r2, r3, systemActor, Person } from './db';
import { Purchase_Order, columnErrors, today, dateOf } from '../shared/schemas';
import { suggest } from '../shared/forecast';
import { forecastsOf } from './forecast';
import { MAX_QTY, MAX_PO_LINES, MAX_PO_TOTAL, type PoStatus } from '../shared/codes';
import { notify } from './notify';

// the open statuses: an ingredient on a PO in one of these is already being ordered
export const OPEN: PoStatus[] = ['Draft', 'Awaiting Approval', 'Approved'];

// a date some days after another (YYYY-MM-DD)
export function addDays(iso: string, n: number) {
  const d = new Date(iso + 'T00:00:00');
  d.setDate(d.getDate() + n);
  return dateOf(d);
}

// a new purchase order (Draft) for a supplier, with its audit line; returns the row
export async function createPo(conn: PoolConnection, who: Person, supplier: { id: string; leadDays: number }) {
  const row = {
    PO_ID: await nextId(conn, 'Purchase_Order', 'PO_ID', 'P', 7),
    PO_No: await nextId(conn, 'Purchase_Order', 'PO_No', 'PO', 6, who.company_id),
    PO_Date: today(), Expected_Delivery_Date: addDays(today(), supplier.leadDays), Total_Amount: 0,
    Status: 'Draft', Reason: null, Decision_Date: null, Supplier_ID: supplier.id, Business_Owner_ID: who.company_id,
  };
  const bad = columnErrors(Purchase_Order, row);
  if (Object.keys(bad).length) throw new Error('Purchase_Order row failed its schema: ' + JSON.stringify(bad));
  await conn.query('INSERT INTO Purchase_Order SET ?', [row]);
  await logAudit(conn, who, 'Create', 'Purchase_Order', row.PO_ID, null, row);
  return row;
}

// work a PO's total out again from its lines (Quantity_Ordered × Unit_Price)
export async function retotal(conn: PoolConnection, who: Person, poId: string) {
  const [[po]] = await conn.query<any[]>(
    `SELECT p.Total_Amount AS old, COALESCE(SUM(l.Quantity_Ordered * l.Unit_Price), 0) AS total
     FROM Purchase_Order p LEFT JOIN Purchase_Order_Line l ON l.PO_ID = p.PO_ID WHERE p.PO_ID = ? GROUP BY p.PO_ID`, [poId]);
  const total = r2(Number(po.total));
  if (total !== Number(po.old)) {
    await conn.query('UPDATE Purchase_Order SET Total_Amount = ? WHERE PO_ID = ?', [total, poId]);
    await logAudit(conn, who, 'Update', 'Purchase_Order', poId, { Total_Amount: Number(po.old) }, { Total_Amount: total });
  }
  return total;
}

// put a low ingredient on its supplier's draft (see the top of this file); does nothing when it isn't low,
// is archived, its supplier is archived, or it is already on an open purchase order (a line received on an approved
// purchase order no longer counts: that delivery came)
export async function draftForLow(conn: PoolConnection, ingredientId: string) {
  const [[i]] = await conn.query<any[]>(
    `SELECT i.Ingredient_ID AS id, i.Ingredient_Name AS name, i.Unit AS unit, i.Quantity AS stock, i.Minimum_Stock_Level AS min,
            i.Unit_Price AS price, i.Status AS status, i.Business_Owner_ID AS company,
            s.Supplier_ID AS supplierId, s.Supplier_Name AS supplier, s.Lead_Time_Days AS leadDays, s.Status AS supplierStatus
     FROM Ingredient i JOIN Supplier s ON s.Supplier_ID = i.Supplier_ID WHERE i.Ingredient_ID = ?`, [ingredientId]);
  if (!i || i.status !== 'Active' || i.supplierStatus !== 'Active' || Number(i.stock) > Number(i.min)) return;
  const [[onOrder]] = await conn.query<any[]>(
    `SELECT p.PO_No AS no FROM Purchase_Order_Line l JOIN Purchase_Order p ON p.PO_ID = l.PO_ID
     WHERE l.Ingredient_ID = ? AND p.Status IN (?) AND l.Quantity_Received = 0 LIMIT 1`, [ingredientId, OPEN]);
  if (onOrder) return;

  const system = systemActor(i.company);
  // the forecast quantity: the supplier's lead time + 7 days of cover (the kept forecast, or the weekday average at once;
  // never waits for ARIMA)
  const forecast = (await forecastsOf([i.id])).get(i.id) ?? null;
  const qty = r3(Math.min(MAX_QTY, suggest(forecast, Number(i.stock), Number(i.min), Number(i.leadDays)).qty));
  const lineTotal = qty * Number(i.price);
  if (lineTotal > MAX_PO_TOTAL) return;
  // the supplier's open draft, if it still has room for one more line within the PO total limit
  const [[draft]] = await conn.query<any[]>(
    `SELECT p.PO_ID AS id, p.PO_No AS no, p.Total_Amount AS total, (SELECT COUNT(*) FROM Purchase_Order_Line l WHERE l.PO_ID = p.PO_ID) AS lineCount
     FROM Purchase_Order p WHERE p.Business_Owner_ID = ? AND p.Supplier_ID = ? AND p.Status = 'Draft'
     ORDER BY p.PO_ID DESC LIMIT 1 FOR UPDATE`, [i.company, i.supplierId]);
  const fits = draft && Number(draft.lineCount) < MAX_PO_LINES && Number(draft.total) + lineTotal <= MAX_PO_TOTAL;
  const po = fits ? { PO_ID: draft.id as string, PO_No: draft.no as string } : await createPo(conn, system, { id: i.supplierId, leadDays: Number(i.leadDays) });

  const line = { PO_ID: po.PO_ID, Ingredient_ID: i.id, Quantity_Ordered: qty, Quantity_Received: 0, Unit_Price: Number(i.price) };
  await conn.query('INSERT INTO Purchase_Order_Line SET ?', [line]);
  await logAudit(conn, system, 'Create', 'Purchase_Order_Line', recordId(po.PO_ID, i.id), null, line);
  await retotal(conn, system, po.PO_ID);
  await notify(conn, {
    company: i.company, type: 'po', severity: 'a', title: `${i.name} added to draft ${po.PO_No}`,
    // the key fact first, so a line cut short in the bell still says it
    body: `${qty} ${i.unit} suggested · ${i.supplier}`, link: '/suppliers',
  });
}
