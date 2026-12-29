import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";

import { beforeEach, describe, expect, it } from "vitest";

import { resetDatabaseForTests } from "./db";
import { resetRateLimitsForTests, strongSession } from "./http";
import {
  authenticationOptions,
  deletePasskey,
  finishAuthentication,
  finishRegistration,
  listPasskeys,
  registrationOptions,
  relyingParty,
  type RelyingParty,
} from "./passkeys";
import { adminDeleteUser, adminUpdateUser, createUser, getUser, listSessions, signIn, toPublic, userForSession } from "./store";

const client = { ip: "127.0.0.1", userAgent: "vitest" };
const PW = "correct horse battery";
const RP: RelyingParty = { rpID: "localhost", origins: ["http://localhost:3000"] };

beforeEach(async () => {
  await resetDatabaseForTests();
  resetRateLimitsForTests();
  delete process.env.NEURALGTR_ADMIN_EMAILS;
  delete process.env.NEURALGTR_SURFACE;
  delete process.env.NEURALGTR_ADMIN_MFA;
  delete process.env.NEURALGTR_PASSKEY_RP_ID;
  delete process.env.NEURALGTR_PASSKEY_ORIGINS;
});

// ---------------------------------------------------------------- a software authenticator

/** Minimal CBOR (RFC 8949): unsigned/negative ints, byte and text strings, maps. Enough for WebAuthn. */
function cbor(value: unknown): Buffer {
  const head = (major: number, n: number) =>
    n < 24
      ? Buffer.from([(major << 5) | n])
      : n < 256
        ? Buffer.from([(major << 5) | 24, n])
        : Buffer.from([(major << 5) | 25, n >> 8, n & 255]);
  if (typeof value === "number") return value >= 0 ? head(0, value) : head(1, -1 - value);
  if (typeof value === "string") return Buffer.concat([head(3, Buffer.byteLength(value)), Buffer.from(value)]);
  if (Buffer.isBuffer(value)) return Buffer.concat([head(2, value.length), value]);
  if (value instanceof Map) return Buffer.concat([head(5, value.size), ...[...value].flatMap(([k, v]) => [cbor(k), cbor(v)])]);
  throw new Error("unsupported");
}

const b64 = (b: Buffer) => b.toString("base64url");
const sha = (b: Buffer | string) => createHash("sha256").update(b).digest();

/** A passkey on a fake device: an ES256 key pair, a credential id and a signature counter. */
class SoftKey {
  readonly id = randomBytes(16);
  private readonly key: { privateKey: KeyObject; publicKey: KeyObject } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  counter = 0;
  readonly rpID: string;
  readonly origin: string;
  constructor(rpID = "localhost", origin = "http://localhost:3000") {
    this.rpID = rpID;
    this.origin = origin;
  }

  private cose(): Buffer {
    const jwk = this.key.publicKey.export({ format: "jwk" });
    return cbor(
      new Map<number, unknown>([
        [1, 2], // kty: EC2
        [3, -7], // alg: ES256
        [-1, 1], // crv: P-256
        [-2, Buffer.from(jwk.x!, "base64url")],
        [-3, Buffer.from(jwk.y!, "base64url")],
      ]),
    );
  }

  private authData(flags: number, extra = Buffer.alloc(0)): Buffer {
    const counter = Buffer.alloc(4);
    counter.writeUInt32BE(this.counter);
    return Buffer.concat([sha(this.rpID), Buffer.from([flags]), counter, extra]);
  }

  /** What `navigator.credentials.create` would return. UP + UV + AT flags. */
  create(challenge: string, origin = this.origin) {
    const clientData = Buffer.from(JSON.stringify({ type: "webauthn.create", challenge, origin }));
    const idLen = Buffer.alloc(2);
    idLen.writeUInt16BE(this.id.length);
    const attested = Buffer.concat([Buffer.alloc(16), idLen, this.id, this.cose()]);
    const attestation = cbor(
      new Map<string, unknown>([
        ["fmt", "none"],
        ["attStmt", new Map()],
        ["authData", this.authData(0x01 | 0x04 | 0x40, attested)],
      ]),
    );
    return {
      id: b64(this.id),
      rawId: b64(this.id),
      type: "public-key",
      response: { clientDataJSON: b64(clientData), attestationObject: b64(attestation), transports: ["internal"] },
      clientExtensionResults: {},
    };
  }

  /** What `navigator.credentials.get` would return: the counter goes up by one each time. */
  get(challenge: string, opts: { origin?: string; userHandle?: string; uv?: boolean; bump?: boolean } = {}) {
    if (opts.bump !== false) this.counter++;
    const clientData = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge, origin: opts.origin ?? this.origin }));
    const authData = this.authData(0x01 | (opts.uv === false ? 0 : 0x04));
    const signature = sign("sha256", Buffer.concat([authData, sha(clientData)]), this.key.privateKey);
    return {
      id: b64(this.id),
      rawId: b64(this.id),
      type: "public-key",
      response: {
        clientDataJSON: b64(clientData),
        authenticatorData: b64(authData),
        signature: b64(signature),
        ...(opts.userHandle ? { userHandle: opts.userHandle } : {}),
      },
      clientExtensionResults: {},
    };
  }
}

async function enroll(email = "a@x.io") {
  const user = await createUser({ email, password: PW }, client);
  const key = new SoftKey();
  const { options, token } = await registrationOptions(user, RP);
  // The user handle is the opaque account id, never the email.
  expect(Buffer.from(options.user.id, "base64url").toString()).toBe(user.id);
  expect(options.authenticatorSelection?.userVerification).toBe("required");
  const passkey = await finishRegistration(user, token, key.create(options.challenge), RP, "Test laptop", client);
  return { user, key, passkey, handle: options.user.id };
}

async function login(key: SoftKey, opts: Parameters<SoftKey["get"]>[1] = {}, rp = RP) {
  const { options, token } = await authenticationOptions(rp);
  return finishAuthentication(token, key.get(options.challenge, opts), rp, client);
}

describe("passkeys", () => {
  it("adds a passkey and signs in with it as a strong session", async () => {
    const { user, key, passkey, handle } = await enroll();
    expect(passkey).toMatchObject({ name: "Test laptop", lastUsedAt: null });
    expect(toPublic((await getUser(user.id))!).passkeys).toBe(1);
    const s = await login(key, { userHandle: handle });
    const session = (await userForSession(s.token))!;
    expect(session.user.id).toBe(user.id);
    expect(session.method).toBe("passkey");
    expect(strongSession(session)).toBe(true);
    expect((await listSessions(user.id))[0].method).toBe("passkey");
    expect((await listPasskeys(user.id))[0].lastUsedAt).not.toBeNull();
  });

  it("rejects a cloned key (counter not going up), a wrong site, no user verification and another account's handle", async () => {
    const { key } = await enroll();
    await login(key);
    await expect(login(key, { bump: false })).rejects.toThrow(/didn't work/);
    await expect(login(key, { origin: "https://evil.example" })).rejects.toThrow(/didn't work/);
    await expect(login(key, { uv: false })).rejects.toThrow(/didn't work/);
    await expect(login(key, { userHandle: Buffer.from("usr_someone_else").toString("base64url") })).rejects.toThrow(/didn't work/);
    await expect(login(new SoftKey())).rejects.toThrow(/didn't work/);
  });

  it("uses each challenge once, and only for its purpose", async () => {
    const { user, key } = await enroll();
    const { options, token } = await authenticationOptions(RP);
    await finishAuthentication(token, key.get(options.challenge), RP, client);
    await expect(finishAuthentication(token, key.get(options.challenge), RP, client)).rejects.toThrow(/expired/);
    const reg = await registrationOptions(user, RP);
    await expect(finishAuthentication(reg.token, key.get(reg.options.challenge), RP, client)).rejects.toThrow(/expired/);
  });

  it("won't add the same passkey twice, and checks the registration's origin", async () => {
    const { user, key } = await enroll();
    const again = await registrationOptions(user, RP);
    expect(again.options.excludeCredentials?.map((c) => c.id)).toEqual([b64(key.id)]);
    await expect(finishRegistration(user, again.token, key.create(again.options.challenge), RP, "", client)).rejects.toThrow(/already added/);
    const other = await registrationOptions(user, RP);
    await expect(
      finishRegistration(user, other.token, new SoftKey().create(other.options.challenge, "https://evil.example"), RP, "", client),
    ).rejects.toThrow(/couldn't be checked/);
  });

  it("follows the account rules: suspended accounts and removed passkeys can't sign in; deleting the account deletes them", async () => {
    const admin = await createUser({ email: "admin@x.io", password: PW }, client);
    const { user, key, passkey } = await enroll("u@x.io");
    await adminUpdateUser(user.id, { status: "suspended" }, admin.id, client);
    await expect(login(key)).rejects.toThrow(/suspended/);
    await adminUpdateUser(user.id, { status: "active" }, admin.id, client);
    expect((await deletePasskey(user.id, passkey.id, client)).removed).toBe(true);
    await expect(login(key)).rejects.toThrow(/didn't work/);
    const second = await enroll("v@x.io");
    await adminDeleteUser(second.user.id, admin.id, client);
    expect(await listPasskeys(second.user.id)).toEqual([]);
  });

  it("opens the admin console with a passkey, where a password alone is refused", async () => {
    const { user, key } = await enroll("admin@x.io");
    expect(user.role).toBe("admin");
    process.env.NEURALGTR_SURFACE = "admin";
    await expect(signIn("admin@x.io", PW, client)).rejects.toThrow(/with your passkey/);
    const s = await login(key);
    expect((await userForSession(s.token))?.method).toBe("passkey");
    // A password-only session (where the console allows one) is not a strong session.
    process.env.NEURALGTR_ADMIN_MFA = "optional";
    const p = await signIn("admin@x.io", PW, client);
    if (p.kind !== "session") throw new Error("expected a session");
    expect(strongSession((await userForSession(p.token))!)).toBe(false);
  });

  it("binds passkeys to the configured RP ID and origins", async () => {
    const r = new Request("http://internal:3000/api/auth/passkey", {
      headers: { host: "internal:3000", "x-forwarded-host": "chat.example.com", "x-forwarded-proto": "https" },
    });
    expect(relyingParty(r)).toEqual({ rpID: "chat.example.com", origins: ["https://chat.example.com"] });
    process.env.NEURALGTR_PASSKEY_RP_ID = "example.com";
    process.env.NEURALGTR_PASSKEY_ORIGINS = "https://example.com, https://admin.example.com/";
    expect(relyingParty(r)).toEqual({ rpID: "example.com", origins: ["https://example.com", "https://admin.example.com"] });
    // A passkey made for another RP ID doesn't sign in here.
    const { key } = await enroll();
    await expect(login(key, {}, { rpID: "other.localhost", origins: RP.origins })).rejects.toThrow(/didn't work/);
  });
});
