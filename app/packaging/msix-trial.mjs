// What of the app works in an MSIX package, as the Microsoft Store takes it: node app/packaging/msix-trial.mjs <the installed app's folder>.
// It makes a package from the files of our own installer, with a made-up name and publisher, installs it, and has programs of it try what
// Microsoft's pages don't answer. Each try also runs from the plain installed folder, so that a "no" is the package's doing. It makes no package
// to give away. On GitHub's machines only: it trusts a certificate that it makes, sets up the sandbox's account and leaves files behind
// (.github/workflows/native-msix.yml).
import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const me = fileURLToPath(import.meta.url);
const { APPDATA, LOCALAPPDATA, SystemRoot } = process.env;
const NAME = "NeuralGTR.Trial";
const PUBLISHER = "CN=NeuralGTR trial";
const ALIAS = { app: "ngtr-msix-app.exe", node: "ngtr-msix-node.exe" };

export function manifest(arch) {
  // Windows takes an alias for a console only from an application that says it may run more than once. Both are there since version 1803.
  const app = (id, exe, alias, console) => `
    <Application Id="${id}" Executable="${exe}" EntryPoint="Windows.FullTrustApplication"${console ? ' desktop4:SupportsMultipleInstances="true"' : ""}>
      <uap:VisualElements DisplayName="NeuralGTR trial" Description="Only for a trial" BackgroundColor="transparent" Square150x150Logo="logo.png" Square44x44Logo="logo.png" />
      <Extensions>
        <uap5:Extension Category="windows.appExecutionAlias" Executable="${exe}" EntryPoint="Windows.FullTrustApplication">
          <uap5:AppExecutionAlias${console ? ' desktop4:Subsystem="console"' : ""}><uap5:ExecutionAlias Alias="${alias}" /></uap5:AppExecutionAlias>
        </uap5:Extension>
      </Extensions>
    </Application>`;
  return `<?xml version="1.0" encoding="utf-8"?>
<Package xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10"
  xmlns:uap="http://schemas.microsoft.com/appx/manifest/uap/windows10"
  xmlns:uap5="http://schemas.microsoft.com/appx/manifest/uap/windows10/5"
  xmlns:desktop4="http://schemas.microsoft.com/appx/manifest/desktop/windows10/4"
  xmlns:rescap="http://schemas.microsoft.com/appx/manifest/foundation/windows10/restrictedcapabilities"
  IgnorableNamespaces="uap uap5 desktop4 rescap">
  <Identity Name="${NAME}" Publisher="${PUBLISHER}" Version="1.0.0.0" ProcessorArchitecture="${arch}" />
  <Properties><DisplayName>NeuralGTR trial</DisplayName><PublisherDisplayName>Nobody</PublisherDisplayName><Logo>logo.png</Logo></Properties>
  <Dependencies><TargetDeviceFamily Name="Windows.Desktop" MinVersion="10.0.19041.0" MaxVersionTested="10.0.26100.0" /></Dependencies>
  <Resources><Resource Language="en-us" /></Resources>
  <Applications>${app("App", "neuralgtr-desktop.exe", ALIAS.app, false)}${app("Probe", "ngtr-msix-node.exe", ALIAS.node, true)}
  </Applications>
  <Capabilities><rescap:Capability Name="runFullTrust" /></Capabilities>
</Package>
`;
}

/** The environment for Windows PowerShell. PowerShell 7, which may have started this, names its own modules there. Without the name it takes its
 *  own; an empty value leaves it without any, and then without the certificates' drive. */
export const ownModules = (env) => Object.fromEntries(Object.entries(env).filter(([name]) => name.toLowerCase() !== "psmodulepath"));

const powershell = (script) =>
  must(path.join(SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"), ["-NoProfile", "-NonInteractive", "-Command", `$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'; ${script}`], ownModules(process.env));
const cmd = path.join(SystemRoot ?? "", "System32", "cmd.exe");
/** What a program said and how it ended, on one line. */
function tried(program, args, options = {}) {
  const r = spawnSync(program, args, { encoding: "utf8", timeout: 60_000, windowsHide: true, ...options });
  const said = `${r.stdout ?? ""} ${r.stderr ?? ""} ${r.error?.message ?? ""}`.replace(/\s+/g, " ").trim();
  return { ok: r.status === 0, said: `${r.status ?? r.signal ?? "not started"}${said && `: ${said.slice(0, 300)}`}` };
}
const attempt = (f) => {
  try {
    return f();
  } catch (e) {
    return `error: ${String(e.message).replace(/\s+/g, " ").slice(0, 300)}`;
  }
};

// Which package a program belongs to, asked from a program that this one started.
const IDENTITY = `Add-Type -Namespace N -Name P -MemberDefinition '[DllImport("kernel32.dll", CharSet = CharSet.Unicode)] public static extern int GetCurrentPackageFullName(ref int n, System.Text.StringBuilder s);';
$n = 500; $s = New-Object System.Text.StringBuilder 500; if ([N.P]::GetCurrentPackageFullName([ref]$n, $s) -eq 0) { $s.ToString() } else { 'none' }`;

/** What a program of the package tries. `bin` has the helpers, `at` is a folder in the user's home, `mark` names this run's files. */
async function inside(bin, at, mark) {
  const said = {};
  said["A program it starts belongs to the package"] = attempt(() => powershell(IDENTITY));

  // Who sees which file is read from outside, by `files`.
  for (const base of [APPDATA, LOCALAPPDATA, at]) {
    const dir = path.join(base, mark);
    attempt(() => mkdirSync(dir, { recursive: true }));
    attempt(() => writeFileSync(path.join(dir, "own.txt"), "own"));
    // A database that was there before, and the log beside it that wasn't.
    attempt(() => appendFileSync(path.join(dir, "db"), "+package"));
    attempt(() => writeFileSync(path.join(dir, "db-wal"), "package"));
    tried(cmd, ["/d", "/c", `echo child> "${path.join(dir, "child.txt")}"`], { windowsVerbatimArguments: true });
    said[`A program it starts reads its file in ${base === at ? "the home folder" : path.basename(base)}`] = tried(cmd, ["/d", "/c", "type", path.join(dir, "own.txt")]).said;
  }
  tried("reg", ["add", `HKCU\\Software\\${mark}`, "/v", "child", "/d", "yes", "/f"]);
  tried("cmdkey", [`/generic:${mark}`, "/user:trial", "/pass:made-up"]);

  const sandbox = path.join(bin, "ngtr-sandbox.exe");
  const [project, other] = [path.join(at, `${mark}-project`), path.join(at, `${mark}-other`)];
  for (const d of [project, other]) mkdirSync(d, { recursive: true });
  writeFileSync(path.join(other, "secret.txt"), "secret");
  for (const [name, more] of [["The sandbox", []], ["The sandbox without network", ["--no-network"]]]) {
    const run = (...command) => tried(sandbox, [...more, "--write", project, "--", ...command]);
    const file = path.join(project, `made${more.length}.txt`);
    const ran = run(cmd, "/d", "/c", `echo made>made${more.length}.txt`);
    // From its own folder, as the app starts it for a project.
    const there = tried(sandbox, [...more, "--write", project, "--", cmd, "/d", "/c", `echo made>made${more.length}.txt`], { cwd: project });
    said[`${name} runs a command`] = `${ran.said} / in the project ${there.said}, file ${existsSync(file) ? "there" : "missing"}`;
    run(cmd, "/d", "/c", `echo out>${path.join(other, "escaped.txt")}`);
    said[`${name} keeps it from writing elsewhere`] = !there.ok ? "not tried" : existsSync(path.join(other, "escaped.txt")) ? "NO" : "yes";
    said[`${name} keeps it from reading elsewhere`] = !there.ok ? "not tried" : run(cmd, "/d", "/c", "type", path.join(other, "secret.txt")).said.includes("secret") ? "NO" : "yes";
    said[`${name} runs the package's own Node`] = run(path.join(bin, "node.exe"), "-e", "console.log(6*7)").said;
    said[`${name}: the network`] = run(path.join(SystemRoot, "System32", "curl.exe"), "-sS", "-m", "10", "-o", "NUL", "https://github.com").said;
  }

  const service = path.join(at, `${mark}-terminal`);
  spawn(path.join(bin, "ngtr-terminal.exe"), ["serve", "--dir", service], { detached: true, stdio: "ignore", windowsHide: true }).on("error", () => {}).unref();
  for (let i = 0; i < 40 && !existsSync(path.join(service, "service.json")); i++) await new Promise((r) => setTimeout(r, 250));
  said["Its terminal service answers it"] = await terminal(service);

  said["Screen control writes into another app"] = attempt(() => {
    const ask = (...lines) =>
      spawnSync(path.join(bin, "ngtr-input.exe"), [], { encoding: "utf8", timeout: 30_000, input: lines.map((l) => `${JSON.stringify(l)}\n`).join("") })
        .stdout.trim().split(/\r?\n/).map((l) => JSON.parse(l));
    const [hello, list] = ask({ op: "hello" }, { op: "windows" });
    const to = list.windows?.find((w) => /notepad/i.test(JSON.stringify(w)));
    if (!to) return `no Notepad among its windows: ${JSON.stringify([hello, list]).slice(0, 300)}`;
    const target = { pid: to.pid, window: to.window };
    return JSON.stringify(ask({ op: "show", ...target }, { op: "app_type", ...target, text: "trial" })).slice(0, 300);
  });
  return said;
}

/** Whether a terminal service takes a hello from here. */
async function terminal(dir) {
  const file = path.join(dir, "service.json");
  if (!existsSync(file)) return "it didn't start";
  const { endpoint, token } = JSON.parse(readFileSync(file, "utf8"));
  return new Promise((done) => {
    const c = net.connect(endpoint, () => c.write(`${JSON.stringify({ hello: token })}\n`));
    const end = (what) => (c.destroy(), done(what));
    c.once("data", (d) => end(String(d).includes('"ready"') ? "yes" : `no: ${String(d).trim().slice(0, 100)}`));
    c.once("error", (e) => end(`no: ${e.code}`));
    setTimeout(() => end("connected, no answer"), 5000).unref();
  });
}

/** Where the files of `inside` are, seen from outside. */
function files(at, mark, family) {
  const said = {};
  const cache = path.join(LOCALAPPDATA, "Packages", family, "LocalCache");
  const text = (f) => (existsSync(f) ? readFileSync(f, "utf8").trim() : "no");
  for (const [name, real, own] of [["Roaming", APPDATA, "Roaming"], ["Local", LOCALAPPDATA, "Local"], ["the home folder", at, null]]) {
    for (const f of ["own.txt", "child.txt", "db", "db-wal"]) {
      const inPackage = own ? text(path.join(cache, own, mark, f)) : "-";
      said[`${name}: ${f}`] = `real: ${text(path.join(real, mark, f))}, the package's: ${inPackage}`;
    }
  }
  said["The registry's value is seen outside"] = tried("reg", ["query", `HKCU\\Software\\${mark}`]).ok ? "yes" : "no";
  said["The keychain's entry is seen outside"] = tried("cmdkey", [`/list:${mark}`]).said.includes("made-up") || tried("cmdkey", ["/list"]).said.includes(mark) ? "yes" : "no";
  return said;
}

function sdk(name) {
  const kits = path.join(process.env["ProgramFiles(x86)"], "Windows Kits", "10", "bin");
  const found = readdirSync(kits).sort().reverse().map((v) => path.join(kits, v, "x64", name)).find((f) => existsSync(f));
  if (!found) throw new Error(`No ${name}: the Windows SDK is needed.`);
  return found;
}

/** What a program that has to work said. makeappx says why it didn't, and at which file, at the end of its ordinary output. */
export function must(program, args, env = process.env) {
  const r = spawnSync(program, args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, windowsHide: true, env });
  if (r.status === 0) return r.stdout.trim();
  const last = `${r.stdout ?? ""}\n${r.stderr ?? ""}`.split(/\r?\n/).filter((l) => l.trim()).slice(-40);
  throw new Error([`${path.basename(program)} ended with ${r.status ?? r.signal ?? r.error?.message}. Its last lines:`, ...last].join("\n"));
}

/** Makes the package, signs it with a certificate of this machine's own, installs it and gives its family's name. */
function install(app, work) {
  const from = path.join(work, "package");
  cpSync(app, from, { recursive: true, filter: (f) => !/^unins\d+\./i.test(path.basename(f)) });
  const version = readdirSync(app).find((d) => existsSync(path.join(app, d, "bin", "node.exe")));
  copyFileSync(path.join(app, version, "bin", "node.exe"), path.join(from, ALIAS.node));
  copyFileSync(path.join(path.dirname(me), "..", "..", "desktop", "assets", "icon.png"), path.join(from, "logo.png"));
  writeFileSync(path.join(from, "AppxManifest.xml"), manifest(process.arch));
  const file = path.join(work, "trial.msix");
  must(sdk("makeappx.exe"), ["pack", "/o", "/v", "/d", from, "/p", file]);
  const thumb = powershell(
    `$c = New-SelfSignedCertificate -Type Custom -Subject '${PUBLISHER}' -KeyUsage DigitalSignature -CertStoreLocation Cert:\\CurrentUser\\My -NotAfter (Get-Date).AddDays(1) -TextExtension '2.5.29.37={text}1.3.6.1.5.5.7.3.3', '2.5.29.19={text}'; ` +
      `Export-Certificate -Cert $c -FilePath '${path.join(work, "trial.cer")}' | Out-Null; Import-Certificate -FilePath '${path.join(work, "trial.cer")}' -CertStoreLocation Cert:\\LocalMachine\\TrustedPeople | Out-Null; $c.Thumbprint`,
  );
  must(sdk("signtool.exe"), ["sign", "/fd", "sha256", "/sha1", thumb, file]);
  powershell(`Add-AppxPackage -Path '${file}'`);
  return { family: powershell(`(Get-AppxPackage -Name '${NAME}').PackageFamilyName`), at: powershell(`(Get-AppxPackage -Name '${NAME}').InstallLocation`), version };
}

async function main(app) {
  if (process.platform !== "win32" || process.env.GITHUB_ACTIONS !== "true") throw new Error("Only on GitHub's Windows machines: it trusts a certificate and makes an account.");
  const home = os.homedir();
  const work = path.join(process.env.RUNNER_TEMP, "msix");
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });
  const { family, at, version } = install(app, work);
  const alias = (name) => path.join(LOCALAPPDATA, "Microsoft", "WindowsApps", name);
  const notepad = spawn("notepad.exe", [], { stdio: "ignore" });
  notepad.on("error", () => {});
  // By the installed app's helper, as an administrator: the package itself could never ask for that.
  const setUp = tried(path.join(app, version, "bin", "ngtr-sandbox.exe"), ["--setup"]).said;

  const all = [];
  for (const [where, node, bin] of [
    ["installed", path.join(app, version, "bin", "node.exe"), path.join(app, version, "bin")],
    ["package", alias(ALIAS.node), path.join(at, version, "bin")],
  ]) {
    const mark = `ngtr-trial-${where}`;
    for (const base of [APPDATA, LOCALAPPDATA, home]) {
      mkdirSync(path.join(base, mark), { recursive: true });
      writeFileSync(path.join(base, mark, "db"), "before");
    }
    const answers = path.join(home, `${mark}.json`);
    const ran = tried(node, [me, "--inside", bin, home, mark, answers], { timeout: 600_000 });
    const said = existsSync(answers) ? JSON.parse(readFileSync(answers, "utf8")) : { "The tries ran": ran.said };
    Object.assign(said, files(home, mark, family));
    said["Its terminal service answers a program outside"] = await terminal(path.join(home, `${mark}-terminal`));

    // The app itself, with its host. A folder in AppData that isn't there yet, as on a first start.
    const program = where === "package" ? alias(ALIAS.app) : path.join(app, "neuralgtr-desktop.exe");
    const data = path.join(APPDATA, `${mark}-app`);
    const check = spawnSync(program, ["--check", "--data", data], { encoding: "utf8", timeout: 180_000 });
    said["The app's own check"] = `${check.status ?? check.signal ?? check.error?.message}: ${(check.stdout ?? "").split(/\r?\n/).filter((l) => l && !l.includes(": after ")).join("; ").slice(0, 400)}`;
    const names = (dir) => (existsSync(dir) ? readdirSync(dir).join(" ") : "nothing");
    said["The app's and its host's files"] = `real: ${names(data)}, the package's: ${names(path.join(LOCALAPPDATA, "Packages", family, "LocalCache", "Roaming", `${mark}-app`))}`;
    all.push(said);
  }
  notepad.kill();
  // Its terminal service still runs, and a package in use may stay. What the tries found is told either way.
  const removed = attempt(() => powershell(`Get-Process | Where-Object { $_.Path -like '${at}\\*' } | Stop-Process -Force; Get-AppxPackage -Name '${NAME}' | Remove-AppxPackage; if (Get-AppxPackage -Name '${NAME}') { throw 'it is still there' }; 'yes'`));
  const left = [APPDATA, LOCALAPPDATA, home].map((b) => `${path.basename(b)}: ${existsSync(path.join(b, "ngtr-trial-package", "own.txt")) ? "there" : "gone"}`).join(", ");

  const cell = (s) => String(s ?? "").replaceAll("|", "\\|");
  const table = [
    `On ${os.version()} (${os.release()}, ${process.arch}). The sandbox's account was set up: ${cell(setUp)}. The package was removed: ${cell(removed)}. After that, the file it wrote is, in ${left}.`,
    "",
    "| | Our installer | The package |",
    "| --- | --- | --- |",
    ...[...new Set(all.flatMap(Object.keys))].map((k) => `| ${k} | ${cell(all[0][k])} | ${cell(all[1][k])} |`),
    "",
  ].join("\n");
  console.log(table);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, table);
}

if (process.argv[2] === "--inside") {
  const [bin, at, mark, answers] = process.argv.slice(3);
  writeFileSync(answers, JSON.stringify(await inside(bin, at, mark)));
  process.exit(0);
} else if (process.argv[1] && path.resolve(process.argv[1]) === me) {
  if (!process.argv[2]) throw new Error("Say the folder of the installed app.");
  await main(path.resolve(process.argv[2]));
}
