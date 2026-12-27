"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { MapPin } from "lucide-react";
import { Button, Field, Input, useToast } from "@/components/ui";
import { lookUpAction, removePlaceAction, savePlaceAction } from "./actions";

/** where one shop is: look an address up, or type the map coordinates */
export function PlaceForm({ locationId, shop, current, canEdit }: {
  locationId: string | null; shop: string; canEdit: boolean;
  current: { id: string; label: string; lat: number; lon: number } | null;
}) {
  const router = useRouter();
  const toast = useToast();
  const [address, setAddress] = React.useState("");
  const [lat, setLat] = React.useState(current ? String(current.lat) : "");
  const [lon, setLon] = React.useState(current ? String(current.lon) : "");
  const [label, setLabel] = React.useState(current?.label ?? "");
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [busy, setBusy] = React.useState<"look" | "save" | null>(null);
  
  async function look() {
    setBusy("look"); setErrors({});
    const r = await lookUpAction(address);
    setBusy(null);
    if (!r.ok) return setErrors({ address: r.message });
    setLat(String(r.data!.lat)); setLon(String(r.data!.lon)); setLabel(r.data!.matched);
  }
  async function save() {
    setBusy("save"); setErrors({});
    const r = await savePlaceAction({ locationId, label, lat: lat as unknown as number, lon: lon as unknown as number });
    setBusy(null);
    if (!r.ok) { setErrors({ [r.field === "lon" ? "lon" : "lat"]: r.message }); return; }
    toast({ tone: "success", title: `Weather is set up for ${shop}` });
    router.refresh();
  }

  if (!canEdit) return <p className="text-sm text-muted">{current ? current.label : "Not set up yet."}</p>;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Street address" error={errors.address} className="min-w-64 flex-1">
          <Input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="123 Main St, Springfield, MO" autoComplete="off"
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void look(); } }} />
        </Field>
        <Button variant="secondary" loading={busy === "look"} onClick={() => void look()}><MapPin aria-hidden className="size-4" />Find it</Button>
      </div>
      <p className="text-xs text-muted">Looked up with the US Census Bureau. Or type the map coordinates (from Google Maps: press and hold the shop, then copy the numbers).</p>
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Latitude" error={errors.lat} className="w-36"><Input inputMode="decimal" value={lat} onChange={(e) => setLat(e.target.value)} placeholder="38.62700" /></Field>
        <Field label="Longitude" error={errors.lon} className="w-36"><Input inputMode="decimal" value={lon} onChange={(e) => setLon(e.target.value)} placeholder="-90.19940" /></Field>
        <Button loading={busy === "save"} disabled={!lat || !lon} onClick={() => void save()}>{current ? "Save" : "Get the weather"}</Button>
        {current && <Button variant="ghost" onClick={async () => { await removePlaceAction(current.id); router.refresh(); }}>Stop</Button>}
      </div>
      {label && lat && <p className="text-sm text-muted">{label}</p>}
      {busy === "save" && <p className="text-sm text-muted" role="status">Fetching two years of weather. This can take up to a minute.</p>}
    </div>
  );
}
