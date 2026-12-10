import { describe, expect, it } from "vitest";

import { GET } from "@/app/account/route";

import { settingsLink, withoutSettingsLink } from "./settings-link";

/** Contracts of the account's addresses since it moved into Settings (docs/product/accounts.md#in-settings). */

describe("/account", () => {
  it.each([
    ["/account", "profile", null],
    ["/account?section=security", "security", null],
    ["/account?section=security&google=linked", "security", "linked"],
    ["/account?section=data", "data", null],
    ["/account?section=general", "profile", null],
    ["/account?section=//evil.example&google=<script>", "profile", null],
  ])("%s opens Settings on %s", (from, section, google) => {
    const res = GET(new Request(`https://neuralgtr.com${from}`));
    const to = res.headers.get("location")!;
    expect(res.status).toBe(307);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(to.startsWith("/app?")).toBe(true);
    expect(settingsLink(to.slice(to.indexOf("?")))).toEqual({ section, google });
  });
});

describe("the app's address", () => {
  it("asks for nothing without a section it knows", () => {
    for (const s of ["", "?settings=", "?settings=nope", "?section=security"]) expect(settingsLink(s)).toBeNull();
  });

  it("keeps everything else once the link was followed", () => {
    expect(withoutSettingsLink("https://neuralgtr.com/app?settings=usage&google=linked&chat=1#x")).toBe("/app?chat=1#x");
  });
});
