import type { Source } from "./cards";
import type { ProgramKey } from "./programs";

export type RedemptionExample = { title: string; detail: string; points?: number };
/** Expiry, sharing and booking rules are in member-rules.ts, not here. */
export type PartnerGuide = {
  pitch: string;
  use: string;
  watch: string;
  examples?: RedemptionExample[];
  sources: Source[];
};

const source = (label: string, url: string): Source => ({ label, url });
export const PARTNER_GUIDES_CHECKED_ON = "2026-12-27";

export const PARTNER_GUIDES: Partial<Record<ProgramKey, PartnerGuide>> = {
  air_india: {
    pitch: "Air India awards and upgrades, plus Star Alliance",
    use: "Search Air India in points for a trip you actually take. Try a family domestic booking on a costly day, a one-way business award, or an upgrade after checking the eligible paid fare and upgrade price. HSBC Premier and TravelOne can fill a specific gap at 1:1.",
    watch: "Check the cash fee, actual cabin and all travellers before adding points. Partner seats have separate inventory and connections may require separate awards. To book for another person, Air India requires two eligible flights on different booking references credited to your account.",
    examples: [
      { title: "Delhi or Mumbai → London · Business", detail: "Published starting one-way award, per traveller. Use it to assess an actual long-haul top-up.", points: 100000 },
      { title: "Delhi → Bengaluru · Economy", detail: "Published one-way starting award, per traveller. Compare an evening or peak date you would otherwise pay for.", points: 7000 },
      { title: "Bengaluru → Chennai · Economy", detail: "Published one-way starting award, per traveller. Check the award fee against a cheap cash ticket.", points: 1500 },
    ],
    sources: [
      source("Air India’s published routes and prices", "https://www.airindia.com/content/air-india/in/en/newsroom/press-release/Air-India-announces-key-enhancements-to-Maharaja-Club.html"),
      source("Maharaja booking and expiry FAQs", "https://www.airindia.com/in/en/maharaja-club/faqs.html"),
      source("HSBC top-ups", "https://www.airindia.com/content/air-india/in/en/maharaja-club/partner-offers/hsbc-india.html"),
    ],
  },
  miles_and_more: {
    pitch: "Group B’s main route to Star Alliance business awards",
    use: "Start with Air India to Malé or Vietnam, or compare Turkish and other eligible partners for Europe. Check all seats in both directions and price taxes. The partner chart can make one-way business plus a paid return a better fit for a family.",
    watch: "The 25% child award discount applies on specified carriers, including Lufthansa and SWISS, and excludes Air India. Lufthansa Group pricing can be dynamic and the cash surcharges substantial. Miles stay in this programme. Axis permits up to 2L partner miles a calendar year and a minimum of 3,000 miles per transfer.",
    examples: [
      { title: "India ↔ Maldives · Three business seats", detail: "Partner chart for three full fares round trip at 30,000 each way. Search each direction and add the actual fees.", points: 180000 },
      { title: "India → Vietnam · One business seat", detail: "Partner chart, one way. Budget 2.25L miles for three full fares round trip.", points: 37500 },
      { title: "India → Europe · One business seat", detail: "Partner chart, one way. The booking screen prices Lufthansa Group awards separately.", points: 62500 },
    ],
    sources: [
      source("Partner chart and regions", "https://www.miles-and-more.com/content/dam/mmg/touchpoint/web/pdf/Flight_Awards_EN.pdf"),
      source("Award and child rules", "https://www.miles-and-more.com/it/en/general-information/terms-and-conditions/flight-awards.html"),
      source("Mileage expiry", "https://www.miles-and-more.com/row/en/general-information/help-and-contact/help/mileage-expiry.html"),
      source("Axis co-brand expiry protection", "https://application.axis.bank.in/webforms/axis-support/sub-issues/Cards-Credit-milesandmore-2.aspx"),
    ],
  },
  postcard: {
    pitch: "Buy a boutique stay you can already see yourself booking",
    use: "Start with The Postcard on the Arabian Sea at Maravanthe, a Goa property or Galle. Search with everyone travelling, compare the same room and cancellation terms, then transfer only the amount the booking will accept.",
    watch: "One Sunshine Point offsets ₹1 of eligible room charges or associated taxes. The December update requires online redemption at booking. Room inventory is limited, and dining, spa and extras need separate payment. Check cash packages and points refund rules.",
    examples: [
      { title: "Maravanthe or Goa · One luxury break", detail: "A ₹75,000 eligible room bill would use 75,000 Sunshine Points. This is a conversion example, with rates and availability set by the hotel." },
      { title: "Galle · A trip built around the stay", detail: "Compare the family room’s points-eligible rate with its best cash package, including meals and cancellation terms." },
    ],
    sources: [
      source("Postcard’s December announcement", "https://www.nitter.cf/PostcardHotel/status/2131720268800475276"),
      source("Detailed December redemption rules", "https://www.creditkeeda.com/news/postcard-sunshine-points-validity-room-only-redemption"),
      source("Browse Postcard properties", "https://www.postcardresorts.com/living"),
    ],
  },
  aeroplan: {
    pitch: "Compare flexible Star Alliance business itineraries",
    use: "Search Aeroplan and Miles & More side by side for the identical cabin and operating airline. Try India to Europe on eligible partners or India to Southeast Asia. Aeroplan can be useful for a one-way itinerary with a stopover, where permitted.",
    watch: "Aeroplan prices by region and distance. Partner seats can have a fixed chart or variable pricing on designated carriers. The published partner fee is CAD 39 per ticket. Add taxes, inspect every segment’s cabin and search for the whole party.",
    examples: [
      { title: "India → Europe · Partner business", detail: "Shortlist a single connection or nonstop, then price the actual mileage band and segment cabin in the Aeroplan search." },
      { title: "India → Vietnam · Compare a stopover", detail: "Use the multi-city reward search to compare a stopover with an ordinary connection, then compare against the Miles & More partner chart." },
    ],
    sources: [
      source("Flight reward chart", "https://www.aircanada.com/content/dam/aircanada/loyalty-content/documents/flight-rewards-chart-june2026-en.pdf"),
      source("Booking, stopovers and partner fee", "https://www.aircanada.com/ca/en/aco/home/aeroplan/redeem/air-canada.html"),
      source("Aeroplan inactivity policy for India", "https://www.aircanada.com/in/en/aco/home/aeroplan/your-aeroplan/inactivity-policy.html"),
    ],
  },
  krisflyer: {
    pitch: "Book Vietnam via Singapore with miles you already hold",
    use: "Search Singapore Airlines for Business Saver in each direction. Try multiple departure dates and compare a business outbound with a paid or economy return. Start with miles due to expire first.",
    watch: "Book only after finding the required Saver seats. A child with a seat needs the full number of miles. Advantage and Access can quote substantially more. Check refund terms when the miles would expire before a cancellation.",
    examples: [
      { title: "India → Vietnam · Business Saver", detail: "Singapore Airlines chart, one way per traveller at the published Saver rate.", points: 47500 },
      { title: "India → Vietnam · Three Business Saver seats", detail: "One way for three travellers at the full mileage price, before fees.", points: 142500 },
    ],
    sources: [
      source("Current Singapore Airlines award chart", "https://www.singaporeair.com/content/dam/sia/web-assets/pdfs/ppsclub-krisflyer/krisflyer/progupdates/awardcharts/Singapore_Airlines_One-Way_AdvantageSaver_Award_Chart_261002.pdf"),
      source("Saver, Advantage and child fares", "https://www.singaporeair.com/en_UK/us/ppsclub-krisflyer/use-miles/redeem-miles/"),
      source("KrisFlyer expiry and extensions", "https://www.singaporeair.com/en_UK/it/faq/krisflyer-miles-earn-and-redeem/earning-and-redeeming-krisflyer-miles/"),
    ],
  },
  hilton: {
    pitch: "Use Hilton for a specific standard-room resort award",
    use: "Compare Conrad Maldives Rangali with a Hilton or participating luxury partner elsewhere. For an eligible Silver-or-higher member, price five consecutive nights as one all-points standard-room booking to see the fifth-night benefit.",
    watch: "A standard award and a premium award can have very different prices. Search with your child included. Some Rangali water villas exclude under-16s. Add transfers from Malé, meals and any green tax or extra-guest charges shown for your room.",
    sources: [
      source("Hilton member terms and fifth-night rule", "https://www.hilton.com/en/hilton-honors/terms/"),
      source("Conrad Maldives occupancy and charges", "https://www.hilton.com/en-gb/hotels/mlehici-conrad-maldives-rangali-island/resort/"),
    ],
  },
  ihg: {
    pitch: "Compare luxury resorts in Vietnam and the Maldives",
    use: "Search Regent Phu Quoc, InterContinental Phu Quoc, InterContinental Danang and InterContinental Maldives on your dates. Compare nightly reward prices, then top up the lowest-priced suitable room you can book.",
    watch: "Award pricing and inventory change. Check room occupancy, cancellations, airport or seaplane transfers and breakfast. Budget separately for a suite or villa if only a standard room appears on points.",
    sources: [
      source("IHG One Rewards member terms", "https://www.ihg.com/content/gb/en/customer-care/member-tc.html"),
      source("Regent Phu Quoc", "https://www.ihg.com/regent/hotels/us/en/phu-quoc/pqcrr/hoteldetail"),
      source("InterContinental Phu Quoc occupancy", "https://www.ihg.com/intercontinental/hotels/us/en/phu-quoc/pqccp/hoteldetail"),
    ],
  },
  orchid: {
    pitch: "A smaller balance for Indian heritage stays or dining",
    use: "Consider a participating heritage or wellness property, or a restaurant you use. Ask the hotel to confirm the direct rate and that your dates and bill items accept Petals. Transfer for that bill rather than an unspecified future stay.",
    watch: "A Petal is worth ₹1 at participating hotels and restaurants. The rewards store uses a different value. Book rooms through the programme or participating property and verify which portions of the bill can be covered.",
    sources: [source("Orchid Petals and participating-property terms", "https://www.orchidhotel.com/orchidrewards/terms-conditions/")],
  },
  accor: {
    pitch: "Apply an existing balance to a luxury hotel’s eligible rate",
    use: "Compare participating Sofitel, MGallery, Fairmont, Raffles or Pullman rates. Use ALL Reward points against a stay you can book directly. The hotel redemption rate is €40 per 2,000 points.",
    watch: "Check that the property and booking rate take points, and compare with your best comparable cash rate. Eligible on-property dining can follow separate rules. A points redemption alone does not extend your balance.",
    sources: [source("ALL redemption and validity terms", "https://all.accor.com/a/en/loyalty-program/legal/terms-and-conditions.html")],
  },
  qatar_avios: {
    pitch: "Search for Qsuites before topping up Avios",
    use: "Search Qatar Business via Doha for every traveller. Start with Classic awards, compare the cash charges and check the aircraft and seat map. Check HSBC Premier or TravelOne for a top-up. Linked Qatar and British Airways accounts can move Avios in either direction, and each airline prices its own awards.",
    watch: "Flexi awards can cost twice the Classic price. Aircraft can change. Consider IndusInd Avios for a planned redemption or spend milestone. The ₹10,000 joining fee plus GST earns 20,000 welcome Avios and the ₹5,000 annual fee plus GST earns 5,000 renewal Avios. Check your offer for milestones and tier benefits. Choose Qatar if that’s where you usually book.",
    sources: [
      source("Qatar Privilege Club Avios rules", "https://www.qatarairways.com/en/Privilege-Club/terms-and-conditions.html"),
      source("Move Avios between Qatar and British Airways", "https://www.britishairways.com/content/the-british-airways-club/avios/combine-avios"),
      source("Qatar banking partners", "https://www.qatarairways.com/en/Privilege-Club/our-partners.html"),
      source("IndusInd earn and renewal terms", "https://bank.indusind.bank.in/in/en/personal/cards/credit-card/avios-visa-infinite-credit-card.html"),
      source("IndusInd schedule of fees", "https://bank.indusind.bank.in/content/dam/indusind-corporate/schedule-of-charges/credit-cards/MITC_Premium.pdf"),
    ],
  },
  flying_blue: {
    pitch: "Compare Air France or KLM business to Europe",
    use: "Search departures from India via Paris or Amsterdam. Check monthly Promo Rewards, one-way business pricing and an alternate India gateway for the same travel dates.",
    watch: "Check taxes, carrier charges, operating cabin and all seats. Dynamic pricing can make adjacent departures very different.",
    sources: [source("Flying Blue’s current expiry update", "https://www.flyingblue.com/en/news/extend-your-flyingblue-miles")],
  },
  marriott: {
    pitch: "Use Bonvoy for stays that justify the points price",
    use: "Compare a St. Regis, Ritz-Carlton, Luxury Collection or other participating hotel against your best cash offer. Price a five-night redemption to see if Stay for 5, Pay for 4 applies.",
    watch: "Room prices move. Premium rooms, extra guests, resort transfers and extras can change the value. Use the same room and cancellation terms in the cash comparison.",
    sources: [source("Bonvoy member terms", "https://www.marriott.com/loyalty/terms/default.mi"), source("Bonvoy inactivity rule", "https://help.marriott.com/s/article/marriott-points-expiration-rules")],
  },
  club_itc: {
    pitch: "Use Green Points on a participating ITC stay or meal",
    use: "Apply saved Green Points to a direct booking or dining bill you already want, subject to the property’s participation. Check eligible charges at the property before planning to cover the bill.",
    watch: "ITC cites ₹1 per Green Point for eligible use. Club ITC is absent from Axis’s current partner list, so use saved points or check other ways to earn.",
    sources: [source("Club ITC FAQs", "https://www.itchotels.com/content/itchotels/language-masters/en/clubitc/faqs.html")],
  },
  indigo: {
    pitch: "Use selectively on an expensive domestic flight",
    use: "Price your usual domestic route in cash and BluChips, then compare the net saving. Where IndiGoStretch is offered, compare the price of that specific seat before moving points.",
    watch: "The number of BluChips needed depends on the redemption. Compare the total including fees, ancillaries and cancellation conditions. Check whether your intended passengers qualify as nominees.",
    sources: [source("IndiGo BluChip terms", "https://www.goindigo.in/loyalty/terms-and-conditions.html")],
  },
  radisson: {
    pitch: "Top up for a specific Radisson Collection or Blu stay",
    use: "Compare a Radisson Collection or Blu direct booking in cash and in points for the same room. Use saved points for an eligible bill where the cash saving is meaningful.",
    watch: "Compare the points quote with member discounts and the actual cash amount due. The programme limits which activities extend points.",
    sources: [source("Radisson membership terms", "https://www.radissonhotels.com/en-us/terms-and-conditions")],
  },
  airasia: {
    pitch: "Use for a specific short-haul flight in Southeast Asia",
    use: "Price a regional AirAsia leg you need for Vietnam or a wider Southeast Asia itinerary, including bags and seat selection.",
    watch: "AirAsia makes more sense as a useful connection than as the main luxury transfer. Compare the cash price across airlines before committing points.",
    sources: [source("AirAsia membership and points validity", "https://www.airasia.com/aa/rewards/en/gb/rewards-membership.html")],
  },
  spicejet: {
    pitch: "Use existing points for a flight you are ready to book",
    use: "Compare the all-in cash and award price for an operating flight you already need. Check the fare and refund terms before redeeming.",
    watch: "This is a targeted domestic use. For flexible travel or premium cabins, keep your bank points available for the airline you can actually book.",
    sources: [source("SpiceClub FAQs and terms", "https://corporate.spicejet.com/SpiceClub.aspx")],
  },
  wyndham: {
    pitch: "Check a named resort against Wyndham’s award tiers",
    use: "Pull up an actual resort, such as a Wyndham or Dolce property in Asia, and compare room type and points price with the best cancellable cash rate.",
    watch: "Check the published category and actual award inventory. Compare resort fees, breakfast and child occupancy.",
    sources: [source("Wyndham Rewards terms", "https://www.wyndhamhotels.com/wyndham-rewards/terms")],
  },
  ba_avios: {
    pitch: "Compare oneworld short hops and off-peak UK flights",
    use: "Check British Airways Reward Flight Saver for an off-peak departure or compare a specific oneworld route. Use the Qatar booking engine as a cross-check where both cover the flight.",
    watch: "The same flight can have a different Avios price, fees and change rules in each programme. Check each direction and passenger count.",
    sources: [source("British Airways Club terms", "https://www.britishairways.com/content/the-british-airways-club/about-the-club/terms-and-conditions")],
  },
  finnair: {
    pitch: "Compare Finnair business via Helsinki",
    use: "Search Finnair-operated business to Helsinki first. Compare the same flight and charges with the Avios programmes you can reach.",
    watch: "Check which account should receive the points before transfer. Each programme sets its own award prices and availability.",
    sources: [source("Finnair Avios validity", "https://www.finnair.com/gb-en/frequently-asked-questions/finnair-plus/when-do-my-avios-expire--1905030")],
  },
  asia_miles: {
    pitch: "Check Cathay business via Hong Kong",
    use: "Compare Cathay-operated business to Hong Kong or onward in Asia. Price a directly bookable Cathay award against the same route through other oneworld programmes.",
    watch: "Compare surcharges, all cabins and connecting segments. The bank transfer and the award ticket are separate transactions.",
    sources: [source("Cathay’s two expiry systems", "https://www.cathaypacific.com/cx/en_ID/faqs/cathay-membership-programme/asia-miles/new-expiry-arrangement/what-are-the-differences-between-time-based-and-activity-based-systems.html")],
  },
  jal: {
    pitch: "Check Japan Airlines business for a trip to Japan",
    use: "Try JAL-operated business to Tokyo, showing the final points and cash cost. Compare against partner programmes that can book the same seat.",
    watch: "A waitlist or a costlier award is different from a bookable base-price seat. Check the actual quote before topping up.",
    examples: [
      { title: "Delhi or Bengaluru → Tokyo · Business", detail: "Published base one-way price per traveller on JAL. Award Ticket PLUS may price higher. Check seats and fees.", points: 40000 },
      { title: "Delhi or Bengaluru → Tokyo · Economy", detail: "Published base one-way price per traveller on JAL. Compare the award’s cash charges with the paid fare.", points: 17500 },
    ],
    sources: [
      source("JAL mileage validity", "https://www.jal.co.jp/jp/en/jmb/validity/"),
      source("JAL award chart and PLUS pricing", "https://www.jal.co.jp/jp/en/jalmile/use/jal/inter/routemiles.html"),
      source("JAL tier exceptions", "https://www.jal.co.jp/jp/en/jalmile/flyon/status-service/miles/"),
    ],
  },
  qantas: {
    pitch: "Compare Classic Rewards for Australia",
    use: "Search Qantas and eligible partner awards for a planned Australia trip, then compare points and fees on the same flight.",
    watch: "Compare Classic and other reward types separately. Input every passenger because useful business inventory can be thin.",
    sources: [source("Qantas expiry policy", "https://www.qantas.com/en-au/frequent-flyer/member-support/points-expiry")],
  },
  united: {
    pitch: "Cross-check Star Alliance flights to North America",
    use: "Search United and Star Alliance awards side by side with Aeroplan. Go segment by segment to see where the long-haul cabin is actually business.",
    watch: "Compare the final mileage and cash charges. United’s own award prices vary by itinerary and date.",
    sources: [source("United’s MileagePlus mileage policy", "https://promo.united.com/partner/?env=prd&pid=LYFT")],
  },
  turkish: {
    pitch: "Check Turkish business via Istanbul",
    use: "Try Turkish-operated business to Istanbul and onward to Europe. Price the full itinerary and the taxes in Miles&Smiles and in a Star Alliance alternative.",
    watch: "Some itineraries add large surcharges or price connecting sectors separately. Check the long-haul cabin and the change policy.",
    sources: [source("Miles&Smiles terms", "https://www.turkishairlines.com/en-tr/miles-and-smiles/terms-and-conditions/")],
  },
  thai: {
    pitch: "Compare Thai business via Bangkok",
    use: "Check Thai-operated awards for a Bangkok or onward Asian trip, then compare the exact flight through another Star Alliance programme.",
    watch: "Check which partner and route the award chart covers, and compare surcharges and cancellation policies before transferring.",
    sources: [source("Royal Orchid Plus programme conditions", "https://www.thaiairways.com/en-gb/content/about-royal-orchid-plus/royal-orchid-plus-program-conditions/")],
  },
  ethiopian: {
    pitch: "Look at Ethiopian business for an Africa itinerary",
    use: "Search a specific Ethiopian-operated routing via Addis Ababa and check both the flight and connection. Compare the same seat through other Star Alliance partners.",
    watch: "Check cash surcharges and ticket servicing before transferring. Search the exact flight and cabin to avoid assuming availability from the alliance alone.",
    sources: [source("Ethiopian ShebaMiles", "https://shebamiles.ethiopianairlines.com/")],
  },
  etihad: {
    pitch: "Compare Etihad Guest business via Abu Dhabi",
    use: "Start with an actual Etihad-operated business award. Compare its net cash charge and points price with a comparable Qatar or other flight.",
    watch: "An award’s cancellation rules and cash charge matter especially on an uncertain trip. Read the quoted fare conditions before topping up.",
    sources: [source("Etihad Guest FAQs and validity", "https://www.etihad.com/en-ma/help/faq/etihad-guest")],
  },
  lotusmiles: {
    pitch: "Check Vietnam Airlines for the simplest Vietnam routing",
    use: "Compare Vietnam Airlines’ own business awards with Singapore Airlines and other options for the same trip. A suitable nonstop can outweigh a small mileage difference.",
    watch: "Axis already used the lower 5:2 ratio in December. Check the online award quote, route and fees before moving points.",
    sources: [source("Vietnam Airlines Lotusmiles", "https://www.vietnamairlines.com/vn/en/lotusmile")],
  },
  shangri_la: {
    pitch: "Use Circle Points for a specific hotel or dining experience",
    use: "Price an eligible Shangri-La stay or participating restaurant directly. Compare the amount the points offset with the best package you could book.",
    watch: "Check the property, currency and booking-rate exclusions before topping up. Pay attention to whether the points can cover a room upgrade.",
    sources: [source("Shangri-La Circle Programme", "https://www.shangri-la.com/en/corporate/shangrilacircle/")],
  },
  virgin: {
    pitch: "Check one-way Upper Class or a named partner flight",
    use: "Compare Virgin Atlantic Upper Class from an India gateway. Check the total cash charge and the partner programme’s quote where the same flight is available.",
    watch: "Dynamic points prices and carrier surcharges can make a high cash fare look like a better award than it is. Compare against the fare you’d pay.",
    sources: [source("Virgin Atlantic Flying Club", "https://www.virginatlantic.com/en-GB/flying-club")],
  },
  eva: {
    pitch: "Compare EVA long-haul business via Taiwan",
    use: "Search a specific EVA-operated itinerary and compare Infinity MileageLands with Aeroplan or another Star Alliance programme before moving points.",
    watch: "Check the allowed itinerary, all passenger seats and the ticketing channel. The same operating airline can have different seat access in different programmes.",
    sources: [source("EVA Infinity MileageLands terms", "https://www.evaair.com/en-global/infinity-mileagelands/join-us/terms-and-conditions/")],
  },
  lifemiles: {
    pitch: "Cross-check a Star Alliance business seat in LifeMiles",
    use: "Use LifeMiles when the full itinerary is bookable and compares well against Aeroplan or Miles & More. Check availability before buying or transferring any points.",
    watch: "Check each segment’s cabin and the change or cancellation charge. Review cash fees and the support channel.",
    sources: [source("LifeMiles programme", "https://www.lifemiles.com/")],
  },
  iberia: {
    pitch: "Compare Iberia business for a trip via Madrid",
    use: "Search an Iberia-operated leg and compare the Avios and cash quote with British Airways or Qatar. Pair it with an India feeder flight only when the connection is workable.",
    watch: "Read each award’s cancellation conditions. Give separate tickets enough time to connect.",
    sources: [source("Iberia Club", "https://www.iberia.com/gb/iberiaplus/")],
  },
  aadvantage: {
    pitch: "Check oneworld partner business for a specific route",
    use: "Compare an eligible partner award with the Avios options for the same cabin. Use an existing balance where it saves cash on a booking you can see.",
    watch: "Check partner inventory, routing and surcharges first. Bank transfer options vary by card.",
    sources: [source("AAdvantage programme", "https://www.aa.com/i18n/aadvantage-program/aadvantage-program.jsp")],
  },
  hainan: {
    pitch: "Check a specific Hainan or eligible partner award",
    use: "Compare a directly bookable award via China for the itinerary you need. Use points for a named flight with a clear saving.",
    watch: "Check booking channels and servicing, the actual operating carrier and the cash charge before adding to the balance.",
    sources: [source("Fortune Wings Club", "https://www.hainanairlines.com/")],
  },
};
