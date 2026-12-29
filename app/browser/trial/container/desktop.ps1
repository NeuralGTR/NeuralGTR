# The trial on a window station that another Chromium may have too: a station without a name belongs to the session, so whoever comes first makes it.
# `-Chrome first` and `-Chrome second` try both with the Chrome or Edge that is on the machine. This only looks at the station. The trial's program goes
# over to it by the code that the app would use (app/browser/box).
param([string]$Program, [string]$Engine, [ValidateSet("no", "first", "second")][string]$Chrome = "no")
$ErrorActionPreference = "Stop"
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;
public static class Place {
  [DllImport("user32", SetLastError = true)] static extern IntPtr GetProcessWindowStation();
  [DllImport("user32", SetLastError = true)] static extern bool SetProcessWindowStation(IntPtr station);
  [DllImport("user32", SetLastError = true)] static extern bool GetUserObjectSecurity(IntPtr of, ref int what, byte[] to, int size, out int needed);
  [DllImport("user32", SetLastError = true, CharSet = CharSet.Unicode)] static extern IntPtr CreateWindowStationW(string name, uint flags, uint rights, IntPtr security);

  static IntPtr Sure(IntPtr of) { if (of == IntPtr.Zero) throw new Win32Exception(); return of; }
  static void Sure(bool done) { if (!done) throw new Win32Exception(); }
  static RawSecurityDescriptor Rights(IntPtr of) {
    int what = 4, n;
    GetUserObjectSecurity(of, ref what, new byte[0], 0, out n);
    var all = new byte[n];
    Sure(GetUserObjectSecurity(of, ref what, all, n, out n));
    return new RawSecurityDescriptor(all, 0);
  }
  [UnmanagedFunctionPointer(CallingConvention.Winapi, CharSet = CharSet.Unicode)] delegate bool Each(string name, IntPtr more);
  [DllImport("user32", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool EnumDesktopsW(IntPtr station, Each each, IntPtr more);
  [DllImport("user32", SetLastError = true, CharSet = CharSet.Unicode)] static extern IntPtr OpenDesktopW(string name, uint flags, bool inherit, uint rights);
  static IntPtr station;
  static T On<T>(Func<T> what) {
    IntPtr old = Sure(GetProcessWindowStation());
    Sure(SetProcessWindowStation(station));
    try { return what(); } finally { SetProcessWindowStation(old); }
  }
  /// The station's rights, and those of each desktop on it.
  public static SortedDictionary<string, string> All() {
    var all = new SortedDictionary<string, string>();
    all["the station"] = Rights(station).GetSddlForm(AccessControlSections.Access);
    var names = new List<string>();
    // It says no too when there is none.
    EnumDesktopsW(station, (name, more) => { names.Add(name); return true; }, IntPtr.Zero);
    foreach (var name in names) all[name] = On(() => { var it = OpenDesktopW(name, 0, false, 0x20000); return it == IntPtr.Zero ? "not opened, error " + Marshal.GetLastWin32Error() : Rights(it).GetSddlForm(AccessControlSections.Access); });
    return all;
  }
  /// Opens the session's station without a name, only to look at it. To be called when there is one, as this would make it otherwise.
  public static void Look() { station = Sure(CreateWindowStationW(null, 0, 0x2037F, IntPtr.Zero)); }
}
'@

$port = 9333
$ok = $true
function Answer($what, $wanted, $got) {
  Write-Host "$(if ($wanted -eq $got) { "as wanted " } else { "NOT WANTED" }) ${what}: $got"
  if ($wanted -ne $got) { $script:ok = $false }
}
# A browser of its own, with a folder of its own, that is asked over its developer tools whether it still opens pages.
function Start-Chrome {
  $all = "$env:ProgramFiles\Google\Chrome\Application\chrome.exe", "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe", "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe"
  $its = $all | Where-Object { Test-Path $_ } | Select-Object -First 1
  $folder = Join-Path ([IO.Path]::GetTempPath()) "trial-chrome-$PID"
  Write-Host "Another Chromium: $its $((Get-Item $its).VersionInfo.ProductVersion)"
  $script:other = Start-Process -PassThru $its -ArgumentList "--user-data-dir=`"$folder`"", "--remote-debugging-port=$port", "--no-first-run", "--do-not-de-elevate", "--no-default-browser-check", "about:blank"
}
function Test-Chrome($when) {
  $got = $false
  for ($n = 0; $n -lt 40 -and -not $got; $n++) {
    try {
      $tab = Invoke-RestMethod -Method Put -TimeoutSec 5 "http://127.0.0.1:$port/json/new?data:text/html,%3Ctitle%3Eit%20works%3C/title%3E"
      for ($m = 0; $m -lt 20 -and -not $got; $m++) {
        Start-Sleep -Milliseconds 250
        $got = [bool](Invoke-RestMethod -TimeoutSec 5 "http://127.0.0.1:$port/json/list" | Where-Object { $_.id -eq $tab.id -and $_.title -eq "it works" })
      }
    } catch { Start-Sleep -Milliseconds 500 }
  }
  Answer "the other Chromium opens a new page $when" $true $got
}
function Show($all) { foreach ($name in $all.Keys) { Write-Host "  ${name}: $($all[$name])" } }

if ($Chrome -eq "first") {
  Start-Chrome
  Test-Chrome "before the engine"
  [Place]::Look()
  $before = [Place]::All()
  Answer "the other one is on the session's station" $true ($before.Count -gt 1)
  Show $before
}
$its = Start-Process -PassThru -NoNewWindow $Program -ArgumentList "`"$Engine`""
$null = $its.Handle
if ($Chrome -eq "second") {
  # It has gone over by then, and works for minutes.
  Start-Sleep 5
  Start-Chrome
}
if ($Chrome -ne "no") { Test-Chrome "beside the engine" }
if ($Chrome -eq "second") {
  [Place]::Look()
  $all = [Place]::All()
  Answer "both are on the session's station" $true (@($all.Keys | Where-Object { $_ -like "ngtr-*" }).Count -eq 1 -and @($all.Keys | Where-Object { $_ -like "sbox_*" }).Count -ge 1)
  Show $all
}
$its.WaitForExit()
$code = $its.ExitCode
if ($Chrome -ne "no") { Test-Chrome "after the engine" }
if ($Chrome -eq "first") {
  $after = [Place]::All()
  Write-Host "At the end:"
  Show $after
  foreach ($name in $before.Keys) {
    # An entry more is all that may have come.
    $same = if ($name -eq "the station") { $after[$name].StartsWith($before[$name]) -and $after[$name] -ne $before[$name] } else { $after[$name] -eq $before[$name] }
    Answer "the rights that the other one had on $name are there still" $true $same
  }
}
if ($script:other) { taskkill /T /F /PID $script:other.Id | Out-Null }
if ($code) { $ok = $false }
exit [int](-not $ok)
