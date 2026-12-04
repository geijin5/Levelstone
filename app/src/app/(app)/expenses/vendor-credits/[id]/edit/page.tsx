import type { Metadata } from "next";
import { Suspense } from "react";
import { EditPurchase } from "../../../edit-purchase";

export const metadata: Metadata = { title: "Edit vendor credit" };

async function Loaded({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <EditPurchase id={id} kind="credit" />;
}

export default function Page(props: { params: Promise<{ id: string }> }) {
  return <Suspense fallback={<div aria-busy="true" className="h-[60dvh] animate-pulse bg-surface" />}><Loaded {...props} /></Suspense>;
}
