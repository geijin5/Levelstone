import type { Queryable } from "@/lib/db/core";
import { render, type AuthTemplate } from "./templates";
import { getTransport, type Transport } from "./transport";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Sends an account email now, with up to 3 attempts. Every send is logged in
 * app_auth.system_emails (never the body: it holds one-time links). A row left at 'failed' is the
 * dead-letter record. Invoice email (M3) goes through Inngest's email.send job instead.
 */
export async function sendAuthEmail(
  db: Queryable,
  msg: { userId: string | null; to: string; template: AuthTemplate; vars: { url?: string; resetUrl?: string } },
  transport: Transport = getTransport(),
  backoffMs = [250, 1000],
): Promise<void> {
  const { rows } = await db.query<{ id: string }>(
    `insert into app_auth.system_emails (user_id, template) values ($1, $2) returning id`,
    [msg.userId, msg.template],
  );
  const id = rows[0].id;
  const r = render(msg.template, msg.vars);
  let lastError = "";
  for (let attempt = 1; attempt <= backoffMs.length + 1; attempt++) {
    try {
      const { id: providerId } = await transport.send({ to: msg.to, subject: r.subject, text: r.text, html: r.html, tag: msg.template });
      await db.query(`update app_auth.system_emails set status = 'sent', attempts = $2, provider_message_id = $3, sent_at = now(), last_error = null where id = $1`, [id, attempt, providerId]);
      return;
    } catch (e) {
      lastError = String((e as Error).message ?? e).slice(0, 500);
      await db.query(`update app_auth.system_emails set attempts = $2, last_error = $3 where id = $1`, [id, attempt, lastError]);
      if (attempt <= backoffMs.length) await sleep(backoffMs[attempt - 1]);
    }
  }
  await db.query(`update app_auth.system_emails set status = 'failed' where id = $1`, [id]);
  throw new EmailFailed(lastError);
}

export class EmailFailed extends Error {}
