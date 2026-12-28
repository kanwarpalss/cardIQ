import type { SupabaseClient } from "@supabase/supabase-js";
import { decrypt } from "@/lib/crypto";
import { ImapSource } from "./mail-source";

/** The signed-in user's Gmail, read-only, or null when it isn't connected. */
export async function mailboxOf(sb: SupabaseClient, uid: string): Promise<{ user: string; pass: string; open: () => ImapSource } | null> {
  const { data, error } = await sb.from("user_settings").select("gmail_user, gmail_app_password_encrypted").eq("user_id", uid).maybeSingle();
  if (error) throw error;
  if (!data?.gmail_user || !data.gmail_app_password_encrypted) return null;
  const user = data.gmail_user as string;
  const pass = decrypt(data.gmail_app_password_encrypted).replace(/\s+/g, "");
  return { user, pass, open: () => new ImapSource(user, pass) };
}

/** Runs one job on a mailbox, always closing it, and gives up after `ms`. */
export async function withMailbox<T>(source: ImapSource, ms: number, job: (source: ImapSource) => Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      job(source),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("Gmail took too long to answer.")), ms); }),
    ]);
  } finally {
    clearTimeout(timer);
    // A stalled connection must not hold up the answer.
    void source.close().catch((e) => console.warn("[mailbox] close:", e instanceof Error ? e.message : e));
  }
}
