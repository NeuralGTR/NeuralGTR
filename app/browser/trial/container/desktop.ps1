# Starts the trial on a window station and a desktop of their own, that let in whom the user's do, and the trial's container. On the user's own
# a container may not make a desktop, which Chromium wants for its sandboxed processes, and nothing here changes that.
# A window station without a name belongs to the session, so another Chromium that runs already has made it, or gets this one when it comes later.
# `-Chrome first` and `-Chrome second` try both with the Chrome or Edge that is on the machine. `-Leave` gives the container no entry on one that was there.
param([string]$Program, [string]$Engine, [ValidateSet("no", "first", "second")][string]$Chrome = "no", [switch]$Leave)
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
  const uint StationAll = 0xF037F, DesktopAll = 0xF01FF;
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct Start {
    public int cb; public string reserved, desktop, title; public int x, y, width, height, columns, rows, fill, flags; public short show, more; public IntPtr its, input, output, error;
  }
  [StructLayout(LayoutKind.Sequential)] struct Security { public int size; public IntPtr rights; public int inherit; }
  [StructLayout(LayoutKind.Sequential)] struct Its { public IntPtr process, thread; public int pid, tid; }
  [DllImport("user32", SetLastError = true)] static extern IntPtr GetProcessWindowStation();
  [DllImport("user32", SetLastError = true)] static extern bool SetProcessWindowStation(IntPtr station);
  [DllImport("user32", SetLastError = true)] static extern IntPtr GetThreadDesktop(uint thread);
  [DllImport("kernel32")] static extern uint GetCurrentThreadId();
  [DllImport("user32", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool GetUserObjectInformationW(IntPtr of, int what, StringBuilder to, int size, out int needed);
  [DllImport("user32", SetLastError = true)] static extern bool GetUserObjectSecurity(IntPtr of, ref int what, byte[] to, int size, out int needed);
  [DllImport("user32", SetLastError = true)] static extern bool SetUserObjectSecurity(IntPtr of, ref int what, byte[] from);
  [DllImport("user32", SetLastError = true, CharSet = CharSet.Unicode)] static extern IntPtr CreateWindowStationW(string name, uint flags, uint rights, ref Security security);
  [DllImport("user32", SetLastError = true, CharSet = CharSet.Unicode)] static extern IntPtr CreateDesktopW(string name, IntPtr device, IntPtr mode, uint flags, uint rights, ref Security security);
  [DllImport("user32", SetLastError = true)] static extern bool SetThreadDesktop(IntPtr desktop);
  [DllImport("userenv", CharSet = CharSet.Unicode)] static extern int DeriveAppContainerSidFromAppContainerName(string name, out IntPtr sid);
  [DllImport("kernel32", SetLastError = true)] static extern IntPtr GetStdHandle(int which);
  [DllImport("kernel32", SetLastError = true)] static extern bool SetHandleInformation(IntPtr of, int mask, int flags);
  [DllImport("kernel32", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool CreateProcessW(string program, StringBuilder line, IntPtr a, IntPtr b, bool inherit, uint flags, IntPtr environment, string folder, ref Start how, out Its its);
  [DllImport("kernel32", SetLastError = true)] static extern uint WaitForSingleObject(IntPtr of, uint most);
  [DllImport("kernel32", SetLastError = true)] static extern bool GetExitCodeProcess(IntPtr of, out int code);

  static IntPtr Sure(IntPtr of) { if (of == IntPtr.Zero) throw new Win32Exception(); return of; }
  static void Sure(bool done) { if (!done) throw new Win32Exception(); }
  static string Name(IntPtr of) {
    var to = new StringBuilder(256); int n;
    Sure(GetUserObjectInformationW(of, 2, to, 512, out n));
    return to.ToString();
  }
  static RawSecurityDescriptor Rights(IntPtr of) {
    int what = 4, n;
    GetUserObjectSecurity(of, ref what, new byte[0], 0, out n);
    var all = new byte[n];
    Sure(GetUserObjectSecurity(of, ref what, all, n, out n));
    return new RawSecurityDescriptor(all, 0);
  }
  /// These rights with an entry for the container. `below`: also for what is made in it.
  static byte[] With(RawSecurityDescriptor now, SecurityIdentifier who, uint mask, bool below) {
    now.DiscretionaryAcl.InsertAce(now.DiscretionaryAcl.Count, new CommonAce(AceFlags.None, AceQualifier.AccessAllowed, (int)mask, who, false, null));
    if (below) now.DiscretionaryAcl.InsertAce(now.DiscretionaryAcl.Count, new CommonAce(AceFlags.ContainerInherit | AceFlags.ObjectInherit | AceFlags.InheritOnly, AceQualifier.AccessAllowed, 0x10000000, who, false, null));
    var all = new byte[now.BinaryLength];
    now.GetBinaryForm(all, 0);
    return all;
  }
  static Security To(byte[] rights) {
    // It is kept until this program ends.
    var at = Marshal.AllocHGlobal(rights.Length);
    Marshal.Copy(rights, 0, at, rights.Length);
    return new Security { size = Marshal.SizeOf(typeof(Security)), rights = at };
  }
  [UnmanagedFunctionPointer(CallingConvention.Winapi, CharSet = CharSet.Unicode)] delegate bool Each(string name, IntPtr more);
  [DllImport("user32", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool EnumDesktopsW(IntPtr station, Each each, IntPtr more);
  [DllImport("user32", SetLastError = true, CharSet = CharSet.Unicode)] static extern IntPtr OpenDesktopW(string name, uint flags, bool inherit, uint rights);
  static IntPtr station, desktop;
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
  static SecurityIdentifier who;
  /// Opens the session's station without a name, or makes it with the rights of the user's own and an entry for the container. Windows doesn't say
  /// which it was, and nothing after this goes by it.
  public static void Open(string container, bool give) {
    IntPtr sid;
    Marshal.ThrowExceptionForHR(DeriveAppContainerSidFromAppContainerName(container, out sid));
    who = new SecurityIdentifier(sid);
    var its = Rights(Sure(GetProcessWindowStation()));
    var made = To(give ? With(its, who, StationAll, true) : With(its, new SecurityIdentifier("S-1-5-18"), StationAll, false));
    // Without a name, as only an administrator may give one.
    station = Sure(CreateWindowStationW(null, 0, StationAll, ref made));
  }
  /// The entry, where it was another's and has none yet. All that is there stays.
  public static void Let() {
    var now = Rights(station);
    foreach (var one in now.DiscretionaryAcl) if (one is CommonAce && ((CommonAce)one).SecurityIdentifier == who) { Console.WriteLine("  the container's entry is there"); return; }
    int what = 4;
    Sure(SetUserObjectSecurity(station, ref what, With(now, who, StationAll, true)));
    Console.WriteLine("  the container got an entry");
  }
  /// From a thread of its own that goes over to the new desktop. What it starts is there too, without being told so, and the user's desktop has
  /// nothing of it.
  public static int Run(string program, string engine) {
    int code = -1;
    Exception wrong = null;
    var rights = To(With(Rights(Sure(GetThreadDesktop(GetCurrentThreadId()))), who, DesktopAll, false));
    var thread = new System.Threading.Thread(() => {
      IntPtr old = GetProcessWindowStation();
      try {
        Sure(SetProcessWindowStation(station));
        desktop = Sure(CreateDesktopW("trial-" + System.Diagnostics.Process.GetCurrentProcess().Id, IntPtr.Zero, IntPtr.Zero, 0, DesktopAll, ref rights));
        Sure(SetThreadDesktop(desktop));
        var how = new Start { flags = 0x100, input = GetStdHandle(-10), output = GetStdHandle(-11), error = GetStdHandle(-12) };
        how.cb = Marshal.SizeOf(typeof(Start));
        foreach (var one in new[] { how.input, how.output, how.error }) SetHandleInformation(one, 1, 1);
        Console.WriteLine("  on " + Name(station) + "\\" + Name(desktop));
        Console.Out.Flush();
        Its now;
        Sure(CreateProcessW(program, new StringBuilder("\"" + program + "\" \"" + engine + "\""), IntPtr.Zero, IntPtr.Zero, true, 0, IntPtr.Zero, null, ref how, out now));
        WaitForSingleObject(now.process, 0xFFFFFFFF);
        Sure(GetExitCodeProcess(now.process, out code));
      } catch (Exception e) { wrong = e; }
      finally { SetProcessWindowStation(old); }
    });
    thread.Start();
    thread.Join();
    if (wrong != null) throw wrong;
    return code;
  }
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

if ($Chrome -eq "first") { Start-Chrome; Test-Chrome "before the engine's station" }
[Place]::Open("NeuralGTR.ContainerTrial", -not $Leave)
$before = [Place]::All()
# A new one has no desktop.
$there = $before.Count -gt 1
Write-Host "A station for the engine. Was it there: $there"
Show $before
if (-not $Leave) { [Place]::Let() }
if ($Chrome -eq "second") { Start-Chrome }
if ($Chrome -ne "no") { Test-Chrome "beside the engine's station" }
if ($Chrome -eq "second") {
  Write-Host "With the other one on it:"
  Show ([Place]::All())
}
$code = [Place]::Run($Program, $Engine)
if ($Chrome -ne "no") { Test-Chrome "after the engine" }
$after = [Place]::All()
Write-Host "At the end:"
Show $after
if ($there) {
  foreach ($name in $before.Keys) {
    # An entry more is all that may have come.
    $same = if ($name -eq "the station") { $after[$name].StartsWith($before[$name]) } else { $after[$name] -eq $before[$name] }
    Answer "the rights that the other one had on $name are there still" $true $same
  }
}
if ($Chrome -eq "first") { Answer "the station was the other one's" $true $there }
if ($script:other) { taskkill /T /F /PID $script:other.Id | Out-Null }
if ($Leave) { Answer "without an entry on the other one's station the engine doesn't work in the container" $true ($code -ne 0) } elseif ($code) { $ok = $false }
exit [int](-not $ok)
