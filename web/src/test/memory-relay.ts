/**
 * The phone relay as the routes run it (lib/server/relay.ts), in memory and without HTTP, for tests of the links that
 * use it (lib/cloud/). `drop` takes a side off until `back`.
 */

import { RelayPostError, type RelayLink, type RelayOptions } from "@/lib/pairing/relay-client";
import { deliver, listen, RelayError } from "@/lib/server/relay";

/** The relay as the routes run it (lib/server/relay.ts), without HTTP. `drop` takes a side off until `back`. */
export function memoryRelay() {
  const sides = new Map<string, { o: RelayOptions; stop: () => void }>();
  const join = (o: RelayOptions) => {
    const stop = listen(o.room, o.as, { send: (f) => queueMicrotask(() => o.onFrame(f)), close: () => {} });
    sides.set(`${o.room}|${o.as}`, { o, stop });
    queueMicrotask(() => o.onOnline());
  };
  const connect = (o: RelayOptions): RelayLink => {
    join(o);
    return {
      async post(f) {
        try {
          deliver(o.room, o.as, f);
        } catch (e) {
          if (e instanceof RelayError) throw new RelayPostError(e.message, e.status);
          throw e;
        }
      },
      close: () => sides.get(`${o.room}|${o.as}`)?.stop(),
    };
  };
  return {
    connect,
    drop: (room: string, as: "desktop" | "phone") => sides.get(`${room}|${as}`)?.stop(),
    back: (room: string, as: "desktop" | "phone") => join(sides.get(`${room}|${as}`)!.o),
  };
}
