// The Windows installer, one per processor: `node app/packaging/windows.mjs x64`. Signed
// with Azure Artifact Signing (AZURE_ARTIFACT_SIGNING_DLIB, AZURE_ARTIFACT_SIGNING_METADATA, WINDOWS_SIGNTOOL_PATH) or a
// certificate file (WINDOWS_CERTIFICATE_FILE, WINDOWS_CERTIFICATE_PASSWORD, WINDOWS_SIGNTOOL_PATH); without either it isn't.
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

import { listEngine, putEngine } from "./engine-files.mjs";
import { ABOUT, arches, buildShared, desktop, here, NAME, out, packageName, packages, pinned, PROGRAM, PROGRAM_BEFORE, program, resources, run, version } from "./stage.mjs";
import { signer, unsigned } from "./windows-signed.mjs";

const { AZURE_ARTIFACT_SIGNING_DLIB: dlib, AZURE_ARTIFACT_SIGNING_METADATA: metadata, WINDOWS_CERTIFICATE_FILE: pfx, WINDOWS_CERTIFICATE_PASSWORD: password, WINDOWS_SIGNTOOL_PATH: signtool } = process.env;
const how =
  dlib && metadata
    ? ["/tr", "http://timestamp.acs.microsoft.com", "/dlib", dlib, "/dmdf", metadata]
    : pfx
      ? ["/tr", "http://timestamp.digicert.com", "/f", pfx, "/p", password ?? ""]
      : null;
if (how && !signtool) throw new Error("WINDOWS_SIGNTOOL_PATH must name the Windows SDK's signtool.exe.");
const sign = (...files) => how && run(signtool, ["sign", "/fd", "sha256", "/td", "sha256", ...how, ...files]);

/** The Windows SDK's resource compiler, for the program's icon and version. */
function rc() {
  const kits = path.join(process.env["ProgramFiles(x86)"], "Windows Kits", "10", "bin");
  const found = readdirSync(kits)
    .sort()
    .reverse()
    .map((v) => path.join(kits, v, "x64", "rc.exe"))
    .find((f) => existsSync(f));
  if (!found) throw new Error("No rc.exe: the Windows SDK is needed.");
  return found;
}

function programResources(dir) {
  const four = [...version.split(/[-+]/)[0].split("."), "0"].join(",");
  const strings = { CompanyName: "NeuralGTR", FileDescription: NAME, FileVersion: version, ProductName: NAME, ProductVersion: version, LegalCopyright: "Cemal Shabinas" };
  copyFileSync(path.join(desktop, "assets", "icon.ico"), path.join(dir, "icon.ico"));
  const file = path.join(dir, "app.rc");
  writeFileSync(
    file,
    `1 ICON "icon.ico"
1 VERSIONINFO
FILEVERSION ${four}
PRODUCTVERSION ${four}
BEGIN
  BLOCK "StringFileInfo"
  BEGIN
    BLOCK "040904b0"
    BEGIN
${Object.entries(strings).map(([k, v]) => `      VALUE "${k}", "${v}"`).join("\n")}
    END
  END
  BLOCK "VarFileInfo"
  BEGIN
    VALUE "Translation", 0x409, 1200
  END
END
`,
  );
  run(rc(), ["/nologo", "/fo", path.join(dir, "app.res"), file], { cwd: dir });
  return path.join(dir, "app.res");
}

/** Inno Setup in a folder of ours, not installed on the computer. */
async function inno() {
  const dir = path.join(out, "inno");
  const compiler = path.join(dir, "ISCC.exe");
  if (!existsSync(compiler)) run(await pinned("inno", "win32"), ["/PORTABLE=1", "/CURRENTUSER", "/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART", `/DIR=${dir}`]);
  if (!existsSync(compiler)) throw new Error("Inno Setup didn't unpack.");
  return compiler;
}

buildShared();
mkdirSync(packages, { recursive: true });
for (const arch of arches(["x64", "arm64"])) {
  const dir = path.join(out, `windows-${arch}`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const folder = path.join(dir, "app");
  const inside = path.join(folder, version);
  await resources(arch, inside);
  await putEngine(inside, arch);
  const engine = path.join(inside, "browser");
  if (how) {
    // Some of Chromium's have their makers' signature.
    sign(...unsigned(engine));
    const left = unsigned(engine);
    if (left.length) throw new Error(`The engine isn't fit for a release. Not signed:\n${left.join("\n")}`);
    // Chromium's starter ends at once when these three aren't from one certificate, and a signing service may change its own between two files.
    const starts = ["ngtr-browser.exe", "ngtr-browser.dll", "chrome_elf.dll"].map((f) => signer(path.join(engine, "ngtr-browser", f)));
    if (!starts[0] || starts.some((s) => s !== starts[0])) throw new Error(`The engine wouldn't start: its programs are signed with different certificates (${starts.join(", ")}). Build the package again.`);
  }
  const built = program(arch, { link: [programResources(dir)], built: listEngine(inside) });
  const exe = path.join(folder, `${PROGRAM}.exe`);
  copyFileSync(built, exe);
  const bin = path.join(inside, "bin");
  // Node has its makers' signature.
  sign(exe, ...readdirSync(bin).filter((f) => f.endsWith(".exe") && f !== "node.exe").map((f) => path.join(bin, f)));
  const setup = packageName(arch, "exe");
  run(await inno(), [
    "/Qp",
    `/DVersion=${version}`,
    `/DName=${NAME}`,
    `/DAbout=${ABOUT}`,
    `/DProgram=${PROGRAM}`,
    `/DBefore=${PROGRAM_BEFORE}`,
    `/DFrom=${folder}`,
    `/DIcon=${path.join(desktop, "assets", "icon.ico")}`,
    `/DArch=${arch === "arm64" ? "arm64" : "x64compatible"}`,
    `/O${packages}`,
    `/F${path.basename(setup, ".exe")}`,
    path.join(here, "windows.iss"),
  ]);
  sign(path.join(packages, setup));
  console.log(path.join(packages, setup));
}
