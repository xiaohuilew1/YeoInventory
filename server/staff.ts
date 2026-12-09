// Staff accounts: the business owner adds, edits, unlocks, deactivates and deletes Administrator and
// General_Staff accounts. Business owner only. Rules come from shared/staff.ts and the two table schemas.
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { db, transaction, logAudit, nextId, changes, Person, ID } from './db';
import { readForm, hasErrors, Form } from '../shared/validate';
import { checkStaff, positionOf, staffPhone } from '../shared/staff';
import { Administrator, General_Staff, columnErrors, idTypeOf } from '../shared/schemas';
import { ACCOUNT_STATUS, SIGN_IN_METHOD, oneOf } from '../shared/codes';
import { auditRoute } from './audit';
import { googleAccount } from './google';

const router = Router();

// only the business owner manages staff
router.use((req, res, next) => (res.locals.user.kind === 'BO' ? next() : res.status(403).json({ error: 'Only the business owner can manage staff.' })));

// the two tables: which one an id belongs to, its id and name columns
const TABLE = {
  adm: { table: 'Administrator' as const, key: 'Administrator_ID', name: 'Admin_Name', prefix: 'AD', schema: Administrator },
  gs: { table: 'General_Staff' as const, key: 'General_Staff_ID', name: 'Staff_Name', prefix: 'GS', schema: General_Staff },
};
const kindOf = (id: string) => (ID.admin.test(id) ? 'adm' : ID.staff.test(id) ? 'gs' : null);

// one staff account of this shop, with which table it is in (null when it isn't one)
async function findStaff(companyId: string, id: string) {
  const kind = kindOf(id);
  if (!kind) return null;
  const t = TABLE[kind];
  const [[row]] = await db.query<any[]>(`SELECT * FROM ${t.table} WHERE ${t.key} = ? AND Business_Owner_ID = ?`, [id, companyId]);
  return row ? { kind, t, row } : null;
}

// how many records an account has: its audit trail lines (an order it recorded is one) and its stock moves
async function recordsOf(id: string) {
  const [[r]] = await db.query<any[]>(
    `SELECT (SELECT COUNT(*) FROM Audit_Log WHERE ? IN (Business_Owner_ID, Administrator_ID, General_Staff_ID))
          + (SELECT COUNT(*) FROM Stock_Movement WHERE ? IN (Business_Owner_ID, Administrator_ID, General_Staff_ID)) AS n`, [id, id]);
  return Number(r.n);
}

// what the add / edit check needs: everyone else's email and IC / passport number with its nationality
// (unique across all accounts), and the phone numbers already on this team (an Administrator's email can't be an owner's either)
async function teamContext(companyId: string, exceptId: string, kind: string) {
  const [rows] = await db.query<any[]>(
    `SELECT Administrator_ID AS id, Email AS email, ID_No AS idNo, Nationality AS nat, Phone_No AS phone, Business_Owner_ID AS shop FROM Administrator
     UNION ALL SELECT General_Staff_ID, Email, ID_No, Nationality, Phone_No, Business_Owner_ID FROM General_Staff`);
  const [owners] = kind === 'adm' ? await db.query<any[]>('SELECT Email AS email FROM Business_Owner') : [[]];
  return {
    team: [
      ...rows.filter(r => r.id !== exceptId).map(r => ({ email: r.email, idNo: r.idNo, nat: r.nat, phone: r.shop === companyId ? r.phone : '' })),
      ...(owners as any[]).map(o => ({ email: o.email, idNo: '', nat: '', phone: '' })),
    ],
  };
}

// the person's columns as the form fills them in (the nationality's alpha-3 code decides ID_Type: MYS gives an IC)
function columnsOf(f: Form, kind: 'adm' | 'gs') {
  const common = {
    Email: f.sEmail.trim().toLowerCase(), ID_Type: idTypeOf(f.sNat), ID_No: f.sIc.trim().toUpperCase(), Gender: f.sGender,
    Date_Of_Birth: f.sDob.trim(), Nationality: f.sNat.trim(), Phone_No: staffPhone(f),
  };
  return kind === 'adm' ? { Admin_Name: f.sName.trim(), ...common } : { Staff_Name: f.sName.trim(), ...common, Position: positionOf(f) };
}

// a Google account linked on this page for this email (the owner signed in with it in Google's popup)
function linkedGoogle(req: any, email: string) {
  const link = req.session.googleLink;
  return link && link.email === email.trim().toLowerCase() ? link : null;
}

// a whole row must pass its table's schema before it is saved (the database would refuse it anyway)
function mustPass(schema: typeof Administrator | typeof General_Staff, row: Record<string, unknown>) {
  const errors = columnErrors(schema, row);
  if (hasErrors(errors)) throw new Error('Staff row failed its schema: ' + JSON.stringify(errors));
}

// what the audit trail keeps of a row: everything except the hashes and the Google id
const shown = ({ Password_Hash, PIN_Hash, Google_ID, ...rest }: Record<string, unknown>) => rest;

// ---------- the register ----------

// everyone on the team, the business owner first: their details, records, last active and when added
router.get('/', async (req, res) => {
  const companyId = res.locals.user.company_id;
  const [[owner]] = await db.query<any[]>(
    `SELECT Business_Owner_ID AS id, 'own' AS kind, Owner_Name AS name, Email AS email, Company_Contact_No AS phone, Status AS st,
            Failed_Attempts AS fails, Created_Date AS added, Company_Code AS code FROM Business_Owner WHERE Business_Owner_ID = ?`, [companyId]);
  const [admins] = await db.query<any[]>(
    `SELECT Administrator_ID AS id, 'adm' AS kind, Sign_In_Method AS method, Admin_Name AS name, Email AS email, Phone_No AS phone,
            ID_Type AS idType, ID_No AS idNo, Gender AS gender, Date_Of_Birth AS dob, Nationality AS nat, Status AS st, Failed_Attempts AS fails,
            Created_Date AS added FROM Administrator WHERE Business_Owner_ID = ?`, [companyId]);
  const [general] = await db.query<any[]>(
    `SELECT General_Staff_ID AS id, 'gs' AS kind, Position AS position, Staff_Name AS name, Email AS email, Phone_No AS phone,
            ID_Type AS idType, ID_No AS idNo, Gender AS gender, Date_Of_Birth AS dob, Nationality AS nat, Status AS st, Failed_Attempts AS fails,
            Created_Date AS added FROM General_Staff WHERE Business_Owner_ID = ?`, [companyId]);

  // records and the latest one per person (audit trail lines and stock moves)
  const [acts] = await db.query<any[]>(
    `SELECT who, SUM(n) AS n, MAX(last) AS last FROM (
       SELECT COALESCE(Business_Owner_ID, Administrator_ID, General_Staff_ID) AS who, COUNT(*) AS n, MAX(Log_Time) AS last FROM Audit_Log GROUP BY who
       UNION ALL
       SELECT COALESCE(Business_Owner_ID, Administrator_ID, General_Staff_ID), COUNT(*), MAX(Movement_Date) FROM Stock_Movement GROUP BY 1
     ) t GROUP BY who`);
  // the latest sign in per person, from the sessions still kept (there is no "last sign in" column)
  const [sessions] = await db.query<any[]>('SELECT data FROM sessions');
  const signedIn = new Map<string, number>();
  for (const s of sessions) {
    try {
      const d = JSON.parse(s.data);
      if (d.who?.id && d.signedInAt) signedIn.set(d.who.id, Math.max(signedIn.get(d.who.id) ?? 0, d.signedInAt));
    } catch { /* not a session we wrote */ }
  }
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };

  const people = [owner, ...admins, ...general].map(p => {
    const a = acts.find(x => x.who === p.id);
    const last = [a?.last, signedIn.has(p.id) ? stamp(signedIn.get(p.id)!) : null].filter(Boolean).sort().pop() ?? null;
    const pos = p.position === 'Cashier' ? 'cash' : p.position === 'Kitchen' ? 'kit' : p.position ? 'oth' : undefined;
    return { ...p, pos, posName: pos === 'oth' ? p.position : '', logs: Number(a?.n ?? 0), last, you: p.kind === 'own' };
  });
  res.json({ people, companyCode: owner.code });
});

// ---------- Google ----------

// link a Google account for an Administrator who will sign in with Google: the business owner completes
// Google's own sign-in in the popup, and the account must be the one for the email on the form
router.post('/google/link', async (req, res) => {
  const g = await googleAccount(req.body.code);
  if ('error' in g) return res.status(400).json({ error: g.error });
  const email = String(req.body.email ?? '').trim().toLowerCase();
  if (email && g.email !== email) return res.status(400).json({ error: `That Google account is ${g.email} · it must be ${email}` });
  const [used] = await db.query<any[]>('SELECT 1 FROM Business_Owner WHERE Google_ID = ? UNION SELECT 1 FROM Administrator WHERE Google_ID = ?', [g.googleId, g.googleId]);
  if (used.length) return res.status(400).json({ error: 'That Google account is already linked to another account' });
  req.session.googleLink = g;
  res.json({ email: g.email, ending: g.googleId.slice(-4) });
});

// ---------- add ----------

router.post('/', async (req, res) => {
  const user: Person = res.locals.user;
  const f = readForm(req.body);
  const kind = f.sRole === 'adm' || f.sRole === 'gs' ? f.sRole : null;
  const errors = checkStaff(f, { editing: false, resetting: false }, await teamContext(user.company_id, '', f.sRole));
  // an Administrator signs in with a password, or with the Google account linked on this page (never an empty Google_ID)
  if (kind === 'adm' && !oneOf(SIGN_IN_METHOD, f.sMethod)) errors.fMethod = 'Choose a sign-in method';
  const google = kind === 'adm' && f.sMethod === 'Google' ? linkedGoogle(req, f.sEmail) : null;
  if (kind === 'adm' && f.sMethod === 'Google' && !google) errors.fMethod = 'Link Google to continue';
  if (!kind || hasErrors(errors)) return res.status(400).json({ errors });

  const t = TABLE[kind];
  const id = await transaction(async conn => {
    const row: Record<string, unknown> = {
      [t.key]: await nextId(conn, t.table, t.key, t.prefix, 4), ...columnsOf(f, kind),
      ...(kind === 'adm'
        ? { Sign_In_Method: f.sMethod, Password_Hash: f.sMethod === 'Password' ? await bcrypt.hash(f.sPw, 10) : null, Google_ID: google?.googleId ?? null }
        : { PIN_Hash: await bcrypt.hash(f.sPin, 10) }),
      Failed_Attempts: 0, Status: 'Active', Business_Owner_ID: user.company_id,
    };
    mustPass(t.schema, row);
    await conn.query(`INSERT INTO ${t.table} SET ?`, [row]);
    await logAudit(conn, user, 'Create', t.table, String(row[t.key]), null, shown(row));
    return String(row[t.key]);
  });
  delete req.session.googleLink;
  res.json({ id });
});

// ---------- edit ----------

router.put('/:id', async (req, res) => {
  const user: Person = res.locals.user;
  const found = await findStaff(user.company_id, req.params.id);
  if (!found) return res.status(404).json({ error: 'That account no longer exists.' });
  const { t, row: old } = found;
  const kind = found.kind as 'adm' | 'gs';
  // the account type can't change in an edit
  const f: Form = { ...readForm(req.body), sRole: kind };
  const resetting = f.sReset === '1';
  const method = kind === 'adm' ? f.sMethod : '';
  const wasGoogle = kind === 'adm' && old.Sign_In_Method === 'Google' && method === 'Password';
  const errors = checkStaff(f, { editing: true, resetting, wasGoogle }, await teamContext(user.company_id, old[t.key], kind));
  if (!oneOf(ACCOUNT_STATUS, f.sStatus)) errors.fStatus = 'Choose a status';
  if (kind === 'adm' && !oneOf(SIGN_IN_METHOD, method)) errors.fMethod = 'Choose a sign-in method';
  // switching to Google needs a freshly linked Google account
  const google = kind === 'adm' && method === 'Google' && old.Sign_In_Method !== 'Google' ? linkedGoogle(req, f.sEmail) : null;
  if (kind === 'adm' && method === 'Google' && old.Sign_In_Method !== 'Google' && !google) errors.fMethod = 'Link Google to continue';
  if (hasErrors(errors)) return res.status(400).json({ errors });

  // the new values; a new secret only when it is reset (or a Google account switches to a password)
  const next: Record<string, unknown> = { ...columnsOf(f, kind), Status: f.sStatus };
  if (old.Status === 'Locked' && f.sStatus === 'Active') next.Failed_Attempts = 0;   // unlocking starts the count again
  const secret: Record<string, unknown> = {};
  if (kind === 'adm') {
    next.Sign_In_Method = method;
    if (google) Object.assign(secret, { Google_ID: google.googleId, Password_Hash: null });
    if (method === 'Password' && (resetting || wasGoogle)) Object.assign(secret, { Password_Hash: await bcrypt.hash(f.sPw, 10), Google_ID: null });
  } else if (resetting) secret.PIN_Hash = await bcrypt.hash(f.sPin, 10);
  mustPass(t.schema, { ...old, ...next, ...secret });

  await transaction(async conn => {
    await conn.query(`UPDATE ${t.table} SET ? WHERE ${t.key} = ?`, [{ ...next, ...secret }, old[t.key]]);
    // the audit line lists what changed; a reset secret only says it was reset
    const diff = changes(old, next) ?? { old: {}, new: {} };
    if (secret.PIN_Hash) { diff.old.PIN_Hash = '••••'; diff.new.PIN_Hash = 'reset'; }
    if (secret.Password_Hash && method === 'Password') { diff.old.Password_Hash = '••••'; diff.new.Password_Hash = 'reset'; }
    delete diff.new.Failed_Attempts;
    if (Object.keys(diff.new).length) await logAudit(conn, user, 'Update', t.table, old[t.key], diff.old, diff.new);
  });
  delete req.session.googleLink;
  res.json({ ok: true });
});

// ---------- deactivate · reactivate · delete ----------

// set an account's status (Deactivated, or Active again with the failed tries cleared), with its audit line
async function setStatus(req: any, res: any, status: 'Active' | 'Deactivated') {
  const user: Person = res.locals.user;
  const found = await findStaff(user.company_id, req.params.id);
  if (!found) return res.status(404).json({ error: 'That account no longer exists.' });
  const { t, row } = found;
  if (row.Status === status) return res.json({ ok: true });
  await transaction(async conn => {
    await conn.query(`UPDATE ${t.table} SET Status = ?, Failed_Attempts = IF(? = 'Active', 0, Failed_Attempts) WHERE ${t.key} = ?`, [status, status, row[t.key]]);
    await logAudit(conn, user, 'Update', t.table, row[t.key], { Status: row.Status }, { Status: status });
  });
  res.json({ ok: true });
}
router.post('/:id/deactivate', (req, res) => setStatus(req, res, 'Deactivated'));
router.post('/:id/reactivate', (req, res) => setStatus(req, res, 'Active'));

// delete: only an account with no records at all (anything else can only be deactivated)
router.delete('/:id', async (req, res) => {
  const user: Person = res.locals.user;
  const found = await findStaff(user.company_id, req.params.id);
  if (!found) return res.status(404).json({ error: 'That account no longer exists.' });
  const { t, row } = found;
  const n = await recordsOf(row[t.key]);
  if (n) return res.status(400).json({ error: `This account has ${n.toLocaleString()} records, so it can’t be deleted · deactivate it instead` });
  await transaction(async conn => {
    // logged while the account still exists, then removed
    await logAudit(conn, user, 'Delete', t.table, row[t.key], shown(row), null);
    await conn.query(`DELETE FROM ${t.table} WHERE ${t.key} = ?`, [row[t.key]]);
  });
  res.json({ ok: true });
});

// every account added, edited, deactivated or deleted, newest first
auditRoute(router, ['Administrator', 'General_Staff']);

export default router;
