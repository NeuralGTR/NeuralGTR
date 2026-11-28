import { afterEach, describe, expect, it, vi } from "vitest";

import { encryptPush, pushEndpointAllowed, pushSender, PUSHES_PER_HOUR, vapidAuth, vapidKeys, type PushMessage } from "./web-push";

const b64 = (b: ArrayBuffer | Uint8Array) => Buffer.from(b instanceof Uint8Array ? b : new Uint8Array(b)).toString("base64url");
const unb64 = (s: string) => new Uint8Array(Buffer.from(s, "base64url"));
const subtle = globalThis.crypto.subtle;

/** A browser's side of a subscription, done with WebCrypto as a browser does: its keys and its decryption (RFC 8291). */
async function browser() {
  const pair = await subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const uaPublic = new Uint8Array(await subtle.exportKey("raw", pair.publicKey));
  const auth = crypto.getRandomValues(new Uint8Array(16));
  const hkdf = async (salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, bits: number) =>
    new Uint8Array(
      await subtle.deriveBits(
        {
          name: "HKDF",
          hash: "SHA-256",
          salt: new Uint8Array(salt),
          info: new Uint8Array(info),
        },
        await subtle.importKey("raw", new Uint8Array(ikm), "HKDF", false, ["deriveBits"]),
        bits,
      ),
    );
  const decrypt = async (body: Uint8Array) => {
    const salt = body.subarray(0, 16);
    const rs = new DataView(body.buffer, body.byteOffset).getUint32(16);
    const idlen = body[20];
    const asPublic = body.subarray(21, 21 + idlen);
    const shared = new Uint8Array(
      await subtle.deriveBits(
        {
          name: "ECDH",
          public: await subtle.importKey("raw", new Uint8Array(asPublic), { name: "ECDH", namedCurve: "P-256" }, false, []),
        },
        pair.privateKey,
        256,
      ),
    );
    const enc = new TextEncoder();
    const ikm = await hkdf(auth, shared, new Uint8Array([...enc.encode("WebPush: info\0"), ...uaPublic, ...asPublic]), 256);
    const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 128);
    const iv = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 96);
    const plain = new Uint8Array(
      await subtle.decrypt({ name: "AES-GCM", iv }, await subtle.importKey("raw", cek, "AES-GCM", false, ["decrypt"]), new Uint8Array(body.subarray(21 + idlen))),
    );
    expect(plain.at(-1)).toBe(2); // the last record's delimiter
    return { rs, text: new TextDecoder().decode(plain.subarray(0, -1)) };
  };
  return { p256dh: b64(uaPublic), auth: b64(auth), decrypt };
}

const message: PushMessage = {
  kind: "waiting",
  session: "s1",
  title: "Fix tests",
  body: "Waiting for your answer",
};

afterEach(() => vi.unstubAllGlobals());

describe("Web Push", () => {
  it("encrypts so only the subscribed browser can read it", async () => {
    const ua = await browser();
    const body = encryptPush(ua, JSON.stringify(message));
    const { rs, text } = await ua.decrypt(new Uint8Array(body));
    expect(rs).toBe(4096);
    expect(JSON.parse(text)).toEqual(message);
    // Another browser's keys can't.
    const other = await browser();
    await expect(other.decrypt(new Uint8Array(body))).rejects.toThrow();
  });

  it("refuses subscription keys that aren't a P-256 point and a 16-byte secret", () => {
    expect(() => encryptPush({ p256dh: b64(new Uint8Array(65)), auth: b64(new Uint8Array(16)) }, "x")).toThrow("aren't valid");
    expect(() =>
      encryptPush(
        {
          p256dh: b64(new Uint8Array([4, ...new Uint8Array(64)])),
          auth: b64(new Uint8Array(8)),
        },
        "x",
      ),
    ).toThrow("aren't valid");
  });

  it("signs a VAPID token for the push service's origin that verifies with the public key it names", async () => {
    vi.useFakeTimers({ now: new Date("2026-11-28T12:00:00Z") });
    try {
      const keys = vapidKeys();
      const header = vapidAuth("https://fcm.googleapis.com/fcm/send/abc", keys, "https://relay.test");
      const [, token, k] = /^vapid t=([^,]+), k=(.+)$/.exec(header)!;
      expect(k).toBe(keys.publicKey);
      const [h, p, sig] = token.split(".");
      expect(JSON.parse(Buffer.from(h, "base64url").toString())).toEqual({
        typ: "JWT",
        alg: "ES256",
      });
      expect(JSON.parse(Buffer.from(p, "base64url").toString())).toEqual({
        aud: "https://fcm.googleapis.com",
        exp: Date.parse("2026-11-28T12:00:00Z") / 1000 + 12 * 3600,
        sub: "https://relay.test",
      });
      const pub = await subtle.importKey("raw", unb64(k), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
      const valid = await subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pub, unb64(sig), new TextEncoder().encode(`${h}.${p}`));
      expect(valid).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ["https://fcm.googleapis.com/fcm/send/x", true],
    ["https://updates.push.services.mozilla.com/wpush/v2/x", true],
    ["https://web.push.apple.com/QX", true],
    ["https://wns2-par02p.notify.windows.com/w/?token=x", true],
    ["http://fcm.googleapis.com/fcm/send/x", false],
    ["https://fcm.googleapis.com:8443/x", false],
    ["https://user:pw@fcm.googleapis.com/x", false],
    ["https://fcm.googleapis.com.evil.example/x", false],
    ["https://127.0.0.1/x", false],
    ["https://intranet.corp/push", false],
    ["not a url", false],
  ])("sends only to a known push service: %s → %s", (url, want) => {
    expect(pushEndpointAllowed(url)).toBe(want);
  });

  it("posts the encrypted message, caps each phone per hour and reports an expired subscription", async () => {
    const ua = await browser();
    const posts: Request[] = [];
    let status = 201;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      posts.push(new Request(input, init));
      return new Response(null, { status });
    });
    const target = {
      endpoint: "https://fcm.googleapis.com/fcm/send/abc",
      p256dh: ua.p256dh,
      auth: ua.auth,
      vapid: vapidKeys(),
    };
    const send = pushSender();

    expect(await send("phone", target, "https://relay.test", message)).toBe("sent");
    const req = posts[0];
    expect(req.method).toBe("POST");
    expect(req.headers.get("content-encoding")).toBe("aes128gcm");
    expect(req.headers.get("urgency")).toBe("high");
    expect(req.headers.get("authorization")).toMatch(/^vapid t=.+, k=/);
    expect(JSON.parse((await ua.decrypt(new Uint8Array(await req.arrayBuffer()))).text)).toEqual(message);

    for (let i = 1; i < PUSHES_PER_HOUR; i++) await send("phone", target, "https://relay.test", message);
    expect(await send("phone", target, "https://relay.test", message)).toBe("capped");
    expect(await send("other", target, "https://relay.test", message)).toBe("sent"); // the cap is per phone

    status = 410;
    expect(await send("third", target, "https://relay.test", message)).toBe("gone");
    status = 500;
    expect(await send("fourth", target, "https://relay.test", message)).toBe("failed");
    expect(await send("fifth", { ...target, endpoint: "https://intranet.corp/push" }, "https://relay.test", message)).toBe("refused");
    expect(posts).toHaveLength(PUSHES_PER_HOUR + 3);
  });
});
