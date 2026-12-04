import type { Metadata } from "next";
import { Suspense } from "react";
import { EditSale } from "../../../edit-sale";

export const metadata: Metadata = { title: "Edit credit memo" };

async function Loaded({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <EditSale id={id} kind="credit" />;
}

export default function Page(props: { params: Promise<{ id: string }> }) {
  return <Suspense fallback={<div aria-busy="true" className="h-[60dvh] animate-pulse bg-surface" />}><Loaded {...props} /></Suspense>;
}
