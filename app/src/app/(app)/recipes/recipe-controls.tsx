"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Button, useToast } from "@/components/ui";
import { cardsFromStockAction, deleteRecipeAction, removeRecipePhotoAction, recipePhotoAction, setRecipeActiveAction } from "./actions";

export function CardsFromStock() {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = React.useState(false);
  return (
    <Button variant="secondary" loading={busy} onClick={async () => {
      setBusy(true);
      const r = await cardsFromStockAction();
      setBusy(false);
      if (!r.ok) return toast({ tone: "danger", title: r.message });
      toast({ tone: "success", title: r.data ? `Added ${r.data} flavor ${r.data === 1 ? "card" : "cards"}. Mark what’s in each.` : "Every flavor made here already has a card" });
      router.refresh();
    }}>Add cards for ice cream flavors</Button>
  );
}

/** shrinks a phone photo to 1200px wide JPEG in the browser, so it sends quickly */
async function shrink(f: File): Promise<Blob> {
  try {
    const img = await createImageBitmap(f);
    const scale = Math.min(1, 1200 / Math.max(img.width, img.height));
    const c = document.createElement("canvas");
    c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
    c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
    return await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("no blob"))), "image/jpeg", 0.85));
  } catch {
    return f;
  }
}

export function PhotoControl({ id, hasPhoto }: { id: string; hasPhoto: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const ref = React.useRef<HTMLInputElement>(null);
  const [busy, setBusy] = React.useState(false);
  async function send(f: File) {
    setBusy(true);
    const fd = new FormData();
    fd.set("photo", new File([await shrink(f)], "photo.jpg", { type: "image/jpeg" }));
    const r = await recipePhotoAction(id, fd);
    setBusy(false);
    if (ref.current) ref.current.value = "";
    if (!r.ok) return toast({ tone: "danger", title: r.message });
    toast({ tone: "success", title: "Photo saved" });
    router.refresh();
  }
  return (
    <div className="flex flex-wrap gap-2 print:hidden">
      <input ref={ref} type="file" accept="image/*" className="sr-only" id={`photo-${id}`} aria-label="Choose a photo" onChange={(e) => { const f = e.target.files?.[0]; if (f) void send(f); }} />
      <Button variant="secondary" size="sm" loading={busy} onClick={() => ref.current?.click()}>{hasPhoto ? "Change the photo" : "Add a photo"}</Button>
      {hasPhoto && <Button variant="ghost" size="sm" onClick={async () => { const r = await removeRecipePhotoAction(id); if (!r.ok) return toast({ tone: "danger", title: r.message }); router.refresh(); }}>Remove the photo</Button>}
    </div>
  );
}

export function CardActions({ id, name, active }: { id: string; name: string; active: boolean }) {
  const router = useRouter();
  const toast = useToast();
  return (
    <div className="flex flex-wrap gap-2 print:hidden">
      <Button variant="ghost" size="sm" onClick={async () => {
        const r = await setRecipeActiveAction(id, !active);
        if (!r.ok) return toast({ tone: "danger", title: r.message });
        toast({ tone: "success", title: active ? `${name} is off the menu` : `${name} is back on the menu` });
        router.refresh();
      }}>{active ? "Take off the menu" : "Put back on the menu"}</Button>
      <Button variant="ghost" size="sm" onClick={async () => {
        if (!confirm(`Delete the card for ${name}? This can’t be undone.`)) return;
        const r = await deleteRecipeAction(id);
        if (!r.ok) return toast({ tone: "danger", title: r.message });
        router.push("/recipes");
      }}>Delete</Button>
    </div>
  );
}
