/** the shopping list as plain text, to text or share */
export function shoppingText(rows: { name: string; unit: string; buy_from: string | null; qty: string }[], title: string): string {
  const groups = new Map<string, string[]>();
  for (const r of rows) {
    const g = r.buy_from || "Anywhere";
    groups.set(g, [...(groups.get(g) ?? []), `- ${r.name}${r.qty ? `: ${r.qty} ${r.unit}` : ""}`]);
  }
  return [title, ...[...groups].map(([g, lines]) => `\n${g}\n${lines.join("\n")}`)].join("\n");
}
