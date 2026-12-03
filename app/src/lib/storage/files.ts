import "server-only";
import fs from "node:fs/promises";
import path from "node:path";

/**
 * Where uploaded files live. Two drivers, same three calls:
 *  - Supabase Storage (private bucket) when SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are set: your
 *    project, your keys, its public REST API. Downloads are short-lived signed URLs on Supabase's
 *    domain, so a file is never served from the app's own origin in production.
 *  - A local folder (.data/files, or FILES_DIR) otherwise: development and the e2e runs.
 * Paths are always `<company id>/<attachment id>`; the user's file name is only metadata.
 */
export type StoredFile = { bytes: Buffer; contentType: string };

const supa = () => {
  const url = process.env.SUPABASE_URL?.replace(/\/+$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return url && key ? { url, key, bucket: process.env.SUPABASE_BUCKET || "attachments" } : null;
};
const localDir = () => path.resolve(/* turbopackIgnore: true */ process.cwd(), process.env.FILES_DIR || path.join(".data", "files"));
const safe = (p: string) => {
  if (!/^[0-9a-f-]{36}\/[0-9a-f-]{36}$/.test(p)) throw new Error("bad storage path");
  return p;
};

export async function putFile(p: string, bytes: Buffer, contentType: string): Promise<void> {
  const s = supa();
  if (s) {
    const r = await fetch(`${s.url}/storage/v1/object/${s.bucket}/${safe(p)}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${s.key}`, "Content-Type": contentType, "x-upsert": "false" },
      body: new Uint8Array(bytes),
    });
    if (!r.ok) throw new Error(`storage upload failed: ${r.status} ${(await r.text()).slice(0, 200)}`);
    return;
  }
  const file = path.join(/* turbopackIgnore: true */ localDir(), safe(p));
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, bytes, { flag: "wx" });
}

/** a URL to redirect to (Supabase), or the bytes to stream (local) */
export async function readFile(p: string): Promise<{ redirect: string } | { bytes: Buffer }> {
  const s = supa();
  if (s) {
    const r = await fetch(`${s.url}/storage/v1/object/sign/${s.bucket}/${safe(p)}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${s.key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ expiresIn: 60 }),
    });
    if (!r.ok) throw new Error(`storage sign failed: ${r.status}`);
    const { signedURL } = (await r.json()) as { signedURL: string };
    return { redirect: `${s.url}/storage/v1${signedURL}` };
  }
  return { bytes: await fs.readFile(path.join(/* turbopackIgnore: true */ localDir(), safe(p))) };
}

export async function removeFile(p: string): Promise<void> {
  const s = supa();
  if (s) {
    await fetch(`${s.url}/storage/v1/object/${s.bucket}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${s.key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ prefixes: [safe(p)] }),
    });
    return;
  }
  await fs.rm(path.join(/* turbopackIgnore: true */ localDir(), safe(p)), { force: true });
}
