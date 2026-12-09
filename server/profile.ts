// The business owner's profile: their details and company (Business_Owner), the company code, how they
// sign in, and the devices they are signed in on (the sessions table). Business owner only.
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { db, transaction, logAudit, nextId, changes, Person } from './db';
import { readForm, hasErrors } from '../shared/validate';
import { checkMe, checkCompanyProfile, checkPassword, avoidWords, companyTypeOf, e164 } from '../shared/profile';
import { SIGN_IN_METHOD, oneOf } from '../shared/codes';
import { googleAccount } from './google';

const router = Router();

// only the business owner has a profile page
router.use((req, res, next) => (res.locals.user.kind === 'BO' ? next() : res.status(403).json({ error: 'Only the business owner has a profile.' })));

// the owner's row
async function ownerRow(id: string) {
  const [[row]] = await db.query<any[]>('SELECT * FROM Business_Owner WHERE Business_Owner_ID = ?', [id]);
  return row;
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
  const o = await ownerRow(me.id);
  const mine = await sessionsOf(w => w.kind === 'BO' && w.id === me.id);
  // this computer's own address reads as "localhost"
  const place = (ip: string) => (/^(::1|127\.0\.0\.1|::ffff:127\.0\.0\.1)$/.test(ip) ? 'localhost' : ip);
  const sessions = mine.map(s => ({ sid: s.sid, ...deviceName(s.ua ?? ''), ip: place(s.ip ?? ''), signedInAt: s.signedInAt ?? null, seenAt: s.seenAt ?? null, current: s.sid === req.sessionID }))
    .sort((a, b) => Number(b.current) - Number(a.current) || (b.seenAt ?? 0) - (a.seenAt ?? 0));
  res.json({
    id: o.Business_Owner_ID, name: o.Owner_Name, email: o.Email, method: o.Sign_In_Method, hasPassword: !!o.Password_Hash,
    company: { name: o.Company_Name, type: o.Business_Type, phone: o.Company_Contact_No, addr: o.Company_Address, code: o.Company_Code },
    memberSince: o.Created_Date, lastSignIn: Math.max(0, ...mine.map(s => s.signedInAt ?? 0)) || null, sessions,
  });
});

// ---------- personal details (Business_Owner keeps the owner's name and email only) ----------

router.put('/me', async (req, res) => {
  const me: Person = res.locals.user;
  const f = readForm(req.body);
  // emails used by staff, and by other business owners (an email belongs to one account)
  const [used] = await db.query<any[]>(
    `SELECT Email AS email, 1 AS staff FROM Administrator UNION ALL SELECT Email, 1 FROM General_Staff
     UNION ALL SELECT Email, 0 FROM Business_Owner WHERE Business_Owner_ID <> ?`, [me.id]);
  const errors = checkMe(f, used.map(u => ({ email: u.email, staff: !!u.staff })));
  if (hasErrors(errors)) return res.status(400).json({ errors });

  const old = await ownerRow(me.id);
  const next = { Owner_Name: f.sName.trim(), Email: f.sEmail.trim().toLowerCase() };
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

router.put('/company', async (req, res) => {
  const me: Person = res.locals.user;
  const f = readForm(req.body);
  const errors = checkCompanyProfile(f);
  if (hasErrors(errors)) return res.status(400).json({ errors });
  const old = await ownerRow(me.id);
  const next = {
    Company_Name: f.coName.trim(), Business_Type: companyTypeOf(f), Company_Contact_No: e164(f.coCountry, f.coPhoneNum),
    Company_Address: f.coAddr.trim(),
  };
  const diff = changes(old, next);
  if (!diff) return res.json({ ok: true, changed: [] });
  await transaction(async conn => {
    await conn.query('UPDATE Business_Owner SET ? WHERE Business_Owner_ID = ?', [next, me.id]);
    await logAudit(conn, me, 'Update', 'Business_Owner', me.id, diff.old, diff.new);
  });
  res.json({ ok: true, changed: Object.keys(diff.new) });
});

// a new company code: the next YEO-#### after the highest one; the old code stops working and every shop device
// (a general staff session of this shop) is signed out
router.post('/code', async (req, res) => {
  const me: Person = res.locals.user;
  const old = await ownerRow(me.id);
  const code = await transaction(async conn => {
    const next = await nextId(conn, 'Business_Owner', 'Company_Code', 'YEO-', 4);
    await conn.query('UPDATE Business_Owner SET Company_Code = ? WHERE Business_Owner_ID = ?', [next, me.id]);
    await logAudit(conn, me, 'Update', 'Business_Owner', me.id, { Company_Code: old.Company_Code }, { Company_Code: next });
    return next;
  });
  const [staff] = await db.query<any[]>('SELECT General_Staff_ID AS id FROM General_Staff WHERE Business_Owner_ID = ?', [me.id]);
  const ids = new Set(staff.map(s => s.id));
  const devices = await sessionsOf(w => w.kind === 'GS' && ids.has(w.id));
  if (devices.length) await db.query('DELETE FROM sessions WHERE session_id IN (?)', [devices.map(d => d.sid)]);
  res.json({ code, old: old.Company_Code, signedOut: devices.length });
});

// ---------- sign-in & security ----------

// link a Google account for switching to "Continue with Google": the owner completes Google's own sign-in
// with the Google account of their email; the API keeps its Google id until Save
router.post('/google/link', async (req, res) => {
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

// switch Password ↔ Google, and / or change the password
router.put('/security', async (req, res) => {
  const me: Person = res.locals.user;
  const f = readForm(req.body);
  const o = await ownerRow(me.id);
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
    Object.assign(errors, checkPassword(f, avoidWords(o.Owner_Name, o.Company_Name)));
    if (!errors.fCur && !(o.Password_Hash && f.sCur.length <= 72 && (await bcrypt.compare(f.sCur, o.Password_Hash)))) errors.fCur = 'That password doesn’t match';
  }
  if (method === 'Password' && !o.Password_Hash && !changing) errors.fNew = 'Enter a new password';
  if (hasErrors(errors)) return res.status(400).json({ errors });

  const next: Record<string, unknown> = {};
  if (method !== o.Sign_In_Method) next.Sign_In_Method = method;
  if (google) next.Google_ID = google.googleId;
  if (changing) next.Password_Hash = await bcrypt.hash(f.sNew, 10);
  if (!Object.keys(next).length) return res.json({ ok: true, changed: [] });

  await transaction(async conn => {
    await conn.query('UPDATE Business_Owner SET ? WHERE Business_Owner_ID = ?', [next, me.id]);
    // the audit line says what changed, never the password or the Google id themselves
    const oldV: Record<string, unknown> = {}, newV: Record<string, unknown> = {};
    if (next.Sign_In_Method) { oldV.Sign_In_Method = o.Sign_In_Method; newV.Sign_In_Method = method; }
    if (next.Password_Hash) { oldV.Password_Hash = '••••'; newV.Password_Hash = 'changed'; }
    await logAudit(conn, me, 'Update', 'Business_Owner', me.id, oldV, newV);
  });
  delete req.session.googleLink;
  // a new password, or a switch of method, signs out every other device
  const others = (await sessionsOf(w => w.kind === 'BO' && w.id === me.id)).filter(s => s.sid !== req.sessionID);
  if (others.length) await db.query('DELETE FROM sessions WHERE session_id IN (?)', [others.map(s => s.sid)]);
  res.json({ ok: true, changed: Object.keys(next), signedOut: others.length });
});

// ---------- where you're signed in ----------

// sign out one of the owner's other devices
router.delete('/sessions/:sid', async (req, res) => {
  const me: Person = res.locals.user;
  if (req.params.sid === req.sessionID) return res.status(400).json({ error: 'That’s this device · use Sign out in the account menu.' });
  const mine = await sessionsOf(w => w.kind === 'BO' && w.id === me.id);
  if (!mine.some(s => s.sid === req.params.sid)) return res.status(404).json({ error: 'That device is already signed out.' });
  await db.query('DELETE FROM sessions WHERE session_id = ?', [req.params.sid]);
  res.json({ ok: true });
});

export default router;
