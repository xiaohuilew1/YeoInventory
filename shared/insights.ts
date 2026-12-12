// The AI insight on each report: 2 to 3 advisory sentences worked out from the report's numbers.
// The server writes it into Report.Trend_Insight when it generates a report; the page shows that saved text.
import { MARGIN_TARGET, WASTE_TARGET } from './reports';

export type Slice = { n: string; v: number; c?: string; l?: string };
export type Totals = { sales: number; cost: number; items: number; orders: number };
export type Dish = { n: string; category: string; sold: number; prev: number; revenue: number; cost: number };
export type BizData = { current: Totals; previous: Totals; dishes: Dish[]; trend: { unit: string; labels: string[]; vals: number[] }; categories: Slice[] };
// adjusted: what stock counts corrected (+ found, − missing), so opening + received − used − wasted + adjusted = closing
export type Move = { name: string; unit: string; opening: number; received: number; used: number; wasted: number; adjusted: number; closing: number };
export type InvData = {
  closingValue: number; usedValue: number; wastedValue: number; stockOuts: string[]; expiringSoon: number; expiringValue: number; pastExpiry: number;
  movement: Move[]; usage: Slice[]; categories: Slice[]; reasons: Slice[];
};
export type WasteEvent = { at: string; name: string; unit: string; qty: number; reason: string; who: string; value: number };
// the wasted quantity of one ingredient: in total, split by reason (quantities), and how many events per reason (counts)
export type Repeat = { n: string; unit: string; qty: number; value: number; events: number; reasons: Slice[]; counts: Slice[] };
export type ExcData = {
  events: WasteEvent[]; total: number; usedValue: number; byTime: Slice[]; byTimeUnit: string; reasons: Slice[]; ingredients: Slice[];
  quantities: Repeat[]; repeat: Repeat[];
};

// small helpers (the same as the report paper's)
export const esc = (s: unknown) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const fmtRM = (v: number) => v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const rm = (v: number) => 'RM ' + fmtRM(v);
export const pct = (part: number, whole: number) => (whole ? (part / whole * 100) : 0);
const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;

// 2 to 3 advisory sentences from the numbers: margin vs target, best seller, biggest drop
export function bizInsight(d: BizData, margin: number) {
  if (!d.current.orders) return 'No completed orders were recorded in this period, so there are no sales to analyse yet. Mark orders as Completed in Orders and they will appear here.';
  const sold = d.dishes.filter(x => x.sold > 0);
  const best = d.dishes.slice().sort((a, b) => b.sold - a.sold)[0];
  const weakest = sold.slice().sort((a, b) => pct(a.revenue - a.cost, a.revenue) - pct(b.revenue - b.cost, b.revenue))[0];
  const drops = d.dishes.filter(x => x.prev > 0 && x.sold < x.prev).sort((a, b) => (a.sold - a.prev) / a.prev - (b.sold - b.prev) / b.prev);
  const s: string[] = [];
  s.push(margin >= MARGIN_TARGET
    ? `Gross margin of <b>${margin.toFixed(1)}%</b> is above the ${MARGIN_TARGET}% target.`
    : `Gross margin of <b>${margin.toFixed(1)}%</b> is below the ${MARGIN_TARGET}% target · <b>${esc(weakest.n)}</b> has the thinnest margin at ${pct(weakest.revenue - weakest.cost, weakest.revenue).toFixed(1)}%, so review its price or recipe cost.`);
  s.push(`<b>${esc(best.n)}</b> was the best seller with ${best.sold} sold (${rm(best.revenue)}).`);
  if (drops.length) s.push(`<b>${esc(drops[0].n)}</b> fell the most (−${((drops[0].prev - drops[0].sold) / drops[0].prev * 100).toFixed(1)}%) versus the previous period · consider a bundle or a price review.`);
  else if (d.dishes.some(x => x.sold === 0)) s.push(`<b>${esc(d.dishes.find(x => x.sold === 0)!.n)}</b> did not sell at all this period.`);
  return s.join(' ');
}

// 2 to 3 advisory sentences: wastage rate vs target, heaviest ingredient, stock-outs or expiring batches
export function invInsight(d: InvData, rate: number) {
  const s: string[] = [];
  if (d.usedValue) s.push(`Wastage was <b>${rate.toFixed(1)}%</b> of usage value, ${rate <= WASTE_TARGET ? 'within' : 'above'} the ${WASTE_TARGET.toFixed(1)}% target${d.reasons[0] ? `, mostly <b>${esc(d.reasons[0].n.toLowerCase())}</b>` : ''}.`);
  else if (d.wastedValue) s.push(`${rm(d.wastedValue)} of stock was wasted while no orders used any, so the wastage rate can’t be measured yet.`);
  else s.push('No stock was used by orders or wasted in this period.');
  if (d.usage[0]?.v) s.push(`<b>${esc(d.usage[0].n)}</b> was your heaviest ingredient at ${rm(d.usage[0].v)} · protect its safety stock.`);
  if (d.stockOuts.length) s.push(`${plural(d.stockOuts.length, 'ingredient')} ended the period out of stock (<b>${esc(d.stockOuts.slice(0, 3).join(', '))}</b>) · reorder before the next service.`);
  else if (d.expiringSoon) s.push(`${plural(d.expiringSoon, 'batch', 'batches')} expire within 7 days (${rm(d.expiringValue)} at risk) · use them first.`);
  return s.join(' ');
}

// 2 to 3 advisory sentences: top reason, worst ingredient, rate vs threshold
export function excInsight(d: ExcData, rate: number) {
  if (!d.events.length) return 'No wastage was recorded in this period. Keep recording every loss with a reason so this report stays accurate.';
  const s: string[] = [];
  s.push(`Wastage is led by <b>${esc(d.reasons[0].n.toLowerCase())}</b>, ${pct(d.reasons[0].v, d.total).toFixed(0)}% of the ${rm(d.total)} lost.`);
  const worst = d.ingredients[0], count = d.events.filter(e => e.name === worst.n).length;
  s.push(`<b>${esc(worst.n)}</b> lost the most at ${rm(worst.v)} over ${plural(count, 'event')}${count >= 2 ? ' · check its order size and storage' : ''}.`);
  if (d.usedValue) s.push(`The wastage rate of <b>${rate.toFixed(1)}%</b> is ${rate <= WASTE_TARGET ? 'within' : 'above'} the ${WASTE_TARGET.toFixed(1)}% policy threshold.`);
  return s.join(' ');
}

// the insight for a report type (Business Performance, Inventory Health, Wastage Exceptions)
export function insightFor(type: string, d: any) {
  if (type === 'Business Performance') return bizInsight(d, pct(d.current.sales - d.current.cost, d.current.sales));
  if (type === 'Inventory Health') return invInsight(d, pct(d.wastedValue, d.usedValue));
  return excInsight(d, pct(d.total, d.usedValue));
}
