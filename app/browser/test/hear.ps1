$ErrorActionPreference = "Stop"
Add-Type -TypeDefinition @"
using System; using System.Runtime.InteropServices;
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class Finder {}
[ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IFinder { int A(); [PreserveSig] int Default(int flow, int role, out IDevice d); }
[ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IDevice { int Activate(ref Guid iid, int ctx, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object o); }
[ComImport, Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IManager { int A(); int B(); int Sessions(out IList l); }
[ComImport, Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IList { int Count(out int n); int Get(int i, out ISession s); }
[ComImport, Guid("bfb7ff88-7239-4fc9-8fa2-07c950be9c6d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface ISession { int State(out int s); int A(); int B(); int C(); int D(); int E(); int F(); int G(); int H(); int I(); int J(); [PreserveSig] int Pid(out uint p); }
[ComImport, Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IMeter { int Peak(out float p); }
public static class Hear { public static void All() {
  IDevice d; int no = ((IFinder)new Finder()).Default(0, 0, out d);
  if (no != 0) { Console.WriteLine("  no output device: 0x" + no.ToString("x")); return; }
  object o; Guid g = typeof(IManager).GUID; d.Activate(ref g, 23, IntPtr.Zero, out o);
  IList l; ((IManager)o).Sessions(out l); int n; l.Count(out n); Console.WriteLine("  output device there, sessions: " + n);
  for (int i = 0; i < n; i++) { ISession s; l.Get(i, out s); uint pid; s.Pid(out pid); int state; s.State(out state); float most = 0, p;
    for (int k = 0; k < 20; k++) { ((IMeter)s).Peak(out p); most = Math.Max(most, p); System.Threading.Thread.Sleep(20); }
    string name; try { name = System.Diagnostics.Process.GetProcessById((int)pid).ProcessName; } catch { name = "?"; }
    Console.WriteLine("  session: " + name + ", state " + state + ", loudest " + most); }
} }
"@
[Hear]::All()
