// Staff accounts (Administrator and General_Staff): the add / edit check used by both the Staff page and the API.
// Column rules come from the two table schemas (schemas.ts). An administrator signs in with an email and a
// password (or Google); general staff have no email and sign in with a 6 digit PIN on an enrolled device.
import { Form, Errors, passwordRules } from './validate';
import { Administrator, General_Staff, columnErrors, phonePattern, idTypeOf } from './schemas';
import { countryOf } from './countries';
import { POSITIONS } from './codes';

// read a field as trimmed text (missing fields count as empty)
const get = (f: Form, key: string) => (f[key] ?? '').trim();

// the positions offered for general staff (Others lets the business owner type a new one)
export const positions = POSITIONS;

// the position saved for general staff: one from the list, or the name typed under Others
export const positionOf = (f: Form) => (get(f, 'sPos') === 'oth' ? get(f, 'sPosOth') : get(f, 'sPos'));

// the phone as saved: + calling code + the number without its leading 0s (MY + 0123456789 → +60123456789)
export const staffPhone = (f: Form) => {
  const c = countryOf(get(f, 'sCountry'));
  return c ? '+' + c[2] + get(f, 'sPhoneNum').replace(/^0+/, '') : '';
};

// a PIN that is too easy: one digit six times, or 123456
export const easyPin = (v: string) => /^(\d)\1{5}$/.test(v) || v === '123456';

// which secret the form asks for: a PIN for general staff, a password for an Administrator signing in with one
// (always when adding, when resetting, or when an edit switches a Google account to Password)
export function asks(f: Form, mode: { editing: boolean; resetting: boolean; wasGoogle?: boolean }) {
  const kind = get(f, 'sRole'), method = get(f, 'sMethod');
  return {
    pin: kind === 'gs' && (!mode.editing || mode.resetting),
    password: kind === 'adm' && method === 'Password' && (!mode.editing || mode.resetting || !!mode.wasGoogle),
  };
}

// what the check needs to know about everyone else (not the account being edited):
//   emails: every email that signs in (business owners and administrators of every company), with whether it is
//           on this team; team: this company's phone numbers and IC / passport numbers with their nationality
export type StaffContext = {
  emails: { email: string; mine: boolean }[];
  team: { phone: string; idNo: string; nat: string }[];
};

// add / edit a staff account · the 7 checks: format, existence, null, data type, size, limit, range
export function checkStaff(f: Form, mode: { editing: boolean; resetting: boolean; wasGoogle?: boolean }, ctx: StaffContext) {
  const e: Errors = {};
  const kind = get(f, 'sRole');
  if (kind !== 'adm' && kind !== 'gs') e.fRole = 'Choose an account type';

  // position (general staff): one from the list, or a new name under Others
  if (kind === 'gs') {
    const pos = get(f, 'sPos'), other = get(f, 'sPosOth');
    if (pos !== 'oth' && !POSITIONS.includes(pos)) e.fPos = 'Choose a position';
    else if (pos === 'oth' && !other) e.fPos = 'Type the position name';
    else if (pos === 'oth' && POSITIONS.some(p => p.toLowerCase() === other.toLowerCase())) e.fPos = 'That position is already in the list · pick it above';
    else {
      const m = columnErrors(General_Staff, { Position: positionOf(f) }).Position;
      if (m) e.fPos = m;
    }
  }

  // the person's details, checked by the table's schema (both staff tables share these rules)
  const schema = kind === 'adm' ? Administrator : General_Staff;
  const cols = columnErrors(schema, {
    [kind === 'adm' ? 'Admin_Name' : 'Staff_Name']: get(f, 'sName'), ...(kind === 'adm' ? { Email: get(f, 'sEmail') } : {}),
    ID_No: get(f, 'sIc').toUpperCase(), Nationality: get(f, 'sNat'), Date_Of_Birth: get(f, 'sDob'), Gender: get(f, 'sGender'),
  });
  const name = cols.Admin_Name ?? cols.Staff_Name;
  if (name) e.fName = name;

  // email (administrators only): an email signs in, so it can belong to one account only
  if (kind === 'adm') {
    const email = get(f, 'sEmail').toLowerCase(), other = ctx.emails.find(x => x.email.toLowerCase() === email);
    if (cols.Email) e.fEmail = cols.Email;
    else if (other) e.fEmail = other.mine ? 'This email is already on your team' : 'This email already belongs to another account';
  }

  // mobile phone: a country, digits only, 8 to 16 characters with the code (E.164: + and 7 to 15 digits), not already used
  const c = countryOf(get(f, 'sCountry')), num = get(f, 'sPhoneNum'), full = staffPhone(f);
  if (!c) e.fPhone = 'Choose the country code';
  else if (!num) e.fPhone = 'Enter their mobile number';
  else if (/[^0-9]/.test(num)) e.fPhone = 'Numbers only · the country code is already chosen';
  else if (full.length < 8 || full.length > 16) e.fPhone = `Phone must be 8 to 16 characters with the code · yours is ${full.length}`;
  else if (!phonePattern.test(full)) e.fPhone = `That number is not valid for ${c[0]}`;
  else if (ctx.team.some(x => x.phone === full)) e.fPhone = 'This number is already on your team';

  // nationality first (it decides IC or passport), then the IC or passport number: unique together with the nationality
  const idNo = get(f, 'sIc').toUpperCase(), nat = get(f, 'sNat');
  if (cols.ID_No) e.fIc = cols.ID_No;
  else if (ctx.team.some(x => x.nat === nat && x.idNo.toUpperCase() === idNo)) e.fIc = idTypeOf(nat) === 'IC' ? 'This IC number is already on your team' : 'This passport number is already on your team';
  if (cols.Date_Of_Birth) e.fDob = cols.Date_Of_Birth;
  if (cols.Gender) e.fGender = cols.Gender;
  if (cols.Nationality) e.fNat = cols.Nationality;

  // the PIN (exactly 6 digits, not too easy) or the temporary password (8 to 72, upper, lower, number, symbol)
  const want = asks(f, mode);
  const pin = f.sPin ?? '', pw = f.sPw ?? '';
  if (want.pin) {
    if (!pin) e.fPin = 'Enter a 6 digit PIN';
    else if (/[^0-9]/.test(pin)) e.fPin = 'Use numbers only';
    else if (pin.length !== 6) e.fPin = `PIN must be exactly 6 digits · you have ${pin.length}`;
    else if (easyPin(pin)) e.fPin = 'Choose a PIN that is harder to guess';
  }
  if (want.password) {
    const r = passwordRules(pw);
    if (!pw) e.fPw = 'Enter a temporary password';
    else if (pw.length < 8 || pw.length > 72) e.fPw = 'Password must be 8 to 72 characters';
    else if (!(r.up && r.low && r.num && r.sym)) e.fPw = 'Include an upper and lower case letter, a number and a symbol';
  }
  return e;
}

// the role shown in the table: Business owner, Administrator, or the general staff's position
export const roleName = (kind: string, position: string) => (kind === 'own' ? 'Business owner' : kind === 'adm' ? 'Administrator' : position);
