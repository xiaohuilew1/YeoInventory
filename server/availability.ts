// Menu availability is worked out by the system, never switched by hand (Menu_Item.Availability_Status):
//   · Unavailable when the item has no recipe line
//   · Unavailable when any ingredient of its recipe hasn't enough usable stock for one serving
//     (usable = in batches that haven't expired; recipe units are converted to the ingredient's unit)
//   · Available again as soon as every ingredient is enough
// It runs after every stock change, recipe change and ingredient archive, and every night (batches expire).
import type { Pool, PoolConnection } from 'mysql2/promise';
import { logAudit, type Person } from './db';
import { canMake, type MenuIngredient, type RecipeLine } from '../shared/menu';

// usable stock of each ingredient of a company: the batches that haven't expired
export async function usableStock(conn: Pool | PoolConnection, companyId: string) {
  const [rows] = await conn.query<any[]>(
    `SELECT i.Ingredient_ID AS id, i.Ingredient_Name AS name, i.Unit AS unit, i.Unit_Price AS cost, i.Status = 'Archived' AS archived,
            COALESCE((SELECT SUM(b.Quantity_Remaining) FROM Batch b WHERE b.Ingredient_ID = i.Ingredient_ID
                        AND (b.Expiry_Date IS NULL OR b.Expiry_Date >= CURDATE())), 0) AS stock
     FROM Ingredient i WHERE i.Business_Owner_ID = ?`, [companyId]);
  const map: Record<string, MenuIngredient> = {};
  for (const r of rows) map[r.id] = { id: r.id, name: r.name, unit: r.unit, cost: Number(r.cost), stock: Number(r.stock), deleted: false, archived: !!r.archived };
  return map;
}

// set Availability_Status of a company's active menu items to what their recipes and stock allow.
// `only` limits it to the items that use one ingredient, or to some items. A change made because of what a person did
// is written to the audit log under their name; one the system makes on its own (an order, the night run) as System.
export async function refreshAvailability(conn: PoolConnection, who: Person, companyId: string,
  only?: { ingredientId?: string; menuItemIds?: string[] }) {
  if (only?.menuItemIds && !only.menuItemIds.length) return;
  const filter = only?.ingredientId ? 'AND m.Menu_Item_ID IN (SELECT Menu_Item_ID FROM Recipe_Line WHERE Ingredient_ID = ?)'
    : only?.menuItemIds ? 'AND m.Menu_Item_ID IN (?)' : '';
  const [items] = await conn.query<any[]>(
    `SELECT m.Menu_Item_ID AS id, m.Availability_Status AS status FROM Menu_Item m
     WHERE m.Business_Owner_ID = ? AND m.Status = 'Active' ${filter} FOR UPDATE`,
    [companyId, ...(only?.ingredientId ? [only.ingredientId] : only?.menuItemIds ? [only.menuItemIds] : [])]);
  if (!items.length) return;
  const [lines] = await conn.query<any[]>(
    'SELECT Menu_Item_ID AS item, Ingredient_ID AS ingredientId, Quantity_Per_Serving AS qty, Unit AS unit FROM Recipe_Line WHERE Menu_Item_ID IN (?)',
    [items.map(i => i.id)]);
  const stock = await usableStock(conn, companyId);
  for (const item of items) {
    const recipe: RecipeLine[] = lines.filter(l => l.item === item.id);
    const next = canMake(recipe, stock) ? 'Available' : 'Unavailable';
    if (next === item.status) continue;
    await conn.query('UPDATE Menu_Item SET Availability_Status = ? WHERE Menu_Item_ID = ?', [next, item.id]);
    await logAudit(conn, who, 'Update', 'Menu_Item', item.id, { Availability_Status: item.status }, { Availability_Status: next });
  }
}
