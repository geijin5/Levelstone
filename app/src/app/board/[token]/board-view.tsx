"use client";
import * as React from "react";
import type { PublicBoard } from "@/lib/services/menu-boards";

/** the menu on a shop's TV. It checks for changes every 30 seconds and keeps the last good menu if the network drops */
export function BoardView({ token, initial }: { token: string; initial: PublicBoard }) {
  const [b, setB] = React.useState(initial);
  const [off, setOff] = React.useState(false);
  // with a photo, the TV shows the menu for 30 seconds, then the photo for 8
  const [showPhoto, setShowPhoto] = React.useState(false);
  React.useEffect(() => {
    if (!b.photo) return;
    let t: ReturnType<typeof setTimeout>;
    const loop = (photo: boolean) => { setShowPhoto(photo); t = setTimeout(() => loop(!photo), photo ? 8_000 : 30_000); };
    t = setTimeout(() => loop(true), 30_000);
    return () => { clearTimeout(t); setShowPhoto(false); };
  }, [b.photo]);
  React.useEffect(() => {
    const tick = async () => {
      try {
        const r = await fetch(`/board/${token}/data`, { cache: "no-store" });
        if (r.status === 404) return setOff(true);
        if (r.ok) { setB(await r.json()); setOff(false); }
      } catch { /* the network dropped: keep showing the last menu */ }
    };
    const t = setInterval(tick, 30_000);
    // a TV left on for days: reload once a night so a new version of the page is picked up
    const night = setTimeout(() => location.reload(), 12 * 3600_000);
    return () => { clearInterval(t); clearTimeout(night); };
  }, [token]);

  if (b.photo && showPhoto) return (
    <div className="relative flex h-dvh items-center justify-center bg-fg">
      {/* eslint-disable-next-line @next/next/no-img-element -- the shop's own photo, by the board's link */}
      <img src={b.photo} alt={b.special ?? `From ${b.business}`} className="max-h-full max-w-full object-contain" />
      {b.special && <p className="absolute inset-x-0 bottom-0 bg-accent px-[3vw] py-[2vh] text-center text-5xl font-bold text-on-accent">{b.special}</p>}
    </div>
  );
  if (off) return <div className="flex h-dvh items-center justify-center bg-fg text-bg"><p className="text-4xl">Menu coming soon</p></div>;
  const all = b.groups.reduce((n, g) => n + g.items.length, 0);
  // bigger type when there's less on the menu
  const size = all <= 12 ? "text-5xl" : all <= 24 ? "text-4xl" : all <= 40 ? "text-3xl" : "text-2xl";
  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-fg p-[3vh_3vw] text-bg">
      <header className="flex items-baseline justify-between gap-6 border-b border-muted pb-[2vh]">
        <h1 className="text-6xl font-bold">{b.business.replace(/\.$/, "")}</h1>
        {b.shop && <p className="text-3xl opacity-80">{b.shop}</p>}
      </header>
      {b.special && <p role="status" className="mt-[2vh] rounded-2xl bg-warning-fill px-[2vw] py-[1.5vh] text-center text-4xl font-bold text-fg">{b.special}</p>}
      {b.feature && (
        <div className="mt-[2vh] rounded-2xl bg-accent px-[2vw] py-[1.5vh] text-on-accent">
          <p className="text-2xl uppercase tracking-widest opacity-90">Flavor of the week</p>
          <p className="text-5xl font-bold">{b.feature.name}</p>
          {b.feature.note && <p className="text-2xl opacity-90">{b.feature.note}</p>}
        </div>
      )}
      {!all ? <p className="m-auto text-4xl opacity-80">Ask us what’s scooping today</p> : (
        <div className={`mt-[3vh] min-h-0 flex-1 columns-1 gap-[4vw] sm:columns-2 ${all > 24 ? "xl:columns-3" : ""}`}>
          {b.groups.map((g) => (
            <section key={g.name || "_"} className="mb-[3vh] break-inside-avoid">
              {g.name && <h2 className="mb-[1vh] text-3xl font-semibold uppercase tracking-wide text-accent-subtle">{g.name}</h2>}
              <ul className={size}>
                {g.items.map((i) => (
                  <li key={i.name} className={`py-[0.6vh] leading-tight ${i.available ? "" : "line-through opacity-50"}`}>
                    {i.name}{!i.available && <span className="ml-3 text-[0.55em] no-underline">sold out</span>}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
