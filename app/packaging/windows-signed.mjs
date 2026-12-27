// Which programs and libraries in a folder Windows doesn't hold for signed. The files are looked at, not the settings they were signed with.
import { execFileSync } from "node:child_process";
import path from "node:path";

/** Their full paths: `.exe` and `.dll` without a signature that Windows takes, or changed since. */
export function unsigned(folder) {
  // As data and not as part of the script, so that no name in it can be a command.
  const script =
    "$ErrorActionPreference = 'Stop'; $env:PSModulePath = $PSHOME + '\\Modules'; [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); " +
    "$all = @(Get-ChildItem -LiteralPath $env:NGTR_LOOK_IN -Recurse -File -Force | Where-Object { $_.Extension -in '.exe', '.dll' }); " +
    "if ($all.Count -eq 0) { throw 'There is no program in it.' }; " +
    "$all | Where-Object { (Get-AuthenticodeSignature -LiteralPath $_.FullName).Status -ne 'Valid' } | ForEach-Object { $_.FullName }";
  const shell = path.join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const said = execFileSync(shell, ["-NoProfile", "-NonInteractive", "-Command", script], { encoding: "utf8", env: { ...process.env, NGTR_LOOK_IN: folder } });
  return said.split(/\r?\n/).filter(Boolean);
}
