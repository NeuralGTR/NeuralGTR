/**
 * Asking for the user's location when a message needs it (docs/product/web.md#context). The location
 * itself is a setting (Settings -> Location) that lib/chat/context.ts puts in the system prompt; this
 * file decides when a message would go wrong without it and finds it with the browser.
 */

import { ownWords } from "@/lib/chat/side-question";

/** Places near the user: "near me", "nearest pharmacy", "around here", "in my area". */
const NEAR =
  /\b(near (me|here|us)|nearby|nearest|closest|around (here|me|us)|close to (me|here)|in my (area|city|town|neighbou?rhood|region|country|state)|my (area|city|town|neighbou?rhood|location)|where i (am|live)|local (news|weather|time|events?|restaurants?|shops?|stores?|places|doctors?|dentists?|services|laws?|elections?)|open (now|today|tonight)|delivery to me)\b/i;

/** Questions about the weather or the sky that need a place unless the message names one. */
const PLACE_WORDS =
  /\b(weather|forecast|temperature outside|sunrise|sunset|air quality|pollen count|(will|is) it (going to )?(rain|snow|be (hot|cold|warm|sunny|windy))|(rain|snow)(ing)? (today|tonight|tomorrow|this (week|weekend)|later))\b/i;

/** "weather in Paris", "forecast for Lagos", "sunset at Big Sur": a capitalized place after in/for/at. */
const NAMED_PLACE = /\b(in|for|at|near|around)\s+(the\s+)?\p{Lu}/u;

/**
 * Whether `text` asks something whose answer depends on where the user is and names no place. Only the user's own
 * words count: a reply they quoted (Ask about this) may say "near you" without the question being about their place.
 */
export function needsLocation(text: string): boolean {
  const t = ownWords(text).slice(0, 2000);
  if (NEAR.test(t)) return true;
  return PLACE_WORDS.test(t) && !NAMED_PLACE.test(t);
}

/** localStorage: "never" after the user picks "Don't ask again". */
export const LOCATION_ASK_KEY = "neuralgtr.location-ask";
/** sessionStorage: set after "Send without", so the same visit isn't asked again. */
export const LOCATION_SKIP_KEY = "neuralgtr.location-skip";

/** Whether to ask before sending (storage blocked: ask, the card has its own way out). */
export function shouldAskLocation(location: string, text: string): boolean {
  if (location.trim() || !needsLocation(text)) return false;
  try {
    return window.localStorage.getItem(LOCATION_ASK_KEY) !== "never" && !window.sessionStorage.getItem(LOCATION_SKIP_KEY);
  } catch {
    return true;
  }
}

/**
 * The browser asks the user for their position; our server turns it (rounded to about 1 km)
 * into a city name (`/api/geo`), and only the name is kept. Rejects with a sentence to show.
 */
export function detectLocation(): Promise<string> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) return reject(new Error("This browser can't share a location."));
    navigator.geolocation.getCurrentPosition(
      async ({ coords }) => {
        try {
          const res = await fetch(`/api/geo?lat=${coords.latitude.toFixed(2)}&lon=${coords.longitude.toFixed(2)}`);
          const data = (await res.json().catch(() => ({}))) as {
            location?: string;
            error?: string;
          };
          if (data.location) resolve(data.location);
          else reject(new Error(data.error ?? "Couldn't find the place."));
        } catch {
          reject(new Error("Couldn't reach the server."));
        }
      },
      (e) =>
        reject(new Error(e.code === e.PERMISSION_DENIED ? "Location access was declined. You can type it instead." : "Couldn't get the location.")),
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 3_600_000 },
    );
  });
}
