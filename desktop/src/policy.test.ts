import { describe, expect, it } from "vitest";

import { APP_ORIGIN, askServer, isAppUrl, opensExternally, parseEnvFile, permissionAllowed, rewriteLocation, serverEnv, squirrelEvent } from "./policy";

const origin = APP_ORIGIN;

describe("window rules", () => {
  it("keeps only the app's own pages in the window", () => {
    expect(isAppUrl(`${origin}/`, origin)).toBe(true);
    expect(isAppUrl(`${origin}/share/abc`, origin)).toBe(true);
    expect(isAppUrl("http://127.0.0.1:9999/", origin)).toBe(false);
    expect(isAppUrl("other://app/", origin)).toBe(false);
    expect(isAppUrl("neuralgtr://evil/", origin)).toBe(false);
    expect(rewriteLocation("http://127.0.0.1:5000/login?x=1", "http://127.0.0.1:5000")).toBe("neuralgtr://app/login?x=1");
    expect(rewriteLocation("https://example.com/", "http://127.0.0.1:5000")).toBe("https://example.com/");
    expect(isAppUrl("https://example.com/", origin)).toBe(false);
    expect(isAppUrl("not a url", origin)).toBe(false);
  });

  it("opens only web and mail links in the browser", () => {
    expect(opensExternally("https://example.com")).toBe(true);
    expect(opensExternally("mailto:a@example.com")).toBe(true);
    expect(opensExternally("file:///etc/passwd")).toBe(false);
    expect(opensExternally("javascript:alert(1)")).toBe(false);
    expect(opensExternally("smb://server/share")).toBe(false);
  });

  it("grants the mic and location to the app only", () => {
    expect(permissionAllowed("media", `${origin}/`, origin, ["audio"])).toBe(true);
    expect(permissionAllowed("media", `${origin}/`, origin, ["audio", "video"])).toBe(false);
    expect(permissionAllowed("geolocation", `${origin}/`, origin)).toBe(true);
    expect(permissionAllowed("geolocation", "https://example.com/", origin)).toBe(false);
    expect(permissionAllowed("hid", `${origin}/`, origin)).toBe(false);
  });
});

describe("server environment", () => {
  it("passes only NeuralGTR settings and basics, then the desktop settings", () => {
    const env = serverEnv({
      port: 51234,
      token: "t".repeat(43),
      dataDir: "/data",
      inherited: {
        NEURALGTR_API_URLS: "http://x",
        AWS_SECRET_ACCESS_KEY: "s",
        PATH: "/bin",
        NEURALGTR_SURFACE: "all",
        NEURALGTR_MANAGED_POLICY: '{"looser":true}',
        NEURALGTR_ACCOUNT_RELAY: "http://evil.example",
      },
      managedPolicy: "",
      relay: { url: "http://127.0.0.1:40000", secret: "r".repeat(43) },
    });
    // Nor send the account's provider requests anywhere but the main process's relay.
    expect(env.NEURALGTR_ACCOUNT_RELAY).toBe("http://127.0.0.1:40000");
    expect(env.NEURALGTR_ACCOUNT_RELAY_SECRET).toBe("r".repeat(43));
    // An env file or the shell can't put a policy of its own in place of the admin's (none here).
    expect(env.NEURALGTR_MANAGED_POLICY).toBe("");
    expect(env.NEURALGTR_API_URLS).toBe("http://x");
    expect(env.AWS_SECRET_ACCESS_KEY).toBeUndefined();
    expect(env.PATH).toBe("/bin");
    expect(env.NEURALGTR_SURFACE).toBe("desktop");
    expect(env.HOSTNAME).toBe("127.0.0.1");
    expect(env.PORT).toBe("51234");
    expect(env.NEURALGTR_DB).toBe("/data/pglite");
  });

  it("has what Windows needs to open a port, whatever the case of its names, and nothing else", () => {
    const inherited = { Path: "C:\\Windows", SYSTEMROOT: "C:\\Windows", Temp: "C:\\t", AWS_SECRET_ACCESS_KEY: "s" };
    const start = { port: 1, token: "t", dataDir: "C:\\d", inherited, managedPolicy: "", relay: { url: "http://127.0.0.1:1", secret: "r" } };
    const env = serverEnv({ ...start, platform: "win32" });
    expect(env).toMatchObject({ PATH: "C:\\Windows", SystemRoot: "C:\\Windows", TEMP: "C:\\t" });
    expect(env.AWS_SECRET_ACCESS_KEY).toBeUndefined();
    expect(serverEnv({ ...start, platform: "linux" }).SystemRoot).toBeUndefined();
  });

  // The hosted models come from the service through the relay (docs/product/desktop.md#hosted-models): a copy of
  // the GPUs' addresses in an env file went stale (old model names) while the web showed the new ones.
  const relay = { url: "http://127.0.0.1:40000", secret: "r".repeat(43) };
  it.each([
    ["no model servers: the hosted models through the relay", {}, { NEURALGTR_API_URLS: "http://127.0.0.1:40000/hosted", NEURALGTR_API_KEY: "r".repeat(43), NEURALGTR_HOSTED_SERVICE: "1" }],
    [
      "a GPU key alone doesn't reach the relay",
      { NEURALGTR_API_KEY: "gpu-key", NEURALGTR_HOSTED_SERVICE: "0" },
      { NEURALGTR_API_URLS: "http://127.0.0.1:40000/hosted", NEURALGTR_API_KEY: "r".repeat(43), NEURALGTR_HOSTED_SERVICE: "1" },
    ],
    [
      "the user's own model servers win",
      { NEURALGTR_API_URLS: "http://10.0.0.5:8090", NEURALGTR_API_KEY: "own", NEURALGTR_HOSTED_SERVICE: "1" },
      { NEURALGTR_API_URLS: "http://10.0.0.5:8090", NEURALGTR_API_KEY: "own", NEURALGTR_HOSTED_SERVICE: "" },
    ],
    ["one server, the old way", { NEURALGTR_API_URL: "http://10.0.0.5:8000" }, { NEURALGTR_API_URLS: undefined, NEURALGTR_API_KEY: undefined, NEURALGTR_HOSTED_SERVICE: "" }],
  ])("model servers: %s", (_name, inherited, want) => {
    const env = serverEnv({ port: 1, token: "t", dataDir: "/d", inherited, managedPolicy: "", relay });
    expect({ NEURALGTR_API_URLS: env.NEURALGTR_API_URLS, NEURALGTR_API_KEY: env.NEURALGTR_API_KEY, NEURALGTR_HOSTED_SERVICE: env.NEURALGTR_HOSTED_SERVICE }).toEqual(want);
  });
});

describe("env files", () => {
  it("reads only NeuralGTR settings", () => {
    const env = parseEnvFile('# comment\nNEURALGTR_API_URLS="https://a#gtr"\nexport NEURALGTR_API_KEY=k\nAWS_KEY=x\n\nbad line');
    expect(env).toEqual({ NEURALGTR_API_URLS: "https://a#gtr", NEURALGTR_API_KEY: "k" });
  });
});

describe("Windows installer events", () => {
  const exe = "C:\\Users\\me\\AppData\\Local\\NeuralGTR\\app-0.1.0\\NeuralGTR.exe";
  const update = "C:\\Users\\me\\AppData\\Local\\NeuralGTR\\Update.exe";
  it.each([
    { platform: "win32", argv: ["NeuralGTR.exe", "--squirrel-install", "0.1.0"], want: { update, args: ["--createShortcut=NeuralGTR.exe"] } },
    { platform: "win32", argv: ["NeuralGTR.exe", "--squirrel-updated", "0.1.1"], want: { update, args: ["--createShortcut=NeuralGTR.exe"] } },
    { platform: "win32", argv: ["NeuralGTR.exe", "--squirrel-uninstall", "0.1.0"], want: { update, args: ["--removeShortcut=NeuralGTR.exe"] } },
    { platform: "win32", argv: ["NeuralGTR.exe", "--squirrel-obsolete", "0.1.0"], want: "quit" },
    { platform: "win32", argv: ["NeuralGTR.exe", "--squirrel-firstrun"], want: null },
    { platform: "win32", argv: ["NeuralGTR.exe"], want: null },
    { platform: "darwin", argv: ["NeuralGTR", "--squirrel-install"], want: null },
  ])("$platform $argv.1", ({ platform, argv, want }) => {
    expect(squirrelEvent(platform, argv, exe)).toEqual(want);
  });
});

describe("a request to the bundled server that gets no answer", () => {
  const SCRIPT = "/_next/static/chunks/a.js";
  /** Answers with each of these in turn, and says how often it was asked. */
  const server = (...answers: (Response | Error)[]) => {
    const asked = { times: 0 };
    const ask = async () => {
      const next = answers[asked.times++];
      if (next instanceof Response) return next;
      throw next ?? new Error("asked too often");
    };
    return { ask, asked };
  };
  const brokenOff = () =>
    new Response(new ReadableStream({ start: (c) => (c.enqueue(new TextEncoder().encode("half")), c.error(new Error("broke off"))) }));

  it("is asked again when it only reads, and the log hears why", async () => {
    const said: string[] = [];
    const { ask, asked } = server(new Error("net::ERR_NETWORK_CHANGED"), new Response("ok", { headers: { "content-type": "text/javascript" } }));
    const res = await askServer("GET", SCRIPT, ask, (why) => said.push(why));
    expect([await res.text(), res.headers.get("content-type"), asked.times]).toEqual(["ok", "text/javascript", 2]);
    expect(said).toEqual([`GET ${SCRIPT}: net::ERR_NETWORK_CHANGED, asked again`]);
  });

  it("gets a file of the page whole even when the first answer broke off, and leaves other answers streaming", async () => {
    const file = server(brokenOff(), new Response("whole"));
    expect(await (await askServer("GET", SCRIPT, file.ask, () => {})).text()).toBe("whole");
    const reply = server(brokenOff());
    await expect((await askServer("GET", "/api/x", reply.ask, () => {})).text()).rejects.toThrow("broke off");
    expect(reply.asked.times).toBe(1);
  });

  it("fails after three times, and what changes something is sent once only", async () => {
    const gone = () => [1, 2, 3, 4].map(() => new Error("refused"));
    const reads = server(...gone());
    await expect(askServer("GET", "/app", reads.ask, () => {})).rejects.toThrow("refused");
    const sends = server(...gone());
    await expect(askServer("POST", "/api/chat", sends.ask, () => {})).rejects.toThrow("refused");
    expect([reads.asked.times, sends.asked.times]).toEqual([3, 1]);
  });

  it("passes on an answer that says no as it is", async () => {
    const { ask, asked } = server(new Response("gone", { status: 404 }));
    expect([(await askServer("GET", SCRIPT, ask, () => {})).status, asked.times]).toEqual([404, 1]);
  });
});
