/**
 * Which loopback ports the extension looks on for the desktop app and ngtr (docs/product/browser-extension.md#connecting-the-desktop-app-and-ngtr),
 * and when. Chrome logs every refused try on the extension's Errors page, so it only tries ports that can answer (the
 * desktop app's while it can pair through the account or has a link; ngtr's while it has an ngtr link) and backs off
 * on a port that keeps refusing, up to 2 minutes (so an app opened later is still found soon). Signing in, Chrome starting or a pairing starts it over.
 */

import { LINK_PORTS } from "@/lib/browser/link";

export const SCAN_EVERY_MS = 30_000;
const MAX_WAIT_MS = 2 * 60_000;

/** Refused tries in a row per port, and when to try it next. */
export type Misses = Map<number, { n: number; next: number }>;

export function portsToTry(o: { links: { name: string }[]; account: boolean; open: ReadonlySet<number>; misses: Misses; now: number }): number[] {
  const [desktop, ...ngtr] = LINK_PORTS;
  const wanted = [
    ...(o.account || o.links.some((l) => !l.name.startsWith("ngtr")) ? [desktop] : []),
    ...(o.links.some((l) => l.name.startsWith("ngtr")) ? ngtr : []),
  ];
  return wanted.filter((p) => !o.open.has(p) && (o.misses.get(p)?.next ?? 0) <= o.now);
}

/** Notes a try: an app answered (whatever it said), or nothing listened. */
export function noteTry(misses: Misses, port: number, answered: boolean, now: number): void {
  if (answered) return void misses.delete(port);
  const n = (misses.get(port)?.n ?? 0) + 1;
  misses.set(port, { n, next: now + Math.min(SCAN_EVERY_MS * 2 ** n, MAX_WAIT_MS) });
}
