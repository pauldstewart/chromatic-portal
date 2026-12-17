import { describe, expect, it } from "vitest";
import { countLeaveDays, legalMinimum, partYearAllowance } from "./leave";
import { leaveYearOf, leaveYearRange } from "./dates";

const closed = new Set(["2030-01-01"]);
const jan = { month: 1, day: 1 };

describe("countLeaveDays", () => {
  it("counts Monday to Friday", () => expect(countLeaveDays("2030-01-07", "2030-01-11", "full", "full", closed)).toBe(5));
  it("counts an afternoon-only first day as 0.5", () =>
    expect(countLeaveDays("2030-01-07", "2030-01-11", "afternoon", "full", closed)).toBe(4.5));
  it("counts a morning-only last day as 0.5", () =>
    expect(countLeaveDays("2030-01-07", "2030-01-11", "afternoon", "morning", closed)).toBe(4));
  it("counts a single morning or afternoon as 0.5", () => {
    expect(countLeaveDays("2030-01-07", "2030-01-07", "morning", "full", closed)).toBe(0.5);
    expect(countLeaveDays("2030-01-07", "2030-01-07", "afternoon", "full", closed)).toBe(0.5);
  });
  it("skips weekends", () => expect(countLeaveDays("2030-01-05", "2030-01-06", "full", "full", closed)).toBe(0));
  it("skips closure days", () => expect(countLeaveDays("2030-01-01", "2030-01-04", "full", "full", closed)).toBe(3));
  it("returns 0 for dates the wrong way round", () => expect(countLeaveDays("2030-01-04", "2030-01-01", "full", "full", closed)).toBe(0));
});

describe("legalMinimum", () => {
  it("is 28 days for a five-day week", () => expect(legalMinimum(5)).toBe(28));
  it("is 22.4 days for four days a week", () => expect(legalMinimum(4)).toBe(22.4));
  it("is capped at 28 days", () => expect(legalMinimum(6)).toBe(28));
});

describe("partYearAllowance", () => {
  it("gives the full allowance for a whole year", () => expect(partYearAllowance(28, 2027, jan, "2020-05-01", null)).toBe(28));
  it("gives a share for a mid-year start, rounded up to a half day", () => {
    // 1 July 2027 to 31 Dec 2027: 132 of 261 working days. 28 x 132 / 261 = 14.16, up to 14.5.
    expect(partYearAllowance(28, 2027, jan, "2027-07-01", null)).toBe(14.5);
  });
  it("gives a share for someone leaving mid-year", () => {
    // 1 Jan to 30 Jun 2027: 129 working days. 28 x 129 / 261 = 13.84, up to 14.
    expect(partYearAllowance(28, 2027, jan, null, "2027-06-30")).toBe(14);
  });
});

describe("leave year", () => {
  it("runs 1 January to 31 December by default", () => expect(leaveYearRange(2027, jan)).toEqual({ start: "2027-01-01", end: "2027-12-31" }));
  it("can start on 1 April", () => {
    expect(leaveYearRange(2027, { month: 4, day: 1 })).toEqual({ start: "2027-04-01", end: "2028-03-31" });
    expect(leaveYearOf("2028-02-10", { month: 4, day: 1 })).toBe(2027);
  });
});
