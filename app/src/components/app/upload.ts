import { MAX_BYTES, UNSUPPORTED, sniff } from "@/lib/util/file-kind";

export type Sent = { id: string; error?: undefined } | { id?: undefined; error: string };

// with no session the server redirects to sign-in; a followed POST would land on a page that
// only takes GET, so stop at the redirect and treat it as "signed out"
const signedOut = (r: Response) => r.type === "opaqueredirect" || r.redirected || r.url.includes("/sign-in");
const errorOf = async (r: Response, fallback: string) => ((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? fallback;

/** PUT the bytes with progress; resolves to an error message, or null */
function put(url: string, headers: Record<string, string>, file: File, onProgress?: (fraction: number) => void): Promise<string | null> {
  return new Promise((resolve) => {
    const x = new XMLHttpRequest();
    x.open("PUT", url);
    for (const [k, v] of Object.entries(headers)) x.setRequestHeader(k, v);
    x.setRequestHeader("Content-Type", file.type || "application/octet-stream");
    x.upload.onprogress = (e) => { if (e.lengthComputable) onProgress?.(e.loaded / e.total); };
    x.onload = () => {
      if (x.status >= 200 && x.status < 300) return resolve(null);
      let msg: string | null = null;
      try { msg = (JSON.parse(x.responseText) as { error?: string; message?: string }).error ?? null; } catch {}
      resolve(msg ?? "The file wasn't saved. Try again.");
    };
    x.onerror = () => resolve("Couldn't reach the server. Check your connection and try again.");
    x.send(file);
  });
}

/**
 * Send one file: ask for an upload address, send the bytes there directly (your storage bucket
 * in production, so size isn't limited by the app's request cap), then have the app check it.
 * `transactionId` attaches it as it finishes; without one it waits under Attachments (or for the
 * form being filled in to be saved).
 */
export async function sendFile(file: File, transactionId: string | null, onProgress?: (fraction: number) => void): Promise<Sent> {
  if (file.size === 0) return { error: "That file is empty" };
  if (file.size > MAX_BYTES) return { error: "That file is larger than 25 MB" };
  if (!sniff(file.name, new Uint8Array(await file.slice(0, 8192).arrayBuffer()))) return { error: UNSUPPORTED };
  try {
    const s = await fetch("/api/attachments/start", {
      redirect: "manual",
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: file.name, size: file.size, transactionId }),
    });
    if (signedOut(s)) return { error: "You were signed out. Sign in and try again." };
    if (!s.ok) return { error: await errorOf(s, "The file wasn't saved. Try again.") };
    const { id, upload } = (await s.json()) as { id: string; upload: { url: string; headers: Record<string, string> } };
    const sent = await put(upload.url, upload.headers, file, onProgress);
    if (sent) return { error: sent };
    const f = await fetch(`/api/attachments/${id}/finish`, {
      redirect: "manual",
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ transactionId }),
    });
    if (signedOut(f)) return { error: "You were signed out. Sign in and try again." };
    if (!f.ok) return { error: await errorOf(f, "The file wasn't saved. Try again.") };
    return { id };
  } catch {
    return { error: "Couldn't reach the server. Check your connection and try again." };
  }
}
