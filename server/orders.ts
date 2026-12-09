import { Router } from 'express';
import type { Pool, PoolConnection } from 'mysql2/promise';
import { db, transaction, logAudit, nextId, idOf, ID, changes, whoSql, Person, MAX_AMOUNT } from './db';
import { needed } from '../shared/menu';
import { editStatuses, reasonError, linesError, orderTotal, OrderLineInput } from '../shared/orders';
import { Order, columnErrors, now } from '../shared/schemas';
import { auditRoute } from './audit';
import { openBatches, takeStock, returnOrderStock, orderTaken } from './stock';
import { notify } from './notify';

// STOCK RULE (kept simple on purpose):
//   · Recording an order (Processing) does not touch stock.
//   · When an order is marked Completed, each ingredient in its dishes' recipes is taken out of stock,
//     oldest usable batch first: one Deduction movement per batch, with the order's id.
//   · If a completed order is later Voided, exactly those amounts go back into those batches (Return movements).
//   · If the items of an order whose stock was taken out are changed (it becomes Amended),
//     the old amounts go back and the new amounts are taken out.
//   · If the shelf has less than the recipe says, we take what is there (a Deduction never exceeds the stock left).

// every route here runs after the sign-in check, so res.locals.user is the signed-in user
const router = Router();

// Order.Total_Amount holds up to RM 99,999,999.99
const TOO_BIG = 'The total can’t be above RM 99,999,999.99';

// an order is read-only once it is Voided or Archived, or is from an earlier year
const isArchived = (at: string) => Number(at.slice(0, 4)) < new Date().getFullYear();
const readOnly = (o: { Status: string; Order_Date_Time: string }) => o.Status === 'Voided' || o.Status === 'Archived' || isArchived(o.Order_Date_Time);

// An order belongs to the shop in its own Business_Owner_ID column; every query here filters on it.

// read the order items from the request: a list of { dishId, qty }
// (qty must be a number or digits like "2"; true, "abc" or a missing qty become NaN and fail the check)
function readLines(body: any): OrderLineInput[] {
  const list = Array.isArray(body.lines) ? body.lines.slice(0, 50) : [];
  const qtyOf = (q: any) => (typeof q === 'number' ? q : typeof q === 'string' && /^\d+$/.test(q.trim()) ? Number(q) : NaN);
  return list.map((l: any) => ({ dishId: typeof l?.dishId === 'string' ? l.dishId : '', qty: qtyOf(l?.qty) }));
}

// menu items that can go on an order: this shop's, not archived
async function activeDishes(companyId: string) {
  const [rows] = await db.query<any[]>(
    "SELECT Menu_Item_ID AS id, Item_Name AS name, Selling_Price AS price FROM Menu_Item WHERE Business_Owner_ID = ? AND Status = 'Active' ORDER BY Item_Name", [companyId]);
  return rows as { id: string; name: string; price: number }[];
}

// how much of each ingredient these order lines use, in the ingredient's own unit
async function ingredientNeeds(conn: Pool | PoolConnection, lines: { dishId: string; qty: number }[]) {
  const need = new Map<string, number>();
  if (!lines.length) return need;
  const [recipe] = await conn.query<any[]>(
    `SELECT r.Menu_Item_ID AS dishId, r.Ingredient_ID AS ingredientId, r.Quantity_Per_Serving AS qty, r.Unit AS unit, i.Unit AS ingUnit
     FROM Recipe_Line r JOIN Ingredient i ON i.Ingredient_ID = r.Ingredient_ID WHERE r.Menu_Item_ID IN (?)`, [lines.map(l => l.dishId)]);
  for (const l of lines) {
    for (const r of recipe.filter(x => x.dishId === l.dishId)) {
      need.set(r.ingredientId, (need.get(r.ingredientId) ?? 0) + needed(r, { unit: r.ingUnit }) * l.qty);
    }
  }
  return need;
}

// take the recipe amounts of these lines out of stock, oldest usable batch first (Deduction movements)
async function deduct(conn: PoolConnection, who: Person, orderId: string, lines: { dishId: string; qty: number }[]) {
  for (const [ingredientId, amount] of await ingredientNeeds(conn, lines)) {
    await takeStock(conn, who, { type: 'Deduction', ingredientId, qty: amount, batches: await openBatches(conn, ingredientId), orderId });
  }
}

// save the order's items, changing only what differs (a dish already on it keeps its old price), each with its audit line
async function saveItems(conn: PoolConnection, who: Person, orderId: string, lines: OrderLineInput[], dishes: { id: string; price: number }[]) {
  const [before] = await conn.query<any[]>('SELECT * FROM Order_Item WHERE Order_ID = ?', [orderId]);
  for (const old of before.filter(b => !lines.some(l => l.dishId === b.Menu_Item_ID))) {
    await logAudit(conn, who, 'Delete', 'Order_Item', `${orderId}/${old.Menu_Item_ID}`, old, null);
    await conn.query('DELETE FROM Order_Item WHERE Order_ID = ? AND Menu_Item_ID = ?', [orderId, old.Menu_Item_ID]);
  }
  for (const l of lines) {
    const old = before.find(b => b.Menu_Item_ID === l.dishId), key = `${orderId}/${l.dishId}`;
    if (!old) {
      const row = { Order_ID: orderId, Menu_Item_ID: l.dishId, Quantity: l.qty, Unit_Price: dishes.find(d => d.id === l.dishId)!.price };
      await conn.query('INSERT INTO Order_Item SET ?', [row]);
      await logAudit(conn, who, 'Create', 'Order_Item', key, null, row);
    } else if (old.Quantity !== l.qty) {
      await conn.query('UPDATE Order_Item SET Quantity = ? WHERE Order_ID = ? AND Menu_Item_ID = ?', [l.qty, orderId, l.dishId]);
      await logAudit(conn, who, 'Update', 'Order_Item', key, { Quantity: old.Quantity }, { Quantity: l.qty });
    }
  }
  // the order's Total_Amount: Quantity × Unit_Price of its items
  const [items] = await conn.query<any[]>('SELECT Quantity AS qty, Unit_Price AS price FROM Order_Item WHERE Order_ID = ?', [orderId]);
  return orderTotal(items);
}

// load one order of this shop and lock it for the rest of the transaction
async function lockOrder(conn: PoolConnection, companyId: string, id: unknown) {
  const [[row]] = await conn.query<any[]>('SELECT * FROM `Order` WHERE Order_ID = ? AND Business_Owner_ID = ? FOR UPDATE', [idOf(id, ID.order), companyId]);
  return row ?? null;
}

// ---------- the register ----------

// every order with its items and stock, plus the menu items that can be ordered
router.get('/', async (req, res) => {
  const companyId = res.locals.user.company_id;
  // who recorded it comes from the order's Create line in the audit trail
  const [orders] = await db.query<any[]>(
    `SELECT o.Order_ID AS id, o.Order_No AS code, o.Status AS status, o.Reason AS reason, o.Order_Date_Time AS createdAt,
            o.Total_Amount AS total,
            (SELECT ${whoSql('a')} FROM Audit_Log a WHERE a.Table_Name = 'Order' AND a.Record_ID = o.Order_ID AND a.Action = 'Create' LIMIT 1) AS byName,
            COALESCE((SELECT SUM(IF(m.Movement_Type = 'Deduction', m.Quantity, -m.Quantity)) FROM Stock_Movement m
                      WHERE m.Order_ID = o.Order_ID AND m.Movement_Type IN ('Deduction', 'Return')), 0) > 0 AS deducted
     FROM \`Order\` o WHERE o.Business_Owner_ID = ? ORDER BY o.Order_No DESC`, [companyId]);
  const [lines] = await db.query<any[]>(
    `SELECT oi.Order_ID AS orderId, oi.Menu_Item_ID AS dishId, m.Item_Name AS name, oi.Unit_Price AS price, oi.Quantity AS qty
     FROM Order_Item oi JOIN \`Order\` o ON o.Order_ID = oi.Order_ID JOIN Menu_Item m ON m.Menu_Item_ID = oi.Menu_Item_ID
     WHERE o.Business_Owner_ID = ? ORDER BY m.Item_Name`, [companyId]);
  const [taken] = await db.query<any[]>(
    `SELECT s.Order_ID AS orderId, i.Ingredient_Name AS name, i.Unit AS unit, SUM(IF(s.Movement_Type = 'Deduction', s.Quantity, -s.Quantity)) AS qty
     FROM Stock_Movement s JOIN \`Order\` o ON o.Order_ID = s.Order_ID JOIN Ingredient i ON i.Ingredient_ID = s.Ingredient_ID
     WHERE o.Business_Owner_ID = ? AND s.Movement_Type IN ('Deduction', 'Return') GROUP BY s.Order_ID, s.Ingredient_ID HAVING qty > 0 ORDER BY i.Ingredient_Name`, [companyId]);
  const [ingredients] = await db.query<any[]>('SELECT Ingredient_ID AS id, Ingredient_Name AS name, Unit AS unit FROM Ingredient WHERE Business_Owner_ID = ?', [companyId]);

  for (const o of orders) {
    o.deducted = !!o.deducted;
    o.lines = lines.filter(l => l.orderId === o.id).map(({ dishId, name, price, qty }) => ({ dishId, name, price, qty }));
    // stock: what was taken out, or (not completed yet) what the recipes will take
    if (o.deducted) {
      o.stock = taken.filter(t => t.orderId === o.id).map(({ name, unit, qty }) => ({ name, unit, qty }));
    } else {
      const need = await ingredientNeeds(db, o.status === 'Voided' ? [] : o.lines);
      o.stock = [...need].map(([id, qty]) => ({ ...ingredients.find(i => i.id === id), qty }));
    }
  }
  res.json({ orders, dishes: await activeDishes(companyId) });
});

// record a new order as Processing
router.post('/', async (req, res) => {
  const user = res.locals.user;
  const lines = readLines(req.body);
  const dishes = await activeDishes(user.company_id);
  const error = linesError(lines, dishes.map(d => d.id))
    || (orderTotal(lines.map(l => ({ qty: l.qty, price: dishes.find(d => d.id === l.dishId)!.price }))) > MAX_AMOUNT ? TOO_BIG : '');
  if (error) return res.status(400).json({ error });

  const saved = await transaction(async conn => {
    // the next order number of this shop, ORD-0001 … (locking the shop's row makes a second order wait its turn)
    await conn.query('SELECT 1 FROM Business_Owner WHERE Business_Owner_ID = ? FOR UPDATE', [user.company_id]);
    const [[last]] = await conn.query<any[]>(
      'SELECT MAX(CAST(SUBSTRING(Order_No, 5) AS UNSIGNED)) AS n FROM `Order` WHERE Business_Owner_ID = ?', [user.company_id]);
    if (Number(last.n ?? 0) >= 9999) throw new Error('No order numbers left (ORD-9999 was the last one)');
    const row = {
      Order_ID: await nextId(conn, 'Order', 'Order_ID', 'O', 7),
      Order_No: 'ORD-' + String(Number(last.n ?? 0) + 1).padStart(4, '0'),
      Order_Date_Time: now(), Total_Amount: orderTotal(lines.map(l => ({ qty: l.qty, price: dishes.find(d => d.id === l.dishId)!.price }))),
      Status: 'Processing', Reason: null, Business_Owner_ID: user.company_id,
    };
    const bad = columnErrors(Order, { ...row, Reason: '' });
    if (Object.keys(bad).length) throw new Error('Order row failed its schema: ' + JSON.stringify(bad));
    await conn.query('INSERT INTO `Order` SET ?', [row]);
    await logAudit(conn, user, 'Create', 'Order', row.Order_ID, null, row);
    await saveItems(conn, user, row.Order_ID, lines, dishes);
    return { id: row.Order_ID, code: row.Order_No };
  });
  res.json(saved);
});

// edit an order: items, quantities, status, with a reason
router.put('/:id', async (req, res) => {
  const user = res.locals.user;
  const lines = readLines(req.body);
  const reason = typeof req.body.reason === 'string' ? req.body.reason.trim() : '';
  const status = String(req.body.status ?? '');
  const dishes = await activeDishes(user.company_id);

  const result = await transaction(async conn => {
    const o = await lockOrder(conn, user.company_id, req.params.id);
    if (!o || readOnly(o)) return { error: 'This order can no longer be changed.' };
    const [oldLines] = await conn.query<any[]>('SELECT Menu_Item_ID AS dishId, Quantity AS qty, Unit_Price AS price FROM Order_Item WHERE Order_ID = ?', [o.Order_ID]);

    // dishes already on the order may stay even if they were archived since (at their old price)
    const allowed = [...dishes.map(d => d.id), ...oldLines.map(l => l.dishId)];
    const price = (id: string) => oldLines.find(l => l.dishId === id)?.price ?? dishes.find(d => d.id === id)?.price ?? 0;
    const error = reasonError(reason) || linesError(lines, allowed) || (editStatuses.includes(status as any) ? '' : 'Choose a status')
      || (orderTotal(lines.map(l => ({ qty: l.qty, price: price(l.dishId) }))) > MAX_AMOUNT ? TOO_BIG : '');
    if (error) return { error };

    // if the items changed, the order becomes Amended
    const key = (ls: { dishId: string; qty: number }[]) => ls.map(l => `${l.dishId}:${l.qty}`).sort().join(',');
    const changed = key(oldLines) !== key(lines);
    const next = changed ? 'Amended' : status;

    // stock: re-calculate a completed order whose items changed, or take it out now that it is completed
    let deducted = (await orderTaken(conn, o.Order_ID)).length > 0, stockChanged = false;
    if (deducted && changed) {
      await returnOrderStock(conn, user, o.Order_ID);
      await deduct(conn, user, o.Order_ID, lines);
      stockChanged = true;
    } else if (!deducted && next === 'Completed') {
      await deduct(conn, user, o.Order_ID, lines);
      deducted = stockChanged = true;
    }

    const prices = [...oldLines, ...dishes.filter(d => !oldLines.some(l => l.dishId === d.id)).map(d => ({ dishId: d.id, price: d.price }))];
    const total = await saveItems(conn, user, o.Order_ID, lines, prices.map(p => ({ id: p.dishId, price: p.price })));
    const after = { Status: next, Reason: reason, Total_Amount: total };
    await conn.query('UPDATE `Order` SET ? WHERE Order_ID = ?', [after, o.Order_ID]);
    const diff = changes(o, after);
    if (diff) await logAudit(conn, user, 'Update', 'Order', o.Order_ID, diff.old, diff.new);
    if (user.kind !== 'BO') await notify(conn, { company: user.company_id, type: 'ord', severity: 'n', title: `${o.Order_No} edited by ${user.name.split(' ')[0]}`, body: reason, link: '/orders' });
    return { code: o.Order_No, status: next, stockChanged };
  });
  if ('error' in result) return res.status(400).json(result);
  res.json(result);
});

// void an order (with a reason): it leaves the sales, and stock it took out goes back
router.post('/:id/void', async (req, res) => {
  const user = res.locals.user;
  const reason = typeof req.body.reason === 'string' ? req.body.reason.trim() : '';
  const error = reasonError(reason);
  if (error) return res.status(400).json({ errors: { voidReason: error } });

  const result = await transaction(async conn => {
    const o = await lockOrder(conn, user.company_id, req.params.id);
    if (!o || readOnly(o)) return { error: 'This order can no longer be voided.' };
    const returned = await returnOrderStock(conn, user, o.Order_ID);
    await conn.query("UPDATE `Order` SET Status = 'Voided', Reason = ? WHERE Order_ID = ?", [reason, o.Order_ID]);
    await logAudit(conn, user, 'Update', 'Order', o.Order_ID, { Status: o.Status, Reason: o.Reason }, { Status: 'Voided', Reason: reason });
    if (user.kind !== 'BO') await notify(conn, { company: user.company_id, type: 'ord', severity: 'r', title: `${o.Order_No} voided by ${user.name.split(' ')[0]}`, body: reason, link: '/orders' });
    return { code: o.Order_No, stockReturned: returned };
  });
  if ('error' in result) return res.status(400).json(result);
  res.json(result);
});

// who recorded, edited or voided orders, newest first
auditRoute(router, ['Order', 'Order_Item']);

export default router;
