import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { getSalesTaxSettings, taxSetup, FREQUENCIES } from "@/lib/services/sales-tax";
import { Card, formatDate } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { AddAgency, AgencyTools, CodeForm, RateRow, TaxSettings } from "./controls";

export const metadata: Metadata = { title: "Sales tax setup" };
const link = "text-accent underline underline-offset-2";

async function Body() {
  const { db, company, today } = await appContext();
  const canWrite = can(company.role, "write"), canManage = can(company.role, "manage_company");
  const [setup, settings] = await Promise.all([taxSetup(db, company.id), getSalesTaxSettings(db, company.id)]);
  const activeCodes = setup.codes.filter((c) => c.active && c.parts.length);
  const rateOptions = setup.agencies.filter((a) => a.active).flatMap((a) => a.rates.filter((r) => r.active).map((r) => ({ id: r.id, label: `${a.name}: ${r.name} (${r.percent}%)` })));
  const combined = setup.codes.filter((c) => c.parts.length > 1 || (c.parts.length === 1 && c.parts[0].name !== c.name));
  return (
    <div className="flex flex-col gap-6">
      <Card title="Sales tax">
        {setup.agencies.length === 0 && !settings.enabled
          ? <p className="max-w-2xl text-sm text-muted">Add the agency you collect sales tax for, and its rate, below. Then turn sales tax on here. Until then, invoices and receipts charge none.</p>
          : <TaxSettings key={`${settings.enabled}${settings.defaultCodeId}${settings.taxShipping}`} initial={settings} codes={activeCodes} canManage={canManage} />}
        {settings.enabled && <p className="mt-4 text-sm"><Link className={link} href="/taxes">See what you owe</Link> and record payments to each agency.</p>}
      </Card>

      {setup.agencies.map((a) => (
        <Card key={a.id} title={a.active ? a.name : `${a.name} (not in use)`}>
          <div className="flex flex-col gap-4 text-sm">
            <dl className="grid gap-3 sm:grid-cols-3">
              <div><dt className="text-muted">Files</dt><dd>{FREQUENCIES[a.frequency]}</dd></div>
              <div><dt className="text-muted">Collecting since</dt><dd>{formatDate(a.startDate)}</dd></div>
              <div><dt className="text-muted">Owed in your books</dt><dd><Link className={link} href={`/accounting/accounts/${a.accountId}/register`}>{a.account}</Link></dd></div>
            </dl>
            <div>
              <h3 className="font-semibold">Rates</h3>
              <ul className="divide-y divide-border">
                {a.rates.map((r) => <RateRow key={r.id} agencyId={a.id} r={r} canWrite={canWrite} />)}
                {a.active && <RateRow key={`new-${a.rates.length}`} agencyId={a.id} r={null} canWrite={canWrite} />}
              </ul>
            </div>
            <AgencyTools key={`${a.name}${a.frequency}${a.startDate}${a.active}`} a={a} canWrite={canWrite} />
          </div>
        </Card>
      ))}

      {canWrite && (setup.agencies.length === 0 ? (
        <Card title="Add the agency you collect for">
          <p className="mb-4 max-w-2xl text-sm text-muted">Usually your state’s revenue department. If your city or county tax is filed separately, add it as its own agency afterwards and combine the rates below.</p>
          <AddAgency first today={today} />
        </Card>
      ) : <AddAgency key={setup.agencies.length} first={false} today={today} />)}

      {setup.agencies.length > 0 && (
        <Card title="Combined rates">
          <div className="flex flex-col gap-4 text-sm">
            <p className="max-w-2xl text-muted">Each rate above can be chosen on a sale on its own. When a sale is taxed by more than one agency at once (state plus county, say), combine their rates here and choose the combination instead. Each part still goes to its own agency.</p>
            {combined.length > 0 && (
              <ul className="divide-y divide-border">
                {combined.map((c) => (
                  <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span className={c.active ? "" : "text-muted line-through"}>
                      <span className="font-semibold">{c.name}</span> <span className="num text-muted">{c.percent}%</span>
                      <span className="block text-xs text-muted">{c.parts.map((p) => `${p.agency} ${p.name} ${p.percent}%`).join(" + ")}</span>
                    </span>
                    <CodeForm code={c} rates={rateOptions} canWrite={canWrite} />
                  </li>
                ))}
              </ul>
            )}
            {rateOptions.length > 1 && <CodeForm code={null} rates={rateOptions} canWrite={canWrite} />}
          </div>
        </Card>
      )}
      <p className="text-xs text-muted">Levelstone works out the tax and keeps track of what you owe. It doesn’t know your state’s rules or file returns for you; check rates and what’s taxable with your state.</p>
    </div>
  );
}

export default function SalesTaxSetupPage() {
  return (
    <>
      <PageHeader title="Sales tax setup" description="Who you collect sales tax for, and at what rates" />
      <PageBody className="flex max-w-4xl flex-col gap-6">
        <Suspense fallback={<TableSkeleton rows={6} />}><Body /></Suspense>
      </PageBody>
    </>
  );
}
