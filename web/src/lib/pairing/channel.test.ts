import { describe, expect, it, vi } from "vitest";

import { createChannel, joinPairing, MAX_FRAME, offerFromFragment, offerToFragment, startPairing, type Channel, type Role } from "./channel";

/** An in-memory relay: what one side posts reaches the other, and every frame is kept so a test can replay or change it. */
function relay() {
  const log: { from: Role; frame: string }[] = [];
  const sides = new Map<Role, Channel>();
  const post = (from: Role) => async (frame: string) => {
    log.push({ from, frame });
    const to = sides.get(from === "desktop" ? "phone" : "desktop");
    await to?.receive(frame);
  };
  return { log, sides, post };
}

async function paired() {
  const pairing = await startPairing();
  const join = await joinPairing(pairing.offer, "Pixel");
  const accepted = await pairing.accept(join.frame);
  if (!accepted) throw new Error("not accepted");
  const r = relay();
  const got: Record<Role, string[]> = { desktop: [], phone: [] };
  const peers: Record<Role, number> = { desktop: 0, phone: 0 };
  const make = (role: Role, key: CryptoKey) => {
    const ch = createChannel({
      room: pairing.offer.room,
      key,
      role,
      post: r.post(role),
      onMessage: (t) => got[role].push(t),
      onPeer: () => peers[role]++,
    });
    r.sides.set(role, ch);
    return ch;
  };
  const desktop = make("desktop", accepted.key);
  const phone = make("phone", join.key);
  return { pairing, accepted, r, got, peers, desktop, phone, make, join };
}

describe("pairing", () => {
  it("says what the device joins for, inside the sealed proof; Code unless it says models", async () => {
    const p = await startPairing();
    expect((await p.accept((await joinPairing(p.offer, "a")).frame))?.use).toBe("code");
    expect((await p.accept((await joinPairing(p.offer, "a", "models")).frame))?.use).toBe("models");
  });

  it("splits long text of any script into frames the relay takes", async () => {
    const { desktop, phone, got, r } = await paired();
    await desktop.open();
    await phone.open();
    for (const text of ["你好".repeat(200_000), '"\\\n'.repeat(120_000), "a".repeat(400_000)]) {
      await phone.send(text);
      await vi.waitFor(() => expect(got.desktop.at(-1)).toBe(text));
    }
    expect(Math.max(...r.log.map((f) => f.frame.length))).toBeLessThan(MAX_FRAME);
  });

  it("joins with the link's key and names the phone; the link round-trips through the fragment", async () => {
    const p = await startPairing();
    expect(offerFromFragment(`#${offerToFragment(p.offer)}`)).toEqual(p.offer);
    const j = await joinPairing(p.offer, "Pixel");
    expect((await p.accept(j.frame))?.name).toBe("Pixel");
  });

  it("both sides show the same six-digit code, and another browser gets another one", async () => {
    const p = await startPairing();
    const j = await joinPairing(p.offer, "Chrome on Mac");
    expect(j.code).toMatch(/^\d{3} \d{3}$/);
    expect((await p.accept(j.frame))?.code).toBe(j.code);
    const other = await joinPairing(p.offer, "Safari on iPhone");
    expect((await p.accept(other.frame))?.code).not.toBe(j.code);
  });

  it.each([
    ["not JSON", "nope"],
    ["not a join", JSON.stringify({ t: "f" })],
    ["a key that isn't a point", JSON.stringify({ t: "join", pub: "AAAA", proof: {} })],
  ])("refuses a join that is %s", async (_n, frame) => {
    const p = await startPairing();
    expect(await p.accept(frame)).toBeNull();
  });

  it("refuses a join from someone who doesn't have the link (the relay putting in its own key)", async () => {
    const p = await startPairing();
    const other = await startPairing();
    // A join made for a different computer's key: the proof doesn't open with this pairing's key.
    const forged = await joinPairing({ room: p.offer.room, desktopKey: other.offer.desktopKey }, "Relay");
    expect(await p.accept(forged.frame)).toBeNull();
  });

  it.each([["#v=2&r=x&k=y"], ["#v=1&r=short&k=" + "A".repeat(87)], [""]])("reads no offer from %s", (hash) => {
    expect(offerFromFragment(hash)).toBeNull();
  });
});

describe("the channel", () => {
  it("delivers both ways once both sides opened, and waits for the peer before sending", async () => {
    const { desktop, phone, got } = await paired();
    await desktop.open();
    const early = desktop.send("hello phone"); // the phone hasn't opened: this waits
    await phone.open();
    await early;
    await phone.send("hello desktop");
    expect(got.phone).toEqual(["hello phone"]);
    expect(got.desktop).toEqual(["hello desktop"]);
  });

  it("delivers what a side sends the moment it learns the peer (the phone subscribing as the computer answers)", async () => {
    const { pairing, accepted, join, r, got } = await paired();
    // The phone subscribes from onPeer, as the SDK does; its open must reach the computer first.
    const phone: Channel = createChannel({ room: pairing.offer.room, key: join.key, role: "phone", post: r.post("phone"), onMessage: () => {}, onPeer: () => void phone.send("subscribe") });
    r.sides.set("phone", phone);
    const desktop = r.sides.get("desktop")!;
    void accepted;
    await phone.open(); // the computer isn't listening yet
    await desktop.open();
    await vi.waitFor(() => expect(got.desktop).toEqual(["subscribe"]));
  });

  it("puts a long message back together from parts", async () => {
    const { desktop, phone, got } = await paired();
    await desktop.open();
    await phone.open();
    const long = "x".repeat(700_000) + "end";
    await desktop.send(long);
    expect(got.phone).toEqual([long]);
  });

  it("drops replayed, changed, reflected and other-connection frames", async () => {
    const { desktop, phone, got, r, peers } = await paired();
    await desktop.open();
    await phone.open();
    await desktop.send("one");
    const frame = r.log.at(-1)!.frame;
    await phone.receive(frame); // replayed
    const f = JSON.parse(frame) as { c: string; n: number };
    await phone.receive(JSON.stringify({ ...f, n: f.n + 5 })); // counter changed
    await phone.receive(
      JSON.stringify({
        ...f,
        c: f.c.slice(0, -2) + (f.c.endsWith("A") ? "BB" : "AA"),
      }),
    ); // ciphertext changed
    await desktop.receive(frame); // reflected back to its sender
    expect(got.phone).toEqual(["one"]);
    expect(got.desktop).toEqual([]);

    // The phone reloads: a new connection. The old frame no longer opens, new ones do.
    await phone.open();
    expect(peers.desktop).toBe(2);
    await phone.receive(frame);
    await desktop.send("two");
    expect(got.phone).toEqual(["one", "two"]);
  });

  it("drops frames from a different pairing", async () => {
    const a = await paired();
    const b = await paired();
    await a.desktop.open();
    await a.phone.open();
    await b.phone.open();
    await a.desktop.send("for a");
    await b.phone.receive(a.r.log.at(-1)!.frame);
    expect(b.got.phone).toEqual([]);
  });
});
