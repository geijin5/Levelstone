"use server";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth/session";
import { getBaseDb } from "@/lib/db/client";
import { hit } from "@/lib/auth/rate-limit";
import { getTransport } from "@/lib/email/transport";
import { APP_NAME } from "@/lib/brand";
import { clearStatus, isServerAdmin, isTick, selfHosted, setStatus } from "@/lib/services/server-setup";

type R = { ok: true; message?: string } | { ok: false; message: string };

async function admin() {
  if (!selfHosted()) throw new Error("not self-hosted");
  const user = await requireUser();
  const base = await getBaseDb();
  if (!(await isServerAdmin(base, user))) throw new Error("not the server's owner");
  return { user, base };
}

function done() {
  revalidatePath("/settings/server");
  revalidatePath("/");
}

/** the owner's own ticks: key saved, backups copied off, checklist hidden */
export async function tickAction(key: string, on: boolean): Promise<R> {
  try {
    const { base } = await admin();
    if (!isTick(key)) return { ok: false, message: "Unknown step." };
    if (on) await setStatus(base, key); else await clearStatus(base, key);
    done();
    return { ok: true };
  } catch {
    return { ok: false, message: "Only the server's owner can change this." };
  }
}

/** sends a short email to the owner through the configured service, and remembers how it went */
export async function testEmailAction(): Promise<R> {
  let ctx;
  try { ctx = await admin(); } catch { return { ok: false, message: "Only the server's owner can do this." }; }
  const { user, base } = ctx;
  try {
    await hit(base, { key: `test-email:${user.id}`, max: 5, windowSec: 15 * 60 });
  } catch {
    return { ok: false, message: "That’s a lot of test emails. Wait a few minutes and try again." };
  }
  try {
    const t = getTransport();
    if (t.name === "server-log") return { ok: false, message: "No email service is set up yet: set SMTP_URL (or POSTMARK_SERVER_TOKEN) and EMAIL_FROM first." };
    await t.send({
      to: user.email,
      subject: `${APP_NAME} can send email`,
      text: `This is a test from your ${APP_NAME} server. If you're reading it, email works: invoices, reminders and invitations will go out.`,
      html: `<p>This is a test from your ${APP_NAME} server.</p><p>If you're reading it, email works: invoices, reminders and invitations will go out.</p>`,
      tag: "test",
    });
    await setStatus(base, "email_test", t.name);
    done();
    return { ok: true, message: `Sent to ${user.email}. Check your inbox, and your spam folder.` };
  } catch (e) {
    const why = (e as Error).message.replace(/\/\/[^@\s]*@/g, "//***@").slice(0, 300); // never show a password from SMTP_URL
    await setStatus(base, "email_error", why);
    done();
    return { ok: false, message: why };
  }
}
