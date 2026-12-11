import type { Metadata } from "next";
import { Suspense } from "react";
import { TxnView } from "@/components/app/txn-view";
import { TableSkeleton, PageBody } from "@/components/app/page-header";

export const metadata: Metadata = { title: "Estimate" };

async function View({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ saved?: string }> }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  return <TxnView id={id} expect="estimate" saved={sp.saved === "1"} />;
}

export default function EstimatePage(props: { params: Promise<{ id: string }>; searchParams: Promise<{ saved?: string }> }) {
  return <Suspense fallback={<PageBody><TableSkeleton /></PageBody>}><View {...props} /></Suspense>;
}
