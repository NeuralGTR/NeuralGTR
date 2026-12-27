// What the system itself says about the engine's processes, each asked in its own way: for engine.test.mjs.
import { execFile, execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { promisify } from "node:util";

const windows = process.platform === "win32";
const run = (program, ...args) => execFileSync(program, args, { maxBuffer: 1 << 26 }).toString();
const powershell = (script) => run("powershell.exe", "-NoProfile", "-NonInteractive", "-Command", script);

/** The engine's processes, with all that they started: number, command line, and memory in use in MB. */
export function processes(pid) {
  const all = windows
    ? JSON.parse(powershell("ConvertTo-Json @(Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, CommandLine, WorkingSetSize)"))
        .map((p) => ({ pid: p.ProcessId, parent: p.ParentProcessId, command: p.CommandLine ?? "", memory: Number(p.WorkingSetSize) / 2 ** 20 }))
    : run("ps", "-axo", "pid=,ppid=,rss=,command=").split("\n").map((l) => /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(l)).filter(Boolean)
        .map(([, pid, parent, rss, command]) => ({ pid: Number(pid), parent: Number(parent), command, memory: Number(rss) / 1024 }));
  const ours = all.filter((p) => p.pid === pid);
  for (const p of ours) ours.push(...all.filter((c) => c.parent === p.pid && !ours.includes(c)));
  return ours;
}

/** Those that wait until they are told to go on. On Windows all threads of such a process say so, and it is looked for a second, as
 *  starting the program that looks takes about as long. It doesn't stop this program meanwhile, which is the engine's website too. */
export async function paused(pid) {
  if (windows) {
    const look = `Get-CimInstance Win32_Process -Filter "ParentProcessId=${pid}" | ForEach-Object { Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue }
      | Where-Object { $_.Threads.Count -and -not ($_.Threads | Where-Object { $_.WaitReason -ne 'Suspended' }) } | ForEach-Object { $_.Id }`.replaceAll("\n", " ");
    const script = `for ($i = 0; $i -lt 10; $i++) { $all = @(${look}); if ($all.Count) { break }; Start-Sleep -Milliseconds 50 }; $all -join ','`;
    const { stdout } = await promisify(execFile)("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script]);
    return stdout.trim().split(",").filter(Boolean).map((id) => ({ pid: Number(id) }));
  }
  const all = new Set(run("ps", "-axo", "pid=,stat=").split("\n").map((l) => l.trim().split(/\s+/)).filter(([, state]) => state?.startsWith("T")).map(([pid]) => Number(pid)));
  return processes(pid).filter((p) => all.has(p.pid));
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

/** Windows on the screen that belong to any of them. On Linux: its connections to a screen, without which there is none. */
export function shown(all) {
  const pids = all.map((p) => p.pid);
  if (windows) return JSON.parse(powershell(`ConvertTo-Json @(Get-Process -Id ${pids.join()} -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | ForEach-Object { $_.Id })`));
  if (process.platform === "linux") return run("lsof", "-nP", "-U").split("\n").filter((l) => /X11-unix|wayland/.test(l) && pids.includes(Number(l.split(/\s+/)[1])));
  const script = `ObjC.import("CoreGraphics"); JSON.stringify(ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(0, 0))).filter((w) => ${JSON.stringify(pids)}.includes(w.kCGWindowOwnerPID)))`;
  return JSON.parse(run("osascript", "-l", "JavaScript", "-e", script));
}

/** Whether a page's process is locked in, as far as the system tells: Linux says that its system calls are filtered. */
export const lockedIn = (p) => !p.command.includes("--no-sandbox") && (process.platform !== "linux" || /^Seccomp:\s*2$/m.test(readFileSync(`/proc/${p.pid}/status`, "utf8")));
