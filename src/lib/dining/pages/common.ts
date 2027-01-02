// Reading the data a page carries for search engines and for its own scripts.
// Pure string work, shared by the District, Swiggy and EazyDiner readers.

type Json = unknown;

/** Every schema.org block on the page, flattened out of any "@graph". */
export function jsonLdBlocks(html: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const re = /<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi;
  for (const m of html.matchAll(re)) {
    let parsed: Json;
    try {
      parsed = JSON.parse(m[1]);
    } catch {
      continue;
    }
    const items = Array.isArray(parsed) ? parsed : [parsed];
    for (const item of items) {
      if (!item || typeof item !== "object") continue;
      const graph = (item as { "@graph"?: unknown })["@graph"];
      if (Array.isArray(graph)) out.push(...graph.filter((g): g is Record<string, unknown> => !!g && typeof g === "object"));
      else out.push(item as Record<string, unknown>);
    }
  }
  return out;
}

/** The first schema.org Restaurant (or FoodEstablishment) on the page. */
export function jsonLdRestaurant(html: string): Record<string, unknown> | null {
  return jsonLdBlocks(html).find((b) => {
    const t = b["@type"];
    const types = Array.isArray(t) ? t : [t];
    return types.some((x) => x === "Restaurant" || x === "FoodEstablishment" || x === "CafeOrCoffeeShop" || x === "BarOrPub");
  }) ?? null;
}

/** Next.js pages-router data (`<script id="__NEXT_DATA__">`). */
export function nextData(html: string): Record<string, unknown> | null {
  const m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) return null;
  try {
    const parsed = JSON.parse(m[1]);
    return parsed && typeof parsed === "object" ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

/** Next.js app-router data: the `self.__next_f.push([1,"…"])` chunks, joined and unescaped. */
export function flightText(html: string): string {
  let out = "";
  const re = /self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g;
  for (const m of html.matchAll(re)) {
    try {
      out += JSON.parse(`"${m[1]}"`);
    } catch {
      // A chunk that is not a plain string carries no page data we read.
    }
  }
  return out;
}

/**
 * The JSON value written right after `"key":` in a larger text, or undefined.
 * Finds the value's end by counting brackets outside strings, so nested
 * objects and quotes inside strings are handled.
 */
export function jsonAfterKey(text: string, key: string): Json | undefined {
  const marker = `"${key}":`;
  let from = 0;
  while (true) {
    const at = text.indexOf(marker, from);
    if (at === -1) return undefined;
    const start = at + marker.length;
    const open = text[start];
    if (open !== "[" && open !== "{") {
      from = start;
      continue;
    }
    const close = open === "[" ? "]" : "}";
    let depth = 0;
    let inString = false;
    for (let i = start; i < text.length; i++) {
      const c = text[i];
      if (inString) {
        if (c === "\\") i++;
        else if (c === "\"") inString = false;
        continue;
      }
      if (c === "\"") inString = true;
      else if (c === open) depth++;
      else if (c === close && --depth === 0) {
        try {
          return JSON.parse(text.slice(start, i + 1));
        } catch {
          break;
        }
      }
    }
    from = start;
  }
}

/** Safe walk down an object by keys and array indexes. */
export function at(value: unknown, ...path: Array<string | number>): unknown {
  let node = value;
  for (const key of path) {
    if (node == null || typeof node !== "object") return undefined;
    node = (node as Record<string | number, unknown>)[key];
  }
  return node;
}

export const asArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

export function asNumber(value: unknown): number | null {
  const n = typeof value === "string" ? Number(value) : value;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
}

/** A latitude/longitude pair that is a real place (not 0,0 or off the globe). */
export function validGeo(lat: number | null, lng: number | null): { lat: number; lng: number } | null {
  if (lat == null || lng == null) return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180 || (lat === 0 && lng === 0)) return null;
  return { lat, lng };
}

/** `servesCuisine` as a list, whether the page gives a list or "A, B". */
export function cuisineList(value: unknown): string[] {
  const raw = Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : [];
  return [...new Set(raw.map((c) => (typeof c === "string" ? c.trim() : "")).filter(Boolean))].slice(0, 8);
}
