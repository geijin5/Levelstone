"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { ImagePlus, Trash2 } from "lucide-react";
import { Banner, Button, Field, Input, useToast } from "@/components/ui";
import type { Board } from "@/lib/services/menu-boards";
import { boardPhotoAction, removeBoardPhotoAction, setSpecialAction } from "./board-actions";

/** a board's special: a line across the top of the TV, and a photo shown between the menu */
export function BoardSpecial({ board, today }: { board: Board; today: string }) {
  const router = useRouter();
  const toast = useToast();
  const [text, setText] = React.useState(board.special ?? "");
  const [until, setUntil] = React.useState(board.special_until ?? "");
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const file = React.useRef<HTMLInputElement>(null);
  const expired = !!board.special && !!board.special_until && board.special_until < today;
  const done = (r: { ok: boolean; message?: string }, title: string) => {
    setBusy(null);
    if (!r.ok) { setError(r.message ?? "That didn’t work"); return; }
    setError(null);
    toast({ tone: "success", title });
    router.refresh();
  };
  return (
    <div className="flex flex-col gap-3 rounded-md bg-surface p-3">
      {error && <Banner tone="danger" title={error} />}
      <form className="flex flex-col gap-2" aria-label={`Special for ${board.name}`} onSubmit={(e) => {
        e.preventDefault();
        setBusy("text");
        void setSpecialAction(board.id, { text, until }).then((r) => done(r, text.trim() ? "The special is on the TV" : "The special is off the TV"));
      }}>
        <div className="grid gap-2 sm:grid-cols-[1fr_11rem]">
          <Field label="Special (optional)" help={expired ? "This one has ended, so the TV isn’t showing it." : "A line across the top of the TV, like “Free sprinkles today”."}>
            <Input value={text} maxLength={120} onChange={(e) => setText(e.target.value)} placeholder="Buy one, get one half off shakes until 3 pm" />
          </Field>
          <Field label="Show until (optional)"><Input type="date" value={until} min={today} onChange={(e) => setUntil(e.target.value)} /></Field>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" size="sm" variant="secondary" loading={busy === "text"}>Save the special</Button>
          {board.special && <Button size="sm" variant="ghost" onClick={() => { setText(""); setUntil(""); setBusy("text"); void setSpecialAction(board.id, { text: "" }).then((r) => done(r, "The special is off the TV")); }}>Take it off</Button>}
        </div>
      </form>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <input ref={file} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" aria-label={`Photo for ${board.name}`} onChange={(e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          const form = new FormData();
          form.set("photo", f);
          setBusy("photo");
          void boardPhotoAction(board.id, form).then((r) => done(r, "Photo added: the TV shows it every 30 seconds"));
          e.target.value = "";
        }} />
        <Button size="sm" variant="secondary" loading={busy === "photo"} onClick={() => file.current?.click()}><ImagePlus aria-hidden className="size-4" />{board.has_photo ? "Change the photo" : "Add a photo"}</Button>
        {board.has_photo && <Button size="sm" variant="ghost" loading={busy === "rm"} onClick={() => { setBusy("rm"); void removeBoardPhotoAction(board.id).then((r) => done(r, "Photo removed")); }}><Trash2 aria-hidden className="size-4" />Remove the photo</Button>}
        <span className="text-muted">{board.has_photo ? "The TV shows the photo for 8 seconds, then the menu for 30." : "A photo of a sundae or this week’s flavor, shown between the menu. JPEG, PNG or WebP, up to 3 MB."}</span>
      </div>
    </div>
  );
}
