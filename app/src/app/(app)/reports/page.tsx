import type { Metadata } from "next";
import Link from "next/link";
import { Card } from "@/components/ui";
import { PageBody, PageHeader } from "@/components/app/page-header";
import { REPORTS } from "@/lib/reports-catalog";

export const metadata: Metadata = { title: "Reports" };



export default function ReportsPage() {
  return (
    <>
      <PageHeader title="Reports" description="Numbers from your books, for any period" />
      <PageBody className="flex flex-col gap-8">
        {REPORTS.map((g) => (
          <section key={g.group} aria-labelledby={g.group}>
            <h2 id={g.group} className="mb-3 text-sm font-semibold text-muted">{g.group}</h2>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {g.items.map((r) => (
                <Link key={r.key} href={r.href ?? `/reports/${r.key}`} className="group rounded-lg focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none">
                  <Card className="h-full group-hover:border-border-strong">
                    <p className="font-semibold text-accent group-hover:underline">{r.title}</p>
                    <p className="mt-1 text-sm text-muted">{r.about}</p>
                    {!r.built && <p className="mt-2 text-xs text-muted">Coming in a later build</p>}
                  </Card>
                </Link>
              ))}
            </div>
          </section>
        ))}
      </PageBody>
    </>
  );
}
