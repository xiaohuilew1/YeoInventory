import { Router } from 'express';
import type { PoolConnection } from 'mysql2/promise';
import { db, transaction, logAudit, nextId, idOf, ID, r2, r3, changes, whoSql, Person, MAX_AMOUNT, MAX_QTY } from './db';
import { readForm, hasErrors, phoneE164 } from '../shared/validate';
import { checkSupplier, suggestedQty, restockLevel } from '../shared/suppliers';
import { expiryError } from '../shared/ingredients';
import { reasonError } from '../shared/orders';
import { Purchase_Order, columnErrors, today, now } from '../shared/schemas';
import type { PoStatus } from '../shared/codes';
import { auditRoute } from './audit';
import { receiveBatch } from './stock';
import { notify } from './notify';

// every route here runs after the sign-in check, so res.locals.user is the signed-in user
const router = Router();

// the open statuses: a PO in one of these blocks a new suggestion for the same ingredient
const OPEN: PoStatus[] = ['Draft', 'Awaiting Approval', 'Approved'];

// the purchase orders of a shop: a PO belongs to the shop of its supplier
const SHOP_POS = 'SELECT p.PO_ID FROM Purchase_Order p JOIN Supplier s ON s.Supplier_ID = p.Supplier_ID WHERE s.Business_Owner_ID = ?';

// a date some days after another (YYYY-MM-DD)
function addDays(iso: string, n: number) {
  const d = new Date(iso + 'T00:00:00');
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// restock suggestions, worked out live: every active ingredient at or below its minimum that isn't on an open PO
// (every ingredient has a supplier, so every suggestion has one too)
async function suggestions(companyId: string) {
  const [rows] = await db.query<any[]>(
    `SELECT i.Ingredient_ID AS ingredientId, i.Ingredient_Name AS name, i.Ingredient_ID AS sku, i.Unit AS unit,
            i.Minimum_Stock_Level AS min, i.Unit_Price AS cost, i.Category AS category, i.Quantity AS stock,
            s.Supplier_ID AS supplierId, s.Supplier_Name AS supplier
     FROM Ingredient i JOIN Supplier s ON s.Supplier_ID = i.Supplier_ID
     WHERE i.Business_Owner_ID = ? AND i.Status = 'Active' AND i.Quantity <= i.Minimum_Stock_Level
       AND i.Ingredient_ID NOT IN (SELECT l.Ingredient_ID FROM Purchase_Order_Line l JOIN Purchase_Order p ON p.PO_ID = l.PO_ID
                                   WHERE p.Status IN (?) AND p.PO_ID IN (${SHOP_POS}))
     ORDER BY i.Ingredient_Name`, [companyId, OPEN, companyId]);
  // a suggestion never asks for more than a PO line holds (9,999,999.999)
  return rows.map(r => ({ ...r, suggested: Math.min(MAX_QTY, suggestedQty(r.stock, r.min)), level: restockLevel(r.stock, r.min) }));
}

// ---------- the page ----------

// everything the page shows: suggestions, purchase orders, the directory, and the letterhead details
router.get('/', async (req, res) => {
  const user = res.locals.user, companyId = user.company_id;
  const [suppliers] = await db.query<any[]>(
    `SELECT Supplier_ID AS id, Supplier_ID AS code, Supplier_Name AS name, Contact_Person AS contact, Phone_No AS phone,
            Email AS email, Lead_Time_Days AS leadTime, Payment_Terms AS terms
     FROM Supplier WHERE Business_Owner_ID = ? AND Status = 'Active' ORDER BY Supplier_Name`, [companyId]);
  const [ingredients] = await db.query<any[]>(
    'SELECT Ingredient_ID AS id, Ingredient_Name AS name, Supplier_ID AS supplierId FROM Ingredient WHERE Business_Owner_ID = ? ORDER BY Ingredient_Name', [companyId]);
  // who drafted it comes from the PO's Create line in the audit trail; who decided is its Business_Owner_ID
  const [pos] = await db.query<any[]>(
    `SELECT p.PO_ID AS id, p.PO_No AS code, p.Status AS status, p.Rejection_Reason AS rejectReason, p.PO_Date AS createdAt,
            p.Expected_Delivery_Date AS expected, p.Decision_Date AS decidedAt, p.Total_Amount AS total,
            p.Supplier_ID AS supplierId, s.Supplier_Name AS supplier, s.Contact_Person AS contact, s.Phone_No AS phone,
            s.Lead_Time_Days AS leadTime, s.Payment_Terms AS terms,
            (SELECT ${whoSql('a')} FROM Audit_Log a WHERE a.Table_Name = 'Purchase_Order' AND a.Record_ID = p.PO_ID AND a.Action = 'Create' LIMIT 1) AS byName,
            (SELECT Owner_Name FROM Business_Owner b WHERE b.Business_Owner_ID = p.Business_Owner_ID) AS approvedBy
     FROM Purchase_Order p JOIN Supplier s ON s.Supplier_ID = p.Supplier_ID
     WHERE s.Business_Owner_ID = ? AND p.Status <> 'Cancelled' ORDER BY p.PO_No DESC`, [companyId]);
  const [lines] = await db.query<any[]>(
    `SELECT l.PO_ID AS poId, l.Ingredient_ID AS id, l.Ingredient_ID AS ingredientId, i.Ingredient_Name AS name, i.Unit AS unit,
            l.Quantity_Ordered AS qty, l.Quantity_Received AS received, l.Unit_Price AS unitCost
     FROM Purchase_Order_Line l JOIN Ingredient i ON i.Ingredient_ID = l.Ingredient_ID
     WHERE i.Business_Owner_ID = ? ORDER BY i.Ingredient_Name`, [companyId]);
  const [[company]] = await db.query<any[]>(
    'SELECT Company_Name AS name, Company_Address AS address, Company_Contact_No AS phone, Email AS email FROM Business_Owner WHERE Business_Owner_ID = ?', [companyId]);

  for (const s of suppliers) s.ingredients = ingredients.filter(i => i.supplierId === s.id).map(({ id, name }) => ({ id, name }));
  for (const p of pos) p.lines = lines.filter(l => l.poId === p.id).map(({ poId, ...l }) => l);
  res.json({
    suggestions: await suggestions(companyId), pos, suppliers, company,
    ingredients: ingredients.map(({ id, name }) => ({ id, name })),
    isOwner: user.kind === 'BO',
  });
});

// ---------- restock suggestions ----------

// turn the chosen suggestions into draft purchase orders, one per supplier
router.post('/drafts', async (req, res) => {
  const user = res.locals.user;
  const ids: string[] = Array.isArray(req.body.ingredientIds) ? req.body.ingredientIds.map(String) : [];
  // only current suggestions (quantities and prices are worked out here, not taken from the browser)
  const chosen = (await suggestions(user.company_id)).filter(s => ids.includes(s.ingredientId));
  if (!chosen.length) return res.status(400).json({ error: 'Those items no longer need restocking.' });
  // each supplier's PO total must fit Purchase_Order.Total_Amount (up to RM 99,999,999.99)
  for (const supplierId of new Set(chosen.map(s => s.supplierId))) {
    const total = r2(chosen.filter(x => x.supplierId === supplierId).reduce((s, x) => s + x.suggested * x.cost, 0));
    if (total > MAX_AMOUNT) return res.status(400).json({ error: 'That purchase order would be over RM 99,999,999.99 · order fewer items at a time.' });
  }

  const codes = await transaction(async conn => {
    const made: string[] = [];
    for (const supplierId of [...new Set(chosen.map(s => s.supplierId))]) {
      const mine = chosen.filter(x => x.supplierId === supplierId);
      // PO_No is unique across the whole system: the next number after the highest one, PO-0001 …
      const row = {
        PO_ID: await nextId(conn, 'Purchase_Order', 'PO_ID', 'PO', 5), PO_No: await nextId(conn, 'Purchase_Order', 'PO_No', 'PO-', 4),
        PO_Date: today(), Expected_Delivery_Date: null, Total_Amount: r2(mine.reduce((s, x) => s + x.suggested * x.cost, 0)),
        Status: 'Draft', Rejection_Reason: null, Decision_Date: null, Supplier_ID: supplierId, Business_Owner_ID: null,
      };
      const bad = columnErrors(Purchase_Order, row);
      if (Object.keys(bad).length) throw new Error('Purchase_Order row failed its schema: ' + JSON.stringify(bad));
      await conn.query('INSERT INTO Purchase_Order SET ?', [row]);
      await logAudit(conn, user, 'Create', 'Purchase_Order', row.PO_ID, null, row);
      for (const s of mine) {
        const line = { PO_ID: row.PO_ID, Ingredient_ID: s.ingredientId, Quantity_Ordered: r3(s.suggested), Quantity_Received: 0, Unit_Price: s.cost };
        await conn.query('INSERT INTO Purchase_Order_Line SET ?', [line]);
        await logAudit(conn, user, 'Create', 'Purchase_Order_Line', `${row.PO_ID}/${s.ingredientId}`, null, line);
      }
      made.push(row.PO_No);
    }
    return made;
  });
  res.json({ codes });
});

// ---------- purchase orders ----------

// load one PO of this shop and lock it for the rest of the transaction
async function lockPo(conn: PoolConnection, companyId: string, id: unknown) {
  const [[row]] = await conn.query<any[]>(
    `SELECT p.*, s.Supplier_Name AS supplier, s.Lead_Time_Days AS leadDays,
            (SELECT ${whoSql('a')} FROM Audit_Log a WHERE a.Table_Name = 'Purchase_Order' AND a.Record_ID = p.PO_ID AND a.Action = 'Create' LIMIT 1) AS byName
     FROM Purchase_Order p JOIN Supplier s ON s.Supplier_ID = p.Supplier_ID
     WHERE p.PO_ID = ? AND s.Business_Owner_ID = ? FOR UPDATE`, [idOf(id, ID.po), companyId]);
  return row ?? null;
}

// change a PO's columns, after checking the new row against the Purchase_Order schema, with its audit line
async function updatePo(conn: PoolConnection, who: Person, po: any, next: Record<string, unknown>) {
  const { supplier, leadDays, byName, ...current } = po;
  const bad = columnErrors(Purchase_Order, { ...current, ...next });
  if (Object.keys(bad).length) return Object.values(bad)[0] as string;
  await conn.query('UPDATE Purchase_Order SET ? WHERE PO_ID = ?', [next, po.PO_ID]);
  const diff = changes(current, next);
  if (diff) await logAudit(conn, who, 'Update', 'Purchase_Order', po.PO_ID, diff.old, diff.new);
  return '';
}

// move a PO from one status to the next, after a check; the change function does the actual work
async function step(req: any, res: any, from: PoStatus[], change: (conn: PoolConnection, po: any) => Promise<Record<string, any> | string>) {
  const user = res.locals.user;
  const result = await transaction(async conn => {
    const po = await lockPo(conn, user.company_id, req.params.id);
    if (!po || !from.includes(po.Status)) return 'This purchase order has already moved on. Refresh to see its status.';
    return change(conn, po);
  });
  if (typeof result === 'string') return res.status(400).json({ error: result });
  if (result.errors) return res.status(400).json(result);
  res.json(result);
}

// any staff member: submit a draft for the business owner's approval (Draft → Awaiting Approval)
router.post('/po/:id/submit', (req, res) => step(req, res, ['Draft'], async (conn, po) => {
  const user = res.locals.user;
  const error = await updatePo(conn, user, po, { Status: 'Awaiting Approval' });
  if (!error) await notify(conn, { company: user.company_id, type: 'po', severity: 'r', title: `${po.PO_No} is awaiting your approval`,
    body: `${user.name.split(' ')[0]} · ${po.supplier} · RM ${Number(po.Total_Amount).toFixed(2)}`, link: '/suppliers' });
  return error || { code: po.PO_No };
}));

// business owner only: approve (Awaiting Approval → Approved, expected on today + the supplier's lead time)
// or reject (Awaiting Approval → Rejected) with a reason
router.post('/po/:id/:decision', (req, res, next) => {
  const decision = req.params.decision;
  if (decision !== 'approve' && decision !== 'reject') return next();
  const user = res.locals.user;
  if (user.kind !== 'BO') return res.status(403).json({ error: 'Only the business owner can approve or reject purchase orders.' });
  const reason = typeof req.body.reason === 'string' ? req.body.reason.trim() : '';
  if (decision === 'reject' && reasonError(reason)) return res.status(400).json({ errors: { apReason: reasonError(reason) } });

  return step(req, res, ['Awaiting Approval'], async (conn, po) => {
    const decided = { Decision_Date: now(), Business_Owner_ID: user.id };
    const error = decision === 'approve'
      ? await updatePo(conn, user, po, { Status: 'Approved', ...decided, Expected_Delivery_Date: addDays(today(), po.leadDays) })
      : await updatePo(conn, user, po, { Status: 'Rejected', ...decided, Rejection_Reason: reason });
    if (!error) await notify(conn, decision === 'approve'
      ? { company: user.company_id, type: 'po', severity: 'g', title: `${po.PO_No} was approved`, body: `${po.supplier} · expected ${addDays(today(), po.leadDays)}`, link: '/suppliers' }
      : { company: user.company_id, type: 'po', severity: 'r', title: `${po.PO_No} was rejected`, body: `${po.supplier} · ${reason}`, link: '/suppliers' });
    return error || { code: po.PO_No, supplier: po.supplier, by: po.byName };
  });
});

// mark an approved PO received (Approved → Received): every line goes into stock as a new batch with its expiry date
router.post('/po/:id/receive', (req, res) => step(req, res, ['Approved'], async (conn, po) => {
  const user = res.locals.user;
  const [lines] = await conn.query<any[]>(
    `SELECT l.*, i.Ingredient_Name AS name, i.Unit AS unit FROM Purchase_Order_Line l JOIN Ingredient i ON i.Ingredient_ID = l.Ingredient_ID
     WHERE l.PO_ID = ? ORDER BY i.Ingredient_Name`, [po.PO_ID]);
  const expiries = req.body.expiries ?? {};

  // check every expiry date first (each line's batch is received today)
  const errors: Record<string, string> = {};
  for (const l of lines) {
    const e = expiryError(typeof expiries[l.Ingredient_ID] === 'string' ? expiries[l.Ingredient_ID] : '');
    if (e) errors['exp' + l.Ingredient_ID] = e;
  }
  if (hasErrors(errors)) return { errors };

  // the stock after the delivery must still fit Ingredient.Quantity (up to 9,999,999.999)
  for (const l of lines) {
    const [[g]] = await conn.query<any[]>('SELECT Quantity FROM Ingredient WHERE Ingredient_ID = ?', [l.Ingredient_ID]);
    if (r3(g.Quantity + l.Quantity_Ordered) > MAX_QTY) return `${l.name} would go over 9,999,999.999 ${l.unit} in stock`;
  }

  // one new batch (with this PO) and one Restock movement per line; the whole quantity ordered arrives
  for (const l of lines) {
    await receiveBatch(conn, user, { ingredientId: l.Ingredient_ID, qty: l.Quantity_Ordered, expiry: expiries[l.Ingredient_ID], poId: po.PO_ID, note: po.PO_No });
    await conn.query('UPDATE Purchase_Order_Line SET Quantity_Received = Quantity_Ordered WHERE PO_ID = ? AND Ingredient_ID = ?', [po.PO_ID, l.Ingredient_ID]);
    await logAudit(conn, user, 'Update', 'Purchase_Order_Line', `${po.PO_ID}/${l.Ingredient_ID}`, { Quantity_Received: l.Quantity_Received }, { Quantity_Received: l.Quantity_Ordered });
  }
  const error = await updatePo(conn, user, po, { Status: 'Received' });
  if (!error) await notify(conn, { company: user.company_id, type: 'po', severity: 'g', title: `${po.PO_No} was received`,
    body: `${po.supplier} · ${lines.length} ${lines.length === 1 ? 'item' : 'items'} added to stock`, link: '/suppliers' });
  return error || { code: po.PO_No, lines: lines.map(l => ({ name: l.name, unit: l.unit, qty: l.Quantity_Ordered })) };
}));

// cancel a draft, submitted or approved PO (nothing was received): Status "Cancelled"
router.post('/po/:id/cancel', (req, res) => step(req, res, OPEN, async (conn, po) => {
  const error = await updatePo(conn, res.locals.user, po, { Status: 'Cancelled' });
  return error || { code: po.PO_No };
}));

// ---------- supplier directory ----------

// read the supplier form and its linked ingredient ids from the request
function readSupplier(body: any) {
  const ids: string[] = Array.isArray(body.ingredientIds) ? [...new Set<string>(body.ingredientIds.map(String))] : [];
  return { f: readForm(body), ids };
}

// the lists the supplier check needs: other supplier names, this shop's ingredients, and the ones this supplier already has
async function supplierContext(companyId: string, exceptId: string) {
  const [names] = await db.query<any[]>('SELECT LOWER(Supplier_Name) AS n FROM Supplier WHERE Business_Owner_ID = ? AND Supplier_ID <> ?', [companyId, exceptId]);
  const [ings] = await db.query<any[]>('SELECT Ingredient_ID AS id, Supplier_ID AS sup FROM Ingredient WHERE Business_Owner_ID = ?', [companyId]);
  return { names: names.map(r => r.n), ingredientIds: ings.map(r => r.id), linked: exceptId ? ings.filter(r => r.sup === exceptId).map(r => r.id) : [] };
}

// the Supplier columns the form fills in
const columnsOf = (f: Record<string, string>) => ({
  Supplier_Name: f.supName.trim(), Contact_Person: f.supContact.trim(), Phone_No: phoneE164(f.supCountry, f.supPhone.trim()),
  Email: f.supEmail.trim(), Lead_Time_Days: Number(f.supLead), Payment_Terms: f.supTerms,
});

// link these ingredients to a supplier (each move logged on the ingredient). Every ingredient always has a
// supplier (Ingredient.Supplier_ID is NOT NULL), so nothing is ever unlinked here: an ingredient leaves a
// supplier only by being linked to another one.
async function linkIngredients(conn: PoolConnection, who: Person, supplierId: string, ids: string[]) {
  if (!ids.length) return;
  const [rows] = await conn.query<any[]>(
    'SELECT Ingredient_ID AS id, Supplier_ID AS sup FROM Ingredient WHERE Business_Owner_ID = ? AND Ingredient_ID IN (?) AND Supplier_ID <> ? FOR UPDATE',
    [who.company_id, ids, supplierId]);
  for (const r of rows) {
    await conn.query('UPDATE Ingredient SET Supplier_ID = ? WHERE Ingredient_ID = ?', [supplierId, r.id]);
    await logAudit(conn, who, 'Update', 'Ingredient', r.id, { Supplier_ID: r.sup }, { Supplier_ID: supplierId });
  }
}

// add a supplier (it may have no ingredients yet)
router.post('/directory', async (req, res) => {
  const user = res.locals.user;
  const { f, ids } = readSupplier(req.body);
  const errors = checkSupplier(f, ids, await supplierContext(user.company_id, ''));
  if (hasErrors(errors)) return res.status(400).json({ errors });
  await transaction(async conn => {
    const row = { Supplier_ID: await nextId(conn, 'Supplier', 'Supplier_ID', 'S', 3), ...columnsOf(f), Status: 'Active', Business_Owner_ID: user.company_id };
    await conn.query('INSERT INTO Supplier SET ?', [row]);
    await logAudit(conn, user, 'Create', 'Supplier', row.Supplier_ID, null, row);
    await linkIngredients(conn, user, row.Supplier_ID, ids);
  });
  res.json({ ok: true });
});

// edit a supplier
router.put('/directory/:id', async (req, res) => {
  const user = res.locals.user;
  const [[sup]] = await db.query<any[]>("SELECT * FROM Supplier WHERE Supplier_ID = ? AND Business_Owner_ID = ? AND Status = 'Active'", [idOf(req.params.id, ID.supplier), user.company_id]);
  if (!sup) return res.status(404).json({ error: 'That supplier no longer exists.' });
  const { f, ids } = readSupplier(req.body);
  const errors = checkSupplier(f, ids, await supplierContext(user.company_id, sup.Supplier_ID));
  if (hasErrors(errors)) return res.status(400).json({ errors });
  await transaction(async conn => {
    const next = columnsOf(f);
    await conn.query('UPDATE Supplier SET ? WHERE Supplier_ID = ?', [next, sup.Supplier_ID]);
    const diff = changes(sup, next);
    if (diff) await logAudit(conn, user, 'Update', 'Supplier', sup.Supplier_ID, diff.old, diff.new);
    await linkIngredients(conn, user, sup.Supplier_ID, ids);
  });
  res.json({ ok: true });
});

// remove a supplier: refused while ingredients are still linked to it (move them to another supplier first).
// One with purchase orders is archived (Status "Archived") so they keep it, otherwise it is deleted.
router.delete('/directory/:id', async (req, res) => {
  const user = res.locals.user;
  const [[sup]] = await db.query<any[]>("SELECT * FROM Supplier WHERE Supplier_ID = ? AND Business_Owner_ID = ? AND Status = 'Active'", [idOf(req.params.id, ID.supplier), user.company_id]);
  if (!sup) return res.status(404).json({ error: 'That supplier no longer exists.' });
  const result = await transaction(async conn => {
    const [linked] = await conn.query<any[]>('SELECT Ingredient_Name AS name FROM Ingredient WHERE Supplier_ID = ? ORDER BY Ingredient_Name FOR UPDATE', [sup.Supplier_ID]);
    if (linked.length) {
      return { error: `Move its ${linked.length} ${linked.length === 1 ? 'ingredient' : 'ingredients'} to another supplier first · ${linked.slice(0, 3).map(l => l.name).join(', ')}${linked.length > 3 ? ` and ${linked.length - 3} more` : ''}` };
    }
    const [[pos]] = await conn.query<any[]>('SELECT COUNT(*) AS n FROM Purchase_Order WHERE Supplier_ID = ?', [sup.Supplier_ID]);
    if (pos.n) {
      await conn.query("UPDATE Supplier SET Status = 'Archived' WHERE Supplier_ID = ?", [sup.Supplier_ID]);
      await logAudit(conn, user, 'Update', 'Supplier', sup.Supplier_ID, { Status: 'Active' }, { Status: 'Archived' });
    } else {
      await logAudit(conn, user, 'Delete', 'Supplier', sup.Supplier_ID, sup, null);
      await conn.query('DELETE FROM Supplier WHERE Supplier_ID = ?', [sup.Supplier_ID]);
    }
    return { ok: true };
  });
  if ('error' in result) return res.status(400).json(result);
  res.json(result);
});

// who drafted, submitted, approved, rejected, received or cancelled what, and supplier changes, newest first
auditRoute(router, ['Supplier', 'Purchase_Order', 'Purchase_Order_Line']);

export default router;
