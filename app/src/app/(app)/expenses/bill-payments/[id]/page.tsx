import { Suspense } from "react";
import { PurchaseView } from "@/components/app/purchase-view";
import { PageBody, TableSkeleton } from "@/components/app/page-header";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ saved?: string }> };

async function View({ params, searchParams }: Props) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  return <PurchaseView id={id} expect="bill_payment" saved={sp.saved === "1"} />;
}

export default function Page(props: Props) {
  return <Suspense fallback={<PageBody><TableSkeleton /></PageBody>}><View {...props} /></Suspense>;
}
