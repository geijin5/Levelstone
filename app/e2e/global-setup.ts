import fs from "node:fs";
import { chromium, type FullConfig } from "@playwright/test";

export const USERS = {
  demo: { email: "demo@example.test", password: "e2e-demo-password", state: "e2e/.auth/demo.json", company: "Juniper Lane Design Co." },
  second: { email: "second@example.test", password: "e2e-second-password", state: "e2e/.auth/second.json", company: "Second Shop" },
  /** members of the demo company with narrower roles */
  viewer: { email: "viewer@example.test", password: "e2e-viewer-password", state: "e2e/.auth/viewer.json", company: "Juniper Lane Design Co." },
  staff: { email: "staff@example.test", password: "e2e-staff-password", state: "e2e/.auth/staff.json", company: "Juniper Lane Design Co." },
} as const;

/** sign each seeded user in once and keep the cookie, so specs don't burn the sign-in rate limit */
export default async function globalSetup(config: FullConfig) {
  const { baseURL, channel } = config.projects[0].use;
  fs.mkdirSync("e2e/.auth", { recursive: true });
  const browser = await chromium.launch({ channel });
  for (const u of Object.values(USERS)) {
    const page = await browser.newPage();
    await page.goto(`${baseURL}/sign-in`);
    await page.getByLabel("Email").fill(u.email);
    await page.getByLabel("Password").fill(u.password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForURL(`${baseURL}/`);
    await page.context().storageState({ path: u.state });
    await page.close();
  }
  await browser.close();
}
