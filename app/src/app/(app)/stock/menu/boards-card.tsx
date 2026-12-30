"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { ExternalLink, Monitor, Trash2 } from "lucide-react";
import { Banner, Button, Card, Field, IconButton, Input, Select, StatusPill, buttonStyles, cn, useToast } from "@/components/ui";
import { CopyText } from "@/components/app/copy-text";
import type { Board } from "@/lib/services/menu-boards";
import { BoardSpecial } from "./board-special";
import { addBoardAction, newBoardLinkAction, removeBoardAction, updateBoardAction } from "./board-actions";

/** TV menu boards: one link for each TV, showing that shop's stock */
export function BoardsCard({ boards, shops, origin, canWrite, menuItems, today }: { boards: Board[]; shops: { id: string; name: string }[]; origin: string; canWrite: boolean; menuItems: number; today: string }) {
  const router = useRouter();
  const toast = useToast();
  const [name, setName] = React.useState(shops[0] ? `${shops[0].name} TV` : "Shop TV");
  const [shop, setShop] = React.useState(shops[0]?.id ?? "");
  const [soldOut, setSoldOut] = React.useState<"hide" | "cross">("hide");
  const [error, setError] = React.useState<{ message: string; field?: string } | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const act = async (k: string, fn: () => Promise<{ ok: boolean; message?: string }>, done: string) => {
    setBusy(k);
    const r = await fn();
    setBusy(null);
    if (!r.ok) return toast({ tone: "danger", title: r.message ?? "That didn’t work" });
    toast({ tone: "success", title: done });
    router.refresh();
  };

  return (
    <Card title="TV menu boards">
      <div className="flex flex-col gap-4 text-sm">
        <p>A full-screen menu for a TV in the shop. It shows the items ticked under “What’s on the website” below, in the same sections, and only what that shop has in stock. It updates by itself within 30 seconds as things sell out or come back.</p>
        {menuItems === 0 && <Banner tone="info" title="Nothing is on the menu yet">Tick items under “What’s on the website” below (turn on the website menu first; you don’t have to put it on your website), and they’ll show on the TV.</Banner>}
        {boards.length > 0 && (
          <ul className="flex flex-col gap-3" aria-label="Menu boards">
            {boards.map((b) => {
              const url = `${origin}/board/${b.token}`;
              return (
                <li key={b.id} className="flex flex-col gap-2 rounded-md border border-border p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Monitor aria-hidden className="size-4 text-muted" />
                    <strong>{b.name}</strong>
                    <span className="text-muted">· {b.location ?? "every shop’s stock"} · sold out {b.sold_out === "hide" ? "hidden" : "crossed out"}</span>
                    <StatusPill status={b.enabled ? "accepted" : "draft"} label={b.enabled ? "On" : "Off"} />
                  </div>
                  <p className="break-all text-xs text-muted" aria-label={`Link for ${b.name}`}>{url}</p>
                  <div className="flex flex-wrap items-center gap-2">
                    <a href={url} target="_blank" rel="noopener" className={cn(buttonStyles({ variant: "secondary", size: "sm" }))}><ExternalLink aria-hidden className="size-4" />Open the board</a>
                    <CopyText value={url} label="Copy the link" />
                    {canWrite && <>
                      <Button size="sm" variant="ghost" loading={busy === `t${b.id}`} onClick={() => void act(`t${b.id}`, () => updateBoardAction(b.id, { name: b.name, locationId: b.location_id, soldOut: b.sold_out === "hide" ? "cross" : "hide", enabled: b.enabled }), b.sold_out === "hide" ? "Sold-out items show crossed out" : "Sold-out items are hidden")}>{b.sold_out === "hide" ? "Show sold out crossed out" : "Hide sold out"}</Button>
                      <Button size="sm" variant="ghost" loading={busy === `e${b.id}`} onClick={() => void act(`e${b.id}`, () => updateBoardAction(b.id, { name: b.name, locationId: b.location_id, soldOut: b.sold_out, enabled: !b.enabled }), b.enabled ? "The board is off" : "The board is on")}>{b.enabled ? "Turn off" : "Turn on"}</Button>
                      <Button size="sm" variant="ghost" loading={busy === `n${b.id}`} onClick={() => { if (confirm("Make a new link? The TV stops showing the menu until you open the new link on it.")) void act(`n${b.id}`, () => newBoardLinkAction(b.id), "New link made: open it on the TV"); }}>New link</Button>
                      <IconButton label={`Remove ${b.name}`} variant="ghost" icon={<Trash2 className="size-4" />} onClick={() => { if (confirm(`Remove ${b.name}? Its TV stops showing the menu.`)) void act(`r${b.id}`, () => removeBoardAction(b.id), "Board removed"); }} />
                    </>}
                  </div>
                  {canWrite && <BoardSpecial board={b} today={today} />}
                  {!canWrite && b.special && <p className="text-sm">Special: {b.special}</p>}
                </li>
              );
            })}
          </ul>
        )}
        {canWrite && (
          <form className="flex flex-col gap-3 rounded-md bg-surface p-3" aria-label="Add a TV menu board" onSubmit={(e) => {
            e.preventDefault();
            setError(null);
            void (async () => {
              setBusy("add");
              const r = await addBoardAction({ name, locationId: shop || null, soldOut });
              setBusy(null);
              if (!r.ok) return setError({ message: r.message, field: r.field });
              toast({ tone: "success", title: "Board made: open its link on the TV" });
              router.refresh();
            })();
          }}>
            {error && error.field !== "name" && <Banner tone="danger" title={error.message} />}
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Name" error={error?.field === "name" ? error.message : undefined}><Input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} /></Field>
              <Field label="Shows stock at"><Select value={shop} onChange={(e) => setShop(e.target.value)}>{shops.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}<option value="">Every shop</option></Select></Field>
              <Field label="Sold-out items"><Select value={soldOut} onChange={(e) => setSoldOut(e.target.value as "hide" | "cross")}><option value="hide">Hide them</option><option value="cross">Show them crossed out</option></Select></Field>
            </div>
            <Button type="submit" size="sm" className="self-start" loading={busy === "add"}><Monitor aria-hidden className="size-4" />Add a board</Button>
          </form>
        )}
        <p className="text-muted">On the TV: open the link in its web browser (or on a streaming stick or small computer plugged into it) and make it full screen. Most smart TVs have a browser; a Fire TV Stick with the Silk browser works too.</p>
      </div>
    </Card>
  );
}
