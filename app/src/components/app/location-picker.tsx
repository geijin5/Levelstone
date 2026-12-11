import { appContext } from "@/lib/context";
import { locationChoices } from "@/lib/services/locations";
import { LocationSelect } from "./location-select";

/** which location a transaction belongs to, on its page; nothing at all until there are locations */
export async function LocationPicker({ transactionId, canWrite }: { transactionId: string; canWrite: boolean }) {
  const { db, company } = await appContext();
  const { current, locations } = await locationChoices(db, company.id, transactionId);
  if (!locations.length) return null;
  return <LocationSelect transactionId={transactionId} current={current} locations={locations} canWrite={canWrite} />;
}
