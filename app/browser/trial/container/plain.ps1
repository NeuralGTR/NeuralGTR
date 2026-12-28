# The trial as somebody who is no administrator, on GitHub's machine only: makes a plain account with a password that nobody sees, gives it a copy of
# the engine and of the trial, and runs `desktop.ps1` as that one with the options given here. The account is taken away again.
param([string]$Program, [string]$Engine, [string]$Chrome = "no")
$ErrorActionPreference = "Stop"
if (-not $env:GITHUB_ACTIONS) { throw "Only on GitHub's machines: it makes an account." }
$name = "trial-plain"
$secret = ConvertTo-SecureString ("Aa1!" + [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(24))) -AsPlainText -Force
$place = "$env:SystemDrive\trial-plain"
New-LocalUser -Name $name -Password $secret -AccountNeverExpires | Out-Null
Add-LocalGroupMember -SID "S-1-5-32-545" -Member $name
$code = 1
try {
  New-Item -ItemType Directory -Force "$place\engine", "$place\out" | Out-Null
  Copy-Item -Recurse (Split-Path $Engine) "$place\engine\ngtr-browser"
  Copy-Item $Program, "$PSScriptRoot\desktop.ps1" $place
  icacls $place /grant "${name}:(OI)(CI)F" /T /Q | Out-Null
  # Its own folders, as a program started for somebody else may still have those of who started it.
  @"
`$its = [Environment]::GetFolderPath("UserProfile")
`$env:USERPROFILE = `$its; `$env:LOCALAPPDATA = "`$its\AppData\Local"; `$env:APPDATA = "`$its\AppData\Roaming"
`$env:TEMP = `$env:TMP = "`$its\AppData\Local\Temp"
New-Item -ItemType Directory -Force `$env:TEMP | Out-Null
`$env:TRIAL_PLAIN = "1"
`$who = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
Write-Host "As `$(`$who.Identity.Name), an administrator: `$(`$who.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)), in `$its"
if (`$who.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { exit 3 }
& "$place\desktop.ps1" "$place\$(Split-Path -Leaf $Program)" "$place\engine\ngtr-browser\$(Split-Path -Leaf $Engine)" -Chrome $Chrome
exit `$LASTEXITCODE
"@ | Set-Content "$place\as-plain.ps1"
  $its = Start-Process -PassThru -Credential ([pscredential]::new($name, $secret)) -LoadUserProfile -WorkingDirectory $place -RedirectStandardOutput "$place\out\out.txt" -RedirectStandardError "$place\out\err.txt" `
    (Get-Command pwsh).Source -ArgumentList "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "$place\as-plain.ps1"
  $null = $its.Handle
  if (-not $its.WaitForExit(900000)) { taskkill /T /F /PID $its.Id; Write-Host "It took more than 15 minutes." }
  $its.WaitForExit()
  $code = $its.ExitCode
  Get-Content "$place\out\out.txt", "$place\out\err.txt"
} finally {
  Get-Process -IncludeUserName -ErrorAction SilentlyContinue | Where-Object { $_.UserName -like "*\$name" } | Stop-Process -Force -ErrorAction SilentlyContinue
  Remove-LocalUser -Name $name
  Remove-Item -Recurse -Force $place -ErrorAction SilentlyContinue
}
exit $code
