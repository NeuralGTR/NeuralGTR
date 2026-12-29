// Packaging, signing and notarization (docs/product/desktop.md#distribution).
// Signing runs only when APPLE_SIGN_IDENTITY is set ("Developer ID Application: ..."); notarization only when, as well,
// APPLE_API_KEY (path to the .p8 key), APPLE_API_KEY_ID and APPLE_API_ISSUER are set (an App Store Connect API key), or
// APPLE_KEYCHAIN_PROFILE names a login saved with `xcrun notarytool store-credentials` (an Apple ID with an
// app-specific password, kept in the keychain). Without them the build is unsigned, for local testing only. On Windows
// the app and its installer are signed with Azure Artifact Signing when AZURE_ARTIFACT_SIGNING_DLIB (Microsoft's signtool
// plugin), AZURE_ARTIFACT_SIGNING_METADATA (the account and profile, as JSON) and WINDOWS_SIGNTOOL_PATH (the Windows SDK's
// signtool.exe) are set, the Azure sign-in coming from AZURE_CLIENT_ID, AZURE_CLIENT_SECRET and AZURE_TENANT_ID; or with
// a certificate file when WINDOWS_CERTIFICATE_FILE (a .pfx) and WINDOWS_CERTIFICATE_PASSWORD are set
// (docs/product/desktop.md#signing-on-windows).
//
// Builds per platform and processor (docs/product/desktop.md#builds): `npm run make:mac` (Apple silicon and Intel, one
// app each), `make:win` (x64 and arm64), `make:linux` (x64 and arm64). Each runs on its own system. The Flatpak,
// Snap and AUR packages are made from `make:linux`'s packaged app by their own tools (packaging/, `make:flatpak`,
// `make:snap`).
import { execFileSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { FuseV1Options, FuseVersion } from "@electron/fuses";
import { FusesPlugin } from "@electron-forge/plugin-fuses";

const identity = process.env.APPLE_SIGN_IDENTITY;
const notarize =
  identity && process.env.APPLE_API_KEY && process.env.APPLE_API_KEY_ID && process.env.APPLE_API_ISSUER
    ? { appleApiKey: process.env.APPLE_API_KEY, appleApiKeyId: process.env.APPLE_API_KEY_ID, appleApiIssuer: process.env.APPLE_API_ISSUER }
    : identity && process.env.APPLE_KEYCHAIN_PROFILE
      ? { keychainProfile: process.env.APPLE_KEYCHAIN_PROFILE }
      : undefined;

const winCert = process.env.WINDOWS_CERTIFICATE_FILE;
// Signing options for @electron/windows-sign, used for the app's own .exe files and for the installer.
const windowsSign =
  process.env.AZURE_ARTIFACT_SIGNING_DLIB && process.env.AZURE_ARTIFACT_SIGNING_METADATA && process.env.WINDOWS_SIGNTOOL_PATH
    ? {
        signToolPath: process.env.WINDOWS_SIGNTOOL_PATH,
        signWithParams: ["/dlib", process.env.AZURE_ARTIFACT_SIGNING_DLIB, "/dmdf", process.env.AZURE_ARTIFACT_SIGNING_METADATA],
        timestampServer: "http://timestamp.acs.microsoft.com",
        hashes: ["sha256"],
      }
    : winCert
      ? { certificateFile: winCert, certificatePassword: process.env.WINDOWS_CERTIFICATE_PASSWORD }
      : undefined;
// Squirrel.Windows makes a delta package (only what changed) against the release the update feed offers now, which it
// downloads from there; the installed app then fetches the delta instead of the whole app (docs/product/desktop.md#updates).
// Only release builds ask for it (NEURALGTR_SQUIRREL_DELTA=1, set on a version tag): any other build still carries the
// live release's version, and Squirrel would look for a base package older than the one it downloads, and fail.
const updateFeed = process.env.NEURALGTR_UPDATE_FEED?.replace(/\/+$/, "");
const deltaFeed = process.env.NEURALGTR_SQUIRREL_DELTA === "1" && updateFeed?.startsWith("https://") ? updateFeed : undefined;

// The Linux packages' desktop entry and metadata, shared by .deb, .rpm and AppImage.
const linux = {
  name: "neuralgtr",
  // The packaged executable (executableName below).
  bin: "NeuralGTR",
  productName: "NeuralGTR",
  genericName: "AI workspace",
  description: "A free AI workspace for local models: chats, documents and a coding agent, or bring any model.",
  icon: "assets/icon.png",
  categories: ["Utility", "Development"],
};

export default {
  packagerConfig: {
    name: "NeuralGTR",
    executableName: "NeuralGTR",
    appBundleId: "com.neuralgtr.desktop",
    // Made from the brand icon by scripts/make_icon.py.
    icon: "assets/icon",
    appCategoryType: "public.app-category.productivity",
    asar: true,
    // The web server runs from outside the asar archive (a utility process needs real files).
    // icon.png: the tray icon while Code turns run with no window (src/main.ts); icon-512.png: the menu icon of the
    // AUR package (packaging/aur).
    extraResource: ["build/web", "build/agent-host", "build/cli", "assets/icon.png", "assets/icon-512.png", "assets/trayTemplate.png", "assets/trayTemplate@2x.png"],
    ignore: [/^\/(src|scripts|build|out|assets|native|packaging)\//, /^\/dist\/app-host/ /* the native app's, docs/product/desktop-core.md#the-app-host */, /^\/(tsconfig\.json|eslint\.config\.js|vitest\.config\.ts|forge\.config\.js)$/, /\.map$/],
    extendInfo: {
      NSMicrophoneUsageDescription: "NeuralGTR uses the microphone when you talk to it (voice input and voice mode).",
      NSLocationUsageDescription: "NeuralGTR uses your location only when you turn it on in Settings, for local answers.",
    },
    // Without a Developer ID the app is signed ad hoc ("-"): Apple silicon runs only signed code. Ad hoc goes without the hardened runtime (on by default in the signer): its library validation treats each ad hoc
    // signature as a different team, so the app would refuse to load its own Electron Framework and crash at launch.
    osxSign: identity
      ? { identity, optionsForFile: () => ({ hardenedRuntime: true, entitlements: "entitlements.mac.plist" }) }
      : { identity: "-", identityValidation: false, optionsForFile: () => ({ hardenedRuntime: false }) },
    osxNotarize: notarize,
    ...(windowsSign ? { windowsSign } : {}),
  },
  makers: [
    { name: "@electron-forge/maker-zip", platforms: ["darwin", "win32", "linux"] },
    {
      // Windows installer (Squirrel.Windows: installs per user, no admin prompt, the same updater format as Electron's).
      name: "@electron-forge/maker-squirrel",
      platforms: ["win32"],
      config: (arch) => ({
        name: "NeuralGTR",
        setupIcon: "assets/icon.ico",
        ...(windowsSign ? { windowsSign } : {}),
        ...(deltaFeed ? { remoteReleases: `${deltaFeed}/win32-${arch}` } : {}),
      }),
    },
    // bubblewrap is recommended, not required: it is the command sandbox (docs/product/code.md#the-sandbox-on-linux).
    // Both add NeuralGTR's package repository when installed (packaging/linux/, docs/product/desktop.md#linux-repositories).
    {
      name: "@electron-forge/maker-deb",
      platforms: ["linux"],
      config: {
        options: {
          ...linux,
          maintainer: "Cemal Shabinas",
          // The bundled llama-server needs it, and a slim system doesn't have it.
          depends: ["libgomp1"],
          recommends: ["bubblewrap"],
          scripts: { postinst: "packaging/linux/deb-postinst", postrm: "packaging/linux/deb-postrm" },
        },
      },
    },
    {
      name: "@electron-forge/maker-rpm",
      platforms: ["linux"],
      config: {
        options: {
          ...linux,
          license: "AGPL-3.0-only",
          // As for the .deb. By the library's name: Fedora and openSUSE call the package differently.
          requires: ["libgomp.so.1()(64bit)"],
          specTemplate: path.resolve("packaging", "rpm", "spec.ejs"),
          scripts: { post: "packaging/linux/rpm-post", postun: "packaging/linux/rpm-postun" },
        },
      },
    },
    { name: "@reforged/maker-appimage", platforms: ["linux"], config: { options: linux } },
  ],
  hooks: {
    // Each package gets the terminal service built for its processor (scripts/build-terminal.mjs,
    // docs/product/code.md#terminal) and screen control's input helper (scripts/build-input.mjs,
    // docs/product/code.md#screen-control), and each Windows package the command sandbox (scripts/build-sandbox.mjs,
    // docs/product/code.md#the-sandbox-on-windows), in resources/bin; and llama.cpp's llama-server for local models
    // in resources/llama (scripts/fetch-llama.mjs, docs/product/local-models.md#the-bundled-llama-server).
    // A package without them is not made.
    packageAfterCopy: async (_config, buildPath, _electronVersion, platform, arch) => {
      const llama = path.resolve("build", "llama", arch);
      if (!existsSync(llama)) throw new Error(`No llama-server for ${platform} ${arch}: run node scripts/fetch-llama.mjs ${arch} first.`);
      const llamaOut = path.join(buildPath, "..", "llama");
      rmSync(llamaOut, { recursive: true, force: true });
      cpSync(llama, llamaOut, { recursive: true });
      const bin = path.join(buildPath, "..", "bin");
      mkdirSync(bin, { recursive: true });
      const terminal = platform === "win32" ? "ngtr-terminal.exe" : "ngtr-terminal";
      const service = path.resolve("build", "bin", arch, terminal);
      if (!existsSync(service)) throw new Error(`No terminal service for ${platform} ${arch}: run node scripts/build-terminal.mjs ${arch} first.`);
      copyFileSync(service, path.join(bin, terminal));
      const input = platform === "win32" ? "ngtr-input.exe" : "ngtr-input";
      const helper = path.resolve("build", "bin", arch, input);
      if (!existsSync(helper)) throw new Error(`No input helper for ${platform} ${arch}: run node scripts/build-input.mjs ${arch} first.`);
      copyFileSync(helper, path.join(bin, input));
      // The agent's grep (scripts/fetch-ripgrep.mjs, docs/product/code.md#search).
      const rg = platform === "win32" ? "rg.exe" : "rg";
      const search = path.resolve("build", "bin", arch, rg);
      if (!existsSync(search)) throw new Error(`No ripgrep for ${platform} ${arch}: run node scripts/fetch-ripgrep.mjs ${arch} first.`);
      for (const f of [rg, "rg-LICENSE.txt"]) copyFileSync(path.resolve("build", "bin", arch, f), path.join(bin, f));
      // Linux: the package repository's public key and the site that serves it, for the .deb's and .rpm's install
      // scripts (packaging/linux/). Only when the key is in the repository and the build has an update feed.
      if (platform === "linux") {
        const key = path.resolve("packaging", "linux", "neuralgtr.asc");
        const repo = path.join(buildPath, "..", "linux-repo");
        rmSync(repo, { recursive: true, force: true });
        if (existsSync(key) && updateFeed?.startsWith("https://")) {
          mkdirSync(repo, { recursive: true });
          copyFileSync(key, path.join(repo, "neuralgtr.asc"));
          writeFileSync(path.join(repo, "origin"), new URL(updateFeed).origin + "\n");
        }
      }
      if (platform !== "win32") return;
      const sandbox = path.resolve("build", "bin", arch, "ngtr-sandbox.exe");
      if (!existsSync(sandbox)) throw new Error(`No command sandbox for Windows ${arch}: run node scripts/build-sandbox.mjs ${arch} first.`);
      copyFileSync(sandbox, path.join(bin, "ngtr-sandbox.exe"));
    },
    // The Mac downloads, out/make/NeuralGTR-<arch>.dmg (one per processor): the app beside an Applications folder to drag it to. The zip stays for
    // the update feed (Squirrel.Mac installs from a zip, docs/product/desktop.md#updates). Made with macOS's own hdiutil
    // rather than Forge's DMG maker, whose appdmg needs native modules that don't build on current Node. Signed,
    // notarized and stapled like the app when the settings above are there.
    postMake: async (_config, results) => {
      for (const r of results) {
        if (r.platform !== "darwin") continue;
        const app = path.resolve("out", `NeuralGTR-darwin-${r.arch}`, "NeuralGTR.app");
        if (!existsSync(app)) throw new Error(`No packaged app at ${app} to put in the disk image.`);
        const dmg = path.resolve("out", "make", `NeuralGTR-${r.arch}.dmg`);
        const stage = mkdtempSync(path.join(os.tmpdir(), "neuralgtr-dmg-"));
        try {
          execFileSync("ditto", [app, path.join(stage, "NeuralGTR.app")]);
          symlinkSync("/Applications", path.join(stage, "Applications"));
          execFileSync("hdiutil", ["create", "-quiet", "-volname", "NeuralGTR", "-srcfolder", stage, "-fs", "HFS+", "-format", "ULFO", "-ov", dmg]);
        } finally {
          rmSync(stage, { recursive: true, force: true });
        }
        if (identity) execFileSync("codesign", ["--sign", identity, "--timestamp", dmg], { stdio: "inherit" });
        if (notarize) {
          const login = notarize.keychainProfile
            ? ["--keychain-profile", notarize.keychainProfile]
            : ["--key", notarize.appleApiKey, "--key-id", notarize.appleApiKeyId, "--issuer", notarize.appleApiIssuer];
          execFileSync("xcrun", ["notarytool", "submit", dmg, ...login, "--wait"], { stdio: "inherit" });
          execFileSync("xcrun", ["stapler", "staple", dmg], { stdio: "inherit" });
        }
        r.artifacts.push(dmg);
      }
      return results;
    },
  },
  plugins: [
    new FusesPlugin({
      version: FuseVersion.V1,
      [FuseV1Options.RunAsNode]: false,
      [FuseV1Options.EnableCookieEncryption]: true,
      [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
      [FuseV1Options.EnableNodeCliInspectArguments]: false,
      [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
      [FuseV1Options.OnlyLoadAppFromAsar]: true,
    }),
  ],
};
