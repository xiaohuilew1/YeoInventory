import { Router } from 'express';
import { db, transaction, logAudit, nextId, idOf, ID, r2, r3, changes, whoSql, batchNoSql, MAX_QTY, type Person } from './db';
import { readForm, hasErrors, Form, cleanText, noSpaces } from '../shared/validate';
import { checkIngredient, cleanIngredient, checkReceive, checkRemove, checkCount, removalReason, fmtQty } from '../shared/ingredients';
import { listRoutes, listItems, type ListOptions } from './common';
import { auditRoute } from './audit';
import { receiveBatch, receiveDelivery, takeStock, countStock, allBatches, logStockChange } from './stock';
import { checkLow } from './notify';
import { draftForLow } from './drafts';
import { only, MANAGERS } from './roles';
import { Refused, lockPo, poLines, isWaiting, receivePoLine, finishPo } from './receive';

// every route here runs after the sign-in check, so res.locals.user is the signed-in user.
// Everyone records deliveries, wastage and stock counts; the business owner and administrators manage the register.
const router = Router();
const manage = only(...MANAGERS);

const CATEGORIES: ListOptions = {
  type: 'Ingredient', table: 'Ingredient', idColumn: 'Ingredient_ID', column: 'Category', noun: 'category', path: '/categories',
  plural: n => (n === 1 ? 'ingredient' : 'ingredients'), idPattern: ID.ingredient,
};
const LOCATIONS: ListOptions = { ...CATEGORIES, type: 'Location', column: 'Storage_Location', noun: 'location', path: '/locations' };

// general staff don't see purchase orders: a purchase order number in a batch or a movement note reads "Delivery"
const hidePo = (text: string | null) => text && text.replace(/\bPO\d+\b/g, 'Delivery');

// load one ingredient of this company (null when it doesn't exist)
async function findIngredient(companyId: string, id: unknown) {
  const [[row]] = await db.query<any[]>('SELECT * FROM Ingredient WHERE Ingredient_ID = ? AND Business_Owner_ID = ?', [idOf(id, ID.ingredient), companyId]);
  return row ?? null;
}

// what an ingredient is used by: batches, recipe lines, purchase order lines, active menu items, and the stock
// movements that aren't deliveries (wastage, counts, orders)
async function usage(ingredientId: string) {
  const [[u]] = await db.query<any[]>(
    `SELECT (SELECT COUNT(*) FROM Batch WHERE Ingredient_ID = ?) AS batches,
            (SELECT COUNT(*) FROM Recipe_Line WHERE Ingredient_ID = ?) AS recipes,
            (SELECT COUNT(*) FROM Recipe_Line r JOIN Menu_Item m ON m.Menu_Item_ID = r.Menu_Item_ID
              WHERE r.Ingredient_ID = ? AND m.Status = 'Active') AS activeItems,
            (SELECT COUNT(*) FROM Purchase_Order_Line WHERE Ingredient_ID = ?) AS pos,
            (SELECT COUNT(*) FROM Stock_Movement m JOIN Batch b ON b.Batch_ID = m.Batch_ID
              WHERE b.Ingredient_ID = ? AND m.Movement_Type <> 'Restock') AS used`, Array(5).fill(ingredientId));
  return { batches: Number(u.batches), recipes: Number(u.recipes), activeItems: Number(u.activeItems), pos: Number(u.pos), used: Number(u.used) };
}

// the lists the add / edit check needs: other names, categories, suppliers, locations, and whether the unit is fixed
async function formContext(companyId: string, editing?: { id: string; unit: string }) {
  const [names] = await db.query<any[]>(
    'SELECT LOWER(Ingredient_Name) AS n FROM Ingredient WHERE Business_Owner_ID = ? AND Ingredient_ID <> ?', [companyId, editing?.id ?? '']);
  const [suppliers] = await db.query<any[]>("SELECT Supplier_ID AS id FROM Supplier WHERE Business_Owner_ID = ? AND Status = 'Active'", [companyId]);
  const u = editing ? await usage(editing.id) : null;
  return {
    editing: !!editing,
    names: names.map(r => r.n),
    categories: (await listItems(CATEGORIES, companyId)).map(c => c.name),
    supplierIds: suppliers.map(r => r.id),
    locations: (await listItems(LOCATIONS, companyId)).map(c => c.name),
    unitLocked: !!u && (u.batches > 0 || u.recipes > 0 || u.pos > 0),
    unit: editing?.unit,
  };
}

// the Ingredient columns a form fills in (quantities keep 3 decimals, money 2; a supplier is always chosen).
// The form arrives cleaned (see cleanIngredient): text with one space between words, numbers without spaces.
const columnsOf = (f: Form) => ({
  Ingredient_Name: cleanText(f.aName),
  Category: cleanText(f.aCat),
  Unit: cleanText(f.aUnit),
  Minimum_Stock_Level: r3(Number(noSpaces(f.aMin))),
  Unit_Price: r2(Number(noSpaces(f.aCost))),
  Storage_Location: cleanText(f.aLoc),
  Supplier_ID: cleanText(f.aSup),
});

// ---------- the register ----------

// everything the page shows: ingredients with their batches and expiry, the company's lists, the active suppliers
router.get('/', async (req, res) => {
  const user: Person = res.locals.user, companyId = user.company_id;
  const [ingredients] = await db.query<any[]>(
    `SELECT i.Ingredient_ID AS id, i.Ingredient_Name AS name, i.Unit AS unit, i.Quantity AS qty,
            i.Minimum_Stock_Level AS min, i.Unit_Price AS cost, i.Storage_Location AS location, i.Category AS category,
            i.Supplier_ID AS supplierId, s.Supplier_Name AS supplier, i.Status = 'Archived' AS archived,
            EXISTS (SELECT 1 FROM Batch b WHERE b.Ingredient_ID = i.Ingredient_ID)
              OR EXISTS (SELECT 1 FROM Recipe_Line r WHERE r.Ingredient_ID = i.Ingredient_ID)
              OR EXISTS (SELECT 1 FROM Purchase_Order_Line l WHERE l.Ingredient_ID = i.Ingredient_ID) AS unitLocked,
            NOT EXISTS (SELECT 1 FROM Recipe_Line r WHERE r.Ingredient_ID = i.Ingredient_ID)
              AND NOT EXISTS (SELECT 1 FROM Purchase_Order_Line l WHERE l.Ingredient_ID = i.Ingredient_ID)
              AND NOT EXISTS (SELECT 1 FROM Stock_Movement m JOIN Batch b ON b.Batch_ID = m.Batch_ID
                              WHERE b.Ingredient_ID = i.Ingredient_ID AND m.Movement_Type <> 'Restock') AS canDelete,
            (SELECT COUNT(*) FROM Recipe_Line r JOIN Menu_Item m ON m.Menu_Item_ID = r.Menu_Item_ID
              WHERE r.Ingredient_ID = i.Ingredient_ID AND m.Status = 'Active') AS activeItems
     FROM Ingredient i JOIN Supplier s ON s.Supplier_ID = i.Supplier_ID
     WHERE i.Business_Owner_ID = ? ORDER BY i.Ingredient_Name`, [companyId]);
  // the batches with stock left, each with its number ("Batch #2") and the purchase order it came on (PO000004)
  const [batches] = await db.query<any[]>(
    `SELECT b.Batch_ID AS id, ${batchNoSql('b')} AS no, b.Ingredient_ID AS ingredientId, b.Received_Date AS received,
            b.Expiry_Date AS expires, b.Quantity_Received AS received_qty, b.Quantity_Remaining AS qty, p.PO_No AS poNo
     FROM Batch b JOIN Ingredient i ON i.Ingredient_ID = b.Ingredient_ID LEFT JOIN Purchase_Order p ON p.PO_ID = b.PO_ID
     WHERE i.Business_Owner_ID = ? AND b.Quantity_Remaining > 0
     ORDER BY b.Expiry_Date IS NULL, b.Expiry_Date, b.Received_Date, b.Batch_ID`, [companyId]);
  const [suppliers] = await db.query<any[]>(
    "SELECT Supplier_ID AS id, Supplier_Name AS name FROM Supplier WHERE Business_Owner_ID = ? AND Status = 'Active' ORDER BY Supplier_Name", [companyId]);
  // the approved purchase order lines still waiting for their delivery, earliest expected first (the "Receive now" cards
  // of Update stock). General staff don't see purchase orders, so they don't get them.
  const managing = MANAGERS.includes(user.kind);
  const [waiting] = managing ? await db.query<any[]>(
    `SELECT l.Ingredient_ID AS ingredientId, p.PO_ID AS poId, p.PO_No AS poNo, s.Supplier_Name AS supplier,
            l.Quantity_Ordered AS qty, p.Expected_Delivery_Date AS expected
     FROM Purchase_Order_Line l JOIN Purchase_Order p ON p.PO_ID = l.PO_ID JOIN Supplier s ON s.Supplier_ID = p.Supplier_ID
     WHERE p.Business_Owner_ID = ? AND p.Status = 'Approved' AND l.Quantity_Received = 0
     ORDER BY p.Expected_Delivery_Date, p.PO_No`, [companyId]) : [[] as any[]];

  // give each ingredient its batches with stock left (the one that expires first sets the expiry status); a used-up
  // batch is no longer listed
  for (const g of ingredients) {
    g.archived = !!g.archived;
    g.unitLocked = !!g.unitLocked;
    g.canDelete = !!g.canDelete;
    g.activeItems = Number(g.activeItems);
    g.batches = batches.filter(b => b.ingredientId === g.id).map(b => ({ ...b, no: Number(b.no), poNo: managing ? b.poNo : hidePo(b.poNo) }));
    g.expiry = g.batches.find((b: any) => b.expires)?.expires ?? null;
    if (managing) g.approvedPos = waiting.filter(w => w.ingredientId === g.id).map(({ ingredientId, ...w }) => w);
  }
  res.json({
    ingredients, suppliers,
    categories: await listItems(CATEGORIES, companyId),
    locations: await listItems(LOCATIONS, companyId),
  });
});

// register an ingredient; a quantity above 0 comes in as its first batch
router.post('/', manage, async (req, res) => {
  const user: Person = res.locals.user;
  const f = cleanIngredient(readForm(req.body));
  const errors = checkIngredient(f, await formContext(user.company_id));
  if (hasErrors(errors)) return res.status(400).json({ errors });

  const id = await transaction(async conn => {
    // the ingredient starts at 0; its first batch brings the stock in
    const row = { Ingredient_ID: await nextId(conn, 'Ingredient', 'Ingredient_ID', 'I', 4), ...columnsOf(f), Quantity: 0, Status: 'Active', Business_Owner_ID: user.company_id };
    await conn.query('INSERT INTO Ingredient SET ?', [row]);
    await logAudit(conn, user, 'Create', 'Ingredient', row.Ingredient_ID, null, row);
    if (Number(f.aQty) > 0) {
      await receiveBatch(conn, user, { ingredientId: row.Ingredient_ID, qty: Number(f.aQty), expiry: f.aExp?.trim() || null, note: 'First batch' });
    } else {
      // nothing in stock yet: it is already low, so it gets an alert and goes on a draft purchase order
      await checkLow(conn, row.Ingredient_ID);
      await draftForLow(conn, row.Ingredient_ID);
    }
    return row.Ingredient_ID;
  });
  res.json({ id, message: 'Ingredient added to the inventory' });
});

// edit an ingredient's details (stock changes go through receive, wastage and stock count)
router.put('/:id', manage, async (req, res) => {
  const user: Person = res.locals.user;
  const old = await findIngredient(user.company_id, req.params.id);
  if (!old) return res.status(404).json({ error: 'That ingredient no longer exists.' });
  const f = cleanIngredient(readForm(req.body));
  const errors = checkIngredient(f, await formContext(user.company_id, { id: old.Ingredient_ID, unit: old.Unit }));
  if (hasErrors(errors)) return res.status(400).json({ errors });

  await transaction(async conn => {
    const next = columnsOf(f);
    await conn.query('UPDATE Ingredient SET ? WHERE Ingredient_ID = ?', [next, old.Ingredient_ID]);
    const diff = changes(old, next);
    if (diff) await logAudit(conn, user, 'Update', 'Ingredient', old.Ingredient_ID, diff.old, diff.new);
    // a new minimum or supplier can make it low, or put it on another supplier's draft
    await checkLow(conn, old.Ingredient_ID);
    await draftForLow(conn, old.Ingredient_ID);
  });
  res.json({ ok: true, message: 'Ingredient updated' });
});

// archive (Status "Archived": hidden from the register and from recipes) or restore (Status "Active").
// Archiving waits until nothing is left in stock and no active menu item's recipe uses it. Any other action (receive,
// remove, count) skips this route before the role check: those routes below are for every role.
const archiving = (req: any, res: any, next: (to?: 'route') => void) => next(['archive', 'restore'].includes(req.params.action) ? undefined : 'route');
router.post('/:id/:action', archiving, manage, async (req, res) => {
  const { action } = req.params;
  const user: Person = res.locals.user;
  const g = await findIngredient(user.company_id, req.params.id);
  if (!g) return res.status(404).json({ error: 'That ingredient no longer exists.' });
  if (action === 'archive') {
    const u = await usage(g.Ingredient_ID);
    if (Number(g.Quantity) > 0) return res.status(400).json({ error: `${g.Ingredient_Name} still has ${fmtQty(g.Quantity)} ${g.Unit} in stock · use it up or record it as wastage first` });
    if (u.activeItems) return res.status(400).json({ error: `${g.Ingredient_Name} is in the recipe of ${u.activeItems} active menu ${u.activeItems === 1 ? 'item' : 'items'} · remove it from ${u.activeItems === 1 ? 'that recipe' : 'those recipes'} first` });
  }
  const status = action === 'archive' ? 'Archived' : 'Active';
  await transaction(async conn => {
    await conn.query('UPDATE Ingredient SET Status = ? WHERE Ingredient_ID = ?', [status, g.Ingredient_ID]);
    if (g.Status !== status) await logAudit(conn, user, 'Update', 'Ingredient', g.Ingredient_ID, { Status: g.Status }, { Status: status });
    if (status === 'Active') { await checkLow(conn, g.Ingredient_ID); await draftForLow(conn, g.Ingredient_ID); }
  });
  res.json({ ok: true, message: action === 'archive'
    ? `${g.Ingredient_Name} moved to Archived. Find it under the Archived filter.`
    : `${g.Ingredient_Name} restored to the inventory` });
});

// remove an ingredient that was never used: no recipe, no purchase order, no stock out of it (only deliveries in).
// Anything else is archived instead, so its history stays.
router.delete('/:id', manage, async (req, res) => {
  const user: Person = res.locals.user;
  const g = await findIngredient(user.company_id, req.params.id);
  if (!g) return res.status(404).json({ error: 'That ingredient no longer exists.' });
  const u = await usage(g.Ingredient_ID);
  if (u.recipes) return res.status(400).json({ error: `${g.Ingredient_Name} is in a menu item’s recipe · remove it there first, or archive it` });
  if (u.pos || u.used) return res.status(400).json({ error: `${g.Ingredient_Name} is on past orders or purchase orders · archive it instead` });

  await transaction(async conn => {
    // its deliveries go with it; each batch is logged while it still exists, then removed
    const [batches] = await conn.query<any[]>('SELECT * FROM Batch WHERE Ingredient_ID = ? FOR UPDATE', [g.Ingredient_ID]);
    if (batches.length) await conn.query('DELETE FROM Stock_Movement WHERE Batch_ID IN (?)', [batches.map(b => b.Batch_ID)]);
    for (const b of batches) await logAudit(conn, user, 'Delete', 'Batch', b.Batch_ID, b, null);
    await conn.query('DELETE FROM Batch WHERE Ingredient_ID = ?', [g.Ingredient_ID]);
    await logAudit(conn, user, 'Delete', 'Ingredient', g.Ingredient_ID, g, null);
    await conn.query('DELETE FROM Ingredient WHERE Ingredient_ID = ?', [g.Ingredient_ID]);
  });
  res.json({ ok: true, message: `${g.Ingredient_Name} removed from the inventory` });
});

// ---------- daily work (every role) ----------

// receive a delivery: a new batch with its own expiry date (or none), a Restock movement. With adjPo ("Receive now"
// on an approved purchase order; the business owner and administrators only) it is this ingredient's line on that
// purchase order, received in the same transaction as the purchase order (see server/receive.ts)
router.post('/:id/receive', async (req, res) => {
  const user: Person = res.locals.user;
  const g = await findIngredient(user.company_id, req.params.id);
  if (!g) return res.status(404).json({ error: 'That ingredient no longer exists.' });
  if (g.Status === 'Archived') return res.status(400).json({ error: `${g.Ingredient_Name} is archived · restore it first` });
  const f = cleanIngredient(readForm(req.body));
  if (!f.adjPo) {
    const errors = checkReceive(f);
    // the stock after the delivery must still fit Ingredient.Quantity (up to 9,999,999.999)
    if (!errors.adjQty && r3(Number(g.Quantity) + Number(f.adjQty)) > MAX_QTY) errors.adjQty = `Stock can’t go above 9,999,999.999 ${g.Unit}`;
    if (hasErrors(errors)) return res.status(400).json({ errors });
    const batch = await transaction(conn => receiveDelivery(conn, user, { ingredientId: g.Ingredient_ID, qty: Number(f.adjQty), expiry: f.adjExp?.trim() || null, note: f.adjNote?.trim() }));
    return res.json({ ok: true, batch, message: `Delivery received · new batch added to ${g.Ingredient_Name}` });
  }

  // general staff don't see purchase orders: they record a delivery by hand
  if (!MANAGERS.includes(user.kind)) return res.status(403).json({ error: 'Only the business owner or an administrator can receive a purchase order.' });
  try {
    const result = await transaction(async conn => {
      // the purchase order must be this company's, approved, with a line for this ingredient that is still waiting
      const po = await lockPo(conn, user.company_id, f.adjPo);
      const lines = po ? await poLines(conn, po.PO_ID) : [];
      const line = lines.find(l => l.Ingredient_ID === g.Ingredient_ID);
      if (po && line && (po.Status === 'Received' || !isWaiting(line))) throw new Refused(`${po.PO_No} was already received for ${g.Ingredient_Name}`);
      if (!po || !line || po.Status !== 'Approved') throw new Refused('This purchase order has already moved on. Refresh to see its status.');

      // a quantity above 0, not more than ordered, that still fits Ingredient.Quantity
      const errors = checkReceive(f, { qty: Number(line.Quantity_Ordered), unit: line.unit });
      if (!errors.adjQty && r3(Number(line.stock) + Number(f.adjQty)) > MAX_QTY) errors.adjQty = `Stock can’t go above 9,999,999.999 ${g.Unit}`;
      if (hasErrors(errors)) return { errors };

      await receivePoLine(conn, user, po, line, Number(f.adjQty), f.adjExp || null, f.adjNote);
      const waiting = lines.filter(l => l !== line && isWaiting(l)).length;
      if (!waiting) await finishPo(conn, user, po, lines);
      return { ok: true, message: waiting
        ? `Stock updated · ${lines.length - waiting} of ${lines.length} items of ${po.PO_No} received`
        : `Stock updated · ${po.PO_No} marked as received` };
    });
    if ('errors' in result) return res.status(400).json(result);
    res.json(result);
  } catch (err) {
    if (err instanceof Refused) return res.status(400).json({ error: err.message, adjPo: true });
    throw err;
  }
});

// record wastage: a quantity out of one batch, with a reason (a Removal movement)
router.post('/:id/remove', async (req, res) => {
  const user: Person = res.locals.user;
  const g = await findIngredient(user.company_id, req.params.id);
  if (!g) return res.status(404).json({ error: 'That ingredient no longer exists.' });
  const f = cleanIngredient(readForm(req.body));

  const result = await transaction(async conn => {
    // lock the batches so two people can't remove the same stock at once
    const batches = await allBatches(conn, g.Ingredient_ID);
    const errors = checkRemove(f, g.Unit, batches);
    if (hasErrors(errors)) return { errors };
    const chosen = batches.filter(b => b.id === f.adjBatch);
    const reason = removalReason(f);
    const taken = await takeStock(conn, user, { type: 'Removal', ingredientId: g.Ingredient_ID, qty: Number(f.adjQty), batches: chosen, reason, note: f.adjNote?.trim() });
    await logStockChange(conn, user, g.Ingredient_ID, -taken, { Reason: reason, Batch: `Batch #${chosen[0].no}` });
    return { ok: true, message: `${fmtQty(Number(f.adjQty))} ${g.Unit} removed from Batch #${chosen[0].no} · ${reason}` };
  });
  if ('errors' in result) return res.status(400).json(result);
  res.json(result);
});

// record a stock count: the system works out the difference and corrects it (see countStock)
router.post('/:id/count', async (req, res) => {
  const user: Person = res.locals.user;
  const g = await findIngredient(user.company_id, req.params.id);
  if (!g) return res.status(404).json({ error: 'That ingredient no longer exists.' });
  if (g.Status === 'Archived') return res.status(400).json({ error: `${g.Ingredient_Name} is archived · restore it first` });
  const f = cleanIngredient(readForm(req.body));
  const result = await transaction(async conn => {
    const [[now]] = await conn.query<any[]>('SELECT Quantity FROM Ingredient WHERE Ingredient_ID = ? FOR UPDATE', [g.Ingredient_ID]);
    const errors = checkCount(f, Number(now.Quantity));
    if (hasErrors(errors)) return { errors };
    const diff = await countStock(conn, user, g.Ingredient_ID, r3(Number(f.cntQty)), f.cntReason.trim());
    return { ok: true, message: `Stock count saved · ${fmtQty(Math.abs(diff))} ${g.Unit} ${diff > 0 ? 'added' : 'removed'} as a count correction` };
  });
  if ('errors' in result) return res.status(400).json(result);
  res.json(result);
});

// the stock movement history of one ingredient, newest first (deliveries, wastage, counts and orders)
router.get('/:id/history', async (req, res) => {
  const user: Person = res.locals.user;
  const g = await findIngredient(user.company_id, req.params.id);
  if (!g) return res.status(404).json({ error: 'That ingredient no longer exists.' });
  const [rows] = await db.query<any[]>(
    `SELECT m.Movement_ID AS id, m.Movement_Type AS type, m.Quantity AS qty, m.Reason AS reason, m.Note AS note,
            m.Movement_Date AS at, ${batchNoSql('b')} AS batchNo, o.Order_No AS orderNo, COALESCE(${whoSql('m')}, 'System') AS who
     FROM Stock_Movement m JOIN Batch b ON b.Batch_ID = m.Batch_ID LEFT JOIN Orders o ON o.Order_ID = m.Order_ID
     WHERE b.Ingredient_ID = ? ORDER BY m.Movement_ID DESC LIMIT 500`, [g.Ingredient_ID]);
  res.json({ history: MANAGERS.includes(user.kind) ? rows : rows.map(r => ({ ...r, note: hidePo(r.note) })) });
});

// ---------- the company's lists and the audit trail ----------

router.use(CATEGORIES.path, manage);
router.use(LOCATIONS.path, manage);
router.put('/:id/category', manage);
router.put('/:id/location', manage);
listRoutes(router, CATEGORIES);
listRoutes(router, LOCATIONS);

// the ingredients timeline: ingredients, batches, and the ingredient categories and storage locations
auditRoute(router, ['Ingredient', 'Batch', 'Category'], r => r.table !== 'Category' || (r.new ?? r.old)?.Category_Type !== 'Menu');

export default router;
