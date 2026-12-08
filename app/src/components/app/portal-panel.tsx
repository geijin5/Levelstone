import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { appUrl } from "@/lib/auth/session";
import { getPortal } from "@/lib/services/portal";
import { PortalControls } from "./portal-controls";

/** on a customer's page: their portal link, to copy, email, renew or turn off */
export async function PortalPanel({ customerId, defaultTo }: { customerId: string; defaultTo: string }) {
  const { db, company } = await appContext();
  const p = await getPortal(db, company.id, customerId, appUrl());
  return <PortalControls customerId={customerId} defaultTo={defaultTo} portal={p} canWrite={can(company.role, "write")} />;
}
