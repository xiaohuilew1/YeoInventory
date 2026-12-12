// Suppliers and purchase orders. A purchase order moves Draft → Awaiting Approval → Approved → Received;
// the business owner may reject one (Rejected, with a reason; it can be edited and sent again) and anyone running
// purchasing may cancel one with a reason any time before anything on it is received (Cancelled).
// Drafts are made by the system when ingredients run low (server/drafts.ts) or by an administrator, who alone edits
// and submits them; the business owner reviews them.
import { Router } from 'express';
import type { Request, Response, NextFunction } from 'express';
import type { PoolConnection } from 'mysql2/promise';
import { db, transaction, logAudit, nextId, idOf, ID, r2, r3, changes, whoSql, recordId, Person, MAX_QTY } from './db';
import { readForm, hasErrors, phoneE164, cleanText, noSpaces } from '../shared/validate';
import { checkSupplier, cleanSupplier, checkPoLines, poTotal, poReasonError, restockLevel, suggestionWorking, type PoLineInput } from '../shared/suppliers';
import { expiryWithQty } from '../shared/ingredients';
import { suggest } from '../shared/forecast';
import { forecastsOf } from './forecast';
import { Purchase_Order_Line, columnErrors, today, now, isRealDate } from '../shared/schemas';
import type { PoStatus } from '../shared/codes';
import { auditRoute } from './audit';
import { Refused, lockPo, updatePo, poLines, isWaiting, receivePoLine, finishPo } from './receive';
import { notify } from './notify';
import { OPEN, addDays, createPo, retotal, draftForLow } from './drafts';
import { only, MANAGERS } from './roles';

// the business owner and administrators run purchasing; general staff only look suppliers up in the directory
const router = Router();

// the supplier directory as general staff see it (everyone may read it): the active suppliers, how to reach them and
// the names of the ingredients each one supplies. No purchase orders, prices, low stock or audit trail.
router.get('/directory', async (req, res) => {
  const companyId = (res.locals.user as Person).company_id;
  const [suppliers] = await db.query<any[]>(
    `SELECT Supplier_ID AS id, Supplier_Name AS name, Contact_Person AS contact, Phone_No AS phone, Email AS email,
            Lead_Time_Days AS leadTime, Payment_Terms AS terms
     FROM Supplier WHERE Business_Owner_ID = ? AND Status = 'Active' ORDER BY Supplier_Name`, [companyId]);
  const [ingredients] = await db.query<any[]>(
    "SELECT Ingredient_Name AS name, Supplier_ID AS supplierId FROM Ingredient WHERE Business_Owner_ID = ? AND Status = 'Active' ORDER BY Ingredient_Name", [companyId]);
  res.json({ suppliers: suppliers.map(({ id, ...s }) => ({ ...s, ingredients: ingredients.filter(i => i.supplierId === id).map(i => i.name) })) });
});

// everything else is for the business owner and administrators
router.use(only(...MANAGERS));

// only an administrator creates a purchase order by hand, edits one and submits it (the business owner approves it)
function adminOnly(req: Request, res: Response, next: NextFunction) {
  if ((res.locals.user as Person).kind === 'AD') return next();
  res.status(403).json({ error: 'Only an administrator can edit or submit purchase orders.' });
}

// ---------- the page ----------

// everything the page shows: purchase orders with their lines, the directory with linked ingredients,
// the active ingredients that can go on a purchase order, and the letterhead details
router.get('/', async (req, res) => {
  const user: Person = res.locals.user, companyId = user.company_id;
  const [suppliers] = await db.query<any[]>(
    `SELECT s.Supplier_ID AS id, s.Supplier_Name AS name, s.Contact_Person AS contact, s.Phone_No AS phone, s.Email AS email,
            s.Lead_Time_Days AS leadTime, s.Payment_Terms AS terms, s.Status = 'Archived' AS archived,
            (SELECT COUNT(*) FROM Purchase_Order p WHERE p.Supplier_ID = s.Supplier_ID AND p.Status IN (?)) AS openPos,
            (SELECT COUNT(*) FROM Purchase_Order p WHERE p.Supplier_ID = s.Supplier_ID) AS allPos
     FROM Supplier s WHERE s.Business_Owner_ID = ? ORDER BY s.Supplier_Name`, [OPEN, companyId]);
  const [ingredients] = await db.query<any[]>(
    `SELECT Ingredient_ID AS id, Ingredient_Name AS name, Unit AS unit, Unit_Price AS price, Quantity AS stock,
            Minimum_Stock_Level AS min, Supplier_ID AS supplierId, Status = 'Archived' AS archived
     FROM Ingredient WHERE Business_Owner_ID = ? ORDER BY Ingredient_Name`, [companyId]);
  // who drafted it comes from the PO's Create line in the audit trail (the system, or a person)
  const [pos] = await db.query<any[]>(
    `SELECT p.PO_ID AS id, p.PO_No AS code, p.Status AS status, p.Reason AS reason, p.PO_Date AS createdAt,
            p.Expected_Delivery_Date AS expected, p.Decision_Date AS decidedAt, p.Total_Amount AS total,
            p.Supplier_ID AS supplierId, s.Supplier_Name AS supplier, s.Contact_Person AS contact, s.Phone_No AS phone,
            s.Email AS supplierEmail, s.Lead_Time_Days AS leadTime, s.Payment_Terms AS terms,
            (SELECT IF(a.New_Value LIKE '%"By":"System"%', 'System', ${whoSql('a')}) FROM Audit_Log a
              WHERE a.Table_Name = 'Purchase_Order' AND a.Record_ID = p.PO_ID AND a.Action = 'Create' LIMIT 1) AS byName,
            (SELECT ${whoSql('a')} FROM Audit_Log a WHERE a.Table_Name = 'Purchase_Order' AND a.Record_ID = p.PO_ID
              AND a.New_Value LIKE '%"Status":"Awaiting Approval"%' ORDER BY a.Log_ID DESC LIMIT 1) AS submittedBy,
            (SELECT ${whoSql('a')} FROM Audit_Log a WHERE a.Table_Name = 'Purchase_Order' AND a.Record_ID = p.PO_ID
              AND (a.New_Value LIKE '%"Status":"Approved"%' OR a.New_Value LIKE '%"Status":"Rejected"%') ORDER BY a.Log_ID DESC LIMIT 1) AS decidedBy
     FROM Purchase_Order p JOIN Supplier s ON s.Supplier_ID = p.Supplier_ID
     WHERE p.Business_Owner_ID = ? ORDER BY p.PO_No DESC`, [companyId]);
  const [lines] = await db.query<any[]>(
    `SELECT l.PO_ID AS poId, l.Ingredient_ID AS ingredientId, i.Ingredient_Name AS name, i.Unit AS unit,
            l.Quantity_Ordered AS qty, l.Quantity_Received AS received, l.Unit_Price AS price
     FROM Purchase_Order_Line l JOIN Purchase_Order p ON p.PO_ID = l.PO_ID JOIN Ingredient i ON i.Ingredient_ID = l.Ingredient_ID
     WHERE p.Business_Owner_ID = ? ORDER BY i.Ingredient_Name`, [companyId]);
  const [[company]] = await db.query<any[]>(
    'SELECT Company_Name AS name, Company_Address AS address, Company_Contact_No AS phone, Email AS email FROM Business_Owner WHERE Business_Owner_ID = ?', [companyId]);

  for (const g of ingredients) g.archived = !!g.archived;
  for (const s of suppliers) {
    s.archived = !!s.archived;
    s.openPos = Number(s.openPos);
    s.allPos = Number(s.allPos);
    s.ingredients = ingredients.filter(i => i.supplierId === s.id).map(({ id, name, unit, price, archived }) => ({ id, name, unit, price, archived }));
  }
  // the suggested quantity of each low ingredient and of each line on a draft or rejected PO ("Suggested now"): its
  // usage forecast over the supplier's lead time + 7 days, or the standard rule (server/forecast.ts; never waits for ARIMA)
  const editable = new Set(pos.filter(p => p.status === 'Draft' || p.status === 'Rejected').map(p => p.id));
  const forecasts = await forecastsOf([
    ...ingredients.filter(g => !g.archived && Number(g.stock) <= Number(g.min)).map(g => g.id),
    ...lines.filter(l => editable.has(l.poId)).map(l => l.ingredientId)]);
  const leadOf = (supplierId: string) => Number(suppliers.find(s => s.id === supplierId)?.leadTime ?? 0);
  const suggestionOf = (g: any) => suggest(forecasts.get(g.id) ?? null, Number(g.stock), Number(g.min), leadOf(g.supplierId));
  for (const p of pos) {
    p.lines = lines.filter(l => l.poId === p.id).map(({ poId, ...l }) => {
      const g = ingredients.find(i => i.id === l.ingredientId);
      // how the system would size this line now, and the method
      const s = g && forecasts.has(g.id) ? suggestionOf(g) : undefined;
      return { ...l, working: g ? suggestionWorking(Number(g.stock), Number(g.min), g.unit, s) : '', method: s?.method ?? 'rule' };
    });
  }
  // the low ingredients and where each one is being ordered (a line already received is no longer on order)
  const low = ingredients.filter(g => !g.archived && Number(g.stock) <= Number(g.min)).map(g => {
    const on = pos.find(p => OPEN.includes(p.status) && p.lines.some((l: any) => l.ingredientId === g.id && !(Number(l.received) > 0)));
    const s = suppliers.find(x => x.id === g.supplierId);
    return { id: g.id, name: g.name, unit: g.unit, stock: g.stock, min: g.min, level: restockLevel(Number(g.stock), Number(g.min)),
      supplier: s?.name ?? '', supplierArchived: !!s?.archived, poId: on?.id ?? null, poCode: on?.code ?? null, poStatus: on?.status ?? null,
      suggestion: suggestionOf(g) };
  });
  res.json({ pos, suppliers, low, company, isOwner: user.kind === 'BO',
    ingredients: ingredients.filter(g => !g.archived).map(g => {
      const { id, name, unit, price, supplierId, stock, min } = g;
      return { id, name, unit, price, supplierId, stock, min, ...(Number(stock) <= Number(min) ? { suggestion: suggestionOf(g) } : {}) };
    }) });
});

// ---------- purchase orders ----------

// move a PO from one status to the next, after a check; the change function does the actual work (a check that fails
// part way throws Refused, and then nothing is saved)
async function step(req: any, res: any, from: PoStatus[], change: (conn: PoolConnection, po: any) => Promise<Record<string, any> | string>) {
  const user: Person = res.locals.user;
  let result: Record<string, any> | string;
  try {
    result = await transaction(async conn => {
      const po = await lockPo(conn, user.company_id, req.params.id);
      if (!po || !from.includes(po.Status)) return 'This purchase order has already moved on. Refresh to see its status.';
      return change(conn, po);
    });
  } catch (err) {
    if (err instanceof Refused) return res.status(400).json({ error: err.message });
    throw err;
  }
  if (typeof result === 'string') return res.status(400).json({ error: result });
  if (result.errors) return res.status(400).json(result);
  res.json(result);
}

// read the lines of a PO form: { ingredientId, qty, price }
function readPoLines(body: any): PoLineInput[] {
  const list = Array.isArray(body.lines) ? body.lines.slice(0, 51) : [];
  return list.map((l: any) => ({ ingredientId: String(l?.ingredientId ?? ''), qty: noSpaces(l?.qty), price: noSpaces(l?.price) }));
}

// check a PO form against the supplier's active ingredients: { errors } or nothing
async function poFormErrors(companyId: string, supplierId: string, lines: PoLineInput[], expected: string, poDate: string) {
  const [ings] = await db.query<any[]>("SELECT Ingredient_ID AS id FROM Ingredient WHERE Business_Owner_ID = ? AND Supplier_ID = ? AND Status = 'Active'", [companyId, supplierId]);
  const { rows, all } = checkPoLines(lines, ings.map(i => i.id));
  const errors: Record<string, string> = {};
  rows.forEach((e, k) => { if (e) errors['line' + k] = e; });
  if (all) errors.poLines = all;
  if (!isRealDate(expected)) errors.poExpected = 'Choose the expected delivery date';
  else if (expected < poDate) errors.poExpected = 'Delivery can’t be before the PO date';
  return errors;
}

// replace a PO's lines with the form's (added, changed and removed lines each get an audit line), then its total
async function saveLines(conn: PoolConnection, who: Person, poId: string, lines: PoLineInput[]) {
  const [before] = await conn.query<any[]>('SELECT * FROM Purchase_Order_Line WHERE PO_ID = ?', [poId]);
  for (const old of before.filter(b => !lines.some(l => l.ingredientId === b.Ingredient_ID))) {
    await logAudit(conn, who, 'Delete', 'Purchase_Order_Line', recordId(poId, old.Ingredient_ID), old, null);
    await conn.query('DELETE FROM Purchase_Order_Line WHERE PO_ID = ? AND Ingredient_ID = ?', [poId, old.Ingredient_ID]);
  }
  for (const l of lines) {
    const next = { Quantity_Ordered: r3(Number(l.qty)), Unit_Price: r2(Number(l.price)) };
    const old = before.find(b => b.Ingredient_ID === l.ingredientId), key = recordId(poId, l.ingredientId);
    if (!old) {
      const row = { PO_ID: poId, Ingredient_ID: l.ingredientId, ...next, Quantity_Received: 0 };
      await conn.query('INSERT INTO Purchase_Order_Line SET ?', [row]);
      await logAudit(conn, who, 'Create', 'Purchase_Order_Line', key, null, row);
    } else {
      const diff = changes(old, next);
      if (diff) {
        await conn.query('UPDATE Purchase_Order_Line SET ? WHERE PO_ID = ? AND Ingredient_ID = ?', [next, poId, l.ingredientId]);
        await logAudit(conn, who, 'Update', 'Purchase_Order_Line', key, diff.old, diff.new);
      }
    }
  }
  return retotal(conn, who, poId);
}

// create a purchase order by hand: a supplier, its ingredients with quantities and unit prices, the expected delivery
router.post('/po', adminOnly, async (req, res) => {
  const user: Person = res.locals.user;
  const [[sup]] = await db.query<any[]>("SELECT * FROM Supplier WHERE Supplier_ID = ? AND Business_Owner_ID = ? AND Status = 'Active'",
    [idOf(req.body.supplierId, ID.supplier), user.company_id]);
  if (!sup) return res.status(400).json({ errors: { poSupplier: 'Choose a supplier' } });
  const lines = readPoLines(req.body), expected = String(req.body.expected ?? '');
  const errors = await poFormErrors(user.company_id, sup.Supplier_ID, lines, expected, today());
  if (hasErrors(errors)) return res.status(400).json({ errors });
  const code = await transaction(async conn => {
    const po = await createPo(conn, user, { id: sup.Supplier_ID, leadDays: sup.Lead_Time_Days });
    if (expected !== po.Expected_Delivery_Date) {
      await conn.query('UPDATE Purchase_Order SET Expected_Delivery_Date = ? WHERE PO_ID = ?', [expected, po.PO_ID]);
      await logAudit(conn, user, 'Update', 'Purchase_Order', po.PO_ID, { Expected_Delivery_Date: po.Expected_Delivery_Date }, { Expected_Delivery_Date: expected });
    }
    await saveLines(conn, user, po.PO_ID, lines);
    return po.PO_No;
  });
  res.json({ ok: true, code, message: `${code} saved as a draft` });
});

// edit a Draft or Rejected purchase order: its lines and expected delivery
router.put('/po/:id', adminOnly, (req, res) => step(req, res, ['Draft', 'Rejected'], async (conn, po) => {
  const user: Person = res.locals.user;
  const lines = readPoLines(req.body), expected = String(req.body.expected ?? '');
  const errors = await poFormErrors(user.company_id, po.Supplier_ID, lines, expected, po.PO_Date);
  if (hasErrors(errors)) return { errors };
  if (expected !== po.Expected_Delivery_Date) {
    const error = await updatePo(conn, user, po, { Expected_Delivery_Date: expected });
    if (error) return error;
  }
  await saveLines(conn, user, po.PO_ID, lines);
  return { ok: true, code: po.PO_No, message: `${po.PO_No} updated` };
}));

// submit a draft, or send a rejected one again after editing it, for the business owner's approval
// (→ Awaiting Approval; sending again clears the rejection reason and decision date)
router.post('/po/:id/submit', adminOnly, (req, res) => step(req, res, ['Draft', 'Rejected'], async (conn, po) => {
  const user: Person = res.locals.user;
  const [[n]] = await conn.query<any[]>('SELECT COUNT(*) AS n FROM Purchase_Order_Line WHERE PO_ID = ?', [po.PO_ID]);
  if (!Number(n.n)) return 'Add at least one ingredient before submitting';
  if (po.supplierStatus !== 'Active') return `${po.supplier} is archived · restore the supplier first`;
  const error = await updatePo(conn, user, po, { Status: 'Awaiting Approval', Reason: null, Decision_Date: null });
  if (!error && user.kind !== 'BO') await notify(conn, { company: user.company_id, type: 'po', severity: 'r', title: `${po.PO_No} is awaiting your approval`,
    body: `RM ${Number(po.Total_Amount).toFixed(2)} · ${po.supplier} · ${user.name.split(' ')[0]}`, link: '/suppliers' });
  return error || { ok: true, code: po.PO_No, message: `${po.PO_No} submitted` };
}));

// business owner only: approve (Awaiting Approval → Approved, expected after the supplier's lead time from today)
// or reject (Awaiting Approval → Rejected) with a reason
router.post('/po/:id/:decision', (req, res, next) => {
  const decision = req.params.decision;
  if (decision !== 'approve' && decision !== 'reject') return next();
  const user: Person = res.locals.user;
  if (user.kind !== 'BO') return res.status(403).json({ error: 'Only the business owner can approve or reject purchase orders.' });
  const reason = typeof req.body.reason === 'string' ? cleanText(req.body.reason) : '';
  if (decision === 'reject' && poReasonError('Rejected', reason)) return res.status(400).json({ errors: { apReason: poReasonError('Rejected', reason) } });

  return step(req, res, ['Awaiting Approval'], async (conn, po) => {
    const expected = addDays(today(), po.leadDays);
    const error = decision === 'approve'
      ? await updatePo(conn, user, po, { Status: 'Approved', Decision_Date: now(), Expected_Delivery_Date: expected })
      : await updatePo(conn, user, po, { Status: 'Rejected', Decision_Date: now(), Reason: reason });
    if (!error) await notify(conn, decision === 'approve'
      // the administrator sends the approved PO to the supplier by hand (the system doesn't email it)
      ? { company: user.company_id, type: 'po', severity: 'g', title: `${po.PO_No} was approved`, body: `Download the PDF and email it to ${po.supplier}`, link: `/suppliers?po=${po.PO_No}` }
      : { company: user.company_id, type: 'po', severity: 'r', title: `${po.PO_No} was rejected`, body: `${reason} · ${po.supplier}`, link: '/suppliers' });
    return error || { ok: true, code: po.PO_No, supplier: po.supplier, message: `${po.PO_No} ${decision === 'approve' ? 'approved' : 'rejected'}` };
  });
});

// record the goods received for an approved PO: per waiting line the quantity received (up to what was ordered) and
// its expiry date (or none). A line already received from its ingredient's page stays as it is. Each line with a
// quantity is received (see server/receive.ts); a line left at 0 stays at 0 received (it did not come) and takes no
// expiry date. Then the PO is Received.
router.post('/po/:id/receive', (req, res) => step(req, res, ['Approved'], async (conn, po) => {
  const user: Person = res.locals.user;
  const lines = await poLines(conn, po.PO_ID);
  const open = lines.filter(isWaiting);
  const got = req.body.lines ?? {};
  const read = (id: string) => ({ qty: noSpaces(got[id]?.qty), expiry: noSpaces(got[id]?.expiry) });

  // check every waiting line first (each line's batch is received today)
  const errors: Record<string, string> = {};
  for (const l of open) {
    const { qty, expiry } = read(l.Ingredient_ID);
    const q = columnErrors(Purchase_Order_Line, { Quantity_Received: qty, Quantity_Ordered: String(l.Quantity_Ordered) });
    if (q.Quantity_Received) errors['qty' + l.Ingredient_ID] = q.Quantity_Received;
    else if (r3(Number(l.stock) + Number(qty)) > MAX_QTY) errors['qty' + l.Ingredient_ID] = `${l.name} would go over 9,999,999.999 ${l.unit} in stock`;
    const e = expiryWithQty(qty, expiry);
    if (e) errors['exp' + l.Ingredient_ID] = e;
  }
  // a PO that nothing was received on yet needs at least one quantity
  if (!hasErrors(errors) && open.length === lines.length && open.every(l => !(Number(read(l.Ingredient_ID).qty) > 0))) {
    errors.rcvAll = 'Enter the quantity received for at least one line';
  }
  if (hasErrors(errors)) return { errors };

  const added: { name: string; unit: string; qty: number }[] = [];
  for (const l of open) {
    const { qty, expiry } = read(l.Ingredient_ID);
    const q = r3(Number(qty));
    if (q > 0) {
      await receivePoLine(conn, user, po, l, q, expiry || null);
      added.push({ name: l.name, unit: l.unit, qty: q });
    }
  }
  await finishPo(conn, user, po, lines);
  return { ok: true, code: po.PO_No, lines: added, message: 'Stock updated' };
}));

// cancel a purchase order with a reason, any time before anything on it is received (→ Cancelled). Once a line is
// received (from its ingredient's page) the PO can't be cancelled: the rest is received instead, 0 for what did not come.
router.post('/po/:id/cancel', (req, res) => {
  const reason = typeof req.body.reason === 'string' ? cleanText(req.body.reason) : '';
  const error = poReasonError('Cancelled', reason);
  if (error) return res.status(400).json({ errors: { cancelReason: error } });
  return step(req, res, ['Draft', 'Awaiting Approval', 'Approved', 'Rejected'], async (conn, po) => {
    if (!(await poLines(conn, po.PO_ID)).every(isWaiting)) {
      return `${po.PO_No} is partly received, so it can’t be cancelled · receive the rest instead (0 for an item that did not come)`;
    }
    const e = await updatePo(conn, res.locals.user, po, { Status: 'Cancelled', Reason: reason });
    return e || { ok: true, code: po.PO_No, message: `${po.PO_No} cancelled` };
  });
});

// ---------- supplier directory ----------

// the lists the supplier check needs: other supplier names (capital letters ignored)
async function supplierContext(companyId: string, exceptId: string) {
  const [names] = await db.query<any[]>('SELECT LOWER(Supplier_Name) AS n FROM Supplier WHERE Business_Owner_ID = ? AND Supplier_ID <> ?', [companyId, exceptId]);
  return { names: names.map(r => r.n) };
}

// the Supplier columns the form fills in (the form arrives cleaned: see cleanSupplier)
const columnsOf = (f: Record<string, string>) => ({
  Supplier_Name: cleanText(f.supName), Contact_Person: cleanText(f.supContact), Phone_No: phoneE164(f.supCountry, noSpaces(f.supPhone)),
  Email: noSpaces(f.supEmail).toLowerCase(), Lead_Time_Days: Number(noSpaces(f.supLead)), Payment_Terms: f.supTerms,
});

// load one supplier of this company
async function findSupplier(companyId: string, id: unknown) {
  const [[sup]] = await db.query<any[]>('SELECT * FROM Supplier WHERE Supplier_ID = ? AND Business_Owner_ID = ?', [idOf(id, ID.supplier), companyId]);
  return sup ?? null;
}

// add a supplier (its ingredients are linked from each ingredient's form)
router.post('/directory', async (req, res) => {
  const user: Person = res.locals.user;
  const f = cleanSupplier(readForm(req.body));
  const errors = checkSupplier(f, await supplierContext(user.company_id, ''));
  if (hasErrors(errors)) return res.status(400).json({ errors });
  await transaction(async conn => {
    const row = { Supplier_ID: await nextId(conn, 'Supplier', 'Supplier_ID', 'S', 4), ...columnsOf(f), Status: 'Active', Business_Owner_ID: user.company_id };
    await conn.query('INSERT INTO Supplier SET ?', [row]);
    await logAudit(conn, user, 'Create', 'Supplier', row.Supplier_ID, null, row);
  });
  res.json({ ok: true, message: 'Supplier added' });
});

// edit a supplier
router.put('/directory/:id', async (req, res) => {
  const user: Person = res.locals.user;
  const sup = await findSupplier(user.company_id, req.params.id);
  if (!sup) return res.status(404).json({ error: 'That supplier no longer exists.' });
  const f = cleanSupplier(readForm(req.body));
  const errors = checkSupplier(f, await supplierContext(user.company_id, sup.Supplier_ID));
  if (hasErrors(errors)) return res.status(400).json({ errors });
  await transaction(async conn => {
    const next = columnsOf(f);
    await conn.query('UPDATE Supplier SET ? WHERE Supplier_ID = ?', [next, sup.Supplier_ID]);
    const diff = changes(sup, next);
    if (diff) await logAudit(conn, user, 'Update', 'Supplier', sup.Supplier_ID, diff.old, diff.new);
  });
  res.json({ ok: true, message: 'Supplier updated' });
});

// archive a supplier (not while a purchase order of theirs is Draft, Awaiting Approval or Approved) or restore one
router.post('/directory/:id/:action', async (req, res, next) => {
  const { action } = req.params;
  if (action !== 'archive' && action !== 'restore') return next();
  const user: Person = res.locals.user;
  const sup = await findSupplier(user.company_id, req.params.id);
  if (!sup) return res.status(404).json({ error: 'That supplier no longer exists.' });
  const result = await transaction(async conn => {
    if (action === 'archive') {
      const [[open]] = await conn.query<any[]>('SELECT COUNT(*) AS n FROM Purchase_Order WHERE Supplier_ID = ? AND Status IN (?)', [sup.Supplier_ID, OPEN]);
      if (Number(open.n)) return { error: `${sup.Supplier_Name} has ${open.n} purchase ${Number(open.n) === 1 ? 'order' : 'orders'} in progress · receive or cancel ${Number(open.n) === 1 ? 'it' : 'them'} first` };
    }
    const status = action === 'archive' ? 'Archived' : 'Active';
    await conn.query('UPDATE Supplier SET Status = ? WHERE Supplier_ID = ?', [status, sup.Supplier_ID]);
    if (sup.Status !== status) await logAudit(conn, user, 'Update', 'Supplier', sup.Supplier_ID, { Status: sup.Status }, { Status: status });
    // a restored supplier's low ingredients go on a draft again
    if (status === 'Active') {
      const [low] = await conn.query<any[]>("SELECT Ingredient_ID AS id FROM Ingredient WHERE Supplier_ID = ? AND Status = 'Active' AND Quantity <= Minimum_Stock_Level", [sup.Supplier_ID]);
      for (const l of low) await draftForLow(conn, l.id);
    }
    return { ok: true, message: action === 'archive' ? `${sup.Supplier_Name} archived · find it under the Archived filter` : `${sup.Supplier_Name} restored` };
  });
  if ('error' in result) return res.status(400).json(result);
  res.json(result);
});

// remove a supplier that was never used: no ingredient linked and no purchase order (otherwise archive it)
router.delete('/directory/:id', async (req, res) => {
  const user: Person = res.locals.user;
  const sup = await findSupplier(user.company_id, req.params.id);
  if (!sup) return res.status(404).json({ error: 'That supplier no longer exists.' });
  const result = await transaction(async conn => {
    const [[used]] = await conn.query<any[]>(
      `SELECT (SELECT COUNT(*) FROM Ingredient WHERE Supplier_ID = ?) AS ings, (SELECT COUNT(*) FROM Purchase_Order WHERE Supplier_ID = ?) AS pos`,
      [sup.Supplier_ID, sup.Supplier_ID]);
    if (Number(used.ings)) return { error: `${sup.Supplier_Name} supplies ${used.ings} ${Number(used.ings) === 1 ? 'ingredient' : 'ingredients'} · archive it instead` };
    if (Number(used.pos)) return { error: `${sup.Supplier_Name} is on past purchase orders · archive it instead` };
    await logAudit(conn, user, 'Delete', 'Supplier', sup.Supplier_ID, sup, null);
    await conn.query('DELETE FROM Supplier WHERE Supplier_ID = ?', [sup.Supplier_ID]);
    return { ok: true, message: `${sup.Supplier_Name} removed` };
  });
  if ('error' in result) return res.status(400).json(result);
  res.json(result);
});

// who drafted, submitted, approved, rejected, received or cancelled what, and supplier changes, newest first
auditRoute(router, ['Supplier', 'Purchase_Order', 'Purchase_Order_Line']);

export default router;
