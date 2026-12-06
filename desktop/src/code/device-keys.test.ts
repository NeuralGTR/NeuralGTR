import { describe, expect, it } from "vitest";

import { deviceKeysFrom, parseDeviceKeys, serializeDeviceKeys } from "./device-keys";

describe("the window's This-device keys on disk", () => {
  it("reads what it writes, and the bare header older builds wrote", () => {
    const keys = { providers: "eyJrIjoxfQ", search: "eyJzIjoxfQ" };
    expect(parseDeviceKeys(serializeDeviceKeys(keys)!)).toEqual(keys);
    expect(parseDeviceKeys("eyJrIjoxfQ")).toEqual({ providers: "eyJrIjoxfQ", search: null });
    expect(serializeDeviceKeys({ providers: null, search: null })).toBeNull();
  });

  it.each([
    ["not an object", "x", { providers: null, search: null }],
    ["wrong types", { providers: 5, search: ["a"] }, { providers: null, search: null }],
    ["empty strings", { providers: "", search: "" }, { providers: null, search: null }],
    ["an oversized search backend", { providers: "p", search: "s".repeat(2001) }, { providers: "p", search: null }],
    ["an oversized connection list", { providers: "p".repeat(200_001), search: "s" }, { providers: null, search: "s" }],
  ])("drops %s", (_name, input, out) => {
    expect(deviceKeysFrom(input)).toEqual(out);
  });

  it("treats a damaged file as empty", () => {
    expect(parseDeviceKeys("{not json")).toEqual({ providers: null, search: null });
  });
});
