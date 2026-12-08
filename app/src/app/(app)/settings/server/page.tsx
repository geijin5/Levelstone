import type { Metadata } from "next";
import { Suspense } from "react";
import { appContext } from "@/lib/context";
import { serverSetupFor } from "@/lib/services/server-request";
import { progress } from "@/lib/services/server-setup";
import { Banner } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { ServerSteps } from "./server-steps";

export const metadata: Metadata = { title: "Server setup" };

async function Loaded() {
  const { user } = await appContext();
  const setup = await serverSetupFor(user);
  if (!setup) return <Banner tone="info" title="Nothing to set up here">This page is for the owner of a self-hosted server.</Banner>;
  const p = progress(setup.steps);
  return <ServerSteps steps={setup.steps} done={p.done} total={p.total} dismissed={setup.dismissed} />;
}

export default function ServerSetupPage() {
  return (
    <>
      <PageHeader title="Server setup" description="Everything this server needs, checked live. Only you, the server’s owner, see this." />
      <PageBody><Suspense fallback={<TableSkeleton rows={8} />}><Loaded /></Suspense></PageBody>
    </>
  );
}
