import { actionContext } from "@/lib/context";
import { renderDocPdf } from "@/lib/pdf/invoice";
import { getDocStyle } from "@/lib/services/doc-style";
import { loadLogo } from "@/lib/services/logo";
import { fmtAddress } from "@/lib/services/sales";

/** a made-up invoice in the saved style, to see how it looks */
export async function GET() {
  const { db, company } = await actionContext("read");
  const co = (await db.query<{ address: Record<string, string>; email: string | null; phone: string | null; logo_path: string | null }>(
    `select address, settings->>'email' as email, settings->>'phone' as phone, logo_path from companies where id = $1`, [company.id],
  )).rows[0];
  const pdf = await renderDocPdf({
    kind: "Invoice", number: "1001", date: "12/01/2026", dueDate: "12/31/2026", terms: "Net 30",
    company: { name: company.name, address: fmtAddress(co.address), email: co.email, phone: co.phone, logo: await loadLogo(co.logo_path) },
    customer: { name: "Sample Customer", address: ["12 Main St", "Springfield, IL 62701"] },
    lines: [
      { description: "Propane refill, 100 lb cylinder", qty: "2", rate: "$89.00", amount: "$178.00" },
      { description: "Delivery", qty: "1", rate: "$25.00", amount: "$25.00" },
    ],
    total: "$203.00", balance: "$203.00", message: "Thank you for your business.", style: await getDocStyle(db, company.id),
  });
  return new Response(Buffer.from(pdf), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="Sample-invoice.pdf"`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
}
