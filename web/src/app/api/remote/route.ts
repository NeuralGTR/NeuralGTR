import { connection } from "next/server";

import { relayOn } from "@/lib/server/relay";

/**
 * Whether this site offers working in a paired computer's Code from the browser (docs/product/remote.md): wherever the
 * relay runs (`NEURALGTR_PHONE_RELAY=on`).
 */
export async function GET() {
  await connection();
  return Response.json({ on: relayOn() }, { headers: { "cache-control": "no-store" } });
}
