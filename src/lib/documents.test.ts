import { describe, expect, it } from "vitest";
import { downloadName, expectedReaders, expiryState, fileKind } from "./documents";

describe("certificates", () => {
  it("warns two months ahead and after it runs out", () => {
    expect(expiryState(null, "2027-01-10")).toBeNull();
    expect(expiryState("2027-08-31", "2027-01-10")).toEqual({ text: "Runs out Aug 2027", level: "ok" });
    expect(expiryState("2027-03-01", "2027-01-10")?.level).toBe("soon");
    expect(expiryState("2027-01-09", "2027-01-10")).toEqual({ text: "Ran out 9 Jan 2027", level: "gone" });
  });
});

describe("who is asked to read", () => {
  const p = (id: string, extra: object = {}) => ({ id, first_name: id, last_name: "", is_manager: false, start_date: null, end_date: null, archived_at: null, ...extra });
  const people = [p("a"), p("m", { is_manager: true }), p("gone", { end_date: "2027-01-01" }), p("new", { start_date: "2027-02-01" }), p("arch", { archived_at: "2027-01-01" })];
  it("is everyone working here today", () => {
    expect(expectedReaders({ visible_to: "everyone" }, people, "2027-01-10").map((x) => x.id)).toEqual(["a", "m"]);
  });
  it("is only managers for a managers-only document", () => {
    expect(expectedReaders({ visible_to: "managers" }, people, "2027-01-10").map((x) => x.id)).toEqual(["m"]);
  });
});

describe("files", () => {
  it("takes PDFs, photos and Word documents only", () => {
    expect(fileKind("Fit Note.PDF")).toEqual({ ext: "pdf", type: "application/pdf" });
    expect(fileKind("photo.jpeg")?.ext).toBe("jpg");
    expect(fileKind("notes.txt")).toBeNull();
    expect(fileKind("noextension")).toBeNull();
  });
  it("names a download after its title", () => {
    expect(downloadName("Staff handbook: 2027 / v2", "company/x.pdf")).toBe("Staff handbook 2027 v2.pdf");
  });
});
