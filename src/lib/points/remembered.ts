"use client";

import { useCallback, useState } from "react";

const PREFIX = "cardiq-points:";

function read<T>(name: string, fallback: T, valid: (v: unknown) => boolean): T {
  if (typeof window === "undefined") return fallback;
  try {
    const saved = JSON.parse(localStorage.getItem(PREFIX + name) ?? "null") as unknown;
    return saved != null && valid(saved) ? (saved as T) : fallback;
  } catch {
    return fallback; // storage blocked, or an older shape
  }
}

/** useState that survives a reload. Points only mounts in the browser, so
 *  reading storage on first render can't disagree with the server's HTML. */
export function useRemembered<T>(name: string, fallback: T, valid: (v: unknown) => boolean): [T, (next: T) => void] {
  const [value, setValue] = useState<T>(() => read(name, fallback, valid));
  const set = useCallback((next: T) => {
    setValue(next);
    try { localStorage.setItem(PREFIX + name, JSON.stringify(next)); } catch { /* this visit still remembers it */ }
  }, [name]);
  return [value, set];
}

export const oneOf = (...options: string[]) => (v: unknown) => typeof v === "string" && options.includes(v);
export const wholeBetween = (low: number, high: number) => (v: unknown) => Number.isInteger(v) && (v as number) >= low && (v as number) <= high;
export const isText = (v: unknown) => typeof v === "string" && v.length > 0;
