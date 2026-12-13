import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CREATE_MENU, NAV } from "@/lib/screens";

describe("the menus", () => {
  it("only list pages that are built, never one that says Not built yet", () => {
    const hrefs = [...NAV.flatMap((g) => g.items), ...CREATE_MENU.flatMap((c) => c.items)].map((i) => i.href.split("?")[0]);
    expect(hrefs.length).toBeGreaterThan(20);
    const stubs = hrefs.filter((h) => !fs.existsSync(path.join("src/app/(app)", h, "page.tsx")));
    expect(stubs).toEqual([]);
  });
});
