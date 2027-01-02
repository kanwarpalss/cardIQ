// Normalize raw merchant strings from bank emails into clean, human-readable names.
//
// Examples:
//   "PYU*Swiggy"         → "Swiggy"
//   "AMAZON SELLER SERV" → "Amazon"
//   "RED GIRAFFE BLR"    → "Red Giraffe"
//   "BIG CHILL CAFE"     → "Big Chill"
//   "MAKEMYTRIP"         → "MakeMyTrip"

// Known merchants, tried on the bank's text with and without its gateway prefix.
// First match wins. User can override via merchant_mappings.
const KNOWN_MERCHANTS: { match: RegExp; name: string }[] = [
  // One company, several businesses: the specific one goes first.
  { match: /^swiggy\s*dine/i,          name: "Swiggy Dineout" },
  { match: /^swiggy[\s_]*(?:inst|groc)|^instam/i, name: "Instamart" },
  { match: /^uber\s*(?:\*\s*ea|eats)/i, name: "Uber Eats" },
  { match: /^apollo\s+phar/i,          name: "Apollo Pharmacy" },
  { match: /^jio\s*mart/i,             name: "JioMart" },
  { match: /^district?\s+(?:di|pay)/i, name: "District Dining" },
  { match: /^distric$|^district(?:\s+(?:by\s+zomato|ev.*))?$/i, name: "District" },

  // Billed under the registered company's name.
  { match: /^bundl(?:\s*t.*)?$/i,      name: "Swiggy" },
  { match: /^dreampl/i,                name: "CRED" },
  { match: /^atria\s+c/i,              name: "ACT Fibernet" },
  { match: /^meat\s+and\s+sp/i,        name: "Meatigo" },
  { match: /^total\s+environment\s+ho/i, name: "Total Environment Hospitality" },
  { match: /^ani\s+technol/i,          name: "Ola" },
  { match: /^blink\s+c(?:ommerce.*)?$/i, name: "Blinkit" },
  { match: /^geddit\s+conv|^kiranakart/i, name: "Zepto" },
  { match: /^innovative\s+retail/i,    name: "BigBasket" },
  { match: /^vernost/i,                name: "Travel Edge" },
  { match: /^i\s?shop(?:\s|$)/i,       name: "iShop" },
  { match: /^bigtree\s+ent|^bigtree$/i, name: "BookMyShow" },
  { match: /^wasteland\s*e|^paytm\s*insider/i, name: "Paytm Insider" },
  { match: /^earth\s+paws/i,           name: "Heads Up for Tails" },
  { match: /^pets\s+ce/i,              name: "Supertails" },
  { match: /^fitshit|^the\s+whole\s+t/i, name: "The Whole Truth" },
  { match: /^tata\s*unisto|^tata\s*cliq/i, name: "Tata CLiQ" },
  { match: /^tata\s+sia/i,             name: "Vistara" },
  { match: /^snv\s+aviatio/i,          name: "Akasa Air" },
  { match: /^tata\s+starb|^starb|^star\s+bucks|^sbux/i, name: "Starbucks" },
  { match: /^brewbay|^abcoff/i,        name: "abCoffee" },
  { match: /^tw\s+coffee/i,            name: "Third Wave Coffee" },
  { match: /^idisha|^quick\s+r(?:ide)?$/i, name: "Quick Ride" },
  { match: /^zappit\s*ind|^zappit$|^shoffr/i, name: "Shoffr" },
  { match: /^hsquare|^hudle/i,         name: "Hudle" },
  { match: /^intermesh\s+shop/i,       name: "IGP" },
  { match: /^vouchagram/i,             name: "Gyftr" },
  { match: /^lifestyle\s*36/i,         name: "Three Sixty" },
  { match: /^ethos(?:\s|$|lim|watch)/i, name: "Ethos" },
  { match: /^hdfc\s+ergo/i,            name: "HDFC Ergo" },
  { match: /^nikepos/i,                name: "Nike" },
  { match: /^bkg\*|^hotel\s+at\s+bo/i, name: "Booking.com" },
  { match: /^schloss\s+ban/i,          name: "The Leela" },
  { match: /^the\s+indian\s+hotels/i,  name: "Taj Hotels" },
  { match: /^db\s+vertrieb/i,          name: "Deutsche Bahn" },
  { match: /^sia[\s_]+sgp/i,           name: "Singapore Airlines" },
  { match: /^lhr\b.*\bwdf\b/i,         name: "World Duty Free" },
  { match: /^tnf\b/i,                  name: "The North Face" },
  { match: /^polo\/rl|^\d+\s+polo\s+fa/i, name: "Ralph Lauren" },

  // Cut short, run together, or spelt several ways by the bank.
  { match: /^eazy\s*di|^eazydiner/i,   name: "EazyDiner" },
  { match: /^dineout/i,                name: "Dineout" },
  { match: /^book\s*my\s*sh|^in\.bookmysh|^paybookmysh/i, name: "BookMyShow" },
  { match: /^book\s*my\s*fo/i,         name: "BookMyForex" },
  { match: /^heads\s+u(?:p(?:\s+f.*)?)?$/i, name: "Heads Up for Tails" },
  { match: /^cessna\s+life/i,          name: "Cessna Lifeline" },
  { match: /^indian\s+rail/i,          name: "Indian Railways" },
  { match: /^my\s*gate(?:\s|$)/i,      name: "MyGate" },
  { match: /^samsoni/i,                name: "Samsonite" },
  { match: /^harvey\s+norm/i,          name: "Harvey Norman" },
  { match: /^ticketm/i,                name: "Ticketmaster" },
  { match: /^iherb/i,                  name: "iHerb" },
  { match: /^(?:www\s+)?daily\s*ob/i,  name: "DailyObjects" },
  { match: /^lovevery/i,               name: "Lovevery" },
  { match: /^lotte\s+duty/i,           name: "Lotte Duty Free" },
  { match: /^michael\s+kor/i,          name: "Michael Kors" },
  { match: /^sunglass\s+hu/i,          name: "Sunglass Hut" },
  { match: /^inmarwa/i,                name: "Inmarwar" },
  { match: /^max\s*life/i,             name: "Max Life Insurance" },
  { match: /^life\s+insura/i,          name: "LIC" },
  { match: /^the\s+rameshw/i,          name: "The Rameshwaram Cafe" },
  { match: /^accor\b/i,                name: "Accor" },
  { match: /^enterprise(?:\s+rent.*)?$/i, name: "Enterprise Rent-A-Car" },
  { match: /^mother\s+spar/i,          name: "Mother Sparsh" },
  { match: /^urban\s*cl|^urban\s+compa/i, name: "Urbanclap" },
  { match: /^ikea/i,                   name: "IKEA" },
  { match: /^(?:get\s*)?simpl(?:\s|$)|^get\s+sim$/i, name: "Simpl" },
  { match: /^openai/i,                 name: "OpenAI" },
  { match: /^claude/i,                 name: "Claude" },
  { match: /^bath\s*(?:(?:and|&)\s*)?bo|^bathand/i, name: "Bath and Body Works" },
  { match: /^brooks(?:\s+brot.*)?$/i,  name: "Brooks Brothers" },
  { match: /^magnolia\s+ba/i,          name: "Magnolia Bakery" },
  { match: /^nik\s+bakers/i,           name: "Nik Bakers" },
  { match: /^volkswag[ei]n/i,          name: "Volkswagen" },
  { match: /^bharat\s+petr/i,          name: "Bharat Petroleum" },
  { match: /^wal-?mart|^wm\s+superc/i,              name: "Walmart" },
  { match: /^target(?:\s+(?:t-|\d|com).*|\*com)?$/i, name: "Target" },
  { match: /^life\s*style(?:\s+inter.*|\.)?$/i, name: "Lifestyle" },
  { match: /^marks?\s*(?:(?:and|&|n)\s*)?spencer|^m&s(?:\s|$)/i, name: "Marks and Spencer" },
  { match: /^levi(?:'?s)?(?:\s+str.*)?$/i, name: "Levi's" },
  { match: /^hennes\s+n/i,             name: "H&M" },
  { match: /^red\s*gir/i,              name: "Redgirraffe" },
  { match: /^renten\s*p/i,             name: "Rentenpe" },
  { match: /^paper\s+and\s+p/i,        name: "Paper And Pie" },
  { match: /^sleepy\s+owl/i,           name: "Sleepy Owl Coffee" },
  { match: /^damensc?/i,               name: "Damensch" },
  { match: /^ultrahu/i,                name: "Ultrahuman" },
  { match: /^first\s*cry|^(?:cybs|fss)\d+first/i, name: "FirstCry" },
  { match: /^aster\s+d/i,              name: "Aster Hospital" },
  { match: /^manipal\s+h/i,            name: "Manipal Hospital" },
  { match: /^rainbow\s+chi/i,          name: "Rainbow Children's Hospital" },
  { match: /^cloudni|^c\s+loudnine/i,  name: "Cloudnine Hospital" },
  { match: /^sakra/i,                  name: "Sakra World Hospital" },
  { match: /^(?:m\s+s\s+)?bangalore\s+pet/i, name: "Bangalore Pet Hospital" },
  { match: /^(?:dr\.?\s+)?lal\s*path/i, name: "Dr Lal PathLabs" },
  { match: /^thyroca/i,                name: "Thyrocare" },
  { match: /^pharmeasy\s+via\s+sm/i,   name: "Pharmeasy Via Smartbuy" },
  { match: /^google\s*play/i,          name: "Google Play" },
  { match: /^playstation/i,            name: "PlayStation" },
  { match: /^best\s*buy/i,             name: "Best Buy" },
  { match: /^adani\s*total/i,          name: "Adani TotalEnergies" },
  { match: /^tata\s*(?:sky|play)/i,    name: "Tata Play" },
  { match: /^hathway/i,                name: "Hathway" },
  { match: /^(?:razorpay\s+|bharti\s+)airtel|^spay.*\bairte/i, name: "Airtel" },
  { match: /^travel\s+club/i,          name: "Travel Club Lounge" },
  { match: /^earth\s+loung/i,          name: "Earth Lounge" },
  { match: /^members\.ch/i,            name: "Chandigarh Club" },

  // Charges the bank itself adds.
  { match: /^[\d.]+%\s+on\s+all\s+dcc|^consolidated\s+fcy/i, name: "Foreign currency fee" },
  { match: /^mer\s+emi\b/i,            name: "EMI interest" },

  { match: /^swiggy/i,                 name: "Swiggy" },
  { match: /^zomato/i,                 name: "Zomato" },
  { match: /^amazon/i,                 name: "Amazon" },
  { match: /^amzn/i,                   name: "Amazon" },
  { match: /^flipk/i,                  name: "Flipkart" },
  { match: /^myntra/i,                 name: "Myntra" },
  { match: /^cred(?:\s|$)/i,           name: "CRED" },
  { match: /^nobroker/i,               name: "NoBroker" },
  { match: /^makemytrip|^mmt/i,        name: "MakeMyTrip" },
  { match: /^goibibo/i,                name: "Goibibo" },
  { match: /^supertails/i,             name: "Supertails" },
  { match: /^big\s+chill/i,            name: "Big Chill" },
  { match: /^third\s+wave/i,           name: "Third Wave Coffee" },
  { match: /^blue\s+to(?:k[ao]i.*)?$/i, name: "Blue Tokai" },
  { match: /^starbucks/i,              name: "Starbucks" },
  { match: /^huddle/i,                 name: "Huddle" },
  { match: /^playo/i,                  name: "Playo" },
  { match: /^(?:\d+\s+)?decath/i,            name: "Decathlon" },
  { match: /^gyftr|gyfter/i,           name: "Gyftr" },
  { match: /^smartbuy|gyftr\s+smartbuy/i, name: "SmartBuy" },
  // The company behind Zomato, not Zepto.
  { match: /^eternal(?:\s+l(?:i.*|td.*)?)?$/i, name: "Zomato" },
  { match: /^gorally|raz\*gorally/i,   name: "GoRally" },
  // The company behind ICICI's iShop.
  { match: /^reward\s*360/i,           name: "iShop" },
  { match: /^malabar\s+gold/i,         name: "Malabar Gold" },
  { match: /^heise?tasse/i,            name: "Third Wave Coffee" },
  { match: /^uber/i,                   name: "Uber" },
  { match: /^ola(?:\s|cabs|$)/i,       name: "Ola" },
  { match: /^rapido/i,                 name: "Rapido" },
  { match: /^bigbasket/i,              name: "BigBasket" },
  { match: /^blinkit/i,                name: "Blinkit" },
  { match: /^zepto/i,                  name: "Zepto" },
  { match: /^dmart|^d-mart/i,          name: "DMart" },
  { match: /^nature.?s\s+bas/i,        name: "Nature's Basket" },
  { match: /^netflix/i,                name: "Netflix" },
  { match: /^hotstar|^disney/i,        name: "Disney+ Hotstar" },
  { match: /^spotify/i,                name: "Spotify" },
  { match: /^bookmyshow|^bms/i,        name: "BookMyShow" },
  { match: /^pvr/i,                    name: "PVR" },
  { match: /^inox/i,                   name: "INOX" },
  { match: /^apollo/i,                 name: "Apollo" },
  { match: /^medplus/i,                name: "MedPlus" },
  { match: /^netmeds/i,                name: "Netmeds" },
  { match: /^1mg|tata\s+1mg/i,         name: "1mg" },
  { match: /^practo/i,                 name: "Practo" },
  { match: /^airtel/i,                 name: "Airtel" },
  { match: /^jio/i,                    name: "Jio" },
  { match: /^vi\s/i,                   name: "Vi" },
  { match: /^vodafone/i,               name: "Vodafone" },
  { match: /^indigo|interglobe/i,      name: "IndiGo" },
  { match: /^air\s*india/i,            name: "Air India" },
  { match: /^vistara/i,                name: "Vistara" },
  { match: /^spicejet/i,               name: "SpiceJet" },
  { match: /^marriott/i,               name: "Marriott" },
  { match: /^taj\s+(hotels|group)?/i,  name: "Taj Hotels" },
  { match: /^oyo/i,                    name: "OYO" },
  { match: /^airbn/i,                  name: "Airbnb" },
  // "FACEBK *PAYMENT": the star rule below would keep only "Payment".
  { match: /^facebk\b/i,               name: "Facebook" },
];

// Strip leading payment processor prefixes
const PREFIX_RE = /^(pyu\*|bbps\*|ind\*|pos\s+|upi-?|paytm\*|payu\*|razp?\*|razorpay\*|raz\*|ccave\*|ccavenue\*)/i;

// "CRED_Zepto", "Paytm_UBER", "PAYU-www.zomato.com": a wallet or gateway, then the shop.
const WALLET_RE = /^(?:cred|paytm)_|^payu-/i;
const WEB_RE = /^(?:https?:\/\/)?(?:www[.\s]+)?/i;
const WEB_END_RE = /\.(?:com|co|in|co\.in)$/i;

// Sentences and references some banks run on after the name.
const RUN_ON_RE = /\s+(?:was processed|without PIN\/OTP)\b.*$|\s*\(Ref#.*$|(?<=[^*\s,-])[\s,]*https?:\/\/.*$/i;

// Company endings, whole or cut short: "Private Limi", "Pvt Lt", "P", "LLP".
const COMPANY_RE = /\s+(?:p|pr|pri|priv|priva|privat|private|pvt)?\.?(?:\s+(?:l|li|lim|limi|limit|limite|limited|lt|ltd)\.?)?$|\s+(?:limited|limite|limit|limi|ltd|lt|llp)\.?$/i;

// Trim trailing location codes / 4-digit IDs / store numbers
const TRAILING_NOISE_RE = /\s+(?:[A-Z]{2,4}|[A-Z]{2,4}\s+IN|\d{2,6}|IND|MUMBAI|DELHI|BLR|BANGALORE|GURGAON|HYD|HYDERABAD|CHENNAI|NOIDA|PUNE)\s*$/i;
// Of those, the ones that are never part of a name.
const CODE_RE = /\s+(?:COM|CO|CO\s+IN|IN|IND|IMM|SG|RBI|CYBS|\d{2,6}|MUMBAI|DELHI|BLR|BANGALORE|GURGAON|HYD|HYDERABAD|CHENNAI|NOIDA|PUNE)\s*$/i;
// A name can't end here: "THE DOG" is not "The", "PAPER AND PIE" is not "Paper And".
const UNFINISHED_RE = /(?:^|\s)(?:the|and|of|by|in|to|my|&|-)$/i;
// Short words that are half of a two-word name: "QUICK RIDE", "BURGER KING".
const SECOND_WORD_RE = /\s(?:air|art|bank|bar|beer|cafe|care|city|club|cuts|dog|dose|fees|gate|home|hood|ice|inn|king|life|mall|mart|news|park|play|pub|rail|ride|shop|sons|stop|time|toys|tree|wine)$/i;

/** Drop a short last word, which is usually a city or a cut-off word, unless
 *  what is left would no longer say who was paid. A complete name (one that had a
 *  company ending or punctuation after it) loses only a city or a code. */
function trimTail(s: string, complete: boolean): string {
  const coded = s.replace(CODE_RE, "").trim() || s;
  if (coded !== s || complete) return coded;
  const short = s.replace(TRAILING_NOISE_RE, "").trim();
  const half = /^(?:the\s+)?\S+$/i.test(short) && (short.length <= 3 || SECOND_WORD_RE.test(s));
  return half || UNFINISHED_RE.test(short) ? s : short;
}

function titleCaseIfAllCaps(s: string): string {
  if (!/^[A-Z0-9\s&.,'\-]+$/.test(s)) return s;
  // Short strings are likely acronyms (e.g. EPM, PVR) — keep them uppercase.
  const letters = s.replace(/[^A-Za-z]/g, "");
  if (letters.length <= 4) return s;
  return s.toLowerCase().replace(/(^|[^a-z0-9'])([a-z])/g, (_, before, c) => before + c.toUpperCase());
}

function capitalize(s: string): string {
  return s.length ? s[0].toUpperCase() + s.slice(1) : s;
}

// Chains whose name comes first and whose city or branch follows: "NIKE PUNE".
const CHAINS = [
  "Nike", "Puma", "Adidas", "Crocs", "Skechers", "Zudio", "Zara", "Uniqlo", "Westside", "Lacoste", "Bata", "Theobroma",
  "Under Armour", "Tommy Hilfiger", "Calvin Klein", "Ralph Lauren", "Michael Kors", "Vero Moda", "Chaayos", "Costa Coffee",
  "Krispy Kreme", "Costco", "Safeway", "Flemingo", "Da Milano", "Foot Locker", "Chumbak", "Mokobar", "Snitch", "Marshalls",
].map((name) => ({ name, match: new RegExp(`^${name}(?![a-z])`, "i") }));

const NAMES = [...KNOWN_MERCHANTS, ...CHAINS];
const known = (s: string) => NAMES.find(({ match }) => match.test(s))?.name;

/** X*Y: use Y if it's substantive, otherwise the brand X. "RSP*bloonT" → "bloonT",
 *  "EPM*I" → "EPM", "TARGET*COM" → "TARGET". */
function afterStar(s: string): string {
  const star = s.indexOf("*");
  if (star === -1) return s;
  const before = s.slice(0, star).trim(), after = s.slice(star + 1).trim().replace(/[\s-]+$/, "");
  return after.length > 2 && !/^(?:com|https?:\/?\/?)$/i.test(after) ? after : before || s;
}

export function cleanMerchant(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const whole = raw.trim().replace(/\s+/g, " ");
  if (!whole) return null;

  // "A <shop> Date Time: …" is how one bank words a reversal.
  let s = whole.replace(/^(?:A\s+)?(.{3,}?)\s+Date Time:.*$/i, "$1");
  s = s.replace(RUN_ON_RE, "").trim() || s;

  const sold = s.replace(PREFIX_RE, "").trim();
  const shop = afterStar(sold);
  const web = shop.replace(WALLET_RE, "").replace(WEB_RE, "");
  const bare = (web === shop ? shop : web.replace(WEB_END_RE, "")).replace(/_/g, " ").trim();
  const name = known(s) ?? known(sold) ?? known(shop) ?? known(bare);
  if (name) return name;

  s = (bare.length > 2 ? bare : shop).replace(/\s+-\s+\w{1,4}$/, " -");
  let complete = /(?:\s-|[,.])\s*$/.test(s);
  s = s.replace(/[\s.,:;\\/-]+$/, "") || s;
  // A company ending can hide behind a city and the other way round.
  for (let before = ""; before !== s;) {
    before = s;
    const short = s.replace(COMPANY_RE, "").trim();
    if (short !== s && short.length > 2 && !UNFINISHED_RE.test(short)) { s = short; complete = true; }
    s = trimTail(s, complete).replace(/[\s.,:;\\/-]+$/, "") || s;
    if (known(s)) return known(s)!;
    if (!CODE_RE.test(s) && !COMPANY_RE.test(s)) break;
  }

  s = capitalize(titleCaseIfAllCaps(s));

  // Safety: never emit a 1–2 char result — it almost certainly means over-stripping.
  // Fall back to the original trimmed string with light capitalisation.
  return s.length <= 2 ? capitalize(titleCaseIfAllCaps(whole)) : s;
}

/** For a charge whose original text is gone: correct a saved name only where the
 *  shop is known, since cleaning a name twice can eat part of it. */
export function recleanName(saved: string | null | undefined): string | null {
  if (!saved) return null;
  const cleaned = cleanMerchant(saved);
  return NAMES.some(({ name }) => name === cleaned) ? cleaned : saved.replace(RUN_ON_RE, "").trim() || saved;
}

/**
 * The name cleanMerchant() gave before 2027-01-02. Rules the user saved are
 * filed under the name they saw at the time, so lookups still try it.
 */
export function earlierName(raw: string | null | undefined): string | null {
  let s = raw?.trim().replace(/\s+/g, " ").replace(PREFIX_RE, "").trim() ?? "";
  if (!s) return null;
  const star = s.indexOf("*");
  if (star !== -1) {
    const before = s.slice(0, star).trim(), after = s.slice(star + 1).trim();
    s = after.length > 2 ? after : before || s;
  }
  return s.replace(TRAILING_NOISE_RE, "").trim() || null;
}
