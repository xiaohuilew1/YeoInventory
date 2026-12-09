import { Router } from 'express';
import { db } from './db';
import { stockPeriod, salesPeriod } from './reports';
import { auditRows } from './audit';
import { TABLES } from '../shared/codes';
import { fmtQty } from '../shared/ingredients';
import { MONS, todayIso, addDays, daysBetween, weekOf, weekMonday } from '../shared/reports';

// every route here runs after the sign-in check, so res.locals.user is the signed-in user
const router = Router();
const r2 = (v: number) => Math.round(v * 100) / 100;

// "24 Nov" for chart labels
const short = (iso: string) => `${Number(iso.slice(8, 10))} ${MONS[Number(iso.slice(5, 7)) - 1]}`;

// the dashboard: everything comes from live queries for the signed-in person's shop
router.get('/', async (req, res) => {
  const companyId = res.locals.user.company_id;
  const today = todayIso(), wk = weekOf(today), monday = weekMonday(wk.year, wk.week);

  // stock right now, plus what orders used in the last 14 days (for "about N days left")
  const recent = await stockPeriod(companyId, addDays(today, -13), today);
  const live = recent.ingredients.filter(g => !g.archived);

  // inventory health: out (nothing left), critical (under half the minimum), low (under the minimum), healthy
  const level = (g: any) => (g.closing <= 0 ? 'out' : g.closing < g.min / 2 ? 'critical' : g.closing < g.min ? 'low' : 'healthy');
  const health = { healthy: 0, low: 0, critical: 0, out: 0, total: live.length };
  for (const g of live) health[level(g) as keyof typeof health]++;

  // running out: out of stock first, then the lowest share of the minimum
  const runningOut = live.filter(g => level(g) !== 'healthy')
    .map(g => ({ name: g.name, unit: g.unit, qty: g.closing, min: g.min, level: g.closing <= 0 ? 'out' : 'low', daily: g.used / 14 }))
    .sort((a, b) => a.qty / (a.min || 1) - b.qty / (b.min || 1));

  // expiring: batches with stock left that expire within 7 days (or already have), soonest first
  const [expiring] = await db.query<any[]>(
    `SELECT i.Ingredient_Name AS name, i.Unit AS unit, b.Quantity_Remaining AS qty, b.Expiry_Date AS expires,
            DATEDIFF(b.Expiry_Date, CURDATE()) AS days
     FROM Batch b JOIN Ingredient i ON i.Ingredient_ID = b.Ingredient_ID
     WHERE i.Business_Owner_ID = ? AND i.Status = 'Active' AND b.Quantity_Remaining > 0 AND b.Expiry_Date <= CURDATE() + INTERVAL 7 DAY
     ORDER BY b.Expiry_Date, i.Ingredient_Name LIMIT 8`, [companyId]);

  // purchase orders by status
  const [poRows] = await db.query<any[]>(
    `SELECT p.Status AS status, COUNT(*) AS n FROM Purchase_Order p JOIN Supplier s ON s.Supplier_ID = p.Supplier_ID
     WHERE s.Business_Owner_ID = ? GROUP BY p.Status`, [companyId]);
  const poCount = (s: string) => Number(poRows.find(r => r.status === s)?.n ?? 0);

  // approved POs, expected on their Expected_Delivery_Date
  const [approved] = await db.query<any[]>(
    `SELECT p.PO_ID AS id, s.Supplier_Name AS supplier, p.Expected_Delivery_Date AS expected
     FROM Purchase_Order p JOIN Supplier s ON s.Supplier_ID = p.Supplier_ID
     WHERE s.Business_Owner_ID = ? AND p.Status = 'Approved' ORDER BY p.Expected_Delivery_Date, p.PO_ID`, [companyId]);
  const [poLines] = await db.query<any[]>(
    `SELECT l.PO_ID AS poId, i.Ingredient_Name AS name, i.Unit AS unit, l.Quantity_Ordered AS qty
     FROM Purchase_Order_Line l JOIN Purchase_Order p ON p.PO_ID = l.PO_ID JOIN Ingredient i ON i.Ingredient_ID = l.Ingredient_ID
     WHERE i.Business_Owner_ID = ? AND p.Status = 'Approved' ORDER BY i.Ingredient_Name`, [companyId]);
  const deliveries = approved.map(p => ({
    supplier: p.supplier,
    items: poLines.filter(l => l.poId === p.id).map(l => `${fmtQty(l.qty)} ${l.unit} ${l.name.toLowerCase()}`).join(', '),
    expected: p.expected ?? today,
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

  // recent activity across every table (an order's own stock moves show under the order)
  const activity = await auditRows(companyId, [...TABLES], 6, r => r.table !== 'Stock_Movement' || !(r.new ?? r.old)?.Order_ID);

  // numbers for the AI insight sentences: today's orders and sales, this week's wastage
  const todaySales = await salesPeriod(companyId, today, today);
  const [[ordersToday]] = await db.query<any[]>(
    "SELECT COUNT(*) AS n FROM `Order` o WHERE o.Business_Owner_ID = ? AND DATE(o.Order_Date_Time) = CURDATE() AND o.Status <> 'Voided'", [companyId]);
  const thisWeek = await stockPeriod(companyId, monday, today);
  const reasons = new Map<string, number>();
  for (const e of thisWeek.events) reasons.set(e.reason, (reasons.get(e.reason) ?? 0) + e.value);

  res.json({
    stockValue: r2(live.reduce((s, g) => s + g.closing * g.cost, 0)),
    health, runningOut, expiring,
    attention: new Set([...runningOut.map(g => g.name), ...expiring.map(b => b.name)]).size,
    pos: { draft: poCount('Draft'), awaiting: poCount('Awaiting Approval'), confirmed: poCount('Approved') },
    deliveries,
    chart: { weekly, monthly },
    activity,
    insight: {
      ordersToday: Number(ordersToday.n), completedToday: new Set(todaySales.map(l => l.orderId)).size,
      salesToday: r2(todaySales.reduce((s, l) => s + l.qty * l.price, 0)),
      wastageWeek: r2(thisWeek.events.reduce((s, e) => s + e.value, 0)),
      topReason: [...reasons].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null,
    },
  });
});

export default router;
