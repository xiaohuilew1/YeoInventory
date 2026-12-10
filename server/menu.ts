import { Router } from 'express';
import type { PoolConnection } from 'mysql2/promise';
import { db, transaction, logAudit, nextId, idOf, ID, r2, r3, changes, recordId, Person } from './db';
import { Form, readForm, hasErrors, cleanText, noSpaces } from '../shared/validate';
import { checkDish, cleanDish, completeLines, RecipeLine } from '../shared/menu';
import { MAX_RECIPE_LINES } from '../shared/codes';
import { listRoutes, listItems, type ListOptions } from './common';
import { auditRoute } from './audit';
import { refreshAvailability, usableStock } from './availability';
import { only, MANAGERS } from './roles';

// every route here runs after the sign-in check, so res.locals.user is the signed-in user.
// Everyone sees the menu; the business owner and administrators change it.
const router = Router();
const manage = only(...MANAGERS);

const CATEGORIES: ListOptions = {
  type: 'Menu', table: 'Menu_Item', idColumn: 'Menu_Item_ID', column: 'Category', noun: 'category', path: '/categories',
  plural: n => (n === 1 ? 'dish' : 'dishes'), idPattern: ID.menuItem,
};

// load one menu item of this company (null when it doesn't exist)
async function findDish(companyId: string, id: unknown) {
  const [[row]] = await db.query<any[]>('SELECT * FROM Menu_Item WHERE Menu_Item_ID = ? AND Business_Owner_ID = ?', [idOf(id, ID.menuItem), companyId]);
  return row ?? null;
}

// read the recipe from the request: a list of { ingredientId, qty, unit } (one more than allowed is kept, so the check can say so)
function readRecipe(body: any): RecipeLine[] {
  const list = Array.isArray(body.recipe) ? body.recipe.slice(0, MAX_RECIPE_LINES + 1) : [];
  return list.map((l: any) => ({ ingredientId: typeof l?.ingredientId === 'string' ? l.ingredientId : '', qty: noSpaces(l?.qty), unit: String(l?.unit ?? '') }));
}

// the lists the dish check needs: other names, the menu categories, and the active ingredients (the only ones a recipe can use)
async function dishContext(companyId: string, editingId: string) {
  const [names] = await db.query<any[]>(
    'SELECT LOWER(Item_Name) AS n FROM Menu_Item WHERE Business_Owner_ID = ? AND Menu_Item_ID <> ?', [companyId, editingId]);
  const [ingredients] = await db.query<any[]>("SELECT Ingredient_ID AS id, Unit AS unit FROM Ingredient WHERE Business_Owner_ID = ? AND Status = 'Active'", [companyId]);
  return { names: names.map(r => r.n), categories: (await listItems(CATEGORIES, companyId)).map(c => c.name), ingredients };
}

// the Menu_Item columns the form fills in (Availability_Status is the system's); the form arrives cleaned (cleanDish)
const columnsOf = (f: Form) => ({
  Item_Name: cleanText(f.eName),
  Category: cleanText(f.eCat),
  Selling_Price: r2(Number(noSpaces(f.ePrice))),
});

// save a recipe: add, change or remove only the lines that differ, each with its audit line
async function saveRecipe(conn: PoolConnection, who: Person, dishId: string, recipe: RecipeLine[]) {
  const [before] = await conn.query<any[]>('SELECT * FROM Recipe_Line WHERE Menu_Item_ID = ?', [dishId]);
  const next = completeLines(recipe).map(l => ({ Menu_Item_ID: dishId, Ingredient_ID: l.ingredientId, Quantity_Per_Serving: r3(Number(l.qty)), Unit: l.unit }));
  for (const old of before.filter(b => !next.some(n => n.Ingredient_ID === b.Ingredient_ID))) {
    await logAudit(conn, who, 'Delete', 'Recipe_Line', recordId(dishId, old.Ingredient_ID), old, null);
    await conn.query('DELETE FROM Recipe_Line WHERE Menu_Item_ID = ? AND Ingredient_ID = ?', [dishId, old.Ingredient_ID]);
  }
  for (const line of next) {
    const old = before.find(b => b.Ingredient_ID === line.Ingredient_ID);
    const key = recordId(dishId, line.Ingredient_ID);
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

// everything the page shows: menu items with recipes, categories, and ingredients with their usable and on-hand stock
router.get('/', async (req, res) => {
  const companyId = res.locals.user.company_id;
  const [dishes] = await db.query<any[]>(
    `SELECT Menu_Item_ID AS id, Item_Name AS name, Selling_Price AS price, Availability_Status = 'Available' AS available,
            Status = 'Archived' AS archived, Category AS category,
            EXISTS (SELECT 1 FROM Order_Item o WHERE o.Menu_Item_ID = Menu_Item.Menu_Item_ID) AS ordered
     FROM Menu_Item WHERE Business_Owner_ID = ? ORDER BY Item_Name`, [companyId]);
  const [lines] = await db.query<any[]>(
    `SELECT r.Menu_Item_ID AS dishId, r.Ingredient_ID AS ingredientId, r.Quantity_Per_Serving AS qty, r.Unit AS unit
     FROM Recipe_Line r JOIN Menu_Item d ON d.Menu_Item_ID = r.Menu_Item_ID
     WHERE d.Business_Owner_ID = ? ORDER BY r.Ingredient_ID`, [companyId]);
  const [onHand] = await db.query<any[]>('SELECT Ingredient_ID AS id, Quantity AS qty FROM Ingredient WHERE Business_Owner_ID = ?', [companyId]);
  const usable = await usableStock(db, companyId);

  // give each menu item its recipe; turn 0/1 flags into true/false
  for (const d of dishes) {
    d.available = !!d.available;
    d.archived = !!d.archived;
    d.ordered = !!d.ordered;
    d.recipe = lines.filter(l => l.dishId === d.id).map(({ ingredientId, qty, unit }) => ({ ingredientId, qty, unit }));
  }
  const ingredients = Object.values(usable)
    .map(i => ({ ...i, onHand: Number(onHand.find(o => o.id === i.id)?.qty ?? 0) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  res.json({ dishes, ingredients, categories: await listItems(CATEGORIES, companyId) });
});

// add a menu item (with a recipe or without one; without one it stays Unavailable)
router.post('/', manage, async (req, res) => {
  const user: Person = res.locals.user;
  const f = cleanDish(readForm(req.body)), recipe = readRecipe(req.body);
  const errors = checkDish(f, recipe, await dishContext(user.company_id, ''));
  if (hasErrors(errors)) return res.status(400).json({ errors });

  const id = await transaction(async conn => {
    const row = { Menu_Item_ID: await nextId(conn, 'Menu_Item', 'Menu_Item_ID', 'M', 4), ...columnsOf(f), Availability_Status: 'Unavailable', Status: 'Active', Business_Owner_ID: user.company_id };
    await conn.query('INSERT INTO Menu_Item SET ?', [row]);
    await logAudit(conn, user, 'Create', 'Menu_Item', row.Menu_Item_ID, null, row);
    await saveRecipe(conn, user, row.Menu_Item_ID, recipe);
    await refreshAvailability(conn, user, user.company_id, { menuItemIds: [row.Menu_Item_ID] });
    return row.Menu_Item_ID;
  });
  res.json({ id, message: 'Menu item added · availability computed from its recipe' });
});

// edit a menu item and its recipe (past orders keep the price they were sold at: Order_Item.Unit_Price)
router.put('/:id', manage, async (req, res) => {
  const user: Person = res.locals.user;
  const old = await findDish(user.company_id, req.params.id);
  if (!old) return res.status(404).json({ error: 'That dish no longer exists.' });
  const f = cleanDish(readForm(req.body)), recipe = readRecipe(req.body);
  const errors = checkDish(f, recipe, await dishContext(user.company_id, old.Menu_Item_ID));
  if (hasErrors(errors)) return res.status(400).json({ errors });

  await transaction(async conn => {
    const next = columnsOf(f);
    await conn.query('UPDATE Menu_Item SET ? WHERE Menu_Item_ID = ?', [next, old.Menu_Item_ID]);
    const diff = changes(old, next);
    if (diff) await logAudit(conn, user, 'Update', 'Menu_Item', old.Menu_Item_ID, diff.old, diff.new);
    await saveRecipe(conn, user, old.Menu_Item_ID, recipe);
    await refreshAvailability(conn, user, user.company_id, { menuItemIds: [old.Menu_Item_ID] });
  });
  res.json({ ok: true, message: 'Menu item updated' });
});

// archive (Status "Archived": hidden from the menu and can't be ordered) or restore (Status "Active") a menu item
router.post('/:id/:action', manage, async (req, res, next) => {
  const { action } = req.params;
  if (action !== 'archive' && action !== 'restore') return next();
  const user: Person = res.locals.user;
  const d = await findDish(user.company_id, req.params.id);
  if (!d) return res.status(404).json({ error: 'That dish no longer exists.' });
  const status = action === 'archive' ? 'Archived' : 'Active';
  await transaction(async conn => {
    await conn.query('UPDATE Menu_Item SET Status = ? WHERE Menu_Item_ID = ?', [status, d.Menu_Item_ID]);
    if (d.Status !== status) await logAudit(conn, user, 'Update', 'Menu_Item', d.Menu_Item_ID, { Status: d.Status }, { Status: status });
    if (status === 'Active') await refreshAvailability(conn, user, user.company_id, { menuItemIds: [d.Menu_Item_ID] });
  });
  res.json({ ok: true, message: action === 'archive'
    ? `${d.Item_Name} archived · find it under the Archived filter`
    : `${d.Item_Name} restored to the menu` });
});

// remove a menu item that was never ordered, with its recipe; one that is on an order is kept (archive it instead)
router.delete('/:id', manage, async (req, res) => {
  const user: Person = res.locals.user;
  const d = await findDish(user.company_id, req.params.id);
  if (!d) return res.status(404).json({ error: 'That dish no longer exists.' });
  const [[sold]] = await db.query<any[]>('SELECT COUNT(*) AS n FROM Order_Item WHERE Menu_Item_ID = ?', [d.Menu_Item_ID]);
  if (sold.n) return res.status(400).json({ error: `${d.Item_Name} is on past orders · archive it instead` });
  await transaction(async conn => {
    // each row is logged while it still exists, then removed
    const [lines] = await conn.query<any[]>('SELECT * FROM Recipe_Line WHERE Menu_Item_ID = ?', [d.Menu_Item_ID]);
    for (const l of lines) await logAudit(conn, user, 'Delete', 'Recipe_Line', recordId(d.Menu_Item_ID, l.Ingredient_ID), l, null);
    await logAudit(conn, user, 'Delete', 'Menu_Item', d.Menu_Item_ID, d, null);
    await conn.query('DELETE FROM Recipe_Line WHERE Menu_Item_ID = ?', [d.Menu_Item_ID]);
    await conn.query('DELETE FROM Menu_Item WHERE Menu_Item_ID = ?', [d.Menu_Item_ID]);
  });
  res.json({ ok: true, message: `${d.Item_Name} removed from the menu` });
});

// ---------- categories and audit trail ----------

router.use(CATEGORIES.path, manage);
router.put('/:id/category', manage);
listRoutes(router, CATEGORIES);
auditRoute(router, ['Menu_Item', 'Recipe_Line', 'Category'], r => r.table !== 'Category' || (r.new ?? r.old)?.Category_Type === 'Menu');

export default router;
