/**
 * The MLX engine on Apple silicon (docs/product/local-models.md#the-mlx-engine): MLX's own server, `mlx_lm.server`, in a
 * Python of its own under `<userData>/mlx`. It isn't in the app's package (about 400 MB that most people don't need):
 * it is installed when the user asks for it, every file checked against the SHA-256 pinned in mlx-engine.json (uv's
 * archive and the packages here, Python's by uv), and nothing is built or run from a package's source.
 *
 * Each pinned set gets a folder of its own, named by its contents, so an app update with newer pins installs beside the
 * old one and then removes it.
 */

import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { app } from "./app-host/system.js";

import { NETWORK_ENV } from "@/lib/network/corporate";

import { execFile } from "./start.js";
import pin from "../mlx-engine.json";
import { mlxSupported } from "./local-mlx-rules.js";
import { networkChildEnv } from "./use-network.js";

const root = () => path.join(app.getPath("userData"), "mlx");
const version = createHash("sha256").update(JSON.stringify(pin)).digest("hex").slice(0, 16);
const home = () => path.join(root(), version);
const python = () => path.join(home(), "venv", "bin", "python");
/** Written last, so a folder from an install that was cut short is never used. */
const done = () => path.join(home(), "installed");

export const mlxAvailable = () => mlxSupported(process.platform, process.arch, os.release());

/**
 * Python's environment names its own folder by its full path, in links and in `pyvenv.cfg`. When the data folder got another name
 * (docs/product/desktop-core.md#its-name) those lead nowhere, so they are written anew instead of downloading 400 MB again.
 */
function repair(): void {
  const now = (at: string) => {
    const rest = at.split(`/mlx/${version}/`)[1];
    return rest && existsSync(path.join(home(), rest)) ? path.join(home(), rest) : null;
  };
  // Python's own folder first: the environment may lead through a link in there.
  for (const dir of ["python", "venv/bin"].map((d) => path.join(home(), d))) {
    for (const link of readdirSync(dir).map((f) => path.join(dir, f))) {
      if (!lstatSync(link).isSymbolicLink() || existsSync(link)) continue;
      const to = now(readlinkSync(link));
      if (!to) continue;
      rmSync(link);
      symlinkSync(to, link);
    }
  }
  const file = path.join(home(), "venv", "pyvenv.cfg");
  writeFileSync(file, readFileSync(file, "utf8").replace(/^home = (.*)$/m, (line, at: string) => (now(at) ? `home = ${now(at)}` : line)));
}

/** The engine's Python, or null when it isn't installed. */
export function mlxPython(): string | null {
  if (!mlxAvailable() || !existsSync(done())) return null;
  if (!existsSync(python())) {
    try {
      repair();
    } catch {
      // Then it counts as not installed, and can be installed again.
      return null;
    }
  }
  return existsSync(python()) ? python() : null;
}

/** An older engine is here and this app pins a newer one: installing again is an update. */
export const mlxOutdated = () => !mlxPython() && existsSync(root()) && readdirSync(root()).some((d) => existsSync(path.join(root(), d, "installed")));

const run = (file: string, args: string[], env: Record<string, string>, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) =>
    execFile(file, args, { env, cwd: home(), signal, maxBuffer: 16 * 1024 * 1024 }, (err, _out, stderr) => (err ? reject(signal.aborted ? err : new Error(String(stderr).trim().split("\n").slice(-3).join(" ") || err.message)) : resolve())),
  );

/** Installs the pinned engine. Cancelled or failed, it leaves nothing behind that would be used. */
export async function installMlx(signal: AbortSignal): Promise<void> {
  if (mlxPython()) return;
  await rm(home(), { recursive: true, force: true });
  await mkdir(home(), { recursive: true });
  try {
    const res = await fetch(`https://github.com/astral-sh/uv/releases/download/${pin.uv.version}/${pin.uv.file}`, { signal, redirect: "follow" });
    if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
    const archive = Buffer.from(await res.arrayBuffer());
    if (createHash("sha256").update(archive).digest("hex") !== pin.uv.sha256) throw new Error("uv's download doesn't match its pinned SHA-256");
    await writeFile(path.join(home(), "uv.tar.gz"), archive);
    const network = networkChildEnv() as Record<string, string | undefined>;
    const proxy = network[NETWORK_ENV.proxy];
    const env: Record<string, string> = {
      PATH: "/usr/bin:/bin",
      // Everything uv writes stays in the engine's folder, and the user's own uv or pip settings don't apply.
      HOME: home(),
      UV_NO_CONFIG: "1",
      UV_CACHE_DIR: path.join(home(), "cache"),
      UV_PYTHON_INSTALL_DIR: path.join(home(), "python"),
      UV_PYTHON_PREFERENCE: "only-managed",
      UV_SYSTEM_CERTS: "1",
      ...(proxy && /^https?:/.test(proxy) ? { HTTPS_PROXY: proxy, HTTP_PROXY: proxy } : {}),
    };
    await run("/usr/bin/tar", ["-xzf", "uv.tar.gz", "--strip-components", "1"], env, signal);
    const uv = path.join(home(), "uv");
    await run(uv, ["venv", "--python", pin.python, "venv"], env, signal);
    await writeFile(path.join(home(), "requirements.txt"), `${pin.requirements.join("\n")}\n`);
    await run(uv, ["pip", "install", "--python", python(), "--require-hashes", "--no-deps", "--only-binary", ":all:", "-r", "requirements.txt"], env, signal);
    await Promise.all(["cache", "uv", "uvx", "uv.tar.gz"].map((f) => rm(path.join(home(), f), { recursive: true, force: true })));
    await writeFile(done(), pin.mlxLm);
  } catch (err) {
    await rm(home(), { recursive: true, force: true });
    throw err;
  }
  for (const old of readdirSync(root())) if (old !== version) await rm(path.join(root(), old), { recursive: true, force: true });
}

/** Removes the engine and its files; downloaded MLX models stay. */
export const removeMlx = () => rm(root(), { recursive: true, force: true });
