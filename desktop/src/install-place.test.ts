import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, expect, it, vi } from "vitest";

/**
 * The offer to move to Applications on a Mac (install-place.ts, docs/product/desktop.md#installing-on-a-mac): both desktop apps are
 * NeuralGTR.app there, so this one never takes the new one's place. Only Electron and the two Applications folders are stood in for.
 */
const made = vi.hoisted(() => ({ base: "", asked: 0, moved: 0, handler: undefined as (() => boolean) | undefined }));
vi.mock("node:os", async (real) => ({ ...(await real<typeof os>()), homedir: () => path.join(made.base, "home") }));
vi.mock("node:fs", async (real) => {
  const fs = await real<typeof import("node:fs")>();
  const here = (file: string) => (file.startsWith("/Applications/") ? path.join(made.base, file) : file);
  return { ...fs, readFileSync: (file: string, ...rest: never[]) => fs.readFileSync(here(file), ...rest) };
});
vi.mock("electron", () => ({
  app: {
    isPackaged: true,
    getVersion: () => "0.7.0",
    getPath: () => path.join(made.base, "data", "NeuralGTR"),
    getPreferredSystemLanguages: () => ["en"],
    isInApplicationsFolder: () => false,
    moveToApplicationsFolder: (o: { conflictHandler: () => boolean }) => ((made.handler = o.conflictHandler), made.moved++, o.conflictHandler()),
  },
  dialog: { showMessageBox: async () => (made.asked++, { response: 0 }), showErrorBox: () => undefined },
}));

const { offerMoveToApplications } = await import("./install-place");

const installed = (folder: string, id: string) => {
  const at = path.join(made.base, folder, "NeuralGTR.app/Contents");
  mkdirSync(at, { recursive: true });
  writeFileSync(path.join(at, "Info.plist"), `<key>CFBundleIdentifier</key><string>${id}</string>`);
};
const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
beforeEach(() => {
  Object.assign(made, { base: mkdtempSync(path.join(os.tmpdir(), "ngtr-place-")), asked: 0, moved: 0, handler: undefined });
  mkdirSync(path.join(made.base, "data", "NeuralGTR"), { recursive: true });
  Object.defineProperty(process, "platform", { ...platform, value: "darwin" });
});
afterEach(() => {
  Object.defineProperty(process, "platform", platform);
  rmSync(made.base, { recursive: true, force: true });
});

it("replaces an older copy of itself", async () => {
  installed("Applications", "com.neuralgtr.desktop");
  expect(await offerMoveToApplications()).toBe(true);
  expect([made.asked, made.moved]).toEqual([1, 1]);
});

it.each(["Applications", "home/Applications"])("isn't offered with the new app in %s", async (folder) => {
  installed(folder, "com.neuralgtr.native");
  expect(await offerMoveToApplications()).toBe(false);
  expect([made.asked, made.moved]).toEqual([0, 0]);
});

it("isn't offered once the new app was opened on this computer", async () => {
  mkdirSync(path.join(made.base, "data", "NeuralGTR Native"));
  expect(await offerMoveToApplications()).toBe(false);
  expect(made.asked).toBe(0);
});

it("doesn't replace the new app when that came while the question was open", async () => {
  await offerMoveToApplications();
  installed("Applications", "com.neuralgtr.native");
  expect(made.handler!()).toBe(false);
});
