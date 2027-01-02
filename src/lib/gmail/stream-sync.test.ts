import { afterEach, expect, it, vi } from "vitest";
import { runFullSync } from "./stream-sync";

afterEach(() => vi.unstubAllGlobals());

it("keeps the successful bank count and reports a partial failure in the order result", async () => {
  vi.stubGlobal("fetch", vi.fn()
    .mockResolvedValueOnce(new Response('{"status":"done","new_txns":1,"errors":[]}\n'))
    .mockResolvedValueOnce(new Response('{"status":"done","new_orders":0,"errors":["Fixture read failed"]}\n')));

  const result = await runFullSync(undefined, () => {});

  expect(result.newTxns).toBe(1);
  expect(result.bankError).toBeNull();
  expect(result.ordersError).toMatch(/order emails.*retry/i);
});

it("keeps order and voucher counts even when the bank result reports an error", async () => {
  vi.stubGlobal("fetch", vi.fn()
    .mockResolvedValueOnce(new Response('{"status":"done","new_txns":0,"errors":["Fixture write failed"]}\n'))
    .mockResolvedValueOnce(new Response('{"status":"done","new_orders":1,"new_vouchers":2,"errors":[]}\n')));

  const result = await runFullSync(undefined, () => {});

  expect(result).toMatchObject({ newOrders: 1, newVouchers: 2, ordersError: null });
  expect(result.bankError).toMatch(/bank emails.*retry/i);
});

it("does not turn an aborted order fetch into successful completion", async () => {
  vi.stubGlobal("fetch", vi.fn()
    .mockResolvedValueOnce(new Response('{"status":"done","new_txns":0,"errors":[]}\n'))
    .mockRejectedValueOnce(new DOMException("Stopped", "AbortError")));

  await expect(runFullSync(undefined, () => {})).rejects.toMatchObject({ name: "AbortError" });
});
