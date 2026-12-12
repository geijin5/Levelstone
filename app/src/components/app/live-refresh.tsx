"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";

const EVERY = 30_000;

/** keeps a page current while it's on screen, so "Viewed" appears when a customer opens their link */
export function LiveRefresh() {
  const router = useRouter();
  useEffect(() => {
    let last = Date.now();
    const refresh = (gap: number) => {
      if (document.visibilityState !== "visible" || Date.now() - last < gap) return;
      last = Date.now();
      router.refresh();
    };
    const timer = setInterval(() => refresh(EVERY - 1000), EVERY);
    const back = () => refresh(2000); // returning to the tab
    document.addEventListener("visibilitychange", back);
    window.addEventListener("focus", back);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", back); window.removeEventListener("focus", back); };
  }, [router]);
  return null;
}
