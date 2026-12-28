// Public starting prices, read by hand from the pages named on each one. They
// make Plan useful before any automatic check has run; newer checks replace
// them (book.ts). Nothing personal belongs here: this repo is public.

import type { ProgramKey } from "@/lib/transfer-partners/programs";
import type { AwardPrice, Style } from "./book";

const KF = "https://mainlymiles.com/krisflyer-award-prices-by-route/";
const KF_CHART = "https://www.singaporeair.com/content/dam/sia/web-assets/pdfs/ppsclub-krisflyer/krisflyer/progupdates/awardcharts/Singapore_Airlines_One-Way_AdvantageSaver_Award_Chart_261002.pdf";
const MM = "https://www.miles-and-more.com/content/dam/mmg/touchpoint/web/pdf/Flight_Awards_EN.pdf";
const AI = "https://book1a.com/air-india-award-chart.pdf";
const AI_PRESS = "https://www.airindia.com/content/air-india/in/en/newsroom/press-release/Air-India-announces-key-enhancements-to-Maharaja-Club.html";
const JAL = "https://www.jal.co.jp/jp/en/jalmile/use/jal/inter/routemiles.html";
const BLR_SIN = "https://travelwith.cc/routes/blr-sin";
const SG_HOTELS = "https://upgradedpoints.com/travel/hotels/best-singapore-hotels-book-points/";
const ALOFT = "https://upgradedpoints.com/travel/hotels/best-aloft-hotels/";

type Row = [place: string, style: Style, program: ProgramKey, title: string, detail: string, stops: number, points: number,
  taxes: number | null, moves: boolean, source: string, checked: string];

const flights = ([
  ["BLR>SIN", "economy", "krisflyer", "Singapore Airlines", "Economy, nonstop", 0, 19000, 5000, false, KF, "2026-12-27"],
  ["BLR>SIN", "luxury", "krisflyer", "Singapore Airlines", "Business, nonstop", 0, 45000, 6000, false, KF, "2026-12-27"],
  ["BLR>SIN", "economy", "miles_and_more", "Singapore Airlines", "Economy, nonstop", 0, 21000, null, false, BLR_SIN, "2026-12-27"],
  ["BLR>SIN", "luxury", "miles_and_more", "Singapore Airlines", "Business, nonstop", 0, 37500, null, false, BLR_SIN, "2026-12-27"],
  ["BLR>SIN", "economy", "ba_avios", "Malaysia Airlines", "Economy, via Kuala Lumpur", 1, 19000, null, false, BLR_SIN, "2026-12-27"],
  ["BLR>SIN", "luxury", "ba_avios", "Malaysia Airlines", "Business, via Kuala Lumpur", 1, 38500, null, false, BLR_SIN, "2026-12-27"],
  ["BLR>SIN", "economy", "air_india", "Air India", "Economy, via Chennai on two bookings", 1, 13500, null, true, AI, "2026-12-27"],
  ["BLR>SIN", "luxury", "air_india", "Air India", "Business from Chennai, reached separately", 1, 50000, null, true, AI, "2026-12-27"],
  ["MAA>SIN", "economy", "air_india", "Air India", "Economy, nonstop", 0, 12000, null, true, AI, "2026-12-27"],
  ["MAA>SIN", "luxury", "air_india", "Air India", "Business, nonstop", 0, 50000, null, true, AI, "2026-12-27"],
  ["BLR>BKK", "economy", "air_india", "Air India", "Economy", 0, 12000, null, true, AI, "2026-12-27"],
  ["DEL>MLE", "luxury", "air_india", "Air India", "Business, nonstop", 0, 40000, null, true, AI, "2026-12-27"],
  ["DEL>LON", "luxury", "air_india", "Air India", "Business, nonstop", 0, 100000, null, true, AI_PRESS, "2026-12-27"],
  ["BOM>LON", "luxury", "air_india", "Air India", "Business, nonstop", 0, 100000, null, true, AI_PRESS, "2026-12-27"],
  ["DEL>BLR", "economy", "air_india", "Air India", "Economy, nonstop", 0, 7000, null, true, AI_PRESS, "2026-12-27"],
  ["BLR>MAA", "economy", "air_india", "Air India", "Economy, nonstop", 0, 1500, null, true, AI_PRESS, "2026-12-27"],
  ["BLR>TYO", "economy", "jal", "Japan Airlines", "Economy, nonstop", 0, 17500, null, true, JAL, "2026-12-27"],
  ["BLR>TYO", "luxury", "jal", "Japan Airlines", "Business, nonstop", 0, 40000, null, true, JAL, "2026-12-27"],
  ["DEL>TYO", "economy", "jal", "Japan Airlines", "Economy, nonstop", 0, 17500, null, true, JAL, "2026-12-27"],
  ["DEL>TYO", "luxury", "jal", "Japan Airlines", "Business, nonstop", 0, 40000, null, true, JAL, "2026-12-27"],
  ["DEL>MLE", "luxury", "miles_and_more", "Air India", "Business, nonstop", 0, 30000, null, false, MM, "2026-12-27"],
  ["BLR>SGN", "luxury", "krisflyer", "Singapore Airlines", "Business, via Singapore", 1, 47500, null, false, KF_CHART, "2026-12-27"],
  ["BLR>HAN", "luxury", "krisflyer", "Singapore Airlines", "Business, via Singapore", 1, 47500, null, false, KF_CHART, "2026-12-27"],
] as Row[]).map(([place, style, program, title, detail, stops, points, taxes, moves, source_url, checked_on]): AwardPrice => ({
  kind: "flight", place, style, program, title, detail, stops, points, moves, source_url, checked_on,
  cash: taxes, currency: taxes == null ? null : "INR",
}));

type Stay = [place: string, style: Style, program: ProgramKey, title: string, points: number, usd: number, source: string];

const hotels = ([
  ["SIN", "luxury", "marriott", "The St. Regis", 50000, 394, SG_HOTELS],
  ["SIN", "luxury", "marriott", "JW Marriott South Beach", 62000, 355, SG_HOTELS],
  ["SIN", "luxury", "marriott", "The Singapore EDITION", 64000, 350, SG_HOTELS],
  ["SIN", "luxury", "ihg", "InterContinental Robertson Quay", 43000, 230, SG_HOTELS],
  ["SIN", "luxury", "hilton", "Conrad Orchard", 70000, 252, SG_HOTELS],
  ["SIN", "luxury", "hilton", "Conrad Marina Bay", 80000, 297, SG_HOTELS],
  ["SIN", "economy", "marriott", "Aloft Novena", 22000, 195, ALOFT],
  ["SIN", "economy", "marriott", "The Serangoon House Little India", 26400, 130, SG_HOTELS],
  ["SIN", "economy", "ihg", "voco Orchard", 39000, 217, SG_HOTELS],
  ["SIN", "economy", "ihg", "Hotel Indigo Katong", 45000, 194, SG_HOTELS],
] as Stay[]).map(([place, style, program, title, points, usd, source_url]): AwardPrice => ({
  kind: "hotel", place, style, program, title, detail: "", stops: null, points, moves: true, source_url,
  cash: usd, currency: "USD", checked_on: "2026-11-19",
}));

export const SEED: AwardPrice[] = [...flights, ...hotels];
