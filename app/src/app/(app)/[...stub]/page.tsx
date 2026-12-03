import { Suspense } from "react";
import Link from "next/link";
import { Missing } from "@/components/app/missing";
import { Hammer } from "lucide-react";
import { EmptyState, buttonStyles } from "@/components/ui";
import { PageBody, PageHeader } from "@/components/app/page-header";
import { SCREENS, screenForPath } from "@/lib/screens";

/** Every screen in the recon inventory has a route. Unbuilt ones land here with what they will do. */
export function generateStaticParams() {
  return SCREENS.filter((s) => !s.built && !s.path.includes("[") && s.path !== "/").map((s) => ({ stub: s.path.slice(1).split("/") }));
}

async function Stub({ params }: { params: Promise<{ stub: string[] }> }) {
  const { stub } = await params;
  const screen = screenForPath("/" + stub.join("/"));
  if (!screen || screen.built) return <Missing what="page" back={{ href: "/", label: "Back to home" }} body="There’s nothing at this address. Check the link, or use the menu to find what you need." />;
  return (
    <>
      <PageHeader title={screen.title} description={screen.purpose} />
      <PageBody>
        <EmptyState
          icon={<Hammer />}
          title="Not built yet"
          body={`${screen.id} is planned for milestone ${screen.milestone}. Until then, nothing here touches your books.`}
          action={<Link href="/" className={buttonStyles({ variant: "secondary" })}>Back to home</Link>}
        />
      </PageBody>
    </>
  );
}

export default function StubPage({ params }: { params: Promise<{ stub: string[] }> }) {
  return (
    <Suspense>
      <Stub params={params} />
    </Suspense>
  );
}
