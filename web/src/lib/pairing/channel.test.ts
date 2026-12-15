import { describe, expect, it, vi } from "vitest";

import { b64u, createChannel, fromB64u, joinPairing, MAX_FRAME, offerFromFragment, offerToFragment, startPairing, type Channel, type Role } from "./channel";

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
  const phoneKey = await join.finish(accepted.welcome);
  if (!phoneKey) throw new Error("no welcome");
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
  const phone = make("phone", phoneKey);
  return { pairing, accepted, r, got, peers, desktop, phone, make, phoneKey };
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
    ["a v1 join without an ML-KEM key (a phone page from before v2)", JSON.stringify({ t: "join", pub: "A".repeat(87), proof: {} })],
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

  it.each([["#v=2&r=x&k=y"], ["#v=1&r=short&k=" + "A".repeat(87)], ["#v=2&r=" + "A".repeat(22) + "&k=" + "A".repeat(87)], ["#v=1&r=" + "A".repeat(22) + "&k=" + "A".repeat(43)], [""]])(
    "reads no offer from %s",
    (hash) => {
      expect(offerFromFragment(hash)).toBeNull();
    },
  );

  it("offers a v2 link: a short X25519 key, so the QR code stays small", async () => {
    const p = await startPairing();
    expect(p.offer.desktopKey).toHaveLength(43);
    expect(offerToFragment(p.offer)).toMatch(/^v=2&/);
    expect(offerToFragment(p.offer).length).toBeLessThan(90);
  });

  it("makes the same key on both sides only from the computer's welcome", async () => {
    const p = await startPairing();
    const j = await joinPairing(p.offer, "Pixel");
    const a = (await p.accept(j.frame))!;
    const key = (await j.finish(a.welcome))!;
    const iv = new Uint8Array(12);
    const sealed = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, a.key, new TextEncoder().encode("hi"));
    expect(new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, sealed))).toBe("hi");
    // Not a welcome: keep waiting.
    expect(await j.finish(JSON.stringify({ t: "open" }))).toBeNull();
    expect(await j.finish()).toBeNull();
  });

  it("refuses a welcome meant for another join, and one whose ciphertext was swapped", async () => {
    const p = await startPairing();
    const mine = await joinPairing(p.offer, "Pixel");
    const theirs = await joinPairing(p.offer, "Other");
    const toThem = (await p.accept(theirs.frame))!;
    await p.accept(mine.frame);
    expect(await mine.finish(toThem.welcome)).toBeNull();
    // The relay swapping in a ciphertext of its own: ML-KEM still decapsulates, but the secret is another one.
    const w = JSON.parse((await p.accept(mine.frame))!.welcome) as { ct: string };
    const ct = fromB64u(w.ct);
    ct[0] ^= 1;
    expect(await mine.finish(JSON.stringify({ ...w, ct: b64u(ct) }))).toBeNull();
  });

  it("refuses a join whose ML-KEM key was swapped (the relay encapsulating to itself)", async () => {
    const p = await startPairing();
    const j = JSON.parse((await joinPairing(p.offer, "Pixel")).frame) as { kem: string };
    const other = JSON.parse((await joinPairing(p.offer, "Relay")).frame) as { kem: string };
    expect(await p.accept(JSON.stringify({ ...j, kem: other.kem }))).toBeNull();
  });

  it("refuses an X25519 key that would give an all-zero secret", async () => {
    const p = await startPairing();
    const j = JSON.parse((await joinPairing(p.offer, "Pixel")).frame) as Record<string, unknown>;
    expect(await p.accept(JSON.stringify({ ...j, pub: b64u(new Uint8Array(32)) }))).toBeNull();
  });

  it("still joins a computer on an older app (a v1 P-256 offer, no welcome)", async () => {
    // The older app's side, as it shipped: ECDH P-256 → HKDF-SHA-256 → AES-256-GCM, bound to the room and both keys.
    const s = crypto.subtle;
    const room = b64u(crypto.getRandomValues(new Uint8Array(16)));
    const pair = await s.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
    const desktopKey = b64u(new Uint8Array(await s.exportKey("raw", pair.publicKey)));
    const offer = offerFromFragment(`#v=1&r=${room}&k=${desktopKey}`)!;
    expect(offer).toEqual({ room, desktopKey });
    const j = await joinPairing(offer, "Pixel");
    expect(j.welcome).toBe(false);
    const phoneKey = (await j.finish())!;
    const f = JSON.parse(j.frame) as { pub: string; proof: { iv: string; c: string } };
    const peer = await s.importKey("raw", fromB64u(f.pub), { name: "ECDH", namedCurve: "P-256" }, false, []);
    const bits = await s.deriveBits({ name: "ECDH", public: peer }, pair.privateKey, 256);
    const info = new TextEncoder().encode(`neuralgtr-pair-v1|${desktopKey}|${f.pub}`);
    const key = await s.deriveKey({ name: "HKDF", hash: "SHA-256", salt: fromB64u(room), info }, await s.importKey("raw", bits, "HKDF", false, ["deriveKey"]), { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
    const aad = new TextEncoder().encode(`${room}|join|${f.pub}`);
    const said = await s.decrypt({ name: "AES-GCM", iv: fromB64u(f.proof.iv), additionalData: aad }, key, fromB64u(f.proof.c));
    expect(JSON.parse(new TextDecoder().decode(said))).toEqual({ name: "Pixel" });
    // The phone's key is the one the older app makes.
    const iv = new Uint8Array(12);
    const sealed = await s.encrypt({ name: "AES-GCM", iv }, phoneKey, new TextEncoder().encode("hi"));
    expect(new TextDecoder().decode(await s.decrypt({ name: "AES-GCM", iv }, key, sealed))).toBe("hi");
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
    const { pairing, accepted, phoneKey, r, got } = await paired();
    // The phone subscribes from onPeer, as the SDK does; its open must reach the computer first.
    const phone: Channel = createChannel({ room: pairing.offer.room, key: phoneKey, role: "phone", post: r.post("phone"), onMessage: () => {}, onPeer: () => void phone.send("subscribe") });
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
