// Routes that ingredients and the menu share: manage categories and move an item between categories.
// Category is plain text on each row (Ingredient.Category / Menu_Item.Category), chosen from the system's
// list or typed under "Others". A category nothing uses isn't stored anywhere, so a new one is kept by
// the page until an item uses it. Table and column names come from our own code, never from the request.
import { Router } from 'express';
import { db, transaction, logAudit } from './db';
import { readForm, categoryNameError } from '../shared/validate';

type Options = {
  table: 'Ingredient' | 'Menu_Item';
  idColumn: string;                  // Ingredient_ID / Menu_Item_ID
  nameColumn: string;                // Ingredient_Name / Item_Name
  system: string[];                  // the categories the system offers
  plural: (n: number) => string;     // "2 dishes", "1 ingredient"
  idPattern: RegExp;
};

// every category to choose from: the system's list plus the ones in use, with how many items use each
export async function categoryList(o: Options, companyId: string) {
  const [rows] = await db.query<any[]>(
    `SELECT Category AS name, COUNT(*) AS count FROM ${o.table} WHERE Business_Owner_ID = ? GROUP BY Category`, [companyId]);
  const count = new Map(rows.map(r => [r.name as string, Number(r.count)]));
  const names = [...new Set([...o.system, ...count.keys()])].sort((a, b) => a.localeCompare(b));
  return names.map(name => ({ id: name, name, count: count.get(name) ?? 0, system: o.system.includes(name) }));
}

export function categoryRoutes(router: Router, o: Options) {
  // add a category: checked here, kept by the page until an item uses it
  router.post('/categories', async (req, res) => {
    const name = readForm(req.body).name?.trim() ?? '';
    const others = (await categoryList(o, res.locals.user.company_id)).map(c => c.name);
    const error = categoryNameError(name, [...others, ...(Array.isArray(req.body.extra) ? req.body.extra.map(String) : [])]);
    if (error) return res.status(400).json({ error });
    res.json({ ok: true, name });
  });

  // rename a category: every item in it moves to the new name
  router.put('/categories/:name', async (req, res) => {
    const user = res.locals.user;
    const list = await categoryList(o, user.company_id);
    const cat = list.find(c => c.name === req.params.name);
    const name = readForm(req.body).name?.trim() ?? '';
    const error = categoryNameError(name, list.filter(c => c !== cat).map(c => c.name));
    if (error) return res.status(400).json({ error });
    if (!cat) return res.status(404).json({ error: 'That category no longer exists.' });
    if (cat.system && !cat.count) return res.status(400).json({ error: 'Nothing uses this category yet · add an item to it first' });
    await transaction(async conn => {
      const [items] = await conn.query<any[]>(
        `SELECT ${o.idColumn} AS id FROM ${o.table} WHERE Business_Owner_ID = ? AND Category = ? FOR UPDATE`, [user.company_id, req.params.name]);
      await conn.query(`UPDATE ${o.table} SET Category = ? WHERE Business_Owner_ID = ? AND Category = ?`, [name, user.company_id, req.params.name]);
      for (const i of items) await logAudit(conn, user, 'Update', o.table, i.id, { Category: req.params.name }, { Category: name });
    });
    res.json({ ok: true });
  });

  // remove a category: only one that nothing uses, and not one of the system's
  router.delete('/categories/:name', async (req, res) => {
    const cat = (await categoryList(o, res.locals.user.company_id)).find(c => c.name === req.params.name);
    if (cat?.count) return res.status(400).json({ error: `Move its ${cat.count} ${o.plural(cat.count)} to another category first` });
    if (cat?.system) return res.status(400).json({ error: 'This category comes with Yeo Inventory and can’t be removed' });
    res.json({ ok: true });
  });

  // move an item to another category
  router.put('/:id/category', async (req, res) => {
    const user = res.locals.user;
    const id = o.idPattern.test(req.params.id) ? req.params.id : '';
    const [[item]] = await db.query<any[]>(
      `SELECT ${o.idColumn} AS id, Category AS category FROM ${o.table} WHERE ${o.idColumn} = ? AND Business_Owner_ID = ?`, [id, user.company_id]);
    const to = readForm(req.body).categoryId?.trim() ?? '';
    const error = categoryNameError(to, []);
    if (!item) return res.status(404).json({ error: 'That item or category no longer exists.' });
    if (error) return res.status(400).json({ error });
    await transaction(async conn => {
      await conn.query(`UPDATE ${o.table} SET Category = ? WHERE ${o.idColumn} = ?`, [to, item.id]);
      await logAudit(conn, user, 'Update', o.table, item.id, { Category: item.category }, { Category: to });
    });
    res.json({ ok: true });
  });
}
