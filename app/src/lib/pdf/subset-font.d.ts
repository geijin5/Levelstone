declare module "subset-font" {
  /** cuts a font down to the glyphs `text` needs (HarfBuzz hb-subset) */
  export default function subsetFont(
    font: Buffer | Uint8Array,
    text: string,
    opts?: { targetFormat?: "truetype" | "woff" | "woff2" | "sfnt" },
  ): Promise<Buffer>;
}
