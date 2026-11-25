import { afterEach, describe, expect, it, vi } from "vitest";

import { uuid } from "./secure-context";

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe("uuid", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("uses crypto.randomUUID on a secure page", () => {
    expect(uuid()).toMatch(UUID_V4);
  });

  it("still makes a valid, unique v4 UUID on a plain-HTTP page, where randomUUID is missing", () => {
    // What a browser exposes on http://192.168.x.x: getRandomValues, no randomUUID.
    const real = globalThis.crypto;
    vi.stubGlobal("crypto", { getRandomValues: real.getRandomValues.bind(real) });
    const ids = new Set(Array.from({ length: 200 }, () => uuid()));
    expect(ids.size).toBe(200);
    for (const id of ids) expect(id).toMatch(UUID_V4);
  });
});
