import { connection } from "next/server";
import { getBaseDb } from "@/lib/db/client";

/** for Docker's health check and uptime monitors: up, and the database answers */
export async function GET() {
  await connection();
  try {
    await (await getBaseDb()).query(`select 1`);
    return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ ok: false }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
