import { Router } from 'express';
import { db, transaction, logAudit, nextId, idOf, ID, whoSql, Person } from './db';
import { needed } from '../shared/menu';
import { WASTE_REASONS } from '../shared/ingredients';
import { MONS, DAYS, isoOf, dateOf, todayIso, addDays, daysIn, weekOf, weekMonday, rangeError } from '../shared/reports';
import { REPORT_TYPE, PERIOD_TYPE, oneOf } from '../shared/codes';
import { Report, columnErrors } from '../shared/schemas';
import { insightFor } from '../shared/insights';
import { notify, dailyChecks } from './notify';

// REPORTS: the numbers are always worked out from the live database. Each report the business owner
// opens is saved as a Report row (type, period, dates, the AI insight and their remark); at 12:00 AM the
// server also files yesterday's, last week's, last month's and last year's reports (end of this file).

// every route here runs after the sign-in check, so res.locals.user is the signed-in user
const router = Router();

// round to 3 decimals (stock) / 2 decimals (money)
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const r2 = (v: number) => Math.round(v * 100) / 100;

// ---------- stock in a period ----------

// a movement adds stock (Restock, Return) or takes it away (Deduction, Removal)
const SIGNED = "IF(m.Movement_Type IN ('Restock', 'Return'), m.Quantity, -m.Quantity)";

// every ingredient with its stock at the start and end of the period, what came in, what orders used and
// what was wasted; plus every movement in the period (for the trend) and every wastage event.
// Stock at any moment = the sum of all stock movements before it, because every stock change writes one.
export async function stockPeriod(companyId: string, from: string, to: string) {
  const end = addDays(to, 1);
  const [ings] = await db.query<any[]>(
    `SELECT i.Ingredient_ID AS id, i.Ingredient_Name AS name, i.Unit AS unit, i.Unit_Price AS cost, i.Minimum_Stock_Level AS min,
            i.Status = 'Archived' AS archived, i.Category AS category,
            COALESCE((SELECT SUM(${SIGNED}) FROM Stock_Movement m WHERE m.Ingredient_ID = i.Ingredient_ID AND m.Movement_Date < ?), 0) AS opening,
            COALESCE((SELECT SUM(${SIGNED}) FROM Stock_Movement m WHERE m.Ingredient_ID = i.Ingredient_ID AND m.Movement_Date < ?), 0) AS closing
     FROM Ingredient i
     WHERE i.Business_Owner_ID = ? AND EXISTS (SELECT 1 FROM Stock_Movement m WHERE m.Ingredient_ID = i.Ingredient_ID AND m.Movement_Date < ?)
     ORDER BY i.Ingredient_Name`, [from, end, companyId, end]);
  // an order's moves (Deduction / Return) count as usage; a voided order counts as no usage at all
  const [moves] = await db.query<any[]>(
    `SELECT m.Ingredient_ID AS ingredientId, m.Movement_Type AS type, m.Quantity AS qty, m.Reason AS reason, m.Movement_Date AS at,
            ${whoSql('m')} AS who,
            COALESCE((SELECT o.Status = 'Voided' FROM \`Order\` o WHERE o.Order_ID = m.Order_ID), 0) AS voided
     FROM Stock_Movement m JOIN Ingredient i ON i.Ingredient_ID = m.Ingredient_ID
     WHERE i.Business_Owner_ID = ? AND m.Movement_Date >= ? AND m.Movement_Date < ?
     ORDER BY m.Movement_Date, m.Movement_ID`, [companyId, from, end]);

  const list = ings.map(i => ({ ...i, archived: !!i.archived, opening: Number(i.opening), closing: Number(i.closing), received: 0, used: 0, wasted: 0 }));
  const byId = new Map(list.map(i => [i.id, i]));
  const events: { at: string; name: string; unit: string; qty: number; reason: string; who: string; value: number }[] = [];
  const valued: { at: string; use: number; waste: number }[] = [];   // money per movement, for the trend chart

  for (const m of moves) {
    const g = byId.get(m.ingredientId);
    if (!g) continue;
    if (m.type === 'Restock') g.received += m.qty;
    else if ((m.type === 'Deduction' || m.type === 'Return') && !m.voided) {
      const used = m.type === 'Deduction' ? m.qty : -m.qty;
      g.used += used;
      valued.push({ at: m.at, use: used * g.cost, waste: 0 });
    } else if (m.type === 'Removal' && WASTE_REASONS.includes(m.reason)) {
      g.wasted += m.qty;
      events.push({ at: m.at, name: g.name, unit: g.unit, qty: m.qty, reason: m.reason, who: m.who ?? '', value: r2(m.qty * g.cost) });
      valued.push({ at: m.at, use: 0, waste: m.qty * g.cost });
    }
  }
  for (const g of list) {
    for (const k of ['opening', 'closing', 'received', 'used', 'wasted'] as const) g[k] = r3(g[k]);
  }
  return { ingredients: list, events, valued };
}

// total money value of a list of ingredients for one field (e.g. closing stock × unit cost)
const valueOf = (list: any[], field: string) => r2(list.reduce((s, g) => s + g[field] * g.cost, 0));

// group values by a name, largest first: [{ n, v }]
function groupBy<T>(items: T[], name: (x: T) => string, value: (x: T) => number) {
  const m = new Map<string, number>();
  for (const x of items) m.set(name(x), (m.get(name(x)) ?? 0) + value(x));
  return [...m].map(([n, v]) => ({ n, v: r2(v) })).filter(x => x.v > 0).sort((a, b) => b.v - a.v);
}

// "expired" becomes "Expired", "over-preparation" becomes "Over-preparation"
const reasonName = (r: string) => r.charAt(0).toUpperCase() + r.slice(1);

// ---------- sales in a period ----------

// every completed order item of the shop in the period (completed = its stock is out; voided orders are excluded)
export async function salesPeriod(companyId: string, from: string, to: string) {
  const [lines] = await db.query<any[]>(
    `SELECT oi.Menu_Item_ID AS dishId, m.Item_Name AS name, oi.Unit_Price AS price, oi.Quantity AS qty, o.Order_ID AS orderId, o.Order_Date_Time AS at
     FROM Order_Item oi JOIN \`Order\` o ON o.Order_ID = oi.Order_ID JOIN Menu_Item m ON m.Menu_Item_ID = oi.Menu_Item_ID
     WHERE o.Business_Owner_ID = ? AND o.Status <> 'Voided' AND o.Order_Date_Time >= ? AND o.Order_Date_Time < ?
       AND (SELECT COALESCE(SUM(IF(s.Movement_Type = 'Deduction', s.Quantity, -s.Quantity)), 0) FROM Stock_Movement s
            WHERE s.Order_ID = o.Order_ID AND s.Movement_Type IN ('Deduction', 'Return')) > 0`, [companyId, from, addDays(to, 1)]);
  return lines;
}

// each menu item's ingredient cost for one serving, from its recipe at today's ingredient prices
async function dishCosts(companyId: string) {
  const [dishes] = await db.query<any[]>('SELECT Menu_Item_ID AS id, Item_Name AS name, Category AS category FROM Menu_Item WHERE Business_Owner_ID = ?', [companyId]);
  const [recipe] = await db.query<any[]>(
    `SELECT r.Menu_Item_ID AS dishId, r.Quantity_Per_Serving AS qty, r.Unit AS unit, i.Unit AS ingUnit, i.Unit_Price AS cost
     FROM Recipe_Line r JOIN Ingredient i ON i.Ingredient_ID = r.Ingredient_ID WHERE i.Business_Owner_ID = ?`, [companyId]);
  for (const d of dishes) d.unitCost = recipe.filter(r => r.dishId === d.id).reduce((s, r) => s + needed(r, { unit: r.ingUnit }) * r.cost, 0);
  return dishes;
}

// totals of a list of order items
function salesTotals(lines: any[], costs: Map<string, number>) {
  return {
    sales: r2(lines.reduce((s, l) => s + l.qty * l.price, 0)),
    cost: r2(lines.reduce((s, l) => s + l.qty * (costs.get(l.dishId) ?? 0), 0)),
    items: lines.reduce((s, l) => s + l.qty, 0),
    orders: new Set(lines.map(l => l.orderId)).size,
  };
}

// ---------- trend buckets ----------

// split a period into chart buckets: hours (one day), days (up to 31 days), weeks or months
function buckets(from: string, to: string, by: 'hour' | 'day' | 'week' | 'month') {
  if (by === 'hour') {
    const labels = ['8a', '10a', '12p', '2p', '4p', '6p', '8p'];
    return { labels, index: (at: string) => Math.max(0, Math.min(6, Math.floor((Number(at.slice(11, 13)) - 8) / 2))) };
  }
  if (by === 'day') {
    const n = daysIn(from, to);
    const labels = Array.from({ length: n }, (_, i) => { const d = addDays(from, i); return n <= 7 ? DAYS[dateOf(d).getDay()] : String(Number(d.slice(8, 10))); });
    return { labels, index: (at: string) => daysIn(from, at.slice(0, 10)) - 1 };
  }
  if (by === 'week') {
    const n = Math.ceil(daysIn(from, to) / 7);
    const labels = Array.from({ length: n }, (_, i) => 'W' + weekOf(addDays(from, i * 7)).week);
    return { labels, index: (at: string) => Math.floor((daysIn(from, at.slice(0, 10)) - 1) / 7) };
  }
  const [fy, fm] = from.split('-').map(Number), [ty, tm] = to.split('-').map(Number);
  const n = (ty - fy) * 12 + (tm - fm) + 1;
  const labels = Array.from({ length: n }, (_, i) => MONS[(fm - 1 + i) % 12]);
  return { labels, index: (at: string) => (Number(at.slice(0, 4)) - fy) * 12 + Number(at.slice(5, 7)) - fm };
}

// add up values into the buckets
function fill<T>(b: { labels: string[]; index: (at: string) => number }, items: T[], at: (x: T) => string, value: (x: T) => number) {
  const vals = b.labels.map(() => 0);
  for (const x of items) { const i = b.index(at(x)); if (i >= 0 && i < vals.length) vals[i] += value(x); }
  return vals.map(r2);
}

// ---------- analytics page ----------

// the period pills: Daily (today), Weekly (this week), Monthly (last 6 weeks), Yearly (this year)
function analyticsRange(period: string) {
  const today = todayIso(), wk = weekOf(today), monday = weekMonday(wk.year, wk.week);
  if (period === 'daily') return { from: today, to: today, by: 'hour' as const };
  if (period === 'monthly') return { from: addDays(monday, -35), to: addDays(monday, 6), by: 'week' as const };
  if (period === 'yearly') return { from: today.slice(0, 4) + '-01-01', to: today, by: 'month' as const };
  return { from: monday, to: addDays(monday, 6), by: 'day' as const };
}

router.get('/analytics', async (req, res) => {
  const companyId = res.locals.user.company_id;
  const period = String(req.query.period);
  if (!['daily', 'weekly', 'monthly', 'yearly'].includes(period)) return res.status(400).json({ error: 'Choose a period.' });
  const { from, to, by } = analyticsRange(period);
  const stock = await stockPeriod(companyId, from, to);
  const sales = await salesPeriod(companyId, from, to);

  // the period ends today or later, so "closing" is the stock right now
  const current = stock.ingredients;
  const [[openPo]] = await db.query<any[]>(
    `SELECT COALESCE(SUM(p.Total_Amount), 0) AS v FROM Purchase_Order p JOIN Supplier s ON s.Supplier_ID = p.Supplier_ID
     WHERE s.Business_Owner_ID = ? AND p.Status = 'Approved'`, [companyId]);
  const [[company]] = await db.query<any[]>('SELECT YEAR(Created_Date) AS y FROM Business_Owner WHERE Business_Owner_ID = ?', [companyId]);

  const b = buckets(from, to, by);
  const wasteValue = r2(stock.events.reduce((s, e) => s + e.value, 0));
  const useValue = r2(stock.valued.reduce((s, v) => s + v.use, 0));
  res.json({
    from, to, firstYear: company.y,
    tiles: {
      valuation: valueOf(current, 'closing'),
      atRisk: current.filter(g => !g.archived && (g.closing <= 0 || g.closing < g.min)).length,
      wastage: wasteValue,
      openPo: r2(Number(openPo.v)),
    },
    bars: groupBy(current, g => g.category, g => g.closing * g.cost),
    trend: { labels: b.labels, usage: fill(b, stock.valued, v => v.at, v => v.use), waste: fill(b, stock.valued, v => v.at, v => v.waste) },
    movement: current.filter(g => g.opening || g.received || g.used || g.wasted || g.closing),
    insight: {
      usage: useValue, wastage: wasteValue, orders: new Set(sales.map(l => l.orderId)).size,
      topReason: groupBy(stock.events, e => reasonName(e.reason), e => e.value)[0]?.n ?? null,
      atRisk: current.filter(g => !g.archived && (g.closing <= 0 || g.closing < g.min)).length,
    },
  });
});

// ---------- the three report types ----------

type Period = { from: string; to: string; prevFrom: string; prevTo: string };

// how to bucket a report's trend: by day up to a month, by week up to a quarter, else by month
const trendBy = (from: string, to: string) => (daysIn(from, to) <= 31 ? 'day' : daysIn(from, to) <= 92 ? 'week' : 'month');

// Business Performance: sales, margin, every menu item against the previous period, categories
async function businessReport(companyId: string, p: Period) {
  const dishes = await dishCosts(companyId);
  const costs = new Map<string, number>(dishes.map(d => [d.id, d.unitCost]));
  const cur = await salesPeriod(companyId, p.from, p.to), prev = await salesPeriod(companyId, p.prevFrom, p.prevTo);
  const rows = dishes.map(d => {
    const mine = cur.filter(l => l.dishId === d.id);
    const sold = mine.reduce((s, l) => s + l.qty, 0);
    const revenue = r2(mine.reduce((s, l) => s + l.qty * l.price, 0));
    return { n: d.name, category: d.category, sold, prev: prev.filter(l => l.dishId === d.id).reduce((s, l) => s + l.qty, 0), revenue, cost: r2(sold * d.unitCost) };
  }).sort((a, b) => b.revenue - a.revenue || b.sold - a.sold || a.n.localeCompare(b.n));

  const unit = trendBy(p.from, p.to), b = buckets(p.from, p.to, unit);
  return {
    current: salesTotals(cur, costs), previous: salesTotals(prev, costs), dishes: rows,
    trend: { unit, labels: b.labels, vals: fill(b, cur, l => l.at, l => l.qty * l.price) },
    categories: groupBy(rows, d => d.category, d => d.revenue),
  };
}

// Inventory Health: movement per ingredient, most / least used, stock value by category, wastage by reason
async function inventoryReport(companyId: string, p: Period) {
  const stock = await stockPeriod(companyId, p.from, p.to);
  const list = stock.ingredients;
  // batches right now: expiring within 7 days, and already past expiry
  const [[batches]] = await db.query<any[]>(
    `SELECT SUM(b.Expiry_Date BETWEEN CURDATE() AND CURDATE() + INTERVAL 7 DAY) AS soon,
            COALESCE(SUM(IF(b.Expiry_Date BETWEEN CURDATE() AND CURDATE() + INTERVAL 7 DAY, b.Quantity_Remaining * i.Unit_Price, 0)), 0) AS soonValue,
            SUM(b.Expiry_Date < CURDATE()) AS expired
     FROM Batch b JOIN Ingredient i ON i.Ingredient_ID = b.Ingredient_ID
     WHERE i.Business_Owner_ID = ? AND b.Quantity_Remaining > 0`, [companyId]);
  const usage = list.map(g => ({ n: g.name, v: r2(g.used * g.cost) })).sort((a, b) => b.v - a.v || a.n.localeCompare(b.n));
  return {
    closingValue: valueOf(list, 'closing'),
    usedValue: valueOf(list, 'used'),
    wastedValue: valueOf(list, 'wasted'),
    stockOuts: list.filter(g => !g.archived && g.closing <= 0).map(g => g.name),
    expiringSoon: Number(batches.soon ?? 0), expiringValue: r2(Number(batches.soonValue)), pastExpiry: Number(batches.expired ?? 0),
    movement: list,
    usage,
    categories: groupBy(list, g => g.category, g => g.closing * g.cost),
    reasons: groupBy(stock.events, e => reasonName(e.reason), e => e.value),
  };
}

// Wastage Exceptions: every wastage event, cost by week (or month), by reason, by ingredient, repeat offenders
async function wastageReport(companyId: string, p: Period) {
  const stock = await stockPeriod(companyId, p.from, p.to);
  const events = stock.events.map(e => ({ ...e, reason: reasonName(e.reason) }));
  const by = daysIn(p.from, p.to) <= 92 ? 'week' : 'month';
  // the week buckets are whole Monday-to-Sunday weeks covering the period
  const wk = weekOf(p.from), first = by === 'week' ? weekMonday(wk.year, wk.week) : p.from;
  const b = buckets(first, p.to, by);
  const byTime = fill(b, events, e => e.at, e => e.value).map((v, i) => {
    if (by === 'month') return { n: b.labels[i] + ' ' + (Number(first.slice(0, 4)) + Math.floor((Number(first.slice(5, 7)) - 1 + i) / 12)), v };
    const mo = addDays(first, i * 7), w = weekOf(mo);
    return { n: `Week ${w.week} · ${Number(mo.slice(8, 10))} ${MONS[Number(mo.slice(5, 7)) - 1]}`, v };
  });

  // ingredients with two or more wastage events, and how many of each reason
  const names = [...new Set(events.map(e => e.name))];
  const repeat = names.map(n => {
    const mine = events.filter(e => e.name === n);
    const count = (r: string) => mine.filter(e => e.reason === r).length;
    return { n, events: mine.length, value: r2(mine.reduce((s, e) => s + e.value, 0)),
      reasons: groupBy(mine, e => e.reason, e => e.value).map(x => x.n), expired: count('Expired'), spoiled: count('Spoiled'), damaged: count('Damaged') };
  }).filter(x => x.events >= 2).sort((a, b) => b.value - a.value);

  return {
    events: events.reverse(), total: r2(events.reduce((s, e) => s + e.value, 0)), usedValue: valueOf(stock.ingredients, 'used'),
    byTime, byTimeUnit: by, reasons: groupBy(events, e => e.reason, e => e.value), ingredients: groupBy(events, e => e.name, e => e.value), repeat,
  };
}

// the numbers of one report type for a period
const reportData = (type: string, companyId: string, p: Period) =>
  type === 'Business Performance' ? businessReport(companyId, p) : type === 'Inventory Health' ? inventoryReport(companyId, p) : wastageReport(companyId, p);

// ---------- the report builder ----------

// the period of a report: real dates, From not after To, neither later than today (a period still running
// ends today; a date range can't go past today); the previous period is the same length right before it
function readPeriod(q: any) {
  const from = String(q.from ?? ''), asked = String(q.to ?? ''), periodType = String(q.period ?? '');
  const valid = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && isoOf(dateOf(d)) === d;
  if (!valid(from) || !valid(asked)) return { error: 'Choose both a From and a To date' };
  const to = periodType !== 'Date Range' && asked > todayIso() ? todayIso() : asked;
  const dates = columnErrors(Report, { Start_Date: from, End_Date: to });
  const error = rangeError(from, asked) || dates.Start_Date || dates.End_Date;
  if (error) return { error };
  const len = daysIn(from, to);
  return { from, to, prevFrom: addDays(from, -len), prevTo: addDays(from, -1) };
}

// generate a report: work out its numbers and insight, and save it as a Report row. The same shop, type,
// period and start date reuse their row (a period still running gets its new end date and insight).
export async function generateReport(who: Person, type: string, periodType: string, p: Period) {
  const data = await reportData(type, who.company_id, p);
  const insight = insightFor(type, data);
  const row = await transaction(async conn => {
    // one report generation per shop at a time, so two can't make the same row
    await conn.query('SELECT 1 FROM Business_Owner WHERE Business_Owner_ID = ? FOR UPDATE', [who.company_id]);
    const [[old]] = await conn.query<any[]>(
      `SELECT * FROM Report WHERE Business_Owner_ID = ? AND Report_Type = ? AND Period_Type = ? AND Start_Date = ? AND Status = 'Active'
       ${periodType === 'Date Range' ? 'AND End_Date = ?' : ''} ORDER BY Report_ID DESC LIMIT 1`,
      [who.company_id, type, periodType, p.from, ...(periodType === 'Date Range' ? [p.to] : [])]);
    if (old) {
      const next = { End_Date: p.to, Trend_Insight: insight };
      if (old.End_Date !== p.to || old.Trend_Insight !== insight) {
        await conn.query('UPDATE Report SET ? WHERE Report_ID = ?', [next, old.Report_ID]);
        await logAudit(conn, who, 'Update', 'Report', old.Report_ID, { End_Date: old.End_Date, Trend_Insight: old.Trend_Insight }, next);
      }
      return { ...old, ...next };
    }
    const fresh = {
      Report_ID: await nextId(conn, 'Report', 'Report_ID', 'R', 4), Report_Type: type, Period_Type: periodType,
      Start_Date: p.from, End_Date: p.to, Trend_Insight: insight, Remarks: null, Status: 'Active', Business_Owner_ID: who.company_id,
    };
    const bad = columnErrors(Report, fresh);
    if (Object.keys(bad).length) throw new Error('Report row failed its schema: ' + JSON.stringify(bad));
    await conn.query('INSERT INTO Report SET ?', [fresh]);
    await logAudit(conn, who, 'Create', 'Report', fresh.Report_ID, null, fresh);
    return fresh;
  });
  return { row, data };
}

// the saved remark of a report, with who wrote it and when (from the audit trail)
async function remarkOf(row: any) {
  if (!row.Remarks) return null;
  const [[log]] = await db.query<any[]>(
    `SELECT a.Log_Time AS at, ${whoSql('a')} AS who FROM Audit_Log a
     WHERE a.Table_Name = 'Report' AND a.Record_ID = ? AND a.New_Value LIKE '%"Remarks"%' ORDER BY a.Log_ID DESC LIMIT 1`, [row.Report_ID]);
  return { text: row.Remarks, who: log?.who ?? 'Business owner', role: 'Business owner', at: log?.at ?? row.Generated_Date };
}

// open a report: its type (Business Performance …) and period (Weekly, Monthly, Yearly, Date Range) with its dates
// → numbers, letterhead, insight and remark
router.get('/report', async (req, res) => {
  const user = res.locals.user;
  const type = String(req.query.type ?? ''), periodType = String(req.query.period ?? '');
  if (!oneOf(REPORT_TYPE, type) || !oneOf(PERIOD_TYPE, periodType)) return res.status(400).json({ error: 'Choose a report and a period.' });
  const p = readPeriod(req.query);
  if ('error' in p) return res.status(400).json({ error: p.error });

  const { row, data } = await generateReport(user, type, periodType, p);
  const [[company]] = await db.query<any[]>(
    'SELECT Company_Name AS name, Company_Address AS address, Company_Contact_No AS phone, Email AS email FROM Business_Owner WHERE Business_Owner_ID = ?', [user.company_id]);
  res.json({ data, company, reportId: row.Report_ID, insight: row.Trend_Insight, to: p.to, remark: await remarkOf(row), isOwner: user.kind === 'BO' });
});

// the business owner saves a remark on a report (Report.Remarks, up to 500 characters)
router.put('/remark', async (req, res) => {
  const user = res.locals.user;
  if (user.kind !== 'BO') return res.status(403).json({ error: 'Only the business owner can add a remark.' });
  const text = typeof req.body.remark === 'string' ? req.body.remark.trim() : '';
  if (!text) return res.status(400).json({ error: 'Write a remark first · it will be printed on the report' });
  const error = columnErrors(Report, { Remarks: text }).Remarks;
  if (error) return res.status(400).json({ error });
  const [[row]] = await db.query<any[]>('SELECT * FROM Report WHERE Report_ID = ? AND Business_Owner_ID = ?', [idOf(req.body.reportId, ID.report), user.company_id]);
  if (!row) return res.status(404).json({ error: 'That report no longer exists. Open it again.' });
  await transaction(async conn => {
    await conn.query('UPDATE Report SET Remarks = ? WHERE Report_ID = ?', [text, row.Report_ID]);
    await logAudit(conn, user, 'Update', 'Report', row.Report_ID, { Remarks: row.Remarks }, { Remarks: text });
  });
  res.json({ ok: true });
});

// ---------- 12:00 AM: file the reports of the periods that just ended ----------

// every active shop gets yesterday's reports (a one-day date range), plus last week's on Monday,
// last month's on the 1st and last year's on 1 January, generated on the business owner's behalf
async function fileReports() {
  const today = todayIso(), yesterday = addDays(today, -1);
  const periods = [{ periodType: 'Date Range', from: yesterday }];
  if (dateOf(today).getDay() === 1) periods.push({ periodType: 'Weekly', from: addDays(today, -7) });
  if (today.slice(8) === '01') periods.push({ periodType: 'Monthly', from: yesterday.slice(0, 8) + '01' });
  if (today.slice(5) === '01-01') periods.push({ periodType: 'Yearly', from: yesterday.slice(0, 5) + '01-01' });
  const [owners] = await db.query<any[]>("SELECT Business_Owner_ID AS id, Owner_Name AS name FROM Business_Owner WHERE Status = 'Active'");
  for (const o of owners) {
    const who: Person = { id: o.id, kind: 'BO', name: o.name, role: 'Business owner', company_id: o.id };
    for (const per of periods) {
      const len = daysIn(per.from, yesterday);
      const p = { from: per.from, to: yesterday, prevFrom: addDays(per.from, -len), prevTo: addDays(per.from, -1) };
      for (const type of REPORT_TYPE) {
        await generateReport(who, type, per.periodType, p).catch(err => console.error('12:00 AM report failed', o.id, type, err.message));
      }
      // "your weekly report is ready" (yesterday's reports for the daily run)
      const title = per.periodType === 'Date Range' ? 'Yesterday’s reports are ready' : `Your ${per.periodType.toLowerCase()} report is ready`;
      await notify(db, { company: o.id, type: 'rep', severity: 'g', title, body: `Business performance · Inventory health · Wastage exceptions · ${per.from} to ${yesterday}`, link: '/reports' },
        { by: 'both', hours: null });
    }
  }
}

// wait until just after the next midnight, file the reports, then wait for the one after
function scheduleMidnight() {
  const next = new Date();
  next.setHours(24, 0, 5, 0);
  setTimeout(() => { fileReports().then(dailyChecks).catch(err => console.error('12:00 AM run failed', err.message)).finally(scheduleMidnight); }, next.getTime() - Date.now());
}
scheduleMidnight();

export default router;
