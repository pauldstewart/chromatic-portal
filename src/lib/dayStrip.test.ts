import { describe, expect, it } from "vitest";
import { chunkAfter, chunkBefore, dayNumber, fromDayNumber, initialRange, mainMonth } from "./dayStrip";

describe("day numbers", () => {
  it("round-trip across the clock change and a leap day", () => {
    for (const d of ["2026-03-29", "2026-10-25", "2028-02-29", "2026-12-31"]) expect(fromDayNumber(dayNumber(d))).toBe(d);
  });
  it("are one apart for consecutive days", () => expect(dayNumber("2027-01-01") - dayNumber("2026-12-31")).toBe(1));
});

describe("ranges", () => {
  it("start two months back and end four months ahead", () =>
    expect(initialRange("2026-12-17")).toEqual({ from: "2026-10-01", to: "2027-04-30" }));
  it("add two whole months before", () => expect(chunkBefore("2026-10-01")).toEqual({ from: "2026-08-01", to: "2026-09-30" }));
  it("add two whole months after, across a year end", () =>
    expect(chunkAfter("2026-11-30")).toEqual({ from: "2026-12-01", to: "2027-01-31" }));
  it("handle February in a leap year", () => expect(chunkAfter("2027-12-31")).toEqual({ from: "2028-01-01", to: "2028-02-29" }));
});

describe("mainMonth", () => {
  // Strip starting 1 Oct 2026: 10 Dec is column 70, 1 Jan is column 92.
  it("picks December when most visible days are in December", () => expect(mainMonth("2026-10-01", 70, 101)).toBe("2026-12"));
  it("picks January once January fills most of the view", () => expect(mainMonth("2026-10-01", 80, 111)).toBe("2027-01"));
  it("counts part-visible days by how much shows", () => expect(mainMonth("2026-10-01", 91.9, 92.5)).toBe("2027-01"));
  it("gives a tie to the earlier month", () => expect(mainMonth("2026-10-01", 90, 94)).toBe("2026-12"));
  it("returns null for an empty view", () => expect(mainMonth("2026-10-01", 5, 5)).toBeNull());
});
