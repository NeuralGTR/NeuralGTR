/**
 * Asking for the user's location when a message needs it (docs/product/web.md#context). The location
 * itself is a setting (Settings -> Location) that lib/chat/context.ts puts in the system prompt; this
 * file decides when a message would go wrong without it and finds it with the browser.
 */

import { ownWords } from "@/lib/chat/side-question";
import { translator } from "@/lib/i18n/core";
import { anyPhrase } from "@/lib/text-languages";

// Each rule covers the languages in lib/text-languages.ts.

/** Places near the user: "near me", "nearest pharmacy", "around here", "in my area". */
const NEAR = anyPhrase({
  en: "near (me|here|us)|nearby|nearest|closest|around (here|me|us)|close to (me|here)|in my (area|city|town|neighbou?rhood|region|country|state)|my (area|city|town|neighbou?rhood|location)|where i (am|live)|local (news|weather|time|events?|restaurants?|shops?|stores?|places|doctors?|dentists?|services|laws?|elections?)|open (now|today|tonight)|delivery to me",
  es: "cerca de (mí|aquí)|cercan[oa]s?|más cercan[oa]|por aquí|en mi (zona|ciudad|barrio|país|región)|donde (estoy|vivo)|abiert[oa]s? (ahora|hoy)",
  pt: "perto de mim|perto daqui|mais perto|mais próxim[oa]|por aqui|na minha (região|cidade|área)|no meu (bairro|país)|onde (estou|moro)|abert[oa]s? (agora|hoje)",
  fr: "près de (moi|chez moi|d'ici)|à proximité|le plus proche|la plus proche|autour de moi|dans (ma ville|mon quartier|ma région|mon pays)|où (je suis|j'habite|je vis)|ouvert(e|s|es)? (maintenant|aujourd'hui)",
  de: "in meiner nähe|in der nähe(?! von)|nächstgelegene[nrs]?|hier in der gegend|in meiner (stadt|gegend|region)|in meinem (land|viertel)|wo ich (bin|wohne)|jetzt geöffnet|heute geöffnet",
  it: "vicino a me|qui vicino|più vicin[oa]|nei dintorni|nella mia (città|zona|regione)|nel mio (quartiere|paese)|dove (sono|abito|vivo)|apert[oi] (ora|oggi)",
});

/** Questions about the weather or the sky that need a place unless the message names one. */
const PLACE_WORDS = anyPhrase({
  en: "weather|forecast|temperature outside|sunrise|sunset|air quality|pollen count|(will|is) it (going to )?(rain|snow|be (hot|cold|warm|sunny|windy))|(rain|snow)(ing)? (today|tonight|tomorrow|this (week|weekend)|later)",
  es: "clima|qué tiempo hace|el tiempo (hoy|mañana)|pronóstico|amanecer|atardecer|calidad del aire|va a (llover|nevar)|lloverá|nevará",
  pt: "previsão do tempo|como está o tempo|clima|nascer do sol|pôr do sol|qualidade do ar|vai (chover|nevar)",
  fr: "météo|quel temps|prévisions|lever du soleil|coucher du soleil|qualité de l'air|va-t-il (pleuvoir|neiger)|il va (pleuvoir|neiger)",
  de: "wetter|wettervorhersage|sonnenaufgang|sonnenuntergang|luftqualität|regnet es|wird es (regnen|schneien)|schneit es",
  it: "meteo|che tempo fa|previsioni|alba|tramonto|qualità dell'aria|pioverà|nevicherà",
});

/**
 * "weather in Paris", "clima en Madrid", "Wetter in Berlin": a capitalized place after a preposition (and an
 * article), in each language the rules cover.
 */
const NAMED_PLACE =
  /(?<![\p{L}\p{N}])(in|for|at|near|around|en|para|em|no|na|à|au|aux|pour|près de|für|bei|nach|a|di|da|per)\s+((the|el|la|los|las|o|os|as|le|les|der|die|das|il|lo)\s+)?\p{Lu}/u;

/**
 * Whether `text` asks something whose answer depends on where the user is and names no place. Only the user's own
 * words count: a reply they quoted ("> …") may say "near you" without the question being about their place.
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

/** The name of the town at a position, which leaves this computer rounded to about 1 km (`/api/geo`). Rejects with a sentence to show. */
export async function placeAt(latitude: number, longitude: number): Promise<string> {
  const errorText = translator("errors");
  const res = await fetch(`/api/geo?lat=${latitude.toFixed(2)}&lon=${longitude.toFixed(2)}`).catch(() => {
    throw new Error(errorText("geo.unreachable"));
  });
  const data = (await res.json().catch(() => ({}))) as { location?: string; error?: string };
  if (!data.location) throw new Error(data.error ?? errorText("geo.noName"));
  return data.location;
}

/** The browser asks the user for their position, and only the name of the place is kept. Rejects with a sentence to show. */
export function detectLocation(): Promise<string> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) return reject(new Error("This browser can't share a location."));
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => placeAt(coords.latitude, coords.longitude).then(resolve, reject),
      (e) =>
        reject(new Error(e.code === e.PERMISSION_DENIED ? "Location access was declined. You can type it instead." : "Couldn't get the location.")),
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 3_600_000 },
    );
  });
}
