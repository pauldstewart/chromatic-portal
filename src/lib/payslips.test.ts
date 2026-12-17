import { describe, expect, it } from "vitest";
import { matchFile, taxYearOfMonth, showTaxYear, type MatchPerson } from "./payslips";

const people: MatchPerson[] = [
  { id: "p", first_name: "Paul", last_name: "Stewart", employee_number: "001" },
  { id: "c", first_name: "Chris", last_name: "Smith", employee_number: "3" },
  { id: "m", first_name: "Mick", last_name: "Jones", employee_number: null },
];

describe("matchFile", () => {
  it("matches the employee number, ignoring leading zeros and prefixes", () => {
    expect(matchFile("EMP001_Jan2027.pdf", people).person?.id).toBe("p");
    expect(matchFile("EMP003_Jan2027.pdf", people).person?.id).toBe("c");
  });
  it("holds back an unknown number", () => {
    const m = matchFile("EMP007_Jan2027.pdf", people);
    expect(m.person).toBeNull();
    expect(m.by).toBe("No one has employee no. 007");
  });
  it("falls back to the full name", () => {
    expect(matchFile("Payslip - Mick Jones - January.pdf", people).person?.id).toBe("m");
  });
  it("needs both names", () => {
    expect(matchFile("Payslip Mick.pdf", people).person).toBeNull();
  });
  it("doesn't take the year as an employee number", () => {
    expect(matchFile("Payslip_2027.pdf", [{ id: "x", first_name: "A", last_name: "B", employee_number: "27" }]).person).toBeNull();
  });
});

describe("tax years", () => {
  it("April starts a new tax year", () => {
    expect(taxYearOfMonth("2026-04-01")).toBe("2026-27");
    expect(taxYearOfMonth("2027-03-01")).toBe("2026-27");
    expect(taxYearOfMonth("2027-01-01")).toBe("2026-27");
    expect(showTaxYear("2099-00")).toBe("2099/00");
  });
});
