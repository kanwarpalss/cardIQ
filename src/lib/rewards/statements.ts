import { existsSync, readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { readAxisPoints, readHdfcPoints } from "../balances/statement-points";
import type { RewardCard } from "./sync";
import type { RewardsState } from "./types";

/** Only already-unlocked text. No PDF is opened and no password is requested or derived. */
export async function seedStatementEvidence(sb: SupabaseClient, state: RewardsState, apply: boolean): Promise<string> {
  const dir = join(homedir(), ".cardiq-statements");
  if (!existsSync(join(dir, "manifest.json")) || !existsSync(join(dir, "text"))) return "No unlocked statement cache on this machine";
  const raw = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
  type Manifest = { uid: number; family: string; subject: string; date: string };
  const manifest: Manifest[] = Array.isArray(raw) ? raw : Object.values(raw);
  const byUid = new Map(manifest.map((m) => [m.uid, m]));
  const { data, error } = await sb.from("cards").select("id,last4,product_key").eq("user_id", state.user_id);
  if (error) throw new Error(`Statement card links: ${error.message}`);
  const cards = (data ?? []) as RewardCard[];
  let count = 0;
  for (const file of readdirSync(join(dir, "text"))) {
    const m = byUid.get(Number(file.split("-")[0]));
    if (!m || !["axis", "hdfc"].includes(m.family)) continue;
    const text = JSON.parse(readFileSync(join(dir, "text", file), "utf8")) as { pages: { cells: { s: string }[] }[][] };
    const rows = text.pages.flat().map((r) => r.cells.map((c) => c.s).join(" | "));
    let card: RewardCard | undefined;
    if (m.family === "axis") {
      const tail = /ending XX(\d{2})\b/i.exec(m.subject)?.[1];
      const hits = cards.filter((c) => c.product_key.startsWith("axis_") && !!tail && c.last4.endsWith(tail));
      const reading = readAxisPoints(rows);
      const account = /[\d,]+\s*\|\s*\d{2}-\d{2}-\d{4}\s*\|\s*(\d{4,})\b/.exec(rows.join("\n"))?.[1];
      if (hits.length !== 1 || !reading || !account) continue;
      card = hits[0];
      const link = { account_tail: account.slice(-4), card_id: card.id };
      if (!state.axis_links.some((l) => l.account_tail === link.account_tail && l.card_id === link.card_id)) state.axis_links.push(link);
      const id = `statement:${m.uid}`;
      state.readings = state.readings.filter((r) => !(r.program === "axis_edge" && r.source.id === id));
      state.readings.push({ program: "axis_edge", account_tail: link.account_tail, ...reading,
        source: { id, at: new Date(`${reading.as_of}T00:00:00Z`).toISOString(), title: "Unlocked Axis statement", url: "" } });
      count++;
    } else {
      const r = readHdfcPoints(rows);
      card = r ? cards.find((c) => c.product_key.startsWith("hdfc_") && c.last4 === r.last4) : undefined;
      if (!r || !card) continue;
      const saved = await sb.from("reward_balances").select("as_of,balance").eq("user_id", state.user_id).eq("card_id", card.id)
        .order("as_of", { ascending: false }).order("created_at", { ascending: false }).limit(1).maybeSingle();
      if (saved.error) throw new Error(`Statement balance read: ${saved.error.message}`);
      if (saved.data && saved.data.as_of >= r.as_of) continue;
      if (apply) {
        const result = await sb.from("reward_balances").insert({ user_id: state.user_id, card_id: card.id,
          program: "HDFC Reward Points", balance: r.balance, as_of: r.as_of, source: "parsed", notes: "From an already-unlocked balanced statement" });
        if (result.error) throw new Error(`Statement balance save: ${result.error.message}`);
      }
      count++;
    }
  }
  return `${count} readable statement sources; ${state.axis_links.length} account-to-card links`;
}
