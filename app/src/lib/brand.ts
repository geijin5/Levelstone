/**
 * The product's name, in one place. Override with APP_NAME for a white-label or staging copy.
 * Chosen by /replica-brand (replica/brand.md); to rename, change it here and in .env.example.
 */
export const APP_NAME = process.env.APP_NAME || "Levelstone";

/**
 * The design tokens, as plain values, for the few places that can't read CSS variables: email
 * bodies and the social image. test/brand-colors.test.ts keeps them equal to src/app/tokens.css
 * and fails on raw hex anywhere else in src.
 */
export const BRAND_COLORS = {
  accent: "#5b3a8f",
  onAccent: "#ffffff",
  accentSubtle: "#f4f0fa",
  ink: "#161a20",
  muted: "#59626f",
  bg: "#ffffff",
  surface: "#f6f7f9",
  border: "#e1e4e8",
} as const;

/** colours a business can pick for its invoices and receipts (Settings, Invoice style); any other hex works too */
export const INVOICE_COLORS = [
  { name: "Levelstone purple", hex: "#5b3a8f" },
  { name: "Navy", hex: "#1f3a5f" },
  { name: "Forest", hex: "#2f5d3a" },
  { name: "Brick", hex: "#9a3b26" },
  { name: "Propane orange", hex: "#c2570c" },
  { name: "Charcoal", hex: "#33373d" },
] as const;

/**
 * Who runs the service, for the privacy policy and terms. Set these in the host's env vars; until
 * they are, the legal pages show a visible "to fill in" marker (and replica/deploy.md fails).
 */
export const LEGAL = {
  entity: process.env.LEGAL_ENTITY || "",
  contactEmail: process.env.SUPPORT_EMAIL || "",
  jurisdiction: process.env.LEGAL_JURISDICTION || "",
};

/** the free beta (replica/launch/launch-plan.md): shows a "Beta" label in the app. Turn off when paid plans start. */
export const IN_BETA = true;
