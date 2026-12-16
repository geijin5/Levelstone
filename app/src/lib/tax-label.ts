/** "Sales tax (State 6%, County 1.25%)", from the parts a document saved, or a label made already. Shared by the PDF and the pages. */
export function taxLabel(t: { tax_label?: string | null; tax_parts?: { name: string; percent: string }[] }): string {
  const label = t.tax_label ?? (t.tax_parts?.length ? t.tax_parts.map((p) => `${p.name} ${p.percent}%`).join(", ") : null);
  return label ? `Sales tax (${label})` : "Sales tax";
}
