import { Router, Request } from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { db, transaction, nextId, logAudit, Person } from './db';
import {
  readForm, hasErrors, checkSignin, checkRegister, checkCompany, checkCode, checkJoin, checkForgot, checkNewPassword,
  phoneE164, businessTypeOf,
} from '../shared/validate';
import { Business_Owner, General_Staff, columnErrors, idTypeOf } from '../shared/schemas';
import { googleAccount, googleClientId } from './google';
import { notify, firstSignIn } from './notify';

const router = Router();

// who someone is: which of the three account tables, and their id there
export type Who = { kind: Person['kind']; id: string };

// what the session remembers between the steps of each flow
declare module 'express-session' {
  interface SessionData {
    who: Who;                      // the signed-in person
    pending: Who;                  // password was right, still waiting for the 6 digit code
    stay: boolean;                 // "Stay signed in" was ticked
    signup: { name: string; email: string; hash: string; verified: boolean }; // register, before the company exists
    codeSentAt: number;            // when the 6 digit code was "sent"
    resetToken: string;            // stands in for the link in the reset email
    signedInAt: number;            // when this session signed in (the Staff page's "Last active")
    seenAt: number;                // the last request (the profile page's "Where you're signed in")
    ua: string;                    // the browser it signed in from
    ip: string;
    googleLink: { googleId: string; email: string }; // a Google account the business owner just linked on the Staff page
  }
}

const WRONG_CODE = 'That code didn’t match. Check the newest email and try again.';
const CODE_EXPIRED = 'Code expired. Send a new code.';
const BAD_COMPANY_CODE = 'That code doesn’t match. Check with your business owner.';
const FIVE_MINUTES = 5 * 60 * 1000;
const THIRTY_DAYS = 30 * 24 * 60 * 60 * 1000;
const STAFF_IDLE = 30 * 60 * 1000;  // staff are signed out after 30 minutes without activity
const MAX_TRIES = 3;                // 3 wrong passwords or PINs in a row…
const LOCK_MINUTES = 15;            // …lock a business owner for 15 minutes (staff and administrators until unlocked)
const SECRET = process.env.SESSION_SECRET || 'yeo-inventory-dev-secret';
const DEACTIVATED = 'This account has been deactivated · ask your business owner to reactivate it.';
const ADMIN_LOCKED = 'Too many tries. Ask your business owner to unlock your account.';

// ---------- loading people ----------

// one person by kind and id, with their shop (null when they don't exist or were deactivated)
export async function loadPerson(who: Who | undefined): Promise<(Person & { email: string | null; companyName: string; companyCode: string }) | null> {
  if (!who) return null;
  const sql = {
    BO: `SELECT p.Business_Owner_ID AS id, p.Owner_Name AS name, 'Business owner' AS role, p.Email AS email, p.Status AS status,
                p.Business_Owner_ID AS company_id, p.Company_Name AS companyName, p.Company_Code AS companyCode
         FROM Business_Owner p WHERE p.Business_Owner_ID = ?`,
    AD: `SELECT p.Administrator_ID AS id, p.Admin_Name AS name, 'Administrator' AS role, p.Email AS email, p.Status AS status,
                b.Business_Owner_ID AS company_id, b.Company_Name AS companyName, b.Company_Code AS companyCode
         FROM Administrator p JOIN Business_Owner b ON b.Business_Owner_ID = p.Business_Owner_ID WHERE p.Administrator_ID = ?`,
    GS: `SELECT p.General_Staff_ID AS id, p.Staff_Name AS name, p.Position AS role, NULL AS email, p.Status AS status,
                b.Business_Owner_ID AS company_id, b.Company_Name AS companyName, b.Company_Code AS companyCode
         FROM General_Staff p JOIN Business_Owner b ON b.Business_Owner_ID = p.Business_Owner_ID WHERE p.General_Staff_ID = ?`,
  }[who.kind];
  if (!sql) return null;
  const [[row]] = await db.query<any[]>(sql, [who.id]);
  // a deactivated account, or a locked Administrator / general staff account, can't use the app
  if (!row || row.status === 'Deactivated' || (who.kind !== 'BO' && row.status === 'Locked')) return null;
  const { status, ...person } = row;
  return { ...person, kind: who.kind };
}

// what the browser is told about the signed-in person
const forBrowser = (p: NonNullable<Awaited<ReturnType<typeof loadPerson>>>) =>
  ({ id: p.id, name: p.name, role: p.role, email: p.email, companyName: p.companyName, companyCode: p.companyCode });

// find a shop by its company code, like YEO-0001
async function findCompany(code: string) {
  const [[row]] = await db.query<any[]>(
    'SELECT Business_Owner_ID AS id, Company_Name AS name, Company_Code AS code FROM Business_Owner WHERE Company_Code = ? AND Status = ?',
    [code.trim().toUpperCase(), 'Active']);
  return row;
}

// start a fresh session for the person (a new session id stops session fixation)
function startSession(req: Request, who: Who, maxAge?: number) {
  return new Promise<void>((resolve, reject) => {
    req.session.regenerate(err => {
      if (err) return reject(err);
      req.session.who = who;
      req.session.signedInAt = Date.now();
      req.session.seenAt = Date.now();
      req.session.ua = String(req.headers['user-agent'] ?? '').slice(0, 300);
      req.session.ip = req.ip ?? '';
      if (maxAge) req.session.cookie.maxAge = maxAge; // otherwise the cookie ends when the browser closes
      resolve();
    });
  });
}

// check the 6 digit code: no real email is sent, so any code works except 000000
function codeError(req: Request, code: string) {
  if (!req.session.codeSentAt || Date.now() - req.session.codeSentAt > FIVE_MINUTES) return CODE_EXPIRED;
  if (!/^[0-9]{6}$/.test(code) || code === '000000') return WRONG_CODE;
  return '';
}

// "Too many tries…" with the minutes left on the lock
const lockMessage = (minutes: number) =>
  `Too many tries. Sign in again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}, or reset your password.`;
const wrongPassword = (left: number) => `That password doesn’t match. Try again or reset it. ${left} ${left === 1 ? 'try' : 'tries'} left.`;

// the 3rd wrong password or PIN in a row: the account becomes Locked (Status "Locked", Failed_Attempts 3).
// Audit_Log must name exactly one person, so the line is written under the locked account itself;
// the audit trail shows such a line as "System".
async function autoLock(kind: 'AD' | 'GS', id: string, triesBefore: number) {
  const table = kind === 'AD' ? 'Administrator' : 'General_Staff', key = kind === 'AD' ? 'Administrator_ID' : 'General_Staff_ID';
  await transaction(async conn => {
    await conn.query(`UPDATE ${table} SET Failed_Attempts = 3, Status = 'Locked' WHERE ${key} = ?`, [id]);
    const [[row]] = await conn.query<any[]>(`SELECT ${kind === 'AD' ? 'Admin_Name' : 'Staff_Name'} AS name, Business_Owner_ID AS shop FROM ${table} WHERE ${key} = ?`, [id]);
    await logAudit(conn, { id, kind, name: row.name, role: '', company_id: row.shop }, 'Update', table, id,
      { Status: 'Active', Failed_Attempts: triesBefore }, { Status: 'Locked', Failed_Attempts: 3 });
    await notify(conn, { company: row.shop, type: 'staff', severity: 'r', title: `${row.name.split(' ')[0]}’s account was locked`,
      body: `3 wrong ${kind === 'AD' ? 'password' : 'PIN'} attempts · unlock from Staff`, link: '/staff' });
  });
}

// ---------- sign in (business owner or administrator) ----------

// what the browser needs to open Google's sign-in popup (no client id = Google sign-in isn't set up)
router.get('/google/config', (req, res) => res.json({ clientId: googleClientId() }));

// "Continue with Google": the popup's one-time code → the Google account → the business owner or
// administrator whose Google_ID it is (accounts with Sign_In_Method "Google")
router.post('/google', async (req, res) => {
  const g = await googleAccount(req.body.code);
  if ('error' in g) return res.status(400).json({ error: g.error });
  const [[owner]] = await db.query<any[]>("SELECT Business_Owner_ID AS id, Status AS status FROM Business_Owner WHERE Google_ID = ? AND Sign_In_Method = 'Google'", [g.googleId]);
  const [[admin]] = owner ? [[null]] : await db.query<any[]>("SELECT Administrator_ID AS id, Status AS status FROM Administrator WHERE Google_ID = ? AND Sign_In_Method = 'Google'", [g.googleId]);
  const account = owner ?? admin;
  if (!account) return res.status(400).json({ error: `No account signs in with ${g.email} through Google. Use your email and password, or ask your business owner.` });
  if (account.status === 'Deactivated') return res.status(400).json({ error: DEACTIVATED });
  if (account.status === 'Locked') return res.status(423).json({ lock: ADMIN_LOCKED });
  await startSession(req, { kind: owner ? 'BO' : 'AD', id: account.id }, req.body.stay === true ? THIRTY_DAYS : undefined);
  const person = await loadPerson({ kind: owner ? 'BO' : 'AD', id: account.id });
  if (person) await firstSignIn(person);
  res.json({ user: person && forBrowser(person) });
});

// step 1: check the email and password
router.post('/signin', async (req, res) => {
  const f = readForm(req.body);
  const errors = checkSignin(f);
  if (hasErrors(errors)) return res.status(400).json({ errors });
  const email = f.siEmail.trim().toLowerCase();

  // a business owner with that email, or else an administrator
  const [[owner]] = await db.query<any[]>(
    `SELECT Business_Owner_ID AS id, Password_Hash AS hash, Sign_In_Method AS method, Status AS status, Failed_Attempts AS tries,
            Locked_Until AS lockedUntil, TIMESTAMPDIFF(SECOND, NOW(), Locked_Until) AS lockLeft
     FROM Business_Owner WHERE Email = ?`, [email]);
  const [[admin]] = owner ? [[null]] : await db.query<any[]>(
    `SELECT Administrator_ID AS id, Password_Hash AS hash, Sign_In_Method AS method, Status AS status, Failed_Attempts AS tries
     FROM Administrator WHERE Email = ?`, [email]);
  const account = owner ?? admin;
  if (!account) {
    return res.status(400).json({ errors: { siEmail: 'We can’t find an account with that email. Check the spelling, or register below.' } });
  }
  const table = owner ? 'Business_Owner' : 'Administrator', key = owner ? 'Business_Owner_ID' : 'Administrator_ID';
  if (account.status === 'Deactivated') {
    return res.status(400).json({ errors: { siEmail: owner ? 'This account has been deactivated. Contact support@yeoinventory.my.' : DEACTIVATED } });
  }

  // locked after 3 wrong passwords: a business owner for 15 minutes, an administrator until the owner unlocks them
  if (admin && account.status === 'Locked') return res.status(423).json({ lock: ADMIN_LOCKED });
  if (owner?.lockLeft > 0) return res.status(423).json({ lock: lockMessage(Math.ceil(owner.lockLeft / 60)) });
  if (owner?.lockedUntil) {
    // the 15 minutes are over: start counting again from 0
    await db.query('UPDATE Business_Owner SET Failed_Attempts = 0, Locked_Until = NULL WHERE Business_Owner_ID = ?', [owner.id]);
    account.tries = 0;
  }
  if (account.method === 'Google') {
    return res.status(400).json({ errors: { siPass: 'This account signs in with Google. Use Continue with Google.' } });
  }

  // compare the typed password with the stored bcrypt hash
  // (bcrypt only reads the first 72 characters, so anything longer can never be the right password)
  if (f.siPass.length > 72 || !(await bcrypt.compare(f.siPass, account.hash ?? ''))) {
    const tries = Math.min(MAX_TRIES, account.tries + 1);
    if (tries >= MAX_TRIES) {
      // the 3rd wrong password in a row locks the account
      if (owner) {
        await db.query('UPDATE Business_Owner SET Failed_Attempts = 3, Locked_Until = NOW() + INTERVAL ? MINUTE WHERE Business_Owner_ID = ?', [LOCK_MINUTES, owner.id]);
        return res.status(423).json({ lock: lockMessage(LOCK_MINUTES) });
      }
      await autoLock('AD', admin.id, account.tries);
      return res.status(423).json({ lock: ADMIN_LOCKED });
    }
    await db.query(`UPDATE ${table} SET Failed_Attempts = ? WHERE ${key} = ?`, [tries, account.id]);
    return res.status(400).json({ errors: { siPass: wrongPassword(MAX_TRIES - tries) } });
  }

  // right password: the count goes back to 0, then wait for the 6 digit code
  await db.query(`UPDATE ${table} SET Failed_Attempts = 0${owner ? ', Locked_Until = NULL' : ''} WHERE ${key} = ?`, [account.id]);
  req.session.pending = { kind: owner ? 'BO' : 'AD', id: account.id };
  req.session.stay = req.body.stay === true;
  req.session.codeSentAt = Date.now();
  res.json({ ok: true });
});

// step 2: check the 6 digit code, then sign in
router.post('/signin/code', async (req, res) => {
  const who = req.session.pending;
  if (!who) return res.status(400).json({ error: CODE_EXPIRED });
  const error = codeError(req, readForm(req.body).code ?? '');
  if (error) return res.status(400).json({ error });

  // "Stay signed in" keeps the cookie for 30 days
  await startSession(req, who, req.session.stay ? THIRTY_DAYS : undefined);
  const person = await loadPerson(who);
  if (person) await firstSignIn(person);
  res.json({ user: person && forBrowser(person) });
});

// ---------- register (Business_Owner) ----------

// an email can belong to one business owner or administrator only (both sign in with it)
async function emailTaken(email: string) {
  const [rows] = await db.query<any[]>('SELECT 1 FROM Business_Owner WHERE Email = ? UNION SELECT 1 FROM Administrator WHERE Email = ?', [email, email]);
  return rows.length > 0;
}

// step 1: name, email and password
router.post('/register', async (req, res) => {
  const f = readForm(req.body);
  const errors = checkRegister(f);
  const email = (f.rgEmail ?? '').trim().toLowerCase();
  if (!errors.rgEmail && (await emailTaken(email))) errors.rgEmail = 'An account with that email already exists. Sign in instead.';
  if (hasErrors(errors)) return res.status(400).json({ errors });

  // keep the details in the session until the email is confirmed and the company is set up
  req.session.signup = { name: f.rgName.trim(), email, hash: await bcrypt.hash(f.rgPass, 10), verified: false };
  req.session.codeSentAt = Date.now();
  res.json({ ok: true });
});

// step 2: confirm the email with the 6 digit code
router.post('/register/code', (req, res) => {
  if (!req.session.signup) return res.status(400).json({ error: CODE_EXPIRED });
  const error = codeError(req, readForm(req.body).code ?? '');
  if (error) return res.status(400).json({ error });
  req.session.signup.verified = true;
  res.json({ ok: true });
});

// "Send a new code" restarts the 5 minute timer
router.post('/code/resend', (req, res) => {
  req.session.codeSentAt = Date.now();
  res.json({ ok: true });
});

// step 3: save the business owner and their company, then sign in
router.post('/company', async (req, res) => {
  const signup = req.session.signup;
  if (!signup?.verified) {
    return res.status(400).json({ errors: { cpName: 'Your sign up expired. Go back and create your account again.' } });
  }
  const f = readForm(req.body);
  const errors = checkCompany(f);
  if (hasErrors(errors)) return res.status(400).json({ errors });

  let ownerId = '';
  try {
    ownerId = await transaction(async conn => {
      // the next ids: BO0001, BO0002 … and YEO-0001, YEO-0002 …
      const id = await nextId(conn, 'Business_Owner', 'Business_Owner_ID', 'BO', 4);
      const code = await nextId(conn, 'Business_Owner', 'Company_Code', 'YEO-', 4);
      const row = {
        Business_Owner_ID: id, Owner_Name: signup.name, Email: signup.email, Password_Hash: signup.hash, Google_ID: null,
        Sign_In_Method: 'Password', Company_Name: f.cpName.trim(), Business_Type: businessTypeOf(f), Company_Address: f.cpAddr.trim(),
        Company_Contact_No: phoneE164(f.cpCountry, f.cpPhone.trim()), Company_Code: code, Failed_Attempts: 0, Locked_Until: null, Status: 'Active',
      };
      // the whole row passes the Business_Owner schema before it is saved
      const bad = columnErrors(Business_Owner, row);
      if (hasErrors(bad)) throw Object.assign(new Error('invalid'), { bad });
      await conn.query('INSERT INTO Business_Owner SET ?', [row]);
      const { Password_Hash, ...shown } = row;
      await logAudit(conn, { id, kind: 'BO', name: row.Owner_Name, role: 'Business owner', company_id: id }, 'Create', 'Business_Owner', id, null, shown);
      return id;
    });
  } catch (err: any) {
    // someone registered the same email while this person was filling in the form
    if (err.code === 'ER_DUP_ENTRY') return res.status(400).json({ errors: { cpName: 'An account with that email already exists. Sign in instead.' } });
    if (err.bad) return res.status(400).json({ errors: { cpName: Object.values(err.bad)[0] } });
    throw err;
  }

  await startSession(req, { kind: 'BO', id: ownerId });
  const person = await loadPerson({ kind: 'BO', id: ownerId });
  res.json({ user: person && forBrowser(person) });
});

// ---------- general staff (shop device) ----------

// list the staff of a company, for the "Who's working?" screen
router.get('/staff', async (req, res) => {
  const f = readForm(req.query);
  const company = hasErrors(checkCode(f)) ? null : await findCompany(f.ccode);
  if (!company) return res.status(404).json({ errors: { ccode: BAD_COMPANY_CODE } });

  const [staff] = await db.query<any[]>(
    "SELECT General_Staff_ID AS id, Staff_Name AS name, Position AS role FROM General_Staff WHERE Business_Owner_ID = ? AND Status <> 'Deactivated' ORDER BY General_Staff_ID",
    [company.id]);
  res.json({ company: { name: company.name, code: company.code }, staff });
});

// a new staff member joins with the company code, fills in their details and sets a PIN
router.post('/join', async (req, res) => {
  const f = readForm(req.body);
  const company = await findCompany(f.ccode ?? '');
  if (!company) return res.status(400).json({ errors: { jnName: BAD_COMPANY_CODE } });

  const errors = checkJoin(f);
  // nationality is saved as its alpha-3 code; it decides whether ID_No is an IC or a passport number
  const nationality = (f.jnNationality ?? '').trim(), idNo = (f.jnIc ?? '').trim().toUpperCase();
  // names must be different inside one team, because staff tap their name to sign in
  if (!errors.jnName) {
    const [rows] = await db.query<any[]>('SELECT 1 FROM General_Staff WHERE Business_Owner_ID = ? AND Staff_Name = ?', [company.id, f.jnName.trim()]);
    if (rows.length) errors.jnName = 'Someone on your team already uses that name';
  }
  // the email is unique; an IC or passport number is unique together with its nationality
  if (!errors.jnEmail) {
    const [rows] = await db.query<any[]>('SELECT 1 FROM General_Staff WHERE Email = ?', [f.jnEmail.trim().toLowerCase()]);
    if (rows.length) errors.jnEmail = 'That email is already used by another staff profile';
  }
  if (!errors.jnIc) {
    const [rows] = await db.query<any[]>('SELECT 1 FROM General_Staff WHERE Nationality = ? AND ID_No = ?', [nationality, idNo]);
    if (rows.length) errors.jnIc = `That ${idTypeOf(nationality) === 'IC' ? 'IC' : 'passport'} number is already registered`;
  }
  if (hasErrors(errors)) return res.status(400).json({ errors });

  // save the staff member with a bcrypt hash of the PIN (the PIN itself is never stored)
  const id = await transaction(async conn => {
    const row = {
      General_Staff_ID: await nextId(conn, 'General_Staff', 'General_Staff_ID', 'GS', 4),
      Staff_Name: f.jnName.trim(), Email: f.jnEmail.trim().toLowerCase(), PIN_Hash: await bcrypt.hash(f.jnPin, 10),
      ID_Type: idTypeOf(nationality), ID_No: idNo, Gender: f.jnGender, Date_Of_Birth: f.jnDob.trim(), Nationality: nationality,
      Phone_No: phoneE164(f.jnCountry, f.jnPhone.trim()), Position: f.jnRole, Failed_Attempts: 0, Status: 'Active',
      Business_Owner_ID: company.id,
    };
    const bad = columnErrors(General_Staff, row);
    if (hasErrors(bad)) throw new Error('General_Staff row failed its schema: ' + JSON.stringify(bad));
    await conn.query('INSERT INTO General_Staff SET ?', [row]);
    const { PIN_Hash, ...shown } = row;
    await logAudit(conn, { id: row.General_Staff_ID, kind: 'GS', name: row.Staff_Name, role: row.Position, company_id: company.id },
      'Create', 'General_Staff', row.General_Staff_ID, null, shown);
    return row.General_Staff_ID;
  });

  await startSession(req, { kind: 'GS', id }, STAFF_IDLE);
  const person = await loadPerson({ kind: 'GS', id });
  if (person) await firstSignIn(person);
  res.json({ user: person && forBrowser(person) });
});

// staff sign in: tap a name, enter the 6 digit PIN
router.post('/pin', async (req, res) => {
  const f = readForm(req.body);
  const [[staff]] = await db.query<any[]>(
    `SELECT s.General_Staff_ID AS id, s.PIN_Hash AS hash, s.Failed_Attempts AS tries, s.Status AS status
     FROM General_Staff s JOIN Business_Owner b ON b.Business_Owner_ID = s.Business_Owner_ID
     WHERE s.General_Staff_ID = ? AND b.Company_Code = ?`,
    [String(req.body.staffId ?? ''), (f.ccode ?? '').toUpperCase()]);
  if (!staff) return res.status(404).json({ error: 'That profile is no longer on this device.' });

  // deactivated: no sign in; after 3 wrong PINs the profile is Locked until the business owner unlocks it
  if (staff.status === 'Deactivated') return res.status(423).json({ error: DEACTIVATED });
  if (staff.status === 'Locked') return res.status(423).json({ locked: true });

  // wrong PIN (a PIN is exactly 6 digits): count the try and say how many are left
  const pin = f.pin ?? '';
  if (!/^[0-9]{6}$/.test(pin) || !(await bcrypt.compare(pin, staff.hash))) {
    const tries = Math.min(MAX_TRIES, staff.tries + 1);
    if (tries >= MAX_TRIES) {
      await autoLock('GS', staff.id, staff.tries);
      return res.status(423).json({ locked: true });
    }
    await db.query('UPDATE General_Staff SET Failed_Attempts = ? WHERE General_Staff_ID = ?', [tries, staff.id]);
    const left = MAX_TRIES - tries;
    return res.status(400).json({ error: `That PIN didn’t match. Try again. ${left} ${left === 1 ? 'try' : 'tries'} left.` });
  }

  // right PIN: the count goes back to 0, then sign in
  await db.query('UPDATE General_Staff SET Failed_Attempts = 0 WHERE General_Staff_ID = ?', [staff.id]);
  await startSession(req, { kind: 'GS', id: staff.id }, STAFF_IDLE);
  const person = await loadPerson({ kind: 'GS', id: staff.id });
  if (person) await firstSignIn(person);
  res.json({ user: person && forBrowser(person) });
});

// ---------- forgot password (business owner or administrator) ----------

// a reset link carries who it is for, when it expires and a signature made with the current password hash,
// so nothing needs storing: it stops working after 15 minutes, or once the password has changed
const sign = (body: string, hash: string) => crypto.createHmac('sha256', SECRET + hash).update(body).digest('hex');

// the account an email belongs to, with its current hash
async function accountByEmail(email: string) {
  const [[owner]] = await db.query<any[]>("SELECT 'BO' AS kind, Business_Owner_ID AS id, Password_Hash AS hash FROM Business_Owner WHERE Email = ?", [email]);
  if (owner) return owner;
  const [[admin]] = await db.query<any[]>("SELECT 'AD' AS kind, Administrator_ID AS id, Password_Hash AS hash FROM Administrator WHERE Email = ?", [email]);
  return admin ?? null;
}

// step 1: make the reset link (no email is sent, so the session holds the "link")
router.post('/forgot', async (req, res) => {
  const f = readForm(req.body);
  const errors = checkForgot(f);
  if (hasErrors(errors)) return res.status(400).json({ errors });
  const account = await accountByEmail(f.fgEmail.trim().toLowerCase());
  if (!account) return res.status(400).json({ errors: { fgEmail: 'We can’t find an account with that email. Check the spelling.' } });

  const body = `${account.kind}.${account.id}.${Date.now() + 15 * 60 * 1000}`;
  req.session.resetToken = `${body}.${sign(body, account.hash ?? '')}`;
  res.json({ ok: true });
});

// step 2: save the new password
router.post('/reset', async (req, res) => {
  const f = readForm(req.body);
  const errors = checkNewPassword(f);
  if (hasErrors(errors)) return res.status(400).json({ errors });

  // read the link: who, until when, and is the signature right for their current password
  const [kind, id, until, signature] = (req.session.resetToken ?? '').split('.');
  const table = kind === 'BO' ? 'Business_Owner' : kind === 'AD' ? 'Administrator' : '';
  const key = kind === 'BO' ? 'Business_Owner_ID' : 'Administrator_ID';
  const [[account]] = table ? await db.query<any[]>(`SELECT ${key} AS id, Password_Hash AS hash FROM ${table} WHERE ${key} = ?`, [id]) : [[null]];
  const expired = !account || Number(until) < Date.now() || signature !== sign(`${kind}.${id}.${until}`, account.hash ?? '');
  if (expired) return res.status(400).json({ errors: { fgNew: 'This reset link has expired. Go back and ask for a new one.' } });

  // the new password must be different from the current one
  if (account.hash && (await bcrypt.compare(f.fgNew, account.hash))) {
    return res.status(400).json({ errors: { fgNew: 'Choose a password you haven’t used before.' } });
  }

  // save the new bcrypt hash; this also lifts a lock from wrong passwords
  await transaction(async conn => {
    await conn.query(
      `UPDATE ${table} SET Password_Hash = ?, Sign_In_Method = 'Password', Failed_Attempts = 0${kind === 'BO' ? ', Locked_Until = NULL' : ", Status = IF(Status = 'Locked', 'Active', Status)"} WHERE ${key} = ?`,
      [await bcrypt.hash(f.fgNew, 10), id]);
    const person = await loadPerson({ kind: kind as Who['kind'], id });
    // the audit trail says the password changed, never what it is
    if (person) await logAudit(conn, person, 'Update', table as 'Business_Owner', id, { Password_Hash: '••••' }, { Password_Hash: 'changed' });
  });
  delete req.session.resetToken;
  res.json({ ok: true });
});

// ---------- session ----------

// who is signed in right now
router.get('/me', async (req, res) => {
  const person = await loadPerson(req.session.who);
  if (!person) return res.status(401).json({ error: 'Please sign in.' });
  res.json({ user: forBrowser(person) });
});

// sign out: delete the session row and the cookie
router.post('/signout', (req, res) => {
  req.session.destroy(() => {
    res.clearCookie('connect.sid');
    res.json({ ok: true });
  });
});

export default router;
