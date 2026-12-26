import { describe, expect, it } from "vitest";

import { hideInBody, hideInHeaders, hideNamed } from "./browser-secrets.js";
import { hideSecrets } from "./browser-web-rules.js";

describe("secrets of a page", () => {
  it.each([
    // Headers that sign in, and those with such a word that don't.
    [{ Cookie: "sid=0123456789abcdef; theme=dark" }, { Cookie: "(hidden)" }, ["0123456789abcdef"]],
    // Short ones are found elsewhere only under a secret's name; of a name and a password, the password too.
    [{ Cookie: "token=abc123; lang=english" }, { Cookie: "(hidden)" }, ["abc123"]],
    [{ "x-api-key": "abc1234" }, { "x-api-key": "(hidden)" }, ["abc1234"]],
    [{ Authorization: `Basic ${btoa("ada:hunter:22")}` }, { Authorization: "(hidden)" }, [btoa("ada:hunter:22"), "hunter:22"]],
    [{ Location: "/login?next=%2Fcb%3Ftoken%3Dabc%26x%3D1" }, { Location: "/login?next=%2Fcb%3Ftoken%3D(hidden)%26x%3D1" }, []],
    [{ "Sec-WebSocket-Protocol": "bearer, abc123def" }, { "Sec-WebSocket-Protocol": "bearer, (hidden)" }, []],
    [{ "set-cookie": "a=1; Path=/" }, { "set-cookie": "(hidden)" }, []],
    [{ Authorization: "Bearer abcdef0123456789xyz" }, { Authorization: "(hidden)" }, ["abcdef0123456789xyz"]],
    [{ "X-Api-Key": "k", "x-csrf-token": "c", "X-Amz-Security-Token": "t", "x-acme-secret": "s" }, { "X-Api-Key": "(hidden)", "x-csrf-token": "(hidden)", "X-Amz-Security-Token": "(hidden)", "x-acme-secret": "(hidden)" }, []],
    [{ Accept: "*/*", "access-control-allow-credentials": "true", "www-authenticate": 'Basic realm="x"', "X-Author": "Ada" }, { Accept: "*/*", "access-control-allow-credentials": "true", "www-authenticate": 'Basic realm="x"', "X-Author": "Ada" }, []],
    [{ Referer: "http://localhost/back?code=abc&page=2" }, { Referer: "http://localhost/back?code=(hidden)&page=2" }, []],
  ])("are hidden in headers: %j", (headers, seen, kept) => {
    const found: string[] = [];
    expect(hideInHeaders(headers, (s) => found.push(s))).toEqual(seen);
    expect(found).toEqual(kept);
  });

  it.each([
    ['{"user":"ada","password":"hunter22"}', '{"user":"ada","password":"(hidden)"}'],
    ['{"data":[{"accessToken":"abc","n":1}]}', '{"data":[{"accessToken":"(hidden)","n":1}]}'],
    ['{"session":{"user":"ada","id":"x"}}', '{"session":"(hidden)"}'],
    ['{"otp":123456,"pin":"1234"}', '{"otp":"(hidden)","pin":"(hidden)"}'],
    // Only about a secret, or no secret at all: as it came, spaces too.
    ['{ "max_tokens": 100, "author": "Ada", "hasPassword": true, "token": null }', '{ "max_tokens": 100, "author": "Ada", "hasPassword": true, "token": null }'],
    ["user=ada&password=hunter+22%21&next=%2F", "user=ada&password=(hidden)&next=%2F"],
    ["user%5Bpassword%5D=hunter22&a=1", "user%5Bpassword%5D=(hidden)&a=1"],
    // Cut before its end, so it is no JSON any more.
    ['{"user":"ada","password":"hunter2', '{"user":"ada","password":"(hidden)"'],
    ['--x\r\nContent-Disposition: form-data; name="password"\r\n\r\nhunter\r\n22\r\n--x\r\nContent-Disposition: form-data; name="city"\r\n\r\nOslo\r\n--x--', '--x\r\nContent-Disposition: form-data; name="password"\r\n\r\n(hidden)\r\n--x\r\nContent-Disposition: form-data; name="city"\r\n\r\nOslo\r\n--x--'],
    ['<input type="password" value="hunter22"><input name=city value=Oslo>', '<input type="password" value="(hidden)"><input name=city value=Oslo>'],
    ["<input value='abc' name='csrf_token'><meta name=\"csrf-token\" content=\"abc\">", '<input value="(hidden)" name=\'csrf_token\'><meta name="csrf-token" content="(hidden)">'],
    // JSON inside JSON, a query with a password in it, and a field that names the one beside it.
    ['{"body":"{\\"password\\":\\"hunter22\\"}"}', '{"body":"{\\"password\\":\\"(hidden)\\"}"}'],
    ['{"query":"{login(password:\\"hunter22\\"){id}}"}', '{"query":"{login(password:\\"(hidden)\\"){id}}"}'],
    ['[{"name":"password","value":"hunter22"},{"name":"city","value":"Oslo"}]', '[{"name":"password","value":"(hidden)"},{"name":"city","value":"Oslo"}]'],
    // Names that aren't always a secret's: only what looks like one.
    ['{"pass":"x","code":"481516","key":"k3y-abcdefgh"}', '{"pass":"(hidden)","code":"(hidden)","key":"(hidden)"}'],
    ['{"pass":12,"code":"ENOENT","key":"item-1"}', '{"pass":12,"code":"ENOENT","key":"item-1"}'],
    ["<login><user>ada</user><password>hunter22</password></login>", "<login><user>ada</user><password>(hidden)</password></login>"],
    ['<textarea name="secret">hunter22</textarea>', '<textarea name="secret">(hidden)</textarea>'],
    ["postgres://ada:hunter22@localhost/db", "postgres://ada:(hidden)@localhost/db"],
    ["-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\nx", "(hidden)\nx"],
    ["const token = `abc`", "const token = `(hidden)`"],
    ["const apiKey = 'abc'; const name = 'x';", "const apiKey = '(hidden)'; const name = 'x';"],
  ])("are hidden in bodies: %s", (body, seen) => {
    expect(hideInBody(body, 10_000)).toBe(seen);
    // Once more changes nothing.
    expect(hideInBody(seen, 10_000)).toBe(seen);
  });

  it.each([
    ["[log] signed in with eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc-DEF_1", "[log] signed in with (hidden)"],
    ["[log] header Bearer abc123def456", "[log] header Bearer (hidden)"],
    ["[log] sk-proj-0123456789abcdefghij", "[log] (hidden)"],
    ["[log] token: abc123def", "[log] token: (hidden)"],
    ["[log] token abc123def", "[log] token (hidden)"],
    ["[log] token => abc123def.", "[log] token => (hidden)."],
    ['[log] {\\"token\\":\\"abc\\"}', '[log] {\\"token\\":\\"(hidden)\\"}'],
    ["[error] GET http://localhost/magic/abc123def456 500", "[error] GET http://localhost/magic/(hidden) 500"],
    ["[error] at auth (http://localhost:3000/src/auth.ts:12:4)", "[error] at auth (http://localhost:3000/src/auth.ts:12:4)"],
    ["[error] auth http://localhost:3000/login2 failed", "[error] auth http://localhost:3000/login2 failed"],
    ["[error] http://localhost/cb#access_token=abc&x=1", "[error] http://localhost/cb#access_token=(hidden)&x=1"],
    ["[error] Unexpected token: expected a word", "[error] Unexpected token: expected a word"],
    ["[error] Cannot read properties of undefined (reading 'name')", "[error] Cannot read properties of undefined (reading 'name')"],
  ])("are hidden in console lines: %s", (line, seen) => {
    expect(hideNamed(line)).toBe(seen);
    expect(hideNamed(seen)).toBe(seen);
  });

  it("give their values, to be hidden wherever else they come, but none so short that it would hide other words", () => {
    const found: string[] = [];
    hideInBody('{"password":"hunter22","pin":"1234","token":"(hidden)"}', 1000, (s) => found.push(s));
    hideInBody("password=hunter+33", 1000, (s) => found.push(s));
    expect(found).toEqual(["hunter22", "hunter 33"]);
  });

  it.each(["hunter/2 +é", "hunter%2F2%20%2B%C3%A9", "hunter%2F2+%2B%C3%A9", "HUNTER/2 +É", btoa(String.fromCharCode(...new TextEncoder().encode("hunter/2 +é")))])("are hidden where they come again as %s", (form) =>
    expect(hideSecrets(`x ${form}`, ["hunter/2 +é"]).replaceAll("=", "")).toBe("x (hidden)"),
  );

  it("are looked for in long texts without holding up the app", () => {
    const long = ["a".repeat(60_000), '"'.repeat(60_000), "name=".repeat(12_000), "<input ".repeat(8_000), " ".repeat(60_000), "a:".repeat(30_000), "eyJ".repeat(20_000), "http://a:".repeat(7_000), 'a\\"'.repeat(20_000), "<a ".repeat(20_000), "%3Fa%3D".repeat(9_000), "a-".repeat(30_000), "token ".repeat(10_000)];
    const from = performance.now();
    for (const t of long) hideNamed(t);
    expect(performance.now() - from).toBeLessThan(3_000);
  });
});
