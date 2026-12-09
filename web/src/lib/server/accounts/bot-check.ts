import "server-only";

import { AccountError, type Client } from "./core";

/**
 * The bot check on sign-up and "Forgot password?" (docs/product/accounts.md#bot-check): Cloudflare Turnstile, on when
 * both keys are set. The page shows the widget and sends its one-time token; the server asks Cloudflare whether it is
 * good before making an account or sending an email.
 *
 * - `NEURALGTR_TURNSTILE_SITE_KEY`: the public key the widget is drawn with.
 * - `NEURALGTR_TURNSTILE_SECRET_KEY`: the secret the server checks tokens with; never logged or sent to the browser.
 */

const VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

function keys(env = process.env): { site: string; secret: string } | null {
  const site = env.NEURALGTR_TURNSTILE_SITE_KEY?.trim() || "";
  const secret = env.NEURALGTR_TURNSTILE_SECRET_KEY?.trim() || "";
  return site && secret ? { site, secret } : null;
}

/** The site key for the page when the bot check is on, else null. */
export const botCheckSiteKey = (): string | null => keys()?.site ?? null;

/**
 * Throws unless `token` is a Turnstile token Cloudflare accepts for this visitor; does nothing when the check is off.
 * When it is on and Cloudflare can't be reached, it refuses (503) rather than let the request through.
 */
export async function requireHuman(token: unknown, client: Client): Promise<void> {
  const k = keys();
  if (!k) return;
  // Turnstile's tokens are at most 2048 characters.
  if (typeof token !== "string" || !token || token.length > 2048) {
    throw new AccountError("Complete the check that you're not a bot, then try again.");
  }
  let success: unknown;
  try {
    const res = await fetch(VERIFY_URL, {
      method: "POST",
      body: new URLSearchParams({ secret: k.secret, response: token, remoteip: client.ip }),
      signal: AbortSignal.timeout(10_000),
    });
    success = res.ok ? ((await res.json()) as { success?: unknown }).success : false;
  } catch (e) {
    console.error(`[bot-check] Turnstile unreachable: ${e instanceof Error ? e.message : String(e)}`);
    throw new AccountError("The check that you're not a bot isn't working right now. Try again in a minute.", 503);
  }
  if (success !== true) throw new AccountError("The check that you're not a bot didn't pass. Try it again.", 403);
}
