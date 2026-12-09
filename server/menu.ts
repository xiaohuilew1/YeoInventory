import { Router } from 'express';
import type { PoolConnection } from 'mysql2/promise';
import { db, transaction, logAudit, nextId, idOf, ID, r2, r3, changes, Person } from './db';
import { Form, readForm, hasErrors } from '../shared/validate';
import { checkDish, completeLines, menuCategoryChoices, RecipeLine } from '../shared/menu';
import { MENU_CATEGORIES } from '../shared/codes';
import { categoryRoutes, categoryList } from './common';
import { auditRoute } from './audit';

// every route here runs after the sign-in check, so res.locals.user is the signed-in user
const router = Router();
const CATEGORIES = {
  table: 'Menu_Item' as const, idColumn: 'Menu_Item_ID', nameColumn: 'Item_Name', system: MENU_CATEGORIES,
  plural: (n: number) => (n === 1 ? 'dish' : 'dishes'), idPattern: ID.menuItem,
};

// load one menu item of this shop (null when it doesn't exist)
async function findDish(companyId: string, id: unknown) {
  const [[row]] = await db.query<any[]>('SELECT * FROM Menu_Item WHERE Menu_Item_ID = ? AND Business_Owner_ID = ?', [idOf(id, ID.menuItem), companyId]);
  return row ?? null;
}

// read the recipe from the request: a list of { ingredientId, qty, unit }
function readRecipe(body: any): RecipeLine[] {
  const list = Array.isArray(body.recipe) ? body.recipe.slice(0, 50) : [];
  return list.map((l: any) => ({ ingredientId: typeof l?.ingredientId === 'string' ? l.ingredientId : '', qty: String(l?.qty ?? ''), unit: String(l?.unit ?? '') }));
}

// the lists the dish check needs: other names, categories, this shop's ingredients
async function dishContext(companyId: string, editingId: string) {
  const [names] = await db.query<any[]>(
    'SELECT LOWER(Item_Name) AS n FROM Menu_Item WHERE Business_Owner_ID = ? AND Menu_Item_ID <> ?', [companyId, editingId]);
  const [ingredients] = await db.query<any[]>('SELECT Ingredient_ID AS id, Unit AS unit FROM Ingredient WHERE Business_Owner_ID = ?', [companyId]);
  return { names: names.map(r => r.n), categories: (await categoryList(CATEGORIES, companyId)).map(c => c.name), ingredients };
}

// the Menu_Item columns the form fills in
const columnsOf = (f: Form) => ({
  Item_Name: f.eName.trim(),
  Category: (f.eCat === '__new' ? f.eCatNew : f.eCat).trim(),
  Selling_Price: r2(Number(f.ePrice)),
});

// save a recipe: add, change or remove only the lines that differ, each with its audit line
async function saveRecipe(conn: PoolConnection, who: Person, dishId: string, recipe: RecipeLine[]) {
  const [before] = await conn.query<any[]>('SELECT * FROM Recipe_Line WHERE Menu_Item_ID = ?', [dishId]);
  const next = completeLines(recipe).map(l => ({ Menu_Item_ID: dishId, Ingredient_ID: l.ingredientId, Quantity_Per_Serving: r3(Number(l.qty)), Unit: l.unit }));
  for (const old of before.filter(b => !next.some(n => n.Ingredient_ID === b.Ingredient_ID))) {
    await logAudit(conn, who, 'Delete', 'Recipe_Line', `${dishId}/${old.Ingredient_ID}`, old, null);
    await conn.query('DELETE FROM Recipe_Line WHERE Menu_Item_ID = ? AND Ingredient_ID = ?', [dishId, old.Ingredient_ID]);
  }
  for (const line of next) {
    const old = before.find(b => b.Ingredient_ID === line.Ingredient_ID);
    const key = `${dishId}/${line.Ingredient_ID}`;
    if (!old) {
      await conn.query('INSERT INTO Recipe_Line SET ?', [line]);
      await logAudit(conn, who, 'Create', 'Recipe_Line', key, null, line);
    } else {
      const diff = changes(old, { Quantity_Per_Serving: line.Quantity_Per_Serving, Unit: line.Unit });
      if (diff) {
        await conn.query('UPDATE Recipe_Line SET Quantity_Per_Serving = ?, Unit = ? WHERE Menu_Item_ID = ? AND Ingredient_ID = ?',
          [line.Quantity_Per_Serving, line.Unit, dishId, line.Ingredient_ID]);
        await logAudit(conn, who, 'Update', 'Recipe_Line', key, diff.old, diff.new);
      }
    }
  }
}

// ---------- the menu ----------

// everything the page shows: menu items with recipes, categories, and ingredients with their usable stock
router.get('/', async (req, res) => {
  const companyId = res.locals.user.company_id;
  const [dishes] = await db.query<any[]>(
    `SELECT Menu_Item_ID AS id, Item_Name AS name, Selling_Price AS price, Availability_Status = 'Available' AS available,
            Status = 'Archived' AS archived, Category AS categoryId, Category AS category
     FROM Menu_Item WHERE Business_Owner_ID = ? ORDER BY Item_Name`, [companyId]);
  const [lines] = await db.query<any[]>(
    `SELECT r.Menu_Item_ID AS dishId, r.Ingredient_ID AS ingredientId, r.Quantity_Per_Serving AS qty, r.Unit AS unit
     FROM Recipe_Line r JOIN Menu_Item d ON d.Menu_Item_ID = r.Menu_Item_ID
     WHERE d.Business_Owner_ID = ? ORDER BY r.Ingredient_ID`, [companyId]);
  // usable stock = batches that have not expired
  const [ingredients] = await db.query<any[]>(
    `SELECT i.Ingredient_ID AS id, i.Ingredient_Name AS name, i.Unit AS unit, i.Unit_Price AS cost, i.Status = 'Archived' AS archived, 0 AS deleted,
            COALESCE((SELECT SUM(b.Quantity_Remaining) FROM Batch b WHERE b.Ingredient_ID = i.Ingredient_ID AND b.Expiry_Date >= CURDATE()), 0) AS stock
     FROM Ingredient i WHERE i.Business_Owner_ID = ? ORDER BY i.Ingredient_Name`, [companyId]);

  // give each menu item its recipe; turn 0/1 flags into true/false
  for (const d of dishes) {
    d.available = !!d.available;
    d.archived = !!d.archived;
    d.recipe = lines.filter(l => l.dishId === d.id).map(({ ingredientId, qty, unit }) => ({ ingredientId, qty, unit }));
  }
  for (const i of ingredients) { i.archived = !!i.archived; i.deleted = false; i.stock = Number(i.stock); }
  res.json({ dishes, ingredients, categories: await categoryList(CATEGORIES, companyId), categoryChoices: menuCategoryChoices(dishes.map(d => d.category)) });
});

// add a menu item with its recipe
router.post('/', async (req, res) => {
  const user = res.locals.user;
  const f = readForm(req.body), recipe = readRecipe(req.body);
  const errors = checkDish(f, recipe, await dishContext(user.company_id, ''));
  if (hasErrors(errors)) return res.status(400).json({ errors });

  const id = await transaction(async conn => {
    const row = { Menu_Item_ID: await nextId(conn, 'Menu_Item', 'Menu_Item_ID', 'M', 4), ...columnsOf(f), Availability_Status: 'Available', Status: 'Active', Business_Owner_ID: user.company_id };
    await conn.query('INSERT INTO Menu_Item SET ?', [row]);
    await logAudit(conn, user, 'Create', 'Menu_Item', row.Menu_Item_ID, null, row);
    await saveRecipe(conn, user, row.Menu_Item_ID, recipe);
    return row.Menu_Item_ID;
  });
  res.json({ id });
});

// edit a menu item and its recipe
router.put('/:id', async (req, res) => {
  const user = res.locals.user;
  const old = await findDish(user.company_id, req.params.id);
  if (!old) return res.status(404).json({ error: 'That dish no longer exists.' });
  const f = readForm(req.body), recipe = readRecipe(req.body);
  const errors = checkDish(f, recipe, await dishContext(user.company_id, old.Menu_Item_ID));
  if (hasErrors(errors)) return res.status(400).json({ errors });

  await transaction(async conn => {
    const next = columnsOf(f);
    await conn.query('UPDATE Menu_Item SET ? WHERE Menu_Item_ID = ?', [next, old.Menu_Item_ID]);
    const diff = changes(old, next);
    if (diff) await logAudit(conn, user, 'Update', 'Menu_Item', old.Menu_Item_ID, diff.old, diff.new);
    await saveRecipe(conn, user, old.Menu_Item_ID, recipe);
  });
  res.json({ ok: true });
});

// the availability toggle on a card: Availability_Status "Available" or "Unavailable"
router.post('/:id/available', async (req, res) => {
  const user = res.locals.user;
  const d = await findDish(user.company_id, req.params.id);
  if (!d || d.Status === 'Archived') return res.status(404).json({ error: 'That dish is not on the menu.' });
  if (typeof req.body.available !== 'boolean') return res.status(400).json({ error: 'Choose on or off.' });
  const next = req.body.available ? 'Available' : 'Unavailable';
  await transaction(async conn => {
    await conn.query('UPDATE Menu_Item SET Availability_Status = ? WHERE Menu_Item_ID = ?', [next, d.Menu_Item_ID]);
    if (d.Availability_Status !== next) await logAudit(conn, user, 'Update', 'Menu_Item', d.Menu_Item_ID, { Availability_Status: d.Availability_Status }, { Availability_Status: next });
  });
  res.json({ ok: true });
});

// archive (Status "Archived": hidden from the menu) or restore (Status "Active") a menu item
async function setArchived(user: Person, id: string, archive: boolean) {
  const d = await findDish(user.company_id, id);
  if (!d) return false;
  const status = archive ? 'Archived' : 'Active';
  await transaction(async conn => {
    await conn.query('UPDATE Menu_Item SET Status = ? WHERE Menu_Item_ID = ?', [status, d.Menu_Item_ID]);
    if (d.Status !== status) await logAudit(conn, user, 'Update', 'Menu_Item', d.Menu_Item_ID, { Status: d.Status }, { Status: status });
  });
  return true;
}
router.post('/:id/archive', async (req, res) => {
  const ok = await setArchived(res.locals.user, req.params.id, true);
  res.status(ok ? 200 : 404).json(ok ? { ok } : { error: 'That dish no longer exists.' });
});
router.post('/:id/restore', async (req, res) => {
  const ok = await setArchived(res.locals.user, req.params.id, false);
  res.status(ok ? 200 : 404).json(ok ? { ok } : { error: 'That dish no longer exists.' });
});

// delete a menu item and its recipe; one that is on an order is kept (archive it instead)
router.delete('/:id', async (req, res) => {
  const user = res.locals.user;
  const d = await findDish(user.company_id, req.params.id);
  if (!d) return res.status(404).json({ error: 'That dish no longer exists.' });
  const [[sold]] = await db.query<any[]>('SELECT COUNT(*) AS n FROM Order_Item WHERE Menu_Item_ID = ?', [d.Menu_Item_ID]);
  if (sold.n) return res.status(400).json({ error: `${d.Item_Name} is on past orders · archive it instead` });
  await transaction(async conn => {
    // each row is logged while it still exists, then removed
    const [lines] = await conn.query<any[]>('SELECT * FROM Recipe_Line WHERE Menu_Item_ID = ?', [d.Menu_Item_ID]);
    for (const l of lines) await logAudit(conn, user, 'Delete', 'Recipe_Line', `${d.Menu_Item_ID}/${l.Ingredient_ID}`, l, null);
    await logAudit(conn, user, 'Delete', 'Menu_Item', d.Menu_Item_ID, d, null);
    await conn.query('DELETE FROM Recipe_Line WHERE Menu_Item_ID = ?', [d.Menu_Item_ID]);
    await conn.query('DELETE FROM Menu_Item WHERE Menu_Item_ID = ?', [d.Menu_Item_ID]);
  });
  res.json({ ok: true });
});

// ---------- categories and audit trail ----------

categoryRoutes(router, CATEGORIES);
auditRoute(router, ['Menu_Item', 'Recipe_Line']);

export default router;
