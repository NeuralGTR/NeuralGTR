// winget's entry for a release with the native app (docs/product/desktop-core.md#homebrew-and-winget):
//   node app/packaging/winget.mjs <folder with SHA256SUMS.txt> <version> <YYYY-MM-DD> <folder for the entry>
// Written here and not with `wingetcreate update`, which wants a version of the same kind there already.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const [release, version, date, to] = process.argv.slice(2);
if (!to || !/^\d+\.\d+\.\d+$/.test(version) || !/^\d{4}-\d\d-\d\d$/.test(date)) throw new Error("Say winget.mjs <folder with SHA256SUMS.txt> <version like 1.2.3> <YYYY-MM-DD> <folder for the entry>.");

const FORMAT = "1.10.0";
const REPOSITORY = "https://github.com/NeuralGTR/NeuralGTR";
const list = readFileSync(path.join(release, "SHA256SUMS.txt"), "utf8").split("\n");
/** The installer knows an installed copy by this (windows.iss). */
const appId = /^AppId=\{(\{[0-9A-F-]{36}\})$/m.exec(readFileSync(path.join(import.meta.dirname, "windows.iss"), "utf8"))[1];
const installer = (name, cpu) => {
  const file = `NeuralGTR-${version}-windows-${cpu}.exe`;
  const sum = list.map((l) => /^([0-9a-f]{64}) [ *](.+)$/.exec(l.trim())).find((m) => m?.[2] === file)?.[1];
  if (!sum) throw new Error(`${file} isn't in SHA256SUMS.txt.`);
  return `- Architecture: ${name}
  InstallerUrl: ${REPOSITORY}/releases/download/v${version}/${file}
  InstallerSha256: ${sum.toUpperCase()}`;
};
const entry = (kind, body) => `# yaml-language-server: $schema=https://aka.ms/winget-manifest.${kind}.${FORMAT}.schema.json

PackageIdentifier: NeuralGTR.NeuralGTR
PackageVersion: ${version}
${body}
ManifestType: ${kind}
ManifestVersion: ${FORMAT}
`;

const files = {
  "NeuralGTR.NeuralGTR.yaml": entry("version", "DefaultLocale: en-US"),
  // The app updates itself, and the earlier app stays beside it: only somebody who names it gets it by an upgrade.
  "NeuralGTR.NeuralGTR.installer.yaml": entry(
    "installer",
    `MinimumOSVersion: 10.0.17763.0
InstallerType: inno
Scope: user
UpgradeBehavior: install
RequireExplicitUpgrade: true
Protocols:
- neuralgtr
ProductCode: '${appId}_is1'
ReleaseDate: ${date}
Installers:
${installer("x64", "x86_64")}
${installer("arm64", "aarch64")}`,
  ),
  "NeuralGTR.NeuralGTR.locale.en-US.yaml": entry(
    "defaultLocale",
    `PackageLocale: en-US
Publisher: NeuralGTR
PublisherUrl: ${REPOSITORY}
PublisherSupportUrl: ${REPOSITORY}/issues
PrivacyUrl: https://neuralgtr.com/privacy-policy
PackageName: NeuralGTR
PackageUrl: https://neuralgtr.com/
License: AGPL-3.0-only
LicenseUrl: ${REPOSITORY}/blob/v${version}/LICENSE
ShortDescription: A free, private AI workspace for local models and any other model
ReleaseNotesUrl: ${REPOSITORY}/releases/tag/v${version}`,
  ),
};
mkdirSync(to, { recursive: true });
for (const [name, text] of Object.entries(files)) writeFileSync(path.join(to, name), text);
console.log(`winget: NeuralGTR ${version} in ${to}`);
