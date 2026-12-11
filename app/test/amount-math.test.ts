import { describe, expect, it } from "vitest";
import { amountText, evalAmount, parseMoney } from "@/components/ui/format";

describe("sums in amount fields", () => {
  it("works out + - * / with the usual order and brackets", () => {
    expect(evalAmount("12.50*3")).toBe(37.5);
    expect(evalAmount("10+5*2")).toBe(20);
    expect(evalAmount("(10+5)*2")).toBe(30);
    expect(evalAmount("100/3")).toBe(33.3333);
    expect(evalAmount("$1,200 - 15.25")).toBe(1184.75);
    expect(evalAmount("40 x 2")).toBe(80);
    expect(evalAmount("-5+2")).toBe(-3);
    expect(evalAmount("0.1+0.2")).toBe(0.3);
  });
  it("leaves plain numbers and accountant's negatives to the normal parser", () => {
    for (const t of ["12.50", "1,234", "-12", "(12.00)", "", "$5"]) expect(evalAmount(t), t).toBeNull();
    expect(parseMoney("(12.00)")).toBe(-1200);
  });
  it("refuses anything that isn't a sum", () => {
    for (const t of ["2+", "*3", "1/0", "(1+2", "1+2)", "abc", "2e5+1", "alert(1)", "1..2+3"]) expect(evalAmount(t), t).toBeNull();
  });
  it("shows the result the way an amount is typed", () => {
    expect(amountText(37.5)).toBe("37.50");
    expect(amountText(6)).toBe("6");
    expect(amountText(33.3333)).toBe("33.3333");
    expect(amountText(1.125)).toBe("1.125");
  });
});
