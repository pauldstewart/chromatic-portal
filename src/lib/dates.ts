// Dates are handled as YYYY-MM-DD strings in the UK calendar, never as
// times, so a day never shifts with the clock or the time zone.

export type ISODate = string;

export function todayISO(): ISODate {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date());
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export function toUTC(d: ISODate): Date {
  const [y, m, day] = d.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, day));
}

export function fromUTC(d: Date): ISODate {
  return d.toISOString().slice(0, 10);
}

export function addDays(d: ISODate, n: number): ISODate {
  const x = toUTC(d);
  x.setUTCDate(x.getUTCDate() + n);
  return fromUTC(x);
}

/** 1 = Monday … 7 = Sunday */
export function isoWeekday(d: ISODate): number {
  const w = toUTC(d).getUTCDay();
  return w === 0 ? 7 : w;
}

export function eachDay(start: ISODate, end: ISODate): ISODate[] {
  const out: ISODate[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) out.push(d);
  return out;
}

const fmt = (opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { ...opts, timeZone: "UTC" });
const longFmt = fmt({ weekday: "long", day: "numeric", month: "long", year: "numeric" });
const shortFmt = fmt({ weekday: "short", day: "numeric", month: "short" });
const dayMonthFmt = fmt({ day: "numeric", month: "long" });
const weekdayDayMonthFmt = fmt({ weekday: "short", day: "numeric", month: "long" });

/** Monday 11 January 2027 */
export const formatLong = (d: ISODate) => longFmt.format(toUTC(d));
/** Mon 11 Jan */
export const formatShort = (d: ISODate) => shortFmt.format(toUTC(d));
/** 31 March */
export const formatDayMonth = (d: ISODate) => dayMonthFmt.format(toUTC(d));

/** Wed 17 March */
export const formatWeekdayDayMonth = (d: ISODate) => weekdayDayMonthFmt.format(toUTC(d));

/** "Fri 15 Jan" or "Mon 1 – Tue 2 Feb" */
export function formatRange(start: ISODate, end: ISODate): string {
  if (start === end) return formatShort(start);
  return `${formatShort(start)} – ${formatShort(end)}`;
}

export type LeaveYearStart = { month: number; day: number };

export function leaveYearRange(year: number, s: LeaveYearStart): { start: ISODate; end: ISODate } {
  const start = `${year}-${String(s.month).padStart(2, "0")}-${String(s.day).padStart(2, "0")}`;
  const next = `${year + 1}-${String(s.month).padStart(2, "0")}-${String(s.day).padStart(2, "0")}`;
  return { start, end: addDays(next, -1) };
}

export function leaveYearOf(d: ISODate, s: LeaveYearStart): number {
  const y = Number(d.slice(0, 4));
  return d >= leaveYearRange(y, s).start ? y : y - 1;
}
