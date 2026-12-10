// Sign in, register, company setup, company code and password reset checks, used by both the browser
// (instant feedback) and the API (the final say). Each returns { fieldId: 'message' } for every wrong field.
// The column rules come from the table schemas (schemas.ts); messages are copied from design/login.html.
import { countryOf } from './countries';
import { Business_Owner, Category, fieldErrors, columnErrors, emailPattern, phonePattern, PHONE_MESSAGE, cleanText, noSpaces, sameName } from './schemas';
import { BUSINESS_TYPES } from './codes';

export type Form = Record<string, string>;
export type Errors = Record<string, string>;
export { emailPattern };
export { cleanText, noSpaces, sameName } from './schemas';

// a form as it is checked and saved: its text fields cleaned (trimmed, one space between words) and its
// no-space fields (email, phone, lead time, numbers) without any space. The browser cleans before it checks
// and sends; the API cleans again, so a direct API call can't get around it. Passwords and PINs are never listed.
export function cleanForm(f: Form, text: string[], compact: string[] = []): Form {
  const out = { ...f };
  for (const k of text) if (typeof out[k] === 'string') out[k] = cleanText(out[k]);
  for (const k of compact) if (typeof out[k] === 'string') out[k] = noSpaces(out[k]);
  return out;
}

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
export function passwordError(v: string) {
  const r = passwordRules(v);
  if (!(r.len && r.up && r.low && r.num && r.sym)) return 'Your password doesn’t meet all the rules yet.';
  if (v.length > 72) return 'Keep your password to 72 characters or fewer';
  return '';
}

// a PIN is exactly 6 digits before it is hashed
export const pinOk = (v: string) => /^[0-9]{6}$/.test(v);

// ---------- phone numbers ----------

// a typed phone number without the spaces and dashes typed out of habit: "012-345 6789" → "0123456789"
export const phoneDigits = (v: unknown) => String(v ?? '').replace(/[\s\u2010-\u2015\u2212-]/g, '');

// the phone as saved: + calling code + the number, without the leading 0 used for local calls
// (Italy, San Marino and the Vatican keep their 0). "MY" + "012-345 6789" → "+60123456789"
export function phoneE164(iso: string, phone: string) {
  const country = countryOf(iso);
  let digits = phoneDigits(phone);
  if (!['IT', 'SM', 'VA'].includes(iso)) digits = digits.replace(/^0+/, '');
  return country ? '+' + country[2] + digits : '';
}

// a typed phone number with its country: chosen country, filled in, digits only, then the E.164 rule (7 to 15 digits
// with the country code; spaces and dashes never count). `invalid` is the message for a wrong number of digits.
export function phoneError(iso: string, phone: string, required: string, invalid = PHONE_MESSAGE) {
  const digits = phoneDigits(phone);
  if (!countryOf(iso)) return 'Choose the country of this phone number';
  if (!digits) return required;
  if (!/^[0-9]+$/.test(digits)) return 'Enter the phone number in digits only';
  if (!phonePattern.test(phoneE164(iso, digits))) return invalid;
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

// step 1: name, email, a strong password and the same password again
export function checkRegister(f: Form) {
  const e: Errors = fieldErrors(Business_Owner, { Owner_Name: get(f, 'rgName'), Email: get(f, 'rgEmail') }, { Owner_Name: 'rgName', Email: 'rgEmail' });
  const pw = passwordError(f.rgPass ?? '');
  if (pw) e.rgPass = pw;
  if (!f.rgPass2) e.rgPass2 = 'Type the password again';
  else if (f.rgPass2 !== f.rgPass) e.rgPass2 = 'The two passwords don’t match';
  return e;
}

// the 6 digit passcode from the email
export const passcodeError = (v: string) => (/^[0-9]{6}$/.test(v) ? '' : 'Enter the 6 digit code from the email');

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

// ---------- company code ----------

// company code: must look like YEO-0001 (the API then checks it exists)
export function checkCode(f: Form) {
  return fieldErrors(Business_Owner, { Company_Code: get(f, 'ccode').toUpperCase() }, { Company_Code: 'ccode' });
}

// ---------- forgot password ----------

// forgot password: a valid email
export function checkForgot(f: Form) {
  return fieldErrors(Business_Owner, { Email: get(f, 'fgEmail') }, { Email: 'fgEmail' });
}

// new password after a reset: same rules as registering, typed twice
export function checkNewPassword(f: Form) {
  const e: Errors = {};
  const pw = passwordError(f.fgNew ?? '');
  if (pw) e.fgNew = pw;
  if (!f.fgNew2) e.fgNew2 = 'Type the new password again';
  else if (f.fgNew2 !== f.fgNew) e.fgNew2 = 'The two passwords don’t match';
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

// a name typed in "Manage categories" / "Manage locations" (cleaned): the Category schema's rules (required, 2 to 50
// characters, letters, numbers, spaces and & - · only), then not already in the list (capital letters ignored)
export function listNameError(noun: 'category' | 'location', name: string, others: string[]) {
  const Noun = noun === 'location' ? 'Location' : 'Category';
  if (!name) return `${Noun} name is required`;
  const e = columnErrors(Category, { Category_Name: name }).Category_Name;
  if (e) return e.replace('Category name', `${Noun} name`);
  if (others.some(x => sameName(x, name))) return `This ${noun} already exists`;
  return '';
}
