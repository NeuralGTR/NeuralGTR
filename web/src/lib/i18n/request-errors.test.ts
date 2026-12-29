import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { translator } from "./core";
import { followRequests, languageOf } from "./request-errors";

// Made before the languages load, as the routes' are.
const errorText = translator("errors");
const chat = translator("chat");

describe("the language of the server's errors", () => {
  let server: Server;
  let origin: string;
  beforeAll(async () => {
    await followRequests();
    server = createServer(async (_req, res) => {
      // Others arrive meanwhile.
      await new Promise((r) => setTimeout(r, 5));
      res.end(JSON.stringify([errorText("providers.noSuch"), chat("media.stopped")]));
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => void server.close());

  const ask = async (headers: Record<string, string>) => (await (await fetch(origin, { headers })).json()) as string[];

  it("is each request's own, also when they are answered at the same time", async () => {
    const [de, ja, en] = await Promise.all([ask({ "accept-language": "de-DE,en;q=0.5" }), ask({ "accept-language": "ja" }), ask({ "accept-language": "en" })]);
    expect(de[0]).toBe(translator("errors", "de")("providers.noSuch"));
    expect(ja[0]).toBe(translator("errors", "ja")("providers.noSuch"));
    expect(en[0]).toBe("No such provider.");
    expect(new Set([de[0], ja[0], en[0]]).size).toBe(3);
  });

  it("changes nothing else the server writes, nor what it does by itself", async () => {
    expect((await ask({ "accept-language": "de" }))[1]).toBe(chat("media.stopped"));
    expect(errorText("providers.noSuch")).toBe("No such provider.");
  });

  it("is the saved choice before the browser's, and in the desktop app the app's setting", () => {
    const headers = { cookie: "a=b; neuralgtr-locale=fr", "accept-language": "ja", "x-neuralgtr-language": "es" };
    expect(languageOf(headers)).toBe("fr");
    vi.stubEnv("NEURALGTR_SURFACE", "desktop");
    expect(languageOf(headers)).toBe("es");
    expect(languageOf({ ...headers, "x-neuralgtr-language": "auto" })).toBe("ja");
    vi.unstubAllEnvs();
  });
});
