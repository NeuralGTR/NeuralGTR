# That the engine isn't started when Windows can't lock it in, with the program as it would ship, on GitHub's machines only. A station without a name
# belongs to the session as long as a program has it open. So this one has it, with rights that make a step fail, and the program has to say which.
# First without any of that, where the engine has to start: a program that never starts it would pass all the others.
param([string]$Program, [string]$Engine)
$ErrorActionPreference = "Stop"
if (-not $env:GITHUB_ACTIONS) { throw "Only on GitHub's machines." }
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
public static class Held {
  [StructLayout(LayoutKind.Sequential)] struct Security { public int size; public IntPtr rights; public int inherit; }
  [DllImport("user32", SetLastError = true, CharSet = CharSet.Unicode)] static extern IntPtr CreateWindowStationW(string name, uint flags, uint rights, ref Security security);
  [DllImport("user32", SetLastError = true)] static extern bool CloseWindowStation(IntPtr of);
  [DllImport("user32", SetLastError = true)] static extern bool GetUserObjectSecurity(IntPtr of, ref int what, byte[] to, int size, out int needed);
  static IntPtr station;
  public static void Take(RawSecurityDescriptor rights) {
    var all = new byte[rights.BinaryLength];
    rights.GetBinaryForm(all, 0);
    var at = Marshal.AllocHGlobal(all.Length);
    Marshal.Copy(all, 0, at, all.Length);
    var how = new Security { size = Marshal.SizeOf(typeof(Security)), rights = at };
    station = CreateWindowStationW(null, 0, 0xF037F, ref how);
    if (station == IntPtr.Zero) throw new Win32Exception();
    int what = 4, n;
    GetUserObjectSecurity(station, ref what, new byte[0], 0, out n);
    var now = new byte[n];
    if (!GetUserObjectSecurity(station, ref what, now, n, out n)) throw new Win32Exception();
    if (new RawSecurityDescriptor(now, 0).DiscretionaryAcl.Count != rights.DiscretionaryAcl.Count) throw new Exception("another program had the session's station already");
  }
  public static void Leave() { if (!CloseWindowStation(station)) throw new Win32Exception(); }
  /// Everything for everybody, and as many more as there is room for.
  public static RawSecurityDescriptor Full() {
    var its = new RawSecurityDescriptor("D:(A;;0xf037f;;;WD)");
    for (int n = 1; its.DiscretionaryAcl.BinaryLength < 65500 - 40; n++) its.DiscretionaryAcl.InsertAce(n, new CommonAce(AceFlags.None, AceQualifier.AccessAllowed, 1, new SecurityIdentifier("S-1-5-21-1-2-3-" + n), false, null));
    return its;
  }
}
'@
$ok = $true
$first = '{"pages":"web","proxy":{"address":"127.0.0.1:9","user":"trial","password":"trial"},"folder":FOLDER}'
function Try-It($what, $program, $wanted, $name = "ngtr-browser-", $change = {}) {
  $folder = Join-Path ([IO.Path]::GetTempPath()) ($name + [guid]::NewGuid().ToString("N"))
  New-Item -ItemType Directory $folder | Out-Null
  & $change
  $how = [Diagnostics.ProcessStartInfo]::new($program)
  $how.WorkingDirectory = $folder
  $how.UseShellExecute = $false
  $how.RedirectStandardInput = $how.RedirectStandardOutput = $how.RedirectStandardError = $true
  # What the app gives the engine, and nothing more.
  $how.Environment.Clear()
  $how.Environment["SystemRoot"] = $env:SystemRoot
  $how.Environment["TEMP"] = $how.Environment["TMP"] = $folder
  $its = [Diagnostics.Process]::Start($how)
  $said = $its.StandardOutput.ReadToEndAsync(); $errors = $its.StandardError.ReadToEndAsync()
  try { $its.StandardInput.WriteLine($first.Replace("FOLDER", (ConvertTo-Json $folder))); $its.StandardInput.Flush() } catch { }
  if (-not $wanted) { Start-Sleep 15; Write-Host "  its processes: $((Get-Process ngtr-browser -ErrorAction SilentlyContinue).Count)" }
  try { $its.StandardInput.Close() } catch { }
  if (-not $its.WaitForExit(30000)) { taskkill /T /F /PID $its.Id | Out-Null }
  $out = $said.Result; $wrong = $errors.Result.Trim()
  $left = @(Get-Process ngtr-browser -ErrorAction SilentlyContinue).Count
  # Chromium writes there as soon as it starts.
  $files = @(Get-ChildItem -Force $folder).Count
  # A container's name begins like this. The folder may be a link, and then this is of what it leads to.
  $given = (icacls "$folder\." | Out-String) -match "S-1-15-2-|NeuralGTR"
  $good = if ($wanted) { $its.ExitCode -eq 125 -and $wrong.StartsWith("Windows doesn't lock the engine in, so it isn't started: $wanted") -and $out -eq "" -and $left -eq 0 -and $files -eq 0 -and -not $given }
          else { $its.ExitCode -eq 0 -and $out.Contains('"said":"ready"') -and $left -eq 0 }
  Write-Host "$(if ($good) { "as wanted " } else { "NOT WANTED" }) ${what}: code $($its.ExitCode), $($out.Length) letters said, $left processes left, $files files, given to a container: $given, `"$wrong`""
  if (-not $good) { $script:ok = $false }
  Remove-Item -Recurse -Force $folder -ErrorAction SilentlyContinue
}
$at = Split-Path $Engine
Copy-Item $Program "$at\ngtr-browser-box.exe"
icacls $at /grant "*S-1-15-2-1:(OI)(CI)(RX)" "*S-1-15-2-2:(OI)(CI)(RX)" /Q | Out-Null
$alone = Join-Path ([IO.Path]::GetTempPath()) "box-alone"
New-Item -ItemType Directory -Force $alone | Out-Null
Copy-Item $Program "$alone\ngtr-browser-box.exe"
try {
  Try-It "the engine starts" "$at\ngtr-browser-box.exe" $null
  # Its owner may always change the rights of a thing, unless they say what an owner may.
  [Held]::Take([Security.AccessControl.RawSecurityDescriptor]::new("D:(A;;0x20000;;;OW)(A;;0x1;;;WD)"))
  Try-It "a station that can't be opened" "$at\ngtr-browser-box.exe" "the session's window station can't be opened"
  [Held]::Leave()
  [Held]::Take([Held]::Full())
  Try-It "a station on which there is no room for an entry" "$at\ngtr-browser-box.exe" "the container can't be let onto the session's window station"
  [Held]::Leave()
  Try-It "an engine that isn't there" "$alone\ngtr-browser-box.exe" "it doesn't start in the container"
  $box = "$at\ngtr-browser-box.exe"
  Try-It "a folder that wasn't made for it" $box "it can't be given its folder (it isn't one that was made for it)" "box-"
  Try-It "a folder that leads to another" $box "it can't be given its folder (it is no folder of its own)" -change {
    Move-Item $folder "$folder-real"
    New-Item -ItemType Junction -Path $folder -Target "$folder-real" | Out-Null
  }
  # Everything but to say who may do what, for its owner too.
  Try-It "a folder that can't be given away" $box "it can't be given its folder" -change {
    $me = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    icacls $folder /inheritance:r /grant "*S-1-3-4:(OI)(CI)M" "*${me}:(OI)(CI)M" /Q | Out-Null
  }
  Try-It "the engine starts again" "$at\ngtr-browser-box.exe" $null
} finally { Remove-Item "$at\ngtr-browser-box.exe" -ErrorAction SilentlyContinue }
exit [int](-not $ok)
