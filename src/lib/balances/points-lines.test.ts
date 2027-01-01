import { describe, expect, it } from "vitest";
import { pointsLines } from "./points-lines";

// Made-up statements: no bank's real layout is known here, which is the point.
const figures = (...rows: string[]) => pointsLines(rows).flatMap((l) => l.figures);
const line = (text: string, ...n: number[]) => ({ text, figures: n });

describe("finding the figure, whatever the layout", () => {
  it("headings in one row, figures in the next", () => {
    expect(pointsLines(["Total Amount Due | 12,345.60", "Reward points summary", "Opening | Earned | Redeemed | Closing", "40,000 | 3,100 | 0 | 43,100"])).toEqual([
      line("Reward points summary"), line("Opening · Earned · Redeemed · Closing"), line("", 40000, 3100, 0, 43100)]);
  });
  it("one label and figure a row, or the figure above its label", () => {
    expect(pointsLines(["Reward points", "Opening balance | 40,000", "Closing balance | 43,100"])).toEqual([line("Reward points"), line("Opening balance", 40000), line("Closing balance", 43100)]);
    expect(figures("43,100", "Points balance")).toEqual([43100]);
  });
  it("headings stacked one under another", () => {
    expect(pointsLines(["Reward Points Summary", "Opening", "Earned", "Redeemed", "Closing", "12,000 | 500 | 0 | 12,500"])).toEqual([
      line("Reward Points Summary"), line("Opening"), line("Earned"), line("Redeemed"), line("Closing"), line("", 12000, 500, 0, 12500)]);
  });
  it.each([
    [["Reward Points Summary", "Statement Date | Opening | Earned | Closing", "15/11/2026 | 12,000 | 500 | 12,500"], [12000, 500, 12500]],
    [["Reward Points Summary", "16 Oct 2026 to 15 Nov 2026 | 12,000 | 500 | 12,500"], [12000, 500, 12500]],
    [["15 Nov 2026 | Reward Points Balance | 12,500"], [12500]],
    [["Reward Points Balance | 12,500 | Please note that reward points are subject to the terms and conditions of the programme."], [12500]],
    [["Your reward points summary for this statement period is set out in the table below.", "Opening | Earned | Closing", "12,000 | 500 | 12,500"], [12000, 500, 12500]],
    [[...Array.from({ length: 14 }, (_, i) => `Earn reward points on offer ${i + 1}`), "Reward Points Balance | 12,500"], [...Array.from({ length: 14 }, (_, i) => i + 1), 12500]],
  ])("%j", (rows, want) => expect(figures(...rows)).toEqual(want));
});

describe("reading a figure", () => {
  it.each([
    ["Points earned: 1,250", 1250], ["Points balance 1,23,456", 123456], ["Total points 123,456", 123456], ["Reward Points 12,34,567", 1234567], ["Reward Points 12,345.00", 12345], ["Reward Points | 12,345.00", 12345],
    ["Points reversed | -450", -450], ["Points reversed (450)", -450], ["Reward Points: -1,250", -1250],
    // A dash between a label and its figure isn't a minus.
    ["Reward Points - 1,250", 1250], ["Reward Points – 1,250", 1250], ["Points balance | 0", 0],
  ])("%s", (row, want) => expect(figures(row)).toEqual([want]));
});

describe("what is never offered as points", () => {
  it.each([
    "₹5,000", "₹ 5,000", "₹ | 5,000", "- ₹ 500", "Rs. 1,300", "Rs 5,000/-", "INR 1,400", "Rupees 500", "500 INR", "1,500.50", "Total Amount Due | 12,345.00",
    "2%", "5 % back", "10X", "10 X", "18/12/2026", "15-Oct-26", "22 Oct 2026", "as of 15th October, 2026", "December 18, 2026", "as of Oct 15 2026", "as of December 18", "Oct’26", "for FY 2026-27",
    "1234XXXXXXXX7508", "1234567890123456", "XXXX XXXX XXXX 1234", "4375 XXXX XXXX 9012", "card ending 1234",
  ])("%s", (rest) => expect(figures(`Reward Points | ${rest}`)).toEqual([]));
  it("purchases, which carry their own points, and sentences", () => {
    expect(figures("Date | Details | Reward Points | Amount", "18/12/2026 | SHOP | 24 | 1,200.00", "19 Dec | CAFE | 6 | 300", "Oct 15, 2026 | SHOP ONE | 40 | 2,000", "Points balance | 900")).toEqual([900]);
    expect(pointsLines(["You earn 4 reward points for every 100 spent on flights and 2 points on everything else you buy"])).toEqual([]);
  });
  it("anything at all in a statement that says nothing about points", () => {
    expect(pointsLines([])).toEqual([]);
    expect(pointsLines(["", " | ", "Credit limit | 5,00,000", "Total Amount Due | 12,345"])).toEqual([]);
  });
});
