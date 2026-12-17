// The leave counting rules, matching the database (private.request_days),
// so screens can show "uses X days" before anything is sent. The database
// counts again when a request is saved.
import { eachDay, isoWeekday, leaveYearRange, type ISODate, type LeaveYearStart } from "./dates";

export type StartPart = "full" | "morning" | "afternoon";
export type EndPart = "full" | "morning";

/** Only working days count (Monday to Friday); weekends and closure days are skipped. */
export function countLeaveDays(
  start: ISODate, end: ISODate, startPart: StartPart, endPart: EndPart, closed: Set<ISODate>,
): number {
  if (!start || !end || end < start) return 0;
  let total = 0;
  for (const d of eachDay(start, end)) {
    if (isoWeekday(d) > 5 || closed.has(d)) continue;
    if (start === end) total += startPart === "full" ? 1 : 0.5;
    else if (d === start && startPart === "afternoon") total += 0.5;
    else if (d === end && endPart === "morning") total += 0.5;
    else total += 1;
  }
  return total;
}

export function workingDaysBetween(start: ISODate, end: ISODate): number {
  if (end < start) return 0;
  return eachDay(start, end).filter((d) => isoWeekday(d) <= 5).length;
}

/** Statutory minimum: 5.6 weeks of the days worked a week, capped at 28 days. */
export function legalMinimum(daysPerWeek: number): number {
  return Math.min(28, Math.round(daysPerWeek * 5.6 * 10) / 10);
}

export function roundUpToHalf(n: number): number {
  return Math.ceil(n * 2 - 1e-9) / 2;
}

/**
 * Someone starting or leaving part-way through the leave year gets the
 * allowance in proportion to the working days they are employed, rounded
 * up to the nearest half day. Returns the full allowance for a whole year.
 */
export function partYearAllowance(
  fullAllowance: number, year: number, yearStart: LeaveYearStart,
  startDate: ISODate | null, endDate: ISODate | null,
): number {
  const range = leaveYearRange(year, yearStart);
  const from = startDate && startDate > range.start ? startDate : range.start;
  const to = endDate && endDate < range.end ? endDate : range.end;
  if (from === range.start && to === range.end) return fullAllowance;
  const total = workingDaysBetween(range.start, range.end);
  const employed = workingDaysBetween(from, to);
  if (total === 0 || employed <= 0) return 0;
  return roundUpToHalf((fullAllowance * employed) / total);
}

export function formatDays(n: number): string {
  const s = Number.isInteger(n) ? String(n) : n.toFixed(1);
  return s;
}

export function daysWord(n: number): string {
  return `${formatDays(n)} ${n === 1 ? "day" : "days"}`;
}
