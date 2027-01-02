// Keyword-based default categorization for Indian merchants.
// User-defined mappings in merchant_mappings table take priority.
// Order matters — first match wins, so put more specific rules above broader
// ones. That is also how the two-tier split works (V2 feature A): a
// subcategory rule ("Dining · Coffee") sits ABOVE its parent's base rule, so
// "Starbucks" hits Coffee before the generic Dining net catches it.
//
// Rules without a subcategory leave it null — the txn renders as just the
// category. Every keyword lives in exactly ONE rule (ARCH-04).
//
// A keyword matches whole words (a plural "s" is fine). Matching letters inside
// a word filed Licious under insurance ("lic"), Froyo under hotels ("oyo") and
// every "… Hospitality" restaurant under hospitals. Keywords banks run together
// with other text are listed in RUN_TOGETHER.

export const CATEGORY_RULES: readonly { category: string; subcategory?: string; keywords: string[] }[] = [
  {
    category: "Home & Bills",
    subcategory: "Rent",
    keywords: ["red giraffe", "nobroker", "no broker", "magicbricks", "rent payment", "housingedge"],
  },
  {
    // Bought through a card portal: file it by what it is, above the portal rule.
    category: "Travel",
    subcategory: "Flights",
    keywords: ["flight via", "ct flight", "emt flight", "yatra flight", "twp flight"],
  },
  {
    category: "Healthcare",
    subcategory: "Pharmacy",
    keywords: ["pharmeasy"],
  },
  {
    category: "Shopping",
    keywords: ["igp", "igp com"],
  },
  {
    category: "Vouchers & Rewards",
    keywords: ["gyftr", "gyfter", "smartbuy", "voucher", "wogo", "ishop", "qwikcilver"],
  },
  {
    category: "Pets",
    subcategory: "Vet & Grooming",
    keywords: ["pet hospital", "pet clinic"],
  },
  {
    category: "Pets",
    keywords: ["petcart", "pet solutions", "heads up for tails", "huft", "supertails", "petsworld", "dogspot", "wiggles"],
  },
  {
    category: "Sports & Fitness",
    subcategory: "Pickleball",
    keywords: ["pickleball", "huddle"],
  },
  {
    category: "Sports & Fitness",
    subcategory: "Padel",
    keywords: ["padel"],
  },
  {
    category: "Sports & Fitness",
    keywords: ["playo", "kheloo", "khelomore", "sportskeeda"],
  },
  {
    category: "Financial",
    subcategory: "CRED Payments",
    keywords: ["cred"],
  },
  {
    // Quick commerce BEFORE the food-delivery rule: "Swiggy Instamart"
    // contains both "instamart" and "swiggy" and is groceries, not dining.
    category: "Groceries",
    subcategory: "Quick Commerce",
    keywords: ["blinkit", "zepto", "instamart", "grofers"],
  },
  {
    category: "Dining",
    subcategory: "Coffee",
    keywords: ["starbucks", "third wave", "blue tokai", "chaayos", "cafe", "coffee", "barista", "cbtl", "sleepy owl"],
  },
  {
    // A table booked through Swiggy is not a delivery, and a pizzeria named
    // "… Bakery" is not a dessert shop.
    category: "Dining",
    keywords: ["swiggy dineout", "dineout", "district dining", "eazydiner", "pizza bakery", "foods and hospital", "fried heads",
      // Canteens, a brewpub chain and two South Indian restaurants.
      "amk", "toit", "total environment hospitality", "murugan idli", "the rameshw"],
  },
  {
    category: "Dining",
    subcategory: "Food Delivery",
    keywords: ["swiggy", "zomato", "uber eats", "eatsure", "foodpanda"],
  },
  {
    category: "Dining",
    subcategory: "Desserts",
    keywords: ["bakery", "nik bakers", "patisserie", "theobroma"],
  },
  {
    category: "Dining",
    keywords: [
      "domino", "mcdonald", "mc donald", "kfc", "chipotle", "panera", "krispy kreme", "chai point", "jubilant foodworks",
      "subway", "pizza", "burger", "bistro", "dhaba",
      "barbeque", "big chill", "social offline", "punjab grill", "wendy", "haldiram",
      "restaurant", "kitchen", "eatery", "diner",
    ],
  },
  {
    category: "Groceries",
    subcategory: "Supermarket",
    keywords: [
      "bigbasket", "dmart", "d-mart", "d mart",
      "nature's basket", "natures basket", "reliance smart", "reliance fresh",
      "spencer", "jiomart", "more supermarket", "star bazaar", "supermarket", "super market",
      "super store", "superstore", "hypermarket", "nilgiris", "safeway", "costco", "migros",
    ],
  },
  {
    category: "Groceries",
    subcategory: "Fruits & Vegetables",
    keywords: ["pazhamudir", "pazhamudhir"],
  },
  {
    category: "Groceries",
    keywords: ["freshmenu", "licious", "meatigo", "freshtohome", "fipola", "the whole truth"],
  },
  {
    category: "Travel",
    subcategory: "Flights",
    keywords: [
      "indigo", "interglobe", "air india", "vistara", "spicejet", "akasa", "go first", "ryanair",
      "airline", "airways", "turkish air",
    ],
  },
  {
    category: "Travel",
    subcategory: "Hotels",
    keywords: [
      "marriott", "taj hotels", "ihg", "hyatt", "hilton", "oyo", "airbnb", "sheraton", "mercure", "sarovar",
      "novotel", "sofitel", "fairfield", "holiday inn", "hampton inn", "intercontinental", "shangri-la", "conrad",
      "howard johnson", "itc grand chola", "crown plaza", "crowne plaza", "leela",
    ],
  },
  {
    category: "Travel",
    subcategory: "Lounges",
    keywords: ["lounge", "dreamfolks", "plaza premium", "080 international", "blr international"],
  },
  {
    category: "Travel",
    subcategory: "Visa Fees",
    keywords: ["vfs", "vfsglobal", "ukvi"],
  },
  {
    category: "Travel",
    keywords: ["makemytrip", "mmt", "goibibo", "yatra", "cleartrip", "airport", "travel edge",
      "hertz", "sixt", "europcar", "carjet", "rent-a-car", "rent a car"],
  },
  {
    category: "Transport",
    subcategory: "Cabs",
    keywords: ["uber", "ola", "rapido", "meru", "blablacar", "namma yatri", "gojek", "grabtax", "tada ride", "blusmar", "quick ride", "goa miles"],
  },
  {
    category: "Transport",
    subcategory: "Metro & Rail",
    keywords: ["metro rail", "namma metro", "irctc", "indian railway", "bus/mrt", "tfl", "lner", "sbb"],
  },
  {
    category: "Transport",
    subcategory: "Bus",
    keywords: ["redbus", "roadways"],
  },
  {
    category: "Transport",
    subcategory: "Auto",
    keywords: ["auto rickshaw"],
  },
  {
    category: "Transport",
    keywords: ["porter"],
  },
  {
    category: "Entertainment",
    subcategory: "Streaming",
    keywords: [
      "netflix", "hotstar", "disney", "amazon prime", "spotify", "gaana", "youtube",
      "zee5", "sonyliv", "jiocinema", "apple tv", "mxplayer",
    ],
  },
  {
    category: "Entertainment",
    subcategory: "Movies & Events",
    keywords: ["bookmyshow", "bms", "pvr", "inox", "cinema", "cinepolis", "paytm insider"],
  },
  {
    category: "Entertainment",
    keywords: ["playstation"],
  },
  {
    category: "Transport",
    subcategory: "Fuel",
    keywords: [
      "petrol", "petroleum", "fuel", "service station", "adani totalenergies", "hpcl", "indian oil", "iocl", "bpcl", "bharat petroleum",
      "shell", "essar oil", "reliance petrol",
    ],
  },
  {
    // Pharmacy above Hospitals: "Apollo Pharmacy" contains both "apollo"
    // and "pharmacy" and must land in Pharmacy.
    category: "Healthcare",
    subcategory: "Pharmacy",
    keywords: ["medplus", "netmeds", "1mg", "tata 1mg", "pharmacy", "chemist", "medicos"],
  },
  {
    category: "Healthcare",
    subcategory: "Diagnostics",
    keywords: ["thyrocare", "lal pathlabs", "metropolis"],
  },
  {
    category: "Healthcare",
    subcategory: "Hospitals & Clinics",
    keywords: ["apollo", "hospital", "clinic", "fortis", "max healthcare", "manipal hospital"],
  },
  {
    category: "Healthcare",
    keywords: ["practo", "medical"],
  },
  {
    category: "Shopping",
    subcategory: "Marketplace",
    keywords: ["amazon", "amzn", "flipkart", "meesho", "snapdeal", "tata cliq", "shopee"],
  },
  {
    category: "Shopping",
    subcategory: "Fashion",
    keywords: [
      "myntra", "ajio", "h&m", "zara", "uniqlo", "westside", "zudio", "marks and spencer", "levi's", "nike",
      "puma", "adidas", "skechers", "crocs", "under armour", "tommy hilfiger", "calvin klein", "ralph lauren",
      "brooks brothers", "michael kors", "lacoste", "birkenstock", "bata", "metro brand", "damensch", "vero moda",
      "manyavar", "nautica", "nykaa fashion", "lifestyle", "shoppers stop", "pantaloons", "max fashion",
    ],
  },
  {
    category: "Shopping",
    subcategory: "Beauty",
    keywords: ["nykaa"],
  },
  {
    category: "Shopping",
    subcategory: "Home",
    keywords: ["ikea", "bath and body works", "steelcase"],
  },
  {
    category: "Shopping",
    subcategory: "Watches",
    keywords: ["ethos"],
  },
  {
    category: "Shopping",
    subcategory: "Cars",
    keywords: ["apple auto", "volkswagen"],
  },
  {
    category: "Shopping",
    subcategory: "Electronics",
    keywords: ["boat", "samsung", "apple", "appleindia", "croma", "reliance digital", "ample technologies"],
  },
  {
    category: "Shopping",
    keywords: ["decathlon", "duty free", "dufry", "flemingo", "three sixty", "walmart", "target", "takashimaya", "floweraura"],
  },
  {
    // FASTag above the bills rule: "Airtel FASTag recharge" is a toll, not a
    // phone bill. Same slot the old Utilities rule held, so no other rule's
    // precedence changes.
    category: "Transport",
    subcategory: "FASTag",
    keywords: ["fastag"],
  },
  {
    category: "Home & Bills",
    subcategory: "Mobile & Broadband",
    keywords: ["act fibernet"],
  },
  {
    category: "Home & Bills",
    keywords: [
      "electricity", "bescom", "tata power", "adani electric",
      "airtel", "jio", "vi", "vodafone", "hathway", "tata play", "bsnl", "tata sky",
      "dish tv", "d2h", "recharge", "broadband",
    ],
  },
  {
    category: "Education",
    keywords: [
      "udemy", "coursera", "byju", "unacademy", "skill india",
      "whitehat", "vedantu", "upgrad", "scaler",
    ],
  },
  {
    category: "Financial",
    subcategory: "Bank Fees",
    keywords: ["bank fees", "foreign currency fee"],
  },
  {
    category: "Financial",
    subcategory: "Insurance",
    keywords: ["insurance", "lic", "hdfc ergo", "tata aig", "acko", "go digit", "bajaj general", "royal sundaram", "max life", "hdfc life", "icici pru", "sbi life"],
  },
  {
    category: "Financial",
    subcategory: "Investments",
    keywords: ["mutual fund", "groww", "zerodha", "kuvera"],
  },
  {
    // Before the EMI rule (its old position) so "Tanishq Gold EMI" stays Jewellery.
    category: "Shopping",
    subcategory: "Jewellery",
    keywords: ["malabar gold", "jewellery", "jewelry", "gold"],
  },
  {
    category: "Financial",
    subcategory: "EMI",
    keywords: ["emi"],
  },
  {
    category: "Vouchers & Rewards",
    subcategory: "Reward Credits",
    keywords: [
      "icici reward", "reward points",
    ],
  },
];

// Names banks run together with a city, a company ending or a gateway.
const RUN_TOGETHER = new Set([
  "smartbuy", "gyftr", "bookmyshow", "bigbasket", "instamart", "swiggy", "zomato", "flipkart", "eazydiner",
  "insurance", "restaurant", "broadband", "lounge", "theobroma", "cafe", "pizza",
]);

const MATCHERS = CATEGORY_RULES.map((rule) => ({
  rule,
  // No \\b: it would stop at the "&" in "H&M" and the "'" in "Levi's".
  test: new RegExp(rule.keywords.map((k) => {
    const text = k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return RUN_TOGETHER.has(k) ? text : `(?<![a-z0-9])${text}s?(?![a-z0-9])`;
  }).join("|")),
}));

export type CategoryResult = { category: string; subcategory: string | null };

export function categorizeFull(merchant: string | null | undefined): CategoryResult {
  if (!merchant) return { category: "Uncategorized", subcategory: null };
  const lower = merchant.toLowerCase();
  for (const { rule, test } of MATCHERS) {
    if (test.test(lower)) return { category: rule.category, subcategory: rule.subcategory ?? null };
  }
  return { category: "Uncategorized", subcategory: null };
}

/** Category-only view — kept so existing callers/tests stay valid. */
export function categorize(merchant: string | null | undefined): string {
  return categorizeFull(merchant).category;
}
