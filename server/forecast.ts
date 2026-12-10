// Each ingredient's usage forecast, for the quantity of the purchase order lines the system suggests (server/drafts.ts
// and the Suppliers page). The method depends on how many days of usage history the ingredient has (FORECAST below):
//   · under 14 days: the standard rule (twice the minimum, less the stock)
//   · 14 to 119 days: the weekday average, with a safety buffer
//   · 120 days or more: a seasonal ARIMA with a weekly cycle, unless more than 60% of the last 120 days had no usage,
//     ARIMA fails or forecasts a negative or not-a-number value, or it isn't at least 5% better than the weekday
//     average on the last 28 days (held back while both are worked out); then the weekday average
// Usage is what orders took out less what voided or edited orders gave back, per Malaysia date (an ingredient belongs to
// one company). Forecasts are worked out in the nightly job, one ingredient at a time, and kept for 24 hours. A request
// never waits for ARIMA: without a kept forecast it gets the weekday average at once, and ARIMA runs in the background.
import ARIMA from 'arima';
import { db } from './db';
import { dailySeries, weekdayForecast, COVER_DAYS, type Forecast, type DayMovement } from '../shared/forecast';
import { todayIso, addDays } from '../shared/reports';
import { LEAD_MAX } from '../shared/codes';

// the rules for choosing the method, in one place
export const FORECAST = {
  minDays: 14,        // under 14 days of usage history: the standard rule
  arimaDays: 120,     // 120 days or more: seasonal ARIMA is tried (14 to 119 days: the weekday average)
  maxZeros: 0.6,      // not when more than 60% of the last 120 days had no usage
  minGain: 0.05,      // and ARIMA is kept only when it beats the weekday average by at least 5% on the hold-out
  holdout: 28,        // the last 28 days, held back to test the two against each other (mean absolute error)
  history: 730,       // the days of usage read
  horizon: LEAD_MAX + COVER_DAYS,   // the days forecast: the longest lead time and the 7 days of cover
  keepFor: 24 * 60 * 60 * 1000,     // a forecast is kept for 24 hours
};

// the seasonal ARIMA: the "airline" model (0,1,1)(0,1,1) with a weekly cycle. It has moving average terms only, so its
// forecast follows the recent level, trend and weekly pattern and can't run away (an autoregressive term on a series
// with a trend made forecasts grow without limit)
const SARIMA = { p: 0, d: 1, q: 1, P: 0, D: 1, Q: 1, s: 7, verbose: false };
const RULE: Forecast = { method: 'rule', mean: [], variance: [] };

// an ingredient's usage per day, from its first day of usage within the last 730 days up to yesterday (today isn't
// over yet); empty when it has none
async function usageOf(ingredientId: string) {
  const today = todayIso();
  const [rows] = await db.query<any[]>(
    `SELECT DATE(m.Movement_Date) AS day, m.Movement_Type AS type, SUM(m.Quantity) AS qty
     FROM Stock_Movement m JOIN Batch b ON b.Batch_ID = m.Batch_ID
     WHERE b.Ingredient_ID = ? AND m.Movement_Type IN ('Deduction', 'Return') AND m.Movement_Date >= ? AND m.Movement_Date < ?
     GROUP BY day, type ORDER BY day`, [ingredientId, addDays(today, -FORECAST.history), today]);
  const moves = rows as DayMovement[];
  const first = moves.find(m => m.type === 'Deduction')?.day;
  return first ? dailySeries(moves, first, addDays(today, -1)) : [];
}

// a seasonal ARIMA forecast of the `days` days after the series, or null when it fails or forecasts a negative or
// not-a-number value (a hair below 0 from rounding counts as 0). Its errors are the variance of each day's forecast.
function arimaForecast(series: number[], days: number): Forecast | null {
  let model: InstanceType<typeof ARIMA> | undefined;
  try {
    model = new ARIMA(SARIMA);
    const [mean, variance] = model.train(series).predict(days);
    if (mean.length !== days || ![...mean, ...variance].every(v => Number.isFinite(v)) || mean.some(v => v < -0.001)) return null;
    return { method: 'arima', mean: mean.map(v => Math.max(0, v)), variance: variance.map(v => Math.max(0, v)) };
  } catch {
    return null;
  } finally {
    try { model?.destroy(); } catch { /* nothing to free */ }
  }
}

// ARIMA against the weekday average on the last 28 days, each worked out without them: ARIMA has to be at least 5%
// better (mean absolute error)
function arimaWins(series: number[]) {
  const train = series.slice(0, -FORECAST.holdout), test = series.slice(-FORECAST.holdout);
  const arima = arimaForecast(train, test.length), weekday = weekdayForecast(train, test.length);
  if (!arima || !weekday) return false;
  const error = (f: Forecast) => f.mean.reduce((sum, v, i) => sum + Math.abs(v - test[i]), 0) / test.length;
  const weekdayError = error(weekday);
  return weekdayError > 0 && error(arima) <= (1 - FORECAST.minGain) * weekdayError;
}

// choose the method for a usage series (see the top of this file) and forecast the next 97 days. With quick, ARIMA
// isn't run: the weekday average stands in for it, and `later` says ARIMA should still be tried
export function pickForecast(series: number[], quick = false): { f: Forecast; later: boolean } {
  const weekday = series.length >= FORECAST.minDays ? weekdayForecast(series, FORECAST.horizon) : null;
  if (!weekday) return { f: RULE, later: false };
  const recent = series.slice(-FORECAST.arimaDays);
  if (series.length < FORECAST.arimaDays || recent.filter(v => v === 0).length > FORECAST.maxZeros * recent.length) return { f: weekday, later: false };
  if (quick) return { f: weekday, later: true };
  return { f: (arimaWins(series) && arimaForecast(series, FORECAST.horizon)) || weekday, later: false };
}

// ---------- kept for 24 hours ----------

const kept = new Map<string, { at: number; f: Forecast }>();   // ingredient → its forecast, and when it was worked out
const waiting = new Set<string>();                               // ingredients waiting for ARIMA in the background
let queue: Promise<unknown> = Promise.resolve();

const keptOf = (id: string) => {
  const k = kept.get(id);
  return k && Date.now() - k.at < FORECAST.keepFor ? k.f : null;
};

// work an ingredient's forecast out in full (ARIMA included, when its history allows) and keep it
export async function refreshForecast(id: string) {
  const { f } = pickForecast(await usageOf(id));
  kept.set(id, { at: Date.now(), f });
  return f;
}

// ARIMA for an ingredient after the request that needed it has had its answer, one ingredient at a time
function inBackground(id: string) {
  if (waiting.has(id)) return;
  waiting.add(id);
  queue = queue
    .then(() => new Promise(resolve => setTimeout(resolve, 1000)))
    .then(() => refreshForecast(id))
    .catch((err: Error) => console.error(`Forecast for ${id} failed`, err.message))
    .finally(() => waiting.delete(id));
}

// the forecasts a request needs: the kept ones, and for the rest a quick one at once (the standard rule or the weekday
// average) that is kept too; where ARIMA may do better it is worked out in the background for next time
export async function forecastsOf(ids: string[]) {
  const out = new Map<string, Forecast>();
  for (const id of new Set(ids)) {
    let f = keptOf(id);
    if (!f) {
      const quick = pickForecast(await usageOf(id), true);
      f = quick.f;
      kept.set(id, { at: Date.now(), f });
      if (quick.later) inBackground(id);
    }
    out.set(id, f);
  }
  return out;
}

// the nightly job: every active ingredient's forecast worked out again in full, one ingredient at a time, letting other
// work run in between; one ingredient failing doesn't stop the others
export async function forecastAll() {
  for (const [id, k] of kept) if (Date.now() - k.at >= FORECAST.keepFor) kept.delete(id);
  const [rows] = await db.query<any[]>(
    `SELECT i.Ingredient_ID AS id FROM Ingredient i JOIN Business_Owner o ON o.Business_Owner_ID = i.Business_Owner_ID
     WHERE i.Status = 'Active' AND o.Status = 'Active' ORDER BY i.Ingredient_ID`);
  let failed = 0;
  for (const { id } of rows) {
    await new Promise(resolve => setImmediate(resolve));
    try {
      await refreshForecast(id);
    } catch (err) {
      failed++;
      console.error(`Forecast for ${id} failed`, (err as Error).message);
    }
  }
  return { done: rows.length - failed, failed };
}
