// Orders come in through the sales feed (server/intake.ts); there is no "record new order" form.
// Here: the order history, the daily sales record, and what people do with an order afterwards:
//   · Complete (anyone): Processing → Completed
//   · Edit (business owner / administrator): new items or quantities with a reason; the old ingredients go back,
//     the new ones come out, the total is worked out again and the order becomes Edited. If the new items can't be
//     made, nothing changes.
//   · Void (business owner / administrator): with a reason; the ingredients go back only if it was still Processing
//     (a completed order was already cooked). A voided order is kept but left out of the sales and reports.
//   · Archive (business owner / administrator): a Completed, Edited or Voided order leaves the active list.
import { Router } from 'express';
import type { PoolConnection } from 'mysql2/promise';
import { db, transaction, logAudit, idOf, ID, changes, recordId, whoSql, Person } from './db';
import { reasonError, linesError, orderTotal, totalError, canComplete, canEdit, canVoid, canArchive, OrderLineInput } from '../shared/orders';
import { isRealDate, cleanText } from '../shared/schemas';
import { MAX_ORDER_ITEMS, type OrderStatus } from '../shared/codes';
import { auditRoute } from './audit';
import { returnOrderStock } from './stock';
import { deductFor, SOLD, nextOrderNo } from './sales';
import { processFeed } from './intake';
import { notify } from './notify';
import { only, MANAGERS } from './roles';

// every route here runs after the sign-in check, so res.locals.user is the signed-in user
const router = Router();
const manage = only(...MANAGERS);

// read the order items from the request: a list of { dishId, qty }
// (qty must be a number or digits like "2"; true, "abc" or a missing qty become NaN and fail the check)
function readLines(body: any): OrderLineInput[] {
  const list = Array.isArray(body.lines) ? body.lines.slice(0, MAX_ORDER_ITEMS + 1) : [];
  const qtyOf = (q: any) => (typeof q === 'number' ? q : typeof q === 'string' && /^\d+$/.test(q.trim()) ? Number(q) : NaN);
  return list.map((l: any) => ({ dishId: typeof l?.dishId === 'string' ? l.dishId : '', qty: qtyOf(l?.qty) }));
}

// load one order of this company and lock it for the rest of the transaction
async function lockOrder(conn: PoolConnection, companyId: string, id: unknown) {
  const [[row]] = await conn.query<any[]>('SELECT * FROM Orders WHERE Order_ID = ? AND Business_Owner_ID = ? FOR UPDATE', [idOf(id, ID.order), companyId]);
  return row ?? null;
}

// change an order's status (and reason), with its audit line
async function setStatus(conn: PoolConnection, who: Person, o: any, next: { Status: OrderStatus; Reason?: string; Total_Amount?: number }) {
  await conn.query('UPDATE Orders SET ? WHERE Order_ID = ?', [next, o.Order_ID]);
  const diff = changes(o, next);
  if (diff) await logAudit(conn, who, 'Update', 'Orders', o.Order_ID, diff.old, diff.new);
}

// ---------- the history ----------

// every order with its items and the ingredients it took out, newest first, and the menu items that can be
// put on an order when editing it
router.get('/', async (req, res) => {
  const companyId = res.locals.user.company_id;
  const [orders] = await db.query<any[]>(
    `SELECT o.Order_ID AS id, o.Order_No AS code, o.Status AS status, o.Reason AS reason, o.Order_Date_Time AS createdAt,
            o.Total_Amount AS total, NOT ${SOLD('o')} AS voided,
            (SELECT ${whoSql('a')} FROM Audit_Log a WHERE a.Table_Name = 'Orders' AND a.Record_ID = o.Order_ID AND a.Action = 'Update'
               AND a.New_Value NOT LIKE '%"By":"System"%' ORDER BY a.Log_ID DESC LIMIT 1) AS byName
     FROM Orders o WHERE o.Business_Owner_ID = ? ORDER BY o.Order_Date_Time DESC, o.Order_No DESC`, [companyId]);
  const [lines] = await db.query<any[]>(
    `SELECT oi.Order_ID AS orderId, oi.Menu_Item_ID AS dishId, m.Item_Name AS name, oi.Unit_Price AS price, oi.Quantity AS qty
     FROM Order_Item oi JOIN Orders o ON o.Order_ID = oi.Order_ID JOIN Menu_Item m ON m.Menu_Item_ID = oi.Menu_Item_ID
     WHERE o.Business_Owner_ID = ? ORDER BY m.Item_Name`, [companyId]);
  // what each order still has out of stock: its Deductions minus its Returns, per ingredient
  const [taken] = await db.query<any[]>(
    `SELECT s.Order_ID AS orderId, i.Ingredient_Name AS name, i.Unit AS unit, SUM(IF(s.Movement_Type = 'Deduction', s.Quantity, -s.Quantity)) AS qty
     FROM Stock_Movement s JOIN Orders o ON o.Order_ID = s.Order_ID JOIN Batch b ON b.Batch_ID = s.Batch_ID JOIN Ingredient i ON i.Ingredient_ID = b.Ingredient_ID
     WHERE o.Business_Owner_ID = ? AND s.Movement_Type IN ('Deduction', 'Return')
     GROUP BY s.Order_ID, i.Ingredient_ID HAVING qty > 0 ORDER BY i.Ingredient_Name`, [companyId]);
  const [dishes] = await db.query<any[]>(
    `SELECT Menu_Item_ID AS id, Item_Name AS name, Selling_Price AS price, Availability_Status = 'Available' AS available
     FROM Menu_Item WHERE Business_Owner_ID = ? AND Status = 'Active' ORDER BY Item_Name`, [companyId]);

  for (const o of orders) {
    o.voided = !!o.voided;
    o.lines = lines.filter(l => l.orderId === o.id).map(({ dishId, name, price, qty }) => ({ dishId, name, price, qty }));
    o.stock = taken.filter(t => t.orderId === o.id).map(({ name, unit, qty }) => ({ name, unit, qty }));
  }
  res.json({ orders, dishes: dishes.map(d => ({ ...d, available: !!d.available })) });
});

// the daily sales record: how many orders and the total sales on one date (voided orders left out)
router.get('/daily', async (req, res) => {
  const date = typeof req.query.date === 'string' && isRealDate(req.query.date) ? req.query.date : '';
  if (!date) return res.status(400).json({ error: 'Choose a date' });
  const [[d]] = await db.query<any[]>(
    `SELECT COUNT(*) AS orders, COALESCE(SUM(o.Total_Amount), 0) AS sales,
            COALESCE((SELECT SUM(oi.Quantity) FROM Order_Item oi JOIN Orders x ON x.Order_ID = oi.Order_ID
                      WHERE x.Business_Owner_ID = ? AND DATE(x.Order_Date_Time) = ? AND ${SOLD('x')}), 0) AS items
     FROM Orders o WHERE o.Business_Owner_ID = ? AND DATE(o.Order_Date_Time) = ? AND ${SOLD('o')}`,
    [res.locals.user.company_id, date, res.locals.user.company_id, date]);
  res.json({ date, orders: Number(d.orders), sales: Number(d.sales), items: Number(d.items) });
});

// ---------- what happens to an order ----------

// complete an order (anyone): Processing → Completed
router.post('/:id/complete', async (req, res) => {
  const user: Person = res.locals.user;
  const result = await transaction(async conn => {
    const o = await lockOrder(conn, user.company_id, req.params.id);
    if (!o || !canComplete(o.Status)) return { error: 'This order has already moved on. Refresh to see its status.' };
    await setStatus(conn, user, o, { Status: 'Completed' });
    return { ok: true, message: `${o.Order_No} completed` };
  });
  if ('error' in result) return res.status(400).json(result);
  res.json(result);
});

// edit an order's items with a reason (business owner / administrator)
router.put('/:id', manage, async (req, res) => {
  const user: Person = res.locals.user;
  const lines = readLines(req.body);
  const reason = typeof req.body.reason === 'string' ? cleanText(req.body.reason) : '';
  try {
    const result = await transaction(async conn => {
      const o = await lockOrder(conn, user.company_id, req.params.id);
      if (!o || !canEdit(o.Status)) return { error: 'This order can no longer be changed.' };
      const [oldLines] = await conn.query<any[]>('SELECT Menu_Item_ID AS dishId, Quantity AS qty, Unit_Price AS price FROM Order_Item WHERE Order_ID = ?', [o.Order_ID]);
      // a new item must be an active menu item; one already on the order may stay at the price it was sold at
      const [active] = await conn.query<any[]>("SELECT Menu_Item_ID AS id, Selling_Price AS price FROM Menu_Item WHERE Business_Owner_ID = ? AND Status = 'Active'", [user.company_id]);
      const price = (id: string) => Number(oldLines.find(l => l.dishId === id)?.price ?? active.find(d => d.id === id)?.price ?? 0);
      const allowed = [...active.map(d => d.id), ...oldLines.map(l => l.dishId)];
      const errors: Record<string, string> = {};
      const r = reasonError(reason);
      if (r) errors.editReason = r;
      const l = linesError(lines, allowed) || totalError(orderTotal(lines.map(x => ({ qty: x.qty, price: price(x.dishId) }))));
      if (l) errors.editLines = l;
      if (Object.keys(errors).length) return { errors };
      const key = (ls: { dishId: string; qty: number }[]) => ls.map(x => `${x.dishId}:${x.qty}`).sort().join(',');
      if (key(oldLines) === key(lines)) return { errors: { editLines: 'Nothing changed · change an item or a quantity, or close without saving' } };

      // the old ingredients go back first, then the new ones come out (all or nothing)
      await returnOrderStock(conn, user, o.Order_ID);
      const short = await deductFor(conn, user, o.Order_ID, lines);
      if (short) throw Object.assign(new Error(short), { field: 'editLines' });

      // the items: removed, changed and added ones, each with its audit line
      for (const old of oldLines.filter(b => !lines.some(x => x.dishId === b.dishId))) {
        const [[row]] = await conn.query<any[]>('SELECT * FROM Order_Item WHERE Order_ID = ? AND Menu_Item_ID = ?', [o.Order_ID, old.dishId]);
        await logAudit(conn, user, 'Delete', 'Order_Item', recordId(o.Order_ID, old.dishId), row, null);
        await conn.query('DELETE FROM Order_Item WHERE Order_ID = ? AND Menu_Item_ID = ?', [o.Order_ID, old.dishId]);
      }
      for (const x of lines) {
        const old = oldLines.find(b => b.dishId === x.dishId), id = recordId(o.Order_ID, x.dishId);
        if (!old) {
          const row = { Order_ID: o.Order_ID, Menu_Item_ID: x.dishId, Quantity: x.qty, Unit_Price: price(x.dishId) };
          await conn.query('INSERT INTO Order_Item SET ?', [row]);
          await logAudit(conn, user, 'Create', 'Order_Item', id, null, row);
        } else if (Number(old.qty) !== x.qty) {
          await conn.query('UPDATE Order_Item SET Quantity = ? WHERE Order_ID = ? AND Menu_Item_ID = ?', [x.qty, o.Order_ID, x.dishId]);
          await logAudit(conn, user, 'Update', 'Order_Item', id, { Quantity: Number(old.qty) }, { Quantity: x.qty });
        }
      }
      const total = orderTotal(lines.map(x => ({ qty: x.qty, price: price(x.dishId) })));
      await setStatus(conn, user, o, { Status: 'Edited', Reason: reason, Total_Amount: total });
      if (user.kind !== 'BO') await notify(conn, { company: user.company_id, type: 'ord', severity: 'n', title: `${o.Order_No} edited by ${user.name.split(' ')[0]}`, body: reason, link: '/orders' });
      return { ok: true, code: o.Order_No, message: `${o.Order_No} updated` };
    });
    if ('error' in result || 'errors' in result) return res.status(400).json(result);
    res.json(result);
  } catch (err: any) {
    // not enough stock for the new items: the transaction was undone, so the order is as it was
    if (err.field) return res.status(400).json({ errors: { [err.field]: err.message } });
    throw err;
  }
});

// void an order with a reason (business owner / administrator)
router.post('/:id/void', manage, async (req, res) => {
  const user: Person = res.locals.user;
  const reason = typeof req.body.reason === 'string' ? cleanText(req.body.reason) : '';
  const error = reasonError(reason);
  if (error) return res.status(400).json({ errors: { voidReason: error } });

  const result = await transaction(async conn => {
    const o = await lockOrder(conn, user.company_id, req.params.id);
    if (!o || !canVoid(o.Status)) return { error: 'This order can no longer be voided.' };
    // a Processing order wasn't made yet, so its ingredients go back; a completed one was
    const returned = o.Status === 'Processing' ? (await returnOrderStock(conn, user, o.Order_ID)).length > 0 : false;
    await setStatus(conn, user, o, { Status: 'Voided', Reason: reason });
    if (user.kind !== 'BO') await notify(conn, { company: user.company_id, type: 'ord', severity: 'r', title: `${o.Order_No} voided by ${user.name.split(' ')[0]}`, body: reason, link: '/orders' });
    return { ok: true, code: o.Order_No, stockReturned: returned, message: `${o.Order_No} voided` };
  });
  if ('error' in result) return res.status(400).json(result);
  res.json(result);
});

// archive a Completed, Edited or Voided order (business owner / administrator)
router.post('/:id/archive', manage, async (req, res) => {
  const user: Person = res.locals.user;
  const result = await transaction(async conn => {
    const o = await lockOrder(conn, user.company_id, req.params.id);
    if (!o || !canArchive(o.Status)) return { error: 'Only a Completed, Edited or Voided order can be archived.' };
    await setStatus(conn, user, o, { Status: 'Archived' });
    return { ok: true, message: `${o.Order_No} archived` };
  });
  if ('error' in result) return res.status(400).json(result);
  res.json(result);
});

// ---------- the sales feed ----------

// what came in through the feed lately, newest first: accepted orders and the ones refused, with why
router.get('/feed', manage, async (req, res) => {
  const [rows] = await db.query<any[]>(
    `SELECT order_no AS orderNo, MIN(ordered_at) AS orderedAt, MAX(status) AS status, MAX(result) AS result,
            COUNT(*) AS lineCount, MAX(COALESCE(processed_at, received_at)) AS at
     FROM order_intake WHERE company_id = ? GROUP BY order_no, status, result ORDER BY at DESC LIMIT 30`, [res.locals.user.company_id]);
  res.json({ feed: rows });
});

// check the waiting lines of the feed now, instead of at the next 10 second tick
router.post('/feed/process', manage, async (req, res) => {
  const company = res.locals.user.company_id;
  const s = await processFeed(company);
  res.json({ accepted: s.accepted.filter(x => x.company === company).length, rejected: s.rejected.filter(x => x.company === company) });
});

// a stand-in for the till: send 1 to 20 orders of the menu items that can be sold now (1 to 3 of 1 to 3 items each,
// at their selling price) into the feed, and process them straight away
router.post('/feed/sample', manage, async (req, res) => {
  const company = res.locals.user.company_id;
  const count = Number(req.body.count);
  if (!Number.isInteger(count) || count < 1 || count > 20) return res.status(400).json({ errors: { sampleCount: 'Choose 1 to 20 orders' } });
  const [items] = await db.query<any[]>(
    "SELECT Menu_Item_ID AS id, Selling_Price AS price FROM Menu_Item WHERE Business_Owner_ID = ? AND Status = 'Active' AND Availability_Status = 'Available'", [company]);
  if (!items.length) return res.status(400).json({ errors: { sampleCount: 'No menu item is available to order · add recipes and stock first' } });
  const pick = <T,>(list: T[], n: number) => [...list].sort(() => Math.random() - 0.5).slice(0, n);
  const rows: any[][] = [];
  for (let k = 0; k < count; k++) {
    const no = await nextOrderNo(db, company, k);
    if (!no) break;
    const at = new Date(Date.now() - (count - k) * 60_000);
    const stamp = `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')} ${at.toTimeString().slice(0, 8)}`;
    for (const it of pick(items, 1 + Math.floor(Math.random() * Math.min(3, items.length)))) {
      rows.push([company, no, stamp, it.id, 1 + Math.floor(Math.random() * 3), it.price]);
    }
  }
  if (rows.length) await db.query('INSERT INTO order_intake (company_id, order_no, ordered_at, menu_item_id, quantity, unit_price) VALUES ?', [rows]);
  const s = await processFeed(company);
  res.json({ accepted: s.accepted.filter(x => x.company === company).length, rejected: s.rejected.filter(x => x.company === company) });
});

// who edited, voided, completed or archived orders, and what the feed brought in, newest first
auditRoute(router, ['Orders', 'Order_Item']);

export default router;
