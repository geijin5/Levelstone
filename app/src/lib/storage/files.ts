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

/** a stored file's bytes, read on the server (for small files the server itself uses, like a logo) */
export async function readBytes(p: string): Promise<Buffer> {
  const s = supa();
  if (s) {
    const r = await fetch(`${s.url}/storage/v1/object/authenticated/${s.bucket}/${safe(p)}`, {
      headers: { Authorization: `Bearer ${s.key}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (!r.ok) throw new Error(`storage read failed: ${r.status}`);
    return Buffer.from(await r.arrayBuffer());
  }
  return fs.readFile(path.join(/* turbopackIgnore: true */ localDir(), safe(p)));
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

/** true when files go to Supabase Storage; false for the local folder */
export const usesSupabase = () => !!supa();

/**
 * Where the browser sends a file's bytes itself. Supabase: a signed upload URL on your project
 * (valid two hours, one object, no overwrite), so the app's request size limit never applies.
 * Local folder: the app's own upload route, checked against the row's one-time token.
 */
export async function signUpload(p: string, localUrl: string): Promise<{ url: string; method: "PUT"; headers: Record<string, string> }> {
  const s = supa();
  if (!s) return { url: localUrl, method: "PUT", headers: {} };
  const r = await fetch(`${s.url}/storage/v1/object/upload/sign/${s.bucket}/${safe(p)}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${s.key}`, "Content-Type": "application/json", "x-upsert": "false" },
    body: "{}",
  });
  if (!r.ok) throw new Error(`storage sign upload failed: ${r.status} ${(await r.text()).slice(0, 200)}`);
  const { url } = (await r.json()) as { url: string };
  return { url: `${s.url}/storage/v1${url}`, method: "PUT", headers: { "x-upsert": "false" } };
}

/** the first 8 KB and the total size of a stored file, or null if nothing is there */
export async function peekFile(p: string): Promise<{ head: Buffer; size: number } | null> {
  const s = supa();
  if (s) {
    const r = await fetch(`${s.url}/storage/v1/object/authenticated/${s.bucket}/${safe(p)}`, {
      headers: { Authorization: `Bearer ${s.key}`, Range: "bytes=0-8191" },
    });
    if (r.status === 400 || r.status === 404) return null;
    if (!r.ok) throw new Error(`storage read failed: ${r.status}`);
    const head = Buffer.from(await r.arrayBuffer()).subarray(0, 8192);
    // 206 carries "bytes 0-8191/<total>"; a small file may come back whole with 200
    const total = Number(r.headers.get("content-range")?.split("/")[1]);
    return { head, size: Number.isFinite(total) && total > 0 ? total : head.length };
  }
  const file = path.join(/* turbopackIgnore: true */ localDir(), safe(p));
  const st = await fs.stat(file).catch(() => null);
  if (!st) return null;
  const h = await fs.open(file, "r");
  try {
    const head = Buffer.alloc(Math.min(8192, st.size));
    await h.read(head, 0, head.length, 0);
    return { head, size: st.size };
  } finally {
    await h.close();
  }
}

/** local folder only: write a request body to the file, refusing anything past `max` bytes */
export async function writeLocal(p: string, body: ReadableStream<Uint8Array>, max: number): Promise<number> {
  const file = path.join(/* turbopackIgnore: true */ localDir(), safe(p));
  await fs.mkdir(path.dirname(file), { recursive: true });
  const h = await fs.open(file, "wx");
  let n = 0;
  try {
    const reader = body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      n += value.length;
      if (n > max) {
        await reader.cancel();
        throw new Error("too large");
      }
      await h.write(value);
    }
  } catch (e) {
    await h.close();
    await fs.rm(file, { force: true });
    throw e;
  }
  await h.close();
  return n;
}
