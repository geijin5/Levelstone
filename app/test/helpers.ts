import { openDb, userDb, type BaseDb } from "@/lib/db/core";
import type { OutgoingEmail, Transport } from "@/lib/email/transport";

/** an in-memory PGlite with every migration applied */
export const freshDb = (): Promise<BaseDb> => openDb("memory://");

let n = 0;
/** a verified user, straight into the table (the sign-up flow has its own tests) */
export async function makeUser(base: BaseDb, email = `user${++n}@example.test`): Promise<string> {
  const r = await base.query<{ id: string }>(`insert into app_auth.users (email, email_verified_at) values ($1, now()) returning id`, [email]);
  return r.rows[0].id;
}

export const asUser = userDb;

/** captures sent email; optionally fails the first N sends */
export function captureTransport(failFirst = 0): Transport & { sent: OutgoingEmail[]; lastLink: () => string; tokenFrom: (m?: OutgoingEmail) => string } {
  let calls = 0;
  const sent: OutgoingEmail[] = [];
  const t = {
    name: "capture",
    sent,
    async send(m: OutgoingEmail) {
      calls++;
      if (calls <= failFirst) throw new Error("provider down");
      sent.push(m);
      return { id: `msg-${calls}` };
    },
    lastLink: () => (sent.at(-1)?.text.match(/https?:\/\/\S+/) ?? [""])[0],
    tokenFrom: (m = sent.at(-1)) => decodeURIComponent((m?.text.match(/token=([^&\s]+)/) ?? ["", ""])[1]),
  };
  return t;
}
