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
function Swap($on) {
  if ($on) { Move-Item $at $real; New-Item -ItemType Directory -Force $at | Out-Null; Copy-Item $Program "$at\ngtr-browser.exe"; "$real\ngtr-browser.exe`nfree" | Set-Content -NoNewline "$at\for-tests" }
  else { Remove-Item -Recurse -Force $at; Move-Item $real $at }
}
# As it is before and after each of the others, so that the order can't be what makes the difference.
foreach ($way in "plain", "program", "plain", "station", "plain", "folder", "plain", "program", "plain", "station", "plain") {
  if ($way -eq "program") { Swap $true }
  if ($way -eq "folder") { $env:TRIAL_LOCALAPPDATA = "1" } else { Remove-Item Env:TRIAL_LOCALAPPDATA -ErrorAction SilentlyContinue }
  if ($way -eq "station") { & "$PSScriptRoot\desktop.ps1" $node "$place\run.mjs" } else { & $node "$place\run.mjs" }
  Write-Host "RESULT ${way}: $LASTEXITCODE"
  Start-Sleep 1
  if ($way -eq "program") { Swap $false }
}
exit 0
