/** the price that keeps at least `target` (0 to 0.95) after costs, rounded up the way menu prices are. Same as the server's */
export function suggestPriceClient(costCents: number, target: number, step: "5" | "25" | "50" | "100" | "99"): number {
  const need = costCents / (1 - Math.min(0.95, Math.max(0, target)));
  if (step === "99") return Math.max(49, Math.ceil((need + 1) / 50) * 50 - 1);
  const s = Number(step) || 25;
  return Math.ceil(need / s - 1e-9) * s;
}
