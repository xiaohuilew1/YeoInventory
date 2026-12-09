// Sign in, register, company setup, staff join and password reset checks, used by both the browser
// (instant feedback) and the API (the final say). Each returns { fieldId: 'message' } for every wrong field.
// The column rules come from the table schemas (schemas.ts); messages are copied from design/login.html.
import { countryOf } from './countries';
import { Business_Owner, Administrator, General_Staff, fieldErrors, emailPattern, phonePattern, PHONE_MESSAGE, MIN_TEXT } from './schemas';
import { BUSINESS_TYPES, POSITIONS } from './codes';

export type Form = Record<string, string>;
export type Errors = Record<string, string>;
export { emailPattern };

// turn a request body into plain text fields: numbers become their text (10 → "10"),
// anything else that isn't text (true, lists, objects) counts as empty
export function readForm(body: any): Form {
  const f: Form = {};
  for (const key in body) {
    const v = body[key];
    f[key] = typeof v === 'string' ? v : typeof v === 'number' && isFinite(v) ? String(v) : '';
  }
  return f;
}

// true when a check found at least one problem
export const hasErrors = (e: object) => Object.keys(e).length > 0;

// read a field as trimmed text (missing fields count as empty)
const get = (f: Form, key: string) => (f[key] ?? '').trim();

// ---------- passwords and PINs ----------

// which password rules are met (drives the live checklist under the field)
export function passwordRules(v: string) {
  return { len: v.length >= 8, up: /[A-Z]/.test(v), low: /[a-z]/.test(v), num: /[0-9]/.test(v), sym: /[^A-Za-z0-9]/.test(v) };
}

// a password is good when every rule is met and it fits the hash (72 characters max)
function passwordError(v: string) {
  const r = passwordRules(v);
  if (!(r.len && r.up && r.low && r.num && r.sym)) return 'Your password doesn’t meet all the rules yet.';
  if (v.length > 72) return 'Keep your password to 72 characters or fewer';
  return '';
}

// a PIN is exactly 6 digits before it is hashed
export const pinOk = (v: string) => /^[0-9]{6}$/.test(v);

// ---------- phone numbers ----------

// the phone as saved: + calling code + the number, without the leading 0 used for local calls
// (Italy, San Marino and the Vatican keep their 0). "MY" + "012-345 6789" → "+60123456789"
export function phoneE164(iso: string, phone: string) {
  const country = countryOf(iso);
  let digits = phone.replace(/[\s-]/g, '');
  if (!['IT', 'SM', 'VA'].includes(iso)) digits = digits.replace(/^0+/, '');
  return country ? '+' + country[2] + digits : '';
}

// a typed phone number with its country: chosen country, filled in, digits only, then the E.164 rule
export function phoneError(iso: string, phone: string, required: string) {
  const digits = phone.trim().replace(/[\s-]/g, '');
  if (!countryOf(iso)) return 'Choose the country of this phone number';
  if (!phone.trim()) return required;
  if (!/^[0-9]+$/.test(digits)) return 'Enter the phone number in digits only';
  if (phone.trim().length > 20 || !phonePattern.test(phoneE164(iso, phone))) return PHONE_MESSAGE;
  return '';
}

// ---------- sign in ----------

// sign in (business owner or administrator): email filled in and valid, password filled in
export function checkSignin(f: Form) {
  const e: Errors = fieldErrors(Business_Owner, { Email: get(f, 'siEmail') }, { Email: 'siEmail' });
  if (!f.siPass) e.siPass = 'Please enter your password.';
  return e;
}

// ---------- register (Business_Owner) ----------

// step 1: name, email and a strong password
export function checkRegister(f: Form) {
  const e: Errors = fieldErrors(Business_Owner, { Owner_Name: get(f, 'rgName'), Email: get(f, 'rgEmail') }, { Owner_Name: 'rgName', Email: 'rgEmail' });
  const pw = passwordError(f.rgPass ?? '');
  if (pw) e.rgPass = pw;
  return e;
}

// the business types offered in the company setup dropdown
export const businessTypes = BUSINESS_TYPES;

// the business type to save: the one chosen, or the one typed under "Others"
export const businessTypeOf = (f: Form) => (get(f, 'cpType') === '__new' ? get(f, 'cpTypeNew') : get(f, 'cpType'));

// step 3: shop name, business type (or "Others"), phone with its country, address
export function checkCompany(f: Form) {
  const type = get(f, 'cpType');
  const e: Errors = fieldErrors(Business_Owner, {
    Company_Name: get(f, 'cpName'),
    Business_Type: businessTypeOf(f),
    Company_Address: get(f, 'cpAddr'),
  }, { Company_Name: 'cpName', Business_Type: 'cpType', Company_Address: 'cpAddr' });
  // the type is one from the list, or "Others" with a name typed in
  if (type !== '__new' && !BUSINESS_TYPES.includes(type)) e.cpType = 'Choose a business type';
  const phone = phoneError(get(f, 'cpCountry'), f.cpPhone ?? '', 'Shop phone is required');
  if (phone) e.cpPhone = phone;
  // put the errors in the order of the form, so the first wrong field gets the focus
  return ordered(e, ['cpName', 'cpType', 'cpPhone', 'cpAddr']);
}

// ---------- staff ----------

// company code: must look like YEO-0001 (the API then checks it exists)
export function checkCode(f: Form) {
  return fieldErrors(Business_Owner, { Company_Code: get(f, 'ccode').toUpperCase() }, { Company_Code: 'ccode' });
}

// the positions someone can pick when joining as general staff
export const staffRoles = POSITIONS;

// the personal details both staff tables keep (form field → column)
// (ID_No is the IC number of a Malaysian or the passport number of anyone else, saved in capitals)
const PERSON_FIELDS = { Email: 'Email', ID_No: 'Ic', Gender: 'Gender', Date_Of_Birth: 'Dob', Nationality: 'Nationality' };
function personErrors(schema: typeof Administrator | typeof General_Staff, nameColumn: string, f: Form, p: string) {
  const values: Record<string, string> = { [nameColumn]: get(f, p + 'Name') };
  const fields: Record<string, string> = { [nameColumn]: p + 'Name' };
  for (const [column, suffix] of Object.entries(PERSON_FIELDS)) { values[column] = get(f, p + suffix); fields[column] = p + suffix; }
  values.ID_No = values.ID_No.toUpperCase();
  const e = fieldErrors(schema, values, fields);
  const phone = phoneError(get(f, p + 'Country'), f[p + 'Phone'] ?? '', 'Phone number is required');
  if (phone) e[p + 'Phone'] = phone;
  return e;
}

// general staff join: name, email, nationality, IC or passport number, gender, date of birth, phone, position, a 6 digit PIN typed twice
export function checkJoin(f: Form) {
  const e = personErrors(General_Staff, 'Staff_Name', f, 'jn');
  // the join form offers the system's positions only (no Others)
  if (!POSITIONS.includes(get(f, 'jnRole'))) e.jnRole = 'Choose a position';
  if (!pinOk(f.jnPin ?? '')) e.jnPin = 'Enter a 6 digit PIN';
  else if (/^(\d)\1{5}$/.test(f.jnPin) || f.jnPin === '123456') e.jnPin = 'Choose a PIN that is harder to guess';
  else if (f.jnPin2 !== f.jnPin) e.jnPin2 = 'PINs do not match';
  return ordered(e, ['jnName', 'jnEmail', 'jnRole', 'jnNationality', 'jnIc', 'jnDob', 'jnGender', 'jnPhone', 'jnPin', 'jnPin2']);
}

// an administrator account the business owner creates: the same details, and a strong password
export function checkAdmin(f: Form) {
  const e = personErrors(Administrator, 'Admin_Name', f, 'ad');
  const pw = passwordError(f.adPass ?? '');
  if (pw) e.adPass = pw;
  return ordered(e, ['adName', 'adEmail', 'adNationality', 'adIc', 'adDob', 'adGender', 'adPhone', 'adPass']);
}

// ---------- forgot password ----------

// forgot password: a valid email
export function checkForgot(f: Form) {
  return fieldErrors(Business_Owner, { Email: get(f, 'fgEmail') }, { Email: 'fgEmail' });
}

// new password after a reset: same rules as registering
export function checkNewPassword(f: Form) {
  const e: Errors = {};
  const pw = passwordError(f.fgNew ?? '');
  if (pw) e.fgNew = pw;
  return e;
}

// ---------- helpers ----------

// the same errors, in the order the fields appear on the form
function ordered(e: Errors, order: string[]) {
  const out: Errors = {};
  for (const k of order) if (e[k]) out[k] = e[k];
  for (const k in e) if (!(k in out)) out[k] = e[k];
  return out;
}

// a category name typed in "Manage categories" or under "Others": required, 2 to 50 characters, not a duplicate
export function categoryNameError(name: string, others: string[]) {
  if (!name) return 'Give the new category a name';
  if (name.length < MIN_TEXT) return 'Category name must be at least 2 characters';
  if (name.length > 50) return 'Keep the category name to 50 characters or fewer';
  if (others.some(o => o.toLowerCase() === name.toLowerCase())) return 'That category already exists';
  return '';
}
