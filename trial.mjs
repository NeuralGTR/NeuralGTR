
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const win = process.platform === "win32", mac = process.platform === "darwin";
mkdirSync("seen", { recursive: true });
let bad = 0;
const env = { ...process.env };
if (!win && !mac) {
  env.DISPLAY = ":77"; delete env.WAYLAND_DISPLAY;
  spawn("Xvfb", [":77", "-screen", "0", "1000x700x24"], { stdio: "ignore" }); await wait(1500);
  spawn("openbox", [], { env, stdio: "ignore" }); await wait(500);
}
const shot = (name) => {
  const f = path.resolve("seen", `${name}.png`);
  try {
    if (mac) execFileSync("screencapture", ["-x", f]);
    else if (win) execFileSync("powershell.exe", ["-NoProfile", "-Command", `Add-Type -A System.Windows.Forms,System.Drawing; $b=[Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object Drawing.Bitmap $b.Width,$b.Height; [Drawing.Graphics]::FromImage($i).CopyFromScreen(0,0,0,0,$i.Size); $i.Save('${f}')`]);
    else execFileSync("import", ["-window", "root", f], { env });
  } catch (e) { console.log(`no picture: ${e.message}`); }
};
const running = (name) => mac ? spawnSync("pgrep", ["-fl", name], { encoding: "utf8" }).stdout : win
  ? spawnSync("powershell.exe", ["-NoProfile", "-Command", "Get-Process | ? MainWindowTitle | % { \"$($_.Id) $($_.ProcessName) $($_.MainWindowTitle)\" }"], { encoding: "utf8" }).stdout
  : spawnSync("xdotool", ["search", "--onlyvisible", "--name", ".", "getwindowname", "%@"], { env, encoding: "utf8" }).stdout;
async function one(name, language, extra = {}) {
  const data = mkdtempSync(path.join(os.tmpdir(), "ngtr-tell-"));
  const app = spawn(path.resolve("app/target/debug", win ? "neuralgtr-native.exe" : "neuralgtr-native"),
    ["--try-no-window", "--node", process.execPath, "--app-host", path.resolve("desktop/dist/app-host.js"), "--data", data, "--language", language], { env: { ...env, ...extra } });
  let said = "", code = null; const began = Date.now();
  app.stdout.on("data", (d) => (said += d)); app.stderr.on("data", (d) => (said += d));
  app.on("exit", (c) => (code = c));
  let seen = "";
  for (let i = 0; i < 90 && code === null; i++) {
    await wait(500);
    seen = running(mac ? "osascript" : "");
    if (mac ? /osascript/.test(seen) : /NeuralGTR/.test(seen)) break;
  }
  const at = Date.now() - began;
  await wait(2500); shot(name);
  const open = code === null;
  if (open) {
    if (mac) spawnSync("osascript", ["-e", 'tell application "System Events" to key code 36']);
    else if (win) spawnSync("powershell.exe", ["-NoProfile", "-Command", "$w=New-Object -ComObject WScript.Shell; $null=$w.AppActivate((Get-Process | ? MainWindowTitle -like '*NeuralGTR*' | select -First 1).Id); sleep 1; $w.SendKeys('{ENTER}')"]);
    else spawnSync("xdotool", ["key", "Return"], { env });
  }
  for (let i = 0; i < 20 && code === null; i++) await wait(500);
  const closed = code !== null;
  if (!closed) { if (mac) spawnSync("pkill", ["-x", "osascript"]); else if (win) spawnSync("taskkill", ["/T", "/F", "/PID", String(app.pid)]); else spawnSync("pkill", ["-x", "zenity|kdialog|xmessage"]); await wait(2000); }
  let log = ""; try { log = readFileSync(path.join(data, "logs", "main.log"), "utf8"); } catch {}
  const line = log.split("\n").find((l) => l.includes("couldn't be opened"));
  console.log(`== ${name}: dialog after ${at} ms, stayed open ${open}, closed by Return ${closed}, exit ${code}\nlog: ${line}\nwindows: ${seen.trim()}\nsaid: ${said.slice(-700)}`);
  if (!line) bad++;
  if (name.endsWith("none") ? open : !open) bad++;
}
if (win || mac) { await one("system-de", "de"); }
else {
  // Only the one dialog of each kind can be found.
  for (const only of ["zenity", "kdialog", "none"]) {
    const bin = mkdtempSync(path.join(os.tmpdir(), "bin-"));
    if (only !== "none") symlinkSync(execFileSync("which", [only], { encoding: "utf8" }).trim(), path.join(bin, only));
    await one(`linux-${only}`, "de", { PATH: bin });
  }
}
process.exit(bad ? 1 : 0);
