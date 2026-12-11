/**
 * Local Anywhere in the extension (docs/product/local-anywhere.md#on-the-other-device): the side panel chats with the
 * models on one of your computers, end-to-end encrypted over a relay. The shared client (web/src/lib/pairing) does the
 * work; the extension only says how it reaches a relay. Computers are added in Settings by pasting their link and kept
 * in the extension's IndexedDB (the client's default store), which the panel and Settings share.
 */

import { deviceName } from "@/lib/accounts/client";
import { setAnywhereReach } from "@/lib/pairing/anywhere-client";
import { relayOrigin } from "@/lib/pairing/relay-client";

import { hasServerAccess, loadAccount } from "./account";

/**
 * The relay for a computer that listens at `site` (a pasted link's origin; null for one in the account): the server the
 * extension is set to, or the link's own site once Chrome lets the extension reach it (its host permission, asked in
 * the click that pasted the link). Anything else is refused before a byte is sent.
 */
export async function relayFor(site: string | null): Promise<string | null> {
  const own = relayOrigin((await loadAccount()).server);
  if (site === null || site === own) return own && (await hasServerAccess(own)) ? own : null;
  const at = relayOrigin(site);
  return at && (await hasServerAccess(at)) ? at : null;
}

/** Call once in each extension page that uses computers, before anything else of Local Anywhere's. */
export function useComputersHere(): void {
  setAnywhereReach({ extractable: false, name: () => deviceName(navigator.userAgent), relayFor });
}

/** Set in chrome.storage when Settings adds or removes a computer, so an open panel lists its models again. */
export const COMPUTERS_CHANGED = "computersChanged";
