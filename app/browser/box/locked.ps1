# What is reached from the place where the program that ships starts the engine, on GitHub's machines only. A probe takes the engine's place beside it,
# so a start without the lock is seen here. Then the same probe without that program, where all of it has to work: else a no says nothing.
param([string]$Program, [string]$Probe)
$ErrorActionPreference = "Stop"
if (-not $env:GITHUB_ACTIONS) { throw "Only on GitHub's machines." }
$ok = $true
$temp = [IO.Path]::GetTempPath()
$at = Join-Path $temp "box-probe"
New-Item -ItemType Directory -Force $at | Out-Null
Copy-Item $Program "$at\ngtr-browser-box.exe"
Copy-Item $Probe "$at\ngtr-browser.exe"
icacls $at /grant "*S-1-15-2-1:(OI)(CI)(RX)" "*S-1-15-2-2:(OI)(CI)(RX)" /Q | Out-Null
$strange = Join-Path $temp "box-strange.txt"
"x" | Set-Content $strange
$door = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0); $door.Start()
$port = $door.LocalEndpoint.Port
$calls = [Net.Sockets.UdpClient]::new([Net.IPEndPoint]::new([Net.IPAddress]::Loopback, $port))
$calls.Client.ReceiveTimeout = 2000
function Say($what, $good) { Write-Host "$(if ($good) { "as wanted " } else { "NOT WANTED" }) $what"; if (-not $good) { $script:ok = $false } }
foreach ($contained in $true, $false) {
  $folder = Join-Path $temp ("ngtr-browser-" + [guid]::NewGuid().ToString("N"))
  New-Item -ItemType Directory $folder | Out-Null
  $how = [Diagnostics.ProcessStartInfo]::new($(if ($contained) { "$at\ngtr-browser-box.exe" } else { "$at\ngtr-browser.exe" }))
  $how.WorkingDirectory = $folder
  $how.UseShellExecute = $false
  $how.RedirectStandardInput = $how.RedirectStandardOutput = $true
  $how.Environment.Clear()
  $how.Environment["SystemRoot"] = $env:SystemRoot
  $how.Environment["TEMP"] = $how.Environment["TMP"] = $folder
  # Chromium takes options from such.
  $how.Environment["NGTR_STRANGE"] = "1"
  $its = [Diagnostics.Process]::Start($how)
  $its.StandardInput.WriteLine($port); $its.StandardInput.WriteLine($strange); $its.StandardInput.Flush()
  $said = @{}
  while ($true) {
    $line = $its.StandardOutput.ReadLineAsync()
    if (-not $line.Wait(60000) -or $null -eq $line.Result) { Say "it says all to the end" $false; break }
    $name, $value = $line.Result -split "=", 2
    Write-Host "  $($line.Result)"
    if ($name -eq "done") { break }
    $said[$name] = $value
  }
  $from = [Net.IPEndPoint]::new([Net.IPAddress]::Any, 0)
  $arrived = try { $calls.Receive([ref]$from).Length -gt 0 } catch { $false }
  Write-Host $(if ($contained) { "In the container:" } else { "Without it:" })
  Say "what it says of its lock: $($said["locked"])" ($(if ($contained) { $said["locked"] -eq "yes" } else { $said["locked"] -eq "it is in no container" }))
  foreach ($what in "port", "internet", "name", "udp", "strange") { Say "${what}: $($said[$what])" ($(if ($contained) { "$($said[$what])".StartsWith("no, ") } else { $said[$what] -eq "yes" })) }
  Say "a packet to a port outside arrived: $arrived" ($arrived -ne $contained)
  Say "it writes into its folder: $($said["own"])" ($said["own"] -eq "yes")
  if ($contained) { Say "nothing else of the environment" (-not $said.ContainsKey("env NGTR_STRANGE")) }
  $both = @($said["me"], $said["child"]) | Where-Object { $_ -match '^\d+$' }
  Say "it could start another program: $($said["child"])" ($both.Count -eq 2)
  # Killed, so nothing of it can tidy up.
  if (-not $its.HasExited) { $its.Kill() }
  Start-Sleep 3
  $left = @($both | Where-Object { Get-Process -Id $_ -ErrorAction SilentlyContinue }).Count
  if ($contained) { Say "left of both when the program is killed: $left" ($left -eq 0) }
  else { Say "left of both without it: $left" ($left -eq 1); $both | ForEach-Object { Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue } }
}
$door.Stop(); $calls.Close()
exit [int](-not $ok)
