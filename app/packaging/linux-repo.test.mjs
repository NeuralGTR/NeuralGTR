// What the Linux packages' scripts add to the system and take away, beside the Electron app's, and the browser engine's profile: node --test app/packaging/linux-repo.test.mjs.
// The scripts run as they are, but for a folder put before every path (skipped on Windows).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { checkRpms, debLists } from "../../desktop/scripts/linux-repo-lists.mjs";

const skip = process.platform === "win32";
const root = path.join(import.meta.dirname, "..", "..");
const NATIVE = path.join(root, "app/packaging/linux");
/** What the Electron app's packages run when they are removed, as its last release (0.7.0) has it on people's computers. */
const ELECTRON = {
  "deb-postrm": 'set -e\nif [ "$1" = purge ]; then\n  rm -f /etc/apt/sources.list.d/neuralgtr.sources /usr/share/keyrings/neuralgtr.asc\nfi\n',
  "rpm-postun": 'if [ "$1" = 0 ]; then\n  rm -f /etc/yum.repos.d/neuralgtr.repo /etc/pki/rpm-gpg/RPM-GPG-KEY-neuralgtr\nfi\n',
};
const made = [];
after(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));

/** A made-up system with both apps' files, and a way to run a package's script in it. */
function system() {
  const at = mkdtempSync(path.join(os.tmpdir(), "linux-repo-"));
  made.push(at);
  const put = (file, words) => {
    mkdirSync(path.dirname(path.join(at, file)), { recursive: true });
    writeFileSync(path.join(at, file), words);
  };
  put("usr/lib/neuralgtr-native/apparmor-browser", "the profile");
  put("usr/lib/neuralgtr-native/linux-repo/key.asc", "the key");
  put("usr/lib/neuralgtr-native/linux-repo/origin", "https://example.com\n");
  // What the Electron app's packages have added.
  const electron = ["etc/apt/sources.list.d/neuralgtr.sources", "usr/share/keyrings/neuralgtr.asc", "etc/yum.repos.d/neuralgtr.repo", "etc/pki/rpm-gpg/RPM-GPG-KEY-neuralgtr"];
  for (const f of electron) put(f, "Electron's");
  const run = (text, name, ...args) => {
    const words = text.replaceAll(/(?<=[\s"=])\/(?=etc|usr|sbin)/g, `${at}/`);
    execFileSync("sh", ["-c", words, name, ...args]);
  };
  const script = (name, ...args) => run(readFileSync(path.join(NATIVE, name), "utf8"), name, ...args);
  return { at, put, electron, run, script, has: (f) => existsSync(path.join(at, f)), read: (f) => readFileSync(path.join(at, f), "utf8") };
}

const KINDS = {
  deb: { add: ["deb-postinst", "configure"], gone: ["deb-postrm", "purge"], stays: ["deb-postrm", "remove"], file: "etc/apt/sources.list.d/neuralgtr-native.sources", key: "usr/share/keyrings/neuralgtr-native.asc", address: "URIs: https://example.com/linux/native/apt\n" },
  rpm: { add: ["rpm-post", "1"], gone: ["rpm-postun", "0"], stays: ["rpm-postun", "1"], file: "etc/yum.repos.d/neuralgtr-native.repo", key: "etc/pki/rpm-gpg/RPM-GPG-KEY-neuralgtr-native", address: "baseurl=https://example.com/linux/native/rpm\n" },
};

for (const [kind, k] of Object.entries(KINDS)) {
  test(`.${kind}: it adds a repository of its own, which the Electron app's removal leaves alone`, { skip }, () => {
    const s = system();
    s.script(...k.add);
    assert.ok(s.read(k.file).includes(k.address), s.read(k.file));
    // The key it names is its own too: apt stops altogether when a key is missing, or when two files name two for one address.
    assert.ok(s.read(k.file).includes(`/${k.key}`));
    assert.equal(s.read(k.key), "the key");
    s.run(ELECTRON[k.gone[0]], ...k.gone);
    assert.ok(!s.has(s.electron.find((f) => f.includes(kind === "deb" ? "apt" : "yum"))));
    assert.ok(s.has(k.file) && s.has(k.key));
  });

  test(`.${kind}: its own removal takes its two files and none of the Electron app's`, { skip }, () => {
    const s = system();
    s.script(...k.add);
    s.script(...k.stays);
    assert.ok(s.has(k.file) && s.has(k.key));
    s.script(...k.gone);
    assert.ok(!s.has(k.file) && !s.has(k.key));
    for (const f of s.electron) assert.equal(s.read(f), "Electron's");
  });

  test(`.${kind}: a file that was changed stays, and an admin or a build without an address adds none`, { skip }, () => {
    const changed = system();
    changed.put(k.file, "Enabled: no");
    changed.script(...k.add);
    assert.equal(changed.read(k.file), "Enabled: no");
    const refused = system();
    refused.put("etc/default/neuralgtr", "add_repository=false\n");
    refused.script(...k.add);
    assert.ok(!refused.has(k.file));
    const trial = system();
    rmSync(path.join(trial.at, "usr/lib/neuralgtr-native/linux-repo"), { recursive: true });
    trial.script(...k.add);
    assert.ok(!trial.has(k.file) && !trial.has(k.key));
  });
}

test("the browser engine's profile is loaded where the system knows such ones, and is gone with the app", { skip }, () => {
  const profile = "etc/apparmor.d/neuralgtr-native-browser";
  const with4 = (parser = "") => {
    const s = system();
    s.put("etc/apparmor.d/abi/4.0", "");
    s.put("sbin/apparmor_parser", `#!/bin/sh\necho "$@" >> "${s.at}/asked"\n${parser}`);
    chmodSync(path.join(s.at, "sbin/apparmor_parser"), 0o755);
    return s;
  };
  const s = with4();
  s.script("deb-postinst", "configure");
  assert.equal(s.read(profile), "the profile");
  // An update calls the old package's script too, after the new one's files are there.
  s.script("deb-postrm", "upgrade");
  assert.ok(s.has(profile));
  s.script("deb-postrm", "remove");
  assert.ok(!s.has(profile));
  assert.deepEqual(s.read("asked").trim().split("\n"), [`-r -T -W ${s.at}/${profile}`, `-R ${s.at}/${profile}`]);
  // Nothing of AppArmor's keeps the package from being installed or removed.
  const refused = with4("exit 1");
  refused.script("deb-postinst", "configure");
  assert.ok(refused.has(profile) && refused.has(KINDS.deb.file));
  refused.script("deb-postrm", "purge");
  assert.ok(!refused.has(profile) && !refused.has(KINDS.deb.file));
  // Without AppArmor 4 there is none.
  const older = system();
  older.script("deb-postinst", "configure");
  assert.ok(!older.has(profile) && older.has(KINDS.deb.file));
});

test("the signed lists have every package, whatever its file is called, and none is left out without a word", () => {
  const deb = (file, arch, name = "neuralgtr-native") => `Package: ${name}\nArchitecture: ${arch}\nVersion: 0.7.0\nFilename: pool/main/n/neuralgtr-native/${file}\nSize: 1\nDescription: The app\n More of it.\n\n`;
  const [x64, arm64] = ["NeuralGTR-0.7.0-linux-x86_64.deb", "NeuralGTR-0.7.0-linux-aarch64.deb"];
  const lists = (all, files = [x64, arm64]) => debLists(all, files, "neuralgtr-native", ["amd64", "arm64"]);
  assert.deepEqual(lists(deb(arm64, "arm64") + deb(x64, "amd64")), { amd64: deb(x64, "amd64"), arm64: deb(arm64, "arm64") });
  // A trial of one processor's has an empty list for the other.
  assert.deepEqual(lists(deb(x64, "amd64"), [x64]), { amd64: deb(x64, "amd64"), arm64: "" });
  assert.throws(() => lists(""), /without NeuralGTR-0\.7\.0-linux-x86_64\.deb, NeuralGTR-0\.7\.0-linux-aarch64\.deb/);
  assert.throws(() => lists(deb(x64, "amd64")), /without NeuralGTR-0\.7\.0-linux-aarch64\.deb/);
  assert.throws(() => lists(deb(x64, "amd64") + deb(arm64, "arm64", "neuralgtr")), /has .*aarch64\.deb \(neuralgtr\)/);
  assert.throws(() => lists(deb(x64, "amd64") + deb(arm64, "riscv64")), /no list for .*riscv64/);

  const rpm = (file) => `<package type="rpm">\n  <name>neuralgtr-native</name>\n  <arch>x86_64</arch>\n  <location href="${file}"/>\n</package>\n`;
  const primary = (...files) => `<metadata packages="${files.length}">\n${files.map(rpm).join("")}</metadata>`;
  checkRpms(primary("a.rpm", "b.rpm"), ["a.rpm", "b.rpm"], "neuralgtr-native");
  assert.throws(() => checkRpms(primary("a.rpm"), ["a.rpm", "b.rpm"], "neuralgtr-native"), /dnf list is without b\.rpm/);
  assert.throws(() => checkRpms(primary("a.rpm"), ["a.rpm"], "neuralgtr"), /has a\.rpm \(neuralgtr-native\)/);
});
