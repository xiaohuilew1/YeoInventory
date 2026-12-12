// REPORTS. Three report types, each worked out from the stock movements and the orders:
//   · Business Performance: orders, quantity sold per menu item, share of each menu category, total sales
//   · Inventory Health: opening, received, used, wasted, count corrections and closing quantity per ingredient
//   · Wastage Exceptions: wasted quantity per ingredient, by reason
// Weekly (Monday to Sunday), Monthly and Yearly reports are made by the system once their period has ended
// (every night, catching up on any it missed). The business owner makes Date Range reports (at most 366 days).
// A report is saved as a Report row (type, period, dates, trend insight, remarks, generated date) and is never
// deleted; opening it works the figures out again for its period. A period with nothing in it makes no report.
import { Router } from 'express';
import { db, transaction, logAudit, nextId, idOf, ID, whoSql, systemActor, r2, r3, Person } from './db';
import { needed } from '../shared/menu';
import { MONS, DAYS, dateOf, todayIso, addDays, daysIn, weekOf, weekMonday, rangeError } from '../shared/reports';
import { REPORT_TYPE, COUNT_CORRECTION, reasonGroup, oneOf, type ReportType, type PeriodType } from '../shared/codes';
import { Report, columnErrors, isRealDate, cleanText } from '../shared/schemas';
import { writeInsight } from './insight';
import { SOLD } from './sales';
import { notify } from './notify';
import { only, MANAGERS } from './roles';

// the business owner and administrators read reports; only the business owner makes date range reports and writes remarks
const router = Router();
router.use(only(...MANAGERS));

// ---------- stock in a period ----------

// a movement adds stock (Restock, Return) or takes it away (Deduction, Removal)
const SIGNED = "IF(m.Movement_Type IN ('Restock', 'Return'), m.Quantity, -m.Quantity)";

// every ingredient with its stock at the start and end of the period, what was received (deliveries), what orders
// used (net of returns), what was wasted and what stock counts corrected (+ found, − missing), so that
// opening + received − used − wasted + adjusted = closing; plus every movement in the period (for the trend) and
// every wastage event. Stock at any moment = the sum of all movements before it.
export async function stockPeriod(companyId: string, from: string, to: string) {
  const end = addDays(to, 1);
  const [ings] = await db.query<any[]>(
    `SELECT i.Ingredient_ID AS id, i.Ingredient_Name AS name, i.Unit AS unit, i.Unit_Price AS cost, i.Minimum_Stock_Level AS min,
            i.Status = 'Archived' AS archived, i.Category AS category,
            COALESCE(SUM(IF(m.Movement_Date < ?, ${SIGNED}, 0)), 0) AS opening,
            COALESCE(SUM(IF(m.Movement_Date < ?, ${SIGNED}, 0)), 0) AS closing
     FROM Ingredient i JOIN Batch b ON b.Ingredient_ID = i.Ingredient_ID JOIN Stock_Movement m ON m.Batch_ID = b.Batch_ID
     WHERE i.Business_Owner_ID = ? AND m.Movement_Date < ?
     GROUP BY i.Ingredient_ID ORDER BY i.Ingredient_Name`, [from, end, companyId, end]);
  const [moves] = await db.query<any[]>(
    `SELECT b.Ingredient_ID AS ingredientId, m.Movement_Type AS type, m.Quantity AS qty, m.Reason AS reason, m.Movement_Date AS at,
            COALESCE(${whoSql('m')}, 'System') AS who
     FROM Stock_Movement m JOIN Batch b ON b.Batch_ID = m.Batch_ID JOIN Ingredient i ON i.Ingredient_ID = b.Ingredient_ID
     WHERE i.Business_Owner_ID = ? AND m.Movement_Date >= ? AND m.Movement_Date < ?
     ORDER BY m.Movement_Date, m.Movement_ID`, [companyId, from, end]);

  const list = ings.map(i => ({ ...i, archived: !!i.archived, opening: Number(i.opening), closing: Number(i.closing), received: 0, used: 0, wasted: 0, adjusted: 0 }));
  const byId = new Map(list.map(i => [i.id, i]));
  const events: { at: string; name: string; unit: string; qty: number; reason: string; group: string; who: string; value: number }[] = [];
  const valued: { at: string; use: number; waste: number }[] = [];   // money per movement, for the trend chart

  for (const m of moves) {
    const g = byId.get(m.ingredientId);
    if (!g) continue;
    const qty = Number(m.qty);
    // a stock count adds what was found (Restock) or takes away what was missing (Removal)
    if (m.reason === COUNT_CORRECTION && (m.type === 'Restock' || m.type === 'Removal')) g.adjusted += m.type === 'Restock' ? qty : -qty;
    else if (m.type === 'Restock') g.received += qty;
    else if (m.type === 'Deduction' || m.type === 'Return') {
      const used = m.type === 'Deduction' ? qty : -qty;
      g.used += used;
      valued.push({ at: m.at, use: used * g.cost, waste: 0 });
    } else if (m.type === 'Removal') {
      g.wasted += qty;
      events.push({ at: m.at, name: g.name, unit: g.unit, qty, reason: m.reason, group: reasonGroup(m.reason), who: m.who, value: r2(qty * g.cost) });
      valued.push({ at: m.at, use: 0, waste: qty * g.cost });
    }
  }
  for (const g of list) for (const k of ['opening', 'closing', 'received', 'used', 'wasted', 'adjusted'] as const) g[k] = r3(g[k]);
  return { ingredients: list, events, valued };
}

// an ingredient shows in a movement table when it had stock or anything happened to it in the period
const moved = (g: { opening: number; received: number; used: number; wasted: number; adjusted: number; closing: number }) =>
  !!(g.opening || g.received || g.used || g.wasted || g.adjusted || g.closing);

// total money value of a list of ingredients for one field (e.g. closing stock × unit cost)
const valueOf = (list: any[], field: string) => r2(list.reduce((s, g) => s + g[field] * g.cost, 0));

// group values by a name, largest first: [{ n, v }]
function groupBy<T>(items: T[], name: (x: T) => string, value: (x: T) => number, places = 2) {
  const m = new Map<string, number>();
  for (const x of items) m.set(name(x), (m.get(name(x)) ?? 0) + value(x));
  const round = places === 3 ? r3 : r2;
  return [...m].map(([n, v]) => ({ n, v: round(v) })).filter(x => x.v > 0).sort((a, b) => b.v - a.v);
}

// ---------- sales in a period ----------

// every item of the orders in the period that count as sales (voided orders are left out)
export async function salesPeriod(companyId: string, from: string, to: string) {
  const [lines] = await db.query<any[]>(
    `SELECT oi.Menu_Item_ID AS dishId, m.Item_Name AS name, m.Category AS category, oi.Unit_Price AS price, oi.Quantity AS qty,
            o.Order_ID AS orderId, o.Order_Date_Time AS at
     FROM Order_Item oi JOIN Orders o ON o.Order_ID = oi.Order_ID JOIN Menu_Item m ON m.Menu_Item_ID = oi.Menu_Item_ID
     WHERE o.Business_Owner_ID = ? AND ${SOLD('o')} AND o.Order_Date_Time >= ? AND o.Order_Date_Time < ?`, [companyId, from, addDays(to, 1)]);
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
    const labels = ['8am', '10am', '12pm', '2pm', '4pm', '6pm', '8pm'];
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
    "SELECT COALESCE(SUM(Total_Amount), 0) AS v FROM Purchase_Order WHERE Business_Owner_ID = ? AND Status = 'Approved'", [companyId]);
  const [[company]] = await db.query<any[]>('SELECT YEAR(Created_Date) AS y FROM Business_Owner WHERE Business_Owner_ID = ?', [companyId]);

  const b = buckets(from, to, by);
  const wasteValue = r2(stock.events.reduce((s, e) => s + e.value, 0));
  const useValue = r2(stock.valued.reduce((s, v) => s + v.use, 0));
  res.json({
    from, to, firstYear: company.y,
    tiles: {
      valuation: valueOf(current, 'closing'),
      atRisk: current.filter(g => !g.archived && g.closing <= g.min).length,
      wastage: wasteValue,
      openPo: r2(Number(openPo.v)),
    },
    bars: groupBy(current, g => g.category, g => g.closing * g.cost),
    trend: { labels: b.labels, usage: fill(b, stock.valued, v => v.at, v => v.use), waste: fill(b, stock.valued, v => v.at, v => v.waste) },
    movement: current.filter(moved),
    insight: {
      usage: useValue, wastage: wasteValue, orders: new Set(sales.map(l => l.orderId)).size,
      topReason: groupBy(stock.events, e => e.group, e => e.value)[0]?.n ?? null,
      atRisk: current.filter(g => !g.archived && g.closing <= g.min).length,
    },
  });
});

// ---------- the three report types ----------

type Period = { from: string; to: string; prevFrom: string; prevTo: string };

// the period right before one of the same length (for comparisons)
const withPrevious = (from: string, to: string): Period => {
  const len = daysIn(from, to);
  return { from, to, prevFrom: addDays(from, -len), prevTo: addDays(from, -1) };
};

// how to bucket a report's trend: by day up to a month, by week up to a quarter, else by month
const trendBy = (from: string, to: string) => (daysIn(from, to) <= 31 ? 'day' : daysIn(from, to) <= 92 ? 'week' : 'month');

// Business Performance: orders, quantity sold per menu item, category share, total sales
async function businessReport(companyId: string, p: Period) {
  const dishes = await dishCosts(companyId);
  const costs = new Map<string, number>(dishes.map(d => [d.id, d.unitCost]));
  const cur = await salesPeriod(companyId, p.from, p.to), prev = await salesPeriod(companyId, p.prevFrom, p.prevTo);
  const rows = dishes.map(d => {
    const mine = cur.filter(l => l.dishId === d.id);
    const sold = mine.reduce((s, l) => s + l.qty, 0);
    const revenue = r2(mine.reduce((s, l) => s + l.qty * l.price, 0));
    return { n: d.name, category: d.category, sold, prev: prev.filter(l => l.dishId === d.id).reduce((s, l) => s + l.qty, 0), revenue, cost: r2(sold * d.unitCost) };
  }).filter(d => d.sold || d.prev).sort((a, b) => b.revenue - a.revenue || b.sold - a.sold || a.n.localeCompare(b.n));

  const unit = trendBy(p.from, p.to), b = buckets(p.from, p.to, unit);
  const current = salesTotals(cur, costs);
  return {
    hasData: current.orders > 0,
    current, previous: salesTotals(prev, costs), dishes: rows,
    trend: { unit, labels: b.labels, vals: fill(b, cur, l => l.at, l => l.qty * l.price) },
    categories: groupBy(rows, d => d.category, d => d.revenue),
  };
}

// Inventory Health: opening, received, used, wasted, adjusted and closing per ingredient, stock value by category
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
  const usage = list.map(g => ({ n: g.name, v: r2(g.used * g.cost) })).filter(x => x.v > 0).sort((a, b) => b.v - a.v || a.n.localeCompare(b.n));
  const movement = list.filter(moved);
  return {
    hasData: movement.length > 0,
    closingValue: valueOf(list, 'closing'),
    usedValue: valueOf(list, 'used'),
    wastedValue: valueOf(list, 'wasted'),
    stockOuts: list.filter(g => !g.archived && g.closing <= 0).map(g => g.name),
    expiringSoon: Number(batches.soon ?? 0), expiringValue: r2(Number(batches.soonValue)), pastExpiry: Number(batches.expired ?? 0),
    movement,
    usage,
    categories: groupBy(list, g => g.category, g => g.closing * g.cost),
    reasons: groupBy(stock.events, e => e.group, e => e.value),
  };
}

// Wastage Exceptions: every wastage event, wasted quantity per ingredient by reason, cost by week (or month)
async function wastageReport(companyId: string, p: Period) {
  const stock = await stockPeriod(companyId, p.from, p.to);
  const events = stock.events;
  const by = daysIn(p.from, p.to) <= 92 ? 'week' : 'month';
  // the week buckets are whole Monday-to-Sunday weeks covering the period
  const wk = weekOf(p.from), first = by === 'week' ? weekMonday(wk.year, wk.week) : p.from;
  const b = buckets(first, p.to, by);
  const byTime = fill(b, events, e => e.at, e => e.value).map((v, i) => {
    if (by === 'month') return { n: b.labels[i] + ' ' + (Number(first.slice(0, 4)) + Math.floor((Number(first.slice(5, 7)) - 1 + i) / 12)), v };
    const mo = addDays(first, i * 7), w = weekOf(mo);
    return { n: `Week ${w.week} · ${Number(mo.slice(8, 10))} ${MONS[Number(mo.slice(5, 7)) - 1]}`, v };
  });

  // the wasted quantity of each ingredient, split by reason
  const names = [...new Set(events.map(e => e.name))];
  const quantities = names.map(n => {
    const mine = events.filter(e => e.name === n);
    return { n, unit: mine[0].unit, qty: r3(mine.reduce((s, e) => s + e.qty, 0)), value: r2(mine.reduce((s, e) => s + e.value, 0)),
      reasons: groupBy(mine, e => e.group, e => e.qty, 3), counts: groupBy(mine, e => e.group, () => 1), events: mine.length };
  }).sort((a, b) => b.value - a.value || b.qty - a.qty);

  return {
    hasData: events.length > 0,
    events: [...events].reverse(), total: r2(events.reduce((s, e) => s + e.value, 0)), usedValue: valueOf(stock.ingredients, 'used'),
    byTime, byTimeUnit: by, reasons: groupBy(events, e => e.group, e => e.value), ingredients: groupBy(events, e => e.name, e => e.value),
    quantities, repeat: quantities.filter(q => q.events >= 2),
  };
}

// the figures of one report type for a period
const reportData = (type: string, companyId: string, p: Period) =>
  type === 'Business Performance' ? businessReport(companyId, p) : type === 'Inventory Health' ? inventoryReport(companyId, p) : wastageReport(companyId, p);

// ---------- saving reports ----------

// save a report with its insight (audited under who made it: the business owner, or the system)
async function saveReport(who: Person, type: ReportType, periodType: PeriodType, from: string, to: string, insight: string) {
  return transaction(async conn => {
    // one report generation per company at a time, so two can't make the same row
    await conn.query('SELECT 1 FROM Business_Owner WHERE Business_Owner_ID = ? FOR UPDATE', [who.company_id]);
    if (periodType !== 'Date Range') {
      const [[old]] = await conn.query<any[]>('SELECT Report_ID FROM Report WHERE Business_Owner_ID = ? AND Report_Type = ? AND Period_Type = ? AND Start_Date = ?',
        [who.company_id, type, periodType, from]);
      if (old) return old.Report_ID as string;
    }
    const row = {
      Report_ID: await nextId(conn, 'Report', 'Report_ID', 'R', 6), Report_Type: type, Period_Type: periodType,
      Start_Date: from, End_Date: to, Trend_Insight: insight, Remarks: null, Business_Owner_ID: who.company_id,
    };
    const bad = columnErrors(Report, { ...row, Remarks: 'x' });
    if (Object.keys(bad).length) throw new Error('Report row failed its schema: ' + JSON.stringify(bad));
    await conn.query('INSERT INTO Report SET ?', [row]);
    await logAudit(conn, who, 'Create', 'Report', row.Report_ID, null, { ...row, Trend_Insight: null });
    return row.Report_ID;
  });
}

// the periods that have ended and should have a report: the last 8 weeks, 12 months and 2 years
// (never before the company registered)
function endedPeriods(createdOn: string) {
  const today = todayIso(), out: { periodType: PeriodType; from: string; to: string }[] = [];
  const wk = weekOf(today), thisMonday = weekMonday(wk.year, wk.week);
  for (let k = 8; k >= 1; k--) out.push({ periodType: 'Weekly', from: addDays(thisMonday, -7 * k), to: addDays(thisMonday, -7 * k + 6) });
  const [y, m] = today.split('-').map(Number);
  for (let k = 12; k >= 1; k--) {
    const d = new Date(y, m - 1 - k, 1), last = new Date(y, m - k, 0);
    out.push({ periodType: 'Monthly', from: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`, to: `${last.getFullYear()}-${String(last.getMonth() + 1).padStart(2, '0')}-${String(last.getDate()).padStart(2, '0')}` });
  }
  for (let k = 2; k >= 1; k--) out.push({ periodType: 'Yearly', from: `${y - k}-01-01`, to: `${y - k}-12-31` });
  return out.filter(p => p.to >= createdOn.slice(0, 10));
}

// the system's reports: every ended period of every active company that has no report of a type yet and has data
export async function fileReports() {
  const [companies] = await db.query<any[]>("SELECT Business_Owner_ID AS id, Created_Date AS created FROM Business_Owner WHERE Status = 'Active'");
  for (const c of companies) {
    const system = systemActor(c.id);
    const [have] = await db.query<any[]>("SELECT Report_Type AS type, Period_Type AS period, Start_Date AS start FROM Report WHERE Business_Owner_ID = ? AND Period_Type <> 'Date Range'", [c.id]);
    const ready = new Map<string, string>();
    for (const p of endedPeriods(c.created)) {
      for (const type of REPORT_TYPE) {
        if (have.some(h => h.type === type && h.period === p.periodType && h.start === p.from)) continue;
        try {
          const data = await reportData(type, c.id, withPrevious(p.from, p.to));
          if (!data.hasData) continue;
          await saveReport(system, type, p.periodType, p.from, p.to, await writeInsight(type, data, p.from, p.to));
          ready.set(`${p.periodType}|${p.from}`, p.to);
        } catch (err: any) {
          console.error('Report failed', c.id, type, p.periodType, p.from, err.message);
        }
      }
    }
    for (const [key, to] of ready) {
      const [periodType, from] = key.split('|');
      await notify(db, { company: c.id, type: 'rep', severity: 'g', title: `Your ${periodType.toLowerCase()} reports are ready`,
        body: `${from} to ${to} · open them under Reports`, link: '/reports' }, { by: 'both', hours: null });
    }
  }
}

// ---------- the report list, opening a report, date range reports, remarks ----------

// every saved report of the company, newest first
router.get('/list', async (req, res) => {
  const [rows] = await db.query<any[]>(
    `SELECT Report_ID AS id, Report_Type AS type, Period_Type AS period, Start_Date AS start, End_Date AS end,
            Generated_Date AS generatedAt, Remarks IS NOT NULL AS hasRemark
     FROM Report WHERE Business_Owner_ID = ? ORDER BY Generated_Date DESC, Report_ID DESC`, [res.locals.user.company_id]);
  res.json({ reports: rows.map(r => ({ ...r, hasRemark: !!r.hasRemark })), isOwner: res.locals.user.kind === 'BO' });
});

// the saved remark of a report, with who wrote it and when (from the audit trail)
async function remarkOf(row: any) {
  if (!row.Remarks) return null;
  const [[log]] = await db.query<any[]>(
    `SELECT a.Log_Time AS at, ${whoSql('a')} AS who FROM Audit_Log a
     WHERE a.Table_Name = 'Report' AND a.Record_ID = ? AND a.New_Value LIKE '%"Remarks"%' ORDER BY a.Log_ID DESC LIMIT 1`, [row.Report_ID]);
  return { text: row.Remarks, who: log?.who ?? 'Business owner', role: 'Business owner', at: log?.at ?? row.Generated_Date };
}

// open a saved report: its figures (worked out for its period), letterhead, insight and remark
router.get('/:id', async (req, res) => {
  const user: Person = res.locals.user;
  const [[row]] = await db.query<any[]>('SELECT * FROM Report WHERE Report_ID = ? AND Business_Owner_ID = ?', [idOf(req.params.id, ID.report), user.company_id]);
  if (!row) return res.status(404).json({ error: 'That report no longer exists.' });
  const data = await reportData(row.Report_Type, user.company_id, withPrevious(row.Start_Date, row.End_Date));
  const [[company]] = await db.query<any[]>(
    'SELECT Company_Name AS name, Company_Address AS address, Company_Contact_No AS phone, Email AS email FROM Business_Owner WHERE Business_Owner_ID = ?', [user.company_id]);
  res.json({
    report: { id: row.Report_ID, type: row.Report_Type, period: row.Period_Type, from: row.Start_Date, to: row.End_Date, generated: row.Generated_Date },
    data, company, insight: row.Trend_Insight ?? '', remark: await remarkOf(row), isOwner: user.kind === 'BO',
  });
});

// the business owner makes a date range report: a type, a start date and an end date
router.post('/', only('BO'), async (req, res) => {
  const user: Person = res.locals.user;
  const type = String(req.body.type ?? ''), from = String(req.body.from ?? '').trim(), to = String(req.body.to ?? '').trim();
  const errors: Record<string, string> = {};
  if (!oneOf(REPORT_TYPE, type)) errors.gType = 'Choose a report type';
  if (!from) errors.gFrom = 'Choose a start date';
  else if (!isRealDate(from)) errors.gFrom = 'Enter a real date';
  if (!to) errors.gTo = 'Choose an end date';
  else if (!isRealDate(to)) errors.gTo = 'Enter a real date';
  if (!errors.gFrom && !errors.gTo) {
    const e = rangeError(from, to, todayIso());
    if (e) errors.gTo = e;
  }
  if (Object.keys(errors).length) return res.status(400).json({ errors });
  const data = await reportData(type, user.company_id, withPrevious(from, to));
  if (!data.hasData) return res.status(400).json({ errors: { gAll: 'No data for the selected period' } });
  const id = await saveReport(user, type as ReportType, 'Date Range', from, to, await writeInsight(type, data, from, to));
  res.json({ ok: true, id, message: 'Report generated and saved' });
});

// the business owner saves a remark on a report (Report.Remarks, up to 500 characters)
router.put('/:id/remark', only('BO'), async (req, res) => {
  const user: Person = res.locals.user;
  const text = typeof req.body.remark === 'string' ? cleanText(req.body.remark) : '';   // trimmed, one space between words
  const error = columnErrors(Report, { Remarks: text }).Remarks;
  if (error) return res.status(400).json({ error });
  const [[row]] = await db.query<any[]>('SELECT * FROM Report WHERE Report_ID = ? AND Business_Owner_ID = ?', [idOf(req.params.id, ID.report), user.company_id]);
  if (!row) return res.status(404).json({ error: 'That report no longer exists. Open it again.' });
  await transaction(async conn => {
    await conn.query('UPDATE Report SET Remarks = ? WHERE Report_ID = ?', [text, row.Report_ID]);
    await logAudit(conn, user, 'Update', 'Report', row.Report_ID, { Remarks: row.Remarks }, { Remarks: text });
  });
  res.json({ ok: true, message: 'Remark saved · it now appears on the report' });
});

export default router;
