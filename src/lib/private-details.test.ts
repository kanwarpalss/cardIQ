import { randomBytes } from "crypto";
import { readFileSync } from "fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

describe("the locked private details", () => {
  const original = process.env.ENCRYPTION_KEY;
  beforeEach(() => vi.resetModules());
  afterEach(() => {
    if (original === undefined) delete process.env.ENCRYPTION_KEY;
    else process.env.ENCRYPTION_KEY = original;
  });

  it.each([["no key", undefined], ["the wrong key", randomBytes(32).toString("hex")]])(
    "stops with a clear message on %s instead of guessing", async (_name, key) => {
      if (key === undefined) delete process.env.ENCRYPTION_KEY;
      else process.env.ENCRYPTION_KEY = key;
      const { reissuedCards } = await import("./private-details");
      expect(() => reissuedCards()).toThrow(/Couldn't unlock cardIQ's private details/);
    });

  it("keeps the values themselves out of the file", () => {
    const source = readFileSync(new URL("./private-details.ts", import.meta.url), "utf8");
    const locked = /const LOCKED = "([^"]*)"/.exec(source)?.[1] ?? "";
    expect(locked).toMatch(/^[0-9a-f]{200,}$/);
    expect(source.replace(locked, "")).not.toMatch(/\d{4}|@/);
  });
});
