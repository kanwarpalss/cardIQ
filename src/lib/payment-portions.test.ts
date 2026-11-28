import { expect, it } from "vitest";
import { paymentPortions } from "./payment-portions";
it("a fully voucher-paid manual payment has an explicit zero card portion", () => {
  expect(paymentPortions(1000,1000,null)).toEqual({voucher:1000,card:0});
  expect(paymentPortions(1000,null,1000)).toEqual({voucher:0,card:1000});
});
it("derives the remaining split but rejects overspends and invalid money", () => {
  expect(paymentPortions(1000.25,600,null)).toEqual({voucher:600,card:400.25});
  for (const args of [[1000,1200,null],[1000,600,500],[1000,-1,1001],[null,100,null],[1000,Infinity,null]] as const) expect(() => paymentPortions(args[0],args[1],args[2])).toThrow();
});
