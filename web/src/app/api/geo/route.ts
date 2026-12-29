import { placeName, roundCoords } from "@/lib/chat/geo";
import { gate } from "@/lib/server/accounts/http";
import { GEOCODER_URL } from "@/lib/server/config";
import { translator } from "@/lib/i18n/core";

const errorText = translator("errors");

/**
 * GET /api/geo?lat=&lon=: the city, region and country at a position, for Settings ->
 * Location -> Detect (only when the user presses it). The position is rounded to about 1 km
 * before it is sent to the geocoder, answers are cached, and requests to it are spaced at
 * least a second apart (Nominatim's usage policy). Nothing is stored.
 */
const cache = new Map<string, string>();
let nextSlot = 0;

export async function GET(request: Request) {
  const who = await gate(request);
  if (who instanceof Response) return who;
  if (GEOCODER_URL === "off") return Response.json({ error: errorText("geo.off") }, { status: 404 });
  const url = new URL(request.url);
  const at = roundCoords(url.searchParams.get("lat"), url.searchParams.get("lon"));
  if (!at) return Response.json({ error: "lat and lon are required" }, { status: 400 });
  const key = `${at.lat},${at.lon}`;
  const hit = cache.get(key);
  if (hit) return Response.json({ location: hit });

  // One request per second to the geocoder, across all users of this server.
  const now = Date.now();
  const wait = Math.max(0, nextSlot - now);
  nextSlot = Math.max(now, nextSlot) + 1000;
  if (wait > 5000) return Response.json({ error: errorText("geo.busy") }, { status: 429 });
  if (wait) await new Promise((r) => setTimeout(r, wait));

  try {
    const q = new URLSearchParams({ format: "jsonv2", lat: String(at.lat), lon: String(at.lon), zoom: "10", addressdetails: "1" });
    const res = await fetch(`${GEOCODER_URL}/reverse?${q}`, {
      headers: {
        "User-Agent": "NeuralGTR/1.0 (self-hosted chat app; location detect)",
        "Accept-Language": request.headers.get("accept-language") ?? "en",
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(String(res.status));
    const name = placeName(((await res.json()) as { address?: Parameters<typeof placeName>[0] }).address);
    if (!name) return Response.json({ error: errorText("geo.noName") }, { status: 404 });
    if (cache.size > 5000) cache.clear();
    cache.set(key, name);
    return Response.json({ location: name });
  } catch {
    return Response.json({ error: errorText("geo.unreachable") }, { status: 502 });
  }
}
