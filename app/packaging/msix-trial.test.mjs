// What the trial of an MSIX package says when a step fails: node --test app/packaging/msix-trial.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";

import { manifest, must, ownModules } from "./msix-trial.mjs";

test("a program that fails is quoted with the end of what it said, also in its ordinary output, where makeappx gives its reasons", () => {
  const says = "for (let i = 0; i < 100; i++) console.log('line ' + i); console.log('error: the manifest is not valid'); console.error('and more'); process.exit(1)";
  assert.throws(() => must(process.execPath, ["-e", says]), (e) => {
    assert.match(e.message, /ended with 1\./);
    assert.match(e.message, /line 99\nerror: the manifest is not valid\nand more$/);
    assert.doesNotMatch(e.message, /line 1\n/);
    return true;
  });
  assert.throws(() => must("/no/such/program", []), /ENOENT/);
  assert.equal(must(process.execPath, ["-e", "console.log('fine')"]), "fine");
});

test("an application whose alias is for a console says that it may run more than once, without which makeappx refuses the manifest", () => {
  for (const arch of ["x64", "arm64"]) {
    const apps = manifest(arch).match(/<Application [^]*?<\/Application>/g);
    const said = apps.map((a) => [a.includes('<uap5:AppExecutionAlias desktop4:Subsystem="console">'), /^<Application [^>]* desktop4:SupportsMultipleInstances="true">/.test(a)]);
    assert.deepEqual(said, [[false, false], [true, true]]);
  }
});

test("Windows PowerShell isn't told of any modules, also not by an empty value, whatever started the trial", () => {
  const env = { ...process.env, PSModulePath: "C:\\Program Files\\PowerShell\\7\\Modules", PSMODULEPATH: "" };
  const names = must(process.execPath, ["-p", "Object.keys(process.env).join()"], ownModules(env)).split(",");
  assert.deepEqual(names.filter((n) => /^psmodulepath$/i.test(n)), []);
  assert.ok(names.some((n) => /^path$/i.test(n)));
});
