import Link from "next/link";
import { EmptyState, buttonStyles } from "@/components/ui";
import { PageBody } from "./page-header";

/**
 * Not-found for records looked up inside a streamed (Suspense) part of a page. Calling notFound()
 * there works, but React reports the switch to client rendering as an error in the console on every
 * stale or mistyped link. This renders the same answer without that.
 */
export function Missing({ what, back, body }: { what: string; back: { href: string; label: string }; body?: string }) {
  return (
    <PageBody>
      <meta name="robots" content="noindex" />
      <EmptyState
        title="This page could not be found"
        body={body ?? `That ${what} doesn't exist in these books. It may have been deleted, or the link may be wrong.`}
        action={<Link href={back.href} className={buttonStyles({ variant: "secondary" })}>{back.label}</Link>}
      />
    </PageBody>
  );
}
