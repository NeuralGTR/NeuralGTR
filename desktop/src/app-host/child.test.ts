/** What the host's processes get in place of Electron's `process.parentPort` (child.ts), in a real process. */

import { fork } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { build } from "esbuild";
import { expect, it } from "vitest";

it("carries messages, those sent before it listens too, and ends with the host", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "ngtr-child-"));
  const child = path.join(dir, "child.cjs");
  await build({ entryPoints: [path.join(import.meta.dirname, "child.ts")], outfile: child, bundle: true, platform: "node", format: "cjs", logLevel: "warning" });
  const script = path.join(dir, "echo.cjs");
  writeFileSync(script, 'setTimeout(() => process.parentPort.on("message", (e) => process.parentPort.postMessage({ got: e.data })), 200); setInterval(() => {}, 1000);');
  const p = fork(script, [], { execArgv: ["--require", child], serialization: "advanced" });
  p.send({ bytes: new Uint8Array([1, 2]), none: undefined } as object);
  const [m] = (await once(p, "message")) as [{ got: object }];
  expect(m.got).toEqual({ bytes: new Uint8Array([1, 2]), none: undefined });
  expect("none" in m.got).toBe(true);
  const ended = once(p, "exit");
  // What the system does when the host is gone, however it went.
  p.disconnect();
  expect((await ended)[0]).toBe(0);
});
