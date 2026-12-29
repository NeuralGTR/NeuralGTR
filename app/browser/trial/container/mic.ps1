# Which part of the trial keeps the made-up microphone from starting: its program in the engine's place, or its station. One test, four ways.
param([string]$Program, [string]$Browser)
if (-not $env:GITHUB_ACTIONS) { throw "Only on GitHub's machines." }
$at = "$Browser\build\ngtr-browser"; $real = "$Browser\build\ngtr-browser-real"; $place = "$env:SystemDrive\trial-tests"
New-Item -ItemType Directory -Force $place | Out-Null
@"
import { spawnSync } from "node:child_process";
const { status } = spawnSync(process.execPath, ["--test", "--test-timeout=120000", "--test-name-pattern=a yes is for the page", "--test-force-exit", "--test-reporter=spec", "test/engine.test.mjs"], { cwd: $(ConvertTo-Json $Browser), stdio: "inherit" });
process.exit(status ?? 1);
"@ | Set-Content "$place\run.mjs"
$node = (Get-Command node).Source
foreach ($swapped in $false, $true) {
  if ($swapped) {
    Move-Item $at $real; New-Item -ItemType Directory -Force $at | Out-Null
    Copy-Item $Program "$at\ngtr-browser.exe"; "$real\ngtr-browser.exe`nfree" | Set-Content -NoNewline "$at\for-tests"
  }
  foreach ($station in $false, $true) {
    foreach ($n in 1, 2) {
      if ($station) { & "$PSScriptRoot\desktop.ps1" $node "$place\run.mjs" } else { & $node "$place\run.mjs" }
      Write-Host "RESULT the trial's program $swapped, its station ${station}: $LASTEXITCODE"
    }
  }
}
exit 0
