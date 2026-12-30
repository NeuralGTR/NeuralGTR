/** The items the window reads, one at a time: it is told to read the next one only once this one is on its way. */

import type { Item } from "../handover/format.js";

export interface Feed {
  items: AsyncGenerator<Item>;
  /** Settles when the next one is wanted: false when nothing more is. */
  push(item: Item): Promise<boolean>;
  /** Nothing comes after this: the window has read all of it, or (with an error) is gone. */
  end(error?: Error): void;
}

export function feed(): Feed {
  let next: Item | null = null;
  let over = null as { error?: Error } | null;
  let came = () => undefined as void;
  let wanted: ((more: boolean) => void) | null = null;
  const want = (more: boolean) => {
    wanted?.(more);
    wanted = null;
  };
  const items = (async function* () {
    try {
      for (;;) {
        if (next) {
          const item = next;
          next = null;
          yield item;
          want(true);
        } else if (over) {
          if (over.error) throw over.error;
          return;
        } else await new Promise<void>((resolve) => (came = resolve));
      }
    } finally {
      over ??= {};
      want(false);
    }
  })();
  return {
    items,
    push(item) {
      if (over) return Promise.resolve(false);
      if (next || wanted) throw new Error("One at a time.");
      next = item;
      const more = new Promise<boolean>((resolve) => (wanted = resolve));
      came();
      return more;
    },
    end(error) {
      over ??= { error };
      if (error) want(false);
      came();
    },
  };
}
