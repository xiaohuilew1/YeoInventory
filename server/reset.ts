// `npm run db:reset` · drop the whole database and build it again, empty, from schema.sql.
// EVERY ROW IS DELETED: accounts, ingredients, menu, orders, purchase orders, reports and the audit trail.
// The API only ever creates what is missing (CREATE TABLE IF NOT EXISTS), so a changed schema.sql needs this.
import mysql from 'mysql2/promise';
import { settings, setupDatabase, db } from './db';

if (process.env.NODE_ENV === 'production') {
  console.error('db:reset is switched off when NODE_ENV is "production".');
  process.exit(1);
}

const { database, ...server } = settings;
const conn = await mysql.createConnection(server);
await conn.query(`DROP DATABASE IF EXISTS \`${database}\``);
await conn.end();
await setupDatabase();
await db.end();
console.log(`Database "${database}" was dropped and rebuilt from schema.sql. It is empty: register a business owner to begin.`);
