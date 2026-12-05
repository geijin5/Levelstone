import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { BRAND_COLORS } from "@/lib/brand";

// Tokens only: places that can't use CSS variables (email bodies, the social image) take their
// colours from BRAND_COLORS, which must equal the tokens. Raw hex anywhere else in src fails.

const tokensCss = fs.readFileSync(path.join(__dirname, "../src/app/tokens.css"), "utf8");
const token = (name: string) => tokensCss.match(new RegExp(`--ds-color-${name}:\\s*(#[0-9a-fA-F]{6})`))?.[1]?.toLowerCase();

const TOKEN_FOR: Record<keyof typeof BRAND_COLORS, string> = {
  accent: "accent",
  onAccent: "on-accent",
  accentSubtle: "accent-subtle",
  ink: "text",
  muted: "text-muted",
  bg: "bg",
  surface: "surface",
  border: "border",
};

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(path.join(dir, e.name)) : /\.(ts|tsx)$/.test(e.name) ? [path.join(dir, e.name)] : [],
  );
}

describe("brand colours", () => {
  it("every BRAND_COLORS value equals its design token", () => {
    for (const [key, name] of Object.entries(TOKEN_FOR)) {
      expect(BRAND_COLORS[key as keyof typeof BRAND_COLORS].toLowerCase(), key).toBe(token(name));
    }
  });

  it("no raw hex colour in src outside lib/brand.ts", () => {
    const src = path.join(__dirname, "../src");
    const offenders = walk(src)
      .filter((f) => !f.endsWith(path.join("lib", "brand.ts")))
      .flatMap((f) => (fs.readFileSync(f, "utf8").match(/#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b(?![\w-])/g) ?? []).map((h) => `${path.relative(src, f)} ${h}`))
      .filter((x) => !/ #\d{3}$/.test(x)); // "#100"-style numbers in copy aren't colours
    expect(offenders).toEqual([]);
  });
});
