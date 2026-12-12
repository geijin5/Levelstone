import { connection } from "next/server";
import { currentUser } from "@/lib/auth/session";
import { IdleTimer } from "./idle-timer";

/** put inside <Suspense> on every signed-in layout: signs this browser out after inactivity */
export async function IdleGuard() {
  await connection();
  const user = await currentUser();
  return user && user.idleMinutes > 0 ? <IdleTimer key={user.idleMinutes} minutes={user.idleMinutes} /> : null;
}
