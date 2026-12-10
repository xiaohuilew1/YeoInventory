// The dashboard each role lands on after signing in. Everything comes from live queries for the person's company.
//   · Business owner: stock value, what needs attention, purchase orders awaiting their approval, deliveries,
//     usage against the forecast, today's sales, recent activity and the AI insights
//   · Administrator: the same stock picture, with the purchase orders to prepare, submit and receive
//   · General staff: the orders to complete, what is running out or expiring, and dishes that can't be made
//     (no money figures, purchase orders or audit trail)
import { Router } from 'express';
import { db, Person, r2 } from './db';
import { stockPeriod, salesPeriod } from './reports';
import { auditRows } from './audit';
import { TABLES } from '../shared/codes';
import { fmtQty } from '../shared/ingredients';
import { MONS, todayIso, addDays, daysBetween, weekOf, weekMonday } from '../shared/reports';
import { SOLD } from './sales';

const router = Router();

// "24 Nov" for chart labels
const short = (iso: string) => `${Number(iso.slice(8, 10))} ${MONS[Number(iso.slice(5, 7)) - 1]}`;

router.get('/', async (req, res) => {
  const me: Person = res.locals.user;
  const companyId = me.company_id;
  const today = todayIso(), wk = weekOf(today), monday = weekMonday(wk.year, wk.week);

  // stock right now, plus what orders used in the last 14 days (for "about N days left")
  const recent = await stockPeriod(companyId, addDays(today, -13), today);
  const [active] = await db.query<any[]>("SELECT Ingredient_ID AS id FROM Ingredient WHERE Business_Owner_ID = ? AND Status = 'Active'", [companyId]);
  const activeIds = new Set(active.map(a => a.id));
  const live = recent.ingredients.filter(g => activeIds.has(g.id));
  // an active ingredient that never had stock has no movements yet: it counts as out of stock
  const [never] = await db.query<any[]>(
    `SELECT Ingredient_ID AS id, Ingredient_Name AS name, Unit AS unit, Minimum_Stock_Level AS min FROM Ingredient i
     WHERE Business_Owner_ID = ? AND Status = 'Active' AND NOT EXISTS (SELECT 1 FROM Batch b WHERE b.Ingredient_ID = i.Ingredient_ID)`, [companyId]);
  const all = [...live, ...never.map(n => ({ ...n, closing: 0, used: 0, cost: 0 }))];

  // inventory health: out (nothing left), critical (under half the minimum), low (at or under the minimum), healthy
  const level = (g: any) => (g.closing <= 0 ? 'out' : g.closing < g.min / 2 ? 'critical' : g.closing <= g.min ? 'low' : 'healthy');
  const health = { healthy: 0, low: 0, critical: 0, out: 0, total: all.length };
  for (const g of all) health[level(g) as keyof typeof health]++;

  // running out: out of stock first, then the lowest share of the minimum
  const runningOut = all.filter(g => level(g) !== 'healthy')
    .map(g => ({ name: g.name, unit: g.unit, qty: g.closing, min: g.min, level: g.closing <= 0 ? 'out' : 'low', daily: g.used / 14 }))
    .sort((a, b) => a.qty / (a.min || 1) - b.qty / (b.min || 1));

  // expiring: batches with stock left that expire within 7 days (or already have), soonest first
  const [expiring] = await db.query<any[]>(
    `SELECT i.Ingredient_Name AS name, i.Unit AS unit, b.Quantity_Remaining AS qty, b.Expiry_Date AS expires,
            DATEDIFF(b.Expiry_Date, CURDATE()) AS days
     FROM Batch b JOIN Ingredient i ON i.Ingredient_ID = b.Ingredient_ID
     WHERE i.Business_Owner_ID = ? AND i.Status = 'Active' AND b.Quantity_Remaining > 0 AND b.Expiry_Date <= CURDATE() + INTERVAL 7 DAY
     ORDER BY b.Expiry_Date, i.Ingredient_Name LIMIT 8`, [companyId]);

  // today's orders (sales leave voided orders out)
  const todaySales = await salesPeriod(companyId, today, today);
  const [[ordersToday]] = await db.query<any[]>(
    `SELECT COUNT(*) AS n, SUM(o.Status = 'Processing') AS open FROM Orders o
     WHERE o.Business_Owner_ID = ? AND o.Order_Date_Time >= CURDATE() AND o.Order_Date_Time < CURDATE() + INTERVAL 1 DAY AND ${SOLD('o')}`, [companyId]);
  const [processing] = await db.query<any[]>(
    `SELECT o.Order_ID AS id, o.Order_No AS no, o.Order_Date_Time AS at, o.Total_Amount AS total,
            (SELECT COALESCE(SUM(oi.Quantity), 0) FROM Order_Item oi WHERE oi.Order_ID = o.Order_ID) AS items
     FROM Orders o WHERE o.Business_Owner_ID = ? AND o.Status = 'Processing' ORDER BY o.Order_Date_Time LIMIT 8`, [companyId]);
  const [[openCount]] = await db.query<any[]>("SELECT COUNT(*) AS n FROM Orders WHERE Business_Owner_ID = ? AND Status = 'Processing'", [companyId]);
  const [[unavailable]] = await db.query<any[]>(
    "SELECT COUNT(*) AS n FROM Menu_Item WHERE Business_Owner_ID = ? AND Status = 'Active' AND Availability_Status = 'Unavailable'", [companyId]);

  const common = {
    role: me.kind, health, runningOut, expiring,
    attention: new Set([...runningOut.map(g => g.name), ...expiring.map(b => b.name)]).size,
    orders: { today: Number(ordersToday.n ?? 0), processing: Number(openCount.n), list: processing },
    unavailable: Number(unavailable.n),
  };
  // general staff: no money, purchase orders or audit trail
  if (me.kind === 'GS') return res.json(common);

  // purchase orders by status
  const [poRows] = await db.query<any[]>('SELECT Status AS status, COUNT(*) AS n FROM Purchase_Order WHERE Business_Owner_ID = ? GROUP BY Status', [companyId]);
  const poCount = (s: string) => Number(poRows.find(r => r.status === s)?.n ?? 0);

  // approved POs, expected on their Expected_Delivery_Date (overdue ones first)
  const [approved] = await db.query<any[]>(
    `SELECT p.PO_ID AS id, p.PO_No AS no, s.Supplier_Name AS supplier, p.Expected_Delivery_Date AS expected
     FROM Purchase_Order p JOIN Supplier s ON s.Supplier_ID = p.Supplier_ID
     WHERE p.Business_Owner_ID = ? AND p.Status = 'Approved' ORDER BY p.Expected_Delivery_Date, p.PO_ID`, [companyId]);
  // the items still on the way (a line received from its ingredient's page already came)
  const [poLines] = await db.query<any[]>(
    `SELECT l.PO_ID AS poId, i.Ingredient_Name AS name, i.Unit AS unit, l.Quantity_Ordered AS qty
     FROM Purchase_Order_Line l JOIN Purchase_Order p ON p.PO_ID = l.PO_ID JOIN Ingredient i ON i.Ingredient_ID = l.Ingredient_ID
     WHERE p.Business_Owner_ID = ? AND p.Status = 'Approved' AND l.Quantity_Received = 0 ORDER BY i.Ingredient_Name`, [companyId]);
  const deliveries = approved.map(p => ({
    no: p.no, supplier: p.supplier,
    items: poLines.filter(l => l.poId === p.id).map(l => `${fmtQty(l.qty)} ${l.unit} ${l.name.toLowerCase()}`).join(', '),
    expected: p.expected, late: p.expected < today,
  }));

  // consumption chart, weekly: the last 7 days of order usage (RM), then 3 days of forecast
  const weekStock = await stockPeriod(companyId, addDays(today, -6), today);
  const dayAct = Array.from({ length: 7 }, (_, i) => r2(weekStock.valued.filter(v => v.at.slice(0, 10) === addDays(today, i - 6)).reduce((s, v) => s + v.use, 0)));
  // the forecast is simply the average of the days shown, carried forward
  const dayAvg = r2(dayAct.reduce((s, v) => s + v, 0) / 7);
  const weekly = {
    labels: [...Array.from({ length: 6 }, (_, i) => short(addDays(today, i - 6))), 'Today', ...[1, 2, 3].map(i => short(addDays(today, i)))],
    act: dayAct, fc: [dayAct[6], dayAvg, dayAvg, dayAvg],
  };

  // consumption chart, monthly: the last 9 weeks (this week so far included), then 3 weeks of forecast
  const start = addDays(monday, -56);
  const monthStock = await stockPeriod(companyId, start, today);
  const weekAct = Array.from({ length: 9 }, (_, i) => r2(monthStock.valued.filter(v => Math.floor(daysBetween(start, v.at.slice(0, 10)) / 7) === i).reduce((s, v) => s + v.use, 0)));
  const weekAvg = r2(weekAct.slice(0, 8).reduce((s, v) => s + v, 0) / 8); // full weeks only
  const monthly = {
    labels: Array.from({ length: 12 }, (_, i) => 'W' + weekOf(addDays(start, i * 7)).week),
    act: weekAct, fc: [weekAct[8], weekAvg, weekAvg, weekAvg],
  };

  // recent activity across every table (the business owner also sees staff accounts)
  const tables = TABLES.filter(t => me.kind === 'BO' || !['Business_Owner', 'Administrator', 'General_Staff'].includes(t));
  const activity = await auditRows(companyId, [...tables], 6);

  // numbers for the AI insight sentences: today's orders and sales, this week's wastage
  const thisWeek = await stockPeriod(companyId, monday, today);
  const reasons = new Map<string, number>();
  for (const e of thisWeek.events) reasons.set(e.group, (reasons.get(e.group) ?? 0) + e.value);

  res.json({
    ...common,
    stockValue: r2(live.reduce((s, g) => s + g.closing * g.cost, 0)),
    pos: { draft: poCount('Draft'), awaiting: poCount('Awaiting Approval'), confirmed: poCount('Approved'), rejected: poCount('Rejected') },
    deliveries,
    chart: { weekly, monthly },
    activity,
    insight: {
      ordersToday: Number(ordersToday.n ?? 0), completedToday: new Set(todaySales.map(l => l.orderId)).size,
      salesToday: r2(todaySales.reduce((s, l) => s + l.qty * l.price, 0)),
      wastageWeek: r2(thisWeek.events.reduce((s, e) => s + e.value, 0)),
      topReason: [...reasons].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null,
    },
  });
});

export default router;
