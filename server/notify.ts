// Notifications: the alerts behind the bell. Modules call notify() when something happens; the daily checks
// look for batches about to expire, expired batches and unusual wastage. Each company sees its own alerts, and
// each role only the kinds it can act on.
import { Router } from 'express';
import type { Pool, PoolConnection } from 'mysql2/promise';
import { db, batchNoSql, LINK_RULE, type Person } from './db';
import { fmtQty } from '../shared/ingredients';
import { COUNT_CORRECTION } from '../shared/codes';

type Db = Pool | PoolConnection;
export type Note = { company: string; type: 'po' | 'stock' | 'exp' | 'ord' | 'rep' | 'staff'; severity: 'r' | 'a' | 'g' | 'n'; title: string; body: string; link: string };

const LINK = new RegExp(LINK_RULE);

// add an alert. `repeat` stops the same alert piling up: 'title' skips it when one with the same title came
// in the last `hours`, 'both' when the same title and detail did; hours null = ever
export async function notify(conn: Db, n: Note, repeat?: { by: 'title' | 'both'; hours: number | null }) {
  // a link the table's CHECK would refuse must not undo the action the alert is about: keep the page part only
  if (!LINK.test(n.link)) {
    console.warn(`notify: link ${JSON.stringify(n.link)} is not allowed, using ${JSON.stringify(n.link.split('?')[0])}`);
    n = { ...n, link: n.link.split('?')[0] };
  }
  if (repeat) {
    const since = repeat.hours === null ? '' : `AND created_at > NOW() - INTERVAL ${Number(repeat.hours)} HOUR`;
    const [rows] = await conn.query<any[]>(
      `SELECT 1 FROM notifications WHERE company_id = ? AND title = ? ${repeat.by === 'both' ? 'AND body = ?' : ''} ${since} LIMIT 1`,
      [n.company, n.title.slice(0, 120), ...(repeat.by === 'both' ? [n.body.slice(0, 255)] : [])]);
    if (rows.length) return;
  }
  await conn.query('INSERT INTO notifications (company_id, type, severity, title, body, link) VALUES (?, ?, ?, ?, ?, ?)',
    [n.company, n.type, n.severity, n.title.slice(0, 120), n.body.slice(0, 255), n.link]);
}

// the kinds of alert each role sees: the general staff have no purchase orders, reports or staff accounts
const SEES: Record<Person['kind'], Note['type'][]> = {
  BO: ['po', 'stock', 'exp', 'ord', 'rep', 'staff'], AD: ['po', 'stock', 'exp', 'ord', 'rep'], GS: ['stock', 'exp', 'ord'],
};

// low stock (at or below the minimum level) and out of stock (zero): checked after every stock change and every
// edit of the minimum, at most one alert of each a day per ingredient
export async function checkLow(conn: Db, ingredientId: string) {
  const [[g]] = await conn.query<any[]>(
    `SELECT Ingredient_Name AS name, Unit AS unit, Quantity AS qty, Minimum_Stock_Level AS min, Business_Owner_ID AS company
     FROM Ingredient WHERE Ingredient_ID = ? AND Status = 'Active'`, [ingredientId]);
  if (!g || Number(g.qty) > Number(g.min)) return;
  const out = Number(g.qty) <= 0;
  await notify(conn, {
    company: g.company, type: 'stock', severity: out ? 'r' : 'a', link: '/ingredients',
    title: out ? `${g.name} is out of stock` : `${g.name} is low on stock`,
    body: `${fmtQty(g.qty)} ${g.unit} left · minimum ${fmtQty(g.min)} ${g.unit}`,
  }, { by: 'title', hours: 24 });
}

// "Sean" from "Sean Tan Wei Jie"
const first = (name: string) => String(name ?? '').trim().split(' ')[0];

// a staff account signing in for the first time (once per account)
export async function firstSignIn(p: { id: string; name: string; role: string; company_id: string; kind: string }) {
  if (p.kind === 'BO') return;
  await notify(db, { company: p.company_id, type: 'staff', severity: 'g', title: `${first(p.name)} signed in for the first time`, body: `${p.id} · ${p.role}`, link: '/staff' },
    { by: 'both', hours: null });
}

// ---------- daily checks (when the API starts and every night) ----------

// "4 Dec" for a date
const MONS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const day = (iso: string) => `${Number(iso.slice(8, 10))} ${MONS[Number(iso.slice(5, 7)) - 1]}`;

export async function dailyChecks() {
  // alerts older than 30 days clear
  await db.query('DELETE FROM notifications WHERE created_at < NOW() - INTERVAL 30 DAY');
  const [shops] = await db.query<any[]>("SELECT Business_Owner_ID AS id FROM Business_Owner WHERE Status = 'Active'");
  for (const { id } of shops) {
    // batches with stock left that expire within the next 7 days (one alert a day)
    const [soon] = await db.query<any[]>(
      `SELECT i.Ingredient_Name AS name, i.Unit AS unit, b.Quantity_Remaining AS qty, b.Quantity_Remaining * i.Unit_Price AS value
       FROM Batch b JOIN Ingredient i ON i.Ingredient_ID = b.Ingredient_ID
       WHERE i.Business_Owner_ID = ? AND i.Status = 'Active' AND b.Quantity_Remaining > 0 AND b.Expiry_Date BETWEEN CURDATE() AND CURDATE() + INTERVAL 7 DAY
       ORDER BY b.Expiry_Date`, [id]);
    if (soon.length) {
      const list = soon.slice(0, 3).map(b => `${b.name} ${fmtQty(b.qty)} ${b.unit}`).join(' · ') + (soon.length > 3 ? ` · +${soon.length - 3} more` : '');
      const value = soon.reduce((s, b) => s + b.value, 0);
      await notify(db, { company: id, type: 'exp', severity: 'a', title: `${soon.length} ${soon.length === 1 ? 'batch expires' : 'batches expire'} within 7 days`,
        body: `${list} · RM ${value.toFixed(2)} at risk`, link: '/ingredients' }, { by: 'both', hours: 20 });
    }
    // every batch that has expired with stock still in it (once per batch)
    const [gone] = await db.query<any[]>(
      `SELECT ${batchNoSql('b')} AS no, i.Ingredient_Name AS name, i.Unit AS unit, b.Quantity_Remaining AS qty, b.Expiry_Date AS expiry
       FROM Batch b JOIN Ingredient i ON i.Ingredient_ID = b.Ingredient_ID
       WHERE i.Business_Owner_ID = ? AND b.Quantity_Remaining > 0 AND b.Expiry_Date < CURDATE()`, [id]);
    for (const b of gone) {
      await notify(db, { company: id, type: 'exp', severity: 'r', title: `${b.name} Batch #${b.no} has expired`,
        body: `${fmtQty(b.qty)} ${b.unit} left · expired ${day(b.expiry)} · record it as wastage`, link: '/ingredients' }, { by: 'title', hours: null });
    }
    // yesterday's wastage more than twice the daily average of the 28 days before it
    const [[w]] = await db.query<any[]>(
      `SELECT COALESCE(SUM(IF(DATE(m.Movement_Date) = CURDATE() - INTERVAL 1 DAY, m.Quantity * i.Unit_Price, 0)), 0) AS yesterday,
              COALESCE(SUM(IF(DATE(m.Movement_Date) < CURDATE() - INTERVAL 1 DAY, m.Quantity * i.Unit_Price, 0)), 0) / 28 AS average
       FROM Stock_Movement m JOIN Batch b ON b.Batch_ID = m.Batch_ID JOIN Ingredient i ON i.Ingredient_ID = b.Ingredient_ID
       WHERE i.Business_Owner_ID = ? AND m.Movement_Type = 'Removal' AND m.Reason <> ?
         AND m.Movement_Date >= CURDATE() - INTERVAL 29 DAY AND m.Movement_Date < CURDATE()`, [id, COUNT_CORRECTION]);
    if (w.average > 0 && w.yesterday > 2 * w.average) {
      await notify(db, { company: id, type: 'rep', severity: 'r', title: 'Wastage was high yesterday',
        body: `RM ${Number(w.yesterday).toFixed(2)} · ${(w.yesterday / w.average).toFixed(1)}× the daily average`, link: '/reports' }, { by: 'both', hours: 20 });
    }
  }
}

// ---------- the bell ----------

export const notifications = Router();

// the latest 6 alerts of the signed-in person's company that their role sees, and how many are unread
notifications.get('/', async (req, res) => {
  const user: Person = res.locals.user;
  const [[count]] = await db.query<any[]>('SELECT COUNT(*) AS n FROM notifications WHERE company_id = ? AND type IN (?) AND read_at IS NULL',
    [user.company_id, SEES[user.kind]]);
  const [items] = await db.query<any[]>(
    `SELECT id, type, severity, title, body, link, read_at IS NULL AS unread, created_at AS at
     FROM notifications WHERE company_id = ? AND type IN (?) ORDER BY created_at DESC, id DESC LIMIT 6`, [user.company_id, SEES[user.kind]]);
  res.json({ unread: Number(count.n), items: items.map(x => ({ ...x, unread: !!x.unread })) });
});

// mark one alert read (a click on it), or every alert the person sees ("Mark all read")
notifications.post('/:id/read', async (req, res) => {
  const user: Person = res.locals.user;
  await db.query('UPDATE notifications SET read_at = NOW() WHERE id = ? AND company_id = ? AND type IN (?) AND read_at IS NULL',
    [Number(req.params.id) || 0, user.company_id, SEES[user.kind]]);
  res.json({ ok: true });
});
notifications.post('/read-all', async (req, res) => {
  const user: Person = res.locals.user;
  await db.query('UPDATE notifications SET read_at = NOW() WHERE company_id = ? AND type IN (?) AND read_at IS NULL', [user.company_id, SEES[user.kind]]);
  res.json({ ok: true });
});
