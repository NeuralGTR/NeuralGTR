import { connection } from "next/server";

import { relayOn } from "@/lib/server/relay";

/**
 * Whether this site offers working in a paired computer's Code from the browser (docs/product/remote.md): behind
 * `NEURALGTR_REMOTE_CODE=on` while it is being built, and only where the relay runs (`NEURALGTR_PHONE_RELAY=on`).
 */
export async function GET() {
  await connection();
  const on = process.env.NEURALGTR_REMOTE_CODE?.trim() === "on" && relayOn();
  return Response.json({ on }, { headers: { "cache-control": "no-store" } });
}
