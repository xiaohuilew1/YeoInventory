// The forecast behind the quantity of a suggested purchase order line, used by both the browser and the API. Pure
// functions (no database): server/forecast.ts reads each ingredient's usage and picks the method, the standard rule
// (twice the minimum, less the stock), the weekday average or ARIMA.
import { addDays } from './reports';
import { MAX_QTY } from './codes';
import { round3 } from './ingredients';
import { suggestedQty } from './suppliers';

export type Method = 'arima' | 'weekday' | 'rule';
// the small grey label shown next to the working
export const METHOD_LABEL: Record<Method, string> = { arima: 'ARIMA forecast', weekday: 'Weekday average', rule: 'Standard rule' };

export const WEEKS = 8;          // the weekday average looks at the last 8 weeks
export const COVER_DAYS = 7;     // an order covers the supplier's lead time and 7 days more
export const SAFETY_Z = 1.28;    // the safety buffer: 1.28 standard deviations of the forecast (enough about 9 times in 10)

// a usage forecast, one value per day from today on: the usage expected and its variance (no days for the standard rule)
export type Forecast = { method: Method; mean: number[]; variance: number[] };
// how a suggested quantity was worked out, as the Suppliers page shows it: the method, the days covered, the usage
// expected over them, the safety stock and the quantity (byRule: the forecast came to less than the standard rule,
// so the standard rule's amount is ordered)
export type Suggestion = { method: Method; days: number; need: number; safety: number; qty: number; byRule: boolean };

// stock movements summed per day and type: Deduction is what orders took out, Return what a voided or edited order
// gave back
export type DayMovement = { day: string; type: string; qty: number };

// usage per day from `from` to `to` (YYYY-MM-DD, both included), oldest first: Deduction less Return, and 0 on a day
// with none. Wastage and count corrections (Removal) and deliveries (Restock) are not usage.
export function dailySeries(moves: DayMovement[], from: string, to: string) {
  const used = new Map<string, number>();
  for (const m of moves) {
    const sign = m.type === 'Deduction' ? 1 : m.type === 'Return' ? -1 : 0;
    if (sign) used.set(m.day, (used.get(m.day) ?? 0) + sign * Number(m.qty));
  }
  const series: number[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) series.push(Math.max(0, round3(used.get(d) ?? 0)));
  return series;
}

// the average usage on each weekday and its variance, over the last 8 weeks of a usage series; each weekday needs at
// least 2 days, so null under 14 days. Slot k holds the days at positions k, k + 7, k + 14 … of the series, so the
// day i places after the series' first day falls in slot i % 7.
export function weekdayAverage(series: number[]) {
  const slots: number[][] = [[], [], [], [], [], [], []];
  for (let i = Math.max(0, series.length - WEEKS * 7); i < series.length; i++) slots[i % 7].push(series[i]);
  if (slots.some(s => s.length < 2)) return null;
  const mean = slots.map(s => s.reduce((sum, v) => sum + v, 0) / s.length);
  const variance = slots.map((s, k) => s.reduce((sum, v) => sum + (v - mean[k]) ** 2, 0) / (s.length - 1));
  return { mean, variance };
}

// the weekday averages laid over the `days` days that follow the series
export function weekdayForecast(series: number[], days: number): Forecast | null {
  const w = weekdayAverage(series);
  if (!w) return null;
  const slot = (h: number) => (series.length + h) % 7;
  return {
    method: 'weekday',
    mean: Array.from({ length: days }, (_, h) => w.mean[slot(h)]),
    variance: Array.from({ length: days }, (_, h) => w.variance[slot(h)]),
  };
}

// the safety buffer for the variance of a forecast
export const safetyStock = (variance: number) => SAFETY_Z * Math.sqrt(Math.max(0, variance));

// the quantity to order: the usage expected (need) plus the safety buffer, less the stock, rounded up to 3 decimals;
// never less than the standard rule (suggestedQty), never more than 9,999,999.999
export function suggestQty(f: { need: number; variance: number; stock: number; min: number }) {
  const qty = Math.ceil((f.need + safetyStock(f.variance) - f.stock) * 1000 - 1e-6) / 1000;
  return Math.min(MAX_QTY, Math.max(suggestedQty(f.stock, f.min), qty));
}

// the suggestion for an ingredient: its forecast over the supplier's lead time + 7 days, or the standard rule when
// it has no forecast (under 14 days of usage)
export function suggest(f: Forecast | null, stock: number, min: number, leadDays: number): Suggestion {
  const rule = Math.min(MAX_QTY, suggestedQty(stock, min));
  if (!f || f.method === 'rule') return { method: 'rule', days: 0, need: 0, safety: 0, qty: rule, byRule: true };
  const days = leadDays + COVER_DAYS;
  const total = (a: number[]) => a.slice(0, days).reduce((sum, v) => sum + Math.max(0, v), 0);
  const need = total(f.mean), variance = total(f.variance), safety = safetyStock(variance);
  return {
    method: f.method, days, need: round3(need), safety: round3(safety),
    qty: suggestQty({ need, variance, stock, min }), byRule: need + safety - stock < rule,
  };
}
