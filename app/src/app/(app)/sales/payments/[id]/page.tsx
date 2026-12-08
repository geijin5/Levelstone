import { Suspense } from "react";
import { TxnView, type ReceiptOutcome } from "@/components/app/txn-view";
import { TableSkeleton, PageBody } from "@/components/app/page-header";

type SP = Promise<{ saved?: string; receipt?: string }>;
const RECEIPT = new Set(["sent", "failed", "no_email", "already_sent"]);

async function View({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SP }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const receipt = RECEIPT.has(sp.receipt ?? "") ? (sp.receipt as ReceiptOutcome) : null;
  return <TxnView id={id} expect="payment" saved={sp.saved === "1"} receipt={receipt} />;
}

export default function PaymentPage(props: { params: Promise<{ id: string }>; searchParams: SP }) {
  return <Suspense fallback={<PageBody><TableSkeleton /></PageBody>}><View {...props} /></Suspense>;
}
