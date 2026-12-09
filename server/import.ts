// `npm run db:import -- "mysql://user:password@host:port/database" file.sql`
// Runs a .sql file against a MySQL server one statement at a time, shows progress, and stops with a clear
// message at the first error. Used to load data into the hosted database from this computer.
// The password is never printed (npm itself shows the command line with the password as ***).
import fs from 'fs';
import mysql from 'mysql2/promise';

function stop(message: string): never {
  console.error('\n' + message);
  process.exit(1);
}

const [address, file] = process.argv.slice(2);
const USAGE = 'Use: npm run db:import -- "mysql://user:password@host:port/database" file.sql';
if (!address || !file) stop(USAGE);

// ---------- the database address ----------

let url: URL;
try { url = new URL(address); } catch { stop('That database address can’t be read. ' + USAGE); }
if (url.protocol !== 'mysql:') stop('The database address must start with mysql:// · ' + USAGE);
const server = {
  host: url.hostname,
  port: Number(url.port) || 3306,
  user: decodeURIComponent(url.username),
  password: decodeURIComponent(url.password),
  database: decodeURIComponent(url.pathname.replace(/^\//, '')) || undefined,
};
if (!server.host || !server.user) stop('The database address needs a user and a host · ' + USAGE);
// what is shown instead of the address: everything except the password
const shown = `${server.user}@${server.host}:${server.port}${server.database ? '/' + server.database : ''}`;

// ---------- the file, split into statements ----------

if (!fs.existsSync(file)) stop(`Can’t find the file ${file}`);
const sql = fs.readFileSync(file, 'utf8').replace(/^﻿/, '');

type Statement = { text: string; line: number };

// split on the delimiter (";" or one set by a DELIMITER line) outside quotes, backticks and comments
function split(text: string): Statement[] {
  const out: Statement[] = [];
  let delimiter = ';', start = 0, line = 1, startLine = 1, hasCode = false, codeStart = 0;
  let i = 0;
  const push = (end: number) => {
    const body = text.slice(codeStart, end).trim();
    if (hasCode && body) out.push({ text: body, line: startLine });
    hasCode = false;
  };
  while (i < text.length) {
    const c = text[i];
    // a DELIMITER line before a statement's code begins (as written by mysqldump for triggers / procedures)
    if (!hasCode && /^delimiter[ \t]/i.test(text.slice(i, i + 10)) && (i === 0 || text[i - 1] === '\n' || /^\s*$/.test(text.slice(start, i)))) {
      const end = text.indexOf('\n', i);
      const stopAt = end < 0 ? text.length : end;
      delimiter = text.slice(i + 9, stopAt).trim() || ';';
      i = stopAt;
      start = i;
      continue;
    }
    if (c === '\n') { line++; i++; continue; }
    // comments: -- to the end of the line, # to the end of the line, /* … */ (/*! … */ keeps running as code)
    if ((c === '-' && text[i + 1] === '-' && /\s/.test(text[i + 2] ?? '\n')) || c === '#') {
      while (i < text.length && text[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && text[i + 1] === '*') {
      if (text[i + 2] === '!' && !hasCode) { hasCode = true; startLine = line; codeStart = i; }
      const end = text.indexOf('*/', i + 2);
      const stopAt = end < 0 ? text.length : end + 2;
      for (let k = i; k < stopAt; k++) if (text[k] === '\n') line++;
      i = stopAt;
      continue;
    }
    // quoted text: '…', "…" and `…`, with backslash escapes and doubled quotes
    if (c === "'" || c === '"' || c === '`') {
      if (!hasCode) { hasCode = true; startLine = line; codeStart = i; }
      i++;
      while (i < text.length) {
        const q = text[i];
        if (q === '\n') line++;
        if (q === '\\' && c !== '`') { if (text[i + 1] === '\n') line++; i += 2; continue; }
        if (q === c) { if (text[i + 1] === c) { i += 2; continue; } i++; break; }
        i++;
      }
      continue;
    }
    if (text.startsWith(delimiter, i)) {
      push(i);
      i += delimiter.length;
      start = i;
      continue;
    }
    if (!hasCode && !/\s/.test(c)) { hasCode = true; startLine = line; codeStart = i; }
    i++;
  }
  push(text.length);
  return out;
}

const statements = split(sql);
if (!statements.length) stop(`${file} has no SQL statements.`);

// ---------- run them ----------

const preview = (s: string, n = 70) => {
  const flat = s.replace(/\s+/g, ' ');
  return flat.length > n ? flat.slice(0, n) + '…' : flat;
};
const mb = (fs.statSync(file).size / 1024 / 1024).toFixed(1);
console.log(`Importing ${file} (${mb} MB, ${statements.length} statements) into ${shown}`);

// an encrypted (TLS) connection first: a hosted MySQL 8 / 9 needs one to accept the password.
// A server without TLS (XAMPP's MariaDB) is then tried without it. Hosts use self-signed certificates.
let conn: mysql.Connection;
const connect = (ssl: boolean) => mysql.createConnection({
  ...server, connectTimeout: 20000, multipleStatements: false, ...(ssl ? { ssl: { rejectUnauthorized: false } } : {}),
});
try {
  conn = await connect(true).catch(err => {
    if (err.code === 'HANDSHAKE_NO_SSL_SUPPORT') return connect(false);
    throw err;
  });
} catch (err: any) {
  const why = err.code === 'ER_ACCESS_DENIED_ERROR' ? 'the user name or password was not accepted'
    : err.code === 'ER_BAD_DB_ERROR' ? `the database "${server.database}" doesn’t exist on that server`
    : err.code === 'ENOTFOUND' ? `the host "${server.host}" can’t be found`
    : err.code === 'ECONNREFUSED' || err.code === 'ETIMEDOUT' ? `nothing answered at ${server.host}:${server.port} (check the host and port, and that the database is running)`
    : err.message;
  stop(`Could not connect to ${shown}: ${why}.`);
}
// the data is Malaysia time, like the system itself
await conn.query("SET time_zone = '+08:00'");

const tty = process.stdout.isTTY;
const started = Date.now();
// whether the file has opened a transaction that is not committed yet (then a stop saves none of it)
let openTransaction = false;
for (let n = 0; n < statements.length; n++) {
  const s = statements[n];
  const label = `[${String(n + 1).padStart(String(statements.length).length)}/${statements.length}] ${String(Math.floor(((n + 1) / statements.length) * 100)).padStart(3)}%  line ${s.line}  ${preview(s.text, 50)}`;
  if (tty) process.stdout.write('\r' + label.padEnd(110).slice(0, 110));
  else if (n === 0 || (n + 1) % 25 === 0 || n === statements.length - 1) console.log(label);
  try {
    await conn.query(s.text);
    if (/^(START\s+TRANSACTION|BEGIN)\b/i.test(s.text)) openTransaction = true;
    if (/^(COMMIT|ROLLBACK)\b/i.test(s.text)) openTransaction = false;
  } catch (err: any) {
    if (openTransaction) await conn.query('ROLLBACK').catch(() => {});
    await conn.end().catch(() => {});
    const hint = err.code === 'ER_BAD_DB_ERROR'
      ? '\nThat database doesn’t exist yet. Start the app once with DB_NAME set to that name (it creates the database and its tables), then run the import again.'
      : err.code === 'ER_NET_PACKET_TOO_LARGE' ? '\nThis statement is bigger than the server’s max_allowed_packet setting.' : '';
    stop(`Stopped at statement ${n + 1} of ${statements.length} (line ${s.line} of ${file}):\n  ${preview(s.text, 200)}\n` +
      `MySQL said: ${err.sqlMessage ?? err.message}${err.errno ? ` (error ${err.errno})` : ''}${hint}\n` +
      (openTransaction
        ? 'The file’s transaction was rolled back, so nothing it changed after START TRANSACTION was saved.'
        : `Statements 1 to ${n} ran and are saved.`));
  }
}
await conn.end();
if (tty) process.stdout.write('\n');
console.log(`Done · ${statements.length} statements ran in ${((Date.now() - started) / 1000).toFixed(1)} s.`);
