// Packaging, signing and notarization (docs/product/desktop.md#distribution).
// Signing runs only when APPLE_SIGN_IDENTITY is set ("Developer ID Application: ..."); notarization only when
// APPLE_API_KEY (path to the .p8 key), APPLE_API_KEY_ID and APPLE_API_ISSUER are set too. Without them the
// build is unsigned, for local testing only.
import { FuseV1Options, FuseVersion } from "@electron/fuses";
import { FusesPlugin } from "@electron-forge/plugin-fuses";

const identity = process.env.APPLE_SIGN_IDENTITY;
const notarize =
  identity && process.env.APPLE_API_KEY && process.env.APPLE_API_KEY_ID && process.env.APPLE_API_ISSUER
    ? { appleApiKey: process.env.APPLE_API_KEY, appleApiKeyId: process.env.APPLE_API_KEY_ID, appleApiIssuer: process.env.APPLE_API_ISSUER }
    : undefined;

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
    // icon.png: the tray icon while Code turns run with no window (src/main.ts).
    extraResource: ["build/web", "build/agent-host", "assets/icon.png"],
    ignore: [/^\/(src|scripts|build|out|assets)\//, /^\/(tsconfig\.json|eslint\.config\.js|vitest\.config\.ts|forge\.config\.js)$/, /\.map$/],
    extendInfo: {
      NSMicrophoneUsageDescription: "NeuralGTR uses the microphone when you talk to it (voice input and voice mode).",
      NSLocationUsageDescription: "NeuralGTR uses your location only when you turn it on in Settings, for local answers.",
    },
    osxSign: identity
      ? { identity, optionsForFile: () => ({ hardenedRuntime: true, entitlements: "entitlements.mac.plist" }) }
      : undefined,
    osxNotarize: notarize,
  },
  makers: [
    { name: "@electron-forge/maker-zip", platforms: ["darwin", "win32", "linux"] },
  ],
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
