// What the Linux packages' scripts add to the system and take away, beside the Electron app's: node --test app/packaging/linux-repo.test.mjs.
// The scripts run as they are, but for a folder put before every path (skipped on Windows).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

const skip = process.platform === "win32";
const root = path.join(import.meta.dirname, "..", "..");
const NATIVE = path.join(root, "app/packaging/linux");
const ELECTRON = path.join(root, "desktop/packaging/linux");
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
  put("usr/lib/neuralgtr-native/linux-repo/key.asc", "the key");
  put("usr/lib/neuralgtr-native/linux-repo/origin", "https://example.com\n");
  // What the Electron app's packages have added.
  const electron = ["etc/apt/sources.list.d/neuralgtr.sources", "usr/share/keyrings/neuralgtr.asc", "etc/yum.repos.d/neuralgtr.repo", "etc/pki/rpm-gpg/RPM-GPG-KEY-neuralgtr"];
  for (const f of electron) put(f, "Electron's");
  const script = (folder, name, ...args) => {
    const words = readFileSync(path.join(folder, name), "utf8").replaceAll(/(?<=[\s"=])\/(?=etc|usr)/g, `${at}/`);
    execFileSync("sh", ["-c", words, name, ...args]);
  };
  return { at, put, electron, script, has: (f) => existsSync(path.join(at, f)), read: (f) => readFileSync(path.join(at, f), "utf8") };
}

const KINDS = {
  deb: { add: ["deb-postinst", "configure"], gone: ["deb-postrm", "purge"], stays: ["deb-postrm", "remove"], file: "etc/apt/sources.list.d/neuralgtr-native.sources", key: "usr/share/keyrings/neuralgtr-native.asc", address: "URIs: https://example.com/linux/native/apt\n" },
  rpm: { add: ["rpm-post", "1"], gone: ["rpm-postun", "0"], stays: ["rpm-postun", "1"], file: "etc/yum.repos.d/neuralgtr-native.repo", key: "etc/pki/rpm-gpg/RPM-GPG-KEY-neuralgtr-native", address: "baseurl=https://example.com/linux/native/rpm\n" },
};

for (const [kind, k] of Object.entries(KINDS)) {
  test(`.${kind}: it adds a repository of its own, which the Electron app's removal leaves alone`, { skip }, () => {
    const s = system();
    s.script(NATIVE, ...k.add);
    assert.ok(s.read(k.file).includes(k.address), s.read(k.file));
    // The key it names is its own too: apt stops altogether when a key is missing, or when two files name two for one address.
    assert.ok(s.read(k.file).includes(`/${k.key}`));
    assert.equal(s.read(k.key), "the key");
    s.script(ELECTRON, ...k.gone);
    assert.ok(s.has(k.file) && s.has(k.key));
  });

  test(`.${kind}: its own removal takes its two files and none of the Electron app's`, { skip }, () => {
    const s = system();
    s.script(NATIVE, ...k.add);
    s.script(NATIVE, ...k.stays);
    assert.ok(s.has(k.file) && s.has(k.key));
    s.script(NATIVE, ...k.gone);
    assert.ok(!s.has(k.file) && !s.has(k.key));
    for (const f of s.electron) assert.equal(s.read(f), "Electron's");
  });

  test(`.${kind}: a file that was changed stays, and an admin or a build without an address adds none`, { skip }, () => {
    const changed = system();
    changed.put(k.file, "Enabled: no");
    changed.script(NATIVE, ...k.add);
    assert.equal(changed.read(k.file), "Enabled: no");
    const refused = system();
    refused.put("etc/default/neuralgtr", "add_repository=false\n");
    refused.script(NATIVE, ...k.add);
    assert.ok(!refused.has(k.file));
    const trial = system();
    rmSync(path.join(trial.at, "usr/lib/neuralgtr-native/linux-repo"), { recursive: true });
    trial.script(NATIVE, ...k.add);
    assert.ok(!trial.has(k.file) && !trial.has(k.key));
  });
}
