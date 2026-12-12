import { ImageResponse } from "next/og";
import { Stones } from "@/components/app/stones";

const SIZES = ["180.png", "192.png", "512.png"];

/** the home screen icon: square and edge to edge, because each phone rounds the corners its own way */
export async function GET(_: Request, { params }: { params: Promise<{ size: string }> }) {
  const { size } = await params;
  if (!SIZES.includes(size)) return new Response("not found", { status: 404 });
  const px = parseInt(size, 10);
  return new ImageResponse(<Stones unit={px / 32} square />, { width: px, height: px, headers: { "Cache-Control": "public, max-age=86400" } });
}
