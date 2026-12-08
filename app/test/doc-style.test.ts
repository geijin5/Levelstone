import { beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { contrastOnWhite, DEFAULT_STYLE, getDocStyle, saveDocStyle } from "@/lib/services/doc-style";
import { renderDocPdf } from "@/lib/pdf/invoice";
import { INVOICE_COLORS } from "@/lib/brand";

// Invoice style: a colour, what shows, a footer; kept per company and drawn on the PDF.

let base: BaseDb, me: Db, co: string;
beforeAll(async () => {
  base = await freshDb();
  me = asUser(base, await makeUser(base));
  co = await createCompany(me, { name: "Style Books", timezone: "America/New_York" });
});

describe("invoice style", () => {
  it("starts plain, saves, and refuses a colour too light to read", async () => {
    expect(await getDocStyle(me, co)).toEqual(DEFAULT_STYLE);
    const s = { ...DEFAULT_STYLE, accent: "#1F3A5F", showQtyRate: false, footer: "Make checks payable to Style Books" };
    await saveDocStyle(me, co, s);
    expect(await getDocStyle(me, co)).toEqual({ ...s, accent: "#1f3a5f" });
    await saveDocStyle(me, co, { ...s, showLogo: false });
    expect((await getDocStyle(me, co)).showLogo).toBe(false);
    await expect(saveDocStyle(me, co, { ...s, accent: "#ffee88" })).rejects.toThrow(/too light/);
    await expect(saveDocStyle(me, co, { ...s, accent: "blue" })).rejects.toThrow(/hex|colour/i);
    for (const c of INVOICE_COLORS) expect(contrastOnWhite(c.hex)).toBeGreaterThanOrEqual(4.5);
  });

  it("draws a styled PDF, plain columns and a long footer included", async () => {
    const pdf = await renderDocPdf({
      kind: "Invoice", number: "1", date: "12/01/2026", company: { name: "Style Books", address: ["1 A St"] }, customer: { name: "Pat", address: [] },
      lines: [{ description: "Work", qty: "1", rate: "$1.00", amount: "$1.00" }], total: "$1.00",
      style: { ...(await getDocStyle(me, co)), footer: "Line one\nLine two ".repeat(40) },
    });
    expect(Buffer.from(pdf).subarray(0, 5).toString()).toBe("%PDF-");
  });
});
