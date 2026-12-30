/** printing labels from the browser: a print window sized to the label, or PNGs for the Nelko phone app */
export const NELKO_DPI = 203;
export const svgUrl = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

/** opens a window with one label per page and prints it; returns a message when the window was blocked */
export function printLabels(svgs: string[], w: number, h: number): string | null {
  const win = window.open("", "_blank");
  if (!win) return "Your browser blocked the print window. Allow pop-ups for this site and try again.";
  win.document.write(`<!doctype html><html><head><title>Labels</title><style>
    @page { size: ${w}mm ${h}mm; margin: 0 }
    html, body { margin: 0; padding: 0 }
    img { display: block; width: ${w}mm; height: ${h}mm; break-after: page; page-break-after: always }
    img:last-child { break-after: auto; page-break-after: auto }
  </style></head><body>${svgs.map((s) => `<img alt="" src="${svgUrl(s)}">`).join("")}</body></html>`);
  win.document.close();
  win.addEventListener("load", () => { win.focus(); win.print(); });
  setTimeout(() => { try { win.focus(); win.print(); } catch { /* already printing */ } }, 800);
  return null;
}

/** a label as a PNG at the printer's resolution */
export async function labelPng(svg: string, w: number, h: number): Promise<Blob> {
  const img = new Image();
  img.src = svgUrl(svg);
  await img.decode();
  const c = document.createElement("canvas");
  c.width = Math.round((w / 25.4) * NELKO_DPI);
  c.height = Math.round((h / 25.4) * NELKO_DPI);
  const g = c.getContext("2d")!;
  g.imageSmoothingEnabled = false;
  g.fillStyle = "white";
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(img, 0, 0, c.width, c.height);
  return new Promise((r, no) => c.toBlob((b) => (b ? r(b) : no(new Error("no image"))), "image/png"));
}

/** shares the files on a phone (to the Nelko app), or downloads them on a computer */
export async function saveLabelFiles(files: File[]): Promise<void> {
  const nav = navigator as Navigator & { canShare?: (d: { files: File[] }) => boolean };
  if (nav.canShare?.({ files }) && /Android|iPhone|iPad/i.test(navigator.userAgent)) {
    try { await navigator.share({ files, title: "Labels" }); } catch { /* closed the share sheet */ }
    return;
  }
  for (const f of files) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(f);
    a.download = f.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
}
