import './env';
import mysql, { PoolConnection } from 'mysql2/promise';
import fs from 'fs';
import type { TableName, AuditAction } from '../shared/codes';
import { Audit_Log, columnErrors, ID as PERSON_ID } from '../shared/schemas';

// connection settings for the MySQL server: from .env (DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME),
// otherwise a local server with its default root account
const env = process.env;
// DB_SSL: an encrypted (TLS) connection. A hosted MySQL 8 / 9 signs in with caching_sha2_password, which needs
// one; XAMPP's MariaDB has none. So it is on when hosted (NODE_ENV=production) and off on this computer, unless
// DB_SSL says "true" or "false". The host's certificate is usually self-signed, so it is used without checking it.
const ssl = env.DB_SSL ? env.DB_SSL === 'true' : env.NODE_ENV === 'production';
export const settings = {
  host: env.DB_HOST || 'localhost', port: Number(env.DB_PORT) || 3306, user: env.DB_USER || 'root',
  password: env.DB_PASSWORD ?? '', database: env.DB_NAME || 'yeo_inventory',
  ...(ssl ? { ssl: { rejectUnauthorized: false } } : {}),
};
if (!/^[A-Za-z0-9_]+$/.test(settings.database)) throw new Error('DB_NAME may only hold letters, numbers and _');

// create the database and tables from schema.sql (skips anything that already exists).
// schema.sql names the database yeo_inventory; another DB_NAME takes its place here.
export async function setupDatabase() {
  const { database, ...server } = settings;
  const conn = await mysql.createConnection({ ...server, multipleStatements: true });
  const sql = fs.readFileSync(new URL('../schema.sql', import.meta.url), 'utf8');
  await conn.query(sql.replace(/\byeo_inventory\b/g, database));
  await conn.end();
}

// one shared pool of connections that every route uses
// (dates come back as 'YYYY-MM-DD' text and DECIMAL columns as numbers)
export const db = mysql.createPool({ ...settings, dateStrings: true, decimalNumbers: true });

// the clock MySQL uses for NOW() and CURDATE(): the same offset as this Node process (Malaysia, +08:00),
// so a time written here and one worked out in SQL always agree, on this computer and on a host whose clock is UTC
export function utcOffset() {
  const minutes = -new Date().getTimezoneOffset(), abs = Math.abs(minutes);
  return `${minutes < 0 ? '-' : '+'}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
}

// every connection: the time zone above, and the same SQL mode on XAMPP's MariaDB and a hosted MySQL.
// Strict mode: a value too big for its column is an error, never silently cut down to fit.
export const SQL_MODE = 'NO_ZERO_IN_DATE,NO_ZERO_DATE,NO_ENGINE_SUBSTITUTION,STRICT_ALL_TABLES';
db.on('connection', conn => { conn.query('SET SESSION sql_mode = ?, time_zone = ?', [SQL_MODE, utcOffset()]); });

// the largest values the columns hold: quantities are DECIMAL(10,3), money is DECIMAL(10,2)
export { MAX_QTY, MAX_AMOUNT } from '../shared/codes';
export type Conn = PoolConnection;

// run several queries as one transaction: either all of them are saved or none are
export async function transaction<T>(work: (conn: PoolConnection) => Promise<T>) {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const result = await work(conn);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

// ---------- ids ----------

// the next id of a table in its stated format: the number after the highest one so far
// (BO0001, BO0002 … · I0001 … · O0000001 …). FOR UPDATE makes a second request wait, so two can't share one.
export async function nextId(conn: PoolConnection, table: TableName, column: string, prefix: string, digits: number) {
  const [[row]] = await conn.query<any[]>(
    `SELECT MAX(CAST(SUBSTRING(${column}, ${prefix.length + 1}) AS UNSIGNED)) AS n FROM \`${table}\` FOR UPDATE`);
  const next = Number(row.n ?? 0) + 1;
  if (next >= 10 ** digits) throw new Error(`No ${table} ids left (${prefix}${'9'.repeat(digits)} was the last one)`);
  return prefix + String(next).padStart(digits, '0');
}

// an id taken from the URL or the body: kept only when it has the table's format, otherwise '' (matches nothing)
export const idOf = (v: unknown, pattern: RegExp) => (typeof v === 'string' && pattern.test(v) ? v : '');
export const ID = {
  ingredient: /^I[0-9]{4}$/, batch: /^B[0-9]{6}$/, menuItem: /^M[0-9]{4}$/, order: /^O[0-9]{7}$/,
  supplier: /^S[0-9]{3}$/, po: /^PO[0-9]{5}$/, report: /^R[0-9]{4}$/,
  owner: PERSON_ID.owner, admin: PERSON_ID.admin, staff: PERSON_ID.staff,
};

// round to 2 decimals (money) or 3 decimals (every quantity: stock, batches, movements, recipes)
export const r2 = (v: number) => Math.round(v * 100) / 100;
export const r3 = (v: number) => Math.round(v * 1000) / 1000;

// ---------- who is doing it ----------

// the signed-in person, as every route sees it in res.locals.user
export type Person = {
  id: string;                 // BO0001 / AD0001 / GS0001
  kind: 'BO' | 'AD' | 'GS';   // which of the three tables they are in
  name: string;
  role: string;               // Business owner / Administrator / Cashier / Kitchen
  company_id: string;         // the shop: its Business_Owner_ID
};

// the three "who did it" columns of Stock_Movement and Audit_Log, with exactly one filled in
export const personColumns = (p: Person) => ({
  Business_Owner_ID: p.kind === 'BO' ? p.id : null,
  Administrator_ID: p.kind === 'AD' ? p.id : null,
  General_Staff_ID: p.kind === 'GS' ? p.id : null,
});

// SQL for the name of whoever a row's three person columns point to (alias = the row's table alias)
export const whoSql = (alias: string) =>
  `COALESCE((SELECT Owner_Name FROM Business_Owner WHERE Business_Owner_ID = ${alias}.Business_Owner_ID),
            (SELECT Admin_Name FROM Administrator WHERE Administrator_ID = ${alias}.Administrator_ID),
            (SELECT Staff_Name FROM General_Staff WHERE General_Staff_ID = ${alias}.General_Staff_ID))`;

// ---------- audit trail ----------

// each table's primary key columns (a two-column key is written "M0001/I0002" in Record_ID)
const KEYS: Record<TableName, string[]> = {
  Business_Owner: ['Business_Owner_ID'], Administrator: ['Administrator_ID'], General_Staff: ['General_Staff_ID'],
  Ingredient: ['Ingredient_ID'], Batch: ['Batch_ID'], Stock_Movement: ['Movement_ID'], Menu_Item: ['Menu_Item_ID'],
  Recipe_Line: ['Menu_Item_ID', 'Ingredient_ID'], Order: ['Order_ID'], Order_Item: ['Order_ID', 'Menu_Item_ID'],
  Supplier: ['Supplier_ID'], Purchase_Order: ['PO_ID'], Purchase_Order_Line: ['PO_ID', 'Ingredient_ID'],
  Report: ['Report_ID'], Audit_Log: ['Log_ID'],
};

// write one Audit_Log row: who did a Create / Update / Delete to which record, with the old and new values.
// The record must exist when the row is written, so a delete is logged just before the record is removed.
export async function logAudit(conn: PoolConnection, who: Person, action: AuditAction, table: TableName, recordId: string,
  oldValue: Record<string, unknown> | null, newValue: Record<string, unknown> | null) {
  // Record_ID must exist in the table named in Table_Name
  const parts = recordId.split('/'), keys = KEYS[table];
  const [found] = await conn.query<any[]>(
    `SELECT 1 FROM \`${table}\` WHERE ${keys.map(k => `${k} = ?`).join(' AND ')}`, parts);
  if (parts.length !== keys.length || !found.length) throw new Error(`Audit: ${table} ${recordId} does not exist`);

  const row = {
    Log_ID: await nextId(conn, 'Audit_Log', 'Log_ID', 'L', 7),
    Action: action, Table_Name: table, Record_ID: recordId,
    Old_Value: action === 'Create' || !oldValue ? null : JSON.stringify(oldValue),
    New_Value: action === 'Delete' || !newValue ? null : JSON.stringify(newValue),
    ...personColumns(who),
  };
  const errors = columnErrors(Audit_Log, { ...row, Business_Owner_ID: row.Business_Owner_ID ?? '', Administrator_ID: row.Administrator_ID ?? '', General_Staff_ID: row.General_Staff_ID ?? '' });
  if (Object.keys(errors).length) throw new Error('Audit: ' + JSON.stringify(errors));
  await conn.query('INSERT INTO Audit_Log SET ?', [row]);
}

// only the columns whose value changed, as { old, new } for the audit trail (null when nothing changed)
export function changes(before: Record<string, unknown>, after: Record<string, unknown>) {
  const keys = Object.keys(after).filter(k => String(before[k] ?? '') !== String(after[k] ?? ''));
  if (!keys.length) return null;
  return { old: Object.fromEntries(keys.map(k => [k, before[k] ?? null])), new: Object.fromEntries(keys.map(k => [k, after[k] ?? null])) };
}
