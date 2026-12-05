"use server";
import { redirect } from "next/navigation";
import { getBaseDb } from "@/lib/db/client";
import { startCheckout } from "@/lib/payments/connect";
import { UserError } from "@/lib/services/lists";

/** the customer pressed Pay: off to Stripe Checkout on the business's own account */
export async function payInvoiceAction(token: string): Promise<{ message: string }> {
  let url: string;
  try {
    url = await startCheckout(await getBaseDb(), String(token).slice(0, 80));
  } catch (e) {
    if (e instanceof UserError) return { message: e.message };
    console.error(`checkout failed: ${(e as Error).message}`);
    return { message: "Couldn’t open the payment page just now. Nothing was charged. Try again in a minute." };
  }
  redirect(url);
}
