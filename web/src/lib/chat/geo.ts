/** Reverse geocoding helpers for Settings -> Location -> Detect (pure; `/api/geo` uses them). */

/**
 * Coordinates rounded to 2 decimals (about 1 km): enough for a city, and the exact position
 * never leaves this server. Null for values that are not coordinates.
 */
export function roundCoords(lat: unknown, lon: unknown): { lat: number; lon: number } | null {
  const a = Number(lat);
  const o = Number(lon);
  if (!Number.isFinite(a) || !Number.isFinite(o) || Math.abs(a) > 90 || Math.abs(o) > 180) return null;
  return { lat: Math.round(a * 100) / 100, lon: Math.round(o * 100) / 100 };
}

interface NominatimAddress {
  city?: string;
  town?: string;
  village?: string;
  municipality?: string;
  county?: string;
  state?: string;
  region?: string;
  country?: string;
}

/** "Kadıköy, Istanbul, Türkiye" from a Nominatim reverse result: place, region, country (no street). */
export function placeName(address: NominatimAddress | undefined): string {
  if (!address) return "";
  const place = address.city ?? address.town ?? address.village ?? address.municipality ?? address.county;
  const region = address.state ?? address.region;
  return [place, region !== place ? region : undefined, address.country].filter(Boolean).join(", ");
}
