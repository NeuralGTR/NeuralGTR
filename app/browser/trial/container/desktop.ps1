# Only for a trial on a machine that is thrown away: says whose the window station and the desktop here are, and lets every container use them.
# Windows apps are allowed that on a person's own desktop. Is it only missing here?
$ErrorActionPreference = "Stop"
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;
public static class Place {
  [DllImport("user32", SetLastError = true)] static extern IntPtr GetProcessWindowStation();
  [DllImport("user32", SetLastError = true)] static extern IntPtr GetThreadDesktop(uint thread);
  [DllImport("kernel32")] static extern uint GetCurrentThreadId();
  [DllImport("user32", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool GetUserObjectInformationW(IntPtr of, int what, StringBuilder to, int size, out int needed);
  [DllImport("user32", SetLastError = true)] static extern bool GetUserObjectSecurity(IntPtr of, ref int what, byte[] to, int size, out int needed);
  [DllImport("user32", SetLastError = true)] static extern bool SetUserObjectSecurity(IntPtr of, ref int what, byte[] from);
  [DllImport("user32", SetLastError = true, CharSet = CharSet.Unicode)] static extern IntPtr OpenWindowStationW(string name, bool inherit, uint rights);
  [DllImport("user32", SetLastError = true, CharSet = CharSet.Unicode)] static extern IntPtr OpenDesktopW(string name, uint flags, bool inherit, uint rights);
  static string Name(IntPtr of) {
    var to = new StringBuilder(256); int n;
    if (!GetUserObjectInformationW(of, 2, to, 512, out n)) throw new Win32Exception();
    return to.ToString();
  }
  static RawSecurityDescriptor Rights(IntPtr of) {
    int what = 4, n;
    GetUserObjectSecurity(of, ref what, new byte[0], 0, out n);
    var all = new byte[n];
    if (!GetUserObjectSecurity(of, ref what, all, n, out n)) throw new Win32Exception();
    return new RawSecurityDescriptor(all, 0);
  }
  static void Give(string whose, IntPtr of, int mask, bool below) {
    var now = Rights(of);
    Console.WriteLine(whose + " before: " + now.GetSddlForm(AccessControlSections.Access));
    foreach (var name in new[] { "S-1-15-2-1", "S-1-15-2-2" }) {
      var who = new SecurityIdentifier(name);
      now.DiscretionaryAcl.InsertAce(now.DiscretionaryAcl.Count, new CommonAce(AceFlags.None, AceQualifier.AccessAllowed, mask, who, false, null));
      if (below) now.DiscretionaryAcl.InsertAce(now.DiscretionaryAcl.Count, new CommonAce(AceFlags.ContainerInherit | AceFlags.ObjectInherit | AceFlags.InheritOnly, AceQualifier.AccessAllowed, 0x10000000, who, false, null));
    }
    var all = new byte[now.BinaryLength];
    now.GetBinaryForm(all, 0);
    int what = 4;
    if (!SetUserObjectSecurity(of, ref what, all)) throw new Win32Exception();
    Console.WriteLine(whose + " after: " + Rights(of).GetSddlForm(AccessControlSections.Access));
  }
  public static void Open() {
    string station = Name(GetProcessWindowStation()), desktop = Name(GetThreadDesktop(GetCurrentThreadId()));
    Console.WriteLine("here: " + station + "\\" + desktop);
    IntPtr s = OpenWindowStationW(station, false, 0x60000), d = OpenDesktopW(desktop, 0, false, 0x60000);
    if (s == IntPtr.Zero || d == IntPtr.Zero) throw new Win32Exception();
    Give("the station", s, 0xF037F, true);
    Give("the desktop", d, 0xF01FF, false);
  }
}
'@
"session: $((Get-Process -Id $PID).SessionId)"
[Place]::Open()
