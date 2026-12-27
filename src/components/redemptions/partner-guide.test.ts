import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { RedemptionsData } from "@/lib/redemptions-data";
import PartnerGuide from "./PartnerGuide";

describe("the Partners landing guide", () => {
  it("shows guide entries and a known balance without requiring a search", () => {
    const data: RedemptionsData = {
      cards: [], vouchers: [], rewards: [], expiring: [], error: null,
      perksTableMissing: false, vouchersTableMissing: false, expiryColumnMissing: false,
      loyalty: [{
        id: "account-example", program_name: "Maharaja Club", program_type: "airline",
        points_balance: 48000, points_expire_on: null, source: "parsed", updated_at: "2026-12-01T00:00:00Z",
        member_id: null, tier: null, tier_expires_on: null, linked_card: null, notes: null,
      }],
    };
    const html = renderToStaticMarkup(createElement(PartnerGuide, {
      data, expiries: [], onAccounts: () => {}, onTransfers: () => {},
    }));
    expect(html).toContain("Air India Maharaja Club");
    expect(html).toContain("48,000 points");
    expect(html).toContain("Personal expiry unrecorded");
    expect(html).toContain("Postcard Sunshine Club");
    expect(html).not.toContain("No partners match these choices");
  });
});
