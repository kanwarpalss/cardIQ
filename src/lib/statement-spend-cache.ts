"use client";

import { createCachedResource } from "./resource-cache";
import { isStatementDay } from "./statement-periods";
import type { StatementAccount } from "./statement-spend";

export type StatementSpendPayload = { accounts: StatementAccount[] };
/** What this browser remembers per card: a typed closing day, and the statement last looked at. */
export type StatementChoice = { day: number | null; period: string };

const PREFIX = "cardiq:statement-period:v1:";

export function readStatementChoice(cardId: string): StatementChoice {
  try {
    const saved = JSON.parse(localStorage.getItem(PREFIX + cardId) ?? "null");
    return {
      day: isStatementDay(saved?.day) ? saved.day : null,
      period: typeof saved?.period === "string" ? saved.period : "",
    };
  } catch (error) {
    console.warn("Couldn't read the saved statement choice.", error);
    return { day: null, period: "" };
  }
}

/** False when the browser blocks storage. */
export function saveStatementChoice(cardId: string, choice: StatementChoice): boolean {
  try {
    localStorage.setItem(PREFIX + cardId, JSON.stringify(choice));
    return true;
  } catch (error) {
    console.warn("Couldn't save the statement choice.", error);
    return false;
  }
}

function endpoint(): string {
  const params = new URLSearchParams();
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(PREFIX)) continue;
      const cardId = key.slice(PREFIX.length);
      const { day } = readStatementChoice(cardId);
      if (day !== null) params.append("day", `${cardId}:${day}`);
    }
  } catch { /* storage blocked: only typed days are lost, email dates still load */ }
  const query = params.toString();
  return `/api/cards/statement-spend${query ? `?${query}` : ""}`;
}

// One read feeds both Spend views, so their statement dates can't disagree.
const statementSpend = createCachedResource<StatementSpendPayload>(endpoint, "statement-spend", { keepOnError: true });

export const useStatementSpend = statementSpend.useResource;
export const refreshStatementSpend = statementSpend.refresh;

/** Saves the day for a card no statement email names, then reloads. Resolves to a message if either step failed. */
export async function saveClosingDay(cardId: string, day: number): Promise<string | null> {
  if (!saveStatementChoice(cardId, { day, period: "current" })) return "This browser won't save the day. Allow site storage and try again.";
  return await statementSpend.refreshAfterMutation() ? null : "Saved the day, but couldn't load its statements. Try again.";
}
