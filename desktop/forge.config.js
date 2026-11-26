// Packaging, signing and notarization (docs/product/desktop.md#distribution).
// Signing runs only when APPLE_SIGN_IDENTITY is set ("Developer ID Application: ..."); notarization only when
// APPLE_API_KEY (path to the .p8 key), APPLE_API_KEY_ID and APPLE_API_ISSUER are set too. Without them the
// build is unsigned, for local testing only. On Windows the installer is signed only when WINDOWS_CERTIFICATE_FILE
// (a .pfx) and WINDOWS_CERTIFICATE_PASSWORD are set.
//
// Builds per platform and processor (docs/product/desktop.md#builds): `npm run make:mac` (one universal app for Apple
// silicon and Intel), `make:win` (x64 and arm64), `make:linux` (x64 and arm64). Each runs on its own system. The Flatpak,
// Snap and AUR packages are made from `make:linux`'s packaged app by their own tools (packaging/, `make:flatpak`,
// `make:snap`).
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";

import { FuseV1Options, FuseVersion } from "@electron/fuses";
import { FusesPlugin } from "@electron-forge/plugin-fuses";

const identity = process.env.APPLE_SIGN_IDENTITY;
const notarize =
  identity && process.env.APPLE_API_KEY && process.env.APPLE_API_KEY_ID && process.env.APPLE_API_ISSUER
    ? { appleApiKey: process.env.APPLE_API_KEY, appleApiKeyId: process.env.APPLE_API_KEY_ID, appleApiIssuer: process.env.APPLE_API_ISSUER }
    : undefined;

const winCert = process.env.WINDOWS_CERTIFICATE_FILE;

// The Linux packages' desktop entry and metadata, shared by .deb, .rpm and AppImage.
const linux = {
  name: "neuralgtr",
  // The packaged executable (executableName below).
  bin: "NeuralGTR",
  productName: "NeuralGTR",
  genericName: "AI workspace",
  description: "A private AI workspace: chats, documents and a coding agent, with your own models or ours.",
  icon: "assets/icon.png",
  categories: ["Utility", "Development"],
};

export default {
  packagerConfig: {
    name: "NeuralGTR",
    executableName: "NeuralGTR",
    appBundleId: "com.neuralgtr.desktop",
    // Made from the brand icon by scripts/make-icon.py.
    icon: "assets/icon",
    appCategoryType: "public.app-category.productivity",
    asar: true,
    // The web server runs from outside the asar archive (a utility process needs real files).
    // icon.png: the tray icon while Code turns run with no window (src/main.ts); icon-512.png: the menu icon of the
    // AUR package (packaging/aur).
    extraResource: ["build/web", "build/agent-host", "assets/icon.png", "assets/icon-512.png"],
    ignore: [/^\/(src|scripts|build|out|assets|native|packaging)\//, /^\/(tsconfig\.json|eslint\.config\.js|vitest\.config\.ts|forge\.config\.js)$/, /\.map$/],
    extendInfo: {
      NSMicrophoneUsageDescription: "NeuralGTR uses the microphone when you talk to it (voice input and voice mode).",
      NSLocationUsageDescription: "NeuralGTR uses your location only when you turn it on in Settings, for local answers.",
    },
    // Without a Developer ID the app is signed ad hoc ("-"): Apple silicon runs only signed code, and the universal app
    // has to be signed once, after its two halves are joined (signing each half, as the fuses would, breaks the join).
    osxSign: identity
      ? { identity, optionsForFile: () => ({ hardenedRuntime: true, entitlements: "entitlements.mac.plist" }) }
      : { identity: "-", identityValidation: false },
    osxNotarize: notarize,
  },
  makers: [
    { name: "@electron-forge/maker-zip", platforms: ["darwin", "win32", "linux"] },
    {
      // Windows installer (Squirrel.Windows: installs per user, no admin prompt, the same updater format as Electron's).
      name: "@electron-forge/maker-squirrel",
      platforms: ["win32"],
      config: {
        name: "NeuralGTR",
        setupIcon: "assets/icon.ico",
        ...(winCert ? { certificateFile: winCert, certificatePassword: process.env.WINDOWS_CERTIFICATE_PASSWORD } : {}),
      },
    },
    // bubblewrap is recommended, not required: it is the command sandbox (docs/product/desktop.md#the-sandbox-on-linux).
    { name: "@electron-forge/maker-deb", platforms: ["linux"], config: { options: { ...linux, maintainer: "Cemal Shabinas", recommends: ["bubblewrap"] } } },
    {
      name: "@electron-forge/maker-rpm",
      platforms: ["linux"],
      config: { options: { ...linux, license: "Proprietary", specTemplate: path.resolve("packaging", "rpm", "spec.ejs") } },
    },
    { name: "@reforged/maker-appimage", platforms: ["linux"], config: { options: linux } },
  ],
  hooks: {
    // Each Windows package gets the command sandbox built for its processor (scripts/build-sandbox.mjs), in
    // resources/bin (docs/product/desktop.md#the-sandbox-on-windows). A Windows package without it is not made.
    packageAfterCopy: async (_config, buildPath, _electronVersion, platform, arch) => {
      if (platform !== "win32") return;
      const helper = path.resolve("build", "bin", arch, "ngtr-sandbox.exe");
      if (!existsSync(helper)) throw new Error(`No command sandbox for Windows ${arch}: run node scripts/build-sandbox.mjs ${arch} first.`);
      const bin = path.join(buildPath, "..", "bin");
      mkdirSync(bin, { recursive: true });
      copyFileSync(helper, path.join(bin, "ngtr-sandbox.exe"));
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
