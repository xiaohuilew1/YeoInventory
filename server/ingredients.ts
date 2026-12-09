import { Router } from 'express';
import { db, transaction, logAudit, nextId, idOf, ID, r2, r3, changes, whoSql, MAX_QTY } from './db';
import { readForm, hasErrors, Form } from '../shared/validate';
import { checkIngredient, checkReceive, checkRemove, removalReason, locationChoices, fmtQty } from '../shared/ingredients';
import { INGREDIENT_CATEGORIES } from '../shared/codes';
import { categoryRoutes, categoryList } from './common';
import { auditRoute } from './audit';
import { receiveBatch, openBatches, takeStock } from './stock';
import { checkLow } from './notify';

// every route here runs after the sign-in check, so res.locals.user is the signed-in user
const router = Router();
const CATEGORIES = {
  table: 'Ingredient' as const, idColumn: 'Ingredient_ID', nameColumn: 'Ingredient_Name', system: INGREDIENT_CATEGORIES,
  plural: (n: number) => (n === 1 ? 'ingredient' : 'ingredients'), idPattern: ID.ingredient,
};

// load one ingredient of this shop (null when it doesn't exist)
async function findIngredient(companyId: string, id: unknown) {
  const [[row]] = await db.query<any[]>('SELECT * FROM Ingredient WHERE Ingredient_ID = ? AND Business_Owner_ID = ?', [idOf(id, ID.ingredient), companyId]);
  return row ?? null;
}

// the lists the add / edit check needs: other names, categories, suppliers, locations
async function formContext(companyId: string, editingId: string) {
  const [names] = await db.query<any[]>(
    'SELECT LOWER(Ingredient_Name) AS n FROM Ingredient WHERE Business_Owner_ID = ? AND Ingredient_ID <> ?', [companyId, editingId]);
  const [suppliers] = await db.query<any[]>("SELECT Supplier_ID AS id FROM Supplier WHERE Business_Owner_ID = ? AND Status = 'Active'", [companyId]);
  const [locations] = await db.query<any[]>('SELECT DISTINCT Storage_Location AS l FROM Ingredient WHERE Business_Owner_ID = ?', [companyId]);
  return {
    editing: editingId !== '',
    names: names.map(r => r.n),
    categories: (await categoryList(CATEGORIES, companyId)).map(c => c.name),
    supplierIds: suppliers.map(r => r.id),
    locations: locationChoices(locations.map(r => r.l)),
  };
}

// the Ingredient columns a form fills in (quantities keep 3 decimals, money 2; a supplier is always chosen)
const columnsOf = (f: Form) => ({
  Ingredient_Name: f.aName.trim(),
  Category: (f.aCat === '__new' ? f.aCatNew : f.aCat).trim(),
  Unit: f.aUnit.trim(),
  Minimum_Stock_Level: r3(Number(f.aMin)),
  Unit_Price: r2(Number(f.aCost)),
  Storage_Location: (f.aLoc === '__new' ? f.aLocNew : f.aLoc).trim(),
  Supplier_ID: f.aSup.trim(),
});

// ---------- the register ----------

// everything the page shows: ingredients with their batches, categories, locations, suppliers
router.get('/', async (req, res) => {
  const companyId = res.locals.user.company_id;
  const [ingredients] = await db.query<any[]>(
    `SELECT i.Ingredient_ID AS id, i.Ingredient_ID AS sku, i.Ingredient_Name AS name, i.Unit AS unit, i.Quantity AS qty,
            i.Minimum_Stock_Level AS min, i.Unit_Price AS cost, i.Storage_Location AS location,
            i.Category AS categoryId, i.Category AS category, i.Supplier_ID AS supplierId, s.Supplier_Name AS supplier,
            i.Status = 'Archived' AS archived
     FROM Ingredient i JOIN Supplier s ON s.Supplier_ID = i.Supplier_ID
     WHERE i.Business_Owner_ID = ? ORDER BY i.Ingredient_Name`, [companyId]);
  // a used-up batch shows the day its last stock went out
  const [batches] = await db.query<any[]>(
    `SELECT b.Batch_ID AS id, b.Batch_ID AS code, b.Ingredient_ID AS ingredientId, b.Received_Date AS received,
            b.Expiry_Date AS expires, b.Quantity_Remaining AS qty,
            IF(b.Quantity_Remaining = 0, (SELECT MAX(m.Movement_Date) FROM Stock_Movement m WHERE m.Batch_ID = b.Batch_ID), NULL) AS usedUp
     FROM Batch b JOIN Ingredient i ON i.Ingredient_ID = b.Ingredient_ID
     WHERE i.Business_Owner_ID = ? ORDER BY b.Expiry_Date, b.Batch_ID`, [companyId]);
  const [suppliers] = await db.query<any[]>(
    "SELECT Supplier_ID AS id, Supplier_Name AS name FROM Supplier WHERE Business_Owner_ID = ? AND Status = 'Active' ORDER BY Supplier_Name", [companyId]);

  // give each ingredient its open batches and its last 5 used-up ones
  for (const g of ingredients) {
    const mine = batches.filter(b => b.ingredientId === g.id);
    g.archived = !!g.archived;
    g.batches = mine.filter(b => b.qty > 0);
    g.done = mine.filter(b => b.qty <= 0).sort((a, b) => ((a.usedUp ?? '') < (b.usedUp ?? '') ? 1 : -1)).slice(0, 5);
  }
  res.json({
    ingredients, suppliers,
    categories: await categoryList(CATEGORIES, companyId),
    locations: locationChoices(ingredients.map(g => g.location)),
  });
});

// add an ingredient with its first batch
router.post('/', async (req, res) => {
  const user = res.locals.user;
  const f = readForm(req.body);
  const errors = checkIngredient(f, await formContext(user.company_id, ''));
  if (hasErrors(errors)) return res.status(400).json({ errors });

  const id = await transaction(async conn => {
    // the ingredient starts at 0; its first batch brings the stock in
    const row = { Ingredient_ID: await nextId(conn, 'Ingredient', 'Ingredient_ID', 'I', 4), ...columnsOf(f), Quantity: 0, Status: 'Active', Business_Owner_ID: user.company_id };
    await conn.query('INSERT INTO Ingredient SET ?', [row]);
    await logAudit(conn, user, 'Create', 'Ingredient', row.Ingredient_ID, null, row);
    await receiveBatch(conn, user, { ingredientId: row.Ingredient_ID, qty: Number(f.aQty), expiry: f.aExp.trim(), note: 'first batch' });
    return row.Ingredient_ID;
  });
  res.json({ id });
});

// edit an ingredient's details (stock changes go through receive / remove)
router.put('/:id', async (req, res) => {
  const user = res.locals.user;
  const old = await findIngredient(user.company_id, req.params.id);
  if (!old) return res.status(404).json({ error: 'That ingredient no longer exists.' });
  const f = readForm(req.body);
  const errors = checkIngredient(f, await formContext(user.company_id, old.Ingredient_ID));
  if (hasErrors(errors)) return res.status(400).json({ errors });

  await transaction(async conn => {
    const next = columnsOf(f);
    await conn.query('UPDATE Ingredient SET ? WHERE Ingredient_ID = ?', [next, old.Ingredient_ID]);
    const diff = changes(old, next);
    if (diff) await logAudit(conn, user, 'Update', 'Ingredient', old.Ingredient_ID, diff.old, diff.new);
    await checkLow(conn, old.Ingredient_ID);
  });
  res.json({ ok: true });
});

// archive (Status "Archived": hidden from the register) or restore (Status "Active") an ingredient
async function setArchived(user: any, id: string, archive: boolean) {
  const g = await findIngredient(user.company_id, id);
  if (!g) return false;
  const status = archive ? 'Archived' : 'Active';
  await transaction(async conn => {
    await conn.query('UPDATE Ingredient SET Status = ? WHERE Ingredient_ID = ?', [status, g.Ingredient_ID]);
    if (g.Status !== status) await logAudit(conn, user, 'Update', 'Ingredient', g.Ingredient_ID, { Status: g.Status }, { Status: status });
  });
  return true;
}
router.post('/:id/archive', async (req, res) => {
  const ok = await setArchived(res.locals.user, req.params.id, true);
  res.status(ok ? 200 : 404).json(ok ? { ok } : { error: 'That ingredient no longer exists.' });
});
router.post('/:id/restore', async (req, res) => {
  const ok = await setArchived(res.locals.user, req.params.id, false);
  res.status(ok ? 200 : 404).json(ok ? { ok } : { error: 'That ingredient no longer exists.' });
});

// delete an ingredient with its batches and stock moves; one that a recipe, a purchase order or an
// order still points to is kept (archive it instead)
router.delete('/:id', async (req, res) => {
  const user = res.locals.user;
  const g = await findIngredient(user.company_id, req.params.id);
  if (!g) return res.status(404).json({ error: 'That ingredient no longer exists.' });
  const [[used]] = await db.query<any[]>(
    `SELECT (SELECT COUNT(*) FROM Recipe_Line WHERE Ingredient_ID = ?) AS recipes,
            (SELECT COUNT(*) FROM Purchase_Order_Line WHERE Ingredient_ID = ?) AS pos,
            (SELECT COUNT(*) FROM Stock_Movement WHERE Ingredient_ID = ? AND Order_ID IS NOT NULL) AS orders`,
    [g.Ingredient_ID, g.Ingredient_ID, g.Ingredient_ID]);
  if (used.recipes) return res.status(400).json({ error: `${g.Ingredient_Name} is in a menu item’s recipe · remove it there first, or archive it` });
  if (used.pos || used.orders) return res.status(400).json({ error: `${g.Ingredient_Name} is on past orders or purchase orders · archive it instead` });

  await transaction(async conn => {
    // each row is logged while it still exists, then removed
    const [moves] = await conn.query<any[]>('SELECT * FROM Stock_Movement WHERE Ingredient_ID = ?', [g.Ingredient_ID]);
    for (const m of moves) await logAudit(conn, user, 'Delete', 'Stock_Movement', m.Movement_ID, m, null);
    const [batches] = await conn.query<any[]>('SELECT * FROM Batch WHERE Ingredient_ID = ?', [g.Ingredient_ID]);
    for (const b of batches) await logAudit(conn, user, 'Delete', 'Batch', b.Batch_ID, b, null);
    await logAudit(conn, user, 'Delete', 'Ingredient', g.Ingredient_ID, g, null);
    await conn.query('DELETE FROM Stock_Movement WHERE Ingredient_ID = ?', [g.Ingredient_ID]);
    await conn.query('DELETE FROM Batch WHERE Ingredient_ID = ?', [g.Ingredient_ID]);
    await conn.query('DELETE FROM Ingredient WHERE Ingredient_ID = ?', [g.Ingredient_ID]);
  });
  res.json({ ok: true });
});

// ---------- stock ----------

// receive a delivery: a new batch with its own expiry date (a Restock movement)
router.post('/:id/receive', async (req, res) => {
  const user = res.locals.user;
  const g = await findIngredient(user.company_id, req.params.id);
  if (!g) return res.status(404).json({ error: 'That ingredient no longer exists.' });
  const f = readForm(req.body);
  const errors = checkReceive(f);
  // the stock after the delivery must still fit Ingredient.Quantity (up to 9,999,999.999)
  if (!errors.adjQty && r3(g.Quantity + Number(f.adjQty)) > MAX_QTY) errors.adjQty = `Stock can’t go above 9,999,999.999 ${g.Unit}`;
  if (hasErrors(errors)) return res.status(400).json({ errors });
  await transaction(conn => receiveBatch(conn, user, { ingredientId: g.Ingredient_ID, qty: Number(f.adjQty), expiry: f.adjExp.trim(), note: f.adjNote?.trim() }));
  res.json({ ok: true });
});

// remove stock (spoiled, spilled, count correction...) from one batch, or oldest usable batch first (Removal movements)
router.post('/:id/remove', async (req, res) => {
  const user = res.locals.user;
  const g = await findIngredient(user.company_id, req.params.id);
  if (!g) return res.status(404).json({ error: 'That ingredient no longer exists.' });
  const f = readForm(req.body);

  const result = await transaction(async conn => {
    // lock the open batches so two people can't remove the same stock at once
    const batches = await openBatches(conn, g.Ingredient_ID);
    const stock = r3(batches.reduce((sum, b) => sum + b.qty, 0));
    const errors = checkRemove(f, stock, g.Unit, batches);
    if (hasErrors(errors)) return { errors };

    // take the quantity out of the chosen batch, or batch by batch in order (never more than is left)
    const chosen = f.adjBatch === 'fifo' ? batches : batches.filter(b => b.id === f.adjBatch);
    const reason = removalReason(f);
    await takeStock(conn, user, { type: 'Removal', ingredientId: g.Ingredient_ID, qty: Number(f.adjQty), batches: chosen, reason, note: f.adjNote?.trim() });
    return { reason, from: f.adjBatch === 'fifo' ? '' : chosen[0]?.id ?? '', message: `${fmtQty(Number(f.adjQty))} ${g.Unit} removed` };
  });
  if ('errors' in result) return res.status(400).json(result);
  res.json(result);
});

// the latest 8 stock movements of one ingredient (the Activity tab)
router.get('/:id/activity', async (req, res) => {
  const user = res.locals.user;
  const g = await findIngredient(user.company_id, req.params.id);
  if (!g) return res.status(404).json({ error: 'That ingredient no longer exists.' });
  const [rows] = await db.query<any[]>(
    `SELECT m.Movement_Type AS type, m.Quantity AS qty, m.Reason AS reason, m.Note AS note, m.Movement_Date AS at,
            (SELECT Order_No FROM \`Order\` o WHERE o.Order_ID = m.Order_ID) AS orderNo, ${whoSql('m')} AS who
     FROM Stock_Movement m WHERE m.Ingredient_ID = ? ORDER BY m.Movement_ID DESC LIMIT 8`, [g.Ingredient_ID]);
  res.json({ activity: rows });
});

// ---------- categories and audit trail ----------

categoryRoutes(router, CATEGORIES);
// the ingredients timeline: ingredients, batches and stock moves made here (an order's own moves show under the order)
auditRoute(router, ['Ingredient', 'Batch', 'Stock_Movement'], r => r.table !== 'Stock_Movement' || !(r.new ?? r.old)?.Order_ID);

export default router;
