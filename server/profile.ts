// Your profile. Every role sees their own details and the devices they are signed in on (the sessions table).
// The business owner also edits their details and company (Business_Owner), chooses how they sign in, and can
// close the company account. The business owner and an administrator who signs in with a password change it here.
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { db, transaction, logAudit, changes, Person } from './db';
import { readForm, hasErrors, cleanText } from '../shared/validate';
import { checkMe, checkCompanyProfile, checkPassword, avoidWords, companyTypeOf, e164 } from '../shared/profile';
import { SIGN_IN_METHOD, oneOf } from '../shared/codes';
import { googleAccount } from './google';
import { only } from './roles';

const router = Router();

// the owner's row
async function ownerRow(id: string) {
  const [[row]] = await db.query<any[]>('SELECT * FROM Business_Owner WHERE Business_Owner_ID = ?', [id]);
  return row;
}

// the signed-in person's own row: its table, id column and the row
const TABLES = {
  BO: { table: 'Business_Owner' as const, key: 'Business_Owner_ID', name: 'Owner_Name' },
  AD: { table: 'Administrator' as const, key: 'Administrator_ID', name: 'Admin_Name' },
  GS: { table: 'General_Staff' as const, key: 'General_Staff_ID', name: 'Staff_Name' },
};
async function myRow(me: Person) {
  const t = TABLES[me.kind];
  const [[row]] = await db.query<any[]>(`SELECT * FROM ${t.table} WHERE ${t.key} = ?`, [me.id]);
  return { t, row };
}

// a browser's name from its user agent: "Edge on Windows", "Safari on iPhone"
function deviceName(ua: string) {
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'A browser';
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : '';
  return { name: os ? `${browser} on ${os}` : browser, mobile: /iPhone|Android|Mobile/.test(ua) };
}

// every session in the sessions table that belongs to someone (kind + id), with what it remembers
async function sessionsOf(test: (who: { kind: string; id: string }) => boolean) {
  const [rows] = await db.query<any[]>('SELECT session_id AS sid, expires, data FROM sessions');
  return rows.flatMap(r => {
    try {
      const d = JSON.parse(r.data);
      return d.who && test(d.who) ? [{ sid: r.sid as string, ...d }] : [];
    } catch { return []; }
  });
}

// ---------- the page ----------

router.get('/', async (req, res) => {
  const me: Person = res.locals.user;
  const { row: r } = await myRow(me);
  const o = await ownerRow(me.company_id);
  const mine = await sessionsOf(w => w.kind === me.kind && w.id === me.id);
  // this computer's own address reads as "localhost"
  const place = (ip: string) => (/^(::1|127\.0\.0\.1|::ffff:127\.0\.0\.1)$/.test(ip) ? 'localhost' : ip);
  const sessions = mine.map(s => ({ sid: s.sid, ...deviceName(s.ua ?? ''), ip: place(s.ip ?? ''), signedInAt: s.signedInAt ?? null, seenAt: s.seenAt ?? null, current: s.sid === req.sessionID }))
    .sort((a, b) => Number(b.current) - Number(a.current) || (b.seenAt ?? 0) - (a.seenAt ?? 0));
  const company = { name: o.Company_Name, type: o.Business_Type, phone: o.Company_Contact_No, addr: o.Company_Address, code: o.Company_Code };
  const common = { id: me.id, kind: me.kind, role: me.role, memberSince: r.Created_Date, lastSignIn: Math.max(0, ...mine.map(s => s.signedInAt ?? 0)) || null, sessions, company };
  if (me.kind === 'BO') return res.json({ ...common, name: r.Owner_Name, email: r.Email, method: r.Sign_In_Method, hasPassword: !!r.Password });
  // an administrator or general staff: their own details, as the business owner entered them (read only)
  res.json({
    ...common, name: me.kind === 'AD' ? r.Admin_Name : r.Staff_Name, email: r.Email ?? null, method: r.Sign_In_Method ?? 'PIN',
    hasPassword: !!r.Password, phone: r.Phone_No, idNo: r.ID_No, nat: r.Nationality, gender: r.Gender, dob: r.Date_Of_Birth,
    position: r.Position ?? null, status: r.Status,
  });
});

// ---------- personal details (Business_Owner keeps the owner's name and email only) ----------

router.put('/me', only('BO'), async (req, res) => {
  const me: Person = res.locals.user;
  const f = readForm(req.body);
  // emails used by administrators, and by other business owners (an email belongs to one account;
  // general staff have no email)
  const [used] = await db.query<any[]>(
    `SELECT Email AS email, 1 AS staff FROM Administrator
     UNION ALL SELECT Email, 0 FROM Business_Owner WHERE Business_Owner_ID <> ?`, [me.id]);
  const errors = checkMe(f, used.map(u => ({ email: u.email, staff: !!u.staff })));
  if (hasErrors(errors)) return res.status(400).json({ errors });

  const old = await ownerRow(me.id);
  const next = { Owner_Name: cleanText(f.sName), Email: f.sEmail.trim().toLowerCase() };
  const diff = changes(old, next);
  if (!diff) return res.json({ ok: true, changed: [] });
  await transaction(async conn => {
    await conn.query('UPDATE Business_Owner SET ? WHERE Business_Owner_ID = ?', [next, me.id]);
    await logAudit(conn, me, 'Update', 'Business_Owner', me.id, diff.old, diff.new);
  });
  // a new email is confirmed by email (no mail service here: the send is written to the log)
  if (diff.new.Email) console.log(`Confirmation email sent to ${next.Email} (was ${old.Email})`);
  res.json({ ok: true, changed: Object.keys(diff.new) });
});

// ---------- company ----------

router.put('/company', only('BO'), async (req, res) => {
  const me: Person = res.locals.user;
  const f = readForm(req.body);
  const errors = checkCompanyProfile(f);
  if (hasErrors(errors)) return res.status(400).json({ errors });
  const old = await ownerRow(me.id);
  const next = {
    Company_Name: cleanText(f.coName), Business_Type: companyTypeOf(f), Company_Contact_No: e164(f.coCountry, f.coPhoneNum),
    Company_Address: cleanText(f.coAddr),
  };
  const diff = changes(old, next);
  if (!diff) return res.json({ ok: true, changed: [] });
  await transaction(async conn => {
    await conn.query('UPDATE Business_Owner SET ? WHERE Business_Owner_ID = ?', [next, me.id]);
    await logAudit(conn, me, 'Update', 'Business_Owner', me.id, diff.old, diff.new);
  });
  res.json({ ok: true, changed: Object.keys(diff.new) });
});

// ---------- sign-in & security ----------

// link a Google account for switching to "Continue with Google": the owner completes Google's own sign-in
// with the Google account of their email; the API keeps its Google id until Save
router.post('/google/link', only('BO'), async (req, res) => {
  const me: Person = res.locals.user;
  const g = await googleAccount(req.body.code);
  if ('error' in g) return res.status(400).json({ error: g.error });
  const o = await ownerRow(me.id);
  if (g.email !== o.Email.toLowerCase()) return res.status(400).json({ error: `That Google account is ${g.email} · it must be ${o.Email}` });
  const [used] = await db.query<any[]>(
    'SELECT 1 FROM Business_Owner WHERE Google_ID = ? AND Business_Owner_ID <> ? UNION SELECT 1 FROM Administrator WHERE Google_ID = ?', [g.googleId, me.id, g.googleId]);
  if (used.length) return res.status(400).json({ error: 'That Google account is already linked to another account' });
  req.session.googleLink = g;
  res.json({ email: g.email, ending: g.googleId.slice(-4) });
});

// switch Password ↔ Google (the business owner), and / or change the password (the business owner, or an
// administrator who signs in with a password)
router.put('/security', only('BO', 'AD'), async (req, res) => {
  const me: Person = res.locals.user;
  const f = readForm(req.body);
  const { t, row: o } = await myRow(me);
  const company = await ownerRow(me.company_id);
  // an administrator's sign-in method is the business owner's choice
  if (me.kind === 'AD') f.sMethod = o.Sign_In_Method;
  if (me.kind === 'AD' && o.Sign_In_Method !== 'Password') return res.status(400).json({ error: 'You sign in with Google · there is no password to change.' });
  const method = oneOf(SIGN_IN_METHOD, f.sMethod) ? f.sMethod : '';
  const errors: Record<string, string> = {};
  if (!method) errors.fMethod = 'Choose a sign-in method';

  // Google needs a Google account just linked on this page (never an empty Google_ID)
  const link = req.session.googleLink;
  const google = method === 'Google' && o.Sign_In_Method !== 'Google' ? (link && link.email === o.Email.toLowerCase() ? link : null) : null;
  if (method === 'Google' && o.Sign_In_Method !== 'Google' && !google) errors.fMethod = 'Link Google to continue';

  // a new password: every rule, and the current one must match the stored hash
  const changing = method === 'Password' && !!(f.sCur || f.sNew || f.sCon);
  if (changing) {
    Object.assign(errors, checkPassword(f, avoidWords(o[t.name], company.Company_Name)));
    // no password yet (a Google account switching to Password): there is no current password to type
    if (!o.Password) delete errors.fCur;
    else if (!errors.fCur && !(f.sCur.length <= 72 && (await bcrypt.compare(f.sCur, o.Password)))) errors.fCur = 'That password doesn’t match';
  }
  if (method === 'Password' && !o.Password && !changing) errors.fNew = 'Enter a new password';
  if (me.kind === 'AD' && !changing) errors.fCur = 'Enter your current password';
  if (hasErrors(errors)) return res.status(400).json({ errors });

  const next: Record<string, unknown> = {};
  if (method !== o.Sign_In_Method) next.Sign_In_Method = method;
  if (google) next.Google_ID = google.googleId;
  if (changing) next.Password = await bcrypt.hash(f.sNew, 10);
  if (!Object.keys(next).length) return res.json({ ok: true, changed: [] });

  await transaction(async conn => {
    await conn.query(`UPDATE ${t.table} SET ? WHERE ${t.key} = ?`, [next, me.id]);
    // the audit line says what changed, never the password or the Google id themselves
    const oldV: Record<string, unknown> = {}, newV: Record<string, unknown> = {};
    if (next.Sign_In_Method) { oldV.Sign_In_Method = o.Sign_In_Method; newV.Sign_In_Method = method; }
    if (next.Password) { oldV.Password = '••••'; newV.Password = 'changed'; }
    await logAudit(conn, me, 'Update', t.table, me.id, oldV, newV);
  });
  delete req.session.googleLink;
  // a new password, or a switch of method, signs out every other device
  const others = (await sessionsOf(w => w.kind === me.kind && w.id === me.id)).filter(s => s.sid !== req.sessionID);
  if (others.length) await db.query('DELETE FROM sessions WHERE session_id IN (?)', [others.map(s => s.sid)]);
  res.json({ ok: true, changed: Object.keys(next), signedOut: others.length });
});

// ---------- where you're signed in ----------

// sign out one of your other devices
router.delete('/sessions/:sid', async (req, res) => {
  const me: Person = res.locals.user;
  if (req.params.sid === req.sessionID) return res.status(400).json({ error: 'That’s this device · use Sign out in the account menu.' });
  const mine = await sessionsOf(w => w.kind === me.kind && w.id === me.id);
  if (!mine.some(s => s.sid === req.params.sid)) return res.status(404).json({ error: 'That device is already signed out.' });
  await db.query('DELETE FROM sessions WHERE session_id = ?', [req.params.sid]);
  res.json({ ok: true });
});

// ---------- close the company account ----------

// the business owner closes the company account: their password (or, when they sign in with Google, the company
// name typed in) and a confirmation. Every account of the company is deactivated and signed out; the records stay.
router.post('/close', only('BO'), async (req, res) => {
  const me: Person = res.locals.user;
  const o = await ownerRow(me.id);
  const errors: Record<string, string> = {};
  if (o.Sign_In_Method === 'Password') {
    const pw = typeof req.body.password === 'string' ? req.body.password : '';
    if (!pw) errors.clPass = 'Enter your password';
    else if (pw.length > 72 || !(await bcrypt.compare(pw, o.Password ?? ''))) errors.clPass = 'That password doesn’t match';
  } else {
    const name = typeof req.body.companyName === 'string' ? req.body.companyName.trim() : '';
    if (!name) errors.clPass = 'Type your company name to confirm';
    else if (name.toLowerCase() !== o.Company_Name.toLowerCase()) errors.clPass = 'That doesn’t match your company name';
  }
  if (req.body.confirm !== true) errors.clConfirm = 'Tick the box to confirm';
  if (hasErrors(errors)) return res.status(400).json({ errors });

  await transaction(async conn => {
    const [admins] = await conn.query<any[]>("SELECT Administrator_ID AS id, Status AS st FROM Administrator WHERE Business_Owner_ID = ? AND Status <> 'Deactivated'", [me.id]);
    const [staff] = await conn.query<any[]>("SELECT General_Staff_ID AS id, Status AS st FROM General_Staff WHERE Business_Owner_ID = ? AND Status <> 'Deactivated'", [me.id]);
    for (const a of admins) {
      await conn.query("UPDATE Administrator SET Status = 'Deactivated' WHERE Administrator_ID = ?", [a.id]);
      await logAudit(conn, me, 'Update', 'Administrator', a.id, { Status: a.st }, { Status: 'Deactivated' });
    }
    for (const g of staff) {
      await conn.query("UPDATE General_Staff SET Status = 'Deactivated' WHERE General_Staff_ID = ?", [g.id]);
      await logAudit(conn, me, 'Update', 'General_Staff', g.id, { Status: g.st }, { Status: 'Deactivated' });
    }
    await conn.query("UPDATE Business_Owner SET Status = 'Deactivated' WHERE Business_Owner_ID = ?", [me.id]);
    await logAudit(conn, me, 'Update', 'Business_Owner', me.id, { Status: 'Active' }, { Status: 'Deactivated' });
  });
  // everyone of the company is signed out, this device too
  const [admins] = await db.query<any[]>('SELECT Administrator_ID AS id FROM Administrator WHERE Business_Owner_ID = ?', [me.id]);
  const [staff] = await db.query<any[]>('SELECT General_Staff_ID AS id FROM General_Staff WHERE Business_Owner_ID = ?', [me.id]);
  const ids = new Set([me.id, ...admins.map(a => a.id), ...staff.map(s => s.id)]);
  const all = await sessionsOf(w => ids.has(w.id));
  if (all.length) await db.query('DELETE FROM sessions WHERE session_id IN (?)', [all.map(s => s.sid)]);
  res.clearCookie('connect.sid');
  res.json({ ok: true, message: 'Company account closed' });
});

export default router;
