import { describe, expect, it } from "vitest";

import { cleanGuestTerms, countOne, dayOf, guestOffer, guestRefusal, parseGuestOffer } from "./guests";

// docs/product/local-anywhere.md#sharing-with-other-people: the terms an owner sets for a guest, as the computer enforces them.
const noon = new Date(2026, 11, 12, 12).getTime();
const tomorrow = new Date(2026, 11, 13, 9).getTime();

describe("cleanGuestTerms", () => {
  it("needs a name and keeps sane numbers", () => {
    expect(cleanGuestTerms({ label: "  " })).toBeNull();
    expect(cleanGuestTerms({ label: "Sam", perDay: -5 }, noon)).toEqual({
      label: "Sam",
      perDay: 0,
    });
    expect(cleanGuestTerms({ label: "Sam" }, noon)).toEqual({
      label: "Sam",
      perDay: 200,
    });
    expect(cleanGuestTerms({ label: "Sam", perDay: 3.9, until: 0 }, noon)).toEqual({ label: "Sam", perDay: 3 });
  });

  it("caps an end date at a year from now", () => {
    expect(cleanGuestTerms({ label: "Sam", until: noon * 2 }, noon)?.until).toBe(noon + 366 * 86_400_000);
  });
});

describe("guestRefusal", () => {
  const terms = { label: "Sam", perDay: 2 };

  it("allows requests up to the day's limit, then refuses until the next day", () => {
    let used = countOne(undefined, noon);
    expect(guestRefusal(terms, used, noon)).toBeNull();
    used = countOne(used, noon);
    expect(guestRefusal(terms, used, noon)).toMatchObject({ status: 429 });
    expect(guestRefusal(terms, used, tomorrow)).toBeNull();
    expect(countOne(used, tomorrow)).toEqual({ day: dayOf(tomorrow), n: 1 });
  });

  it("has no daily limit at 0", () => {
    expect(guestRefusal({ label: "Sam", perDay: 0 }, { day: dayOf(noon), n: 10_000 }, noon)).toBeNull();
  });

  it("says the invite ended before anything about the limit", () => {
    expect(guestRefusal({ ...terms, until: noon }, { day: dayOf(noon), n: 99 }, noon)).toMatchObject({ status: 403 });
  });
});

it("tells the guest what is left, and reads it back on their side", () => {
  const offer = guestOffer({ label: "Sam", perDay: 5, until: tomorrow }, { day: dayOf(noon), n: 2 }, noon);
  expect(offer).toEqual({ perDay: 5, left: 3, until: tomorrow });
  expect(parseGuestOffer(JSON.parse(JSON.stringify(offer)))).toEqual(offer);
  expect(parseGuestOffer({ perDay: "lots" })).toBeNull();
});
