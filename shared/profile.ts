// The business owner's profile: personal details, company, sign-in & security. Used by both the profile page
// and the API. Column rules come from the Business_Owner schema (schemas.ts); lengths follow the data dictionary
// (owner name and company name 2–100, business type 2–30, address 2–255, email up to 254).
import { Form, Errors, passwordRules } from './validate';
import { staffNameError, staffEmailError, phonePattern, MIN_TEXT } from './schemas';
import { countryOf } from './countries';
import { BUSINESS_TYPES } from './codes';

// read a field as trimmed text (missing fields count as empty)
const get = (f: Form, key: string) => (f[key] ?? '').trim();

// a phone as saved: + calling code + the number without its leading 0s
export const e164 = (iso: string, num: string) => {
  const c = countryOf(iso);
  return c ? '+' + c[2] + num.trim().replace(/^0+/, '') : '';
};

// a phone with its country: filled in, digits only, 8 to 16 characters with the code (E.164: + and 7 to 15 digits)
function phoneError(iso: string, num: string) {
  const c = countryOf(iso), n = num.trim(), full = e164(iso, n);
  if (!c) return 'Choose the country code';
  if (!n) return 'Enter the phone number';
  if (/[^0-9]/.test(n)) return 'Numbers only · the country code is already chosen';
  if (full.length < 8 || full.length > 16) return `Phone must be 8 to 16 characters with the code · yours is ${full.length}`;
  if (!phonePattern.test(full)) return `That number is not valid for ${c[0]}`;
  return '';
}

// ---------- personal details ----------

// the emails already used by another account: by staff (Administrator / General_Staff) or another business owner
export type EmailsInUse = { email: string; staff: boolean }[];

export function checkMe(f: Form, used: EmailsInUse) {
  const e: Errors = {};
  const name = staffNameError(get(f, 'sName'), 'your');
  if (name) e.fName = name;
  const email = get(f, 'sEmail').toLowerCase(), other = used.find(u => u.email.toLowerCase() === email);
  const emailErr = staffEmailError(get(f, 'sEmail'), 'your');
  if (emailErr) e.fEmail = emailErr;
  else if (other) e.fEmail = other.staff ? 'A staff account already uses this email' : 'Another business already uses this email';
  return e;
}

// ---------- company ----------

// the business type saved: one from the list, or the name typed under Others
export const companyTypeOf = (f: Form) => (get(f, 'coType') === 'oth' ? get(f, 'coTypeTxt') : get(f, 'coType'));

export function checkCompanyProfile(f: Form) {
  const e: Errors = {};
  const name = get(f, 'coName');
  if (!name) e.fCoName = 'Enter your company name';
  else if (name.length < MIN_TEXT || name.length > 100) e.fCoName = 'Company name must be 2 to 100 characters';

  const type = get(f, 'coType'), other = get(f, 'coTypeTxt');
  if (type === 'oth') {
    if (!other) e.fCoType = 'Type your business type';
    else if (other.length < MIN_TEXT || other.length > 30) e.fCoType = 'Keep it to 2 to 30 characters';
    else if (!/^[\p{L} ]+$/u.test(other)) e.fCoType = 'Letters and spaces only';   // the same rule as registration
  } else if (!BUSINESS_TYPES.includes(type)) e.fCoType = 'Choose a business type';

  const phone = phoneError(get(f, 'coCountry'), get(f, 'coPhoneNum'));
  if (phone) e.fCoPhone = phone;

  const addr = get(f, 'coAddr');
  if (!addr) e.fCoAddr = 'Enter your shop address';
  else if (addr.length < MIN_TEXT) e.fCoAddr = 'Shop address must be at least 2 characters';
  else if (addr.length > 255) e.fCoAddr = 'Keep the address to 255 characters or fewer';
  return e;
}

// ---------- change password ----------

// words a new password must not contain: the owner's and company's names (3 letters or more) and 1234
export const avoidWords = (ownerName: string, companyName: string) =>
  [...`${ownerName} ${companyName}`.toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length >= 3), '1234'];

// how strong a new password looks, 0 to 5 (the meter under the field)
export const strength = (v: string) =>
  [v.length >= 8, /[A-Z]/.test(v) && /[a-z]/.test(v), /[0-9]/.test(v), /[^A-Za-z0-9]/.test(v), v.length >= 12].filter(Boolean).length;

// the current password is checked by the API (it must match the stored hash)
export function checkPassword(f: Form, words: string[]) {
  const e: Errors = {};
  const cur = f.sCur ?? '', next = f.sNew ?? '', con = f.sCon ?? '';
  if (!cur) e.fCur = 'Enter your current password';
  const r = passwordRules(next);
  if (!next) e.fNew = 'Enter a new password';
  else if (next.length < 8 || next.length > 72) e.fNew = 'Password must be 8 to 72 characters';
  else if (!(r.up && r.low && r.num && r.sym)) e.fNew = 'Include an upper and lower case letter, a number and a symbol';
  else if (next === cur) e.fNew = 'Choose a password different from the current one';
  else if (words.some(w => next.toLowerCase().includes(w))) e.fNew = 'Avoid your name, company or easy sequences';
  if (!con) e.fCon = 'Type the new password again';
  else if (con !== next) e.fCon = 'The two passwords don’t match';
  return e;
}
