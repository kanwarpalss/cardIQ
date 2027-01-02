"use client";

// "Hide" on any alert: gone until KP next signs in, then it may come back.
//
// Kept in this browser beside the sign-in it belongs to. Supabase gives every sign-in
// its own id, which survives reloads and token refreshes and changes at the next one.
//
// For standing alerts only. A reply to something just clicked ("Couldn't save") must
// show every time, so those keep their own Dismiss.

import { useSyncExternalStore } from "react";
import { createClient } from "./supabase/client";

const KEY = "cardiq:hidden-alerts";
/** Where "Hide in-app alerts" used to be remembered for good. */
const OLD_REWARDS_KEY = "cardiq-rewards:in-app-hidden";
export const REWARDS_ALERTS = "rewards-alerts";

type Saved = { sign_in: string | null; ids: string[] };
const NONE: ReadonlySet<string> = new Set();

/** The id of the sign-in a session token belongs to, or null if it can't be told. */
export function signInOf(token: string | null | undefined): string | null {
  try {
    const part = token!.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const id = (JSON.parse(atob(part)) as { session_id?: unknown }).session_id;
    return typeof id === "string" && id ? id : null;
  } catch {
    return null;
  }
}

function readSaved(): Saved {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<Saved> | null;
    if (s && Array.isArray(s.ids)) return { sign_in: typeof s.sign_in === "string" ? s.sign_in : null, ids: s.ids.filter((i) => typeof i === "string") };
  } catch { /* unreadable or blocked: nothing is hidden */ }
  return { sign_in: null, ids: [] };
}

/** One store for the page, so hiding an alert in one place hides it everywhere at once. */
export function createHiddenStore(currentSignIn: () => Promise<string | null>) {
  let ids: ReadonlySet<string> = NONE;
  let signIn: string | null = null;
  let started = false;
  const listeners = new Set<() => void>();
  const tell = () => listeners.forEach((l) => l());
  const save = () => {
    try { localStorage.setItem(KEY, JSON.stringify({ sign_in: signIn, ids: [...ids] } satisfies Saved)); } catch { /* still hidden on this page */ }
  };

  async function start() {
    started = true;
    const saved = readSaved();
    ids = new Set(saved.ids);
    signIn = saved.sign_in;
    try {
      if (localStorage.getItem(OLD_REWARDS_KEY) === "1") ids = new Set([...ids, REWARDS_ALERTS]);
      localStorage.removeItem(OLD_REWARDS_KEY);
    } catch { /* browser storage unavailable */ }
    const before = ids;
    const now = await currentSignIn().catch(() => null);
    // Not knowing who signed in when is no reason to bring everything back.
    if (!now) return;
    if (saved.sign_in && saved.sign_in !== now) {
      // Anything hidden while we were asking belongs to this sign-in.
      ids = new Set([...ids].filter((id) => !before.has(id)));
    }
    signIn = now;
    save();
    tell();
  }
  const onStorage = (e: StorageEvent) => {
    if (e.key !== KEY) return;
    const saved = readSaved();
    ids = new Set(saved.ids);
    signIn = saved.sign_in ?? signIn;
    tell();
  };

  return {
    subscribe(listener: () => void) {
      if (!listeners.size) window.addEventListener("storage", onStorage);
      listeners.add(listener);
      if (!started) { void start(); listener(); }
      return () => {
        listeners.delete(listener);
        if (!listeners.size) window.removeEventListener("storage", onStorage);
      };
    },
    get: () => ids,
    hide(...more: string[]) { ids = new Set([...ids, ...more]); save(); tell(); },
    show(...back: string[]) { ids = new Set([...ids].filter((id) => !back.includes(id))); save(); tell(); },
  };
}

const store = createHiddenStore(async () => signInOf((await createClient().auth.getSession()).data.session?.access_token));

export const hideAlerts = store.hide;
export const showAlerts = store.show;
/** The ids of every alert hidden since the last sign-in. */
export const useHiddenAlerts = () => useSyncExternalStore(store.subscribe, store.get, () => NONE);
