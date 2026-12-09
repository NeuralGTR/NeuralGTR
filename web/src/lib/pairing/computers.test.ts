import { describe, expect, it } from "vitest";

import { offerFromFragment } from "./channel";
import { computerReach, type ComputerList, type ListedComputer } from "./computers";

const mac: ListedComputer = { id: "mac-1234", name: "Studio", platform: "darwin", room: "r".repeat(22), key: "k".repeat(87), updatedAt: 100, online: true };
const ready = (computers: ListedComputer[], relay = true): ComputerList => ({ status: "ready", computers, relay });

describe("continuing a synced Code session", () => {
  it.each<[string, ComputerList, boolean, string]>([
    ["the site has no relay", ready([mac]), false, "unavailable"],
    ["the list is loading", { status: "loading" }, true, "checking"],
    ["the list couldn't load", { status: "failed" }, true, "unlisted"],
    ["the service runs no relay", ready([mac], false), true, "unavailable"],
    ["the computer isn't listed", ready([]), true, "unlisted"],
    ["the computer is off", ready([{ ...mac, online: false }]), true, "off"],
    ["the computer is on", ready([mac]), true, "on"],
  ])("%s", (_, list, relay, status) => {
    expect(computerReach(list, mac.id, relay).status).toBe(status);
  });

  // Offering Continue while this browser's own pairing was still connecting made a new pairing the computer asked about again.
  it("a computer this browser is paired with and connecting to isn't asked again", () => {
    expect(computerReach(ready([mac]), mac.id, true, mac.id).status).toBe("connecting");
    expect(computerReach(ready([mac]), mac.id, true, "another").status).toBe("on");
    expect(computerReach(ready([{ ...mac, online: false }]), mac.id, true, mac.id).status).toBe("off");
  });

  it("asks the computer through its offer, as Your computers does", () => {
    const r = computerReach(ready([mac]), mac.id, true);
    if (r.status !== "on") throw new Error("expected on");
    const [path, hash] = r.pair.split("#");
    expect(path).toBe("/pair");
    expect(offerFromFragment(hash)).toEqual({ room: mac.room, desktopKey: mac.key });
    expect(new URLSearchParams(hash).get("via")).toBe("account");
    expect(new URLSearchParams(hash).get("computer")).toBe(mac.id);
  });
});
