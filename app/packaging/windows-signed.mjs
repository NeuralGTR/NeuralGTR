// Which programs and libraries in a folder Windows doesn't hold for signed. The files are looked at, not the settings they were signed with.
import { execFileSync } from "node:child_process";
import path from "node:path";

/** What a script says, by lines. `at` comes to it as data and not as a part of it, so that no name in it can be a command. */
function ask(script, at) {
  const shell = path.join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const first = "$ErrorActionPreference = 'Stop'; $env:PSModulePath = $PSHOME + '\\Modules'; [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); ";
  return execFileSync(shell, ["-NoProfile", "-NonInteractive", "-Command", first + script], { encoding: "utf8", env: { ...process.env, NGTR_LOOK_AT: at } })
    .split(/\r?\n/)
    .filter(Boolean);
}

/** The SHA-1 of the certificate that signed a file; undefined when it isn't signed. */
export const signer = (file) => ask("(Get-AuthenticodeSignature -LiteralPath $env:NGTR_LOOK_AT).SignerCertificate.Thumbprint", file)[0];

/** Their full paths: `.exe` and `.dll` without a signature that Windows takes, or changed since. */
export const unsigned = (folder) =>
  ask(
    "$all = @(Get-ChildItem -LiteralPath $env:NGTR_LOOK_AT -Recurse -File -Force | Where-Object { $_.Extension -in '.exe', '.dll' }); " +
      "if ($all.Count -eq 0) { throw 'There is no program in it.' }; " +
      "$all | Where-Object { (Get-AuthenticodeSignature -LiteralPath $_.FullName).Status -ne 'Valid' } | ForEach-Object { $_.FullName }",
    folder,
  );
