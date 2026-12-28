# Starts the trial on a window station and a desktop of their own, that let in whom the user's do, and the trial's container. On the user's own
# a container may not make a desktop, which Chromium wants for its sandboxed processes, and nothing here changes that.
param([string]$Program, [string]$Engine)
$ErrorActionPreference = "Stop"
Add-Type -TypeDefinition @'
using System;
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
  [StructLayout(LayoutKind.Sequential)] struct Its { public IntPtr process, thread; public int pid, tid; }
  [DllImport("user32", SetLastError = true)] static extern IntPtr GetProcessWindowStation();
  [DllImport("user32", SetLastError = true)] static extern bool SetProcessWindowStation(IntPtr station);
  [DllImport("user32", SetLastError = true)] static extern IntPtr GetThreadDesktop(uint thread);
  [DllImport("kernel32")] static extern uint GetCurrentThreadId();
  [DllImport("user32", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool GetUserObjectInformationW(IntPtr of, int what, StringBuilder to, int size, out int needed);
  [DllImport("user32", SetLastError = true)] static extern bool GetUserObjectSecurity(IntPtr of, ref int what, byte[] to, int size, out int needed);
  [DllImport("user32", SetLastError = true)] static extern bool SetUserObjectSecurity(IntPtr of, ref int what, byte[] from);
  [DllImport("user32", SetLastError = true, CharSet = CharSet.Unicode)] static extern IntPtr CreateWindowStationW(string name, uint flags, uint rights, IntPtr security);
  [DllImport("user32", SetLastError = true, CharSet = CharSet.Unicode)] static extern IntPtr CreateDesktopW(string name, IntPtr device, IntPtr mode, uint flags, uint rights, IntPtr security);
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
  static void Give(IntPtr of, RawSecurityDescriptor now, SecurityIdentifier who, uint mask, bool below) {
    now.DiscretionaryAcl.InsertAce(now.DiscretionaryAcl.Count, new CommonAce(AceFlags.None, AceQualifier.AccessAllowed, (int)mask, who, false, null));
    if (below) now.DiscretionaryAcl.InsertAce(now.DiscretionaryAcl.Count, new CommonAce(AceFlags.ContainerInherit | AceFlags.ObjectInherit | AceFlags.InheritOnly, AceQualifier.AccessAllowed, 0x10000000, who, false, null));
    var all = new byte[now.BinaryLength];
    now.GetBinaryForm(all, 0);
    int what = 4;
    Sure(SetUserObjectSecurity(of, ref what, all));
    Console.WriteLine("  " + Name(of) + ": " + Rights(of).GetSddlForm(AccessControlSections.Access));
  }
  public static int Run(string container, string program, string engine) {
    IntPtr sid, old = Sure(GetProcessWindowStation()), its = Sure(GetThreadDesktop(GetCurrentThreadId()));
    Marshal.ThrowExceptionForHR(DeriveAppContainerSidFromAppContainerName(container, out sid));
    var who = new SecurityIdentifier(sid);
    // Without a name, as only an administrator may give one.
    IntPtr station = Sure(CreateWindowStationW(null, 0, StationAll, IntPtr.Zero));
    Console.WriteLine("A station of its own. Was it there: " + (Marshal.GetLastWin32Error() == 183));
    Give(station, Rights(old), who, StationAll, true);
    Sure(SetProcessWindowStation(station));
    IntPtr desktop;
    try { desktop = Sure(CreateDesktopW("trial", IntPtr.Zero, IntPtr.Zero, 0, DesktopAll, IntPtr.Zero)); }
    finally { SetProcessWindowStation(old); }
    Give(desktop, Rights(its), who, DesktopAll, false);
    var how = new Start { desktop = Name(station) + "\\" + Name(desktop), flags = 0x100, input = GetStdHandle(-10), output = GetStdHandle(-11), error = GetStdHandle(-12) };
    how.cb = Marshal.SizeOf(typeof(Start));
    foreach (var one in new[] { how.input, how.output, how.error }) SetHandleInformation(one, 1, 1);
    Console.WriteLine("  on " + how.desktop);
    Console.Out.Flush();
    Its now;
    Sure(CreateProcessW(program, new StringBuilder("\"" + program + "\" \"" + engine + "\""), IntPtr.Zero, IntPtr.Zero, true, 0, IntPtr.Zero, null, ref how, out now));
    WaitForSingleObject(now.process, 0xFFFFFFFF);
    int code;
    Sure(GetExitCodeProcess(now.process, out code));
    return code;
  }
}
'@
exit [Place]::Run("NeuralGTR.ContainerTrial", $Program, $Engine)
