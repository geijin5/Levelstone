import Link from "next/link";
import { EmptyState, buttonStyles } from "@/components/ui";
import { PageBody } from "./page-header";

/**
 * Not-found for records looked up inside a streamed (Suspense) part of a page. Calling notFound()
 * there works, but React reports the switch to client rendering as an error in the console on every
 * stale or mistyped link. This renders the same answer without that.
 */
export function Missing({ what, back, body, title }: { what: string; back: { href: string; label: string }; body?: string; title?: string }) {
  return (
    <PageBody>
      <meta name="robots" content="noindex" />
      <EmptyState
        title={title ?? "This page could not be found"}
        body={body ?? `That ${what} doesn't exist in these books. It may have been deleted, or the link may be wrong.`}
        action={<Link href={back.href} className={buttonStyles({ variant: "secondary" })}>{back.label}</Link>}
      />
    </PageBody>
  );
}

/** a signed-in member whose role can't do this (the server refuses too; this explains it) */
export function NoAccess({ what, back = { href: "/", label: "Home" } }: { what: string; back?: { href: string; label: string } }) {
  return (
    <PageBody>
      <EmptyState
        title="Your role can't do this"
        body={`Your role in these books doesn't let you ${what}. An admin can change your role under Settings, Members.`}
        action={<Link href={back.href} className={buttonStyles({ variant: "secondary" })}>{back.label}</Link>}
      />
    </PageBody>
  );
}
