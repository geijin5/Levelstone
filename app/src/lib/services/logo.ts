import "server-only";
import { randomUUID } from "node:crypto";
import { PDFDocument } from "pdf-lib";
import type { Queryable } from "@/lib/db/core";
import { putFile, readBytes, removeFile } from "@/lib/storage/files";
import { sniff } from "@/lib/util/file-kind";
import { UserError } from "./lists";

/**
 * The business's logo: shown on its invoice emails, PDFs and the customer's invoice page.
 * PNG or JPEG only, because those are what both the PDF and every email client can show.
 * Stored like attachments, at `<company id>/<random id>`; companies.logo_path points to it.
 */
export const LOGO_MAX_BYTES = 500 * 1024;
export const LOGO_ACCEPT = ".png,.jpg,.jpeg,image/png,image/jpeg";
export type Logo = { bytes: Uint8Array; mime: "image/png" | "image/jpeg" };

/** checks the file is a PNG or JPEG the PDF can draw; returns its type */
export async function checkLogo(bytes: Uint8Array, name = ""): Promise<Logo["mime"]> {
  if (bytes.length === 0) throw new UserError("That file is empty", "logo");
  if (bytes.length > LOGO_MAX_BYTES) throw new UserError("The logo must be 500 KB or smaller. Try a smaller PNG or JPEG.", "logo");
  const mime = sniff(name, bytes.subarray(0, 8192));
  if (mime !== "image/png" && mime !== "image/jpeg") throw new UserError("Use a PNG or JPEG image for the logo", "logo");
  try {
    const pdf = await PDFDocument.create();
    await (mime === "image/png" ? pdf.embedPng(bytes) : pdf.embedJpg(bytes));
  } catch {
    throw new UserError("That image couldn't be read. Save it again as a PNG or JPEG and try again.", "logo");
  }
  return mime;
}

/** stores a new logo and replaces the old one. Admins only: RLS lets nobody else update the company. */
export async function saveCompanyLogo(db: Queryable, companyId: string, file: { bytes: Uint8Array; name?: string }): Promise<void> {
  const mime = await checkLogo(file.bytes, file.name);
  const prev = await db.query<{ logo_path: string | null }>(`select logo_path from companies where id = $1`, [companyId]);
  if (!prev.rows[0]) throw new UserError("Only an admin can change the logo");
  const p = `${companyId}/${randomUUID()}`;
  await putFile(p, Buffer.from(file.bytes), mime);
  const r = await db.query(`update companies set logo_path = $2 where id = $1 returning id`, [companyId, p]).catch(async (e) => {
    await removeFile(p).catch(() => {});
    throw e;
  });
  if (!r.rows.length) {
    await removeFile(p).catch(() => {});
    throw new UserError("Only an admin can change the logo");
  }
  const old = prev.rows[0].logo_path;
  if (old && old !== p) await removeFile(old).catch(() => {});
}

export async function removeCompanyLogo(db: Queryable, companyId: string): Promise<void> {
  const prev = await db.query<{ logo_path: string | null }>(`select logo_path from companies where id = $1`, [companyId]);
  const r = await db.query(`update companies set logo_path = null where id = $1 returning id`, [companyId]);
  if (!r.rows.length) throw new UserError("Only an admin can change the logo");
  const old = prev.rows[0]?.logo_path;
  if (old) await removeFile(old).catch(() => {});
}

/**
 * The logo's bytes, or null when there's none. A logo that can't be read is left out rather than
 * stopping an invoice from going out: it's decoration, the invoice is what matters.
 */
export async function loadLogo(logoPath: string | null | undefined): Promise<Logo | null> {
  if (!logoPath) return null;
  try {
    const bytes = new Uint8Array(await readBytes(logoPath));
    const mime = sniff("", bytes.subarray(0, 8192));
    if (mime !== "image/png" && mime !== "image/jpeg") return null;
    return { bytes, mime };
  } catch (e) {
    console.error(`logo could not be read: ${(e as Error).message}`);
    return null;
  }
}

/** for showing the logo on a page without another route: a data: URL of the image */
export const logoDataUrl = (l: Logo) => `data:${l.mime};base64,${Buffer.from(l.bytes).toString("base64")}`;
