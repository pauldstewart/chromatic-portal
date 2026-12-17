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

const words = (s: string) => s.toLowerCase().replace(/['’]/g, "").split(/[^a-z]+/).filter(Boolean);

/**
 * Finds who a payroll file is for. Payroll's files carry names (Paul,
 * 17 Dec 2026), so the name comes first: both the first and last name in the
 * file name, in any order ("Stewart, Paul" or "Paul_Stewart"). An employee
 * number in the file name (leading zeros ignored, so EMP007 matches 7) is
 * used only when there's no name, or to tell apart two people with the same
 * name. If no one fits, or more than one does, the file is kept back for
 * payroll to pick the person.
 */
export function matchFile(fileName: string, people: MatchPerson[]): Match {
  const base = fileName.replace(/\.[^.]+$/, "");
  const inFile = new Set(words(base));
  const hasName = (n: string) => words(n).length > 0 && words(n).every((w) => inFile.has(w));
  const byName = people.filter((p) => hasName(p.first_name) && hasName(p.last_name));

  const tokens = new Set((base.match(/[A-Za-z]*\d+/g) ?? []).flatMap((t) => [t.toLowerCase(), normNo(t.replace(/^[A-Za-z]+/, ""))]));
  const byNo = people.filter((p) => p.employee_number && tokens.has(normNo(p.employee_number.trim())));

  // Numbers in a named file are usually dates, so they don't override the name.
  if (byName.length === 1) return { person: byName[0], by: "Name in the file name" };
  if (byName.length > 1) {
    const both = byName.filter((p) => byNo.some((n) => n.id === p.id));
    if (both.length === 1) return { person: both[0], by: `Name and employee no. ${both[0].employee_number}` };
    return { person: null, by: "More than one person has that name" };
  }
  if (byNo.length === 1) return { person: byNo[0], by: `Employee no. ${byNo[0].employee_number}` };
  if (byNo.length > 1) return { person: null, by: "More than one person has that number" };

  const nums = [...(base.match(/\d+/g) ?? [])];
  return { person: null, by: nums.length ? `No one has that name or employee no. ${nums[0]}` : "No one's full name is in the file name" };
}
