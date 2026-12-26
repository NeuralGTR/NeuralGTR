import { describe, expect, it } from "vitest";

import { hideInBody, hideInHeaders, hideNamed } from "./browser-secrets.js";

describe("secrets of a page", () => {
  it.each([
    // Headers that sign in, and those with such a word that don't.
    [{ Cookie: "sid=0123456789abcdef; theme=dark" }, { Cookie: "(hidden)" }, ["0123456789abcdef"]],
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

  it("are looked for in long texts without holding up the app", () => {
    const long = ["a".repeat(60_000), '"'.repeat(60_000), "name=".repeat(12_000), "<input ".repeat(8_000), " ".repeat(60_000), "a:".repeat(30_000), "eyJ".repeat(20_000)];
    const from = performance.now();
    for (const t of long) hideNamed(t);
    expect(performance.now() - from).toBeLessThan(3_000);
  });
});
