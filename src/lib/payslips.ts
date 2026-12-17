// Payslips and P60s: tax years and matching uploaded files to people.

/** UK tax year a monthly payslip belongs to: April 2026 to March 2027 is "2026-27". */
export function taxYearOfMonth(payMonth: string): string {
  const y = Number(payMonth.slice(0, 4));
  const m = Number(payMonth.slice(5, 7));
  const start = m >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

/** "2026-27" shown as "2026/27" */
export const showTaxYear = (t: string) => t.replace("-", "/");

const monthFmt = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
const monthOnlyFmt = new Intl.DateTimeFormat("en-GB", { month: "long", timeZone: "UTC" });
export const showMonth = (payMonth: string) => monthFmt.format(new Date(`${payMonth.slice(0, 7)}-01T00:00:00Z`));
export const showMonthName = (payMonth: string) => monthOnlyFmt.format(new Date(`${payMonth.slice(0, 7)}-01T00:00:00Z`));

export type MatchPerson = { id: string; first_name: string; last_name: string; employee_number: string | null };
export type Match = { person: MatchPerson; by: string } | { person: null; by: string };

const normNo = (s: string) => (/^\d+$/.test(s) ? String(Number(s)) : s.toLowerCase());

/**
 * Finds who a payroll file is for. First by employee number: a number in the
 * file name equal to someone's employee number (leading zeros ignored, so
 * EMP007 matches 7 or 007). Failing that, by name: both their first and last
 * name in the file name. If more than one person fits, or no one does, the
 * file needs a person picked by hand.
 */
export function matchFile(fileName: string, people: MatchPerson[]): Match {
  const base = fileName.replace(/\.[^.]+$/, "");
  const tokens = new Set((base.match(/[A-Za-z]*\d+/g) ?? []).flatMap((t) => [t.toLowerCase(), normNo(t.replace(/^[A-Za-z]+/, ""))]));
  const byNo = people.filter((p) => p.employee_number && tokens.has(normNo(p.employee_number.trim())));
  if (byNo.length === 1) return { person: byNo[0], by: `Employee no. ${byNo[0].employee_number}` };
  if (byNo.length > 1) return { person: null, by: "More than one person has that number" };

  const words = base.toLowerCase().split(/[^a-z']+/).filter(Boolean);
  const has = (n: string) => !!n && n.toLowerCase().split(/\s+/).every((w) => words.includes(w));
  const byName = people.filter((p) => has(p.first_name) && has(p.last_name));
  if (byName.length === 1) return { person: byName[0], by: "Name in the file name" };

  const nums = [...(base.match(/\d+/g) ?? [])];
  return { person: null, by: nums.length ? `No one has employee no. ${nums[0]}` : "No employee number in the file name" };
}
