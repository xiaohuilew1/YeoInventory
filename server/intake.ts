// The sales feed. Orders are never typed into Yeo Inventory: a till (here, sql/sample_orders.sql or the "Send sample
// orders" button) inserts one row per order line into order_intake: order number, date and time, menu item,
// quantity and unit price. The system picks up the waiting rows every few seconds and checks each order:
//   · order number ORD and 6 digits, not already used by this company
//   · date and time not in the future
//   · 1 to 50 lines, each menu item once, of this company, Active and Available, quantity 1 to 999,
//     unit price equal to the item's selling price; total at most RM 999,999.99
//   · enough usable stock of every ingredient for the whole order
// An accepted order is saved as Processing with its items, and its ingredients are deducted (oldest expiry first,
// expired batches skipped), which also updates menu availability. A rejected order is kept in the feed with the reason.
import { db, transaction, logAudit, nextId, recordId, systemActor, ID, r2 } from './db';
import { Orders, columnErrors, now } from '../shared/schemas';
import { MAX_ORDER_ITEMS, MAX_ORDER_TOTAL } from '../shared/codes';
import { orderTotal } from '../shared/orders';
import { deductFor } from './sales';
import { notify } from './notify';

type FeedLine = { id: number; company_id: string; order_no: string; ordered_at: string; menu_item_id: string; quantity: number; unit_price: number };
class Rejected extends Error {}

// check one order of the feed and save it, or say why not (thrown as Rejected)
async function postOrder(companyId: string, orderNo: string, ids: number[]) {
  return transaction(async conn => {
    // lock the lines; another run may have taken them already
    const [lines] = await conn.query<any[]>(
      "SELECT * FROM order_intake WHERE id IN (?) AND status = 'Pending' ORDER BY id FOR UPDATE", [ids]) as unknown as [FeedLine[]];
    if (!lines.length) return null;
    const reject: (why: string) => never = why => { throw new Rejected(why); };

    if (!ID.orderNo.test(orderNo)) reject('Order number must be ORD and 6 digits');
    const [[dup]] = await conn.query<any[]>('SELECT 1 FROM Orders WHERE Business_Owner_ID = ? AND Order_No = ? LIMIT 1', [companyId, orderNo]);
    if (dup) reject(`Duplicate order number ${orderNo}`);
    const at = String(lines[0].ordered_at);
    if (lines.some(l => String(l.ordered_at) !== at)) reject('Every line of an order must have the same date and time');
    if (at > now()) reject('The order date and time is in the future');
    if (lines.length > MAX_ORDER_ITEMS) reject(`An order can have at most ${MAX_ORDER_ITEMS} items`);
    if (new Set(lines.map(l => l.menu_item_id)).size < lines.length) reject('A menu item is listed more than once');

    const [items] = await conn.query<any[]>(
      'SELECT Menu_Item_ID AS id, Item_Name AS name, Selling_Price AS price, Status AS status, Availability_Status AS availability FROM Menu_Item WHERE Business_Owner_ID = ? AND Menu_Item_ID IN (?) FOR UPDATE',
      [companyId, lines.map(l => l.menu_item_id)]);
    for (const l of lines) {
      const m = items.find(i => i.id === l.menu_item_id);
      if (!m) return reject(`Menu item ${l.menu_item_id} doesn’t exist`);
      if (m.status !== 'Active') reject(`${m.name} is archived`);
      if (m.availability !== 'Available') reject(`${m.name} is unavailable`);
      if (!Number.isInteger(Number(l.quantity)) || l.quantity < 1 || l.quantity > 999) reject(`${m.name}: quantity must be 1 to 999`);
      if (r2(Number(l.unit_price)) !== r2(Number(m.price))) reject(`${m.name}: unit price RM ${Number(l.unit_price).toFixed(2)} doesn’t match the menu price RM ${Number(m.price).toFixed(2)}`);
    }
    const total = orderTotal(lines.map(l => ({ qty: Number(l.quantity), price: Number(l.unit_price) })));
    if (total > MAX_ORDER_TOTAL) reject('The total is above RM 999,999.99');

    // save the order (Processing) and its items, as the system
    const system = systemActor(companyId);
    const row = {
      Order_ID: await nextId(conn, 'Orders', 'Order_ID', 'O', 7), Order_No: orderNo, Order_Date_Time: at,
      Total_Amount: total, Status: 'Processing', Reason: null, Business_Owner_ID: companyId,
    };
    const bad = columnErrors(Orders, { ...row, Reason: '' });
    if (Object.keys(bad).length) reject(Object.values(bad)[0]);
    await conn.query('INSERT INTO Orders SET ?', [row]);
    await logAudit(conn, system, 'Create', 'Orders', row.Order_ID, null, row);
    for (const l of lines) {
      const item = { Order_ID: row.Order_ID, Menu_Item_ID: l.menu_item_id, Quantity: Number(l.quantity), Unit_Price: r2(Number(l.unit_price)) };
      await conn.query('INSERT INTO Order_Item SET ?', [item]);
      await logAudit(conn, system, 'Create', 'Order_Item', recordId(row.Order_ID, l.menu_item_id), null, item);
    }
    // take the ingredients out; not enough of one rejects the whole order (and undoes the rows above)
    const short = await deductFor(conn, system, row.Order_ID, lines.map(l => ({ dishId: l.menu_item_id, qty: Number(l.quantity) })));
    if (short) reject(short);

    await conn.query("UPDATE order_intake SET status = 'Accepted', result = ?, processed_at = NOW() WHERE id IN (?)", [row.Order_ID, ids]);
    return row.Order_ID;
  });
}

// pick up every waiting line of the feed (one company, or all of them) and post or reject each order.
// Runs never overlap: each one waits for the one before it (the timer and the button share the queue).
type Summary = { accepted: { company: string; orderNo: string }[]; rejected: { company: string; orderNo: string; reason: string }[] };
let queue: Promise<unknown> = Promise.resolve();
let waiting = 0;
export function processFeed(companyId?: string): Promise<Summary> {
  waiting++;
  const run = queue.then(async () => {
    const summary: Summary = { accepted: [], rejected: [] };
    try {
      const [rows] = await db.query<any[]>(
        `SELECT id, company_id AS company, order_no AS orderNo FROM order_intake WHERE status = 'Pending' ${companyId ? 'AND company_id = ?' : ''}
         ORDER BY id LIMIT 2000`, companyId ? [companyId] : []);
      // the lines of one order: same company and order number
      const groups = new Map<string, { company: string; orderNo: string; ids: number[] }>();
      for (const r of rows) {
        const key = `${r.company}|${r.orderNo}`;
        if (!groups.has(key)) groups.set(key, { company: r.company, orderNo: r.orderNo, ids: [] });
        groups.get(key)!.ids.push(r.id);
      }
      const rejectedBy = new Map<string, string[]>();
      for (const g of groups.values()) {
        try {
          if (await postOrder(g.company, g.orderNo, g.ids)) summary.accepted.push({ company: g.company, orderNo: g.orderNo });
        } catch (err: any) {
          const reason = err instanceof Rejected ? err.message : 'The order couldn’t be saved · ' + (err?.message ?? 'unknown error');
          if (!(err instanceof Rejected)) console.error('Sales feed', g.orderNo, err);
          await db.query("UPDATE order_intake SET status = 'Rejected', result = ?, processed_at = NOW() WHERE id IN (?) AND status = 'Pending'",
            [reason.slice(0, 255), g.ids]);
          summary.rejected.push({ company: g.company, orderNo: g.orderNo, reason });
          rejectedBy.set(g.company, [...(rejectedBy.get(g.company) ?? []), `${g.orderNo}: ${reason}`]);
        }
      }
      // one alert per company for the orders the feed refused
      for (const [company, list] of rejectedBy) {
        await notify(db, { company, type: 'ord', severity: 'r', link: '/orders',
          title: `${list.length} ${list.length === 1 ? 'order was' : 'orders were'} rejected by the sales feed`, body: list.slice(0, 2).join(' · ') });
      }
    } finally {
      waiting--;
    }
    return summary;
  });
  queue = run.catch(() => undefined);
  return run;
}

// the feed is checked every 10 seconds (skipped while a run is still waiting its turn)
export function watchFeed() {
  setInterval(() => { if (!waiting) processFeed().catch(err => console.error('Sales feed failed', err.message)); }, 10_000);
}
