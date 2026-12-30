"use server";
import { revalidatePath } from "next/cache";
import type { z } from "zod";
import { actionContext } from "@/lib/context";
import { toResult, type ActionResult } from "@/lib/actions/result";
import { cardsFromStock, deleteRecipe, removeRecipePhoto, saveRecipe, setRecipeActive, setRecipePhoto, type recipeInput, saveLabelIngredients } from "@/lib/services/recipes";
import { UserError } from "@/lib/services/lists";
import { saveRecipeCost, type costInput, setRecipePrice } from "@/lib/services/recipe-costs";

const run = async <T,>(fn: () => Promise<T>): Promise<ActionResult<T>> => {
  try { const data = await fn(); revalidatePath("/recipes", "layout"); return { ok: true, data }; } catch (e) { return toResult(e); }
};
export async function saveRecipeAction(id: string | null, input: z.input<typeof recipeInput>): Promise<ActionResult<string>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); return saveRecipe(db, companyId, id, input); });
}
export async function setRecipeActiveAction(id: string, active: boolean): Promise<ActionResult<undefined>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); await setRecipeActive(db, companyId, id, active); return undefined; });
}
export async function deleteRecipeAction(id: string): Promise<ActionResult<undefined>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); await deleteRecipe(db, companyId, id); return undefined; });
}
export async function recipePhotoAction(id: string, form: FormData): Promise<ActionResult<undefined>> {
  return run(async () => {
    const { db, companyId } = await actionContext("write");
    const f = form.get("photo");
    if (!(f instanceof File)) throw new UserError("Choose a photo", "photo");
    await setRecipePhoto(db, companyId, id, new Uint8Array(await f.arrayBuffer()), f.name);
    return undefined;
  });
}
export async function removeRecipePhotoAction(id: string): Promise<ActionResult<undefined>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); await removeRecipePhoto(db, companyId, id); return undefined; });
}
export async function cardsFromStockAction(): Promise<ActionResult<number>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); return cardsFromStock(db, companyId); });
}

export async function saveRecipeCostAction(id: string, input: z.input<typeof costInput>): Promise<ActionResult<undefined>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); await saveRecipeCost(db, companyId, id, input); return undefined; });
}
export async function setRecipePriceAction(id: string, priceCents: number): Promise<ActionResult<undefined>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); await setRecipePrice(db, companyId, id, priceCents); return undefined; });
}
export async function saveLabelIngredientsAction(id: string, text: string): Promise<ActionResult<undefined>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); await saveLabelIngredients(db, companyId, id, text); return undefined; });
}
