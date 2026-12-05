/** why a customer pays no sales tax; the wording is ours, the categories are the usual ones. Shared by the form and the service. */
export const EXEMPTION_REASONS = {
  resale: "Buys to resell",
  nonprofit: "Nonprofit organization",
  government: "Government agency",
  agriculture: "Farming or agriculture",
  manufacturing: "Manufacturing inputs",
  medical: "Medical or health care",
  out_of_state: "Shipped out of state",
  other: "Other",
} as const;
export type ExemptionReason = keyof typeof EXEMPTION_REASONS;

/** "Exempt: Buys to resell (RS-2231)", for a customer's page and the invoice form */
export const exemptionText = (reason: ExemptionReason | null, details: string | null) =>
  `Exempt: ${reason ? EXEMPTION_REASONS[reason] : "no reason given"}${details ? ` (${details})` : ""}`;
