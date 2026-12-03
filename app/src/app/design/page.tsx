import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Gallery } from "./gallery";

export const metadata: Metadata = { title: "Design system" };

/** dev-only design system gallery (replica-design). Hidden in production builds. */
export default function DesignPage() {
  if (process.env.NODE_ENV === "production" && !process.env.SHOW_DESIGN_GALLERY) notFound();
  return <Gallery />;
}
