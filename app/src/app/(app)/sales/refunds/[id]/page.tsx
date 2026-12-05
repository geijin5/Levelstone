import { Suspense } from "react";
import { TxnView } from "@/components/app/txn-view";
import { TableSkeleton, PageBody } from "@/components/app/page-header";

async function View({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ saved?: string }> }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  return <TxnView id={id} expect="refund_receipt" saved={sp.saved === "1"} />;
}

export default function RefundPage(props: { params: Promise<{ id: string }>; searchParams: Promise<{ saved?: string }> }) {
  return <Suspense fallback={<PageBody><TableSkeleton /></PageBody>}><View {...props} /></Suspense>;
}
