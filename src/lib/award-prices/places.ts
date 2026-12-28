// Cities KP can type into Plan. A city's code (or, for one not listed here, a
// tidy version of what was typed) is the key prices are saved under, so
// "Bangalore", "Bengaluru" and "BLR" all find the same prices.

export type City = { key: string; name: string; country: string };

// code | name | country | other names people type
const LIST = `
BLR|Bengaluru|India|Bangalore
DEL|Delhi|India|New Delhi
BOM|Mumbai|India|Bombay
MAA|Chennai|India|Madras
HYD|Hyderabad|India
CCU|Kolkata|India|Calcutta
COK|Kochi|India|Cochin
GOI|Goa|India|Mopa,GOX
PNQ|Pune|India
AMD|Ahmedabad|India
JAI|Jaipur|India
IXC|Chandigarh|India
UDR|Udaipur|India
IXE|Mangaluru|India|Mangalore
SXR|Srinagar|India
IXL|Leh|India
ATQ|Amritsar|India
TRV|Thiruvananthapuram|India|Trivandrum
SIN|Singapore|Singapore
KUL|Kuala Lumpur|Malaysia
LGK|Langkawi|Malaysia
PEN|Penang|Malaysia
BKK|Bangkok|Thailand
HKT|Phuket|Thailand
USM|Koh Samui|Thailand|Samui
CNX|Chiang Mai|Thailand
KBV|Krabi|Thailand
DPS|Bali|Indonesia|Denpasar
JKT|Jakarta|Indonesia|CGK
SGN|Ho Chi Minh City|Vietnam|Saigon
HAN|Hanoi|Vietnam
DAD|Da Nang|Vietnam|Danang,Hoi An
PQC|Phu Quoc|Vietnam
REP|Siem Reap|Cambodia
MNL|Manila|Philippines
HKG|Hong Kong|Hong Kong
TPE|Taipei|Taiwan
TYO|Tokyo|Japan|HND,NRT,Narita,Haneda
OSA|Osaka|Japan|KIX
UKY|Kyoto|Japan
SPK|Sapporo|Japan|CTS,Niseko
OKA|Okinawa|Japan
SEL|Seoul|South Korea|ICN
BJS|Beijing|China|PEK
SHA|Shanghai|China|PVG
MLE|Maldives|Maldives|Malé,Male
CMB|Colombo|Sri Lanka
GAL|Galle|Sri Lanka
KTM|Kathmandu|Nepal
PBH|Bhutan|Bhutan|Paro,Thimphu
DXB|Dubai|UAE
AUH|Abu Dhabi|UAE
DOH|Doha|Qatar
RUH|Riyadh|Saudi Arabia
JED|Jeddah|Saudi Arabia
MCT|Muscat|Oman
BAH|Bahrain|Bahrain
IST|Istanbul|Turkey
CAI|Cairo|Egypt
AMM|Amman|Jordan|Petra
TBS|Tbilisi|Georgia
GYD|Baku|Azerbaijan
MRU|Mauritius|Mauritius
SEZ|Seychelles|Seychelles|Mahé,Mahe
NBO|Nairobi|Kenya|Masai Mara
ZNZ|Zanzibar|Tanzania
CPT|Cape Town|South Africa
JNB|Johannesburg|South Africa
RAK|Marrakech|Morocco|Marrakesh
LON|London|United Kingdom|LHR,LGW
EDI|Edinburgh|United Kingdom
MAN|Manchester|United Kingdom
DUB|Dublin|Ireland
PAR|Paris|France|CDG
NCE|Nice|France
AMS|Amsterdam|Netherlands
BRU|Brussels|Belgium
FRA|Frankfurt|Germany
MUC|Munich|Germany
BER|Berlin|Germany
ZRH|Zurich|Switzerland|Zürich
GVA|Geneva|Switzerland
VIE|Vienna|Austria
PRG|Prague|Czechia
BUD|Budapest|Hungary
WAW|Warsaw|Poland
CPH|Copenhagen|Denmark
STO|Stockholm|Sweden|ARN
OSL|Oslo|Norway
HEL|Helsinki|Finland
KEF|Reykjavik|Iceland
MAD|Madrid|Spain
BCN|Barcelona|Spain
LIS|Lisbon|Portugal
ROM|Rome|Italy|FCO
MIL|Milan|Italy|MXP,Lake Como
VCE|Venice|Italy
FLR|Florence|Italy
ATH|Athens|Greece
JTR|Santorini|Greece
JMK|Mykonos|Greece
DBV|Dubrovnik|Croatia
NYC|New York|United States|JFK,EWR,New York City
SFO|San Francisco|United States
LAX|Los Angeles|United States
CHI|Chicago|United States|ORD
WAS|Washington|United States|IAD,Washington DC
BOS|Boston|United States
SEA|Seattle|United States
MIA|Miami|United States
LAS|Las Vegas|United States
ORL|Orlando|United States|MCO
DFW|Dallas|United States
HOU|Houston|United States|IAH
HNL|Honolulu|United States|Hawaii
YTO|Toronto|Canada|YYZ
YVR|Vancouver|Canada
YMQ|Montreal|Canada|YUL
SYD|Sydney|Australia
MEL|Melbourne|Australia
PER|Perth|Australia
BNE|Brisbane|Australia
AKL|Auckland|New Zealand
ZQN|Queenstown|New Zealand
SAO|São Paulo|Brazil|GRU
BUE|Buenos Aires|Argentina|EZE
MEX|Mexico City|Mexico
CUN|Cancún|Mexico
`.trim().split("\n").map((line) => {
  const [key, name, country, other = ""] = line.split("|");
  return { key, name, country, other: other ? other.split(",") : [] };
});

const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export const CITIES: City[] = LIST.map(({ key, name, country }) => ({ key, name, country }));

const BY_NAME = new Map<string, City>();
for (const { key, name, country, other } of LIST) {
  for (const n of [key, name, ...other]) BY_NAME.set(plain(n), { key, name, country });
}

/** What was typed, as a city. Unknown places are kept as typed, so a small town
 *  works too. Null when it can't be a place name. */
export function cityFor(typed: string): City | null {
  const text = typed.normalize("NFC").replace(/\s+/g, " ").trim();
  const known = BY_NAME.get(plain(text));
  if (known) return known;
  if (text.length < 2 || text.length > 40 || !/^[\p{L}][\p{L}\p{M} .'’-]*$/u.test(text)) return null;
  const key = plain(text).replace(/ /g, "-");
  return key.length < 2 ? null : { key, name: text[0].toUpperCase() + text.slice(1), country: "" };
}

export const routeKey = (from: City, to: City) => `${from.key}>${to.key}`;

const nameOf = (key: string) => CITIES.find((c) => c.key === key)?.name
  ?? key.split("-").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");

/** Everything a web page might call a city: name, code, country, old names. */
export function namesFor(key: string): string[] {
  const c = LIST.find((x) => x.key === key);
  return c ? [c.name, c.key, c.country, ...c.other] : [nameOf(key)];
}

/** The same without its country, which also stands for every other city in it. */
export const cityNames = (key: string): string[] => {
  const c = LIST.find((x) => x.key === key);
  return c ? [c.name, c.key, ...c.other] : [nameOf(key)];
};

/** "BLR>SIN" → "Bengaluru to Singapore"; "SIN" → "Singapore". */
export const placeName = (place: string) => place.split(">").map(nameOf).join(" to ");
