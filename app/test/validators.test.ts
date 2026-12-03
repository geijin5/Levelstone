import { describe, expect, it } from "vitest";
import { isIsoDate, isUuid } from "@/lib/util/periods";

// BUG-002: impossible dates from the URL reached Postgres and broke the report page
describe("isIsoDate", () => {
  it("accepts real calendar days", () => {
    for (const d of ["2026-12-02", "2024-02-29", "1900-01-01", "2199-12-31"]) expect(isIsoDate(d), d).toBe(true);
  });
  it("rejects impossible, malformed and out-of-range dates", () => {
    for (const d of ["2026-02-30", "2025-02-29", "2026-13-01", "2026-00-10", "9999-99-99", "abc", "2026-1-1", "0001-01-01", "2026-12-02T00:00", "", null, 20261202]) {
      expect(isIsoDate(d), String(d)).toBe(false);
    }
  });
});

// BUG-003: a junk id in the URL reached a uuid query and crashed the page
describe("isUuid", () => {
  it("only real uuids", () => {
    expect(isUuid("993eaf16-a060-4d83-b84d-c12dd4ec24f5")).toBe(true);
    for (const s of ["not-a-uuid", "", "993eaf16a0604d83b84dc12dd4ec24f5", "993eaf16-a060-4d83-b84d-c12dd4ec24f5x", undefined]) expect(isUuid(s)).toBe(false);
  });
});
