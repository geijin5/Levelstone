import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { appContext } from "@/lib/context";
import { listStock } from "@/lib/services/stock";
import { EmptyState, buttonStyles } from "@/components/ui";
import { PageBody, PageHeader } from "@/components/app/page-header";
import { LabelPrinter } from "./label-printer";

export const metadata: Metadata = { title: "Print labels" };
type SP = Promise<{ item?: string }>;

async function Loaded({ searchParams }: { searchParams: SP }) {
  const { db, company, today } = await appContext();
  const [{ item }, rows] = await Promise.all([searchParams, listStock(db, company.id)]);
  const items = rows.filter((r) => r.codes.length).map((r) => ({ id: r.id, name: r.name, madeHere: r.made_here, shelfDays: r.shelf_days, codes: r.codes.map((c) => ({ code: c.code, label: c.label })) }));
  if (!items.length) return <EmptyState title="Nothing to label yet" body="Add an item you label yourself, like an ice cream flavor, and it gets a barcode to print." action={<Link href="/stock/new" className={buttonStyles()}>Add an item</Link>} />;
  return <LabelPrinter items={items} today={today} preselect={item ?? null} />;
}

export default function LabelsPage({ searchParams }: { searchParams: SP }) {
  return (
    <>
      <PageHeader title="Print labels" description={<>Barcode labels for your Nelko printer: one on each tub, jug or box, scanned when it comes in or goes out. <Link href="/stock/labels/take-home" className="underline">Take-home pint labels</Link></>} />
      <PageBody><Suspense><Loaded searchParams={searchParams} /></Suspense></PageBody>
    </>
  );
}
