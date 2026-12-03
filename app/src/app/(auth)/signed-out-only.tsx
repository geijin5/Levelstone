import { redirect } from "next/navigation";
import { connection } from "next/server";
import { currentUser } from "@/lib/auth/session";

/** someone already signed in who opens /sign-in or /sign-up goes to their books */
export async function SignedOutOnly({ children }: { children: React.ReactNode }) {
  await connection();
  if (await currentUser()) redirect("/");
  return <>{children}</>;
}
