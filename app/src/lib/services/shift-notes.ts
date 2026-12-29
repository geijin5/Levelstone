import "server-only";
import { z } from "zod";
import type { Queryable } from "@/lib/db/core";
import { UserError } from "./lists";

/**
 * Notes between shifts: the closer leaves "out of mango, freezer 2 is noisy", and the opener sees it
 * on their Home until someone marks it done. A note is for one shop, or every shop.
 */

export type ShiftNote = { id: string; body: string; author: string; location_id: string | null; location: string | null; created_at: string; done_at: string | null; mine: boolean };

export const noteInput = z.object({
  body: z.string().trim().min(1, "Write the note").max(1000, "Keep it under 1,000 characters"),
  locationId: z.preprocess((v) => (v === "" ? null : v), z.string().uuid().nullable().optional()).transform((v) => v ?? null),
});

/** "dana.smith@example.com" as "Dana Smith" */
export const nameFromEmail = (email: string) => email.split("@")[0].split(/[._-]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(" ").slice(0, 80);

export async function addNote(db: Queryable, companyId: string, user: { id: string; email: string }, raw: z.input<typeof noteInput>): Promise<string> {
  const v = noteInput.parse(raw);
  if (v.locationId && !(await db.query(`select 1 from locations where id = $1 and company_id = $2`, [v.locationId, companyId])).rows.length) throw new UserError("Choose a shop", "locationId");
  return (await db.query<{ id: string }>(
    `insert into shift_notes (company_id, location_id, body, author, created_by) values ($1,$2,$3,$4,$5) returning id`,
    [companyId, v.locationId, v.body, nameFromEmail(user.email), user.id])).rows[0].id;
}

/** notes not yet done from the last week, for a shop (with the every-shop ones) or all shops; newest first */
export async function openNotes(db: Queryable, companyId: string, userId: string, a: { locationId?: string | null; recentDone?: boolean } = {}): Promise<ShiftNote[]> {
  return (await db.query<ShiftNote>(
    `select n.id, n.body, n.author, n.location_id, l.name as location, n.created_at::text, n.done_at::text, n.created_by = $2 as mine
       from shift_notes n left join locations l on l.id = n.location_id
      where n.company_id = $1 and n.created_at > now() - interval '7 days'
        and (n.done_at is null or ($4 and n.done_at > now() - interval '1 day'))
        and ($3::uuid is null or n.location_id is null or n.location_id = $3::uuid)
      order by (n.done_at is null) desc, n.created_at desc limit 30`, [companyId, userId, a.locationId ?? null, a.recentDone ?? false])).rows;
}

export async function setNoteDone(db: Queryable, companyId: string, userId: string, id: string, done: boolean): Promise<void> {
  const r = await db.query(`update shift_notes set done_at = case when $3 then now() end, done_by = case when $3 then $4::uuid end where id = $1 and company_id = $2 returning id`, [id, companyId, done, userId]);
  if (!r.rows.length) throw new UserError("That note is gone");
}
export async function deleteNote(db: Queryable, companyId: string, id: string): Promise<void> {
  const r = await db.query(`delete from shift_notes where id = $1 and company_id = $2 returning id`, [id, companyId]);
  if (!r.rows.length) throw new UserError("You can delete only your own notes");
}
