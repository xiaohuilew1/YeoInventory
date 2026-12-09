// One validation schema per table of the data dictionary (zod), shared by the API and the React forms.
// Each schema checks the values about to be saved, keyed by the table's own column names, and every
// rule carries the message the page shows under the field. The first problem per column wins.
// Values arrive as text (what a form field holds); the API turns them into numbers when it saves.
import { z } from 'zod';
import {
  SIGN_IN_METHOD, ACCOUNT_STATUS, OWNER_STATUS, ID_TYPE, GENDER, RECORD_STATUS, AVAILABILITY, MOVEMENT_TYPE, ORDER_STATUS,
  PO_STATUS, REPORT_TYPE, PERIOD_TYPE, AUDIT_ACTION, TABLES, PAYMENT_TERMS, LEAD_DAYS, MAX_QTY, MAX_AMOUNT, IdType,
} from './codes';
import { countryByAlpha3 } from './countries';

// ---------- small building blocks ----------

// today as YYYY-MM-DD and now as YYYY-MM-DD HH:MM:SS, in local time
const pad = (n: number) => String(n).padStart(2, '0');
export const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
export const now = () => { const d = new Date(); return `${today()} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };

// a real calendar date written YYYY-MM-DD (2026-02-30 is not)
export function isRealDate(v: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(v + 'T00:00:00');
  return !isNaN(d.getTime()) && `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` === v;
}

// a plain decimal like 12, 0.5 or -3 (no 1e3, 0x10, commas or spaces inside)
export const plainNumber = (v: string) => /^-?\d*\.?\d+$/.test(v.trim());
// how many decimal places a typed number has
const decimals = (v: string) => (v.trim().split('.')[1] ?? '').length;

// the shortest any text field may be (data dictionary: minimum length of text fields is 2 characters)
export const MIN_TEXT = 2;

// text: required, then at least / at most a number of characters, then (optionally) allowed characters
function text(o: { required: string; min?: [number, string]; max: [number, string]; chars?: [RegExp, string] }) {
  let s = z.string().trim().min(1, o.required);
  if (o.min) s = s.min(o.min[0], o.min[1]);
  s = s.max(o.max[0], o.max[1]);
  if (o.chars) s = s.regex(o.chars[0], o.chars[1]);
  return s;
}

// text that may be left empty; when it is filled in it has at least 2 and at most a number of characters
const optionalText = (max: number, tooLong: string, tooShort: string) =>
  z.string().trim().max(max, tooLong).refine(v => v === '' || v.length >= MIN_TEXT, tooShort);

// one value from a fixed list
const oneOf = (list: readonly (string | number)[], message: string) =>
  z.string().trim().refine(v => list.map(String).includes(v), message);

// a number typed into a field: required, numbers only, within a range, at most N decimal places
function decimal(o: { required: string; numeric: string; above0?: string; min: number; max: number; range: string; places: number; placesMsg: string }) {
  return z.string().trim()
    .min(1, o.required)
    .refine(v => v === '' || plainNumber(v), o.numeric)
    .refine(v => !o.above0 || !plainNumber(v) || Number(v) > 0, o.above0 ?? '')
    .refine(v => !plainNumber(v) || decimals(v) <= o.places, o.placesMsg)
    .refine(v => !plainNumber(v) || (Number(v) >= o.min && Number(v) <= o.max), o.range);
}

// a whole number within a range
const whole = (min: number, max: number, message: string) =>
  z.string().trim().refine(v => /^\d+$/.test(v) && Number(v) >= min && Number(v) <= max, message);

// an id in its stated format, e.g. BO#### or I####
const idFormat = (pattern: RegExp, message = 'That record doesn’t exist.') => z.string().regex(pattern, message);
// the same, but may be left empty (an optional foreign key)
const optionalId = (pattern: RegExp, message = 'That record doesn’t exist.') =>
  z.string().refine(v => v === '' || pattern.test(v), message);

// the id formats of the three kinds of people: BO####, AD####, GS#### (two letters and 4 digits)
export const ID = { owner: /^BO[0-9]{4}$/, admin: /^AD[0-9]{4}$/, staff: /^GS[0-9]{4}$/ };

// a date (YYYY-MM-DD) that isn't later than today
const pastDate = (invalid: string, future: string) =>
  z.string().trim().refine(isRealDate, invalid).refine(v => !isRealDate(v) || v <= today(), future);

// a date and time (YYYY-MM-DD HH:MM:SS) that isn't later than now
const pastDateTime = (message: string) =>
  z.string().refine(v => /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(v) && v <= now(), message);

// ---------- shared field rules ----------

// a person's name: letters, spaces and / @ ' . - only, 2 to 100 characters
const personName = text({
  required: 'Please enter your name.',
  min: [MIN_TEXT, 'Your name must be at least 2 characters'],
  max: [100, 'Keep your name to 100 characters or fewer'],
  chars: [/^[\p{L} /@'.-]+$/u, "Use letters, spaces and / @ ' . - only"],
});

// an email address: name@domain.tld, at most 254 characters
export const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const EMAIL_MAX = 254;
const email = z.string().trim()
  .min(1, 'Please enter your email.')
  .max(EMAIL_MAX, 'Keep your email to 254 characters or fewer')
  .regex(emailPattern, 'Please enter a valid email address');

// a phone number in E.164 form: + and 7 to 15 digits (8 to 16 characters), e.g. +60123456789
export const phonePattern = /^\+[1-9][0-9]{6,14}$/;
export const PHONE_MESSAGE = 'Enter a full phone number · 7 to 15 digits with the country code';
const phone = z.string().regex(phonePattern, PHONE_MESSAGE);

// ---------- staff account fields (Administrator, General_Staff) ----------

// a text rule written as one function that returns the first problem (or '')
const check = (first: (v: string) => string) =>
  z.string().superRefine((v, ctx) => { const m = first(v.trim()); if (m) ctx.addIssue({ code: 'custom', message: m }); });

// who a message is about: "their" on the Staff page, "your" on the profile and join pages
type Who = 'their' | 'your';

// full name: 2 to 100 characters, letters, spaces and / @ ' . - only
export const staffNameError = (v: string, who: Who = 'their') =>
  !v ? `Enter ${who} full name` : v.length < MIN_TEXT || v.length > 100 ? 'Name must be 2 to 100 characters'
    : !/^[\p{L} /@'.-]+$/u.test(v) ? "Use letters, spaces and / @ ' . - only" : '';

// email: name@domain.tld, at most 254 characters
export const staffEmailError = (v: string, who: Who = 'their') =>
  !v ? `Enter ${who} email` : v.length > EMAIL_MAX ? 'Email must be 254 characters or fewer'
    : !emailPattern.test(v) ? 'Enter a valid email, like name@pangmamak.com' : '';

// nationality: an ISO 3166-1 alpha-3 country code from the list (MYS, IDN, BGD); the form shows country names
export const nationalityError = (v: string, who: Who = 'their') =>
  !v ? `Choose ${who} nationality` : !countryByAlpha3(v) ? 'Choose a nationality from the list' : '';
export const isMalaysian = (nationality: string) => nationality.trim() === 'MYS';

// which identity document a nationality gives: a Malaysian always an IC, everyone else a passport
export const idTypeOf = (nationality: string): IdType => (isMalaysian(nationality) ? 'IC' : 'Passport');

// age in whole years on a date (today by default)
export function ageOn(dob: string, on = today()) {
  const [y, m, d] = dob.split('-').map(Number), [ty, tm, td] = on.split('-').map(Number);
  return ty - y - (tm < m || (tm === m && td < d) ? 1 : 0);
}

// date of birth: a real date between 1900 and today, at least 18 years old
export const dobError = (v: string, who: Who = 'their') =>
  !v ? `Enter ${who} date of birth` : !isRealDate(v) ? 'Enter a real date'
    : v < '1900-01-01' || v > today() ? 'Date of birth must be between 1900 and today'
    : ageOn(v) < 18 ? (who === 'your' ? 'You must be at least 18 years old' : `Staff must be at least 18 years old · they are ${ageOn(v)}`) : '';

// the date a Malaysian IC number starts with (YYMMDD), as YYYY-MM-DD ('' when it isn't a real date)
export function icDate(ic: string) {
  const yy = Number(ic.slice(0, 2)), year = (yy + 2000 > new Date().getFullYear() ? 1900 : 2000) + yy;
  const iso = `${year}-${ic.slice(2, 4)}-${ic.slice(4, 6)}`;
  return isRealDate(iso) ? iso : '';
}

// ID_No: an IC is 12 digits in the format YYMMDDPB###G whose first 6 digits are the date of birth;
// a passport number is capital letters and digits only, 5 to 20 characters
export function idNoError(v: string, nationality: string, dob: string, who: Who = 'their') {
  if (idTypeOf(nationality) === 'Passport') {
    if (!v) return `Enter ${who} passport number`;
    if (/[^A-Z0-9]/.test(v)) return 'Capital letters and numbers only, no spaces or dashes';
    if (v.length < 5 || v.length > 20) return 'Passport number must be 5 to 20 characters';
    return '';
  }
  if (!v) return `Enter ${who} 12 digit IC number`;
  if (/[^0-9]/.test(v)) return 'Numbers only, without dashes';
  if (v.length !== 12) return `IC number must be exactly 12 digits · you have ${v.length}`;
  if (!icDate(v)) return 'The first 6 digits must be a real birth date (YYMMDD)';
  if (isRealDate(dob) && dob.slice(2, 4) + dob.slice(5, 7) + dob.slice(8, 10) !== v.slice(0, 6)) return 'IC number and date of birth don’t match';
  return '';
}

// position: one from the list, or a name typed under Others (2 to 20 letters and spaces)
export const positionError = (v: string) =>
  !v ? 'Choose a position' : v.length < MIN_TEXT || v.length > 20 ? 'Position must be 2 to 20 characters' : !/^[A-Za-z ]+$/.test(v) ? 'Letters and spaces only' : '';

const attempts = z.number().int().min(0).max(3);
const passwordHash = z.string().max(255).nullable();
const googleId = z.string().max(255).nullable();

// quantities are DECIMAL(10,3): up to 9,999,999.999 with at most 3 decimal places
const QTY_PLACES = 'Use up to 3 decimal places';
// a quantity of stock that must be above zero: 0.001 to 9,999,999.999
const stockQuantity = (label: string) => decimal({
  required: `${label} is required`, numeric: 'Enter the quantity in numbers only', above0: 'Quantity must be above 0',
  min: 0.001, max: MAX_QTY, range: 'Quantity must be between 0.001 and 9,999,999.999', places: 3, placesMsg: QTY_PLACES,
});
// money is DECIMAL(10,2): RM 0.01 to RM 99,999,999.99
const MONEY_PLACES = 'Use up to 2 decimal places';

// cross-column rules of a table (e.g. a reason is required when an order is voided); they run only
// when every column they read was given, so a form can check just its own columns
type Add = (column: string, message: string) => void;
const RULES = new Map<z.ZodObject<any>, { reads: string[]; check: (r: any, add: Add) => void }[]>();
function rule(schema: z.ZodObject<any>, reads: string[], check: (r: any, add: Add) => void) {
  RULES.set(schema, [...(RULES.get(schema) ?? []), { reads, check }]);
}

// exactly one person is recorded on a stock movement and on an audit line
const onePerson = (r: any, add: Add) => {
  if ([r.Business_Owner_ID, r.Administrator_ID, r.General_Staff_ID].filter(Boolean).length !== 1) {
    add('Business_Owner_ID', 'Exactly one person must be recorded');
  }
};

// ---------- the 15 tables ----------

// the business owner's account and their company: exactly the 15 columns of the data dictionary
export const Business_Owner = z.object({
  Business_Owner_ID: idFormat(ID.owner),
  Owner_Name: personName,
  Email: email,
  Password_Hash: passwordHash,
  Google_ID: googleId,
  Sign_In_Method: z.enum(SIGN_IN_METHOD),
  Company_Name: text({ required: 'Shop name is required', min: [MIN_TEXT, 'Shop name must be at least 2 characters'], max: [100, 'Shop name must be 100 characters or fewer'] }),
  Business_Type: text({ required: 'Tell us your business type', min: [MIN_TEXT, 'Business type must be at least 2 characters'], max: [30, 'Keep it to 30 characters or fewer'] }),
  Company_Address: text({ required: 'Shop address is required', min: [MIN_TEXT, 'Shop address must be at least 2 characters'], max: [255, 'Keep the address to 255 characters or fewer'] }),
  Company_Contact_No: phone,
  Company_Code: idFormat(/^YEO-[0-9]{4}$/, 'That code doesn’t match. Check with your business owner.'),
  Failed_Attempts: attempts,
  Locked_Until: z.string().nullable(),
  Status: z.enum(OWNER_STATUS),
});
rule(Business_Owner, ['Sign_In_Method', 'Password_Hash', 'Google_ID', 'Locked_Until', 'Failed_Attempts'], (r, add) => {
  if (r.Sign_In_Method === 'Password' && !r.Password_Hash) add('Password_Hash', 'A password is required');
  if (r.Sign_In_Method === 'Google' && !r.Google_ID) add('Google_ID', 'Sign in with Google first');
  if (r.Locked_Until && r.Failed_Attempts !== 3) add('Locked_Until', 'Locked only after 3 failed attempts');
});

// the identity rules both staff tables share: ID_Type follows the nationality, ID_No follows ID_Type
function identityRules(schema: z.ZodObject<any>) {
  rule(schema, ['ID_Type', 'Nationality'], (r, add) => {
    if (isMalaysian(r.Nationality) && r.ID_Type !== 'IC') add('ID_Type', 'A Malaysian gives an IC number');
  });
  rule(schema, ['ID_No', 'Nationality', 'Date_Of_Birth'], (r, add) => {
    const e = idNoError(r.ID_No.trim(), r.Nationality, r.Date_Of_Birth);
    if (e) add('ID_No', e);
  });
}

export const Administrator = z.object({
  Administrator_ID: idFormat(ID.admin),
  Admin_Name: check(staffNameError),
  Email: check(staffEmailError),
  Password_Hash: passwordHash,
  Google_ID: googleId,
  Sign_In_Method: z.enum(SIGN_IN_METHOD),
  ID_Type: z.enum(ID_TYPE),
  ID_No: z.string().trim(),
  Gender: oneOf(Object.keys(GENDER), 'Choose their gender'),
  Date_Of_Birth: check(dobError),
  Nationality: check(nationalityError),
  Phone_No: phone,
  Failed_Attempts: attempts,
  Status: z.enum(ACCOUNT_STATUS),
  Business_Owner_ID: idFormat(ID.owner),
});
identityRules(Administrator);
rule(Administrator, ['Sign_In_Method', 'Password_Hash', 'Google_ID'], (r, add) => {
  if (r.Sign_In_Method === 'Password' && !r.Password_Hash) add('Password_Hash', 'A password is required');
  if (r.Sign_In_Method === 'Google' && !r.Google_ID) add('Google_ID', 'Sign in with Google first');
});

export const General_Staff = z.object({
  General_Staff_ID: idFormat(ID.staff),
  Staff_Name: check(staffNameError),
  Email: check(staffEmailError),
  PIN_Hash: z.string().min(60).max(255),
  ID_Type: z.enum(ID_TYPE),
  ID_No: z.string().trim(),
  Gender: oneOf(Object.keys(GENDER), 'Choose their gender'),
  Date_Of_Birth: check(dobError),
  Nationality: check(nationalityError),
  Phone_No: phone,
  Position: check(positionError),
  Failed_Attempts: attempts,
  Status: z.enum(ACCOUNT_STATUS),
  Business_Owner_ID: idFormat(ID.owner),
});
identityRules(General_Staff);

export const Ingredient = z.object({
  Ingredient_ID: idFormat(/^I[0-9]{4}$/),
  Ingredient_Name: text({ required: 'Name is required', min: [MIN_TEXT, 'Name must be at least 2 characters'], max: [100, 'Name must be 100 characters or fewer'] }),
  Category: text({ required: 'Choose a category', min: [MIN_TEXT, 'Category name must be at least 2 characters'], max: [50, 'Keep the category name to 50 characters or fewer'] }),
  Unit: text({ required: 'Choose a unit from the list', max: [10, 'Choose a unit from the list'] }),
  Quantity: decimal({ required: 'Quantity is required', numeric: 'Enter the quantity in numbers only', min: 0, max: MAX_QTY, range: 'Quantity must be between 0 and 9,999,999.999', places: 3, placesMsg: QTY_PLACES }),
  Minimum_Stock_Level: decimal({
    required: 'Minimum level is required', numeric: 'Enter the minimum level in numbers only',
    min: 0, max: MAX_QTY, range: 'Minimum level must be between 0 and 9,999,999.999', places: 3, placesMsg: QTY_PLACES,
  }),
  Unit_Price: decimal({
    required: 'Unit cost is required', numeric: 'Enter the cost in numbers only', above0: 'Unit cost must be above RM 0',
    min: 0.01, max: MAX_AMOUNT, range: 'Unit cost must be between RM 0.01 and RM 99,999,999.99', places: 2, placesMsg: MONEY_PLACES,
  }),
  Storage_Location: text({ required: 'Choose a storage location', min: [MIN_TEXT, 'Location name must be at least 2 characters'], max: [50, 'Keep the location name to 50 characters or fewer'] }),
  Status: z.enum(RECORD_STATUS),
  Business_Owner_ID: idFormat(ID.owner),
  // every ingredient has a supplier
  Supplier_ID: idFormat(/^S[0-9]{3}$/, 'Choose a supplier'),
});

export const Batch = z.object({
  Batch_ID: idFormat(/^B[0-9]{6}$/),
  Quantity_Received: stockQuantity('Quantity'),
  Quantity_Remaining: z.number().min(0).max(MAX_QTY),
  Expiry_Date: z.string().trim().refine(isRealDate, 'Choose an expiry date'),
  Received_Date: pastDate('Choose the date it was received', 'The received date can’t be after today'),
  Ingredient_ID: idFormat(/^I[0-9]{4}$/),
  PO_ID: optionalId(/^PO[0-9]{5}$/),
});
rule(Batch, ['Quantity_Remaining', 'Quantity_Received', 'Expiry_Date', 'Received_Date'], (r, add) => {
  if (r.Quantity_Remaining > Number(r.Quantity_Received)) add('Quantity_Remaining', 'More is left than was received');
  if (isRealDate(r.Expiry_Date) && r.Expiry_Date <= r.Received_Date) {
    add('Expiry_Date', r.Received_Date === today() ? 'Expiry date must be after today' : 'Expiry date must be after the received date');
  }
});

export const Stock_Movement = z.object({
  Movement_ID: idFormat(/^SM[0-9]{6}$/),
  Movement_Type: z.enum(MOVEMENT_TYPE),
  Quantity: stockQuantity('Quantity'),
  Reason: optionalText(255, 'Keep the reason to 255 characters or fewer', 'The reason must be at least 2 characters'),
  Note: optionalText(255, 'Keep the note to 255 characters or fewer', 'A note must be at least 2 characters'),
  Movement_Date: pastDateTime('The movement can’t be later than now'),
  Ingredient_ID: idFormat(/^I[0-9]{4}$/),
  Batch_ID: optionalId(/^B[0-9]{6}$/, 'Choose which batch this comes from'),
  Order_ID: optionalId(/^O[0-9]{7}$/),
  Business_Owner_ID: optionalId(ID.owner),
  Administrator_ID: optionalId(ID.admin),
  General_Staff_ID: optionalId(ID.staff),
});
rule(Stock_Movement, ['Movement_Type', 'Reason'], (r, add) => {
  if (r.Movement_Type === 'Removal' && !r.Reason) add('Reason', 'A reason is required');
});
rule(Stock_Movement, ['Business_Owner_ID', 'Administrator_ID', 'General_Staff_ID'], onePerson);

export const Menu_Item = z.object({
  Menu_Item_ID: idFormat(/^M[0-9]{4}$/),
  Item_Name: text({ required: 'Name is required', min: [MIN_TEXT, 'Name must be at least 2 characters'], max: [100, 'Name must be 100 characters or fewer'] }),
  Category: text({ required: 'Choose a category', min: [MIN_TEXT, 'Category name must be at least 2 characters'], max: [50, 'Keep the category name to 50 characters or fewer'] }),
  Selling_Price: decimal({
    required: 'Selling price is required', numeric: 'Enter the price in numbers only', above0: 'Price must be above RM 0',
    min: 0.01, max: MAX_AMOUNT, range: 'Enter a price between RM 0.01 and RM 99,999,999.99', places: 2, placesMsg: MONEY_PLACES,
  }),
  Availability_Status: z.enum(AVAILABILITY),
  Status: z.enum(RECORD_STATUS),
  Business_Owner_ID: idFormat(ID.owner),
});

export const Recipe_Line = z.object({
  Menu_Item_ID: idFormat(/^M[0-9]{4}$/),
  Ingredient_ID: idFormat(/^I[0-9]{4}$/, 'Choose an ingredient from the list'),
  Quantity_Per_Serving: decimal({
    required: 'Quantity is required', numeric: 'Enter the quantity in numbers only', above0: 'Quantity must be above 0',
    min: 0.001, max: MAX_QTY, range: 'Quantity must be between 0.001 and 9,999,999.999', places: 3, placesMsg: QTY_PLACES,
  }),
  Unit: text({ required: 'Choose a unit from the list', max: [10, 'Choose a unit from the list'] }),
});

export const Order = z.object({
  Order_ID: idFormat(/^O[0-9]{7}$/),
  Order_No: idFormat(/^ORD-[0-9]{4}$/),
  Order_Date_Time: pastDateTime('The order time can’t be later than now'),
  Total_Amount: z.number().min(0, 'The total can’t be below RM 0').max(MAX_AMOUNT, 'The total can’t be above RM 99,999,999.99'),
  Status: oneOf(ORDER_STATUS, 'Choose a status'),
  Reason: optionalText(255, 'Keep the reason to 255 characters or fewer', 'The reason must be at least 2 characters'),
  // the shop the order belongs to (Order_No is unique inside a shop)
  Business_Owner_ID: idFormat(ID.owner),
});
rule(Order, ['Status', 'Reason'], (r, add) => {
  if ((r.Status === 'Amended' || r.Status === 'Voided') && !r.Reason) add('Reason', 'A reason is required');
});

export const Order_Item = z.object({
  Order_ID: idFormat(/^O[0-9]{7}$/),
  Menu_Item_ID: idFormat(/^M[0-9]{4}$/, 'That dish is no longer on the menu.'),
  Quantity: whole(1, 999, 'An item can have between 1 and 999 units.'),
  Unit_Price: z.number().min(0.01).max(MAX_AMOUNT),
});

export const Supplier = z.object({
  Supplier_ID: idFormat(/^S[0-9]{3}$/),
  Supplier_Name: text({ required: 'Supplier name is required', min: [MIN_TEXT, 'Supplier name must be at least 2 characters'], max: [100, 'Supplier name must be 100 characters or fewer'] }),
  Contact_Person: text({ required: 'Contact person is required', min: [MIN_TEXT, 'Contact name must be at least 2 characters'], max: [100, 'Keep the contact name to 100 characters or fewer'] }),
  Phone_No: phone,
  Email: z.string().trim().min(1, 'Enter a valid email address').max(EMAIL_MAX, 'Keep the email to 254 characters or fewer')
    .regex(emailPattern, 'Enter a valid email address'),
  Lead_Time_Days: oneOf(LEAD_DAYS, 'Choose a lead time'),
  Payment_Terms: oneOf(PAYMENT_TERMS, 'Choose payment terms'),
  Status: z.enum(RECORD_STATUS),
  Business_Owner_ID: idFormat(ID.owner),
});

export const Purchase_Order = z.object({
  PO_ID: idFormat(/^PO[0-9]{5}$/),
  PO_No: idFormat(/^PO-[0-9]{4}$/),
  PO_Date: pastDate('Choose the PO date', 'The PO date can’t be after today'),
  Expected_Delivery_Date: z.string().nullable(),
  Total_Amount: z.number().min(0).max(MAX_AMOUNT),
  Status: z.enum(PO_STATUS),
  Rejection_Reason: optionalText(255, 'Keep the reason to 255 characters or fewer', 'The reason must be at least 2 characters').nullable(),
  Decision_Date: z.string().nullable(),
  Supplier_ID: idFormat(/^S[0-9]{3}$/),
  Business_Owner_ID: z.string().regex(ID.owner).nullable(),
});
rule(Purchase_Order, ['Expected_Delivery_Date', 'PO_Date', 'Status', 'Rejection_Reason', 'Decision_Date'], (r, add) => {
  if (r.Expected_Delivery_Date && r.Expected_Delivery_Date < r.PO_Date) add('Expected_Delivery_Date', 'Delivery can’t be before the PO date');
  if (r.Status === 'Rejected' && !r.Rejection_Reason) add('Rejection_Reason', 'A reason is required');
  if ((r.Status === 'Approved' || r.Status === 'Rejected') && !r.Decision_Date) add('Decision_Date', 'The decision date is required');
  if (r.Decision_Date && r.Decision_Date.slice(0, 10) < r.PO_Date) add('Decision_Date', 'The decision can’t be before the PO date');
});

export const Purchase_Order_Line = z.object({
  PO_ID: idFormat(/^PO[0-9]{5}$/),
  Ingredient_ID: idFormat(/^I[0-9]{4}$/),
  Quantity_Ordered: stockQuantity('Quantity'),
  Quantity_Received: decimal({
    required: 'Enter the quantity received', numeric: 'Enter the quantity in numbers only',
    min: 0, max: MAX_QTY, range: 'Quantity must be between 0 and 9,999,999.999', places: 3, placesMsg: QTY_PLACES,
  }),
  Unit_Price: z.number().min(0.01).max(MAX_AMOUNT),
});
rule(Purchase_Order_Line, ['Quantity_Received', 'Quantity_Ordered'], (r, add) => {
  if (Number(r.Quantity_Received) > Number(r.Quantity_Ordered)) add('Quantity_Received', 'More was received than ordered');
});

export const Report = z.object({
  Report_ID: idFormat(/^R[0-9]{4}$/),
  Report_Type: oneOf(REPORT_TYPE, 'Choose a report and a period.'),
  Period_Type: oneOf(PERIOD_TYPE, 'Choose a report and a period.'),
  Start_Date: pastDate('Choose both a From and a To date', 'The From date can’t be after today'),
  End_Date: pastDate('Choose both a From and a To date', 'The To date can’t be after today'),
  Trend_Insight: z.string().nullable(),
  Remarks: optionalText(500, 'Keep the remark to 500 characters or fewer', 'A remark must be at least 2 characters').nullable(),
  Status: z.enum(RECORD_STATUS),
  Business_Owner_ID: idFormat(ID.owner),
});
rule(Report, ['Start_Date', 'End_Date'], (r, add) => {
  if (isRealDate(r.Start_Date) && isRealDate(r.End_Date) && r.End_Date < r.Start_Date) {
    add('End_Date', 'The From date must be on or before the To date');
  }
});

export const Audit_Log = z.object({
  Log_ID: idFormat(/^L[0-9]{7}$/),
  Action: z.enum(AUDIT_ACTION),
  Table_Name: z.enum(TABLES),
  Record_ID: z.string().min(1).max(15),
  Old_Value: z.string().nullable(),
  New_Value: z.string().nullable(),
  Business_Owner_ID: optionalId(ID.owner),
  Administrator_ID: optionalId(ID.admin),
  General_Staff_ID: optionalId(ID.staff),
});
rule(Audit_Log, ['Action', 'Old_Value', 'New_Value'], (r, add) => {
  if (r.Action === 'Create' && r.Old_Value !== null) add('Old_Value', 'A new record has no old value');
  if (r.Action === 'Delete' && r.New_Value !== null) add('New_Value', 'A deleted record has no new value');
});
rule(Audit_Log, ['Business_Owner_ID', 'Administrator_ID', 'General_Staff_ID'], onePerson);

// ---------- using a schema ----------

// check some columns of a table (only the ones given; the rest are filled in by the server)
// and return the first message per column, e.g. { Ingredient_Name: 'Name is required' }
export function columnErrors(schema: z.ZodObject<any>, values: Record<string, unknown>) {
  const given = Object.keys(values).filter(k => k in schema.shape);
  const result = schema.pick(Object.fromEntries(given.map(k => [k, true as const]))).safeParse(values);
  const errors: Record<string, string> = {};
  if (!result.success) {
    for (const issue of result.error.issues) {
      const key = String(issue.path[0] ?? '');
      if (key && !(key in errors) && issue.message) errors[key] = issue.message;
    }
  }
  for (const r of RULES.get(schema) ?? []) {
    if (r.reads.every(k => k in values)) r.check(values, (column, message) => { if (!(column in errors)) errors[column] = message; });
  }
  return errors;
}

// the same, with each column's message moved to the form field that shows it (e.g. Ingredient_Name → aName)
export function fieldErrors(schema: z.ZodObject<any>, values: Record<string, unknown>, fields: Record<string, string>) {
  const out: Record<string, string> = {};
  for (const [column, message] of Object.entries(columnErrors(schema, values))) {
    const field = fields[column];
    if (field && !(field in out)) out[field] = message;
  }
  return out;
}
