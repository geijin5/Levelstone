import "server-only";
import { z } from "zod";
import type { BaseDb } from "@/lib/db/core";
import { hit, LIMITS } from "@/lib/auth/rate-limit";
import type { Transport } from "@/lib/email/transport";
import { normalizePhone } from "@/lib/phone";
import { sendCardEmail } from "./rewards";
import { UserError } from "./lists";

/**
 * "Check your punches" on the business's website: a member types their mobile number or email and
 * their card's link is emailed to them. The answer is the same whether or not they're a member, so
 * the box can't be used to find out who is; the card itself only ever goes to the member's email.
 */
export const lookupInput = z.object({
  token: z.string().min(1),
  contact: z.string().trim().min(3, "Enter your mobile number or email").max(254),
  website: z.string().optional(),   // only bots fill this in
});

export async function lookupCard(base: BaseDb, raw: z.input<typeof lookupInput>, ip: string, deps: { transport?: Transport; backoffMs?: number[] } = {}): Promise<{ status: "sent" | "ignored" }> {
  const v = lookupInput.parse(raw);
  const p = (await base.query<{ company_id: string; business: string }>(
    `select p.company_id, c.name as business from rewards_programs p join companies c on c.id = p.company_id where p.token = $1 and p.enabled`, [v.token])).rows[0];
  if (!p) throw new UserError("The rewards club isn’t taking look-ups right now. Ask at the counter.");
  if (v.website) return { status: "ignored" };
  await hit(base, LIMITS.rewardsPerIp(ip));
  await hit(base, LIMITS.rewardsPerProgram(p.company_id));
  const email = v.contact.includes("@") ? v.contact.toLowerCase() : null;
  const phone = email ? null : normalizePhone(v.contact);
  if (!email && !phone) throw new UserError("Enter a mobile number like (555) 123-4567, or an email", "contact");
  const m = (await base.query<{ name: string; email: string | null; card_code: string }>(
    `select name, email, card_code from rewards_members where company_id = $1 and (lower(email) = $2 or phone = $3) limit 1`, [p.company_id, email, phone])).rows[0];
  if (m?.email) await sendCardEmail(base, p.company_id, p.business, m.email, m.name, m.card_code, false, deps).catch((e: Error) => console.error(`rewards lookup email: ${e.message}`));
  return { status: "sent" };
}
