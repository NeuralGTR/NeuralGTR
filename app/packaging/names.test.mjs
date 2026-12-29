// What identifies the native app and its data never changes, whatever people see it called (docs/product/desktop-core.md#its-name):
// `node --test app/packaging/names.test.mjs`. With another data folder or keychain entry, an update would leave the user's data behind.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { ID, NAME, OWN, PROGRAM } from "./stage.mjs";

const root = path.join(import.meta.dirname, "..", "..");
const read = (file) => readFileSync(path.join(root, file), "utf8");
/** A constant of the app's own, as it is built. */
const rust = (file, name) => new RegExp(`const ${name}: &(?:str|\\[u8\\]) = b?"(.*)";`).exec(read(file))?.[1];

test("the app and its packages have the same names, and the inner ones are these", () => {
  assert.deepEqual({ ID, OWN, PROGRAM }, { ID: "com.neuralgtr.native", OWN: "NeuralGTR Native", PROGRAM: "neuralgtr-native" });
  const names = "app/crates/ngtr-package/src/lib.rs";
  assert.deepEqual([rust(names, "ID"), rust(names, "OWN"), rust(names, "NAME")], [ID, OWN, NAME]);
  assert.equal(rust("app/crates/ngtr-keychain/src/lib.rs", "USER"), "sealing key");
  assert.match(read("app/crates/ngtr-native/src/main.rs"), /Keychain::system\(OWN\)/);
});

test("an update is for this app under the same words as ever", () => {
  const release = "app/crates/ngtr-update/src/release.rs";
  assert.equal(rust(release, "PRODUCT"), "neuralgtr-native");
  assert.equal(rust(release, "FOR"), "neuralgtr-native-update-v1\\n");
  assert.ok(read("app/packaging/draft.mjs").includes('"NeuralGTR-Native-latest.json"'));
  assert.ok(read("web/src/lib/changelog/native-feed.ts").includes('"NeuralGTR-Native-latest.json"'));
});

test("the packages are known to each system by the same names", () => {
  const files = "app/packaging/linux";
  assert.match(read(`${files}/PKGBUILD`), /^pkgname=neuralgtr-native-bin$/m);
  assert.match(read(`${files}/snapcraft.yaml`), /^name: neuralgtr-native$/m);
  assert.match(read(`${files}/com.neuralgtr.native.metainfo.xml`), /<id>com\.neuralgtr\.native<\/id>/);
  // What the window says it is under X11: its program.
  assert.match(read(`${files}/neuralgtr-native.desktop`), /^StartupWMClass=neuralgtr-native$/m);
  const setup = read("app/packaging/windows.iss");
  assert.ok(setup.includes("AppId={{6B0B5C57-3C0E-4E63-9C34-0B7F0C0A7D52}"));
  assert.ok(setup.includes('AppUserModelID: "com.neuralgtr.native"'));
  assert.ok(!setup.includes("{#Name}.exe"), "the program's file has its inner name");
});

test("every package gives the system the app's own links", () => {
  assert.equal(rust("app/crates/ngtr-app/src/address.rs", "SCHEME"), "neuralgtr");
  assert.match(read("app/packaging/mac.mjs"), /<key>CFBundleURLSchemes<\/key>\s*<array>\s*<string>neuralgtr<\/string>\s*<\/array>/);
  assert.match(read("app/packaging/linux/neuralgtr-native.desktop"), /^Exec=neuralgtr-native %u$[^]*^MimeType=x-scheme-handler\/neuralgtr;$/m);
  const setup = read("app/packaging/windows.iss");
  assert.ok(setup.includes('"Software\\Classes\\neuralgtr"; ValueType: string; ValueName: "URL Protocol"'));
  assert.ok(setup.includes('"Software\\Classes\\neuralgtr\\shell\\open\\command"; ValueType: string; ValueData: """{app}\\{#Program}.exe"" ""%1"""'));
});

test("the agent may read neither app's folders", () => {
  const paths = read("desktop/src/code/rules.ts");
  for (const folder of ["Library/Application Support/", ".config/", "AppData/Roaming/"]) for (const app of [OWN, "NeuralGTR"]) assert.ok(paths.includes(`"${folder}${app}"`), folder + app);
  for (const own of ["Library/WebKit/com.neuralgtr.native", ".local/share/neuralgtr-native", "AppData/Local/neuralgtr-native", ".var/app/com.neuralgtr.native"]) assert.ok(paths.includes(`"${own}"`), own);
});
