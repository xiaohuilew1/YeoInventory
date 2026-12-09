// The company's own lists, shared by ingredients and the menu: ingredient categories, storage locations and menu
// categories. Each list starts empty and lives in the Category table; the name is also copied onto each row that
// uses it (Ingredient.Category, Ingredient.Storage_Location, Menu_Item.Category), as the data dictionary keeps it.
// A name is unique inside its list (capital letters ignored) and can be removed only while nothing uses it.
// Table and column names come from our own code, never from the request.
import { Router } from 'express';
import { db, transaction, logAudit, nextId, Person } from './db';
import { readForm } from '../shared/validate';
import { Category, columnErrors } from '../shared/schemas';
import type { CategoryType } from '../shared/codes';

export type ListOptions = {
  type: CategoryType;                          // the Category_Type of the list
  table: 'Ingredient' | 'Menu_Item';           // the rows that use a name from it
  idColumn: string;                            // Ingredient_ID / Menu_Item_ID
  column: 'Category' | 'Storage_Location';     // where those rows keep the name
  noun: 'category' | 'location';
  plural: (n: number) => string;               // "2 dishes", "1 ingredient"
  path: '/categories' | '/locations';
  idPattern: RegExp;
};

// every name of a list with how many rows use it, in alphabetical order
export async function listItems(o: ListOptions, companyId: string) {
  const [rows] = await db.query<any[]>(
    `SELECT c.Category_ID AS id, c.Category_Name AS name,
            (SELECT COUNT(*) FROM ${o.table} t WHERE t.Business_Owner_ID = c.Business_Owner_ID AND t.${o.column} = c.Category_Name) AS count
     FROM Category c WHERE c.Business_Owner_ID = ? AND c.Category_Type = ? ORDER BY c.Category_Name`, [companyId, o.type]);
  return rows.map(r => ({ id: r.id as string, name: r.name as string, count: Number(r.count) }));
}

// a name typed for a list: the Category schema's rules, then not already in the list (capital letters ignored)
export function listNameError(o: ListOptions, name: string, others: string[]) {
  const e = columnErrors(Category, { Category_Name: name }).Category_Name;
  const msg = (m: string) => (o.noun === 'location' ? m.replace('Category name', 'Location name').replace('category name', 'location name') : m);
  if (!name) return o.noun === 'location' ? 'Give the new location a name' : 'Give the new category a name';
  if (e) return msg(e);
  if (others.some(x => x.toLowerCase() === name.toLowerCase())) return o.noun === 'location' ? 'That location already exists' : 'That category already exists';
  return '';
}

// add a name to a list (used by the routes below)
async function addName(user: Person, o: ListOptions, name: string) {
  return transaction(async conn => {
    const row = { Category_ID: await nextId(conn, 'Category', 'Category_ID', 'C', 4), Category_Type: o.type, Category_Name: name, Business_Owner_ID: user.company_id };
    await conn.query('INSERT INTO Category SET ?', [row]);
    await logAudit(conn, user, 'Create', 'Category', row.Category_ID, null, row);
    return row.Category_ID;
  });
}

export function listRoutes(router: Router, o: ListOptions) {
  // add a name
  router.post(o.path, async (req, res) => {
    const user: Person = res.locals.user;
    const name = readForm(req.body).name?.trim() ?? '';
    const error = listNameError(o, name, (await listItems(o, user.company_id)).map(c => c.name));
    if (error) return res.status(400).json({ error });
    const id = await addName(user, o, name);
    res.json({ ok: true, id, name, message: `${name} added` });
  });

  // rename: every row that uses the old name moves to the new one
  router.put(`${o.path}/:id`, async (req, res) => {
    const user: Person = res.locals.user;
    const list = await listItems(o, user.company_id);
    const item = list.find(c => c.id === req.params.id);
    if (!item) return res.status(404).json({ error: `That ${o.noun} no longer exists.` });
    const name = readForm(req.body).name?.trim() ?? '';
    const error = listNameError(o, name, list.filter(c => c !== item).map(c => c.name));
    if (error) return res.status(400).json({ error });
    if (name === item.name) return res.json({ ok: true, message: 'Nothing changed' });
    await transaction(async conn => {
      const [rows] = await conn.query<any[]>(
        `SELECT ${o.idColumn} AS id FROM ${o.table} WHERE Business_Owner_ID = ? AND ${o.column} = ? FOR UPDATE`, [user.company_id, item.name]);
      await conn.query('UPDATE Category SET Category_Name = ? WHERE Category_ID = ?', [name, item.id]);
      // the list it belongs to goes with the change, so each module's audit trail can pick out its own lists
      await logAudit(conn, user, 'Update', 'Category', item.id, { Category_Type: o.type, Category_Name: item.name }, { Category_Type: o.type, Category_Name: name });
      await conn.query(`UPDATE ${o.table} SET ${o.column} = ? WHERE Business_Owner_ID = ? AND ${o.column} = ?`, [name, user.company_id, item.name]);
      for (const r of rows) await logAudit(conn, user, 'Update', o.table, r.id, { [o.column]: item.name }, { [o.column]: name });
    });
    res.json({ ok: true, message: `${item.name} renamed to ${name}` });
  });

  // remove: only a name that nothing uses (archived rows count too)
  router.delete(`${o.path}/:id`, async (req, res) => {
    const user: Person = res.locals.user;
    const item = (await listItems(o, user.company_id)).find(c => c.id === req.params.id);
    if (!item) return res.status(404).json({ error: `That ${o.noun} no longer exists.` });
    if (item.count) return res.status(400).json({ error: `Move its ${item.count} ${o.plural(item.count)} to another ${o.noun} first` });
    await transaction(async conn => {
      const [[row]] = await conn.query<any[]>('SELECT * FROM Category WHERE Category_ID = ? FOR UPDATE', [item.id]);
      await logAudit(conn, user, 'Delete', 'Category', item.id, row, null);
      await conn.query('DELETE FROM Category WHERE Category_ID = ?', [item.id]);
    });
    res.json({ ok: true, message: `${item.name} removed` });
  });

  // move one row to another name of the list
  router.put(`/:id/${o.noun}`, async (req, res) => {
    const user: Person = res.locals.user;
    const id = o.idPattern.test(req.params.id) ? req.params.id : '';
    const [[row]] = await db.query<any[]>(
      `SELECT ${o.idColumn} AS id, ${o.column} AS current FROM ${o.table} WHERE ${o.idColumn} = ? AND Business_Owner_ID = ?`, [id, user.company_id]);
    const to = (await listItems(o, user.company_id)).find(c => c.id === readForm(req.body).to);
    if (!row || !to) return res.status(404).json({ error: `That item or ${o.noun} no longer exists.` });
    if (to.name !== row.current) {
      await transaction(async conn => {
        await conn.query(`UPDATE ${o.table} SET ${o.column} = ? WHERE ${o.idColumn} = ?`, [to.name, row.id]);
        await logAudit(conn, user, 'Update', o.table, row.id, { [o.column]: row.current }, { [o.column]: to.name });
      });
    }
    res.json({ ok: true, name: to.name });
  });
}
