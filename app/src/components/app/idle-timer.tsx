"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Dialog, DialogContent } from "@/components/ui";
import { IDLE_PING_SECONDS, IDLE_WARN_SECONDS } from "@/lib/auth/idle";

/** last activity in any tab, so working in one tab keeps the others signed in */
const KEY = "levelstone_last_active";
const EVENTS = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart", "scroll"] as const;

function readShared(): number {
  try { return Number(localStorage.getItem(KEY)) || 0; } catch { return 0; }
}
function writeShared(t: number) {
  try { localStorage.setItem(KEY, String(t)); } catch { /* storage blocked: this tab keeps its own time */ }
}

/**
 * Warns a minute before the limit, then signs out. Time is compared with the clock, not counted, so
 * a laptop waking from sleep signs out at once. The server applies the same limit by itself
 * (sessionUser in lib/auth/service.ts); this is what clears the books off the screen.
 */
export function IdleTimer({ minutes }: { minutes: number }) {
  const limit = minutes * 60_000;
  const last = useRef(0);
  const lastPing = useRef(0);
  const leaving = useRef(false);
  const [left, setLeft] = useState<number | null>(null); // seconds, while the warning is up

  const leave = useCallback(async (why: "idle" | "ended" | "asked") => {
    if (leaving.current) return;
    leaving.current = true;
    // don't leave the books on screen waiting for a slow or missing network
    await Promise.race([
      fetch("/api/session", { method: "DELETE", keepalive: true }).catch(() => {}),
      new Promise((r) => setTimeout(r, 3000)),
    ]);
    const next = encodeURIComponent(window.location.pathname + window.location.search);
    // a full page load, so nothing from the books stays in memory
    window.location.replace(why === "asked" ? "/sign-in" : `/sign-in?${why === "idle" ? "signed-out=idle&" : ""}next=${next}`);
  }, []);

  const active = useCallback((now: number) => {
    last.current = now;
    writeShared(now);
    if (now - lastPing.current < IDLE_PING_SECONDS * 1000) return;
    lastPing.current = now;
    fetch("/api/session", { method: "POST" })
      // signed out somewhere else, e.g. "Sign out everywhere"
      .then((r) => { if (r.status === 401) void leave("ended"); })
      .catch(() => { lastPing.current = 0; });
  }, [leave]);

  useEffect(() => {
    // opening the page was activity, and the server already saw it
    lastPing.current = last.current = Date.now();
    writeShared(last.current);
    const idleFor = (now: number) => now - Math.max(last.current, readShared());
    const check = () => {
      const remaining = limit - idleFor(Date.now());
      if (remaining <= 0) void leave("idle");
      else setLeft(remaining <= IDLE_WARN_SECONDS * 1000 ? Math.ceil(remaining / 1000) : null);
    };
    const onActivity = () => {
      const now = Date.now();
      if (now - last.current < 1000) return;
      // once the warning is due, only its button counts: a bumped mouse shouldn't keep the books open
      if (idleFor(now) >= limit - IDLE_WARN_SECONDS * 1000) check();
      else active(now);
    };
    const timer = setInterval(check, 1000);
    const opts = { capture: true, passive: true };
    for (const e of EVENTS) window.addEventListener(e, onActivity, opts);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(timer);
      for (const e of EVENTS) window.removeEventListener(e, onActivity, opts);
      document.removeEventListener("visibilitychange", check);
    };
  }, [active, leave, limit]);

  const stay = () => {
    // the computer may have slept with the warning up
    if (Date.now() - Math.max(last.current, readShared()) >= limit) return void leave("idle");
    lastPing.current = 0; // tell the server now
    active(Date.now());
    setLeft(null);
  };

  return (
    <Dialog open={left !== null} onOpenChange={(o) => { if (!o) stay(); }}>
      <DialogContent
        size="sm"
        title="Are you still there?"
        description="You’ll be signed out because nothing has happened for a while. Anything you haven’t saved will be lost."
        footer={
          <>
            <Button variant="secondary" onClick={() => void leave("asked")}>Sign out now</Button>
            <Button data-autofocus onClick={stay}>Stay signed in</Button>
          </>
        }
      >
        <p>Signing out in <strong className="tabular-nums">{left ?? 0}</strong> {left === 1 ? "second" : "seconds"}.</p>
      </DialogContent>
    </Dialog>
  );
}
