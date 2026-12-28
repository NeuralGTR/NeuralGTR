# The engine's own tests with the engine in the container, on GitHub's machines only. There is no relay yet, so the container is let reach this
# computer's ports as Windows offers it for trying things out (CheckNetIsolation): this says whether the engine works in there, and nothing of its
# lock. The tests start the trial's program in the engine's place, which starts the engine and passes on what both say. `-Free` leaves out the
# container, to see what fails for that program's sake.
param([string]$Program, [string]$Browser, [switch]$Free)
$ErrorActionPreference = "Stop"
if (-not $env:GITHUB_ACTIONS) { throw "Only on GitHub's machines: it lets the container reach this computer." }
$at = "$Browser\build\ngtr-browser"
$real = "$Browser\build\ngtr-browser-real"
$place = "$env:SystemDrive\trial-tests"
$sid = & $Program sid
# What an earlier round left when it was ended.
Get-Process "ngtr-browser*" -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep 1
Move-Item $at $real
try {
  New-Item -ItemType Directory -Force $at, $place | Out-Null
  Copy-Item $Program "$at\ngtr-browser.exe"
  "$real\ngtr-browser.exe`n$(if ($Free) { "free" } else { "contained" })" | Set-Content -NoNewline "$at\for-tests"
  icacls $real /grant "*S-1-15-2-1:(OI)(CI)(RX)" "*S-1-15-2-2:(OI)(CI)(RX)" /Q | Out-Null
  # What the tests make for the engine: its folder, downloads and certificates.
  icacls $place /grant "*${sid}:(OI)(CI)F" /Q | Out-Null
  if (-not $Free) { CheckNetIsolation LoopbackExempt -a "-p=$sid"; CheckNetIsolation LoopbackExempt -s }
  $env:TEMP = $env:TMP = $place
  @"
import { spawnSync } from "node:child_process";
// Those that look at the engine's own children find the trial's program instead, and what they flood goes through it too.
const { status } = spawnSync(process.execPath, ["--test", "--test-timeout=120000", "--test-skip-pattern=says things without end", "--test-skip-pattern=told to stop", "--test-force-exit", "--test-concurrency=1", "--test-reporter=spec", "test/engine.test.mjs", "test/sites.test.mjs", "test/own.test.mjs"], { cwd: $(ConvertTo-Json $Browser), stdio: "inherit" });
process.exit(status ?? 1);
"@ | Set-Content "$place\run.mjs"
  # Without the engine's own trial, only on its station.
  & "$PSScriptRoot\desktop.ps1" (Get-Command node).Source "$place\run.mjs"
  $code = $LASTEXITCODE
} finally {
  if (-not $Free) { CheckNetIsolation LoopbackExempt -d "-p=$sid" }
  Remove-Item -Recurse -Force $at
  Move-Item $real $at
}
exit $code
