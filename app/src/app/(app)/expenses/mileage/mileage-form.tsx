"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Repeat, Trash2 } from "lucide-react";
import { Banner, Button, Card, Checkbox, EmptyState, Field, Input, Select, Table, TBody, Td, Th, THead, Tr, formatDate, useToast } from "@/components/ui";
import { DEFAULT_RATE_CENTS, milesText, rateFromText, rateText, type MileageRate, type Trip, type UsualTrip } from "@/lib/services/mileage";
import { deleteMileageRate, removeTrip, saveMileageRate, saveTrip, tripAgain } from "./actions";

export function MileageRate({ rates, today, canManage }: { rates: MileageRate[]; today: string; canManage: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const newest = rates[rates.length - 1];
  const [value, setValue] = React.useState(String(newest.cents));
  const [from, setFrom] = React.useState("");
  /** the first rate of a year starts January 1, a mid-year change July 1 */
  const year = today.slice(0, 4);
  const [error, setError] = React.useState<{ message: string; field?: string } | null>(null);
  const [pending, start] = React.useTransition();
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    start(async () => {
      const r = await saveMileageRate(Number(value), from || null);
      if (!r.ok) { setError({ message: r.message, field: r.field }); return; }
      toast({ tone: "success", title: from ? `${rateText(Number(value))} ${rateFromText({ from }, "from")}` : `Mileage rate saved: ${rateText(Number(value))}` });
      setFrom("");
      router.refresh();
    });
  };
  const remove = (r: MileageRate) => start(async () => {
    const x = await deleteMileageRate(r.from);
    if (!x.ok) { toast({ tone: "danger", title: x.message }); return; }
    toast({ tone: "success", title: `Removed ${rateText(r.cents)} ${rateFromText(r, "from")}` });
    router.refresh();
  });
  return (
    <Card title="Rate">
      <div className="flex flex-col gap-3 text-sm">
        <ul className="flex flex-col gap-1" aria-label="Mileage rates">
          {rates.map((r) => (
            <li key={r.from ?? "start"} className="flex items-center justify-between gap-2">
              <span><span className="text-muted">{rateFromText(r)}:</span> <span className="font-semibold num">{rateText(r.cents)}</span></span>
              {canManage && rates.length > 1 && <Button type="button" variant="ghost" size="sm" onClick={() => remove(r)} disabled={pending}>Remove<span className="sr-only"> {rateText(r.cents)} {rateFromText(r, "from")}</span></Button>}
            </li>
          ))}
        </ul>
        {canManage && (
          <form onSubmit={save} className="flex flex-wrap items-end gap-3">
            <Field label="Cents a mile" error={error?.field !== "from" ? error?.message : undefined} className="w-32">
              <Input type="number" inputMode="decimal" min={0} max={500} step={0.1} value={value} onChange={(e) => setValue(e.target.value)} className="num" />
            </Field>
            <Field label="Starting" help="Empty: every trip" error={error?.field === "from" ? error.message : undefined} className="w-44">
              <Input type="date" value={from} max={`${Number(today.slice(0, 4)) + 1}-12-31`} onChange={(e) => setFrom(e.target.value)} />
            </Field>
            <Button type="submit" variant="secondary" loading={pending}>{from ? "Add rate" : "Save rate"}</Button>
            <div className="flex w-full flex-wrap items-center gap-2 text-xs text-muted" role="group" aria-label="Start the rate on">
              Start it on:
              {[`${year}-01-01`, `${year}-07-01`].map((d) => (
                <Button key={d} type="button" variant="ghost" size="sm" aria-pressed={from === d} onClick={() => setFrom(d)}>{formatDate(d)}</Button>
              ))}
            </div>
          </form>
        )}
        <p className="text-xs text-muted">
          When the rate changes during the year, add the new rate with the date it starts. Each trip is worth its miles at the rate on its date.
          {" "}The IRS standard rate was {DEFAULT_RATE_CENTS}¢ for 2025; check the rate for the year you’re filing.
          {!canManage && " Only an admin can change it."}
        </p>
      </div>
    </Card>
  );
}

const blank = (today: string) => ({ date: today, startPlace: "", endPlace: "", miles: "", purpose: "business" as "business" | "personal", vehicle: "", notes: "" });

const routeText = (u: { start_place: string | null; end_place: string | null }) => [u.start_place, u.end_place].filter(Boolean).join(" to ");

export function NewTrip({ today, usual = [] }: { today: string; usual?: UsualTrip[] }) {
  const router = useRouter();
  const toast = useToast();
  const [t, setT] = React.useState(() => blank(today));
  const [round, setRound] = React.useState(false);
  const [error, setError] = React.useState<{ message: string; field?: string } | null>(null);
  const [pending, start] = React.useTransition();
  const use = (u: UsualTrip) => {
    setRound(false);
    setT((x) => ({ ...x, startPlace: u.start_place ?? "", endPlace: u.end_place ?? "", miles: String(u.distance_miles), purpose: u.purpose, vehicle: u.vehicle ?? x.vehicle }));
  };
  const set = (k: keyof typeof t) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setT((x) => ({ ...x, [k]: e.target.value }));
  const err = (f: string) => (error?.field === f ? error.message : undefined);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    start(async () => {
      const miles = round && t.miles.trim() ? String(Math.round(Number(t.miles) * 2 * 100) / 100) : t.miles;
      const notes = round ? [t.notes.trim(), "Round trip"].filter(Boolean).join(". ") : t.notes;
      const r = await saveTrip({ ...t, notes, miles: miles as unknown as number });
      if (!r.ok) { setError({ message: r.message, field: r.field }); return; }
      toast({ tone: "success", title: `Trip added: ${milesText(Number(miles))}` });
      setT((x) => ({ ...blank(today), date: x.date, vehicle: x.vehicle }));
      setRound(false);
      router.refresh();
    });
  };
  return (
    <Card title="Add a trip">
      <form onSubmit={submit} className="flex flex-col gap-3" aria-label="Add a trip">
        {error && !error.field && <Banner tone="danger" title="That didn’t save">{error.message}</Banner>}
        {usual.length > 0 && (
          <div className="flex flex-col gap-2">
            <p className="text-xs font-semibold text-muted">Your usual trips: tap one to fill it in</p>
            <div className="flex flex-wrap gap-2">
              {usual.map((u, i) => (
                <Button key={i} type="button" variant="secondary" size="sm" onClick={() => use(u)} aria-label={`Use ${routeText(u)}, ${milesText(u.distance_miles)}`}>
                  {routeText(u)} <span className="text-muted">· {u.distance_miles.toLocaleString("en-US", { maximumFractionDigits: 2 })} mi</span>
                </Button>
              ))}
            </div>
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Date" required error={err("date")}><Input type="date" value={t.date} onChange={set("date")} className="num" required /></Field>
          <Field label="Miles" required error={err("miles")}><Input type="number" inputMode="decimal" min={0.01} step={0.01} value={t.miles} onChange={set("miles")} className="num" required /></Field>
          <Field label="Purpose">
            <Select value={t.purpose} onChange={set("purpose")}><option value="business">Business</option><option value="personal">Personal</option></Select>
          </Field>
          <Field label="Vehicle" error={err("vehicle")}><Input value={t.vehicle} onChange={set("vehicle")} maxLength={100} placeholder="e.g. Work truck" /></Field>
          <Field label="From" error={err("startPlace")}><Input value={t.startPlace} onChange={set("startPlace")} maxLength={200} /></Field>
          <Field label="To" error={err("endPlace")}><Input value={t.endPlace} onChange={set("endPlace")} maxLength={200} /></Field>
          <Field label="Notes" error={err("notes")} className="sm:col-span-2"><Input value={t.notes} onChange={set("notes")} maxLength={1000} placeholder="e.g. Propane delivery, Smith job" /></Field>
        </div>
        <Checkbox checked={round} onCheckedChange={(v) => setRound(v === true)} label={`Round trip: there and back${t.miles && Number(t.miles) > 0 ? ` (${milesText(Math.round(Number(t.miles) * 200) / 100)})` : ", doubling the miles"}`} />
        <div><Button type="submit" loading={pending}>Add trip</Button></div>
      </form>
    </Card>
  );
}

export function TripList({ trips, canWrite }: { trips: Trip[]; canWrite: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [pending, start] = React.useTransition();
  if (!trips.length) return <EmptyState title="No trips in this fiscal year" body="Add the trips you drive for the business. Business miles add up here and can show on your profit and loss." />;
  const again = (trip: Trip) => start(async () => {
    const r = await tripAgain(trip.id);
    toast(r.ok ? { tone: "success", title: `Logged again today: ${milesText(trip.distance_miles)}` } : { tone: "danger", title: r.message });
    router.refresh();
  });
  const del = (trip: Trip) => start(async () => {
    const r = await removeTrip(trip.id);
    toast(r.ok ? { tone: "success", title: "Trip deleted" } : { tone: "danger", title: r.message });
    router.refresh();
  });
  return (
    <div className="overflow-x-auto rounded-lg border border-border bg-bg">
      <Table>
        <THead><tr><Th>Date</Th><Th>Trip</Th><Th className="hidden md:table-cell">Vehicle</Th><Th>Purpose</Th><Th numeric>Miles</Th>{canWrite && <Th><span className="sr-only">Actions</span></Th>}</tr></THead>
        <TBody>
          {trips.map((t) => {
            const where = [t.start_place, t.end_place].filter(Boolean).join(" to ");
            return (
              <Tr key={t.id}>
                <Td className="num whitespace-nowrap">{formatDate(t.trip_date)}</Td>
                <Td className="wrap-anywhere">{where || <span className="text-muted">No places</span>}{t.notes && <span className="block text-xs text-muted">{t.notes}</span>}</Td>
                <Td className="hidden md:table-cell">{t.vehicle}</Td>
                <Td>{t.purpose === "business" ? "Business" : t.purpose === "personal" ? "Personal" : "To review"}</Td>
                <Td numeric>{t.distance_miles.toLocaleString("en-US", { maximumFractionDigits: 2 })}</Td>
                {canWrite && (
                  <Td className="w-24 whitespace-nowrap text-right">
                    <Button variant="ghost" size="sm" aria-label={`Log the ${formatDate(t.trip_date)} trip${where ? ` ${where}` : ""} again today`} disabled={pending} onClick={() => again(t)}><Repeat aria-hidden className="size-4" /></Button>
                    <Button variant="ghost" size="sm" aria-label={`Delete the ${formatDate(t.trip_date)} trip${where ? ` ${where}` : ""}`} disabled={pending} onClick={() => del(t)}><Trash2 aria-hidden className="size-4" /></Button>
                  </Td>
                )}
              </Tr>
            );
          })}
        </TBody>
      </Table>
    </div>
  );
}
