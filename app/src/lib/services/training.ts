import "server-only";
import { z } from "zod";
import type { Queryable } from "@/lib/db/core";
import { UserError } from "./lists";

/**
 * A training list for new people: each person ticks off what they've learned, and the owner sees who
 * has finished and signs them off. One list for the business; everyone works through the same one.
 */

export type TrainingItem = { id: string; section: string; text: string; details: string | null; position: number };
export type MyItem = TrainingItem & { done_at: string | null; signed_off_at: string | null };
export type Trainee = { user_id: string; email: string; role: string; done: number; signed_off: number; last_done: string | null };

export const STARTER: { section: string; text: string; details?: string }[] = [
  { section: "Day one", text: "Where everything is: freezers, stock room, cleaning supplies" },
  { section: "Day one", text: "Hand washing, gloves and hair ties" },
  { section: "Day one", text: "Where the first aid kit and fire extinguisher are" },
  { section: "Allergies", text: "Look up any item on its recipe card or the allergen chart", details: "Recipes, in the menu. If you’re not sure, say so and ask; never guess." },
  { section: "Allergies", text: "Allergy orders: wash hands, fresh gloves, clean scoop, new tub if needed" },
  { section: "Allergies", text: "If a customer has a reaction: call 911 first, then the owner" },
  { section: "Counter", text: "Ring up sales, add-ons and discounts in Square" },
  { section: "Counter", text: "Scoop sizes: kids, single, double, and how much each weighs" },
  { section: "Counter", text: "Make every loaded tea from its recipe card" },
  { section: "Counter", text: "Scan a customer’s rewards card and give a free treat" },
  { section: "Counter", text: "Refunds and complaints: what you can do, and when to call the owner" },
  { section: "Opening and closing", text: "Do the opening checklist on your phone" },
  { section: "Opening and closing", text: "Do the closing checklist, with freezer temperatures", details: "If a reading is out of range, the app says so. Tell the owner before you leave." },
  { section: "Opening and closing", text: "Scan deliveries into Stock, and count stock on count day" },
];

export async function trainingItems(db: Queryable, companyId: string): Promise<TrainingItem[]> {
  return (await db.query<TrainingItem>(
    `select id, section, text, details, position from training_items where company_id = $1 and is_active order by position, created_at`, [companyId])).rows;
}

export async function myTraining(db: Queryable, companyId: string, userId: string): Promise<MyItem[]> {
  return (await db.query<MyItem>(
    `select t.id, t.section, t.text, t.details, t.position, d.done_at::text, d.signed_off_at::text
       from training_items t left join training_done d on d.item_id = t.id and d.user_id = $2
      where t.company_id = $1 and t.is_active order by t.position, t.created_at`, [companyId, userId])).rows;
}

/** everyone with access and how far through the list they are (owners only: staff can't list people) */
export async function trainees(db: Queryable, companyId: string): Promise<{ total: number; people: Trainee[] }> {
  const total = (await db.query<{ n: number }>(`select count(*)::int as n from training_items where company_id = $1 and is_active`, [companyId])).rows[0].n;
  const people = (await db.query<Trainee>(
    `select m.user_id, m.email, m.role,
            count(d.item_id) filter (where t.id is not null)::int as done,
            count(d.signed_off_at) filter (where t.id is not null)::int as signed_off,
            max(d.done_at)::text as last_done
       from company_member_list($1) m
       left join training_done d on d.user_id = m.user_id and d.company_id = $1
       left join training_items t on t.id = d.item_id and t.is_active
      group by m.user_id, m.email, m.role
      order by (m.role = 'staff') desc, m.email`, [companyId])).rows;
  return { total, people };
}

export async function addStarterTraining(db: Queryable, companyId: string): Promise<number> {
  const have = new Set((await trainingItems(db, companyId)).map((t) => t.text.toLowerCase()));
  let pos = (await db.query<{ p: number }>(`select coalesce(max(position), -1)::int as p from training_items where company_id = $1`, [companyId])).rows[0].p;
  let n = 0;
  for (const s of STARTER) {
    if (have.has(s.text.toLowerCase())) continue;
    await db.query(`insert into training_items (company_id, section, text, details, position) values ($1,$2,$3,$4,$5)`, [companyId, s.section, s.text, s.details ?? null, ++pos]);
    n++;
  }
  return n;
}

export const trainingItemInput = z.object({
  section: z.string().trim().max(40).optional().transform((v) => v || "Getting started"),
  text: z.string().trim().min(1, "Say what they learn").max(200),
  details: z.string().trim().max(500).optional().nullable().transform((v) => v || null),
});
export async function saveTrainingItem(db: Queryable, companyId: string, id: string | null, raw: z.input<typeof trainingItemInput>): Promise<string> {
  const v = trainingItemInput.parse(raw);
  if (id) {
    const r = await db.query<{ id: string }>(`update training_items set section=$3, text=$4, details=$5 where id=$1 and company_id=$2 returning id`, [id, companyId, v.section, v.text, v.details]);
    if (!r.rows.length) throw new UserError("That job is no longer on the list");
    return id;
  }
  // a new job goes at the end of its section
  const pos = (await db.query<{ p: number }>(
    `select coalesce((select max(position) from training_items where company_id = $1 and section = $2 and is_active),
                     (select max(position) from training_items where company_id = $1), -1)::int as p`, [companyId, v.section])).rows[0].p;
  await db.query(`update training_items set position = position + 1 where company_id = $1 and position > $2`, [companyId, pos]);
  return (await db.query<{ id: string }>(`insert into training_items (company_id, section, text, details, position) values ($1,$2,$3,$4,$5) returning id`,
    [companyId, v.section, v.text, v.details, pos + 1])).rows[0].id;
}
export async function removeTrainingItem(db: Queryable, companyId: string, id: string): Promise<void> {
  await db.query(`update training_items set is_active = false where id = $1 and company_id = $2`, [id, companyId]);
}

export async function tickTraining(db: Queryable, companyId: string, userId: string, itemId: string, done: boolean): Promise<void> {
  if (done) {
    await db.query(`insert into training_done (company_id, item_id, user_id) select $1, id, $3 from training_items where id = $2 and company_id = $1 and is_active on conflict do nothing`, [companyId, itemId, userId]);
  } else {
    const r = (await db.query<{ signed_off_at: string | null }>(`select signed_off_at::text from training_done where item_id = $1 and user_id = $2`, [itemId, userId])).rows[0];
    if (r?.signed_off_at) throw new UserError("The owner has signed this off already");
    await db.query(`delete from training_done where item_id = $1 and user_id = $2 and company_id = $3`, [itemId, userId, companyId]);
  }
}

/** the owner signs off everything a person has ticked */
export async function signOffTraining(db: Queryable, companyId: string, ownerId: string, userId: string): Promise<number> {
  return (await db.query(`update training_done set signed_off_by = $3, signed_off_at = now() where company_id = $1 and user_id = $2 and signed_off_at is null returning item_id`, [companyId, userId, ownerId])).rows.length;
}
