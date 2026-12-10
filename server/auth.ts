// Sign in, register, company setup, device enrolment, staff PIN sign in and forgot password.
//   · The business owner and the administrator sign in with email + password + a 6 digit passcode sent to the
//     email, or with Google (no passcode). 3 wrong passwords lock the business owner for 15 minutes, and lock an
//     administrator until the business owner unlocks them.
//   · A business owner registers (name, email, password twice → passcode → company details) or with Google.
//   · General staff sign in on an enrolled device: the device is enrolled by a signed-in business owner or
//     administrator, or with the company code; then staff pick their name and type their 6 digit PIN.
import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { db, transaction, nextId, logAudit, systemActor, Person } from './db';
import {
  readForm, hasErrors, checkSignin, checkRegister, checkCompany, checkCode, checkForgot, checkNewPassword, passcodeError,
  phoneE164, businessTypeOf, cleanText,
} from '../shared/validate';
import { Business_Owner, columnErrors, NAME_CHARS } from '../shared/schemas';
import { googleAccount, googleClientId } from './google';
import { notify, firstSignIn } from './notify';
import { sendCode, Purpose } from './mail';

const router = Router();

// who someone is: which of the three account tables, and their id there
export type Who = { kind: Person['kind']; id: string };

// what the session remembers between the steps of each flow
declare module 'express-session' {
  interface SessionData {
    who: Who;                      // the signed-in person
    pending: Who;                  // password was right, still waiting for the 6 digit passcode
    stay: boolean;                 // "Stay signed in" was ticked
    signup: { name: string; email: string; hash: string | null; googleId: string | null; verified: boolean }; // before the company exists
    otp: { purpose: Purpose; email: string; hash: string; sentAt: number; tries: number }; // the newest passcode sent
    resetToken: string;            // the passcode for a reset was right: who may now choose a new password
    signedInAt: number;            // when this session signed in (the Staff page's "Last active")
    seenAt: number;                // the last request (the profile page's "Where you're signed in")
    ua: string;                    // the browser it signed in from
    ip: string;
    googleLink: { googleId: string; email: string }; // a Google account just linked on the Staff or Profile page
  }
}

const WRONG_CODE = 'That code didn’t match. Check the newest email and try again.';
const CODE_EXPIRED = 'Code expired. Send a new code.';
const BAD_COMPANY_CODE = 'That code doesn’t match. Check with your business owner.';
const FIVE_MINUTES = 5 * 60 * 1000;
const RESEND_AFTER = 60 * 1000;     // "Send a new code" works again after 60 seconds
const CODE_TRIES = 5;               // 5 wrong passcodes and that passcode stops working
const THIRTY_DAYS = 30 * 24 * 60 * 60 * 1000;
const STAFF_IDLE = 30 * 60 * 1000;  // staff are signed out after 30 minutes without activity
const MAX_TRIES = 3;                // 3 wrong passwords or PINs in a row…
const LOCK_MINUTES = 15;            // …lock a business owner for 15 minutes (staff and administrators until unlocked)
const SECRET = process.env.SESSION_SECRET || 'yeo-inventory-dev-secret';
const DEACTIVATED = 'Your account has been locked. Contact your business owner.';
const CLOSED = 'This company account has been closed.';
const LOCKED = 'Too many tries. Ask your business owner to unlock your account.';
const production = process.env.NODE_ENV === 'production';

// ---------- loading people ----------

// one person by kind and id, with their company (null when they don't exist, were deactivated or are locked)
export async function loadPerson(who: Who | undefined): Promise<(Person & { email: string | null; companyName: string; companyCode: string }) | null> {
  if (!who) return null;
  const sql = {
    BO: `SELECT p.Business_Owner_ID AS id, p.Owner_Name AS name, 'Business owner' AS role, p.Email AS email, p.Status AS status, p.Status AS shop,
                p.Business_Owner_ID AS company_id, p.Company_Name AS companyName, p.Company_Code AS companyCode
         FROM Business_Owner p WHERE p.Business_Owner_ID = ?`,
    AD: `SELECT p.Administrator_ID AS id, p.Admin_Name AS name, 'Administrator' AS role, p.Email AS email, p.Status AS status, b.Status AS shop,
                b.Business_Owner_ID AS company_id, b.Company_Name AS companyName, b.Company_Code AS companyCode
         FROM Administrator p JOIN Business_Owner b ON b.Business_Owner_ID = p.Business_Owner_ID WHERE p.Administrator_ID = ?`,
    GS: `SELECT p.General_Staff_ID AS id, p.Staff_Name AS name, p.Position AS role, NULL AS email, p.Status AS status, b.Status AS shop,
                b.Business_Owner_ID AS company_id, b.Company_Name AS companyName, b.Company_Code AS companyCode
         FROM General_Staff p JOIN Business_Owner b ON b.Business_Owner_ID = p.Business_Owner_ID WHERE p.General_Staff_ID = ?`,
  }[who.kind];
  if (!sql) return null;
  const [[row]] = await db.query<any[]>(sql, [who.id]);
  // a closed company, a deactivated account, or a locked administrator / general staff account can't use the app
  if (!row || row.shop !== 'Active' || row.status !== 'Active') return null;
  const { status, shop, ...person } = row;
  return { ...person, kind: who.kind };
}

// what the browser is told about the signed-in person (kind decides their pages and their dashboard)
const forBrowser = (p: NonNullable<Awaited<ReturnType<typeof loadPerson>>>) =>
  ({ id: p.id, kind: p.kind, name: p.name, role: p.role, email: p.email, companyName: p.companyName, companyCode: p.companyCode });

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

// sign the person in and answer with who they are
async function signedIn(req: Request, res: Response, who: Who, maxAge?: number) {
  await startSession(req, who, maxAge);
  const person = await loadPerson(who);
  if (person) await firstSignIn(person);
  res.json({ user: person && forBrowser(person) });
}

// ---------- 6 digit passcodes ----------

const codeHash = (code: string) => crypto.createHmac('sha256', SECRET).update(code).digest('hex');

// make a new passcode for this session (an older one stops working) and email it. The answer carries
// devCode when there is no mail server (the screen shows the code instead), or an error when the send failed
async function newCode(req: Request, purpose: Purpose, email: string) {
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  req.session.otp = { purpose, email, hash: codeHash(code), sentAt: Date.now(), tries: 0 };
  const sent = await sendCode(email, code, purpose);
  return sent.sent ? { sent: true } : sent.devCode ? { sent: false, devCode: sent.devCode } : { sent: false, error: sent.error };
}

// check a typed passcode against the newest one sent for this purpose: '' when right (it is then used up)
function codeError(req: Request, purpose: Purpose, code: string) {
  const otp = req.session.otp;
  if (!otp || otp.purpose !== purpose || Date.now() - otp.sentAt > FIVE_MINUTES || otp.tries >= CODE_TRIES) return CODE_EXPIRED;
  const format = passcodeError(code);
  if (format) return format;
  if (!crypto.timingSafeEqual(Buffer.from(codeHash(code)), Buffer.from(otp.hash))) {
    otp.tries++;
    return otp.tries >= CODE_TRIES ? CODE_EXPIRED : WRONG_CODE;
  }
  delete req.session.otp;
  return '';
}

// "Send a new code": works 60 seconds after the last one; the older code stops working
router.post('/code/resend', async (req, res) => {
  const otp = req.session.otp;
  if (!otp) return res.status(400).json({ error: 'Start again from the first step.' });
  const wait = Math.ceil((otp.sentAt + RESEND_AFTER - Date.now()) / 1000);
  if (wait > 0) return res.status(400).json({ error: `Wait ${wait} seconds before asking for a new code.` });
  res.json(await newCode(req, otp.purpose, otp.email));
});

// "Too many tries…" with the minutes left on the lock
const lockMessage = (minutes: number) =>
  `Too many tries. Sign in again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}, or reset your password.`;
const wrongPassword = (left: number) => `That password doesn’t match. Try again or reset it. ${left} ${left === 1 ? 'try' : 'tries'} left.`;

// the 3rd wrong password or PIN in a row: the account becomes Locked (Status "Locked", Failed_Attempts 3),
// written in the audit trail as done by the system, and the business owner is told
async function autoLock(kind: 'AD' | 'GS', id: string, triesBefore: number) {
  const table = kind === 'AD' ? 'Administrator' : 'General_Staff', key = kind === 'AD' ? 'Administrator_ID' : 'General_Staff_ID';
  await transaction(async conn => {
    await conn.query(`UPDATE ${table} SET Failed_Attempts = 3, Status = 'Locked' WHERE ${key} = ?`, [id]);
    const [[row]] = await conn.query<any[]>(`SELECT ${kind === 'AD' ? 'Admin_Name' : 'Staff_Name'} AS name, Business_Owner_ID AS shop FROM ${table} WHERE ${key} = ?`, [id]);
    await logAudit(conn, systemActor(row.shop), 'Update', table, id, { Status: 'Active', Failed_Attempts: triesBefore }, { Status: 'Locked', Failed_Attempts: 3 });
    await notify(conn, { company: row.shop, type: 'staff', severity: 'r', title: `${row.name.split(' ')[0]}’s account was locked`,
      body: `3 wrong ${kind === 'AD' ? 'password' : 'PIN'} attempts · unlock from Staff`, link: '/staff' });
  });
}

// an email can belong to one business owner or administrator only (both sign in with it)
async function emailTaken(email: string) {
  const [rows] = await db.query<any[]>('SELECT 1 FROM Business_Owner WHERE Email = ? UNION SELECT 1 FROM Administrator WHERE Email = ?', [email, email]);
  return rows.length > 0;
}

// ---------- sign in with Google, or register with Google ----------

// what the browser needs to open Google's sign-in popup (no client id = Google sign-in isn't set up)
router.get('/google/config', (req, res) => res.json({ clientId: googleClientId() }));

// "Continue with Google": the popup's one-time code → the Google account → the business owner or administrator
// whose Google_ID it is. On the register screen, a Google account with no account yet starts a registration
// (no passcode needed: Google has already confirmed the email) and goes on to the company details.
router.post('/google', async (req, res) => {
  const g = await googleAccount(req.body.code);
  if ('error' in g) return res.status(400).json({ error: g.error });
  const [[owner]] = await db.query<any[]>("SELECT Business_Owner_ID AS id, Status AS status FROM Business_Owner WHERE Google_ID = ? AND Sign_In_Method = 'Google'", [g.googleId]);
  const [[admin]] = owner ? [[null]] : await db.query<any[]>(
    `SELECT a.Administrator_ID AS id, a.Status AS status, b.Status AS shop FROM Administrator a JOIN Business_Owner b ON b.Business_Owner_ID = a.Business_Owner_ID
     WHERE a.Google_ID = ? AND a.Sign_In_Method = 'Google'`, [g.googleId]);
  const account = owner ?? admin;

  if (!account) {
    if (req.body.mode !== 'register') return res.status(400).json({ error: `No account signs in with ${g.email} through Google. Use your email and password, or ask your business owner.` });
    if (await emailTaken(g.email)) return res.status(400).json({ error: 'An account with that email already exists. Sign in instead.' });
    // the Google profile name, kept to the characters a name may have
    let name = g.name.replace(/[^\p{L} /@'.-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 100);
    if (name.length < 2 || !NAME_CHARS.test(name)) name = g.email.split('@')[0].replace(/[^\p{L}]/gu, ' ').trim().slice(0, 100) || 'Business owner';
    if (name.length < 2) name = 'Business owner';
    req.session.signup = { name, email: g.email, hash: null, googleId: g.googleId, verified: true };
    return res.json({ next: 'company', name });
  }
  if (owner && account.status !== 'Active') return res.status(400).json({ error: CLOSED });
  if (admin && admin.shop !== 'Active') return res.status(400).json({ error: CLOSED });
  if (account.status === 'Deactivated') return res.status(400).json({ error: DEACTIVATED });
  if (account.status === 'Locked') return res.status(423).json({ error: LOCKED });
  await signedIn(req, res, { kind: owner ? 'BO' : 'AD', id: account.id }, req.body.stay === true ? THIRTY_DAYS : undefined);
});

// ---------- sign in with email and password, then the passcode ----------

// step 1: check the email and password, then email a passcode
router.post('/signin', async (req, res) => {
  const f = readForm(req.body);
  const errors = checkSignin(f);
  if (hasErrors(errors)) return res.status(400).json({ errors });
  const email = f.siEmail.trim().toLowerCase();

  // a business owner with that email, or else an administrator
  const [[owner]] = await db.query<any[]>(
    `SELECT Business_Owner_ID AS id, Password AS hash, Sign_In_Method AS method, Status AS status, 'Active' AS shop, Failed_Attempts AS tries,
            Locked_Until AS lockedUntil, TIMESTAMPDIFF(SECOND, NOW(), Locked_Until) AS lockLeft
     FROM Business_Owner WHERE Email = ?`, [email]);
  const [[admin]] = owner ? [[null]] : await db.query<any[]>(
    `SELECT a.Administrator_ID AS id, a.Password AS hash, a.Sign_In_Method AS method, a.Status AS status, b.Status AS shop, a.Failed_Attempts AS tries
     FROM Administrator a JOIN Business_Owner b ON b.Business_Owner_ID = a.Business_Owner_ID WHERE a.Email = ?`, [email]);
  const account = owner ?? admin;
  if (!account) {
    return res.status(400).json({ errors: { siEmail: 'We can’t find an account with that email. Check the spelling, or register below.' } });
  }
  const table = owner ? 'Business_Owner' : 'Administrator', key = owner ? 'Business_Owner_ID' : 'Administrator_ID';
  if (owner ? account.status !== 'Active' : account.shop !== 'Active') return res.status(400).json({ errors: { siEmail: CLOSED } });

  // a deactivated administrator can't sign in (and their status stays Deactivated, never Locked)
  if (admin && account.status === 'Deactivated') return res.status(400).json({ errors: { siEmail: DEACTIVATED } });

  // locked after 3 wrong passwords: a business owner for 15 minutes, an administrator until the owner unlocks them
  if (admin && account.status === 'Locked') return res.status(423).json({ lock: LOCKED });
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
      if (owner) {
        await db.query('UPDATE Business_Owner SET Failed_Attempts = 3, Locked_Until = NOW() + INTERVAL ? MINUTE WHERE Business_Owner_ID = ?', [LOCK_MINUTES, owner.id]);
        return res.status(423).json({ lock: lockMessage(LOCK_MINUTES) });
      }
      await autoLock('AD', admin.id, account.tries);
      return res.status(423).json({ lock: LOCKED });
    }
    await db.query(`UPDATE ${table} SET Failed_Attempts = ? WHERE ${key} = ?`, [tries, account.id]);
    return res.status(400).json({ errors: { siPass: wrongPassword(MAX_TRIES - tries) } });
  }

  // right password: the count goes back to 0, then wait for the 6 digit passcode
  await db.query(`UPDATE ${table} SET Failed_Attempts = 0${owner ? ', Locked_Until = NULL' : ''} WHERE ${key} = ?`, [account.id]);
  req.session.pending = { kind: owner ? 'BO' : 'AD', id: account.id };
  req.session.stay = req.body.stay === true;
  res.json({ ok: true, email, ...(await newCode(req, 'signin', email)) });
});

// step 2: check the passcode, then sign in
router.post('/signin/code', async (req, res) => {
  const who = req.session.pending;
  if (!who) return res.status(400).json({ error: CODE_EXPIRED });
  const error = codeError(req, 'signin', readForm(req.body).code ?? '');
  if (error) return res.status(400).json({ error });
  // "Stay signed in" keeps the cookie for 30 days
  await signedIn(req, res, who, req.session.stay ? THIRTY_DAYS : undefined);
});

// ---------- register (Business_Owner) ----------

// step 1: name, email and the password twice, then email a passcode
router.post('/register', async (req, res) => {
  const f = readForm(req.body);
  const errors = checkRegister(f);
  const email = (f.rgEmail ?? '').trim().toLowerCase();
  if (!errors.rgEmail && (await emailTaken(email))) errors.rgEmail = 'An account with that email already exists. Sign in instead.';
  if (hasErrors(errors)) return res.status(400).json({ errors });

  // keep the details in the session until the email is confirmed and the company is set up
  req.session.signup = { name: cleanText(f.rgName), email, hash: await bcrypt.hash(f.rgPass, 10), googleId: null, verified: false };
  res.json({ ok: true, email, ...(await newCode(req, 'register', email)) });
});

// step 2: confirm the email with the passcode
router.post('/register/code', (req, res) => {
  if (!req.session.signup) return res.status(400).json({ error: CODE_EXPIRED });
  const error = codeError(req, 'register', readForm(req.body).code ?? '');
  if (error) return res.status(400).json({ error });
  req.session.signup.verified = true;
  res.json({ ok: true });
});

// step 3: save the business owner and their company (with a new company code YEO-####), then sign in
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
        Business_Owner_ID: id, Owner_Name: signup.name, Email: signup.email, Password: signup.hash, Google_ID: signup.googleId,
        Sign_In_Method: signup.googleId ? 'Google' : 'Password', Company_Name: cleanText(f.cpName), Business_Type: businessTypeOf(f),
        Company_Address: cleanText(f.cpAddr), Company_Contact_No: phoneE164(f.cpCountry, f.cpPhone.trim()), Company_Code: code,
        Failed_Attempts: 0, Locked_Until: null, Status: 'Active',
      };
      // the whole row passes the Business_Owner schema before it is saved
      const bad = columnErrors(Business_Owner, row);
      if (hasErrors(bad)) throw Object.assign(new Error('invalid'), { bad });
      await conn.query('INSERT INTO Business_Owner SET ?', [row]);
      const { Password, Google_ID, ...shown } = row;
      await logAudit(conn, { id, kind: 'BO', name: row.Owner_Name, role: 'Business owner', company_id: id }, 'Create', 'Business_Owner', id, null, shown);
      return id;
    });
  } catch (err: any) {
    // someone registered the same email (or Google account) while this person was filling in the form
    if (err.code === 'ER_DUP_ENTRY') return res.status(400).json({ errors: { cpName: 'An account with that email already exists. Sign in instead.' } });
    if (err.bad) return res.status(400).json({ errors: { cpName: Object.values(err.bad)[0] } });
    throw err;
  }
  await signedIn(req, res, { kind: 'BO', id: ownerId });
});

// ---------- shop devices ----------

// a device is enrolled to one company by a signed cookie that lasts a year. Only an enrolled device lists the
// company's staff names for the PIN sign in.
const DEVICE = 'yeo_device';
const deviceSig = (companyId: string) => crypto.createHmac('sha256', SECRET).update('device:' + companyId).digest('hex').slice(0, 32);

// the company this device is enrolled to (null when it isn't, or the company has closed)
async function deviceCompany(req: Request) {
  const raw = String(req.headers.cookie ?? '').split(';').map(c => c.trim()).find(c => c.startsWith(DEVICE + '='));
  const [companyId, sig] = decodeURIComponent(raw?.slice(DEVICE.length + 1) ?? '').split('.');
  if (!companyId || !sig || sig.length !== 32 || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(deviceSig(companyId)))) return null;
  const [[row]] = await db.query<any[]>(
    "SELECT Business_Owner_ID AS id, Company_Name AS name, Company_Code AS code FROM Business_Owner WHERE Business_Owner_ID = ? AND Status = 'Active'", [companyId]);
  return row ?? null;
}

const enrol = (res: Response, companyId: string) =>
  res.cookie(DEVICE, `${companyId}.${deviceSig(companyId)}`, { httpOnly: true, sameSite: 'lax', secure: production, maxAge: 365 * 24 * 60 * 60 * 1000 });

// the staff of the device's company who can sign in here (a deactivated account isn't listed)
async function deviceStaff(companyId: string) {
  const [staff] = await db.query<any[]>(
    "SELECT General_Staff_ID AS id, Staff_Name AS name, Position AS role FROM General_Staff WHERE Business_Owner_ID = ? AND Status <> 'Deactivated' ORDER BY Staff_Name",
    [companyId]);
  return staff;
}

// is this device enrolled, and to which company: the staff list only when it is
router.get('/device', async (req, res) => {
  const company = await deviceCompany(req);
  if (!company) return res.json({ enrolled: false });
  res.json({ enrolled: true, company: { name: company.name, code: company.code }, staff: await deviceStaff(company.id) });
});

// enrol this device with the company code (the Staff tab of the sign in screen)
router.post('/device', async (req, res) => {
  const f = readForm(req.body);
  const code = (f.ccode ?? '').trim().toUpperCase();
  const [[company]] = hasErrors(checkCode(f)) ? [[null]] : await db.query<any[]>(
    "SELECT Business_Owner_ID AS id, Company_Name AS name, Company_Code AS code FROM Business_Owner WHERE Company_Code = ? AND Status = 'Active'", [code]);
  if (!company) return res.status(400).json({ errors: { ccode: BAD_COMPANY_CODE } });
  enrol(res, company.id);
  res.json({ enrolled: true, company: { name: company.name, code: company.code }, staff: await deviceStaff(company.id) });
});

// enrol this device to the signed-in business owner's or administrator's company (the prompt after signing in)
router.post('/device/enrol', async (req, res) => {
  const person = await loadPerson(req.session.who);
  if (!person || person.kind === 'GS') return res.status(403).json({ error: 'Sign in as the business owner or an administrator to enrol this device.' });
  enrol(res, person.company_id);
  res.json({ ok: true, message: `Device registered to ${person.companyName}` });
});

// remove this device's enrolment
router.post('/device/forget', (req, res) => {
  res.clearCookie(DEVICE, { httpOnly: true, sameSite: 'lax', secure: production });
  res.json({ ok: true });
});

// staff sign in on an enrolled device: tap a name, enter the 6 digit PIN
router.post('/pin', async (req, res) => {
  const company = await deviceCompany(req);
  if (!company) return res.status(403).json({ error: 'This device isn’t enrolled. Enter the company code first.' });
  const f = readForm(req.body);
  const [[staff]] = await db.query<any[]>(
    'SELECT General_Staff_ID AS id, PIN AS hash, Failed_Attempts AS tries, Status AS status FROM General_Staff WHERE General_Staff_ID = ? AND Business_Owner_ID = ?',
    [String(req.body.staffId ?? ''), company.id]);
  if (!staff || staff.status === 'Deactivated') return res.status(404).json({ error: 'That profile is no longer on this device.' });

  // after 3 wrong PINs the account is Locked until the business owner unlocks it
  if (staff.status === 'Locked') return res.status(423).json({ error: LOCKED, locked: true });

  // wrong PIN (a PIN is exactly 6 digits): count the try and say how many are left
  const pin = f.pin ?? '';
  if (!/^[0-9]{6}$/.test(pin) || !(await bcrypt.compare(pin, staff.hash))) {
    const tries = Math.min(MAX_TRIES, staff.tries + 1);
    if (tries >= MAX_TRIES) {
      await autoLock('GS', staff.id, staff.tries);
      return res.status(423).json({ error: LOCKED, locked: true });
    }
    await db.query('UPDATE General_Staff SET Failed_Attempts = ? WHERE General_Staff_ID = ?', [tries, staff.id]);
    const left = MAX_TRIES - tries;
    return res.status(400).json({ error: `That PIN didn’t match. Try again. ${left} ${left === 1 ? 'try' : 'tries'} left.` });
  }

  // right PIN: the count goes back to 0, then sign in
  await db.query('UPDATE General_Staff SET Failed_Attempts = 0 WHERE General_Staff_ID = ?', [staff.id]);
  await signedIn(req, res, { kind: 'GS', id: staff.id }, STAFF_IDLE);
});

// ---------- forgot password (business owner or administrator): passcode by email, then a new password ----------

// a reset carries who it is for, when it expires and a signature made with the current password hash,
// so it stops working after 15 minutes, or once the password has changed
const sign = (body: string, hash: string) => crypto.createHmac('sha256', SECRET + hash).update(body).digest('hex');

// the account an email belongs to, with its current hash
async function accountByEmail(email: string) {
  const [[owner]] = await db.query<any[]>("SELECT 'BO' AS kind, Business_Owner_ID AS id, Password AS hash, Status AS status FROM Business_Owner WHERE Email = ?", [email]);
  if (owner) return owner;
  const [[admin]] = await db.query<any[]>("SELECT 'AD' AS kind, Administrator_ID AS id, Password AS hash, Status AS status FROM Administrator WHERE Email = ?", [email]);
  return admin ?? null;
}

// step 1: email a passcode to the account
router.post('/forgot', async (req, res) => {
  const f = readForm(req.body);
  const errors = checkForgot(f);
  if (hasErrors(errors)) return res.status(400).json({ errors });
  const email = f.fgEmail.trim().toLowerCase();
  const account = await accountByEmail(email);
  if (!account) return res.status(400).json({ errors: { fgEmail: 'We can’t find an account with that email. Check the spelling.' } });
  if (account.status === 'Deactivated') return res.status(400).json({ errors: { fgEmail: account.kind === 'BO' ? CLOSED : DEACTIVATED } });
  delete req.session.resetToken;
  res.json({ ok: true, email, ...(await newCode(req, 'reset', email)) });
});

// step 2: the passcode was right, so the new password screen opens
router.post('/forgot/code', async (req, res) => {
  const email = req.session.otp?.purpose === 'reset' ? req.session.otp.email : '';
  const error = codeError(req, 'reset', readForm(req.body).code ?? '');
  if (error) return res.status(400).json({ error });
  const account = await accountByEmail(email);
  if (!account) return res.status(400).json({ error: CODE_EXPIRED });
  const body = `${account.kind}.${account.id}.${Date.now() + 15 * 60 * 1000}`;
  req.session.resetToken = `${body}.${sign(body, account.hash ?? '')}`;
  res.json({ ok: true });
});

// step 3: save the new password
router.post('/reset', async (req, res) => {
  const f = readForm(req.body);
  const errors = checkNewPassword(f);
  if (hasErrors(errors)) return res.status(400).json({ errors });

  // who, until when, and is the signature right for their current password
  const [kind, id, until, signature] = (req.session.resetToken ?? '').split('.');
  const table = kind === 'BO' ? 'Business_Owner' : kind === 'AD' ? 'Administrator' : '';
  const key = kind === 'BO' ? 'Business_Owner_ID' : 'Administrator_ID';
  const [[account]] = table ? await db.query<any[]>(`SELECT ${key} AS id, Password AS hash, Business_Owner_ID AS shop FROM ${table} WHERE ${key} = ?`, [id]) : [[null]];
  const expired = !account || Number(until) < Date.now() || signature !== sign(`${kind}.${id}.${until}`, account.hash ?? '');
  if (expired) return res.status(400).json({ errors: { fgNew: 'This reset has expired. Go back and ask for a new code.' } });

  // the new password must be different from the current one
  if (account.hash && (await bcrypt.compare(f.fgNew, account.hash))) {
    return res.status(400).json({ errors: { fgNew: 'Choose a password you haven’t used before.' } });
  }

  // save the new bcrypt hash; this also lifts a lock from wrong passwords
  await transaction(async conn => {
    await conn.query(
      `UPDATE ${table} SET Password = ?, Sign_In_Method = 'Password', Google_ID = NULL, Failed_Attempts = 0${kind === 'BO' ? ', Locked_Until = NULL' : ", Status = IF(Status = 'Locked', 'Active', Status)"} WHERE ${key} = ?`,
      [await bcrypt.hash(f.fgNew, 10), id]);
    // the audit trail says the password changed, never what it is
    const [[p]] = await conn.query<any[]>(`SELECT ${kind === 'BO' ? 'Owner_Name' : 'Admin_Name'} AS name FROM ${table} WHERE ${key} = ?`, [id]);
    await logAudit(conn, { id, kind: kind as Person['kind'], name: p.name, role: '', company_id: account.shop }, 'Update', table as 'Business_Owner', id,
      { Password: '••••' }, { Password: 'changed' });
  });
  delete req.session.resetToken;
  res.json({ ok: true, message: 'Password updated. Sign in with your new password.' });
});

// ---------- session ----------

// who is signed in right now
router.get('/me', async (req, res) => {
  const person = await loadPerson(req.session.who);
  if (!person) return res.status(401).json({ error: 'Please sign in.' });
  res.json({ user: forBrowser(person) });
});

// sign out: delete the session row and the cookie (the device stays enrolled)
router.post('/signout', (req, res) => {
  req.session.destroy(() => {
    res.clearCookie('connect.sid');
    res.json({ ok: true });
  });
});

export default router;
