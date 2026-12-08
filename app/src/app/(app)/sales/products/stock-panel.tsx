import Link from "next/link";
import { appContext } from "@/lib/context";
import { stockHistory, stockSummary } from "@/lib/services/inventory";
import { TYPE_LABEL, txnHref } from "@/lib/util/txn-labels";
import { Amount, Card, Table, TBody, Td, Th, THead, Tr, formatDate } from "@/components/ui";
import { AdjustStock } from "./adjust-stock";

const qtyText = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 4 });

/** an inventory item's stock: on hand, value, average cost, the count form and its movements */
export async function StockPanel({ itemId }: { itemId: string }) {
  const { db, company, today } = await appContext();
  const [sum, history] = await Promise.all([stockSummary(db, company.id), stockHistory(db, company.id, itemId)]);
  const s = sum.get(itemId) ?? { qty: 0, value_cents: 0, avg_cents: 0 };
  return (
    <section aria-labelledby="stock-h" className="flex max-w-4xl flex-col gap-4">
      <h2 id="stock-h" className="text-lg font-semibold">Stock</h2>
      <div className="grid gap-4 sm:grid-cols-3">
        <Card title="On hand"><p className={`num text-xl font-bold ${s.qty < 0 ? "text-danger" : ""}`}>{qtyText(s.qty)}</p></Card>
        <Card title="Value"><Amount cents={s.value_cents} className="text-xl font-bold" /></Card>
        <Card title="Average cost"><Amount cents={s.avg_cents} className="text-xl font-bold" /></Card>
      </div>
      <AdjustStock id={itemId} current={s.qty} today={today} />
      {history.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-border bg-bg">
          <Table>
            <caption className="sr-only">Stock movements, newest first</caption>
            <THead><tr><Th>Date</Th><Th>Transaction</Th><Th numeric>In or out</Th><Th numeric>On hand</Th></tr></THead>
            <TBody>
              {history.slice(0, 50).map((h, n) => (
                <Tr key={`${h.id}-${n}`}>
                  <Td className="num">{formatDate(h.txn_date)}</Td>
                  <Td>
                    {h.txn_type === "inventory_adjustment"
                      ? TYPE_LABEL[h.txn_type]
                      : <Link href={txnHref(h.txn_type, h.id)} className="text-accent underline-offset-2 hover:underline">{TYPE_LABEL[h.txn_type] ?? h.txn_type}{h.doc_number ? ` ${h.doc_number}` : ""}</Link>}
                    {h.contact && <span className="text-muted"> · {h.contact}</span>}
                  </Td>
                  <Td numeric className={h.qty < 0 ? "text-danger" : ""}>{h.qty > 0 ? "+" : ""}{qtyText(h.qty)}</Td>
                  <Td numeric>{qtyText(h.onHand)}</Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        </div>
      )}
    </section>
  );
}
