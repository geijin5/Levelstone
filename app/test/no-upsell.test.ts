import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

/**
 * The rule (fixes.md #2): no ads and no upsell popups inside the app. This reads every screen and
 * component of the signed-in app and fails on sales talk, ad networks or tracking scripts. The
 * signed-out landing page (/welcome) is the one place that describes the product, so it's left out.
 * The browser side is e2e/no-upsell.spec.ts: no dialog opens on its own on any main screen.
 */
const ROOT = path.resolve(__dirname, "..", "src");
const SCAN = ["app/(app)", "app/portal", "app/pay", "app/account", "app/setup", "components", "lib/email"];

const UPSELL = [
  /upgrade (now|today|to (pro|premium|plus|a paid))/i,
  /\bgo (pro|premium)\b/i,
  /unlock (more|premium|pro|all|this feature)/i,
  /limited[- ]time offer/i,
  /special offer/i,
  /\bfree trial\b/i,
  /\b\d{1,2}% off\b/i,
  /\b(premium|pro|plus) plan\b/i,
  /available on (a higher|paid|premium) plans?/i,
];
const ADS = [/googlesyndication|doubleclick|adservice|adsbygoogle|amazon-adsystem|taboola|outbrain|facebook\.net\/.*fbevents|hotjar|segment\.com\/analytics/i];

function files(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) out.push(...files(p));
    else if (/\.(tsx?|css|html)$/.test(name)) out.push(p);
  }
  return out;
}

describe("no ads or upsells in the app", () => {
  const all = SCAN.flatMap((d) => files(path.join(ROOT, d)));

  it("scans the app's screens", () => {
    expect(all.length).toBeGreaterThan(100);
  });

  it("has no sales talk on any screen or email", () => {
    const hits: string[] = [];
    for (const f of all) {
      const text = readFileSync(f, "utf8");
      for (const re of UPSELL) {
        const m = text.match(re);
        if (m) hits.push(`${path.relative(ROOT, f)}: "${m[0]}"`);
      }
    }
    expect(hits).toEqual([]);
  });

  it("loads no ad network or tracking script anywhere", () => {
    const hits: string[] = [];
    for (const f of files(ROOT)) {
      if (!/\.(tsx?|html)$/.test(f)) continue;
      const text = readFileSync(f, "utf8");
      for (const re of ADS) if (re.test(text)) hits.push(path.relative(ROOT, f));
    }
    expect(hits).toEqual([]);
  });
});
