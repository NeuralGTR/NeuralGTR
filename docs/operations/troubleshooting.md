# Troubleshooting

When NeuralGTR Desktop or `ngtr` misbehaves: where the logs are, how to see what the agent host is doing, how to
record a CPU profile or a heap snapshot, and how to make a bug report that is private by default. Nothing on this page
sends anything anywhere: each tool writes a file you can read before you share it.

## Contents

- [Quick reference](#quick-reference)
- [Logs](#logs)
- [The agent host's state](#the-agent-hosts-state)
- [CPU profiles](#cpu-profiles)
- [Heap snapshots](#heap-snapshots)
- [Bug reports](#bug-reports)
- [Common problems](#common-problems)
- [How it works](#how-it-works)

## Quick reference

| What | Desktop app | `ngtr` |
| --- | --- | --- |
| Logs | **Help → Troubleshooting → Show Logs** | `ngtr debug logs` |
| Settings in force (no secrets) | in the bug report | `ngtr debug config`, `ngtr debug paths` |
| What the agent host is doing | in the bug report | `ngtr debug state [--pid <n>] [--with-titles]` |
| CPU profile | **Help → Troubleshooting → Profile the Agent Host…** (10 s) | `ngtr debug cpu-profile [--pid <n>] [--seconds 10]` |
| Heap snapshot | **Help → Troubleshooting → Save Agent Host Memory…** | `ngtr debug heap-dump [--pid <n>]` |
| Bug report | **Help → Troubleshooting → Save Bug Report…** | `ngtr debug report [--out <file>] [--with-titles]` |

The `ngtr` commands that take `--pid` ask a running `ngtr` in another terminal; with one running, `--pid` can be left
out. `ngtr debug config` lists the running ones.

## Logs

| Who | File |
| --- | --- |
| Desktop app (main process, and the agent host's errors as `[agent]` lines) | `main.log` in the app's logs folder: `~/Library/Logs/NeuralGTR` on macOS, `%APPDATA%\NeuralGTR\logs` on Windows, `~/.config/NeuralGTR/logs` on Linux |
| `ngtr` | `ngtr.log` in its state folder (`ngtr debug paths`) |

Each line has the time and a level (`error`, `warn`, `info`). Only errors and warnings are logged, never what you or
the model wrote, and never keys. A log is kept under 1 MB; when it fills, it moves to `main.log.1` (or `ngtr.log.1`)
and a new one starts, so at most about 2 MB stay on disk. Files are readable by your user only.

## The agent host's state

The agent host runs Code's sessions, background helpers and automations ([agent-host.md](../product/agent-host.md)).
Its state is a short JSON summary: process id, uptime, memory, how many sessions are loaded, which turns are running
(by session id) and whether each is waiting for your answer or has queued messages, how many automations are on, and
the last event number. Titles are left out unless you ask for them (`--with-titles`, or the checkbox in the desktop
app's report dialog).

## CPU profiles

When Code feels slow (a long pause before a turn starts, a busy fan with nothing running), record a profile while it
happens. The desktop app records the agent host for 10 seconds; `ngtr debug cpu-profile` records a running `ngtr` for
`--seconds` (1 to 60). Open the `.cpuprofile` file in a Chromium browser's developer tools (**Performance → Load
profile**) or in VS Code. A profile holds function names and timings, not your text.

## Heap snapshots

For memory that keeps growing. A heap snapshot holds **everything the process has in memory, your sessions' text
included**, so share one only with someone you'd show those sessions to. The desktop app saves the agent host's into
its logs folder; `ngtr debug heap-dump` saves a running `ngtr`'s into its `run` folder. Open them in a browser's
developer tools (**Memory → Load**).

## Bug reports

A bug report is a Markdown file with a section for you to describe the problem, then:

- **App:** version, install kind, platform, Node/Electron versions, and settings without secrets (which key variables
  are set, never their values; the network settings without passwords, [corporate-networks.md](corporate-networks.md)).
- **Agent host:** its state as above.
- **Recent log:** the last 200 lines of the log.

Private by default:

- No chats, prompts, tool results, files or keys; no session titles unless you tick **Include session titles**
  (`--with-titles`).
- Everything in it, the log included, passes through a filter (`redact` in `web/src/lib/agent/node/diagnostics.ts`)
  that shows your home folder as `~` (it holds your user name) and replaces e-mail addresses, passwords in URLs, bearer
  tokens, API keys and secret query parameters with placeholders.
- It is only saved, never uploaded. Read it before attaching it to an issue.

## Common problems

| Symptom | Look at |
| --- | --- |
| `unable to get local issuer certificate`, a proxy refusing connections | [Corporate networks](corporate-networks.md); `ngtr debug config` shows the settings in force |
| Code's sessions don't start or the window says the agent host stopped | the log (`[agent]` lines), then a bug report |
| A turn hangs before the first token | the provider's status, then a CPU profile while it hangs |
| Memory keeps growing over hours | `ngtr debug state` (or a report) for the number of sessions and running turns, then a heap snapshot |
| The native app says it can't open its window | the dialog's last line and `main.log` have the reason. It needs a graphics driver: a newer one from the card's maker or Windows Update, Mesa's Vulkan or OpenGL drivers on Linux |
| `ngtr` says another `ngtr` didn't answer | that one may be busy or stuck: `ngtr debug config` lists the running ones; pass `--pid` |

## How it works

- **Desktop app.** The main process copies its errors and warnings, and the agent host's error output, into `main.log`
  (`desktop/src/log-file.ts`). The **Help → Troubleshooting** items (`desktop/src/troubleshooting.ts`) ask the agent
  host over its message port (`diagnose` in `web/src/lib/agent/node/host-process.ts`), with a time limit, so a host
  that hangs still gives a clear message; asking starts a host that isn't running.
- **The agent host** answers from `web/src/lib/agent/node/diagnostics.ts`: the state from its view, a CPU profile
  through Node's inspector, a heap snapshot through `v8.writeHeapSnapshot`, and the report.
- **`ngtr`** writes `ngtr.log` with the same rules. Each running `ngtr` watches a control file
  (`desktop/cli/upkeep.ts`); `state` and `cpu-profile` are asked through it, and the answer comes back in an answer
  file, like `reload` and `heap-dump` ([desktop.md](../product/code.md#ngtr)).
