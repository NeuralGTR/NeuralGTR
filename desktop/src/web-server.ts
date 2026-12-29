/**
 * The bundled web app (the Next.js standalone server from web/): started in a child process on a random loopback port
 * with this launch's secret, and the app's requests to it. Every request from the app's window goes through `answer`,
 * which adds the secret (`NEURALGTR_SURFACE=desktop` refuses anything without it), or sends an account request to the
 * service the user is signed in to (src/account.ts). Used by the Electron app (src/main.ts) and the native app's host
 * (src/app-host/main.ts).
 */

import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { app, net, utilityProcess, type UtilityProcess } from "electron";

import { DESKTOP_HEADER, DESKTOP_LANGUAGE_HEADER } from "@/lib/surface";

import { accountForward, relayForward, startRelay } from "./account.js";
import { appLocale, chosenLanguage } from "./app-locale.js";
import { translator } from "./i18n.js";
import { managedPolicy } from "./managed-policy.js";
import { networkChildEnv } from "./network-electron.js";
import { WEB_ENV_SKIPPED, askServer, parseEnvFile, rewriteLocation, serverEnv } from "./policy.js";

const t = translator("desktop.app", appLocale);

// Bundled, so this is dist/ (scripts/build-main.mjs).
const here = path.dirname(fileURLToPath(import.meta.url));

export interface WebServer {
  /** Its loopback address and secret, for the agent host. Never for a page. */
  origin: string;
  token: string;
  /** A request of the app's own window. */
  answer(req: Request): Promise<Response>;
  stop(): void;
}

/** The managed policy for the bundled server (docs/product/code.md#managed-policy): read at its start. */
const currentPolicyJson = () => {
  const p = managedPolicy();
  return p ? JSON.stringify(p) : "";
};

/** A free loopback port, picked by the OS. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const addr = s.address();
      s.close(() => (addr && typeof addr === "object" ? resolve(addr.port) : reject(new Error("no port"))));
    });
  });
}

/** Where the built web server is: inside the app bundle when packaged, desktop/build/web while developing. */
function serverScript(): string {
  const dir = app.isPackaged ? path.join(process.resourcesPath, "web") : path.join(here, "..", "build", "web");
  return path.join(dir, "server.js");
}

/**
 * Waits until the bundled server answers. It asks the smallest route there is (`/api/version`, the build id) and asks
 * again every 25 ms: the launch waits on this, and a refused loopback connection costs next to nothing.
 */
async function waitForServer(origin: string, token: string, running: () => boolean, timeoutMs = 30_000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (!running()) throw new Error(t("serverStopped"));
    try {
      const res = await fetch(`${origin}/api/version`, { headers: { [DESKTOP_HEADER]: token } });
      if (res.status < 500) return;
    } catch {
      // not listening yet
    }
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(t("serverSlow"));
}

/**
 * Settings for the local server: `<userData>/neuralgtr.env`, and while developing web/.env.local too, without its
 * model servers (WEB_ENV_SKIPPED: hosted models come through the dev server). Values from the shell win.
 */
export function envFileSettings(): Record<string, string> {
  const read = (f: string): Record<string, string> => {
    try {
      return parseEnvFile(readFileSync(f, "utf8"));
    } catch {
      return {}; // no such file
    }
  };
  const web = app.isPackaged ? {} : read(path.join(here, "..", "..", "web", ".env.local"));
  for (const k of WEB_ENV_SKIPPED) delete web[k];
  return { ...web, ...read(path.join(app.getPath("userData"), "neuralgtr.env")) };
}

/** Starts it and waits until it answers. `onExit` hears when it ended without `stop`. */
export async function startWebServer(onExit: (code: number) => void): Promise<WebServer> {
  const token = randomBytes(32).toString("base64url");
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  // The bundled server's way to the account's providers (src/account.ts), listening before the server starts.
  const relay = await startRelay();
  const script = serverScript();
  if (!existsSync(script)) throw new Error(`The web app isn't built (${script}). Run \`npm run web\` in desktop/.`);
  const dataDir = path.join(app.getPath("userData"), "data");
  mkdirSync(dataDir, { recursive: true });
  let child: UtilityProcess | null = utilityProcess.fork(script, [], {
    cwd: path.dirname(script),
    env: serverEnv({ port, token, dataDir, inherited: { ...envFileSettings(), ...process.env, ...networkChildEnv() }, managedPolicy: currentPolicyJson(), relay }),
    serviceName: "NeuralGTR web server",
    stdio: "pipe",
  });
  child.stdout?.on("data", (d: Buffer) => process.stdout.write(`[web] ${d}`));
  child.stderr?.on("data", (d: Buffer) => process.stderr.write(`[web] ${d}`));
  let stopping = false;
  child.on("exit", (code) => {
    child = null;
    if (!stopping) onExit(code);
  });
  await waitForServer(origin, token, () => child !== null);
  return {
    origin,
    token,
    answer: (req) => answer(req, origin, token),
    stop: () => {
      stopping = true;
      child?.kill();
    },
  };
}

async function answer(req: Request, serverOrigin: string, token: string): Promise<Response> {
  const url = new URL(req.url);
  // Signed in to a NeuralGTR service: account requests go there instead (src/account.ts); the phone relay is the
  // service's, signed in or not (Local Anywhere on another computer, docs/product/local-anywhere.md#on-the-other-device).
  const forwarded = (await relayForward(req, url)) ?? (await accountForward(req, url));
  if (forwarded) return forwarded;
  const headers = new Headers(req.headers);
  // Browser-managed headers make net.fetch apply CORS (fonts failed); the window is the only client
  // here, and the secret header below is the check that matters.
  for (const h of [...headers.keys()]) if (h === "origin" || h === "referer" || h.startsWith("sec-fetch-")) headers.delete(h);
  headers.set("x-forwarded-host", "app");
  // The page's language, which its custom scheme can't keep as a cookie (app-locale.ts).
  headers.set(DESKTOP_LANGUAGE_HEADER, chosenLanguage() ?? "auto");
  headers.set(DESKTOP_HEADER, token);
  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  const ask = () =>
    net.fetch(`${serverOrigin}${url.pathname}${url.search}`, {
      method: req.method,
      headers,
      body: hasBody ? req.body : undefined,
      redirect: "manual",
      // Streams the request body (uploads) instead of buffering it.
      ...(hasBody ? { duplex: "half" } : {}),
    } as RequestInit);
  let res: Response;
  try {
    res = await askServer(req.method, url.pathname, ask, (why) => console.warn(`[app] The local server gave no answer to ${why}`));
  } catch {
    // The page cancelled the request, or the server is restarting.
    return new Response("Bad gateway", { status: 502 });
  }
  const location = res.headers.get("location");
  if (!location) return res;
  const out = new Headers(res.headers);
  out.set("location", rewriteLocation(location, serverOrigin));
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: out });
}
