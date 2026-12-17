// Date sums for the team calendar's continuous strip of days. Days are
// counted as whole numbers since 1970-01-01 (UTC), so a column never
// shifts with the clock change.
import { addDays, type ISODate } from "./dates";

export type DayRange = { from: ISODate; to: ISODate };

export function dayNumber(d: ISODate): number {
  return Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10))) / 864e5;
}

export function fromDayNumber(n: number): ISODate {
  return new Date(n * 864e5).toISOString().slice(0, 10);
}

/** First and last day of the month `n` months after the month of `d`. */
function monthOf(d: ISODate, n: number): DayRange {
  const total = Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7)) - 1 + n;
  const y = Math.floor(total / 12), m = total % 12;
  return { from: fromDayNumber(Date.UTC(y, m, 1) / 864e5), to: fromDayNumber(Date.UTC(y, m + 1, 0) / 864e5) };
}

/** What to load first: two months back and four ahead of the anchor's month. */
export function initialRange(anchor: ISODate): DayRange {
  return { from: monthOf(anchor, -2).from, to: monthOf(anchor, 4).to };
}

/** The two months before a range that starts on `from`. */
export function chunkBefore(from: ISODate): DayRange {
  return { from: monthOf(from, -2).from, to: addDays(from, -1) };
}

/** The two months after a range that ends on `to`. */
export function chunkAfter(to: ISODate): DayRange {
  return { from: addDays(to, 1), to: monthOf(to, 2).to };
}

/**
 * The month ("YYYY-MM") that fills most of the visible days. `i0` and `i1`
 * are the left and right edges of the visible area, in day columns counted
 * from `from` (fractions allowed). A tie goes to the earlier month.
 */
export function mainMonth(from: ISODate, i0: number, i1: number): string | null {
  const start = dayNumber(from);
  const share = new Map<string, number>();
  let best: string | null = null;
  for (let i = Math.floor(i0); i < Math.ceil(i1); i++) {
    const part = Math.min(i + 1, i1) - Math.max(i, i0);
    if (part <= 0) continue;
    const m = fromDayNumber(start + i).slice(0, 7);
    const v = (share.get(m) ?? 0) + part;
    share.set(m, v);
    if (best === null || v > (share.get(best) ?? 0)) best = m;
  }
  return best;
}

export const SHORT_MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
