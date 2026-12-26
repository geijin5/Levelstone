"use client";
import { useCallback, useSyncExternalStore } from "react";

const EVENT = "levelstone-stored";
const subscribe = (fn: () => void) => {
  window.addEventListener("storage", fn);
  window.addEventListener(EVENT, fn);
  return () => { window.removeEventListener("storage", fn); window.removeEventListener(EVENT, fn); };
};
const read = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };

/** a choice this device remembers (label size, which shop), the fallback until it's read */
export function useStored(key: string, fallback: string): [string, (v: string) => void] {
  const value = useSyncExternalStore(subscribe, () => read(key) ?? fallback, () => fallback);
  const set = useCallback((v: string) => {
    try { localStorage.setItem(key, v); } catch { /* storage blocked: the choice lasts this visit */ }
    window.dispatchEvent(new Event(EVENT));
  }, [key]);
  return [value, set];
}
