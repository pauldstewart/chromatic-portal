// Shared reads for the leave pages. Every read goes through row-level
// security or a checked database function, so each person only gets what
// they are allowed to see.
import { useCallback, useEffect, useState } from "react";
import { supabase } from "./supabase";
import { addDays, isoWeekday, type ISODate } from "./dates";

export type Person = {
  id: string; first_name: string; last_name: string;
  start_date: string | null; end_date: string | null;
};

export type CalendarEntry = {
  employee_id: string; day: ISODate;
  kind: "holiday" | "unpaid" | "sick";
  part: "full" | "morning" | "afternoon" | "half";
  status: "approved" | "waiting" | "recorded";
};

export type Balance = {
  allowance: number; carried_over: number; carry_over_use_by: string; carried_lapsed: number;
  closure_days: number; taken: number; booked: number; waiting: number; unpaid: number; days_left: number;
};

export type TeamBalance = {
  employee_id: string; first_name: string; last_name: string; allowance: number; carried_over: number;
  taken: number; booked: number; waiting: number; unpaid: number; days_left: number;
};

export type LeaveRequest = {
  id: string; employee_id: string; leave_type: "holiday" | "unpaid";
  start_date: ISODate; end_date: ISODate; start_part: "full" | "morning" | "afternoon"; end_part: "full" | "morning";
  days: number; status: "waiting" | "approved" | "declined" | "cancelled"; note: string | null;
  decided_by: string | null; decided_at: string | null; decline_reason: string | null; created_at: string;
};

export type CoverDay = { day: ISODate; in_count: number; minimum: number; busy_label: string | null };

export const REQUEST_FIELDS =
  "id, employee_id, leave_type, start_date, end_date, start_part, end_part, days, status, note, decided_by, decided_at, decline_reason, created_at";

const num = (v: unknown) => Number(v ?? 0);

export function toBalance(row: Record<string, unknown> | undefined | null): Balance | null {
  if (!row) return null;
  return {
    allowance: num(row.allowance), carried_over: num(row.carried_over), carry_over_use_by: String(row.carry_over_use_by ?? ""),
    carried_lapsed: num(row.carried_lapsed), closure_days: num(row.closure_days), taken: num(row.taken),
    booked: num(row.booked), waiting: num(row.waiting), unpaid: num(row.unpaid), days_left: num(row.days_left),
  };
}

export function toRequest(row: Record<string, unknown>): LeaveRequest {
  return { ...(row as unknown as LeaveRequest), days: num(row.days) };
}

export async function fetchBalance(employee: string, year: number): Promise<Balance | null> {
  const { data } = await supabase.rpc("leave_balance", { p_employee: employee, p_year: year });
  return toBalance(Array.isArray(data) ? data[0] : null);
}

export async function fetchTeamBalances(year: number): Promise<TeamBalance[]> {
  const { data } = await supabase.rpc("team_balances", { p_year: year });
  return ((data as Record<string, unknown>[]) ?? []).map((r) => ({
    employee_id: String(r.employee_id), first_name: String(r.first_name), last_name: String(r.last_name),
    allowance: num(r.allowance), carried_over: num(r.carried_over), taken: num(r.taken), booked: num(r.booked),
    waiting: num(r.waiting), unpaid: num(r.unpaid), days_left: num(r.days_left),
  }));
}

export async function fetchCalendar(from: ISODate, to: ISODate): Promise<CalendarEntry[]> {
  const { data } = await supabase.rpc("team_calendar", { p_from: from, p_to: to });
  return (data as CalendarEntry[]) ?? [];
}

export function toCover(rows: unknown): CoverDay[] {
  return ((rows as Record<string, unknown>[]) ?? []).map((r) => ({
    day: String(r.day), in_count: num(r.in_count), minimum: num(r.minimum), busy_label: (r.busy_label as string | null) ?? null,
  }));
}

/** Active people, for names on the leave pages. */
export function usePeople() {
  const [people, setPeople] = useState<Person[]>([]);
  const [loaded, setLoaded] = useState(false);
  const reload = useCallback(async () => {
    const { data } = await supabase.from("employees").select("id, first_name, last_name, start_date, end_date")
      .is("archived_at", null).order("first_name").order("last_name");
    setPeople((data as Person[]) ?? []);
    setLoaded(true);
  }, []);
  useEffect(() => void reload(), [reload]);
  return { people, loaded, reload };
}

/** First names, with a surname initial where two people share a first name. */
export function shortNames(people: { id: string; first_name: string; last_name: string }[]): Map<string, string> {
  const counts = new Map<string, number>();
  for (const p of people) counts.set(p.first_name, (counts.get(p.first_name) ?? 0) + 1);
  return new Map(people.map((p) => [p.id, (counts.get(p.first_name) ?? 0) > 1 ? `${p.first_name} ${p.last_name.slice(0, 1)}` : p.first_name]));
}

export function employedOn(p: Pick<Person, "start_date" | "end_date">, day: ISODate): boolean {
  return (!p.start_date || p.start_date <= day) && (!p.end_date || p.end_date >= day);
}

export function isWorkingDay(day: ISODate, closed: Set<ISODate>): boolean {
  return isoWeekday(day) <= 5 && !closed.has(day);
}

/** How much of a day an entry takes someone away for. */
export function entryAmount(e: Pick<CalendarEntry, "part">): number {
  return e.part === "full" ? 1 : 0.5;
}

/** People in on a working day: everyone employed, less anyone off (at most one day each). */
export function inCount(day: ISODate, people: Person[], entries: CalendarEntry[]): number {
  const off = new Map<string, number>();
  for (const e of entries) if (e.day === day) off.set(e.employee_id, Math.min(1, (off.get(e.employee_id) ?? 0) + entryAmount(e)));
  let n = 0;
  for (const p of people) if (employedOn(p, day)) n += 1 - (off.get(p.id) ?? 0);
  return n;
}

export function monthRange(month: string): { from: ISODate; to: ISODate } {
  const from = `${month}-01`;
  const [y, m] = month.split("-").map(Number);
  const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
  return { from, to: addDays(next, -1) };
}

export function shiftMonth(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number);
  const total = y * 12 + (m - 1) + n;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}`;
}

const monthFmt = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
export function formatMonth(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return monthFmt.format(new Date(Date.UTC(y, m - 1, 1)));
}

export function partLabel(part: string): string {
  return part === "morning" ? "morning" : part === "afternoon" ? "afternoon" : part === "half" ? "half day" : "";
}

/** "5 days", "Half day (morning)", "1 day unpaid" */
export function describeRequest(r: Pick<LeaveRequest, "start_date" | "end_date" | "start_part" | "days" | "leave_type">): string {
  const unpaid = r.leave_type === "unpaid" ? " unpaid" : "";
  if (r.start_date === r.end_date && r.start_part !== "full") return `Half day (${r.start_part})${unpaid}`;
  const d = Number(r.days);
  return `${Number.isInteger(d) ? d : d.toFixed(1)} ${d === 1 ? "day" : "days"}${unpaid}`;
}

export const STATUS_LABEL: Record<string, string> = {
  waiting: "Waiting", approved: "Approved", declined: "Declined", cancelled: "Cancelled",
};

export function csvCell(v: string | number): string {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function download(name: string, type: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
