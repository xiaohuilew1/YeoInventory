// Reading the audit trail: Audit_Log keeps the action, ids and the changed columns as JSON; this turns each row
// into the line the timeline shows, e.g. "Rice · minimum level 3 kg → 5 kg".
import { Router } from 'express';
import { db, whoSql, batchNoSql } from './db';
import { only, MANAGERS } from './roles';
import { leadLabel, COUNT_CORRECTION, type TableName, type AuditAction } from '../shared/codes';
import { fmtQty } from '../shared/ingredients';

type Row = { id: string; action: AuditAction; table: TableName; record: string; old: any; new: any; who: string; actor: string; at: string };
type Names = { ing: Map<string, { name: string; unit: string }>; dish: Map<string, string>; sup: Map<string, string>; order: Map<string, string>; po: Map<string, string>; person: Map<string, string>; batch: Map<string, number> };

// what each column is called in a sentence
const LABELS: Record<string, string> = {
  Ingredient_Name: 'name', Item_Name: 'name', Supplier_Name: 'name', Category: 'category', Unit: 'unit', Quantity: 'quantity',
  Minimum_Stock_Level: 'minimum level', Unit_Price: 'unit cost', Storage_Location: 'location', Supplier_ID: 'supplier',
  Selling_Price: 'price', Availability_Status: 'availability', Reason: 'reason', Total_Amount: 'total', Contact_Person: 'contact',
  Phone_No: 'phone', Email: 'email', Lead_Time_Days: 'lead time', Payment_Terms: 'payment terms', Category_Name: 'name',
  Expected_Delivery_Date: 'expected delivery', Decision_Date: 'decision date', Quantity_Remaining: 'left', Quantity_Received: 'received',
  Quantity_Ordered: 'quantity', Quantity_Per_Serving: 'amount', Expiry_Date: 'expiry', Remarks: 'remark', Trend_Insight: 'insight',
  Status: 'status', Failed_Attempts: 'failed attempts', Position: 'position',
};

// a stored value the way a person reads it (statuses are already full words; prices get RM)
function show(table: TableName, column: string, v: any, names: Names) {
  if (v === null || v === undefined || v === '') return 'not set';
  if (/Price|Total_Amount/.test(column)) return 'RM ' + Number(v).toFixed(2);
  if (column === 'Lead_Time_Days') return leadLabel(Number(v));
  if (column === 'Supplier_ID') return names.sup.get(v) ?? v;
  return String(v);
}

// columns kept in the audit row but left out of the sentence (who decided and when is already on the line)
const QUIET = ['Business_Owner_ID', 'Decision_Date', 'Trend_Insight', 'End_Date', 'By', 'Category_Type'];

// "minimum level 3 → 5, unit cost RM 4.00 → RM 4.50" (a changed password only says so)
const changeList = (r: Row, names: Names) => Object.keys(r.new ?? {}).filter(k => !QUIET.includes(k))
  // a password or PIN is never shown, only that it changed
  .map(k => (k === 'Password' || k === 'PIN' ? `${k === 'PIN' ? 'PIN' : 'password'} changed` : `${LABELS[k] ?? k} ${show(r.table, k, r.old?.[k], names)} → ${show(r.table, k, r.new[k], names)}`))
  .join(', ') || 'updated';

// a staff account's changes, in the Staff page's words ("position Cashier → Kitchen · PIN reset")
function staffChanges(r: Row) {
  const o = r.old ?? {}, n = r.new ?? {}, out: string[] = [];
  const name = n.Admin_Name ?? n.Staff_Name;
  if (name !== undefined) out.push(`name ${o.Admin_Name ?? o.Staff_Name} → ${name}`);
  if (n.Position !== undefined) out.push(`position ${o.Position} → ${n.Position}`);
  if (n.Sign_In_Method !== undefined) out.push(`sign-in method ${o.Sign_In_Method} → ${n.Sign_In_Method === 'Google' ? 'Google · Google account linked' : 'Password'}`);
  if (n.Email !== undefined) out.push('email updated');
  if (n.Phone_No !== undefined) out.push('phone updated');
  if (n.ID_No !== undefined) out.push(/^[0-9]{12}$/.test(n.ID_No) ? 'IC number updated' : 'passport number updated');
  if (n.Date_Of_Birth !== undefined) out.push('date of birth updated');
  if (n.Gender !== undefined) out.push('gender updated');
  if (n.Nationality !== undefined) out.push('nationality updated');
  if (n.Status !== undefined) {
    const self = r.actor === r.record; // the account locked itself with wrong tries
    out.push(n.Status === 'Locked' ? (self ? `locked after 3 wrong ${r.table === 'General_Staff' ? 'PIN' : 'password'} attempts` : 'locked')
      : n.Status === 'Deactivated' ? 'deactivated' : o.Status === 'Locked' ? 'unlocked' : 'reactivated');
  }
  if (n.PIN !== undefined) out.push('PIN reset');
  if (n.Password !== undefined) out.push('password reset');
  return out.join(' · ') || 'no changes';
}

// the business owner's own changes, in the profile page's words ("Company · phone updated")
function ownerChanges(r: Row) {
  const o = r.old ?? {}, n = r.new ?? {};
  const me: string[] = [], co: string[] = [], sec: string[] = [];
  if ('Owner_Name' in n) me.push(`name ${o.Owner_Name} → ${n.Owner_Name}`);
  if ('Email' in n) me.push(`email ${o.Email} → ${n.Email} · confirmation sent`);
  if ('Company_Name' in n) co.push(`name ${o.Company_Name} → ${n.Company_Name}`);
  if ('Business_Type' in n) co.push(`business type → ${n.Business_Type}`);
  if ('Company_Contact_No' in n) co.push('phone updated');
  if ('Company_Address' in n) co.push('address updated');
  if ('Sign_In_Method' in n) sec.push(`sign-in method ${o.Sign_In_Method} → ${n.Sign_In_Method === 'Google' ? 'Google · account linked' : 'Password'}`);
  if ('Password' in n) sec.push('password changed');
  if ('Status' in n) sec.push(n.Status === 'Deactivated' ? 'company account closed' : `status → ${n.Status}`);
  return [me.length && 'Personal details · ' + me.join(' · '), co.length && 'Company · ' + co.join(' · '), sec.length && 'Sign-in & security · ' + sec.join(' · ')]
    .filter(Boolean).join(' · ') || 'no changes';
}

// a stock change of an ingredient (wastage, a stock count or a delivery; see logStockChange), in the Edit ingredient
// format: "quantity 9 → 8 · Batch #1 · Spoiled", "quantity 9 → 7 · Stock count · weekly stock take"
function stockChange(r: Row) {
  const n = r.new, count = n.Reason === COUNT_CORRECTION;
  return [`quantity ${fmtQty(r.old?.Quantity)} → ${fmtQty(n.Quantity)}`, count ? 'Stock count' : n.Batch, count ? n.Note : n.Reason].filter(Boolean).join(' · ');
}

// the line for one audit row: "<what it is about> · <what happened>"
function describe(r: Row, names: Names) {
  const v = r.new ?? r.old ?? {};
  const [a, b] = r.record.split(',');
  const ing = (id: string) => names.ing.get(id) ?? { name: v.Ingredient_Name ?? id, unit: v.Unit ?? '' };
  const done = r.action === 'Create' ? null : r.action === 'Delete' ? 'deleted' : changeList(r, names);
  switch (r.table) {
    // (an ingredient has no Reason column: an update that has one is a stock change)
    case 'Ingredient': return `${names.ing.get(r.record)?.name ?? v.Ingredient_Name ?? r.record} · ${r.action === 'Update' && r.new && 'Reason' in r.new ? stockChange(r) : done ?? 'new ingredient'}`;
    case 'Batch': {
      // "Batch #2" (a batch whose ingredient was deleted has no number any more)
      const g = ing(v.Ingredient_ID ?? ''), no = names.batch.get(r.record), label = no ? `Batch #${no}` : 'batch';
      return `${g.name} · ${done ? `${label} · ${done}` : `new ${label} · ${fmtQty(v.Quantity_Received)} ${g.unit}, ${v.Expiry_Date ? 'expires ' + v.Expiry_Date : 'no expiry'}`}`;
    }
    case 'Menu_Item': return `${names.dish.get(r.record) ?? v.Item_Name ?? r.record} · ${done ?? 'new menu item'}`;
    case 'Recipe_Line': {
      const g = ing(b);
      const line = `${g.name} ${fmtQty(v.Quantity_Per_Serving)} ${v.Unit ?? ''}`.trim();
      return `${names.dish.get(a) ?? a} · recipe ${r.action === 'Create' ? line + ' added' : r.action === 'Delete' ? g.name + ' removed' : g.name + ' · ' + done}`;
    }
    case 'Orders': return `${names.order.get(r.record) ?? v.Order_No ?? r.record} · ${done ?? 'order received · RM ' + Number(v.Total_Amount ?? 0).toFixed(2)}`;
    case 'Order_Item': {
      const dish = names.dish.get(b) ?? b;
      return `${names.order.get(a) ?? a} · ${r.action === 'Create' ? `${dish} × ${v.Quantity} added` : r.action === 'Delete' ? `${dish} removed` : `${dish} · ${done}`}`;
    }
    case 'Supplier': return `${names.sup.get(r.record) ?? v.Supplier_Name ?? r.record} · ${done ?? 'new supplier'}`;
    case 'Purchase_Order': return `${names.po.get(r.record) ?? v.PO_No ?? r.record} · ${done ?? 'draft created'}`;
    case 'Purchase_Order_Line': {
      const g = ing(b);
      return `${names.po.get(a) ?? a} · ${r.action === 'Create' ? `${g.name} ${fmtQty(v.Quantity_Ordered)} ${g.unit} added` : r.action === 'Delete' ? `${g.name} removed` : `${g.name} · ${done}`}`;
    }
    case 'Category': {
      const list = v.Category_Type === 'Location' ? 'storage location' : `${String(v.Category_Type ?? '').toLowerCase()} category`;
      return `${v.Category_Name ?? r.record} · ${r.action === 'Create' ? list + ' added' : r.action === 'Delete' ? list + ' removed' : done}`;
    }
    case 'Report': return `${v.Report_Type ?? ''} report ${v.Start_Date ?? ''} to ${v.End_Date ?? ''}`.trim() + ` · ${done ?? 'generated'}`;
    case 'Business_Owner': return r.action === 'Create' ? `${v.Owner_Name ?? r.record} · business owner account created` : ownerChanges(r);
    case 'Administrator':
    case 'General_Staff': {
      const head = `${r.record} ${names.person.get(r.record) ?? v.Admin_Name ?? v.Staff_Name ?? ''}`.trim();
      const role = r.table === 'Administrator' ? 'Administrator' : v.Position ?? 'Staff';
      if (r.action === 'Create') return `${head} · ${role} account created${v.Sign_In_Method === 'Google' ? ' · signs in with Google' : ''}`;
      if (r.action === 'Delete') return `${head} · ${role} account deleted · had no records`;
      return `${head} · ${staffChanges(r)}`;
    }
    default: return `${r.record} · ${done ?? 'created'}`;
  }
}

// read the newest audit rows of one shop for some tables, each with its line, who and when
export async function auditRows(companyId: string, tables: TableName[], limit: number, keep: (r: Row) => boolean = () => true) {
  const [rows] = await db.query<any[]>(
    `SELECT a.Log_ID AS id, a.Action AS action, a.Table_Name AS \`table\`, a.Record_ID AS record, a.Old_Value AS old,
            a.New_Value AS new, a.Log_Time AS at, ${whoSql('a')} AS who,
            COALESCE(a.Business_Owner_ID, a.Administrator_ID, a.General_Staff_ID) AS actor
     FROM Audit_Log a
     WHERE a.Table_Name IN (?) AND (a.Business_Owner_ID = ?
        OR a.Administrator_ID IN (SELECT Administrator_ID FROM Administrator WHERE Business_Owner_ID = ?)
        OR a.General_Staff_ID IN (SELECT General_Staff_ID FROM General_Staff WHERE Business_Owner_ID = ?))
     ORDER BY a.Log_ID DESC LIMIT ?`, [tables, companyId, companyId, companyId, limit * 3]);
  const list: Row[] = rows.map(r => ({ ...r, old: r.old ? JSON.parse(r.old) : null, new: r.new ? JSON.parse(r.new) : null }))
    .filter(keep).slice(0, limit);

  // the current names of everything mentioned (deleted records fall back to their old values)
  const [ing] = await db.query<any[]>('SELECT Ingredient_ID AS id, Ingredient_Name AS name, Unit AS unit FROM Ingredient WHERE Business_Owner_ID = ?', [companyId]);
  const [dish] = await db.query<any[]>('SELECT Menu_Item_ID AS id, Item_Name AS name FROM Menu_Item WHERE Business_Owner_ID = ?', [companyId]);
  const [sup] = await db.query<any[]>('SELECT Supplier_ID AS id, Supplier_Name AS name FROM Supplier WHERE Business_Owner_ID = ?', [companyId]);
  const [po] = await db.query<any[]>(
    'SELECT PO_ID AS id, PO_No AS name FROM Purchase_Order WHERE Business_Owner_ID = ?', [companyId]);
  const orderIds = [...new Set(list.flatMap(r => [r.table === 'Orders' || r.table === 'Order_Item' ? r.record.split(',')[0] : '', (r.new ?? r.old)?.Order_ID ?? '']).filter(Boolean))];
  const [orders] = orderIds.length ? await db.query<any[]>('SELECT Order_ID AS id, Order_No AS name FROM Orders WHERE Order_ID IN (?)', [orderIds]) : [[]];
  const batchIds = [...new Set(list.filter(r => r.table === 'Batch').map(r => r.record))];
  const [batches] = batchIds.length ? await db.query<any[]>(`SELECT b.Batch_ID AS id, ${batchNoSql('b')} AS no FROM Batch b WHERE b.Batch_ID IN (?)`, [batchIds]) : [[]];
  const [people] = await db.query<any[]>(
    `SELECT Administrator_ID AS id, Admin_Name AS name FROM Administrator WHERE Business_Owner_ID = ?
     UNION ALL SELECT General_Staff_ID, Staff_Name FROM General_Staff WHERE Business_Owner_ID = ?`, [companyId, companyId]);
  const names: Names = {
    person: new Map(people.map(r => [r.id, r.name])),
    ing: new Map(ing.map(r => [r.id, r])), dish: new Map(dish.map(r => [r.id, r.name])), sup: new Map(sup.map(r => [r.id, r.name])),
    order: new Map((orders as any[]).map(r => [r.id, r.name])), po: new Map(po.map(r => [r.id, r.name])),
    batch: new Map((batches as any[]).map(r => [r.id, Number(r.no)])),
  };
  // the system's own changes (see systemActor) and a staff account that locked itself after 3 wrong tries show as "System"
  const system = (r: Row) => (r.new ?? r.old)?.By === 'System'
    || ((r.table === 'Administrator' || r.table === 'General_Staff') && r.actor === r.record && r.new?.Status === 'Locked');
  return list.map(r => ({ id: r.id, action: r.action, table: r.table, record: r.record, who: system(r) ? 'System' : r.who ?? 'Someone', at: r.at, detail: describe(r, names) }));
}

// GET /audit for a module: its tables' rows, newest first. The audit trail is for the business owner and
// administrators only, in every module (the pages show it only to them).
export function auditRoute(router: Router, tables: TableName[], keep?: (r: any) => boolean) {
  router.get('/audit', only(...MANAGERS), async (req, res) => {
    res.json({ audit: await auditRows(res.locals.user.company_id, tables, 100, keep) });
  });
}
