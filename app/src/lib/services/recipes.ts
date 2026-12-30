import "server-only";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Queryable } from "@/lib/db/core";
import { putFile, readBytes, removeFile } from "@/lib/storage/files";
import { sniff } from "@/lib/util/file-kind";
import { ALLERGEN_KEYS } from "@/lib/allergens";
import { UserError } from "./lists";

/**
 * Recipe cards: how each loaded tea, sundae and shake is made, with a photo, for the staff phone,
 * and what's in it, for the allergen chart. A flavor from Stock can have a card too, with no steps,
 * so the chart lists it.
 */

export type RecipeRow = {
  id: string; name: string; category: string; size: string | null; allergens: string[]; may_contain: string[];
  has_photo: boolean; is_active: boolean; updated_at: string;
};
export type Recipe = RecipeRow & { ingredients: string | null; steps: string | null; notes: string | null; stock_item_id: string | null };

const COLS = `id, name, category, size, allergens, may_contain, photo_path is not null as has_photo, is_active, updated_at::text`;

export async function listRecipes(db: Queryable, companyId: string, opts: { all?: boolean } = {}): Promise<RecipeRow[]> {
  return (await db.query<RecipeRow>(
    `select ${COLS} from recipes where company_id = $1 and ($2 or is_active) order by lower(category), lower(name)`, [companyId, !!opts.all])).rows;
}
export async function getRecipe(db: Queryable, companyId: string, id: string): Promise<Recipe | null> {
  return (await db.query<Recipe>(`select ${COLS}, ingredients, steps, notes, stock_item_id from recipes where id = $1 and company_id = $2`, [id, companyId])).rows[0] ?? null;
}
export async function recipeCategories(db: Queryable, companyId: string): Promise<string[]> {
  return (await db.query<{ category: string }>(`select distinct category from recipes where company_id = $1 order by 1`, [companyId])).rows.map((r) => r.category);
}

const opt = (max: number) => z.string().trim().max(max).optional().nullable().transform((v) => v || null);
const list = z.array(z.enum(ALLERGEN_KEYS)).default([]).transform((l) => [...new Set(l)]);
export const recipeInput = z.object({
  name: z.string().trim().min(1, "Give it a name").max(100),
  category: z.string().trim().max(40).optional().transform((v) => v || "Drinks"),
  size: opt(60),
  ingredients: opt(2000),
  steps: opt(4000),
  notes: opt(500),
  allergens: list,
  mayContain: list,
});

export async function saveRecipe(db: Queryable, companyId: string, id: string | null, raw: z.input<typeof recipeInput>): Promise<string> {
  const v = recipeInput.parse(raw);
  const mayContain = v.mayContain.filter((a) => !v.allergens.includes(a));
  try {
    if (id) {
      const r = await db.query(
        `update recipes set name=$3, category=$4, size=$5, ingredients=$6, steps=$7, notes=$8, allergens=$9, may_contain=$10 where id=$1 and company_id=$2 returning id`,
        [id, companyId, v.name, v.category, v.size, v.ingredients, v.steps, v.notes, v.allergens, mayContain]);
      if (!r.rows.length) throw new UserError("That recipe no longer exists");
      return id;
    }
    return (await db.query<{ id: string }>(
      `insert into recipes (company_id, name, category, size, ingredients, steps, notes, allergens, may_contain) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`,
      [companyId, v.name, v.category, v.size, v.ingredients, v.steps, v.notes, v.allergens, mayContain])).rows[0].id;
  } catch (e) {
    if ((e as { code?: string }).code === "23505") throw new UserError(`There’s already a card called “${v.name}”`, "name");
    throw e;
  }
}
export async function setRecipeActive(db: Queryable, companyId: string, id: string, active: boolean): Promise<void> {
  await db.query(`update recipes set is_active = $3 where id = $1 and company_id = $2`, [id, companyId, active]);
}
export async function deleteRecipe(db: Queryable, companyId: string, id: string): Promise<void> {
  const r = (await db.query<{ photo_path: string | null }>(`delete from recipes where id = $1 and company_id = $2 returning photo_path`, [id, companyId])).rows[0];
  if (r?.photo_path) await removeFile(r.photo_path).catch(() => {});
}

export const PHOTO_MAX_BYTES = 3 * 1024 * 1024;
const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];

/** a photo for the card: JPEG, PNG or WebP (the browser shrinks a phone photo before sending it) */
export async function setRecipePhoto(db: Queryable, companyId: string, id: string, bytes: Uint8Array, name = ""): Promise<void> {
  if (!bytes.length) throw new UserError("That file is empty", "photo");
  if (bytes.length > PHOTO_MAX_BYTES) throw new UserError("The photo must be 3 MB or smaller", "photo");
  const mime = sniff(name, bytes.subarray(0, 8192));
  if (!mime || !PHOTO_TYPES.includes(mime)) throw new UserError("Use a JPEG, PNG or WebP photo", "photo");
  const old = (await db.query<{ photo_path: string | null }>(`select photo_path from recipes where id = $1 and company_id = $2`, [id, companyId])).rows[0];
  if (!old) throw new UserError("That recipe no longer exists");
  const path = `${companyId}/${randomUUID()}`;   // the storage layout: <company>/<random id>
  await putFile(path, Buffer.from(bytes), mime);
  await db.query(`update recipes set photo_path = $3 where id = $1 and company_id = $2`, [id, companyId, path]);
  if (old.photo_path) await removeFile(old.photo_path).catch(() => {});
}
export async function removeRecipePhoto(db: Queryable, companyId: string, id: string): Promise<void> {
  const r = (await db.query<{ photo_path: string | null }>(
    `update recipes r set photo_path = null from (select photo_path from recipes where id = $1 and company_id = $2) o where r.id = $1 and r.company_id = $2 returning o.photo_path`, [id, companyId])).rows[0];
  if (r?.photo_path) await removeFile(r.photo_path).catch(() => {});
}
export async function recipePhoto(db: Queryable, companyId: string, id: string): Promise<{ bytes: Buffer; mime: string } | null> {
  const r = (await db.query<{ photo_path: string | null }>(`select photo_path from recipes where id = $1 and company_id = $2`, [id, companyId])).rows[0];
  if (!r?.photo_path) return null;
  const bytes = await readBytes(r.photo_path);
  return { bytes, mime: sniff("", bytes.subarray(0, 8192)) ?? "application/octet-stream" };
}

/** a card (no steps) for each flavor made here in Stock that hasn't one, so the allergen chart lists it */
export async function cardsFromStock(db: Queryable, companyId: string): Promise<number> {
  const r = await db.query(
    `insert into recipes (company_id, name, category, stock_item_id)
     select i.company_id, i.name, 'Ice cream flavors', i.id from stock_items i
      where i.company_id = $1 and i.is_active and i.made_here
        and not exists (select 1 from recipes r where r.company_id = i.company_id and (r.stock_item_id = i.id or lower(r.name) = lower(i.name)))
     on conflict (company_id, name) do nothing returning id`, [companyId]);
  return r.rows.length;
}

// ── take-home labels ─────────────────────────────────────────────────────────────────────────

export type LabelCard = { id: string; name: string; category: string; size: string | null; allergens: string[]; may_contain: string[]; label_ingredients: string | null; shelf_days: number | null };
/** the cards a pint or quart label can be printed for, with the use-by days of the stock item each makes */
export async function labelCards(db: Queryable, companyId: string): Promise<LabelCard[]> {
  return (await db.query<LabelCard>(
    `select r.id, r.name, r.category, r.size, r.allergens, r.may_contain, r.label_ingredients, s.shelf_days
       from recipes r left join stock_items s on s.id = r.stock_item_id
      where r.company_id = $1 and r.is_active order by lower(r.category), lower(r.name)`, [companyId])).rows;
}
export async function saveLabelIngredients(db: Queryable, companyId: string, id: string, text: string): Promise<void> {
  const v = text.replace(/\s+/g, " ").trim();
  if (v.length > 1000) throw new UserError("Keep the ingredients under 1,000 characters", "ingredients");
  const r = await db.query(`update recipes set label_ingredients = $3 where id = $1 and company_id = $2 returning id`, [id, companyId, v || null]);
  if (!r.rows.length) throw new UserError("That card no longer exists");
}
