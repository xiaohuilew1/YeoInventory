// Report periods and dates, used by both the browser and the API. Range messages are copied from design/reports.html.
import { isRealDate } from './schemas';

export const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const MONS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

// the three report types
// report names come from REPORT_TYPE in codes.ts (B / I / W)

// targets the reports compare against
export const MARGIN_TARGET = 60;   // gross margin, %
export const WASTE_TARGET = 3;     // wastage as % of usage value

// a Date as YYYY-MM-DD in local time, and back
export const isoOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const dateOf = (iso: string) => new Date(iso.slice(0, 10) + 'T00:00:00');
export const todayIso = () => isoOf(new Date());

// add days to a YYYY-MM-DD date; days from a to b; days in a range counting both ends
export function addDays(iso: string, n: number) {
  const d = dateOf(iso);
  d.setDate(d.getDate() + n);
  return isoOf(d);
}
export const daysBetween = (a: string, b: string) => Math.round((dateOf(b).getTime() - dateOf(a).getTime()) / 86400000);
export const daysIn = (from: string, to: string) => daysBetween(from, to) + 1;

// "2026-11-08" becomes "8 Nov 2026" (padded: "08 Nov 2026")
export function fmtD(iso: string, pad = false) {
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${pad ? d : Number(d)} ${MONS[Number(m) - 1]} ${y}`;
}

// "2 – 8 Nov 2026", "30 Nov – 6 Dec 2026", "29 Dec 2025 – 4 Jan 2026"
export function rangeLabel(from: string, to: string) {
  const [fy, fm, fd] = from.split('-').map(Number), [ty, tm, td] = to.split('-').map(Number);
  if (fy !== ty) return `${fd} ${MONS[fm - 1]} ${fy} – ${td} ${MONS[tm - 1]} ${ty}`;
  if (fm !== tm) return `${fd} ${MONS[fm - 1]} – ${td} ${MONS[tm - 1]} ${ty}`;
  return `${fd} – ${td} ${MONS[tm - 1]} ${ty}`;
}

// ---------- ISO weeks (weeks start on Monday; week 1 holds 4 January), as in the mock ----------

// the Monday of week 1 of a year
export function week1Monday(year: number) {
  const jan4 = new Date(year, 0, 4), dw = (jan4.getDay() + 6) % 7;
  return isoOf(new Date(year, 0, 4 - dw));
}

// 52 or 53 weeks in a year
export const weeksInYear = (year: number) => (Number(addDays(week1Monday(year), 52 * 7 + 3).slice(0, 4)) === year ? 53 : 52);

// the Monday of week w
export const weekMonday = (year: number, week: number) => addDays(week1Monday(year), (week - 1) * 7);

// which ISO week (and week-year) a date falls in
export function weekOf(iso: string) {
  const thursday = addDays(iso, 3 - ((dateOf(iso).getDay() + 6) % 7));
  const year = Number(thursday.slice(0, 4));
  return { year, week: Math.floor(daysBetween(week1Monday(year), thursday) / 7) + 1 };
}

// "Week 45 · 2 – 8 Nov" (the label in the week dropdown)
export function weekLabel(year: number, week: number) {
  const mo = weekMonday(year, week), su = addDays(mo, 6);
  const [, mm, md] = mo.split('-').map(Number), [, sm, sd] = su.split('-').map(Number);
  return `Week ${week} · ` + (mm === sm ? `${md} – ${sd} ${MONS[sm - 1]}` : `${md} ${MONS[mm - 1]} – ${sd} ${MONS[sm - 1]}`);
}

// "Date range": both dates, in order, at most one year, and (when today is given) not after today
export function rangeError(from: string, to: string, today?: string) {
  if (!isRealDate(from) || !isRealDate(to)) return 'Choose both a From and a To date';
  if (from > to) return 'The From date must be on or before the To date';
  if (today && to > today) return 'The To date can’t be after today';
  if (daysIn(from, to) > 366) return 'Keep the range within one year · pick Yearly for longer views';
  return '';
}
