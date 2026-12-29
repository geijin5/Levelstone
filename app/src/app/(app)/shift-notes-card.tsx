import { appContext } from "@/lib/context";
import { listLocations } from "@/lib/services/locations";
import { openNotes } from "@/lib/services/shift-notes";
import { Card } from "@/components/ui";
import { ShiftNotes } from "./shift-notes";

/** Home: the shift notes, for the owner too */
export async function ShiftNotesCard() {
  const { db, company, user } = await appContext();
  if (company.role === "staff" || company.role === "time_only") return null;
  const [notes, locations] = await Promise.all([openNotes(db, company.id, user.id, { recentDone: true }), listLocations(db, company.id)]);
  return (
    <Card title="Shift notes" className="mb-6">
      <ShiftNotes notes={notes} shops={locations.filter((l) => l.is_active).map((l) => ({ id: l.id, name: l.name }))} timezone={company.timezone} canDeleteAny={company.role === "admin" || company.role === "standard"} />
    </Card>
  );
}
