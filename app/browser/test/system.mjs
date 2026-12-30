// What the system itself says about the engine's processes, each asked in its own way: for engine.test.mjs.
import { execFileSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";

const windows = process.platform === "win32";
const run = (program, ...args) => execFileSync(program, args, { maxBuffer: 1 << 26 }).toString();
const powershell = (script) => run("powershell.exe", "-NoProfile", "-NonInteractive", "-Command", script);

/** The one with this number among `all`, with what it started and what that started. Windows keeps the number of a parent that ended, and
 *  gives it to a new program: who is older than its parent (`born`) isn't its child. Elsewhere such a process gets another parent. */
export function family(all, pid) {
  const ours = all.filter((p) => p.pid === pid);
  for (const p of ours) ours.push(...all.filter((c) => c.parent === p.pid && !(c.born < p.born) && !ours.includes(c)));
  return ours;
}

/** The engine's processes, with all that they started: number, command line, and memory in use in MB. `doing` is what `ps` says of it,
 *  as `T` for one that is held, and the time that it had the processor. On Windows it is when it was started. */
export function processes(pid) {
  const all = windows
    ? JSON.parse(powershell("ConvertTo-Json @(Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, CommandLine, WorkingSetSize, @{ n = 'Since'; e = { $_.CreationDate.ToString('HH:mm:ss.fff') } }, @{ n = 'Born'; e = { $_.CreationDate.Ticks } })"))
        .map((p) => ({ pid: p.ProcessId, parent: p.ParentProcessId, command: p.CommandLine ?? "", doing: `since ${p.Since}`, born: Number(p.Born), memory: Number(p.WorkingSetSize) / 2 ** 20 }))
    : run("ps", "-axo", "pid=,ppid=,rss=,stat=,time=,command=").split("\n").map((l) => /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+\s+\S+)\s+(.*)$/.exec(l)).filter(Boolean)
        .map(([, pid, parent, rss, doing, command]) => ({ pid: Number(pid), parent: Number(parent), command, doing, memory: Number(rss) / 1024 }));
  return family(all, pid);
}

/** Looks again and again at which processes with pages wait until they are told to go on. `paused` gives those of a new look, `ever` has
 *  all that were seen so, and `story` what each look found when it was something new. On Windows all threads of such a process say so. One
 *  program looks there for as long as the engine runs, as starting it can take longer than the pages are held: on ARM a look took a minute.
 *  It doesn't stop this program meanwhile, which is the engine's website too. */
export async function watching(pid) {
  const ever = new Set(), story = [], began = Date.now();
  let looks = 0, last = [];
  const seen = (held, all, more = "") => {
    looks++;
    last = held;
    held.forEach((id) => ever.add(id));
    const what = `${held.length} held of ${all} processes with pages`;
    if (!story.at(-1)?.includes(what)) story.push(`${Date.now() - began} ms after the first look: ${what}${more}`);
    return held;
  };
  if (!windows) {
    const paused = async () => {
      const all = processes(pid);
      return seen(all.filter((p) => p.doing.startsWith("T")).map((p) => p.pid), withPages(all).length);
    };
    await paused();
    return { paused, ever, story };
  }
  const script = `$ProgressPreference = 'SilentlyContinue'; $known = @{}; $clock = [Diagnostics.Stopwatch]::StartNew()
    while (Get-Process -Id ${pid} -ErrorAction SilentlyContinue) {
      $clock.Restart()
      $all = @(Get-Process -Name 'ngtr-browser*' -ErrorAction SilentlyContinue)
      if ($all | Where-Object { -not $known.ContainsKey($_.Id) }) {
        $ours = @(Get-CimInstance Win32_Process -Filter 'ParentProcessId=${pid}' | Where-Object { $_.CommandLine -match '--type=renderer' } | ForEach-Object { [int]$_.ProcessId })
        foreach ($p in $all) { if (-not $known[$p.Id]) { $known[$p.Id] = $ours -contains $p.Id } }
      }
      $pages = @($all | Where-Object { $known[$_.Id] })
      $held = @($pages | Where-Object { $_.Threads.Count -and -not ($_.Threads | Where-Object { $_.WaitReason -ne 'Suspended' }) } | ForEach-Object { $_.Id })
      [Console]::Out.WriteLine("$($pages.Count) $($clock.ElapsedMilliseconds) $($held -join ',')")
      Start-Sleep -Milliseconds 20
    }`;
  const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")], { stdio: ["ignore", "pipe", "inherit"] });
  let over = false;
  child.on("close", () => (over = true));
  createInterface({ input: child.stdout }).on("line", (line) => {
    const [all, took, held] = line.split(" ");
    seen((held ?? "").split(",").filter(Boolean).map(Number), Number(all), `, in ${took} ms`);
  });
  /** Of a look that began after this was asked. */
  const paused = async () => {
    for (const from = looks; looks < from + 2 && !over; ) await new Promise((next) => setTimeout(next, 10));
    if (over) throw new Error("Nobody looks for held processes any more.");
    return last;
  };
  await paused();
  return { paused, ever, story };
}

/** The memory that one process uses, in MB. */
export const memoryOf = (pid) =>
  windows ? Number(run("tasklist.exe", "/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH").trim().split('","').at(-1).replace(/\D/g, "")) / 1024 : Number(run("ps", "-o", "rss=", "-p", String(pid))) / 1024;

/** Those that have websites' pages in them. On Linux they are made from another one and keep its command line: they are the last
 *  ones below it, and the one without a sandbox makes none. */
export const withPages = (all) =>
  all.filter((p) => p.command.includes("--type=renderer") || (p.command.includes("--type=zygote") && !p.command.includes("--no-zygote-sandbox") && !all.some((c) => c.parent === p.pid)));

/** The ports on which any of them waits for others, as the system says it. */
export function ports(all) {
  if (windows) {
    const rows = run("netstat.exe", "-ano").split("\n").map((l) => l.trim().split(/\s+/));
    // Its words are in the system's language: a port that listens has nobody at the other end.
    return rows.filter((r) => r[0] === "TCP" && /:0$/.test(r[2]) && all.some((p) => String(p.pid) === r.at(-1))).map((r) => r.join(" "));
  }
  try {
    return run("lsof", "-nP", "-a", "-p", all.map((p) => p.pid).join(), "-iTCP", "-sTCP:LISTEN").split("\n").filter(Boolean);
  } catch (e) {
    // It fails when there is none, and says nothing then.
    if (e.status === 1 && !String(e.stdout)) return [];
    throw e;
  }
}

/** The names that Windows was asked for of late. */
export const lookedUp = () => JSON.parse(powershell("ConvertTo-Json @(Get-DnsClientCache | ForEach-Object { $_.Entry })")).map((n) => String(n).toLowerCase());

/** Windows on the screen that belong to any of them. On Linux: its connections to a screen, without which there is none. */
export function shown(all) {
  const pids = all.map((p) => p.pid);
  if (windows) return JSON.parse(powershell(`ConvertTo-Json @(Get-Process -Id ${pids.join()} -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | ForEach-Object { $_.Id })`));
  if (process.platform === "linux") return run("lsof", "-nP", "-U").split("\n").filter((l) => /X11-unix|wayland/.test(l) && pids.includes(Number(l.split(/\s+/)[1])));
  const script = `ObjC.import("CoreGraphics"); JSON.stringify(ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(0, 0))).filter((w) => ${JSON.stringify(pids)}.includes(w.kCGWindowOwnerPID)))`;
  return JSON.parse(run("osascript", "-l", "JavaScript", "-e", script));
}

/** What Windows says of a process's rights: its level (0 is "untrusted", 4096 "low", 8192 any program of the user's), and whether they were
 *  taken from it for good. */
function rights(pid) {
  const asks = `Add-Type -TypeDefinition @'
using System; using System.ComponentModel; using System.Runtime.InteropServices;
public static class Rights {
  [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool GetTokenInformation(IntPtr token, int what, IntPtr to, int size, out int needs);
  [DllImport("advapi32.dll")] static extern bool IsTokenRestricted(IntPtr token);
  [DllImport("advapi32.dll")] static extern IntPtr GetSidSubAuthorityCount(IntPtr sid);
  [DllImport("advapi32.dll")] static extern IntPtr GetSidSubAuthority(IntPtr sid, int n);
  public static string Of(int pid) {
    IntPtr process = OpenProcess(0x1000, false, pid), token; int needs;
    if (process == IntPtr.Zero || !OpenProcessToken(process, 8, out token)) throw new Win32Exception(Marshal.GetLastWin32Error());
    GetTokenInformation(token, 25, IntPtr.Zero, 0, out needs);
    IntPtr to = Marshal.AllocHGlobal(needs);
    if (!GetTokenInformation(token, 25, to, needs, out needs)) throw new Win32Exception(Marshal.GetLastWin32Error());
    IntPtr sid = Marshal.ReadIntPtr(to);
    int level = Marshal.ReadInt32(GetSidSubAuthority(sid, Marshal.ReadByte(GetSidSubAuthorityCount(sid)) - 1));
    return "{\\"level\\":" + level + ",\\"restricted\\":" + (IsTokenRestricted(token) ? "true" : "false") + "}";
  }
}
'@
[Rights]::Of(${pid})`;
  return JSON.parse(powershell(asks));
}

/** Whether a page's process is locked in, by what the system itself says: Linux that its system calls are filtered, and Windows that it
 *  has fewer rights than any program of the user's. */
export function lockedIn(p) {
  if (p.command.includes("--no-sandbox")) return false;
  if (process.platform === "linux") return /^Seccomp:\s*2$/m.test(readFileSync(`/proc/${p.pid}/status`, "utf8"));
  if (!windows) return true;
  const its = rights(p.pid);
  return its.restricted && its.level <= 4096;
}
