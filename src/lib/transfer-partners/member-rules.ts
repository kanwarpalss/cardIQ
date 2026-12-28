// Each programme's own rules about the points once they are there: when they
// expire, whether two people can put them together, and whether one member can
// book for another. The one home for all three, so nobody has to look them up
// again: My points shows them under each date, Plan uses `share` to decide
// what a family can combine, and the daily email job uses `clock` and `proof`
// to move a date forward by itself.
//
// Anything the published pages didn't settle says so. A `share` that is
// missing means Plan keeps the accounts apart: transfers can't be undone, so
// two people's points are only added up where a free, confirmed way exists.

import { validDay } from "../rewards/dates";
import type { Source } from "./cards";
import type { ProgramKey } from "./programs";

export type Cap = { who: "sender" | "receiver"; points: number; per: "month" | "year" };

/** A free way for two adults to put their points together. */
export type Share = {
  /** "transfer" sends an amount across; "pool" makes both balances count. */
  how: "transfer" | "pool";
  /** Fewest points one person can send at a time. */
  min?: number;
  caps?: Cap[];
};

export type MemberRules = {
  /** `short` sits under a date; `text` is the whole rule in plain words. Both
   *  say so when the programme's own pages didn't confirm it. */
  expiry: {
    short: string;
    text: string;
    /** Never expires, so a missing date is not a gap. */
    never?: boolean;
    /** How long points last from a day that counts. Only where one day resets the whole balance. */
    clock?: { days: number } | { months: number };
    /** What a changed balance proves happened. "rise": points were added, and
     *  adding always counts. "any": earning and spending both count and points
     *  can't move between members. Missing when a change could be something
     *  that doesn't count (a member's transfer, a survey bonus). */
    proof?: "rise" | "any";
  };
  share?: Share;
  shareText: string;
  /** null = the pages we could read don't say. */
  bookText: string | null;
  sources: Source[];
};

export const MEMBER_RULES_CHECKED_ON = "2026-12-28";

const source = (label: string, url: string): Source => ({ label, url });
const APART = "Points can’t be moved or pooled between two people.";
const NO_POOL_FOUND = "No way to pool points was found, so plans keep each person’s account apart.";

export const MEMBER_RULES: Record<ProgramKey, MemberRules> = {
  // ── Star Alliance ─────────────────────────────────────────────────────────
  krisflyer: {
    expiry: { short: "3 years after earning, at month end",
      text: "Each batch expires three years after you earned it, at the end of that month. Flying or spending doesn’t extend it." },
    shareText: "Miles can’t be moved or pooled between two adults.",
    bookText: "Add the traveller as a nominee first. You can have 5, adding one is free, and each stays for at least 6 months. A new nominee can only be booked on flights more than 72 hours away.",
    sources: [source("KrisFlyer expiry and extensions", "https://www.singaporeair.com/en_UK/it/faq/krisflyer-miles-earn-and-redeem/earning-and-redeeming-krisflyer-miles/")],
  },
  aeroplan: {
    expiry: { short: "36 months after your last activity", clock: { months: 36 }, proof: "rise",
      text: "Points expire after 36 months with no activity. Earning, spending and converting points all restart it. This has applied since 29 November 2026." },
    share: { how: "pool" },
    shareText: "Family Sharing puts 2 to 8 people’s points in one free pool. Each person can be in one pool at a time.",
    bookText: null,
    sources: [source("Aeroplan inactivity rule", "https://www.aircanada.com/in/en/aco/home/aeroplan/your-aeroplan/inactivity-policy.html")],
  },
  united: {
    expiry: { short: "Never", never: true, text: "Miles don’t expire." },
    share: { how: "pool" },
    shareText: "Pooling is free, with one leader and up to 4 others. A new member waits 72 hours. Pooled miles can’t pay for upgrades.",
    bookText: null,
    sources: [source("United miles pooling", "https://united.com/en/ae/mileageplus/miles-pooling")],
  },
  turkish: {
    expiry: { short: "3 years after earning, at year end",
      text: "Miles expire at the end of the calendar year, three years after you earn them. Flying doesn’t extend them. US$20 per 1,000 miles extends them once, by three years." },
    shareText: "Moving miles to someone else costs US$20 per 1,000, so plans keep each person’s account apart.",
    bookText: null,
    sources: [source("Turkish miles transfer", "https://turkishairlines.com/en-br/miles-and-smiles/program-content/transferring-miles")],
  },
  miles_and_more: {
    expiry: { short: "36 months after earning, at quarter end",
      text: "Miles expire 36 months after you earn them, at the end of that quarter. Elite status or a Miles & More card can protect them." },
    shareText: "Pooling is only for a list of European countries, and India isn’t on the one we found.",
    bookText: null,
    sources: [source("Miles & More expiry", "https://www.miles-and-more.com/row/en/general-information/help-and-contact/help/mileage-expiry.html")],
  },
  air_india: {
    expiry: { short: "24 months after your last paid flight, at month end",
      text: "A paid Air India or Air India Express flight keeps all your points for 24 months, to the end of that month. Points from cards, partners and surveys aren’t confirmed to extend them. Expired points can’t be brought back." },
    shareText: "A Family Pool joins up to 9 people, but only points earned after joining go in and only its head can spend them. It costs ₹500 once, and each person needs two paid flights first. Plans don’t count on it.",
    bookText: "You can book for someone else once your account has two paid flights on separate bookings.",
    sources: [source("Maharaja Club FAQs", "https://www.airindia.com/in/en/maharaja-club/faqs.html"), source("Air India Family Pool", "https://www.airindia.com/in/en/maharaja-club/family-pool.html")],
  },
  thai: {
    expiry: { short: "3 years after earning, at quarter end",
      text: "Miles expire three years after you earn them, at the end of that quarter. Activity doesn’t extend them." },
    shareText: "Moving miles to someone else costs THB 0.35 each and they keep their old expiry, so plans keep each person’s account apart.",
    bookText: null,
    sources: [source("Thai miles transfer", "https://www.thaiairways.com/de-de/content/about-royal-orchid-plus/transfer-miles/")],
  },
  eva: {
    expiry: { short: "36 months after earning, at month end",
      text: "Miles expire 36 months after you earn them, at the end of that month. Activity doesn’t extend them." },
    shareText: "Miles can only go to a registered nominee, and can’t be combined with that person’s own.",
    bookText: null,
    sources: [source("EVA miles transfer", "https://www.evaair.com/en-in/infinity-mileagelands/mileage-award-program/transfer-return-miles/")],
  },
  ethiopian: {
    expiry: { short: "Period not published clearly",
      text: "The pages we could read don’t say how long miles last, only that some activity extends miles that are about to expire. Go by the date in the account." },
    shareText: NO_POOL_FOUND,
    bookText: null,
    sources: [source("ShebaMiles FAQs", "https://shebamiles.ethiopianairlines.com/support/frequently-asked-questions")],
  },
  lifemiles: {
    expiry: { short: "12 months after you last earn, not confirmed",
      text: "Miles expire 12 months after you last earn any, or 24 months with elite status. Spending doesn’t restart it, and guides disagree on whether a card transfer does." },
    shareText: "Moving miles to someone else costs a fee, so plans keep each person’s account apart.",
    bookText: null,
    sources: [],
  },

  // ── oneworld ──────────────────────────────────────────────────────────────
  qatar_avios: {
    expiry: { short: "36 months after you last earn or spend",
      text: "Avios expire 36 months after you last earn, buy or spend any. Moving them to or from British Airways is reported not to count." },
    shareText: "Family & Friends only takes people who aren’t members yet, so two existing accounts can’t be joined.",
    bookText: "Add the traveller to My List first. It takes up to 4 members, and each stays for at least 6 months.",
    sources: [source("Privilege Club terms", "https://www.qatarairways.com/en-my/Privilege-Club/terms-and-conditions.html")],
  },
  ba_avios: {
    expiry: { short: "36 months after your last activity",
      text: "Avios expire after 36 months without collecting, spending, sharing or buying any. Moving them in from another Avios programme doesn’t count." },
    shareText: "A Household Account shares Avios between up to 7 people at one address, but we couldn’t confirm it is open to India, so plans don’t count on it.",
    bookText: "With a Household Account you can book for its members and 5 people on your Friends & Family list.",
    sources: [],
  },
  iberia: {
    expiry: { short: "36 months after your last activity", text: "Avios expire after 36 months with no activity." },
    shareText: "A Family Account joins up to 7 people for at least 12 months, and its Avios can’t move on to another airline. Plans don’t count on it.",
    bookText: "Name the traveller as a beneficiary first.",
    sources: [source("Iberia Avios FAQs", "https://www.iberia.com/es/faqs/iberiaplus/Avios/"), source("Iberia Family Account", "https://www.iberia.com/se/iberiaclub/family-Account")],
  },
  finnair: {
    expiry: { short: "18 months after you last earn or spend",
      text: "Avios expire 18 months after you last earn or spend any. Moving them between programmes or members doesn’t count." },
    shareText: "Avios can go to another member through the Finnair Shop. We couldn’t confirm the fee, so plans keep each person’s account apart.",
    bookText: "You can book for anyone.",
    sources: [],
  },
  asia_miles: {
    expiry: { short: "18 months after your last activity",
      text: "Miles expire after 18 months without earning or spending any. Miles from before 2020 follow an older fixed rule." },
    shareText: "Moving miles to someone else costs a fee, so plans keep each person’s account apart.",
    bookText: "Add the traveller to your Redemption Group first.",
    sources: [source("Cathay’s two expiry systems", "https://www.cathaypacific.com/cx/en_ID/faqs/cathay-membership-programme/asia-miles/new-expiry-arrangement/what-are-the-differences-between-time-based-and-activity-based-systems.html")],
  },
  jal: {
    expiry: { short: "36 months after earning, at month end",
      text: "Each batch expires at the end of the 36th month after the month you earned it. Activity doesn’t extend it. The cutoff is midnight in Japan, 8:30 pm in India." },
    shareText: "JAL Family Club lets a family living outside Japan combine miles when booking, for about 1,000 miles to join. India isn’t named in the rules, so plans don’t count on it.",
    bookText: null,
    sources: [],
  },
  qantas: {
    expiry: { short: "18 months after you last earn or spend",
      text: "Points expire after 18 months without earning or spending any. Moving points to family doesn’t count." },
    share: { how: "transfer", min: 5000 },
    shareText: "Free between close family: 5,000 to 6,00,000 points at a time.",
    bookText: null,
    sources: [source("Qantas family transfers", "https://www.qantas.com/fflyer/dyn/program/usingPoints/familyTransfers"), source("Qantas points expiry", "https://www.qantas.com/au/en/frequent-flyer/discover-and-join/your-qantas-points-expiry.html")],
  },
  aadvantage: {
    expiry: { short: "24 months after your last activity",
      text: "Miles expire after 24 months with no activity. Earning, spending, buying and moving miles all count." },
    shareText: "Moving miles to someone else costs a fee, so plans keep each person’s account apart.",
    bookText: null,
    sources: [],
  },

  // ── SkyTeam ───────────────────────────────────────────────────────────────
  flying_blue: {
    expiry: { short: "24 months after you last earn",
      text: "Miles expire 24 months after you last earn any. Elite members’ miles are protected." },
    shareText: "Flying Blue Family joins up to 8 people for free, but we couldn’t confirm it is open to India, so plans don’t count on it.",
    bookText: null,
    sources: [source("Flying Blue expiry update", "https://www.flyingblue.com/en/news/extend-your-flyingblue-miles")],
  },
  lotusmiles: {
    expiry: { short: "Period not published clearly",
      text: "The pages we could read don’t say how long miles last. Go by the date in the account. Vietnam Airlines has sold extensions in the past." },
    shareText: "A family account joins 2 to 10 people and its head books for everyone. It has to be set up first, so plans don’t count on it.",
    bookText: "The head of a family account can book for its members.",
    sources: [source("Lotusmiles family account", "https://www.vietnamairlines.com/be/en/familyaccount")],
  },
  virgin: {
    expiry: { short: "Never", never: true, text: "Virgin Points don’t expire." },
    shareText: "A Household Account joins up to 10 people at one address for at least 12 months, but we couldn’t confirm it is open to India, so plans don’t count on it.",
    bookText: null,
    sources: [source("Virgin Household Accounts", "https://www.virginatlantic.com/en-GB/flying-club/household-accounts")],
  },

  // ── No alliance ───────────────────────────────────────────────────────────
  etihad: {
    expiry: { short: "18 months after you last fly",
      text: "Miles expire after 18 months unless you fly. Platinum and Emerald members’ miles don’t expire." },
    shareText: "A family membership joins up to 9 people and only its head can spend the miles. It has to be set up first, so plans don’t count on it.",
    bookText: null,
    sources: [],
  },
  airasia: {
    expiry: { short: "24 months after earning, at month end",
      text: "Points expire 24 months after you earn them, at the end of that month. Activity doesn’t extend them." },
    shareText: "Moving points to someone else costs a fee, so plans keep each person’s account apart.",
    bookText: null,
    sources: [],
  },
  hainan: {
    expiry: { short: "Not found", text: "We couldn’t find a published expiry rule. Go by the date in the account." },
    shareText: NO_POOL_FOUND,
    bookText: null,
    sources: [],
  },
  spicejet: {
    expiry: { short: "24 months after earning, not confirmed", text: "Points are reported to expire 24 months after you earn them." },
    shareText: APART,
    bookText: null,
    sources: [],
  },
  indigo: {
    expiry: { short: "24 months after you last earn or spend",
      text: "BluChips stay as long as you earn or spend some every 24 months. IndiGo checks at the end of each month, and lost BluChips can’t be brought back." },
    shareText: "BluChips can’t be moved or pooled between two people.",
    bookText: "Add the traveller as a nominee first. You can have 5.",
    sources: [source("IndiGo BluChip", "https://www.goindigo.in/loyalty")],
  },

  // ── Hotels ────────────────────────────────────────────────────────────────
  accor: {
    expiry: { short: "365 days after points were last added", clock: { days: 365 }, proof: "rise",
      text: "Everything expires 365 days after points were last added, by a stay, a card transfer or a partner. Spending points doesn’t extend it." },
    shareText: APART,
    bookText: "The member has to be on the stay, so a booking from someone else’s account needs that person there.",
    sources: [source("Accor ALL terms", "https://all.accor.com/a/en/loyalty-program/legal/terms-and-conditions.html")],
  },
  marriott: {
    expiry: { short: "24 months after your last activity",
      text: "Points expire after 24 months with no activity. Staying, earning, buying, converting from a card and spending all restart it. Sending points to another member, or getting some, doesn’t." },
    share: { how: "transfer", min: 1000, caps: [{ who: "sender", points: 100000, per: "year" }, { who: "receiver", points: 500000, per: "year" }] },
    shareText: "Free between two members: at least 1,000 at a time, up to 1,00,000 sent and 5,00,000 received a year. Each account must be 30 days old with some activity, or 90 days old without.",
    bookText: "Marriott’s member support can book a points stay for someone else, up to 5 a year.",
    sources: [source("Marriott Bonvoy terms", "https://www.marriott.com/loyalty/terms/default.mi")],
  },
  hilton: {
    expiry: { short: "24 months after your last activity", clock: { months: 24 },
      text: "Points expire after 24 months with no activity. Stays, partner earning, buying and spending points restart it. Pooling points doesn’t, and guides disagree on whether a card transfer does." },
    share: { how: "transfer", min: 1000, caps: [{ who: "sender", points: 500000, per: "year" }, { who: "receiver", points: 2000000, per: "year" }] },
    shareText: "Free between members: at least 1,000 at a time, up to 5,00,000 sent and 20,00,000 received a year. A new account waits 30 days, or 90 without any activity.",
    bookText: null,
    sources: [source("Hilton Honors terms", "https://www.hilton.com/en/hilton-honors/terms/")],
  },
  ihg: {
    expiry: { short: "12 months after your last activity",
      text: "Points expire after 12 months without earning or spending any. They don’t expire while you hold elite status." },
    shareText: "Moving points to another member costs US$5 for every 1,000, so plans keep each person’s account apart.",
    bookText: null,
    sources: [],
  },
  wyndham: {
    expiry: { short: "4 years after earning, or 18 months idle",
      text: "Points expire 4 years after you earn them, or sooner if the account has no activity for 18 months." },
    shareText: APART,
    bookText: "You can book a room for someone else from your account.",
    sources: [],
  },
  radisson: {
    expiry: { short: "24 months after your last activity",
      text: "Points expire after 24 months with no activity. Radisson counts earning, spending, buying, and moving points to or from another member." },
    share: { how: "transfer", caps: [{ who: "receiver", points: 100000, per: "month" }] },
    shareText: "Free to up to 5 members a month, and each can receive up to 1,00,000 a month. It can take 24 hours. Both accounts must be over 30 days old.",
    bookText: null,
    sources: [source("Radisson Rewards FAQs", "https://www.radissonhotels.com/en-us/rewards/faq"), source("Radisson points transfer", "https://www.radissonhotels.com/en-us/rewards/redeem/transfer-points")],
  },
  shangri_la: {
    expiry: { short: "3 years after earning, not confirmed",
      text: "Points are reported to expire three years after you earn them, and an account with no activity for 36 months goes inactive." },
    shareText: "Shangri-La’s own help page says a booking has to use one account’s points. Another guide mentions family sharing, so plans keep each person’s account apart.",
    bookText: null,
    sources: [source("Shangri-La Circle terms", "https://www.shangri-la.com/en/corporate/shangrilacircle/terms-conditions/")],
  },
  club_itc: {
    expiry: { short: "24 months after you last earn or spend", clock: { months: 24 }, proof: "any",
      text: "Everything expires after 24 months in a row without earning or spending any points, and lost points can’t be brought back." },
    shareText: APART,
    bookText: null,
    sources: [source("Club ITC terms", "https://www.itchotels.com/in/en/clubitc/terms")],
  },
  orchid: {
    expiry: { short: "3 years after earning", text: "Points expire three years after you earn them." },
    shareText: NO_POOL_FOUND,
    bookText: null,
    sources: [],
  },
  postcard: {
    expiry: { short: "2 years after earning", text: "Points expire two years after they are added." },
    shareText: NO_POOL_FOUND,
    bookText: null,
    sources: [source("Postcard’s December rules", "https://www.creditkeeda.com/news/postcard-sunshine-points-validity-room-only-redemption")],
  },
};

/** The last day points stay valid when something that counts happened on
 *  `day`. A month that is too short ends on its last day: 24 months after
 *  29 February is 28 February. */
export function lastsUntil(clock: NonNullable<MemberRules["expiry"]["clock"]>, day: string): string | null {
  if (!validDay(day)) return null;
  const d = new Date(`${day}T00:00:00Z`);
  if ("days" in clock) d.setUTCDate(d.getUTCDate() + clock.days);
  else {
    const date = d.getUTCDate();
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() + clock.months + 1, 0);
    d.setUTCDate(Math.min(date, d.getUTCDate()));
  }
  return d.toISOString().slice(0, 10);
}
