import { RECEIPT_READ_MAX } from "./limits";

/**
 * What to send for reading: a PDF as it is, a photo made smaller (browser only). Phone photos are
 * many times larger than reading needs. Null when the browser can't open it, or it's too big.
 */
export async function forReading(file: File): Promise<Blob | null> {
  if (file.type === "application/pdf") return file.size <= RECEIPT_READ_MAX ? file : null;
  try {
    const img = await createImageBitmap(file, { imageOrientation: "from-image" });
    const k = Math.min(1, 2000 / Math.max(img.width, img.height));
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(img.width * k));
    c.height = Math.max(1, Math.round(img.height * k));
    c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
    img.close();
    const b = await new Promise<Blob | null>((r) => c.toBlob(r, "image/jpeg", 0.85));
    return b && b.size <= RECEIPT_READ_MAX ? b : null;
  } catch {
    return null;
  }
}
