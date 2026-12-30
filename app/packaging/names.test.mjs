// What identifies the app and its data, whatever people see it called (docs/product/desktop-core.md#its-name): `node --test app/packaging/names.test.mjs`.
// Another name for one of these needs a way over for the copies out there, or an update would leave the user's data behind.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { ID, NAME, OWN, PROGRAM, PROGRAM_BEFORE } from "./stage.mjs";

const root = path.join(import.meta.dirname, "..", "..");
const read = (file) => readFileSync(path.join(root, file), "utf8");
/** A constant of the app's own, as it is built. */
const rust = (file, name) => new RegExp(`const ${name}: &(?:str|\\[u8\\]) = b?"(.*)";`).exec(read(file))?.[1];

const PACKAGE = "app/crates/ngtr-package/src/lib.rs";
const LINUX_ID = "com.neuralgtr.NeuralGTR";
const OTHER_ID = "com.neuralgtr.native";

test("the app and its packages have the same names, and the inner ones are these", () => {
  assert.deepEqual({ ID, OWN, PROGRAM, PROGRAM_BEFORE }, { ID: process.platform === "linux" ? LINUX_ID : OTHER_ID, OWN: "NeuralGTR Desktop", PROGRAM: "neuralgtr-desktop", PROGRAM_BEFORE: "neuralgtr-native" });
  assert.deepEqual([rust(PACKAGE, "OWN"), rust(PACKAGE, "NAME"), rust(PACKAGE, "PROGRAM_BEFORE")], [OWN, NAME, PROGRAM_BEFORE]);
  // On macOS the updates of 0.7.0, the keychain and the permissions go by the id.
  assert.match(read(PACKAGE), new RegExp(`const ID: &str = if cfg!\\(target_os = "linux"\\) \\{\\s*"${LINUX_ID}"\\s*\\} else \\{\\s*"${OTHER_ID}"\\s*\\};`));
  assert.equal(rust("app/crates/ngtr-keychain/src/lib.rs", "USER"), "sealing key");
});

test("what 0.7.0 called its data is still known, to go on from there", () => {
  assert.deepEqual([rust(PACKAGE, "BEFORE"), rust(PACKAGE, "ID_BEFORE")], ["NeuralGTR Native", OTHER_ID]);
});

test("an update is for this app under the same words as ever, and 0.7.0 is told in its own", () => {
  const release = "app/crates/ngtr-update/src/release.rs";
  assert.deepEqual([rust(release, "PRODUCT"), rust(release, "FOR")], ["neuralgtr", "neuralgtr-update-v1\\n"]);
  for (const file of ["app/packaging/draft.mjs", "web/src/lib/changelog/native-feed.ts"]) {
    for (const words of ['"NeuralGTR-latest.json"', '"neuralgtr"', '"NeuralGTR-Native-latest.json"', '"neuralgtr-native"']) assert.ok(read(file).includes(words), `${file}: ${words}`);
  }
});

test("the packages are known to each system by the same names", () => {
  const files = "app/packaging/linux";
  assert.match(read(`${files}/PKGBUILD`), /^pkgname=neuralgtr-desktop-bin$/m);
  assert.match(read(`${files}/snapcraft.yaml`), /^name: neuralgtr-desktop$/m);
  assert.match(read(`${files}/${LINUX_ID}.metainfo.xml`), /<id>com\.neuralgtr\.NeuralGTR<\/id>/);
  assert.match(read(`${files}/${LINUX_ID}.yml`), /^app-id: com\.neuralgtr\.NeuralGTR$/m);
  // What the window says it is under X11: its program.
  assert.match(read(`${files}/neuralgtr-desktop.desktop`), /^StartupWMClass=neuralgtr-desktop$/m);
  const setup = read("app/packaging/windows.iss");
  assert.ok(setup.includes("AppId={{6B0B5C57-3C0E-4E63-9C34-0B7F0C0A7D52}"));
  assert.ok(setup.includes(`AppUserModelID: "${OTHER_ID}"`));
  assert.ok(!setup.includes("{#Name}.exe"), "the program's file has its inner name");
});

test("every package gives the system the app's own links", () => {
  assert.equal(rust("app/crates/ngtr-app/src/address.rs", "SCHEME"), "neuralgtr");
  assert.match(read("app/packaging/mac.mjs"), /<key>CFBundleURLSchemes<\/key>\s*<array>\s*<string>neuralgtr<\/string>\s*<\/array>/);
  assert.match(read("app/packaging/linux/neuralgtr-desktop.desktop"), /^Exec=neuralgtr-desktop %u$[^]*^MimeType=x-scheme-handler\/neuralgtr;$/m);
  const setup = read("app/packaging/windows.iss");
  assert.ok(setup.includes('"Software\\Classes\\neuralgtr"; ValueType: string; ValueName: "URL Protocol"'));
  assert.ok(setup.includes('"Software\\Classes\\neuralgtr\\shell\\open\\command"; ValueType: string; ValueData: """{app}\\{#Program}.exe"" ""%1"""'));
});

test("the agent may read neither app's folders", () => {
  const paths = read("desktop/src/code/rules.ts");
  for (const folder of ["Library/Application Support/", ".config/", "AppData/Roaming/"]) for (const app of [OWN, "NeuralGTR Native", "NeuralGTR"]) assert.ok(paths.includes(`"${folder}${app}"`), folder + app);
  const own = [PROGRAM, PROGRAM_BEFORE].flatMap((p) => [`.local/share/${p}`, `AppData/Local/${p}`]);
  for (const p of [...own, `Library/WebKit/${OTHER_ID}`, `.var/app/${LINUX_ID}`, `.var/app/${OTHER_ID}`]) assert.ok(paths.includes(`"${p}"`), p);
});
