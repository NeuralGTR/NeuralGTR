import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { POST as confirmRoute } from "@/app/api/auth/confirm-email/route";
import { POST as forgot } from "@/app/api/auth/forgot/route";
import { POST as signup } from "@/app/api/auth/signup/route";
import { resetDatabaseForTests } from "@/lib/server/accounts/db";
import { resetRateLimitsForTests } from "@/lib/server/accounts/http";
import { changeEmail, changePassword, createUser, getUser, resetTokenUser, sendEmailConfirmation } from "@/lib/server/accounts/store";

import { mailEnabled, sendMail } from "./mail";
import { renderMail } from "./templates";

const client = { ip: "127.0.0.1", userAgent: "vitest" };
const PW = "correct horse battery";
const reset = { kind: "password-reset", email: "sam@example.com", link: "https://neuralgtr.com/login?reset=abc", hours: 1 } as const;

/** Resend's API as the server sees it: each request's body, answered with an id (or `status` with an error). */
function resend(status = 200) {
  const sent: Record<string, unknown>[] = [];
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    expect(url).toBe("https://api.resend.com/emails");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer re_test");
    sent.push(JSON.parse(String(init.body)) as Record<string, unknown>);
    return status === 200 ? Response.json({ id: `email-${sent.length}` }) : Response.json({ message: "The domain is not verified." }, { status });
  });
  vi.stubGlobal("fetch", fetch);
  return { sent, fetch };
}

beforeEach(async () => {
  await resetDatabaseForTests();
  resetRateLimitsForTests();
  vi.stubEnv("NEURALGTR_RESEND_API_KEY", "re_test");
  vi.stubEnv("NEURALGTR_MAIL_FROM", "NeuralGTR <noreply@example.com>");
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("sending", () => {
  it("is off unless both the key and a from address are set, and log mode never runs in production", async () => {
    vi.stubEnv("NEURALGTR_MAIL_FROM", "");
    expect(mailEnabled()).toBe(false);
    expect(await sendMail("sam@example.com", reset)).toEqual({ ok: false, reason: "off" });
    vi.stubEnv("NEURALGTR_RESEND_API_KEY", "");
    vi.stubEnv("NEURALGTR_MAIL", "log");
    vi.stubEnv("NODE_ENV", "production");
    expect(mailEnabled()).toBe(false);
  });

  it("sends through Resend with text and HTML, tagged with its kind", async () => {
    const { sent } = resend();
    expect(await sendMail("sam@example.com", reset)).toEqual({ ok: true, id: "email-1" });
    expect(sent[0]).toMatchObject({ from: "NeuralGTR <noreply@example.com>", to: ["sam@example.com"], subject: "Set a new NeuralGTR password", tags: [{ name: "kind", value: "password_reset" }] });
    expect(sent[0].text).toContain("https://neuralgtr.com/login?reset=abc");
    expect(sent[0].html).toContain('href="https://neuralgtr.com/login?reset=abc"');
  });

  it("stops at the daily cap and reports a refused send without throwing", async () => {
    vi.stubEnv("NEURALGTR_MAIL_DAILY_CAP", "1");
    resend(422);
    expect(await sendMail("sam@example.com", reset)).toEqual({ ok: false, reason: "failed" });
    expect(await sendMail("sam@example.com", reset)).toEqual({ ok: false, reason: "cap" });
  });

  it("escapes what an account controls in the HTML", () => {
    const m = renderMail({ kind: "new-device", email: "a@b.co", device: "<script>x</script>", ip: "1.2.3.4", at: 0, accountLink: "https://neuralgtr.com/account" });
    expect(m.html).toContain("&lt;script&gt;");
    expect(m.html).not.toContain("<script>");
    expect(m.text).toContain("1970-01-01 00:00");
  });
});

describe("forgot password", () => {
  const ask = (email: string, ip = "10.0.0.1") =>
    forgot(new Request("http://localhost/api/auth/forgot", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": ip }, body: JSON.stringify({ email }) }));

  it("answers the same for any address, emails a working link only to an account, once per 10 minutes", async () => {
    const { sent, fetch } = resend();
    await createUser({ email: "sam@example.com", password: PW }, client);
    const known = await ask("Sam@Example.com");
    const unknown = await ask("nobody@example.com");
    expect([known.status, await known.json()]).toEqual([200, { ok: true }]);
    expect([unknown.status, await unknown.json()]).toEqual([200, { ok: true }]);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    expect(sent[0].to).toEqual(["sam@example.com"]);
    const token = /reset=([^\s"&]+)/.exec(String(sent[0].text))![1];
    expect((await resetTokenUser(decodeURIComponent(token)))?.email).toBe("sam@example.com");
    expect((await ask("sam@example.com")).status).toBe(200);
    await new Promise((r) => setTimeout(r, 20));
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("limits requests per network, and says so when the server sends no email", async () => {
    resend();
    for (let i = 0; i < 5; i++) expect((await ask(`x${i}@example.com`)).status).toBe(200);
    expect((await ask("x5@example.com")).status).toBe(429);
    vi.stubEnv("NEURALGTR_RESEND_API_KEY", "");
    expect((await ask("sam@example.com", "10.9.9.9")).status).toBe(404);
  });
});

const post = (route: (r: Request) => Promise<Response>, path: string, body: unknown, ip = "10.0.0.1") =>
  route(new Request(`http://localhost${path}`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": ip }, body: JSON.stringify(body) }));

/** The token in an email's link (`?reset=` or `?confirm=`). */
const linkToken = (mail: Record<string, unknown>, param: string) => decodeURIComponent(new RegExp(`${param}=([^\\s"&]+)`).exec(String(mail.text))![1]);

describe("confirming the address", () => {
  it("sends a new account a link that confirms its address, and opening it again only says it's done", async () => {
    const { sent, fetch } = resend();
    const res = await post(signup, "/api/auth/signup", { email: "sam@example.com", name: "Sam", password: PW, acceptTerms: true });
    expect(((await res.json()) as { user: { emailVerified: boolean } }).user.emailVerified).toBe(false);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    expect(sent[0]).toMatchObject({ to: ["sam@example.com"], subject: "Confirm your NeuralGTR email address", tags: [{ name: "kind", value: "confirm_email" }] });
    const token = linkToken(sent[0], "confirm");
    const first = await post(confirmRoute, "/api/auth/confirm-email", { token });
    expect([first.status, await first.json()]).toEqual([200, { email: "sam@example.com" }]);
    expect((await post(confirmRoute, "/api/auth/confirm-email", { token })).status).toBe(200);
    expect((await post(confirmRoute, "/api/auth/confirm-email", { token: "made-up" })).status).toBe(410);
  });

  it("sends at most one link per address every 10 minutes, and none to an address Google already verified", async () => {
    resend();
    const u = await createUser({ email: "sam@example.com", password: PW }, client);
    expect(await sendEmailConfirmation(u)).toBe("sent");
    expect(await sendEmailConfirmation(u)).toBe("recent");
    const g = await createUser({ email: "gia@example.com", emailVerified: true }, client);
    expect(await sendEmailConfirmation(g)).toBe("confirmed");
  });

  it("after an email change, an old link confirms nothing and the new address gets its own", async () => {
    const { sent, fetch } = resend();
    const u = await createUser({ email: "sam@example.com", password: PW }, client);
    await sendEmailConfirmation(u);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    const old = linkToken(sent[0], "confirm");
    await changeEmail(u.id, "sam@new.example.com", PW, client);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    // No alert to the old address: it was never confirmed. Only the new address's link went out.
    expect(sent[1].to).toEqual(["sam@new.example.com"]);
    expect((await post(confirmRoute, "/api/auth/confirm-email", { token: old })).status).toBe(410);
    expect((await getUser(u.id))?.email_verified_at).toBeNull();
    expect((await post(confirmRoute, "/api/auth/confirm-email", { token: linkToken(sent[1], "confirm") })).status).toBe(200);
    expect((await getUser(u.id))?.email_verified_at).not.toBeNull();
  });
});

describe("security alerts", () => {
  it("emails a confirmed address when the password changes, and an unconfirmed one nothing", async () => {
    const { sent, fetch } = resend();
    const u = await createUser({ email: "sam@example.com", password: PW }, client);
    await changePassword(u.id, PW, "another long passphrase here", client);
    await new Promise((r) => setTimeout(r, 20));
    expect(fetch).not.toHaveBeenCalled();

    await sendEmailConfirmation(u);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    await post(confirmRoute, "/api/auth/confirm-email", { token: linkToken(sent[0], "confirm") });
    await changePassword(u.id, "another long passphrase here", "a third long passphrase", client);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    expect(sent[1]).toMatchObject({ to: ["sam@example.com"], subject: "Your NeuralGTR password was changed" });
  });
});
