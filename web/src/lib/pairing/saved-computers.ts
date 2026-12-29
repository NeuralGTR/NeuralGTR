/**
 * The computers of Local Anywhere kept as one text, for a program that has a private place of its own instead of a page's
 * IndexedDB (anywhere-store.ts): `ngtr`'s file, and the native app's host, whose keychain seals it.
 */

import type { ComputerStore, KeptComputer } from "./anywhere-store";
import { exportKey, importKey, isRoom } from "./channel";

type Saved = Omit<KeptComputer, "key"> & { key: string };

export interface TextPlace {
  read(): string | null | Promise<string | null>;
  /** null: there are none, so nothing is kept. */
  write(text: string | null): void | Promise<void>;
}

function parse(text: string | null, reaches: (relay: string) => boolean): Saved[] {
  try {
    const list = JSON.parse(text ?? "[]") as unknown;
    return Array.isArray(list)
      ? list.filter(
          (c): c is Saved =>
            !!c &&
            typeof c.id === "string" &&
            typeof c.name === "string" &&
            typeof c.key === "string" &&
            isRoom(c.room) &&
            typeof c.relay === "string" &&
            reaches(c.relay) &&
            Array.isArray(c.models),
        )
      : [];
  } catch {
    return [];
  }
}

/**
 * `reaches`: whether this program may use a relay it finds written down. The keys are imported extractable, so a
 * computer can be saved again. One change at a time, so none is lost.
 */
export function textComputerStore(place: TextPlace, reaches: (relay: string) => boolean): ComputerStore {
  let last: Promise<unknown> = Promise.resolve();
  const read = async () => parse(await place.read(), reaches);
  const load = async (c: Saved): Promise<KeptComputer> => ({ ...c, key: await importKey(c.key, true) });
  const change = (to: (list: Saved[]) => Saved[] | Promise<Saved[]>): Promise<void> => {
    const next = last
      .catch(() => undefined)
      .then(async () => {
        const list = await to(await read());
        await place.write(list.length ? `${JSON.stringify(list, null, 2)}\n` : null);
      });
    last = next;
    return next;
  };
  return {
    list: async () => Promise.all((await read()).map(load)),
    get: async (id) => {
      const c = (await read()).find((x) => x.id === id);
      return c && load(c);
    },
    put: (c) => change(async (list) => [...list.filter((x) => x.id !== c.id), { ...c, key: await exportKey(c.key) }]),
    delete: (id) => change((list) => list.filter((x) => x.id !== id)),
  };
}
