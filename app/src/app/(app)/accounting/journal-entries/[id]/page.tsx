import { Suspense } from "react";
import { JournalView } from "@/components/app/journal-view";
import { PageBody, TableSkeleton } from "@/components/app/page-header";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ saved?: string }> };

async function View({ params, searchParams }: Props) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  return <JournalView id={id} expect="journal_entry" saved={sp.saved === "1"} />;
}

export default function Page(props: Props) {
  return <Suspense fallback={<PageBody><TableSkeleton /></PageBody>}><View {...props} /></Suspense>;
}
