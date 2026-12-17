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
    expect(m.by).toBe("No one has that name or employee no. 007");
  });
  it("falls back to the full name", () => {
    expect(matchFile("Payslip - Mick Jones - January.pdf", people).person?.id).toBe("m");
  });
  it("needs both names", () => {
    expect(matchFile("Payslip Mick.pdf", people).person).toBeNull();
  });
  it("matches names in any order and with any separators", () => {
    expect(matchFile("STEWART, PAUL Dec 2026.pdf", people).person?.id).toBe("p");
    expect(matchFile("paul_stewart_12_2026.pdf", people).person?.id).toBe("p");
    expect(matchFile("Smith-Chris.pdf", people).person?.id).toBe("c");
  });
  it("a month number that is someone's employee number doesn't override the name", () => {
    // 3 is Chris's number; Mick has none.
    expect(matchFile("Mick Jones 03-2027.pdf", people).person?.id).toBe("m");
  });
  it("the name wins over a date that looks like someone's number", () => {
    // 3 is Chris's number; the file is Paul's March payslip.
    expect(matchFile("Paul Stewart 03-2027.pdf", people).person?.id).toBe("p");
  });
  it("tells apart two people with the same name by number", () => {
    const twins: MatchPerson[] = [
      { id: "a", first_name: "Sam", last_name: "Lee", employee_number: "10" },
      { id: "b", first_name: "Sam", last_name: "Lee", employee_number: "11" },
    ];
    expect(matchFile("Sam Lee.pdf", twins).person).toBeNull();
    expect(matchFile("Sam Lee 11.pdf", twins).person?.id).toBe("b");
  });
  it("handles hyphens and apostrophes in names", () => {
    const odd: MatchPerson[] = [{ id: "o", first_name: "Mary-Jane", last_name: "O'Neill", employee_number: null }];
    expect(matchFile("ONeill Mary Jane.pdf", odd).person?.id).toBe("o");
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
