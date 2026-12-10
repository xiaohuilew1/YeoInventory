// The work the system does on its own every night at 12:00 AM, and once when the API starts:
//   · the daily alerts (batches about to expire, expired batches, unusual wastage)
//   · menu availability again, because batches that expired overnight no longer count as usable stock
//   · each active ingredient's usage forecast, which sizes the drafts below (server/forecast.ts)
//   · a draft purchase order for any low ingredient that isn't being ordered yet
//   · the weekly, monthly and yearly reports of the periods that have ended (server/reports.ts)
import { db, transaction, systemActor } from './db';
import { dailyChecks } from './notify';
import { refreshAvailability } from './availability';
import { draftForLow } from './drafts';
import { forecastAll } from './forecast';

// availability and drafts for every active company
export async function stockSweep() {
  const [companies] = await db.query<any[]>("SELECT Business_Owner_ID AS id FROM Business_Owner WHERE Status = 'Active'");
  for (const { id } of companies) {
    await transaction(conn => refreshAvailability(conn, systemActor(id), id));
    const [low] = await db.query<any[]>(
      "SELECT Ingredient_ID AS id FROM Ingredient WHERE Business_Owner_ID = ? AND Status = 'Active' AND Quantity <= Minimum_Stock_Level", [id]);
    for (const i of low) await transaction(conn => draftForLow(conn, i.id));
  }
}

// run the night's work in order; one part failing doesn't stop the others
export async function nightly(reports?: () => Promise<void>) {
  for (const [name, job] of [['Daily checks', dailyChecks], ['Forecasts', forecastAll], ['Stock sweep', stockSweep], ['Reports', reports]] as const) {
    if (job) await job().catch((err: Error) => console.error(`${name} failed`, err.message));
  }
}

// wait until just after the next midnight, run the night's work, then wait for the one after
export function scheduleNightly(reports?: () => Promise<void>) {
  const next = new Date();
  next.setHours(24, 0, 5, 0);
  setTimeout(() => { nightly(reports).finally(() => scheduleNightly(reports)); }, next.getTime() - Date.now());
}
