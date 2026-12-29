import "server-only";

import { createHash } from "node:crypto";

/**
 * Breached-password check (NIST 800-63B 5.1.1.2: refuse passwords from breach corpora), using the
 * Pwned Passwords range API with k-anonymity: only the first 5 hex characters of the password's
 * SHA-1 leave the server, and `Add-Padding` makes every answer the same size, so neither the
 * service nor anyone watching learns the password or whether it matched. The match is done here.
 *
 * `NEURALGTR_BREACH_CHECK=off` turns it off (self-hosting without outside calls). When the service
 * is slow or down the check is skipped (fails open), so sign-up never depends on it.
 */

const RANGE_URL = "https://api.pwnedpasswords.com/range/";
const TIMEOUT_MS = 2500;

export const breachCheckOn = () => process.env.NEURALGTR_BREACH_CHECK?.trim().toLowerCase() !== "off";

type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

/**
 * How many times the password appears in known breaches: 0 for none, null when the check is off or
 * could not run. `fetcher` is for tests.
 */
export async function breachCount(password: string, fetcher: Fetcher = fetch): Promise<number | null> {
  if (!breachCheckOn()) return null;
  const sha1 = createHash("sha1").update(password, "utf8").digest("hex").toUpperCase();
  const prefix = sha1.slice(0, 5);
  const suffix = sha1.slice(5);
  try {
    const res = await fetcher(RANGE_URL + prefix, {
      headers: { "Add-Padding": "true", "User-Agent": "NeuralGTR-password-check" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
    if (!res.ok) return null;
    for (const line of (await res.text()).split("\n")) {
      const [s, n] = line.trim().split(":");
      // Padding rows have a count of 0.
      if (s === suffix) return Number(n) || 0;
    }
    return 0;
  } catch {
    return null;
  }
}

export const BREACHED =
  "This password has appeared in a known data breach, so attackers try it first. Choose a different one.";
